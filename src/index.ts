import { IANAZone } from 'luxon';
import { FormulaError } from './errors.ts';
import { builtIns, type FormulaFunction, type FunctionContext } from './functions.ts';
import { parseTemplate, type Node } from './parser.ts';
import { Decimal, assertTextLength, compare, isEmpty, isEqual, isTruthy, readKey, toNumber, toText } from './values.ts';

export { FormulaError } from './errors.ts';
export { Decimal } from './values.ts';
export type { FormulaFunction } from './functions.ts';

export type EngineOptions = {
	timezone?: string;
	locale?: string;
	now?: () => Date;
	functions?: Record<string, FormulaFunction>;
	onError?: (error: FormulaError, formula: string) => string;
};

export type CompiledTemplate = {
	references: string[][];
	render: (data: object) => string;
	evaluate: (data: object) => unknown;
};

const MAX_OUTPUT_LENGTH = 10_000_000;
const LAZY_FUNCTIONS: Record<string, [min: number, max: number]> = { if: [2, 3], ifEmpty: [2, 2], switch: [3, 200] };

const pathOf = (node: Node): string[] | null => {
	if (node.type === 'name') return [node.name];
	if (node.type !== 'member') return null;
	const parent = pathOf(node.object);
	if (!parent) return null;
	if (node.key.type === 'number' || (node.key.type === 'constant' && typeof node.key.value === 'string'))
		return [...parent, node.key.value as string];
	return null;
};

const childrenOf = (node: Node): Node[] => {
	if (node.type === 'member') return [node.object, node.key];
	if (node.type === 'unary') return [node.operand];
	if (node.type === 'binary') return [node.left, node.right];
	return node.type === 'call' ? node.args : [];
};

const collectReferences = (node: Node): string[][] => {
	const path = pathOf(node);
	return path ? [path] : childrenOf(node).flatMap(collectReferences);
};

export const createEngine = ({ timezone = 'UTC', locale = 'en-US', now = () => new Date(), functions = {}, onError }: EngineOptions = {}) => {
	if (!IANAZone.isValidZone(timezone)) throw new RangeError(`Unknown time zone ${timezone}`);
	const context: FunctionContext = { timezone, locale, now };
	const customFunctions = new Map(Object.entries(functions));
	for (const name of customFunctions.keys())
		if (builtIns.has(name) || Object.hasOwn(LAZY_FUNCTIONS, name)) throw new Error(`Function ${name} already exists`);

	const checkCalls = (node: Node) => {
		if (node.type === 'call' && !customFunctions.has(node.name)) {
			const builtIn = builtIns.get(node.name);
			const arity = Object.hasOwn(LAZY_FUNCTIONS, node.name) ? LAZY_FUNCTIONS[node.name] : builtIn && [builtIn.min, builtIn.max];
			if (!arity) throw new FormulaError(`Unknown function ${node.name}`, node.position);
			if (node.args.length < arity[0]! || node.args.length > arity[1]!)
				throw new FormulaError(`Wrong number of arguments for ${node.name}`, node.position);
		}
		childrenOf(node).forEach(checkCalls);
	};

	const run = (node: Node, data: object): unknown => {
		try {
			return runUnguarded(node, data);
		} catch (error) {
			if (error instanceof FormulaError) throw error;
			throw new FormulaError(error instanceof Error ? error.message : String(error), node.position);
		}
	};

	const runCall = (name: string, args: Node[], data: object) => {
		if (name === 'if') {
			const [condition, whenTrue, whenFalse] = args;
			if (isTruthy(run(condition!, data))) return run(whenTrue!, data);
			return whenFalse ? run(whenFalse, data) : null;
		}
		if (name === 'ifEmpty') {
			const value = run(args[0]!, data);
			return isEmpty(value) ? run(args[1]!, data) : value;
		}
		if (name === 'switch') {
			const [subject, ...cases] = args;
			const value = run(subject!, data);
			for (let index = 0; index + 1 < cases.length; index += 2)
				if (isEqual(value, run(cases[index]!, data), timezone)) return run(cases[index + 1]!, data);
			return cases.length % 2 ? run(cases.at(-1)!, data) : null;
		}
		const values = args.map(arg => run(arg, data));
		const custom = customFunctions.get(name);
		if (custom) return custom(...values);
		const result = builtIns.get(name)!.run(values, context);
		if (typeof result === 'string') assertTextLength(result.length);
		return typeof result === 'number' ? new Decimal(result) : result;
	};

	const runUnguarded = (node: Node, data: object): unknown => {
		if (node.type === 'number') return toNumber(node.value);
		if (node.type === 'constant') return node.value;
		if (node.type === 'name') return readKey(data, node.name);
		if (node.type === 'member') return readKey(run(node.object, data), run(node.key, data));
		if (node.type === 'call') return runCall(node.name, node.args, data);
		if (node.type === 'unary') {
			const operand = run(node.operand, data);
			return node.operator === 'not' ? !isTruthy(operand) : toNumber(operand).negated();
		}

		const left = run(node.left, data);
		if (node.operator === 'and') return isTruthy(left) && isTruthy(run(node.right, data));
		if (node.operator === 'or') return isTruthy(left) || isTruthy(run(node.right, data));
		const right = run(node.right, data);
		switch (node.operator) {
			case '=': return isEqual(left, right, timezone);
			case '!=': return !isEqual(left, right, timezone);
			case '<': return compare(left, right, timezone) < 0;
			case '<=': return compare(left, right, timezone) <= 0;
			case '>': return compare(left, right, timezone) > 0;
			case '>=': return compare(left, right, timezone) >= 0;
			case '&': {
				const joined = [toText(left, timezone), toText(right, timezone)] as const;
				assertTextLength(joined[0].length + joined[1].length);
				return joined.join('');
			}
			case '+': return toNumber(toNumber(left).plus(toNumber(right)));
			case '-': return toNumber(toNumber(left).minus(toNumber(right)));
			case '*': return toNumber(toNumber(left).times(toNumber(right)));
		}
		const divisor = toNumber(right);
		if (divisor.isZero()) throw new Error('Division by zero');
		return toNumber(node.operator === '/' ? toNumber(left).div(divisor) : toNumber(left).mod(divisor));
	};

	const compile = (template: string): CompiledTemplate => {
		const parts = parseTemplate(template);
		const formulas = parts.filter(part => part.type === 'formula');
		formulas.forEach(({ node }) => checkCalls(node));
		const references = new Map(formulas.flatMap(({ node }) => collectReferences(node)).map(path => [JSON.stringify(path), path]));

		const renderFormula = (node: Node, data: object, outputLength: number) => {
			const value = run(node, data);
			try {
				const text = toText(value, timezone);
				if (outputLength + text.length > MAX_OUTPUT_LENGTH) throw new Error('Output is too long');
				return text;
			} catch (error) {
				throw new FormulaError((error as Error).message, node.position);
			}
		};

		const render = (data: object) => {
			let output = '';
			for (const part of parts) {
				if (part.type === 'text') {
					output += part.text;
					continue;
				}
				try {
					output += renderFormula(part.node, data, output.length);
				} catch (error) {
					if (!onError) throw error;
					output += onError(error as FormulaError, part.source);
				}
			}
			return output;
		};

		return {
			references: [...references.values()],
			render,
			evaluate: data => (parts.length === 1 && formulas.length === 1 ? run(formulas[0]!.node, data) : render(data))
		};
	};

	return {
		compile,
		render: (template: string, data: object) => compile(template).render(data),
		evaluate: (template: string, data: object) => compile(template).evaluate(data)
	};
};

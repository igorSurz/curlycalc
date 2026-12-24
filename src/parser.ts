import { FormulaError } from './errors.ts';

type BinaryOperator = 'or' | 'and' | '=' | '!=' | '<' | '<=' | '>' | '>=' | '&' | '+' | '-' | '*' | '/' | '%';

export type Node = { position: number; depth: number } & (
	| { type: 'number'; value: string }
	| { type: 'constant'; value: string | boolean | null }
	| { type: 'name'; name: string }
	| { type: 'member'; object: Node; key: Node }
	| { type: 'unary'; operator: '-' | 'not'; operand: Node }
	| { type: 'binary'; operator: BinaryOperator; left: Node; right: Node }
	| { type: 'call'; name: string; args: Node[] }
);

export type TemplatePart = { type: 'text'; text: string } | { type: 'formula'; source: string; node: Node };

type Token = { type: 'number' | 'string' | 'word' | 'quotedName' | 'symbol' | 'end'; text: string; position: number };

const MAX_DEPTH = 1000;
const MAX_FORMULA_LENGTH = 10_000;
const CONSTANTS = new Map<string, boolean | null>([['true', true], ['false', false], ['null', null]]);
const PRECEDENCE: Record<BinaryOperator, number> = {
	or: 1, and: 2, '=': 4, '!=': 4, '<': 4, '<=': 4, '>': 4, '>=': 4, '&': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7
};
const NOT_PRECEDENCE = 3;
const COMPARISON_PRECEDENCE = 4;
const NEGATION_PRECEDENCE = 8;
const SPACE = /\s*/y;
const NUMBER = /\d+(?:\.\d+)?/y;
const WORD = /[\p{L}_$][\p{L}\p{M}\p{N}_$]*/uy;
const SYMBOL = /!=|<=|>=|[=<>&+\-*/%(),.[\]]/y;
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r' };

const isBinaryOperator = (text: string): text is BinaryOperator => Object.hasOwn(PRECEDENCE, text);

const matchAt = (pattern: RegExp, source: string, position: number) => {
	pattern.lastIndex = position;
	return pattern.exec(source)?.[0];
};

const readQuoted = (source: string, start: number) => {
	const quote = source[start];
	let text = '';
	for (let position = start + 1; position < source.length; position += 1) {
		const char = source[position]!;
		if (char === quote) return { text, end: position + 1 };
		if (char === '\\' && position + 1 < source.length) {
			position += 1;
			text += ESCAPES[source[position]!] ?? source[position];
		} else text += char;
	}
	throw new FormulaError(`Unclosed ${quote}`, start);
};

const tokenize = (source: string, start: number) => {
	const tokens: Token[] = [];
	let position = start;
	while (true) {
		position += matchAt(SPACE, source, position)!.length;
		if (position - start > MAX_FORMULA_LENGTH) throw new FormulaError('Formula is too long', start);
		if (source.startsWith('}}', position)) {
			tokens.push({ type: 'end', text: '}}', position });
			return { tokens, end: position + 2 };
		}
		if (position >= source.length) throw new FormulaError('Unclosed {{', start - 2);

		const char = source[position]!;
		if (char === '"' || char === "'" || char === '`') {
			const { text, end } = readQuoted(source, position);
			tokens.push({ type: char === '`' ? 'quotedName' : 'string', text, position });
			position = end;
			continue;
		}
		const number = matchAt(NUMBER, source, position);
		const word = number ? undefined : matchAt(WORD, source, position);
		const text = number ?? word ?? matchAt(SYMBOL, source, position);
		if (!text) throw new FormulaError(`Unexpected ${char}`, position);
		tokens.push({ type: number ? 'number' : word ? 'word' : 'symbol', text, position });
		position += text.length;
	}
};

const parseFormula = (tokens: Token[]): Node => {
	let index = 0;
	let nesting = 0;

	const peek = () => tokens[index]!;
	const next = () => tokens[index++]!;
	const isSymbol = (text: string) => peek().type === 'symbol' && peek().text === text;
	const unexpected = (token: Token) =>
		new FormulaError(token.type === 'end' ? 'Unexpected end of formula' : `Unexpected ${token.text}`, token.position);
	const expect = (text: string) => {
		if (!isSymbol(text)) throw unexpected(peek());
		index += 1;
	};
	const depthOver = (position: number, ...children: Node[]) => {
		const depth = Math.max(0, ...children.map(child => child.depth)) + 1;
		if (depth > MAX_DEPTH) throw new FormulaError('Formula is too deep', position);
		return { position, depth };
	};

	const parseArguments = () => {
		const args: Node[] = [];
		if (!isSymbol(')')) {
			args.push(parseExpression(0));
			while (isSymbol(',')) {
				index += 1;
				args.push(parseExpression(0));
			}
		}
		expect(')');
		return args;
	};

	const parsePrimary = (minPrecedence: number): Node => {
		const token = next();
		const { position, text } = token;
		if (token.type === 'number') return { type: 'number', value: text, position, depth: 1 };
		if (token.type === 'string') return { type: 'constant', value: text, position, depth: 1 };
		if (token.type === 'quotedName') return { type: 'name', name: text, position, depth: 1 };
		if (token.type === 'symbol' && text === '(') {
			const inner = parseExpression(0);
			expect(')');
			return inner;
		}
		if (token.type === 'symbol' && text === '-') {
			const operand = parseExpression(NEGATION_PRECEDENCE);
			return { type: 'unary', operator: '-', operand, ...depthOver(position, operand) };
		}
		if (token.type !== 'word' || text === 'and' || text === 'or') throw unexpected(token);
		if (text === 'not') {
			if (minPrecedence > NOT_PRECEDENCE) throw unexpected(token);
			const operand = parseExpression(NOT_PRECEDENCE);
			return { type: 'unary', operator: 'not', operand, ...depthOver(position, operand) };
		}
		if (CONSTANTS.has(text)) return { type: 'constant', value: CONSTANTS.get(text)!, position, depth: 1 };
		if (!isSymbol('(')) return { type: 'name', name: text, position, depth: 1 };
		index += 1;
		const args = parseArguments();
		return { type: 'call', name: text, args, ...depthOver(position, ...args) };
	};

	const parseMembers = (minPrecedence: number): Node => {
		let object = parsePrimary(minPrecedence);
		while (isSymbol('.') || isSymbol('[')) {
			const { position, text } = next();
			let key: Node;
			if (text === '[') {
				key = parseExpression(0);
				expect(']');
			} else {
				const name = next();
				if (name.type !== 'word' && name.type !== 'quotedName') throw unexpected(name);
				key = { type: 'constant', value: name.text, position: name.position, depth: 1 };
			}
			object = { type: 'member', object, key, ...depthOver(position, object, key) };
		}
		return object;
	};

	const parseExpression = (minPrecedence: number): Node => {
		nesting += 1;
		if (nesting > MAX_DEPTH) throw new FormulaError('Formula is too deep', peek().position);
		let left = parseMembers(minPrecedence);
		while (true) {
			const { type, text, position } = peek();
			if ((type !== 'symbol' && type !== 'word') || !isBinaryOperator(text)) break;
			const precedence = PRECEDENCE[text];
			if (precedence < minPrecedence) break;
			index += 1;
			const right = parseExpression(precedence + 1);
			left = { type: 'binary', operator: text, left, right, ...depthOver(position, left, right) };
			const following = peek().text;
			if (precedence === COMPARISON_PRECEDENCE && isBinaryOperator(following) && PRECEDENCE[following] === precedence)
				throw new FormulaError('Comparisons cannot be chained', peek().position);
		}
		nesting -= 1;
		return left;
	};

	const node = parseExpression(0);
	if (peek().type !== 'end') throw unexpected(peek());
	return node;
};

export const parseTemplate = (template: string): TemplatePart[] => {
	const parts: TemplatePart[] = [];
	let text = '';
	let position = 0;
	while (position < template.length) {
		const open = template.indexOf('{{', position);
		if (open < 0) break;
		let slashes = 0;
		while (open - slashes > position && template[open - slashes - 1] === '\\') slashes += 1;
		text += template.slice(position, open - Math.ceil(slashes / 2));
		if (slashes % 2) {
			text += '{{';
			position = open + 2;
			continue;
		}
		if (text) parts.push({ type: 'text', text });
		text = '';
		const { tokens, end } = tokenize(template, open + 2);
		parts.push({ type: 'formula', source: template.slice(open, end), node: parseFormula(tokens) });
		position = end;
	}
	text += template.slice(position);
	if (text) parts.push({ type: 'text', text });
	return parts;
};

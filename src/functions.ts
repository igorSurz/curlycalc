import { DateTime, type DateTimeUnit } from 'luxon';
import { Decimal, assertTextLength, compare, describe, isEmpty, isEqual, readKey, toDate, toInteger, toList, toNumber, toText } from './values.ts';

export type FunctionContext = { timezone: string; locale: string; now: () => Date };
export type FormulaFunction = (...args: any[]) => unknown;

type BuiltIn = { min: number; max: number; run: (args: unknown[], context: FunctionContext) => unknown };

const UNITS = ['year', 'month', 'week', 'day', 'hour', 'minute', 'second'];

const NUMERIC_DATE_FORMAT = /^(?:yyyy|yy|MM?|dd?|HH?|mm?|ss?)(?:[^A-Za-z0-9]+(?:yyyy|yy|MM?|dd?|HH?|mm?|ss?)){0,5}$/;

const toUnit = (value: unknown) => {
	const unit = String(value).toLowerCase().replace(/s$/, '');
	if (!UNITS.includes(unit)) throw new Error(`Unknown unit ${describe(value)}, use one of ${UNITS.join(', ')}`);
	return unit as DateTimeUnit;
};

const toDigits = (value: unknown) => {
	const digits = toInteger(value);
	if (digits < 0 || digits > 20) throw new Error('Digits must be between 0 and 20');
	return digits;
};

const zoned = (value: unknown, { timezone }: FunctionContext) => DateTime.fromJSDate(toDate(value, timezone), { zone: timezone });
const numbersIn = (value: unknown) => toList(value).filter(item => !isEmpty(item)).map(toNumber);
const total = (numbers: Decimal[]) => numbers.reduce((sum, number) => sum.plus(number), new Decimal(0));
const takeExtreme = (args: unknown[], isBetter: (candidate: Decimal, best: Decimal) => boolean) => {
	const numbers = numbersIn(args.length === 1 && Array.isArray(args[0]) ? args[0] : args);
	return numbers.length ? numbers.reduce((best, number) => (isBetter(number, best) ? number : best)) : null;
};

const text = (min: number, max: number, run: (args: string[]) => unknown): BuiltIn => ({
	min,
	max,
	run: (args, { timezone }) => run(args.map(arg => toText(arg, timezone)))
});

export const builtIns = new Map<string, BuiltIn>(
	Object.entries<BuiltIn>({
		round: { min: 1, max: 2, run: ([value, digits = 0]) => toNumber(value).toDecimalPlaces(toDigits(digits), Decimal.ROUND_HALF_UP) },
		floor: { min: 1, max: 1, run: ([value]) => toNumber(value).floor() },
		ceil: { min: 1, max: 1, run: ([value]) => toNumber(value).ceil() },
		abs: { min: 1, max: 1, run: ([value]) => toNumber(value).abs() },
		min: { min: 1, max: 100, run: args => takeExtreme(args, (candidate, best) => candidate.lt(best)) },
		max: { min: 1, max: 100, run: args => takeExtreme(args, (candidate, best) => candidate.gt(best)) },
		sum: { min: 1, max: 1, run: ([list]) => total(numbersIn(list)) },
		avg: {
			min: 1,
			max: 1,
			run: ([list]) => {
				const numbers = numbersIn(list);
				return numbers.length ? total(numbers).div(numbers.length) : null;
			}
		},
		number: { min: 1, max: 1, run: ([value]) => toNumber(value) },
		formatNumber: {
			min: 2,
			max: 3,
			run: ([value, digits, locale], context) => {
				const fractionDigits = toDigits(digits);
				const number = toNumber(value).toDecimalPlaces(fractionDigits, Decimal.ROUND_HALF_UP);
				const rounded = (number.isZero() ? number.abs() : number).toFixed(fractionDigits);
				return new Intl.NumberFormat(locale === undefined ? context.locale : String(locale), {
					minimumFractionDigits: fractionDigits,
					maximumFractionDigits: fractionDigits
				}).format(rounded as Intl.StringNumericLiteral);
			}
		},

		text: text(1, 1, ([value]) => value),
		upper: text(1, 1, ([value]) => value!.toUpperCase()),
		lower: text(1, 1, ([value]) => value!.toLowerCase()),
		trim: text(1, 1, ([value]) => value!.trim()),
		replace: text(3, 3, ([value, search, replacement]) => {
			const pieces = value!.split(search!);
			assertTextLength(value!.length + (pieces.length - 1) * (replacement!.length - search!.length));
			return pieces.join(replacement);
		}),
		split: text(2, 2, ([value, separator]) => value!.split(separator!)),
		startsWith: text(2, 2, ([value, search]) => value!.startsWith(search!)),
		endsWith: text(2, 2, ([value, search]) => value!.endsWith(search!)),
		slice: {
			min: 2,
			max: 3,
			run: ([value, start, end], { timezone }) => {
				const range = [toInteger(start), end === undefined ? undefined : toInteger(end)] as const;
				return Array.isArray(value) ? value.slice(...range) : toText(value, timezone).slice(...range);
			}
		},
		json: { min: 1, max: 1, run: ([value]) => (value instanceof Decimal ? value.toString() : JSON.stringify(value ?? null)) },

		length: { min: 1, max: 1, run: ([value], { timezone }) => (Array.isArray(value) ? value.length : toText(value, timezone).length) },
		contains: {
			min: 2,
			max: 2,
			run: ([value, search], { timezone }) =>
				Array.isArray(value) ? value.some(item => isEqual(item, search, timezone)) : toText(value, timezone).includes(toText(search, timezone))
		},
		first: { min: 1, max: 1, run: ([list]) => toList(list)[0] ?? null },
		last: { min: 1, max: 1, run: ([list]) => toList(list).at(-1) ?? null },
		join: {
			min: 2,
			max: 2,
			run: ([list, separator], { timezone }) => {
				const items = toList(list).map(item => toText(item, timezone));
				const glue = toText(separator, timezone);
				assertTextLength(items.reduce((length, item) => length + item.length + glue.length, 0));
				return items.join(glue);
			}
		},
		pluck: { min: 2, max: 2, run: ([list, key]) => toList(list).map(item => readKey(item, key)) },
		where: { min: 3, max: 3, run: ([list, key, value], { timezone }) => toList(list).filter(item => isEqual(readKey(item, key), value, timezone)) },

		now: { min: 0, max: 0, run: (_, { now }) => now() },
		today: { min: 0, max: 0, run: (_, context) => zoned(context.now(), context).startOf('day').toJSDate() },
		date: {
			min: 1,
			max: 2,
			run: ([value, format], { timezone }) => {
				if (format === undefined) return toDate(value, timezone);
				if (!NUMERIC_DATE_FORMAT.test(String(format))) throw new Error(`Unsupported date format ${describe(format)}`);
				const parsed = DateTime.fromFormat(toText(value, timezone).trim().slice(0, 100), String(format), { zone: timezone });
				if (!parsed.isValid) throw new Error(`${describe(value)} does not match the format ${describe(format)}`);
				return parsed.toJSDate();
			}
		},
		formatDate: {
			min: 2,
			max: 3,
			run: ([value, format, locale], context) =>
				zoned(value, context).setLocale(locale === undefined ? context.locale : String(locale)).toFormat(String(format))
		},
		dateAdd: {
			min: 3,
			max: 3,
			run: ([value, amount, unit], context) => toDate(zoned(value, context).plus({ [toUnit(unit)]: toInteger(amount) }).toJSDate(), context.timezone)
		},
		dateDiff: {
			min: 3,
			max: 3,
			run: ([from, to, unit], context) => {
				const name = toUnit(unit);
				return Math.trunc(zoned(to, context).diff(zoned(from, context), name).as(name));
			}
		},
		startOf: { min: 2, max: 2, run: ([value, unit], context) => zoned(value, context).startOf(toUnit(unit)).toJSDate() },
		isBefore: { min: 2, max: 2, run: ([left, right], { timezone }) => compare(toDate(left, timezone), right, timezone) < 0 }
	})
);

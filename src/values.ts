import { Decimal as BaseDecimal } from 'decimal.js';
import { DateTime } from 'luxon';

export const Decimal = BaseDecimal.clone({ precision: 40, toExpPos: 1001, toExpNeg: -1001, defaults: true });
export type Decimal = BaseDecimal;

const MAX_EXPONENT = 1000;
const MAX_NUMERIC_TEXT_LENGTH = 1100;
const MAX_TEXT_LENGTH = 1_000_000;
const NUMERIC_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

const isNumeric = (value: unknown) =>
	typeof value === 'number' ||
	typeof value === 'bigint' ||
	BaseDecimal.isDecimal(value) ||
	(typeof value === 'string' && value.length <= MAX_NUMERIC_TEXT_LENGTH && NUMERIC_TEXT.test(value.trim()));

export const describe = (value: unknown) => {
	if (value === null || value === undefined) return 'an empty value';
	if (Array.isArray(value)) return 'a list';
	if (value instanceof Date) return 'a date';
	if (typeof value === 'object') return 'an object';
	return JSON.stringify(String(value).slice(0, 40));
};

export const assertTextLength = (length: number) => {
	if (length > MAX_TEXT_LENGTH) throw new Error('Text is too long');
};

export const toNumber = (value: unknown): Decimal => {
	if (!isNumeric(value)) throw new Error(`Expected a number, got ${describe(value)}`);
	const number = new Decimal(typeof value === 'string' ? value.trim() : String(value));
	if (!number.isFinite() || Math.abs(number.e) > MAX_EXPONENT) throw new Error('Number is out of range');
	return number;
};

export const toInteger = (value: unknown) => {
	const number = toNumber(value);
	if (!number.isInteger() || number.abs().gt(Number.MAX_SAFE_INTEGER)) throw new Error(`Expected a whole number, got ${number}`);
	return number.toNumber();
};

export const toDate = (value: unknown, timezone: string): Date => {
	const date =
		value instanceof Date
			? DateTime.fromJSDate(value)
			: typeof value === 'string' && value.length <= 40 && ISO_DATE.test(value.trim())
				? DateTime.fromISO(value.trim(), { zone: timezone })
				: null;
	if (!date?.isValid) throw new Error(`Expected a date, got ${describe(value)}`);
	return date.toJSDate();
};

export const toList = (value: unknown): unknown[] => {
	if (!Array.isArray(value)) throw new Error(`Expected a list, got ${describe(value)}`);
	return value;
};

export const toText = (value: unknown, timezone: string): string => {
	if (value === null || value === undefined || typeof value === 'function') return '';
	if (typeof value === 'string') return value;
	if (value instanceof Date) return DateTime.fromJSDate(toDate(value, timezone), { zone: timezone }).toISO({ suppressMilliseconds: true })!;
	if (typeof value === 'number') return toNumber(value).toString();
	if (typeof value === 'object' && !BaseDecimal.isDecimal(value)) return JSON.stringify(value);
	return String(value);
};

export const isEmpty = (value: unknown) =>
	value === null ||
	value === undefined ||
	(typeof value === 'string' && value.trim() === '') ||
	(Array.isArray(value) && value.length === 0);

export const isTruthy = (value: unknown) => {
	if (typeof value === 'boolean') return value;
	if (typeof value !== 'string' && isNumeric(value)) return !toNumber(value).isZero();
	return !isEmpty(value);
};

export const isEqual = (left: unknown, right: unknown, timezone: string) => {
	if (left instanceof Date || right instanceof Date) {
		try {
			return toDate(left, timezone).getTime() === toDate(right, timezone).getTime();
		} catch {
			return false;
		}
	}
	const isNumberInvolved = typeof left !== 'string' || typeof right !== 'string';
	if (isNumberInvolved && isNumeric(left) && isNumeric(right)) return toNumber(left).eq(toNumber(right));
	return (left ?? null) === (right ?? null);
};

export const compare = (left: unknown, right: unknown, timezone: string) => {
	if (left instanceof Date || right instanceof Date) return toDate(left, timezone).getTime() - toDate(right, timezone).getTime();
	return toNumber(left).cmp(toNumber(right));
};

export const readKey = (object: unknown, key: unknown): unknown => {
	if (object === null || typeof object !== 'object' || object instanceof Date || BaseDecimal.isDecimal(object)) return null;
	if (typeof key !== 'string' && !isNumeric(key)) return null;
	const name = String(key);
	const value = Object.hasOwn(object, name) ? (object as Record<string, unknown>)[name] : null;
	return typeof value === 'function' ? null : (value ?? null);
};

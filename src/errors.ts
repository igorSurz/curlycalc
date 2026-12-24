export class FormulaError extends Error {
	readonly position: number;

	constructor(message: string, position: number) {
		super(`${message} at position ${position}`);
		this.name = 'FormulaError';
		this.position = position;
	}
}

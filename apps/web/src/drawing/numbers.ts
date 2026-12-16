/**
 * How the editor writes a number into the file. One rule for every tool, so
 * an outline, a path, a shape and a text box written from the same point say
 * the same thing.
 */

/** A number rounded to `decimals`, with `-0` made `0` so it never prints a sign. */
export const roundTo = (n: number, decimals: number): number => {
	const factor = 10 ** decimals;
	const rounded = Math.round(n * factor) / factor;
	return rounded === 0 ? 0 : rounded;
};

/**
 * A coordinate's value as the editor writes one: two decimals, finer than a
 * screen pixel at any zoom the editor offers, and never `-0`.
 */
export const rounded = (n: number): number => roundTo(n, 2);

/** A coordinate as the editor writes one (`rounded`), as text, with no trailing zeros. */
export const coordinate = (n: number): string => String(rounded(n));

/** A number's digits as SVG writes them, after any sign: `12`, `1.5`, `.5`, `1e-3`. */
const DIGITS = String.raw`(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;

/** The source of a pattern for a number as SVG writes it, signed either way; each user builds its own `RegExp`, with its own flags. */
export const NUMBER_SOURCE = `[+-]?${DIGITS}`;

/**
 * The same, with a minus sign alone: for text the editor wrote itself, which
 * never has a `+`, read where a `+` would be kept apart from the number.
 */
export const MINUS_NUMBER_SOURCE = `-?${DIGITS}`;

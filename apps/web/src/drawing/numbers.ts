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

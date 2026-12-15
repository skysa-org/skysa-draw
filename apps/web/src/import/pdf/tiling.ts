import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

import type { Operators } from './marked.js';
import { type Tiling, tilingOf } from './svg.js';

/**
 * A PDF page's tiling patterns (`page.ts`): each cell, an operator list of
 * its own inside the page's, is walked as the page is and written once in
 * each layer that paints with it, however many shapes do. A cell is known by
 * what it holds rather than by pdf.js's object, which it sends afresh with
 * each `scn`: Illustrator sets a pattern again for every shape it fills.
 */

/**
 * How deep patterns nest, a cell painting with a pattern whose cell paints
 * with another, before the deepest is left out and said: Illustrator nests
 * them one or two deep.
 */
export const MAX_CELL_DEPTH = 8;

/**
 * How many copies of a cell one tile of its pattern draws: one where its box
 * is its steps, as Illustrator writes them, and a few where the box reaches
 * past them into the tiles beside it. Past this a pattern is left out.
 */
const MAX_COPIES = 64;

/** A cell of the page's: its number among them, in the order they are first set, and its operators. */
export type Cell = Readonly<{ number: number; operators: Operators }>;

/** Each cell's text, made once a cell: a typed array as its numbers. */
const fingerprints = new WeakMap<object, string>();

const fingerprintOf = (cell: Operators): string => {
	const known = fingerprints.get(cell);
	if (known !== undefined) return known;
	const made = JSON.stringify([cell.fnArray, cell.argsArray], (_key, value: unknown) =>
		ArrayBuffer.isView(value) && !(value instanceof DataView)
			? Array.from(value as unknown as ArrayLike<number>)
			: value
	);
	fingerprints.set(cell, made);
	return made;
};

/** What a cell is known by: what it holds, and whether it paints in its own colours. */
export const cellKey = (pattern: Tiling): string =>
	`${pattern.uncoloured ? 'u' : 'c'}${fingerprintOf(pattern.cell)}`;

const argumentsAt = (operators: Operators, index: number): readonly unknown[] => {
	const args: unknown = operators.argsArray[index];
	return Array.isArray(args) ? args : [];
};

/** The tiling patterns an operator list sets, in its order. */
const patternsIn = (operators: Operators): readonly Tiling[] =>
	operators.fnArray.flatMap((fn, index) => {
		if (fn !== OPS.setFillColorN && fn !== OPS.setStrokeColorN) return [];
		const pattern = tilingOf(argumentsAt(operators, index));
		return pattern === undefined ? [] : [pattern];
	});

/**
 * Every cell the page paints with, its cells' cells too, by `cellKey`,
 * numbered in the order they are first set, depth first: the reader reads
 * what they paint before the walk, and the walk finds them by the same
 * numbers. A cell deeper than `MAX_CELL_DEPTH` is not one.
 */
export const cellsOf = (operators: Operators): ReadonlyMap<string, Cell> => {
	const visit = (
		list: Operators,
		depth: number,
		found: ReadonlyMap<string, Cell>
	): ReadonlyMap<string, Cell> =>
		depth >= MAX_CELL_DEPTH
			? found
			: patternsIn(list).reduce<ReadonlyMap<string, Cell>>((sofar, pattern) => {
					const key = cellKey(pattern);
					if (sofar.has(key)) return sofar;
					const added = new Map([
						...sofar,
						[key, { number: sofar.size, operators: pattern.cell }] as const,
					]);
					return visit(pattern.cell, depth + 1, added);
				}, found);
	return visit(operators, 0, new Map());
};

/** How many operators the cells hold together, for the page's limit. */
export const cellOperators = (cells: ReadonlyMap<string, Cell>): number =>
	[...cells.values()].reduce((sum, cell) => sum + cell.operators.fnArray.length, 0);

/**
 * Where a tile of the pattern draws its cell: at no offset, and beside it
 * where the cell's box reaches into the tiles around, each copy clipped to
 * the box, as PDF paints each copy; `undefined` past `MAX_COPIES`.
 */
export const copiesOf = (pattern: Tiling): readonly (readonly [number, number])[] | undefined => {
	const [x0, y0, x1, y1] = pattern.box;
	const xStep = Math.abs(pattern.xStep);
	const yStep = Math.abs(pattern.yStep);
	// The copies whose box overlaps the tile, [0, step) each way.
	const along = (low: number, high: number, step: number): readonly number[] => {
		const first = Math.floor(-high / step) + 1;
		const last = Math.ceil((step - low) / step) - 1;
		return last < first || last - first >= MAX_COPIES
			? []
			: Array.from({ length: last - first + 1 }, (_, at) => (first + at) * step);
	};
	const xs = along(x0, x1, xStep);
	const ys = along(y0, y1, yStep);
	if (xs.length === 0 || ys.length === 0 || xs.length * ys.length > MAX_COPIES) {
		return undefined;
	}
	return ys.flatMap((dy) => xs.map((dx) => [dx, dy] as const));
};

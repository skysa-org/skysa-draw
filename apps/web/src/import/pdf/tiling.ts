import { cell } from '@skysa/storage';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { ImportRefused } from '../formats.js';
import { MAX_DEPTH, type Operators } from './marked.js';
import { type Tiling, tilingOf } from './svg.js';

/**
 * A PDF page's tiling patterns (`page.ts`): each cell, an operator list of
 * its own inside the page's, is walked as the page is and written once in
 * each layer that paints with it, however many shapes do, since Illustrator
 * sets a pattern again for every shape it fills (`cellsOf`).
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

/** A cell of the page's: its number among them, in the order they are found, and its operators. */
type Cell = Readonly<{ number: number; operators: Operators }>;

/**
 * The page's cells, found once a page and handed to the reader and the walk
 * both, so they number them alike: each by what it is (`keyOf`), and how many
 * operators they hold together, each list once.
 */
export type Cells = Readonly<{
	byKey: ReadonlyMap<string, Cell>;
	/** What a pattern's cell is known by: its content, its box, and whether it paints in its own colours; `undefined` for one not found. */
	keyOf: (pattern: Tiling) => string | undefined;
	operators: number;
}>;

const argumentsAt = (operators: Operators, index: number): readonly unknown[] => {
	const args: unknown = operators.argsArray[index];
	return Array.isArray(args) ? args : [];
};

const isPaintOperator = (fn: number | undefined): boolean =>
	fn === OPS.setFillColorN || fn === OPS.setStrokeColorN;

/** The tiling patterns an operator list sets, in its order. */
const patternsIn = (operators: Operators): readonly Tiling[] =>
	operators.fnArray.flatMap((fn, index) => {
		if (!isPaintOperator(fn)) return [];
		const pattern = tilingOf(argumentsAt(operators, index));
		return pattern === undefined ? [] : [pattern];
	});

/** A typed array, a path's numbers, as its numbers. */
const plainNumbers = (_key: string, value: unknown): unknown =>
	ArrayBuffer.isView(value) && !(value instanceof DataView)
		? Array.from(value as unknown as ArrayLike<number>)
		: value;

/**
 * Every cell the page paints with, its cells' cells too, each operator list
 * read once however often it is set: pdf.js hands one list over for a
 * pattern set twice, and a cell that paints with another twice, nested, would
 * otherwise be read twice as often at each depth down. A cell is known by
 * what it holds rather than by pdf.js's object, which it sends afresh in each
 * part of the operator list: its operators as text, a nested pattern in them
 * by the number of what its cell holds, so no text holds another's; with its
 * box, which clips it, and whether it is coloured. Each list sent is read
 * as text once, which is linear in what pdf.js sent, and each content's
 * operators are counted once however often it is sent. Refuses as too large
 * a page whose cells hold more than `budget` operators, or nest past
 * `MAX_DEPTH`.
 */
export const cellsOf = (operators: Operators, budget: number): Cells => {
	/** Each content's number, by its text. */
	const contents = new Map<string, number>();
	/** Each list's content's number, by its operators' array, which is the list's own. */
	const listed = new WeakMap<object, number>();
	const byKey = new Map<string, Cell>();
	const counted = cell(0);
	const keyFor = (pattern: Tiling, content: number): string =>
		`${pattern.uncoloured ? 'u' : 'c'}${pattern.box.join(' ')}:${String(content)}`;
	const contentOf = (list: Operators, depth: number): number => {
		const known = listed.get(list.fnArray);
		if (known !== undefined) return known;
		if (depth > MAX_DEPTH) throw new ImportRefused('too-large');
		const args = list.fnArray.map((fn, index) => {
			const pattern = isPaintOperator(fn) ? tilingOf(argumentsAt(list, index)) : undefined;
			return pattern === undefined
				? list.argsArray[index]
				: ['cell', keyFor(pattern, found(pattern, depth + 1))];
		});
		const text = JSON.stringify([list.fnArray, args], plainNumbers);
		const was = contents.get(text);
		// Counted where its content is new: a list sent again, in another part of the operator list, holds nothing more.
		counted.current += was === undefined ? list.fnArray.length : 0;
		if (counted.current > budget) throw new ImportRefused('too-large');
		const content = was ?? contents.size;
		contents.set(text, content);
		listed.set(list.fnArray, content);
		return content;
	};
	/** A pattern's cell found, numbered where it is new; its content's number. */
	const found = (pattern: Tiling, depth: number): number => {
		const content = contentOf(pattern.cell, depth);
		const key = keyFor(pattern, content);
		if (!byKey.has(key)) byKey.set(key, { number: byKey.size, operators: pattern.cell });
		return content;
	};
	patternsIn(operators).forEach((pattern) => found(pattern, 1));
	return {
		byKey,
		keyOf: (pattern) => {
			const content = listed.get(pattern.cell.fnArray);
			return content === undefined ? undefined : keyFor(pattern, content);
		},
		operators: counted.current,
	};
};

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

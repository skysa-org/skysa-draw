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

/**
 * The most of cells' lists read in a page, in elements (`sizeOf`): one an
 * operator, one each element of an array or typed array among its
 * arguments, a path's numbers among them, and one each character of a
 * string, at any depth, so whatever comparing or writing them walks is
 * counted before it is walked. Every list pdf.js
 * sends counted, a pattern's sent afresh in each thousand operators of the
 * page included: four times a page's operators (`PAGE_LIMITS.operators`,
 * which this is not imported from, `walk.ts` importing this). An ordinary
 * page reads a fraction of it; past it the page is refused as too large, so
 * what reading them costs is bounded however the page repeats one, and
 * however large its arguments.
 */
export const CELL_READ_LIMIT = 8_000_000;

/**
 * What reading an argument costs, in elements: each element of an array or
 * typed array in it, each value of an object and each character of a
 * string, at any depth, as comparing it or writing it as text walks it, a
 * typed array's length taken, not its numbers read one by one. Past
 * `budget` it stops looking and answers more than it, so what finding the
 * cost costs is bounded by what is left to spend, however deep or wide the
 * argument.
 */
const sizeOf = (value: unknown, budget: number): number => {
	if (typeof value === 'string') return value.length;
	if (typeof value !== 'object' || value === null) return 0;
	if (ArrayBuffer.isView(value)) {
		return value instanceof DataView ? value.byteLength : numbersOf(value).length;
	}
	const values: readonly unknown[] = Array.isArray(value) ? value : Object.values(value);
	return values.reduce<number>(
		(sum, each) => (sum > budget ? sum : sum + sizeOf(each, budget - sum)),
		values.length
	);
};

/** A typed array's numbers. */
const numbersOf = (value: object): ArrayLike<number> => value as unknown as ArrayLike<number>;

/** Whether `a` and `b` would be written as the same text (`plainNumbers`): where this says not, they are written to be sure. */
const same = (a: unknown, b: unknown): boolean => {
	if (a === b) return true;
	if (Array.isArray(a)) {
		return (
			Array.isArray(b) &&
			a.length === b.length &&
			a.every((x: unknown, at) => x === b[at] || same(x, b[at]))
		);
	}
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
		return Object.is(a, b);
	}
	if (Array.isArray(b)) return false;
	if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
		if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b)) return false;
		if (a instanceof DataView || b instanceof DataView) return false;
		const [left, right] = [numbersOf(a), numbersOf(b)];
		return (
			left.length === right.length &&
			Array.prototype.every.call(left, (x: number, at: number) => Object.is(x, right[at]))
		);
	}
	const [left, right] = [Object.keys(a), Object.keys(b)];
	return (
		left.length === right.length &&
		left.every(
			(key, at) =>
				key === right[at] &&
				same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
		)
	);
};

/**
 * A cell of the page's: its number among them, in the order they are found,
 * its operators, and what walking it costs, in elements (`sizeOf`): its
 * operators and their arguments, a nested pattern's but its list, which is
 * walked, and charged, as a cell of its own.
 */
type Cell = Readonly<{ number: number; operators: Operators; size: number }>;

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
 * by its own arguments, its colour, matrix and steps, and the number of what
 * its cell holds in place of its list, so no text holds another's; with its
 * box, which clips it, and whether it is coloured. Each list sent is read
 * once, against the last read of its length before it is written as text,
 * and each content's operators are counted once however often it is sent.
 * Refuses as too large a page whose cells hold more than `budget`
 * operators, whose lists sent cost more than `CELL_READ_LIMIT` to read, their
 * arguments counted, or that nest
 * past `MAX_DEPTH`.
 */
export const cellsOf = (operators: Operators, budget: number): Cells => {
	/** Each content's number, by its text. */
	const contents = new Map<string, number>();
	/** What reading each content costs, in elements, by its number: what walking it costs in each layer (`Cell`). */
	const sizes = new Map<number, number>();
	/** Each list's content's number, by its operators' array, which is the list's own. */
	const listed = new WeakMap<object, number>();
	const byKey = new Map<string, Cell>();
	const counted = cell(0);
	const read = cell(0);
	/** The last list read of each length: its operators, its arguments as read, and its content's number. */
	const lastOfLength = new Map<
		number,
		Readonly<{ fnArray: ArrayLike<number>; args: readonly unknown[]; content: number }>
	>();
	const keyFor = (pattern: Tiling, content: number): string =>
		`${pattern.uncoloured ? 'u' : 'c'}${pattern.box.join(' ')}:${String(content)}`;
	const contentOf = (list: Operators, depth: number): number => {
		const known = listed.get(list.fnArray);
		if (known !== undefined) return known;
		if (depth > MAX_DEPTH) throw new ImportRefused('too-large');
		// Every list read counted, sent again or not, before it is read: its operators and their arguments, a nested pattern's list but its own.
		const left = CELL_READ_LIMIT - read.current;
		const size = list.fnArray.reduce((sum, fn, index) => {
			if (sum > left) return sum;
			const own = argumentsAt(list, index);
			const nested = isPaintOperator(fn) && tilingOf(own) !== undefined;
			const argument = nested ? [...own.slice(0, 2), ...own.slice(3)] : list.argsArray[index];
			return sum + 1 + sizeOf(argument, left - sum);
		}, 0);
		read.current += size;
		if (read.current > CELL_READ_LIMIT) throw new ImportRefused('too-large');
		const args = !list.fnArray.some(isPaintOperator)
			? list.argsArray
			: list.fnArray.map((fn, index) => {
					const pattern = isPaintOperator(fn)
						? tilingOf(argumentsAt(list, index))
						: undefined;
					if (pattern === undefined) return list.argsArray[index];
					// Its own arguments, colour, matrix, box and steps among them, kept: only its list is known by its key.
					const own = argumentsAt(list, index);
					return [
						'cell',
						keyFor(pattern, found(pattern, depth + 1)),
						...own.slice(0, 2),
						...own.slice(3),
					];
				});
		// The same list sent again in another part of the page is the last of its length, and need not be written as text.
		const last = lastOfLength.get(list.fnArray.length);
		const again =
			last !== undefined &&
			list.fnArray.every((fn, at) => fn === last.fnArray[at]) &&
			same(args, last.args)
				? last.content
				: undefined;
		const text = again === undefined ? JSON.stringify([list.fnArray, args], plainNumbers) : '';
		const was = again ?? contents.get(text);
		// Counted where its content is new: a list sent again, in another part of the operator list, holds nothing more.
		counted.current += was === undefined ? list.fnArray.length : 0;
		if (counted.current > budget) throw new ImportRefused('too-large');
		const content = was ?? contents.size;
		if (was === undefined) contents.set(text, content);
		if (!sizes.has(content)) sizes.set(content, size);
		lastOfLength.set(list.fnArray.length, { fnArray: list.fnArray, args, content });
		listed.set(list.fnArray, content);
		return content;
	};
	/** A pattern's cell found, numbered where it is new; its content's number. */
	const found = (pattern: Tiling, depth: number): number => {
		const content = contentOf(pattern.cell, depth);
		const key = keyFor(pattern, content);
		if (!byKey.has(key)) {
			byKey.set(key, {
				number: byKey.size,
				operators: pattern.cell,
				size: sizes.get(content) ?? pattern.cell.fnArray.length,
			});
		}
		return content;
	};
	const patterns = patternsIn(operators);
	// The lists the page sends, each once, counted before any is read: a page whose cells' copies alone pass the limit is refused at once.
	const sent = [...new Set(patterns.map((pattern) => pattern.cell.fnArray))];
	if (sent.reduce((sum, list) => sum + list.length, 0) > CELL_READ_LIMIT) {
		throw new ImportRefused('too-large');
	}
	patterns.forEach((pattern) => found(pattern, 1));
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

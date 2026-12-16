import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

import { refusalOf } from '../../src/import/formats.js';
import type { Operators } from '../../src/import/pdf/marked.js';
import { PAGE_LIMITS } from '../../src/import/pdf/page.js';
import { CELL_READ_LIMIT, cellsOf } from '../../src/import/pdf/tiling.js';
import { patternedPath, patternedShapes } from './pdf.js';

/** A page's patterns' cells found, each once, however they are set and nested. */

const pattern = (cell: Operators, box = [0, 0, 10, 10]) => [
	'TilingPattern',
	null,
	cell,
	[1, 0, 0, 1, 0, 0],
	box,
	10,
	10,
	1,
	1,
	false,
];

const filled: Operators = {
	fnArray: [OPS.constructPath, OPS.fill],
	argsArray: [[OPS.fill, [new Float32Array([0, 0, 0, 1, 1, 0])], null], null],
};

describe('the cells of a page', () => {
	it('reads a list pdf.js shares between patterns once, however deep they nest', () => {
		// Each cell paints with the one inside it twice, the same list both times:
		// read as text whole each time, the 22nd would be 2^22 copies of the first.
		const deepest = Array.from({ length: 22 }).reduce<Operators>((inner) => {
			const ir = pattern(inner);
			return {
				fnArray: [OPS.setFillColorN, OPS.fill, OPS.setFillColorN, OPS.fill],
				argsArray: [ir, null, ir, null],
			};
		}, filled);
		const page: Operators = { fnArray: [OPS.setFillColorN], argsArray: [pattern(deepest)] };
		const started = Date.now();
		const cells = cellsOf(page, 1_000_000);
		expect(Date.now() - started).toBeLessThan(2_000);
		expect(cells.byKey.size).toBe(23);
		expect(cells.operators).toBe(2 + 22 * 4);
	});

	it('finds thousands of patterns in time that grows with them, not with their square', () => {
		const count = 20_000;
		const page: Operators = {
			fnArray: Array.from({ length: count }, () => OPS.setFillColorN),
			argsArray: Array.from({ length: count }, (_, at) =>
				pattern({ fnArray: [OPS.setLineWidth], argsArray: [[at]] })
			),
		};
		const started = Date.now();
		expect(cellsOf(page, 1_000_000).byKey.size).toBe(count);
		expect(Date.now() - started).toBeLessThan(3_000);
	});

	it('knows the same cell set again by what it holds, and one of another box as another', () => {
		const copy = (): Operators => ({
			fnArray: [...filled.fnArray],
			argsArray: [...filled.argsArray],
		});
		const [first, again, boxed] = [
			pattern(copy()),
			pattern(copy()),
			pattern(copy(), [0, 0, 3, 3]),
		];
		const cells = cellsOf(
			{
				fnArray: [OPS.setFillColorN, OPS.setFillColorN, OPS.setFillColorN],
				argsArray: [first, again, boxed],
			},
			1_000
		);
		expect(cells.byKey.size).toBe(2);
		// Its operators counted once, though pdf.js sent them three times.
		expect(cells.operators).toBe(filled.fnArray.length);
	});

	it('costs a cell what reading it walks, its arguments with its operators, for each layer to charge', () => {
		const long: Operators = {
			fnArray: [OPS.constructPath, OPS.fill],
			argsArray: [[OPS.fill, [new Float32Array(300_000)], null], null],
		};
		const page: Operators = {
			fnArray: [OPS.setFillColorN, OPS.setFillColorN],
			argsArray: [pattern(filled), pattern(long, [0, 0, 5, 5])],
		};
		const sizes = [...cellsOf(page, 1_000).byKey.values()].map((each) => each.size);
		// Two operators each; the path's three arguments, its list of one and its numbers.
		expect(sizes).toEqual([2 + 3 + 1 + 6, 2 + 3 + 1 + 300_000]);
	});

	it('is refused as too large where its cells hold more operators than the page may', () => {
		const big: Operators = {
			fnArray: Array.from({ length: 50 }, () => OPS.setLineWidth),
			argsArray: Array.from({ length: 50 }, () => [1]),
		};
		const page: Operators = { fnArray: [OPS.setFillColorN], argsArray: [pattern(big)] };
		expect(() => cellsOf(page, 49)).toThrow();
		try {
			cellsOf(page, 49);
		} catch (error) {
			expect(refusalOf(error)).toBe('too-large');
		}
		expect(cellsOf(page, 50).byKey.size).toBe(1);
	});

	it('reads no more of its cells’ lists than four pages’ operators, however often pdf.js sends one', () => {
		expect(CELL_READ_LIMIT).toBe(4 * PAGE_LIMITS.operators);
		// A cell that sets a pattern a hundred times, each a list of its own of the same 100,000 operators: one content, read a hundred times.
		const size = 100_000;
		const inner = (): Operators => ({
			fnArray: Array.from({ length: size }, () => OPS.setLineWidth),
			argsArray: Array.from({ length: size }, () => [1]),
		});
		const outer: Operators = {
			fnArray: Array.from({ length: 100 }, () => OPS.setFillColorN),
			argsArray: Array.from({ length: 100 }, () => pattern(inner())),
		};
		const page: Operators = { fnArray: [OPS.setFillColorN], argsArray: [pattern(outer)] };
		const started = Date.now();
		expect(() => cellsOf(page, PAGE_LIMITS.operators)).toThrow(/too-large|ImportRefused/);
		// Read to the limit, each list against the last: a second or so, not the minute that reading each as text would take.
		expect(Date.now() - started).toBeLessThan(5_000);
	});

	it('counts an argument however deep it nests and however long its strings, before comparing it', () => {
		// A marked-content property pdf.js passes on as the file has it: an array of numbers twenty arrays deep, and a long string.
		const numbers = Array.from({ length: 200_000 }, (_, at) => at);
		const deep = Array.from({ length: 20 }).reduce<unknown>((inner) => [inner], numbers);
		const text = 'x'.repeat(200_000);
		const tagged = (argument: unknown): Operators => ({
			fnArray: [OPS.beginMarkedContentProps, OPS.endMarkedContent, OPS.setLineWidth],
			argsArray: [['Span', argument], null, [1]],
		});
		const sentOften = (argument: () => unknown): Operators => ({
			fnArray: Array.from({ length: 100 }, () => OPS.setFillColorN),
			argsArray: Array.from({ length: 100 }, () => pattern(tagged(argument()))),
		});
		const pageOf = (cell: Operators): Operators => ({
			fnArray: [OPS.setFillColorN],
			argsArray: [pattern(cell)],
		});
		const started = Date.now();
		// A hundred copies of each is twenty million elements, past the eight million it reads.
		expect(() =>
			cellsOf(pageOf(sentOften(() => structuredClone(deep))), PAGE_LIMITS.operators)
		).toThrow(/too-large|ImportRefused/);
		expect(() => cellsOf(pageOf(sentOften(() => `${text}`)), PAGE_LIMITS.operators)).toThrow(
			/too-large|ImportRefused/
		);
		expect(Date.now() - started).toBeLessThan(5_000);
		// Sent once, either is well within it.
		expect(cellsOf(pageOf(tagged(deep)), PAGE_LIMITS.operators).byKey.size).toBe(1);
	});
});

describe('the cells of a page as pdf.js sends them, in parts of a thousand operators', () => {
	const operatorsOf = async (bytes: Uint8Array): Promise<Operators> => {
		const task = getDocument({ data: bytes, verbosity: 0 });
		const operators = await (await (await task.promise).getPage(1)).getOperatorList();
		await task.destroy();
		return operators;
	};
	const cellsIn = (operators: Operators) => {
		const started = Date.now();
		const found = (() => {
			try {
				return cellsOf(operators, PAGE_LIMITS.operators - operators.fnArray.length);
			} catch (error) {
				return refusalOf(error);
			}
		})();
		return { found, took: Date.now() - started };
	};

	it('finds a cell sent again in each part once, and counts it once', async () => {
		// 40,000 operators in each of eighty parts, and 2,500 in each of five hundred.
		const [large, many] = [
			cellsIn(await operatorsOf(patternedShapes(40_000, 40_000))),
			cellsIn(await operatorsOf(patternedShapes(250_000, 2_500))),
		];
		expect(typeof large.found === 'string' ? large.found : large.found.operators).toBe(40_002);
		expect(typeof many.found === 'string' ? many.found : many.found.operators).toBe(2_502);
	}, 60_000);

	it('is refused at once where the parts’ copies of a cell are more than it reads', async () => {
		// 150,000 operators in each of eighty parts: twelve million.
		const { found, took } = cellsIn(await operatorsOf(patternedShapes(40_000, 150_000)));
		expect(found).toBe('too-large');
		expect(took).toBeLessThan(2_000);
	}, 60_000);

	it('counts a cell’s arguments as it reads them: one long path is many numbers, not two operators', async () => {
		// One path of 100,000 lines in each of forty parts: two operators each, and twelve million numbers.
		const { found, took } = cellsIn(await operatorsOf(patternedPath(20_000, 100_000)));
		expect(found).toBe('too-large');
		expect(took).toBeLessThan(2_000);
		// The same path in a few parts is read.
		const few = cellsIn(await operatorsOf(patternedPath(2_000, 100_000)));
		expect(typeof few.found === 'string' ? few.found : few.found.byKey.size).toBe(1);
	}, 60_000);
});

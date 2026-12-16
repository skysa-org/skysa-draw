import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

import { refusalOf } from '../../src/import/formats.js';
import type { Operators } from '../../src/import/pdf/marked.js';
import { cellsOf } from '../../src/import/pdf/tiling.js';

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
});

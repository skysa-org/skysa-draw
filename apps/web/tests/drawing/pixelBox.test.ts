import { describe, expect, it } from 'vitest';

import { surfacePixelBox, wholePixelsWithin } from '../../src/drawing/tools/raster/pixelBox.js';

/** A box as the whole pixels of a canvas it covers (`pixelBox.ts`). */

describe('wholePixelsWithin', () => {
	it('floors the left and top, ceils the right and bottom', () => {
		expect(wholePixelsWithin({ x: 1.5, y: 2.2, width: 3, height: 1.1 }, 100, 100)).toEqual({
			x: 1,
			y: 2,
			width: 4,
			height: 2,
		});
	});

	it('keeps the box inside the canvas, and is none where nothing is left', () => {
		expect(wholePixelsWithin({ x: -5, y: -5, width: 20, height: 20 }, 10, 8)).toEqual({
			x: 0,
			y: 0,
			width: 10,
			height: 8,
		});
		expect(wholePixelsWithin({ x: 10, y: 0, width: 5, height: 5 }, 10, 10)).toBeUndefined();
		expect(wholePixelsWithin({ x: 2, y: 2, width: 0, height: 0 }, 10, 10)).toBeUndefined();
		expect(
			wholePixelsWithin({ x: Number.NaN, y: 0, width: 1, height: 1 }, 10, 10)
		).toBeUndefined();
	});
});

describe('surfacePixelBox', () => {
	const surface = (toPixel: (x: number, y: number) => readonly [number, number]) => ({
		canvas: { width: 50, height: 40 },
		toPixel,
	});

	it('maps the corners and boxes them in whole pixels', () => {
		const doubled = surface((x, y) => [x * 2, y * 2]);
		expect(surfacePixelBox(doubled, { x: 1.25, y: 1, width: 2, height: 3 })).toEqual({
			x: 2,
			y: 2,
			width: 5,
			height: 6,
		});
	});

	it('boxes a turned map by all four corners, inside the pixels', () => {
		const turned = surface((x, y) => [-y + 10, x]);
		expect(surfacePixelBox(turned, { x: 0, y: 0, width: 20, height: 5 })).toEqual({
			x: 5,
			y: 0,
			width: 5,
			height: 20,
		});
		expect(surfacePixelBox(turned, { x: 100, y: 0, width: 5, height: 5 })).toBeUndefined();
	});
});

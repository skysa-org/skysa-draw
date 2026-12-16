import { describe, expect, it } from 'vitest';

import {
	colorDistance,
	dabStrength,
	floodFill,
	floodFrom,
	parseColor,
	pixelGrid,
	placePicture,
	type Rgba,
	smudgeDab,
	stampsAlong,
	stampSpacing,
	toCss,
} from '../../src/drawing/tools/raster/pixels.js';

/**
 * The arithmetic of a raster layer (docs/ARCHITECTURE.md §3, "Layers"), which
 * needs no canvas: the pixel grid, the brush's stamps, the flood fill, the
 * smudge's dab, the colors, and where a picture from elsewhere sits in its box.
 */

describe('pixelGrid', () => {
	it('is one pixel per user unit while the longer side fits RASTER_MAX_SIDE', () => {
		expect(pixelGrid({ width: 1600, height: 1000 })).toEqual({
			ppu: 1,
			width: 1600,
			height: 1000,
		});
		expect(pixelGrid({ width: 4096, height: 10 })).toEqual({ ppu: 1, width: 4096, height: 10 });
	});

	it('has fewer pixels than units past it, the longer side at the limit', () => {
		expect(pixelGrid({ width: 10000, height: 5000 })).toEqual({
			ppu: 0.4096,
			width: 4096,
			height: 2048,
		});
		expect(pixelGrid({ width: 100, height: 400 }, 40)).toEqual({
			ppu: 0.1,
			width: 10,
			height: 40,
		});
	});

	it('is never smaller than a pixel', () => {
		expect(pixelGrid({ width: 0.2, height: 0.1 })).toEqual({ ppu: 1, width: 1, height: 1 });
	});
});

describe('stampSpacing', () => {
	it('is a fraction of the radius, and never under a pixel', () => {
		expect(stampSpacing(100)).toBe(15);
		expect(stampSpacing(2)).toBe(1);
	});
});

describe('stampsAlong', () => {
	it('places stamps at the spacing and carries the leftover into the next segment', () => {
		const first = stampsAlong({ x: 0, y: 0 }, { x: 0, y: 2.5 }, 1, 0);
		expect(first.stamps.map((p) => p.y)).toEqual([1, 2]);
		expect(first.carry).toBeCloseTo(0.5);

		const second = stampsAlong({ x: 0, y: 2.5 }, { x: 0, y: 5 }, 1, first.carry);
		expect(second.stamps.map((p) => p.y)).toEqual([3, 4, 5]);
		expect(second.carry).toBeCloseTo(0);
	});

	it('stamps nothing on a segment shorter than what is left to travel, and carries it', () => {
		const along = stampsAlong({ x: 0, y: 0 }, { x: 0.3, y: 0 }, 1, 0.2);
		expect(along.stamps).toEqual([]);
		expect(along.carry).toBeCloseTo(0.5);
	});

	it('follows the segment’s direction', () => {
		const along = stampsAlong({ x: 0, y: 0 }, { x: 3, y: 4 }, 2.5, 0);
		expect(along.stamps).toHaveLength(2);
		expect(along.stamps[0]?.x).toBeCloseTo(1.5);
		expect(along.stamps[0]?.y).toBeCloseTo(2);
		expect(along.stamps[1]?.x).toBeCloseTo(3);
		expect(along.stamps[1]?.y).toBeCloseTo(4);
	});

	it('is one stamp at the end for a spacing of nothing, rather than forever', () => {
		expect(stampsAlong({ x: 0, y: 0 }, { x: 5, y: 0 }, 0, 0)).toEqual({
			stamps: [{ x: 5, y: 0 }],
			carry: 0,
		});
	});
});

describe('colorDistance', () => {
	it('is 0 for the same color and 1 for the furthest two', () => {
		expect(colorDistance([10, 20, 30, 40], [10, 20, 30, 40])).toBe(0);
		expect(colorDistance([0, 0, 0, 0], [255, 255, 255, 255])).toBe(1);
	});

	it('counts every channel alike', () => {
		expect(colorDistance([0, 0, 0, 255], [255, 255, 255, 255])).toBeCloseTo(Math.sqrt(3) / 2);
		expect(colorDistance([0, 0, 0, 0], [0, 0, 0, 255])).toBeCloseTo(0.5);
	});
});

const RED: Rgba = [255, 0, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const CLEAR: Rgba = [0, 0, 0, 0];

/** A 4×4 picture: `rows` of colors, left to right, top to bottom. */
const picture = (rows: readonly (readonly Rgba[])[]): Uint8ClampedArray => {
	const data = new Uint8ClampedArray(16 * 4);
	rows.forEach((row, y) => row.forEach((rgba, x) => data.set(rgba, (y * 4 + x) * 4)));
	return data;
};

const pixelAt = (data: Uint8ClampedArray, x: number, y: number): Rgba => {
	const i = (y * 4 + x) * 4;
	return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, data[i + 3] ?? 0];
};

describe('floodFill', () => {
	// A red wall down the third column, so the left two columns and the right
	// one are two regions.
	const walled = () =>
		picture([
			[CLEAR, CLEAR, RED, CLEAR],
			[CLEAR, CLEAR, RED, CLEAR],
			[CLEAR, CLEAR, RED, CLEAR],
			[CLEAR, CLEAR, RED, CLEAR],
		]);

	it('fills the connected region of the seed’s color, in place, and nothing beyond it', () => {
		const data = walled();
		expect(floodFill(data, 4, 4, 0, 0, BLUE, 0)).toBe(8);
		for (let y = 0; y < 4; y += 1) {
			expect(pixelAt(data, 0, y)).toEqual(BLUE);
			expect(pixelAt(data, 1, y)).toEqual(BLUE);
			expect(pixelAt(data, 2, y)).toEqual(RED);
			expect(pixelAt(data, 3, y)).toEqual(CLEAR);
		}
	});

	it('is 4-connected: a diagonal does not join two regions', () => {
		const data = picture([
			[CLEAR, RED, RED, RED],
			[RED, CLEAR, RED, RED],
			[RED, RED, CLEAR, RED],
			[RED, RED, RED, CLEAR],
		]);
		floodFill(data, 4, 4, 0, 0, BLUE, 0);
		expect(pixelAt(data, 0, 0)).toEqual(BLUE);
		expect(pixelAt(data, 1, 1)).toEqual(CLEAR);
		expect(pixelAt(data, 2, 2)).toEqual(CLEAR);
	});

	it('takes colors within the tolerance with the seed, and leaves ones outside it', () => {
		const nearly: Rgba = [0, 0, 0, 10];
		const build = () =>
			picture([
				[CLEAR, nearly, RED, CLEAR],
				[CLEAR, CLEAR, RED, CLEAR],
				[CLEAR, CLEAR, RED, CLEAR],
				[CLEAR, CLEAR, RED, CLEAR],
			]);
		const strict = build();
		floodFill(strict, 4, 4, 0, 0, BLUE, 0);
		expect(pixelAt(strict, 1, 0)).toEqual(nearly);
		expect(pixelAt(strict, 0, 1)).toEqual(BLUE);

		const lenient = build();
		floodFill(lenient, 4, 4, 0, 0, BLUE, 0.05);
		expect(pixelAt(lenient, 1, 0)).toEqual(BLUE);
		expect(pixelAt(lenient, 2, 0)).toEqual(RED);

		const everything = build();
		expect(floodFill(everything, 4, 4, 0, 0, BLUE, 1)).toBe(16);
		expect(pixelAt(everything, 2, 0)).toEqual(BLUE);
		expect(pixelAt(everything, 3, 3)).toEqual(BLUE);
	});

	it('changes nothing, and says so, where the region is the fill color already', () => {
		const data = walled();
		const before = Array.from(data);
		expect(floodFill(data, 4, 4, 3, 0, CLEAR, 0)).toBe(0);
		expect(Array.from(data)).toEqual(before);
	});

	it('counts only the pixels whose color changed, where some were the fill color already', () => {
		const data = walled();
		expect(floodFill(data, 4, 4, 0, 0, RED, 1)).toBe(12);
		expect(pixelAt(data, 3, 3)).toEqual(RED);
	});

	it('fills nothing from a point outside the picture', () => {
		const data = walled();
		const before = Array.from(data);
		expect(floodFill(data, 4, 4, -1, 0, BLUE, 1)).toBe(0);
		expect(floodFill(data, 4, 4, 4, 0, BLUE, 1)).toBe(0);
		expect(floodFill(data, 4, 4, 0, 4.5, BLUE, 1)).toBe(0);
		expect(Array.from(data)).toEqual(before);
	});

	it('takes a fractional point as the pixel it falls in', () => {
		const data = walled();
		floodFill(data, 4, 4, 3.9, 2.2, BLUE, 0);
		expect(pixelAt(data, 3, 0)).toEqual(BLUE);
		expect(pixelAt(data, 0, 0)).toEqual(CLEAR);
	});

	it('takes a pixel outside the area as a wall, and fills nothing from a seed outside it', () => {
		// The area is the first column.
		const inFirstColumn = (index: number) => (index % 4 === 0 ? 1 : 0);
		const data = walled();
		expect(floodFill(data, 4, 4, 0, 0, BLUE, 0, inFirstColumn)).toBe(4);
		expect(pixelAt(data, 0, 3)).toEqual(BLUE);
		expect(pixelAt(data, 1, 0)).toEqual(CLEAR);

		const outside = walled();
		const before = Array.from(outside);
		expect(floodFill(outside, 4, 4, 1, 0, BLUE, 1, inFirstColumn)).toBe(0);
		expect(Array.from(outside)).toEqual(before);
	});

	it('lays its color down by how much the area covers each pixel, premultiplied', () => {
		// The first column wholly covered, the second a quarter: a feathered edge.
		const feathered = (index: number) => [1, 0.25, 0, 0][index % 4] ?? 0;
		const data = walled();
		expect(floodFill(data, 4, 4, 0, 0, BLUE, 0, feathered)).toBe(8);
		expect(pixelAt(data, 0, 1)).toEqual(BLUE);
		// A quarter of blue over transparency: blue, a quarter opaque, not darkened.
		expect(pixelAt(data, 1, 1)).toEqual([0, 0, 255, 64]);

		const opaque = picture([[[255, 255, 255, 255], CLEAR, CLEAR, CLEAR]]);
		floodFill(opaque, 4, 1, 0, 0, BLUE, 0, () => 0.5);
		expect(pixelAt(opaque, 0, 0)).toEqual([128, 128, 255, 255]);
	});
});

describe('smudgeDab', () => {
	/** A 3×3 region, every pixel one color. */
	const filled = (rgba: Rgba): Uint8ClampedArray => {
		const data = new Uint8ClampedArray(9 * 4);
		for (let i = 0; i < 9; i += 1) data.set(rgba, i * 4);
		return data;
	};
	const at3 = (data: Uint8ClampedArray, x: number, y: number): Rgba => {
		const i = (y * 3 + x) * 4;
		return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, data[i + 3] ?? 0];
	};
	/** A hard dab of radius 1 about the middle pixel's center: that pixel alone is inside it. */
	const dab = { width: 3, height: 3, cx: 1.5, cy: 1.5, radius: 1, hardness: 1, strength: 0.5 };

	it('lays what it picked up over what it lands on, by its strength, inside its radius only', () => {
		const under = filled(BLUE);
		expect(smudgeDab(filled(RED), under, dab)).toBe(true);
		expect(at3(under, 1, 1)).toEqual([128, 0, 128, 255]);
		expect(at3(under, 0, 0)).toEqual(BLUE);
		expect(at3(under, 1, 0)).toEqual(BLUE);
	});

	it('thins a color that transparency is pushed over, rather than darkening it', () => {
		const half = filled(RED);
		smudgeDab(filled(CLEAR), half, dab);
		expect(at3(half, 1, 1)).toEqual([255, 0, 0, 128]);

		const whole = filled(RED);
		smudgeDab(filled(CLEAR), whole, { ...dab, strength: 1 });
		expect(at3(whole, 1, 1)).toEqual(CLEAR);
	});

	it('fades toward a soft edge', () => {
		const under = filled(BLUE);
		smudgeDab(filled(RED), under, { ...dab, radius: 2, hardness: 0, strength: 1 });
		const middle = at3(under, 1, 1);
		const side = at3(under, 1, 0);
		const corner = at3(under, 0, 0);
		expect(middle[0]).toBe(255);
		expect(side[0]).toBeGreaterThan(corner[0]);
		expect(corner[0]).toBeGreaterThan(0);
		expect(corner[0]).toBeLessThan(255);
	});

	it('changes nothing the coverage leaves out, and says so', () => {
		const under = filled(BLUE);
		const before = Array.from(under);
		expect(smudgeDab(filled(RED), under, dab, filled(CLEAR))).toBe(false);
		expect(Array.from(under)).toEqual(before);
		expect(smudgeDab(filled(RED), under, dab, filled(RED))).toBe(true);
	});

	it('changes nothing at a strength of nothing, or where it carries the color it lands on', () => {
		const under = filled(BLUE);
		expect(smudgeDab(filled(RED), under, { ...dab, strength: 0 })).toBe(false);
		expect(smudgeDab(filled(BLUE), under, { ...dab, strength: 1 })).toBe(false);
		expect(at3(under, 1, 1)).toEqual(BLUE);
	});
});

describe('dabStrength', () => {
	it('keeps the strength over a radius, however many dabs it takes', () => {
		expect(dabStrength(0.5, 4, 4)).toBeCloseTo(0.5);
		expect(dabStrength(0.5, 1, 4) ** 4).toBeCloseTo(0.5);
		expect(dabStrength(0.25, 0.6, 4) ** (4 / 0.6)).toBeCloseTo(0.25);
	});

	it('is nothing at nothing and everything at full, and stays between', () => {
		expect(dabStrength(0, 1, 4)).toBe(0);
		expect(dabStrength(-1, 1, 4)).toBe(0);
		expect(dabStrength(1, 1, 4)).toBe(1);
		expect(dabStrength(2, 1, 4)).toBe(1);
		expect(dabStrength(0.5, 1, 0)).toBe(0);
	});
});

describe('parseColor', () => {
	it('reads the hex forms, short and long, with and without alpha', () => {
		expect(parseColor('#f00')).toEqual([255, 0, 0, 255]);
		expect(parseColor('#f008')).toEqual([255, 0, 0, 136]);
		expect(parseColor('#1A2B3C')).toEqual([26, 43, 60, 255]);
		expect(parseColor('#ff000080')).toEqual([255, 0, 0, 128]);
	});

	it('reads rgb() and rgba(), with commas or spaces, numbers or percentages', () => {
		expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3, 255]);
		expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3, 128]);
		expect(parseColor('rgb(100% 0% 50% / 50%)')).toEqual([255, 0, 128, 128]);
		expect(parseColor(' rgb(300, -1, 2) ')).toEqual([255, 0, 2, 255]);
	});

	it('is undefined for none, a name, or nonsense', () => {
		expect(parseColor('none')).toBeUndefined();
		expect(parseColor('red')).toBeUndefined();
		expect(parseColor('#12')).toBeUndefined();
		expect(parseColor('')).toBeUndefined();
	});
});

describe('toCss', () => {
	it('writes #rrggbb and drops the alpha, since the color field has none', () => {
		expect(toCss([255, 128, 0, 10])).toBe('#ff8000');
		expect(toCss([0, 0, 0, 255])).toBe('#000000');
	});

	it('round-trips with parseColor', () => {
		const parsed = parseColor('#1a2b3c');
		expect(parsed).toBeDefined();
		expect(toCss(parsed ?? [0, 0, 0, 0])).toBe('#1a2b3c');
		expect(parseColor(toCss([26, 43, 60, 255]))).toEqual([26, 43, 60, 255]);
	});
});

describe('placePicture', () => {
	const box = { width: 200, height: 100 };
	const square = { width: 50, height: 50 };

	it('stretches the picture over the box for none', () => {
		expect(placePicture('none', box, square)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
	});

	it('fits it inside, centered, where the attribute is absent, as SVG’s default does', () => {
		const centered = { x: 50, y: 0, width: 100, height: 100 };
		expect(placePicture(null, box, square)).toEqual(centered);
		expect(placePicture('xMidYMid meet', box, square)).toEqual(centered);
		expect(placePicture('nonsense slice', box, square)).toEqual(centered);
	});

	it('aligns it to the start or the end of the spare room', () => {
		expect(placePicture('xMinYMin', box, square)).toEqual({
			x: 0,
			y: 0,
			width: 100,
			height: 100,
		});
		expect(placePicture('defer xMaxYMax meet', box, square)).toEqual({
			x: 100,
			y: 0,
			width: 100,
			height: 100,
		});
	});

	it('covers the box for slice, overflowing it on the other side', () => {
		expect(placePicture('xMidYMin slice', box, square)).toEqual({
			x: 0,
			y: 0,
			width: 200,
			height: 200,
		});
		expect(placePicture('xMidYMax slice', box, square).y).toBe(-100);
	});

	it('stretches a picture that says no size, which cannot be fitted', () => {
		expect(placePicture('xMidYMid meet', box, { width: 0, height: 0 })).toEqual({
			x: 0,
			y: 0,
			width: 200,
			height: 100,
		});
	});
});

describe('floodFrom', () => {
	// A 4 by 3 picture: a wall down the third column, open everywhere else.
	//   . . # .
	//   . . # .
	//   . . # .
	const open = (index: number): boolean => index % 4 !== 2;

	it('reaches what one seed joins by its sides, and nothing past a wall', () => {
		expect([...floodFrom(4, 3, 0, open)]).toEqual([1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0]);
	});

	it('reaches from every seed a mask marks', () => {
		const seeds = new Uint8Array(12);
		seeds[0] = 1;
		seeds[11] = 1;
		expect([...floodFrom(4, 3, seeds, open)]).toEqual([1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1]);
	});

	it('reaches nothing from a seed that is not near', () => {
		expect([...floodFrom(4, 3, 2, open)].every((value) => value === 0)).toBe(true);
	});
});

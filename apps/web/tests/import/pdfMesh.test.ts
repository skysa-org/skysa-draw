import { describe, expect, it } from 'vitest';

import { meshPixels } from '../../src/import/pdf/mesh.js';

/** A mesh or function shading painted as a picture, without a canvas. */

/** A mesh as pdf.js describes it: corners, three a triangle, each `[x, y, r, g, b]`. */
const mesh = (...corners: ReadonlyArray<readonly [number, number, number, number, number]>) => [
	'Mesh',
	4,
	new Float32Array(corners.flatMap(([x, y]) => [x, y])),
	new Uint8Array(corners.flatMap(([, , r, g, b]) => [r, g, b, 0])),
	corners.length,
	null,
	null,
	null,
];

const pixelAt = (
	pixels: NonNullable<ReturnType<typeof meshPixels>>,
	x: number,
	y: number
): readonly number[] => [
	...pixels.data.slice((y * pixels.width + x) * 4, (y * pixels.width + x) * 4 + 4),
];

describe('a mesh painted as a picture', () => {
	const red = [255, 0, 0] as const;
	const blue = [0, 0, 255] as const;
	// A square, 100 units, of two triangles: red at the left, blue at the right.
	const square = mesh(
		[0, 0, ...red],
		[100, 0, ...blue],
		[0, 100, ...red],
		[100, 100, ...blue],
		[100, 0, ...blue],
		[0, 100, ...red]
	);

	it('covers the box its triangles do, two pixels a unit, its first row at the least y', () => {
		const pixels = meshPixels(square);
		expect(pixels?.box).toEqual([0, 0, 100, 100]);
		expect([pixels?.width, pixels?.height]).toEqual([256, 256]);
		const wide = meshPixels(mesh([0, 0, ...red], [300, 0, ...red], [0, 150, ...red]));
		expect([wide?.width, wide?.height]).toEqual([600, 300]);
		const huge = meshPixels(mesh([0, 0, ...red], [5000, 0, ...red], [0, 2500, ...red]));
		expect([huge?.width, huge?.height]).toEqual([1024, 512]);
	});

	it('blends each triangle’s corners’ colours across it, with no seam between triangles', () => {
		const pixels = meshPixels(square);
		if (pixels === undefined) throw new Error('not painted');
		expect(pixelAt(pixels, 0, 0)).toEqual([255, 0, 0, 255]);
		expect(pixelAt(pixels, 255, 255)).toEqual([0, 0, 255, 255]);
		const [r = 0, g = 0, b = 0, a = 0] = pixelAt(pixels, 128, 40);
		expect(Math.abs(r - b)).toBeLessThan(4);
		expect([g, a]).toEqual([0, 255]);
		const opaque = Array.from(
			{ length: pixels.width * pixels.height },
			(_, at) => pixels.data[at * 4 + 3]
		).every((alpha) => alpha === 255);
		expect(opaque).toBe(true);
	});

	it('leaves clear what no triangle covers', () => {
		const pixels = meshPixels(mesh([0, 0, ...red], [100, 0, ...red], [0, 100, ...red]));
		if (pixels === undefined) throw new Error('not painted');
		expect(pixelAt(pixels, 10, 10)).toEqual([255, 0, 0, 255]);
		expect(pixelAt(pixels, 250, 250)).toEqual([0, 0, 0, 0]);
	});

	it('is nothing for what is not a mesh, or covers nothing', () => {
		expect(meshPixels(['RadialAxial', 'axial'])).toBeUndefined();
		expect(meshPixels(undefined)).toBeUndefined();
		expect(meshPixels(mesh([0, 0, ...red], [100, 0, ...red], [50, 0, ...red]))).toBeUndefined();
		expect(meshPixels(mesh([0, 0, ...red], [100, 0, ...red]))).toBeUndefined();
	});
});

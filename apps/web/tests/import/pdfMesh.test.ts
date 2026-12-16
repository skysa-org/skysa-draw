import { describe, expect, it } from 'vitest';

import { MESH_LIMITS, meshPainting } from '../../src/import/pdf/mesh.js';

/** A mesh or function shading painted as a picture, without a canvas. */

/** A mesh painted, every batch of it. */
const meshPixels = (value: unknown) => {
	const painting = meshPainting(value);
	painting?.batches.forEach(painting.paint);
	return painting?.pixels;
};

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

	it('counts what painting it costs, and paints it in batches of no more than a batch’s cost', () => {
		// A function shading at its finest: 512 × 512 squares of two triangles, over a picture 1,024 across.
		const grid = 512;
		const corners = Array.from({ length: grid * grid }, (_, at) => {
			const [x, y] = [at % grid, Math.floor(at / grid)];
			return [
				[x, y],
				[x + 1, y],
				[x, y + 1],
				[x + 1, y + 1],
				[x + 1, y],
				[x, y + 1],
			] as const;
		}).flat();
		const fine = [
			'Mesh',
			4,
			new Float32Array(corners.flat()),
			new Uint8Array(corners.length * 4).fill(200),
			corners.length,
		];
		const painting = meshPainting(fine);
		if (painting === undefined) throw new Error('not a mesh');
		expect(painting.work).toBeLessThan(MESH_LIMITS.work);
		expect(painting.batches.length).toBeGreaterThan(8);
		expect(painting.batches[0]?.[0]).toBe(0);
		expect(painting.batches.at(-1)?.[1]).toBe(grid * grid * 2);
		painting.batches.forEach(painting.paint);
		expect(painting.pixels.data.every((byte) => byte === 200 || byte === 255)).toBe(true);
		// A thousand triangles each over the whole picture cost far more than a page's meshes may.
		const big = meshPainting(
			mesh(
				...Array.from({ length: 1_000 }, () => [
					[0, 0, ...red] as const,
					[512, 0, ...red] as const,
					[0, 512, ...red] as const,
				]).flat()
			)
		);
		expect(big?.work).toBeGreaterThan(MESH_LIMITS.work);
		// Nor are more triangles than that looked at one by one.
		const counted = (MESH_LIMITS.work / MESH_LIMITS.perTriangle + 1) * 3;
		expect(
			meshPainting([
				'Mesh',
				4,
				new Float32Array(counted * 2),
				new Uint8Array(counted * 4),
				counted,
			])
		).toBeUndefined();
	});
});

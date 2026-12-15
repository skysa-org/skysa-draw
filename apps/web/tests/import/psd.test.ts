import { type Layer, type Psd, type WriteOptions, writePsdUint8Array } from 'ag-psd';
import { describe, expect, it } from 'vitest';

import { type ImportedText, refusalOf } from '../../src/import/formats.js';
import { type EncodePng, psdConverter } from '../../src/import/formats/psd.js';
import { drawingText, type ImportedDrawing } from '../../src/import/layers.js';

/**
 * A Photoshop file opened as a drawing (§7, "Import"), each file written here
 * by `ag-psd` itself rather than kept as bytes in the repository.
 */

/** Pixels of one colour, `width` by `height`. */
const filled = (width: number, height: number, rgba: readonly number[]) => ({
	width,
	height,
	data: Uint8ClampedArray.from(
		{ length: width * height * 4 },
		(_, index) => rgba[index % 4] ?? 0
	),
});

/** A layer of one colour at `left`, `top`. */
const pixelLayer = (
	name: string,
	left: number,
	top: number,
	width: number,
	height: number,
	rgba: readonly number[],
	more: Partial<Layer> = {}
): Layer => ({
	name,
	left,
	top,
	right: left + width,
	bottom: top + height,
	imageData: filled(width, height, rgba),
	...more,
});

/**
 * An encoder that writes what it was given in a few bytes, its size and its
 * first pixel, so a test can see which pixels a layer's image holds: jsdom
 * has no canvas to make a PNG.
 */
const encode: EncodePng = (pixels) =>
	Promise.resolve(new Uint8Array([pixels.width, pixels.height, ...pixels.data.subarray(0, 4)]));

/** What `encode` was given for an image, read back from its `data:` URL. */
const seen = (href: string | undefined) => {
	const base64 = href?.replace('data:image/png;base64,', '') ?? '';
	const [width, height, ...rgba] = Array.from(atob(base64), (character) =>
		character.charCodeAt(0)
	);
	return { width, height, rgba };
};

const convert = (bytes: Uint8Array, stem = 'Harbor') =>
	psdConverter(encode)({ bytes, name: `${stem}.psd`, stem, declared: '' });

const isDrawing = (result: ImportedDrawing | ImportedText): result is ImportedDrawing =>
	'layers' in result;

const drawingOf = async (psd: Psd, options: WriteOptions = {}): Promise<ImportedDrawing> => {
	const result = await convert(writePsdUint8Array(psd, { noBackground: true, ...options }));
	if (!isDrawing(result)) throw new Error('a Photoshop file is not a drawing already');
	return result;
};

const refusalFor = (bytes: Uint8Array) => convert(bytes).then(() => undefined, refusalOf);

/** The file, its byte at `at` changed: the header's fields are big-endian. */
const patched = (bytes: Uint8Array, at: number, value: number): Uint8Array =>
	Uint8Array.from(bytes, (byte, index) => (index === at ? value : byte));

const SMALL: Psd = {
	width: 6,
	height: 4,
	children: [pixelLayer('Only', 0, 0, 6, 4, [0, 0, 255, 255])],
};

describe('a Photoshop file', () => {
	it('opens as a drawing of its canvas, its layers bottom first, each at its bounds', async () => {
		const drawing = await drawingOf({
			width: 6,
			height: 4,
			// Top first, as Photoshop and `ag-psd` have them.
			children: [
				pixelLayer('Boat', 2, 1, 3, 2, [255, 0, 0, 255]),
				pixelLayer('Sea', 0, 0, 6, 4, [0, 0, 255, 255]),
			],
		});

		expect(drawing.size).toEqual({ width: 6, height: 4 });
		expect(drawing.lost).toBe(undefined);
		expect(drawing.layers.map((layer) => [layer.kind, layer.name])).toEqual([
			['raster', 'Sea'],
			['raster', 'Boat'],
		]);
		const [sea, boat] = drawing.layers;
		if (sea?.kind !== 'raster' || boat?.kind !== 'raster') throw new Error('not raster layers');
		expect(boat.image).toMatchObject({ x: 2, y: 1, width: 3, height: 2 });
		expect(seen(boat.image?.href)).toEqual({ width: 3, height: 2, rgba: [255, 0, 0, 255] });
		expect(seen(sea.image?.href)).toEqual({ width: 6, height: 4, rgba: [0, 0, 255, 255] });
		expect(boat.image?.href.startsWith('data:image/png;base64,')).toBe(true);
	});

	it('keeps a layer hidden, its opacity and fill opacity as one, its blend mode and its lock', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Glaze', 0, 0, 2, 2, [1, 2, 3, 255], {
					opacity: 0.5,
					fillOpacity: 0.5,
					blendMode: 'color burn',
				}),
				pixelLayer('Locked', 0, 0, 2, 2, [1, 2, 3, 255], { protected: { all: true } }),
				pixelLayer('Hidden', 0, 0, 2, 2, [1, 2, 3, 255], { hidden: true }),
			],
		});

		const [hidden, locked, glaze] = drawing.layers;
		expect(hidden).toMatchObject({ name: 'Hidden', hidden: true });
		expect(hidden?.opacity).toBe(undefined);
		expect(hidden?.blend).toBe(undefined);
		expect(locked).toMatchObject({ name: 'Locked', locked: true });
		expect(glaze?.blend).toBe('color-burn');
		// Each is a byte in the file: 128/255, twice.
		expect(glaze?.opacity).toBeCloseTo(0.25, 2);
		expect(drawing.lost).toBe(undefined);
	});

	it('keeps a group as a group, its layers inside it bottom first', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				{
					name: 'Boats',
					opened: true,
					blendMode: 'pass through',
					children: [
						pixelLayer('Sail', 1, 0, 1, 2, [255, 255, 255, 255]),
						pixelLayer('Hull', 0, 2, 3, 1, [90, 60, 30, 255]),
					],
				},
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			],
		});

		const [sea, boats] = drawing.layers;
		expect(sea?.name).toBe('Sea');
		if (boats?.kind !== 'group') throw new Error('the group is not a group');
		expect(boats.name).toBe('Boats');
		// Pass through is how an SVG group blends already.
		expect(boats.blend).toBe(undefined);
		expect(boats.children.map((layer) => layer.name)).toEqual(['Hull', 'Sail']);
		expect(drawing.lost).toBe(undefined);
	});

	it('keeps an empty layer as an empty raster layer', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [{ name: 'Nothing yet' }, pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255])],
		});

		expect(drawing.layers[1]).toEqual({
			kind: 'raster',
			name: 'Nothing yet',
			image: undefined,
		});
	});

	it('keeps a text layer as its pixels, and says so', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Hello', 0, 0, 2, 1, [0, 0, 0, 255], { text: { text: 'Hello' } }),
			],
		});

		expect(drawing.layers[0]).toMatchObject({ kind: 'raster', name: 'Hello' });
		expect(drawing.lost).toEqual(['textRasterized']);
	});

	it('leaves out an adjustment layer, and says so', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				{ name: 'Brighter', adjustment: { type: 'brightness/contrast', brightness: 20 } },
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			],
		});

		expect(drawing.layers.map((layer) => layer.name)).toEqual(['Sea']);
		expect(drawing.lost).toEqual(['adjustmentsDropped']);
	});

	it.each<[string, Partial<Layer>]>([
		['a blend mode CSS has no name for', { blendMode: 'linear burn' }],
		[
			'a layer style',
			{
				effects: {
					stroke: [
						{
							enabled: true,
							size: { units: 'Pixels', value: 1 },
							color: { r: 0, g: 0, b: 0 },
						},
					],
				},
			},
		],
		['clipping', { clipping: true }],
	])('leaves out %s, and says so', async (_, more) => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Shadowed', 0, 0, 2, 2, [0, 0, 0, 255], more),
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			],
		});

		expect(drawing.layers[1]?.blend).toBe(undefined);
		expect(drawing.lost).toEqual(['effectsDropped']);
	});

	it('opens a file with no layers as its composite picture, named after the file', async () => {
		const drawing = await drawingOf({
			width: 3,
			height: 2,
			imageData: filled(3, 2, [9, 8, 7, 255]),
		});

		expect(drawing.layers).toHaveLength(1);
		const [only] = drawing.layers;
		if (only?.kind !== 'raster') throw new Error('not a raster layer');
		expect(only.name).toBe('Harbor');
		expect(only.image).toMatchObject({ x: 0, y: 0, width: 3, height: 2 });
		expect(seen(only.image?.href)).toEqual({ width: 3, height: 2, rgba: [9, 8, 7, 255] });
	});

	it('takes a 16-bit or a 32-bit file’s pixels to 8 bits', async () => {
		const deep = (bitsPerChannel: number, data: Uint16Array | Float32Array): Psd => ({
			width: 1,
			height: 1,
			bitsPerChannel,
			children: [
				{
					name: 'Deep',
					left: 0,
					top: 0,
					right: 1,
					bottom: 1,
					imageData: { width: 1, height: 1, data },
				},
			],
		});
		const firstPixel = async (psd: Psd) => {
			const [only] = (await drawingOf(psd)).layers;
			return only?.kind === 'raster' ? seen(only.image?.href).rgba : undefined;
		};

		expect(await firstPixel(deep(16, Uint16Array.from([0xffff, 0x8000, 0, 0xffff])))).toEqual([
			255, 128, 0, 255,
		]);
		// Linear light, given the gamma a screen's pixels have.
		expect(await firstPixel(deep(32, Float32Array.from([1, 0.5, 0, 1])))).toEqual([
			255, 186, 0, 255,
		]);
	});

	it('opens a PSB, the large form, as a PSD', async () => {
		const bytes = writePsdUint8Array(SMALL, { noBackground: true, psb: true });
		expect(bytes[5]).toBe(2);

		const result = await convert(bytes);

		expect(isDrawing(result) && result.layers.map((layer) => layer.name)).toEqual(['Only']);
	});

	it('is written as the app’s own file', async () => {
		const text = drawingText(await drawingOf(SMALL), 'Harbor');

		expect(text).toContain('<g id="layer-1" draw:kind="raster" draw:name="Only">');
		expect(text).toContain('<image href="data:image/png;base64,');
	});

	it('is refused as unreadable where its bytes are not whole', async () => {
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });

		expect(await refusalFor(bytes.subarray(0, 40))).toBe('unreadable');
		expect(await refusalFor(new Uint8Array([0x38, 0x42, 0x50, 0x53]))).toBe('unreadable');
	});

	it('is refused as of a version the app cannot read for a version or colour mode it does not know', async () => {
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });

		// The version, after `8BPS`.
		expect(await refusalFor(patched(bytes, 5, 3))).toBe('unsupported-version');
		// The colour mode, the header's last field: 9 is Lab.
		expect(await refusalFor(patched(bytes, 25, 9))).toBe('unsupported-version');
	});

	it('is refused as too large where a layer says it is larger than one is decoded', async () => {
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });
		// The layer's record: its top, left, bottom and right, each 32 bits.
		const bounds = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 6];
		const at = bytes.findIndex((_, index) =>
			bounds.every((byte, offset) => bytes[index + offset] === byte)
		);
		expect(at).toBeGreaterThan(26);
		// A bottom and a right of 9000, 0x2328: far more pixels than the file holds.
		const huge = [10, 14].reduce(
			(sofar, offset) => patched(patched(sofar, at + offset, 0x23), at + offset + 1, 0x28),
			bytes
		);

		expect(await refusalFor(huge)).toBe('too-large');
	});
});

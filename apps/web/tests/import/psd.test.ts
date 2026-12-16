import {
	type Color,
	type EffectSolidGradient,
	type Layer,
	type LayerEffectGradientOverlay,
	type Psd,
	type WriteOptions,
	writePsdUint8Array,
} from 'ag-psd';
import { inflate } from 'pako';
import { describe, expect, it } from 'vitest';

import { openDocument } from '../../src/drawing/document/openDocument.js';
import { type ImportedText, refusalOf } from '../../src/import/formats.js';
import { readPsdDrawing } from '../../src/import/formats/psdRead.js';
import { stylesOf } from '../../src/import/formats/psdStyles.js';
import { drawingText, type ImportedDrawing, type ImportedLayer } from '../../src/import/layers.js';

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

/** The bytes of a `data:image/png;base64,` URL. */
const bytesOf = (href: string | undefined): Uint8Array => {
	expect(href?.startsWith('data:image/png;base64,')).toBe(true);
	return Uint8Array.from(atob(href?.slice('data:image/png;base64,'.length) ?? ''), (character) =>
		character.charCodeAt(0)
	);
};

/** CRC-32, as PNG has it, computed the slow way, to check the converter's own. */
const crc32 = (bytes: Uint8Array): number => {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
	}
	return (crc ^ 0xffffffff) >>> 0;
};

/**
 * A PNG the converter wrote, read back as any reader would: its signature,
 * each chunk's CRC, its header (8-bit RGBA, no interlace) and its rows, each
 * filtered with None, as RGBA.
 */
const decoded = (href: string | undefined) => {
	const bytes = bytesOf(href);
	expect(Array.from(bytes.subarray(0, 8))).toEqual([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	]);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const chunks: { type: string; data: Uint8Array }[] = [];
	for (let at = 8; at < bytes.length;) {
		const length = view.getUint32(at);
		const typed = bytes.subarray(at + 4, at + 8 + length);
		expect(view.getUint32(at + 8 + length)).toBe(crc32(typed));
		chunks.push({
			type: String.fromCharCode(...typed.subarray(0, 4)),
			data: typed.subarray(4),
		});
		at += 12 + length;
	}
	expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
	const header = new DataView(chunks[0]!.data.buffer, chunks[0]!.data.byteOffset, 13);
	const width = header.getUint32(0);
	const height = header.getUint32(4);
	expect(Array.from(chunks[0]!.data.subarray(8))).toEqual([8, 6, 0, 0, 0]);
	const raw = inflate(chunks[1]!.data);
	expect(raw.length).toBe(height * (width * 4 + 1));
	const pixelAt = (x: number, y: number) => {
		const row = y * (width * 4 + 1);
		expect(raw[row]).toBe(0);
		return Array.from(raw.subarray(row + 1 + x * 4, row + 5 + x * 4));
	};
	return { width, height, pixelAt };
};

/** An image's size and its first pixel. */
const seen = (href: string | undefined) => {
	const png = decoded(href);
	return { width: png.width, height: png.height, rgba: png.pixelAt(0, 0) };
};

/** The file read as the worker reads it (`./psdWorker.test.ts` has the worker itself). */
const convert = (bytes: Uint8Array, stem = 'Harbor'): Promise<ImportedDrawing | ImportedText> => {
	try {
		return Promise.resolve(readPsdDrawing(bytes, stem));
	} catch (error) {
		return Promise.reject(error instanceof Error ? error : new Error(String(error)));
	}
};

const isDrawing = (result: ImportedDrawing | ImportedText): result is ImportedDrawing =>
	'layers' in result;

const drawingOf = async (psd: Psd, options: WriteOptions = {}): Promise<ImportedDrawing> => {
	const result = await convert(writePsdUint8Array(psd, { noBackground: true, ...options }));
	if (!isDrawing(result)) throw new Error('a Photoshop file is not a drawing already');
	return result;
};

/** A big-endian unsigned number of `size` bytes at `at`. */
const uint = (bytes: Uint8Array, at: number, size: number): number =>
	Array.from(bytes.subarray(at, at + size)).reduce((sum, byte) => sum * 256 + byte, 0);

/**
 * The name in a PSD's first layer record, read from its bytes as the
 * specification lays them out, not by `ag-psd`, so that the order the
 * converter keeps is checked against the file's own and not only against
 * the library's.
 */
const firstRecordName = (bytes: Uint8Array): string => {
	const resources = 26 + 4 + uint(bytes, 26, 4);
	const layerInfo = resources + 4 + uint(bytes, resources, 4) + 4;
	const record = layerInfo + 4 + 2;
	const channels = uint(bytes, record + 16, 2);
	const extra = record + 18 + channels * 6 + 12;
	const mask = extra + 4;
	const ranges = mask + 4 + uint(bytes, mask, 4);
	const name = ranges + 4 + uint(bytes, ranges, 4);
	return new TextDecoder().decode(bytes.subarray(name + 1, name + 1 + uint(bytes, name, 1)));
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
			// Bottom first, as `ag-psd` has them: the file's first layer record.
			children: [
				pixelLayer('Sea', 0, 0, 6, 4, [0, 0, 255, 255]),
				pixelLayer('Boat', 2, 1, 3, 2, [255, 0, 0, 255]),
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
		expect(decoded(boat.image?.href).pixelAt(2, 1)).toEqual([255, 0, 0, 255]);
	});

	it('puts the file’s first layer record at the bottom, as Photoshop paints it', async () => {
		const bytes = writePsdUint8Array(
			{
				width: 4,
				height: 4,
				children: [
					pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
					pixelLayer('Boat', 1, 1, 2, 2, [255, 0, 0, 255]),
				],
			},
			{ noBackground: true }
		);

		const result = await convert(bytes);

		expect(firstRecordName(bytes)).toBe('Sea');
		expect(isDrawing(result) && result.layers.map((layer) => layer.name)).toEqual([
			'Sea',
			'Boat',
		]);
	});

	it('keeps a layer hidden, its opacity and fill opacity as one, its blend mode and its lock', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Hidden', 0, 0, 2, 2, [1, 2, 3, 255], { hidden: true }),
				pixelLayer('Locked', 0, 0, 2, 2, [1, 2, 3, 255], { protected: { all: true } }),
				pixelLayer('Glaze', 0, 0, 2, 2, [1, 2, 3, 255], {
					opacity: 0.5,
					fillOpacity: 0.5,
					blendMode: 'color burn',
				}),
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

	it('keeps linear dodge as the colours added, which the editor opens as they were', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Glow', 0, 0, 2, 2, [1, 2, 3, 255], { blendMode: 'linear dodge' }),
			],
		});

		expect(drawing.layers[0]?.blend).toBe('plus-lighter');
		expect(drawing.lost).toBe(undefined);
		const opened = openDocument(drawingText(drawing));
		expect(opened?.snapshot().layers[0]?.blend).toBe('plus-lighter');
		expect(opened?.root.querySelector('#layer-1')?.getAttribute('style')).toBe(
			'mix-blend-mode:plus-lighter'
		);
	});

	it('keeps a group as a group, its layers inside it bottom first', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
				{
					name: 'Boats',
					opened: true,
					blendMode: 'pass through',
					children: [
						pixelLayer('Hull', 0, 2, 3, 1, [90, 60, 30, 255]),
						pixelLayer('Sail', 1, 0, 1, 2, [255, 255, 255, 255]),
					],
				},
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
			children: [pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]), { name: 'Nothing yet' }],
		});

		expect(drawing.layers[1]).toEqual({
			kind: 'raster',
			name: 'Nothing yet',
			image: undefined,
		});
	});

	it('keeps a warped text layer as its pixels, and says so (`./psdText.test.ts` has the rest)', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Hello', 0, 0, 2, 1, [0, 0, 0, 255], {
					text: { text: 'Hello', warp: { style: 'flag', value: 20 } },
				}),
			],
		});

		expect(drawing.layers[0]).toMatchObject({ kind: 'raster', name: 'Hello' });
		expect(drawing.lost).toEqual(['textRasterized']);
	});

	it('leaves out an adjustment layer the editor has no adjustment for, and says so', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				{ name: 'Two tones', adjustment: { type: 'threshold', level: 128 } },
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			],
		});

		expect(drawing.layers.map((layer) => layer.name)).toEqual(['Sea']);
		expect(drawing.lost).toEqual(['adjustmentsDropped']);
	});

	it.each<[string, Partial<Layer>]>([
		['a blend mode CSS has no name for', { blendMode: 'linear burn' }],
		['a bevel', { effects: { bevel: { enabled: true, size: { units: 'Pixels', value: 4 } } } }],
		[
			'a stroke of a gradient',
			{
				effects: {
					stroke: [
						{
							enabled: true,
							fillType: 'gradient',
							size: { units: 'Pixels', value: 1 },
						},
					],
				},
			},
		],
		[
			'a feathered layer mask',
			{
				mask: {
					left: 0,
					top: 0,
					right: 2,
					bottom: 2,
					imageData: filled(2, 2, [255, 255, 255, 255]),
					userMaskFeather: 3,
				},
			},
		],
		[
			'a colour overlay in a blend other than normal',
			{
				effects: {
					solidFill: [
						{ enabled: true, blendMode: 'multiply', color: { r: 255, g: 0, b: 0 } },
					],
				},
			},
		],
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

	it('paints a colour overlay into the pixels it covers, as Photoshop draws it', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Panel', 0, 0, 2, 2, [0, 0, 0, 128], {
					effects: {
						scale: 1,
						solidFill: [
							{
								enabled: true,
								blendMode: 'normal',
								opacity: 1,
								color: { r: 217, g: 214, b: 225 },
							},
						],
					},
				}),
			],
		});

		const [panel] = drawing.layers;
		expect(panel?.kind === 'raster' && seen(panel.image?.href).rgba).toEqual([
			217, 214, 225, 128,
		]);
		expect(drawing.lost).toBe(undefined);
	});

	it('paints an overlay at its own opacity over the pixels at the fill’s, and leaves the layer at its own', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Faded', 0, 0, 2, 2, [0, 0, 200, 255], {
					opacity: 0.5,
					fillOpacity: 0,
					effects: {
						solidFill: [{ enabled: true, opacity: 0.5, color: { r: 200, g: 0, b: 0 } }],
					},
				}),
			],
		});

		const [faded] = drawing.layers;
		// Only the overlay shows, at half: the fill's opacity is in the pixels, not the layer's.
		expect(faded?.opacity).toBeCloseTo(0.5, 2);
		expect(faded?.kind === 'raster' && seen(faded.image?.href).rgba).toEqual([200, 0, 0, 128]);
	});

	it('paints the overlay beside a style it does not paint, and says that one is left out', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Glowing', 0, 0, 2, 2, [0, 0, 0, 255], {
					effects: {
						solidFill: [{ enabled: true, color: { r: 255, g: 255, b: 255 } }],
						satin: { enabled: true, color: { r: 255, g: 255, b: 255 } },
					},
				}),
			],
		});

		const [glowing] = drawing.layers;
		expect(glowing?.kind === 'raster' && seen(glowing.image?.href).rgba).toEqual([
			255, 255, 255, 255,
		]);
		expect(drawing.lost).toEqual(['effectsDropped']);
	});

	it.each<[string, Partial<Layer>]>([
		[
			'a group',
			{ imageData: undefined, children: [pixelLayer('Inside', 0, 0, 2, 2, [1, 2, 3, 255])] },
		],
		['a layer whose styles blend with it as a group', { blendInteriorElements: true }],
	])('leaves out the overlay of %s, keeps its fill opacity, and says so', async (_, more) => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Styled', 0, 0, 2, 2, [1, 2, 3, 255], {
					fillOpacity: 0.5,
					effects: { solidFill: [{ enabled: true, color: { r: 255, g: 0, b: 0 } }] },
					...more,
				}),
			],
		});

		const [styled] = drawing.layers;
		expect(styled?.opacity).toBeCloseTo(0.5, 2);
		expect(drawing.lost).toEqual(['effectsDropped']);
		if (styled?.kind === 'raster')
			expect(seen(styled.image?.href).rgba).toEqual([1, 2, 3, 255]);
	});

	it('paints nothing of an overlay that is off', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Plain', 0, 0, 2, 2, [1, 2, 3, 255], {
					effects: { solidFill: [{ enabled: false, color: { r: 255, g: 0, b: 0 } }] },
				}),
			],
		});

		const [plain] = drawing.layers;
		expect(plain?.kind === 'raster' && seen(plain.image?.href).rgba).toEqual([1, 2, 3, 255]);
		expect(drawing.lost).toBe(undefined);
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

	it('takes a 16-bit or a 32-bit file’s pixels to 8 bits, row by row', async () => {
		/** A 3 × 2 layer, every pixel `first` but the last, which is `last`. */
		const deep = (
			bitsPerChannel: number,
			make: (values: readonly number[]) => Uint16Array | Float32Array,
			first: readonly number[],
			last: readonly number[]
		): Psd => ({
			width: 3,
			height: 2,
			bitsPerChannel,
			children: [
				{
					name: 'Deep',
					left: 0,
					top: 0,
					right: 3,
					bottom: 2,
					imageData: {
						width: 3,
						height: 2,
						data: make([...Array.from({ length: 5 }, () => first).flat(), ...last]),
					},
				},
			],
		});
		const pixels = async (psd: Psd) => {
			const [only] = (await drawingOf(psd)).layers;
			const png = decoded(only?.kind === 'raster' ? only.image?.href : undefined);
			return [png.pixelAt(0, 0), png.pixelAt(2, 1)];
		};

		expect(
			await pixels(
				deep(
					16,
					(values) => Uint16Array.from(values),
					[0xffff, 0x8000, 0, 0xffff],
					[0x100, 0, 0x7fff, 0x8000]
				)
			)
		).toEqual([
			[255, 128, 0, 255],
			[1, 0, 127, 128],
		]);
		// Linear light, given the gamma a screen's pixels have.
		expect(
			await pixels(
				deep(32, (values) => Float32Array.from(values), [1, 0.5, 0, 1], [0, 0, 1, 0.5])
			)
		).toEqual([
			[255, 186, 0, 255],
			[0, 0, 255, 128],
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

	it('is refused as too large where its layers together say they are more than a drawing holds', async () => {
		// Three layers of one pixel, each then made to say it is 8192 × 8192:
		// each within what one layer may be, 768 MiB of pixels together.
		const one = (name: string) => pixelLayer(name, 0, 0, 1, 1, [1, 2, 3, 255]);
		const bytes = writePsdUint8Array(
			{ width: 16, height: 16, children: [one('A'), one('B'), one('C')] },
			{ noBackground: true }
		);
		const bounds = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1];
		const starts = Array.from(bytes.keys()).filter((index) =>
			bounds.every((byte, offset) => bytes[index + offset] === byte)
		);
		expect(starts).toHaveLength(3);
		// Each bottom and right, the low half of its 32 bits, made 0x2000.
		const claiming = starts
			.flatMap((at) => [at + 10, at + 11, at + 14, at + 15])
			.reduce((sofar, at, index) => patched(sofar, at, index % 2 === 0 ? 0x20 : 0), bytes);

		expect(await refusalFor(claiming)).toBe('too-large');
	});

	it('is refused as too large where its canvas is, layers or none', async () => {
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });
		// The canvas's height and width, at 14 and 18: 9000 each.
		const huge = [16, 20].reduce(
			(sofar, at) => patched(patched(sofar, at, 0x23), at + 1, 0x28),
			bytes
		);

		expect(await refusalFor(huge)).toBe('too-large');
	});

	it('keeps a layer wholly past the canvas’s edge as an empty one', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
				pixelLayer('Off the edge', 10, 0, 2, 2, [255, 0, 0, 255]),
			],
		});

		expect(drawing.layers[1]).toEqual({
			kind: 'raster',
			name: 'Off the edge',
			image: undefined,
		});
	});

	it('opens a file whose layers show nothing of their own as its composite picture', async () => {
		const drawing = await drawingOf({
			width: 3,
			height: 2,
			imageData: filled(3, 2, [9, 8, 7, 255]),
			children: [
				{ name: 'Brighter', adjustment: { type: 'brightness/contrast', brightness: 20 } },
				{ name: 'Nothing yet' },
			],
		});

		expect(drawing.layers.map((layer) => layer.name)).toEqual(['Harbor']);
		expect(drawing.lost).toBe(undefined);
	});

	it('is refused as unreadable where its canvas is no wider or taller than nothing', async () => {
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });
		// The canvas's width, at 18: its low byte, 6, made 0.
		expect(bytes[21]).toBe(6);

		expect(await refusalFor(patched(bytes, 21, 0))).toBe('unreadable');
		// And its height, at 14.
		expect(await refusalFor(patched(bytes, 17, 0))).toBe('unreadable');
	});

	it('opens a file with patterns too large to decode, without decoding them', async () => {
		// Two 4096 × 4096 patterns, 64 MiB each decoded, past what reading the
		// file's structure may take: skipped, not decoded.
		const side = 4096;
		const data = new Uint8Array(side * side * 4);
		const patterns = ['a', 'b'].map((id) => ({
			id,
			name: id,
			x: 0,
			y: 0,
			bounds: { x: 0, y: 0, w: side, h: side },
			data,
		}));
		const bytes = writePsdUint8Array({ ...SMALL, patterns }, { noBackground: true });

		const result = await convert(bytes);

		expect(isDrawing(result) && result.layers.map((layer) => layer.name)).toEqual(['Only']);
	});
});

const pixels = (value: number) => ({ units: 'Pixels' as const, value });

/** The layer's filter's primitives, or the empty string where it has none. */
const filterOf = (layer: ImportedLayer | undefined): string => layer?.filter?.body ?? '';

describe('a Photoshop file’s clipping, masks and styles', () => {
	it('keeps a clipping mask as the editor’s own clip, each of a run clipped to the layer under the run', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
				pixelLayer('Island', 1, 1, 2, 2, [0, 255, 0, 255]),
				pixelLayer('Sand', 0, 1, 4, 1, [255, 255, 0, 255], { clipping: true }),
				pixelLayer('Tree', 1, 0, 1, 4, [0, 90, 0, 255], { clipping: true }),
			],
		});

		expect(drawing.layers.map((layer) => layer.clipped === true)).toEqual([
			false,
			false,
			true,
			true,
		]);
		expect(drawing.lost).toBe(undefined);
		const text = drawingText(drawing, 'Harbor');
		expect(text).toContain(
			'<mask id="clip-layer-3" style="mask-type:alpha"><use href="#layer-2"/></mask>'
		);
		expect(text).toContain(
			'<mask id="clip-layer-4" style="mask-type:alpha"><use href="#layer-2"/></mask>'
		);
		const document = openDocument(text);
		expect(document?.snapshot().layers.map((layer) => layer.clipped === true)).toEqual([
			false,
			false,
			true,
			true,
		]);
	});

	it('leaves a clipped layer with nothing under it unclipped, as Photoshop draws it, and says a clip to an adjustment layer not drawn whole is lost', async () => {
		const bottom = await drawingOf({
			width: 4,
			height: 4,
			children: [pixelLayer('Alone', 0, 0, 4, 4, [0, 0, 255, 255], { clipping: true })],
		});
		const adjusted = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
				{ name: 'Two tones', opacity: 0.5, adjustment: { type: 'threshold', level: 128 } },
				pixelLayer('Boat', 0, 0, 2, 2, [255, 0, 0, 255], { clipping: true }),
			],
		});

		expect(bottom.layers[0]?.clipped).toBe(undefined);
		expect(bottom.lost).toBe(undefined);
		expect(adjusted.layers.map((layer) => [layer.name, layer.clipped])).toEqual([
			['Sea', undefined],
			['Boat', undefined],
		]);
		expect(adjusted.lost).toEqual(['effectsDropped', 'adjustmentsDropped']);
	});

	it('keeps a layer mask as a grey picture at its bounds, cut to the layer’s, lightened by its density, its grey past it', async () => {
		const drawing = await drawingOf({
			width: 8,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255], {
					mask: {
						left: 2,
						top: 0,
						right: 6,
						bottom: 2,
						defaultColor: 0,
						userMaskDensity: 0.5,
						imageData: filled(4, 2, [100, 100, 100, 255]),
					},
				}),
			],
		});

		const [sea] = drawing.layers;
		expect(drawing.lost).toBe(undefined);
		expect(sea?.mask?.image).toMatchObject({ x: 2, y: 0, width: 2, height: 2 });
		// 255 − ½ × (255 − 100), the density a byte in the file, and black past it at half: a grey of a half.
		const grey = seen(sea?.mask?.image?.href);
		expect(grey).toMatchObject({ width: 2, height: 2 });
		expect(grey.rgba[0]).toBe(177);
		expect(grey.rgba.slice(1)).toEqual([177, 177, 255]);
		expect(sea?.mask?.outside).toBeCloseTo(0.5, 2);
		expect(drawingText(drawing)).toContain(
			'preserveAspectRatio="none" mask="url(#mask-layer-1)"/>'
		);
	});

	it('leaves a mask that is off as it is, as Photoshop draws the layer, and says nothing of it', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255], {
					mask: {
						left: 0,
						top: 0,
						right: 2,
						bottom: 2,
						disabled: true,
						imageData: filled(2, 2, [0, 0, 0, 255]),
					},
					vectorMask: { disable: true, paths: [] },
				}),
			],
		});

		expect(drawing.layers[0]?.mask).toBe(undefined);
		expect(drawing.layers[0]?.clipPath).toBe(undefined);
		expect(drawing.lost).toBe(undefined);
	});

	const knot = (x: number, y: number) => ({ linked: false, points: [x, y, x, y, x, y] });
	const triangle = {
		open: false,
		fillRule: 'non-zero' as const,
		knots: [knot(0, 4), knot(2, 0), knot(4, 4)],
	};

	it('keeps a vector mask as a clip by its paths', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255], {
					vectorMask: { paths: [triangle] },
				}),
			],
		});

		expect(drawing.layers[0]?.clipPath).toEqual({
			paths: [{ d: 'M0 4 C0 4 2 0 2 0 C2 0 4 4 4 4 C4 4 0 4 0 4Z', rule: 'nonzero' }],
		});
		expect(drawing.lost).toBe(undefined);
	});

	it('takes a vector mask SVG’s paths cannot say from the mask Photoshop rendered of it, and says it is lost where there is none', async () => {
		const hole = { ...triangle, operation: 'subtract' as const };
		const withReal = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255], {
					vectorMask: { paths: [triangle, hole] },
					mask: {
						left: 0,
						top: 0,
						right: 4,
						bottom: 4,
						imageData: filled(4, 4, [255, 255, 255, 255]),
					},
					realMask: {
						left: 0,
						top: 0,
						right: 4,
						bottom: 4,
						imageData: filled(4, 4, [50, 50, 50, 255]),
					},
				}),
			],
		});
		const without = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255], {
					vectorMask: { paths: [triangle, hole] },
				}),
			],
		});

		expect(withReal.layers[0]?.clipPath).toBe(undefined);
		expect(seen(withReal.layers[0]?.mask?.image?.href).rgba).toEqual([50, 50, 50, 255]);
		expect(withReal.lost).toBe(undefined);
		expect(without.layers[0]?.clipPath).toBe(undefined);
		expect(without.layers[0]?.mask).toBe(undefined);
		expect(without.lost).toEqual(['effectsDropped']);
	});

	it('draws a drop shadow as a filter, away from the light, with the fill’s opacity in it and not on the layer', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Boat', 0, 0, 2, 2, [255, 0, 0, 255], {
					opacity: 0.8,
					fillOpacity: 0.5,
					effects: {
						dropShadow: [
							{
								enabled: true,
								color: { r: 0, g: 0, b: 0 },
								blendMode: 'multiply',
								opacity: 0.5,
								angle: 90,
								distance: pixels(10),
								size: pixels(4),
								choke: pixels(0),
							},
						],
					},
				}),
			],
		});

		const [boat] = drawing.layers;
		expect(boat?.opacity).toBeCloseTo(0.8, 2);
		const body = filterOf(boat);
		expect(body).toContain(
			'<feGaussianBlur in="SourceAlpha" stdDeviation="2" result="drop-shadow-1-blur"/>'
		);
		expect(body).toContain('dx="0" dy="10"');
		expect(body).toContain('flood-color="#000000" flood-opacity="0.5"');
		// The layer knocks its shadow out, and its paint is at the fill's opacity.
		expect(body).toContain('in2="SourceAlpha" operator="out"');
		expect(body).toContain('<feFuncA type="linear" slope="0.502"/>');
		expect(body).toMatch(
			/<feMerge><feMergeNode in="drop-shadow-1-out"\/><feMergeNode in="content"\/><\/feMerge>$/
		);
		expect(boat?.filter?.margin).toBe(18);
		// Multiply in black is normal blend in black.
		expect(drawing.lost).toBe(undefined);
		const text = drawingText(drawing);
		const document = openDocument(text);
		const layer = document?.layer('layer-1');
		expect(layer?.getAttribute('filter')).toBe('url(#style-layer-1)');
		expect(document?.root.querySelector('#style-layer-1 feMerge')?.children).toHaveLength(2);
	});

	it('takes a style’s angle from the file’s global light where it follows it', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			imageResources: { globalAngle: 180 },
			children: [
				pixelLayer('Boat', 0, 0, 2, 2, [255, 0, 0, 255], {
					effects: {
						dropShadow: [
							{
								enabled: true,
								angle: 90,
								useGlobalLight: true,
								distance: pixels(10),
								size: pixels(0),
							},
						],
					},
				}),
			],
		});

		expect(filterOf(drawing.layers[0])).toContain('dx="10" dy="0"');
	});

	it('paints an overlay on a styled layer with the alpha whole, and fades it in the filter', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Boat', 0, 0, 2, 2, [0, 0, 200, 255], {
					fillOpacity: 0,
					effects: {
						solidFill: [{ enabled: true, opacity: 0.5, color: { r: 200, g: 0, b: 0 } }],
						stroke: [
							{
								enabled: true,
								size: pixels(2),
								position: 'inside',
								color: { r: 0, g: 0, b: 0 },
							},
						],
					},
				}),
			],
		});

		const [boat] = drawing.layers;
		expect(boat?.kind === 'raster' && seen(boat.image?.href).rgba).toEqual([200, 0, 0, 255]);
		expect(boat?.opacity).toBe(undefined);
		expect(filterOf(boat)).toContain('<feFuncA type="linear" slope="0.5"/>');
		expect(drawing.lost).toBe(undefined);
	});

	it('draws glows, inner shadows and strokes in Photoshop’s order, and says a style in a blend that is not as normal is not as it was', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Lamp', 0, 0, 2, 2, [255, 0, 0, 255], {
					effects: {
						outerGlow: {
							enabled: true,
							blendMode: 'screen',
							color: { r: 255, g: 255, b: 255 },
							size: pixels(6),
							range: 0.5,
						},
						innerGlow: {
							enabled: true,
							color: { r: 255, g: 255, b: 0 },
							size: pixels(3),
							source: 'center',
						},
						innerShadow: [
							{ enabled: true, color: { r: 0, g: 0, b: 0 }, size: pixels(2) },
						],
						stroke: [
							{
								enabled: true,
								opacity: 1,
								size: pixels(1),
								position: 'outside',
								color: { r: 0, g: 0, b: 0 },
							},
						],
					},
				}),
				pixelLayer('Dodged', 0, 0, 2, 2, [255, 0, 0, 255], {
					effects: {
						dropShadow: [
							{
								enabled: true,
								blendMode: 'color dodge',
								color: { r: 255, g: 0, b: 0 },
								size: pixels(2),
							},
						],
					},
				}),
			],
		});

		const [lamp, dodged] = drawing.layers;
		const body = filterOf(lamp);
		// A range of a half doubles the blurred edge.
		expect(body).toContain('<feFuncA type="linear" slope="2"/>');
		// From the centre: the shape itself blurred, not its outside.
		expect(body).not.toContain('inner-glow-inverse');
		const merged = (result: string): readonly string[] =>
			[
				...(
					body.match(new RegExp(`<feMerge${result}>(.*?)</feMerge>`))?.[1] ?? ''
				).matchAll(/<feMergeNode in="([^"]+)"\/>/g),
			].map(([, each]) => each ?? '');
		// The paint made opaque, the styles inside it merged over it, and the whole
		// kept to the layer's alpha once, so its alpha is at most the layer's: each
		// style cut on its own and merged over the paint would make an edge pixel of
		// alpha ½ three quarters opaque, and the stroke added to it more than whole.
		expect(body).toContain(
			'<feComponentTransfer in="SourceGraphic" result="opaque"><feFuncA type="linear" slope="255"/></feComponentTransfer>'
		);
		expect(merged(' result="merged"')).toEqual(['opaque', 'inner-glow', 'inner-shadow-1']);
		expect(body).toContain(
			'<feComposite in="merged" in2="SourceAlpha" operator="in" result="content"/>'
		);
		expect(body).not.toMatch(/in="inner-(glow|shadow-1)" in2="SourceAlpha"/);
		// Then the outside stroke added to it, over the outer glow.
		expect(merged('')).toEqual(['outer-glow', 'edged']);
		// An outside stroke is the grown shape cut to outside the layer's, so it
		// shows through no pixel of it, and added to the paint rather than laid
		// over it, so an edge pixel of alpha a has 1 − a of it and a of the
		// paint and no seam: laid over, it would leave 0.75 at a half.
		expect(body).toContain(
			'<feComposite in="stroke-1" in2="SourceAlpha" operator="out" result="outside-ring"/>'
		);
		expect(body).toContain(
			'<feComposite in="outside-ring" in2="content" operator="arithmetic" k2="1" k3="1" result="edged"/>'
		);
		expect(filterOf(dodged)).toContain('flood-color="#ff0000"');
		expect(drawing.lost).toEqual(['effectsDropped']);
		// The editor's sanitizer keeps every primitive, and every attribute of each.
		const root = openDocument(drawingText(drawing))?.root;
		const kept = [...(root?.querySelectorAll('#style-layer-1 *') ?? [])];
		expect(kept.map((each) => each.localName)).toEqual(
			[...body.matchAll(/<(fe\w+)/g)].map(([, name]) => name)
		);
		expect(kept.map((each) => each.attributes.length)).toEqual(
			[...body.matchAll(/<fe\w+([^>]*)>/g)].map(
				([, attributes]) => [...(attributes ?? '').matchAll(/="/g)].length
			)
		);
	});

	it('keeps the styles inside a layer blended with it as a group to its alpha once, and fades them with its fill', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Grouped', 0, 0, 2, 2, [255, 0, 0, 255], {
					fillOpacity: 0.5,
					blendInteriorElements: true,
					effects: {
						innerGlow: {
							enabled: true,
							color: { r: 255, g: 255, b: 255 },
							size: pixels(2),
						},
					},
				}),
			],
		});

		const body = filterOf(drawing.layers[0]);
		expect(body).toContain(
			'<feMerge result="merged"><feMergeNode in="opaque"/><feMergeNode in="inner-glow"/></feMerge><feComposite in="merged" in2="SourceAlpha" operator="in" result="interior"/><feComponentTransfer in="interior" result="content"><feFuncA type="linear" slope="0.502"/></feComponentTransfer>'
		);
	});

	describe('with several strokes', () => {
		const line = (position: 'outside' | 'center', size: number, r: number) => ({
			enabled: true,
			opacity: 1,
			size: pixels(size),
			position,
			color: { r, g: 0, b: 0 },
		});
		const bodyOf = async (stroke: readonly ReturnType<typeof line>[]) =>
			filterOf(
				(
					await drawingOf({
						width: 8,
						height: 8,
						children: [
							pixelLayer('Ringed', 2, 2, 4, 4, [0, 0, 255, 255], {
								fillOpacity: 0.5,
								effects: { stroke: [...stroke] },
							}),
						],
					})
				).layers[0]
			);

		it('cuts the outside ones together and adds them to the paint faded by its fill, where they are under the others', async () => {
			// Photoshop lists the top first: the centred one is over both outside ones.
			const body = await bodyOf([
				line('center', 2, 128),
				line('outside', 1, 255),
				line('outside', 2, 0),
			]);

			// Merged first and cut once, so where two overlap they are no more than
			// the 1 − a a pixel of the layer leaves them.
			expect(body).toContain(
				'<feMerge result="outside-strokes"><feMergeNode in="stroke-1"/><feMergeNode in="stroke-2"/></feMerge><feComposite in="outside-strokes" in2="SourceAlpha" operator="out" result="outside-ring"/>'
			);
			// Added to the paint at half its fill, not to the paint as it is in the file.
			expect(body).toContain(
				'<feComposite in="outside-ring" in2="content" operator="arithmetic" k2="1" k3="1" result="edged"/>'
			);
			expect(body).toContain(
				'<feMerge><feMergeNode in="edged"/><feMergeNode in="stroke-3"/></feMerge>'
			);
		});

		it('lays each over the rest in the file’s order where an outside one is over another', async () => {
			const body = await bodyOf([
				line('outside', 1, 255),
				line('center', 2, 128),
				line('outside', 2, 0),
			]);

			expect(body).not.toContain('arithmetic');
			expect(body).toContain(
				'<feComposite in="stroke-1" in2="SourceAlpha" operator="out" result="stroke-1-ring"/>'
			);
			expect(body).toMatch(
				/<feMerge><feMergeNode in="content"\/><feMergeNode in="stroke-1-ring"\/><feMergeNode in="stroke-2"\/><feMergeNode in="stroke-3-ring"\/><\/feMerge>$/
			);
		});
	});

	it('draws no style that is off, and none on a layer whose styles are all off', async () => {
		const shadow = { enabled: true, size: pixels(2), color: { r: 0, g: 0, b: 0 } };
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Off', 0, 0, 2, 2, [255, 0, 0, 255], {
					effects: { dropShadow: [{ ...shadow, enabled: false }] },
				}),
				pixelLayer('All off', 0, 0, 2, 2, [255, 0, 0, 255], {
					fillOpacity: 0.5,
					effects: { disabled: true, dropShadow: [shadow] },
				}),
			],
		});

		const [off, allOff] = drawing.layers;
		expect(off?.filter).toBe(undefined);
		expect(allOff?.filter).toBe(undefined);
		expect(allOff?.opacity).toBeCloseTo(0.5, 2);
		expect(drawing.lost).toBe(undefined);
	});

	it('draws a group’s styles over its layers, and leaves out its mask where the group is clipped, which says so', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
				{
					name: 'Boats',
					blendMode: 'pass through',
					clipping: true,
					mask: {
						left: 0,
						top: 0,
						right: 2,
						bottom: 2,
						imageData: filled(2, 2, [0, 0, 0, 255]),
					},
					effects: {
						dropShadow: [
							{ enabled: true, size: pixels(2), color: { r: 0, g: 0, b: 0 } },
						],
					},
					children: [pixelLayer('Hull', 1, 1, 2, 2, [90, 60, 30, 255])],
				},
			],
		});

		const [, boats] = drawing.layers;
		expect(boats?.clipped).toBe(true);
		expect(boats?.mask).toBe(undefined);
		expect(filterOf(boats)).toContain('drop-shadow-1');
		expect(drawing.lost).toEqual(['effectsDropped']);
		expect(drawingText(drawing)).toContain(
			'<filter id="style-layer-2" x="-2.5" y="-2.5" width="6" height="6"'
		);
	});
});

describe('a Photoshop file’s styles, read with care', () => {
	it('says a clip over a base whose styles reach past it is not as it was, since the clip takes them in', async () => {
		const base = (effects: Layer['effects']) =>
			drawingOf({
				width: 4,
				height: 4,
				children: [
					pixelLayer('Card', 1, 1, 2, 2, [255, 255, 255, 255], { effects }),
					pixelLayer('Photo', 0, 0, 4, 4, [0, 0, 255, 255], { clipping: true }),
				],
			});
		const shadowed = await base({
			dropShadow: [{ enabled: true, size: pixels(2), color: { r: 0, g: 0, b: 0 } }],
		});
		const inside = await base({
			innerShadow: [{ enabled: true, size: pixels(2), color: { r: 0, g: 0, b: 0 } }],
		});

		expect(shadowed.layers[1]?.clipped).toBe(true);
		expect(shadowed.lost).toEqual(['effectsDropped']);
		expect(inside.layers[1]?.clipped).toBe(true);
		expect(inside.lost).toBe(undefined);
	});

	it('writes no number that is not one, whatever the file’s figures', () => {
		const styled = stylesOf(
			{
				effects: {
					dropShadow: [
						{
							enabled: true,
							angle: Number.NaN,
							opacity: Number.NaN,
							distance: pixels(Number.NaN),
							size: pixels(4),
							color: { r: Number.NaN, g: 0, b: 0 },
						},
					],
					outerGlow: {
						enabled: true,
						range: Number.NaN,
						size: pixels(4),
						color: { fr: Number.NaN, fg: 1, fb: 1 },
					},
				},
			},
			{ angle: Number.NaN, fill: 1, overlaid: false }
		);

		expect(styled.filter?.body).toContain('drop-shadow-1');
		expect(styled.filter?.body).toContain('slope="2"');
		expect(styled.filter?.body).not.toContain('NaN');
		expect(styled.filter?.margin).toBeGreaterThan(0);
	});
});

describe('a Photoshop file’s gradient overlays', () => {
	const BLACK = { r: 0, g: 0, b: 0 };
	const WHITE = { r: 255, g: 255, b: 255 };

	/** A gradient of colour stops at their locations, opaque unless opacity stops are given. */
	const gradient = (
		colors: readonly Readonly<{ color: Color; location: number; midpoint?: number }>[],
		opacities: readonly Readonly<{ opacity: number; location: number }>[] = [
			{ opacity: 1, location: 0 },
			{ opacity: 1, location: 1 },
		]
	): EffectSolidGradient => ({
		name: 'Custom',
		type: 'solid',
		smoothness: 0,
		colorStops: colors.map((stop) => ({ midpoint: 0.5, ...stop })),
		opacityStops: opacities.map((stop) => ({ midpoint: 0.5, ...stop })),
	});

	const BLACK_TO_WHITE = gradient([
		{ color: BLACK, location: 0 },
		{ color: WHITE, location: 1 },
	]);

	const overlay = (more: LayerEffectGradientOverlay = {}): LayerEffectGradientOverlay => ({
		enabled: true,
		blendMode: 'normal',
		opacity: 1,
		type: 'linear',
		angle: 0,
		scale: 1,
		align: true,
		interpolationMethod: 'classic',
		gradient: BLACK_TO_WHITE,
		...more,
	});

	/** One layer of `width` by `height` at `left`, `top`, with gradient overlays, as the app paints it. */
	const painted = async (
		styles: readonly LayerEffectGradientOverlay[],
		{
			width = 100,
			height = 1,
			left = 0,
			top = 0,
			canvas = { width: width + left, height: height + top },
			rgba = [0, 0, 255, 255],
			more = {},
		}: Readonly<{
			width?: number;
			height?: number;
			left?: number;
			top?: number;
			canvas?: Readonly<{ width: number; height: number }>;
			rgba?: readonly number[];
			more?: Partial<Layer>;
		}> = {}
	) => {
		const drawing = await drawingOf({
			...canvas,
			children: [
				pixelLayer('Ramp', left, top, width, height, rgba, {
					...more,
					effects: { ...more.effects, gradientOverlay: [...styles] },
				}),
			],
		});
		const [layer] = drawing.layers;
		const png = decoded(layer?.kind === 'raster' ? layer.image?.href : undefined);
		return { drawing, layer, at: png.pixelAt };
	};

	/** A grey's channel, the gradient's place times 255, within a step. */
	const grey = (value: number) => [value, value, value, 255];
	const near = (pixel: readonly number[], expected: readonly number[]) =>
		pixel.forEach((channel, index) =>
			expect(Math.abs(channel - (expected[index] ?? 0))).toBeLessThanOrEqual(2)
		);

	it('paints a linear gradient into the pixels it covers, from its start to its end across the layer', async () => {
		const { drawing, at } = await painted([overlay()]);

		// Each pixel takes the gradient at its centre: the 26th pixel is a quarter along.
		near(at(0, 0), grey(1));
		near(at(25, 0), grey(65));
		near(at(75, 0), grey(192));
		near(at(99, 0), grey(254));
		expect(drawing.lost).toBe(undefined);
	});

	it('turns the gradient to its angle, upward at 90°, and reverses it', async () => {
		const upward = await painted([overlay({ angle: 90 })], { width: 1, height: 100 });
		const reversed = await painted([overlay({ angle: 90, reverse: true })], {
			width: 1,
			height: 100,
		});

		// At 90° the gradient starts at the bottom, as Photoshop's does.
		near(upward.at(0, 99), grey(1));
		near(upward.at(0, 0), grey(254));
		near(reversed.at(0, 0), grey(1));
		near(reversed.at(0, 99), grey(254));
	});

	it('makes the gradient as long as the box is tall at 90° and 270°, and as wide at 0°', async () => {
		const box = { width: 400, height: 50 };
		const upward = await painted([overlay({ angle: 90 })], box);
		const downward = await painted([overlay({ angle: 270 })], box);
		const across = await painted([overlay({ angle: 0 })], box);

		// Up a box wider than it is tall, the gradient runs its whole height, not its width.
		near(upward.at(200, 49), grey(3));
		near(upward.at(200, 24), grey(129));
		near(upward.at(200, 0), grey(252));
		near(downward.at(200, 0), grey(3));
		near(downward.at(200, 49), grey(252));
		near(across.at(0, 25), grey(0));
		near(across.at(200, 25), grey(128));
		near(across.at(399, 25), grey(255));
	});

	it('scales the gradient about its centre, and moves it by its offset', async () => {
		const half = await painted([overlay({ scale: 0.5 })]);
		const moved = await painted([overlay({ offset: { x: 0.25, y: 0 } })]);

		// Half as long: from a quarter of the way to three quarters.
		near(half.at(10, 0), grey(0));
		near(half.at(50, 0), grey(130));
		near(half.at(90, 0), grey(255));
		// Moved a quarter of the layer's width on: still a ramp the layer's width long.
		near(moved.at(20, 0), grey(0));
		near(moved.at(75, 0), grey(130));
	});

	it('lays the gradient over the canvas where it is not aligned with the layer', async () => {
		const { at } = await painted([overlay({ align: false })], {
			width: 50,
			left: 50,
			canvas: { width: 100, height: 1 },
		});

		// The layer's first pixel is the canvas's 51st, half along the canvas's gradient.
		near(at(0, 0), grey(129));
		near(at(49, 0), grey(254));
	});

	it('paints a radial, a reflected and a diamond gradient from the centre out', async () => {
		const box = { width: 101, height: 101 };
		const radial = await painted([overlay({ type: 'radial' })], box);
		const reflected = await painted([overlay({ type: 'reflected' })], box);
		const diamond = await painted([overlay({ type: 'diamond' })], box);

		// The start at the centre; the end half the gradient's length out, the box's half width.
		near(radial.at(50, 50), grey(0));
		near(radial.at(75, 50), grey(126));
		near(radial.at(90, 90), grey(255));
		near(reflected.at(25, 30), grey(126));
		near(reflected.at(75, 90), grey(126));
		// The diamond's edge is as far as its corners, along the axes, are.
		near(diamond.at(75, 50), grey(126));
		near(diamond.at(62, 62), grey(121));
		expect(radial.drawing.lost).toBe(undefined);
	});

	it('mixes the colours as the gradient says: in sRGB, in linear light or perceptually, about each midpoint', async () => {
		// The 50th pixel's centre half way along, with the gradient moved back half a pixel.
		const at = async (method: LayerEffectGradientOverlay['interpolationMethod']) =>
			(
				await painted([
					overlay({ interpolationMethod: method, offset: { x: -0.005, y: 0 } }),
				])
			).at(49, 0);
		// Half way, 0.5 of each channel in sRGB; 0.5 in linear light is sRGB's 188; Oklab's
		// lightness half way is a linear 0.125, sRGB's 99.
		near(await at('classic'), grey(128));
		near(await at('linear'), grey(188));
		near(await at('perceptual'), grey(99));

		// A midpoint a quarter of the way along puts half and half there.
		const { at: early } = await painted([
			overlay({
				gradient: gradient([
					{ color: BLACK, location: 0 },
					{ color: WHITE, location: 1, midpoint: 0.25 },
				]),
			}),
		]);
		near(early(24, 0), grey(126));
		near(early(62, 0), grey(191));
	});

	it('lays the gradient at its opacity stops and its own opacity over the pixels', async () => {
		const { at, drawing } = await painted(
			[
				overlay({
					opacity: 0.5,
					gradient: gradient(
						[
							{ color: { r: 255, g: 0, b: 0 }, location: 0 },
							{ color: { r: 255, g: 0, b: 0 }, location: 1 },
						],
						[
							{ opacity: 0, location: 0 },
							{ opacity: 1, location: 1 },
						]
					),
				}),
			],
			{ rgba: [0, 0, 255, 255] }
		);

		near(at(0, 0), [1, 0, 254, 255]);
		// Half way, a quarter of red over the blue.
		near(at(49, 0), [63, 0, 192, 255]);
		near(at(99, 0), [127, 0, 128, 255]);
		expect(drawing.lost).toBe(undefined);
	});

	it('paints its colour overlay over its gradient overlay, as Photoshop lays them', async () => {
		const { at } = await painted([overlay()], {
			more: {
				effects: {
					solidFill: [{ enabled: true, opacity: 0.5, color: { r: 255, g: 0, b: 0 } }],
				},
			},
		});

		near(at(0, 0), [128, 0, 0, 255]);
		near(at(99, 0), [255, 127, 127, 255]);
	});

	it('paints over the pixels at the fill’s opacity, leaving the layer its own', async () => {
		const { at, layer } = await painted([overlay({ opacity: 0.5 })], {
			rgba: [0, 0, 255, 255],
			more: { fillOpacity: 0, opacity: 0.5 },
		});

		expect(layer?.opacity).toBeCloseTo(0.5, 2);
		// Only the gradient shows, at half: its alpha, and its own colour.
		near(at(0, 0), [1, 1, 1, 128]);
		near(at(99, 0), [254, 254, 254, 128]);
	});

	it.each<[string, LayerEffectGradientOverlay]>([
		['an angle gradient', overlay({ type: 'angle' })],
		['a gradient overlay in a blend other than normal', overlay({ blendMode: 'multiply' })],
		[
			'a noise gradient',
			overlay({
				gradient: {
					name: 'Noise',
					type: 'noise',
					roughness: 0.5,
					colorModel: 'rgb',
					min: [0, 0, 0, 0],
					max: [1, 1, 1, 1],
				},
			}),
		],
	])('leaves out %s, and says so', async (_, style) => {
		const { at, drawing } = await painted([style], { rgba: [0, 0, 255, 255] });

		expect(at(50, 0)).toEqual([0, 0, 255, 255]);
		expect(drawing.lost).toEqual(['effectsDropped']);
	});

	it('leaves out a group’s gradient overlay, and says so', async () => {
		const drawing = await drawingOf({
			width: 4,
			height: 4,
			children: [
				{
					name: 'Group',
					effects: { gradientOverlay: [overlay()] },
					children: [pixelLayer('Inside', 0, 0, 2, 2, [1, 2, 3, 255])],
				},
			],
		});

		expect(drawing.lost).toEqual(['effectsDropped']);
	});

	it('says an overlay not as opaque everywhere is not as it was under a filter that fades a fill showing through it', async () => {
		const stroked = {
			stroke: [
				{
					enabled: true,
					size: pixels(1),
					position: 'inside' as const,
					color: { r: 0, g: 0, b: 0 },
				},
			],
		};
		const uneven = overlay({
			gradient: gradient(
				[
					{ color: WHITE, location: 0 },
					{ color: WHITE, location: 1 },
				],
				[
					{ opacity: 0, location: 0 },
					{ opacity: 1, location: 1 },
				]
			),
		});
		const faded = await painted([uneven], { more: { fillOpacity: 0.5, effects: stroked } });
		const full = await painted([uneven], { more: { effects: stroked } });

		expect(faded.drawing.lost).toEqual(['effectsDropped']);
		// With the fill whole, the paint is opaque wherever the layer is, as the filter takes it.
		expect(full.drawing.lost).toBe(undefined);
		near(full.at(99, 0), [254, 254, 255, 255]);
	});
});

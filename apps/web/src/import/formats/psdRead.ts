import type { BlendMode } from '@skysa/draw-core';
import {
	type BlendMode as PsdBlendMode,
	getCompositeImageData,
	getLayerImageData,
	initializeCanvas,
	type Layer,
	type PixelData,
	type Psd,
	readPsd,
} from 'ag-psd';

import { type ImportRefusal, ImportRefused, refusalOf } from '../formats.js';
import type { ImportedDrawing, ImportedLayer, ImportLoss } from '../layers.js';
import { dataUrlOf } from '../picture.js';
import { pngOf, type RowOf } from '../png.js';

/**
 * A Photoshop file, PSD or its large form PSB, opened as a drawing of its
 * canvas's size (§7, "Import"), read by `ag-psd`: each pixel layer a raster
 * layer holding its pixels as a PNG at its bounds, each group a group, with
 * its name, visibility, opacity, blend mode and lock, and a pixel layer's colour overlay
 * painted into the pixels it covers. What a drawing cannot hold is left out
 * and named: a text layer is kept as the pixels Photoshop drew it with,
 * adjustment layers are dropped, and so are the other layer styles, masks,
 * clipping and the blend modes CSS has no name for. A file whose
 * layers show nothing of their own, as a flattened one, is its composite
 * picture. Each layer's pixels are written as a PNG by the app's own encoder
 * (`../png.ts`), and a file that says it holds more pixels than a drawing
 * can is refused before any of them is decoded.
 */

/**
 * The pixels `ag-psd` decodes are plain arrays of ours rather than a
 * canvas's `ImageData`: no canvas is needed to read a file, in a test as in
 * the page, and none premultiplies what it holds. Nothing here asks it for a
 * canvas.
 */
initializeCanvas(
	() => {
		throw new Error('a Photoshop file is read without a canvas');
	},
	(width, height) =>
		({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData
);

/**
 * The most pixels one layer, or the canvas, may have: a layer's pixels are
 * held whole while it is encoded, and a file can say a layer is far larger
 * than the bytes it holds.
 */
const MOST_PIXELS = 8192 * 8192;

/**
 * The most bytes the whole file's pixels may take decoded, every layer's
 * and the canvas's together, worked out from the file's own figures before
 * any is decoded. One layer's are held at a time, but each ends as a PNG in
 * the drawing's text, which is held whole, in memory and in the store, on a
 * phone as on a desktop. 512 MiB is two and a half times the largest file
 * opened (`IMPORT_MAX_BYTES`, 200 MiB), about what an honest file that size
 * decodes to, as Photoshop's run-length and zip compression shrink pixels
 * two to five times; a file that says it holds more than that, as a small
 * hostile one can, is refused before a pixel of it is decoded.
 */
const MOST_DECODED_BYTES = 512 * 1024 * 1024;

/** The blend modes CSS's `mix-blend-mode` has, by Photoshop's names; the rest are dropped. */
const BLENDS: Readonly<Partial<Record<PsdBlendMode, BlendMode>>> = {
	normal: 'normal',
	darken: 'darken',
	multiply: 'multiply',
	'color burn': 'color-burn',
	lighten: 'lighten',
	screen: 'screen',
	'color dodge': 'color-dodge',
	overlay: 'overlay',
	'soft light': 'soft-light',
	'hard light': 'hard-light',
	difference: 'difference',
	exclusion: 'exclusion',
	hue: 'hue',
	saturation: 'saturation',
	color: 'color',
	luminosity: 'luminosity',
};

/** A group's default: its layers blend with what is below it, as SVG's groups do. */
const PASS_THROUGH: PsdBlendMode = 'pass through';

const isGroup = (layer: Layer): boolean => layer.children !== undefined;

const isAdjustment = (layer: Layer): boolean => layer.adjustment !== undefined;

type Overlay = Readonly<{ red: number; green: number; blue: number; opacity: number }>;

/**
 * The layer's colour overlay where it has one the app paints: one, in
 * normal blend, of a colour given as red, green and blue, as an RGB file's
 * are, on a layer of pixels, not a group, which has none to paint it into,
 * and not blended with them as a group, where the fill's opacity fades the
 * overlay too; a style that is off is none.
 */
const overlayOf = (layer: Layer): Overlay | undefined => {
	const fills = (layer.effects?.solidFill ?? []).filter((fill) => fill.enabled !== false);
	const [fill] = fills;
	const color = fill?.color;
	return isGroup(layer) ||
		layer.blendInteriorElements === true ||
		layer.effects?.disabled === true ||
		fills.length !== 1 ||
		(fill?.blendMode ?? 'normal') !== 'normal' ||
		color === undefined ||
		!('r' in color)
		? undefined
		: { red: color.r, green: color.g, blue: color.b, opacity: fill?.opacity ?? 1 };
};

/** What `effects` holds beside the styles themselves. */
const NOT_STYLES: ReadonlySet<string> = new Set(['disabled', 'scale']);

/** Whether the layer has a style on that the app does not paint. */
const hasStylesDropped = (layer: Layer): boolean => {
	const effects = layer.effects;
	if (effects === undefined || effects.disabled === true) return false;
	const painted = overlayOf(layer) === undefined ? [] : ['solidFill'];
	return Object.entries(effects).some(
		([key, value]) =>
			!NOT_STYLES.has(key) &&
			!painted.includes(key) &&
			value !== undefined &&
			(Array.isArray(value) ? value : [value]).some(
				(style: Readonly<{ enabled?: boolean }>) => style.enabled !== false
			)
	);
};

const hasEffects = (layer: Layer): boolean =>
	hasStylesDropped(layer) ||
	layer.mask !== undefined ||
	layer.realMask !== undefined ||
	layer.vectorMask !== undefined ||
	layer.clipping === true ||
	(layer.blendMode !== undefined &&
		layer.blendMode !== PASS_THROUGH &&
		BLENDS[layer.blendMode] === undefined);

/** Every layer, groups and what they hold, depth first. */
const everyLayer = (layers: readonly Layer[]): readonly Layer[] =>
	layers.flatMap((layer) => [layer, ...everyLayer(layer.children ?? [])]);

/** What of the layers did not come through, each kind once. */
const lostOf = (layers: readonly Layer[]): readonly ImportLoss[] => {
	const all = everyLayer(layers);
	const kept = all.filter((layer) => !isAdjustment(layer));
	return [
		kept.some((layer) => layer.text !== undefined) ? (['textRasterized'] as const) : [],
		kept.some(hasEffects) ? (['effectsDropped'] as const) : [],
		all.some(isAdjustment) ? (['adjustmentsDropped'] as const) : [],
	].flat();
};

const GAMMA = 1 / 2.2;

/**
 * Row `y` of the pixels, 8 bits a channel, made from that row alone: a
 * 16-bit file's are shifted down, and a 32-bit file's, which are linear,
 * take the gamma `ag-psd` gives them when it draws one on a canvas.
 */
const rowsOf =
	({ width, data }: PixelData): RowOf =>
	(y) => {
		const start = y * width * 4;
		const end = start + width * 4;
		if (data instanceof Uint16Array) {
			return new Uint8Array(data.subarray(start, end).map((value) => value >> 8));
		}
		if (data instanceof Float32Array) {
			return new Uint8ClampedArray(
				data
					.subarray(start, end)
					.map((value, index) =>
						Math.round((index % 4 === 3 ? value : Math.max(0, value) ** GAMMA) * 255)
					)
			);
		}
		return data.subarray(start, end);
	};

const boundsOf = (layer: Layer) => {
	const x = layer.left ?? 0;
	const y = layer.top ?? 0;
	return {
		x,
		y,
		width: Math.max(0, (layer.right ?? 0) - x),
		height: Math.max(0, (layer.bottom ?? 0) - y),
	};
};

type ReadsSync = new () => Readonly<{ readAsDataURL: (blob: Blob) => string }>;

/**
 * A PNG as a `data:` URL: in a worker by its `FileReaderSync`, which is the
 * browser's own and many times faster than `btoa` over a large picture, and
 * by `btoa` where there is none, on the page's thread or in a test.
 */
const pngUrlOf = (png: Uint8Array<ArrayBuffer>): string => {
	const Reader = (globalThis as Partial<Readonly<{ FileReaderSync: ReadsSync }>>).FileReaderSync;
	return Reader === undefined
		? dataUrlOf(png, 'image/png')
		: new Reader().readAsDataURL(new Blob([png], { type: 'image/png' }));
};

/**
 * The rows with the overlay painted over the layer's own pixels, as
 * Photoshop paints a style: over the pixels at the fill's opacity, in the
 * shape of the pixels at their own, so that a fill of none leaves the
 * overlay alone.
 */
const overlaid =
	(rowOf: RowOf, overlay: Overlay, fill: number): RowOf =>
	(y) => {
		const row = rowOf(y);
		const colors = [overlay.red, overlay.green, overlay.blue];
		const alphaOf = (index: number) => (row[index - (index % 4) + 3] ?? 0) / 255;
		return Uint8ClampedArray.from(row, (value, index) => {
			const alpha = alphaOf(index);
			const shown = alpha * (overlay.opacity + fill * (1 - overlay.opacity));
			if (index % 4 === 3) return Math.round(shown * 255);
			if (shown === 0) return 0;
			const color = colors[index % 4] ?? 0;
			return Math.round(
				(color * alpha * overlay.opacity + value * alpha * fill * (1 - overlay.opacity)) /
					shown
			);
		});
	};

/** The pixels as a PNG `data:` URL, the layer's overlay painted where it has one. */
const hrefOf = (pixels: PixelData, layer?: Layer): string => {
	const overlay = layer === undefined ? undefined : overlayOf(layer);
	const rows = rowsOf(pixels);
	return pngUrlOf(
		pngOf(
			pixels.width,
			pixels.height,
			overlay === undefined ? rows : overlaid(rows, overlay, layer?.fillOpacity ?? 1)
		)
	);
};

type Canvas = Readonly<{ width: number; height: number }>;

/**
 * Whether the layer has pixels the canvas shows: none where it is empty, or
 * wholly past the canvas's edge, where Photoshop keeps what was moved off it.
 */
const showsPixels = (layer: Layer, canvas: Canvas): boolean => {
	const { x, y, width, height } = boundsOf(layer);
	return (
		width > 0 &&
		height > 0 &&
		x < canvas.width &&
		y < canvas.height &&
		x + width > 0 &&
		y + height > 0
	);
};

/**
 * A layer's pixels, decoded only now, so that one layer's are held at a
 * time. A layer wholly past the canvas's edge is kept as an empty one, its
 * pixels not decoded: they are not seen, and would only weigh the drawing.
 */
const imageOf = (layer: Layer, canvas: Canvas) => {
	if (!showsPixels(layer, canvas)) return undefined;
	const pixels = getLayerImageData(layer);
	return pixels === undefined ? undefined : { ...boundsOf(layer), href: hrefOf(pixels, layer) };
};

/**
 * The layer's opacity and its fill's, as one: a fill's opacity leaves a
 * layer's styles as they are, and those are dropped, so what is left of it
 * is the layer's pixels at both; where an overlay is painted into them, the
 * fill's opacity is painted with it.
 */
const opacityOf = (layer: Layer): number =>
	(layer.opacity ?? 1) * (overlayOf(layer) === undefined ? (layer.fillOpacity ?? 1) : 1);

const lookOf = (layer: Layer) => {
	const blend = layer.blendMode === undefined ? undefined : BLENDS[layer.blendMode];
	const opacity = opacityOf(layer);
	return {
		...(layer.name === undefined ? {} : { name: layer.name }),
		...(layer.hidden === true ? { hidden: true } : {}),
		...(opacity < 1 ? { opacity } : {}),
		...(blend === undefined || blend === 'normal' ? {} : { blend }),
		...(layer.protected?.all === true ? { locked: true } : {}),
	};
};

/**
 * The layers, bottom first, as a drawing's are and as `ag-psd` hands them
 * over: a PSD's first layer record is its bottom layer, and `ag-psd` reads
 * the records from the last and puts each before the ones read, so a
 * `children[0]` is the bottom, though Photoshop's panel shows the top first;
 * adjustment layers left out. One layer's pixels are decoded and encoded
 * after another's, not all of them at once.
 */
const layersOf = (layers: readonly Layer[], canvas: Canvas): readonly ImportedLayer[] =>
	layers.filter((layer) => !isAdjustment(layer)).map((layer) => layerOf(layer, canvas));

const layerOf = (layer: Layer, canvas: Canvas): ImportedLayer =>
	isGroup(layer)
		? { kind: 'group', ...lookOf(layer), children: layersOf(layer.children ?? [], canvas) }
		: { kind: 'raster', ...lookOf(layer), image: imageOf(layer, canvas) };

/**
 * A file whose layers show nothing of their own: one with none, as Photoshop
 * writes a flattened file, or one empty layer with no name, as `ag-psd` and
 * other tools that must write a layer write one, or only adjustment layers
 * and empty ones. Its composite picture is what it looks like.
 */
const isFlat = (layers: readonly Layer[], canvas: Canvas): boolean =>
	everyLayer(layers).every(
		(layer) => isGroup(layer) || isAdjustment(layer) || !showsPixels(layer, canvas)
	);

/** A flattened file's composite picture, as one layer named after the file. */
const compositeOf = (psd: Psd, stem: string | undefined): readonly ImportedLayer[] => {
	const pixels = getCompositeImageData(psd);
	if (pixels === undefined) return [];
	const image = { x: 0, y: 0, width: psd.width, height: psd.height, href: hrefOf(pixels) };
	return [{ kind: 'raster', ...(stem === undefined ? {} : { name: stem }), image }];
};

/** The colour modes `ag-psd` reads, by the header's number, and the depths it reads each at. */
const DEPTHS: Readonly<Record<number, readonly number[]>> = {
	// Bitmap, greyscale, indexed, RGB, CMYK.
	0: [1],
	1: [8, 16, 32],
	2: [8],
	3: [8, 16, 32],
	4: [8, 16],
};

const CMYK = 4;

type Header = Readonly<{
	version: number;
	width: number;
	height: number;
	depth: number;
	mode: number;
}>;

/** The file's header, read here so that what it is is known before `ag-psd` reads a byte past it. */
const headerOf = (bytes: Uint8Array): Header => {
	if (bytes.length < 26) throw new ImportRefused('unreadable');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return {
		version: view.getUint16(4),
		height: view.getUint32(14),
		width: view.getUint32(18),
		depth: view.getUint16(22),
		mode: view.getUint16(24),
	};
};

/** A header the app reads, or the reason it does not. */
const checked = (header: Header): Header => {
	const depths = DEPTHS[header.mode];
	if (
		(header.version !== 1 && header.version !== 2) ||
		depths === undefined ||
		!depths.includes(header.depth)
	) {
		throw new ImportRefused('unsupported-version');
	}
	// No drawing is narrower or shorter than a pixel, and Photoshop writes none.
	if (header.width === 0 || header.height === 0) throw new ImportRefused('unreadable');
	if (header.width * header.height > MOST_PIXELS) throw new ImportRefused('too-large');
	return header;
};

/**
 * The bytes `pixels` pixels take as `ag-psd` decodes them: four channels at
 * the file's depth, and a CMYK file's five beside them while it converts,
 * then a row of 8-bit ones at a time for the PNG, which is nothing beside it.
 */
const decodedBytes = (pixels: number, header: Header): number =>
	pixels * (header.mode === CMYK ? 9 : 4) * Math.max(1, header.depth / 8);

/**
 * Refused as too large where a layer, or all of them and the canvas
 * together, would take more than is held decoding them: from the file's own
 * figures, before any is decoded.
 */
const withinBudget = (layers: readonly Layer[], header: Header): void => {
	const canvas = { width: header.width, height: header.height };
	const shown = everyLayer(layers).filter(
		(layer) => !isGroup(layer) && !isAdjustment(layer) && showsPixels(layer, canvas)
	);
	const sizes = shown.map((layer) => boundsOf(layer).width * boundsOf(layer).height);
	const total = [header.width * header.height, ...sizes].reduce(
		(sum, pixels) => sum + decodedBytes(pixels, header),
		0
	);
	if (sizes.some((pixels) => pixels > MOST_PIXELS) || total > MOST_DECODED_BYTES) {
		throw new ImportRefused('too-large');
	}
};

/**
 * What `ag-psd` says when the file is one, but of a kind it cannot read,
 * past what the header says (`checked`): its words, at the version pinned.
 */
const UNSUPPORTED = [
	'Invalid PSD file version',
	'Color mode not supported',
	'bitsPerChannel not supported',
	'Invalid bitsPerChannel',
	'Invalid bitDepth',
];

const refusedFor = (error: unknown): ImportRefused => {
	if (error instanceof ImportRefused) return error;
	const message = error instanceof Error ? error.message : '';
	if (message === 'Exceeded memory limit' || message.startsWith('Invalid size:')) {
		return new ImportRefused('too-large');
	}
	return new ImportRefused(
		UNSUPPORTED.some((start) => message.startsWith(start))
			? 'unsupported-version'
			: 'unreadable'
	);
};

/**
 * The most `ag-psd` may decode reading the file's structure: what it holds
 * beside the layers' pixels, which are left encoded, its descriptors, text
 * and the patterns it decodes as it reads them. None of those is used here,
 * so the limit is small; a pattern past it is skipped, and a structure past
 * it is refused as too large, rather than gigabytes decoded before the budget
 * (`withinBudget`) is even reached.
 */
const MOST_STRUCTURE_BYTES = 64 * 1024 * 1024;

/** The file's structure, with each layer's pixels left encoded until it is converted. */
const structureOf = (bytes: Uint8Array): Psd =>
	readPsd(bytes, {
		useRawData: true,
		skipThumbnail: true,
		skipLinkedFilesData: true,
		imageResourcesWhitelist: [],
		totalMemoryLimit: MOST_STRUCTURE_BYTES,
	});

/** A Photoshop file as a drawing, or the `ImportRefused` it is refused with. Synchronous: run it in a worker. */
export const readPsdDrawing = (bytes: Uint8Array, stem: string | undefined): ImportedDrawing => {
	try {
		const header = checked(headerOf(bytes));
		const psd = structureOf(bytes);
		const canvas = { width: psd.width, height: psd.height };
		const children = psd.children ?? [];
		withinBudget(children, header);
		const flat = isFlat(children, canvas);
		const layers = flat ? compositeOf(psd, stem) : layersOf(children, canvas);
		// A flattened file's composite is what it looks like, adjustments and all.
		const lost = flat ? [] : lostOf(children);
		return { size: canvas, layers, ...(lost.length === 0 ? {} : { lost }) };
	} catch (error) {
		throw refusedFor(error);
	}
};

/** What the page posts to the worker: the file's bytes, transferred, and its name without its extension. */
export type PsdRequest = Readonly<{ bytes: ArrayBuffer; stem: string | undefined }>;

/** What the worker posts back: the drawing, or why the file was refused. */
export type PsdReply =
	Readonly<{ drawing: ImportedDrawing }> | Readonly<{ refusal: ImportRefusal }>;

/** The reply to a request; never throws. */
export const answerPsd = (request: PsdRequest): PsdReply => {
	try {
		return { drawing: readPsdDrawing(new Uint8Array(request.bytes), request.stem) };
	} catch (error) {
		return { refusal: refusalOf(error) };
	}
};

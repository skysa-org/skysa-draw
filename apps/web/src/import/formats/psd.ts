import type { BlendMode } from '@skysa/draw-core';
import {
	type BlendMode as PsdBlendMode,
	getCompositeImageData,
	getLayerImageData,
	initializeCanvas,
	type Layer,
	type PixelArray,
	type PixelData,
	type Psd,
	readPsd,
} from 'ag-psd';

import { type ImportConverter, ImportRefused } from '../formats.js';
import type { ImportedDrawing, ImportedLayer, ImportLoss } from '../layers.js';
import { dataUrlOf } from '../picture.js';

/**
 * A Photoshop file, PSD or its large form PSB, opened as a drawing of its
 * canvas's size (§7, "Import"), read by `ag-psd`: each pixel layer a raster
 * layer holding its pixels as a PNG at its bounds, each group a group, with
 * its name, visibility, opacity, blend mode and lock. What a drawing cannot
 * hold is left out and named: a text layer is kept as the pixels Photoshop
 * drew it with, adjustment layers are dropped, and so are layer styles,
 * masks, clipping and the blend modes CSS has no name for. A file with no
 * layers, as a flattened one is, is its composite picture.
 */

/** A layer's pixels as the PNG encoder takes them: 8-bit RGBA, not premultiplied. */
export type Pixels = Readonly<{
	width: number;
	height: number;
	data: Uint8ClampedArray<ArrayBuffer>;
}>;

/** Pixels to PNG bytes. */
export type EncodePng = (pixels: Pixels) => Promise<Uint8Array>;

/**
 * The browser's own PNG encoder, through an `OffscreenCanvas`: no library of
 * our own for it, and `putImageData` keeps the pixels as they are.
 */
const canvasPng: EncodePng = async ({ width, height, data }) => {
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext('2d');
	if (context === null) throw new Error('there is no 2D canvas here');
	context.putImageData(new ImageData(data, width, height), 0, 0);
	const blob = await canvas.convertToBlob({ type: 'image/png' });
	return new Uint8Array(await blob.arrayBuffer());
};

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
 * The most pixels one layer may have: its pixels are held whole while it is
 * encoded, and a file can say a layer is far larger than the bytes it holds.
 */
const MOST_PIXELS = 8192 * 8192;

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

const hasEffects = (layer: Layer): boolean =>
	(layer.effects !== undefined && layer.effects.disabled !== true) ||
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
 * The pixels as 8 bits a channel: a 16-bit file's are shifted down, and a
 * 32-bit file's, which are linear, take the gamma `ag-psd` gives them when it
 * draws one on a canvas.
 */
const eightBit = (data: PixelArray): Uint8ClampedArray<ArrayBuffer> => {
	if (data instanceof Uint16Array) return Uint8ClampedArray.from(data, (value) => value >> 8);
	if (data instanceof Float32Array) {
		return Uint8ClampedArray.from(data, (value, index) =>
			Math.round((index % 4 === 3 ? value : value ** GAMMA) * 255)
		);
	}
	const { buffer } = data;
	return buffer instanceof ArrayBuffer
		? new Uint8ClampedArray(buffer, data.byteOffset, data.length)
		: Uint8ClampedArray.from(data);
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

/** The pixels as a PNG `data:` URL. */
const hrefOf = async (pixels: PixelData, encode: EncodePng): Promise<string> =>
	dataUrlOf(
		await encode({ width: pixels.width, height: pixels.height, data: eightBit(pixels.data) }),
		'image/png'
	);

/** A layer's pixels, decoded only now, so that one layer's are held at a time. */
const imageOf = async (layer: Layer, encode: EncodePng) => {
	const bounds = boundsOf(layer);
	if (bounds.width === 0 || bounds.height === 0) return undefined;
	if (bounds.width * bounds.height > MOST_PIXELS) throw new ImportRefused('too-large');
	const pixels = getLayerImageData(layer);
	return pixels === undefined ? undefined : { ...bounds, href: await hrefOf(pixels, encode) };
};

/**
 * The layer's opacity and its fill's, as one: a fill's opacity leaves a
 * layer's styles as they are, and those are dropped, so what is left of it
 * is the layer's pixels at both.
 */
const opacityOf = (layer: Layer): number => (layer.opacity ?? 1) * (layer.fillOpacity ?? 1);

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
 * The layers, bottom first as a drawing's are, though Photoshop's and
 * `ag-psd`'s are top first; adjustment layers left out. One layer's pixels
 * are decoded and encoded after another's, not all of them at once.
 */
const layersOf = (layers: readonly Layer[], encode: EncodePng): Promise<readonly ImportedLayer[]> =>
	layers
		.filter((layer) => !isAdjustment(layer))
		.reduceRight<Promise<readonly ImportedLayer[]>>(
			async (sofar, layer) => [...(await sofar), await layerOf(layer, encode)],
			Promise.resolve([])
		);

const layerOf = async (layer: Layer, encode: EncodePng): Promise<ImportedLayer> =>
	isGroup(layer)
		? {
				kind: 'group',
				...lookOf(layer),
				children: await layersOf(layer.children ?? [], encode),
			}
		: { kind: 'raster', ...lookOf(layer), image: await imageOf(layer, encode) };

/**
 * A file with no layers, as Photoshop writes a flattened one, or with one
 * empty layer with no name, as `ag-psd` and other tools that must write a
 * layer write one.
 */
const isFlat = (layers: readonly Layer[]): boolean =>
	layers.every(
		(layer) =>
			!isGroup(layer) &&
			(layer.name ?? '') === '' &&
			boundsOf(layer).width * boundsOf(layer).height === 0
	);

/** A flattened file's composite picture, as one layer named after the file. */
const compositeOf = async (
	psd: Psd,
	stem: string | undefined,
	encode: EncodePng
): Promise<readonly ImportedLayer[]> => {
	if (psd.width * psd.height > MOST_PIXELS) throw new ImportRefused('too-large');
	const pixels = getCompositeImageData(psd);
	if (pixels === undefined) return [];
	const image = { x: 0, y: 0, width: psd.width, height: psd.height };
	return [
		{
			kind: 'raster',
			...(stem === undefined ? {} : { name: stem }),
			image: { ...image, href: await hrefOf(pixels, encode) },
		},
	];
};

/** What `ag-psd` says when the file is one, but of a kind it cannot read. */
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
	if (message === 'Exceeded memory limit') return new ImportRefused('too-large');
	return new ImportRefused(
		UNSUPPORTED.some((start) => message.startsWith(start))
			? 'unsupported-version'
			: 'unreadable'
	);
};

/** The file's structure, with each layer's pixels left encoded until it is converted. */
const structureOf = (bytes: Uint8Array): Psd =>
	readPsd(bytes, {
		useRawData: true,
		skipThumbnail: true,
		skipLinkedFilesData: true,
		imageResourcesWhitelist: [],
	});

/** The converter, with the PNG encoder it uses: the browser's, but in a test. */
export const psdConverter =
	(encode: EncodePng = canvasPng): ImportConverter =>
	async (input) => {
		try {
			const psd = structureOf(input.bytes);
			const children = psd.children ?? [];
			const layers = isFlat(children)
				? await compositeOf(psd, input.stem, encode)
				: await layersOf(children, encode);
			const lost = lostOf(children);
			const drawing: ImportedDrawing = {
				size: { width: psd.width, height: psd.height },
				layers,
				...(lost.length === 0 ? {} : { lost }),
			};
			return drawing;
		} catch (error) {
			throw refusedFor(error);
		}
	};

export const convertPsd = psdConverter();

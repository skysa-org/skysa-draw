import type { BlendMode } from '@skysa/draw-core';
import {
	type BlendMode as PsdBlendMode,
	getCompositeImageData,
	getLayerImageData,
	getLayerMaskImageData,
	getLayerRealMaskImageData,
	initializeCanvas,
	type Layer,
	type LayerMaskData,
	type PixelData,
	type Psd,
	readPsd,
} from 'ag-psd';

import { type ImportRefusal, ImportRefused, refusalOf } from '../formats.js';
import type {
	ImportedDrawing,
	ImportedImage,
	ImportedLayer,
	ImportedMask,
	ImportLoss,
} from '../layers.js';
import { dataUrlOf } from '../picture.js';
import { pngOf, type RowOf } from '../png.js';
import {
	adjustedAll,
	adjustedRun,
	fadedBy,
	type MappedAdjustments,
	mapPsdAdjustment,
} from './psdAdjustments.js';
import { type Box, gradientPaintOf, type Paint } from './psdGradient.js';
import {
	densityOf,
	hasUserMask,
	hasVectorMask,
	maskDataOf,
	type MaskPlan,
	maskPlanOf,
} from './psdMasks.js';
import { DEFAULT_ANGLE, type Styled, stylesOf } from './psdStyles.js';
import { type TextBody, textBodyOf, type TextPaint } from './psdText.js';

initializeCanvas(
	() => {
		throw new Error('a Photoshop file is read without a canvas');
	},
	(width, height) =>
		({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData
);

const MOST_PIXELS = 8192 * 8192;

const MOST_DECODED_BYTES = 512 * 1024 * 1024;

const BLENDS: Readonly<Partial<Record<PsdBlendMode, BlendMode>>> = {
	normal: 'normal',
	darken: 'darken',
	multiply: 'multiply',
	'color burn': 'color-burn',
	lighten: 'lighten',
	screen: 'screen',
	'color dodge': 'color-dodge',
	'linear dodge': 'plus-lighter',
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

const PASS_THROUGH: PsdBlendMode = 'pass through';

const isGroup = (layer: Layer): boolean => layer.children !== undefined;

const isAdjustment = (layer: Layer): boolean => layer.adjustment !== undefined;

const isolates = (group: Layer): boolean =>
	group.blendMode !== undefined && group.blendMode !== PASS_THROUGH;

const paintable = (layer: Layer): boolean =>
	!isGroup(layer) && layer.blendInteriorElements !== true && layer.effects?.disabled !== true;

const colourOverlayOf = (layer: Layer): Paint | undefined => {
	const fills = (layer.effects?.solidFill ?? []).filter((fill) => fill.enabled !== false);
	const [fill] = fills;
	const color = fill?.color;
	if (
		fills.length !== 1 ||
		(fill?.blendMode ?? 'normal') !== 'normal' ||
		color === undefined ||
		!('r' in color)
	)
		return undefined;
	const opacity = fill?.opacity ?? 1;
	const tint = { red: color.r, green: color.g, blue: color.b, opacity };
	return { tintAt: () => tint, opacity, even: true };
};

type Overlays = Readonly<{
	paints: readonly Paint[];
	colour: boolean;
	gradients: boolean;
	near: boolean;
}>;

const NO_OVERLAYS: Overlays = { paints: [], colour: false, gradients: false, near: false };

const overlaysOf = (layer: Layer, canvas: Canvas): Overlays => {
	if (!paintable(layer)) return NO_OVERLAYS;
	const colour = colourOverlayOf(layer);
	const on = (layer.effects?.gradientOverlay ?? []).filter((style) => style.enabled !== false);
	const canvasBox = { x: 0, y: 0, width: canvas.width, height: canvas.height };
	const gradients = [...on].reverse().flatMap((style) => {
		const painted = gradientPaintOf(style, boundsOf(layer), canvasBox);
		return painted === undefined ? [] : [painted];
	});
	return {
		paints: [...gradients.map((each) => each.paint), ...(colour === undefined ? [] : [colour])],
		colour: colour !== undefined,
		gradients: gradients.length === on.length,
		near: gradients.some((each) => each.near),
	};
};

const blendLost = (layer: Layer): boolean =>
	layer.blendMode !== undefined &&
	layer.blendMode !== PASS_THROUGH &&
	BLENDS[layer.blendMode] === undefined;

type Context = Readonly<{
	canvas: Canvas;
	angle: number;
	masked: ReadonlySet<Layer>;
}>;

const paintAlphaOf = (layer: Layer, canvas: Canvas): number =>
	1 -
	overlaysOf(layer, canvas).paints.reduce(
		(clear, paint) => clear * (1 - paint.opacity),
		1 - (layer.fillOpacity ?? 1)
	);

const styledOf = (layer: Layer, context: Context): Styled => {
	const overlays = overlaysOf(layer, context.canvas);
	return stylesOf(layer, {
		angle: context.angle,
		fill: paintAlphaOf(layer, context.canvas),
		overlaid: overlays.colour,
		graded: overlays.gradients,
	});
};

const overlaysLost = (layer: Layer, context: Context): boolean => {
	const overlays = overlaysOf(layer, context.canvas);
	return (
		overlays.near ||
		(styledOf(layer, context).filter !== undefined &&
			(layer.fillOpacity ?? 1) < 1 &&
			overlays.paints.some((paint) => !paint.even))
	);
};

type Clip = 'none' | 'clipped' | 'lost';

const clipBaseOf = (layers: readonly Layer[], index: number): Layer | undefined =>
	layers[index]?.clipping === true
		? layers
				.slice(0, index)
				.reverse()
				.find((each) => each.clipping !== true)
		: undefined;

const clipOf = (layers: readonly Layer[], index: number, context: Context): Clip => {
	const base = clipBaseOf(layers, index);
	if (base === undefined) return 'none';
	if (!isAdjustment(base)) return 'clipped';
	return plainAdjustment(base, context) ? 'none' : 'lost';
};

const clippedToLayer = (layers: readonly Layer[], index: number): boolean => {
	const base = clipBaseOf(layers, index);
	return base !== undefined && !isAdjustment(base);
};

const clipWidened = (layers: readonly Layer[], index: number, context: Context): boolean => {
	const base = clipBaseOf(layers, index);
	return base !== undefined && !isAdjustment(base) && styledOf(base, context).outside;
};

const planOf = (layer: Layer, clip: Clip): MaskPlan =>
	maskPlanOf(layer, isGroup(layer) && clip === 'clipped');

const layerLost = (layer: Layer, clip: Clip, context: Context): boolean =>
	blendLost(layer) ||
	clip === 'lost' ||
	planOf(layer, clip).lost ||
	styledOf(layer, context).lost ||
	overlaysLost(layer, context);

const effectsLostIn = (layers: readonly Layer[], context: Context): boolean =>
	layers.some(
		(layer, index) =>
			!isAdjustment(layer) &&
			(layerLost(layer, clipOf(layers, index, context), context) ||
				clipWidened(layers, index, context) ||
				effectsLostIn(layer.children ?? [], context))
	);

const everyLayer = (layers: readonly Layer[]): readonly Layer[] =>
	layers.flatMap((layer) => [layer, ...everyLayer(layer.children ?? [])]);

const adjustmentLossesIn = (
	layers: readonly Layer[],
	isolated: boolean,
	context: Context
): readonly ImportLoss[] =>
	layers.flatMap((layer, index): readonly ImportLoss[] => {
		if (isGroup(layer))
			return adjustmentLossesIn(layer.children ?? [], isolates(layer), context);
		if (!isAdjustment(layer)) return [];
		const kept = keptAdjustmentsOf(layer, context);
		if (kept === undefined) return ['adjustmentsDropped'];
		const spills = !isolated && !clippedToLayer(layers, index);
		const base = clippedToLayer(layers, index) ? clipBaseOf(layers, index) : undefined;
		const overStyles = base !== undefined && styledOf(base, context).filter !== undefined;
		return kept.list.length > 0 && (kept.near || spills || overStyles)
			? ['adjustmentsNear']
			: [];
	});

const lostOf = (layers: readonly Layer[], context: Context): readonly ImportLoss[] => {
	const adjustments = adjustmentLossesIn(layers, true, context);
	const texts = textPlansIn(layers, context);
	return [
		texts.some((plan) => plan === undefined) ? (['textRasterized'] as const) : [],
		texts.some((plan) => plan === 'unread') ? (['textUnread'] as const) : [],
		texts.some((plan) => typeof plan === 'object' && plan.near)
			? (['textApproximated'] as const)
			: [],
		effectsLostIn(layers, context) ? (['effectsDropped'] as const) : [],
		adjustments.includes('adjustmentsDropped') ? (['adjustmentsDropped'] as const) : [],
		adjustments.includes('adjustmentsNear') ? (['adjustmentsNear'] as const) : [],
	].flat();
};

const GAMMA = 1 / 2.2;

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

const pngUrlOf = (png: Uint8Array<ArrayBuffer>): string => {
	const Reader = (globalThis as Partial<Readonly<{ FileReaderSync: ReadsSync }>>).FileReaderSync;
	return Reader === undefined
		? dataUrlOf(png, 'image/png')
		: new Reader().readAsDataURL(new Blob([png], { type: 'image/png' }));
};

type Mix = Readonly<{ opacity: number; painted: readonly number[]; kept: number }>;

const mixAt = (paints: readonly Paint[], fill: number, x: number, y: number): Mix =>
	paints.reduce<Mix>(
		(below, paint) => {
			const tint = paint.tintAt(x, y);
			const colors = [tint.red, tint.green, tint.blue];
			return {
				opacity: tint.opacity + below.opacity * (1 - tint.opacity),
				painted: colors.map(
					(color, channel) =>
						color * tint.opacity + (below.painted[channel] ?? 0) * (1 - tint.opacity)
				),
				kept: below.kept * (1 - tint.opacity),
			};
		},
		{ opacity: fill, painted: [0, 0, 0], kept: fill }
	);

type Painting = Readonly<{
	paints: readonly Paint[];
	fill: number;
	faded: boolean;
	at: Box;
}>;

const overlaid =
	(rowOf: RowOf, { paints, fill, faded, at }: Painting): RowOf =>
	(y) => {
		const row = rowOf(y);
		const mixes = Array.from({ length: at.width }, (_, column) =>
			mixAt(paints, fill, at.x + column, at.y + y)
		);
		return Uint8ClampedArray.from(row, (value, index) => {
			const pixel = Math.floor(index / 4);
			const alpha = (row[pixel * 4 + 3] ?? 0) / 255;
			const mix = mixes[pixel] ?? { opacity: fill, painted: [0, 0, 0], kept: fill };
			const shown = alpha * mix.opacity;
			if (index % 4 === 3) return Math.round((faded ? shown : alpha) * 255);
			if (shown === 0) return 0;
			return Math.round(((mix.painted[index % 4] ?? 0) + value * mix.kept) / mix.opacity);
		});
	};

const hrefOf = (pixels: PixelData, painting?: Painting): string => {
	const rows = rowsOf(pixels);
	return pngUrlOf(
		pngOf(
			pixels.width,
			pixels.height,
			painting === undefined || painting.paints.length === 0 ? rows : overlaid(rows, painting)
		)
	);
};

type Canvas = Readonly<{ width: number; height: number }>;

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

const imageOf = (layer: Layer, canvas: Canvas, faded: boolean): ImportedImage | undefined => {
	if (!showsPixels(layer, canvas)) return undefined;
	const pixels = getLayerImageData(layer);
	const at = boundsOf(layer);
	const painting = {
		paints: overlaysOf(layer, canvas).paints,
		fill: layer.fillOpacity ?? 1,
		faded,
		at: { ...at, width: pixels?.width ?? 0 },
	};
	return pixels === undefined ? undefined : { ...at, href: hrefOf(pixels, painting) };
};

const opacityOf = (layer: Layer, filtered: boolean, canvas: Canvas): number =>
	(layer.opacity ?? 1) *
	(filtered || overlaysOf(layer, canvas).paints.length > 0 ? 1 : (layer.fillOpacity ?? 1));

const lookOf = (layer: Layer, filtered: boolean, canvas: Canvas) => {
	const blend = layer.blendMode === undefined ? undefined : BLENDS[layer.blendMode];
	const opacity = opacityOf(layer, filtered, canvas);
	return {
		...(layer.name === undefined ? {} : { name: layer.name }),
		...(layer.hidden === true ? { hidden: true } : {}),
		...(opacity < 1 ? { opacity } : {}),
		...(blend === undefined || blend === 'normal' ? {} : { blend }),
		...(layer.protected?.all === true ? { locked: true } : {}),
	};
};

const maskBoxOf = (mask: LayerMaskData): Box => {
	const x = mask.left ?? 0;
	const y = mask.top ?? 0;
	return {
		x,
		y,
		width: Math.max(0, (mask.right ?? 0) - x),
		height: Math.max(0, (mask.bottom ?? 0) - y),
	};
};

const meetOf = (one: Box, other: Box): Box | undefined => {
	const x = Math.max(one.x, other.x);
	const y = Math.max(one.y, other.y);
	const width = Math.min(one.x + one.width, other.x + other.width) - x;
	const height = Math.min(one.y + one.height, other.y + other.height) - y;
	return width > 0 && height > 0 ? { x, y, width, height } : undefined;
};

const greyRows =
	(pixels: PixelData, box: Box, shown: Box, density: number): RowOf =>
	(y) => {
		const row = rowsOf(pixels)(shown.y - box.y + y);
		const start = (shown.x - box.x) * 4;
		return Uint8ClampedArray.from(
			row.subarray(start, start + shown.width * 4),
			(value, index) => (index % 4 === 3 ? 255 : 255 - density * (255 - value))
		);
	};

const maskOf = (layer: Layer, plan: MaskPlan, crop: Box | undefined): ImportedMask | undefined => {
	const data = maskDataOf(layer, plan.source);
	if (data === undefined) return undefined;
	const density = densityOf(layer, plan.source);
	const outside = 1 - density * (1 - (data.defaultColor ?? 0) / 255);
	const box = maskBoxOf(data);
	const shown = crop === undefined ? box : meetOf(box, crop);
	const pixels =
		shown === undefined || shown.width === 0 || shown.height === 0
			? undefined
			: plan.source === 'real'
				? getLayerRealMaskImageData(layer)
				: getLayerMaskImageData(layer);
	const image =
		pixels === undefined ||
		shown === undefined ||
		pixels.width !== box.width ||
		pixels.height !== box.height
			? undefined
			: {
					...shown,
					href: pngUrlOf(
						pngOf(shown.width, shown.height, greyRows(pixels, box, shown, density))
					),
				};
	return image === undefined && outside >= 1 ? undefined : { image, outside };
};

const plainBlend = (layer: Layer): boolean =>
	layer.blendMode === undefined ||
	layer.blendMode === 'normal' ||
	layer.blendMode === PASS_THROUGH;

const masksHide = (layer: Layer): boolean => {
	if (hasVectorMask(layer)) return true;
	const mask = layer.mask;
	if (!hasUserMask(layer) || mask === undefined || densityOf(layer, 'user') === 0) return false;
	if ((mask.defaultColor ?? 0) < 255) return true;
	const box = maskBoxOf(mask);
	if (box.width === 0 || box.height === 0) return false;
	const pixels = getLayerMaskImageData(layer);
	if (pixels === undefined) return true;
	const rows = rowsOf(pixels);
	return Array.from({ length: pixels.height }, (_, y) => rows(y)).some((row) =>
		row.some((value, index) => index % 4 === 0 && value < 255)
	);
};

const plainAdjustment = (layer: Layer, context: Context): boolean =>
	layer.hidden !== true &&
	!context.masked.has(layer) &&
	(layer.opacity ?? 1) * (layer.fillOpacity ?? 1) >= 1 &&
	plainBlend(layer);

const keptAdjustmentsOf = (layer: Layer, context: Context): MappedAdjustments | undefined => {
	if (layer.adjustment === undefined || layer.hidden === true || context.masked.has(layer))
		return undefined;
	const mapped = mapPsdAdjustment(layer.adjustment);
	if (mapped === undefined) return undefined;
	const faded = fadedBy(mapped, (layer.opacity ?? 1) * (layer.fillOpacity ?? 1));
	return { ...faded, near: faded.near || !plainBlend(layer) };
};

const layersOf = (layers: readonly Layer[], context: Context): readonly ImportedLayer[] =>
	layers.reduce<readonly ImportedLayer[]>((below, layer, index) => {
		if (!isAdjustment(layer))
			return [...below, ...layerOf(layer, clipOf(layers, index, context), context)];
		const kept = keptAdjustmentsOf(layer, context);
		if (kept === undefined || kept.list.length === 0) return below;
		const named = layer.name === undefined ? {} : { name: layer.name };
		return clippedToLayer(layers, index)
			? adjustedRun(below, kept.list, named)
			: adjustedAll(below, kept.list, named);
	}, []);

const textPlanOf = (
	layer: Layer,
	clip: Clip,
	context: Context
): TextBody | 'unread' | undefined => {
	if (layer.text === undefined || isGroup(layer)) return undefined;
	const overlays = overlaysOf(layer, context.canvas);
	const graded =
		paintable(layer) &&
		(layer.effects?.gradientOverlay ?? []).some((style) => style.enabled !== false);
	const plan = planOf(layer, clip);
	const masked = plan.source !== undefined || plan.clipPath !== undefined;
	const filtered = styledOf(layer, context).filter !== undefined;
	if (
		graded ||
		overlays.paints.some((each) => !each.even) ||
		(masked && (filtered || clip === 'clipped'))
	) {
		return undefined;
	}
	const mix = mixAt(overlays.paints, layer.fillOpacity ?? 1, 0, 0);
	const painted = overlays.paints.length > 0 && mix.opacity > 0;
	const paint: TextPaint = {
		recolour: ({ red, green, blue }) =>
			painted
				? {
						red: ((mix.painted[0] ?? 0) + red * mix.kept) / mix.opacity,
						green: ((mix.painted[1] ?? 0) + green * mix.kept) / mix.opacity,
						blue: ((mix.painted[2] ?? 0) + blue * mix.kept) / mix.opacity,
					}
				: { red, green, blue },
		opacity: overlays.paints.length > 0 && !filtered ? mix.opacity : undefined,
	};
	return textBodyOf(
		layer.text,
		showsPixels(layer, context.canvas) ? boundsOf(layer) : undefined,
		paint
	);
};

const textPlansIn = (
	layers: readonly Layer[],
	context: Context
): readonly (TextBody | 'unread' | undefined)[] =>
	layers.flatMap((layer, index) =>
		isAdjustment(layer)
			? []
			: [
					...(layer.text === undefined || isGroup(layer)
						? []
						: [textPlanOf(layer, clipOf(layers, index, context), context)]),
					...textPlansIn(layer.children ?? [], context),
				]
	);

const layerOf = (layer: Layer, clip: Clip, context: Context): readonly ImportedLayer[] => {
	const text = layer.text === undefined ? undefined : textPlanOf(layer, clip, context);
	if (typeof text !== 'object') return [oneLayerOf(layer, clip, context)];
	const mask = maskOf(layer, planOf(layer, clip), undefined);
	const vector: ImportedLayer = {
		kind: 'vector',
		...layerLookOf(layer, clip, context),
		...(mask === undefined ? {} : { mask }),
		body: text.body,
	};
	return text.near ? [{ ...oneLayerOf(layer, clip, context), hidden: true }, vector] : [vector];
};

const layerLookOf = (layer: Layer, clip: Clip, context: Context) => {
	const { filter } = styledOf(layer, context);
	const plan = planOf(layer, clip);
	return {
		...lookOf(layer, filter !== undefined, context.canvas),
		...(clip === 'clipped' ? { clipped: true } : {}),
		...(plan.clipPath === undefined ? {} : { clipPath: plan.clipPath }),
		...(filter === undefined ? {} : { filter }),
	};
};

const oneLayerOf = (layer: Layer, clip: Clip, context: Context): ImportedLayer => {
	const { filter } = styledOf(layer, context);
	const plan = planOf(layer, clip);
	const look = layerLookOf(layer, clip, context);
	if (isGroup(layer)) {
		const mask = maskOf(layer, plan, undefined);
		return {
			kind: 'group',
			...look,
			...(mask === undefined ? {} : { mask }),
			children: layersOf(layer.children ?? [], context),
		};
	}
	const image = imageOf(layer, context.canvas, filter === undefined);
	const mask = image === undefined ? undefined : maskOf(layer, plan, image);
	return { kind: 'raster', ...look, ...(mask === undefined ? {} : { mask }), image };
};

const isFlat = (layers: readonly Layer[], canvas: Canvas): boolean =>
	everyLayer(layers).every(
		(layer) => isGroup(layer) || isAdjustment(layer) || !showsPixels(layer, canvas)
	);

const compositeOf = (psd: Psd, stem: string | undefined): readonly ImportedLayer[] => {
	const pixels = getCompositeImageData(psd);
	if (pixels === undefined) return [];
	const image = { x: 0, y: 0, width: psd.width, height: psd.height, href: hrefOf(pixels) };
	return [{ kind: 'raster', ...(stem === undefined ? {} : { name: stem }), image }];
};

// https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/
const [BITMAP, GREYSCALE, INDEXED, RGB, CMYK] = [0, 1, 2, 3, 4];

const DEPTHS: Readonly<Record<number, readonly number[]>> = {
	[BITMAP]: [1],
	[GREYSCALE]: [8, 16, 32],
	[INDEXED]: [8],
	[RGB]: [8, 16, 32],
	[CMYK]: [8, 16],
};

type Header = Readonly<{
	version: number;
	width: number;
	height: number;
	depth: number;
	mode: number;
}>;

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

const checked = (header: Header): Header => {
	const depths = DEPTHS[header.mode];
	if (
		(header.version !== 1 && header.version !== 2) ||
		depths === undefined ||
		!depths.includes(header.depth)
	) {
		throw new ImportRefused('unsupported-version');
	}
	if (header.width === 0 || header.height === 0) throw new ImportRefused('unreadable');
	if (header.width * header.height > MOST_PIXELS) throw new ImportRefused('too-large');
	return header;
};

const decodedBytes = (pixels: number, header: Header): number =>
	pixels * (header.mode === CMYK ? 9 : 4) * Math.max(1, header.depth / 8);

const withinBudget = (layers: readonly Layer[], header: Header): void => {
	const canvas = { width: header.width, height: header.height };
	const shown = everyLayer(layers).filter(
		(layer) => !isGroup(layer) && !isAdjustment(layer) && showsPixels(layer, canvas)
	);
	const masks = everyLayer(layers)
		.flatMap((layer) => [layer.mask, layer.realMask])
		.filter((mask): mask is LayerMaskData => mask !== undefined && mask.disabled !== true)
		.map(maskBoxOf)
		.map((box) => box.width * box.height);
	const sizes = [
		...shown.map((layer) => boundsOf(layer).width * boundsOf(layer).height),
		...masks,
	];
	const total = [header.width * header.height, ...sizes].reduce(
		(sum, pixels) => sum + decodedBytes(pixels, header),
		0
	);
	if (sizes.some((pixels) => pixels > MOST_PIXELS) || total > MOST_DECODED_BYTES) {
		throw new ImportRefused('too-large');
	}
};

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

const MOST_STRUCTURE_BYTES = 64 * 1024 * 1024;

const structureOf = (bytes: Uint8Array): Psd =>
	readPsd(bytes, {
		useRawData: true,
		skipThumbnail: true,
		skipLinkedFilesData: true,
		imageResourcesWhitelist: ['globalAngle'],
		totalMemoryLimit: MOST_STRUCTURE_BYTES,
	});

/** A Photoshop file as a drawing, or the `ImportRefused` it is refused with. Synchronous: run it in a worker. */
export const readPsdDrawing = (bytes: Uint8Array, stem: string | undefined): ImportedDrawing => {
	try {
		const header = checked(headerOf(bytes));
		const psd = structureOf(bytes);
		const canvas = { width: psd.width, height: psd.height };
		const angle = psd.imageResources?.globalAngle;
		const children = psd.children ?? [];
		withinBudget(children, header);
		const context = {
			canvas,
			angle: angle === undefined || !Number.isFinite(angle) ? DEFAULT_ANGLE : angle,
			masked: new Set(
				everyLayer(children).filter((each) => isAdjustment(each) && masksHide(each))
			),
		};
		const flat = isFlat(children, canvas);
		const layers = flat ? compositeOf(psd, stem) : layersOf(children, context);
		const lost = flat ? [] : lostOf(children, context);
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

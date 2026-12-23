import {
	type BlendMode,
	DRAWING_NAMESPACE,
	type DrawingSize,
	isBlendMode,
	LAYER_ATTRIBUTES,
	layerId,
	SVG_NAMESPACE,
} from '@skysa/draw-core';

import {
	type Adjustment,
	ADJUSTMENT_FILTER_PREFIX,
	primitiveOf,
	TRANSFER_CHANNELS,
} from '../drawing/document/adjustmentKinds.js';

type LayerLook = Readonly<{
	name?: string;
	hidden?: boolean;
	opacity?: number;
	blend?: BlendMode;
	locked?: boolean;
	clipped?: boolean;
	mask?: ImportedMask;
	clipPath?: ImportedClipPath;
	filter?: ImportedFilter;
	adjustments?: readonly Adjustment[];
}>;

/**
 * A grey picture read by its luminance, white showing what it masks and
 * black hiding it, and the grey that holds past its box, 0 to 1.
 */
export type ImportedMask = Readonly<{
	/** None for a mask of one grey, `outside`, everywhere. */
	image: ImportedImage | undefined;
	outside: number;
}>;

/** Paths in user units, each a `d`, what is inside any of them kept. */
export type ImportedClipPath = Readonly<{
	paths: readonly Readonly<{ d: string; rule: 'nonzero' | 'evenodd' }>[];
}>;

/**
 * SVG filter primitives, written as given inside the layer's `<filter>`, as
 * a vector layer's `body` is, and how far past the layer's pictures they
 * draw, in user units, which the filter's region is made from.
 */
export type ImportedFilter = Readonly<{ body: string; margin: number }>;

/** A picture's place on the canvas, in user units, and its bytes as a `data:` URL. */
export type ImportedImage = Readonly<{
	href: string;
	x: number;
	y: number;
	width: number;
	height: number;
}>;

export type ImportedLayer =
	| (LayerLook & Readonly<{ kind: 'raster'; image: ImportedImage | undefined }>)
	| (LayerLook &
			Readonly<{
				kind: 'vector';
				/**
				 * SVG markup, the layer's children, written as given: it comes from a file from
				 * elsewhere, and the editor sanitizes the whole drawing as it opens it (docs/ARCHITECTURE.md §9).
				 */
				body: string;
			}>)
	| (LayerLook & Readonly<{ kind: 'group'; children: readonly ImportedLayer[] }>);

export type ImportedDrawing = Readonly<{
	size: DrawingSize;
	/** Bottom first. */
	layers: readonly ImportedLayer[];
	/** A title the file itself gives, where it gives one; the file's name stands in otherwise. */
	title?: string;
	/** What the format holds that the drawing could not keep, for the user to be told. */
	lost?: readonly ImportLoss[];
	/**
	 * Which of the file's pages or artboards the drawing is, where the file
	 * makes one drawing of each (`ImportedDrawings`): its number, from 1, and
	 * its name where the file gives it one. Its title is the file's and this.
	 */
	artboard?: Readonly<{ number: number; name?: string }>;
}>;

/**
 * A file of more than one drawing, an Illustrator file of several artboards:
 * each made a drawing of its own, in the file's order, the first opened.
 */
export type ImportedDrawings = Readonly<{
	drawings: readonly [ImportedDrawing, ...ImportedDrawing[]];
}>;

/** Something of the file that did not come through as it was, by kind: the importer's words are the catalog's. */
export type ImportLoss =
	| 'textRasterized'
	| 'textOutlined'
	| 'textApproximated'
	| 'textUnread'
	| 'textDropped'
	| 'picturesDropped'
	| 'effectsDropped'
	| 'adjustmentsDropped'
	| 'adjustmentsNear'
	| 'pagesDropped'
	| 'drawingsNotMade';

const PREFIX = 'draw';

/** For an attribute's value, or text: XML's five, and what XML 1.0 has no place for. */
export const escape = (value: string): string =>
	value
		.replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');

const tidy = (value: number): string => String(Math.round(value * 1000) / 1000);

const lookOf = (layer: ImportedLayer): string =>
	[
		layer.name === undefined || layer.name.trim() === ''
			? ''
			: ` ${PREFIX}:${LAYER_ATTRIBUTES.name}="${escape(layer.name.trim())}"`,
		layer.locked === true ? ` ${PREFIX}:${LAYER_ATTRIBUTES.locked}="true"` : '',
		layer.hidden === true ? ' display="none"' : '',
		layer.opacity === undefined || !Number.isFinite(layer.opacity) || layer.opacity >= 1
			? ''
			: ` opacity="${tidy(Math.max(0, layer.opacity))}"`,
		layer.blend === undefined || layer.blend === 'normal' || !isBlendMode(layer.blend)
			? ''
			: ` style="mix-blend-mode:${layer.blend}"`,
	].join('');

const imageOf = (image: ImportedImage, more = ''): string =>
	`<image href="${escape(image.href)}" x="${tidy(image.x)}" y="${tidy(image.y)}" width="${tidy(image.width)}" height="${tidy(image.height)}" preserveAspectRatio="none"${more}/>`;

const marginOf = (layer: ImportedLayer): number => {
	const margin = layer.filter?.margin ?? 0;
	return Number.isFinite(margin) ? Math.max(0, margin) : 0;
};

const reachOf = (layer: ImportedLayer): number =>
	marginOf(layer) + (layer.kind === 'group' ? Math.max(0, ...layer.children.map(reachOf)) : 0);

const MASK_REACH = 1_000_000;

const AROUND = `x="-${MASK_REACH}" y="-${MASK_REACH}" width="${2 * MASK_REACH}" height="${2 * MASK_REACH}"`;

const greyOf = (value: number): string => {
	const byte = Math.round(Math.min(1, Math.max(0, value)) * 255);
	const hex = byte.toString(16).padStart(2, '0');
	return `#${hex}${hex}${hex}`;
};

const maskDefinition = (id: string, mask: ImportedMask): string => {
	const outside = Number.isFinite(mask.outside) ? mask.outside : 0;
	const rect = outside > 0 ? `<rect ${AROUND} fill="${greyOf(outside)}"/>` : '';
	const picture = mask.image === undefined ? '' : imageOf(mask.image);
	return `<mask id="${id}" maskUnits="userSpaceOnUse" ${AROUND}>${rect}${picture}</mask>`;
};

const clipPathDefinition = (id: string, clip: ImportedClipPath): string =>
	`<clipPath id="${id}">${clip.paths
		.map((path) => `<path d="${escape(path.d)}" clip-rule="${path.rule}"/>`)
		.join('')}</clipPath>`;

const descendantsOf = (layer: ImportedLayer): readonly ImportedLayer[] =>
	layer.kind === 'group'
		? layer.children.flatMap((child) => [child, ...descendantsOf(child)])
		: [];

const leastOf = (layer: ImportedLayer): Readonly<{ width: number; height: number }> | undefined => {
	const boxes = picturesOf([layer, ...descendantsOf(layer)]);
	const width = Math.min(...boxes.map((box) => box.width));
	const height = Math.min(...boxes.map((box) => box.height));
	return boxes.length > 0 && width > 0 && height > 0 ? { width, height } : undefined;
};

const shownDescendantsOf = (layer: ImportedLayer): readonly ImportedLayer[] =>
	layer.kind === 'group'
		? layer.children.flatMap((child) =>
				child.hidden === true ? [] : [child, ...shownDescendantsOf(child)]
			)
		: [];

const picturesOf = (layers: readonly ImportedLayer[]): readonly ImportedImage[] =>
	layers.flatMap((each) =>
		each.kind === 'raster' && each.image !== undefined ? [each.image] : []
	);

const extentOf = (
	layer: ImportedLayer
): Readonly<{ width: number; height: number }> | undefined => {
	const shown = picturesOf([layer, ...shownDescendantsOf(layer)]);
	const boxes = shown.length > 0 ? shown : picturesOf([layer, ...descendantsOf(layer)]);
	if (boxes.length === 0) return undefined;
	const left = Math.min(...boxes.map((box) => box.x));
	const top = Math.min(...boxes.map((box) => box.y));
	const right = Math.max(...boxes.map((box) => box.x + box.width));
	const bottom = Math.max(...boxes.map((box) => box.y + box.height));
	return { width: right - left, height: bottom - top };
};

const share = (value: number): string => String(Math.ceil(value * 10000) / 10000);

const regionOf = (layer: ImportedLayer): string | undefined => {
	const least = leastOf(layer);
	const extent = extentOf(layer);
	const reach = reachOf(layer);
	if (least === undefined || extent === undefined || !(reach > 0)) return undefined;
	const across = share(reach / Math.min(extent.width, Math.max(reach, least.width)));
	const down = share(reach / Math.min(extent.height, Math.max(reach, least.height)));
	return ` x="-${across}" y="-${down}" width="${share(1 + 2 * Number(across))}" height="${share(1 + 2 * Number(down))}"`;
};

const filterDefinition = (id: string, filter: ImportedFilter, layer: ImportedLayer): string =>
	`<filter id="${id}"${regionOf(layer) ?? ''} color-interpolation-filters="sRGB">${filter.body}</filter>`;

const primitiveText = (adjustment: Adjustment): string => {
	const built = primitiveOf(adjustment);
	const attributes = [
		` ${PREFIX}:adjust="${built.kind}"`,
		...built.parameters.map(([name, value]) => ` ${PREFIX}:${name}="${escape(value)}"`),
		...Object.entries(built.attributes).map(([name, value]) => ` ${name}="${escape(value)}"`),
	].join('');
	const channels = built.channels;
	if (channels === undefined) return `<${built.name}${attributes}/>`;
	const each = Object.entries(channels)
		.map(([name, value]) => ` ${name}="${escape(value)}"`)
		.join('');
	const inner = TRANSFER_CHANNELS.map((channel) => `<${channel}${each}/>`).join('');
	return `<${built.name}${attributes}>${inner}</${built.name}>`;
};

const adjustmentDefinition = (
	id: string,
	list: readonly Adjustment[],
	layer: ImportedLayer
): string =>
	`<filter id="${id}" color-interpolation-filters="sRGB"${regionOf(layer) ?? ' x="0%" y="0%" width="100%" height="100%"'}>${list
		.map(primitiveText)
		.join('')}</filter>`;

const clipDefinition = (id: string, base: string): string =>
	`<mask id="${id}" style="mask-type:alpha"><use href="#${base}"/></mask>`;

type References = Readonly<{ defs: readonly string[]; layer: string; picture: string }>;

const wantedOf = (layer: ImportedLayer, base: string | undefined) => {
	const clipBase = layer.clipped === true ? base : undefined;
	const onPicture = layer.kind === 'raster';
	const drawn = !onPicture || layer.image !== undefined;
	const free = onPicture || clipBase === undefined;
	const mask = layer.mask;
	const filter = layer.filter?.body === '' ? undefined : layer.filter;
	return {
		clipBase,
		onPicture,
		mask:
			mask !== undefined && Number.isFinite(mask.outside) && drawn && free ? mask : undefined,
		clipPath: drawn ? layer.clipPath : undefined,
		filter,
		adjustments: filter === undefined ? (layer.adjustments ?? []) : [],
	};
};

const referencesOf = (layer: ImportedLayer, id: string, base: string | undefined): References => {
	const wanted = wantedOf(layer, base);
	const ids = {
		clip: `clip-${id}`,
		mask: `mask-${id}`,
		path: `vector-mask-${id}`,
		filter: `style-${id}`,
		adjust: `${ADJUSTMENT_FILTER_PREFIX}${id}`,
	};
	const masks = [
		wanted.mask === undefined ? '' : ` mask="url(#${ids.mask})"`,
		wanted.clipPath === undefined ? '' : ` clip-path="url(#${ids.path})"`,
	].join('');
	return {
		defs: [
			wanted.clipBase === undefined ? '' : clipDefinition(ids.clip, wanted.clipBase),
			wanted.mask === undefined ? '' : maskDefinition(ids.mask, wanted.mask),
			wanted.clipPath === undefined ? '' : clipPathDefinition(ids.path, wanted.clipPath),
			wanted.filter === undefined ? '' : filterDefinition(ids.filter, wanted.filter, layer),
			wanted.adjustments.length === 0
				? ''
				: adjustmentDefinition(ids.adjust, wanted.adjustments, layer),
		].filter((each) => each !== ''),
		layer: [
			wanted.clipBase === undefined ? '' : ` mask="url(#${ids.clip})"`,
			wanted.onPicture ? '' : masks,
			wanted.filter === undefined ? '' : ` filter="url(#${ids.filter})"`,
			wanted.adjustments.length === 0 ? '' : ` filter="url(#${ids.adjust})"`,
		].join(''),
		picture: wanted.onPicture ? masks : '',
	};
};

type Written = Readonly<{
	markup: string;
	next: number;
	defs: readonly string[];
	base: string | undefined;
}>;

const written = (layers: readonly ImportedLayer[], first: number, indent: string): Written =>
	layers.reduce<Written>(
		(sofar, layer) => {
			const id = layerId(sofar.next);
			const refs = referencesOf(layer, id, sofar.base);
			const base = layer.clipped === true ? sofar.base : id;
			const open = `${indent}<g id="${id}" ${PREFIX}:${LAYER_ATTRIBUTES.kind}="${layer.kind}"${lookOf(layer)}${refs.layer}`;
			if (layer.kind === 'group') {
				const inner = written(layer.children, sofar.next + 1, `${indent}  `);
				return {
					markup: `${sofar.markup}\n${open}>${inner.markup}\n${indent}</g>`,
					next: inner.next,
					defs: [...sofar.defs, ...refs.defs, ...inner.defs],
					base,
				};
			}
			const body =
				layer.kind === 'raster'
					? layer.image === undefined
						? ''
						: imageOf(layer.image, refs.picture)
					: layer.body;
			return {
				markup: `${sofar.markup}\n${open}${body === '' ? '/>' : `>${body}</g>`}`,
				next: sofar.next + 1,
				defs: [...sofar.defs, ...refs.defs],
				base,
			};
		},
		{ markup: '', next: first, defs: [], base: undefined }
	);

const positive = (value: number): boolean => Number.isFinite(value) && value > 0;

/**
 * The drawing as the app's own file: an SVG of `size`, titled where a title
 * is given, with each layer a direct child of the root, or of its group, and
 * numbered as the app numbers layers it makes. No `draw:id`: `createDrawing`
 * gives the drawing its own. A drawing with no layer gets one empty vector
 * layer, as a new drawing has.
 */
export const drawingText = (drawing: ImportedDrawing, title?: string): string => {
	const { width, height } = drawing.size;
	if (!positive(width) || !positive(height)) {
		throw new RangeError('a drawing is wider and taller than nothing');
	}
	const named = title?.trim() ?? '';
	const titled = named === '' ? '' : `\n  <title>${escape(named)}</title>`;
	const layers: readonly ImportedLayer[] =
		drawing.layers.length === 0 ? [{ kind: 'vector', body: '' }] : drawing.layers;
	const all = written(layers, 1, '  ');
	const defs =
		all.defs.length === 0
			? ''
			: `\n  <defs>${all.defs.map((each) => `\n    ${each}`).join('')}\n  </defs>`;
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		`<svg xmlns="${SVG_NAMESPACE}" xmlns:${PREFIX}="${DRAWING_NAMESPACE}" viewBox="0 0 ${tidy(width)} ${tidy(height)}" width="${tidy(width)}" height="${tidy(height)}">${titled}${defs}${all.markup}`,
		'</svg>',
		'',
	].join('\n');
};

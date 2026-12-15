import {
	type BlendMode,
	DRAWING_NAMESPACE,
	type DrawingSize,
	isBlendMode,
	LAYER_ATTRIBUTES,
	layerId,
	SVG_NAMESPACE,
} from '@skysa/draw-core';

/**
 * A drawing as an importer hands it over: its size and its layers, bottom
 * first, as `decisions/0003-layers.md` has a drawing's layers. `drawingText`
 * writes it as the app's own file, so that no importer writes SVG of its own
 * for what a layer is, and each says only what its format holds.
 */

/** What any layer may say of itself: SVG's own for what SVG can say, `draw:*` for the rest. */
type LayerLook = Readonly<{
	/** The name the format gave the layer, written as `draw:name`. */
	name?: string;
	hidden?: boolean;
	/** 0 to 1; 1, or nothing, is not written. */
	opacity?: number;
	/** `normal`, or nothing, is not written. */
	blend?: BlendMode;
	locked?: boolean;
	/**
	 * Clipped to the layer below it, Photoshop's clipping mask: to the nearest
	 * layer below it among its siblings that is not clipped itself, as each of
	 * a run of clipped layers in Photoshop is clipped to the one under the run.
	 * Written as the editor's own clip (`drawing/document/clip.ts`); nothing
	 * for a layer with no such layer below it.
	 */
	clipped?: boolean;
	/**
	 * A mask of pixels, Photoshop's layer mask. On a raster layer it masks the
	 * picture, inside the layer, so the layer's filter is drawn from what it
	 * leaves and the layer's own `mask` is free for a clip; on a group it is
	 * the group's `mask`, and is left out where the group is clipped too.
	 */
	mask?: ImportedMask;
	/** A clip by a path, Photoshop's vector mask: on the picture of a raster layer, as `mask` is, and on a group the group's. */
	clipPath?: ImportedClipPath;
	/** A filter of the layer's own, its layer styles: on the layer, over what its masks leave. */
	filter?: ImportedFilter;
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
	/**
	 * `body` is SVG markup, the layer's children, written as given: it comes
	 * from a file from elsewhere, and the editor sanitizes the whole drawing
	 * as it opens it, as it does any file (docs/ARCHITECTURE.md §9).
	 */
	| (LayerLook & Readonly<{ kind: 'vector'; body: string }>)
	| (LayerLook & Readonly<{ kind: 'group'; children: readonly ImportedLayer[] }>);

export type ImportedDrawing = Readonly<{
	size: DrawingSize;
	/** Bottom first. */
	layers: readonly ImportedLayer[];
	/** A title the file itself gives, where it gives one; the file's name stands in otherwise. */
	title?: string;
	/** What the format holds that the drawing could not keep, for the user to be told. */
	lost?: readonly ImportLoss[];
}>;

/** Something of the file that did not come through as it was, by kind: the importer's words are the catalog's. */
export type ImportLoss =
	| 'textRasterized'
	| 'textDropped'
	| 'picturesDropped'
	| 'effectsDropped'
	| 'adjustmentsDropped'
	| 'pagesDropped';

const PREFIX = 'draw';

/** For an attribute's value, or text: XML's five, and what XML 1.0 has no place for. */
const escape = (value: string): string =>
	value
		.replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');

/** User units to a thousandth: enough for any screen, and an attribute a person can read. */
const tidy = (value: number): string => String(Math.round(value * 1000) / 1000);

const lookOf = (layer: ImportedLayer): string =>
	[
		layer.name === undefined || layer.name.trim() === ''
			? ''
			: ` ${PREFIX}:${LAYER_ATTRIBUTES.name}="${escape(layer.name.trim())}"`,
		layer.locked === true ? ` ${PREFIX}:${LAYER_ATTRIBUTES.locked}="true"` : '',
		layer.hidden === true ? ' display="none"' : '',
		// A converter's numbers and names are the file's: what is not one the
		// layer can say is left out rather than written.
		layer.opacity === undefined || !Number.isFinite(layer.opacity) || layer.opacity >= 1
			? ''
			: ` opacity="${tidy(Math.max(0, layer.opacity))}"`,
		layer.blend === undefined || layer.blend === 'normal' || !isBlendMode(layer.blend)
			? ''
			: ` style="mix-blend-mode:${layer.blend}"`,
	].join('');

const imageOf = (image: ImportedImage, more = ''): string =>
	`<image href="${escape(image.href)}" x="${tidy(image.x)}" y="${tidy(image.y)}" width="${tidy(image.width)}" height="${tidy(image.height)}" preserveAspectRatio="none"${more}/>`;

type Box = Readonly<{ x: number; y: number; width: number; height: number }>;

const unionOf = (boxes: readonly (Box | undefined)[]): Box | undefined =>
	boxes.reduce<Box | undefined>((sofar, box) => {
		if (box === undefined || sofar === undefined) return sofar ?? box;
		const x = Math.min(sofar.x, box.x);
		const y = Math.min(sofar.y, box.y);
		return {
			x,
			y,
			width: Math.max(sofar.x + sofar.width, box.x + box.width) - x,
			height: Math.max(sofar.y + sofar.height, box.y + box.height) - y,
		};
	}, undefined);

/**
 * What the layer's pictures cover, as a browser takes its bounding box: its
 * picture, or its layers' together; none for a layer with none.
 */
const contentBoxOf = (layer: ImportedLayer): Box | undefined =>
	layer.kind === 'raster'
		? layer.image
		: layer.kind === 'group'
			? unionOf(layer.children.map(contentBoxOf))
			: undefined;

const marginOf = (layer: ImportedLayer): number => {
	const margin = layer.filter?.margin ?? 0;
	return Number.isFinite(margin) ? Math.max(0, margin) : 0;
};

/** How far past its pictures the layer's filters draw: its own, and the farthest of its layers' inside it. */
const reachOf = (layer: ImportedLayer): number =>
	marginOf(layer) + (layer.kind === 'group' ? Math.max(0, ...layer.children.map(reachOf)) : 0);

const grown = (box: Box, by: number): Box => ({
	x: box.x - by,
	y: box.y - by,
	width: box.width + 2 * by,
	height: box.height + 2 * by,
});

/**
 * Where a mask is read, in user units: the canvas, and whatever the layer
 * covers, and the larger of the canvas's sides again on every side, so that
 * a grey past the mask's picture holds wherever the layer is drawn, moved or
 * cropped. In numbers rather than percentages, which would be of the
 * viewport's size and start at the user space's origin, not the `viewBox`'s.
 */
const aroundOf = (layer: ImportedLayer, canvas: DrawingSize): string => {
	const box = grown(
		unionOf([{ x: 0, y: 0, ...canvas }, contentBoxOf(layer)]) ?? { x: 0, y: 0, ...canvas },
		Math.max(canvas.width, canvas.height)
	);
	return `x="${tidy(box.x)}" y="${tidy(box.y)}" width="${tidy(box.width)}" height="${tidy(box.height)}"`;
};

const greyOf = (value: number): string => {
	const byte = Math.round(Math.min(1, Math.max(0, value)) * 255);
	const hex = byte.toString(16).padStart(2, '0');
	return `#${hex}${hex}${hex}`;
};

const maskDefinition = (id: string, mask: ImportedMask, around: string): string => {
	const outside = Number.isFinite(mask.outside) ? mask.outside : 0;
	const rect = outside > 0 ? `<rect ${around} fill="${greyOf(outside)}"/>` : '';
	const picture = mask.image === undefined ? '' : imageOf(mask.image);
	return `<mask id="${id}" maskUnits="userSpaceOnUse" ${around}>${rect}${picture}</mask>`;
};

const clipPathDefinition = (id: string, clip: ImportedClipPath): string =>
	`<clipPath id="${id}">${clip.paths
		.map((path) => `<path d="${escape(path.d)}" clip-rule="${path.rule}"/>`)
		.join('')}</clipPath>`;

/** The default share of a box a filter draws past it, SVG's own: a tenth. */
const LEAST_SHARE = 0.1;

/** A share of a box as an attribute, to a ten-thousandth, rounded up. */
const share = (value: number): string => String(Math.ceil(value * 10000) / 10000);

/**
 * The filter, its region its layer's bounding box and as much past it as
 * its styles reach, as a share of the box, so that the region follows the
 * layer when its pixels grow past where they were or its layers move.
 */
const filterDefinition = (id: string, filter: ImportedFilter, layer: ImportedLayer): string => {
	const box = contentBoxOf(layer);
	const reach = reachOf(layer);
	const region =
		box === undefined || !(box.width > 0) || !(box.height > 0)
			? ''
			: (() => {
					const across = Math.max(LEAST_SHARE, reach / box.width);
					const down = Math.max(LEAST_SHARE, reach / box.height);
					return ` x="-${share(across)}" y="-${share(down)}" width="${share(1 + 2 * across)}" height="${share(1 + 2 * down)}"`;
				})();
	return `<filter id="${id}"${region} color-interpolation-filters="sRGB">${filter.body}</filter>`;
};

/**
 * The clip to the layer `base`, as the editor makes one (`clipToBelow` in
 * `drawing/document/clip.ts`), so the editor reads the layer as clipped.
 */
const clipDefinition = (id: string, base: string): string =>
	`<mask id="${id}" style="mask-type:alpha"><use href="#${base}"/></mask>`;

/** What a layer refers to in the root's `<defs>`: its markup there, and the attributes on the layer and on its picture. */
type References = Readonly<{ defs: readonly string[]; layer: string; picture: string }>;

/** What of the layer's masks, clips and filter is written: what it has that its kind and place let it have. */
const wantedOf = (layer: ImportedLayer, base: string | undefined) => {
	const clipBase = layer.clipped === true ? base : undefined;
	const onPicture = layer.kind === 'raster';
	// A raster layer's masks are on its picture, and there is none to mask on an empty one.
	const drawn = !onPicture || layer.image !== undefined;
	// A group's mask is its `mask`, which its clip takes where it has one.
	const free = onPicture || clipBase === undefined;
	const mask = layer.mask;
	return {
		clipBase,
		onPicture,
		mask:
			mask !== undefined && Number.isFinite(mask.outside) && drawn && free ? mask : undefined,
		clipPath: drawn ? layer.clipPath : undefined,
		filter: layer.filter?.body === '' ? undefined : layer.filter,
	};
};

const referencesOf = (
	layer: ImportedLayer,
	id: string,
	base: string | undefined,
	canvas: DrawingSize
): References => {
	const wanted = wantedOf(layer, base);
	const ids = {
		clip: `clip-${id}`,
		mask: `mask-${id}`,
		path: `vector-mask-${id}`,
		filter: `style-${id}`,
	};
	const masks = [
		wanted.mask === undefined ? '' : ` mask="url(#${ids.mask})"`,
		wanted.clipPath === undefined ? '' : ` clip-path="url(#${ids.path})"`,
	].join('');
	return {
		defs: [
			wanted.clipBase === undefined ? '' : clipDefinition(ids.clip, wanted.clipBase),
			wanted.mask === undefined
				? ''
				: maskDefinition(ids.mask, wanted.mask, aroundOf(layer, canvas)),
			wanted.clipPath === undefined ? '' : clipPathDefinition(ids.path, wanted.clipPath),
			wanted.filter === undefined ? '' : filterDefinition(ids.filter, wanted.filter, layer),
		].filter((each) => each !== ''),
		layer: [
			wanted.clipBase === undefined ? '' : ` mask="url(#${ids.clip})"`,
			wanted.onPicture ? '' : masks,
			wanted.filter === undefined ? '' : ` filter="url(#${ids.filter})"`,
		].join(''),
		picture: wanted.onPicture ? masks : '',
	};
};

type Written = Readonly<{
	markup: string;
	next: number;
	defs: readonly string[];
	/** The id of the last layer written that is not clipped, which a clipped one above it is clipped to. */
	base: string | undefined;
}>;

/**
 * Each layer written, numbered depth first from `first`; answers the markup,
 * the next number free and what the layers put in the root's `<defs>`.
 */
const written = (
	layers: readonly ImportedLayer[],
	first: number,
	indent: string,
	canvas: DrawingSize
): Written =>
	layers.reduce<Written>(
		(sofar, layer) => {
			const id = layerId(sofar.next);
			const refs = referencesOf(layer, id, sofar.base, canvas);
			const base = layer.clipped === true ? sofar.base : id;
			const open = `${indent}<g id="${id}" ${PREFIX}:${LAYER_ATTRIBUTES.kind}="${layer.kind}"${lookOf(layer)}${refs.layer}`;
			if (layer.kind === 'group') {
				const inner = written(layer.children, sofar.next + 1, `${indent}  `, canvas);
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
	const all = written(layers, 1, '  ', drawing.size);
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

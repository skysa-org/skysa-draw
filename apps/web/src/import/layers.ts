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
	/**
	 * The editor's own adjustments, in the order they apply, written as the
	 * editor writes them (`drawing/document/adjustments.ts`), so the
	 * Adjustments panel reads them back and edits them. A layer has one
	 * filter, so they are left out on a layer with a `filter` of its own.
	 */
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

const marginOf = (layer: ImportedLayer): number => {
	const margin = layer.filter?.margin ?? 0;
	return Number.isFinite(margin) ? Math.max(0, margin) : 0;
};

/** How far past its pictures the layer's filters draw: its own, and the farthest of its layers' inside it. */
const reachOf = (layer: ImportedLayer): number =>
	marginOf(layer) + (layer.kind === 'group' ? Math.max(0, ...layer.children.map(reachOf)) : 0);

/**
 * How far from the user space's origin a mask is read, in user units, on
 * every side. A mask's region is fixed where it is written and does not
 * follow the layer, and a layer grows past any box the file gave it: Canvas
 * Size and Reveal All grow the canvas without a bound, and a raster layer's
 * picture grows with the strokes painted on it. So the region is not the
 * canvas's or the layer's but one no drawing reaches: a million units is
 * sixty times the widest picture the app exports (`EXPORT_MAX_SIDE`, 16,384)
 * and two hundred and forty times the widest it paints (`RASTER_MAX_SIDE`),
 * and still a whole number a 32-bit float holds to a sixteenth, which only
 * the region's own far edges, where nothing is drawn, would feel. Browsers
 * draw a mask only where the layer it masks is, so a region this wide costs
 * no more than the canvas's. In numbers rather than percentages, which
 * would be of the viewport's size and start at the user space's origin, not
 * the `viewBox`'s.
 */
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

/**
 * The narrowest and the shortest of the pictures the layer draws, its own or
 * its layers', each way on its own: the least its bounding box can be across
 * and down while it still draws any of them. None for a layer with none, or
 * with one of no size.
 */
const leastOf = (layer: ImportedLayer): Readonly<{ width: number; height: number }> | undefined => {
	const boxes = picturesOf([layer, ...descendantsOf(layer)]);
	const width = Math.min(...boxes.map((box) => box.width));
	const height = Math.min(...boxes.map((box) => box.height));
	return boxes.length > 0 && width > 0 && height > 0 ? { width, height } : undefined;
};

/** The layer's descendants that are drawn: none hidden, nor inside a hidden group. */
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

/**
 * The bounding box of the pictures the layer draws, its own or its layers',
 * across and down, as it is imported; none for a layer with none.
 * A layer hidden inside it is written with `display="none"`, which leaves it
 * out of the bounding box a browser draws the filter's region from, so its
 * picture is left out here too, but for a layer whose pictures are all
 * hidden, which takes them all: the layer itself is drawn, hidden or not,
 * once it is shown.
 */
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

/** A share of a box as an attribute, to a ten-thousandth, rounded up. */
const share = (value: number): string => String(Math.ceil(value * 10000) / 10000);

/**
 * The filter, its region its layer's bounding box and as much past it as
 * its styles reach, as a share of the box, so that the region follows the
 * layer when its pixels grow past where they were or its layers move.
 *
 * A share is of the box as it is when drawn, not as it was imported, and a
 * group's box shrinks when its larger layers go: a margin that was a tenth
 * of a box a thousand units wide is two units of one twenty wide. So each
 * way the share is the reach over the least the box can shrink to while the
 * layer draws any of its pictures, the narrowest of them across and the
 * shortest down: a group's bounding box holds each of its layers', and a
 * raster layer's picture grows with what is painted on it and is never made
 * smaller, so the share of any box the layer is drawn at reaches as far as
 * its styles. But that least is never taken as less than the reach itself,
 * unless the box as imported is less, so the region is at most three times
 * the box each way where the box is larger than the reach: a picture a pixel
 * tall, a rule in a card, would otherwise make a card's region dozens of
 * times its size, which WebKit draws at a lower resolution past some 4096
 * pixels square, and `feFlood` paints all of. A box smaller than its styles'
 * reach, a thin rule or a small icon with a shadow, has the share of the
 * reach over the box itself, so its styles are whole as it is imported, and
 * its region is small however many times its box it is. The limit accepted
 * for it: a group larger than its styles' reach shrunk to less, by losing
 * every larger layer, has them cut at its own size past its box.
 * A layer turned or scaled down inside its group can make the group's box
 * smaller than its picture, too; nothing the app does today is the one
 * without the other, Image Size and the turns of Image Rotation transforming
 * the group with it, but a layer turned by the move tool inside its group is.
 * The share is the reach's alone, without SVG's default tenth, which would
 * draw a canvas-sized layer's filter over nearly half as many pixels again.
 */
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

/** One adjustment as the editor's primitive for it, as text. */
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

/**
 * The layer's adjustments as the editor's own filter, `adjust-<layer id>`.
 * A change of colour reaches no further than what it changes, so on a layer
 * of its own the region is the layer's bounding box; on a group it is that
 * box and as far past it as the styles of the layers inside reach, as a
 * styles filter's is (`regionOf`), since a group's bounding box is its
 * layers' geometry and leaves their shadows, glows and strokes out of it.
 * The editor's own reaches half the box past it each way, for a blur or a
 * shadow the panel may add, and makes it so when it rewrites the filter.
 */
const adjustmentDefinition = (
	id: string,
	list: readonly Adjustment[],
	layer: ImportedLayer
): string =>
	`<filter id="${id}" color-interpolation-filters="sRGB"${regionOf(layer) ?? ' x="0%" y="0%" width="100%" height="100%"'}>${list
		.map(primitiveText)
		.join('')}</filter>`;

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
	const filter = layer.filter?.body === '' ? undefined : layer.filter;
	return {
		clipBase,
		onPicture,
		mask:
			mask !== undefined && Number.isFinite(mask.outside) && drawn && free ? mask : undefined,
		clipPath: drawn ? layer.clipPath : undefined,
		filter,
		// A layer has one filter: its styles' where it has them.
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
	/** The id of the last layer written that is not clipped, which a clipped one above it is clipped to. */
	base: string | undefined;
}>;

/**
 * Each layer written, numbered depth first from `first`; answers the markup,
 * the next number free and what the layers put in the root's `<defs>`.
 */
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

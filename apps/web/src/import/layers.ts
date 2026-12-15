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
}>;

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

const imageOf = (image: ImportedImage): string =>
	`<image href="${escape(image.href)}" x="${tidy(image.x)}" y="${tidy(image.y)}" width="${tidy(image.width)}" height="${tidy(image.height)}" preserveAspectRatio="none"/>`;

/** Each layer written, numbered depth first from `first`; answers the markup and the next number free. */
const written = (
	layers: readonly ImportedLayer[],
	first: number,
	indent: string
): Readonly<{ markup: string; next: number }> =>
	layers.reduce<Readonly<{ markup: string; next: number }>>(
		(sofar, layer) => {
			const open = `${indent}<g id="${layerId(sofar.next)}" ${PREFIX}:${LAYER_ATTRIBUTES.kind}="${layer.kind}"${lookOf(layer)}`;
			if (layer.kind === 'group') {
				const inner = written(layer.children, sofar.next + 1, `${indent}  `);
				return {
					markup: `${sofar.markup}\n${open}>${inner.markup}\n${indent}</g>`,
					next: inner.next,
				};
			}
			const body =
				layer.kind === 'raster'
					? layer.image === undefined
						? ''
						: imageOf(layer.image)
					: layer.body;
			return {
				markup: `${sofar.markup}\n${open}${body === '' ? '/>' : `>${body}</g>`}`,
				next: sofar.next + 1,
			};
		},
		{ markup: '', next: first }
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
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		`<svg xmlns="${SVG_NAMESPACE}" xmlns:${PREFIX}="${DRAWING_NAMESPACE}" viewBox="0 0 ${tidy(width)} ${tidy(height)}" width="${tidy(width)}" height="${tidy(height)}">${titled}${written(layers, 1, '  ').markup}`,
		'</svg>',
		'',
	].join('\n');
};

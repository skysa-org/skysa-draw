import {
	DEFAULT_DRAWING_SIZE,
	DRAWING_NAMESPACE,
	type DrawingSize,
	emptyDrawing,
	SVG_NAMESPACE,
} from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import type { Command, EditorDocument, LayerInfo } from '../../../src/drawing/document/model.js';
import { openDocument } from '../../../src/drawing/document/openDocument.js';
import {
	DEFAULT_TOOL_OPTIONS,
	type Region,
	type RegionControl,
	type ScreenCanvas,
	type SelectionControl,
	type ToolContext,
	type ViewportControl,
} from '../../../src/drawing/tools/types.js';

/**
 * What the tools' tests build around a tool: a drawing's text, a document
 * that remembers what it executed, and a `ToolContext` whose every member is
 * inert until a test hands it one of its own. Each builder takes overrides, so
 * a test says only what it relies on.
 */

export const DRAWING_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

export const noop = (): undefined => undefined;

/** A layer as the panel sees it: a vector layer at the root, shown, unlocked, opaque. */
export const layerInfo = (id: string, overrides: Partial<LayerInfo> = {}): LayerInfo => ({
	id,
	kind: 'vector',
	name: undefined,
	hidden: false,
	locked: false,
	opacity: 1,
	blend: 'normal',
	depth: 0,
	parentId: undefined,
	loose: false,
	...overrides,
});

// ---- Drawings as text ---------------------------------------------------------

/** The canvas most tests draw on. */
const CANVAS: DrawingSize = { width: 40, height: 30 };

/** An empty vector layer, `layer-1`, at the bottom. */
export const VECTOR_LAYER = '<g id="layer-1" draw:kind="vector"/>';

/** A box from (`x`, `y`), as an `<image>`'s attributes. */
export const boxAt = (width: number, height: number, x = 0, y = 0): string =>
	`x="${x}" y="${y}" width="${width}" height="${height}"`;

/** A drawing of `layers`, written as given between the root's tags, on a canvas of `size`. */
export const drawingText = (layers: string, { width, height }: DrawingSize = CANVAS): string =>
	[
		'<?xml version="1.0" encoding="UTF-8"?>',
		`<svg xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}" draw:id="${DRAWING_ID}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
		layers,
		'</svg>',
		'',
	].join('\n');

/** Each of `layers` on its own line, two spaces in. */
export const indented = (...layers: readonly string[]): string =>
	layers.map((layer) => `  ${layer}`).join('\n');

type RasterLayer = Readonly<{
	id?: string;
	kind?: string;
	/** Written straight after `draw:kind`, each with the space before it. */
	attributes?: string;
	/** The picture's `href`; none leaves the layer empty. */
	picture?: string;
	/** The `<image>`'s box; the whole 40 × 30 canvas by default. */
	image?: string;
}>;

/** A raster layer, `layer-2` by default, holding a picture stretched over `image`. */
export const rasterLayer = ({
	id = 'layer-2',
	kind = 'raster',
	attributes = '',
	picture,
	image = boxAt(CANVAS.width, CANVAS.height),
}: RasterLayer): string =>
	`<g id="${id}" draw:kind="${kind}"${attributes}>${
		picture === undefined
			? ''
			: `<image href="${picture}" ${image} preserveAspectRatio="none"/>`
	}</g>`;

/**
 * An empty vector layer and a raster one over it, on a canvas of `size`: the
 * picture over the whole canvas unless `image` says otherwise.
 */
export const rasterDrawing = ({
	size = CANVAS,
	image = boxAt(size.width, size.height),
	...layer
}: RasterLayer & Readonly<{ size?: DrawingSize }>): string =>
	drawingText(indented(VECTOR_LAYER, rasterLayer({ ...layer, image })), size);

/** The document of `text`, which must open. */
const opened = (text: string): EditorDocument => {
	const document = openDocument(text);
	if (document === undefined) throw new Error('the drawing opens');
	return document;
};

/** The document of a drawing of `layers` on a canvas of `size`. */
export const openDrawing = (layers: string, size: DrawingSize = CANVAS): EditorDocument =>
	opened(drawingText(layers, size));

// ---- Drawings in the DOM ------------------------------------------------------

/** `name` in the SVG namespace of `owner`, with `attributes` in their order. */
export const svgElement = (
	owner: Document,
	name: string,
	attributes: Readonly<Record<string, string>>
): Element => {
	const element = owner.createElementNS(SVG_NAMESPACE, name);
	Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
	return element;
};

/**
 * A new drawing, whose one vector layer, `layer-1`, is given `children`, each
 * a `tag` (else `tag`) and its attributes.
 */
export const vectorDrawing = (
	children: readonly Readonly<Record<string, string>>[] = [],
	tag = 'rect'
) => {
	const owner = new DOMParser().parseFromString(emptyDrawing({ id: 'd-1' }), 'image/svg+xml');
	const root = owner.documentElement as unknown as SVGSVGElement;
	const layer = owner.getElementById('layer-1');
	if (layer === null) throw new Error('an empty drawing starts with layer-1');
	children.forEach(({ tag: name = tag, ...attributes }) =>
		layer.appendChild(svgElement(owner, name, attributes))
	);
	return { root, layer, owner };
};

// ---- Documents ----------------------------------------------------------------

/**
 * A document over `root` whose snapshot is `layers`, and whose `execute`
 * applies a command at once; the rest does nothing, unless `overrides` says.
 */
export const stubDocument = (
	root: SVGSVGElement,
	layers: readonly LayerInfo[],
	overrides: Partial<EditorDocument> = {}
): EditorDocument => {
	const size = overrides.size ?? DEFAULT_DRAWING_SIZE;
	return {
		root,
		prolog: '',
		size,
		snapshot: () => ({
			layers,
			size,
			canUndo: false,
			canRedo: false,
			dirty: false,
			version: 0,
		}),
		text: () => new XMLSerializer().serializeToString(root),
		layer: (id) =>
			(root.ownerDocument.getElementById(id) as unknown as SVGGraphicsElement | null) ??
			undefined,
		execute: (command) => command.apply(root),
		undo: noop,
		redo: noop,
		subscribe: () => noop,
		pending: noop,
		settle: () => Promise.resolve(),
		...overrides,
	};
};

type Recording = Readonly<{
	document: EditorDocument;
	/** Each command's label, in the order executed. */
	labels: string[];
	/** Each command executed, to be applied again as a redo would. */
	commands: Command[];
}>;

/**
 * `inner`, remembering each command it executes; `before` runs after a
 * command is remembered and before it is executed.
 */
export const recording = (inner: EditorDocument, before: () => void = noop): Recording => {
	const labels: string[] = [];
	const commands: Command[] = [];
	return {
		labels,
		commands,
		document: {
			...inner,
			get size() {
				return inner.size;
			},
			execute: (command) => {
				labels.push(command.label);
				commands.push(command);
				before();
				inner.execute(command);
			},
		},
	};
};

/** The document of `text`, which must open, remembering what it executes. */
export const openRecording = (text: string): Recording => recording(opened(text));

/** The layer `id`, as the panel sees it now. */
export const layerOf = (editor: EditorDocument, id: string): LayerInfo | undefined =>
	editor.snapshot().layers.find((each) => each.id === id);

/** The `href` of the picture on the layer `id` now. */
export const hrefOf = (editor: EditorDocument, id = 'layer-2'): string | null | undefined =>
	Array.from(editor.layer(id)?.children ?? [])
		.find((child) => child.localName === 'image')
		?.getAttribute('href');

/** The markup of the whole drawing now, as the DOM has it. */
export const markupOf = (editor: EditorDocument): string =>
	new XMLSerializer().serializeToString(editor.root);

// ---- The tool's context -------------------------------------------------------

/** A canvas of `size`, as the screen canvas over the drawing: one of its pixels a user unit. */
export const screenCanvas = ({ width, height }: DrawingSize = CANVAS): HTMLCanvasElement => {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return canvas;
};

/** `canvas` as the screen, a user unit to a pixel. */
export const screenOf = (canvas: HTMLCanvasElement): ScreenCanvas => ({
	canvas,
	toScreen: (x, y) => [x, y],
	pixelRatio: 1,
});

/** A viewport at `scale` whose controls do nothing. */
export const viewportAt = (scale = 1): ViewportControl => ({
	scale,
	zoomBy: noop,
	panBy: noop,
	fit: noop,
	actualSize: noop,
});

/** `region` as the area, which nothing changes. */
export const fixedRegion = (region?: Region): RegionControl => ({
	path: region?.path,
	region,
	set: noop,
	update: noop,
});

/** A plain area of `path`, or none. */
export const plainRegion = (path: string | undefined): Region | undefined =>
	path === undefined ? undefined : { path, inverted: false, feather: 0 };

/**
 * An area the tools can change, from `initial`: `set` makes a plain one,
 * `update` changes the one there; every outline an update gave is in
 * `outlines`, and `replace` stands for another tool replacing it.
 */
export const liveRegion = (initial?: Region) => {
	const held = cell<Region | undefined>(initial);
	const outlines: string[] = [];
	const control: RegionControl = {
		get path() {
			return held.current?.path;
		},
		get region() {
			return held.current;
		},
		set: (path) => {
			held.current = plainRegion(path);
		},
		update: (change) => {
			if (held.current === undefined) return;
			held.current = { ...held.current, ...change };
			if (change.path !== undefined) outlines.push(change.path);
		},
	};
	const replace = (next: Region | undefined): void => {
		held.current = next;
	};
	return { control, outlines, replace };
};

/** A selection the tools can change, from `initial`. */
export const liveSelection = (initial: readonly Element[] = []): SelectionControl => {
	const held = cell(initial);
	return {
		get elements() {
			return held.current;
		},
		set: (elements) => {
			held.current = elements;
		},
		clear: () => {
			held.current = [];
		},
	};
};

/**
 * A tool's context on `editor`: no layer, the default options, a fresh
 * overlay, screen canvas and host, a viewport at 1, nothing selected, no
 * area, and nobody listening; `overrides` replaces any of them.
 */
export const toolContext = (
	editor: EditorDocument,
	overrides: Partial<ToolContext> = {}
): ToolContext => ({
	document: editor,
	layer: undefined,
	options: DEFAULT_TOOL_OPTIONS,
	overlay: document.createElementNS(SVG_NAMESPACE, 'svg'),
	screen: screenOf(document.createElement('canvas')),
	viewport: viewportAt(),
	selection: { elements: [], set: noop, clear: noop },
	region: fixedRegion(),
	host: document.createElement('div'),
	setColor: noop,
	notify: noop,
	...overrides,
});

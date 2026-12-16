import type { Cell } from '@skysa/storage';

import { ImportRefused } from '../formats.js';
import { type ContentGroup, type Marking, MAX_DEPTH, type Operators } from './marked.js';
import {
	apply,
	type Box,
	escape,
	gradientMarkup,
	inverse,
	isFiniteMatrix,
	type Matrix,
	matrixText,
	num,
	type Paint,
	shadingOf,
	type Tiling,
	times,
} from './svg.js';
import type { PdfFont, TextState } from './text.js';
import { type Cells, copiesOf, MAX_CELL_DEPTH } from './tiling.js';

/**
 * The walk of a PDF page's operators (`page.ts`): its state, the graphics
 * state as pdf.js's canvas keeps it, and how it writes what is painted as
 * SVG, inside the clip and the soft mask it is painted in.
 */

/**
 * The most a page may hold before it is refused as too large rather than
 * written: limits on what a file asks of the walk, each well past anything
 * Illustrator writes, so that a file made to be costly ends in a refusal and
 * not in a page out of memory. Operators: a dense illustration is some tens
 * of thousands, and each costs the walk a few objects. Runs: one a layer, and
 * a document of a thousand layers is not one anybody draws. Markup: the
 * drawing is one string, its pictures inline, held in memory and in the store,
 * and a JavaScript string is at most about 512 Mi characters.
 */
export const PAGE_LIMITS = {
	operators: 2_000_000,
	runs: 1_000,
	markup: 256 * 1024 * 1024,
} as const;

export type PageObjects = Readonly<{
	/**
	 * A picture's `data:` URL by its object id, or by `inline:<operator index>`
	 * for one in the content itself; a stencil's, white where it paints and
	 * clear where it does not, by its object id.
	 */
	images: ReadonlyMap<string, string>;
	/** A shading as pdf.js describes it, by its object id. */
	shadings: ReadonlyMap<string, unknown>;
	/** The optional content groups, by id. */
	groups: ReadonlyMap<string, ContentGroup>;
	/** The fonts the page's text is shown in, by pdf.js's name for each. */
	fonts: ReadonlyMap<string, PdfFont>;
	/** A mesh or function shading painted as a picture (`mesh.ts`), by the shading's object id. */
	meshes?: ReadonlyMap<string, MeshPicture>;
	/** The page's patterns' cells, where the reader has found them already (`cellsOf`). */
	cells?: Cells;
}>;

/** A shading painted as a picture: its `data:` URL, and the box it covers in the shading's space, its first row at `box`'s least y. */
export type MeshPicture = Readonly<{ href: string; box: Box }>;

/** A stretch of the page's content that becomes a layer. */
export type PageRun = Readonly<{
	/** The optional content group's name, where the run is one. */
	name?: string;
	hidden?: boolean;
	/** SVG markup: the run's paths and pictures, in the page's own units. */
	body: string;
	/** The run's count among every run of the page, empty ones too: which run its text is, when it is painted (`textFilters`). */
	ordinal: number;
	/** Whether the run shows text that is not written as outlines, which is painted as a picture. */
	text?: true;
}>;

export type PageContent = Readonly<{
	runs: readonly PageRun[];
	effectsDropped: boolean;
	/** A picture the page paints that could not be read, or was past pdf.js's limit. */
	picturesDropped: boolean;
	/** Whether the page shows text, however it is written. */
	textShown: boolean;
	/** Whether text was written as outlines, which are shapes, no longer text. */
	textOutlined: boolean;
	/** Whether text that is no shapes was shown where no picture can paint it: in a pattern's cell. */
	textDropped: boolean;
	/** Whether the page paints anything but text. */
	shapes: boolean;
}>;

export type FillRule = 'nonzero' | 'evenodd';

type Clip = Readonly<{
	serial: number;
	d: string;
	transform: Matrix;
	rule: FillRule;
	parent: Clip | undefined;
	/** How many clips this one is inside, itself included. */
	depth: number;
}>;

/** A soft mask: what its group painted, which masks what is painted while it is set. */
type SoftMask = Readonly<{
	serial: number;
	/** Masks by the content's alpha, not its luminosity. */
	alpha: boolean;
	/** The markup its group was walked into. */
	content: string;
	/** Its transfer function: the value each of 256 maps to, from 0 to 255. */
	transfer?: readonly number[];
}>;

export type Graphics = Readonly<{
	/** User space to the page's, the viewport's flip included. */
	ctm: Matrix;
	/** The space a pattern is in: the page's, or the form's it is painted in. */
	base: Matrix;
	fill: Paint;
	stroke: Paint;
	fillAlpha: number;
	strokeAlpha: number;
	/** The opacity of the transparency groups the content is in, multiplied into each element's. */
	groupAlpha: number;
	blend: string | undefined;
	lineWidth: number;
	lineCap: number;
	lineJoin: number;
	miterLimit: number;
	dash: readonly number[];
	dashPhase: number;
	clip: Clip | undefined;
	softMask: SoftMask | undefined;
	text: TextState;
}>;

/** A soft mask's group being walked: the markup of the run it is walked out of, put back once it ends. */
export type Capture = Readonly<{
	serial: number;
	alpha: boolean;
	outer: string;
	transfer?: readonly number[];
}>;

export type OpenRun = Readonly<{
	name?: string;
	hidden?: boolean;
	body: string;
	ordinal: number;
	text: boolean;
}>;

export type Walk = Readonly<{
	graphics: Graphics;
	saved: readonly Graphics[];
	/** A clip the next path sets, once it is painted. */
	pendingClip: FillRule | undefined;
	/** The next number free for a clip or a gradient. */
	serial: number;
	marking: Marking;
	run: OpenRun;
	runs: readonly PageRun[];
	/** How many characters of markup the runs hold, ended and open. */
	written: number;
	/** The transparency groups open, innermost last: a soft mask's being walked, or `undefined` for any other. */
	groups: readonly (Capture | undefined)[];
	/** The soft mask a group has just been walked into, for the `gs` that sets it, which pdf.js lists next. */
	pendingMask: SoftMask | undefined;
	effectsDropped: boolean;
	picturesDropped: boolean;
	textShown: boolean;
	textOutlined: boolean;
	textDropped: boolean;
	shapes: boolean;
	/** The scope a pattern's cell is walked in, which what it defines is named for: none on the page. */
	cellScope?: string;
}>;

/** A pattern's cell being walked: its number among the page's cells, how deep it is, and whether it paints in its own colours. */
type InCell = Readonly<{ number: number; depth: number; uncoloured: boolean }>;

/** A cell walked and defined in the scope: its id, what defines it, and the walk past it; no id where the page's operators ran out before it. */
export type Tiled = Readonly<{ walk: Walk; id: string | undefined; defs: string }>;

export type Context = Readonly<{
	operators: Operators;
	objects: PageObjects;
	/** What a soft mask covers, and a shading fills: the page, or a pattern's cell's box. */
	area: Readonly<{ x: number; y: number; width: number; height: number }>;
	/** The definitions already written, each once in the run or the soft mask it is in (`scopeOf`), by its scope and name. */
	defined: Set<string>;
	/** The pictures painted more than once, by object id: each written once a run, and used where it is painted. */
	repeated: ReadonlySet<string>;
	/** The page's patterns' cells. */
	cells: Cells;
	/** What the page's cells may yet walk, in elements (`tiling.ts`, `sizeOf`), each walk of one in each run or soft mask counted, its arguments with its operators: what `PAGE_LIMITS.operators` leaves past the page's own. */
	left: Cell<number>;
	/** The cell being walked, where one is. */
	cell?: InCell;
	/** A pattern's cell walked, and defined in the walk's scope where it is not yet (`page.ts`). */
	tile: (walk: Walk, pattern: Tiling, context: Context) => Tiled | undefined;
}>;

export type Handler = (
	walk: Walk,
	args: readonly unknown[],
	index: number,
	context: Context
) => Walk;

// ---- Writing ---------------------------------------------------------------

export const BLENDS: ReadonlySet<string> = new Set([
	'multiply',
	'screen',
	'overlay',
	'darken',
	'lighten',
	'color-dodge',
	'color-burn',
	'hard-light',
	'soft-light',
	'difference',
	'exclusion',
	'hue',
	'saturation',
	'color',
	'luminosity',
]);

const LINE_CAPS = ['butt', 'round', 'square'];
const LINE_JOINS = ['miter', 'round', 'bevel'];

/** `markup` added to the open run, within the page's limit. */
export const written = (walk: Walk, markup: string): Walk => {
	const total = walk.written + markup.length;
	if (total > PAGE_LIMITS.markup) throw new ImportRefused('too-large');
	return { ...walk, written: total, run: { ...walk.run, body: `${walk.run.body}${markup}` } };
};

/** The innermost soft mask's group being walked, where one is. */
export const capturing = (walk: Walk): Capture | undefined =>
	walk.groups.findLast((group): group is Capture => group !== undefined);

/**
 * Where a soft mask's markup names the scope it is written in: its content is
 * written again in each run that uses it, and what it defines named for that
 * run (`emit`). Not a character XML allows, so not one a page's markup has.
 */
const WRITTEN_IN = '\u0001';

/**
 * What the definitions written now are written once in, and named for: the
 * run, or a soft mask's group being walked, whose markup is written again,
 * named for the run, wherever it is used.
 */
export const scopeOf = (walk: Walk): string => {
	const capture = capturing(walk);
	if (capture !== undefined) return `m${capture.serial}-${WRITTEN_IN}`;
	return walk.cellScope ?? String(walk.runs.length);
};

/** A gradient's id, and the walk past it: unique in the drawing, and in a soft mask or a cell unique in each run it is written in. */
export const paintId = (walk: Walk): Readonly<{ id: string; walk: Walk }> => ({
	id: `pdf-paint-${walk.serial}${capturing(walk) === undefined && walk.cellScope === undefined ? '' : `-${scopeOf(walk)}`}`,
	walk: { ...walk, serial: walk.serial + 1 },
});

/**
 * A soft mask's definition. One with a transfer function masks by the alpha
 * its filter maps its content's to, as pdf.js's canvas does: a luminosity
 * mask's luminosity (its content over its backdrop, which is opaque) made its
 * alpha first, by pdf.js's weights, then each value mapped by the function's
 * table.
 */
const maskMarkup = (softMask: SoftMask, id: string, content: string, context: Context): string => {
	const { x, y, width, height } = context.area;
	const area = `x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}"`;
	const { transfer } = softMask;
	if (transfer === undefined) {
		return `<mask id="${id}" maskUnits="userSpaceOnUse" ${area}${softMask.alpha ? ' mask-type="alpha"' : ''}>${content}</mask>`;
	}
	const filterId = `${id}-transfer`;
	const luminosity = softMask.alpha
		? ''
		: '<feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.3 0.59 0.11 0 0"/>';
	const table = transfer.map((value) => num(value / 255)).join(' ');
	return (
		`<filter id="${filterId}" filterUnits="userSpaceOnUse" ${area} color-interpolation-filters="sRGB">${luminosity}` +
		`<feComponentTransfer><feFuncA type="discrete" tableValues="${table}"/></feComponentTransfer></filter>` +
		`<mask id="${id}" maskUnits="userSpaceOnUse" ${area} mask-type="alpha"><g filter="url(#${filterId})">${content}</g></mask>`
	);
};

/**
 * Writes `markup` into the run, inside the soft mask and the clip the
 * graphics state has, defining that clip and the mask where the run has not. Text written as outlines is not a shape (`text`).
 */
export const emit = (
	start: Walk,
	markup: string,
	defs: string,
	context: Context,
	{ text = false }: Readonly<{ text?: boolean }> = {}
): Walk => {
	const walk = text || capturing(start) !== undefined ? start : { ...start, shapes: true };
	const { clip, softMask } = walk.graphics;
	const scope = scopeOf(walk);
	const maskId = softMask === undefined ? '' : `pdf-mask-${softMask.serial}-${scope}`;
	const maskKey = `${scope}:${maskId}`;
	const maskDefs =
		softMask === undefined || context.defined.has(maskKey)
			? ''
			: maskMarkup(softMask, maskId, softMask.content.replaceAll(WRITTEN_IN, scope), context);
	if (softMask !== undefined) context.defined.add(maskKey);
	const masked = softMask === undefined ? markup : `<g mask="url(#${maskId})">${markup}</g>`;
	if (clip === undefined) return written(walk, `${maskDefs}${defs}${masked}`);
	const clipId = (each: Clip): string => `pdf-clip-${each.serial}-${scope}`;
	// The chain from the outermost clip in: each refers to the one outside it.
	const define = (each: Clip): string => {
		const key = `${scope}:${each.serial}`;
		if (context.defined.has(key)) return '';
		context.defined.add(key);
		const outer = each.parent === undefined ? '' : define(each.parent);
		const parent = each.parent === undefined ? '' : ` clip-path="url(#${clipId(each.parent)})"`;
		const rule = each.rule === 'evenodd' ? ' clip-rule="evenodd"' : '';
		return `${outer}<clipPath id="${clipId(each)}"${parent}><path d="${each.d}" transform="${matrixText(each.transform)}"${rule}/></clipPath>`;
	};
	return written(
		walk,
		`${maskDefs}${define(clip)}${defs}<g clip-path="url(#${clipId(clip)})">${masked}</g>`
	);
};

type Painted = Readonly<{ value: string; defs: string; walk: Walk }>;

/**
 * A tiling pattern as an SVG `<pattern>`, a tile its steps wide and high in
 * the pattern's space (`space`), drawing its cell, defined once in the scope,
 * where the cell's box reaches it; an uncoloured one in its colour, which
 * the cell paints in as `currentColor`.
 */
const tilingPaint = (
	walk: Walk,
	pattern: Tiling,
	space: Matrix,
	context: Context
): Painted | undefined => {
	const copies = copiesOf(pattern);
	const tiled = copies === undefined ? undefined : context.tile(walk, pattern, context);
	if (copies === undefined || tiled === undefined) return undefined;
	if (tiled.id === undefined) return { value: 'none', defs: '', walk: tiled.walk };
	const named = paintId(tiled.walk);
	const color =
		pattern.uncoloured && pattern.color !== undefined
			? ` color="${escape(pattern.color)}"`
			: '';
	const uses = copies
		.map(
			([dx, dy]) =>
				`<use href="#${tiled.id}"${dx === 0 && dy === 0 ? '' : ` transform="translate(${num(dx)} ${num(dy)})"`}${color}/>`
		)
		.join('');
	return {
		value: `url(#${named.id})`,
		defs: `${tiled.defs}<pattern id="${named.id}" patternUnits="userSpaceOnUse" width="${num(Math.abs(pattern.xStep))}" height="${num(Math.abs(pattern.yStep))}" patternTransform="${matrixText(space)}">${uses}</pattern>`,
		walk: named.walk,
	};
};

/** The box of `box` taken through `m`. */
const boxThrough = (m: Matrix, [x0, y0, x1, y1]: Box): Box => {
	const corners = [apply(m, x0, y0), apply(m, x1, y0), apply(m, x0, y1), apply(m, x1, y1)];
	const xs = corners.map(([x]) => x);
	const ys = corners.map(([, y]) => y);
	return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

/**
 * A mesh's picture, defined once in the scope as an `<image>` at its box's
 * size, and the `<use>` of it, `placed` taking the shading's space to the
 * element's.
 */
export const meshUse = (
	walk: Walk,
	key: string,
	mesh: MeshPicture,
	placed: Matrix,
	context: Context,
	attributes = ''
): Readonly<{ use: string; defs: string }> => {
	const [x0, y0, x1, y1] = mesh.box;
	const id = `pdf-mesh-${idPart(key)}-${scopeOf(walk)}`;
	const defined = `${scopeOf(walk)}:${id}`;
	const defs = context.defined.has(defined)
		? ''
		: `<defs><image id="${id}" href="${escape(mesh.href)}" width="${num(x1 - x0)}" height="${num(y1 - y0)}" preserveAspectRatio="none"/></defs>`;
	context.defined.add(defined);
	const at = times(placed, [1, 0, 0, 1, x0, y0]);
	return { use: `<use href="#${id}" transform="${matrixText(at)}"${attributes}/>`, defs };
};

/**
 * A mesh as a pattern of its picture, which fills the shape painted with it,
 * the shape still a shape: one tile over the picture and the shape both
 * (`extent`, in the element's space), so the picture repeats nowhere the
 * shape is.
 */
const meshPaint = (
	walk: Walk,
	key: string,
	mesh: MeshPicture,
	space: Matrix,
	context: Context,
	extent: Box | undefined
): Painted | undefined => {
	const toShading = inverse(space);
	const shape =
		extent === undefined || toShading === undefined ? undefined : boxThrough(toShading, extent);
	const tile: Box =
		shape === undefined || !shape.every((value) => Number.isFinite(value))
			? mesh.box
			: [
					Math.min(mesh.box[0], shape[0]),
					Math.min(mesh.box[1], shape[1]),
					Math.max(mesh.box[2], shape[2]),
					Math.max(mesh.box[3], shape[3]),
				];
	const [x0, y0, x1, y1] = tile;
	if (!(x1 > x0 && y1 > y0)) return undefined;
	const named = paintId(walk);
	// The tile's content starts at its corner.
	const { use, defs } = meshUse(named.walk, key, mesh, [1, 0, 0, 1, -x0, -y0], context);
	return {
		value: `url(#${named.id})`,
		defs: `${defs}<pattern id="${named.id}" patternUnits="userSpaceOnUse" x="${num(x0)}" y="${num(y0)}" width="${num(x1 - x0)}" height="${num(y1 - y0)}" patternTransform="${matrixText(space)}">${use}</pattern>`,
		walk: named.walk,
	};
};

/** A paint as an attribute's value, with the gradient or pattern it needs; `undefined` where it paints nothing. */
export const paintOf = (
	walk: Walk,
	paint: Paint,
	context: Context,
	/** The space of the element painted: user space, unless it is in one of its own. */
	element: Matrix = walk.graphics.ctm,
	/** The box of what is painted, in the element's space, where it is known: a mesh's pattern covers it. */
	extent?: Box
): Painted | undefined => {
	if (paint.kind === 'color') {
		return paint.color === 'transparent' ? undefined : { value: paint.color, defs: '', walk };
	}
	if (paint.kind === 'none' || paint.kind === 'unsupported') return undefined;
	const toElement = inverse(element);
	if (toElement === undefined) return undefined;
	const matrix = paint.kind === 'tiling' ? paint.pattern.matrix : paint.matrix;
	const space = times(toElement, times(walk.graphics.base, matrix));
	if (!isFiniteMatrix(space)) return undefined;
	if (paint.kind === 'tiling') return tilingPaint(walk, paint.pattern, space, context);
	const shading = shadingOf(context.objects.shadings.get(paint.id));
	if (shading === undefined) {
		const mesh = context.objects.meshes?.get(paint.id);
		return mesh === undefined
			? undefined
			: meshPaint(walk, paint.id, mesh, space, context, extent);
	}
	const named = paintId(walk);
	return {
		value: `url(#${named.id})`,
		defs: gradientMarkup(named.id, shading, space),
		walk: named.walk,
	};
};

export const blendStyle = (graphics: Graphics): string =>
	graphics.blend !== undefined && BLENDS.has(graphics.blend)
		? ` style="mix-blend-mode:${graphics.blend}"`
		: '';

export const opacityAttribute = (name: string, alpha: number): string =>
	alpha < 1 ? ` ${name}="${num(Math.max(0, alpha))}"` : '';

/** A fill's attributes: black, nonzero and opaque are SVG's own defaults, and not written. */
export const fillAttributes = (graphics: Graphics, value: string, rule: FillRule): string =>
	[
		value === '#000000' ? '' : ` fill="${escape(value)}"`,
		rule === 'evenodd' ? ' fill-rule="evenodd"' : '',
		opacityAttribute('fill-opacity', graphics.fillAlpha * graphics.groupAlpha),
	].join('');

/** A stroke's attributes, each where it is not SVG's default; PDF's miter limit, 10, is not SVG's, 4. */
export const strokeAttributes = (graphics: Graphics, value: string): string => {
	const { lineWidth, lineCap, lineJoin, miterLimit, dashPhase } = graphics;
	const dash = graphics.dash.filter((length) => length >= 0);
	const dashed = dash.some((length) => length > 0);
	return [
		` stroke="${escape(value)}"`,
		// A width of nothing is the thinnest line the device can draw: one
		// pixel, whatever the transform.
		lineWidth === 0 ? ' stroke-width="1" vector-effect="non-scaling-stroke"' : '',
		lineWidth === 0 || lineWidth === 1 ? '' : ` stroke-width="${num(lineWidth)}"`,
		lineCap === 0 ? '' : ` stroke-linecap="${LINE_CAPS[lineCap] ?? 'butt'}"`,
		lineJoin === 0 ? '' : ` stroke-linejoin="${LINE_JOINS[lineJoin] ?? 'miter'}"`,
		miterLimit === 4 ? '' : ` stroke-miterlimit="${num(miterLimit)}"`,
		dashed ? ` stroke-dasharray="${dash.map(num).join(' ')}"` : '',
		dashed && dashPhase !== 0 ? ` stroke-dashoffset="${num(dashPhase)}"` : '',
		opacityAttribute('stroke-opacity', graphics.strokeAlpha * graphics.groupAlpha),
	].join('');
};

/**
 * Whether a paint is one the walk can draw: not a pattern pdf.js could not
 * read, a tiling pattern nested past `MAX_CELL_DEPTH` or reaching past its
 * copies' limit, or a shading that is neither a gradient nor a mesh painted
 * as a picture.
 */
const isDrawable = (paint: Paint, context: Context): boolean => {
	if (paint.kind === 'unsupported') return false;
	if (paint.kind === 'tiling') {
		return (
			(context.cell?.depth ?? 0) < MAX_CELL_DEPTH &&
			copiesOf(paint.pattern) !== undefined &&
			context.cells.byKey.has(context.cells.keyOf(paint.pattern) ?? '')
		);
	}
	if (paint.kind !== 'shading') return true;
	const shading: unknown = context.objects.shadings.get(paint.id);
	return (
		shading === undefined ||
		shadingOf(shading) !== undefined ||
		context.objects.meshes?.has(paint.id) === true
	);
};

/** Whether the path is painted with what the walk cannot draw (`isDrawable`). */
export const paintsUnsupported = (
	graphics: Graphics,
	fill: FillRule | undefined,
	stroke: boolean,
	context: Context
): boolean =>
	(fill !== undefined && !isDrawable(graphics.fill, context)) ||
	(stroke && !isDrawable(graphics.stroke, context));

/**
 * The box of a path's points, its control points with them, in its own
 * space: every number of its data, in pairs. Folded rather than spread into
 * `Math.min`, whose arguments a long path's numbers would overflow.
 */
const extentOf = (d: string): Box | undefined => {
	const numbers = (d.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
	return numbers.length < 2
		? undefined
		: numbers.reduce<Box>(
				(box, value, at) =>
					at % 2 === 0
						? [Math.min(box[0], value), box[1], Math.max(box[2], value), box[3]]
						: [box[0], Math.min(box[1], value), box[2], Math.max(box[3], value)],
				[Infinity, Infinity, -Infinity, -Infinity]
			);
};

/** A path painted: filled by `rule`, stroked, or both, with `also` its attributes and definitions; nothing where neither paints. */
export const paintPath = (
	start: Walk,
	d: string,
	fill: FillRule | undefined,
	stroke: boolean,
	context: Context,
	also: Readonly<{ attributes: string; defs: string }> = { attributes: '', defs: '' }
): Walk => {
	const graphics = start.graphics;
	if (!isFiniteMatrix(graphics.ctm)) return start;
	const dropped: Walk = paintsUnsupported(graphics, fill, stroke, context)
		? { ...start, effectsDropped: true }
		: start;
	const extent = extentOf(d);
	const filled =
		fill === undefined
			? undefined
			: paintOf(dropped, graphics.fill, context, graphics.ctm, extent);
	const afterFill = filled?.walk ?? dropped;
	// A stroke reaches past the path by half its width, and further at a mitred corner.
	const reach = (graphics.lineWidth * Math.max(1, graphics.miterLimit)) / 2;
	const stroked = stroke
		? paintOf(
				afterFill,
				graphics.stroke,
				context,
				graphics.ctm,
				extent === undefined
					? undefined
					: [extent[0] - reach, extent[1] - reach, extent[2] + reach, extent[3] + reach]
			)
		: undefined;
	const walk = stroked?.walk ?? afterFill;
	if (filled === undefined && stroked === undefined) return walk;
	const fills =
		filled === undefined || fill === undefined
			? ' fill="none"'
			: fillAttributes(graphics, filled.value, fill);
	const strokes = stroked === undefined ? '' : strokeAttributes(graphics, stroked.value);
	const markup = `<path d="${d}" transform="${matrixText(graphics.ctm)}"${fills}${strokes}${blendStyle(graphics)}${also.attributes}/>`;
	return emit(walk, markup, `${also.defs}${filled?.defs ?? ''}${stroked?.defs ?? ''}`, context);
};

/**
 * A picture of the unit square, the way PDF places one: upside down in user
 * space. One the page paints more than once, a logo or a texture, is written
 * once a run, in its `<defs>`, and each time it is painted a `<use>` of it, so
 * its bytes are in the drawing once a layer and not once a time.
 */
export const paintImage = (walk: Walk, key: string, context: Context): Walk => {
	const href = context.objects.images.get(key);
	if (href === undefined) return { ...walk, picturesDropped: true };
	const graphics = walk.graphics;
	const placed = times(graphics.ctm, [1, 0, 0, -1, 0, 1]);
	if (!isFiniteMatrix(placed)) return walk;
	const look = `transform="${matrixText(placed)}"${opacityAttribute('opacity', graphics.fillAlpha * graphics.groupAlpha)}${blendStyle(graphics)}`;
	const picture = `href="${escape(href)}" width="1" height="1" preserveAspectRatio="none"`;
	if (!context.repeated.has(key)) return emit(walk, `<image ${picture} ${look}/>`, '', context);
	const id = `pdf-image-${idPart(key)}-${scopeOf(walk)}`;
	const defined = `${scopeOf(walk)}:${id}`;
	const defs = context.defined.has(defined) ? '' : `<defs><image id="${id}" ${picture}/></defs>`;
	context.defined.add(defined);
	return emit(walk, `<use href="#${id}" ${look}/>`, defs, context);
};

/** A name of pdf.js's, or a character, as part of an id: each character not a word's as its code, between hyphens. */
export const idPart = (name: string): string =>
	[...name]
		.map((character) =>
			/\w/.test(character) ? character : `-${character.codePointAt(0)?.toString(16) ?? ''}-`
		)
		.join('');

// ---- The state -------------------------------------------------------------

export const withGraphics = (walk: Walk, change: Partial<Graphics>): Walk => ({
	...walk,
	graphics: { ...walk.graphics, ...change },
});

export const save = (walk: Walk): Walk => {
	if (walk.saved.length >= MAX_DEPTH) throw new ImportRefused('too-large');
	return { ...walk, saved: [...walk.saved, walk.graphics] };
};

export const restore = (walk: Walk): Walk => {
	const graphics = walk.saved.at(-1);
	return graphics === undefined ? walk : { ...walk, graphics, saved: walk.saved.slice(0, -1) };
};

export const transform = (walk: Walk, by: Matrix | undefined): Walk =>
	by === undefined ? walk : withGraphics(walk, { ctm: times(walk.graphics.ctm, by) });

/** A clip inside the one there is. A path that is not one, or not finite, clips nothing. */
export const setClip = (
	walk: Walk,
	d: string | undefined,
	rule: FillRule,
	transform?: Matrix
): Walk => {
	const space = transform ?? walk.graphics.ctm;
	if (d === undefined || d === '' || !isFiniteMatrix(space)) return walk;
	const parent = walk.graphics.clip;
	const depth = (parent?.depth ?? 0) + 1;
	if (depth > MAX_DEPTH) throw new ImportRefused('too-large');
	return {
		...withGraphics(walk, {
			clip: { serial: walk.serial, d, transform: space, rule, parent, depth },
		}),
		serial: walk.serial + 1,
	};
};

export const rectangle = (box: readonly number[]): string | undefined => {
	if (box.length !== 4) return undefined;
	const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box;
	return `M ${num(x0)} ${num(y0)} L ${num(x1)} ${num(y0)} L ${num(x1)} ${num(y1)} L ${num(x0)} ${num(y1)} Z`;
};

export const UNIT_SQUARE = 'M 0 0 L 1 0 L 1 1 L 0 1 Z';

import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { ImportRefused } from '../formats.js';
import {
	type ContentGroup,
	type Marking,
	markingAfter,
	MAX_DEPTH,
	NO_MARKING,
	type Operators,
} from './marked.js';
import {
	apply,
	asMatrix,
	colorPaint,
	escape,
	gradientMarkup,
	IDENTITY,
	inverse,
	isFiniteMatrix,
	isNumber,
	type Matrix,
	matrixText,
	num,
	numbersOf,
	type Paint,
	pathArgument,
	pathData,
	patternPaint,
	shadingOf,
	times,
} from './svg.js';

export type { Matrix } from './svg.js';

/**
 * A PDF page's content as layers of SVG (§7, "Import"): pdf.js reads the page
 * into an operator list, the canvas's own drawing instructions, and this walks
 * it as pdf.js's canvas does, keeping the graphics state, but writes each path,
 * picture and gradient as an SVG element in place of painting it, so a page
 * of an Illustrator file opens as shapes that can still be edited.
 *
 * An optional content group, which is what an Illustrator layer is in a PDF,
 * is a run of its own, and the content outside any group is a run between
 * them. Text is not written: its glyphs are the font's, which SVG cannot name
 * here, so a run says where its text is and the reader paints it as a picture.
 * What the walk cannot write, a soft mask, a pattern, a mesh gradient or a
 * picture used as a stencil, is left out and said (`effectsDropped`).
 *
 * Pure: everything pdf.js answers asynchronously, pictures and shadings, is
 * read first and handed in (`PageObjects`).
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
	/** A picture's `data:` URL by its object id, or by `inline:<operator index>` for one in the content itself. */
	images: ReadonlyMap<string, string>;
	/** A shading as pdf.js describes it, by its object id. */
	shadings: ReadonlyMap<string, unknown>;
	/** The optional content groups, by id. */
	groups: ReadonlyMap<string, ContentGroup>;
}>;

/** A stretch of the page's content that becomes a layer. */
export type PageRun = Readonly<{
	/** The optional content group's name, where the run is one. */
	name?: string;
	hidden?: boolean;
	/** SVG markup: the run's paths and pictures, in the page's own units. */
	body: string;
	/** The run's count among every run of the page, empty ones too: which run its text is, when it is painted (`textFilters`). */
	ordinal: number;
	/** Whether the run shows text, which is painted as a picture. */
	text?: true;
}>;

export type PageContent = Readonly<{
	runs: readonly PageRun[];
	effectsDropped: boolean;
	/** A picture the page paints that could not be read, or was past pdf.js's limit. */
	picturesDropped: boolean;
}>;

type FillRule = 'nonzero' | 'evenodd';

type Clip = Readonly<{
	serial: number;
	d: string;
	transform: Matrix;
	rule: FillRule;
	parent: Clip | undefined;
	/** How many clips this one is inside, itself included. */
	depth: number;
}>;

type Graphics = Readonly<{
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
}>;

type OpenRun = Readonly<{
	name?: string;
	hidden?: boolean;
	body: string;
	ordinal: number;
	text: boolean;
}>;

type Walk = Readonly<{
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
	effectsDropped: boolean;
	picturesDropped: boolean;
}>;

type Context = Readonly<{
	operators: Operators;
	objects: PageObjects;
	size: Readonly<{ width: number; height: number }>;
	/** The definitions already written in a run, by `<run>:<serial>`: written once each. */
	defined: Set<string>;
	/** The pictures painted more than once, by object id: each written once a run, and used where it is painted. */
	repeated: ReadonlySet<string>;
}>;

type Handler = (walk: Walk, args: readonly unknown[], index: number, context: Context) => Walk;

// ---- Writing ---------------------------------------------------------------

const BLENDS: ReadonlySet<string> = new Set([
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
const written = (walk: Walk, markup: string): Walk => {
	const total = walk.written + markup.length;
	if (total > PAGE_LIMITS.markup) throw new ImportRefused('too-large');
	return { ...walk, written: total, run: { ...walk.run, body: `${walk.run.body}${markup}` } };
};

/** Writes `markup` into the run, wrapped in the clip the graphics state has, defining that clip where the run has not. */
const emit = (walk: Walk, markup: string, defs: string, context: Context): Walk => {
	const clip = walk.graphics.clip;
	if (clip === undefined) return written(walk, `${defs}${markup}`);
	const runIndex = walk.runs.length;
	const clipId = (each: Clip): string => `pdf-clip-${each.serial}-${runIndex}`;
	// The chain from the outermost clip in: each refers to the one outside it.
	const define = (each: Clip): string => {
		const key = `${runIndex}:${each.serial}`;
		if (context.defined.has(key)) return '';
		context.defined.add(key);
		const outer = each.parent === undefined ? '' : define(each.parent);
		const parent = each.parent === undefined ? '' : ` clip-path="url(#${clipId(each.parent)})"`;
		const rule = each.rule === 'evenodd' ? ' clip-rule="evenodd"' : '';
		return `${outer}<clipPath id="${clipId(each)}"${parent}><path d="${each.d}" transform="${matrixText(each.transform)}"${rule}/></clipPath>`;
	};
	return written(
		walk,
		`${define(clip)}${defs}<g clip-path="url(#${clipId(clip)})">${markup}</g>`
	);
};

/** A paint as an attribute's value, with the gradient it needs; `undefined` where it paints nothing. */
const paintOf = (
	walk: Walk,
	paint: Paint,
	context: Context
): Readonly<{ value: string; defs: string; walk: Walk }> | undefined => {
	if (paint.kind === 'color') {
		return paint.color === 'transparent' ? undefined : { value: paint.color, defs: '', walk };
	}
	if (paint.kind === 'none') return undefined;
	const shading =
		paint.kind === 'shading' ? shadingOf(context.objects.shadings.get(paint.id)) : undefined;
	const toElement = inverse(walk.graphics.ctm);
	if (paint.kind === 'unsupported' || shading === undefined || toElement === undefined) {
		return undefined;
	}
	const space = times(toElement, times(walk.graphics.base, paint.matrix));
	if (!isFiniteMatrix(space)) return undefined;
	const id = `pdf-paint-${walk.serial}`;
	return {
		value: `url(#${id})`,
		defs: gradientMarkup(id, shading, space),
		walk: { ...walk, serial: walk.serial + 1 },
	};
};

const blendStyle = (graphics: Graphics): string =>
	graphics.blend !== undefined && BLENDS.has(graphics.blend)
		? ` style="mix-blend-mode:${graphics.blend}"`
		: '';

const opacityAttribute = (name: string, alpha: number): string =>
	alpha < 1 ? ` ${name}="${num(Math.max(0, alpha))}"` : '';

/** A fill's attributes: black, nonzero and opaque are SVG's own defaults, and not written. */
const fillAttributes = (graphics: Graphics, value: string, rule: FillRule): string =>
	[
		value === '#000000' ? '' : ` fill="${escape(value)}"`,
		rule === 'evenodd' ? ' fill-rule="evenodd"' : '',
		opacityAttribute('fill-opacity', graphics.fillAlpha * graphics.groupAlpha),
	].join('');

/** A stroke's attributes, each where it is not SVG's default; PDF's miter limit, 10, is not SVG's, 4. */
const strokeAttributes = (graphics: Graphics, value: string): string => {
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

/** Whether the path is painted with what SVG cannot be told here: a tiling pattern, a mesh. */
const paintsUnsupported = (
	graphics: Graphics,
	fill: FillRule | undefined,
	stroke: boolean
): boolean =>
	(fill !== undefined && graphics.fill.kind === 'unsupported') ||
	(stroke && graphics.stroke.kind === 'unsupported');

/** A path painted: filled by `rule`, stroked, or both; nothing where neither paints. */
const paintPath = (
	start: Walk,
	d: string,
	fill: FillRule | undefined,
	stroke: boolean,
	context: Context
): Walk => {
	const graphics = start.graphics;
	if (!isFiniteMatrix(graphics.ctm)) return start;
	const dropped: Walk = paintsUnsupported(graphics, fill, stroke)
		? { ...start, effectsDropped: true }
		: start;
	const filled = fill === undefined ? undefined : paintOf(dropped, graphics.fill, context);
	const afterFill = filled?.walk ?? dropped;
	const stroked = stroke ? paintOf(afterFill, graphics.stroke, context) : undefined;
	const walk = stroked?.walk ?? afterFill;
	if (filled === undefined && stroked === undefined) return walk;
	const fills =
		filled === undefined || fill === undefined
			? ' fill="none"'
			: fillAttributes(graphics, filled.value, fill);
	const strokes = stroked === undefined ? '' : strokeAttributes(graphics, stroked.value);
	const markup = `<path d="${d}" transform="${matrixText(graphics.ctm)}"${fills}${strokes}${blendStyle(graphics)}/>`;
	return emit(walk, markup, `${filled?.defs ?? ''}${stroked?.defs ?? ''}`, context);
};

/**
 * A picture of the unit square, the way PDF places one: upside down in user
 * space. One the page paints more than once, a logo or a texture, is written
 * once a run, in its `<defs>`, and each time it is painted a `<use>` of it, so
 * its bytes are in the drawing once a layer and not once a time.
 */
const paintImage = (walk: Walk, key: string, context: Context): Walk => {
	const href = context.objects.images.get(key);
	if (href === undefined) return { ...walk, picturesDropped: true };
	const graphics = walk.graphics;
	const placed = times(graphics.ctm, [1, 0, 0, -1, 0, 1]);
	if (!isFiniteMatrix(placed)) return walk;
	const look = `transform="${matrixText(placed)}"${opacityAttribute('opacity', graphics.fillAlpha * graphics.groupAlpha)}${blendStyle(graphics)}`;
	const picture = `href="${escape(href)}" width="1" height="1" preserveAspectRatio="none"`;
	if (!context.repeated.has(key)) return emit(walk, `<image ${picture} ${look}/>`, '', context);
	const id = `pdf-image-${key.replace(/[^A-Za-z0-9_-]/g, '-')}-${walk.runs.length}`;
	const defined = `${walk.runs.length}:${id}`;
	const defs = context.defined.has(defined) ? '' : `<defs><image id="${id}" ${picture}/></defs>`;
	context.defined.add(defined);
	return emit(walk, `<use href="#${id}" ${look}/>`, defs, context);
};

/** The pictures, by object id, the page paints more than once. */
const repeatedPictures = (operators: Operators): ReadonlySet<string> => {
	const counts = new Map<string, number>();
	operators.fnArray.forEach((fn, index) => {
		const args: unknown = operators.argsArray[index];
		if (fn !== OPS.paintImageXObject || !Array.isArray(args) || typeof args[0] !== 'string')
			return;
		counts.set(args[0], (counts.get(args[0]) ?? 0) + 1);
	});
	return new Set([...counts].flatMap(([id, count]) => (count > 1 ? [id] : [])));
};

// ---- Runs ------------------------------------------------------------------

/** The open run ended, kept where it holds anything, and the run `opened`, numbered `ordinal`, opened. */
const nextRun = (walk: Walk, opened: ContentGroup | 'outside', ordinal: number): Walk => {
	const { run } = walk;
	const keep = run.body !== '' || run.text;
	if (keep && walk.runs.length >= PAGE_LIMITS.runs) throw new ImportRefused('too-large');
	const kept = keep
		? [
				...walk.runs,
				{
					...(run.name === undefined ? {} : { name: run.name }),
					...(run.hidden === true ? { hidden: true } : {}),
					body: run.body,
					ordinal: run.ordinal,
					...(run.text ? { text: true as const } : {}),
				},
			]
		: walk.runs;
	const next: OpenRun =
		opened === 'outside'
			? { body: '', ordinal, text: false }
			: {
					name: opened.name,
					...(opened.visible ? {} : { hidden: true }),
					body: '',
					ordinal,
					text: false,
				};
	return { ...walk, runs: kept, run: next };
};

// ---- The operators ---------------------------------------------------------

const withGraphics = (walk: Walk, change: Partial<Graphics>): Walk => ({
	...walk,
	graphics: { ...walk.graphics, ...change },
});

const save = (walk: Walk): Walk => {
	if (walk.saved.length >= MAX_DEPTH) throw new ImportRefused('too-large');
	return { ...walk, saved: [...walk.saved, walk.graphics] };
};

const restore = (walk: Walk): Walk => {
	const graphics = walk.saved.at(-1);
	return graphics === undefined ? walk : { ...walk, graphics, saved: walk.saved.slice(0, -1) };
};

const transform = (walk: Walk, by: Matrix | undefined): Walk =>
	by === undefined ? walk : withGraphics(walk, { ctm: times(walk.graphics.ctm, by) });

/** A clip inside the one there is. A path that is not one, or not finite, clips nothing. */
const setClip = (walk: Walk, d: string | undefined, rule: FillRule, transform?: Matrix): Walk => {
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

const rectangle = (box: readonly number[]): string | undefined => {
	if (box.length !== 4) return undefined;
	const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box;
	return `M ${num(x0)} ${num(y0)} L ${num(x1)} ${num(y0)} L ${num(x1)} ${num(y1)} L ${num(x0)} ${num(y1)} Z`;
};

/** How a `constructPath` paints: its fill rule, whether it strokes, whether it closes first. */
const PAINTS: ReadonlyMap<
	number,
	Readonly<{ fill?: FillRule; stroke?: true; close?: true }>
> = new Map([
	[OPS.stroke, { stroke: true }],
	[OPS.closeStroke, { stroke: true, close: true }],
	[OPS.fill, { fill: 'nonzero' }],
	[OPS.eoFill, { fill: 'evenodd' }],
	[OPS.fillStroke, { fill: 'nonzero', stroke: true }],
	[OPS.eoFillStroke, { fill: 'evenodd', stroke: true }],
	[OPS.closeFillStroke, { fill: 'nonzero', stroke: true, close: true }],
	[OPS.closeEOFillStroke, { fill: 'evenodd', stroke: true, close: true }],
	[OPS.rawFillPath, { fill: 'nonzero' }],
] as const);

const constructPath: Handler = (walk, args, _index, context) => {
	const data = pathArgument(args[1]);
	const traced = data === undefined ? '' : pathData(data);
	const how = isNumber(args[0]) ? PAINTS.get(args[0]) : undefined;
	const d =
		how?.close === true && traced !== undefined && traced !== '' && !traced.endsWith('Z')
			? `${traced} Z`
			: traced;
	const painted =
		how === undefined || d === undefined || d === ''
			? walk
			: paintPath(walk, d, how.fill, how.stroke === true, context);
	return painted.pendingClip === undefined
		? painted
		: { ...setClip(painted, d, painted.pendingClip), pendingClip: undefined };
};

const showsText: Handler = (walk) =>
	walk.run.text ? walk : { ...walk, run: { ...walk.run, text: true } };

/** The graphics state's parameters that are a number each (`gs`), by their key in the dictionary. */
const NUMBER_STATES: ReadonlyMap<string, keyof Graphics> = new Map([
	['LW', 'lineWidth'],
	['LC', 'lineCap'],
	['LJ', 'lineJoin'],
	['ML', 'miterLimit'],
	['CA', 'strokeAlpha'],
	['ca', 'fillAlpha'],
] as const);

/** One of a `gs`'s parameters, as pdf.js lists them. */
const setState = (walk: Walk, key: unknown, value: unknown): Walk => {
	const named = typeof key === 'string' ? NUMBER_STATES.get(key) : undefined;
	if (named !== undefined) return isNumber(value) ? withGraphics(walk, { [named]: value }) : walk;
	if (key === 'D' && Array.isArray(value)) {
		return withGraphics(walk, {
			dash: numbersOf(value[0]),
			dashPhase: isNumber(value[1]) ? value[1] : 0,
		});
	}
	if (key === 'BM') {
		return withGraphics(walk, {
			blend: typeof value === 'string' && BLENDS.has(value) ? value : undefined,
		});
	}
	// A soft mask is a picture of the content's alpha, which SVG would need a mask of its own for.
	const masks = key === 'SMask' && value !== false && value !== null && value !== undefined;
	return masks ? { ...walk, effectsDropped: true } : walk;
};

const setGState: Handler = (walk, args) => {
	const states = Array.isArray(args[0]) ? (args[0] as readonly unknown[]) : [];
	return states.reduce<Walk>((sofar, state) => {
		if (!Array.isArray(state)) return sofar;
		const [key, value] = state as readonly unknown[];
		return setState(sofar, key, value);
	}, walk);
};

/** `BMC`, `BDC` and `EMC`: an optional content group opens a run, and its end opens the one outside. */
const marks: Handler = (walk, args, index, context) => {
	const fn = context.operators.fnArray[index] ?? 0;
	const { marking, opened } = markingAfter(walk.marking, fn, args, context.objects.groups);
	const moved = { ...walk, marking };
	return opened === undefined ? moved : nextRun(moved, opened, marking.ordinal);
};

const shadingFill: Handler = (walk, args, _index, context) => {
	const shading =
		typeof args[0] === 'string' ? shadingOf(context.objects.shadings.get(args[0])) : undefined;
	const toShading = inverse(walk.graphics.ctm);
	if (shading === undefined || toShading === undefined) return { ...walk, effectsDropped: true };
	// The whole page, in the shading's space: the clip is what bounds it.
	const { width, height } = context.size;
	const corners = [
		apply(toShading, 0, 0),
		apply(toShading, width, 0),
		apply(toShading, 0, height),
		apply(toShading, width, height),
	];
	const xs = corners.map(([x]) => x);
	const ys = corners.map(([, y]) => y);
	const [left, top] = [Math.min(...xs), Math.min(...ys)];
	const graphics = walk.graphics;
	const box = [left, top, Math.max(...xs), Math.max(...ys)];
	if (!box.every((value) => Number.isFinite(value)) || !isFiniteMatrix(graphics.ctm)) return walk;
	const id = `pdf-paint-${walk.serial}`;
	const markup = `<rect x="${num(left)}" y="${num(top)}" width="${num(Math.max(...xs) - left)}" height="${num(Math.max(...ys) - top)}" transform="${matrixText(graphics.ctm)}" fill="url(#${id})"${opacityAttribute('fill-opacity', graphics.fillAlpha * graphics.groupAlpha)}${blendStyle(graphics)}/>`;
	return emit(
		{ ...walk, serial: walk.serial + 1 },
		markup,
		gradientMarkup(id, shading, IDENTITY),
		context
	);
};

const UNIT_SQUARE = 'M 0 0 L 1 0 L 1 1 L 0 1 Z';

const dropped: Handler = (walk) => ({ ...walk, effectsDropped: true });

const HANDLERS: ReadonlyMap<number, Handler> = new Map<number, Handler>([
	[OPS.save, save],
	[OPS.restore, restore],
	[OPS.transform, (walk, args) => transform(walk, asMatrix(args))],
	[OPS.setLineWidth, (walk, args) => withGraphics(walk, { lineWidth: numbersOf(args)[0] ?? 1 })],
	[OPS.setLineCap, (walk, args) => withGraphics(walk, { lineCap: numbersOf(args)[0] ?? 0 })],
	[OPS.setLineJoin, (walk, args) => withGraphics(walk, { lineJoin: numbersOf(args)[0] ?? 0 })],
	[
		OPS.setMiterLimit,
		(walk, args) => withGraphics(walk, { miterLimit: numbersOf(args)[0] ?? 10 }),
	],
	[
		OPS.setDash,
		(walk, args) =>
			withGraphics(walk, { dash: numbersOf(args[0]), dashPhase: numbersOf(args)[0] ?? 0 }),
	],
	[OPS.setGState, setGState],
	[OPS.setFillRGBColor, (walk, args) => withGraphics(walk, { fill: colorPaint(args) })],
	[OPS.setStrokeRGBColor, (walk, args) => withGraphics(walk, { stroke: colorPaint(args) })],
	[OPS.setFillTransparent, (walk) => withGraphics(walk, { fill: { kind: 'none' } })],
	[OPS.setStrokeTransparent, (walk) => withGraphics(walk, { stroke: { kind: 'none' } })],
	[OPS.setFillColorN, (walk, args) => withGraphics(walk, { fill: patternPaint(args) })],
	[OPS.setStrokeColorN, (walk, args) => withGraphics(walk, { stroke: patternPaint(args) })],
	[OPS.clip, (walk) => ({ ...walk, pendingClip: 'nonzero' })],
	[OPS.eoClip, (walk) => ({ ...walk, pendingClip: 'evenodd' })],
	[OPS.constructPath, constructPath],
	[OPS.shadingFill, shadingFill],
	[
		OPS.paintImageXObject,
		(walk, args, _index, context) =>
			typeof args[0] === 'string'
				? paintImage(walk, args[0], context)
				: { ...walk, picturesDropped: true },
	],
	[
		OPS.paintInlineImageXObject,
		(walk, _args, index, context) => paintImage(walk, `inline:${index}`, context),
	],
	[
		OPS.paintSolidColorImageMask,
		// The unit square in the fill colour, its own state put back once it is painted.
		(walk, _args, _index, context) =>
			restore(
				paintPath(
					transform(save(walk), [1, 0, 0, -1, 0, 1]),
					UNIT_SQUARE,
					'nonzero',
					false,
					context
				)
			),
	],
	[OPS.paintImageMaskXObject, dropped],
	[OPS.paintImageMaskXObjectGroup, dropped],
	[OPS.paintImageMaskXObjectRepeat, dropped],
	[OPS.paintImageXObjectRepeat, dropped],
	[OPS.paintInlineImageXObjectGroup, dropped],
	[
		OPS.paintFormXObjectBegin,
		(walk, args) => {
			const entered = transform(save(walk), asMatrix(args[0]));
			const based = withGraphics(entered, { base: entered.graphics.ctm });
			return setClip(based, rectangle(numbersOf(args[1])), 'nonzero');
		},
	],
	[OPS.paintFormXObjectEnd, restore],
	[
		OPS.beginGroup,
		(walk, args) => {
			const group: unknown = args[0];
			const options: Readonly<{ smask?: unknown; matrix?: unknown; bbox?: unknown }> =
				typeof group === 'object' && group !== null ? group : {};
			const saved = save(options.smask ? { ...walk, effectsDropped: true } : walk);
			// A transparency group is composited with the alpha it was painted
			// with, and its content starts opaque: carried here into each
			// element's own opacity, which is the same where they do not overlap.
			const opaque = withGraphics(saved, {
				groupAlpha: walk.graphics.groupAlpha * walk.graphics.fillAlpha,
				fillAlpha: 1,
				strokeAlpha: 1,
			});
			// Its box, in the form's space, which the form's matrix, applied
			// next, takes to the page's, clips it.
			return setClip(
				opaque,
				rectangle(numbersOf(options.bbox)),
				'nonzero',
				times(walk.graphics.ctm, asMatrix(options.matrix) ?? IDENTITY)
			);
		},
	],
	[OPS.endGroup, restore],
	[OPS.beginMarkedContent, marks],
	[OPS.beginMarkedContentProps, marks],
	[OPS.endMarkedContent, marks],
	[OPS.showText, showsText],
	[OPS.showSpacedText, showsText],
	[OPS.nextLineShowText, showsText],
	[OPS.nextLineSetSpacingShowText, showsText],
]);

const INITIAL: Omit<Graphics, 'ctm' | 'base'> = {
	fill: { kind: 'color', color: '#000000' },
	stroke: { kind: 'color', color: '#000000' },
	fillAlpha: 1,
	strokeAlpha: 1,
	groupAlpha: 1,
	blend: undefined,
	lineWidth: 1,
	lineCap: 0,
	lineJoin: 0,
	miterLimit: 10,
	dash: [],
	dashPhase: 0,
	clip: undefined,
};

/**
 * The page's content as runs, bottom first. `viewport` takes PDF's space,
 * whose y grows upward, to the drawing's, of `size`. Throws
 * `ImportRefused('too-large')` past `PAGE_LIMITS` or `MAX_DEPTH`.
 */
export const pageContent = (
	operators: Operators,
	viewport: Matrix,
	size: Readonly<{ width: number; height: number }>,
	objects: PageObjects
): PageContent => {
	if (operators.fnArray.length > PAGE_LIMITS.operators) throw new ImportRefused('too-large');
	const context: Context = {
		operators,
		objects,
		size,
		defined: new Set(),
		repeated: repeatedPictures(operators),
	};
	const start: Walk = {
		graphics: { ...INITIAL, ctm: viewport, base: viewport },
		saved: [],
		pendingClip: undefined,
		serial: 1,
		marking: NO_MARKING,
		run: { body: '', ordinal: NO_MARKING.ordinal, text: false },
		runs: [],
		written: 0,
		effectsDropped: false,
		picturesDropped: false,
	};
	const walked = operators.fnArray.reduce<Walk>((walk, fn, index) => {
		const handler = HANDLERS.get(fn);
		if (handler === undefined) return walk;
		const raw: unknown = operators.argsArray[index];
		const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
		return handler(walk, args, index, context);
	}, start);
	const ended = nextRun(walked, 'outside', walked.marking.ordinal + 1);
	return {
		runs: ended.runs,
		effectsDropped: ended.effectsDropped,
		picturesDropped: ended.picturesDropped,
	};
};

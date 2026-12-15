import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

import {
	apply,
	asMatrix,
	colorPaint,
	escape,
	gradientMarkup,
	IDENTITY,
	inverse,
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

/** The operator list as pdf.js answers it: what each operator is, and its arguments. */
export type Operators = Readonly<{ fnArray: readonly number[]; argsArray: readonly unknown[] }>;

/** An optional content group: its name and whether it shows. */
export type ContentGroup = Readonly<{ name: string; visible: boolean }>;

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
	/** The operators that show the run's text, first to past the last, where it has any. */
	text?: Readonly<{ from: number; to: number }>;
}>;

export type PageContent = Readonly<{ runs: readonly PageRun[]; effectsDropped: boolean }>;

type FillRule = 'nonzero' | 'evenodd';

type Clip = Readonly<{
	serial: number;
	d: string;
	transform: Matrix;
	rule: FillRule;
	parent: Clip | undefined;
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
	text: Readonly<{ from: number; to: number }> | undefined;
}>;

type Walk = Readonly<{
	graphics: Graphics;
	saved: readonly Graphics[];
	/** A clip the next path sets, once it is painted. */
	pendingClip: FillRule | undefined;
	/** The next number free for a clip or a gradient. */
	serial: number;
	/** The marked content open, innermost last: whether each opened a run. */
	marked: readonly boolean[];
	run: OpenRun;
	runs: readonly PageRun[];
	effectsDropped: boolean;
}>;

type Context = Readonly<{
	objects: PageObjects;
	size: Readonly<{ width: number; height: number }>;
	/** The definitions already written in a run, by `<run>:<serial>`: written once each. */
	defined: Set<string>;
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

/** Writes `markup` into the run, wrapped in the clip the graphics state has, defining that clip where the run has not. */
const emit = (walk: Walk, markup: string, defs: string, context: Context): Walk => {
	const clip = walk.graphics.clip;
	if (clip === undefined) {
		return { ...walk, run: { ...walk.run, body: `${walk.run.body}${defs}${markup}` } };
	}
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
	const clips = define(clip);
	return {
		...walk,
		run: {
			...walk.run,
			body: `${walk.run.body}${clips}${defs}<g clip-path="url(#${clipId(clip)})">${markup}</g>`,
		},
	};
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
	const id = `pdf-paint-${walk.serial}`;
	const space = times(toElement, times(walk.graphics.base, paint.matrix));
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
		lineWidth === 1 ? '' : ` stroke-width="${num(lineWidth)}"`,
		// A width of nothing is the thinnest line the device can draw.
		lineWidth === 0 ? ' vector-effect="non-scaling-stroke"' : '',
		lineCap === 0 ? '' : ` stroke-linecap="${LINE_CAPS[lineCap] ?? 'butt'}"`,
		lineJoin === 0 ? '' : ` stroke-linejoin="${LINE_JOINS[lineJoin] ?? 'miter'}"`,
		miterLimit === 4 ? '' : ` stroke-miterlimit="${num(miterLimit)}"`,
		dashed ? ` stroke-dasharray="${dash.map(num).join(' ')}"` : '',
		dashed && dashPhase !== 0 ? ` stroke-dashoffset="${num(dashPhase)}"` : '',
		opacityAttribute('stroke-opacity', graphics.strokeAlpha * graphics.groupAlpha),
	].join('');
};

/** A path painted: filled by `rule`, stroked, or both; nothing where neither paints. */
const paintPath = (
	start: Walk,
	d: string,
	fill: FillRule | undefined,
	stroke: boolean,
	context: Context
): Walk => {
	const graphics = start.graphics;
	const unsupported =
		(fill !== undefined && graphics.fill.kind === 'unsupported') ||
		(stroke && graphics.stroke.kind === 'unsupported');
	const dropped: Walk = unsupported ? { ...start, effectsDropped: true } : start;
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

/** A picture of the unit square, the way PDF places one: upside down in user space. */
const paintImage = (walk: Walk, href: string | undefined, context: Context): Walk => {
	if (href === undefined) return { ...walk, effectsDropped: true };
	const graphics = walk.graphics;
	const placed = times(graphics.ctm, [1, 0, 0, -1, 0, 1]);
	const markup = `<image href="${escape(href)}" width="1" height="1" preserveAspectRatio="none" transform="${matrixText(placed)}"${opacityAttribute('opacity', graphics.fillAlpha * graphics.groupAlpha)}${blendStyle(graphics)}/>`;
	return emit(walk, markup, '', context);
};

// ---- Runs ------------------------------------------------------------------

const EMPTY_RUN: OpenRun = { body: '', text: undefined };

/** The open run ended, kept where it holds anything, and `next` opened. */
const nextRun = (walk: Walk, next: OpenRun): Walk => {
	const { run } = walk;
	const kept =
		run.body === '' && run.text === undefined
			? walk.runs
			: [
					...walk.runs,
					{
						...(run.name === undefined ? {} : { name: run.name }),
						...(run.hidden === true ? { hidden: true } : {}),
						body: run.body,
						...(run.text === undefined ? {} : { text: run.text }),
					},
				];
	return { ...walk, runs: kept, run: next };
};

const isRunOpen = (walk: Walk): boolean => walk.marked.includes(true);

// ---- The operators ---------------------------------------------------------

const withGraphics = (walk: Walk, change: Partial<Graphics>): Walk => ({
	...walk,
	graphics: { ...walk.graphics, ...change },
});

const save = (walk: Walk): Walk => ({ ...walk, saved: [...walk.saved, walk.graphics] });

const restore = (walk: Walk): Walk => {
	const graphics = walk.saved.at(-1);
	return graphics === undefined ? walk : { ...walk, graphics, saved: walk.saved.slice(0, -1) };
};

const transform = (walk: Walk, by: Matrix | undefined): Walk =>
	by === undefined ? walk : withGraphics(walk, { ctm: times(walk.graphics.ctm, by) });

const setClip = (walk: Walk, d: string, rule: FillRule): Walk =>
	d === ''
		? walk
		: {
				...withGraphics(walk, {
					clip: {
						serial: walk.serial,
						d,
						transform: walk.graphics.ctm,
						rule,
						parent: walk.graphics.clip,
					},
				}),
				serial: walk.serial + 1,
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
		how?.close === true && traced !== '' && !traced.endsWith('Z') ? `${traced} Z` : traced;
	const painted =
		how === undefined || d === ''
			? walk
			: paintPath(walk, d, how.fill, how.stroke === true, context);
	return painted.pendingClip === undefined
		? painted
		: { ...setClip(painted, d, painted.pendingClip), pendingClip: undefined };
};

const showsText: Handler = (walk, _args, index) => ({
	...walk,
	run: {
		...walk.run,
		text: { from: walk.run.text?.from ?? index, to: index + 1 },
	},
});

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

const beginMarked =
	(withProperties: boolean): Handler =>
	(walk, args, _index, context) => {
		const properties: unknown = withProperties ? args[1] : undefined;
		const id =
			args[0] === 'OC' &&
			typeof properties === 'object' &&
			properties !== null &&
			(properties as Readonly<{ type?: unknown }>).type === 'OCG'
				? (properties as Readonly<{ id?: unknown }>).id
				: undefined;
		const group = typeof id === 'string' ? context.objects.groups.get(id) : undefined;
		if (group === undefined || isRunOpen(walk))
			return { ...walk, marked: [...walk.marked, false] };
		const opened = nextRun(walk, {
			name: group.name,
			...(group.visible ? {} : { hidden: true }),
			body: '',
			text: undefined,
		});
		return { ...opened, marked: [...walk.marked, true] };
	};

const endMarked: Handler = (walk) => {
	const ended = walk.marked.at(-1) === true;
	const popped = { ...walk, marked: walk.marked.slice(0, -1) };
	return ended ? nextRun(popped, EMPTY_RUN) : popped;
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
	const id = `pdf-paint-${walk.serial}`;
	const graphics = walk.graphics;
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
			paintImage(
				walk,
				typeof args[0] === 'string' ? context.objects.images.get(args[0]) : undefined,
				context
			),
	],
	[
		OPS.paintInlineImageXObject,
		(walk, _args, index, context) =>
			paintImage(walk, context.objects.images.get(`inline:${index}`), context),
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
			const box = numbersOf(args[1]);
			if (box.length !== 4) return based;
			const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box;
			return setClip(
				based,
				`M ${num(x0)} ${num(y0)} L ${num(x1)} ${num(y0)} L ${num(x1)} ${num(y1)} L ${num(x0)} ${num(y1)} Z`,
				'nonzero'
			);
		},
	],
	[OPS.paintFormXObjectEnd, restore],
	[
		OPS.beginGroup,
		(walk, args) => {
			const group: unknown = args[0];
			const masked =
				typeof group === 'object' &&
				group !== null &&
				Boolean((group as Readonly<{ smask?: unknown }>).smask);
			const saved = save(masked ? { ...walk, effectsDropped: true } : walk);
			// A transparency group is composited with the alpha it was painted
			// with, and its content starts opaque: carried here into each
			// element's own opacity, which is the same where they do not overlap.
			return withGraphics(saved, {
				groupAlpha: walk.graphics.groupAlpha * walk.graphics.fillAlpha,
				fillAlpha: 1,
				strokeAlpha: 1,
			});
		},
	],
	[OPS.endGroup, restore],
	[OPS.beginMarkedContent, beginMarked(false)],
	[OPS.beginMarkedContentProps, beginMarked(true)],
	[OPS.endMarkedContent, endMarked],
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
 * whose y grows upward, to the drawing's, of `size`.
 */
export const pageContent = (
	operators: Operators,
	viewport: Matrix,
	size: Readonly<{ width: number; height: number }>,
	objects: PageObjects
): PageContent => {
	const context: Context = { objects, size, defined: new Set() };
	const start: Walk = {
		graphics: { ...INITIAL, ctm: viewport, base: viewport },
		saved: [],
		pendingClip: undefined,
		serial: 1,
		marked: [],
		run: EMPTY_RUN,
		runs: [],
		effectsDropped: false,
	};
	const walked = operators.fnArray.reduce<Walk>((walk, fn, index) => {
		const handler = HANDLERS.get(fn);
		if (handler === undefined) return walk;
		const raw: unknown = operators.argsArray[index];
		const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
		return handler(walk, args, index, context);
	}, start);
	const ended = nextRun(walked, EMPTY_RUN);
	return { runs: ended.runs, effectsDropped: ended.effectsDropped };
};

/** The operators that paint something other than text: what is left out when a run's text is painted alone. */
const PAINTING: ReadonlySet<number> = new Set([
	OPS.shadingFill,
	OPS.paintImageXObject,
	OPS.paintInlineImageXObject,
	OPS.paintImageMaskXObject,
	OPS.paintImageMaskXObjectGroup,
	OPS.paintImageMaskXObjectRepeat,
	OPS.paintImageXObjectRepeat,
	OPS.paintInlineImageXObjectGroup,
	OPS.paintSolidColorImageMask,
	OPS.rawFillPath,
]);

const TEXT_SHOWING: ReadonlySet<number> = new Set([
	OPS.showText,
	OPS.showSpacedText,
	OPS.nextLineShowText,
	OPS.nextLineSetSpacingShowText,
]);

/**
 * Whether the operator at `index` runs when a run's text, `from` to `to`, is
 * painted alone (pdf.js's `operationsFilter`): every operator that sets the
 * state, the text of the run and none other, and of the paths only those
 * that clip, which paint nothing.
 */
export const paintsTextOf =
	(text: Readonly<{ from: number; to: number }>) =>
	(index: number, operators: Operators): boolean => {
		const fn = operators.fnArray[index];
		if (fn === undefined || PAINTING.has(fn)) return false;
		if (TEXT_SHOWING.has(fn)) return index >= text.from && index < text.to;
		if (fn !== OPS.constructPath) return true;
		const args = operators.argsArray[index];
		return Array.isArray(args) && args[0] === OPS.endPath;
	};

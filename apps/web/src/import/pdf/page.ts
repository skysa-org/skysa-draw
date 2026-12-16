import { cell } from '@skysa/storage';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { ImportRefused } from '../formats.js';
import { setsText, showsText } from './glyphs.js';
import { type ContentGroup, markingAfter, NO_MARKING, type Operators } from './marked.js';
import {
	beginGroup,
	endGroup,
	paintStencil,
	paintStencils,
	repeatedPlacements,
	stencilKey,
} from './masks.js';
import {
	apply,
	asMatrix,
	BLACK,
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
	paintsAfter,
	pathArgument,
	pathData,
	shadingOf,
	type Tiling,
} from './svg.js';
import { INITIAL_TEXT, withFont } from './text.js';
import { cellsOf } from './tiling.js';
import {
	BLENDS,
	blendStyle,
	type Capture,
	capturing,
	type Context,
	emit,
	type FillRule,
	type Graphics,
	type Handler,
	type MeshPicture,
	meshUse,
	opacityAttribute,
	type OpenRun,
	PAGE_LIMITS,
	type PageContent,
	type PageObjects,
	paintId,
	paintImage,
	paintPath,
	rectangle,
	restore,
	save,
	scopeOf,
	setClip,
	type Tiled,
	transform,
	UNIT_SQUARE,
	type Walk,
	withGraphics,
} from './walk.js';

export type { Matrix } from './svg.js';
export type { PdfFont } from './text.js';
export { PAGE_LIMITS, type PageContent, type PageObjects, type PageRun } from './walk.js';

/**
 * A PDF page's content as layers of SVG (§7, "Import"): pdf.js reads the page
 * into an operator list, the canvas's own drawing instructions, and this walks
 * it as pdf.js's canvas does, keeping the graphics state, but writes each path,
 * picture and gradient as an SVG element in place of painting it, so a page
 * of an Illustrator file opens as shapes that can still be edited.
 *
 * An optional content group, which is what an Illustrator layer is in a PDF,
 * is a run of its own, and the content outside any group is a run between
 * them. Text is written as its glyphs' outlines, which pdf.js reads from the
 * font the file embeds (`text.ts`, `glyphs.ts`), each glyph once a layer and
 * used where it is shown; text in a font it has none for, a run says is
 * there, and the reader paints it as a picture. A soft mask, Illustrator's
 * opacity mask, is a `<mask>` its group is walked into, and a picture used as
 * a stencil is a mask of its bits over the fill (`masks.ts`). A tiling
 * pattern is an SVG `<pattern>` whose cell is walked as the page is
 * (`tiling.ts`, `tile`). A mesh or function shading, which no browser draws
 * as SVG, is painted as a picture where it sits, clipped to the shape it
 * fills (`mesh.ts`). The walk's state, and how it writes, is `walk.ts`.
 *
 * Pure: everything pdf.js answers asynchronously, pictures, shadings and
 * fonts, is read first and handed in (`PageObjects`).
 */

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
	if (key === 'Font' && Array.isArray(value)) {
		return withGraphics(walk, { text: withFont(walk.graphics.text, value[0], value[1]) });
	}
	if (key !== 'SMask') return walk;
	// The mask its group was just walked into, or none; one that was not is left out.
	const masks = value !== false && value !== null && value !== undefined;
	const mask = masks ? walk.pendingMask : undefined;
	const set = { ...withGraphics(walk, { softMask: mask }), pendingMask: undefined };
	return masks && mask === undefined ? { ...set, effectsDropped: true } : set;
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
	// A cell's marks open no run: it is drawn in the run that paints with it.
	if (context.cell !== undefined) return walk;
	const fn = context.operators.fnArray[index] ?? 0;
	const { marking, opened } = markingAfter(walk.marking, fn, args, context.objects.groups);
	const moved = { ...walk, marking };
	// A soft mask's group is walked into its mask, wherever its marks are.
	return opened === undefined || capturing(walk) !== undefined
		? moved
		: nextRun(moved, opened, marking.ordinal);
};

const shadingFill: Handler = (walk, args, _index, context) => {
	const shading =
		typeof args[0] === 'string' ? shadingOf(context.objects.shadings.get(args[0])) : undefined;
	const mesh = typeof args[0] === 'string' ? context.objects.meshes?.get(args[0]) : undefined;
	if (shading === undefined && mesh !== undefined && typeof args[0] === 'string') {
		return paintMesh(walk, args[0], mesh, context);
	}
	const toShading = inverse(walk.graphics.ctm);
	if (shading === undefined || toShading === undefined) return { ...walk, effectsDropped: true };
	// The whole page, or the cell's box, in the shading's space: the clip is what bounds it.
	const { x, y, width, height } = context.area;
	const corners = [
		apply(toShading, x, y),
		apply(toShading, x + width, y),
		apply(toShading, x, y + height),
		apply(toShading, x + width, y + height),
	];
	const xs = corners.map(([x]) => x);
	const ys = corners.map(([, y]) => y);
	const [left, top] = [Math.min(...xs), Math.min(...ys)];
	const graphics = walk.graphics;
	const box = [left, top, Math.max(...xs), Math.max(...ys)];
	if (!box.every((value) => Number.isFinite(value)) || !isFiniteMatrix(graphics.ctm)) return walk;
	const named = paintId(walk);
	const id = named.id;
	const markup = `<rect x="${num(left)}" y="${num(top)}" width="${num(Math.max(...xs) - left)}" height="${num(Math.max(...ys) - top)}" transform="${matrixText(graphics.ctm)}" fill="url(#${id})"${opacityAttribute('fill-opacity', graphics.fillAlpha * graphics.groupAlpha)}${blendStyle(graphics)}/>`;
	return emit(named.walk, markup, gradientMarkup(id, shading, IDENTITY), context);
};

/**
 * A mesh painted where it sits, as a picture of the box it covers in user
 * space, inside the clip, which is what bounds it, as a `sh` is.
 */
const paintMesh = (walk: Walk, key: string, mesh: MeshPicture, context: Context): Walk => {
	const graphics = walk.graphics;
	if (!isFiniteMatrix(graphics.ctm)) return walk;
	const look = `${opacityAttribute('opacity', graphics.fillAlpha * graphics.groupAlpha)}${blendStyle(graphics)}`;
	const { use, defs } = meshUse(walk, key, mesh, graphics.ctm, context, look);
	return emit(walk, use, defs, context);
};

const dropped: Handler = (walk) => ({ ...walk, effectsDropped: true });

/**
 * The walk at the page's end, a soft mask's group the page never ended left
 * out, and said: the run is put back as it was before the group began.
 */
const unmasked = (walk: Walk): Walk => {
	const outermost = walk.groups.find((group): group is Capture => group !== undefined);
	if (outermost === undefined) return walk;
	return {
		...walk,
		groups: [],
		run: { ...walk.run, body: outermost.outer },
		effectsDropped: true,
	};
};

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
	...[
		OPS.setFillRGBColor,
		OPS.setStrokeRGBColor,
		OPS.setFillTransparent,
		OPS.setStrokeTransparent,
		OPS.setFillColorN,
		OPS.setStrokeColorN,
	].map((fn): readonly [number, Handler] => [
		fn,
		(walk, args, _index, context) => {
			// An uncoloured pattern's cell paints in the colour the pattern is set with.
			if (context.cell?.uncoloured === true) return walk;
			const { fill, stroke } = walk.graphics;
			return withGraphics(walk, paintsAfter({ fill, stroke }, fn, args));
		},
	]),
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
		(walk, _args, index, context) =>
			paintImage(
				walk,
				`inline:${context.cell === undefined ? '' : `c${context.cell.number}:`}${index}`,
				context
			),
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
	[
		OPS.paintImageMaskXObject,
		(walk, args, _index, context) => paintStencil(walk, stencilKey(args), [IDENTITY], context),
	],
	[OPS.paintImageMaskXObjectGroup, paintStencils],
	[
		OPS.paintImageMaskXObjectRepeat,
		(walk, args, _index, context) =>
			paintStencil(walk, stencilKey(args), repeatedPlacements(args), context),
	],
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
	[OPS.beginGroup, beginGroup],
	[OPS.endGroup, endGroup],
	[OPS.beginMarkedContent, marks],
	[OPS.beginMarkedContentProps, marks],
	[OPS.endMarkedContent, marks],
	[OPS.showText, showsText],
	[OPS.showSpacedText, showsText],
	[OPS.nextLineShowText, showsText],
	[OPS.nextLineSetSpacingShowText, showsText],
	...[
		OPS.beginText,
		OPS.setFont,
		OPS.setCharSpacing,
		OPS.setWordSpacing,
		OPS.setHScale,
		OPS.setLeading,
		OPS.setLeadingMoveText,
		OPS.moveText,
		OPS.nextLine,
		OPS.setTextMatrix,
		OPS.setTextRenderingMode,
		OPS.setTextRise,
	].map((fn) => [fn, setsText] as const),
]);

const INITIAL: Omit<Graphics, 'ctm' | 'base'> = {
	fill: BLACK,
	stroke: BLACK,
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
	softMask: undefined,
	text: INITIAL_TEXT,
};

/** The colour an uncoloured pattern's cell paints in: the one its `<use>` is given. */
const CURRENT_COLOR: Paint = { kind: 'color', color: 'currentColor' };

/** Each operator of `operators` walked in turn, from `start`. */
const walkList = (operators: Operators, start: Walk, context: Context): Walk =>
	operators.fnArray.reduce<Walk>((walk, fn, index) => {
		const handler = HANDLERS.get(fn);
		if (handler === undefined) return walk;
		const raw: unknown = operators.argsArray[index];
		const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
		return handler(walk, args, index, context);
	}, start);

/** A walk with nothing written yet, from the graphics state `graphics`. */
const fresh = (graphics: Graphics, serial: number): Walk => ({
	graphics,
	saved: [],
	pendingClip: undefined,
	serial,
	marking: NO_MARKING,
	run: { body: '', ordinal: NO_MARKING.ordinal, text: false },
	runs: [],
	written: 0,
	groups: [],
	pendingMask: undefined,
	effectsDropped: false,
	picturesDropped: false,
	textShown: false,
	textOutlined: false,
	textDropped: false,
	shapes: false,
});

/**
 * A pattern's cell, walked as the page is, in the pattern's own space and
 * from the state a page starts in, and defined once in the walk's scope: a
 * group of what it paints, clipped to its box, which each tile of a pattern
 * of it uses (`walk.ts`, `tilingPaint`). An uncoloured one paints in
 * `currentColor`, its own colours left aside. What it defines is named for
 * a scope of its own, inside the one it is written in, so a cell written in
 * two layers, or in a soft mask written again in each, defines nothing
 * twice. Each walk of it counts against what the page's operators leave
 * of `PAGE_LIMITS.operators`, by what walking it costs, its arguments
 * counted with its operators as its first read counts them (`Cell`, `sizeOf`),
 * so a large cell, or one long path, written in many layers is not walked
 * past them: past them, its pattern is left out and said. Text in it that is not written as outlines is left out and said:
 * no picture of the page paints it there.
 */
const tile = (outer: Walk, pattern: Tiling, context: Context): Tiled | undefined => {
	const cell = context.cells.byKey.get(context.cells.keyOf(pattern) ?? '');
	if (cell === undefined) return undefined;
	const scope = scopeOf(outer);
	const id = `pdf-cell-${cell.number}-${scope}`;
	const defined = `${scope}:cell:${cell.number}`;
	if (context.defined.has(defined)) return { walk: outer, id, defs: '' };
	if (cell.size > context.left.current) {
		return { walk: { ...outer, effectsDropped: true }, id: undefined, defs: '' };
	}
	context.left.current -= cell.size;
	const paint = pattern.uncoloured ? CURRENT_COLOR : BLACK;
	const start: Walk = {
		...fresh(
			{ ...INITIAL, fill: paint, stroke: paint, ctm: IDENTITY, base: IDENTITY },
			outer.serial + 1
		),
		cellScope: `c${outer.serial}-${scope}`,
	};
	const [x0, y0, x1, y1] = pattern.box;
	const inCell: Context = {
		...context,
		operators: pattern.cell,
		area: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
		repeated: new Set(),
		cell: {
			number: cell.number,
			depth: (context.cell?.depth ?? 0) + 1,
			uncoloured: pattern.uncoloured,
		},
	};
	const walked = unmasked(walkList(pattern.cell, start, inCell));
	context.defined.add(defined);
	const box = `${id}-box`;
	return {
		walk: {
			...outer,
			serial: walked.serial,
			effectsDropped: outer.effectsDropped || walked.effectsDropped,
			picturesDropped: outer.picturesDropped || walked.picturesDropped,
			textShown: outer.textShown || walked.textShown,
			textOutlined: outer.textOutlined || walked.textOutlined,
			textDropped: outer.textDropped || walked.textDropped || walked.run.text,
		},
		id,
		defs: `<defs><clipPath id="${box}"><path d="${rectangle([x0, y0, x1, y1]) ?? ''}"/></clipPath><g id="${id}" clip-path="url(#${box})">${walked.run.body}</g></defs>`,
	};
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
	const cells =
		objects.cells ?? cellsOf(operators, PAGE_LIMITS.operators - operators.fnArray.length);
	const context: Context = {
		operators,
		objects,
		area: { x: 0, y: 0, ...size },
		defined: new Set(),
		repeated: repeatedPictures(operators),
		cells,
		left: cell(PAGE_LIMITS.operators - operators.fnArray.length),
		tile,
	};
	const walked = walkList(
		operators,
		fresh({ ...INITIAL, ctm: viewport, base: viewport }, 1),
		context
	);
	const ended = nextRun(unmasked(walked), 'outside', walked.marking.ordinal + 1);
	return {
		runs: ended.runs,
		effectsDropped: ended.effectsDropped,
		picturesDropped: ended.picturesDropped,
		textShown: ended.textShown,
		textOutlined: ended.textOutlined,
		textDropped: ended.textDropped,
		shapes: ended.shapes,
	};
};

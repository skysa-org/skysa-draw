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

const NUMBER_STATES: ReadonlyMap<string, keyof Graphics> = new Map([
	['LW', 'lineWidth'],
	['LC', 'lineCap'],
	['LJ', 'lineJoin'],
	['ML', 'miterLimit'],
	['CA', 'strokeAlpha'],
	['ca', 'fillAlpha'],
] as const);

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

const marks: Handler = (walk, args, index, context) => {
	if (context.cell !== undefined) return walk;
	const fn = context.operators.fnArray[index] ?? 0;
	const { marking, opened } = markingAfter(walk.marking, fn, args, context.objects.groups);
	const moved = { ...walk, marking };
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

const paintMesh = (walk: Walk, key: string, mesh: MeshPicture, context: Context): Walk => {
	const graphics = walk.graphics;
	if (!isFiniteMatrix(graphics.ctm)) return walk;
	const look = `${opacityAttribute('opacity', graphics.fillAlpha * graphics.groupAlpha)}${blendStyle(graphics)}`;
	const { use, defs } = meshUse(walk, key, mesh, graphics.ctm, context, look);
	return emit(walk, use, defs, context);
};

const dropped: Handler = (walk) => ({ ...walk, effectsDropped: true });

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

const CURRENT_COLOR: Paint = { kind: 'color', color: 'currentColor' };

const walkList = (operators: Operators, start: Walk, context: Context): Walk =>
	operators.fnArray.reduce<Walk>((walk, fn, index) => {
		const handler = HANDLERS.get(fn);
		if (handler === undefined) return walk;
		const raw: unknown = operators.argsArray[index];
		const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
		return handler(walk, args, index, context);
	}, start);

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

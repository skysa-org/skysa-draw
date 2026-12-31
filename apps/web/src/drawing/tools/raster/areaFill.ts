import type { BlendMode } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { areShortcutsSuspended } from '../../../components/ui/modalState.js';
import type { Args, At } from '../../../i18n/catalog.js';
import { type English, type MessageKey, t } from '../../../i18n/t.js';
import { parseColor, type Rgba } from '../../../lib/color.js';
import { transformBox } from '../../geometry.js';
import { inpaint } from '../../inpaint/index.js';
import { releaseCanvas } from '../../pictures/encode.js';
import type { ToolContext } from '../types.js';
import { inkOf } from '../vector/svg.js';
import {
	affineOf,
	type Area,
	areaMask,
	areaOf,
	areaPixelBox,
	type Grid,
	keepCovered,
} from './area.js';
import { shiftBox, wholePixels } from './grow.js';
import { guardedLayer, guardedSurface, reportFailure } from './guard.js';
import {
	type Grow,
	type Painter,
	type RasterSurface,
	surfaceFor,
	UnreadablePictureError,
} from './surface.js';

export type FillContents = 'fill' | 'stroke' | 'color' | 'contentAware';

/** What the area is filled with, and how it is laid over the layer's pixels. */
export type FillSpec = Readonly<{
	contents: FillContents;
	/** For `color`: a CSS color; one that is none or cannot be read is the fill color. */
	color?: string;
	mode: BlendMode;
	/** 0 to 1. */
	opacity: number;
	/** Photoshop's checkbox: a transparent pixel stays transparent, a part-transparent one keeps its alpha. */
	preserveTransparency: boolean;
}>;

type Way = Readonly<{
	composite: GlobalCompositeOperation;
	opacity: number;
	preserve: boolean;
}>;

const BLACK: Rgba = [0, 0, 0, 255];

const cssOf = (rgba: Rgba): string => `rgba(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, ${rgba[3] / 255})`;

const tinted = (mask: HTMLCanvasElement, color: string): HTMLCanvasElement => {
	const ctx = mask.getContext('2d');
	if (ctx === null) return mask;
	ctx.globalCompositeOperation = 'source-in';
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, mask.width, mask.height);
	ctx.globalCompositeOperation = 'source-over';
	return mask;
};

const compositeOf = (mode: BlendMode): GlobalCompositeOperation =>
	mode === 'normal' ? 'source-over' : mode === 'plus-lighter' ? 'lighter' : mode;

const opacityOf = (opacity: number): number =>
	Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1;

const inkFor = (spec: FillSpec, context: ToolContext): string => {
	const own = spec.contents === 'color' ? spec.color : undefined;
	if (own !== undefined && parseColor(own) !== undefined) return own;
	return inkOf(context.options, spec.contents === 'stroke' ? 'stroke' : 'fill');
};

const canvasLike = (
	like: Readonly<{ width: number; height: number }>,
	copy?: HTMLCanvasElement
): readonly [HTMLCanvasElement, CanvasRenderingContext2D] | undefined => {
	const canvas = document.createElement('canvas');
	canvas.width = like.width;
	canvas.height = like.height;
	const ctx = canvas.getContext('2d');
	if (ctx === null) return undefined;
	if (copy !== undefined) ctx.drawImage(copy, 0, 0);
	return [canvas, ctx];
};

type Spot = readonly [number, number];

const CORNER: Spot = [0, 0];

const drawWhole = (
	ctx: CanvasRenderingContext2D,
	image: HTMLCanvasElement,
	composite: GlobalCompositeOperation,
	alpha: number,
	at: Spot = CORNER
): void => {
	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.globalAlpha = alpha;
	ctx.globalCompositeOperation = composite;
	ctx.drawImage(image, at[0], at[1]);
	ctx.restore();
};

const layOver = (
	ctx: CanvasRenderingContext2D,
	source: HTMLCanvasElement,
	way: Way,
	replacing: HTMLCanvasElement | undefined,
	at: Spot
): void => {
	if (replacing === undefined) {
		drawWhole(ctx, source, way.composite, way.opacity, at);
		return;
	}
	drawWhole(ctx, replacing, 'destination-out', way.opacity, at);
	drawWhole(ctx, source, 'lighter', way.opacity, at);
};

const compose = (
	ctx: CanvasRenderingContext2D,
	source: HTMLCanvasElement,
	way: Way,
	replacing?: HTMLCanvasElement,
	at: Spot = CORNER
): void => {
	if (!way.preserve) {
		layOver(ctx, source, way, replacing, at);
		return;
	}
	const made = canvasLike(ctx.canvas, ctx.canvas);
	if (made === undefined) return;
	const [copy, copyCtx] = made;
	layOver(copyCtx, source, way, replacing, at);
	drawWhole(ctx, copy, 'source-atop', 1);
	releaseCanvas(copy);
};

const changedSince = (
	ctx: CanvasRenderingContext2D,
	box: Readonly<{ x: number; y: number; width: number; height: number }>,
	before: Uint8ClampedArray
): boolean =>
	ctx
		.getImageData(box.x, box.y, box.width, box.height)
		.data.some((value, index) => value !== before[index]);

const colorPainter =
	(surface: RasterSurface, area: Area, color: string, way: Way): Painter =>
	(ctx) => {
		const box = areaPixelBox(surface, area);
		const mask = box === undefined ? undefined : areaMask(surface, area);
		if (box === undefined || mask === undefined) return false;
		const before = ctx.getImageData(box.x, box.y, box.width, box.height).data;
		compose(ctx, tinted(mask, color), way);
		releaseCanvas(mask);
		return changedSince(ctx, box, before) ? box : false;
	};

const areaReach =
	(surface: RasterSurface, area: Area): Grow['reach'] =>
	() =>
		area.bounds === undefined
			? undefined
			: wholePixels(transformBox(affineOf(surface.toPixel), area.bounds));

const holeOf = (cover: HTMLCanvasElement): Uint8Array | undefined => {
	const data = cover.getContext('2d')?.getImageData(0, 0, cover.width, cover.height).data;
	if (data === undefined) return undefined;
	return new Uint8Array(cover.width * cover.height).map((_, i) =>
		(data[i * 4 + 3] ?? 0) > 0 ? 1 : 0
	);
};

const pictureOf = (
	data: Uint8ClampedArray,
	like: Readonly<{ width: number; height: number }>
): HTMLCanvasElement | undefined => {
	if (data.length !== like.width * like.height * 4) return undefined;
	const made = canvasLike(like);
	if (made === undefined) return undefined;
	const [canvas, ctx] = made;
	ctx.putImageData(new ImageData(new Uint8ClampedArray(data), like.width, like.height), 0, 0);
	return canvas;
};

type Stop = 'stopped' | 'changed' | 'failed';

type PlainKey = {
	[K in MessageKey]: Args<At<English, K>> extends [] ? K : never;
}[MessageKey];

/**
 * What the user is told while the engine works and why it stopped, each a
 * key of the catalog that takes no placeholder: the line over the canvas,
 * its button, and one for each way it stops before it writes.
 */
export type MakeAgainWords = Readonly<Record<'working' | 'stop' | Stop, PlainKey>>;

const FILL_WORDS = {
	working: 'selection.fill.working',
	stop: 'selection.fill.stop',
	stopped: 'selection.fill.stopped',
	changed: 'selection.fill.changed',
	failed: 'selection.fill.failed',
} as const satisfies MakeAgainWords;

const KEPT_FROM_CANVAS = ['pointerdown', 'pointerup', 'contextmenu'] as const;

const showProgress = (
	host: HTMLElement,
	words: MakeAgainWords,
	onStop: () => void
): Readonly<{ remove: () => void }> => {
	const owner = host.ownerDocument;
	const box = owner.createElement('div');
	box.setAttribute('class', 'fill-progress');
	box.setAttribute('role', 'status');
	const line = owner.createElement('span');
	line.append(t(words.working));
	const bar = owner.createElement('progress');
	bar.setAttribute('aria-hidden', 'true');
	const stop = owner.createElement('button');
	stop.setAttribute('type', 'button');
	stop.append(t(words.stop));
	stop.addEventListener('click', onStop);
	KEPT_FROM_CANVAS.forEach((name) =>
		box.addEventListener(name, (event) => event.stopPropagation())
	);
	box.append(line, bar, stop);
	host.append(box);
	return { remove: () => box.remove() };
};

type Watch = Readonly<{
	stopped: () => Stop | undefined;
	stale: () => boolean;
	end: () => void;
}>;

const watchEngine = (
	context: ToolContext,
	surface: RasterSurface,
	controller: AbortController,
	words: MakeAgainWords
): Watch => {
	const why = cell<Stop | undefined>(undefined);
	const asked = surface.writes();
	const stale = (): boolean => surface.writes() !== asked || surfaceFor(context) !== surface;
	const stop = (reason: Stop): void => {
		if (why.current !== undefined) return;
		why.current = reason;
		controller.abort();
	};
	const onKeyDown = (event: KeyboardEvent): void => {
		if (event.key !== 'Escape' || event.defaultPrevented || areShortcutsSuspended()) return;
		event.preventDefault();
		stop('stopped');
	};
	const view = context.host.ownerDocument.defaultView;
	view?.addEventListener('keydown', onKeyDown, true);
	const unsubscribe = context.document.subscribe(() => {
		if (stale()) stop('changed');
	});
	const progress = showProgress(context.host, words, () => stop('stopped'));
	const ended = cell(false);
	return {
		stopped: () => why.current,
		stale,
		end: () => {
			if (ended.current) return;
			ended.current = true;
			view?.removeEventListener('keydown', onKeyDown, true);
			unsubscribe();
			progress.remove();
		},
	};
};

type PixelBox = Readonly<{ x: number; y: number; width: number; height: number }>;

/**
 * What the engine makes again of a layer: how much of each pixel of `frame`
 * goes, as the alpha of a canvas its size, and the box of the canvas
 * outside which none does. `frame` is a box of the layer's pixels in the
 * frame of the grid its surface was made with (`RasterSurface.origin`): the
 * pixels, and past them where what is made again reaches the drawing's
 * canvas beyond them, which is transparent pixels of the layer there, as it
 * is to the fill.
 */
export type Coverage = Readonly<{ canvas: HTMLCanvasElement; box: PixelBox; frame: PixelBox }>;

/** One making again: the command it is, the user's words for it, and what it makes again. */
export type MakeAgain = Readonly<{
	/** The command's name, as the history says it. */
	label: MessageKey;
	words: MakeAgainWords;
	/**
	 * The coverage, asked for once the layer's pixels are decoded and can be
	 * read; none where there is nothing to make again. Its canvas is the
	 * work's from then on, let go of once it is done.
	 */
	coverage: () => Coverage | undefined;
}>;

type Read = Readonly<{
	image: ImageData;
	cover: HTMLCanvasElement;
	hole: Uint8Array;
	box: PixelBox;
	frame: PixelBox;
}>;

const readForEngine = async (
	surface: RasterSurface,
	coverage: MakeAgain['coverage']
): Promise<Read | undefined> => {
	await surface.ready;
	const ctx = surface.canvas.getContext('2d');
	if (ctx === null) return undefined;
	if (!surface.readable()) {
		throw new UnreadablePictureError(`the picture on ${surface.layerId} could not be read`);
	}
	const covered = coverage();
	if (covered === undefined) return undefined;
	const { canvas: cover, box, frame } = covered;
	const hole = holeOf(cover);
	if (hole === undefined || !hole.includes(1)) {
		releaseCanvas(cover);
		return undefined;
	}
	const [ox, oy] = surface.origin();
	const image = ctx.getImageData(frame.x + ox, frame.y + oy, frame.width, frame.height);
	return { image, cover, hole, box, frame };
};

const madePainter =
	(
		context: ToolContext,
		surface: RasterSurface,
		read: Read,
		made: Uint8ClampedArray,
		way: Way,
		words: MakeAgainWords
	): Painter =>
	(ctx) => {
		const picture = pictureOf(made, read.frame);
		if (picture === undefined) {
			context.notify(t(words.failed));
			return false;
		}
		const { cover } = read;
		const [ox, oy] = surface.origin();
		const at: Spot = [read.frame.x + ox, read.frame.y + oy];
		const box = shiftBox(read.box, at[0], at[1]);
		const before = ctx.getImageData(box.x, box.y, box.width, box.height).data;
		keepCovered(picture, cover);
		compose(ctx, picture, way, way.composite === 'source-over' ? cover : undefined, at);
		releaseCanvas(picture);
		return changedSince(ctx, box, before) ? box : false;
	};

type Made = Readonly<{ read: Read; pixels: Uint8ClampedArray | undefined }>;

const makeAgain = async (
	surface: RasterSurface,
	coverage: MakeAgain['coverage'],
	signal: AbortSignal
): Promise<Made | undefined> => {
	const read = await readForEngine(surface, coverage);
	if (read === undefined) return undefined;
	const { width, height, data } = read.image;
	const pixels = await inpaint({ width, height, data }, read.hole, signal).catch(() => undefined);
	return { read, pixels };
};

const underWay = cell(0);

/** Whether the engine is making pixels again for any layer, for a tool that would begin another. */
export const makingAgain = (): boolean => underWay.current > 0;

const makeAgainWith = async (
	context: ToolContext,
	surface: RasterSurface,
	job: MakeAgain,
	way: Way
): Promise<void> => {
	const controller = new AbortController();
	const watch = watchEngine(context, surface, controller, job.words);
	const made = await makeAgain(surface, job.coverage, controller.signal).finally(watch.end);
	if (made === undefined) return;
	const { read, pixels } = made;
	const stopped = watch.stopped() ?? (watch.stale() ? 'changed' : undefined);
	if (stopped !== undefined || pixels === undefined) {
		releaseCanvas(read.cover);
		context.notify(t(job.words[stopped ?? 'failed']));
		return;
	}
	await surface
		.rewrite(job.label, madePainter(context, surface, read, pixels, way, job.words), {
			reach: () => {
				const [ox, oy] = surface.origin();
				return shiftBox(read.frame, ox, oy);
			},
		})
		.finally(() => releaseCanvas(read.cover));
};

const counted = (work: () => Promise<void>): Promise<void> => {
	underWay.current += 1;
	return work().finally(() => {
		underWay.current -= 1;
	});
};

const REPLACING: Way = { composite: 'source-over', opacity: 1, preserve: false };

/**
 * The pixels a coverage reaches on a raster layer made again from the rest of
 * it, and put in their place by the coverage at full opacity, in one command
 * (`job.label`), as Fill…'s Content-Aware does in normal mode at full
 * opacity: the Remove tool's stroke. The status, Stop, Escape and the stale
 * check are Content-Aware's, in `job.words`. Resolves once it is written or
 * has stopped, the user told why it stopped; rejects as `surface.rewrite`
 * does, for the caller to report and the document to wait for before a save.
 */
export const makeAgainUnder = (
	context: ToolContext,
	surface: RasterSurface,
	job: MakeAgain
): Promise<void> => counted(() => makeAgainWith(context, surface, job, REPLACING));

/**
 * A box of the layer's pixels, in the frame (`Coverage`), as a grid of its
 * own for a mask: its size, and the map to it from user units.
 */
export const frameGrid = (surface: RasterSurface, frame: PixelBox): Grid => {
	const [ox, oy] = surface.origin();
	return {
		canvas: { width: frame.width, height: frame.height },
		toPixel: (x, y) => {
			const [px, py] = surface.toPixel(x, y);
			return [px - ox - frame.x, py - oy - frame.y];
		},
	};
};

const areaCoverage =
	(surface: RasterSurface, area: Area): MakeAgain['coverage'] =>
	() => {
		const reach = areaReach(surface, area)();
		if (reach === undefined) return undefined;
		const [ox, oy] = surface.origin();
		const frame = shiftBox(surface.room(reach), -ox, -oy);
		const grid = frameGrid(surface, frame);
		const box = areaPixelBox(grid, area);
		const canvas = box === undefined ? undefined : areaMask(grid, area);
		return box === undefined || canvas === undefined ? undefined : { canvas, box, frame };
	};

/**
 * Whether the area on the active layer may be filled, for Fill… to ask
 * before its dialog opens: an area on a raster layer that is neither locked
 * nor hidden. A locked or a hidden layer says so, as the fill itself would.
 */
export const canFillArea = (context: ToolContext): boolean =>
	context.layer?.kind === 'raster' &&
	areaOf(context) !== undefined &&
	guardedLayer(context) !== undefined;

/**
 * The area filled on the active raster layer as `spec` says, by one command
 * (`regions.fill`). Whether this was the area's to do, which it is wherever
 * there is an area on a raster layer, though a locked or a hidden layer says
 * so and keeps its pixels; on a vector layer nothing is filled. The work,
 * which a content-aware fill makes long, is the document's to wait for
 * before a save.
 */
export const fillAreaWith = (context: ToolContext, spec: FillSpec): boolean => {
	if (context.layer?.kind !== 'raster') return false;
	const area = areaOf(context);
	if (area === undefined) return false;
	const surface = guardedSurface(context);
	if (surface === undefined) return true;
	const way: Way = {
		composite: compositeOf(spec.mode),
		opacity: opacityOf(spec.opacity),
		preserve: spec.preserveTransparency,
	};
	if (way.opacity === 0) return true;
	const work =
		spec.contents === 'contentAware'
			? counted(() =>
					makeAgainWith(
						context,
						surface,
						{
							label: 'regions.fill',
							words: FILL_WORDS,
							coverage: areaCoverage(surface, area),
						},
						way
					)
				)
			: surface.paint(
					'regions.fill',
					colorPainter(
						surface,
						area,
						cssOf(parseColor(inkFor(spec, context)) ?? BLACK),
						way
					),
					{ reach: areaReach(surface, area) }
				);
	context.document.pending(
		work.catch((error: unknown) => reportFailure(context, surface, error))
	);
	return true;
};

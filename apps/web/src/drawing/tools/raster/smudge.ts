import { cell } from '@skysa/storage';

import { type Box, unionBox } from '../../geometry.js';
import { pointOf } from '../../viewport/pointer.js';
import { softEdge, withBrushOutline } from '../common/brushOutline.js';
import type { ToolBehavior, ToolContext, ToolOptions } from '../types.js';
import { type Area, areaMask, areaOf, pixelsToScreen, reachesArea } from './area.js';
import { pixelsPerUnit } from './brushEngine.js';
import { claimScreen, clearScreen, guardedSurface, releaseScreen, reportFailure } from './guard.js';
import { dabStrength, type Point, smudgeDab, stampsAlong, stampSpacing } from './pixels.js';
import type { RasterSurface } from './surface.js';

type Mask = Readonly<{ on: HTMLCanvasElement; ctx: CanvasRenderingContext2D | undefined }>;

interface Stroke {
	readonly surface: RasterSurface;
	readonly area: Area | undefined;
	readonly mask: Mask | undefined;
	readonly from: Point;
	readonly last: Point;
	readonly carry: number;
	readonly queued: readonly Point[];
	readonly ready: boolean;
	readonly changed: boolean;
	readonly grew: boolean;
	readonly serial: number;
}

const MIN_RADIUS = 0.5;

const radiusOf = (surface: RasterSurface, options: ToolOptions): number =>
	Math.max(MIN_RADIUS, (options.size / 2) * pixelsPerUnit(surface));

const spacingOf = (surface: RasterSurface, options: ToolOptions): number => {
	const unit = pixelsPerUnit(surface);
	return unit > 0 ? stampSpacing(radiusOf(surface, options)) / unit : 0;
};

const maskFor = (surface: RasterSurface, area: Area | undefined): Mask | undefined =>
	area === undefined
		? undefined
		: { on: surface.canvas, ctx: areaMask(surface, area)?.getContext('2d') ?? undefined };

const maskNow = (stroke: Stroke): Mask | undefined =>
	stroke.mask?.on === stroke.surface.canvas ? stroke.mask : maskFor(stroke.surface, stroke.area);

type DabSettings = Readonly<{
	radius: number;
	hardness: number;
	strength: number;
	mask: CanvasRenderingContext2D | undefined;
}>;

const dabAt = (
	ctx: CanvasRenderingContext2D,
	surface: RasterSurface,
	from: Point,
	to: Point,
	settings: DabSettings
): Box | undefined => {
	const [fx, fy] = surface.toPixel(from.x, from.y);
	const [tx, ty] = surface.toPixel(to.x, to.y);
	const ox = Math.round(tx - fx);
	const oy = Math.round(ty - fy);
	if (ox === 0 && oy === 0) return undefined;
	const { width, height } = surface.canvas;
	const { radius } = settings;
	const left = Math.max(Math.floor(tx - radius), 0, ox);
	const top = Math.max(Math.floor(ty - radius), 0, oy);
	const right = Math.min(Math.ceil(tx + radius), width, width + ox);
	const bottom = Math.min(Math.ceil(ty + radius), height, height + oy);
	if (right <= left || bottom <= top) return undefined;
	const box = { x: left, y: top, width: right - left, height: bottom - top };
	const picked = ctx.getImageData(left - ox, top - oy, box.width, box.height).data;
	const under = ctx.getImageData(left, top, box.width, box.height);
	const coverage = settings.mask?.getImageData(left, top, box.width, box.height).data;
	const dab = {
		width: box.width,
		height: box.height,
		cx: tx - left,
		cy: ty - top,
		radius,
		hardness: settings.hardness,
		strength: settings.strength,
	};
	if (!smudgeDab(picked, under.data, dab, coverage)) return undefined;
	ctx.putImageData(under, left, top);
	return box;
};

type Painted = Readonly<{
	from: Point;
	changed: boolean;
	box: Box | undefined;
	mask: Mask | undefined;
	grew: boolean;
}>;

const dabsBox = (points: readonly Point[], radius: number): Box | undefined =>
	unionBox(
		points.map((p) => ({
			x: p.x - radius,
			y: p.y - radius,
			width: 2 * radius,
			height: 2 * radius,
		}))
	);

const paintDabs = (stroke: Stroke, options: ToolOptions): Painted => {
	const { surface } = stroke;
	const reach = options.size / 2;
	const before = surface.canvas;
	const around = dabsBox([stroke.from, ...stroke.queued], reach + 1);
	if (around !== undefined) surface.extend(around);
	const grew = stroke.grew || surface.canvas !== before;
	const mask = maskNow(stroke);
	const ctx = surface.canvas.getContext('2d');
	if (ctx === null) return { from: stroke.from, changed: false, box: undefined, mask, grew };
	const radius = radiusOf(surface, options);
	const settings: DabSettings = {
		radius,
		hardness: options.hardness,
		strength: dabStrength(options.strength, stampSpacing(radius), radius),
		mask: mask?.ctx,
	};
	return stroke.queued.reduce<Painted>(
		(painted, center) => {
			const near = reachesArea(stroke.area, {
				x: center.x - reach,
				y: center.y - reach,
				width: 2 * reach,
				height: 2 * reach,
			});
			const box = near
				? dabAt(ctx, stroke.surface, painted.from, center, settings)
				: undefined;
			return {
				...painted,
				from: center,
				changed: painted.changed || box !== undefined,
				box:
					box === undefined
						? painted.box
						: unionBox([...(painted.box ? [painted.box] : []), box]),
			};
		},
		{ from: stroke.from, changed: false, box: undefined, mask, grew }
	);
};

const mirror = (context: ToolContext, surface: RasterSurface, box: Box): void => {
	const ctx = context.screen.canvas.getContext('2d');
	if (ctx === null) return;
	const [a, b, c, d, e, f] = pixelsToScreen(surface.toPixel, context.screen.toScreen);
	ctx.save();
	ctx.setTransform(a, b, c, d, e, f);
	ctx.clearRect(box.x, box.y, box.width, box.height);
	ctx.drawImage(
		surface.canvas,
		box.x,
		box.y,
		box.width,
		box.height,
		box.x,
		box.y,
		box.width,
		box.height
	);
	ctx.restore();
};

export const smudgeBehavior = (): ToolBehavior => {
	const active = cell<Stroke | undefined>(undefined);

	const flush = (context: ToolContext): void => {
		const stroke = active.current;
		if (stroke === undefined || !stroke.ready || stroke.queued.length === 0) return;
		const painted = paintDabs(stroke, context.options);
		active.current = {
			...stroke,
			from: painted.from,
			queued: [],
			changed: stroke.changed || painted.changed,
			mask: painted.mask,
			grew: painted.grew,
		};
		if (painted.box !== undefined) mirror(context, stroke.surface, painted.box);
	};

	const advance = (context: ToolContext, stroke: Stroke, to: Point): Stroke => {
		const along = stampsAlong(
			stroke.last,
			to,
			spacingOf(stroke.surface, context.options),
			stroke.carry
		);
		return {
			...stroke,
			last: to,
			carry: along.carry,
			queued: [...stroke.queued, ...along.stamps],
		};
	};

	return withBrushOutline(
		{
			begin: (context, sample) => {
				const surface = guardedSurface(context);
				if (surface === undefined) return;
				const serial = claimScreen(context.screen, context.layer?.id);
				const area = areaOf(context);
				const start = pointOf(sample);
				context.screen.canvas.style.removeProperty('opacity');
				const decoded = surface.decoded();
				active.current = {
					surface,
					area,
					mask: decoded ? maskFor(surface, area) : undefined,
					from: start,
					last: start,
					carry: 0,
					queued: [],
					ready: decoded,
					changed: false,
					grew: false,
					serial,
				};
				if (decoded) return;
				void surface.ready.then(() => {
					const stroke = active.current;
					if (stroke?.serial !== serial) return;
					active.current = { ...stroke, ready: true, mask: maskFor(surface, area) };
					flush(context);
				});
			},
			move: (context, sample) => {
				const stroke = active.current;
				if (stroke === undefined) return;
				active.current = advance(context, stroke, pointOf(sample));
				flush(context);
			},
			end: (context, sample) => {
				const stroke = active.current;
				if (stroke === undefined) return;
				active.current = undefined;
				const last = advance(context, stroke, pointOf(sample));
				const { surface, serial } = last;
				const work = surface
					.paint('tools.smudge', () => {
						const painted = paintDabs(last, context.options);
						if (painted.box !== undefined) mirror(context, surface, painted.box);
						return last.changed || painted.changed;
					})
					.then(
						() => releaseScreen(context.screen, serial),
						(error: unknown) => {
							releaseScreen(context.screen, serial);
							reportFailure(context, surface, error);
						}
					);
				context.document.pending(work);
			},
			cancel: (context) => {
				const stroke = active.current;
				active.current = undefined;
				if (stroke === undefined) return;
				if (stroke.changed || stroke.grew) stroke.surface.discard();
				clearScreen(context.screen);
			},
		},
		softEdge
	);
};

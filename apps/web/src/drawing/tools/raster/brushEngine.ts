import { parseColor } from '../../../lib/color.js';
import { type Box, lengthScale, type Mat, transformBox } from '../../geometry.js';
import type { ScreenCanvas, ToolContext } from '../types.js';
import { affineOf, type Area, clipToArea, clipToInverse, takeOutline } from './area.js';
import { type Point, stampsAlong, stampSpacing } from './pixels.js';
import type { RasterSurface } from './surface.js';

/** A brush as a stroke holds it: the radius in user units, and the rest as the options say. */
export interface Brush {
	readonly radius: number;
	/** 0 soft to 1 hard. */
	readonly hardness: number;
	/** A CSS color. */
	readonly color: string;
	/** What the live mirror draws in: the color itself, or a neutral for an eraser. */
	readonly mirror: string;
}

const MIN_RADIUS = 0.5;

/**
 * How many of a surface's pixels one of the drawing's user units is across,
 * through the layer's `transform`, as one factor (`lengthScale`).
 */
export const pixelsPerUnit = (surface: Pick<RasterSurface, 'toPixel'>): number =>
	lengthScale(affineOf(surface.toPixel));

const transparentOf = (color: string): string => {
	const rgba = parseColor(color);
	return rgba === undefined ? 'rgba(0, 0, 0, 0)' : `rgba(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, 0)`;
};

const fillFor = (
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	radius: number,
	hardness: number,
	color: string
): string | CanvasGradient => {
	if (hardness >= 1) return color;
	const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
	gradient.addColorStop(0, color);
	gradient.addColorStop(Math.max(0, hardness), color);
	gradient.addColorStop(1, transparentOf(color));
	return gradient;
};

const shownRadius = (matrix: Mat, radius: number): number => {
	const scale = lengthScale(matrix);
	return scale > 0 ? Math.max(MIN_RADIUS / scale, radius) : radius;
};

const stamp = (
	ctx: CanvasRenderingContext2D,
	matrix: Mat,
	at: Point,
	radius: number,
	hardness: number,
	color: string
): void => {
	const r = shownRadius(matrix, radius);
	const [a, b, c, d, e, f] = matrix;
	ctx.globalAlpha = 1;
	ctx.setTransform(a, b, c, d, e, f);
	ctx.fillStyle = fillFor(ctx, at.x, at.y, r, hardness, color);
	ctx.beginPath();
	ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
	ctx.fill();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
};

/** Where a stroke's stamps go, and the map to the screen from the drawing's user units. */
export interface StrokeTargets {
	readonly surface: RasterSurface;
	readonly screen: ScreenCanvas;
	/** User units to the screen canvas's pixels, through the view. */
	readonly toScreen: Mat;
	/** The area the stroke paints inside, as it was when the stroke began; none for anywhere. */
	readonly area: Area | undefined;
	/** Whether what the stroke paints may land past the layer's pixels and grow them: not an eraser's. */
	readonly grows: boolean;
}

export const targetsOf = (
	context: ToolContext,
	surface: RasterSurface,
	area: Area | undefined,
	grows: boolean
): StrokeTargets => ({
	surface,
	screen: context.screen,
	toScreen: affineOf(context.screen.toScreen),
	area,
	grows,
});

const disksBox = (points: readonly Point[], radius: number): Box => {
	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);
	const x = Math.min(...xs) - radius;
	const y = Math.min(...ys) - radius;
	return {
		x,
		y,
		width: Math.max(...xs) + radius - x,
		height: Math.max(...ys) + radius - y,
	};
};

const strokeMatrix = (
	targets: StrokeTargets,
	points: readonly Point[],
	radius: number,
	before: Mat = affineOf(targets.surface.toStroke)
): Mat => {
	const { surface } = targets;
	if (!targets.grows || points.length === 0) return before;
	const canvas = surface.stroke;
	surface.extendStroke(disksBox(points, shownRadius(before, radius)));
	return surface.stroke === canvas ? before : affineOf(surface.toStroke);
};

const stampOn = (
	targets: StrokeTargets,
	toPixels: Mat,
	x: number,
	y: number,
	brush: Brush
): void => {
	const { surface, screen, toScreen, area } = targets;
	const at = { x, y };
	const pixelCtx = surface.stroke.getContext('2d');
	if (pixelCtx !== null) stamp(pixelCtx, toPixels, at, brush.radius, brush.hardness, brush.color);
	const screenCtx = screen.canvas.getContext('2d');
	if (screenCtx === null) return;
	const inverse = area?.inverted === true && area.shape !== undefined;
	screenCtx.save();
	if (area !== undefined && !area.inverted) clipToArea(screenCtx, area, screen.toScreen);
	if (inverse) {
		const r = shownRadius(toScreen, brush.radius);
		const disk = transformBox(toScreen, { x: x - r, y: y - r, width: 2 * r, height: 2 * r });
		const near = {
			x: disk.x - 1,
			y: disk.y - 1,
			width: disk.width + 2,
			height: disk.height + 2,
		};
		clipToInverse(screenCtx, area, screen.toScreen, near);
	}
	stamp(screenCtx, toScreen, at, brush.radius, brush.hardness, brush.mirror);
	if (inverse) takeOutline(screenCtx, area, screen.toScreen);
	screenCtx.restore();
};

/**
 * One stamp at a point in user units, on the stroke canvas and on the screen.
 * Alpha 1 on both: the stroke's opacity is applied once when it is committed,
 * so stamps that overlap do not darken, and the screen canvas carries the
 * same opacity as a style while the stroke is live.
 */
export const paintStamp = (targets: StrokeTargets, x: number, y: number, brush: Brush): void => {
	stampOn(targets, strokeMatrix(targets, [{ x, y }], brush.radius), x, y, brush);
};

/**
 * The stamps from the last sample to this one, spaced by the brush's radius
 * in the layer's pixels; `carry` is what `stampsAlong` carries between
 * segments, so the spacing stays even across every sample.
 */
export const paintSegment = (
	targets: StrokeTargets,
	from: Point,
	to: Point,
	brush: Brush,
	carry: number
): number => {
	const before = affineOf(targets.surface.toStroke);
	const unit = lengthScale(before);
	const spacing = unit > 0 ? stampSpacing(brush.radius * unit) / unit : 0;
	const along = stampsAlong(from, to, spacing, carry);
	const toPixels = strokeMatrix(targets, along.stamps, brush.radius, before);
	along.stamps.forEach((point) => stampOn(targets, toPixels, point.x, point.y, brush));
	return along.carry;
};

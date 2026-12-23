import { t } from '../../../i18n/t.js';
import { parseColor, type Rgba, toCss } from '../../../lib/color.js';
import { releaseCanvas } from '../../pictures/encode.js';
import type { ToolBehavior } from '../types.js';
import { inkOf } from '../vector/svg.js';
import { type Area, areaMask, areaOf } from './area.js';
import { guardedSurface, reportFailure } from './guard.js';
import { floodFill } from './pixels.js';
import { type RasterSurface, type Room, surfaceFor } from './surface.js';

const BLACK: Rgba = [0, 0, 0, 255];

const nothing = (): void => undefined;

const coverOf = (
	surface: RasterSurface,
	area: Area | undefined,
	room: Room
): ((index: number) => number) | undefined => {
	const { width, height } = surface.canvas;
	const mask = area === undefined ? undefined : areaMask(surface, area);
	const data = mask?.getContext('2d')?.getImageData(0, 0, width, height).data;
	if (mask !== undefined) releaseCanvas(mask);
	const covered =
		data === undefined ? undefined : (index: number) => (data[index * 4 + 3] ?? 0) / 255;
	if (room.everywhere) return covered;
	const holds = (index: number): boolean => room.holds(index % width, Math.floor(index / width));
	return covered === undefined
		? (index) => (holds(index) ? 1 : 0)
		: (index) => (holds(index) ? covered(index) : 0);
};

/**
 * The fill on a raster layer, as Photoshop's paint bucket: the drawing's
 * canvas outside the layer's pixels is transparent pixels of the layer, so a
 * press there, or on a transparent pixel joined to it, floods them across
 * the canvas, and the layer's pixels grow to hold what was filled
 * (`RasterSurface`). A press off the canvas and the pixels fills nothing.
 */
export const fill: ToolBehavior = {
	begin: (context, sample) => {
		const surface = guardedSurface(context);
		if (surface === undefined) return;
		const color = parseColor(inkOf(context.options, 'fill')) ?? BLACK;
		const { tolerance } = context.options;
		const area = areaOf(context);
		if (area !== undefined && area.bounds === undefined) return;
		const work = surface
			.paint(
				'tools.fill',
				(ctx, room) => {
					const [px, py] = surface.toPixel(sample.x, sample.y);
					const { width, height } = surface.canvas;
					const image = ctx.getImageData(0, 0, width, height);
					const changed = floodFill(
						image.data,
						image.width,
						image.height,
						px,
						py,
						color,
						tolerance,
						coverOf(surface, area, room)
					);
					if (changed > 0) ctx.putImageData(image, 0, 0);
					return changed > 0;
				},
				{ reach: () => surface.paintRoom() }
			)
			.catch((error: unknown) => reportFailure(context, surface, error));
		context.document.pending(work);
	},
	move: nothing,
	end: nothing,
	cancel: nothing,
};

export const eyedropper: ToolBehavior = {
	begin: (context, sample) => {
		if (context.layer === undefined) {
			context.notify(t('layers.noneActive'));
			return;
		}
		const surface = surfaceFor(context);
		if (surface === undefined) return;
		const which = sample.altKey ? 'stroke' : 'fill';
		surface.ready
			.then(() => {
				const ctx = surface.canvas.getContext('2d');
				if (ctx === null) return;
				const [x, y] = surface.toPixel(sample.x, sample.y);
				const px = Math.floor(x);
				const py = Math.floor(y);
				if (px < 0 || py < 0 || px >= surface.canvas.width || py >= surface.canvas.height) {
					return;
				}
				const { data } = ctx.getImageData(px, py, 1, 1);
				const rgba: Rgba = [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 0];
				if (rgba[3] === 0) return;
				context.setColor(which, toCss(rgba));
			})
			.catch(nothing);
	},
	move: nothing,
	end: nothing,
	cancel: nothing,
};

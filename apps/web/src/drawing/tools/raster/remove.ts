import { cell } from '@skysa/storage';

import { t } from '../../../i18n/t.js';
import {
	type Box,
	intersectBoxes,
	type Mat,
	multiply,
	sameBox,
	segmentBox,
	translate,
	unionBox,
} from '../../geometry.js';
import { releaseCanvas } from '../../pictures/encode.js';
import { pointOf } from '../../viewport/pointer.js';
import { withBrushOutline } from '../common/brushOutline.js';
import type { ToolBehavior, ToolContext, ToolOptions } from '../types.js';
import { affineOf, type Area, areaOf, reachesArea } from './area.js';
import {
	type Coverage,
	frameGrid,
	makeAgainUnder,
	type MakeAgainWords,
	makingAgain,
} from './areaFill.js';
import { shiftBox } from './grow.js';
import { claimScreen, clearScreen, guardedSurface, releaseScreen, reportFailure } from './guard.js';
import type { Point } from './pixels.js';
import {
	cropTo,
	footprintCanvas,
	keepToArea,
	pixelBoxOf,
	showSweep,
	sweep,
} from './removeFootprint.js';
import type { RasterSurface } from './surface.js';

const WORDS = {
	working: 'remove.working',
	stop: 'remove.stop',
	stopped: 'remove.stopped',
	changed: 'remove.changed',
	failed: 'remove.failed',
} as const satisfies MakeAgainWords;

const HIGHLIGHT = '#ff2d95';

const HIGHLIGHT_OPACITY = 0.5;

const FOOTPRINT = '#000000';

const MIN_SIZE = 1;

interface Stroke {
	readonly surface: RasterSurface;
	readonly area: Area | undefined;
	readonly footprint: HTMLCanvasElement;
	readonly frame: Box;
	readonly toFootprint: Mat;
	readonly radius: number;
	readonly last: Point;
	readonly box: Box;
	readonly reached: boolean;
	readonly serial: number;
}

const radiusOf = (options: ToolOptions): number =>
	(Number.isFinite(options.size) ? Math.max(MIN_SIZE, options.size) : MIN_SIZE) / 2;

const extend = (context: ToolContext, stroke: Stroke, to: Point): Stroke => {
	const { area, last, radius } = stroke;
	const ctx = stroke.footprint.getContext('2d');
	if (ctx !== null) sweep(ctx, stroke.toFootprint, last, to, radius, FOOTPRINT);
	showSweep(context.screen, area, last, to, radius, HIGHLIGHT);
	const swept = segmentBox(last, to, radius);
	return {
		...stroke,
		last: to,
		box: unionBox([stroke.box, swept]) ?? swept,
		reached: stroke.reached || reachesArea(area, swept),
	};
};

const finish = (context: ToolContext, stroke: Stroke): void => {
	const { footprint, serial, surface } = stroke;
	const done = (): void => {
		releaseCanvas(footprint);
		releaseScreen(context.screen, serial);
	};
	const box = stroke.reached ? pixelBoxOf(footprint, stroke.toFootprint, stroke.box) : undefined;
	if (box === undefined) {
		done();
		return;
	}
	const work = makeAgainUnder(context, surface, {
		label: 'remove.command',
		words: WORDS,
		coverage: () => coverageOf(surface, stroke, box),
	})
		.catch((error: unknown) => {
			reportFailure(context, surface, error);
		})
		.finally(done);
	context.document.pending(work);
};

const coverageOf = (surface: RasterSurface, stroke: Stroke, box: Box): Coverage | undefined => {
	const { area, footprint } = stroke;
	const [ox, oy] = surface.origin();
	const reach = shiftBox(box, stroke.frame.x + ox, stroke.frame.y + oy);
	const frame = shiftBox(surface.room(reach), -ox, -oy);
	const inFrame = shiftBox(box, stroke.frame.x - frame.x, stroke.frame.y - frame.y);
	const kept = intersectBoxes(inFrame, { x: 0, y: 0, width: frame.width, height: frame.height });
	if (kept === undefined) return undefined;
	const canvas = sameBox(frame, stroke.frame)
		? footprint
		: cropTo(footprint, shiftBox(frame, -stroke.frame.x, -stroke.frame.y));
	keepToArea(frameGrid(surface, frame), canvas, area);
	return { canvas, box: kept, frame };
};

/** The Remove tool's behavior on a raster layer, holding the stroke under way. */
export const removeBehavior = (): ToolBehavior => {
	const active = cell<Stroke | undefined>(undefined);

	return withBrushOutline({
		begin: (context, sample) => {
			const at = pointOf(sample);
			const radius = radiusOf(context.options);
			const surface = guardedSurface(context);
			if (surface === undefined) return;
			if (makingAgain()) {
				context.notify(t('remove.busy'));
				return;
			}
			const serial = claimScreen(context.screen, undefined);
			context.screen.canvas.style.setProperty('opacity', String(HIGHLIGHT_OPACITY));
			const room = surface.paintRoom();
			const [ox, oy] = surface.origin();
			const first: Stroke = {
				surface,
				area: areaOf(context),
				footprint: footprintCanvas(room),
				frame: shiftBox(room, -ox, -oy),
				toFootprint: multiply(translate(-room.x, -room.y), affineOf(surface.toPixel)),
				radius,
				last: at,
				box: segmentBox(at, at, radius),
				reached: false,
				serial,
			};
			active.current = extend(context, first, at);
		},
		move: (context, sample) => {
			const stroke = active.current;
			if (stroke === undefined) return;
			active.current = extend(context, stroke, pointOf(sample));
		},
		end: (context, sample) => {
			const stroke = active.current;
			active.current = undefined;
			if (stroke === undefined) return;
			finish(context, extend(context, stroke, pointOf(sample)));
		},
		cancel: (context) => {
			const stroke = active.current;
			active.current = undefined;
			if (stroke === undefined) return;
			releaseCanvas(stroke.footprint);
			clearScreen(context.screen);
		},
	});
};

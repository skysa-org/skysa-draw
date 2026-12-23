import { cell } from '@skysa/storage';

import {
	type Box,
	distance,
	followsPressure,
	pressureWidth,
	segmentBox,
	unionBox,
} from '../../geometry.js';
import { softEdge, withBrushOutline } from '../common/brushOutline.js';
import type { PointerSample, ToolBehavior, ToolContext, ToolOptions } from '../types.js';
import { inkOf } from '../vector/svg.js';
import { type Area, areaOf, reachesArea } from './area.js';
import { type Brush, paintSegment, paintStamp, targetsOf } from './brushEngine.js';
import { claimScreen, clearScreen, guardedSurface, releaseScreen, reportFailure } from './guard.js';
import type { Point } from './pixels.js';
import { clearCanvas, type CompositeMode, type RasterSurface } from './surface.js';

type BrushKind = 'brush' | 'pencil' | 'eraser';

interface Stroke {
	readonly surface: RasterSurface;
	readonly last: Point;
	readonly carry: number;
	readonly serial: number;
	readonly area: Area | undefined;
	readonly reached: boolean;
	readonly box: Box;
	readonly grows: boolean;
}

const ERASER_MIRROR = 'rgba(128, 128, 128, 0.5)';

const BLACK = '#000000';

const SLACK_PX = 24;

const brushOf = (kind: BrushKind, options: ToolOptions, sample: PointerSample): Brush => {
	const width =
		kind === 'brush'
			? pressureWidth(
					options.size,
					sample.pressure,
					followsPressure(options.pressure, sample.pointerType)
				)
			: options.size;
	const color = kind === 'eraser' ? BLACK : inkOf(options, kind === 'pencil' ? 'stroke' : 'fill');
	return {
		radius: width / 2,
		hardness: kind === 'pencil' ? 1 : options.hardness,
		color,
		mirror: kind === 'eraser' ? ERASER_MIRROR : color,
	};
};

const opacityOf = (kind: BrushKind, options: ToolOptions): number =>
	kind === 'eraser' ? 1 : options.opacity;

const slackOf = (kind: BrushKind, context: ToolContext): number => {
	const { scale } = context.viewport;
	if (kind === 'eraser' || !(scale > 0)) return 0;
	return (context.options.smoothing * SLACK_PX) / scale;
};

const pulled = (from: Point, to: PointerSample, slack: number): Point => {
	const gap = distance(from, to);
	if (gap <= slack) return from;
	const along = (gap - slack) / gap;
	return { x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along };
};

const carriedTo = (stroke: Stroke, to: Point, brush: Brush): Stroke => {
	const segment = segmentBox(stroke.last, to, brush.radius);
	return {
		...stroke,
		last: { x: to.x, y: to.y },
		box: unionBox([stroke.box, segment]) ?? segment,
		reached: stroke.reached || reachesArea(stroke.area, segment),
	};
};

export const brushBehavior = (kind: BrushKind): ToolBehavior => {
	const active = cell<Stroke | undefined>(undefined);
	const label = `tools.${kind}`;
	const mode: CompositeMode = kind === 'eraser' ? 'destination-out' : 'source-over';

	const finish = (context: ToolContext, stroke: Stroke): void => {
		const clear = (): void => releaseScreen(context.screen, stroke.serial);
		if (!stroke.reached) {
			clearCanvas(stroke.surface.stroke);
			clear();
			return;
		}
		const work = stroke.surface
			.commit(label, mode, opacityOf(kind, context.options), stroke.area, stroke.box)
			.then(clear, (error: unknown) => {
				clear();
				reportFailure(context, stroke.surface, error);
			});
		context.document.pending(work);
	};

	return withBrushOutline(
		{
			begin: (context, sample) => {
				const surface = guardedSurface(context);
				if (surface === undefined) return;
				const serial = claimScreen(context.screen, context.layer?.id);
				const area = areaOf(context);
				const brush = brushOf(kind, context.options, sample);
				context.screen.canvas.style.setProperty(
					'opacity',
					String(opacityOf(kind, context.options))
				);
				const grows = kind !== 'eraser';
				paintStamp(targetsOf(context, surface, area, grows), sample.x, sample.y, brush);
				const last = { x: sample.x, y: sample.y };
				const box = segmentBox(last, last, brush.radius);
				active.current = {
					surface,
					last,
					carry: 0,
					serial,
					area,
					reached: reachesArea(area, box),
					box,
					grows,
				};
			},
			move: (context, sample) => {
				const stroke = active.current;
				if (stroke === undefined) return;
				const to = pulled(stroke.last, sample, slackOf(kind, context));
				const brush = brushOf(kind, context.options, sample);
				const carry = paintSegment(
					targetsOf(context, stroke.surface, stroke.area, stroke.grows),
					stroke.last,
					to,
					brush,
					stroke.carry
				);
				active.current = { ...carriedTo(stroke, to, brush), carry };
			},
			end: (context, sample) => {
				const stroke = active.current;
				if (stroke === undefined) return;
				active.current = undefined;
				const brush = brushOf(kind, context.options, sample);
				paintSegment(
					targetsOf(context, stroke.surface, stroke.area, stroke.grows),
					stroke.last,
					sample,
					brush,
					stroke.carry
				);
				finish(context, carriedTo(stroke, sample, brush));
			},
			cancel: (context) => {
				const stroke = active.current;
				active.current = undefined;
				if (stroke === undefined) return;
				clearCanvas(stroke.surface.stroke);
				clearScreen(context.screen);
			},
		},
		kind === 'pencil' ? undefined : softEdge
	);
};

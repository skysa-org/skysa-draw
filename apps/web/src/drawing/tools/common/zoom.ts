import type { PointerSample, ToolBehavior, ToolContext } from '../types.js';
import { type ScreenPoint, screenPoint } from './screenPoint.js';

/** What a click multiplies the scale by, in; Alt divides by it. */
export const ZOOM_CLICK = 1.5;
/** A drag of this many screen pixels multiplies the scale by e. */
export const ZOOM_DRAG_PX = 200;
const CLICK_SLOP = 4;

type ZoomStroke = Readonly<{
	anchor: PointerSample;
	start: ScreenPoint;
	scale: number;
	dragged: boolean;
}>;

const strokes = new WeakMap<ToolContext, ZoomStroke>();

export const zoomBehavior: ToolBehavior = {
	begin: (context, sample) => {
		strokes.set(context, {
			anchor: sample,
			start: screenPoint(context, sample),
			scale: context.viewport.scale,
			dragged: false,
		});
	},
	move: (context, sample) => {
		const stroke = strokes.get(context);
		if (stroke === undefined) return;
		const { scale } = context.viewport;
		const now = screenPoint(context, sample);
		const dx = now.x - stroke.start.x;
		const dy = now.y - stroke.start.y;
		const dragged = stroke.dragged || Math.hypot(dx, dy) >= CLICK_SLOP;
		if (!dragged) return;
		strokes.set(context, { ...stroke, dragged });
		const target = stroke.scale * Math.exp(dx / ZOOM_DRAG_PX);
		context.viewport.zoomBy(target / scale, stroke.anchor.x, stroke.anchor.y);
	},
	end: (context, sample) => {
		const stroke = strokes.get(context);
		strokes.delete(context);
		if (stroke === undefined || stroke.dragged) return;
		context.viewport.zoomBy(sample.altKey ? 1 / ZOOM_CLICK : ZOOM_CLICK, sample.x, sample.y);
	},
	cancel: (context) => {
		strokes.delete(context);
	},
};

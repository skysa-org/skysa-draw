import type { PointerSample, ToolBehavior, ToolContext } from '../types.js';
import { type ScreenPoint, screenPoint } from './screenPoint.js';

/**
 * The zoom tool (docs/decisions/0004-the-interface.md): a click zooms in about
 * the point, with Alt out; a drag zooms continuously, by how far the pointer
 * went to the right or the left of where it began, about where it began. The
 * begin point stays under its screen point throughout, since every zoom is
 * about it, unless the view, held to the canvas (`viewport/heldView.ts`),
 * moved it; so the drag is measured from where it began on the screen, and the
 * zoom depends on how far the pointer travelled and on nothing the zoom moved,
 * which would feed on itself.
 */

/** What a click multiplies the scale by, in; Alt divides by it. */
export const ZOOM_CLICK = 1.5;
/** A drag of this many screen pixels multiplies the scale by e. */
export const ZOOM_DRAG_PX = 200;
/** A pointer that never got this far, in screen pixels, clicked rather than dragged. */
const CLICK_SLOP = 4;

type ZoomStroke = Readonly<{
	anchor: PointerSample;
	/** Where the drag began on the screen. */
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

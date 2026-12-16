import type { PointerSample, ToolBehavior, ToolContext } from '../types.js';
import { type ScreenPoint, screenPoint } from './screenPoint.js';

/**
 * The hand (docs/decisions/0004-the-interface.md): the drawing follows the
 * pointer, on any kind of layer and on none. Each move pans by how far the
 * pointer went on the screen since the last one, as the wheel and two fingers
 * do, not toward putting the point pressed back under it: so where the view
 * is held at the canvas's limit (`viewport/heldView.ts`), turning back moves
 * the drawing at once, rather than once the pointer has come back as far as
 * it went past. The last screen point is kept by the context, which is one
 * object for one stroke, begin to end.
 */
const lasts = new WeakMap<ToolContext, ScreenPoint>();

const panTo = (context: ToolContext, sample: PointerSample) => {
	const last = lasts.get(context);
	if (last === undefined) return;
	const now = screenPoint(context, sample);
	const { scale } = context.viewport;
	context.viewport.panBy((now.x - last.x) / scale, (now.y - last.y) / scale);
	lasts.set(context, now);
};

export const handBehavior: ToolBehavior = {
	begin: (context, sample) => {
		lasts.set(context, screenPoint(context, sample));
	},
	move: panTo,
	end: (context) => {
		lasts.delete(context);
	},
	cancel: (context) => {
		lasts.delete(context);
	},
};

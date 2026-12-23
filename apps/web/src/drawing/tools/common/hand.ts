import type { PointerSample, ToolBehavior, ToolContext } from '../types.js';
import { type ScreenPoint, screenPoint } from './screenPoint.js';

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

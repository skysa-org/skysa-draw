import type { ToolContext } from '../types.js';

/**
 * The screen's pixels per user unit, or 1 where the view has not said: for a
 * tool that sizes a mark or a tolerance in screen pixels.
 */
export const viewScale = (context: ToolContext): number => {
	const { scale } = context.viewport;
	return Number.isFinite(scale) && scale > 0 ? scale : 1;
};

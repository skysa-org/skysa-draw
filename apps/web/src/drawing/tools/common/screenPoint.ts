import type { PointerSample, ToolContext } from '../types.js';

/** A screen point, in CSS pixels from the viewport's corner. */
export type ScreenPoint = Readonly<{ x: number; y: number }>;

/**
 * Where a sample is on the screen, in CSS pixels, through the view as it is
 * now, which is the view the sample was read through. The hand and the zoom
 * go by how far the pointer travelled on the screen, never by where a user
 * point has got to, since the view held to the canvas (`viewport/heldView.ts`)
 * may not have put that point where they asked.
 */
export const screenPoint = (context: ToolContext, sample: PointerSample): ScreenPoint => {
	const [x, y] = context.screen.toScreen(sample.x, sample.y);
	const ratio = context.screen.pixelRatio;
	return { x: x / ratio, y: y / ratio };
};

import type { Box } from '../../geometry.js';

/**
 * A box as the whole pixels of a canvas it covers (`area.ts`, `redEye.ts`,
 * `redEyeFix.ts`, `removeFootprint.ts`): its left and top edges floored, its
 * right and bottom ceiled, kept inside the canvas; none where nothing of it
 * is left. Pure, with no canvas in it, so the red eye's correction can use it
 * in Node.
 */

/** A grid of pixels and the map to it from user units: all a box needs of a surface. */
type PixelMap = Readonly<{
	canvas: Readonly<{ width: number; height: number }>;
	toPixel: (x: number, y: number) => readonly [number, number];
}>;

/** The whole pixels between the edges, inside a canvas of `width` by `height`; none where none are. */
const wholePixelsBetween = (
	edges: Readonly<{ left: number; top: number; right: number; bottom: number }>,
	width: number,
	height: number
): Box | undefined => {
	const left = Math.max(0, Math.floor(edges.left));
	const top = Math.max(0, Math.floor(edges.top));
	const right = Math.min(width, Math.ceil(edges.right));
	const bottom = Math.min(height, Math.ceil(edges.bottom));
	if (!(right > left && bottom > top)) return undefined;
	return { x: left, y: top, width: right - left, height: bottom - top };
};

/** A box already in a canvas's pixels, as whole pixels inside a canvas of `width` by `height`. */
export const wholePixelsWithin = (box: Box, width: number, height: number): Box | undefined =>
	wholePixelsBetween(
		{ left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height },
		width,
		height
	);

/**
 * A box in user units as the whole pixels of the surface it covers, through
 * the surface's map, a layer's `transform` included: the box around its four
 * corners there, kept inside the pixels.
 */
export const surfacePixelBox = (surface: PixelMap, box: Box): Box | undefined => {
	const corners = [
		surface.toPixel(box.x, box.y),
		surface.toPixel(box.x + box.width, box.y),
		surface.toPixel(box.x + box.width, box.y + box.height),
		surface.toPixel(box.x, box.y + box.height),
	];
	const xs = corners.map(([x]) => x);
	const ys = corners.map(([, y]) => y);
	return wholePixelsBetween(
		{
			left: Math.min(...xs),
			top: Math.min(...ys),
			right: Math.max(...xs),
			bottom: Math.max(...ys),
		},
		surface.canvas.width,
		surface.canvas.height
	);
};

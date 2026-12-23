import type { Box } from '../../geometry.js';

type PixelMap = Readonly<{
	canvas: Readonly<{ width: number; height: number }>;
	toPixel: (x: number, y: number) => readonly [number, number];
}>;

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

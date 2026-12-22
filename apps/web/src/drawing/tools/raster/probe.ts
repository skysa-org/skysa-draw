import { SVG_NAMESPACE } from '@skysa/draw-core';

import type { EditorDocument } from '../../document/model.js';
import { type PixelGrid, pixelGrid } from './pixels.js';
import { toLocal } from './space.js';
import { boundsFor, cachedSurface, imageOf, type RasterSurface } from './surface.js';

const isPicture = (element: Element): element is SVGImageElement =>
	element.namespaceURI === SVG_NAMESPACE && element.localName === 'image';

const alphaOf = (data: Uint8ClampedArray): number => (data[3] ?? 0) / 255;

const alphaOnSurface = (surface: RasterSurface, x: number, y: number): number | undefined => {
	const [px, py] = surface.toPixel(x, y).map(Math.floor);
	const { canvas } = surface;
	if (px === undefined || py === undefined) return undefined;
	if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return 0;
	try {
		return alphaOf(
			canvas.getContext('2d')?.getImageData(px, py, 1, 1).data ?? new Uint8ClampedArray()
		);
	} catch {
		return undefined;
	}
};

/**
 * Whether the browser has `image`'s pixels to draw: until it has, a canvas
 * draws nothing of it, and says so only by making no pattern of it.
 * https://html.spec.whatwg.org/multipage/canvas.html#check-the-usability-of-the-image-argument
 */
export const isDecoded = (ctx: CanvasRenderingContext2D, image: SVGImageElement): boolean => {
	try {
		return ctx.createPattern(image, 'no-repeat') !== null;
	} catch {
		return false;
	}
};

const alphaOfPicture = (
	image: SVGImageElement,
	grid: PixelGrid,
	px: number,
	py: number
): number | undefined => {
	const canvas = document.createElement('canvas');
	canvas.width = 1;
	canvas.height = 1;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (ctx === null) return undefined;
	if (!isDecoded(ctx, image)) return undefined;
	try {
		ctx.drawImage(image, -px, -py, grid.width, grid.height);
		return alphaOf(ctx.getImageData(0, 0, 1, 1).data);
	} catch {
		return undefined;
	}
};

/**
 * How opaque the raster layer `layerId` is at `x`, `y` in the root's user
 * units, 0 to 1, by its own pixels, before its opacity: 0 outside its
 * picture, and on a layer with none yet; 1 inside the picture where its
 * pixels cannot be read, so a layer is found by its box rather than not at
 * all.
 */
export const coverageAt = (
	editor: EditorDocument,
	layerId: string,
	x: number,
	y: number
): number => {
	const surface = cachedSurface(editor, layerId);
	if (surface?.readable() === true) return alphaOnSurface(surface, x, y) ?? 1;
	const layer = editor.layer(layerId);
	const image = layer === undefined ? undefined : imageOf(layer);
	if (layer === undefined || image === undefined || !isPicture(image)) return 0;
	const [lx, ly] = toLocal(layer, editor.root, x, y);
	const bounds = boundsFor(editor, image);
	const grid = pixelGrid(bounds);
	const px = Math.floor((lx - bounds.x) * grid.ppu);
	const py = Math.floor((ly - bounds.y) * grid.ppu);
	if (px < 0 || py < 0 || px >= grid.width || py >= grid.height) return 0;
	return alphaOfPicture(image, grid, px, py) ?? 1;
};

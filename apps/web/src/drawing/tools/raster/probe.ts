import { SVG_NAMESPACE } from '@skysa/draw-core';

import type { EditorDocument } from '../../document/model.js';
import type { Box } from '../../geometry.js';
import { type PixelGrid, pixelGrid, type Rgba } from './pixels.js';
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

const pixelOfPicture = (
	image: SVGImageElement,
	grid: PixelGrid,
	px: number,
	py: number
): Rgba | undefined => {
	const canvas = document.createElement('canvas');
	canvas.width = 1;
	canvas.height = 1;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (ctx === null) return undefined;
	try {
		ctx.drawImage(image, -px, -py, grid.width, grid.height);
		const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
		return [r, g, b, a];
	} catch {
		return undefined;
	}
};

const CLEAR: Rgba = [0, 0, 0, 0];

/**
 * The color of `image`, stretched over `bounds`, at `x`, `y` in its own user
 * units: clear outside them, none where its pixels cannot be read.
 */
export const colorOfPicture = (
	image: SVGImageElement,
	bounds: Box,
	x: number,
	y: number
): Rgba | undefined => {
	const grid = pixelGrid(bounds);
	const px = Math.floor((x - bounds.x) * grid.ppu);
	const py = Math.floor((y - bounds.y) * grid.ppu);
	if (px < 0 || py < 0 || px >= grid.width || py >= grid.height) return CLEAR;
	return pixelOfPicture(image, grid, px, py);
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
	const color = colorOfPicture(image, boundsFor(editor, image), lx, ly);
	return color === undefined ? 1 : color[3] / 255;
};

import { type ImportConverter, ImportRefused } from '../formats.js';
import type { ImportedImage, ImportedLayer } from '../layers.js';
import { dataUrlOf, rasterPictureOf } from '../picture.js';

/**
 * A PNG, JPEG, GIF or WebP opened as a drawing of its size: one raster layer
 * holding the picture, its bytes kept as they came, as a picture placed in a
 * drawing keeps them (`drawing/export/place.ts`), until a pixel of it changes.
 * The layer is named after the file, as a placed picture's is. A GIF or WebP
 * that moves shows its first frame once a pixel of it is painted.
 */
export const convertPicture: ImportConverter = (input) => {
	const picture = rasterPictureOf(input.bytes);
	if (picture === undefined) return Promise.reject(new ImportRefused('unreadable'));
	const { width, height } = picture.size;
	const image: ImportedImage = {
		href: dataUrlOf(input.bytes, picture.type),
		x: 0,
		y: 0,
		width,
		height,
	};
	const layer: ImportedLayer = {
		kind: 'raster',
		...(input.stem === undefined ? {} : { name: input.stem }),
		image,
	};
	return Promise.resolve({ size: picture.size, layers: [layer] });
};

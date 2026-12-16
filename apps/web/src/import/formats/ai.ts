import { AnnotationMode, ImageKind, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
// pdf.js's worker as a chunk of the app's own, served from its origin
// (`worker-src 'self'`) and cached with the rest of it for use offline.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.mjs?worker&url';

import { onCanvas } from '../../drawing/document/canvasPixels.js';
import { canvasToPng } from '../../drawing/pictures/encode.js';
import type { ImportConverter } from '../formats.js';
import { type PdfImage, type PdfPlatform, readIllustrator } from '../pdf/read.js';

/**
 * An Illustrator file opened as a drawing (§7, "Import"): `readIllustrator`
 * over pdf.js, with the browser's canvas to encode its pictures and stencils
 * and paint the text it cannot write as outlines. The legacy build of pdf.js, which runs in the browsers a phone has
 * rather than only the newest, and which, like the modern one, evaluates no
 * code at run time, as the page's policy requires (`script-src 'self'`).
 */

/** pdf.js's pixels as RGBA: one bit a pixel, rows whole bytes, set is white; three bytes; or four. */
const rgbaOf = (
	image: PdfImage,
	data: Uint8Array | Uint8ClampedArray
): Uint8ClampedArray<ArrayBuffer> => {
	const { width, height } = image;
	if (image.kind === ImageKind.RGBA_32BPP) return new Uint8ClampedArray(data);
	if (image.kind === ImageKind.RGB_24BPP) {
		return Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) =>
			at % 4 === 3 ? 255 : (data[(at >> 2) * 3 + (at % 4)] ?? 0)
		);
	}
	const rowBytes = Math.ceil(width / 8);
	return Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => {
		if (at % 4 === 3) return 255;
		const pixel = at >> 2;
		const [x, y] = [pixel % width, Math.floor(pixel / width)];
		const byte = data[y * rowBytes + (x >> 3)] ?? 0;
		return byte & (0x80 >> (x & 7)) ? 255 : 0;
	});
};

/** A stencil's pixels as RGBA: one bit a pixel, rows whole bytes, clear where it paints; white there, and clear elsewhere. */
const stencilRgba = (
	image: PdfImage,
	data: Uint8Array | Uint8ClampedArray
): Uint8ClampedArray<ArrayBuffer> => {
	const { width, height } = image;
	const rowBytes = Math.ceil(width / 8);
	return Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => {
		const pixel = at >> 2;
		const [x, y] = [pixel % width, Math.floor(pixel / width)];
		const byte = data[y * rowBytes + (x >> 3)] ?? 0xff;
		return byte & (0x80 >> (x & 7)) ? 0 : 255;
	});
};

/** A canvas of `width` × `height` pixels as a PNG, once `draw` has drawn on it. */
const pngOf = (
	width: number,
	height: number,
	draw: (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) => Promise<unknown>
): Promise<string> =>
	onCanvas(
		{ width: Math.max(1, Math.ceil(width)), height: Math.max(1, Math.ceil(height)) },
		async (canvas, ctx) => {
			await draw(canvas, ctx);
			return canvasToPng(canvas);
		}
	);

/** A stencil's bitmap, opaque where it paints, made white there and drawn. */
const whitened = (ctx: CanvasRenderingContext2D, bitmap: ImageBitmap): Promise<void> => {
	const { width, height } = bitmap;
	ctx.drawImage(bitmap, 0, 0);
	const { data } = ctx.getImageData(0, 0, width, height);
	const white = Uint8ClampedArray.from(data, (value, at) => (at % 4 === 3 ? value : 255));
	ctx.putImageData(new ImageData(white, width, height), 0, 0);
	return Promise.resolve();
};

const encodeImage = (image: PdfImage): Promise<string | undefined> => {
	const { bitmap, data, width, height, stencil } = image;
	if (bitmap !== undefined) {
		return pngOf(width, height, (_, ctx) =>
			stencil === true ? whitened(ctx, bitmap) : Promise.resolve(ctx.drawImage(bitmap, 0, 0))
		);
	}
	const pixels =
		data === undefined
			? undefined
			: stencil === true
				? stencilRgba(image, data)
				: rgbaOf(image, data);
	if (pixels === undefined || width < 1 || pixels.length !== width * height * 4) {
		return Promise.resolve(undefined);
	}
	return pngOf(width, height, (_, ctx) =>
		Promise.resolve(ctx.putImageData(new ImageData(pixels, width, height), 0, 0))
	);
};

const BROWSER: PdfPlatform = {
	worker: () => {
		const port = new Worker(workerUrl, { type: 'module' });
		const worker = PDFWorker.create({ port });
		return {
			worker,
			end: () => {
				worker.destroy();
				port.terminate();
			},
		};
	},
	encodeImage,
	paintPage: (page, { scale, filter, optionalContent }) => {
		const viewport = page.getViewport({ scale });
		return pngOf(
			viewport.width,
			viewport.height,
			(canvas) =>
				page.render({
					canvas,
					viewport,
					background: 'rgba(0, 0, 0, 0)',
					annotationMode: AnnotationMode.DISABLE,
					optionalContentConfigPromise: Promise.resolve(optionalContent),
					operationsFilter: filter,
				}).promise
		);
	},
};

export const convertIllustrator: ImportConverter = (input) => readIllustrator(input, BROWSER);

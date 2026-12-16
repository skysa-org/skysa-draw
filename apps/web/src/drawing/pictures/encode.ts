/**
 * Pictures on the page's thread: decoded from an `href` through an `<img>`,
 * and a canvas encoded back to a blob or a PNG `data:` URL. One module for
 * the export (`../export/render.ts`), the raster surface
 * (`../tools/raster/surface.ts`) and every other place that turns pixels into
 * a picture or a picture into pixels, so they encode the same way.
 */

/**
 * The picture decoded, ready to draw. `src` is set as an attribute, and the
 * element never enters the page: it is decoded, drawn and dropped. A picture
 * the browser cannot decode rejects.
 */
export const decodePicture = async (href: string): Promise<HTMLImageElement> => {
	const img = document.createElement('img');
	img.setAttribute('src', href);
	await img.decode();
	return img;
};

/**
 * The canvas encoded as `type`, at `quality` for a lossy one; `null` where the
 * browser has no `toBlob`, gave nothing, or would not read the canvas back (a
 * canvas something from another origin was drawn on).
 */
export const blobOf = (
	canvas: HTMLCanvasElement,
	type: string,
	quality?: number
): Promise<Blob | null> =>
	new Promise((resolve) => {
		try {
			canvas.toBlob(resolve, type, quality);
		} catch {
			resolve(null);
		}
	});

const dataUrlOf = (blob: Blob): Promise<string> =>
	new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.addEventListener(
			'load',
			() => {
				if (typeof reader.result === 'string') resolve(reader.result);
				else reject(new Error('the encoded picture could not be read back'));
			},
			{ once: true }
		);
		reader.addEventListener(
			'error',
			() => reject(new Error('the encoded picture could not be read back')),
			{ once: true }
		);
		reader.readAsDataURL(blob);
	});

/**
 * The canvas as a `data:image/png;base64,…` URL on this thread: through
 * `toBlob` and a `FileReader`, which do not hold the main thread for the
 * encoding, and through `toDataURL`, which does, where `toBlob` is not there
 * or gave nothing. Rejects for a canvas that cannot be read back.
 */
export const canvasToPng = async (canvas: HTMLCanvasElement): Promise<string> => {
	const blob = await blobOf(canvas, 'image/png');
	return blob === null ? canvas.toDataURL('image/png') : dataUrlOf(blob);
};

/**
 * A canvas's pixels let go of now, rather than when it is collected: Safari
 * counts every canvas still held against one limit for the page.
 */
export const releaseCanvas = (canvas: HTMLCanvasElement): void => {
	canvas.width = 0;
	canvas.height = 0;
};

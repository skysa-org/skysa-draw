import { sleep } from '@skysa/client';

import type { InpaintReply, InpaintRequest } from './engine.js';
import type { Pixels } from './level.js';

export type { Pixels } from './level.js';

const aborted = (): DOMException => new DOMException('The fill was aborted.', 'AbortError');

const onThisThread = (
	image: Pixels,
	mask: Uint8Array,
	signal: AbortSignal | undefined
): Promise<Uint8ClampedArray> =>
	import('./engine.js').then(({ inpaintPixels }) =>
		inpaintPixels(image, mask, () =>
			sleep(0).then(() => (signal?.aborted === true ? Promise.reject(aborted()) : undefined))
		)
	);

const startWorker = (): Worker | undefined => {
	try {
		return new Worker(new URL('./inpaint.worker.ts', import.meta.url), { type: 'module' });
	} catch {
		return undefined;
	}
};

const inWorker = (
	worker: Worker,
	image: Pixels,
	mask: Uint8Array,
	signal: AbortSignal | undefined
): Promise<Uint8ClampedArray> =>
	new Promise((resolve, reject) => {
		const stop = (): void => {
			worker.terminate();
			signal?.removeEventListener('abort', onAbort);
		};
		const onAbort = (): void => {
			stop();
			reject(aborted());
		};
		signal?.addEventListener('abort', onAbort, { once: true });
		worker.addEventListener('message', (event: MessageEvent<InpaintReply>) => {
			stop();
			const reply = event.data;
			if ('error' in reply) reject(new Error(reply.error));
			else resolve(new Uint8ClampedArray(reply.data));
		});
		worker.addEventListener('error', (event) => {
			stop();
			reject(new Error(event.message));
		});
		worker.addEventListener('messageerror', () => {
			stop();
			reject(new Error('The fill could not be read back from its worker.'));
		});
		const data = new Uint8ClampedArray(image.data);
		const holes = new Uint8Array(mask);
		const request: InpaintRequest = {
			width: image.width,
			height: image.height,
			data: data.buffer,
			mask: holes.buffer,
		};
		worker.postMessage(request, [data.buffer, holes.buffer]);
	});

/**
 * The picture `image` with the pixels under `mask` (one byte a pixel, row by
 * row, the image's size: 0 kept, anything else made again) filled from the
 * rest of it. Settles on a new array of the whole picture's pixels, `image`
 * untouched; rejects with a `DOMException` named `AbortError` when `signal`
 * aborts. A mask that keeps nothing has nothing to fill from, and settles on
 * the picture as it was.
 *
 * Alpha is a channel like the others, so a hole on transparent pixels fills
 * transparent. The same picture and mask give the same bytes every time.
 * Rejects with a `RangeError` where the mask or the pixels are not the
 * picture's size.
 */
export const inpaint = (
	image: Pixels,
	mask: Uint8Array,
	signal?: AbortSignal
): Promise<Uint8ClampedArray> => {
	if (signal?.aborted === true) return Promise.reject(aborted());
	const count = image.width * image.height;
	if (mask.length !== count || image.data.length !== count * 4) {
		return Promise.reject(
			new RangeError('The mask and the pixels must be the picture’s size.')
		);
	}
	if (!mask.includes(0) || !mask.some((value) => value !== 0)) {
		return Promise.resolve(new Uint8ClampedArray(image.data));
	}
	const worker = typeof Worker === 'undefined' ? undefined : startWorker();
	return worker === undefined
		? onThisThread(image, mask, signal)
		: inWorker(worker, image, mask, signal);
};

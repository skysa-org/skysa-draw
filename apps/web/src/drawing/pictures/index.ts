import { setTimer } from '@skysa/client';
import { type Cell, cell } from '@skysa/storage';

import type { Cancel } from '../../lib/timers.js';
import { releaseCanvas } from './encode.js';
import {
	decodesInWorker,
	type PictureHello,
	type PictureReply,
	type PictureRequest,
} from './protocol.js';

type EncodeHere = (canvas: HTMLCanvasElement) => Promise<string>;

type PictureWork = Readonly<{
	shrink: (href: string, most: number) => Promise<string> | undefined;
	encode: (canvas: HTMLCanvasElement, here: EncodeHere) => Promise<string> | undefined;
}>;

/**
 * How long a request waits for its reply before the worker is taken to be
 * stuck: a floor for any request, which covers a worker's start, and more
 * for the size of the work. Measured in Chromium on a laptop, the worker
 * encodes a photo of 8.3 megapixels in 140 ms and 12 megapixels of noise,
 * which compresses worst, in 290 ms, some 17 and 24 ms a megapixel, and
 * makes the stand-in of a picture whose `href` is 15 MB in 70 ms. A second
 * a megapixel, or a megabyte, is forty times the slowest of those: a device
 * ten times slower still has four times the room, and a layer of 4000 by
 * 3000 is given 22 seconds.
 */
export const PATIENCE = {
	floorMs: 10_000,
	msPerMegapixel: 1_000,
	msPerMegabyte: 1_000,
} as const;

/** How long an encoding of `pixels` pixels is waited for. */
export const encodePatience = (pixels: number): number =>
	PATIENCE.floorMs + (PATIENCE.msPerMegapixel * pixels) / 1_000_000;

/** How long a stand-in of a picture whose `href` is `length` characters is waited for. */
export const shrinkPatience = (length: number): number =>
	PATIENCE.floorMs + (PATIENCE.msPerMegabyte * length) / 1_000_000;

type Waiter = Readonly<{
	answer: (reply: PictureReply) => void;
	cancel: Cancel;
}>;

type Connection = Readonly<{
	worker: Worker;
	ready: Promise<void>;
	listening: Cell<boolean>;
	waiting: Map<number, Waiter>;
}>;

const workable = (): boolean =>
	typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function';

const snapshotOf = (canvas: HTMLCanvasElement): Promise<ImageBitmap> => {
	try {
		return createImageBitmap(canvas);
	} catch (error) {
		return Promise.reject(error instanceof Error ? error : new Error(String(error)));
	}
};

const encodeBitmapHere = (bitmap: ImageBitmap, here: EncodeHere): Promise<string> => {
	const canvas = document.createElement('canvas');
	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
	bitmap.close();
	return here(canvas).finally(() => {
		releaseCanvas(canvas);
	});
};

/** The picture work, done in workers `start` makes, one at a time. */
export const createPictureWork = (start: () => Worker | undefined): PictureWork => {
	const connection = cell<Connection | undefined>(undefined);
	const refused = cell(false);
	const lastId = cell(0);

	const drop = (link: Connection, error: string): void => {
		link.worker.terminate();
		if (connection.current === link) connection.current = undefined;
		const waiting = [...link.waiting];
		link.waiting.clear();
		waiting.forEach(([id, waiter]) => {
			waiter.cancel();
			waiter.answer({ id, error });
		});
	};

	const fail = (link: Connection, error: string): void => {
		if (!link.listening.current) refused.current = true;
		drop(link, error);
	};

	const connect = (): Connection | undefined => {
		if (refused.current || !workable()) return undefined;
		const worker = start();
		if (worker === undefined) {
			refused.current = true;
			return undefined;
		}
		const listening = cell(false);
		const waiting = new Map<number, Waiter>();
		const ready = new Promise<void>((resolve) => {
			worker.addEventListener(
				'message',
				(event: MessageEvent<PictureReply | PictureHello>) => {
					const message = event.data;
					if ('ready' in message) {
						listening.current = true;
						resolve();
						return;
					}
					const waiter = waiting.get(message.id);
					if (waiter === undefined) return;
					waiting.delete(message.id);
					waiter.cancel();
					waiter.answer(message);
				}
			);
		});
		const link: Connection = { worker, ready, listening, waiting };
		worker.addEventListener('error', (event) => {
			fail(link, event.message || 'the pictures worker failed');
		});
		worker.addEventListener('messageerror', () => {
			fail(link, 'a reply from the pictures worker could not be read');
		});
		connection.current = link;
		return link;
	};

	const ask = (
		make: (id: number) => PictureRequest,
		transfer: readonly Transferable[],
		patience: number
	): Promise<PictureReply> | undefined => {
		const link = connection.current ?? connect();
		if (link === undefined) return undefined;
		lastId.current += 1;
		const id = lastId.current;
		return new Promise<PictureReply>((resolve) => {
			const cancel = setTimer(() => {
				fail(
					link,
					`the pictures worker did not answer in ${String(Math.round(patience))} ms`
				);
			}, patience);
			link.waiting.set(id, { answer: resolve, cancel });
			void link.ready.then(() => {
				if (!link.waiting.has(id)) return;
				try {
					link.worker.postMessage(make(id), [...transfer]);
				} catch (error) {
					link.waiting.delete(id);
					cancel();
					resolve({ id, error: error instanceof Error ? error.message : String(error) });
				}
			});
		});
	};

	const shrink: PictureWork['shrink'] = (href, most) => {
		if (!decodesInWorker(href)) return undefined;
		return ask(
			(id) => ({ id, kind: 'shrink', href, most }),
			[],
			shrinkPatience(href.length)
		)?.then((reply) => ('href' in reply ? reply.href : Promise.reject(new Error(reply.error))));
	};

	const landed = (
		reply: PictureReply,
		snapshot: ImageBitmap,
		canvas: HTMLCanvasElement,
		here: EncodeHere
	): Promise<string> => {
		if ('href' in reply) return Promise.resolve(reply.href);
		const pixels = reply.bitmap ?? snapshot;
		return pixels.width > 0 ? encodeBitmapHere(pixels, here) : here(canvas);
	};

	const encode: PictureWork['encode'] = (canvas, here) => {
		if ((connection.current ?? connect()) === undefined) return undefined;
		return snapshotOf(canvas).then(
			(snapshot) =>
				ask(
					(id) => ({ id, kind: 'encode', bitmap: snapshot }),
					[snapshot],
					encodePatience(snapshot.width * snapshot.height)
				)?.then((reply) => landed(reply, snapshot, canvas, here)) ??
				encodeBitmapHere(snapshot, here),
			() => here(canvas)
		);
	};

	return { shrink, encode };
};

const startWorker = (): Worker | undefined => {
	if (typeof Worker === 'undefined') return undefined;
	try {
		return new Worker(new URL('./pictures.worker.ts', import.meta.url), { type: 'module' });
	} catch {
		return undefined;
	}
};

const pictureWork = createPictureWork(startWorker);

/** The picture's stand-in made off the page's thread (`PictureWork['shrink']`). */
export const shrinkInWorker = pictureWork.shrink;

/** The canvas's pixels encoded as PNG off the page's thread (`PictureWork['encode']`). */
export const encodeInWorker = pictureWork.encode;

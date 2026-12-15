import { type ImportConverter, ImportRefused } from '../formats.js';
import type { PsdReply, PsdRequest } from './psdRead.js';

/**
 * A Photoshop file, PSD or PSB, opened as a drawing (§7, "Import"): read by
 * `./psdRead.ts` in a worker of its own (`./psd.worker.ts`), since reading,
 * decoding and encoding a large file takes seconds, as content-aware fill's
 * does (`drawing/inpaint/`). Where there is no `Worker`, in a test, it is
 * read on this thread, loaded only then.
 */

const onThisThread = (request: PsdRequest): Promise<PsdReply> =>
	import('./psdRead.js').then(({ answerPsd }) => answerPsd(request));

/** A worker to read the file in, or undefined where one cannot be started. */
const startWorker = (): Worker | undefined => {
	try {
		return new Worker(new URL('./psd.worker.ts', import.meta.url), { type: 'module' });
	} catch {
		return undefined;
	}
};

/**
 * The file read in the worker, its bytes transferred, and the worker
 * terminated once it has answered. A worker that fails, as one that ran out
 * of memory does, refuses the file as unreadable.
 */
const inWorker = (worker: Worker, request: PsdRequest): Promise<PsdReply> =>
	new Promise((resolve) => {
		const done = (reply: PsdReply): void => {
			worker.terminate();
			resolve(reply);
		};
		worker.addEventListener('message', (event: MessageEvent<PsdReply>) => {
			done(event.data);
		});
		worker.addEventListener('error', () => {
			done({ refusal: 'unreadable' });
		});
		worker.addEventListener('messageerror', () => {
			done({ refusal: 'unreadable' });
		});
		worker.postMessage(request, [request.bytes]);
	});

export const convertPsd: ImportConverter = async (input) => {
	// A copy, transferred: the input's own bytes stay the caller's.
	const request: PsdRequest = { bytes: input.bytes.slice().buffer, stem: input.stem };
	const worker = typeof Worker === 'undefined' ? undefined : startWorker();
	const reply = await (worker === undefined ? onThisThread(request) : inWorker(worker, request));
	if ('refusal' in reply) throw new ImportRefused(reply.refusal);
	return reply.drawing;
};

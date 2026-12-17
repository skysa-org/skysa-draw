import { type ImportConverter, ImportRefused } from '../formats.js';
import type { PsdReply, PsdRequest } from './psdRead.js';

const startWorker = (): Worker | undefined => {
	try {
		return new Worker(new URL('./psd.worker.ts', import.meta.url), { type: 'module' });
	} catch {
		return undefined;
	}
};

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
	const request: PsdRequest = { bytes: input.bytes.slice().buffer, stem: input.stem };
	const worker = typeof Worker === 'undefined' ? undefined : startWorker();
	if (worker === undefined) throw new ImportRefused('unreadable');
	const reply = await inWorker(worker, request);
	if ('refusal' in reply) throw new ImportRefused(reply.refusal);
	return reply.drawing;
};

import { setTimer } from '@skysa/client';
import { searchableText } from '@skysa/draw-core';
import { cell, contentHash } from '@skysa/storage';

import type { Cancel } from '../lib/timers.js';
import { type DigestAsked, type DigestReply, type DigestRequest, fileOf } from './digestAnswer.js';

type Unsent<T> = T extends unknown ? Omit<T, 'seq'> : never;

const OFF_THREAD_FROM = 64 * 1024;

const STUCK_AFTER_MS = 30_000;

const MAX_FAILURES = 3;

interface Digested {
	readonly hash: string;
	readonly text: string;
}

interface Digester {
	readonly dropped: () => boolean;
	readonly ask: (request: Unsent<DigestRequest>) => Promise<DigestReply | undefined>;
}

const failures = cell(0);
const running = cell<Digester | undefined>(undefined);

const startWorker = (): Worker | undefined => {
	try {
		return new Worker(new URL('./digest.worker.ts', import.meta.url), { type: 'module' });
	} catch {
		return undefined;
	}
};

const digesterOf = (worker: Worker): Digester => {
	const waiting = new Map<number, (reply: DigestReply | undefined) => void>();
	const lastSeq = cell(0);
	const dropped = cell(false);
	const stuck = cell<Cancel | undefined>(undefined);
	const drop = (): void => {
		if (dropped.current) return;
		dropped.current = true;
		failures.current += 1;
		stuck.current?.();
		worker.terminate();
		waiting.forEach((settle) => {
			settle(undefined);
		});
		waiting.clear();
	};
	const watch = (): void => {
		stuck.current?.();
		stuck.current = waiting.size === 0 ? undefined : setTimer(drop, STUCK_AFTER_MS);
	};
	worker.addEventListener('message', (event: MessageEvent<DigestReply>) => {
		const reply = event.data;
		const settle = waiting.get(reply.seq);
		waiting.delete(reply.seq);
		watch();
		settle?.(reply);
	});
	worker.addEventListener('error', drop);
	worker.addEventListener('messageerror', drop);
	return {
		dropped: () => dropped.current,
		ask: (asked) =>
			new Promise((resolve) => {
				if (dropped.current) {
					resolve(undefined);
					return;
				}
				lastSeq.current += 1;
				const seq = lastSeq.current;
				waiting.set(seq, resolve);
				if (waiting.size === 1) watch();
				const request: DigestRequest = { ...asked, seq };
				try {
					worker.postMessage(request);
				} catch {
					drop();
				}
			}),
	};
};

const digester = (): Digester | undefined => {
	if (running.current !== undefined && !running.current.dropped()) return running.current;
	if (typeof Worker === 'undefined' || failures.current >= MAX_FAILURES) return undefined;
	const worker = startWorker();
	if (worker === undefined) failures.current += 1;
	running.current = worker === undefined ? undefined : digesterOf(worker);
	return running.current;
};

/** Whether a text is worked on in the worker, where there is one, rather than here. */
export const offThread = (text: string): boolean => text.length >= OFF_THREAD_FROM;

const digest = async (asked: Unsent<DigestAsked>): Promise<Digested> => {
	const { text, id } = asked;
	const reply = offThread(text) ? await digester()?.ask(asked) : undefined;
	if (reply !== undefined && 'hash' in reply) {
		return { hash: reply.hash, text: reply.text ?? text };
	}
	const file = fileOf(text, id);
	return { hash: await contentHash(file), text: file };
};

/**
 * The file to store for a drawing's text, and its `contentHash`: the text
 * with `id` written in where one is given (`withDrawingId`), held one byte to
 * a character where it is ASCII throughout and was held in two
 * (`./digestAnswer.ts` says why that matters). What a writer that stores a
 * drawing's text digests it with.
 */
export const digestText = (text: string, id?: string): Promise<Digested> =>
	digest({ text, ...(id === undefined ? {} : { id }), compact: true });

/** `contentHash(text)`, for a text that is only being compared. */
export const hashText = async (text: string): Promise<string> =>
	(await digest({ text, compact: false })).hash;

/**
 * A drawing's words, for a search (`searchableText`): read in the worker
 * where the text is big enough to be worth posting there (`offThread`), and
 * here where it is not, or the worker could not.
 */
export const readWords = async (text: string): Promise<string> => {
	const reply = offThread(text) ? await digester()?.ask({ words: true, text }) : undefined;
	return reply !== undefined && 'words' in reply ? reply.words : searchableText(text);
};

import {
	type Cell,
	cell,
	type EntryRef,
	isAuthError,
	isNotFoundError,
	type StorageProvider,
} from '@skysa/storage';

import type { DrawDatabase, FileRecord } from '../store/db.js';
import { CACHE_BUDGET_BYTES, cacheBytes, evictCache, heldFile } from '../store/fileCache.js';
import { rowsOf } from '../store/rows.js';

/** What reading a file came to. Never a rejection: every answer is one of these. */
export type FileRead =
	| { state: 'ready'; bytes: ArrayBuffer }
	| { state: 'gone' }
	| { state: 'offline' }
	| { state: 'unavailable' }
	| { state: 'failed' }
	| { state: 'aborted' };

/** The scheduler's session for one source, while it is the one being synced. */
export interface ReadingSession {
	readonly provider: StorageProvider;
	/** The work, and once more after a fresh token if it met an expired one. */
	readonly withAuth: <T>(work: () => Promise<T>) => Promise<T>;
}

export interface FileReaderOptions {
	db: DrawDatabase;
	/** The session for `connectionId`, or `undefined` if it is not the one being synced. */
	sessionFor: (connectionId: string) => ReadingSession | undefined;
	isOnline: () => boolean;
	now: () => number;
	/** Downloads at once. */
	concurrency?: number;
	/** What the cache is let go of down to after each download (`evictCache`). */
	budget?: number;
}

export interface FileReader {
	readonly read: (
		connectionId: string,
		fileId: string,
		signal?: AbortSignal
	) => Promise<FileRead>;
}

const ABORTED: FileRead = { state: 'aborted' };

type Waiting = Cell<number>;

interface Download {
	readonly waiting: Waiting;
	readonly result: Promise<FileRead>;
}

const ownBuffer = (bytes: Uint8Array<ArrayBuffer>): ArrayBuffer =>
	bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
		? bytes.buffer
		: bytes.slice().buffer;

export const createFileReader = (options: FileReaderOptions): FileReader => {
	const { db, sessionFor, isOnline, now } = options;
	const concurrency = options.concurrency ?? 2;
	const budget = options.budget ?? CACHE_BUDGET_BYTES;
	const downloads = new Map<string, Download>();
	const free = cell(concurrency);
	const queued = new Set<() => void>();

	const acquire = (): Promise<void> => {
		if (free.current > 0) {
			free.current -= 1;
			return Promise.resolve();
		}
		return new Promise((resolve) => {
			queued.add(resolve);
		});
	};
	const release = () => {
		const [next] = queued;
		if (next === undefined) {
			free.current += 1;
			return;
		}
		queued.delete(next);
		next();
	};

	const sourceOf = async (
		file: FileRecord
	): Promise<{ entry: EntryRef; original?: FileRecord } | undefined> => {
		if (file.remoteId !== undefined) {
			return { entry: { remoteId: file.remoteId, path: file.path } };
		}
		const upload = await rowsOf(db.opQueue, file.connectionId)
			.filter((op) => op.op === 'upload' && op.fileId === file.id)
			.first();
		if (upload?.copyOf === undefined) return undefined;
		const original = await db.files
			.where('[connectionId+remoteId]')
			.equals([file.connectionId, upload.copyOf])
			.first();
		return { entry: { remoteId: upload.copyOf, path: original?.path ?? file.path }, original };
	};

	const copiedBytes = async (
		original: FileRecord | undefined
	): Promise<ArrayBuffer | undefined> =>
		original === undefined
			? undefined
			: (await heldFile(db, original.connectionId, original.id, now()))?.bytes;

	const drop = (key: string, waiting: Waiting) => {
		if (downloads.get(key)?.waiting === waiting) downloads.delete(key);
	};

	const keep = async (file: FileRecord, bytes: ArrayBuffer, version: string): Promise<void> => {
		if (await cacheBytes(db, file, { bytes, version }, now())) await evictCache(db, budget);
	};

	const failure = (error: unknown, file: FileRecord): FileRead => {
		if (isNotFoundError(error)) return { state: 'gone' };
		if (isAuthError(error)) return { state: 'unavailable' };
		if (sessionFor(file.connectionId) === undefined) return { state: 'unavailable' };
		return isOnline() ? { state: 'failed' } : { state: 'offline' };
	};

	const download = async (
		key: string,
		file: FileRecord,
		entry: EntryRef,
		session: ReadingSession,
		waiting: Waiting
	): Promise<FileRead> => {
		await acquire();
		try {
			if (waiting.current === 0) {
				drop(key, waiting);
				return ABORTED;
			}
			if (!isOnline()) return { state: 'offline' };
			const read = await session.withAuth(() => session.provider.readBytes(entry));
			const bytes = ownBuffer(read.bytes);
			await keep(file, bytes, read.version).catch(() => undefined);
			return { state: 'ready', bytes };
		} catch (error) {
			return failure(error, file);
		} finally {
			release();
		}
	};

	const waitFor = (job: Download, signal: AbortSignal | undefined): Promise<FileRead> => {
		if (signal?.aborted === true) return Promise.resolve(ABORTED);
		job.waiting.current += 1;
		if (signal === undefined) return job.result;
		return new Promise((resolve) => {
			const stop = () => {
				job.waiting.current -= 1;
				resolve(ABORTED);
			};
			signal.addEventListener('abort', stop, { once: true });
			void job.result.then((result) => {
				signal.removeEventListener('abort', stop);
				resolve(result);
			});
		});
	};

	const fetched = (
		file: FileRecord,
		entry: EntryRef,
		signal: AbortSignal | undefined
	): Promise<FileRead> => {
		const session = sessionFor(file.connectionId);
		if (session === undefined) return Promise.resolve({ state: 'unavailable' });
		const key = [file.connectionId, file.id, entry.remoteId, file.remoteVersion ?? ''].join(
			'\u0000'
		);
		const going = downloads.get(key);
		if (going !== undefined) return waitFor(going, signal);
		const waiting: Waiting = cell(0);
		const job: Download = {
			waiting,
			result: download(key, file, entry, session, waiting).finally(() => {
				drop(key, waiting);
			}),
		};
		downloads.set(key, job);
		return waitFor(job, signal);
	};

	return {
		read: async (connectionId, fileId, signal) => {
			if (signal?.aborted === true) return ABORTED;
			try {
				const held = await heldFile(db, connectionId, fileId, now());
				if (held === undefined) return { state: 'gone' };
				if (held.bytes !== undefined) return { state: 'ready', bytes: held.bytes };
				const source = await sourceOf(held.file);
				if (source === undefined) return { state: 'gone' };
				const copied = await copiedBytes(source.original);
				if (copied !== undefined) return { state: 'ready', bytes: copied };
				return await fetched(held.file, source.entry, signal);
			} catch {
				return { state: 'failed' };
			}
		},
	};
};

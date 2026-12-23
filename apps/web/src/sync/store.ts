import { conflictContent } from '@skysa/draw-core';
import { basename, isWithin, normalizePath, parentPath, rebasePath, ROOT } from '@skysa/storage';
import {
	type ConflictResolution,
	isFileChange,
	type OpOutcome,
	type PullBatch,
	type PullChange,
	type SyncFile,
	type SyncFolder,
	type SyncNote,
	type SyncOp,
	type SyncStore,
	type UnreadableFile,
} from '@skysa/sync';
import Dexie from 'dexie';
import { z } from 'zod';

import {
	type DrawDatabase,
	drawingKey,
	type DrawingRecord,
	type FileBytesRecord,
	type FileKey,
	type FileRecord,
	type FolderRecord,
	type OpQueueRecord,
	type QueuedOp,
	type SyncStateRecord,
} from '../store/db.js';
import { deletedHere } from '../store/deletedHere.js';
import { hashText } from '../store/digest.js';
import { drawingFile, drawingRecordFromFile } from '../store/drawings.js';
import { heldBytesAreCurrent } from '../store/files.js';
import { folderRow } from '../store/folders.js';
import { movedRows } from '../store/movedRows.js';
import { foldPath } from '../store/naming.js';
import { forgetOpenFolders, moveOpenFolders } from '../store/openFolders.js';
import { forgetFolderPins, moveFolderPins } from '../store/pins.js';
import { opsFor, opsForFile, queueMove, queueWrite } from '../store/queue.js';
import { rowsOf } from '../store/rows.js';
import { isLive, isLiveSource, isTombstone } from '../store/rowStates.js';
import { writerTables } from '../store/scopes.js';

/**
 * The store was asked to write for a connection this device has since let go
 * of: its row is gone, or is still here detached, kept for what it never sent
 * (`SyncStateRecord.detached`). One error for both, because they are one fact
 * to an engine — nothing of this connection's is its to write any more.
 */
export class UnboundConnectionError extends Error {
	override readonly name = 'UnboundConnectionError';

	constructor(readonly connectionId: string) {
		super(`This device no longer syncs connection ${connectionId}`);
	}
}

/** The connection was resumed and the remote not yet checked (`verifyResume`). */
export class UnverifiedResumeError extends Error {
	override readonly name = 'UnverifiedResumeError';

	constructor(readonly connectionId: string) {
		super(
			`Connection ${connectionId} has not been checked against its remote since it resumed`
		);
	}
}

export interface DexieSyncStoreOptions {
	connectionId: string;
	/** For `createdAt` and friends; injectable so tests are deterministic. */
	now?: () => number;
}

type Scope = Pick<
	DrawDatabase,
	'drawings' | 'folders' | 'opQueue' | 'syncState' | 'files' | 'fileBytes' | 'prefs'
>;

const holdsUnpushedWriting = (drawing: DrawingRecord): boolean =>
	drawing.dirty === 1 && isLive(drawing);

const toSyncNote = (drawing: DrawingRecord): SyncNote => ({
	id: drawing.id,
	path: drawing.path,
	content: drawingFile(drawing),
	...(drawing.remoteId === undefined ? {} : { remoteId: drawing.remoteId }),
	...(drawing.remoteVersion === undefined ? {} : { remoteVersion: drawing.remoteVersion }),
	...(drawing.syncedHash === undefined ? {} : { syncedHash: drawing.syncedHash }),
	dirty: holdsUnpushedWriting(drawing),
});

const toSyncFolder = (folder: FolderRecord): SyncFolder => ({
	path: folder.path,
	...(folder.remoteId === undefined ? {} : { remoteId: folder.remoteId }),
});

const queued = { seq: z.number(), path: z.string(), attempts: z.number() };
const opSchema = z.discriminatedUnion('op', [
	z.object({ ...queued, op: z.literal('write'), noteId: z.string() }),
	z.object({ ...queued, op: z.literal('move'), noteId: z.string(), targetPath: z.string() }),
	z.object({ ...queued, op: z.literal('delete'), noteId: z.string() }),
	z.object({ ...queued, op: z.literal('mkdir') }),
	z.object({ ...queued, op: z.literal('rmdir'), remoteId: z.string().optional() }),
	z.object({
		...queued,
		op: z.literal('upload'),
		fileId: z.string(),
		copyOf: z.string().optional(),
	}),
	z.object({
		...queued,
		op: z.literal('move-file'),
		fileId: z.string(),
		targetPath: z.string(),
	}),
	z.object({ ...queued, op: z.literal('delete-file'), remoteId: z.string() }),
]) satisfies z.ZodType<Exclude<SyncOp, { op: 'malformed' }>>;

const portShaped = ({ drawingId, ...record }: OpQueueRecord) =>
	drawingId === undefined ? record : { ...record, noteId: drawingId };

const rowProblem = (error: z.ZodError): string =>
	z.prettifyError(
		new z.ZodError(
			error.issues.map((issue) =>
				issue.path[0] === 'noteId'
					? { ...issue, path: ['drawingId', ...issue.path.slice(1)] }
					: issue
			)
		)
	);

export const toSyncOp = (record: OpQueueRecord): SyncOp => {
	if (record.seq === undefined) throw new Error('A queued op was read back without its seq');
	const read = opSchema.safeParse(portShaped(record));
	return read.success
		? read.data
		: {
				op: 'malformed',
				seq: record.seq,
				path: String(record.path),
				attempts: Number.isFinite(record.attempts) ? record.attempts : 0,
				problem: `${String(record.op)} ${rowProblem(read.error)}`,
			};
};

const toSyncFile = (file: FileRecord): SyncFile => ({
	id: file.id,
	path: file.path,
	...(file.remoteId === undefined ? {} : { remoteId: file.remoteId }),
	...(file.remoteVersion === undefined ? {} : { remoteVersion: file.remoteVersion }),
	size: file.size,
});

type FileOutcome = Extract<OpOutcome, { kind: 'uploaded' | 'moved-file' | 'lost-file' }>;

const FILE_OUTCOMES: ReadonlySet<OpOutcome['kind']> = new Set([
	'uploaded',
	'moved-file',
	'lost-file',
]);

const isFileOutcome = (outcome: OpOutcome): outcome is FileOutcome =>
	FILE_OUTCOMES.has(outcome.kind);

const cachedAs = (
	{ version: _version, ...held }: FileBytesRecord,
	version: string
): FileBytesRecord => ({ ...held, version, pinned: 0 });

const withoutRemote = ({
	remoteId: _remoteId,
	remoteVersion: _remoteVersion,
	syncedHash: _syncedHash,
	...drawing
}: DrawingRecord): DrawingRecord => drawing;

const syncedHashOf = (syncedHash: string | undefined) =>
	syncedHash === undefined ? {} : { syncedHash };

type ListedFile = NonNullable<SyncStateRecord['unreadable']>[number];

const sameFile = (one: ListedFile, two: ListedFile | undefined): boolean =>
	one.remoteId === two?.remoteId &&
	one.path === two.path &&
	(one.movedAside ?? []).length === (two.movedAside ?? []).length &&
	(one.movedAside ?? []).every((path, at) => path === two.movedAside?.[at]);

const listed = (file: UnreadableFile): ListedFile => ({
	remoteId: file.remoteId,
	path: file.path,
	...(file.movedAside === undefined ? {} : { movedAside: [...file.movedAside] }),
});

const contentsOf = (changes: readonly PullChange[]): string[] =>
	changes.flatMap((change) => {
		if (change.kind === 'upsert-note' || change.kind === 'merge-note') return [change.content];
		if (change.kind === 'conflict') {
			return [change.resolution.remoteContent, change.resolution.copyContent];
		}
		return [];
	});

interface Prepared {
	hashes: ReadonlyMap<string, string>;
}

export const createDexieSyncStore = (
	db: DrawDatabase,
	options: DexieSyncStoreOptions
): SyncStore => {
	const { connectionId } = options;
	const now = options.now ?? Date.now;

	const digestAll = async (contents: readonly string[]): Promise<Map<string, string>> => {
		const unique = [...new Set(contents)];
		const hashes = await Promise.all(unique.map(hashText));
		return new Map(unique.map((content, at) => [content, hashes[at] ?? '']));
	};

	const hashFor = (hashes: ReadonlyMap<string, string>, content: string): string => {
		const hash = hashes.get(content);
		if (hash === undefined) throw new Error('A file reached the store without being digested');
		return hash;
	};

	const inTransaction = <T>(work: () => Promise<T>): Promise<T> =>
		db.transaction('rw', writerTables(db), async () => {
			const state = await db.syncState.get(connectionId);
			if (state === undefined || !isLiveSource(state)) {
				throw new UnboundConnectionError(connectionId);
			}
			if (state.resumeUnverified === true) throw new UnverifiedResumeError(connectionId);
			return work();
		});

	const drawingsOf = (scope: Scope): Promise<DrawingRecord[]> =>
		rowsOf(scope.drawings, connectionId).toArray();

	const drawingsWithin = async (scope: Scope, folderPath: string): Promise<DrawingRecord[]> => {
		const folder = normalizePath(folderPath);
		if (folder === ROOT) return drawingsOf(scope);
		const byPath = scope.drawings.where('[connectionId+path]');
		const [at, beneath] = await Promise.all([
			byPath.equals([connectionId, folder]).toArray(),
			byPath
				.between([connectionId, `${folder}/`], [connectionId, `${folder}0`], true, false)
				.toArray(),
		]);
		return [...at, ...beneath].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	};

	const foldersOf = (scope: Scope): Promise<FolderRecord[]> =>
		rowsOf(scope.folders, connectionId).toArray();

	const opsOf = (scope: Scope): Promise<OpQueueRecord[]> =>
		rowsOf(scope.opQueue, connectionId).toArray();

	const filesOf = (scope: Scope): Promise<FileRecord[]> =>
		rowsOf(scope.files, connectionId).toArray();

	const fileKey = (id: string): FileKey => [connectionId, id];

	const ownFile = (scope: Scope, id: string): Promise<FileRecord | undefined> =>
		scope.files.get(fileKey(id));

	const dropFile = async (scope: Scope, id: string): Promise<void> => {
		await scope.files.delete(fileKey(id));
		await scope.fileBytes.delete(fileKey(id));
	};

	const fileOpsOf = (scope: Scope, fileId: string): Promise<OpQueueRecord[]> =>
		opsForFile(scope, { connectionId, id: fileId });

	const withdraw = (scope: Scope, ops: readonly OpQueueRecord[]) =>
		scope.opQueue.bulkDelete(ops.flatMap((op) => (op.seq === undefined ? [] : [op.seq])));

	const forgetFile = async (scope: Scope, id: string): Promise<void> => {
		await dropFile(scope, id);
		const owed = await fileOpsOf(scope, id);
		await withdraw(
			scope,
			owed.filter((op) => op.op === 'upload' || op.op === 'move-file')
		);
	};

	const handOver = async (scope: Scope, file: FileRecord): Promise<void> => {
		const held = await scope.fileBytes.get(fileKey(file.id));
		if (held === undefined || !heldBytesAreCurrent(file, held) || file.remoteId === undefined)
			return;
		const { version: _version, ...bytes } = held;
		const copies = (await opsOf(scope)).filter(
			(op) => op.op === 'upload' && op.copyOf === file.remoteId
		);
		await scope.fileBytes.bulkPut(
			copies.flatMap((op) =>
				op.fileId === undefined ? [] : [{ ...bytes, id: op.fileId, pinned: 1 as const }]
			)
		);
		await scope.opQueue.bulkPut(copies.map(({ copyOf: _copyOf, ...op }) => op));
	};

	const refuseTwin = async (scope: Scope, fileId: string, remoteId: string) => {
		const twin = await scope.files
			.where('[connectionId+remoteId]')
			.equals([connectionId, remoteId])
			.filter((each) => each.id !== fileId)
			.first();
		if (twin !== undefined) throw new Error(`File ${remoteId} is ${twin.id}'s already`);
	};

	const fileOriginIsNow = async (scope: Scope, fileId: string, at: string): Promise<void> => {
		const ops = await fileOpsOf(scope, fileId);
		await scope.opQueue.bulkPut(
			ops.filter((op) => op.op === 'move-file').map((op) => ({ ...op, path: at }))
		);
	};

	const rebaseFileOps = async (scope: Scope, fileId: string, from: string, to: string) => {
		const ops = await fileOpsOf(scope, fileId);
		await scope.opQueue.bulkPut(
			ops.map((op) => ({
				...op,
				path: op.path === from ? to : op.path,
				...(op.targetPath === from ? { targetPath: to } : {}),
			}))
		);
	};

	const ownDrawing = (scope: Scope, id: string): Promise<DrawingRecord | undefined> =>
		scope.drawings.get([connectionId, id]);

	const requireDrawing = async (scope: Scope, id: string): Promise<DrawingRecord> => {
		const drawing = await ownDrawing(scope, id);
		if (drawing === undefined) throw new Error(`No drawing with id ${id}`);
		return drawing;
	};

	const ensureFolderChain = async (scope: Scope, path: string): Promise<void> => {
		if (path === ROOT) return;
		if ((await scope.folders.get([connectionId, path])) !== undefined) return;
		await ensureFolderChain(scope, parentPath(path));
		await scope.folders.put(folderRow(connectionId, path, now()));
	};

	const queue = async (scope: Scope, op: QueuedOp): Promise<void> => {
		await scope.opQueue.add({ connectionId, attempts: 0, queuedAt: now(), ...op });
	};

	const originIsNow = async (scope: Scope, drawingId: string, at: string): Promise<void> => {
		const ops = await opsFor(scope, { connectionId, id: drawingId });
		await scope.opQueue.bulkPut(
			ops.filter((op) => op.op === 'move').map((op) => ({ ...op, path: at }))
		);
	};

	const rebaseOwnOps = async (scope: Scope, drawingId: string, from: string, to: string) => {
		const ops = await opsFor(scope, { connectionId, id: drawingId });
		await scope.opQueue.bulkPut(
			ops.map((op) => ({
				...op,
				path: op.path === from ? to : op.path,
				...(op.targetPath === from ? { targetPath: to } : {}),
			}))
		);
	};

	const applyConflict = async (
		scope: Scope,
		resolution: ConflictResolution,
		hashes: ReadonlyMap<string, string>
	): Promise<void> => {
		const drawing = await requireDrawing(scope, resolution.noteId);
		await ensureFolderChain(scope, parentPath(resolution.remote.path));
		await scope.drawings.put({
			...drawingRecordFromFile({
				id: drawing.id,
				connectionId,
				path: resolution.remote.path,
				source: resolution.remoteContent,
				hash: hashFor(hashes, resolution.remoteContent),
				existing: drawing,
				now: now(),
			}),
			remoteId: resolution.remote.remoteId,
			remoteVersion: resolution.remote.version,
			syncedHash: resolution.remoteHash,
		});

		const ops = await opsFor(scope, { connectionId, id: resolution.noteId });
		await scope.opQueue.bulkDelete(
			ops
				.filter((op) => op.op === 'write')
				.flatMap((op) => (op.seq === undefined ? [] : [op.seq]))
		);
		await originIsNow(scope, resolution.noteId, resolution.remote.path);

		if (isTombstone(drawing)) return;

		const copyContent = conflictContent(drawingFile(drawing), resolution.copyId);
		const copyHash = hashes.get(copyContent) ?? (await Dexie.waitFor(hashText(copyContent)));

		if ((await ownDrawing(scope, resolution.copyId)) !== undefined) {
			throw new Error(`The conflict copy's id ${resolution.copyId} is taken`);
		}
		await ensureFolderChain(scope, parentPath(resolution.copyPath));
		await scope.drawings.add({
			...drawingRecordFromFile({
				id: resolution.copyId,
				connectionId,
				path: resolution.copyPath,
				source: copyContent,
				hash: copyHash,
				now: now(),
			}),
			dirty: 1,
		});
		await queue(scope, {
			op: 'write',
			drawingId: resolution.copyId,
			path: resolution.copyPath,
		});
	};

	const relist = async (
		scope: Scope,
		change: (files: readonly ListedFile[]) => ListedFile[]
	): Promise<void> => {
		const state = await scope.syncState.get(connectionId);
		if (state === undefined) return;
		const { unreadable: before = [], ...rest } = state;
		const after = change(before);
		const same =
			after.length === before.length && after.every((file, at) => sameFile(file, before[at]));
		if (same) return;
		await scope.syncState.put(after.length === 0 ? rest : { ...rest, unreadable: after });
	};

	const moveFolder = async (scope: Scope, from: string, to: string, remoteId?: string) => {
		const folders = (await foldersOf(scope)).filter((folder) => isWithin(folder.path, from));
		await scope.folders.bulkDelete(folders.map((folder) => [connectionId, folder.path]));
		await scope.folders.bulkPut(
			folders.map((folder) => {
				const path = rebasePath(folder.path, from, to);
				return {
					...folder,
					path,
					name: basename(path),
					...(folder.path === from && remoteId !== undefined ? { remoteId } : {}),
				};
			})
		);

		const drawings = await drawingsWithin(scope, from);
		await scope.drawings.bulkPut(
			drawings.map((drawing) => ({ ...drawing, path: rebasePath(drawing.path, from, to) }))
		);

		const ops = await opsOf(scope);
		await scope.opQueue.bulkPut(
			ops
				.filter(
					(op) =>
						isWithin(op.path, from) ||
						(op.targetPath !== undefined && isWithin(op.targetPath, from))
				)
				.map((op) => ({
					...op,
					path: isWithin(op.path, from) ? rebasePath(op.path, from, to) : op.path,
					...(op.targetPath !== undefined && isWithin(op.targetPath, from)
						? { targetPath: rebasePath(op.targetPath, from, to) }
						: {}),
				}))
		);

		const files = (await filesOf(scope)).filter((file) => isWithin(file.path, from));
		await scope.files.bulkPut(
			files.map((file) => ({ ...file, path: rebasePath(file.path, from, to) }))
		);

		await relist(scope, (files) =>
			files.map((file) =>
				isWithin(file.path, from)
					? { ...file, path: rebasePath(file.path, from, to) }
					: file
			)
		);
		await moveOpenFolders(scope, connectionId, from, to);
		await moveFolderPins(scope, connectionId, from, to);
	};

	const renamedOutOf = async (
		scope: Scope,
		path: string,
		was: string | undefined
	): Promise<string[]> => {
		const first = [...(await opsOf(scope))]
			.sort((one, two) => (one.seq ?? 0) - (two.seq ?? 0))
			.reduce<Map<string, string>>(
				(map, op) =>
					op.op !== 'move' || op.drawingId === undefined || map.has(op.drawingId)
						? map
						: map.set(op.drawingId, op.path),
				new Map()
			);
		return [...first]
			.filter(
				([, from]) => !isWithin(from, path) && (was === undefined || !isWithin(from, was))
			)
			.map(([drawingId]) => drawingId);
	};

	const filesMovedOut = async (
		scope: Scope,
		path: string,
		was: string | undefined
	): Promise<string[]> => {
		const first = [...(await opsOf(scope))]
			.sort((one, two) => (one.seq ?? 0) - (two.seq ?? 0))
			.reduce<Map<string, string>>(
				(map, op) =>
					op.op !== 'move-file' || op.fileId === undefined || map.has(op.fileId)
						? map
						: map.set(op.fileId, op.path),
				new Map()
			);
		return [...first]
			.filter(
				([, from]) => !isWithin(from, path) && (was === undefined || !isWithin(from, was))
			)
			.map(([fileId]) => fileId);
	};

	const deleteFolder = async (
		scope: Scope,
		path: string,
		keep: readonly string[] = [],
		was?: string,
		keepFiles: readonly string[] = []
	): Promise<void> => {
		if (normalizePath(path) === ROOT) return;
		await relist(scope, (files) => files.filter((file) => !isWithin(file.path, path)));
		if ((await scope.folders.get([connectionId, path])) === undefined) return;

		const folders = (await foldersOf(scope)).filter((folder) => isWithin(folder.path, path));
		await scope.folders.bulkDelete(folders.map((folder) => [connectionId, folder.path]));
		await forgetOpenFolders(scope, connectionId, path);
		await forgetFolderPins(scope, connectionId, path);

		const spared = new Set([...keep, ...(await renamedOutOf(scope, path, was))]);
		const inside = (await drawingsOf(scope)).filter(
			(drawing) => isWithin(drawing.path, path) && !spared.has(drawing.id)
		);
		await scope.drawings.bulkDelete(
			inside.filter((drawing) => !holdsUnpushedWriting(drawing)).map(drawingKey)
		);
		await scope.drawings.bulkPut(inside.filter(holdsUnpushedWriting).map(withoutRemote));

		const sparedFiles = new Set([...keepFiles, ...(await filesMovedOut(scope, path, was))]);
		const goneFiles = (await filesOf(scope)).filter(
			(file) =>
				isWithin(file.path, path) &&
				file.remoteId !== undefined &&
				!sparedFiles.has(file.id)
		);
		await goneFiles.reduce<Promise<void>>(async (pending, file) => {
			await pending;
			await handOver(scope, file);
			await forgetFile(scope, file.id);
		}, Promise.resolve());
	};

	const releaseBytes = async (scope: Scope, id: string, version: string): Promise<void> => {
		const held = await scope.fileBytes.get(fileKey(id));
		if (held === undefined) return;
		await scope.fileBytes.put(cachedAs(held, version));
	};

	const upsertFile = async (
		scope: Scope,
		change: Extract<PullChange, { kind: 'upsert-file' }>
	): Promise<void> => {
		const ops = await opsOf(scope);
		const deleting = ops.some(
			(op) => op.op === 'delete-file' && op.remoteId === change.remote.remoteId
		);
		if (deleting) return;
		const existing = await ownFile(scope, change.fileId);
		const adoptable =
			existing?.remoteId === undefined &&
			existing?.path === change.path &&
			existing.size === (change.remote.size ?? 0);
		if (change.adopt === true && !adoptable) {
			throw new Error(`File ${change.fileId} is not one to adopt as that file`);
		}
		if (change.adopt !== true && existing !== undefined && existing.remoteId === undefined) {
			throw new Error(`File ${change.fileId} is pending, and only an adoption binds it`);
		}
		const moving = ops.some((op) => op.op === 'move-file' && op.fileId === change.fileId);
		const path = moving && existing !== undefined ? existing.path : change.path;
		await ensureFolderChain(scope, parentPath(path));
		await scope.files.put({
			connectionId,
			id: change.fileId,
			path,
			remoteId: change.remote.remoteId,
			remoteVersion: change.remote.version,
			size: change.remote.size ?? 0,
		});
		if (change.adopt === true) {
			await releaseBytes(scope, change.fileId, change.remote.version);
			const uploads = (await fileOpsOf(scope, change.fileId)).filter(
				(op) => op.op === 'upload'
			);
			await withdraw(scope, uploads);
		}
		await fileOriginIsNow(scope, change.fileId, change.remote.path);
	};

	const applyFileChange = async (
		scope: Scope,
		change: Extract<PullChange, { kind: 'displace-file' | 'delete-file' | 'reupload-file' }>
	): Promise<void> => {
		const file = await ownFile(scope, change.fileId);
		if (file === undefined) return;
		if (change.kind === 'displace-file') {
			await ensureFolderChain(scope, parentPath(change.path));
			await scope.files.put({ ...file, path: change.path });
			await rebaseFileOps(scope, file.id, file.path, change.path);
			return;
		}
		if (file.remoteId === undefined) {
			if (change.kind === 'delete-file') {
				throw new Error(`File ${file.id} is pending, and not the remote's to delete`);
			}
			return;
		}
		await handOver(scope, file);
		if (change.kind === 'delete-file') {
			await forgetFile(scope, file.id);
			return;
		}
		const held = await scope.fileBytes.get(fileKey(file.id));
		await forgetFile(scope, file.id);
		await scope.files.put({ connectionId, id: file.id, path: file.path, size: file.size });
		if (held !== undefined && heldBytesAreCurrent(file, held)) {
			const { version: _version, ...bytes } = held;
			await scope.fileBytes.put({ ...bytes, pinned: 1 });
		}
		await queue(scope, { op: 'upload', fileId: file.id, path: file.path });
	};

	const settleFile = async (
		scope: Scope,
		outcome: FileOutcome,
		withdrawn: boolean
	): Promise<void> => {
		if (outcome.kind === 'uploaded') {
			await settleUpload(scope, outcome);
			return;
		}
		if (outcome.kind === 'moved-file') {
			await settleFileMove(scope, outcome, withdrawn);
			return;
		}
		await forgetFile(scope, outcome.fileId);
	};

	const rmdirsBehind = async (scope: Scope, path: string): Promise<void> => {
		const ops = await rowsOf(scope.opQueue, connectionId).sortBy('seq');
		const over = ops.filter(
			(op) => op.op === 'rmdir' && isWithin(foldPath(path), foldPath(op.path))
		);
		await scope.opQueue.bulkDelete(
			over.flatMap((op) => (op.seq === undefined ? [] : [op.seq]))
		);
		await scope.opQueue.bulkAdd(over.map(({ seq: _seq, ...op }) => op));
	};

	const settleUpload = async (
		scope: Scope,
		outcome: Extract<OpOutcome, { kind: 'uploaded' }>
	): Promise<void> => {
		const file = await ownFile(scope, outcome.fileId);
		if (file === undefined) {
			await queue(scope, {
				op: 'delete-file',
				path: outcome.remote.path,
				remoteId: outcome.remote.remoteId,
			});
			await rmdirsBehind(scope, outcome.remote.path);
			return;
		}
		await refuseTwin(scope, file.id, outcome.remote.remoteId);
		const moved = file.path !== outcome.sentAs;
		await scope.files.put({
			...file,
			path: moved ? file.path : outcome.remote.path,
			remoteId: outcome.remote.remoteId,
			remoteVersion: outcome.remote.version,
			size: outcome.remote.size ?? file.size,
		});
		await releaseBytes(scope, file.id, outcome.remote.version);
		if (moved) {
			await queue(scope, {
				op: 'move-file',
				fileId: file.id,
				path: outcome.remote.path,
				targetPath: file.path,
			});
			await rmdirsBehind(scope, outcome.remote.path);
		}
	};

	const settleFileMove = async (
		scope: Scope,
		outcome: Extract<OpOutcome, { kind: 'moved-file' }>,
		withdrawn: boolean
	): Promise<void> => {
		const file = await ownFile(scope, outcome.fileId);
		if (file === undefined) return;
		await refuseTwin(scope, file.id, outcome.remote.remoteId);
		const held = await scope.fileBytes.get(fileKey(file.id));
		const same = outcome.remote.remoteId === file.remoteId;
		if (held !== undefined && held.pinned === 0 && !same) {
			await scope.fileBytes.delete(fileKey(file.id));
		}
		if (held !== undefined && held.pinned === 0 && same && heldBytesAreCurrent(file, held)) {
			await scope.fileBytes.put(cachedAs(held, outcome.remote.version));
		}
		const landed: FileRecord = {
			...file,
			remoteId: outcome.remote.remoteId,
			remoteVersion: outcome.remote.version,
		};
		const queued = (await fileOpsOf(scope, file.id)).some(
			(op) => op.op === 'move-file' && op.seq !== undefined
		);
		await scope.files.put(withdrawn ? landed : { ...landed, path: outcome.remote.path });
		await fileOriginIsNow(scope, file.id, outcome.remote.path);
		if (withdrawn && !queued && file.path !== outcome.remote.path) {
			await queue(scope, {
				op: 'move-file',
				fileId: file.id,
				path: outcome.remote.path,
				targetPath: file.path,
			});
		}
	};

	const upsertDrawing = async (
		scope: Scope,
		change: Extract<PullChange, { kind: 'upsert-note' }>,
		{ hashes }: Prepared
	): Promise<void> => {
		deletedHere.delete({ connectionId, id: change.id });
		const existing = await ownDrawing(scope, change.id);
		if (existing !== undefined && holdsUnpushedWriting(existing)) {
			throw new Error(`Drawing ${change.id} changed after its upsert was decided`);
		}
		await ensureFolderChain(scope, parentPath(change.path));
		await scope.drawings.put({
			...drawingRecordFromFile({
				id: change.id,
				connectionId,
				path: change.path,
				source: change.content,
				hash: hashFor(hashes, change.content),
				existing,
				now: now(),
			}),
			remoteId: change.remote.remoteId,
			remoteVersion: change.remote.version,
			syncedHash: change.syncedHash,
		});
		if (existing === undefined) await movedRows.forget(scope, { connectionId, id: change.id });
		await originIsNow(scope, change.id, change.path);
	};

	const mergeDrawing = async (
		scope: Scope,
		change: Extract<PullChange, { kind: 'merge-note' }>,
		{ hashes }: Prepared
	): Promise<void> => {
		const drawing = await requireDrawing(scope, change.id);
		if (drawingFile(drawing) !== change.base) {
			throw new Error(`Drawing ${change.id} changed after its merge was made`);
		}
		await ensureFolderChain(scope, parentPath(change.path));
		await scope.drawings.put({
			...drawingRecordFromFile({
				id: drawing.id,
				connectionId,
				path: change.path,
				source: change.content,
				hash: hashFor(hashes, change.content),
				existing: drawing,
				now: now(),
			}),
			remoteId: change.remote.remoteId,
			remoteVersion: change.remote.version,
			syncedHash: change.syncedHash,
			dirty: change.clean ? 0 : 1,
		});
		await rebaseOwnOps(scope, drawing.id, drawing.path, change.path);
		await originIsNow(scope, drawing.id, change.remote.path);
		const ops = await opsFor(scope, { connectionId, id: drawing.id });
		const writes = ops.filter((op) => op.op === 'write');
		if (change.clean) {
			await withdraw(scope, writes);
			return;
		}
		if (writes.length === 0) {
			await queue(scope, { op: 'write', drawingId: drawing.id, path: change.path });
		}
	};

	const deleteDrawing = async (scope: Scope, id: string): Promise<void> => {
		const drawing = await ownDrawing(scope, id);
		if (drawing === undefined) return;
		if (holdsUnpushedWriting(drawing))
			throw new Error(`Drawing ${id} changed after its delete was decided`);
		await scope.drawings.delete(drawingKey(drawing));
	};

	const reuploadDrawing = async (scope: Scope, id: string): Promise<void> => {
		const drawing = await ownDrawing(scope, id);
		if (drawing === undefined) return;
		if (isTombstone(drawing)) return;
		await scope.drawings.put({ ...withoutRemote(drawing), dirty: 1 });
		await queue(scope, { op: 'write', drawingId: drawing.id, path: drawing.path });
	};

	const reuploadFolder = async (scope: Scope, path: string): Promise<void> => {
		const folder = await scope.folders.get([connectionId, path]);
		if (folder === undefined) return;
		const { remoteId: _remoteId, ...rest } = folder;
		await scope.folders.put(rest);
		await queue(scope, { op: 'mkdir', path });
	};

	const ensureFolder = async (
		scope: Scope,
		path: string,
		remoteId: string | undefined
	): Promise<void> => {
		if (path === ROOT) return;
		await ensureFolderChain(scope, parentPath(path));
		const existing = await scope.folders.get([connectionId, path]);
		await scope.folders.put({
			...(existing ?? folderRow(connectionId, path, now())),
			...(remoteId === undefined ? {} : { remoteId }),
		});
	};

	const applyChange = async (
		scope: Scope,
		change: PullChange,
		prepared: Prepared
	): Promise<void> => {
		if (isFileChange(change)) {
			await (change.kind === 'upsert-file'
				? upsertFile(scope, change)
				: applyFileChange(scope, change));
			return;
		}
		switch (change.kind) {
			case 'upsert-note':
				await upsertDrawing(scope, change, prepared);
				return;
			case 'merge-note':
				await mergeDrawing(scope, change, prepared);
				return;
			case 'adopt-version': {
				const drawing = await requireDrawing(scope, change.id);
				await scope.drawings.put({
					...drawing,
					remoteId: change.remote.remoteId,
					remoteVersion: change.remote.version,
					...syncedHashOf(change.syncedHash),
				});
				await originIsNow(scope, change.id, change.remote.path);
				return;
			}
			case 'move-note': {
				const drawing = await requireDrawing(scope, change.id);
				await ensureFolderChain(scope, parentPath(change.path));
				await scope.drawings.put({
					...drawing,
					path: change.path,
					remoteId: change.remote.remoteId,
					remoteVersion: change.remote.version,
					...syncedHashOf(change.syncedHash),
				});
				await rebaseOwnOps(scope, drawing.id, drawing.path, change.path);
				return;
			}
			case 'delete-note':
				await deleteDrawing(scope, change.id);
				return;
			case 'detach-note': {
				const drawing = await ownDrawing(scope, change.id);
				if (drawing !== undefined) await scope.drawings.put(withoutRemote(drawing));
				return;
			}
			case 'displace-note': {
				const drawing = await ownDrawing(scope, change.id);
				if (drawing === undefined) return;
				await ensureFolderChain(scope, parentPath(change.path));
				await scope.drawings.put({ ...drawing, path: change.path });
				await rebaseOwnOps(scope, drawing.id, drawing.path, change.path);
				return;
			}
			case 'ensure-folder':
				await ensureFolder(scope, change.path, change.remoteId);
				return;
			case 'reupload-note':
				await reuploadDrawing(scope, change.id);
				return;
			case 'reupload-folder':
				await reuploadFolder(scope, change.path);
				return;
			case 'move-folder':
				await moveFolder(scope, change.from, change.to, change.remoteId);
				return;
			case 'delete-folder':
				await deleteFolder(scope, change.path, change.keep, change.was, change.keepFiles);
				return;
			case 'unreadable':
				await relist(scope, (files) => {
					const { remoteId } = change.file;
					const record = listed(change.file);
					return files.some((file) => file.remoteId === remoteId)
						? files.map((file) => (file.remoteId === remoteId ? record : file))
						: [...files, record];
				});
				return;
			case 'forget-unreadable':
				await relist(scope, (files) =>
					files.filter((file) => file.remoteId !== change.remoteId)
				);
				return;
			case 'conflict':
				await applyConflict(scope, change.resolution, prepared.hashes);
				return;
		}
	};

	const settle = async (
		scope: Scope,
		seq: number,
		outcome: OpOutcome,
		op: OpQueueRecord | undefined
	): Promise<void> => {
		const withdrawn = op === undefined;
		if (outcome.kind === 'done') return;
		if (outcome.kind === 'made-folder') {
			const folder = await scope.folders.get([connectionId, outcome.path]);
			if (folder !== undefined) {
				await scope.folders.put({ ...folder, remoteId: outcome.remote.remoteId });
			}
			return;
		}
		if (outcome.kind === 'purged') {
			const drawing = await ownDrawing(scope, outcome.noteId);
			if (drawing === undefined) return;
			if (isTombstone(drawing)) {
				await scope.drawings.delete(drawingKey(drawing));
				return;
			}
			const restored: DrawingRecord = { ...withoutRemote(drawing), dirty: 1 };
			await scope.drawings.put(restored);
			await queueWrite(scope, restored);
			return;
		}
		if (isFileOutcome(outcome)) {
			await settleFile(scope, outcome, withdrawn);
			return;
		}
		const drawing = await requireDrawing(scope, outcome.noteId);
		const remote = {
			remoteId: outcome.remote.remoteId,
			remoteVersion: outcome.remote.version,
		};
		if (outcome.kind === 'moved' && !withdrawn) {
			await scope.drawings.put({ ...drawing, ...remote, path: outcome.remote.path });
			return;
		}
		if (outcome.kind === 'moved') {
			const moved: DrawingRecord = { ...drawing, ...remote };
			await scope.drawings.put(moved);
			await queueMove(scope, moved, outcome.remote.path);
			return;
		}
		const same = drawingFile(drawing) === outcome.content;
		const pushed: DrawingRecord = {
			...drawing,
			...remote,
			syncedHash: outcome.syncedHash,
			...(same ? { dirty: 0 as const } : {}),
		};
		await scope.drawings.put(pushed);
		if (!same) await queueWrite(scope, pushed, seq, op?.lazy === true ? 'lazy' : 'soon');
		if (drawing.path !== outcome.remote.path) {
			await queueMove(scope, pushed, outcome.remote.path);
		}
	};

	const queuedOp = async (scope: Scope, seq: number): Promise<OpQueueRecord | undefined> => {
		const op = await scope.opQueue.get(seq);
		if (op !== undefined && op.connectionId !== connectionId) {
			throw new Error(`Queued op ${String(seq)} belongs to another connection`);
		}
		return op;
	};

	return {
		cursor: async () => (await db.syncState.get(connectionId))?.cursor,

		noteById: async (id) => {
			const drawing = await ownDrawing(db, id);
			return drawing === undefined ? undefined : toSyncNote(drawing);
		},

		noteByPath: async (path) => {
			const drawings = await db.drawings
				.where('[connectionId+path]')
				.equals([connectionId, path])
				.toArray();
			const drawing = drawings.find(isLive) ?? drawings[0];
			return drawing === undefined ? undefined : toSyncNote(drawing);
		},

		noteByRemoteId: async (remoteId) => {
			const drawings = await db.drawings.where('remoteId').equals(remoteId).toArray();
			const drawing = drawings.find((each) => each.connectionId === connectionId);
			return drawing === undefined ? undefined : toSyncNote(drawing);
		},

		allNotes: async () => (await drawingsOf(db)).map(toSyncNote),

		notesUnder: async (folderPath) => (await drawingsWithin(db, folderPath)).map(toSyncNote),

		folderByRemoteId: async (remoteId) => {
			const folder = (await foldersOf(db)).find((each) => each.remoteId === remoteId);
			return folder === undefined ? undefined : toSyncFolder(folder);
		},

		folderByPath: async (path) => {
			const folder = await db.folders.get([connectionId, path]);
			return folder === undefined ? undefined : toSyncFolder(folder);
		},

		foldersWithRemote: async () =>
			(await foldersOf(db))
				.filter((folder) => folder.remoteId !== undefined)
				.map(toSyncFolder),

		unreadable: async () => (await db.syncState.get(connectionId))?.unreadable ?? [],

		fileById: async (id) => {
			const file = await ownFile(db, id);
			return file === undefined ? undefined : toSyncFile(file);
		},

		fileByRemoteId: async (remoteId) => {
			const file = await db.files
				.where('[connectionId+remoteId]')
				.equals([connectionId, remoteId])
				.first();
			return file === undefined ? undefined : toSyncFile(file);
		},

		allFiles: async () => (await filesOf(db)).map(toSyncFile),

		filesUnder: async (folderPath) =>
			(await filesOf(db)).filter((file) => isWithin(file.path, folderPath)).map(toSyncFile),

		fileBytes: (id) =>
			db.transaction('r', db.files, db.fileBytes, async () => {
				const file = await ownFile(db, id);
				const held = await db.fileBytes.get(fileKey(id));
				if (file === undefined || held === undefined || !heldBytesAreCurrent(file, held)) {
					return undefined;
				}
				return new Uint8Array(held.bytes);
			}),

		applyChanges: async (batch: PullBatch) => {
			const prepared: Prepared = { hashes: await digestAll(contentsOf(batch.changes)) };
			await inTransaction(async () => {
				await batch.changes.reduce<Promise<void>>(async (pending, change) => {
					await pending;
					await applyChange(db, change, prepared);
				}, Promise.resolve());

				if (batch.cursor === undefined) return;
				await db.syncState.update(connectionId, { cursor: batch.cursor });
			});
		},

		pendingOps: async () => (await opsOf(db)).map(toSyncOp).sort((a, b) => a.seq - b.seq),

		opBySeq: async (seq) => {
			const op = await db.opQueue.get(seq);
			return op?.connectionId === connectionId ? toSyncOp(op) : undefined;
		},

		completeOp: (seq, outcome) =>
			inTransaction(async () => {
				const op = await queuedOp(db, seq);
				await settle(db, seq, outcome, op);
				if (op !== undefined) await db.opQueue.delete(seq);
			}),

		failOp: (seq, error) =>
			inTransaction(async () => {
				const op = await queuedOp(db, seq);
				if (op === undefined) return;
				const attempts = Number.isFinite(op.attempts) ? op.attempts : 0;
				await db.opQueue.put({ ...op, attempts: attempts + 1, lastError: error });
			}),

		resolveConflict: async (seq, resolution) => {
			const hashes = await digestAll([resolution.remoteContent, resolution.copyContent]);
			await inTransaction(async () => {
				await queuedOp(db, seq);
				await applyConflict(db, resolution, hashes);
				await db.opQueue.delete(seq);
			});
		},
	};
};

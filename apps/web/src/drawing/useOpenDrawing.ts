import { setTimer } from '@skysa/client';
import { conflictPath, readDrawingTitle, withDrawingId, withDrawingTitle } from '@skysa/draw-core';
import { basename, type Cell, cell, conflictStamp, parentPath } from '@skysa/storage';
import { liveQuery } from 'dexie';
import { useMemo, useState, useSyncExternalStore } from 'react';

import { t } from '../i18n/t.js';
import type { Cancel } from '../lib/timers.js';
import { useDb } from '../store/database.js';
import { type DrawDatabase, type DrawingRecord, drawingRef } from '../store/db.js';
import {
	createDrawing,
	deleteDrawing,
	getDrawing,
	keepInDeleted,
	saveDrawing,
} from '../store/drawings.js';
import { beforeClosing, inTime } from '../store/heldEdits.js';
import { useShowing } from '../store/hooks.js';
import { holdLeaving, releaseLeaving } from '../store/leaving.js';
import { rememberRecent } from '../store/recentDrawings.js';
import { foundOf } from '../store/rowStates.js';
import type { EditorDocument } from './document/model.js';
import { openDocument } from './document/openDocument.js';

/** How long after the last change a save waits for the next one. */
export const AUTOSAVE_DEBOUNCE_MS = 500;

const AUTOSAVE_MAX_WAIT_MS = 5_000;

const REMEMBERED_SAVES = 4;

/** What the top bar says of the drawing: nothing yet, a save under way, or saved. */
export type SavingState = 'idle' | 'saving' | 'saved';

type KeptCopy = Readonly<{ id: string; title: string }>;

type Found = DrawingRecord | 'loading' | 'missing';

type Opened = Readonly<{
	document: EditorDocument | undefined;
	unreadable: boolean;
	saving: SavingState;
	keptCopy: KeptCopy | undefined;
	replacement: KeptCopy | undefined;
	gone: boolean;
	found: Found;
	failed: Readonly<{ error: unknown }> | undefined;
}>;

const NOTHING_OPEN: Opened = {
	document: undefined,
	unreadable: false,
	saving: 'idle',
	keptCopy: undefined,
	replacement: undefined,
	gone: false,
	found: 'loading',
	failed: undefined,
};

interface Session {
	readonly offer: (row: Found) => void;
	readonly subscribe: (listener: () => void) => () => void;
	readonly getSnapshot: () => Opened;
	readonly written: () => Promise<void>;
	readonly remove: () => Promise<void>;
	readonly keptInDeleted: (deleted: DrawingRecord) => Promise<DrawingRecord>;
}

const createSession = (db: DrawDatabase, id: string, source: string): Session => {
	const scope = { connectionId: source };
	const state = cell<Opened>(NOTHING_OPEN);
	const listeners = new Set<() => void>();
	const openedText = cell<string | undefined>(undefined);
	const latest = cell<DrawingRecord | undefined>(undefined);
	const known = cell<string | undefined>(undefined);
	const keeping = cell(false);
	const kept = cell<Promise<void> | undefined>(undefined);
	const deleting = cell(false);
	const deleted = cell(false);
	const removal = cell<Promise<unknown> | undefined>(undefined);
	const saved = cell<readonly string[]>([]);
	const stored = cell<Readonly<{ text: string; version: number }> | undefined>(undefined);
	const sending = cell<string | undefined>(undefined);
	const timer = cell<Cancel | undefined>(undefined);
	const unsubscribe = cell<(() => void) | undefined>(undefined);
	const firstChangeAt = cell<number | undefined>(undefined);
	const inFlight = cell<Promise<void> | undefined>(undefined);
	const queued = cell<Promise<void> | undefined>(undefined);
	const queuedFor = cell<EditorDocument | undefined>(undefined);
	const leaving = Symbol(id);
	const encoding = cell<Cell<number>>(cell(0));
	const begun = cell(0);
	const starts = cell(0);
	const closed = cell(false);
	const registered = cell<(() => void) | undefined>(undefined);

	const set = (patch: Partial<Opened>) => {
		state.current = { ...state.current, ...patch };
		listeners.forEach((listener) => listener());
	};

	const losing = (): boolean => {
		if (deleting.current) return false;
		if (
			timer.current !== undefined ||
			inFlight.current !== undefined ||
			queued.current !== undefined ||
			kept.current !== undefined ||
			encoding.current.current > 0
		) {
			return true;
		}
		if (starts.current === 0) return false;
		try {
			return hasUnsavedEdits();
		} catch {
			return true;
		}
	};

	const hold = (): void => {
		holdLeaving(leaving, losing);
		if (starts.current > 0) registered.current ??= beforeClosing(settle, named);
	};

	const letGo = (): void => {
		const holding = losing();
		if (!holding) releaseLeaving(leaving);
		if (holding && starts.current > 0) return;
		registered.current?.();
		registered.current = undefined;
	};

	const onPending = (count: Cell<number>, work: Promise<unknown>): void => {
		count.current += 1;
		begun.current += 1;
		hold();
		const landed = () => {
			count.current -= 1;
			letGo();
		};
		void work.then(landed, landed);
	};

	const send = async (document: EditorDocument): Promise<void> => {
		await document.settle();
		if (state.current.document !== document) return;
		const { version } = document.snapshot();
		if (stored.current?.version === version) {
			set({ saving: 'saved' });
			return;
		}
		const text = withDrawingId(document.text(), id);
		const expected = [
			...(openedText.current === undefined ? [] : [openedText.current]),
			...saved.current,
		];
		saved.current = [...saved.current, text].slice(-REMEMBERED_SAVES);
		sending.current = text;
		const unwritten = () => {
			saved.current = saved.current.filter((each) => each !== text);
		};
		const outcome = await saveDrawing(db, id, text, { expected, ...scope })
			.then(
				(answer) => {
					if (answer === 'changed') {
						unwritten();
						return answer;
					}
					if (state.current.document === document) stored.current = { text, version };
					return answer;
				},
				(): 'refused' => {
					unwritten();
					return 'refused';
				}
			)
			.finally(() => {
				if (sending.current === text) sending.current = undefined;
			});
		if (outcome === 'changed' || outcome === 'refused') {
			if (state.current.document === document) set({ saving: 'idle' });
			await offerStored();
			return;
		}
		if (state.current.document === document) set({ saving: 'saved' });
	};

	const begin = (document: EditorDocument): Promise<void> => {
		if (state.current.document === document) set({ saving: 'saving' });
		const work = send(document).catch(() => {
			if (state.current.document === document) set({ saving: 'idle' });
		});
		inFlight.current = work;
		void work.then(() => {
			if (inFlight.current === work) inFlight.current = undefined;
			letGo();
		});
		return work;
	};

	const save = (document: EditorDocument): Promise<void> => {
		timer.current = undefined;
		firstChangeAt.current = undefined;
		hold();
		const going = inFlight.current;
		if (going === undefined && queued.current === undefined) return begin(document);
		queuedFor.current = document;
		queued.current ??= Promise.allSettled([going]).then(() => {
			const latest = queuedFor.current ?? document;
			queued.current = undefined;
			queuedFor.current = undefined;
			return begin(latest);
		});
		return queued.current;
	};

	const stopTimer = () => {
		timer.current?.();
		timer.current = undefined;
		firstChangeAt.current = undefined;
	};

	const schedule = (document: EditorDocument) => {
		if (keeping.current || deleting.current) return;
		hold();
		const now = Date.now();
		const since = firstChangeAt.current ?? now;
		firstChangeAt.current = since;
		timer.current?.();
		const wait = Math.max(
			0,
			Math.min(AUTOSAVE_DEBOUNCE_MS, since + AUTOSAVE_MAX_WAIT_MS - now)
		);
		timer.current = setTimer(() => {
			void save(document);
		}, wait);
	};

	const open = (text: string) => {
		stopTimer();
		openedText.current = text;
		stored.current = undefined;
		const count = cell(0);
		const document = closed.current
			? undefined
			: openDocument(text, (work) => {
					onPending(count, work);
				});
		encoding.current = count;
		unsubscribe.current?.();
		unsubscribe.current = document?.subscribe(() => schedule(document));
		set({ document, unreadable: document === undefined, saving: 'idle' });
		letGo();
	};

	const shows = (document: EditorDocument, text: string): boolean =>
		(!document.snapshot().dirty && text === openedText.current) ||
		text === withDrawingId(document.text(), id);

	const hasUnsavedEdits = (): boolean => {
		const document = state.current.document;
		if (document === undefined) return false;
		const row = stored.current;
		if (row === undefined) return document.snapshot().dirty;
		if (sending.current === undefined && document.snapshot().version === row.version)
			return false;
		return !shows(document, row.text) || withDrawingId(document.text(), id) === sending.current;
	};

	const keepUp = async (
		document: EditorDocument,
		copyId: string,
		copyText: (text: string) => string,
		written: string
	): Promise<void> => {
		await document.settle();
		const text = document.text();
		if (text === written) return;
		await saveDrawing(db, copyId, copyText(text), scope);
		await keepUp(document, copyId, copyText, text);
	};

	const readLatest = async (): Promise<void> => {
		const row = foundOf(await getDrawing(db, id, scope));
		latest.current = row === 'missing' ? undefined : row;
		if (row !== 'missing') known.current = drawingRef(row);
	};

	const settledOnStore = async (document: EditorDocument): Promise<void> => {
		await document.settle();
		const before = begun.current;
		await readLatest();
		if (begun.current !== before) await settledOnStore(document);
	};

	const openLatest = (document: EditorDocument): void => {
		const current = latest.current;
		if (current === undefined) {
			set({ gone: true });
			return;
		}
		if (!shows(document, current.text)) open(current.text);
	};

	const moveTo = (replacement: KeptCopy | undefined): void => {
		if (replacement === undefined) {
			set({ gone: true });
			return;
		}
		set({ replacement });
	};

	const keepCopy = async (document: EditorDocument, row: DrawingRecord): Promise<void> => {
		keeping.current = true;
		stopTimer();
		try {
			await settledOnStore(document);
			await Promise.allSettled([removal.current]);
			if (deleted.current) {
				keeping.current = false;
				set({ gone: true });
				return;
			}
			if (!hasUnsavedEdits()) {
				keeping.current = false;
				openLatest(document);
				return;
			}
			const text = document.text();
			const at = new Date();
			const copyId = crypto.randomUUID();
			const title = t('editor.conflictTitle', {
				title: readDrawingTitle(text) ?? row.title,
				stamp: conflictStamp(at),
			});
			const copyText = (from: string) => withDrawingId(withDrawingTitle(from, title), copyId);
			await createDrawing(db, {
				id: copyId,
				title,
				text: copyText(text),
				folderPath: parentPath(row.path),
				connectionId: row.connectionId,
				filename: (taken) => basename(conflictPath(row.path, at, taken)),
			});
			await keepUp(document, copyId, copyText, text);
			const current = latest.current;
			if (current === undefined) {
				moveTo(deleting.current ? undefined : { id: copyId, title });
				return;
			}
			keeping.current = false;
			open(current.text);
			set({ keptCopy: { id: copyId, title } });
		} catch {
			latest.current ??= row;
			keeping.current = false;
		}
	};

	const keepDeleted = async (document: EditorDocument, row: DrawingRecord): Promise<void> => {
		keeping.current = true;
		stopTimer();
		try {
			await (queued.current ?? inFlight.current);
			await document.settle();
			if (deleting.current || !hasUnsavedEdits()) {
				keeping.current = false;
				set({ gone: true });
				return;
			}
			const text = document.text();
			const keptId = crypto.randomUUID();
			const title = readDrawingTitle(text) ?? row.title;
			const keptText = (from: string) => withDrawingId(from, keptId);
			await createDrawing(db, {
				id: keptId,
				title,
				text: keptText(text),
				folderPath: parentPath(row.path),
				connectionId: row.connectionId,
			});
			await keepUp(document, keptId, keptText, text);
			moveTo({ id: keptId, title });
		} catch {
			latest.current ??= row;
			keeping.current = false;
		}
	};

	const named = (): readonly string[] => (known.current === undefined ? [] : [known.current]);

	const keep = (work: Promise<void>) => {
		hold();
		kept.current = work;
		void work.then(() => {
			if (kept.current === work) kept.current = undefined;
			letGo();
		});
	};

	const keepsDone = async (): Promise<void> => {
		const work = kept.current;
		if (work === undefined) return;
		await work;
		await keepsDone();
	};

	const vanish = () => {
		const row = latest.current;
		latest.current = undefined;
		const document = state.current.document;
		if (row === undefined || document === undefined || keeping.current) return;
		if (deleting.current) {
			set({ gone: true });
			return;
		}
		keep(keepDeleted(document, row));
	};

	const offer = (row: Found) => {
		if (row === 'loading') return;
		if (row === 'missing') {
			vanish();
			return;
		}
		if (row.id !== id || row.connectionId !== source) return;
		latest.current = row;
		known.current = drawingRef(row);
		if (state.current.gone) set({ gone: false });
		if (keeping.current) return;
		if (openedText.current === undefined) {
			open(row.text);
			return;
		}
		if (row.text === openedText.current || saved.current.includes(row.text)) return;
		const document = state.current.document;
		if (document !== undefined && (encoding.current.current > 0 || hasUnsavedEdits())) {
			keep(keepCopy(document, row));
			return;
		}
		open(row.text);
	};

	const offerStored = async (): Promise<void> => {
		offer(foundOf(await getDrawing(db, id, scope)));
	};

	const flush = (): Promise<void> => {
		const document = state.current.document;
		if (timer.current !== undefined && document !== undefined) {
			timer.current();
			return save(document);
		}
		return queued.current ?? inFlight.current ?? Promise.resolve();
	};

	const flushed = async (): Promise<void> => {
		await flush();
		if (queued.current !== undefined || inFlight.current !== undefined) await flushed();
	};

	const written = async (): Promise<void> => {
		await state.current.document?.settle();
		await flushed();
	};

	const settleOnce = async (): Promise<readonly string[]> => {
		const held = (): boolean => !keeping.current && !deleting.current && hasUnsavedEdits();
		await written();
		await keepsDone();
		const document = state.current.document;
		if (document === undefined || !held()) return [];
		stopTimer();
		await save(document);
		await keepsDone();
		return held() ? named() : [];
	};

	const settling = cell<Promise<readonly string[]> | undefined>(undefined);

	const settle = (): Promise<readonly string[]> => {
		const going =
			settling.current ??
			settleOnce().finally(() => {
				settling.current = undefined;
			});
		settling.current = going;
		return going;
	};

	const remove = async (): Promise<void> => {
		deleting.current = true;
		stopTimer();
		const work = deleteDrawing(db, id, scope);
		removal.current = work;
		try {
			await work;
			deleted.current = true;
			letGo();
		} catch (error) {
			deleting.current = false;
			hold();
			letGo();
			const document = state.current.document;
			if (document !== undefined && hasUnsavedEdits()) schedule(document);
			throw error;
		}
	};

	const keptInDeleted = async (deleted: DrawingRecord): Promise<DrawingRecord> => {
		const document = state.current.document;
		if (document === undefined) return deleted;
		try {
			await inTime(document.settle(), undefined);
			return await keepInDeleted(db, deleted, document.text());
		} catch {
			return deleted;
		}
	};

	const start = () => {
		starts.current += 1;
		closed.current = false;
		if (losing()) hold();
		const onPageHide = () => {
			void written();
		};
		const onVisibility = () => {
			if (window.document.visibilityState === 'hidden') onPageHide();
		};
		window.addEventListener('pagehide', onPageHide);
		window.document.addEventListener('visibilitychange', onVisibility);
		const arrived = cell(false);
		const failed = (error: unknown) => {
			set({ failed: { error } });
		};
		const watched = liveQuery(async () => getDrawing(db, id, scope)).subscribe((answer) => {
			const found = foundOf(answer);
			set({ found });
			offer(found);
			const record = found !== 'missing';
			if (record && !arrived.current) rememberRecent(db, source, id).catch(() => undefined);
			arrived.current = record;
		}, failed);
		return () => {
			watched.unsubscribe();
			closed.current = true;
			window.removeEventListener('pagehide', onPageHide);
			window.document.removeEventListener('visibilitychange', onVisibility);
			void inTime(settle(), []).then(() => {
				starts.current -= 1;
				letGo();
			});
		};
	};

	return {
		offer,
		subscribe: (listener) => {
			const stop = start();
			listeners.add(listener);
			return () => {
				stop();
				listeners.delete(listener);
			};
		},
		getSnapshot: () => state.current,
		written,
		remove,
		keptInDeleted,
	};
};

type OpenDrawing = Omit<Opened, 'found' | 'failed'> &
	Readonly<{
		row: DrawingRecord | undefined;
		missing: boolean;
		connectionId: string | undefined;
		elsewhere: boolean;
		written: () => Promise<void>;
		remove: () => Promise<void>;
		keptInDeleted: (deleted: DrawingRecord) => Promise<DrawingRecord>;
	}>;

const NO_SESSION = {
	subscribe: () => () => undefined,
	getSnapshot: () => NOTHING_OPEN,
	written: () => Promise.resolve(),
	remove: () => Promise.reject(new Error('no drawing open')),
	keptInDeleted: (deleted: DrawingRecord) => Promise.resolve(deleted),
} as const;

type Pin = Readonly<{ id: string; source: string }>;

export const useOpenDrawing = (id: string): OpenDrawing => {
	const db = useDb();
	const showing = useShowing();
	const [pin, setPin] = useState<Pin | undefined>(undefined);
	if (showing !== undefined && pin?.id !== id) setPin({ id, source: showing });
	const source = pin?.id === id ? pin.source : undefined;
	const session = useMemo(
		() => (source === undefined ? undefined : createSession(db, id, source)),
		[db, id, source]
	);
	const live = session ?? NO_SESSION;
	const { found, failed, ...opened } = useSyncExternalStore(live.subscribe, live.getSnapshot);
	if (failed !== undefined) throw failed.error;
	const row = source === undefined || typeof found === 'string' ? undefined : found;
	return {
		row,
		missing:
			source !== undefined &&
			found === 'missing' &&
			(opened.document === undefined || opened.gone),
		...opened,
		connectionId: source,
		elsewhere: source !== undefined && showing !== undefined && showing !== source,
		written: live.written,
		remove: live.remove,
		keptInDeleted: live.keptInDeleted,
	};
};

import { setTimer } from '@skysa/client';
import { withDrawingId } from '@skysa/draw-core';
import { type Cell, cell } from '@skysa/storage';
import { liveQuery } from 'dexie';
import { useMemo, useState, useSyncExternalStore } from 'react';

import type { Cancel } from '../lib/timers.js';
import { useDb } from '../store/database.js';
import { type DrawDatabase, type DrawingRecord, drawingRef } from '../store/db.js';
import { deleteDrawing, getDrawing, keepInDeleted, saveDrawing } from '../store/drawings.js';
import { beforeClosing, inTime } from '../store/heldEdits.js';
import { useShowing } from '../store/hooks.js';
import { keptElsewhere } from '../store/keptElsewhere.js';
import { holdLeaving, releaseLeaving } from '../store/leaving.js';
import { lastPlaceOf } from '../store/movedRows.js';
import { rememberRecent } from '../store/recentDrawings.js';
import { foundOf } from '../store/rowStates.js';
import type { EditorDocument } from './document/model.js';
import { openDocument } from './document/openDocument.js';
import { createEditKeeper, type KeptAt, type KeptCopy } from './keepEdits.js';

/** How long after the last change a save waits for the next one. */
export const AUTOSAVE_DEBOUNCE_MS = 500;

const AUTOSAVE_MAX_WAIT_MS = 5_000;

const REMEMBERED_SAVES = 4;

/** What the top bar says of the drawing: nothing yet, a save under way, saved, or a save that failed. */
export type SavingState = 'idle' | 'saving' | 'saved' | 'failed';

type Leave = () => void;

type Found = DrawingRecord | 'loading' | 'missing';

type Opened = Readonly<{
	document: EditorDocument | undefined;
	unreadable: boolean;
	saving: SavingState;
	keptCopy: KeptCopy | undefined;
	replacement: KeptCopy | undefined;
	gone: boolean;
	moved: boolean;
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
	moved: false,
	found: 'loading',
	failed: undefined,
};

interface Session {
	readonly offer: (row: Found) => void;
	readonly subscribe: (listener: () => void) => () => void;
	readonly getSnapshot: () => Opened;
	readonly written: () => Promise<void>;
	readonly retrySave: () => void;
	readonly remove: () => Promise<DrawingRecord | undefined>;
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
	const saveFailed = cell(false);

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

	const taken = (): readonly string[] => [
		...(openedText.current === undefined ? [] : [openedText.current]),
		...saved.current,
	];

	const keeper = createEditKeeper(db, source, {
		expected: taken,
		landed: (text) => {
			saved.current = [...saved.current, text].slice(-REMEMBERED_SAVES);
		},
	});

	const show = (document: EditorDocument, saving: SavingState) => {
		if (state.current.document === document) set({ saving });
	};

	const settled = (): SavingState => (saveFailed.current ? 'failed' : 'idle');

	const afterRefusal = async (document: EditorDocument): Promise<void> => {
		if (deleting.current || deleted.current) {
			show(document, 'idle');
			return;
		}
		const row = await getDrawing(db, id, scope).then(foundOf, () => undefined);
		if (row !== 'missing') saveFailed.current = true;
		show(document, settled());
		if (row !== undefined) offer(row);
	};

	const send = async (document: EditorDocument): Promise<void> => {
		await document.settle();
		if (state.current.document !== document) return;
		const { version } = document.snapshot();
		if (stored.current?.version === version) {
			saveFailed.current = false;
			set({ saving: 'saved' });
			return;
		}
		const text = withDrawingId(document.text(), id);
		const expected = taken();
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
		if (outcome === 'changed') {
			show(document, settled());
			await offerStored();
			return;
		}
		if (outcome === 'refused') {
			await afterRefusal(document);
			return;
		}
		saveFailed.current = false;
		if (state.current.document === document) set({ saving: 'saved' });
	};

	const begin = (document: EditorDocument): Promise<void> => {
		if (state.current.document === document) set({ saving: 'saving' });
		const work = send(document).catch(() => {
			if (state.current.document === document) {
				saveFailed.current = true;
				set({ saving: 'failed' });
			}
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
		keeper.forget();
		stored.current = undefined;
		saveFailed.current = false;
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

	const leaveWhenWritten = async (
		document: EditorDocument,
		write: () => Promise<Leave>
	): Promise<void> => {
		await document.settle();
		const before = begun.current;
		const { version } = document.snapshot();
		const leave = await write();
		if (begun.current !== before || document.snapshot().version !== version) {
			await leaveWhenWritten(document, write);
			return;
		}
		leave();
	};

	const owesText = (): boolean => keeper.hasWritten() || hasUnsavedEdits();

	const sayWhere = ({ showing, title, connectionId }: KeptAt): void => {
		if (!showing) keptElsewhere.add({ title, connectionId });
	};

	const leaveFor = (at: KeptAt): void => {
		sayWhere(at);
		const opens = at.showing && at.connectionId === source && at.id !== id;
		set({ document: undefined, ...(opens ? { replacement: at } : { moved: true }) });
	};

	const beginKeeping = (): void => {
		keeping.current = true;
		stopTimer();
	};

	const notKept = (row: DrawingRecord): void => {
		latest.current ??= row;
		keeping.current = false;
	};

	const copyThenLeave = async (document: EditorDocument, row: DrawingRecord): Promise<Leave> => {
		const copy = await keeper.copyBeside(document, row);
		await readLatest();
		const current = latest.current;
		const at = await keeper.whereIs(copy);
		if (current !== undefined) {
			return () => {
				keeping.current = false;
				sayWhere(at);
				open((latest.current ?? current).text);
				if (at.showing) set({ keptCopy: copy });
			};
		}
		return () => {
			if (deleting.current) set({ gone: true });
			else leaveFor(at);
		};
	};

	const keepCopy = async (document: EditorDocument, row: DrawingRecord): Promise<void> => {
		beginKeeping();
		try {
			await leaveWhenWritten(document, async () => {
				await settledOnStore(document);
				await Promise.allSettled([removal.current]);
				if (deleted.current) {
					return () => {
						keeping.current = false;
						set({ gone: true });
					};
				}
				if (latest.current === undefined && (await movedFrom(row)))
					return placeThenLeave(document, row);
				if (owesText()) return copyThenLeave(document, row);
				return () => {
					keeping.current = false;
					openLatest(document);
				};
			});
		} catch {
			notKept(row);
		}
	};

	const movedFrom = async (row: DrawingRecord): Promise<boolean> =>
		(await lastPlaceOf(db, row)).connectionId !== row.connectionId;

	const placeThenLeave = async (document: EditorDocument, row: DrawingRecord): Promise<Leave> => {
		await (queued.current ?? inFlight.current);
		const place = await lastPlaceOf(db, row);
		await document.settle();
		if (deleting.current || !owesText()) {
			return () => {
				keeping.current = false;
				const moved = place.moved !== undefined && !deleting.current;
				set(moved ? { moved } : { gone: true });
			};
		}
		const at = await keeper.place(document, row, place);
		return () => leaveFor(at);
	};

	const keepDeleted = async (document: EditorDocument, row: DrawingRecord): Promise<void> => {
		beginKeeping();
		try {
			await leaveWhenWritten(document, () => placeThenLeave(document, row));
		} catch {
			notKept(row);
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
		keeper.learnSource();
		if (state.current.gone || state.current.moved) set({ gone: false, moved: false });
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

	const retrySave = (): void => {
		const document = state.current.document;
		if (document === undefined || keeping.current || deleting.current) return;
		stopTimer();
		void save(document);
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

	const remove = async (): Promise<DrawingRecord | undefined> => {
		deleting.current = true;
		stopTimer();
		const work = deleteDrawing(db, id, scope);
		removal.current = work;
		try {
			const removed = await work;
			deleted.current = true;
			letGo();
			return removed;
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
			const before = begun.current;
			const text = document.text();
			const kept = await keepInDeleted(db, deleted, text);
			const same = begun.current === before && document.text() === text;
			return same ? kept : await keptInDeleted(kept);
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
		retrySave,
		remove,
		keptInDeleted,
	};
};

type OpenDrawing = Omit<Opened, 'found' | 'failed' | 'moved'> &
	Readonly<{
		row: DrawingRecord | undefined;
		missing: boolean;
		connectionId: string | undefined;
		elsewhere: boolean;
		written: () => Promise<void>;
		retrySave: () => void;
		remove: () => Promise<DrawingRecord | undefined>;
		keptInDeleted: (deleted: DrawingRecord) => Promise<DrawingRecord>;
	}>;

const NO_SESSION = {
	subscribe: () => () => undefined,
	getSnapshot: () => NOTHING_OPEN,
	written: () => Promise.resolve(),
	retrySave: () => undefined,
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
	const { found, failed, moved, ...opened } = useSyncExternalStore(
		live.subscribe,
		live.getSnapshot
	);
	if (failed !== undefined) throw failed.error;
	const row = source === undefined || typeof found === 'string' ? undefined : found;
	return {
		row,
		missing:
			source !== undefined &&
			found === 'missing' &&
			opened.replacement === undefined &&
			(opened.document === undefined || opened.gone),
		...opened,
		connectionId: source,
		elsewhere: source !== undefined && (moved || (showing !== undefined && showing !== source)),
		written: live.written,
		retrySave: live.retrySave,
		remove: live.remove,
		keptInDeleted: live.keptInDeleted,
	};
};

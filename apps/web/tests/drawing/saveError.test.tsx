import { emptyDrawing, ROOT, withDrawingTitle } from '@skysa/draw-core';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentSnapshot, EditorDocument } from '../../src/drawing/document/model.js';
import { Editor } from '../../src/drawing/Editor.js';
import { AUTOSAVE_DEBOUNCE_MS } from '../../src/drawing/useOpenDrawing.js';
import { DatabaseProvider } from '../../src/store/database.js';
import * as drawings from '../../src/store/drawings.js';
import { freshDatabase } from '../support/db.js';
import { stubWindowWidth } from './support.js';

/**
 * Autosave and conflict-copy storage failures surfaced by `useOpenDrawing` and
 * rendered in `Editor`.
 */

const fake = vi.hoisted(() => {
	type Fake = EditorDocument & {
		edit: (text: string) => void;
	};
	const opened: Fake[] = [];
	const open = vi.fn((text: string): EditorDocument => {
		const listeners = new Set<() => void>();
		const state = { text, dirty: false, version: 0 };
		const snapshot = (): DocumentSnapshot => ({
			layers: [
				{
					id: 'layer-1',
					kind: 'vector',
					name: undefined,
					hidden: false,
					locked: false,
					opacity: 1,
					blend: 'normal',
					depth: 0,
					parentId: undefined,
					loose: false,
				},
			],
			size: { width: 1600, height: 1000 },
			canUndo: true,
			canRedo: false,
			dirty: state.dirty,
			version: state.version,
		});
		const snapshots = new Map<number, DocumentSnapshot>();
		const document: Fake = {
			root: window.document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
			prolog: '',
			size: { width: 1600, height: 1000 },
			snapshot: () => {
				const known = snapshots.get(state.version) ?? snapshot();
				snapshots.set(state.version, known);
				return known;
			},
			text: () => state.text,
			layer: () => undefined,
			execute: () => undefined,
			undo: vi.fn(),
			redo: vi.fn(),
			subscribe: (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			pending: () => undefined,
			settle: () => Promise.resolve(),
			edit: (next) => {
				state.text = next;
				state.dirty = true;
				state.version += 1;
				listeners.forEach((listener) => listener());
			},
		};
		opened.push(document);
		return document;
	});
	return { opened, open };
});

vi.mock('../../src/drawing/document/openDocument.js', () => ({ openDocument: fake.open }));

vi.mock('../../src/drawing/export/ExportDialog.js', () => ({
	ExportDialog: ({
		open,
		title,
		onClose,
	}: Readonly<{ open: boolean; title: string; onClose: () => void }>) =>
		open ? (
			<div role="dialog" aria-label="Export">
				<p>{title}</p>
				<button type="button" onClick={onClose}>
					Close export
				</button>
			</div>
		) : null,
}));

vi.mock('../../src/store/drawings.js', async (importOriginal) => {
	const real = await importOriginal<typeof drawings>();
	return {
		...real,
		saveDrawing: vi.fn(real.saveDrawing),
		createDrawing: vi.fn(real.createDrawing),
	};
});

const lastOpened = () => {
	const document = fake.opened.at(-1);
	if (document === undefined) throw new Error('nothing was opened');
	return document;
};

const pastTheSave = () => new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DEBOUNCE_MS + 100));

const openEditor = async (title = 'Harbor') => {
	stubWindowWidth(1200);
	const db = freshDatabase();
	const made = await drawings.createDrawing(db, {
		title,
		folderPath: ROOT,
		text: emptyDrawing({ id: crypto.randomUUID(), title }),
	});
	render(
		<DatabaseProvider database={db}>
			<Editor
				id={made.id}
				onBack={vi.fn()}
				onReplaced={vi.fn()}
				library={<p>The library</p>}
			/>
		</DatabaseProvider>
	);
	await screen.findByRole('toolbar', { name: 'Tools' });
	return { db, made };
};

afterEach(() => {
	vi.mocked(drawings.saveDrawing).mockReset();
	vi.mocked(drawings.createDrawing).mockReset();
});

describe('save error surfacing in the editor', () => {
	it('shows a persistent quota alert with Export action and clears it after a successful save', async () => {
		const realSave = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.saveDrawing;
		const realCreate = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.createDrawing;
		vi.mocked(drawings.createDrawing).mockImplementation(realCreate);
		vi.mocked(drawings.saveDrawing).mockImplementation(realSave);

		const user = userEvent.setup();
		const { made } = await openEditor();

		const quotaError = new Error('quota exceeded');
		quotaError.name = 'QuotaExceededError';
		vi.mocked(drawings.saveDrawing).mockRejectedValueOnce(quotaError);

		act(() => {
			lastOpened().edit(withDrawingTitle(made.text, 'First edit'));
		});
		await pastTheSave();

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toMatch(/storage is full/i);
		expect(alert.textContent).toMatch(/Export/i);

		await user.click(screen.getByRole('button', { name: 'Export…' }));
		expect(screen.getByRole('dialog', { name: 'Export' })).toBeDefined();
		await user.click(screen.getByRole('button', { name: 'Close export' }));

		// Subsequent save succeeds and clears the alert.
		act(() => {
			lastOpened().edit(withDrawingTitle(made.text, 'Second edit'));
		});
		await pastTheSave();

		await waitFor(() => {
			expect(screen.queryByRole('alert')).toBeNull();
		});
	});

	it('shows a storage alert on DatabaseClosedError and does not show one on deleted-under-save', async () => {
		const realSave = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.saveDrawing;
		const realCreate = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.createDrawing;
		vi.mocked(drawings.createDrawing).mockImplementation(realCreate);
		vi.mocked(drawings.saveDrawing).mockImplementation(realSave);

		const { made } = await openEditor();

		// Expected deleted-under-save rejection should NOT surface a saveError.
		vi.mocked(drawings.saveDrawing).mockRejectedValueOnce(new Error(`no drawing ${made.id}`));
		act(() => {
			lastOpened().edit(withDrawingTitle(made.text, 'Deleted under save'));
		});
		await pastTheSave();
		expect(screen.queryByRole('alert')).toBeNull();

		// Genuine closed-DB error surfaces the storage alert.
		const closedError = new Error('db closed');
		closedError.name = 'DatabaseClosedError';
		vi.mocked(drawings.saveDrawing).mockRejectedValueOnce(closedError);
		act(() => {
			lastOpened().edit(withDrawingTitle(made.text, 'Closed DB edit'));
		});
		await pastTheSave();

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toMatch(/Could not save changes to this device/i);
	});

	it('surfaces a storage error when saving a conflict copy fails', async () => {
		const realSave = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.saveDrawing;
		const realCreate = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.createDrawing;
		vi.mocked(drawings.createDrawing).mockImplementation(realCreate);
		vi.mocked(drawings.saveDrawing).mockImplementation(realSave);

		const { db, made } = await openEditor();

		// Make an unsaved local edit (do not wait for debounce yet).
		act(() => {
			lastOpened().edit(withDrawingTitle(made.text, 'Local unsaved edit'));
		});

		// Conflict copy creation fails with quota error when remote/other-tab update arrives.
		const quotaError = new Error('quota exceeded');
		quotaError.name = 'QuotaExceededError';
		vi.mocked(drawings.createDrawing).mockRejectedValueOnce(quotaError);

		await realSave(db, made.id, withDrawingTitle(made.text, 'Remote change'));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toMatch(/storage is full/i);
	});

	it('surfaces a storage error when preserving edits of a drawing deleted elsewhere fails', async () => {
		const realSave = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.saveDrawing;
		const realCreate = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.createDrawing;
		const realDelete = (await vi.importActual<typeof drawings>('../../src/store/drawings.js'))
			.deleteDrawing;
		vi.mocked(drawings.createDrawing).mockImplementation(realCreate);
		vi.mocked(drawings.saveDrawing).mockImplementation(realSave);

		const { db, made } = await openEditor();

		// Make an unsaved local edit.
		act(() => {
			lastOpened().edit(withDrawingTitle(made.text, 'Unsaved before delete'));
		});

		const storageError = new Error('disk full');
		vi.mocked(drawings.createDrawing).mockRejectedValueOnce(storageError);

		await realDelete(db, made.id);

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toMatch(/Could not save changes to this device/i);
	});
});

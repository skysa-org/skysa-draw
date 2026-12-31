import { emptyDrawing } from '@skysa/draw-core';
import { ROOT } from '@skysa/storage';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Editor } from '../../src/drawing/Editor.js';
import {
	APP_ACTIONS,
	appShortcutFor,
	EDIT_ACTIONS,
	HELD_ACTIONS,
	heldShortcutFor,
	shortcutFor,
	shortcutLabel,
	SHORTCUTS_KEY,
	TOOL_KEYS,
} from '../../src/drawing/keys.js';
import { ShortcutsDialog } from '../../src/drawing/panels/ShortcutsDialog.js';
import type { ToolId } from '../../src/drawing/tools/types.js';
import { DatabaseProvider } from '../../src/store/database.js';
import { createDrawing } from '../../src/store/drawings.js';
import { freshDatabase } from '../support/db.js';
import { stubWindowWidth } from './support/window.js';

describe('ShortcutsDialog', () => {
	it('renders nothing when closed', () => {
		render(<ShortcutsDialog placement="drawer" open={false} onClose={vi.fn()} />);
		expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
	});

	it.each([false, true])(
		'lists every tool, every action a key can ask for, Space, the arrows and the app’s keys (isMac: %s)',
		(isMac) => {
			render(<ShortcutsDialog placement="drawer" open onClose={vi.fn()} isMac={isMac} />);
			const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });

			(Object.keys(TOOL_KEYS) as readonly ToolId[]).forEach((id) => {
				const row = dialog.querySelector(`[data-shortcut="tool:${id}"]`);
				expect(row).not.toBeNull();
				expect(row?.querySelector('kbd')?.textContent).toBe(shortcutLabel(id));
			});

			EDIT_ACTIONS.forEach((action) => {
				const expected = shortcutFor(action, isMac);
				const row = dialog.querySelector(`[data-shortcut="edit:${action}"]`);
				if (expected === undefined) {
					expect(isMac && action === 'newLayer').toBe(true);
					expect(row).toBeNull();
					return;
				}
				expect(row).not.toBeNull();
				expect(row?.querySelector('kbd')?.textContent).toBe(expected);
			});

			HELD_ACTIONS.forEach((action) => {
				const row = dialog.querySelector(`[data-shortcut="held:${action}"]`);
				expect(row?.querySelector('kbd')?.textContent).toBe(heldShortcutFor(action, isMac));
			});

			expect(dialog.querySelector('[data-shortcut="edit:sizeDown"] kbd')?.textContent).toBe(
				'['
			);

			APP_ACTIONS.forEach((action) => {
				const row = dialog.querySelector(`[data-shortcut="app:${action}"]`);
				expect(row).not.toBeNull();
				expect(row?.querySelector('kbd')?.textContent).toBe(appShortcutFor(action, isMac));
			});

			const helpRow = dialog.querySelector('[data-shortcut="app:shortcuts"]');
			expect(helpRow).not.toBeNull();
			expect(helpRow?.querySelector('kbd')?.textContent).toBe(SHORTCUTS_KEY);
		}
	);

	it('closes on Escape', async () => {
		const user = userEvent.setup();
		const onClose = vi.fn();
		render(<ShortcutsDialog placement="drawer" open onClose={onClose} />);
		expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeDefined();
		await user.keyboard('{Escape}');
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});

describe('Keyboard shortcuts triggers in Editor', () => {
	const renderEditor = async () => {
		stubWindowWidth('expanded');
		const db = freshDatabase();
		const made = await createDrawing(db, {
			title: 'Sketch',
			folderPath: ROOT,
			text: emptyDrawing({ id: crypto.randomUUID(), title: 'Sketch' }),
		});
		render(
			<DatabaseProvider database={db}>
				<Editor
					id={made.id}
					onBack={vi.fn()}
					onReplaced={vi.fn()}
					library={<p>Library</p>}
				/>
			</DatabaseProvider>
		);
		await screen.findByRole('heading', { name: 'Sketch' });
		await screen.findByRole('toolbar', { name: 'Tools' });
	};

	it('opens with ? and closes with Escape', async () => {
		const user = userEvent.setup();
		await renderEditor();
		expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();

		fireEvent.keyDown(window, { key: '?', shiftKey: true });
		const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
		expect(within(dialog).getByRole('heading', { name: 'Keyboard shortcuts' })).toBeDefined();

		await user.keyboard('{Escape}');
		await waitFor(() =>
			expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull()
		);
	});

	it('ignores ? while typing in a text field or during IME composition', async () => {
		await renderEditor();
		const nameField = screen.getByRole('textbox', { name: 'Name' });
		fireEvent.keyDown(nameField, { key: '?', shiftKey: true });
		expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();

		fireEvent.keyDown(window, { key: '?', shiftKey: true, isComposing: true });
		expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
	});

	it('opens from TopBar More menu', async () => {
		const user = userEvent.setup();
		await renderEditor();
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(screen.getByRole('menuitem', { name: /Keyboard shortcuts/ }));
		expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeDefined();
	});
});

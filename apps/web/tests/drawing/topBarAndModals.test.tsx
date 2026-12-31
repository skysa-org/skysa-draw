import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Dispatch, useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { PanelHost } from '../../src/components/ui/PanelHost.js';
import { useEditorKeys } from '../../src/drawing/editorKeys.js';
import type { EditorAction } from '../../src/drawing/editorState.js';
import { shortcutFor } from '../../src/drawing/keys.js';
import { TopBar } from '../../src/drawing/TopBar.js';
import type { ViewportHandle } from '../../src/drawing/types.js';
import { isMac } from '../../src/drawing/viewport/pointer.js';

const MAC = isMac();

const KeysHarness = ({
	modalOpen,
	dispatch,
}: Readonly<{ modalOpen: boolean; dispatch: Dispatch<EditorAction> }>) => {
	const viewport = useRef<ViewportHandle | null>(null);
	useEditorKeys(undefined, viewport, dispatch, 'select');
	return (
		<PanelHost placement="drawer" open={modalOpen} modal onClose={vi.fn()} label="Dialog">
			<button type="button">OK</button>
		</PanelHost>
	);
};

describe('TopBar polish and delete confirmation', () => {
	it('shows shortcut tooltips on Undo and Redo buttons', () => {
		render(
			<TopBar
				title="Sketch"
				sizeClass="expanded"
				onBack={vi.fn()}
				onOpenLibrary={vi.fn()}
				canUndo
				canRedo
				onUndo={vi.fn()}
				onRedo={vi.fn()}
				saving="idle"
				zoomPercent={100}
				zoomItems={[]}
				onRename={() => Promise.resolve()}
				onDelete={() => Promise.resolve()}
			/>
		);

		const undo = screen.getByRole('button', { name: 'Undo' });
		const redo = screen.getByRole('button', { name: 'Redo' });
		expect(undo.getAttribute('title')).toContain(shortcutFor('undo', MAC));
		expect(redo.getAttribute('title')).toContain(shortcutFor('redo', MAC));
	});

	it('shows a compact save status indicator on compact viewports', () => {
		const { rerender } = render(
			<TopBar
				title="Sketch"
				sizeClass="compact"
				onBack={vi.fn()}
				onOpenLibrary={vi.fn()}
				canUndo={false}
				canRedo={false}
				onUndo={vi.fn()}
				onRedo={vi.fn()}
				saving="saving"
				zoomPercent={100}
				zoomItems={[]}
				onRename={() => Promise.resolve()}
				onDelete={() => Promise.resolve()}
			/>
		);

		const status = screen.getByRole('status');
		expect(status.className).toContain('top-bar-status-compact');
		expect(status.getAttribute('data-saving')).toBe('saving');
		expect(status.querySelector('.top-bar-status-dot')).not.toBeNull();
		expect(status.textContent).toBe('Saving…');

		rerender(
			<TopBar
				title="Sketch"
				sizeClass="compact"
				onBack={vi.fn()}
				onOpenLibrary={vi.fn()}
				canUndo={false}
				canRedo={false}
				onUndo={vi.fn()}
				onRedo={vi.fn()}
				saving="saved"
				zoomPercent={100}
				zoomItems={[]}
				onRename={() => Promise.resolve()}
				onDelete={() => Promise.resolve()}
			/>
		);
		expect(status.getAttribute('data-saving')).toBe('saved');
		expect(status.textContent).toBe('Saved');
	});

	it('opens a modal danger ConfirmDialog for Delete with busy state', async () => {
		const user = userEvent.setup();
		const resolveDelete = { fn: undefined as (() => void) | undefined };
		const onDelete = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveDelete.fn = resolve;
				})
		);

		render(
			<TopBar
				title="Sketch"
				sizeClass="expanded"
				onBack={vi.fn()}
				onOpenLibrary={vi.fn()}
				canUndo={false}
				canRedo={false}
				onUndo={vi.fn()}
				onRedo={vi.fn()}
				saving="idle"
				zoomPercent={100}
				zoomItems={[]}
				onRename={() => Promise.resolve()}
				onDelete={onDelete}
			/>
		);

		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

		const dialog = await screen.findByRole('alertdialog', { name: 'Delete' });
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		const deleteBtn = within(dialog).getByRole('button', { name: 'Delete' });
		expect(deleteBtn.className).toContain('danger');

		await user.click(deleteBtn);
		expect(onDelete).toHaveBeenCalledTimes(1);
		expect(deleteBtn.hasAttribute('disabled')).toBe(true);

		resolveDelete.fn?.();
		await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
	});
});

describe('shortcut suspension with modal PanelHost', () => {
	it('suspends useEditorKeys while a modal PanelHost is open and resumes when closed', () => {
		const dispatch = vi.fn();
		const { rerender } = render(<KeysHarness modalOpen dispatch={dispatch} />);

		fireEvent.keyDown(window, { key: 'b' });
		expect(dispatch).not.toHaveBeenCalled();

		rerender(<KeysHarness modalOpen={false} dispatch={dispatch} />);
		fireEvent.keyDown(window, { key: 'b' });
		expect(dispatch).toHaveBeenCalledWith({ type: 'setTool', toolId: 'brush' });
	});
});

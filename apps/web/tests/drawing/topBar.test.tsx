import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { shortcutFor } from '../../src/drawing/keys.js';
import { TopBar } from '../../src/drawing/TopBar.js';
import { IS_MAC } from '../../src/drawing/viewport/pointer.js';

const renderTopBar = (overrides: Partial<Parameters<typeof TopBar>[0]> = {}) => {
	const props: Parameters<typeof TopBar>[0] = {
		title: 'Harbor',
		sizeClass: 'expanded',
		onBack: vi.fn(),
		onOpenLibrary: vi.fn(),
		canUndo: true,
		canRedo: true,
		onUndo: vi.fn(),
		onRedo: vi.fn(),
		saving: 'idle',
		zoomPercent: 100,
		zoomItems: [],
		onRename: vi.fn(() => Promise.resolve()),
		onDelete: vi.fn(() => Promise.resolve()),
		...overrides,
	};
	return { ...render(<TopBar {...props} />), props };
};

const blurDisabled = () => {
	act(() => {
		const focused = document.activeElement;
		if (focused instanceof HTMLElement && focused.matches(':disabled')) focused.blur();
	});
	expect(document.activeElement).toBe(document.body);
};

describe('TopBar', () => {
	it('shows keyboard shortcut tooltips on Undo and Redo buttons', () => {
		renderTopBar();
		const undo = screen.getByRole('button', { name: 'Undo' });
		const redo = screen.getByRole('button', { name: 'Redo' });
		expect(undo.title).toBe(`Undo (${shortcutFor('undo', IS_MAC)})`);
		expect(redo.title).toBe(`Redo (${shortcutFor('redo', IS_MAC)})`);
	});

	it('renders a compact save-status dot with accessible text instead of nothing', () => {
		const { rerender, props } = renderTopBar({ sizeClass: 'compact', saving: 'saving' });
		const savingStatus = screen.getByRole('status');
		expect(savingStatus.className).toContain('top-bar-status-dot');
		expect(savingStatus.className).toContain('is-saving');
		expect(savingStatus.textContent).toBe('Saving…');

		rerender(<TopBar {...props} sizeClass="compact" saving="saved" />);
		const savedStatus = screen.getByRole('status');
		expect(savedStatus.className).toContain('top-bar-status-dot');
		expect(savedStatus.className).toContain('is-saved');
		expect(savedStatus.textContent).toBe('Saved');
	});

	it('surfaces failed save state with role=alert and retry on both expanded and compact', async () => {
		const user = userEvent.setup();
		const onRetrySave = vi.fn();
		const { rerender, props } = renderTopBar({
			sizeClass: 'expanded',
			saving: 'failed',
			onRetrySave,
		});
		const alert = screen.getByRole('alert');
		expect(alert.textContent).toContain('Could not save');
		await user.click(within(alert).getByRole('button', { name: 'Try again' }));
		expect(onRetrySave).toHaveBeenCalledTimes(1);

		rerender(
			<TopBar {...props} sizeClass="compact" saving="failed" onRetrySave={onRetrySave} />
		);
		const compactAlert = screen.getByRole('alert');
		expect(compactAlert.textContent).toContain('Could not save');
		await user.click(within(compactAlert).getByRole('button', { name: 'Could not save' }));
		expect(onRetrySave).toHaveBeenCalledTimes(2);
	});

	it('handles busy state, inline alert error, Escape, and focus return in RenameForm', async () => {
		const user = userEvent.setup();
		const pending = Promise.withResolvers<void>();
		const onRename = vi
			.fn<(title: string) => Promise<void>>()
			.mockReturnValueOnce(pending.promise)
			.mockResolvedValueOnce(undefined);
		renderTopBar({ onRename });

		const more = screen.getByRole('button', { name: 'More' });
		await user.click(more);
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

		const input = screen.getByLabelText<HTMLInputElement>('Title');
		await waitFor(() => expect(document.activeElement).toBe(input));

		await user.clear(input);
		await user.type(input, 'Cove{Enter}');
		expect(input.disabled).toBe(true);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(
			true
		);

		await user.keyboard('{Escape}');
		expect(screen.getByLabelText('Title')).toBeDefined();
		blurDisabled();

		pending.reject(new Error('quota'));
		expect(await screen.findByRole('alert')).toHaveProperty(
			'textContent',
			'Could not rename. Try again.'
		);
		expect(input.getAttribute('aria-invalid')).toBe('true');
		expect(input.disabled).toBe(false);
		await waitFor(() => expect(document.activeElement).toBe(input));

		await user.keyboard('2');
		expect(input.value).toBe('Cove2');
		expect(screen.queryByRole('alert')).toBeNull();

		await user.keyboard('{Escape}');
		expect(screen.queryByLabelText('Title')).toBeNull();
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More' }));
	});

	it('uses danger button, Escape cancel, focus management, busy state, and alert error in DeleteQuestion', async () => {
		const user = userEvent.setup();
		const pending = Promise.withResolvers<void>();
		const onDelete = vi.fn<() => Promise<void>>().mockReturnValueOnce(pending.promise);
		renderTopBar({ onDelete });

		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

		const dialog = screen.getByRole('alertdialog', { name: 'Delete' });
		const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Delete' });
		expect(confirm.className).toBe('danger');
		await waitFor(() => expect(document.activeElement).toBe(confirm));

		await user.click(confirm);
		expect(confirm.disabled).toBe(true);
		expect(
			within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled
		).toBe(true);

		await user.keyboard('{Escape}');
		expect(screen.getByRole('alertdialog', { name: 'Delete' })).toBeDefined();
		blurDisabled();

		pending.reject(new Error('storage error'));
		expect(await screen.findByRole('alert')).toHaveProperty(
			'textContent',
			'Could not delete. Try again.'
		);
		expect(confirm.disabled).toBe(false);
		await waitFor(() => expect(document.activeElement).toBe(confirm));

		await user.keyboard('{Escape}');
		expect(screen.queryByRole('alertdialog', { name: 'Delete' })).toBeNull();
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More' }));
	});
});

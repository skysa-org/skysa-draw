import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '../../src/components/ui/ConfirmDialog.js';
import { areShortcutsSuspended } from '../../src/components/ui/shortcutSuspension.js';

describe('ConfirmDialog', () => {
	it('opens as a modal alertdialog with danger tone, focuses confirm, and supports Escape to cancel', async () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();

		const { unmount } = render(
			<ConfirmDialog
				open
				placement="drawer"
				title="Delete"
				message="Delete “Sketch”?"
				confirmLabel="Delete"
				tone="danger"
				onConfirm={onConfirm}
				onCancel={onCancel}
			/>
		);

		const dialog = screen.getByRole('alertdialog', { name: 'Delete' });
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		expect(areShortcutsSuspended()).toBe(true);

		const deleteButton = screen.getByRole('button', { name: 'Delete' });
		expect(deleteButton.className).toContain('danger');
		await waitFor(() => expect(document.activeElement).toBe(deleteButton));

		fireEvent.keyDown(document, { key: 'Escape' });
		expect(onCancel).toHaveBeenCalledTimes(1);

		unmount();
		expect(areShortcutsSuspended()).toBe(false);
	});

	it('disables actions and blocks dismissal while busy', async () => {
		const user = userEvent.setup();
		const onConfirm = vi.fn();
		const onCancel = vi.fn();

		render(
			<ConfirmDialog
				open
				placement="sheet"
				title="Delete"
				message="Delete “Sketch”?"
				confirmLabel="Delete"
				tone="danger"
				busy
				onConfirm={onConfirm}
				onCancel={onCancel}
			/>
		);

		expect(screen.getByRole('button', { name: 'Delete' }).hasAttribute('disabled')).toBe(true);
		expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(true);

		fireEvent.keyDown(document, { key: 'Escape' });
		const backdrop = document.querySelector('.panel-backdrop');
		if (backdrop !== null) await user.click(backdrop);
		expect(onCancel).not.toHaveBeenCalled();
	});
});

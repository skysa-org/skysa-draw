import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NOTICE_TIMEOUT_MS, NoticesProvider, useNotices } from '../../src/components/ui/notices.js';

const Trigger = ({
	onMount,
}: Readonly<{ onMount: (notices: ReturnType<typeof useNotices>) => void }>) => {
	const notices = useNotices();
	onMount(notices);
	return null;
};

describe('NoticesProvider and Toast stack', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('auto-dismisses transient info/success toasts and uses role="status"', () => {
		vi.useFakeTimers();
		const captured: { api?: ReturnType<typeof useNotices> } = {};
		render(
			<NoticesProvider>
				<Trigger
					onMount={(api) => {
						captured.api = api;
					}}
				/>
			</NoticesProvider>
		);

		act(() => {
			captured.api?.notify({ message: 'Layer added', tone: 'info' });
			captured.api?.notify({ message: 'Exported', tone: 'success' });
		});

		const statuses = screen.getAllByRole('status');
		expect(statuses).toHaveLength(2);
		expect(statuses[0]?.textContent).toContain('Layer added');
		expect(statuses[1]?.textContent).toContain('Exported');

		act(() => {
			vi.advanceTimersByTime(NOTICE_TIMEOUT_MS);
		});
		expect(screen.queryAllByRole('status')).toHaveLength(0);
	});

	it('keeps warning and error toasts persistent with role="alert" until dismissed', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		const captured: { api?: ReturnType<typeof useNotices> } = {};
		render(
			<NoticesProvider>
				<Trigger
					onMount={(api) => {
						captured.api = api;
					}}
				/>
			</NoticesProvider>
		);

		act(() => {
			captured.api?.notify({ message: 'Conflict copy created', tone: 'warning' });
			captured.api?.notify({ message: 'Save failed', tone: 'error' });
		});

		const alerts = screen.getAllByRole('alert');
		expect(alerts).toHaveLength(2);

		act(() => {
			vi.advanceTimersByTime(NOTICE_TIMEOUT_MS * 4);
		});
		// Critical conflict and error notices never auto-dismiss (WCAG 2.2.1).
		expect(screen.getAllByRole('alert')).toHaveLength(2);

		const dismissButtons = screen.getAllByRole('button', { name: 'Dismiss' });
		const firstDismiss = dismissButtons[0];
		if (firstDismiss !== undefined) await user.click(firstDismiss);
		expect(screen.getAllByRole('alert')).toHaveLength(1);
		expect(screen.getByRole('alert').textContent).toContain('Save failed');
	});

	it('supports action buttons and links on toasts', async () => {
		const user = userEvent.setup();
		const onChoose = vi.fn();
		const captured: { api?: ReturnType<typeof useNotices> } = {};
		render(
			<NoticesProvider>
				<Trigger
					onMount={(api) => {
						captured.api = api;
					}}
				/>
			</NoticesProvider>
		);

		act(() => {
			captured.api?.notify({
				message: 'Drawing deleted',
				tone: 'info',
				persistent: true,
				action: { label: 'Undo', onChoose },
			});
			captured.api?.notify({
				message: 'Sync paused',
				tone: 'warning',
				action: { label: 'Details', url: 'https://example.com/help' },
			});
		});

		const link = screen.getByRole('link', { name: 'Details' });
		expect(link.getAttribute('href')).toBe('https://example.com/help');
		expect(link.getAttribute('rel')).toBe('noreferrer');

		await user.click(screen.getByRole('button', { name: 'Undo' }));
		expect(onChoose).toHaveBeenCalledTimes(1);
		// Button action dismisses its toast.
		expect(screen.queryByText('Drawing deleted')).toBeNull();
	});
});

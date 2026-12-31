import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NoticesProvider, useNotices } from '../../src/components/ui/notices.js';
import { PanelHost } from '../../src/components/ui/PanelHost.js';
import { Toast, ToastStack } from '../../src/components/ui/Toast.js';

afterEach(() => {
	vi.useRealTimers();
});

const Harness = () => {
	const notices = useNotices();
	const removable = { message: 'Temporary notice.', tone: 'warning' as const };
	return (
		<div>
			<button
				type="button"
				onClick={() => notices.say({ message: 'Saved everywhere.', tone: 'success' })}
			>
				Say success
			</button>
			<button type="button" onClick={() => notices.say(removable)}>
				Say warning
			</button>
			<button type="button" onClick={() => notices.unsay(removable)}>
				Unsay warning
			</button>
			<button
				type="button"
				onClick={() =>
					notices.keep({
						message: 'Import finished with errors.',
						tone: 'error',
					})
				}
			>
				Keep error
			</button>
			<button
				type="button"
				onClick={() => {
					notices.say({ message: 'Saved everywhere.', tone: 'success' });
					notices.keep({ message: 'Import finished with errors.', tone: 'error' });
				}}
			>
				Say and keep
			</button>
			<button type="button" onClick={() => notices.moveOn()}>
				Move on
			</button>
			<div role="dialog" aria-modal="true" aria-label="Modal">
				<button type="button">Inside modal</button>
			</div>
			<ToastStack />
		</div>
	);
};

describe('Toast', () => {
	it('uses role="status" for success and role="alert" for warning and error', () => {
		const { rerender } = render(
			<Toast message="Connected." tone="success" onDismiss={vi.fn()} />
		);
		expect(screen.getByRole('status').getAttribute('data-toast-tone')).toBe('success');

		rerender(<Toast message="Partial sync." tone="warning" onDismiss={vi.fn()} />);
		expect(screen.getByRole('alert').getAttribute('data-toast-tone')).toBe('warning');

		rerender(<Toast message="Failed." tone="error" onDismiss={vi.fn()} />);
		expect(screen.getByRole('alert').getAttribute('data-toast-tone')).toBe('error');
	});

	it('has no auto-dismiss timer on warning or error toasts', () => {
		vi.useFakeTimers();
		const onDismiss = vi.fn();
		const { rerender } = render(
			<Toast message="Warning message." tone="warning" onDismiss={onDismiss} />
		);
		act(() => {
			vi.advanceTimersByTime(60_000);
		});
		expect(onDismiss).not.toHaveBeenCalled();

		rerender(<Toast message="Error message." tone="error" onDismiss={onDismiss} />);
		act(() => {
			vi.advanceTimersByTime(60_000);
		});
		expect(onDismiss).not.toHaveBeenCalled();
	});

	it('dismisses via close button or press away, while ignoring presses inside modal dialogs', async () => {
		const user = userEvent.setup();
		const onDismiss = vi.fn();
		render(
			<div>
				<button type="button">Outside</button>
				<div role="dialog" aria-modal="true" aria-label="Modal">
					<button type="button">In modal</button>
				</div>
				<Toast message="Notice." tone="error" onDismiss={onDismiss} />
			</div>
		);

		fireEvent.pointerDown(screen.getByRole('button', { name: 'In modal' }));
		expect(onDismiss).not.toHaveBeenCalled();

		fireEvent.pointerDown(screen.getByRole('alert'));
		expect(onDismiss).not.toHaveBeenCalled();

		fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }));
		expect(onDismiss).toHaveBeenCalledTimes(1);

		await user.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(onDismiss).toHaveBeenCalledTimes(2);
	});

	it('stays through presses inside a panel the frame floats, a drawer or a sheet', () => {
		const onDismiss = vi.fn();
		render(
			<div>
				<PanelHost placement="drawer" open label="Move “Sketch”" onClose={vi.fn()}>
					<button type="button">In drawer</button>
				</PanelHost>
				<Toast message="Deleted." tone="success" onDismiss={onDismiss} />
			</div>
		);
		expect(
			screen.getByRole('dialog', { name: 'Move “Sketch”' }).getAttribute('aria-modal')
		).toBe('false');

		fireEvent.pointerDown(screen.getByRole('button', { name: 'In drawer' }));
		expect(onDismiss).not.toHaveBeenCalled();
	});

	it('supports link and button actions', async () => {
		const user = userEvent.setup();
		const onDismiss = vi.fn();
		const onChoose = vi.fn();
		const { rerender } = render(
			<Toast
				message="Refused."
				tone="error"
				action={{ label: 'Learn more', url: 'https://example.com' }}
				onDismiss={onDismiss}
			/>
		);
		const link = screen.getByRole('link', { name: 'Learn more' });
		expect(link.getAttribute('href')).toBe('https://example.com');
		expect(link.getAttribute('rel')).toBe('noreferrer');

		rerender(
			<Toast
				message="Action needed."
				tone="warning"
				action={{ label: 'Fix it', onChoose }}
				onDismiss={onDismiss}
			/>
		);
		await user.click(screen.getByRole('button', { name: 'Fix it' }));
		expect(onDismiss).toHaveBeenCalledTimes(1);
		expect(onChoose).toHaveBeenCalledTimes(1);
	});
});

describe('NoticesProvider and ToastStack', () => {
	it('shows passing and staying notices together and clears only passing on moveOn', async () => {
		const user = userEvent.setup();
		render(
			<NoticesProvider>
				<Harness />
			</NoticesProvider>
		);

		await user.click(screen.getByRole('button', { name: 'Say and keep' }));
		expect(screen.getByRole('status').textContent).toContain('Saved everywhere.');
		expect(screen.getByRole('alert').textContent).toContain('Import finished with errors.');

		fireEvent.click(screen.getByRole('button', { name: 'Move on' }));
		expect(screen.queryByRole('status')).toBeNull();
		expect(screen.getByRole('alert').textContent).toContain('Import finished with errors.');

		await user.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(screen.queryByRole('alert')).toBeNull();
	});
});

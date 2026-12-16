import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DeletedNotice, UNDO_WINDOW_MS } from '../../src/components/shell/DeletedNotice.js';

afterEach(() => {
	vi.useRealTimers();
});

describe('DeletedNotice', () => {
	it('says what went, offers it back, and goes by itself after the window', () => {
		vi.useFakeTimers();
		const onUndo = vi.fn();
		const onDismiss = vi.fn();
		render(<DeletedNotice message="“Plan” deleted." onUndo={onUndo} onDismiss={onDismiss} />);

		expect(screen.getByRole('status').textContent).toContain('“Plan” deleted.');
		fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
		expect(onUndo).toHaveBeenCalledTimes(1);

		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS);
		});
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});

	it('stays while the focus is in it, and while it keeps a failed undo', () => {
		vi.useFakeTimers();
		const onDismiss = vi.fn();
		const { rerender } = render(
			<DeletedNotice message="“Plan” deleted." onUndo={vi.fn()} onDismiss={onDismiss} />
		);
		fireEvent.focusIn(screen.getByRole('button', { name: 'Undo' }));
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS * 2);
		});
		expect(onDismiss).not.toHaveBeenCalled();

		rerender(
			<DeletedNotice
				message="“Plan” deleted."
				error="It could not be brought back."
				keep
				onUndo={vi.fn()}
				onDismiss={onDismiss}
			/>
		);
		fireEvent.focusOut(screen.getByRole('button', { name: 'Undo' }));
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS * 2);
		});
		expect(onDismiss).not.toHaveBeenCalled();
		expect(screen.getByRole('status').textContent).toContain('It could not be brought back.');

		fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});

	it('restarts the whole window once a resting mouse leaves', () => {
		vi.useFakeTimers();
		const onDismiss = vi.fn();
		render(<DeletedNotice message="“Plan” deleted." onUndo={vi.fn()} onDismiss={onDismiss} />);
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS - 1000);
		});
		fireEvent.pointerEnter(screen.getByRole('status'), { pointerType: 'mouse' });
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS * 2);
		});
		expect(onDismiss).not.toHaveBeenCalled();

		fireEvent.pointerLeave(screen.getByRole('status'), { pointerType: 'mouse' });
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS - 1);
		});
		expect(onDismiss).not.toHaveBeenCalled();
		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});

	it('is not held by a touch', () => {
		vi.useFakeTimers();
		const onDismiss = vi.fn();
		render(<DeletedNotice message="“Plan” deleted." onUndo={vi.fn()} onDismiss={onDismiss} />);
		fireEvent.pointerEnter(screen.getByRole('status'), { pointerType: 'touch' });
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS);
		});
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});

	it('restarts the whole window once it no longer keeps a failed undo', () => {
		vi.useFakeTimers();
		const onDismiss = vi.fn();
		const { rerender } = render(
			<DeletedNotice message="“Plan” deleted." keep onUndo={vi.fn()} onDismiss={onDismiss} />
		);
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS * 2);
		});
		expect(onDismiss).not.toHaveBeenCalled();

		rerender(
			<DeletedNotice message="“Plan” deleted." onUndo={vi.fn()} onDismiss={onDismiss} />
		);
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS - 1);
		});
		expect(onDismiss).not.toHaveBeenCalled();
		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});

	it('dismisses nothing once it has gone', () => {
		vi.useFakeTimers();
		const onDismiss = vi.fn();
		const { unmount } = render(
			<DeletedNotice message="“Plan” deleted." onUndo={vi.fn()} onDismiss={onDismiss} />
		);
		unmount();
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS * 2);
		});
		expect(onDismiss).not.toHaveBeenCalled();
	});
});

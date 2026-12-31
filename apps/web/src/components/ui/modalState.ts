import { cell } from '@skysa/storage';

const suspended = cell(0);

/**
 * Suspend canvas keyboard shortcuts and paste handling while a modal dialog is
 * open, returning an idempotent cleanup that restores them on close.
 */
export const suspendShortcuts = (): (() => void) => {
	suspended.current += 1;
	const released = cell(false);
	return () => {
		if (released.current) return;
		released.current = true;
		suspended.current = Math.max(0, suspended.current - 1);
	};
};

/** Whether a modal dialog currently holds focus and suspends canvas shortcuts. */
export const areShortcutsSuspended = (): boolean => suspended.current > 0;

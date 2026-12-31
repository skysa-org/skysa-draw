import { cell } from '@skysa/draw-core';
import { useLayoutEffect } from 'react';

/**
 * Shared shortcut-suspension counter for modal overlays (`PanelHost` with
 * `modal`). While any modal dialog is open, canvas and editor keyboard
 * shortcuts (`useEditorKeys`, `Viewport`) stay silent so keys pressed out of
 * habit cannot act on the canvas behind the dialog.
 *
 * Mounted-for-the-duration rather than toggled imperatively: the hold is
 * released by the same unmount that takes the dialog off the screen, so there
 * is no path on which a dialog closes and the keyboard stays deaf.
 */
const suspendedCount = cell(0);

/** Whether at least one modal overlay is currently holding global shortcuts. */
export const areShortcutsSuspended = (): boolean => suspendedCount.current > 0;

/**
 * Hold canvas and editor shortcuts for as long as `active` is true and this
 * component stays mounted. Layout effect closes the gap between commit and the
 * next discrete keyboard event.
 */
export const useSuspendShortcuts = (active = true): void => {
	useLayoutEffect(() => {
		if (!active) return undefined;
		suspendedCount.current += 1;
		return () => {
			suspendedCount.current = Math.max(0, suspendedCount.current - 1);
		};
	}, [active]);
};

import { useLatest } from '@skysa/client';
import { type RefObject, useCallback, useRef, useState } from 'react';

import type { MenuPoint } from '../../components/ui/ContextMenu.js';
import { useListener } from '../../hooks/useListener.js';
import type { Point } from '../geometry.js';
import { isTyping } from '../keys.js';
import { toScreen, type View } from './transform.js';

const isMenuKey = (event: KeyboardEvent): boolean =>
	event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);

const isShiftF10 = (event: KeyboardEvent): boolean =>
	event.key === 'F10' &&
	event.shiftKey &&
	!event.ctrlKey &&
	!event.metaKey &&
	!event.altKey &&
	!isTyping(event.target);

// https://w3c.github.io/pointerevents/#the-click-auxclick-and-contextmenu-events
const fromKeyboard = (event: MouseEvent, menuKey: boolean): boolean => {
	const { pointerType } = event as Partial<Pick<PointerEvent, 'pointerType'>>;
	return typeof pointerType === 'string' ? pointerType === '' : menuKey;
};

/**
 * Whether a `contextmenu` is the browser's long press of the finger now
 * drawing, held where it landed: Chrome on Android makes one of a finger
 * held still. That was never a stroke, and the menu opens in its place.
 */
export const isLongPress = (
	event: MouseEvent,
	stroke: number | undefined,
	still: boolean
): boolean => {
	const { pointerType, pointerId } = event as Partial<
		Pick<PointerEvent, 'pointerType' | 'pointerId'>
	>;
	return pointerType === 'touch' && pointerId === stroke && still;
};

type Rect = Readonly<{ left: number; top: number; width: number; height: number }>;

/**
 * Where a menu the keyboard opened goes, in the window: `center`, a point in
 * user units, through the view, or the middle of the canvas for none; kept
 * inside the canvas, so a selection scrolled out of sight still opens it in
 * view.
 */
export const keyboardPoint = (rect: Rect, view: View, center: Point | undefined): MenuPoint => {
	if (center === undefined) {
		return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
	}
	const [x, y] = toScreen(view, center.x, center.y);
	return {
		x: rect.left + Math.min(rect.width, Math.max(0, x)),
		y: rect.top + Math.min(rect.height, Math.max(0, y)),
	};
};

type CanvasMenuDeps = Readonly<{
	element: RefObject<HTMLElement | null>;
	keyboardAt: () => MenuPoint;
	mayOpen: (event: MouseEvent) => boolean;
}>;

export type CanvasMenu = Readonly<{
	/** Where the menu is open, or none. */
	at: MenuPoint | undefined;
	close: () => void;
	/**
	 * Whether the press now going down on the canvas found the menu open: it
	 * closes the menu, which does not keep the press from the canvas, and
	 * draws nothing. Read in the press's own handler.
	 */
	dismissing: () => boolean;
	attach: (target: HTMLElement) => () => void;
}>;

export const useCanvasMenu = ({ element, keyboardAt, mayOpen }: CanvasMenuDeps): CanvasMenu => {
	const [at, setAt] = useState<MenuPoint | undefined>(undefined);
	const open = useRef(false);
	const pressedOpen = useRef(false);
	const menuKey = useRef(false);

	const onContextMenu = useLatest((event: MouseEvent) => {
		event.preventDefault();
		if (!mayOpen(event)) return;
		open.current = true;
		setAt(
			fromKeyboard(event, menuKey.current)
				? keyboardAt()
				: { x: event.clientX, y: event.clientY }
		);
	});

	const onCanvasKey = useLatest((event: KeyboardEvent) => {
		if (!isShiftF10(event)) return;
		event.preventDefault();
		if (!mayOpen(new MouseEvent('contextmenu'))) return;
		open.current = true;
		setAt(keyboardAt());
	});

	useListener(
		'window',
		'keydown',
		(event) => {
			menuKey.current = isMenuKey(event);
		},
		{ capture: true }
	);
	useListener(
		'window',
		'pointerdown',
		(event) => {
			pressedOpen.current = open.current;
			const target = element.current;
			if (target !== null && event.composedPath().includes(target)) menuKey.current = false;
		},
		{ capture: true }
	);

	const attach = useCallback(
		(target: HTMLElement) => {
			const onMenu = (event: MouseEvent) => {
				onContextMenu()(event);
			};
			const onCanvasKeyDown = (event: KeyboardEvent) => {
				onCanvasKey()(event);
			};
			target.addEventListener('contextmenu', onMenu);
			target.addEventListener('keydown', onCanvasKeyDown);
			return () => {
				target.removeEventListener('contextmenu', onMenu);
				target.removeEventListener('keydown', onCanvasKeyDown);
			};
		},
		[onContextMenu, onCanvasKey]
	);

	const close = useCallback(() => {
		open.current = false;
		setAt(undefined);
	}, []);

	const dismissing = useCallback(() => pressedOpen.current, []);

	return { at, close, dismissing, attach };
};

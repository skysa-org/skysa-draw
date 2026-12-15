import { cell } from '@skysa/storage';
import {
	type CSSProperties,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
} from 'react';
import { createPortal } from 'react-dom';

import { blockPage } from './blockPage.js';
import { HAS_POPOVER, raise } from './MenuList.js';

/**
 * A cover over the whole window, in the top layer where the browser has one,
 * over every sheet and drawer: work under way's (`Applying`), a window out of
 * date's (`StaleTabGate`), and one settling as a new build takes over
 * (`UpdatePrompt`).
 *
 * A press on it that is not on a control of its own leaves the focus where
 * it is. Without `blocks` it holds every key, before anything else in the
 * page hears it, and gives the focus back as it goes where a press took it
 * all the same: it has no control of its own, and the page behind is not
 * inert. With `blocks` the page behind is blocked instead (`blockPage.ts`):
 * inert, its pastes and drops refused, and its keys kept from the page's
 * listeners and left to the browser, which presses the cover's own buttons.
 *
 * Either way, a listener on the window's capture phase put there before the
 * cover came still hears a key pressed: one that would act on what is
 * behind asks `covered` first (`viewport/areaTransform.ts`).
 */

/** The covers up, in the order they came. */
const up = cell<readonly Element[]>([]);

/** Whether a cover is up, so that a key heard before it is let go. */
export const covered = (): boolean => up.current.length > 0;

/** Every key, while a cover that does not block is up, before anything else in the page hears it. */
const holdKey = (event: KeyboardEvent): void => {
	event.preventDefault();
	event.stopImmediatePropagation();
};

/** Something in the cover that takes the focus: a press on it goes through. */
const CONTROL = 'button, [tabindex]';

/** A press on the cover but on a control of its own, which would take the focus out of it. */
const keepFocus = (event: PointerEvent<HTMLDivElement>): void => {
	const control = event.target instanceof Element ? event.target.closest(CONTROL) : null;
	if (control === null || !event.currentTarget.contains(control)) event.preventDefault();
};

export const Cover = ({
	className,
	style,
	blocks = false,
	children,
}: Readonly<{
	className: string;
	style?: CSSProperties;
	/** The page behind blocked (`blockPage.ts`), the cover's own buttons answering. */
	blocks?: boolean;
	children: ReactNode;
}>) => {
	const ref = useRef<HTMLDivElement>(null);

	// In the commit that puts it in the page, before a key or a press can
	// reach the page behind.
	useLayoutEffect(() => {
		const element = ref.current;
		if (element === null) return undefined;
		raise(element);
		up.current = [...up.current, element];
		const unblock = blocks ? blockPage(element) : undefined;
		return () => {
			unblock?.();
			up.current = up.current.filter((each) => each !== element);
		};
	}, [blocks]);

	// The window's capture phase comes before every other listener but those
	// put there earlier. Where a press took the focus all the same, it goes
	// back where it was.
	useEffect(() => {
		if (blocks) return undefined;
		const had = document.activeElement;
		window.addEventListener('keydown', holdKey, true);
		return () => {
			window.removeEventListener('keydown', holdKey, true);
			const lost =
				document.activeElement === null || document.activeElement === document.body;
			if (lost && had instanceof HTMLElement && had.isConnected) had.focus();
		};
	}, [blocks]);

	return createPortal(
		<div
			ref={ref}
			className={className}
			popover={HAS_POPOVER ? 'manual' : undefined}
			style={style}
			onPointerDown={keepFocus}
		>
			{children}
		</div>,
		document.body
	);
};

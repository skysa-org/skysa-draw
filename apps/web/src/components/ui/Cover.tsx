import { cell } from '@skysa/storage';
import { type CSSProperties, type PointerEvent, type ReactNode, useCallback } from 'react';
import { createPortal } from 'react-dom';

import { useListener } from '../../hooks/useListener.js';
import { blockPage } from './blockPage.js';
import { HAS_POPOVER, raise } from './MenuList.js';
import { useFocusReturn } from './useFocusReturn.js';

const up = cell<readonly Element[]>([]);

/** Whether a cover is up, so that a key heard before it is let go. */
export const covered = (): boolean => up.current.length > 0;

const holdKey = (event: KeyboardEvent): void => {
	event.preventDefault();
	event.stopImmediatePropagation();
};

const CONTROL = 'button, [tabindex]';

const keepFocus = (event: PointerEvent<HTMLDivElement>): void => {
	const control = event.target instanceof Element ? event.target.closest(CONTROL) : null;
	if (control === null || !event.currentTarget.contains(control)) event.preventDefault();
};

/**
 * A cover over the whole window, in the top layer where the browser has one.
 * Without `blocks` it holds every key before the page hears it and gives the
 * focus back where a press took it; with `blocks` the page behind is blocked
 * (`blockPage`) and the cover's own buttons answer.
 */
export const Cover = ({
	className,
	style,
	blocks = false,
	children,
}: Readonly<{
	className: string;
	style?: CSSProperties;
	blocks?: boolean;
	children: ReactNode;
}>) => {
	const ref = useCallback(
		(element: HTMLDivElement) => {
			raise(element);
			up.current = [...up.current, element];
			const unblock = blocks ? blockPage(element) : undefined;
			return () => {
				unblock?.();
				up.current = up.current.filter((each) => each !== element);
			};
		},
		[blocks]
	);

	useListener('window', 'keydown', holdKey, { capture: true, enabled: !blocks });
	useFocusReturn({ enabled: !blocks, onlyIfLost: true });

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

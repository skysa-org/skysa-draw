import { cell } from '@skysa/draw-core';
import { type PointerEvent, type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { t } from '../../i18n/t.js';
import { classes } from './classes.js';
import { useSuspendShortcuts } from './shortcutSuspension.js';

type Placement = 'sheet' | 'drawer' | 'dock';
type Side = 'start' | 'end';

/** How far down a sheet is let go before it closes rather than settling. */
const DISMISS_PX = 96;

/** The class every sheet and drawer has, by which the topmost one is found. */
const HOST = 'panel-host';

/** What can take keyboard focus inside a modal host, and so what Tab cycles through. */
const REACHABLE = [
	'input:not(:disabled):not([type="hidden"])',
	'textarea:not(:disabled)',
	'select:not(:disabled)',
	'button:not(:disabled)',
	'a[href]',
	'[tabindex]:not([tabindex="-1"])',
].join(', ');

/** Editable fields kept in sight when the visual viewport shrinks under a virtual keyboard. */
const FIELD = [
	'input:not(:disabled):not([type="hidden"])',
	'textarea:not(:disabled)',
	'select:not(:disabled)',
].join(', ');

/** The visual viewport, if the environment provides one (jsdom has `undefined`). */
const viewportOf = (): VisualViewport | null => window.visualViewport ?? null;

/**
 * Keeps a floating sheet or drawer fitted to `window.visualViewport` so an iOS
 * virtual keyboard covering the bottom of the layout viewport does not obscure
 * inputs or Apply/Cancel buttons. On resize, brings any focused field inside
 * the host back into view.
 */
const useFitViewport = (host: RefObject<HTMLDivElement | null>): void => {
	useEffect(() => {
		const view = viewportOf();
		const element = host.current;
		if (view === null || element === null) return undefined;
		const frame = cell(0);

		const fit = () => {
			const bottom = Math.max(0, window.innerHeight - (view.offsetTop + view.height));
			element.setAttribute('data-viewport-fit', '');
			element.style.setProperty('--viewport-top', `${String(view.offsetTop)}px`);
			element.style.setProperty('--viewport-height', `${String(view.height)}px`);
			element.style.setProperty('--viewport-bottom', `${String(bottom)}px`);
		};

		const reveal = () => {
			const active = document.activeElement;
			if (!(active instanceof HTMLElement)) return;
			if (element.contains(active) && active.matches(FIELD)) {
				// jsdom has no `scrollIntoView`; guard defensively.
				(active as Partial<Pick<HTMLElement, 'scrollIntoView'>>).scrollIntoView?.({
					block: 'nearest',
				});
			}
		};

		const resized = () => {
			fit();
			window.cancelAnimationFrame(frame.current);
			frame.current = window.requestAnimationFrame(reveal);
		};

		fit();
		view.addEventListener('resize', resized);
		view.addEventListener('scroll', fit);
		return () => {
			view.removeEventListener('resize', resized);
			view.removeEventListener('scroll', fit);
			window.cancelAnimationFrame(frame.current);
			element.removeAttribute('data-viewport-fit');
			element.style.removeProperty('--viewport-top');
			element.style.removeProperty('--viewport-height');
			element.style.removeProperty('--viewport-bottom');
		};
	}, [host]);
};

/**
 * The sheet's grab handle. Dragged up it makes the sheet taller, to
 * `--sheet-max`; dragged down it makes it shorter, and let go far enough down
 * it closes. The pointer is captured so a drag that leaves the handle still
 * ends on it. The sheet is the handle's parent, sized directly while the drag
 * lasts: a height in state would render the panel inside at every move.
 */
const SheetHandle = ({ onClose }: { onClose: () => void }) => {
	const drag = useRef<{ y: number; height: number } | undefined>(undefined);

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		const sheet = event.currentTarget.parentElement;
		if (sheet === null) return;
		drag.current = { y: event.clientY, height: sheet.offsetHeight };
		event.currentTarget.setPointerCapture(event.pointerId);
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const sheet = event.currentTarget.parentElement;
		if (sheet === null || drag.current === undefined) return;
		const height = drag.current.height - (event.clientY - drag.current.y);
		sheet.style.height = `${Math.max(0, height)}px`;
	};

	const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
		const from = drag.current;
		const sheet = event.currentTarget.parentElement;
		drag.current = undefined;
		if (sheet === null || from === undefined) return;
		const down = event.clientY - from.y;
		if (down > DISMISS_PX) {
			onClose();
			return;
		}
		// Let go a little way down, it settles back to its own height.
		if (down > 0) sheet.style.height = '';
	};

	return (
		<div
			className="sheet-handle"
			role="separator"
			aria-orientation="horizontal"
			aria-label={t('ui.sheetHandle')}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
		/>
	);
};

/**
 * A sheet or a drawer: a dialog over the canvas. Non-modal panels (layers,
 * color, library) leave `aria-modal="false"` and let canvas shortcuts keep
 * working; modal dialogs (`modal={true}`) set `aria-modal="true"`, trap Tab
 * focus within their reachable controls, and suspend global canvas shortcuts
 * while open. Focus moves in as it opens and goes back to what opened it as it
 * closes. In a portal, so no transform or overflow of the frame's can hold a
 * fixed box in.
 */
const Floating = ({
	placement,
	side,
	label,
	modal,
	role,
	busy,
	onClose,
	children,
}: {
	placement: 'sheet' | 'drawer';
	side: Side;
	label: string;
	modal: boolean;
	role: 'dialog' | 'alertdialog';
	busy: boolean;
	onClose: () => void;
	children: ReactNode;
}) => {
	const ref = useRef<HTMLDivElement>(null);

	useSuspendShortcuts(modal);
	useFitViewport(ref);

	useEffect(() => {
		const opener = document.activeElement;
		ref.current?.focus();
		return () => {
			if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
		};
	}, []);

	// Escape closes the one on top, and not when something inside it — a
	// field reverting, a menu closing — has already taken the key. Modal hosts
	// also trap Tab within their reachable elements so focus cannot escape to
	// the canvas behind the dialog.
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const element = ref.current;
			if (element === null || event.defaultPrevented) return;
			const hosts = document.querySelectorAll(`.${HOST}`);
			if (hosts[hosts.length - 1] !== element) return;

			if (event.key === 'Escape') {
				event.preventDefault();
				if (!busy) onClose();
				return;
			}

			if (!modal || event.key !== 'Tab') return;
			const reachable = [...element.querySelectorAll<HTMLElement>(REACHABLE)];
			event.preventDefault();
			if (reachable.length === 0) {
				element.focus();
				return;
			}
			const at = reachable.indexOf(document.activeElement as HTMLElement);
			const next =
				at === -1
					? event.shiftKey
						? reachable.length - 1
						: 0
					: (at + (event.shiftKey ? -1 : 1) + reachable.length) % reachable.length;
			reachable[next]?.focus();
		};
		document.addEventListener('keydown', onKeyDown);
		return () => document.removeEventListener('keydown', onKeyDown);
	}, [onClose, modal, busy]);

	return createPortal(
		<>
			{/* Escape and the handle close it for the keyboard and the screen reader; the backdrop is for a pointer. */}
			<div
				className="panel-backdrop"
				aria-hidden="true"
				onClick={() => {
					if (!busy) onClose();
				}}
			/>
			<div
				ref={ref}
				role={role}
				aria-modal={modal ? 'true' : 'false'}
				aria-label={label}
				tabIndex={-1}
				className={classes(
					HOST,
					`panel-${placement}`,
					placement === 'drawer' && `panel-drawer-${side}`
				)}
			>
				{placement === 'sheet' && !busy && <SheetHandle onClose={onClose} />}
				{children}
			</div>
		</>,
		document.body
	);
};

/**
 * Where the frame puts a panel (docs/ARCHITECTURE.md §7, "The interface"): a
 * sheet from the bottom on a compact window, a drawer over the canvas from
 * `side` on a medium one, a docked column in the flow on an expanded one. The
 * panel inside is the same whichever; only the host knows the size class,
 * and only through the frame, which chose the placement.
 */
export const PanelHost = ({
	placement,
	open,
	onClose,
	label,
	side = 'end',
	modal = false,
	role = 'dialog',
	busy = false,
	children,
}: {
	placement: Placement;
	open: boolean;
	onClose: () => void;
	label: string;
	side?: Side;
	modal?: boolean;
	role?: 'dialog' | 'alertdialog';
	busy?: boolean;
	children: ReactNode;
}) => {
	if (!open) return null;
	if (placement === 'dock') {
		return (
			<aside className="panel-dock" aria-label={label}>
				{children}
			</aside>
		);
	}
	return (
		<Floating
			placement={placement}
			side={side}
			label={label}
			modal={modal}
			role={role}
			busy={busy}
			onClose={onClose}
		>
			{children}
		</Floating>
	);
};

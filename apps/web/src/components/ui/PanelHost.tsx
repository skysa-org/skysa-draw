import { cell } from '@skysa/storage';
import { type PointerEvent, type ReactNode, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';

import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { useListener } from '../../hooks/useListener.js';
import { t } from '../../i18n/t.js';
import { type Cancel, nextFrame } from '../../lib/timers.js';
import { classes } from './classes.js';
import { suspendShortcuts } from './modalState.js';
import type { Floating as FloatingPlacement } from './placement.js';
import { useEscape } from './useEscape.js';
import { useFocusReturn } from './useFocusReturn.js';

type Placement = FloatingPlacement | 'dock';
type Side = 'start' | 'end';

const DISMISS_PX = 96;
const ROOM_PX = 12;

const HOST = 'panel-host';

const CANDIDATES = [
	'input:not(:disabled):not([type="hidden"])',
	'textarea:not(:disabled)',
	'select:not(:disabled)',
	'button:not(:disabled)',
	'a[href]',
	'[tabindex]',
].join(', ');

const isRadio = (element: HTMLElement): element is HTMLInputElement =>
	element instanceof HTMLInputElement && element.type === 'radio' && element.name !== '';

const isGroupStop = (radio: HTMLInputElement, all: readonly HTMLElement[]): boolean => {
	const group = all.filter(
		(each): each is HTMLInputElement => isRadio(each) && each.name === radio.name
	);
	const checked = group.find((each) => each.checked);
	return (checked ?? group[0]) === radio;
};

const sameStop = (stop: HTMLElement, active: HTMLElement): boolean =>
	stop === active || (isRadio(stop) && isRadio(active) && stop.name === active.name);

const stopIndexOf = (stops: readonly HTMLElement[], active: HTMLElement): number =>
	stops.findIndex((stop) => sameStop(stop, active));

const tabStops = (host: HTMLElement): HTMLElement[] => {
	const all = [...host.querySelectorAll<HTMLElement>(CANDIDATES)].filter(
		(element) => element.tabIndex >= 0 && element.closest('[hidden], [inert]') === null
	);
	return all.filter((element) => !isRadio(element) || isGroupStop(element, all));
};

const FIELD =
	'input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled)';

const isTopmostModal = (element: HTMLElement): boolean => {
	const modals = document.querySelectorAll('[aria-modal="true"]');
	return modals[modals.length - 1] === element;
};

const viewportOf = (): VisualViewport | null => window.visualViewport ?? null;

const scrollIntoViewIfSupported = (element: HTMLElement): void => {
	(element as Partial<Pick<HTMLElement, 'scrollIntoView'>>).scrollIntoView?.({
		block: 'nearest',
	});
};

const revealField = (body: HTMLElement, field: HTMLElement): void => {
	const box = body.getBoundingClientRect();
	if (box.height <= 0) {
		scrollIntoViewIfSupported(field);
		return;
	}
	const top = box.top + ROOM_PX;
	const bottom = box.bottom - ROOM_PX;
	const at = field.getBoundingClientRect();
	const below = at.bottom - bottom;
	const above = top - at.top;
	if (below > 0) {
		body.scrollBy({ top: Math.min(below, -above), behavior: 'instant' });
		return;
	}
	if (above > 0) body.scrollBy({ top: -above, behavior: 'instant' });
};

const fitSheetViewport = (element: HTMLElement): (() => void) => {
	const view = viewportOf();
	const frame = cell<Cancel | undefined>(undefined);
	const fit = () => {
		if (view === null) return;
		const bottom = Math.max(0, window.innerHeight - (view.height + view.offsetTop));
		element.style.setProperty('--viewport-bottom', `${String(bottom)}px`);
		element.style.setProperty('--viewport-height', `${String(view.height)}px`);
	};
	const reveal = () => {
		const active = document.activeElement;
		if (!(active instanceof HTMLElement)) return;
		if (!element.contains(active) || !active.matches(FIELD)) return;
		const body = element.querySelector<HTMLElement>('.panel-body');
		if (body !== null && body.contains(active)) {
			revealField(body, active);
			return;
		}
		scrollIntoViewIfSupported(active);
	};
	const resized = () => {
		fit();
		frame.current?.();
		frame.current = nextFrame(reveal);
	};
	fit();
	const target = view ?? window;
	target.addEventListener('resize', resized);
	view?.addEventListener('scroll', fit);
	return () => {
		target.removeEventListener('resize', resized);
		view?.removeEventListener('scroll', fit);
		frame.current?.();
	};
};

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

const Floating = ({
	placement,
	side,
	label,
	modal,
	onClose,
	children,
}: {
	placement: FloatingPlacement;
	side: Side;
	label: string;
	modal: boolean;
	onClose: () => void;
	children: ReactNode;
}) => {
	const ref = useRef<HTMLDivElement>(null);
	useFocusReturn({ timing: 'read-early' });

	useFocusOnMount(ref, { unlessInside: true });

	const setHost = useCallback(
		(element: HTMLDivElement) => {
			ref.current = element;
			const release = modal ? suspendShortcuts() : undefined;
			const stopViewport = placement === 'sheet' ? fitSheetViewport(element) : undefined;
			return () => {
				release?.();
				stopViewport?.();
				ref.current = null;
			};
		},
		[modal, placement]
	);

	useListener(
		'document',
		'keydown',
		(event) => {
			const element = ref.current;
			if (
				event.defaultPrevented ||
				event.key !== 'Tab' ||
				element === null ||
				!isTopmostModal(element)
			) {
				return;
			}
			const reachable = tabStops(element);
			if (reachable.length === 0) {
				event.preventDefault();
				element.focus();
				return;
			}
			const active = document.activeElement;
			const at = active instanceof HTMLElement ? stopIndexOf(reachable, active) : -1;
			const from = at === -1 && event.shiftKey ? 0 : at;
			const next = (from + (event.shiftKey ? -1 : 1) + reachable.length) % reachable.length;
			event.preventDefault();
			reachable[next]?.focus();
		},
		{ enabled: modal }
	);

	useEscape('document', onClose, {
		when: () => {
			const hosts = document.querySelectorAll(`.${HOST}`);
			return hosts[hosts.length - 1] === ref.current;
		},
	});

	return createPortal(
		<>
			<div className="panel-backdrop" aria-hidden="true" onClick={onClose} />
			<div
				ref={setHost}
				role="dialog"
				aria-modal={modal ? 'true' : 'false'}
				aria-label={label}
				tabIndex={-1}
				className={classes(
					HOST,
					`panel-${placement}`,
					placement === 'drawer' && `panel-drawer-${side}`
				)}
			>
				{placement === 'sheet' && <SheetHandle onClose={onClose} />}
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
	children,
}: {
	placement: Placement;
	open: boolean;
	onClose: () => void;
	label: string;
	side?: Side;
	modal?: boolean;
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
		<Floating placement={placement} side={side} label={label} modal={modal} onClose={onClose}>
			{children}
		</Floating>
	);
};

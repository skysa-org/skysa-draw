import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { enabledItems, MARGIN, type Place, raise } from './MenuList.js';

/**
 * Closed, or open with the focus to go to the first item, to the last (from
 * ArrowUp on a menu's button), or to the one chosen (a select's).
 */
export type Open = 'closed' | 'first' | 'last' | 'selected';

export type Align = 'start' | 'end';

/**
 * The side of its button a menu hangs from when the caller has not said: the
 * start, unless the menu would then run past the window's end, as one at the
 * end of a bar would.
 */
const alignFor = (root: HTMLElement, list: HTMLElement): Align => {
	const box = root.getBoundingClientRect();
	const width = list.offsetWidth;
	const overflows =
		getComputedStyle(root).direction === 'rtl'
			? box.right - width < 0
			: box.left + width > document.documentElement.clientWidth;
	return overflows ? 'end' : 'start';
};

/** Between the button and its menu, in CSS pixels. */
const GAP = 4;

/**
 * Where a menu in the top layer goes: under its button, on the side `align`
 * says, or over it where there is more room above than the menu needs below,
 * and never past the window's edges. A select's list is at least as wide as
 * its button (`matchWidth`), as the choice it shows is.
 */
const placeFor = (
	button: HTMLElement,
	list: HTMLElement,
	align: Align,
	matchWidth: boolean
): Place => {
	const box = button.getBoundingClientRect();
	const view = document.documentElement;
	const width = matchWidth ? Math.max(list.offsetWidth, box.width) : list.offsetWidth;
	const height = list.scrollHeight;
	const rtl = getComputedStyle(button).direction === 'rtl';
	const startsAtLeft = (align === 'start') !== rtl;
	const left = startsAtLeft ? box.left : box.right - width;
	const below = view.clientHeight - box.bottom - GAP - MARGIN;
	const above = box.top - GAP - MARGIN;
	const under = height <= below || below >= above;
	const room = Math.max(0, under ? below : above);
	return {
		top: under ? box.bottom + GAP : box.top - GAP - Math.min(height, room),
		left: Math.max(MARGIN, Math.min(left, view.clientWidth - width - MARGIN)),
		maxHeight: room,
		...(matchWidth ? { minWidth: box.width } : {}),
	};
};

/** The item the focus goes to as the list opens. */
const startFor = (list: HTMLElement, open: Exclude<Open, 'closed'>): HTMLElement | undefined => {
	const enabled = enabledItems(list);
	const chosen = enabled.find((item) => item.getAttribute('aria-selected') === 'true');
	const starts = { first: enabled[0], last: enabled.at(-1), selected: chosen ?? enabled[0] };
	return starts[open];
};

/**
 * What a list under a button shares, a menu's (`Menu`) and a select's
 * (`Select`), so that the two cannot come to differ: whether it is open, and
 * where the focus goes in it as it opens; where it sits, measured from its
 * button before it is painted, in the top layer (`raise`) so that no panel
 * that clips what overflows it, as the dock and a dialog do, cuts it off;
 * and what closes it besides its own keys, a press anywhere outside `root`,
 * or the page under it scrolling or the window changing size, rather than
 * float away from what opened it. `onClose` is the list's (`MenuList`): it
 * closes, and gives the focus back to the button unless Tab moved it on.
 */
export const useDropMenu = ({
	align,
	matchWidth = false,
}: Readonly<{ align?: Align; matchWidth?: boolean }> = {}) => {
	const [open, setOpen] = useState<Open>('closed');
	const [fitted, setFitted] = useState<Align>('start');
	const [place, setPlace] = useState<Place | undefined>(undefined);
	const root = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const list = useRef<HTMLDivElement>(null);

	// Measured before the menu is first painted, so it never shows on the wrong side.
	// Each opening is placed afresh, before it is painted, so a place kept from
	// the last one is never seen.
	useLayoutEffect(() => {
		if (open === 'closed') return;
		if (root.current === null || list.current === null || button.current === null) return;
		const side = align ?? alignFor(root.current, list.current);
		setFitted(side);
		setPlace(
			raise(list.current)
				? placeFor(button.current, list.current, side, matchWidth)
				: undefined
		);
	}, [open, align, matchWidth]);

	useEffect(() => {
		if (open === 'closed') return undefined;
		const onMoved = (event: Event) => {
			if (event.target instanceof Node && list.current?.contains(event.target)) return;
			setOpen('closed');
		};
		const onPointerDown = (event: Event) => {
			if (event.target instanceof Node && root.current?.contains(event.target)) return;
			setOpen('closed');
		};
		window.addEventListener('resize', onMoved);
		document.addEventListener('scroll', onMoved, true);
		document.addEventListener('pointerdown', onPointerDown);
		return () => {
			window.removeEventListener('resize', onMoved);
			document.removeEventListener('scroll', onMoved, true);
			document.removeEventListener('pointerdown', onPointerDown);
		};
	}, [open]);

	useEffect(() => {
		if (open === 'closed' || list.current === null) return;
		startFor(list.current, open)?.focus();
	}, [open]);

	// Placed, and so as tall as fits: the item the focus went to in view,
	// which the focus alone may not have brought there, coming before the
	// list was given its height.
	useEffect(() => {
		const focused = document.activeElement;
		if (place === undefined || !(focused instanceof HTMLElement)) return;
		if (list.current?.contains(focused) === true) focused.scrollIntoView({ block: 'nearest' });
	}, [place]);

	// The list gives the focus back before the item acts, so that an item
	// which opens something of its own is not then robbed of the focus it
	// took. Tab, given back the focus too before it acts, moves it on from
	// the button, to what comes after the menu, as the pattern has it,
	// rather than from an item gone with the list.
	const onClose = () => {
		setOpen('closed');
		button.current?.focus();
	};

	return { open, setOpen, fitted, place, root, button, list, onClose };
};

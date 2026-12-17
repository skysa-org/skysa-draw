import { setTimer } from '@skysa/client';
import {
	type CSSProperties,
	Fragment,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent,
	type ReactNode,
	type Ref,
	type RefObject,
	useCallback,
	useRef,
	useState,
} from 'react';

import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import type { Cancel } from '../../lib/timers.js';
import { classes } from './classes.js';
import { ICONS } from './icons.js';

export interface MenuItem {
	readonly id: string;
	readonly label: string;
	/**
	 * What choosing the item does. Every item has one, so that a list of them
	 * reads alike; an item with a `submenu` opens it instead, and its
	 * `onSelect` is never called.
	 */
	readonly onSelect: () => void;
	readonly disabled?: boolean;
	readonly shortcut?: string;
	/** An item that destroys something: drawn in `--bad`. */
	readonly danger?: boolean;
	/** A rule before this item, beginning a group of its own. */
	readonly separatorBefore?: boolean;
	/** What the item is drawn as, before its name, as a tool's icon in the tool bar's menus. */
	readonly icon?: ReactNode;
	/**
	 * Whether this is the one in force among the menu's choices, as the tool
	 * in hand among a tool group's: given, the item is a `menuitemradio` and
	 * says so, drawn as a pressed tool is.
	 */
	readonly checked?: boolean;
	/**
	 * A menu of its own, which this item opens beside it, as Photoshop's
	 * Image › Image Rotation does; the item's `onSelect` is not called. The
	 * item is drawn with a chevron at its end, and a disabled one does not
	 * open. What is in it is a menu's in every way: rules, icons, choices,
	 * disabled and destroying items, and submenus of its own.
	 */
	readonly submenu?: readonly MenuItem[];
}

/** Why a list asks to be closed: Escape, Tab, or an item chosen. */
export type Closing = 'escape' | 'tab' | 'choice';

/** Where a menu in the top layer sits: from the window's top left, and as tall as it may be. */
export type Place = Readonly<{ top: number; left: number; maxHeight: number; minWidth?: number }>;

/**
 * Where a menu placed by its own style sits, a menu at a point or a submenu,
 * and the point in it that it grows from: the one it was opened at, or the
 * side of it the item it opens from is on.
 */
export type Spot = Place & Readonly<{ position: 'fixed'; transformOrigin: string }>;

/** Between a menu and the window's edge, in CSS pixels. */
export const MARGIN = 8;

const OPEN_AFTER = 200;

const CLOSE_AFTER = 300;

/**
 * Whether the browser has the Popover API. jsdom has not, and yet hides an
 * element that asks for it, so the attribute is given only where it works:
 * by a menu, and by what else goes in the top layer (`Applying.tsx`).
 */
export const HAS_POPOVER =
	typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;

/**
 * Puts the menu in the top layer, out of every panel's overflow and over
 * everything, where the browser can; whether it could. Elsewhere the menu
 * stays where it is in the page. Once: a menu placed again while it is open
 * is open already, and some browsers throw on a second `showPopover`.
 */
export const raise = (list: HTMLElement): boolean => {
	if (!HAS_POPOVER) return false;
	if (!list.matches(':popover-open')) list.showPopover();
	return true;
};

/**
 * The items the arrow keys move among, a menu's or a select's: a disabled one
 * is read, but passed over, and so is a rule. The list's own, and not those
 * of a submenu open in it.
 */
export const enabledItems = (menu: HTMLElement): HTMLElement[] => [
	...menu.querySelectorAll<HTMLElement>(
		':scope > :is([role^="menuitem"], [role="option"]):not([aria-disabled="true"])'
	),
];

/** The first item that can be chosen, or the list itself where none can, so that Escape still closes it. */
export const firstChoosable = (menu: HTMLElement | SVGElement): HTMLElement | SVGElement =>
	menu instanceof HTMLElement ? (enabledItems(menu)[0] ?? menu) : menu;

const focusFirst = (menu: HTMLElement) => {
	firstChoosable(menu).focus();
};

const attach = <T,>(ref: Ref<T> | undefined, element: T): Cancel => {
	if (ref === undefined || ref === null) return () => undefined;
	if (typeof ref === 'function') {
		const cleanup = ref(element);
		return typeof cleanup === 'function'
			? cleanup
			: () => {
					ref(null);
				};
	}
	ref.current = element;
	return () => {
		ref.current = null;
	};
};

/** Two refs on one element, each let go its own way as the element goes. */
export const useBothRefs = <T,>(first: Ref<T> | undefined, second: Ref<T> | undefined) =>
	useCallback(
		(element: T) => {
			const held = [attach(first, element), attach(second, element)];
			return () => {
				held.forEach((letGo) => {
					letGo();
				});
			};
		},
		[first, second]
	);

const moveTo = (key: string, at: number, count: number): number | undefined => {
	if (key === 'Home') return 0;
	if (key === 'End') return count - 1;
	if (key === 'ArrowDown') return (at + 1) % count;
	if (key === 'ArrowUp') return at < 0 ? count - 1 : (at - 1 + count) % count;
	return undefined;
};

const TYPED_FOR = 500;

const typedTo = (labels: readonly string[], at: number, typed: string): number | undefined => {
	const repeated = typed === typed.charAt(0).repeat(typed.length);
	const sought = (repeated ? typed.charAt(0) : typed).toLocaleLowerCase();
	const from = repeated ? at + 1 : Math.max(at, 0);
	return labels
		.map((_, index) => (from + index) % labels.length)
		.find((index) => labels[index]?.toLocaleLowerCase().startsWith(sought) === true);
};

const opens = (item: MenuItem): boolean => item.submenu !== undefined && item.disabled !== true;

const roleOf = (item: MenuItem, parent: boolean, listbox: boolean) => {
	if (listbox) return 'option';
	return parent || item.checked === undefined ? 'menuitem' : 'menuitemradio';
};

const isRtl = (element: Element): boolean => getComputedStyle(element).direction === 'rtl';

const intoKey = (element: Element): string => (isRtl(element) ? 'ArrowLeft' : 'ArrowRight');

const outKey = (element: Element): string => (isRtl(element) ? 'ArrowRight' : 'ArrowLeft');

const across = (menu: DOMRect, width: number, end: number, rtl: boolean): number => {
	const right = { start: menu.right, room: end - menu.right };
	const left = { start: menu.left - width, room: menu.left - MARGIN };
	const [ahead, behind] = rtl ? [left, right] : [right, left];
	const fits = (start: number) => start >= MARGIN && start + width <= end;
	const side =
		fits(ahead.start) || (!fits(behind.start) && ahead.room >= behind.room) ? ahead : behind;
	return Math.max(MARGIN, Math.min(side.start, end - width));
};

const besideFor = (item: HTMLElement, list: HTMLElement): Spot => {
	const view = document.documentElement;
	const foot = view.clientHeight - MARGIN;
	const box = item.getBoundingClientRect();
	const width = list.offsetWidth;
	const menu = (item.parentElement ?? item).getBoundingClientRect();
	const left = across(menu, width, view.clientWidth - MARGIN, isRtl(item));
	const inset = list.clientTop + (Number.parseFloat(getComputedStyle(list).paddingTop) || 0);
	const top = Math.max(MARGIN, Math.min(box.top - inset, foot - list.scrollHeight));
	const fromLeft = left + width / 2 >= box.left + box.width / 2;
	return {
		position: 'fixed',
		top,
		left,
		maxHeight: Math.max(0, foot - top),
		transformOrigin: `${fromLeft ? 0 : width}px ${box.top - top}px`,
	};
};

const placedBeside = (
	from: RefObject<HTMLButtonElement | null>,
	list: HTMLElement
): Spot | undefined => {
	if (from.current === null) return undefined;
	raise(list);
	return besideFor(from.current, list);
};

const keepPress = (event: PointerEvent<HTMLDivElement>) => {
	event.stopPropagation();
};

const keepContextMenu = (event: MouseEvent<HTMLDivElement>) => {
	event.preventDefault();
	event.stopPropagation();
};

const ChevronIcon = ICONS.chevronRight;

const ItemFace = ({ item, keyId }: Readonly<{ item: MenuItem; keyId: string | undefined }>) => (
	<>
		{item.icon !== undefined && (
			<span className="menu-item-icon" aria-hidden="true">
				{item.icon}
			</span>
		)}
		<span className="menu-item-label">{item.label}</span>
		{item.shortcut !== undefined && (
			<kbd id={keyId} className="menu-shortcut" aria-hidden="true">
				{item.shortcut}
			</kbd>
		)}
		{item.submenu !== undefined && (
			<span className="menu-item-more" aria-hidden="true">
				<ChevronIcon size={16} />
			</span>
		)}
	</>
);

type Opened = Readonly<{ id: string; enter: boolean }>;

type OnClose = (why: Closing, event?: KeyboardEvent<HTMLDivElement>) => void;

type Kind = 'menu' | 'listbox';

const isTyped = (event: KeyboardEvent, searching: boolean): boolean =>
	event.key.length === 1 &&
	!event.ctrlKey &&
	!event.metaKey &&
	!event.altKey &&
	(event.key !== ' ' || searching);

/**
 * A menu's list, after the WAI-ARIA menu pattern
 * (https://www.w3.org/WAI/ARIA/apg/patterns/menubar/): the arrows move among
 * the items and wrap, Home and End go to the ends, Enter and Space choose
 * (the item is a button), Escape and Tab close. A disabled item is read but
 * passed over, as a rule is. Choosing closes the list and then lets the item
 * act, so that whatever the item opens of its own has the last word, the
 * focus among it. A key pressed in the list is the list's alone: no tool's
 * key, nor the editor's, nor the sheet's Escape, reaches past it.
 *
 * An item with a submenu is a `menuitem` that says it has a menu and whether
 * it is open. ArrowRight, or ArrowLeft in a right-to-left language, Enter,
 * Space and a press open it, with the focus on its first item; a mouse or a
 * pen resting on the item opens it after a moment, leaving the focus on the
 * item, and resting on another item closes it after a longer one, so that
 * going over to it on a slant does not. In the submenu, the arrow back and
 * Escape close it alone, the focus back on its item; a choice there closes
 * every list and then acts, and so does Tab, as here. It is this list again,
 * in the top layer beside its item (`Submenu`).
 *
 * Letters typed move the focus to the next item whose name begins with them
 * (`typedTo`), as in the pattern.
 *
 * A select's list (`kind` `listbox`) is the same list after the WAI-ARIA
 * select-only combobox pattern
 * (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/):
 * a `listbox` of `option`s, the one in force `aria-selected` and drawn as a
 * menu's checked item is. Its keys are a menu's, but for Tab, which chooses
 * the option focused before it closes the list and moves on, and Alt+ArrowUp,
 * which chooses it as Enter does.
 */
export const MenuList = ({
	ref,
	id,
	label,
	items,
	className,
	style,
	nested = false,
	kind = 'menu',
	onClose,
}: {
	ref: Ref<HTMLDivElement>;
	id: string;
	label: string;
	items: readonly MenuItem[];
	className?: string;
	style?: CSSProperties;
	nested?: boolean;
	kind?: Kind;
	onClose: OnClose;
}) => {
	const [opened, setOpened] = useState<Opened | undefined>(undefined);
	const from = useRef<HTMLButtonElement>(null);
	const sublist = useRef<HTMLDivElement>(null);
	const timer = useRef<Cancel | undefined>(undefined);
	const typed = useRef('');
	const typing = useRef<Cancel | undefined>(undefined);
	const listbox = kind === 'listbox';

	const wait = () => {
		timer.current?.();
	};

	const stop = useCallback(
		() => () => {
			timer.current?.();
			typing.current?.();
			typed.current = '';
		},
		[]
	);
	const root = useBothRefs(ref, stop);

	const closeSubmenu = () => {
		wait();
		if (sublist.current?.contains(document.activeElement) === true) from.current?.focus();
		setOpened(undefined);
	};

	const openSubmenu = (item: MenuItem, enter: boolean) => {
		wait();
		if (opened?.id !== item.id) {
			setOpened({ id: item.id, enter });
			return;
		}
		if (enter && sublist.current !== null) focusFirst(sublist.current);
	};

	const choose = (item: MenuItem) => {
		if (item.disabled === true) return;
		if (item.submenu !== undefined) {
			openSubmenu(item, true);
			return;
		}
		onClose('choice');
		item.onSelect();
	};

	const onSubmenuClose: OnClose = (why, event) => {
		if (why === 'escape') {
			closeSubmenu();
			return;
		}
		setOpened(undefined);
		onClose(why, event);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		event.stopPropagation();
		if (event.key === 'Escape' || (nested && event.key === outKey(event.currentTarget))) {
			event.preventDefault();
			onClose('escape', event);
			return;
		}
		const enabled = enabledItems(event.currentTarget);
		const at = enabled.findIndex((item) => item === event.target);
		const usable = items.filter((item) => item.disabled !== true);
		const focused = usable[at];
		if (event.key === 'Tab') {
			onClose('tab', event);
			if (listbox) focused?.onSelect();
			return;
		}
		if (listbox && event.altKey && event.key === 'ArrowUp' && focused !== undefined) {
			event.preventDefault();
			choose(focused);
			return;
		}
		if (enabled.length === 0) return;
		if (isTyped(event, typed.current !== '')) {
			event.preventDefault();
			typing.current?.();
			typed.current += event.key;
			typing.current = setTimer(() => {
				typed.current = '';
			}, TYPED_FOR);
			const found = typedTo(
				usable.map((item) => item.label),
				at,
				typed.current
			);
			if (found === undefined) return;
			closeSubmenu();
			enabled[found]?.focus();
			return;
		}
		const to = moveTo(event.key, at, enabled.length);
		if (to === undefined) return;
		event.preventDefault();
		closeSubmenu();
		enabled[to]?.focus();
	};

	const onItemKeyDown = (item: MenuItem) => (event: KeyboardEvent<HTMLButtonElement>) => {
		if (event.key !== intoKey(event.currentTarget) || !opens(item)) return;
		event.preventDefault();
		openSubmenu(item, true);
	};

	const onItemEnter = (item: MenuItem) => (event: PointerEvent<HTMLButtonElement>) => {
		wait();
		if (event.pointerType === 'touch' || opened?.id === item.id) return;
		const button = event.currentTarget;
		const after = opened === undefined ? OPEN_AFTER : CLOSE_AFTER;
		if (opens(item)) {
			timer.current = setTimer(() => {
				button.focus();
				openSubmenu(item, false);
			}, after);
			return;
		}
		if (opened !== undefined) timer.current = setTimer(closeSubmenu, after);
	};

	const onPointerOver = (event: PointerEvent<HTMLDivElement>) => {
		if (event.target instanceof Node && sublist.current?.contains(event.target) === true)
			wait();
	};

	return (
		<div
			ref={root}
			id={id}
			role={kind}
			aria-label={label}
			tabIndex={-1}
			popover={HAS_POPOVER ? 'manual' : undefined}
			style={style}
			className={classes('menu-list', className)}
			onKeyDown={onKeyDown}
			onPointerDown={keepPress}
			onPointerOver={onPointerOver}
			onPointerLeave={wait}
			onContextMenu={keepContextMenu}
		>
			{items.map((item, index) => {
				const keyId = item.shortcut === undefined ? undefined : `${id}-key-${index}`;
				const subId = `${id}-menu-${index}`;
				const parent = !listbox && item.submenu !== undefined;
				const open = opened?.id === item.id && opens(item);
				return (
					<Fragment key={item.id}>
						{item.separatorBefore === true && index > 0 && (
							<div role="separator" className="menu-separator" />
						)}
						<button
							ref={open ? from : undefined}
							type="button"
							role={roleOf(item, parent, listbox)}
							aria-checked={parent || listbox ? undefined : item.checked}
							aria-selected={listbox ? item.checked === true : undefined}
							aria-haspopup={parent ? 'menu' : undefined}
							aria-expanded={parent ? open : undefined}
							aria-controls={open ? subId : undefined}
							tabIndex={-1}
							className={classes(
								'menu-item',
								item.danger === true && 'menu-item-danger'
							)}
							aria-disabled={item.disabled === true || undefined}
							aria-describedby={keyId}
							onClick={() => choose(item)}
							onKeyDown={parent ? onItemKeyDown(item) : undefined}
							onPointerEnter={onItemEnter(item)}
						>
							<ItemFace item={item} keyId={keyId} />
						</button>
						{open && item.submenu !== undefined && (
							<Submenu
								listRef={sublist}
								from={from}
								id={subId}
								label={item.label}
								items={item.submenu}
								enter={opened.enter}
								onClose={onSubmenuClose}
							/>
						)}
					</Fragment>
				);
			})}
		</div>
	);
};

const Submenu = ({
	listRef,
	from,
	id,
	label,
	items,
	enter,
	onClose,
}: Readonly<{
	listRef: RefObject<HTMLDivElement | null>;
	from: RefObject<HTMLButtonElement | null>;
	id: string;
	label: string;
	items: readonly MenuItem[];
	enter: boolean;
	onClose: OnClose;
}>) => {
	const [spot, setSpot] = useState<Spot | undefined>(undefined);

	const place = useCallback(
		(list: HTMLDivElement) => {
			const spot = placedBeside(from, list);
			if (spot !== undefined) setSpot(spot);
			return () => undefined;
		},
		[from]
	);
	const ref = useBothRefs(listRef, place);

	useFocusOnMount(listRef, { enabled: enter, pick: firstChoosable });

	return (
		<MenuList
			ref={ref}
			id={id}
			label={label}
			items={items}
			nested
			style={spot}
			className="menu-submenu"
			onClose={onClose}
		/>
	);
};

import {
	type HistoryState,
	type RouterHistory,
	useRouter,
	useRouterState,
} from '@tanstack/react-router';
import { useCallback, useMemo } from 'react';

import type { LibraryPane } from '../../components/shell/PathBar.js';

/**
 * What is open over the place, as the history entry holds it, so that Back
 * puts it away rather than leaving the page (docs/ARCHITECTURE.md §7, "Where
 * the user is, in the URL"; docs/decisions/0010-the-address-and-thumbnails.md):
 * the editor's library drawer, and the panel a step of the path bar opens,
 * the sources or the folders. Adapted from skysa-notes' `routes/panel.ts` (at
 * 2e8d6a3), where a compact window's dropdowns are held the same way.
 *
 * Opened over nothing, each is a step pushed, and the entry says so
 * (`opened`, the layers in the order their steps were pushed), so Back puts
 * the last away: the panel, then the drawer under it. Put away any other way
 * — its step, Escape, a press of its close button — it is Back where its
 * opening made the entry, so a panel opened and put away leaves no step
 * behind, and taken out of the entry in place where it did not. A panel
 * swapped for the other takes its place.
 *
 * A step to another place from inside one (`unwind`) first goes Back past
 * every step they made, and then is pushed, so the place it leaves is the
 * entry Back comes to, with nothing open over it.
 */

/** An entry's state as the history hands it back, its key and its index with it. */
type EntryState = RouterHistory['location']['state'];

/** What is open over a place: the drawer, the panel, or the panel in the drawer. */
type Layer = 'drawer' | 'pane';

declare module '@tanstack/react-router' {
	interface HistoryState {
		/** The editor's library drawer is open. */
		drawer?: true;
		/** A step of the path bar has its panel open. */
		pane?: LibraryPane;
		/** The layers whose opening pushed an entry, from the first to the last. */
		opened?: readonly Layer[];
	}
}

/** What an entry holds open: anything can be in `history.state`, so taken only in the shape written here. */
export interface HeldLayers {
	readonly drawer: boolean;
	readonly pane: LibraryPane | null;
	readonly opened: readonly Layer[];
}

const PANES: readonly LibraryPane[] = ['sources', 'folders'];
const LAYERS: readonly Layer[] = ['drawer', 'pane'];

const heldLayers = (state: unknown): HeldLayers => {
	if (typeof state !== 'object' || state === null)
		return { drawer: false, pane: null, opened: [] };
	const { drawer, pane, opened } = state as Record<string, unknown>;
	return {
		drawer: drawer === true,
		pane: PANES.find((each) => each === pane) ?? null,
		opened: Array.isArray(opened)
			? opened.filter((each): each is Layer => LAYERS.some((layer) => layer === each))
			: [],
	};
};

/** The entry's state without anything open over its place. */
const bare = (state: EntryState): HistoryState => {
	const { drawer: _drawer, pane: _pane, opened: _opened, ...rest } = state;
	return rest;
};

/** The entry's position in the tab's history, which says how far Back can go. */
const indexOf = (state: EntryState): number => state.__TSR_index;

/** Back `steps` entries, resolving once the history has landed. */
const goBack = (history: RouterHistory, steps: number): Promise<void> =>
	steps <= 0
		? Promise.resolve()
		: new Promise((landed) => {
				const stop = history.subscribe(() => {
					stop();
					landed();
				});
				history.go(-steps);
			});

/** The entry's state with what `layers` says open, the steps that pushed it kept. */
const withLayers = (
	state: EntryState,
	drawer: boolean,
	pane: LibraryPane | null,
	opened: readonly Layer[]
): HistoryState => ({
	...bare(state),
	...(drawer ? { drawer: true } : {}),
	...(pane === null ? {} : { pane }),
	...(opened.length === 0 ? {} : { opened }),
});

/**
 * Open `layer` (with the panel named) over the entry's place: a step pushed,
 * or one swapped in place. `inPlace` opens it in the entry itself, not as a
 * step: for a panel the address asked for, whose entry before is the address
 * still asking, which Back would only open it again from.
 */
const open = (
	history: RouterHistory,
	layer: Layer,
	pane: LibraryPane | null,
	inPlace = false
): void => {
	const { href, state } = history.location;
	const held = heldLayers(state);
	const drawer = layer === 'drawer' || held.drawer;
	const nextPane = layer === 'pane' ? pane : held.pane;
	const already = layer === 'drawer' ? held.drawer : held.pane !== null;
	if (already || inPlace) {
		if (nextPane !== held.pane || drawer !== held.drawer) {
			history.replace(href, withLayers(state, drawer, nextPane, held.opened));
		}
		return;
	}
	history.push(href, withLayers(state, drawer, nextPane, [...held.opened, layer]));
};

/**
 * Put `layer` away, and what is open inside it (the drawer takes its panel
 * with it): Back past the steps that opened them, as far as the history has
 * them, and whatever is still open on the entry landed on taken out of it.
 */
const shutNow = async (history: RouterHistory, layer: Layer): Promise<void> => {
	const held = heldLayers(history.location.state);
	if (layer === 'drawer' ? !held.drawer && held.pane === null : held.pane === null) return;
	const from = layer === 'drawer' ? 0 : held.opened.indexOf('pane');
	const steps =
		layer === 'drawer' ? held.opened.length : from === -1 ? 0 : held.opened.length - from;
	await goBack(history, Math.min(steps, indexOf(history.location.state)));
	const landed = history.location;
	const left = heldLayers(landed.state);
	const drawer = layer === 'drawer' ? false : left.drawer;
	if (left.drawer === drawer && left.pane === null) return;
	history.replace(landed.href, withLayers(landed.state, drawer, null, left.opened));
};

/**
 * The put-away going on in each history, if one is: a second asked before the
 * first has landed waits for it and then looks again, rather than reading the
 * entry Back is leaving and going Back past the place as well.
 */
const shutting = new WeakMap<RouterHistory, Promise<void>>();

const shut = (history: RouterHistory, layer: Layer): Promise<void> => {
	const before = shutting.get(history) ?? Promise.resolve();
	const next = before.then(() => shutNow(history, layer));
	const settled = next.catch(() => undefined);
	shutting.set(history, settled);
	void settled.then(() => {
		if (shutting.get(history) === settled) shutting.delete(history);
	});
	return next;
};

/**
 * Before a step to another place: everything open over this one put away, so
 * the step is pushed after the place itself, which Back then comes to.
 */
export const unwind = (history: RouterHistory): Promise<void> => shut(history, 'drawer');

/**
 * The drawer and the panel the entry in front holds open, and the ways to open
 * and put away each, in the history (above). Each is stable, so a component's
 * effect can ask to put a panel away without running again for it.
 */
export const useLayers = () => {
	const router = useRouter();
	const state = useRouterState({ select: (current) => current.location.state });
	const held = useMemo(() => heldLayers(state), [state]);
	const setPane = useCallback(
		(pane: LibraryPane | null, how?: Readonly<{ inPlace?: boolean }>) => {
			if (pane === null) void shut(router.history, 'pane');
			else open(router.history, 'pane', pane, how?.inPlace === true);
		},
		[router]
	);
	const setDrawer = useCallback(
		(drawerOpen: boolean) => {
			if (drawerOpen) open(router.history, 'drawer', null);
			else void shut(router.history, 'drawer');
		},
		[router]
	);
	return { drawer: held.drawer, pane: held.pane, setPane, setDrawer };
};

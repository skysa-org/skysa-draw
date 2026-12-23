import {
	type HistoryState,
	type RouterHistory,
	useRouter,
	useRouterState,
} from '@tanstack/react-router';
import { useCallback, useMemo } from 'react';

import type { LibraryPane } from '../../components/shell/PathBar.js';

type EntryState = RouterHistory['location']['state'];

type Layer = 'drawer' | 'pane';

declare module '@tanstack/react-router' {
	interface HistoryState {
		drawer?: true;
		pane?: LibraryPane;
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

const bare = (state: EntryState): HistoryState => {
	const { drawer: _drawer, pane: _pane, opened: _opened, ...rest } = state;
	return rest;
};

const indexOf = (state: EntryState): number => state.__TSR_index;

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

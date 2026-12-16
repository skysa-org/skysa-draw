import { useRouter, useRouterState } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { showConnection } from '../../store/connection.js';
import { useDb } from '../../store/database.js';
import { unwind } from './panel.js';
import { fragmentOf, type Place, placeHash, readPlaceHash } from './place.js';

/** How a place is gone to: a step of the user's own, pushed, or put in place of the entry. */
export type Go = (place: Place, how?: Readonly<{ replace?: boolean }>) => Promise<void>;

/**
 * The place the address names (`place.ts`), kept in step with the source
 * showing (docs/ARCHITECTURE.md §7, "Where the user is, in the URL"):
 *
 * - **The address changed** — Back, Forward, a link, the app opened — and
 *   names another source: that source is shown (`showConnection`), the one
 *   way a source comes to show, as its tab does. One this device does not
 *   have is not shown, and the address is put right to the source showing.
 * - **The source showing changed** — its tab, the sources' panel, a search
 *   answer, another window — under an address that still names the one
 *   before: the new source is a step pushed, so Back comes to the place left
 *   in the other, and shows it again.
 * - **The address names no source**: the one showing is written in, in place.
 *
 * `settled` is whether the address is the source showing's: until it is, the
 * folder and the drawing it names are another source's, and nothing is shown
 * for them.
 *
 * `go` goes somewhere: a step is pushed after everything open over the place
 * is put away (`unwind`), and a correction replaces the entry, keeping what is
 * open over it. Whatever the query holds is another page's message, read and
 * taken out on its own, and stays.
 */
export const useAddress = (showing: string | undefined) => {
	const db = useDb();
	const router = useRouter();
	const href = useRouterState({ select: (state) => state.location.href });
	const place = useMemo(() => readPlaceHash(fragmentOf(href)), [href]);

	const go = useCallback<Go>(
		async (next, { replace = false } = {}) => {
			if (!replace) await unwind(router.history);
			// Through the history itself, not the router's `navigate`, which
			// takes two addresses that differ by a closing slash for one, and
			// `#c1` (a source) and `#c1/` (its top) are two places.
			const { pathname, search, state } = router.history.location;
			const hash = placeHash(next);
			const href = `${pathname}${search}${hash === '' ? '' : `#${hash}`}`;
			if (replace) router.history.replace(href, state);
			else router.history.push(href, {});
		},
		[router]
	);

	// The address's source and the source showing as the last run saw them,
	// to tell which of the two has moved.
	const seen = useRef<Readonly<{ source: string | undefined; showing: string }> | undefined>(
		undefined
	);
	// The source this hook asked to show and that has not shown yet: its
	// landing is the hook's own doing, not a switch from outside, even once
	// the address has moved on (Back, then Forward before it landed).
	const asking = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (showing === undefined) return;
		const was = seen.current;
		seen.current = { source: place.source, showing };
		const ask = (source: string) => {
			asking.current = source;
			void showConnection(db, source).then(
				(shown) => {
					if (shown) return;
					if (asking.current === source) asking.current = undefined;
					if (seen.current?.source === source) {
						void go({ source: showing }, { replace: true });
					}
				},
				() => {
					// Not shown, so nothing of the hook's is still to land.
					if (asking.current === source) asking.current = undefined;
				}
			);
		};
		if (place.source === undefined) {
			void go({ ...place, source: showing }, { replace: true });
			return;
		}
		if (place.source === showing) {
			if (asking.current === showing) asking.current = undefined;
			return;
		}
		if (was !== undefined && was.showing !== showing && was.source === place.source) {
			if (asking.current === showing) {
				// What this hook asked for landed after the address left it:
				// the address's source is shown in its place, no step pushed.
				ask(place.source);
				return;
			}
			// A switch from outside: whatever the hook asked for is overtaken.
			asking.current = undefined;
			void go({ source: showing });
			return;
		}
		ask(place.source);
		// Asked again only as either source changes: the rest of the place is
		// read as it is then.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [db, place.source, showing, go]);

	const settled = place.source === undefined || place.source === showing;
	return { place, settled, go };
};

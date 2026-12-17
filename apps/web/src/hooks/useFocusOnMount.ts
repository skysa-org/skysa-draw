import { useLatest } from '@skysa/client';
import { type RefObject, useEffect } from 'react';

/** What can be focused here. */
type Focusable = HTMLElement | SVGElement;

/**
 * Focus `target` as it appears, and again each time `on` changes, while
 * `enabled`. With `pick`, the element it picks in `target` instead, and
 * nothing where it picks none; with `unlessInside`, not where the focus is
 * already in `target`; with `select`, a field's text selected too.
 *
 * A passive effect, deliberately: it runs after every layout step of the
 * same commit, a parent's `showPopover` and `Cover`'s `blockPage`, which a
 * child's ref callback runs before. It runs after `useFocusReturn`'s read of
 * where the focus was only where that read is in the same component and
 * called first, or is timed `read-early` or `early`.
 */
export const useFocusOnMount = (
	target: RefObject<Focusable | null>,
	{
		enabled = true,
		on,
		select = false,
		unlessInside = false,
		pick,
	}: Readonly<{
		enabled?: boolean;
		on?: unknown;
		select?: boolean;
		unlessInside?: boolean;
		pick?: (root: Focusable) => Focusable | null | undefined;
	}> = {}
): void => {
	const picked = useLatest(pick);
	useEffect(() => {
		const root = target.current;
		if (!enabled || root === null) return;
		if (unlessInside && root.contains(document.activeElement)) return;
		const choose = picked();
		const element = choose === undefined ? root : choose(root);
		if (element === null || element === undefined) return;
		element.focus();
		if (
			select &&
			(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
		)
			element.select();
	}, [target, enabled, on, select, unlessInside, picked]);
};

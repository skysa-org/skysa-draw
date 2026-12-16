import { type RefObject, useEffect } from 'react';

import { useLatest } from '../../hooks/useLatest.js';

/**
 * Where Escape is listened for. Which one is deliberate in each caller, as it
 * decides who hears the key first: an element hears it as it bubbles up from
 * inside, but before React's handlers inside it, which React hears at its
 * root; the body after everything in the page has had it, React's handlers
 * as well; the document after the body.
 */
export type EscapeTarget = RefObject<Element | null> | 'document' | 'body';

const resolve = (target: EscapeTarget): EventTarget | null => {
	if (target === 'document') return document;
	if (target === 'body') return document.body;
	return target.current;
};

/** A key event, the DOM's or React's: all that taking Escape needs of it. */
type EscapeKey = Pick<KeyboardEvent, 'key' | 'defaultPrevented' | 'preventDefault'>;

/**
 * Escape puts something away: a panel, a question, a popover. Not when
 * something nearer the focus, a field going back or a menu closing, has
 * already taken the key and said so with `preventDefault`; and not where
 * `ours` says it is not this one's. Otherwise the key is taken,
 * `preventDefault`, so that what hears it after does not close as well, and
 * `onEscape` is called. For an element's own `onKeyDown` in React, which
 * hears the key after everything inside it has, React's handlers as well
 * (`Question`); `useEscape` for a listener.
 */
export const takeEscape = (
	event: EscapeKey,
	onEscape: () => void,
	ours: () => boolean = () => true
): void => {
	if (event.key !== 'Escape' || event.defaultPrevented || !ours()) return;
	event.preventDefault();
	onEscape();
};

/**
 * `takeEscape` from a listener on `target`, while `enabled`: for a key that
 * must be heard where React's own handlers are not, on the body after them
 * all, or on the document after the body. With `inside`, only a key from in
 * that element, as a listener on the body hears every key in the page; with
 * `when`, asked as the key comes, only one it says is this one's, as when
 * it is the topmost of several. An element `target` is read as the listener
 * is put on.
 */
export const useEscape = (
	target: EscapeTarget,
	onEscape: () => void,
	{
		enabled = true,
		inside,
		when,
	}: Readonly<{
		enabled?: boolean;
		inside?: RefObject<Element | null>;
		when?: (event: KeyboardEvent) => boolean;
	}> = {}
): void => {
	const escape = useLatest(onEscape);
	const ours = useLatest(when);
	useEffect(() => {
		const element = enabled ? resolve(target) : null;
		if (element === null) return undefined;
		const onKeyDown = (event: Event) => {
			if (!(event instanceof KeyboardEvent)) return;
			const from = event.target;
			const within = () =>
				inside === undefined ||
				(from instanceof Node && inside.current?.contains(from) === true);
			takeEscape(
				event,
				() => {
					escape.current();
				},
				() => within() && ours.current?.(event) !== false
			);
		};
		element.addEventListener('keydown', onKeyDown);
		return () => {
			element.removeEventListener('keydown', onKeyDown);
		};
	}, [target, enabled, inside, escape, ours]);
};

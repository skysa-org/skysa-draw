import { useEffect } from 'react';

import { useLatest } from './useLatest.js';

/** How a listener is put on: while `enabled`, in the capture phase, passive. */
type ListenerOptions = Readonly<{ enabled?: boolean; capture?: boolean; passive?: boolean }>;

/** The targets a listener can be put on by name: the page's own, which no element carries. */
type Where = 'window' | 'document' | 'body';

const targetOf = (where: Where): EventTarget => {
	if (where === 'window') return window;
	if (where === 'document') return document;
	return document.body;
};

type UseListener = {
	<K extends keyof WindowEventMap>(
		where: 'window',
		type: K,
		handler: (event: WindowEventMap[K]) => void,
		options?: ListenerOptions
	): void;
	<K extends keyof DocumentEventMap>(
		where: 'document',
		type: K,
		handler: (event: DocumentEventMap[K]) => void,
		options?: ListenerOptions
	): void;
	<K extends keyof HTMLElementEventMap>(
		where: 'body',
		type: K,
		handler: (event: HTMLElementEventMap[K]) => void,
		options?: ListenerOptions
	): void;
	<K extends keyof DocumentEventMap & keyof HTMLElementEventMap>(
		where: 'document' | 'body',
		type: K,
		handler: (event: DocumentEventMap[K] & HTMLElementEventMap[K]) => void,
		options?: ListenerOptions
	): void;
	(where: Where, type: string, handler: (event: Event) => void, options?: ListenerOptions): void;
};

/**
 * `handler` for each `type` event on the window, the document or the body,
 * for as long as the component is in the page and `enabled`. The handler is
 * always the one last rendered, and a new one does not put the listener on
 * again; the target is a name, so an element's listener is never put on
 * here, but in React's props or a ref callback.
 */
export const useListener: UseListener = (
	where: Where,
	type: string,
	handler: (event: Event) => void,
	{ enabled = true, capture = false, passive }: ListenerOptions = {}
): void => {
	const latest = useLatest(handler);
	useEffect(() => {
		if (!enabled) return undefined;
		const target = targetOf(where);
		const listener = (event: Event) => {
			latest.current(event);
		};
		target.addEventListener(type, listener, {
			capture,
			...(passive === undefined ? {} : { passive }),
		});
		return () => {
			target.removeEventListener(type, listener, { capture });
		};
	}, [where, type, enabled, capture, passive, latest]);
};

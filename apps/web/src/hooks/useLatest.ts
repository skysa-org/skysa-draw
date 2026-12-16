import { type RefObject, useInsertionEffect, useRef } from 'react';

/**
 * A ref that holds the last `value` rendered, for a callback or a value read
 * later — in an editor's handler, a timer, an effect that must not re-run on
 * it — without being stale (skysa-notes #457). Written at insertion time,
 * before any layout effect or ref callback of the same commit, a child's
 * included, reads it.
 *
 * Read `.current` where it is used, never once at render: what a render reads
 * is the value before it. A cleanup reads the value being entered, not the
 * one being left: one that must act on what it set up uses what it closed over.
 */
export const useLatest = <T>(value: T): Readonly<RefObject<T>> => {
	const latest = useRef(value);
	useInsertionEffect(() => {
		latest.current = value;
	}, [value]);
	return latest;
};

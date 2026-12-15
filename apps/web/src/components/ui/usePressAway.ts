import { type RefObject, useEffect } from 'react';

import { useLatest } from '../../hooks/useLatest.js';

/**
 * A press anywhere outside `refs`: for a list that goes when the user presses
 * somewhere else (the search's, `components/search/SearchField.tsx`).
 * `pointerdown`, so it answers without waiting to see whether the press
 * becomes a click; listened for from an effect, so the press that put the
 * list there has finished before it listens, and only while `enabled`.
 * Ported from skysa-notes' `components/ui/usePressAway.ts` (at 2e8d6a3), less
 * the options only its other lists use.
 */
export const usePressAway = (
	refs: readonly RefObject<Element | null>[],
	onAway: () => void,
	enabled: boolean
): void => {
	const latestRefs = useLatest(refs);
	const away = useLatest(onAway);
	useEffect(() => {
		if (!enabled) return undefined;
		const onPress = (event: PointerEvent) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			if (latestRefs.current.some((ref) => ref.current?.contains(target) === true)) return;
			away.current();
		};
		document.addEventListener('pointerdown', onPress);
		return () => {
			document.removeEventListener('pointerdown', onPress);
		};
	}, [enabled, latestRefs, away]);
};

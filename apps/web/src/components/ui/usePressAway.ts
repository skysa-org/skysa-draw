import { type RefObject, useEffect } from 'react';

import { useLatest } from '../../hooks/useLatest.js';

/**
 * A press anywhere outside `refs`: for a list or a popover that goes when the
 * user presses somewhere else (the search's, a button's menu, a context menu,
 * the `+`'s popover). `pointerdown`, so it answers without waiting to see
 * whether the press becomes a click; listened for from an effect, so the
 * press that put the list there has finished before it listens, and only
 * while `enabled`.
 *
 * Inside is told by the press's path, not its target, which a shadow root
 * retargets to its host: a press in the canvas's shadow root is inside a menu
 * that is in it too. `capture` listens in the capture phase, before the
 * canvas or anything else that may keep a press to itself, so that such a
 * press still counts as one outside; which phase is the caller's to say.
 * Ported from skysa-notes' `components/ui/usePressAway.ts` (at 2e8d6a3), less
 * the options only its other lists use.
 */
export const usePressAway = (
	refs: readonly RefObject<Element | null>[],
	onAway: () => void,
	enabled: boolean,
	{ capture = false }: Readonly<{ capture?: boolean }> = {}
): void => {
	const latestRefs = useLatest(refs);
	const away = useLatest(onAway);
	useEffect(() => {
		if (!enabled) return undefined;
		const onPress = (event: PointerEvent) => {
			const path = event.composedPath();
			const inside = (ref: RefObject<Element | null>) =>
				ref.current !== null && path.includes(ref.current);
			if (latestRefs.current.some(inside)) return;
			away.current();
		};
		document.addEventListener('pointerdown', onPress, capture);
		return () => {
			document.removeEventListener('pointerdown', onPress, capture);
		};
	}, [enabled, capture, latestRefs, away]);
};

import { useCallback, useRef } from 'react';

/**
 * For a list whose highlight follows the pointer as well as the arrow keys —
 * the search's (`components/search/SearchField.tsx`) — so the pointer is the
 * list's hover and only one row is ever lit, the one Enter opens. Hands back
 * a test for each `mousemove` on a row: is it the pointer moving?
 *
 * Ported from skysa-notes' `components/ui/usePointerMoved.ts` (at 2e8d6a3).
 * A move, not the pointer coming in: the arrows scroll the list under a
 * pointer standing still, and the browser tells the row slid under it that
 * the pointer came in, or that it moved. So the test is where the pointer is
 * against where the last move left it; the first move only says where it is.
 */
export const usePointerMoved = (): ((event: { clientX: number; clientY: number }) => boolean) => {
	const last = useRef<{ x: number; y: number } | undefined>(undefined);
	return useCallback(({ clientX: x, clientY: y }) => {
		const was = last.current;
		last.current = { x, y };
		return was !== undefined && (was.x !== x || was.y !== y);
	}, []);
};

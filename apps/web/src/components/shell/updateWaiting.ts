import { cell } from '@skysa/storage';

/**
 * How a window takes the new build whose worker is waiting, while one is:
 * the new build's bar's Reload (`UpdatePrompt`), which has the worker take
 * over and every window that offered it reload into it, the drawing written
 * first. A reload of the page's own would be answered by the worker in
 * control, which serves the build the window has, so long as the new one
 * waits: a window out of date because another loaded the new build past the
 * worker, by a hard reload, would come back as it was, out of date again.
 * So the window out of date's Reload (`StaleTabGate`) takes this where there
 * is one.
 */
const waiting = cell<(() => void) | undefined>(undefined);

/** `take` as the way to the build waiting, until the cleanup. */
export const offerUpdate = (take: () => void): (() => void) => {
	waiting.current = take;
	return () => {
		if (waiting.current === take) waiting.current = undefined;
	};
};

/** How to take the build waiting, where there is one. */
export const updateWaiting = (): (() => void) | undefined => waiting.current;

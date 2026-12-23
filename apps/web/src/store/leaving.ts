// https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event
const holders = new Map<symbol, () => boolean>();

const ask = (event: BeforeUnloadEvent): void => {
	if (![...holders.values()].some((losing) => losing())) return;
	event.preventDefault();
	// eslint-disable-next-line @typescript-eslint/no-deprecated, functional/immutable-data -- Chrome and Edge before 119 ask only for this (MDN, above), and the build reaches back further
	event.returnValue = true;
};

/** Until `by` lets go, or `letLeave`, the page asks before it goes whenever `losing` says so. */
export const holdLeaving = (by: symbol, losing: () => boolean): void => {
	holders.set(by, losing);
	window.addEventListener('beforeunload', ask);
};

/** `by` has nothing left to lose; the listener stays only while another holds it. */
export const releaseLeaving = (by: symbol): void => {
	holders.delete(by);
	if (holders.size === 0) window.removeEventListener('beforeunload', ask);
};

/** Whether anything holds the prompt, and so the listener is there. */
export const leavingHeld = (): boolean => holders.size > 0;

/**
 * Nothing held any longer, whoever held it: a new build's take-over reloads
 * the window however its open drawing's settle went (`UpdatePrompt`), and does
 * not ask.
 */
export const letLeave = (): void => {
	holders.clear();
	window.removeEventListener('beforeunload', ask);
};

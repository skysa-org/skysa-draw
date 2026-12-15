/**
 * Work over a whole library, done on the main thread a slice at a time:
 * search's index (`store/search.ts`). Done in one piece, it was a second on a
 * phone in skysa-notes (its #275), in which nothing the user did was answered.
 * Ported from skysa-notes' `store/slices.ts`
 * (docs/decisions/0008-search.md), less what only its imports use.
 */

/**
 * How long a slice holds the thread, in milliseconds. A key pressed meanwhile
 * waits for at most one slice, where it waited for the whole of the work when
 * that was one piece.
 */
export const SLICE_MS = 8;

/**
 * The thread handed back for a turn, so whatever is waiting — a key, a frame —
 * goes before the next slice. A message rather than `setTimeout(0)`, which
 * browsers hold back to 4 ms once timeouts have nested five deep: work of a
 * hundred slices would spend half as long again doing nothing.
 */
export const handBack = (): Promise<void> =>
	new Promise((resolve) => {
		const { port1, port2 } = new MessageChannel();
		port1.addEventListener(
			'message',
			() => {
				port1.close();
				resolve();
			},
			{ once: true }
		);
		port1.start();
		port2.postMessage(null);
	});

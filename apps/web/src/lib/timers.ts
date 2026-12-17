import { setTimer } from '@skysa/client';

/** Stops what was set going, if it has not happened yet. */
export type Cancel = () => void;

/** How long a frame is taken to be where the page has none to wait for. */
const FRAME_MS = 16;

/** Whether the page draws frames to wait for; jsdom draws none. */
export const framesDrawn = (): boolean => typeof requestAnimationFrame === 'function';

/**
 * `run` before the next frame is drawn, with its time, unless cancelled
 * first; where there are no frames to wait for, as in jsdom, a frame's
 * length from now.
 */
export const nextFrame = (run: (time: number) => void): Cancel => {
	if (!framesDrawn())
		return setTimer(() => {
			run(performance.now());
		}, FRAME_MS);
	const frame = requestAnimationFrame(run);
	return () => {
		cancelAnimationFrame(frame);
	};
};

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

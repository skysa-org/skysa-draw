/** Stops what was set going, if it has not happened yet. */
export type Cancel = () => void;

/**
 * `run` once, `ms` from now, unless cancelled first. Every global is looked
 * up as it is called, never kept from when this module loaded, so fake timers
 * and a test that replaces one are the ones used.
 */
export const setTimer = (run: () => void, ms: number): Cancel => {
	const timer = setTimeout(run, ms);
	return () => {
		clearTimeout(timer);
	};
};

/** Settles `ms` from now, a task later at the soonest. */
export const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => {
		setTimer(resolve, ms);
	});

export const afterThis = (run: () => void): void => {
	queueMicrotask(run);
};

/** How long a frame is taken to be where the page has none to wait for. */
const FRAME_MS = 16;

/**
 * `run` before the next frame is drawn, with its time, unless cancelled
 * first; where there are no frames to wait for, as in jsdom, a frame's
 * length from now.
 */
export const nextFrame = (run: (time: number) => void): Cancel => {
	if (typeof requestAnimationFrame !== 'function')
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

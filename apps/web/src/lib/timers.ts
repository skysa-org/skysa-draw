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

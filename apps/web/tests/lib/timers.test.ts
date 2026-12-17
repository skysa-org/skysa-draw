import { afterThis, setTimer, sleep } from '@skysa/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { nextFrame } from '../../src/lib/timers.js';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('setTimer', () => {
	it('runs once, after its time', () => {
		vi.useFakeTimers();
		const run = vi.fn();
		setTimer(run, 100);
		vi.advanceTimersByTime(99);
		expect(run).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(run).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(1000);
		expect(run).toHaveBeenCalledTimes(1);
	});

	it('runs nothing once cancelled', () => {
		vi.useFakeTimers();
		const run = vi.fn();
		const cancel = setTimer(run, 100);
		cancel();
		vi.advanceTimersByTime(1000);
		expect(run).not.toHaveBeenCalled();
	});

	it('uses the timer the page has as it is called, not as it was loaded', () => {
		const set = vi.fn(() => 7);
		const clear = vi.fn();
		vi.stubGlobal('setTimeout', set);
		vi.stubGlobal('clearTimeout', clear);
		const run = () => undefined;
		const cancel = setTimer(run, 5);
		expect(set).toHaveBeenCalledWith(run, 5);
		cancel();
		expect(clear).toHaveBeenCalledWith(7);
	});
});

describe('sleep', () => {
	it('settles after its time and not before', async () => {
		vi.useFakeTimers();
		const settled = vi.fn();
		void sleep(50).then(settled);
		await vi.advanceTimersByTimeAsync(49);
		expect(settled).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(settled).toHaveBeenCalledTimes(1);
	});
});

describe('nextFrame', () => {
	it('runs at the next frame, with its time, and not once cancelled', () => {
		const frames = new Map<number, FrameRequestCallback>();
		vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
			frames.set(frames.size + 1, run);
			return frames.size;
		});
		vi.stubGlobal('cancelAnimationFrame', (id: number) => {
			frames.delete(id);
		});
		const run = vi.fn();
		nextFrame(run);
		const cancelled = vi.fn();
		const cancel = nextFrame(cancelled);
		cancel();
		frames.forEach((frame) => {
			frame(12);
		});
		expect(run).toHaveBeenCalledWith(12);
		expect(cancelled).not.toHaveBeenCalled();
	});

	it('waits a frame’s length where the page has no frames, and can be cancelled', () => {
		vi.stubGlobal('requestAnimationFrame', undefined);
		vi.useFakeTimers();
		const run = vi.fn();
		nextFrame(run);
		const cancelled = vi.fn();
		const cancel = nextFrame(cancelled);
		cancel();
		vi.advanceTimersByTime(15);
		expect(run).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(run).toHaveBeenCalledTimes(1);
		expect(run).toHaveBeenCalledWith(expect.any(Number));
		expect(cancelled).not.toHaveBeenCalled();
	});
});

describe('afterThis', () => {
	it('runs after the turn that called it, not in it', async () => {
		const run = vi.fn();
		afterThis(run);
		expect(run).not.toHaveBeenCalled();
		await Promise.resolve();
		expect(run).toHaveBeenCalledTimes(1);
	});

	it('runs in the order called, before a timer of no time', async () => {
		const order: string[] = [];
		setTimer(() => {
			order.push('timer');
		}, 0);
		afterThis(() => {
			order.push('first');
		});
		afterThis(() => {
			order.push('second');
		});
		await sleep(0);
		expect(order).toEqual(['first', 'second', 'timer']);
	});

	it('uses the microtask queue the page has as it is called, not as it was loaded', () => {
		const queue = vi.fn();
		vi.stubGlobal('queueMicrotask', queue);
		const run = () => undefined;
		afterThis(run);
		expect(queue).toHaveBeenCalledWith(run);
	});
});

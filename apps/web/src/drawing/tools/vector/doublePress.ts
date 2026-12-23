import { distance, type Point } from '../../geometry.js';
import type { PointerSample } from '../types.js';

const DOUBLE_PRESS_MS = 500;

const SLOP_PX = 4;

const TOUCH_SLOP_PX = 22;

/** A press that may be the first of a double press: what it was on, where in the drawing, when, and by what. */
export type Press = Readonly<{
	element: Element;
	at: Point;
	time: number;
	pointerType: PointerSample['pointerType'];
}>;

export const pressOf = (element: Element, sample: PointerSample): Press => ({
	element,
	at: { x: sample.x, y: sample.y },
	time: sample.time,
	pointerType: sample.pointerType,
});

const slopOf = (pointerType: PointerSample['pointerType']): number =>
	pointerType === 'touch' ? TOUCH_SLOP_PX : SLOP_PX;

/** Whether `to`, in the drawing's units, is within a press's reach of where `press` was; `scale` is screen pixels per user unit. */
export const near = (press: Press, to: Point, scale: number): boolean =>
	distance(press.at, to) * scale <= slopOf(press.pointerType);

/** Whether `second` makes a double press with `first`. */
export const isDoublePress = (first: Press | undefined, second: Press, scale: number): boolean => {
	if (first === undefined) return false;
	const elapsed = second.time - first.time;
	return (
		first.element === second.element &&
		first.pointerType === second.pointerType &&
		elapsed >= 0 &&
		elapsed <= DOUBLE_PRESS_MS &&
		near(first, second.at, scale)
	);
};

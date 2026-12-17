import type { Point } from '../geometry.js';
import type { PointerSample } from '../tools/types.js';
import { toUser, type View } from './transform.js';

/**
 * A pointer event as a tool sees it (docs/ARCHITECTURE.md §7, "Input"):
 * Pointer Events only, read into user units through the view's inverse, with
 * what the device says of pressure and tilt. Pure over the event's fields, so
 * a sample is tested from a plain object; the viewport hands it the live event.
 */
export type PointerEventLike = Readonly<{
	clientX: number;
	clientY: number;
	pressure: number;
	tiltX: number;
	tiltY: number;
	pointerType: string;
	timeStamp: number;
	shiftKey: boolean;
	altKey: boolean;
	ctrlKey: boolean;
	metaKey: boolean;
}>;

const DEFAULT_PRESSURE = 0.5;

/** The three kinds a pointer can be; anything the browser calls otherwise is a mouse. */
export const pointerTypeOf = (type: string): PointerSample['pointerType'] =>
	type === 'pen' || type === 'touch' ? type : 'mouse';

const pressureOf = (event: PointerEventLike): number => {
	if (pointerTypeOf(event.pointerType) === 'mouse') return DEFAULT_PRESSURE;
	return Number.isFinite(event.pressure)
		? Math.min(1, Math.max(0, event.pressure))
		: DEFAULT_PRESSURE;
};

const tiltOf = (value: number | undefined): number =>
	value !== undefined && Number.isFinite(value) ? value : 0;

/**
 * The event's point in user units, with the view as it is at this moment and
 * the viewport's corner on the page, and what else the tool reads of it.
 */
export const sampleFrom = (
	event: PointerEventLike,
	view: View,
	rect: Readonly<{ left: number; top: number }>,
	isMac: boolean
): PointerSample => {
	const [x, y] = toUser(view, event.clientX - rect.left, event.clientY - rect.top);
	return {
		x,
		y,
		pressure: pressureOf(event),
		tiltX: tiltOf(event.tiltX),
		tiltY: tiltOf(event.tiltY),
		pointerType: pointerTypeOf(event.pointerType),
		time: event.timeStamp,
		shiftKey: event.shiftKey,
		altKey: event.altKey,
		primaryKey: isMac ? event.metaKey : event.ctrlKey,
		controlKey: event.ctrlKey,
	};
};

/** Whether a platform string names Apple's: an iPad with a keyboard has ⌘ too. */
export const isMacPlatform = (platform: string | undefined): boolean =>
	/mac|iphone|ipad|ipod/i.test(platform ?? '');

const isMac = (): boolean => {
	if (typeof navigator === 'undefined') return false;
	const hinted = (navigator as Navigator & { userAgentData?: { platform?: string } })
		.userAgentData?.platform;
	return isMacPlatform(hinted ?? navigator.userAgent);
};

/** `isMac`, read once for the app: the platform does not change under a page. */
export const IS_MAC = isMac();

/** A sample's point alone, in user units. */
export const pointOf = (sample: PointerSample): Point => ({ x: sample.x, y: sample.y });

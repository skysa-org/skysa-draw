import { setTimer } from '@skysa/client';
import { type PointerEvent, type RefObject, useCallback, useRef, useState } from 'react';

import { areShortcutsSuspended } from '../../components/ui/modalState.js';
import { useListener } from '../../hooks/useListener.js';
import { type Cancel, nextFrame } from '../../lib/timers.js';
import { scrollStep } from './layerDrop.js';

const DRAG_FROM_PX = 4;

type Point = Readonly<{ x: number; y: number }>;

/**
 * A drag under way: what the panel draws of it, `shown`, and `aim`, the drag
 * aimed at `point` over the rows of `list` as they are drawn, which is the
 * very same drag where that changes nothing it shows.
 */
export type Dragged<Shown> = Readonly<{
	shown: Shown;
	aim: (list: HTMLElement, point: Point) => Dragged<Shown>;
}>;

/** What a drag is pressed by: a row's button, which a finger leaves to scroll, or its grip. */
export type DragFrom = 'pick' | 'grip';

/** What a row's button and its grip hear of a drag. */
export type PointerHandlers = Readonly<{
	onPointerDown: (event: PointerEvent<HTMLElement>) => void;
	onPointerMove: (event: PointerEvent<HTMLElement>) => void;
	onPointerUp: (event: PointerEvent<HTMLElement>) => void;
	onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
	onLostPointerCapture: (event: PointerEvent<HTMLElement>) => void;
}>;

type Press<Shown> = Readonly<{
	pointerId: number;
	element: Element;
	begin: () => Dragged<Shown>;
	x: number;
	y: number;
}>;

const capture = (element: Element, pointerId: number): void => {
	(element as Partial<Pick<Element, 'setPointerCapture'>>).setPointerCapture?.(pointerId);
};

const release = (element: Element, pointerId: number): void => {
	const held = element as Partial<Pick<Element, 'hasPointerCapture' | 'releasePointerCapture'>>;
	if (held.hasPointerCapture?.(pointerId) === true) held.releasePointerCapture?.(pointerId);
};

const scrollBody = (element: Element, step: number): void => {
	(element as Partial<Pick<Element, 'scrollBy'>>).scrollBy?.(0, step);
};

export const useLayerDrag = <Shown>({
	list,
	onDrop,
}: Readonly<{
	list: RefObject<HTMLUListElement | null>;
	onDrop: (shown: Shown) => void;
}>) => {
	const [drag, setDrag] = useState<Dragged<Shown> | undefined>(undefined);
	const press = useRef<Press<Shown> | undefined>(undefined);
	const dragging = useRef<Dragged<Shown> | undefined>(undefined);
	const point = useRef<Point | undefined>(undefined);
	const frame = useRef<Cancel | undefined>(undefined);
	const clickSpent = useRef(false);

	const show = (next: Dragged<Shown> | undefined) => {
		dragging.current = next;
		setDrag(next);
	};

	const retarget = () => {
		const now = dragging.current;
		const rows = list.current;
		const at = point.current;
		if (now === undefined || rows === null || at === undefined) return;
		const next = now.aim(rows, at);
		if (next !== now) show(next);
	};

	const scrollFrame = () => {
		const body = list.current?.closest('.panel-body');
		const at = point.current;
		if (body !== null && body !== undefined && at !== undefined) {
			const step = scrollStep(body.getBoundingClientRect(), at.y);
			if (step !== 0) {
				scrollBody(body, step);
				retarget();
			}
		}
		frame.current = dragging.current === undefined ? undefined : nextFrame(scrollFrame);
	};

	const end = () => {
		const pressed = press.current;
		if (pressed !== undefined) release(pressed.element, pressed.pointerId);
		if (frame.current !== undefined) frame.current();
		press.current = undefined;
		point.current = undefined;
		frame.current = undefined;
		if (dragging.current !== undefined) show(undefined);
	};

	const begin = (pressed: Press<Shown>) => {
		const started = pressed.begin();
		capture(pressed.element, pressed.pointerId);
		show(started);
		frame.current = nextFrame(scrollFrame);
	};

	const onPointerDown = (
		event: PointerEvent<HTMLElement>,
		begins: () => Dragged<Shown>,
		from: DragFrom
	) => {
		clickSpent.current = false;
		if (event.button !== 0 || (from === 'pick' && event.pointerType === 'touch')) return;
		press.current = {
			pointerId: event.pointerId,
			element: event.currentTarget,
			begin: begins,
			x: event.clientX,
			y: event.clientY,
		};
	};

	const onPointerMove = (event: PointerEvent<HTMLElement>) => {
		const pressed = press.current;
		if (pressed === undefined || pressed.pointerId !== event.pointerId) return;
		point.current = { x: event.clientX, y: event.clientY };
		if (dragging.current === undefined) {
			if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < DRAG_FROM_PX)
				return;
			begin(pressed);
		}
		retarget();
	};

	const onPointerUp = (event: PointerEvent<HTMLElement>) => {
		if (press.current?.pointerId !== event.pointerId) return;
		const done = dragging.current;
		end();
		if (done === undefined) return;
		clickSpent.current = true;
		setTimer(() => {
			clickSpent.current = false;
		}, 0);
		onDrop(done.shown);
	};

	const onPointerCancel = (event: PointerEvent<HTMLElement>) => {
		if (press.current?.pointerId === event.pointerId) end();
	};

	const active = drag !== undefined;
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== 'Escape' || areShortcutsSuspended()) return;
		event.preventDefault();
		event.stopPropagation();
		end();
	};
	useListener('window', 'keydown', onKeyDown, { capture: true, enabled: active });

	const letGo = useCallback(() => {
		if (frame.current !== undefined) frame.current();
	}, []);

	const handlers = (begins: () => Dragged<Shown>, from: DragFrom): PointerHandlers => ({
		onPointerDown: (event) => onPointerDown(event, begins, from),
		onPointerMove,
		onPointerUp,
		onPointerCancel,
		onLostPointerCapture: onPointerCancel,
	});

	const spentClick = (): boolean => clickSpent.current;

	return { drag: drag?.shown, handlers, spentClick, letGo };
};

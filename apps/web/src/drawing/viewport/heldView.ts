import type { DrawingSize } from '@skysa/draw-core';
import { cell } from '@skysa/storage';
import { type RefObject, useCallback, useState } from 'react';

import { type Observable, observable } from './observable.js';
import { clampPan, IDENTITY_VIEW, type View, type ViewBox } from './transform.js';

/** An element's size in CSS pixels; 0 × 0 for none, and before layout. */
export const sizeOf = (element: HTMLElement | null): DrawingSize => ({
	width: element?.clientWidth ?? 0,
	height: element?.clientHeight ?? 0,
});

type Bounds = Readonly<{ box: ViewBox; viewport: () => DrawingSize }>;

type HeldView = Readonly<{
	views: Observable<View>;
	/** Holds the view to `box` in a viewport measured when asked, and the view as it is to it at once. */
	holdTo: (box: ViewBox, viewport: () => DrawingSize) => void;
}>;

/**
 * The view, held to the canvas (`clampPan`) in its own setter: so every hand
 * that moves it, a wheel, a finger, the hand, the zoom, a command, a resize,
 * is held to the same bounds, and none can forget to be. Until it is told the
 * canvas it is held to nothing.
 */
export const createHeldView = (): HeldView => {
	const bounds = cell<Bounds | undefined>(undefined);
	const views = observable(IDENTITY_VIEW, (next) => {
		const held = bounds.current;
		return held === undefined ? next : clampPan(next, held.box, held.viewport());
	});
	return {
		views,
		holdTo: (box, viewport) => {
			bounds.current = { box, viewport };
			views.set(views.get());
		},
	};
};

/**
 * The viewport's view, held to the canvas `box` in `region`. A canvas
 * resized, cropped, trimmed or turned is a new box, and the view is held to it
 * at once; the viewport's resize observer holds it again when the window moves
 * its middle (`views.set(views.get())`).
 */
export const useHeldView = (
	region: RefObject<HTMLElement | null>,
	box: ViewBox
): Readonly<{ views: Observable<View>; hold: () => void }> => {
	const [held] = useState(createHeldView);
	const hold = useCallback(() => {
		held.holdTo(box, () => sizeOf(region.current));
	}, [held, region, box]);
	return { views: held.views, hold };
};

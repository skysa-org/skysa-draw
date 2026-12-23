import { useCallback } from 'react';

import type { Observable } from './observable.js';
import { panBy, toUser, type View, zoomAbout } from './transform.js';

const WHEEL_ZOOM = 0.002;
const LINE_PX = 16;

const wheelPixels = (delta: number, mode: number): number =>
	mode === WheelEvent.DOM_DELTA_LINE ? delta * LINE_PX : delta;

/**
 * A wheel over the viewport scrolls the drawing and, with Ctrl or ⌘, zooms it
 * about the cursor. By hand rather than React's `onWheel`, which is passive on
 * the root and so cannot keep the page from scrolling too.
 */
export const useWheel = (views: Observable<View>): ((element: HTMLElement) => () => void) =>
	useCallback(
		(element: HTMLElement) => {
			const onWheel = (event: WheelEvent) => {
				event.preventDefault();
				const current = views.get();
				const dx = wheelPixels(event.deltaX, event.deltaMode);
				const dy = wheelPixels(event.deltaY, event.deltaMode);
				if (event.ctrlKey || event.metaKey) {
					const rect = element.getBoundingClientRect();
					const [x, y] = toUser(
						current,
						event.clientX - rect.left,
						event.clientY - rect.top
					);
					views.set(zoomAbout(current, Math.exp(-dy * WHEEL_ZOOM), x, y));
					return;
				}
				views.set(panBy(current, -dx / current.scale, -dy / current.scale));
			};
			element.addEventListener('wheel', onWheel, { passive: false });
			return () => {
				element.removeEventListener('wheel', onWheel);
			};
		},
		[views]
	);

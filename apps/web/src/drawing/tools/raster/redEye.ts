import { SVG_NAMESPACE } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { t } from '../../../i18n/t.js';
import { type Box, type Point, rectFrom } from '../../geometry.js';
import { releaseCanvas } from '../../pictures/encode.js';
import { pointOf } from '../../viewport/pointer.js';
import { viewScale } from '../common/view.js';
import type { ToolBehavior, ToolContext } from '../types.js';
import { type Area, areaMask, areaOf, rectPath } from './area.js';
import { guardedSurface, reportFailure } from './guard.js';
import { surfacePixelBox } from './pixelBox.js';
import { fixRedEye, type PixelBox, type RedEyeOutcome } from './redEyeFix.js';
import type { RasterSurface } from './surface.js';

/**
 * The square a click looks for a pupil in, in CSS pixels across on the
 * screen: twice a fingertip's width, so a finger that lands on the iris
 * still finds the pupil, and at the zoom a face is worked at, about the
 * width of one eye, so the other eye is seldom in it; and the nearer of the
 * two is taken where both are.
 */
export const CLICK_SEARCH_PX = 100;

const CLICK_REACH = 3;

const CLICK_PX = 3;

interface Press {
	readonly surface: RasterSurface;
	readonly area: Area | undefined;
	readonly start: Point;
	readonly preview: Element;
}

type Search = Readonly<{ search: Box; reach: Box; at: Point }>;

const squareAround = (at: Point, side: number): Box => ({
	x: at.x - side / 2,
	y: at.y - side / 2,
	width: side,
	height: side,
});

const searchOf = (context: ToolContext, start: Point, end: Point): Search => {
	const scale = viewScale(context);
	const box = rectFrom(start, end);
	if (Math.max(box.width, box.height) * scale >= CLICK_PX) {
		const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		return { search: box, reach: box, at };
	}
	const side = CLICK_SEARCH_PX / scale;
	return {
		search: squareAround(start, side),
		reach: squareAround(start, side * CLICK_REACH),
		at: start,
	};
};

const coverageOf = (
	surface: RasterSurface,
	area: Area | undefined,
	region: PixelBox
): Uint8ClampedArray | undefined => {
	if (area === undefined) return undefined;
	const mask = areaMask(surface, area);
	const data = mask
		?.getContext('2d')
		?.getImageData(region.x, region.y, region.width, region.height).data;
	if (mask !== undefined) releaseCanvas(mask);
	return data;
};

const NOTICES: Readonly<Record<Exclude<RedEyeOutcome, 'corrected'>, () => string>> = {
	notFound: () => t('redEye.notFound'),
	outsideArea: () => t('redEye.outsideArea'),
};

const correct = (context: ToolContext, press: Press, end: Point): void => {
	const { surface, area } = press;
	const { search, reach, at } = searchOf(context, press.start, end);
	const { pupilSize, darken } = context.options;
	const work = surface
		.paint('redEye.command', (ctx) => {
			const region = surfacePixelBox(surface, reach);
			const within = surfacePixelBox(surface, search);
			if (region === undefined || within === undefined) {
				context.notify(NOTICES.notFound());
				return false;
			}
			const image = ctx.getImageData(region.x, region.y, region.width, region.height);
			const [ax, ay] = surface.toPixel(at.x, at.y);
			const result = fixRedEye({
				pixels: image,
				search: { ...within, x: within.x - region.x, y: within.y - region.y },
				at: { x: ax - region.x, y: ay - region.y },
				pupilSize,
				darken,
				coverage: coverageOf(surface, area, region),
			});
			if (result.outcome !== 'corrected') {
				context.notify(NOTICES[result.outcome]());
				return false;
			}
			image.data.set(result.data);
			ctx.putImageData(image, region.x, region.y);
			return true;
		})
		.catch((error: unknown) => reportFailure(context, surface, error));
	context.document.pending(work);
};

export const redEyeBehavior = (): ToolBehavior => {
	const active = cell<Press | undefined>(undefined);

	const cancel = (): void => {
		active.current?.preview.remove();
		active.current = undefined;
	};

	return {
		begin: (context, sample) => {
			cancel();
			const surface = guardedSurface(context);
			if (surface === undefined) return;
			const preview = context.overlay.ownerDocument.createElementNS(SVG_NAMESPACE, 'path');
			preview.setAttribute('class', 'viewport-area-drag');
			preview.setAttribute('fill-rule', 'nonzero');
			preview.setAttribute('vector-effect', 'non-scaling-stroke');
			preview.setAttribute('pointer-events', 'none');
			context.overlay.appendChild(preview);
			active.current = { surface, area: areaOf(context), start: pointOf(sample), preview };
		},
		move: (_context, sample) => {
			const press = active.current;
			if (press === undefined) return;
			press.preview.setAttribute('d', rectPath(rectFrom(press.start, pointOf(sample))) ?? '');
		},
		end: (context, sample) => {
			const press = active.current;
			if (press === undefined) return;
			cancel();
			correct(context, press, pointOf(sample));
		},
		cancel,
	};
};

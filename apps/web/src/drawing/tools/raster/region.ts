import { SVG_NAMESPACE } from '@skysa/draw-core';
import { type Cell, cell } from '@skysa/storage';

import { t } from '../../../i18n/t.js';
import {
	compound,
	duplicateLayer,
	replaceRasterImage,
	setLayerLocked,
} from '../../document/commands.js';
import type { Command } from '../../document/model.js';
import { type Box, constrainRect, type Point, rectFrom, simplify } from '../../geometry.js';
import { areaModeOf, type Held } from '../../keys.js';
import { releaseCanvas } from '../../pictures/encode.js';
import { pointOf } from '../../viewport/pointer.js';
import { viewScale } from '../common/view.js';
import type {
	AreaMode,
	PointerSample,
	Region,
	RegionControl,
	ToolBehavior,
	ToolContext,
	ToolOptions,
} from '../types.js';
import {
	type Area,
	areaHolds,
	areaMask,
	areaOf,
	areaPixelBox,
	eraseCovered,
	holdsColor,
	keepCovered,
	polygonPath,
	rectPath,
	translatePath,
} from './area.js';
import { fillAreaWith } from './areaFill.js';
import { combineAreas } from './areaOps.js';
import { activeLayerName, guardedLayer, guardedSurface, reportFailure } from './guard.js';
import { type Bounds, heldMove } from './pixels.js';
import { type RasterSurface, surfaceFor } from './surface.js';

type AreaKind = 'marquee' | 'lasso';

interface Drag {
	readonly start: Point;
	readonly points: readonly Point[];
	readonly mode: AreaMode;
	readonly held: Held;
	readonly preview: Element;
}

type AreaMade = (context: ToolContext, path: string | undefined, mode: AreaMode) => void;

const CLICK_PX = 3;

const LASSO_SLACK_PX = 0.5;

const marqueeBox = (start: Point, sample: PointerSample, options: ToolOptions, held: Held): Box => {
	const square = options.constrain || (sample.shiftKey && !held.shiftKey);
	const end = constrainRect(start, pointOf(sample), square);
	if (!sample.altKey || held.altKey) return rectFrom(start, end);
	const dx = Math.abs(end.x - start.x);
	const dy = Math.abs(end.y - start.y);
	return { x: start.x - dx, y: start.y - dy, width: 2 * dx, height: 2 * dy };
};

const extentOf = (points: readonly Point[]): number => {
	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);
	return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
};

const lassoPreview = (points: readonly Point[]): string => {
	const [first, ...rest] = points;
	if (first === undefined) return '';
	return `M ${first.x} ${first.y} ${rest.map((p) => `L ${p.x} ${p.y}`).join(' ')}`;
};

const madeBy = (
	kind: AreaKind,
	drag: Drag,
	sample: PointerSample,
	context: ToolContext
): string | undefined => {
	const scale = viewScale(context);
	if (kind === 'marquee') {
		const box = marqueeBox(drag.start, sample, context.options, drag.held);
		if (Math.max(box.width, box.height) * scale < CLICK_PX) return undefined;
		return rectPath(box);
	}
	const points = [...drag.points, pointOf(sample)];
	if (extentOf(points) * scale < CLICK_PX) return undefined;
	return polygonPath(simplify(points, LASSO_SLACK_PX / scale));
};

const previewOf = (
	kind: AreaKind,
	drag: Drag,
	sample: PointerSample,
	context: ToolContext
): string =>
	kind === 'marquee'
		? (rectPath(marqueeBox(drag.start, sample, context.options, drag.held)) ?? '')
		: lassoPreview(drag.points);

/**
 * A drag that makes an area, for either kind of layer: `made` is told what it
 * made when it ends, and `allowed`, where given, says at its start whether
 * the layer may be worked on at all.
 */
export const areaDrag = (
	kind: AreaKind,
	made: AreaMade,
	allowed: (context: ToolContext) => boolean = () => true
): ToolBehavior => {
	const active = cell<Drag | undefined>(undefined);

	const cancel = (): void => {
		active.current?.preview.remove();
		active.current = undefined;
	};

	return {
		begin: (context, sample) => {
			cancel();
			if (!allowed(context)) return;
			const preview = context.overlay.ownerDocument.createElementNS(SVG_NAMESPACE, 'path');
			preview.setAttribute('class', 'viewport-area-drag');
			preview.setAttribute('fill-rule', 'nonzero');
			preview.setAttribute('vector-effect', 'non-scaling-stroke');
			preview.setAttribute('pointer-events', 'none');
			context.overlay.appendChild(preview);
			const start = pointOf(sample);
			const held = { shiftKey: sample.shiftKey, altKey: sample.altKey };
			const mode = areaModeOf(held, context.options.areaMode);
			active.current = { start, points: [start], mode, held, preview };
		},
		move: (context, sample) => {
			const drag = active.current;
			if (drag === undefined) return;
			const next =
				kind === 'lasso' ? { ...drag, points: [...drag.points, pointOf(sample)] } : drag;
			active.current = next;
			next.preview.setAttribute('d', previewOf(kind, next, sample, context));
		},
		end: (context, sample) => {
			const drag = active.current;
			if (drag === undefined) return;
			active.current = undefined;
			drag.preview.remove();
			made(context, madeBy(kind, drag, sample, context), drag.mode);
		},
		cancel,
	};
};

interface OutlineDrag {
	readonly start: Point;
	readonly path: string;
	readonly moved: boolean;
}

const outlineMoved = (drag: OutlineDrag, sample: PointerSample): string => {
	const [dx, dy] = [sample.x - drag.start.x, sample.y - drag.start.y];
	const by = sample.shiftKey ? heldMove(dx, dy) : { x: dx, y: dy };
	return translatePath(drag.path, by.x, by.y);
};

const sameArea = (a: Region | undefined, b: Region | undefined): boolean =>
	a === b ||
	(a !== undefined &&
		b !== undefined &&
		a.path === b.path &&
		a.inverted === b.inverted &&
		a.feather === b.feather);

const placeArea = (control: RegionControl, next: Region | undefined): void => {
	if (sameArea(control.region, next)) return;
	if (next === undefined || control.region === undefined) control.set(next?.path);
	if (next !== undefined && !sameArea(control.region, next)) control.update(next);
};

/**
 * An area a tool made, met with the area there in `mode` and set
 * (`combineAreas`): a new plain one, or added to, subtracted from or
 * intersected with the one there, keeping its feather. Nothing made, a
 * click, drops the area in a new selection and leaves it in the others. The
 * marquee's and the lasso's, and the magic wand's (`wand.ts`).
 */
export const selectArea: AreaMade = (context, path, mode) => {
	placeArea(context.region, combineAreas(context.region.region, path, mode));
};

/**
 * On a raster layer the area is set, and outlives the tool: a drag's outline
 * met with it in the drag's mode (`selectArea`), and a click in a new
 * selection drops it, as in every editor; a drag from inside it in a new
 * selection moves its outline. Making or moving an area changes no pixel, so
 * a locked or a hidden layer may have one.
 */
export const regionBehavior = (kind: AreaKind): ToolBehavior => {
	const making = areaDrag(kind, selectArea);
	const outline = cell<OutlineDrag | undefined>(undefined);

	const place = (context: ToolContext, path: string): void => {
		if (context.region.path !== path) context.region.update({ path });
	};

	return {
		begin: (context, sample) => {
			outline.current = undefined;
			const fresh = areaModeOf(sample, context.options.areaMode) === 'new';
			const area = fresh ? areaOf(context) : undefined;
			if (area === undefined || !areaHolds(area, pointOf(sample))) {
				making.begin(context, sample);
				return;
			}
			making.cancel(context);
			outline.current = { start: pointOf(sample), path: area.path, moved: false };
		},
		move: (context, sample) => {
			const drag = outline.current;
			if (drag === undefined) {
				making.move(context, sample);
				return;
			}
			const far =
				Math.max(Math.abs(sample.x - drag.start.x), Math.abs(sample.y - drag.start.y)) *
				viewScale(context);
			const next = drag.moved || far < CLICK_PX ? drag : { ...drag, moved: true };
			outline.current = next;
			place(context, outlineMoved(next, sample));
		},
		end: (context, sample) => {
			const drag = outline.current;
			if (drag === undefined) {
				making.end(context, sample);
				return;
			}
			outline.current = undefined;
			if (drag.moved) place(context, outlineMoved(drag, sample));
			else context.region.set(undefined);
		},
		cancel: (context) => {
			const drag = outline.current;
			outline.current = undefined;
			if (drag === undefined) making.cancel(context);
			else place(context, drag.path);
		},
	};
};

const rasterArea = (context: ToolContext): Area | undefined =>
	context.layer?.kind === 'raster' ? areaOf(context) : undefined;

/**
 * What Delete does with an area selected on a raster layer: the layer's
 * pixels taken away by as much as the area covers each, by one command
 * (`regions.clear`), so a feathered clear fades and an inverse clears all
 * but the outline's inside; none written where none it covers had any
 * color. Whether Delete was this one's: it is wherever there is an area on
 * a raster layer, though a locked or a hidden layer says so and keeps its
 * pixels.
 */
export const clearArea = (context: ToolContext): boolean => {
	const area = rasterArea(context);
	if (area === undefined) return false;
	const surface = guardedSurface(context);
	if (surface === undefined) return true;
	const work = surface
		.paint('regions.clear', (ctx) => {
			const box = areaPixelBox(surface, area);
			const mask = box === undefined ? undefined : areaMask(surface, area);
			if (box === undefined || mask === undefined) return false;
			const cleared = holdsColor(ctx, box, mask);
			if (cleared) eraseCovered(ctx, mask);
			releaseCanvas(mask);
			return cleared;
		})
		.catch((error: unknown) => reportFailure(context, surface, error));
	context.document.pending(work);
	return true;
};

/**
 * The area filled with the fill color on the active raster layer, by one
 * command (`regions.fill`): Alt+Backspace, which is Fill… with the fill
 * color in normal at full opacity (`fillAreaWith`), so the two cannot drift.
 * Laid over the layer's pixels by as much as the area covers each, so a
 * feathered fill fades at its edge and an inverse fills the canvas outside
 * the outline; the color is the one the fill tool pours, the stroke's where
 * the fill is none. A fill that changed no pixel writes nothing. Whether
 * this was the area's to do, which it is wherever there is an area on a
 * raster layer, though a locked or a hidden layer says so and keeps its
 * pixels.
 */
export const fillArea = (context: ToolContext): boolean =>
	fillAreaWith(context, {
		contents: 'fill',
		mode: 'normal',
		opacity: 1,
		preserveTransparency: false,
	});

const coveredCopy = (
	surface: RasterSurface,
	mask: HTMLCanvasElement
): HTMLCanvasElement | undefined => {
	const canvas = document.createElement('canvas');
	canvas.width = surface.canvas.width;
	canvas.height = surface.canvas.height;
	const ctx = canvas.getContext('2d');
	if (ctx === null) return undefined;
	ctx.drawImage(surface.canvas, 0, 0);
	keepCovered(canvas, mask);
	return canvas;
};

type Via = 'copy' | 'cut';

const VIA_LABELS: Readonly<Record<Via, string>> = {
	copy: 'regions.viaCopy',
	cut: 'regions.viaCut',
};

const viaCommand = (
	context: ToolContext,
	surface: RasterSurface,
	how: Via,
	made: Cell<string | undefined>
): ((picture: string, own: string | undefined, bounds: Bounds) => Command) => {
	const label = VIA_LABELS[how];
	const sourceId = surface.layerId;
	const unlock = context.layer?.locked === true;
	return (picture, own, bounds) => {
		const duplicate = duplicateLayer(context.document.root, sourceId);
		made.current = duplicate.id;
		return compound(label, [
			duplicate,
			replaceRasterImage(duplicate.id, label, { href: picture, ...bounds }),
			...(unlock ? [setLayerLocked(duplicate.id, false)] : []),
			...(own === undefined
				? []
				: [replaceRasterImage(sourceId, label, { href: own, ...bounds })]),
		]);
	};
};

/**
 * Layer via copy and layer via cut, on a raster layer: the area's pixels of
 * the active layer, by as much as the area covers each, so a feathered edge
 * keeps its partial alpha and an inverse takes the canvas outside the
 * outline, made a new raster layer directly above it, in exactly its place;
 * a cut takes them from the layer by the same coverage, in the same command
 * (`regions.viaCopy`, `regions.viaCut`). A copy reads a locked layer, and a
 * cut does not change one; neither reads a hidden one.
 *
 * None where it is not the area's to do (no area, not a raster layer); else
 * the work, which the document waits on, settling on the new layer's id for
 * the caller to make active and drop the area, or on none where nothing was
 * made: a locked layer for a cut, a hidden layer, an area that holds no
 * color, each said to the user here, or a failure, said too.
 */
export const layerViaArea = (
	context: ToolContext,
	how: Via
): Promise<string | undefined> | undefined => {
	const area = rasterArea(context);
	if (area === undefined) return undefined;
	const allowed = guardedLayer(context, how === 'cut' ? 'change' : 'read');
	const surface = allowed === undefined ? undefined : surfaceFor(context);
	if (surface === undefined) return Promise.resolve(undefined);
	const made = cell<string | undefined>(undefined);
	const work = surface
		.derive((ctx) => {
			const box = areaPixelBox(surface, area);
			const mask = box === undefined ? undefined : areaMask(surface, area);
			const picture = mask === undefined ? undefined : coveredCopy(surface, mask);
			const pictureCtx = picture?.getContext('2d') ?? null;
			if (
				box === undefined ||
				mask === undefined ||
				picture === undefined ||
				pictureCtx === null ||
				!holdsColor(pictureCtx, box)
			) {
				if (mask !== undefined) releaseCanvas(mask);
				context.notify(t('regions.empty', { name: activeLayerName(context) }));
				return undefined;
			}
			if (how === 'cut') eraseCovered(ctx, mask);
			releaseCanvas(mask);
			return {
				picture,
				changed: how === 'cut',
				command: viaCommand(context, surface, how, made),
			};
		})
		.then(
			(landed) => (landed ? made.current : undefined),
			(error: unknown) => {
				reportFailure(context, surface, error);
				return undefined;
			}
		);
	context.document.pending(work);
	return work;
};

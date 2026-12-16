import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { isSoftMaskGroup, markingAfter } from './marked.js';
import {
	asMatrix,
	BLACK,
	escape,
	IDENTITY,
	isNumber,
	type Matrix,
	num,
	numbersOf,
	times,
} from './svg.js';
import {
	type Capture,
	type Context,
	type Handler,
	idPart,
	paintPath,
	rectangle,
	restore,
	save,
	scopeOf,
	setClip,
	transform,
	UNIT_SQUARE,
	type Walk,
	withGraphics,
	written,
} from './walk.js';

/**
 * A PDF page's soft masks and stencils (`page.ts`): a soft mask's group
 * walked into a `<mask>`, and a picture used as a stencil a mask of its bits
 * over the fill.
 */

/**
 * A picture used as a stencil, on the unit square of each of `placements` in
 * user space: the fill painted through a mask of its bits, the mask written
 * once in the scope and used each time.
 */
export const paintStencil = (
	walk: Walk,
	key: unknown,
	placements: readonly (Matrix | undefined)[],
	context: Context
): Walk => {
	const href = typeof key === 'string' ? context.objects.images.get(key) : undefined;
	if (typeof key !== 'string' || href === undefined) return { ...walk, picturesDropped: true };
	return placements.reduce<Walk>((sofar, placement) => {
		if (placement === undefined) return sofar;
		const id = `pdf-stencil-${idPart(key)}-${scopeOf(sofar)}`;
		const defined = `${scopeOf(sofar)}:${id}`;
		const defs = context.defined.has(defined)
			? ''
			: `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="1" height="1"><image href="${escape(href)}" width="1" height="1" preserveAspectRatio="none"/></mask>`;
		// Upside down in user space, as a picture is.
		const placed = transform(transform(save(sofar), placement), [1, 0, 0, -1, 0, 1]);
		const painted = paintPath(placed, UNIT_SQUARE, 'nonzero', false, context, {
			attributes: ` mask="url(#${id})"`,
			defs,
		});
		// Defined once it is written: a stencil painted with nothing is not.
		if (painted.written !== placed.written) context.defined.add(defined);
		return restore(painted);
	}, walk);
};

/** The placements of a stencil painted again and again (`paintImageMaskXObjectRepeat`): its matrix, at each position. */
export const repeatedPlacements = (args: readonly unknown[]): readonly Matrix[] => {
	const [scaleX, skewX, skewY, scaleY] = args
		.slice(1, 5)
		.map((value) => (isNumber(value) ? value : 0));
	const positions = numbersOf(args[5]);
	return positions.flatMap((x, at): readonly Matrix[] =>
		at % 2 === 0
			? [[scaleX ?? 0, skewX ?? 0, skewY ?? 0, scaleY ?? 0, x, positions[at + 1] ?? 0]]
			: []
	);
};

/** Each stencil of a `paintImageMaskXObjectGroup`, each with its own matrix. */
export const paintStencils: Handler = (walk, args, _index, context) => {
	const stencils = Array.isArray(args[0]) ? (args[0] as readonly unknown[]) : [];
	return stencils.reduce<Walk>((sofar, stencil) => {
		const { data, transform: matrix } =
			typeof stencil === 'object' && stencil !== null
				? (stencil as Readonly<{ data?: unknown; transform?: unknown }>)
				: {};
		return paintStencil(sofar, data, [asMatrix(matrix)], context);
	}, walk);
};

/** The object id of the stencil an operator paints, as pdf.js names it. */
export const stencilKey = (args: readonly unknown[]): unknown => {
	const stencil: unknown = args[0];
	return typeof stencil === 'object' && stencil !== null
		? (stencil as Readonly<{ data?: unknown }>).data
		: undefined;
};

/**
 * A transparency group begun. A soft mask's is walked into a mask of its own:
 * the run's markup is set aside until it ends, and its content starts with
 * nothing of the state's paint, opacity, clip or mask, over its backdrop.
 */
export const beginGroup: Handler = (walk, args, _index, context) => {
	const group: unknown = args[0];
	const options: Readonly<{
		smask?: unknown;
		matrix?: unknown;
		bbox?: unknown;
	}> = typeof group === 'object' && group !== null ? group : {};
	const marked = {
		...walk,
		marking: markingAfter(walk.marking, OPS.beginGroup, args, context.objects.groups).marking,
	};
	const saved = save(marked);
	const opened = isSoftMaskGroup(args)
		? beginMask(saved, options.smask, context)
		: {
				// A transparency group is composited with the alpha it was painted
				// with, and its content starts opaque: carried here into each
				// element's own opacity, which is the same where they do not overlap.
				...withGraphics(saved, {
					groupAlpha: walk.graphics.groupAlpha * walk.graphics.fillAlpha,
					fillAlpha: 1,
					strokeAlpha: 1,
				}),
				groups: [...saved.groups, undefined],
			};
	// Its box, in the form's space, which the form's matrix, applied
	// next, takes to the page's, clips it.
	return setClip(
		opened,
		rectangle(numbersOf(options.bbox)),
		'nonzero',
		times(walk.graphics.ctm, asMatrix(options.matrix) ?? IDENTITY)
	);
};

/** A soft mask's transfer function, as pdf.js hands it over: the value each of 256 maps to; `undefined` for none, and `false` for one that is not that. */
const transferOf = (transferMap: unknown): readonly number[] | false | undefined => {
	if (transferMap === undefined || transferMap === null) return undefined;
	const table = numbersOf(transferMap);
	return table.length === 256 && table.every((value) => value >= 0 && value <= 255)
		? table
		: false;
};

/**
 * A soft mask's group begun (`beginGroup`). A luminosity mask's backdrop is
 * under its content where it is not black, and where the mask has a transfer
 * function, which maps black too.
 */
const beginMask = (walk: Walk, smask: unknown, context: Context): Walk => {
	const { subtype, backdrop, transferMap } =
		typeof smask === 'object' && smask !== null
			? (smask as Readonly<{ subtype?: unknown; backdrop?: unknown; transferMap?: unknown }>)
			: {};
	const alpha = subtype === 'Alpha';
	const transfer = transferOf(transferMap);
	const capture: Capture = {
		serial: walk.serial,
		alpha,
		outer: walk.run.body,
		...(transfer === false || transfer === undefined ? {} : { transfer }),
	};
	const started: Walk = {
		...withGraphics(walk, {
			fill: BLACK,
			stroke: BLACK,
			fillAlpha: 1,
			strokeAlpha: 1,
			groupAlpha: 1,
			blend: undefined,
			clip: undefined,
			softMask: undefined,
		}),
		serial: walk.serial + 1,
		groups: [...walk.groups, capture],
		run: { ...walk.run, body: '' },
		// A transfer function that is not a table of 256 is not one the walk can write.
		effectsDropped: walk.effectsDropped || transfer === false,
	};
	const color = typeof backdrop === 'string' ? backdrop : '#000000';
	if (alpha || (/^#0{6}$/.test(color) && capture.transfer === undefined)) return started;
	const { x, y, width, height } = context.area;
	const at = `${x === 0 ? '' : ` x="${num(x)}"`}${y === 0 ? '' : ` y="${num(y)}"`}`;
	return written(
		started,
		`<rect${at} width="${num(width)}" height="${num(height)}" fill="${escape(color)}"/>`
	);
};

/** A transparency group ended; a soft mask's, its markup made the mask the `gs` that follows sets. */
export const endGroup: Handler = (walk, args, _index, context) => {
	const marked = {
		...walk,
		marking: markingAfter(walk.marking, OPS.endGroup, args, context.objects.groups).marking,
	};
	const capture = marked.groups.at(-1);
	const ended = restore({ ...marked, groups: marked.groups.slice(0, -1) });
	if (capture === undefined) return ended;
	const content = walk.run.body;
	return {
		...ended,
		run: { ...ended.run, body: capture.outer },
		// Written again where the mask is defined, and counted there.
		written: ended.written - content.length,
		pendingMask: {
			serial: capture.serial,
			alpha: capture.alpha,
			content,
			...(capture.transfer === undefined ? {} : { transfer: capture.transfer }),
		},
	};
};

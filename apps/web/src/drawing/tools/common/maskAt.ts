import { SVG_NAMESPACE } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { parseColor } from '../../../lib/color.js';
import { isPlainTransform } from '../../document/canvasTransform.js';
import { soleReference } from '../../document/dom.js';
import { styleNames, styleValue } from '../../document/layers.js';
import {
	IDENTITY,
	lengthScale,
	type Mat,
	multiply,
	parseTransform,
	type Point,
} from '../../geometry.js';
import { NUMBER_SOURCE } from '../../numbers.js';
import { isDecoded } from '../raster/probe.js';
import { hrefOf } from '../raster/surface.js';

/** Above this much of a layer under a press, it is picked: half, as in Photoshop. */
export const SEEN = 0.5;

const WORK = 250_000;

const ELEMENT_WORK = 10;

const DEEPEST = 32;

const NUMBER = new RegExp(`^\\s*${NUMBER_SOURCE}\\s*$`, 'i');

const NAMED: Readonly<Record<string, string>> = { white: '#ffffff', black: '#000000' };

const cssOf = (value: string): string => NAMED[value] ?? value;

const oneOf =
	(...values: readonly string[]) =>
	(value: string): boolean =>
		values.includes(value);

const anything = (): boolean => true;

const isNumber = (value: string): boolean => NUMBER.test(value);

const isSize = (value: string): boolean => isNumber(value) && Number(value) >= 0;

const isRule = oneOf('nonzero', 'evenodd');

const isReference = (value: string): boolean =>
	value === 'none' || soleReference(value) !== undefined;

const READS: Readonly<Record<string, (value: string) => boolean>> = {
	id: anything,
	class: anything,
	d: anything,
	points: anything,
	x: isNumber,
	y: isNumber,
	cx: isNumber,
	cy: isNumber,
	width: isSize,
	height: isSize,
	r: isSize,
	opacity: isSize,
	'fill-opacity': isSize,
	fill: (value) => value === 'none' || parseColor(cssOf(value)) !== undefined,
	stroke: oneOf('none'),
	'fill-rule': isRule,
	'clip-rule': isRule,
	transform: isPlainTransform,
	'clip-path': isReference,
	'mask-type': oneOf('alpha', 'luminance'),
	maskUnits: oneOf('userSpaceOnUse'),
	maskContentUnits: oneOf('userSpaceOnUse'),
	clipPathUnits: oneOf('userSpaceOnUse'),
	preserveAspectRatio: oneOf('none'),
	href: anything,
};

const setOf = (names: string): ReadonlySet<string> => new Set(names.split(' '));

const BOX = ['x', 'y', 'width', 'height'];
const PAINT = setOf('opacity fill fill-opacity fill-rule clip-rule stroke');
const STYLED = new Set([...PAINT, ...setOf('clip-path mask mask-type')]);

const CLIPPING = setOf('path rect circle polygon');
const MASKING = new Set([...CLIPPING, 'g', 'image']);
const HOLDERS = setOf('g mask clipPath');
const LABELS = setOf('title desc metadata');
const INERT = new Set([
	...LABELS,
	...setOf('defs mask clipPath linearGradient radialGradient pattern filter'),
]);

const AROUND = setOf(
	'id class x y width height opacity transform clip-path mask filter mask-type maskUnits maskContentUnits clipPathUnits viewBox version baseProfile preserveAspectRatio mix-blend-mode isolation'
);
const PLACED_STYLE = new Set([
	...STYLED,
	...setOf('filter display visibility mix-blend-mode isolation'),
]);

const PNG = /^data:image\/png[;,]/i;

const said = (element: Element, name: string): string | undefined =>
	(
		(STYLED.has(name) ? styleValue(element, name) : undefined) ?? element.getAttribute(name)
	)?.trim();

const numberSaid = (element: Element, name: string, fallback = 0): number =>
	Number(said(element, name) ?? fallback);

const shareSaid = (element: Element, name: string): number =>
	Math.min(1, numberSaid(element, name, 1));

const says = (element: Element, name: 'mask' | 'clip-path'): boolean =>
	!['none', undefined].includes(said(element, name));

const attributeNames = (element: Element): readonly string[] =>
	[...element.attributes]
		.filter((attribute) => attribute.namespaceURI === null && attribute.name !== 'style')
		.map((attribute) => attribute.name);

const isReadExactly = (element: Element): boolean =>
	element.namespaceURI === SVG_NAMESPACE &&
	styleNames(element).every((name) => STYLED.has(name)) &&
	[...attributeNames(element), ...styleNames(element)].every(
		(name) =>
			READS[name]?.(said(element, name) ?? '') === true &&
			!(PAINT.has(name) && HOLDERS.has(element.localName)) &&
			!(name === 'clip-path' && element.localName === 'mask')
	);

const isPlacedPlainly = (element: Element): boolean =>
	!element.hasAttribute('transform-origin') &&
	isPlainTransform(element.getAttribute('transform') ?? '') &&
	styleNames(element).every((name) => PLACED_STYLE.has(name));

const inheritsNothing = (definition: Element, root: Element): boolean => {
	const parent = definition.parentElement;
	return (
		parent !== null &&
		attributeNames(parent).every((name) => AROUND.has(name)) &&
		styleNames(parent).every((name) => AROUND.has(name)) &&
		(parent === root || inheritsNothing(parent, root))
	);
};

const ruleSaid = (element: Element, name: 'fill-rule' | 'clip-rule'): CanvasFillRule =>
	said(element, name) === 'evenodd' ? 'evenodd' : 'nonzero';

const boxOf = (element: Element): readonly number[] => BOX.map((name) => numberSaid(element, name));

const boxOutline = (element: Element): string => {
	const [x = 0, y = 0, width = 0, height = 0] = boxOf(element);
	const [right, bottom] = [x + width, y + height];
	return width === 0 || height === 0
		? ''
		: `M${x} ${y}L${right} ${y}L${right} ${bottom}L${x} ${bottom}Z`;
};

const outlineOf = (shape: Element): string => {
	if (shape.localName === 'path') return shape.getAttribute('d') ?? '';
	if (shape.localName === 'polygon') return `M${shape.getAttribute('points') ?? ''}Z`;
	if (shape.localName === 'rect') return boxOutline(shape);
	const r = numberSaid(shape, 'r');
	return `M${numberSaid(shape, 'cx') - r} ${numberSaid(shape, 'cy')}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
};

const isRegionKnown = (mask: Element): boolean => {
	const given = ['maskUnits', ...BOX].filter((name) => mask.hasAttribute(name));
	return given.length === 0 || given.length === BOX.length + 1;
};

const isReadPicture = (image: Element): boolean =>
	PNG.test(hrefOf(image) ?? '') &&
	numberSaid(image, 'width') > 0 &&
	numberSaid(image, 'height') > 0 &&
	said(image, 'preserveAspectRatio') === 'none';

/** Reads the masks and clip paths on one press, `scale` screen pixels to a user unit. */
export type MaskReader = Readonly<{
	/**
	 * How far an element's own `mask` and `clip-path` let it show at `point`,
	 * in the drawing's units, 0 to 1; its `clip-path` alone where its `mask` is
	 * the editor's clip. A clip lets show what is within `slop` of it.
	 */
	own: (element: Element, point: Point, slop: number, clipped?: boolean) => number;
	/** The same, with those of the groups inside it that hold nothing else. */
	within: (element: Element, point: Point, slop: number) => number;
}>;

/**
 * A reader for one press on the drawing under `root`. A definition is read
 * only where everything in it is of a kind read exactly; any other lets
 * everything show, as do all once a press has read `WORK`.
 */
export const masksIn = (root: Element, scale: number): MaskReader => {
	const left = cell(WORK);
	const spent = (work: number): boolean => {
		left.current -= work;
		return left.current < 0;
	};

	const found = cell<ReadonlyMap<string, Element> | undefined>(undefined);
	const elementsById = (): ReadonlyMap<string, Element> => {
		found.current ??=
			root.querySelector('style') === null
				? new Map(
						[root, ...root.querySelectorAll('[id]')]
							.reverse()
							.map((each) => [each.getAttribute('id') ?? '', each])
					)
				: new Map();
		return found.current;
	};

	const drawing = cell<CanvasRenderingContext2D | null | undefined>(undefined);
	const contextOf = (): CanvasRenderingContext2D | null => {
		if (drawing.current === undefined) {
			const canvas = document.createElement('canvas');
			canvas.width = 1;
			canvas.height = 1;
			drawing.current = canvas.getContext('2d', { willReadFrequently: true });
		}
		return drawing.current;
	};

	const referred = (element: Element, name: 'mask' | 'clip-path'): Element | undefined => {
		const id = soleReference(said(element, name) ?? null);
		const definition = id === undefined ? undefined : elementsById().get(id);
		return definition?.namespaceURI === SVG_NAMESPACE &&
			definition.localName === (name === 'mask' ? 'mask' : 'clipPath')
			? definition
			: undefined;
	};

	const depths = new Map<Element, number>();

	const contentDepth = (element: Element, kinds: ReadonlySet<string>, room: number): number => {
		const name = element.localName;
		if (INERT.has(name)) return 0;
		if (!kinds.has(name) || room < 0 || spent(ELEMENT_WORK)) return Infinity;
		if (!isReadExactly(element) || (name === 'image' && !isReadPicture(element))) {
			return Infinity;
		}
		return 1 + insideDepth(element, name === 'g' ? kinds : LABELS, room - 1);
	};

	const insideDepth = (element: Element, kinds: ReadonlySet<string>, room: number): number =>
		[...element.children].reduce(
			(depth, child) => Math.max(depth, contentDepth(child, kinds, room)),
			says(element, 'clip-path') ? depthOf(referred(element, 'clip-path'), room) : 0
		);

	const depthOf = (definition: Element | undefined, room: number): number => {
		if (definition === undefined || room < 0) return Infinity;
		const known = depths.get(definition);
		if (known !== undefined) return known <= room ? known : Infinity;
		depths.set(definition, Infinity);
		const isMask = definition.localName === 'mask';
		const depth =
			isReadExactly(definition) &&
			inheritsNothing(definition, root) &&
			(!isMask || isRegionKnown(definition))
				? 1 + insideDepth(definition, isMask ? MASKING : CLIPPING, room - 1)
				: Infinity;
		depths.set(definition, depth);
		return depth;
	};

	const holds = (
		outline: string,
		at: Mat,
		point: Point,
		rule: CanvasFillRule,
		slop: number
	): boolean => {
		const ctx = contextOf();
		if (ctx === null || typeof Path2D !== 'function' || spent(ELEMENT_WORK + outline.length)) {
			return true;
		}
		const path = new Path2D(outline);
		ctx.setTransform(...at);
		if (ctx.isPointInPath(path, point.x, point.y, rule)) {
			return true;
		}
		if (slop === 0) return false;
		ctx.lineWidth = (2 * slop) / lengthScale(at);
		return ctx.isPointInStroke(path, point.x, point.y);
	};

	const placed = (element: Element, above: Mat): Mat =>
		multiply(above, parseTransform(element.getAttribute('transform')));

	const lets = (element: Element, at: Mat, point: Point, slop = 0): boolean => {
		const clip = referred(element, 'clip-path');
		if (clip === undefined) return true;
		const inside = placed(clip, at);
		return (
			[...clip.children].some((child) => {
				if (INERT.has(child.localName)) return false;
				const own = placed(child, inside);
				return (
					holds(outlineOf(child), own, point, ruleSaid(child, 'clip-rule'), slop) &&
					lets(child, own, point, slop)
				);
			}) && lets(clip, at, point, slop)
		);
	};

	const paints = (
		element: Element,
		above: Mat,
		point: Point,
		ctx: CanvasRenderingContext2D
	): boolean => {
		if (INERT.has(element.localName) || spent(ELEMENT_WORK)) return true;
		const at = placed(element, above);
		if (!lets(element, at, point)) return true;
		if (element.localName === 'g') {
			return [...element.children].every((child) => paints(child, at, point, ctx));
		}
		ctx.setTransform(
			...multiply([scale, 0, 0, scale, 0.5 - point.x * scale, 0.5 - point.y * scale], at)
		);
		ctx.globalAlpha = shareSaid(element, 'opacity');
		if (element.localName === 'image') {
			const [x = 0, y = 0, width = 0, height = 0] = boxOf(element);
			const work = Math.min(WORK / 3, WORK / 50 + (hrefOf(element) ?? '').length / 50);
			if (spent(work) || !isDecoded(ctx, element as SVGImageElement)) return false;
			ctx.drawImage(element as SVGImageElement, x, y, width, height);
			return true;
		}
		const outline = outlineOf(element);
		const fill = said(element, 'fill') ?? 'black';
		if (fill === 'none' || spent(outline.length)) return true;
		ctx.globalAlpha *= shareSaid(element, 'fill-opacity');
		ctx.fillStyle = cssOf(fill);
		ctx.fill(new Path2D(outline), ruleSaid(element, 'fill-rule'));
		return true;
	};

	const masked = (element: Element, at: Mat, point: Point): number => {
		const mask = referred(element, 'mask');
		const ctx = contextOf();
		if (mask === undefined || ctx === null) return 1;
		if (mask.hasAttribute('maskUnits') && !holds(boxOutline(mask), at, point, 'nonzero', 0)) {
			return 0;
		}
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, 1, 1);
		if (![...mask.children].every((child) => paints(child, at, point, ctx))) return 1;
		const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
		const luminance = (0.2125 * r + 0.7154 * g + 0.0721 * b) / 255;
		return (a / 255) * (said(mask, 'mask-type') === 'alpha' ? 1 : luminance);
	};

	const placeOf = (element: Element, room = DEEPEST): Mat | undefined => {
		if (element === root) return IDENTITY;
		const parent = element.parentElement;
		if (parent === null || room < 0 || !isPlacedPlainly(element)) return undefined;
		if (parent !== root && parent.localName !== 'g') return undefined;
		const above = placeOf(parent, room - 1);
		return above === undefined ? undefined : placed(element, above);
	};

	const readable = (element: Element, name: 'mask' | 'clip-path'): boolean =>
		depthOf(referred(element, name), DEEPEST) <= DEEPEST;

	const own: MaskReader['own'] = (element, point, slop, clipped = false) => {
		const names = (['clip-path', 'mask'] as const).filter(
			(name) => !(clipped && name === 'mask') && says(element, name)
		);
		if (names.length === 0 || left.current < 0 || element.localName === 'svg') return 1;
		const at = placeOf(element);
		if (at === undefined || lengthScale(at) === 0) return 1;
		const shares = names
			.filter((name) => readable(element, name))
			.map((name) =>
				name === 'mask'
					? masked(element, at, point)
					: Number(lets(element, at, point, slop))
			);
		return left.current < 0 ? 1 : shares.reduce((a, b) => a * b, 1);
	};

	const within = (element: Element, point: Point, slop: number, room = DEEPEST): number => {
		const share = own(element, point, slop);
		if (share === 0 || element.localName !== 'g' || room === 0) return share;
		const drawn = [...element.children].filter((child) => !INERT.has(child.localName));
		const [only] = drawn;
		return drawn.length === 1 && only !== undefined
			? share * within(only, point, slop, room - 1)
			: share;
	};

	return { own, within };
};

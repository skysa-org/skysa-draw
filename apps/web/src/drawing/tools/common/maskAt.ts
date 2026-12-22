import { SVG_NAMESPACE } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { parseColor } from '../../../lib/color.js';
import { isPlainTransform } from '../../document/canvasTransform.js';
import { soleReference } from '../../document/dom.js';
import { declarationsOf } from '../../document/layers.js';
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

const ATTRIBUTE_WORK = 5;

const DEEPEST = 32;

const LONGEST = 1000;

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
	x: isNumber,
	y: isNumber,
	width: isSize,
	height: isSize,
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
const UNBOUNDED = setOf('id class d href');
const PAINT = setOf('opacity fill fill-opacity fill-rule clip-rule stroke');

const CLIPPING = setOf('path rect');
const MASKING = setOf('path rect g image');
const HOLDERS = setOf('g mask clipPath');
const LABELS = setOf('title desc metadata');
const INERT = new Set([
	...LABELS,
	...setOf('defs mask clipPath linearGradient radialGradient pattern filter'),
]);

const AROUND = setOf(
	'id class x y width height opacity transform clip-path mask filter mask-type maskUnits maskContentUnits clipPathUnits viewBox version baseProfile preserveAspectRatio'
);
const PLACED_STYLE = setOf(
	'opacity fill fill-opacity fill-rule clip-rule stroke clip-path mask mask-type filter display visibility mix-blend-mode isolation'
);
const STYLED_AROUND = setOf('opacity clip-path mask mask-type filter mix-blend-mode isolation');

const PNG = /^data:image\/png[;,]/i;

type Reference = 'mask' | 'clip-path';

const said = (element: Element, name: string): string | undefined =>
	element.getAttribute(name)?.trim();

const numberSaid = (element: Element, name: string, fallback = 0): number =>
	Number(said(element, name) ?? fallback);

const shareSaid = (element: Element, name: string): number =>
	Math.min(1, numberSaid(element, name, 1));

const attributesOf = (element: Element): readonly Attr[] =>
	[...element.attributes].filter((attribute) => attribute.namespaceURI === null);

const isReadExactly = (element: Element): boolean =>
	element.namespaceURI === SVG_NAMESPACE &&
	attributesOf(element).every(
		({ name, value }) =>
			(UNBOUNDED.has(name) || value.length <= LONGEST) &&
			READS[name]?.(value.trim()) === true &&
			!(PAINT.has(name) && HOLDERS.has(element.localName)) &&
			!(name === 'clip-path' && element.localName === 'mask')
	);

const stylesOnly = (element: Element, names: ReadonlySet<string>): boolean =>
	declarationsOf(element).every(({ property }) => names.has(property));

const isPlacedPlainly = (element: Element): boolean => {
	const transform = element.getAttribute('transform') ?? '';
	return (
		!element.hasAttribute('transform-origin') &&
		transform.length <= LONGEST &&
		isPlainTransform(transform) &&
		stylesOnly(element, PLACED_STYLE)
	);
};

const referenceSaid = (element: Element, name: Reference): string | undefined => {
	const styled = declarationsOf(element).filter(({ property }) => property === name);
	return styled.length > 1 || styled.some(({ raw }) => raw.includes('!'))
		? undefined
		: soleReference(styled[0]?.value ?? element.getAttribute(name));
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

const outlineOf = (shape: Element): string =>
	shape.localName === 'path' ? (shape.getAttribute('d') ?? '') : boxOutline(shape);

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

	const defined = (id: string | undefined, name: Reference): Element | undefined => {
		const definition = id === undefined ? undefined : elementsById().get(id);
		return definition?.namespaceURI === SVG_NAMESPACE &&
			definition.localName === (name === 'mask' ? 'mask' : 'clipPath')
			? definition
			: undefined;
	};

	const clipOf = (element: Element): Element | undefined =>
		defined(soleReference(said(element, 'clip-path') ?? null), 'clip-path');

	const plainAround = new Map<Element, boolean>();
	const inheritsNothing = (definition: Element): boolean => {
		const parent = definition.parentElement;
		if (parent === null) return false;
		const known = plainAround.get(parent);
		if (known !== undefined) return known;
		const plain =
			attributesOf(parent).every(({ name }) => name === 'style' || AROUND.has(name)) &&
			stylesOnly(parent, STYLED_AROUND) &&
			(parent === root || inheritsNothing(parent));
		plainAround.set(parent, plain);
		return plain;
	};

	const depths = new Map<Element, number>();

	const contentDepth = (element: Element, kinds: ReadonlySet<string>, room: number): number => {
		const name = element.localName;
		if (INERT.has(name)) return 0;
		const work = ELEMENT_WORK + ATTRIBUTE_WORK * element.attributes.length;
		if (!kinds.has(name) || room < 0 || spent(work)) return Infinity;
		if (!isReadExactly(element) || (name === 'image' && !isReadPicture(element))) {
			return Infinity;
		}
		return 1 + insideDepth(element, name === 'g' ? kinds : LABELS, room - 1);
	};

	const insideDepth = (element: Element, kinds: ReadonlySet<string>, room: number): number =>
		[...element.children].reduce(
			(depth, child) => Math.max(depth, contentDepth(child, kinds, room)),
			[undefined, 'none'].includes(said(element, 'clip-path'))
				? 0
				: depthOf(clipOf(element), room)
		);

	const depthOf = (definition: Element | undefined, room: number): number => {
		if (definition === undefined || room < 0) return Infinity;
		const known = depths.get(definition);
		if (known !== undefined) return known <= room ? known : Infinity;
		depths.set(definition, Infinity);
		const isMask = definition.localName === 'mask';
		const depth =
			isReadExactly(definition) &&
			inheritsNothing(definition) &&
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

	const lets = (clip: Element | undefined, at: Mat, point: Point, slop = 0): boolean => {
		if (clip === undefined) return true;
		const inside = placed(clip, at);
		return (
			[...clip.children].some((child) => {
				if (INERT.has(child.localName)) return false;
				const own = placed(child, inside);
				return (
					holds(outlineOf(child), own, point, ruleSaid(child, 'clip-rule'), slop) &&
					lets(clipOf(child), own, point, slop)
				);
			}) && lets(clipOf(clip), at, point, slop)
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
		if (!lets(clipOf(element), at, point)) return true;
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

	const masked = (mask: Element, at: Mat, point: Point): number => {
		const ctx = contextOf();
		if (ctx === null) return 1;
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

	const places = new Map<Element, Mat | undefined>([[root, IDENTITY]]);
	const placeOf = (element: Element, room = DEEPEST): Mat | undefined => {
		if (places.has(element)) return places.get(element);
		const parent = element.parentElement;
		const nested = parent === root || parent?.localName === 'g';
		const above =
			parent !== null && nested && room > 0 && isPlacedPlainly(element)
				? placeOf(parent, room - 1)
				: undefined;
		const at = above === undefined ? undefined : placed(element, above);
		places.set(element, at);
		return at;
	};

	const definitions = new Map<Element, Readonly<Record<Reference, Element | undefined>>>();
	const definitionsOf = (element: Element): Readonly<Record<Reference, Element | undefined>> => {
		const known = definitions.get(element);
		if (known !== undefined) return known;
		const readable = (name: Reference): Element | undefined => {
			const definition = defined(referenceSaid(element, name), name);
			return depthOf(definition, DEEPEST) <= DEEPEST ? definition : undefined;
		};
		const both = { mask: readable('mask'), 'clip-path': readable('clip-path') };
		definitions.set(element, both);
		return both;
	};

	const own: MaskReader['own'] = (element, point, slop, clipped = false) => {
		if (left.current < 0 || element.localName === 'svg') return 1;
		const { mask, 'clip-path': clip } = definitionsOf(element);
		const masks = clipped ? undefined : mask;
		const at = masks === undefined && clip === undefined ? undefined : placeOf(element);
		if (at === undefined || lengthScale(at) === 0) return 1;
		const share = lets(clip, at, point, slop) ? 1 : 0;
		const shown = share === 0 || masks === undefined ? share : masked(masks, at, point);
		return left.current < 0 ? 1 : shown;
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

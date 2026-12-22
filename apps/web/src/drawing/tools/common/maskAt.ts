import { SVG_NAMESPACE } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { parseColor } from '../../../lib/color.js';
import { isPlainTransform } from '../../document/canvasTransform.js';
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

const WORK = 600_000;

const STEP = 20;

const FILL_WORK = 2;

const EDGE_WORK = 6;

const PIXEL_WORK = 240;

const DEEPEST = 32;

const LONGEST = 250;

const MOST_SIBLINGS = 50;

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

const REFERENCE = /^[ \t\n\r\f]*url\(#([\w.:-]+)\)[ \t\n\r\f]*$/;

const referenceIn = (value: string | null | undefined): string | undefined =>
	REFERENCE.exec(value ?? '')?.[1];

const isReference = (value: string): boolean =>
	value === 'none' || referenceIn(value) !== undefined;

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
const MEASURED_APART = setOf('d href');
const PAINT = setOf('opacity fill fill-opacity fill-rule clip-rule stroke');

const CLIPPING = setOf('path rect');
const MASKING = setOf('path rect g image');
const HOLDERS = setOf('g mask clipPath');
const INERT = setOf(
	'title desc metadata defs mask clipPath linearGradient radialGradient pattern filter'
);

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

const ASCII = /^[ -~\t\n\r\f]*$/;

const isReadExactly = (element: Element): boolean =>
	element.namespaceURI === SVG_NAMESPACE &&
	attributesOf(element).every(
		({ name, value }) =>
			(UNBOUNDED.has(name) || (value.length <= LONGEST && ASCII.test(value))) &&
			READS[name]?.(value.trim()) === true &&
			!(PAINT.has(name) && HOLDERS.has(element.localName)) &&
			!(name === 'clip-path' && element.localName === 'mask')
	);

const PLAIN_STYLE = /^[\w \t\n\r\f:;(),.#%!+/-]*$/;

const isPlainStyle = (style: string): boolean =>
	PLAIN_STYLE.test(style) &&
	style.split(';').every((each) => !/[()]/.test(each.replace(/\([^()]*\)/g, '')));

const stylesOnly = (element: Element, names: ReadonlySet<string>): boolean =>
	isPlainStyle(element.getAttribute('style') ?? '') &&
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

const MENTIONS = /mask|clip-path/i;

const referenceSaid = (element: Element, name: Reference): string | undefined => {
	const styled = declarationsOf(element).filter(({ property }) => property === name);
	return styled.length > 1 || styled.some(({ raw }) => raw.includes('!'))
		? undefined
		: referenceIn(styled[0]?.value ?? element.getAttribute(name));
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

type Placed = Readonly<{
	at: Mat;
	clip: Clip | undefined;
	depth: number;
}>;

type Outline = Readonly<{ path: Path2D; length: number; rule: CanvasFillRule }>;

type Clip = Placed & Readonly<{ shapes: readonly (Placed & Readonly<{ outline: Outline }>)[] }>;

type Painted = Placed &
	Readonly<
		{ opacity: number } & (
			| { outline: Outline; fill: string }
			| { image: SVGImageElement }
			| { inside: readonly Painted[] }
		)
	>;

type Mask = Readonly<{
	region: Outline | undefined;
	isAlpha: boolean;
	painted: readonly Painted[];
}>;

type Definitions = Readonly<{ mask: Mask | undefined; clip: Clip | undefined }>;

const allOf = <T>(each: readonly (T | undefined)[]): readonly T[] | undefined => {
	const made = each.filter((one) => one !== undefined);
	return made.length === each.length ? made : undefined;
};

const deepest = (each: readonly Readonly<{ depth: number }>[]): number =>
	each.reduce((most, { depth }) => Math.max(most, depth), 0);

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
 * everything show, as do all once a press has read `WORK`: each definition is
 * read once, into plain data, and every read and every step over that data is
 * counted.
 */
export const masksIn = (root: Element, scale: number): MaskReader => {
	const left = cell(WORK);
	const spent = (work: number): boolean => {
		left.current -= work;
		return left.current < 0;
	};

	const drawn = new Map<Element, readonly Element[]>();
	const drawnIn = (element: Element): readonly Element[] => {
		const known = drawn.get(element);
		if (known !== undefined) return known;
		const children = spent(STEP + element.childElementCount) ? [] : [...element.children];
		const drawing = children.filter((child) => !INERT.has(child.localName));
		drawn.set(element, drawing);
		return drawing;
	};

	const lengthOf = (element: Element): number =>
		[...element.attributes].reduce(
			(sum, { name, value }) => sum + (MEASURED_APART.has(name) ? 0 : value.length),
			0
		);

	const isRead = (element: Element): boolean =>
		!spent(STEP * (1 + element.attributes.length)) &&
		!spent(lengthOf(element)) &&
		isReadExactly(element);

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

	const definedAs = (id: string | undefined, name: string): Element | undefined => {
		const definition = id === undefined ? undefined : elementsById().get(id);
		return definition?.localName === name ? definition : undefined;
	};

	const plainAround = new Map<Element, boolean>();
	const inheritsNothing = (definition: Element, room = DEEPEST): boolean => {
		const parent = definition.parentElement;
		if (parent === null || room === 0) return false;
		const known = plainAround.get(parent);
		if (known !== undefined) return known;
		const plain =
			!spent(STEP * (1 + parent.attributes.length)) &&
			!spent(parent.getAttribute('style')?.length ?? 0) &&
			attributesOf(parent).every(({ name }) => name === 'style' || AROUND.has(name)) &&
			stylesOnly(parent, STYLED_AROUND) &&
			(parent === root || inheritsNothing(parent, room - 1));
		plainAround.set(parent, plain);
		return plain;
	};

	const outlined = (outline: string, rule: CanvasFillRule): Outline | undefined =>
		typeof Path2D !== 'function' || spent(outline.length)
			? undefined
			: { path: new Path2D(outline), length: outline.length, rule };

	const clipSaid = (element: Element, room: number): Clip | 'none' | undefined => {
		const value = said(element, 'clip-path');
		return value === undefined || value === 'none'
			? 'none'
			: clipRead(definedAs(referenceIn(value), 'clipPath'), room);
	};

	const placedRead = (
		element: Element,
		inside: readonly Readonly<{ depth: number }>[],
		room: number
	): Placed | undefined => {
		const clip = clipSaid(element, room);
		if (clip === undefined) return undefined;
		const own = clip === 'none' ? undefined : clip;
		return {
			at: parseTransform(element.getAttribute('transform')),
			clip: own,
			depth: 1 + Math.max(own?.depth ?? 0, deepest(inside)),
		};
	};

	const clips = new Map<Element, Clip | undefined>();
	const clipRead = (definition: Element | undefined, room: number): Clip | undefined => {
		if (definition === undefined || room <= 0) return undefined;
		const known = clips.get(definition);
		if (known !== undefined || clips.has(definition)) {
			return known !== undefined && known.depth <= room ? known : undefined;
		}
		clips.set(definition, undefined);
		if (!isRead(definition) || !inheritsNothing(definition)) return undefined;
		const shapes = allOf(
			drawnIn(definition).map((child) => {
				if (!CLIPPING.has(child.localName) || !isRead(child) || drawnIn(child).length > 0) {
					return undefined;
				}
				const outline = outlined(outlineOf(child), ruleSaid(child, 'clip-rule'));
				const place = placedRead(child, [], room - 1);
				return outline === undefined || place === undefined
					? undefined
					: { ...place, outline };
			})
		);
		const place = shapes === undefined ? undefined : placedRead(definition, shapes, room - 1);
		const clip = shapes === undefined || place === undefined ? undefined : { ...place, shapes };
		clips.set(definition, clip);
		return clip;
	};

	const paintedRead = (element: Element, room: number): Painted | undefined => {
		const name = element.localName;
		if (room <= 0 || !MASKING.has(name) || !isRead(element)) return undefined;
		const children = drawnIn(element);
		if (name !== 'g' && children.length > 0) return undefined;
		const inside = allOf(children.map((child) => paintedRead(child, room - 1)));
		const place = inside === undefined ? undefined : placedRead(element, inside, room - 1);
		if (inside === undefined || place === undefined) return undefined;
		const opacity = shareSaid(element, 'opacity');
		if (name === 'g') return { ...place, opacity, inside };
		if (name === 'image') {
			return isReadPicture(element)
				? { ...place, opacity, image: element as SVGImageElement }
				: undefined;
		}
		const outline = outlined(outlineOf(element), ruleSaid(element, 'fill-rule'));
		const fill = said(element, 'fill') ?? 'black';
		const shown = fill === 'none' ? 0 : shareSaid(element, 'fill-opacity');
		return outline === undefined
			? undefined
			: { ...place, opacity: opacity * shown, outline, fill: cssOf(fill) };
	};

	const maskReads = new Map<Element, Mask | undefined>();
	const maskRead = (definition: Element | undefined): Mask | undefined => {
		if (definition === undefined) return undefined;
		if (maskReads.has(definition)) return maskReads.get(definition);
		maskReads.set(definition, undefined);
		if (!isRead(definition) || !isRegionKnown(definition) || !inheritsNothing(definition)) {
			return undefined;
		}
		const painted = allOf(drawnIn(definition).map((child) => paintedRead(child, DEEPEST - 1)));
		const region = outlined(boxOutline(definition), 'nonzero');
		const mask =
			painted === undefined || region === undefined
				? undefined
				: {
						region: definition.hasAttribute('maskUnits') ? region : undefined,
						isAlpha: said(definition, 'mask-type') === 'alpha',
						painted,
					};
		maskReads.set(definition, mask);
		return mask;
	};

	const holds = (outline: Outline, at: Mat, point: Point, slop: number): boolean => {
		const ctx = contextOf();
		if (ctx === null || spent(STEP + FILL_WORK * outline.length)) return true;
		ctx.setTransform(...at);
		if (ctx.isPointInPath(outline.path, point.x, point.y, outline.rule)) return true;
		if (slop === 0 || spent(STEP + EDGE_WORK * outline.length)) return left.current < 0;
		ctx.lineWidth = (2 * slop) / lengthScale(at);
		return ctx.isPointInStroke(outline.path, point.x, point.y);
	};

	const lets = (clip: Clip | undefined, at: Mat, point: Point, slop = 0): boolean => {
		if (clip === undefined || spent(STEP)) return true;
		const inside = multiply(at, clip.at);
		return (
			clip.shapes.some((shape) => {
				const own = multiply(inside, shape.at);
				return holds(shape.outline, own, point, slop) && lets(shape.clip, own, point, slop);
			}) && lets(clip.clip, at, point, slop)
		);
	};

	const paints = (
		painted: Painted,
		above: Mat,
		point: Point,
		ctx: CanvasRenderingContext2D
	): boolean => {
		if (spent(STEP)) return false;
		const at = multiply(above, painted.at);
		if (!lets(painted.clip, at, point)) return true;
		if ('inside' in painted) {
			return painted.inside.every((child) => paints(child, at, point, ctx));
		}
		ctx.setTransform(
			...multiply([scale, 0, 0, scale, 0.5 - point.x * scale, 0.5 - point.y * scale], at)
		);
		ctx.globalAlpha = painted.opacity;
		if ('image' in painted) {
			const { image } = painted;
			const [x = 0, y = 0, width = 0, height = 0] = boxOf(image);
			const work = Math.min(WORK / 3, WORK / 50 + (hrefOf(image) ?? '').length / 50);
			if (spent(work) || !isDecoded(ctx, image)) return false;
			ctx.drawImage(image, x, y, width, height);
			return true;
		}
		if (spent(painted.outline.length)) return false;
		ctx.fillStyle = painted.fill;
		ctx.fill(painted.outline.path, painted.outline.rule);
		return true;
	};

	const masked = (mask: Mask, at: Mat, point: Point): number => {
		const ctx = contextOf();
		if (ctx === null || spent(PIXEL_WORK)) return 1;
		if (mask.region !== undefined && !holds(mask.region, at, point, 0)) return 0;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, 1, 1);
		if (!mask.painted.every((each) => paints(each, at, point, ctx))) return 1;
		const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
		const luminance = (0.2125 * r + 0.7154 * g + 0.0721 * b) / 255;
		return (a / 255) * (mask.isAlpha ? 1 : luminance);
	};

	const places = new Map<Element, Mat | undefined>([[root, IDENTITY]]);
	const placeOf = (element: Element, room = DEEPEST): Mat | undefined => {
		if (places.has(element)) return places.get(element);
		const parent = element.parentElement;
		const nested = parent === root || parent?.localName === 'g';
		const above =
			parent !== null &&
			nested &&
			room > 0 &&
			!spent(STEP + (element.getAttribute('style')?.length ?? 0)) &&
			isPlacedPlainly(element)
				? placeOf(parent, room - 1)
				: undefined;
		const at =
			above === undefined
				? undefined
				: multiply(above, parseTransform(element.getAttribute('transform')));
		places.set(element, at);
		return at;
	};

	const definitions = new Map<Element, Definitions>();
	const definitionsOf = (element: Element): Definitions => {
		const known = definitions.get(element);
		if (known !== undefined) return known;
		const style = element.getAttribute('style') ?? '';
		const says =
			element.hasAttribute('mask') ||
			element.hasAttribute('clip-path') ||
			MENTIONS.test(style);
		const read = says && !spent(STEP + style.length);
		const both = {
			mask: read ? maskRead(definedAs(referenceSaid(element, 'mask'), 'mask')) : undefined,
			clip: read
				? clipRead(definedAs(referenceSaid(element, 'clip-path'), 'clipPath'), DEEPEST)
				: undefined,
		};
		definitions.set(element, both);
		return both;
	};

	const own: MaskReader['own'] = (element, point, slop, clipped = false) => {
		if (left.current < 0 || element.localName === 'svg') return 1;
		const { mask, clip } = definitionsOf(element);
		const masks = clipped ? undefined : mask;
		const at = masks === undefined && clip === undefined ? undefined : placeOf(element);
		if (at === undefined || lengthScale(at) === 0) return 1;
		const share = lets(clip, at, point, slop) ? 1 : 0;
		const shown = share === 0 || masks === undefined ? share : masked(masks, at, point);
		return left.current < 0 ? 1 : shown;
	};

	const within = (element: Element, point: Point, slop: number, room = DEEPEST): number => {
		const share = own(element, point, slop);
		const looks = element.localName === 'g' && element.childElementCount <= MOST_SIBLINGS;
		if (share === 0 || room === 0 || !looks) return share;
		const [only, more] = drawnIn(element);
		return only !== undefined && more === undefined
			? share * within(only, point, slop, room - 1)
			: share;
	};

	return { own, within };
};

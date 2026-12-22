import { isGraphicsElement, SVG_NAMESPACE } from '@skysa/draw-core';
import { type Cell, cell } from '@skysa/storage';

import { canvasBoxOf } from '../../document/crop.js';
import { definitionById, soleReference } from '../../document/dom.js';
import type { EditorDocument } from '../../document/model.js';
import {
	apply,
	type Box,
	boxContains,
	invert,
	parseTransform,
	type Point,
} from '../../geometry.js';
import { parseColor } from '../raster/pixels.js';
import { colorOfPicture } from '../raster/probe.js';
import { hrefOf } from '../raster/surface.js';
import { declaredUp } from '../vector/hit.js';
import type { Measure } from '../vector/measure.js';

type PremultipliedInk = readonly [number, number, number, number];

type Read<T> = T | undefined;

type Reading = Readonly<{
	root: Element;
	canvas: Box;
	measure: Measure;
	left: Cell<number>;
	depth: number;
}>;

const CLEAR: PremultipliedInk = [0, 0, 0, 0];

const MOST_ELEMENTS = 20_000;

const MOST_REFERENCES_DEEP = 32;

const SHAPES: ReadonlySet<string> = new Set([
	'path',
	'rect',
	'circle',
	'ellipse',
	'line',
	'polyline',
	'polygon',
]);

const RULED: ReadonlySet<string> = new Set(['path', 'polyline', 'polygon']);

const CONTAINERS: ReadonlySet<string> = new Set(['g', 'a']);

const LUMA = [0.2125, 0.7154, 0.0721] as const;

const exhausted = (reading: Reading): boolean => {
	reading.left.current -= 1;
	return reading.left.current < 0 || reading.depth < 0;
};

const deeper = (reading: Reading): Reading => ({ ...reading, depth: reading.depth - 1 });

const styled = (element: Element, property: string, stopAt = element): string => {
	const computed = getComputedStyle(element).getPropertyValue(property).trim();
	return computed === '' ? (declaredUp(element, property, stopAt) ?? '') : computed;
};

const numberOr = (text: string, fallback: number): number => {
	const value = Number.parseFloat(text);
	return Number.isFinite(value) ? value : fallback;
};

const isShown = (element: Element, reading: Reading): boolean =>
	!['hidden', 'collapse'].includes(styled(element, 'visibility', reading.root));

const inOwnUnits = (element: Element, point: Point): Read<Point> => {
	const matrix = parseTransform(element.getAttribute('transform'));
	return matrix[0] * matrix[3] === matrix[1] * matrix[2]
		? undefined
		: apply(invert(matrix), point);
};

const inUnitsOf = (root: Element, element: Element, point: Point): Read<Point> => {
	const parent = element.parentElement;
	const outer = parent === null || parent === root ? point : inUnitsOf(root, parent, point);
	return outer === undefined ? undefined : inOwnUnits(element, outer);
};

const scaled = ([r, g, b, a]: PremultipliedInk, by: number): PremultipliedInk => [
	r * by,
	g * by,
	b * by,
	a * by,
];

const over = (
	under: Read<PremultipliedInk>,
	top: Read<PremultipliedInk>
): Read<PremultipliedInk> => {
	if (top === undefined || top[3] === 1) return top;
	if (under === undefined) return undefined;
	const [r, g, b, a] = scaled(under, 1 - top[3]);
	return [r + top[0], g + top[1], b + top[2], a + top[3]];
};

const inkOf = (rgba: readonly [number, number, number, number], opacity = 1): PremultipliedInk => {
	const a = (rgba[3] / 255) * opacity;
	return [(rgba[0] / 255) * a, (rgba[1] / 255) * a, (rgba[2] / 255) * a, a];
};

const boxOf = (reading: Reading, element: Element): Read<Box> => {
	const box = reading.measure(element);
	return box.width > 0 && box.height > 0 ? box : undefined;
};

const inFill = (element: Element, point: Point): Read<boolean> => {
	try {
		return (element as SVGGeometryElement).isPointInFill(point);
	} catch {
		return undefined;
	}
};

const inStroke = (element: Element, point: Point): Read<boolean> => {
	try {
		return (element as SVGGeometryElement).isPointInStroke(point);
	} catch {
		return undefined;
	}
};

const outlineOf = (element: Element): string =>
	element.localName === 'path'
		? (element.getAttribute('d') ?? '')
		: `M${element.getAttribute('points') ?? ''}`;

const inOutline = (element: Element, point: Point, rule: CanvasFillRule): Read<boolean> => {
	const canvas = document.createElement('canvas');
	canvas.width = 1;
	canvas.height = 1;
	try {
		return canvas
			.getContext('2d')
			?.isPointInPath(new Path2D(outlineOf(element)), point.x, point.y, rule);
	} catch {
		return undefined;
	}
};

const inClipShape = (element: Element, point: Point, reading: Reading): Read<boolean> => {
	const ruleOf = (property: string): CanvasFillRule =>
		styled(element, property, reading.root) === 'evenodd' ? 'evenodd' : 'nonzero';
	const rule = ruleOf('clip-rule');
	return RULED.has(element.localName) && rule !== ruleOf('fill-rule')
		? inOutline(element, point, rule)
		: inFill(element, point);
};

const usedBy = (use: Element, root: Element): Element | undefined => {
	const id = /^#(.+)$/.exec(hrefOf(use) ?? '')?.[1];
	return id === undefined
		? undefined
		: [...root.querySelectorAll('[id]')].find((each) => each.getAttribute('id') === id);
};

const inUsed = (use: Element, point: Point): Point => ({
	x: point.x - numberOr(use.getAttribute('x') ?? '', 0),
	y: point.y - numberOr(use.getAttribute('y') ?? '', 0),
});

const inUnits = (
	units: string | null,
	element: Element,
	point: Point,
	reading: Reading
): Read<Point> => {
	if (units !== 'objectBoundingBox') return point;
	const box = boxOf(reading, element);
	return box === undefined
		? undefined
		: { x: (point.x - box.x) / box.width, y: (point.y - box.y) / box.height };
};

const regionOf = (mask: Element, element: Element, reading: Reading): Read<Box> => {
	const inUser = mask.getAttribute('maskUnits') === 'userSpaceOnUse';
	const box = inUser ? { x: 0, y: 0, width: 1, height: 1 } : boxOf(reading, element);
	if (box === undefined) return undefined;
	const lengthOf = (name: string, fallback: string, whole: number): number => {
		const text = mask.getAttribute(name) ?? fallback;
		const value = numberOr(text, numberOr(fallback, 0));
		return text.trim().endsWith('%') ? (value / 100) * (inUser ? whole : 1) : value;
	};
	const { canvas } = reading;
	return {
		x: box.x + lengthOf('x', '-10%', canvas.width) * box.width,
		y: box.y + lengthOf('y', '-10%', canvas.height) * box.height,
		width: lengthOf('width', '120%', canvas.width) * box.width,
		height: lengthOf('height', '120%', canvas.height) * box.height,
	};
};

const definitionOf = (
	element: Element,
	property: 'mask' | 'clip-path',
	reading: Reading
): Element | undefined => {
	const id = soleReference(styled(element, property));
	return id === undefined
		? undefined
		: definitionById(reading.root, id, property === 'mask' ? 'mask' : 'clipPath');
};

const mayClip = (element: Element, outer: Point, reading: Reading): boolean => {
	if (exhausted(reading)) return true;
	if (styled(element, 'display') === 'none' || !isShown(element, reading)) return false;
	const point = inOwnUnits(element, outer);
	if (point === undefined) return false;
	const holds = (): boolean => {
		if (SHAPES.has(element.localName)) return inClipShape(element, point, reading) !== false;
		if (element.localName === 'text') return boxContains(reading.measure(element), point);
		const used = element.localName === 'use' ? usedBy(element, reading.root) : undefined;
		return used !== undefined && mayClip(used, inUsed(element, point), deeper(reading));
	};
	return holds() && clipAt(element, point, reading) > 0;
};

const clipAt = (element: Element, point: Point, reading: Reading): number => {
	const clip = definitionOf(element, 'clip-path', reading);
	if (clip === undefined || exhausted(reading)) return 1;
	const placed = inOwnUnits(clip, point);
	if (placed === undefined) return 0;
	const inside = inUnits(clip.getAttribute('clipPathUnits'), element, placed, reading);
	if (inside === undefined) return 1;
	const within = deeper(reading);
	return [...clip.children].some((child) => mayClip(child, inside, within))
		? clipAt(clip, placed, within)
		: 0;
};

const maskAt = (element: Element, point: Point, reading: Reading): number => {
	const mask = definitionOf(element, 'mask', reading);
	if (mask === undefined || exhausted(reading)) return 1;
	const region = regionOf(mask, element, reading);
	if (region === undefined) return 1;
	if (!boxContains(region, point)) return 0;
	const inside = inUnits(mask.getAttribute('maskContentUnits'), element, point, reading);
	if (inside === undefined || styled(mask, 'color-interpolation', reading.root) === 'linearRGB')
		return 1;
	const within = deeper(reading);
	const ink = inkOfAll([...mask.children], inside, within);
	if (ink === undefined) return 1;
	const [r, g, b, a] = ink;
	const lets =
		styled(mask, 'mask-type') === 'alpha' ? a : r * LUMA[0] + g * LUMA[1] + b * LUMA[2];
	return lets === 0 ? 0 : lets * shownAt(mask, inside, within);
};

const shownAt = (element: Element, point: Point, reading: Reading): number => {
	const clip = clipAt(element, point, reading);
	return clip === 0 ? 0 : clip * maskAt(element, point, reading);
};

const draws = (element: Element): boolean =>
	element.namespaceURI === SVG_NAMESPACE &&
	(CONTAINERS.has(element.localName) || isGraphicsElement(element.localName));

const inkOfAll = (
	elements: readonly Element[],
	point: Point,
	reading: Reading
): Read<PremultipliedInk> =>
	elements.reduce<Read<PremultipliedInk>>(
		(under, each) => over(under, inkAt(each, point, reading)),
		CLEAR
	);

const shapeInk = (element: Element, point: Point, reading: Reading): Read<PremultipliedInk> => {
	const painted = (
		property: 'fill' | 'stroke',
		fallback: string,
		holds: (element: Element, point: Point) => Read<boolean>
	): Read<PremultipliedInk> => {
		const said = styled(element, property, reading.root);
		const paint = said === '' ? fallback : said;
		const inside = paint === 'none' ? false : holds(element, point);
		if (inside === false) return CLEAR;
		const color = inside === undefined ? undefined : parseColor(paint);
		const opacity = numberOr(styled(element, `${property}-opacity`, reading.root), 1);
		return color === undefined ? undefined : inkOf(color, opacity);
	};
	return over(painted('fill', '#000000', inFill), painted('stroke', 'none', inStroke));
};

const pictureInk = (image: Element, point: Point, reading: Reading): Read<PremultipliedInk> => {
	const box = boxOf(reading, image);
	if (box === undefined) return undefined;
	if (!boxContains(box, point)) return CLEAR;
	const stretched = image.getAttribute('preserveAspectRatio')?.trim() === 'none';
	const color = stretched
		? colorOfPicture(image as SVGImageElement, box, point.x, point.y)
		: undefined;
	return color === undefined ? undefined : inkOf(color);
};

const ownInk = (element: Element, point: Point, reading: Reading): Read<PremultipliedInk> => {
	const name = element.localName;
	if (CONTAINERS.has(name)) return inkOfAll([...element.children], point, reading);
	if (name === 'use') {
		const used = usedBy(element, reading.root);
		if (used === undefined) return CLEAR;
		return draws(used) ? inkAt(used, inUsed(element, point), deeper(reading)) : undefined;
	}
	if (!isShown(element, reading)) return CLEAR;
	if (SHAPES.has(name)) return shapeInk(element, point, reading);
	if (name === 'image') return pictureInk(element, point, reading);
	return boxContains(reading.measure(element), point) ? undefined : CLEAR;
};

const inkAt = (element: Element, outer: Point, reading: Reading): Read<PremultipliedInk> => {
	if (!draws(element)) return CLEAR;
	if (exhausted(reading)) return undefined;
	if (styled(element, 'display') === 'none') return CLEAR;
	const point = inOwnUnits(element, outer);
	if (point === undefined) return CLEAR;
	const alters =
		!['', 'none'].includes(styled(element, 'filter')) ||
		!['', 'normal'].includes(styled(element, 'mix-blend-mode'));
	const ink = alters ? undefined : ownInk(element, point, reading);
	if (ink?.[3] === 0) return CLEAR;
	const through = numberOr(styled(element, 'opacity'), 1) * shownAt(element, point, reading);
	if (through === 0) return CLEAR;
	return ink === undefined ? undefined : scaled(ink, through);
};

const onlyChildOf = (element: Element): Element | undefined => {
	const drawn =
		element.localName === 'g'
			? [...element.children].filter((child) => isGraphicsElement(child.localName))
			: [];
	return drawn.length === 1 ? drawn[0] : undefined;
};

const throughAt = (element: Element, point: Point, reading: Reading): number => {
	const own = shownAt(element, point, reading);
	const child = own === 0 ? undefined : onlyChildOf(element);
	const inside = child === undefined ? undefined : inOwnUnits(child, point);
	return child === undefined || inside === undefined
		? own
		: own * throughAt(child, inside, reading);
};

/** How far masks and clip paths let an element show at the press, 0 to 1. */
export type MaskReader = Readonly<{
	/** By its own `mask` and `clip-path`; `clip-path` alone for a layer whose `mask` is the editor's clip. */
	layer: (layer: Element, clipped: boolean) => number;
	/** By its own, and by those of the groups that hold nothing else inside it. */
	within: (element: Element) => number;
}>;

/**
 * Reads what `mask` and `clip-path` let show at `point`, in the drawing's
 * units, for one press: one that cannot be read lets everything show.
 */
export const masksAt = (editor: EditorDocument, measure: Measure, point: Point): MaskReader => {
	const { root } = editor;
	const reading: Reading = {
		root,
		canvas: canvasBoxOf(root, editor.size),
		measure,
		left: cell(MOST_ELEMENTS),
		depth: MOST_REFERENCES_DEEP,
	};
	const read = (
		element: Element,
		how: (element: Element, point: Point, reading: Reading) => number
	): number => {
		const local = inUnitsOf(root, element, point);
		return local === undefined ? 1 : how(element, local, reading);
	};
	return {
		layer: (layer, clipped) => read(layer, clipped ? clipAt : shownAt),
		within: (element) => read(element, throughAt),
	};
};

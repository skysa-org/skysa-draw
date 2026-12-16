import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * The pieces of SVG a PDF page is written in (`page.ts`): numbers, matrices,
 * path data, colours and gradients, each from what pdf.js answers.
 */

/** A 2-D affine transform, as canvas and SVG's `matrix()` write it. */
export type Matrix = readonly [number, number, number, number, number, number];

export type Paint =
	| Readonly<{ kind: 'color'; color: string }>
	| Readonly<{ kind: 'none' }>
	| Readonly<{ kind: 'shading'; id: string; matrix: Matrix }>
	| Readonly<{ kind: 'tiling'; pattern: Tiling }>
	| Readonly<{ kind: 'unsupported' }>;

/** A box, its least corner first: `[x0, y0, x1, y1]`. */
export type Box = readonly [number, number, number, number];

/**
 * A tiling pattern as pdf.js hands it over: its cell's own operator list,
 * which is walked as the page is (`page.ts`), its matrix, its bounding box
 * and the steps it repeats at. An uncoloured one paints in the colour it is
 * set with, which its cell does not choose.
 */
export type Tiling = Readonly<{
	cell: Readonly<{ fnArray: readonly number[]; argsArray: readonly unknown[] }>;
	uncoloured: boolean;
	/** The colour an uncoloured pattern paints in, where it is given one. */
	color: string | undefined;
	matrix: Matrix;
	box: Box;
	xStep: number;
	yStep: number;
}>;

// ---- Numbers and matrices --------------------------------------------------

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `outer` after `inner`: a point in `inner`'s space taken to `outer`'s outside it, as canvas's `transform()` composes. */
export const times = (outer: Matrix, inner: Matrix): Matrix => [
	outer[0] * inner[0] + outer[2] * inner[1],
	outer[1] * inner[0] + outer[3] * inner[1],
	outer[0] * inner[2] + outer[2] * inner[3],
	outer[1] * inner[2] + outer[3] * inner[3],
	outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
	outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
];

export const inverse = (m: Matrix): Matrix | undefined => {
	const determinant = m[0] * m[3] - m[1] * m[2];
	if (determinant === 0 || !Number.isFinite(determinant)) return undefined;
	return [
		m[3] / determinant,
		-m[1] / determinant,
		-m[2] / determinant,
		m[0] / determinant,
		(m[2] * m[5] - m[3] * m[4]) / determinant,
		(m[1] * m[4] - m[0] * m[5]) / determinant,
	];
};

export const apply = (m: Matrix, x: number, y: number): readonly [number, number] => [
	m[0] * x + m[2] * y + m[4],
	m[1] * x + m[3] * y + m[5],
];

/** Six significant digits, the most a pdf.js path's `Float32Array` holds, and no `-0`. */
export const num = (value: number): string => {
	const rounded = Number(value.toPrecision(6));
	return Object.is(rounded, -0) ? '0' : String(rounded);
};

/** Every number of the matrix is one: a transform that overflowed, or came in as infinite, writes nothing. */
export const isFiniteMatrix = (m: Matrix): boolean => m.every((value) => Number.isFinite(value));

export const matrixText = (m: Matrix): string => `matrix(${m.map(num).join(' ')})`;

export const isNumber = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value);

const isMatrix = (value: unknown): value is Matrix =>
	(Array.isArray(value) || ArrayBuffer.isView(value)) &&
	(value as ArrayLike<unknown>).length === 6 &&
	Array.from(value as ArrayLike<unknown>).every(isNumber);

export const asMatrix = (value: unknown): Matrix | undefined =>
	isMatrix(value) ? (Array.from(value) as unknown as Matrix) : undefined;

export const numbersOf = (value: unknown): readonly number[] =>
	Array.isArray(value) || ArrayBuffer.isView(value)
		? Array.from(value as ArrayLike<unknown>).filter(isNumber)
		: [];

/** XML's five, for an attribute's value. */
export const escape = (value: string): string =>
	value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');

// ---- Paths -----------------------------------------------------------------

/** pdf.js's path codes (`DrawOPS`): what each writes, and how many numbers follow it. */
const PATH_CODES: readonly (readonly [string, number])[] = [
	['M', 2],
	['L', 2],
	['C', 6],
	['Q', 4],
	['Z', 0],
];

/**
 * A pdf.js path, a flat run of codes each followed by its coordinates, as
 * SVG path data, each point taken through `transform` where one is given. A
 * code it does not know ends the path where it is; a coordinate that is not a
 * finite number makes it no path at all.
 */
export const pathData = (data: ArrayLike<number>, transform?: Matrix): string | undefined => {
	const traced = Array.from(data).reduce<
		Readonly<{
			d: string;
			left: number;
			/** A point's x, until its y comes. */
			x: number | undefined;
			done: boolean;
			finite: boolean;
		}>
	>(
		(path, value) => {
			if (path.done) return path;
			if (path.left > 0) {
				if (!Number.isFinite(value)) return { ...path, done: true, finite: false };
				if (path.x === undefined) return { ...path, x: value, left: path.left - 1 };
				const [x, y] =
					transform === undefined ? [path.x, value] : apply(transform, path.x, value);
				// A point a transform took past any number is no path either.
				if (!Number.isFinite(x) || !Number.isFinite(y)) {
					return { ...path, done: true, finite: false };
				}
				return {
					...path,
					d: `${path.d} ${num(x)} ${num(y)}`,
					x: undefined,
					left: path.left - 1,
				};
			}
			const code = PATH_CODES[value];
			if (code === undefined) return { ...path, done: true };
			return {
				...path,
				d: path.d === '' ? code[0] : `${path.d} ${code[0]}`,
				left: code[1],
			};
		},
		{ d: '', left: 0, x: undefined, done: false, finite: true }
	);
	return traced.finite ? traced.d : undefined;
};

/** The first path of a `constructPath`'s arguments. */
export const pathArgument = (value: unknown): ArrayLike<number> | undefined => {
	if (!Array.isArray(value)) return undefined;
	const first: unknown = value[0];
	return Array.isArray(first) || ArrayBuffer.isView(first)
		? (first as ArrayLike<number>)
		: undefined;
};

// ---- Paint -----------------------------------------------------------------

export type Shading = Readonly<{
	radial: boolean;
	stops: readonly (readonly [number, string])[];
	p0: readonly [number, number];
	p1: readonly [number, number];
	r0: number;
	r1: number;
}>;

const pointOf = (value: unknown): readonly [number, number] | undefined => {
	const numbers = numbersOf(value);
	return numbers.length === 2 ? [numbers[0] ?? 0, numbers[1] ?? 0] : undefined;
};

/** An axial or radial shading, which SVG's gradients are; any other (a mesh, a function) is not one. */
export const shadingOf = (value: unknown): Shading | undefined => {
	if (!Array.isArray(value) || value[0] !== 'RadialAxial') return undefined;
	const [, type, , stops, p0, p1, r0, r1] = value as readonly unknown[];
	const start = pointOf(p0);
	const end = pointOf(p1);
	if (start === undefined || end === undefined || !Array.isArray(stops)) return undefined;
	const colorStops = (stops as readonly unknown[]).flatMap((stop) =>
		Array.isArray(stop) && isNumber(stop[0]) && typeof stop[1] === 'string'
			? [[stop[0], stop[1]] as const]
			: []
	);
	if (colorStops.length === 0) return undefined;
	const radial = type === 'radial';
	if (radial && !(isNumber(r0) && isNumber(r1))) return undefined;
	return {
		radial,
		stops: colorStops,
		p0: start,
		p1: end,
		r0: isNumber(r0) ? r0 : 0,
		r1: isNumber(r1) ? r1 : 0,
	};
};

/**
 * A gradient, `userSpaceOnUse` in the space of the element that uses it, with
 * `transform` taking the shading's space to that one. A radial shading's start
 * circle is its focus; its radius, SVG 2's `fr`, is not one the sanitizer
 * keeps, so a start circle with a radius starts at its centre.
 */
export const gradientMarkup = (id: string, shading: Shading, transform: Matrix): string => {
	const stops = shading.stops
		.map(
			([offset, color]) =>
				`<stop offset="${num(Math.min(1, Math.max(0, offset)))}" stop-color="${escape(color)}"/>`
		)
		.join('');
	const space = `gradientUnits="userSpaceOnUse"${transform.every((value, at) => value === IDENTITY[at]) ? '' : ` gradientTransform="${matrixText(transform)}"`}`;
	const [x0, y0] = shading.p0;
	const [x1, y1] = shading.p1;
	return shading.radial
		? `<radialGradient id="${id}" ${space} fx="${num(x0)}" fy="${num(y0)}" cx="${num(x1)}" cy="${num(y1)}" r="${num(shading.r1)}">${stops}</radialGradient>`
		: `<linearGradient id="${id}" ${space} x1="${num(x0)}" y1="${num(y0)}" x2="${num(x1)}" y2="${num(y1)}">${stops}</linearGradient>`;
};

/** A colour operator's paint: pdf.js has made every colour space a CSS colour by now. */
const colorPaint = (args: readonly unknown[]): Paint =>
	typeof args[0] === 'string' ? { kind: 'color', color: args[0] } : { kind: 'none' };

/**
 * A tiling pattern, as pdf.js's `scn` lists it: `TilingPattern`, the colour
 * an uncoloured one is set with, its cell's operator list, its matrix, box
 * and steps, and whether it is coloured (1) or not (2). `undefined` for one
 * that is not whole, or whose steps are nothing.
 */
export const tilingOf = (args: readonly unknown[]): Tiling | undefined => {
	const [kind, color, list, matrix, box, xStep, yStep, paintType] = args;
	if (kind !== 'TilingPattern' || typeof list !== 'object' || list === null) return undefined;
	const { fnArray, argsArray } = list as Readonly<{ fnArray?: unknown; argsArray?: unknown }>;
	const bounds = numbersOf(box);
	if (!Array.isArray(fnArray) || !Array.isArray(argsArray) || bounds.length !== 4) {
		return undefined;
	}
	if (!isNumber(xStep) || !isNumber(yStep) || xStep === 0 || yStep === 0) return undefined;
	const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = bounds;
	return {
		cell: { fnArray: fnArray as readonly number[], argsArray: argsArray as readonly unknown[] },
		uncoloured: paintType === 2,
		color: typeof color === 'string' ? color : undefined,
		matrix: asMatrix(matrix) ?? IDENTITY,
		box: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)],
		xStep,
		yStep,
	};
};

/** `scn` with a pattern: a shading pattern is a gradient or a mesh; a tiling pattern is a pattern of its cell. */
const patternPaint = (args: readonly unknown[]): Paint => {
	if (args[0] === 'TilingPattern') {
		const pattern = tilingOf(args);
		return pattern === undefined ? { kind: 'unsupported' } : { kind: 'tiling', pattern };
	}
	if (args[0] !== 'Shading' || typeof args[1] !== 'string') return { kind: 'unsupported' };
	return { kind: 'shading', id: args[1], matrix: asMatrix(args[2]) ?? IDENTITY };
};

/** The shading an operator paints with, by pdf.js's id for it: a `sh`'s, or a shading pattern's set as a paint. */
export const shadingIdOf = (fn: number, args: readonly unknown[]): string | undefined => {
	const id =
		fn === OPS.shadingFill
			? args[0]
			: (fn === OPS.setFillColorN || fn === OPS.setStrokeColorN) && args[0] === 'Shading'
				? args[1]
				: undefined;
	return typeof id === 'string' ? id : undefined;
};

/** The paints the graphics state has, the fill's and the stroke's. */
export type Paints = Readonly<{ fill: Paint; stroke: Paint }>;

const NONE: Paint = { kind: 'none' };

/** Black, the paint a graphics state starts with. */
export const BLACK: Paint = { kind: 'color', color: '#000000' };

/** The paints a graphics state starts with. */
export const INITIAL_PAINTS: Paints = { fill: BLACK, stroke: BLACK };

/** The operators that set a paint, each the paints after it. */
const PAINT_OPERATORS: ReadonlyMap<number, (paints: Paints, args: readonly unknown[]) => Paints> =
	new Map<number, (paints: Paints, args: readonly unknown[]) => Paints>([
		[OPS.setFillRGBColor, (paints, args) => ({ ...paints, fill: colorPaint(args) })],
		[OPS.setStrokeRGBColor, (paints, args) => ({ ...paints, stroke: colorPaint(args) })],
		[OPS.setFillTransparent, (paints) => ({ ...paints, fill: NONE })],
		[OPS.setStrokeTransparent, (paints) => ({ ...paints, stroke: NONE })],
		[OPS.setFillColorN, (paints, args) => ({ ...paints, fill: patternPaint(args) })],
		[OPS.setStrokeColorN, (paints, args) => ({ ...paints, stroke: patternPaint(args) })],
	]);

/** The paints after an operator that sets one; any other leaves them as they are. */
export const paintsAfter = (paints: Paints, fn: number, args: readonly unknown[]): Paints =>
	PAINT_OPERATORS.get(fn)?.(paints, args) ?? paints;

/**
 * Whether text in a paint is one the walk can write as outlines: a colour,
 * none, a tiling pattern, or a shading it has, axial or radial. A mesh, which
 * the walk paints as a picture, or a shading it could not read is not, and
 * text in one is painted as a picture.
 */
export const isWritablePaint = (paint: Paint, shadings: ReadonlyMap<string, unknown>): boolean =>
	paint.kind === 'shading'
		? shadingOf(shadings.get(paint.id)) !== undefined
		: paint.kind !== 'unsupported';

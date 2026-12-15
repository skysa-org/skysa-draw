import { cell } from '@skysa/storage';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

import {
	asMatrix,
	IDENTITY,
	isNumber,
	isWritablePaint,
	type Matrix,
	numbersOf,
	type Paint,
	type Paints,
} from './svg.js';

/**
 * A PDF page's text as pdf.js's canvas places it (`page.ts`): the text state
 * its operators set, and where each glyph of a `showText` goes, so that a
 * glyph's outline, which pdf.js reads from the font the file embeds, is
 * written as a path where the canvas would fill it. Text in a font pdf.js has
 * no outlines for, a Type 3 font or one the file does not embed, is not
 * written, and the reader paints it as a picture (`writesOutlines`).
 */

/** A font as pdf.js hands it over, as far as the walk needs it. */
export type PdfFont = Readonly<{
	/** Glyph space to text space: a glyph's width is in its units. A thousandth of the size, for most fonts. */
	matrix: Matrix;
	vertical: boolean;
	/**
	 * Each glyph's outline as pdf.js's path codes, in units of the font's
	 * size, by the character pdf.js names the glyph by; none for a font it
	 * has none for.
	 */
	outlines?: ReadonlyMap<string, ArrayLike<number>>;
}>;

/** The text state, as pdf.js's canvas keeps it, saved and restored with the rest of the graphics state. */
export type TextState = Readonly<{
	/** The font's name in pdf.js's objects. */
	font: string | undefined;
	size: number;
	/** -1 where the size was given negative, which mirrors the glyphs. */
	direction: 1 | -1;
	charSpacing: number;
	wordSpacing: number;
	/** Horizontal scaling, 1 for none. */
	hScale: number;
	leading: number;
	rise: number;
	/** How text is painted: fill, stroke, both or neither, and whether it clips. */
	mode: number;
	/** The text matrix, and the place in it the next glyph goes and its line starts. */
	matrix: Matrix;
	x: number;
	y: number;
	lineX: number;
	lineY: number;
}>;

export const INITIAL_TEXT: TextState = {
	font: undefined,
	size: 0,
	direction: 1,
	charSpacing: 0,
	wordSpacing: 0,
	hScale: 1,
	leading: 0,
	rise: 0,
	mode: 0,
	matrix: IDENTITY,
	x: 0,
	y: 0,
	lineX: 0,
	lineY: 0,
};

/** The text rendering mode's bit that adds the glyphs to the clip. */
const CLIPS = 4;
const INVISIBLE = 3;

const moved = (state: TextState, x: number, y: number): TextState => ({
	...state,
	x: state.lineX + x,
	y: state.lineY + y,
	lineX: state.lineX + x,
	lineY: state.lineY + y,
});

/** `Tf`, or a `gs` with a font: its name and size. */
export const withFont = (state: TextState, name: unknown, size: unknown): TextState =>
	typeof name === 'string' && isNumber(size)
		? { ...state, font: name, size: Math.abs(size), direction: size < 0 ? -1 : 1 }
		: state;

const numberSet =
	(key: 'charSpacing' | 'wordSpacing' | 'rise' | 'mode', scale = 1) =>
	(state: TextState, args: readonly unknown[]): TextState =>
		isNumber(args[0]) ? { ...state, [key]: args[0] * scale } : state;

const movedBy = (state: TextState, args: readonly unknown[]): TextState => {
	const [x, y] = numbersOf(args);
	return x === undefined || y === undefined ? state : moved(state, x, y);
};

const TEXT_OPERATORS: ReadonlyMap<
	number,
	(state: TextState, args: readonly unknown[]) => TextState
> = new Map<number, (state: TextState, args: readonly unknown[]) => TextState>([
	[OPS.beginText, (state) => ({ ...state, matrix: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0 })],
	[OPS.setFont, (state, args) => withFont(state, args[0], args[1])],
	[OPS.setCharSpacing, numberSet('charSpacing')],
	[OPS.setWordSpacing, numberSet('wordSpacing')],
	[
		OPS.setHScale,
		(state, args) => (isNumber(args[0]) ? { ...state, hScale: args[0] / 100 } : state),
	],
	[
		OPS.setLeading,
		(state, args) => (isNumber(args[0]) ? { ...state, leading: -args[0] } : state),
	],
	[
		OPS.setLeadingMoveText,
		(state, args) => {
			const y = numbersOf(args)[1];
			return y === undefined ? state : movedBy({ ...state, leading: y }, args);
		},
	],
	[OPS.moveText, movedBy],
	[OPS.nextLine, (state) => moved(state, 0, state.leading)],
	[
		OPS.setTextMatrix,
		(state, args) => {
			const matrix = asMatrix(args[0]) ?? asMatrix(args);
			return matrix === undefined
				? state
				: { ...state, matrix, x: 0, y: 0, lineX: 0, lineY: 0 };
		},
	],
	[OPS.setTextRenderingMode, numberSet('mode')],
	[OPS.setTextRise, numberSet('rise')],
]);

/** The text state after an operator that sets it; any other leaves it as it is. */
export const textAfter = (state: TextState, fn: number, args: readonly unknown[]): TextState =>
	TEXT_OPERATORS.get(fn)?.(state, args) ?? state;

/** A glyph of a `showText`, as pdf.js lists it. */
type Glyph = Readonly<{
	fontChar: string;
	unicode: string;
	width: number;
	isSpace: boolean;
	isInFont: boolean;
	isRotated: boolean;
	vmetric: readonly number[];
	accent: Readonly<{ fontChar: string; x: number; y: number }> | undefined;
}>;

const accentOf = (value: unknown): Glyph['accent'] => {
	if (typeof value !== 'object' || value === null) return undefined;
	const { fontChar, offset } = value as Readonly<{ fontChar?: unknown; offset?: unknown }>;
	if (typeof fontChar !== 'string' || typeof offset !== 'object' || offset === null)
		return undefined;
	const { x, y } = offset as Readonly<{ x?: unknown; y?: unknown }>;
	return isNumber(x) && isNumber(y) ? { fontChar, x, y } : undefined;
};

const glyphOf = (value: unknown): Glyph | number | undefined => {
	if (isNumber(value)) return value;
	if (typeof value !== 'object' || value === null) return undefined;
	const glyph = value as Readonly<Record<string, unknown>>;
	if (typeof glyph.fontChar !== 'string') return undefined;
	return {
		fontChar: glyph.fontChar,
		unicode: typeof glyph.unicode === 'string' ? glyph.unicode : '',
		width: isNumber(glyph.width) ? glyph.width : 0,
		isSpace: glyph.isSpace === true,
		isInFont: glyph.isInFont !== false,
		isRotated: glyph.isRotated === true,
		vmetric: numbersOf(glyph.vmetric),
		accent: accentOf(glyph.accent),
	};
};

/** A `showText`'s glyphs, and the numbers between them that move the next one. */
const glyphsOf = (args: readonly unknown[]): readonly (Glyph | number)[] =>
	Array.isArray(args[0])
		? (args[0] as readonly unknown[]).flatMap((value) => {
				const glyph = glyphOf(value);
				return glyph === undefined ? [] : [glyph];
			})
		: [];

/** The characters pdf.js names the glyphs of a `showText` by, their accents' too. */
export const fontCharsOf = (args: readonly unknown[]): readonly string[] =>
	glyphsOf(args).flatMap((glyph) =>
		typeof glyph === 'number'
			? []
			: [glyph.fontChar, ...(glyph.accent === undefined ? [] : [glyph.accent.fontChar])]
	);

/** Whether the text rendering mode fills the glyphs; and whether it strokes them. */
export const textFills = (mode: number): boolean => (mode & 3) === 0 || (mode & 3) === 2;
export const textStrokes = (mode: number): boolean => (mode & 3) === 1 || (mode & 3) === 2;

/** What of the page text is written with: its fonts, and its shadings, which may paint it. */
export type TextSources = Readonly<{
	fonts: ReadonlyMap<string, PdfFont>;
	shadings: ReadonlyMap<string, unknown>;
}>;

/**
 * Whether a `showText` is written as outlines: its font has them, for every
 * glyph it draws, and it is painted with what the walk can write
 * (`isWritablePaint`), not a tiling pattern or a mesh. Invisible text draws
 * nothing, and is not painted either. Text that clips is painted as a
 * picture, as it was, and so is a glyph pdf.js would turn (`isRotated`),
 * which it measures with the browser's own font. The walk and the picture's
 * filter both ask this, so text is written one way or the other, never both
 * and never neither.
 */
export const writesOutlines = (
	sources: TextSources,
	state: TextState,
	paints: Paints,
	args: readonly unknown[]
): boolean => {
	if ((state.mode & CLIPS) !== 0) return false;
	if (state.mode === INVISIBLE) return true;
	const writable = (paint: Paint): boolean => isWritablePaint(paint, sources.shadings);
	if (textFills(state.mode) && !writable(paints.fill)) return false;
	if (textStrokes(state.mode) && !writable(paints.stroke)) return false;
	const outlines = state.font === undefined ? undefined : sources.fonts.get(state.font)?.outlines;
	if (outlines === undefined) return false;
	return glyphsOf(args).every(
		(glyph) =>
			typeof glyph === 'number' ||
			!glyph.isInFont ||
			(!glyph.isRotated &&
				outlines.has(glyph.fontChar) &&
				(glyph.accent === undefined || outlines.has(glyph.accent.fontChar)))
	);
};

/** A glyph placed: the character it is, and the matrix that takes its outline into the text matrix's space. */
export type PlacedGlyph = Readonly<{ fontChar: string; matrix: Matrix }>;

const THOUSANDTH: Matrix = [0.001, 0, 0, 0.001, 0, 0];

/**
 * Where each glyph of a `showText` goes, as pdf.js's canvas puts it, and the
 * text state after it, moved past them: by their widths, the spacing between
 * characters and words, and the numbers of a `TJ`. The text it says, for
 * whoever reads the drawing, is the glyphs' characters.
 */
export const placeText = (
	font: PdfFont | undefined,
	state: TextState,
	args: readonly unknown[]
): Readonly<{ glyphs: readonly PlacedGlyph[]; after: TextState; text: string }> => {
	const { size, direction, hScale, rise, x, y } = state;
	if (size === 0) return { glyphs: [], after: state, text: '' };
	const horizontal = hScale * direction;
	const flip = direction > 0 ? -1 : 1;
	const scale = size * (font?.matrix ?? THOUSANDTH)[0];
	const vertical = font?.vertical === true;
	const at = (gx: number, gy: number): Matrix => [
		horizontal * size,
		0,
		0,
		-flip * size,
		x + horizontal * gx,
		y + rise + flip * gy,
	];
	const glyphs = glyphsOf(args);
	// How far along the line the next glyph goes, from the first.
	const offset = cell(0);
	const placed = glyphs.flatMap((glyph): readonly PlacedGlyph[] => {
		if (typeof glyph === 'number') {
			offset.current += ((vertical ? 1 : -1) * glyph * size) / 1000;
			return [];
		}
		const spacing = (glyph.isSpace ? state.wordSpacing : 0) + state.charSpacing;
		const [advance = 0, vx = 0, vy = 0] = glyph.vmetric;
		const [gx, gy] = vertical
			? [-vx * scale, offset.current + vy * scale]
			: [offset.current, 0];
		offset.current += vertical
			? -advance * scale - spacing * direction
			: glyph.width * scale + spacing * direction;
		if (!glyph.isInFont) return [];
		const accent = glyph.accent;
		return [
			{ fontChar: glyph.fontChar, matrix: at(gx, gy) },
			...(accent === undefined
				? []
				: [
						{
							fontChar: accent.fontChar,
							matrix: at(gx + size * accent.x, gy - size * accent.y),
						},
					]),
		];
	});
	const text = glyphs.map((glyph) => (typeof glyph === 'number' ? '' : glyph.unicode)).join('');
	const after = vertical
		? { ...state, y: y - offset.current }
		: { ...state, x: x + offset.current * horizontal };
	return { glyphs: placed, after, text };
};

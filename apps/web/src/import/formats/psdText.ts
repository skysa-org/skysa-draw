import type { Color, Justification, LayerTextData, ParagraphStyle, TextStyle } from 'ag-psd';

import { escape } from '../layers.js';
import type { Box } from './psdGradient.js';

/**
 * A Photoshop text layer as the editor's own text (§7, "Import"): one
 * `<text>`, its first line its own words and each later line a `<tspan>` at
 * the text's `x`, moved down by `dy` in ems, as the text tool writes one
 * (`drawing/tools/vector/textMarkup.ts`), with `xml:space="preserve"`, so the
 * text tool opens it to edit as it opens its own. Placed by the layer's
 * transform: a scale alone, the same both ways, is taken into the sizes and
 * the place, and anything else is the text's own `transform`, as a text the
 * select tool turned has. Its face is the file's, named as CSS names a
 * family, with a generic family after it, so a device without the face
 * draws the nearest kind rather than the app's font. A style run that looks
 * different from the text's first is a `<tspan>` of its own in its line,
 * with only what differs.
 *
 * What the editor's text cannot say is either drawn near, said by `near`, or
 * not written at all, and the layer kept as its pixels, said by `undefined`:
 * `psdRead.ts` keeps the pixels beside a text drawn near, hidden, and the
 * pixels alone for one not written. The rule is that text is kept as text
 * where it would look as it did, give or take the face, and as its pixels
 * where it would look wrong: a warp, text on a path, vertical text, a
 * stroke or a fill turned off, text in a box whose lines Photoshop wraps,
 * which the file does not say where, or cuts at the box's bottom, or aligns
 * to its middle or bottom, a colour the app cannot read, and anything in the
 * file's text of a type or a size it should not be. The words are written as XML text, escaped,
 * never as markup: a `<` in the file is a `<` drawn.
 */

/** A colour, 0 to 255 a channel. */
type Rgb = Readonly<{ red: number; green: number; blue: number }>;

/**
 * What the layer's overlays make of a colour of the text, and the text's
 * fill opacity, where they give it one (`psdRead.ts`, as it paints them
 * into a layer's pixels).
 */
export type TextPaint = Readonly<{ recolour: (colour: Rgb) => Rgb; opacity: number | undefined }>;

/** The text's markup, a vector layer's `body`, and whether it is drawn only near what Photoshop draws. */
export type TextBody = Readonly<{ body: string; near: boolean }>;

/** Photoshop's defaults where the file says nothing: a 12-point black face and auto leading of 120 %. */
const DEFAULT_SIZE = 12;
const AUTO_LEADING = 1.2;
/** Photoshop's default sizes of a superscript and a subscript, of the size around them. */
const SCRIPT_SIZE = 0.583;

/**
 * Where the first baseline of text in a box is, below the box's top, in ems:
 * Photoshop puts it at the face's ascent, which the file does not hold, and
 * most faces' is near this. A text in a box is drawn near for it.
 */
const ASCENT = 0.9;

/**
 * How wide a character is taken to be, in ems, to tell whether a line is
 * wider than its box where the pixels cannot say (`wraps`): a little under
 * most faces' average, so that a line taken as fitting may still be wrapped
 * by Photoshop, but rarely one taken as wrapped is not.
 */
const CHARACTER_WIDTH = 0.5;

/**
 * The most lines, and the most style or paragraph runs, a text is written
 * with: each line asks every run where it starts, so a hostile file of a
 * hundred thousand of each would hold the worker for minutes. A text past
 * either is kept as its pixels; no text set by hand comes near.
 */
const MOST_LINES = 2000;
const MOST_RUNS = 2000;

/** What ends a line, by its UTF-16 code: a paragraph's end, and the line break Shift Enter types. */
const BREAKS: ReadonlySet<number> = new Set([0x0a, 0x0d, 0x03]);

/** User units to a thousandth, as `drawingText` writes them. */
const tidy = (value: number): string => {
	const rounded = Math.round(value * 1000) / 1000;
	// A number too large to take to a thousandth is written as it is.
	if (!Number.isFinite(rounded)) return String(value);
	return String(rounded === 0 ? 0 : rounded);
};

/**
 * How far from the origin a place or a size the text is written with may
 * be, in user units: past what any drawing reaches (`MASK_REACH` in
 * `../layers.ts` is a million), so a number past it is the file's nonsense,
 * and the layer is kept as its pixels.
 */
const FARTHEST = 1e9;

/** A number the text may be written with: finite, and within `FARTHEST`. */
const sane = (value: number): boolean => Number.isFinite(value) && Math.abs(value) <= FARTHEST;

/** A size the text may be written with: sane, and not so small it is written as 0, which draws nothing and the text tool cannot size. */
const sizable = (value: number): boolean => sane(value) && value > 0 && tidy(value) !== '0';

const finite = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value);

type Range = Readonly<{ start: number; end: number }>;

/** A run of characters and its style: the whole text's, with the run's over it. */
type Run<Style> = Range & Readonly<{ style: Style }>;

/** A run as the file should give one: a length, and a style that is an object. */
const isRun = (run: unknown): run is Readonly<{ length: number; style: object }> => {
	if (typeof run !== 'object' || run === null) return false;
	const { length, style } = run as Readonly<{ length?: unknown; style?: unknown }>;
	return finite(length) && length >= 0 && typeof style === 'object' && style !== null;
};

/**
 * The runs over the text, each `length` characters (UTF-16 units, as
 * Photoshop counts them) after the one before, the last reaching to the
 * end; one run of the whole text's style where the file gives none.
 */
const runsOf = <Style extends object>(
	length: number,
	base: Style,
	runs: readonly Readonly<{ length: number; style: Style }>[] | undefined
): readonly Run<Style>[] => {
	const given = Array.isArray(runs) ? (runs as readonly unknown[]).filter(isRun) : [];
	const starts = given.reduce<readonly number[]>(
		(sofar, run) => [...sofar, (sofar.at(-1) ?? 0) + run.length],
		[0]
	);
	const made = given.map((run, index) => ({
		start: starts[index] ?? 0,
		end:
			index === given.length - 1
				? Math.max(length, starts[index + 1] ?? 0)
				: (starts[index + 1] ?? 0),
		// The file's own keys over the text's; what each says is checked where it is read.
		style: { ...base, ...run.style },
	}));
	return made.length === 0 ? [{ start: 0, end: length, style: base }] : made;
};

/** The style of the character at `index`: the run's it is in, or past them all the last one's. */
const styleAt = <Style>(runs: readonly Run<Style>[], index: number): Style => {
	const found = runs.find((run) => index >= run.start && index < run.end) ?? runs.at(-1);
	if (found === undefined) throw new RangeError('a text has a run');
	return found.style;
};

/** The text's lines, each a range of it without the break that ends it. */
const linesOf = (text: string): readonly Range[] => {
	const breaks = Array.from({ length: text.length }, (_, at) => at).filter((at) =>
		BREAKS.has(text.charCodeAt(at))
	);
	const starts = [0, ...breaks.map((at) => at + 1)];
	const ends = [...breaks, text.length];
	return starts.map((start, index) => ({ start, end: ends[index] ?? text.length }));
};

/** The weights a PostScript name says, by the word in its style part. */
const WEIGHTS: readonly (readonly [RegExp, number])[] = [
	[/thin|hairline/i, 100],
	[/(extra|ultra)light/i, 200],
	[/light/i, 300],
	[/medium/i, 500],
	[/(semi|demi)bold|demi/i, 600],
	[/(extra|ultra)bold|heavy/i, 800],
	[/black/i, 900],
	[/bold/i, 700],
];

type Face = Readonly<{ family: string; weight: number; italic: boolean }>;

/**
 * The generic family a face falls back to: monospace and serif by the words
 * their names have, sans-serif for the rest, which most text set in
 * Photoshop is.
 */
const genericOf = (name: string): string => {
	if (/mono|courier|consol|menlo|code/i.test(name)) return 'monospace';
	if (/sans/i.test(name)) return 'sans-serif';
	if (
		/serif|times|georgia|garamond|baskerville|caslon|bodoni|minion|palatino|cambria|didot|playfair|merriweather|lora|roman/i.test(
			name
		)
	) {
		return 'serif';
	}
	return 'sans-serif';
};

/**
 * A face from its PostScript name, as Photoshop names one: the family before
 * the hyphen, without Adobe's `MT` and `PS` marks, its words split where a
 * capital follows a small letter (`TimesNewRomanPSMT` is Times New Roman),
 * and its weight and slant from the style after it (`Roboto-BoldItalic`).
 * Only letters, digits and spaces are kept of it, so the family is never
 * more than a name in the attribute.
 */
const faceOf = (postScript: string | undefined): Face => {
	const [head = '', style = ''] = (postScript ?? '').split('-');
	const family = head
		.replace(/(PS)?MT$|PS$/, '')
		.replace(/([a-z])([A-Z])/g, '$1 $2')
		.replace(/[^A-Za-z0-9 ]/g, '')
		.replace(/ +/g, ' ')
		.trim();
	const weight = WEIGHTS.find(([words]) => words.test(style))?.[1] ?? 400;
	return { family, weight, italic: /italic|oblique|^it$/i.test(style) };
};

/** The face's PostScript name, where the file gives one as a string. */
const nameOf = (style: TextStyle): string | undefined => {
	const font: unknown = style.font;
	if (typeof font !== 'object' || font === null || !Object.hasOwn(font, 'name')) return undefined;
	const { name } = font as Readonly<{ name: unknown }>;
	return typeof name === 'string' ? name : undefined;
};

/** The family as CSS names it: the face's, quoted, then its generic one. */
const familyOf = (face: Face, postScript: string | undefined): string => {
	const generic = genericOf(postScript ?? '');
	// Photoshop's own placeholder face, for a text with no face of its own.
	return face.family === '' || /^Adobe ?Invis/.test(face.family)
		? generic
		: `'${face.family}', ${generic}`;
};

/** How near a colour comes: as it was, drawn near, or one the app cannot read. */
type Read = Readonly<{ colour: Rgb; near: boolean }> | undefined;

/**
 * A text's colour: red, green and blue as it was, but for an alpha of its
 * own, which the editor's text has none of; CMYK by the plain sum of its
 * inks, near; a grey or another mode is not read.
 */
const colourOf = (color: Color | undefined): Read => {
	if (color === undefined) return { colour: { red: 0, green: 0, blue: 0 }, near: false };
	if (typeof color !== 'object' || (color as unknown) === null) return undefined;
	if ('r' in color) {
		return {
			colour: { red: color.r, green: color.g, blue: color.b },
			near: 'a' in color && color.a < 255,
		};
	}
	if ('c' in color) {
		const left = 1 - color.k / 255;
		return {
			colour: {
				red: 255 * (1 - color.c / 255) * left,
				green: 255 * (1 - color.m / 255) * left,
				blue: 255 * (1 - color.y / 255) * left,
			},
			near: true,
		};
	}
	return undefined;
};

/** A colour as `#rrggbb`; none where a channel is not a number. */
const hexOf = ({ red, green, blue }: Rgb): string | undefined =>
	![red, green, blue].every(finite)
		? undefined
		: `#${[red, green, blue]
				.map((value) =>
					Math.round(Math.min(255, Math.max(0, value)))
						.toString(16)
						.padStart(2, '0')
				)
				.join('')}`;

/** The attributes a run is drawn with, in the order they are written, and their defaults. */
const LOOK = [
	['font-family', ''],
	['font-size', ''],
	['font-weight', 'normal'],
	['font-style', 'normal'],
	['font-variant', 'normal'],
	['fill', ''],
	['letter-spacing', '0'],
	['text-decoration', 'none'],
	['baseline-shift', 'baseline'],
] as const;

type LookName = (typeof LOOK)[number][0];
type Look = Readonly<Record<LookName, string>>;

/** A run's look, its size in user units, and whether it is near; none for one that cannot be drawn. */
type RunLook = Readonly<{ look: Look; size: number; upper: boolean; near: boolean }> | undefined;

/** Whether a style asks what the editor's text draws only near: a scale, a shift, all caps. */
const nearStyle = (style: TextStyle): boolean =>
	(finite(style.horizontalScale) && style.horizontalScale !== 1) ||
	(finite(style.verticalScale) && style.verticalScale !== 1) ||
	(finite(style.baselineShift) && style.baselineShift !== 0) ||
	(finite(style.fontBaseline) && style.fontBaseline !== 0) ||
	style.fontCaps === 2;

const weightOf = (style: TextStyle, face: Face): string => {
	const weight = style.fauxBold === true ? Math.max(700, face.weight) : face.weight;
	if (weight === 400) return 'normal';
	return weight === 700 ? 'bold' : String(weight);
};

const decorationOf = (style: TextStyle): string => {
	const decorations = [
		style.underline === true ? 'underline' : '',
		style.strikethrough === true ? 'line-through' : '',
	].filter((each) => each !== '');
	return decorations.length === 0 ? 'none' : decorations.join(' ');
};

/** A superscript's or a subscript's shift, by Photoshop's `fontBaseline`; none for the baseline. */
const shiftOf = (style: TextStyle): string | undefined => {
	if (style.fontBaseline === 1) return 'super';
	return style.fontBaseline === 2 ? 'sub' : undefined;
};

/**
 * A run's look, or `undefined` where the editor's text cannot draw it: a
 * size or a colour that is not a number, and a stroke or a fill turned off,
 * which a text with only a fill would draw as something else or as nothing.
 */
const lookOf = (style: TextStyle, scale: number, paint: TextPaint): RunLook => {
	if (style.fillFlag === false || style.strokeFlag === true) return undefined;
	const points = sizeOf(style);
	const read = colourOf(style.fillColor);
	const fill = read === undefined ? undefined : hexOf(paint.recolour(read.colour));
	const shift = shiftOf(style);
	const size = points * scale * (shift === undefined ? 1 : SCRIPT_SIZE);
	const tracking = finite(style.tracking) ? (style.tracking / 1000) * size : 0;
	if (fill === undefined || !sizable(size) || !sane(tracking)) return undefined;
	const name = nameOf(style);
	const face = faceOf(name);
	return {
		look: {
			'font-family': familyOf(face, name),
			'font-size': tidy(size),
			'font-weight': weightOf(style, face),
			'font-style': face.italic || style.fauxItalic === true ? 'italic' : 'normal',
			'font-variant': style.fontCaps === 1 ? 'small-caps' : 'normal',
			fill,
			'letter-spacing': tidy(tracking),
			'text-decoration': decorationOf(style),
			'baseline-shift': shift ?? 'baseline',
		},
		size,
		upper: style.fontCaps === 2,
		near: nearStyle(style) || read?.near === true,
	};
};

/**
 * The look's attributes that differ from `from`'s; with no `from`, those not
 * at their default but the three every text names. A decoration is never the
 * text's own (`baseOf`): one on an element is drawn through every element in
 * it, and no `none` inside takes it away.
 */
const attributesOf = (look: Look, from?: Look): string =>
	LOOK.filter(([name, fallback]) =>
		from === undefined
			? name === 'font-family' ||
				name === 'font-size' ||
				name === 'fill' ||
				look[name] !== fallback
			: look[name] !== from[name]
	)
		.map(([name]) => ` ${name}="${escape(look[name])}"`)
		.join('');

/** A style's size in points, NaN where the file's is not a number. */
const sizeOf = (style: TextStyle): number => {
	const size: unknown = style.fontSize ?? DEFAULT_SIZE;
	return finite(size) ? size : NaN;
};

/** The leading of a style, baseline to baseline, in the text's own units. */
const leadingOf = (style: TextStyle, paragraph: ParagraphStyle): number => {
	const size = sizeOf(style);
	const auto = (finite(paragraph.autoLeading) ? paragraph.autoLeading : AUTO_LEADING) * size;
	return style.autoLeading === false && finite(style.leading) ? style.leading : auto;
};

const ANCHORS: Readonly<Record<Justification, string>> = {
	left: 'start',
	'justify-left': 'start',
	'justify-all': 'start',
	center: 'middle',
	'justify-center': 'middle',
	right: 'end',
	'justify-right': 'end',
};

/** A paragraph's anchor: its justification's, where it is one Photoshop has. */
const anchorFor = (paragraph: ParagraphStyle): string => {
	const justification: unknown = paragraph.justification;
	return typeof justification === 'string' && Object.hasOwn(ANCHORS, justification)
		? ANCHORS[justification as Justification]
		: 'start';
};

/** Whether a paragraph asks what the editor's text draws only near: justified lines, indents, space around it. */
const nearParagraph = (paragraph: ParagraphStyle): boolean =>
	(typeof paragraph.justification === 'string' &&
		paragraph.justification.startsWith('justify')) ||
	[
		paragraph.firstLineIndent,
		paragraph.startIndent,
		paragraph.endIndent,
		paragraph.spaceBefore,
		paragraph.spaceAfter,
	].some((value) => finite(value) && value !== 0);

/** A line as it is written: its range, its runs' looks, its leading and its paragraph's anchor. */
type Line = Range &
	Readonly<{
		segments: readonly Segment[];
		leading: number;
		anchor: string;
		size: number;
		width: number;
		near: boolean;
	}>;

/** Whether no line holds anything but spaces. */
const blank = (text: string, line: Range): boolean =>
	text.slice(line.start, line.end).trim() === '';

/** The layer's transform: Photoshop's six numbers, as SVG's `matrix()` has them. */
type Matrix = readonly [number, number, number, number, number, number];

const matrixOf = (transform: unknown): Matrix | undefined => {
	if (transform !== undefined && !Array.isArray(transform)) return undefined;
	const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = (transform ?? []) as readonly unknown[];
	const all = [a, b, c, d, e, f];
	if (!all.every((value) => finite(value) && sane(value))) return undefined;
	const matrix: Matrix = [a, b, c, d, e, f] as Matrix;
	return Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) > 1e-9 ? matrix : undefined;
};

/** The `transform` attribute a matrix is written as, unless its numbers, taken to a thousandth, flatten it to draw nothing. */
const transformOf = (matrix: Matrix): string | undefined => {
	const written = matrix.map(tidy);
	const [a = 0, b = 0, c = 0, d = 0] = written.map(Number);
	return a * d - b * c === 0 ? undefined : ` transform="matrix(${written.join(' ')})"`;
};

/**
 * Whether Photoshop wraps a line of a text in a box, which the file does not
 * say: where the text is upright and drawn, its pixels are taller than its
 * lines with their breaks alone would be; elsewhere, a line is wider than the
 * box at `CHARACTER_WIDTH` a character.
 */
const wraps = (
	text: string,
	lines: readonly Line[],
	width: number,
	matrix: Matrix,
	ink: Box | undefined
): boolean => {
	const [a, b, c, d] = matrix;
	const shown = lines.filter((line) => !blank(text, line));
	if (b === 0 && c === 0 && a > 0 && d > 0 && ink !== undefined && ink.height > 0) {
		const first = lines.findIndex((line) => !blank(text, line));
		const last = lines.findLastIndex((line) => !blank(text, line));
		const span = lines.slice(first + 1, last + 1).reduce((sum, line) => sum + line.leading, 0);
		const largest = Math.max(...shown.map((line) => line.size));
		return ink.height / d > span + 1.5 * largest;
	}
	return shown.some((line) => line.width > width);
};

/** Where the first baseline of a text in a box is, in the text's own units. */
const firstBaselineOf = (box: TextBox, lines: readonly Line[]): number =>
	box.top + ASCENT * (lines[0]?.size ?? DEFAULT_SIZE);

/**
 * Whether Photoshop leaves out lines of a text in a box, as it does those
 * past the box's bottom: the last line that holds anything, its descent
 * taken as a quarter em, is below the bottom; or, where the text is upright
 * and drawn, its pixels are much shorter than its lines span, as where the
 * box is shorter than its lines however the face is.
 */
const overflows = (
	text: string,
	lines: readonly Line[],
	box: TextBox,
	matrix: Matrix,
	ink: Box | undefined
): boolean => {
	const last = lines.findLastIndex((line) => !blank(text, line));
	const span = lines.slice(1, last + 1).reduce((sum, line) => sum + line.leading, 0);
	const lowest = firstBaselineOf(box, lines) + span + 0.25 * (lines[last]?.size ?? 0);
	const [a, b, c, d] = matrix;
	const upright = b === 0 && c === 0 && a > 0 && d > 0 && ink !== undefined && ink.height > 0;
	return lowest > box.bottom || (upright && ink.height / d < 0.75 * span);
};

/** The segments' markup: a run that looks as the text does as its words, any other a `<tspan>` of what differs. */
const wordsOf = (line: Line, base: Look): string =>
	line.segments
		.map((segment) => {
			const differs = attributesOf(segment.look, base);
			const words = escape(segment.words);
			return differs === '' ? words : `<tspan${differs}>${words}</tspan>`;
		})
		.join('');

/** The lines written: blank ones at the end dropped, and a blank one a `<tspan>`'s extra `dy`, as the text tool writes them. */
const linesMarkup = (
	lines: readonly Line[],
	base: Look,
	baseSize: number,
	at: (line: Line) => string,
	firstAnchor: string
): string | undefined => {
	const kept = lines.slice(0, lines.findLastIndex((line) => line.segments.length > 0) + 1);
	const [first, ...rest] = kept;
	const later = rest.reduce<Readonly<{ markup: string; moved: number; bounded: boolean }>>(
		(sofar, line) => {
			const moved = sofar.moved + line.leading;
			if (line.segments.length === 0) return { ...sofar, moved };
			const anchor = line.anchor === firstAnchor ? '' : ` text-anchor="${line.anchor}"`;
			const dy = moved / baseSize;
			return {
				markup: `${sofar.markup}<tspan x="${at(line)}" dy="${tidy(dy)}em"${anchor}>${wordsOf(line, base)}</tspan>`,
				moved: 0,
				bounded: sofar.bounded && sane(dy) && tidy(dy) !== '0',
			};
		},
		{ markup: '', moved: 0, bounded: true }
	);
	return later.bounded
		? `${first === undefined ? '' : wordsOf(first, base)}${later.markup}`
		: undefined;
};

/** A run of a line's characters, its style and its look; no look for one that cannot be drawn. */
type Piece = Range & Readonly<{ style: TextStyle; look: RunLook }>;

/**
 * Whether a cut at `at` falls between the two halves of a character past
 * the Basic Multilingual Plane, an emoji, which a run counted in UTF-16 units
 * can: the character goes with the run it starts in, whole.
 */
const splitsPair = (text: string, at: number): boolean => {
	const before = text.charCodeAt(at - 1);
	const after = text.charCodeAt(at);
	return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
};

/** The line's characters cut where a style run starts, never inside a character. */
const piecesOf = (
	text: string,
	range: Range,
	styles: readonly Run<TextStyle>[],
	scale: number,
	paint: TextPaint
): readonly Piece[] => {
	const starts = styles
		.map((run) => (splitsPair(text, run.start) ? run.start + 1 : run.start))
		.filter((at) => at > range.start && at < range.end);
	const cuts = [...new Set([range.start, ...starts, range.end])];
	return cuts.slice(0, -1).map((start, index) => {
		const style = styleAt(styles, start);
		return {
			start,
			end: cuts[index + 1] ?? range.end,
			style,
			look: lookOf(style, scale, paint),
		};
	});
};

/** Words in one look, and the size in points of the run they are of. */
type Segment = Readonly<{ words: string; look: Look; points: number }>;

/** The pieces' words, in capitals where they are all caps, and those that look the same run together. */
const segmentsOf = (text: string, pieces: readonly Piece[]): readonly Segment[] =>
	pieces
		.flatMap((piece) => {
			if (piece.look === undefined) return [];
			const words = text.slice(piece.start, piece.end);
			return [
				{
					words: piece.look.upper ? words.toUpperCase() : words,
					look: piece.look.look,
					points: sizeOf(piece.style),
				},
			];
		})
		.reduce<readonly Segment[]>((merged, segment) => {
			const last = merged.at(-1);
			return last !== undefined && attributesOf(segment.look, last.look) === ''
				? [...merged.slice(0, -1), { ...last, words: last.words + segment.words }]
				: [...merged, segment];
		}, []);

/** How wide the pieces are taken to be, at `CHARACTER_WIDTH` a character and their tracking, in the text's own units. */
const widthOf = (pieces: readonly Piece[]): number =>
	pieces.reduce(
		(sum, piece) =>
			sum +
			(piece.end - piece.start) *
				sizeOf(piece.style) *
				(CHARACTER_WIDTH +
					(finite(piece.style.tracking) ? piece.style.tracking / 1000 : 0)),
		0
	);

/** A line as it is written, or `undefined` where a run of it cannot be drawn. */
const lineOf = (
	text: string,
	range: Range,
	styles: readonly Run<TextStyle>[],
	paragraphs: readonly Run<ParagraphStyle>[],
	scale: number,
	paint: TextPaint
): Line | undefined => {
	const paragraph = styleAt(paragraphs, range.start);
	const pieces = piecesOf(text, range, styles, scale, paint);
	if (pieces.some((piece) => piece.look === undefined)) return undefined;
	const own =
		pieces.length === 0 ? [styleAt(styles, range.start)] : pieces.map((piece) => piece.style);
	const leading = Math.max(...own.map((style) => leadingOf(style, paragraph)));
	const size = Math.max(...own.map(sizeOf));
	// A blank line has no piece to be refused by: its leading and size are asked here.
	if (!sane(leading) || leading <= 0 || !sane(size) || size <= 0) return undefined;
	return {
		...range,
		segments: segmentsOf(text, pieces),
		leading,
		anchor: anchorFor(paragraph),
		size,
		width: widthOf(pieces),
		near: nearParagraph(paragraph) || pieces.some((piece) => piece.look?.near === true),
	};
};

/** Whether the text can be written at all: placed by a transform that can be undone, upright, flat, and not empty. */
const writable = (data: LayerTextData): Matrix | undefined => {
	const warp: unknown = data.warp;
	const warped =
		typeof warp === 'object' &&
		warp !== null &&
		(warp as Readonly<{ style?: unknown }>).style !== undefined &&
		(warp as Readonly<{ style?: unknown }>).style !== 'none';
	const flat = !warped && data.textPath === undefined && data.orientation !== 'vertical';
	const countOf = (runs: unknown): number => (Array.isArray(runs) ? runs.length : 0);
	const runs = Math.max(countOf(data.styleRuns), countOf(data.paragraphStyleRuns));
	return flat && runs <= MOST_RUNS && typeof data.text === 'string' && data.text.trim() !== ''
		? matrixOf(data.transform)
		: undefined;
};

/** The box a text in a box is set in, in the text's own units; none for a point text. */
type TextBox = Readonly<{ left: number; top: number; right: number; bottom: number }>;

/**
 * The box a text in a box is set in, in the text's own units, `none` for a
 * point text, or `undefined` for one the app does not place: bounds that are
 * not four numbers, or aligned in the box other than to its top, by
 * `verticalAlignment`, whose other values the app does not place.
 */
const boxOf = (data: LayerTextData): TextBox | 'none' | undefined => {
	if (data.shapeType !== 'box') return 'none';
	const bounds: unknown = data.boxBounds;
	if (!Array.isArray(bounds)) return undefined;
	const [left, top, right, bottom] = bounds as readonly unknown[];
	const aligned = data.verticalAlignment === undefined || data.verticalAlignment === 0;
	return aligned &&
		finite(left) &&
		finite(top) &&
		finite(right) &&
		finite(bottom) &&
		right > left &&
		bottom > top
		? { left, top, right, bottom }
		: undefined;
};

/** Where a line of the anchor `anchor` starts across, in the text's own units: at the box's edge or middle, or at its origin for a point text. */
const acrossOf = (box: TextBox | undefined, anchor: string): number => {
	if (box === undefined) return 0;
	if (anchor === 'middle') return (box.left + box.right) / 2;
	return anchor === 'end' ? box.right : box.left;
};

/** The text's anchor, where it is not the start. */
const anchorOf = (anchor: string): string => (anchor === 'start' ? '' : ` text-anchor="${anchor}"`);

/** The text's fill opacity, where the overlays give it one. */
const opacityOf = (paint: TextPaint): string =>
	paint.opacity === undefined || !(paint.opacity < 1)
		? ''
		: ` fill-opacity="${tidy(Math.max(0, paint.opacity))}"`;

/** The text's lines and what places them, or `undefined` where a line cannot be drawn or Photoshop wraps them. */
type Laid = Readonly<{
	lines: readonly Line[];
	styles: readonly Run<TextStyle>[];
	box: TextBox | undefined;
}>;

const laidOf = (
	data: LayerTextData,
	matrix: Matrix,
	scale: number,
	ink: Box | undefined,
	paint: TextPaint
): Laid | undefined => {
	const { text } = data;
	const styles = runsOf<TextStyle>(text.length, data.style ?? {}, data.styleRuns);
	const paragraphs = runsOf<ParagraphStyle>(
		text.length,
		data.paragraphStyle ?? {},
		data.paragraphStyleRuns
	);
	const ranges = linesOf(text);
	if (ranges.length > MOST_LINES) return undefined;
	const made = ranges.map((range) => lineOf(text, range, styles, paragraphs, scale, paint));
	const lines = made.filter((line): line is Line => line !== undefined);
	const placed = boxOf(data);
	if (lines.length !== made.length || placed === undefined) return undefined;
	const box = placed === 'none' ? undefined : placed;
	// Every partial sum of the leadings is under their whole, so one check holds for each `dy`.
	const total = lines.reduce((sum, line) => sum + line.leading, 0);
	const cut =
		box !== undefined &&
		(wraps(text, lines, box.right - box.left, matrix, ink) ||
			overflows(text, lines, box, matrix, ink));
	return sane(total) && !cut ? { lines, styles, box } : undefined;
};

/**
 * The text's own look, which a run that looks as it does is written in
 * without a `<tspan>`, and its size in points, which the lines' `dy` is in
 * ems of: the first run on the baseline, so a text that starts with a
 * superscript is not all moved and spaced by it, and with no decoration,
 * which each run that has one carries itself (`attributesOf`). None for a
 * text with no run on the baseline.
 */
const baseOf = (lines: readonly Line[]): Readonly<{ look: Look; points: number }> | undefined => {
	const found = lines
		.flatMap((line) => line.segments)
		.find(
			(segment) =>
				segment.words.trim() !== '' && segment.look['baseline-shift'] === 'baseline'
		);
	return found === undefined || !finite(found.points) || found.points <= 0
		? undefined
		: { look: { ...found.look, 'text-decoration': 'none' }, points: found.points };
};

const bodyOf = (
	data: LayerTextData,
	ink: Box | undefined,
	paint: TextPaint
): TextBody | undefined => {
	const matrix = writable(data);
	if (matrix === undefined) return undefined;
	const [a, b, c, d, e, f] = matrix;
	// A scale the same both ways is taken into the sizes, so the text needs no transform.
	const folded = b === 0 && c === 0 && a === d && a > 0;
	const laid = laidOf(data, matrix, folded ? a : 1, ink, paint);
	const base = laid === undefined ? undefined : baseOf(laid.lines);
	if (laid === undefined || base === undefined) return undefined;
	const { lines, box } = laid;
	const place = (x: number, y: number) => (folded ? { x: a * x + e, y: a * y + f } : { x, y });
	const firstAnchor = lines[0]?.anchor ?? 'start';
	const origin = place(
		acrossOf(box, firstAnchor),
		box === undefined ? 0 : firstBaselineOf(box, lines)
	);
	const across = lines.map((line) => place(acrossOf(box, line.anchor), 0).x);
	if (![origin.x, origin.y, ...across].every(sane)) return undefined;
	const at = (line: Line): string => tidy(place(acrossOf(box, line.anchor), 0).x);
	const transform = folded ? '' : transformOf(matrix);
	const markup = linesMarkup(lines, base.look, base.points, at, firstAnchor);
	if (transform === undefined || markup === undefined) return undefined;
	return {
		body: `<text x="${tidy(origin.x)}" y="${tidy(origin.y)}"${attributesOf(base.look)}${anchorOf(firstAnchor)}${opacityOf(paint)}${transform} xml:space="preserve">${markup}</text>`,
		near: box !== undefined || lines.some((line) => line.near),
	};
};

/**
 * The text layer's markup, or `undefined` where it is kept as its pixels:
 * `ink` is where its pixels are on the canvas, none where it has none, and
 * `paint` what its overlays make of its colours. The file's text is read as
 * the file gives it, whatever its types; anything in it this did not expect
 * keeps the layer as its pixels rather than refusing the file, and where
 * reading it threw, which a file that only has an unusual text does not,
 * says `'unread'`, so the user is told the file's text could not be read
 * (`textUnread`) rather than only that it is pixels.
 */
export const textBodyOf = (
	data: LayerTextData,
	ink: Box | undefined,
	paint: TextPaint
): TextBody | 'unread' | undefined => {
	try {
		return bodyOf(data, ink, paint);
	} catch {
		return 'unread';
	}
};

import type { Color, Justification, LayerTextData, ParagraphStyle, TextStyle } from 'ag-psd';

import { escape } from '../layers.js';
import type { Box } from './psdGradient.js';

type Rgb = Readonly<{ red: number; green: number; blue: number }>;

/**
 * What the layer's overlays make of a colour of the text, and the text's
 * fill opacity, where they give it one (`psdRead.ts`, as it paints them
 * into a layer's pixels).
 */
export type TextPaint = Readonly<{ recolour: (colour: Rgb) => Rgb; opacity: number | undefined }>;

/** The text's markup, a vector layer's `body`, and whether it is drawn only near what Photoshop draws. */
export type TextBody = Readonly<{ body: string; near: boolean }>;

const DEFAULT_SIZE = 12;
const AUTO_LEADING = 1.2;
const SCRIPT_SIZE = 0.583;

const ASCENT = 0.9;

const CHARACTER_WIDTH = 0.5;

const MOST_LINES = 2000;
const MOST_RUNS = 2000;

const LINE_FEED = 0x0a;
const PARAGRAPH_END = 0x0d;
const SHIFT_ENTER_BREAK = 0x03;
const BREAKS: ReadonlySet<number> = new Set([LINE_FEED, PARAGRAPH_END, SHIFT_ENTER_BREAK]);

const tidy = (value: number): string => {
	const rounded = Math.round(value * 1000) / 1000;
	if (!Number.isFinite(rounded)) return String(value);
	return String(rounded === 0 ? 0 : rounded);
};

const FARTHEST = 1e9;

const sane = (value: number): boolean => Number.isFinite(value) && Math.abs(value) <= FARTHEST;

const sizable = (value: number): boolean => sane(value) && value > 0 && tidy(value) !== '0';

const finite = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value);

type Range = Readonly<{ start: number; end: number }>;

type Run<Style> = Range & Readonly<{ style: Style }>;

const isRun = (run: unknown): run is Readonly<{ length: number; style: object }> => {
	if (typeof run !== 'object' || run === null) return false;
	const { length, style } = run as Readonly<{ length?: unknown; style?: unknown }>;
	return finite(length) && length >= 0 && typeof style === 'object' && style !== null;
};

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
		style: { ...base, ...run.style },
	}));
	return made.length === 0 ? [{ start: 0, end: length, style: base }] : made;
};

const styleAt = <Style>(runs: readonly Run<Style>[], index: number): Style => {
	const found = runs.find((run) => index >= run.start && index < run.end) ?? runs.at(-1);
	if (found === undefined) throw new RangeError('a text has a run');
	return found.style;
};

const linesOf = (text: string): readonly Range[] => {
	const breaks = Array.from({ length: text.length }, (_, at) => at).filter((at) =>
		BREAKS.has(text.charCodeAt(at))
	);
	const starts = [0, ...breaks.map((at) => at + 1)];
	const ends = [...breaks, text.length];
	return starts.map((start, index) => ({ start, end: ends[index] ?? text.length }));
};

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

const nameOf = (style: TextStyle): string | undefined => {
	const font: unknown = style.font;
	if (typeof font !== 'object' || font === null || !Object.hasOwn(font, 'name')) return undefined;
	const { name } = font as Readonly<{ name: unknown }>;
	return typeof name === 'string' ? name : undefined;
};

const familyOf = (face: Face, postScript: string | undefined): string => {
	const generic = genericOf(postScript ?? '');
	return face.family === '' || /^Adobe ?Invis/.test(face.family)
		? generic
		: `'${face.family}', ${generic}`;
};

type Read = Readonly<{ colour: Rgb; near: boolean }> | undefined;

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

type RunLook = Readonly<{ look: Look; size: number; upper: boolean; near: boolean }> | undefined;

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

const shiftOf = (style: TextStyle): string | undefined => {
	if (style.fontBaseline === 1) return 'super';
	return style.fontBaseline === 2 ? 'sub' : undefined;
};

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

const sizeOf = (style: TextStyle): number => {
	const size: unknown = style.fontSize ?? DEFAULT_SIZE;
	return finite(size) ? size : NaN;
};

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

const anchorFor = (paragraph: ParagraphStyle): string => {
	const justification: unknown = paragraph.justification;
	return typeof justification === 'string' && Object.hasOwn(ANCHORS, justification)
		? ANCHORS[justification as Justification]
		: 'start';
};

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

type Line = Range &
	Readonly<{
		segments: readonly Segment[];
		leading: number;
		anchor: string;
		size: number;
		width: number;
		near: boolean;
	}>;

const blank = (text: string, line: Range): boolean =>
	text.slice(line.start, line.end).trim() === '';

type Matrix = readonly [number, number, number, number, number, number];

const matrixOf = (transform: unknown): Matrix | undefined => {
	if (transform !== undefined && !Array.isArray(transform)) return undefined;
	const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = (transform ?? []) as readonly unknown[];
	const all = [a, b, c, d, e, f];
	if (!all.every((value) => finite(value) && sane(value))) return undefined;
	const matrix: Matrix = [a, b, c, d, e, f] as Matrix;
	return Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) > 1e-9 ? matrix : undefined;
};

const transformOf = (matrix: Matrix): string | undefined => {
	const written = matrix.map(tidy);
	const [a = 0, b = 0, c = 0, d = 0] = written.map(Number);
	return a * d - b * c === 0 ? undefined : ` transform="matrix(${written.join(' ')})"`;
};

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

const firstBaselineOf = (box: TextBox, lines: readonly Line[]): number =>
	box.top + ASCENT * (lines[0]?.size ?? DEFAULT_SIZE);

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

const wordsOf = (line: Line, base: Look): string =>
	line.segments
		.map((segment) => {
			const differs = attributesOf(segment.look, base);
			const words = escape(segment.words);
			return differs === '' ? words : `<tspan${differs}>${words}</tspan>`;
		})
		.join('');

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

type Piece = Range & Readonly<{ style: TextStyle; look: RunLook }>;

const splitsPair = (text: string, at: number): boolean => {
	const before = text.charCodeAt(at - 1);
	const after = text.charCodeAt(at);
	return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
};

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

type Segment = Readonly<{ words: string; look: Look; points: number }>;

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

type TextBox = Readonly<{ left: number; top: number; right: number; bottom: number }>;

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

const acrossOf = (box: TextBox | undefined, anchor: string): number => {
	if (box === undefined) return 0;
	if (anchor === 'middle') return (box.left + box.right) / 2;
	return anchor === 'end' ? box.right : box.left;
};

const anchorOf = (anchor: string): string => (anchor === 'start' ? '' : ` text-anchor="${anchor}"`);

const opacityOf = (paint: TextPaint): string =>
	paint.opacity === undefined || !(paint.opacity < 1)
		? ''
		: ` fill-opacity="${tidy(Math.max(0, paint.opacity))}"`;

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
	const total = lines.reduce((sum, line) => sum + line.leading, 0);
	const cut =
		box !== undefined &&
		(wraps(text, lines, box.right - box.left, matrix, ink) ||
			overflows(text, lines, box, matrix, ink));
	return sane(total) && !cut ? { lines, styles, box } : undefined;
};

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

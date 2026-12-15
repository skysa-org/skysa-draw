import { escape, isFiniteMatrix, type Matrix, matrixText, pathData, times } from './svg.js';
import { type PlacedGlyph, placeText, textAfter, type TextState, writesOutlines } from './text.js';
import {
	blendStyle,
	capturing,
	type Context,
	emit,
	fillAttributes,
	type Handler,
	idPart,
	paintOf,
	paintsUnsupported,
	scopeOf,
	strokeAttributes,
	type Walk,
	withGraphics,
} from './walk.js';

/**
 * A PDF page's text written as its glyphs' outlines (`page.ts`, `text.ts`).
 */

/** For text, which may hold any character: XML's five, and what XML 1.0 has no place for. */
const escapeText = (value: string): string =>
	escape(value.replace(/[^\t\n\r -\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, ''));

/** How text is painted, by the text rendering mode's low bits: fill, stroke, both, neither. */
const TEXT_FILLS = [true, false, true, false];
const TEXT_STROKES = [false, true, true, false];

type Outlined = PlacedGlyph & Readonly<{ outline: ArrayLike<number> }>;

/** The paints a `showText` is painted with, in the group's space, and the group's attributes. */
const textLook = (
	walk: Walk,
	state: TextState,
	space: Matrix,
	context: Context
): Readonly<{ walk: Walk; look?: string; defs: string; inGroup: boolean }> => {
	const graphics = walk.graphics;
	const fills = TEXT_FILLS[state.mode & 3] === true;
	const strokes = TEXT_STROKES[state.mode & 3] === true;
	const dropped: Walk = paintsUnsupported(graphics, fills ? 'nonzero' : undefined, strokes)
		? { ...walk, effectsDropped: true }
		: walk;
	const filled = fills ? paintOf(dropped, graphics.fill, context, space) : undefined;
	const afterFill = filled?.walk ?? dropped;
	const stroked = strokes ? paintOf(afterFill, graphics.stroke, context, space) : undefined;
	if (filled === undefined && stroked === undefined) {
		return { walk: afterFill, defs: '', inGroup: false };
	}
	const defs = `${filled?.defs ?? ''}${stroked?.defs ?? ''}`;
	// A gradient is in the group's space, so the glyphs are too.
	const inGroup = defs !== '';
	// The line's width, in the space it is stroked in, as pdf.js's canvas has it.
	const textScale = Math.hypot(state.matrix[0], state.matrix[1]);
	const width =
		textScale === 0 || graphics.lineWidth === 0
			? 0
			: graphics.lineWidth / textScale / (inGroup ? 1 : state.size);
	const look = [
		filled === undefined ? ' fill="none"' : fillAttributes(graphics, filled.value, 'nonzero'),
		stroked === undefined
			? ''
			: strokeAttributes({ ...graphics, lineWidth: width }, stroked.value),
		blendStyle(graphics),
	].join('');
	return { walk: stroked?.walk ?? afterFill, look, defs, inGroup };
};

/** The glyphs' outlines, each once in the scope's `<defs>`; nothing where they are written into the group. */
const glyphDefinitions = (
	glyphs: readonly Outlined[],
	glyphId: (fontChar: string) => string,
	key: (fontChar: string) => string,
	context: Context
): string => {
	const definitions = [...new Map(glyphs.map((glyph) => [glyph.fontChar, glyph.outline]))]
		.flatMap(([fontChar, outline]) => {
			if (context.defined.has(key(fontChar))) return [];
			context.defined.add(key(fontChar));
			return [`<path id="${glyphId(fontChar)}" d="${pathData(outline) ?? ''}"/>`];
		})
		.join('');
	return definitions === '' ? '' : `<defs>${definitions}</defs>`;
};

/**
 * A `showText` written as outlines (`writesOutlines`): a group in the text
 * matrix's space, painted as the text is, its words its title, and in it
 * each glyph a `<use>` of its outline, written once in the scope's `<defs>`.
 * Where it is painted with a gradient, whose space is the group's, each
 * glyph's outline is written into that space instead.
 */
const writeText = (
	walk: Walk,
	state: TextState,
	placed: ReturnType<typeof placeText>,
	context: Context
): Walk => {
	const font = state.font ?? '';
	const outlines = context.objects.fonts.get(font)?.outlines;
	const glyphs = placed.glyphs.flatMap((glyph): readonly Outlined[] => {
		const outline = outlines?.get(glyph.fontChar);
		return outline === undefined || outline.length === 0 ? [] : [{ ...glyph, outline }];
	});
	const space = times(walk.graphics.ctm, state.matrix);
	if (glyphs.length === 0 || !isFiniteMatrix(space)) return walk;
	const painted = textLook(walk, state, space, context);
	// Text that paints nothing, invisible or in no colour, is not written.
	if (painted.look === undefined) return painted.walk;
	const scope = scopeOf(painted.walk);
	const glyphId = (fontChar: string): string =>
		`pdf-glyph-${idPart(font)}-${idPart(fontChar)}-${scope}`;
	const defs = painted.inGroup
		? ''
		: glyphDefinitions(
				glyphs,
				glyphId,
				(fontChar) => `${scope}:glyph:${font}:${fontChar}`,
				context
			);
	const uses = glyphs
		.map((glyph) =>
			painted.inGroup
				? `<path d="${pathData(glyph.outline, glyph.matrix) ?? ''}"/>`
				: `<use href="#${glyphId(glyph.fontChar)}" transform="${matrixText(glyph.matrix)}"/>`
		)
		.join('');
	const title = placed.text.trim() === '' ? '' : `<title>${escapeText(placed.text)}</title>`;
	return emit(
		{ ...painted.walk, textOutlined: true },
		`<g transform="${matrixText(space)}"${painted.look}>${title}${uses}</g>`,
		`${defs}${painted.defs}`,
		context,
		{ text: true }
	);
};

/**
 * Text shown: written as outlines where its font has them, and otherwise
 * said to be in the run, which the reader paints as a picture; either way,
 * the text state moved past it. Text in a soft mask that cannot be written is
 * left out of the mask, and said.
 */
export const showsText: Handler = (walk, args, _index, context) => {
	const state = walk.graphics.text;
	const font = state.font === undefined ? undefined : context.objects.fonts.get(state.font);
	const placed = placeText(font, state, args);
	const moved: Walk = { ...withGraphics(walk, { text: placed.after }), textShown: true };
	if (writesOutlines(context.objects.fonts, state, args)) {
		return writeText(moved, state, placed, context);
	}
	if (capturing(walk) !== undefined) return { ...moved, effectsDropped: true };
	return moved.run.text ? moved : { ...moved, run: { ...moved.run, text: true } };
};

/** An operator that sets the text state. */
export const setsText: Handler = (walk, args, index, context) =>
	withGraphics(walk, {
		text: textAfter(walk.graphics.text, context.operators.fnArray[index] ?? 0, args),
	});

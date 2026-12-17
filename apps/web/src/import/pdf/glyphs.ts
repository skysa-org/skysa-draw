import { escape, isFiniteMatrix, type Matrix, matrixText, pathData, times } from './svg.js';
import {
	type PlacedGlyph,
	placeText,
	textAfter,
	textFills,
	type TextState,
	textStrokes,
	writesOutlines,
} from './text.js';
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

const escapeText = (value: string): string =>
	escape(value.replace(/[^\t\n\r -\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, ''));

type Outlined = PlacedGlyph & Readonly<{ outline: ArrayLike<number> }>;

const textLineWidth = (lineWidth: number, state: TextState, inGroup: boolean): number => {
	const textScale = Math.hypot(state.matrix[0], state.matrix[1]);
	const width = Math.abs(lineWidth / textScale / (inGroup ? 1 : state.size));
	return Number.isFinite(width) ? width : 0;
};

const textLook = (
	walk: Walk,
	state: TextState,
	space: Matrix,
	context: Context
): Readonly<{ walk: Walk; look?: string; defs: string; inGroup: boolean; hairline: boolean }> => {
	const graphics = walk.graphics;
	const fills = textFills(state.mode);
	const strokes = textStrokes(state.mode);
	const dropped: Walk = paintsUnsupported(
		graphics,
		fills ? 'nonzero' : undefined,
		strokes,
		context
	)
		? { ...walk, effectsDropped: true }
		: walk;
	const filled = fills ? paintOf(dropped, graphics.fill, context, space) : undefined;
	const afterFill = filled?.walk ?? dropped;
	const stroked = strokes ? paintOf(afterFill, graphics.stroke, context, space) : undefined;
	if (filled === undefined && stroked === undefined) {
		return { walk: afterFill, defs: '', inGroup: false, hairline: false };
	}
	const defs = `${filled?.defs ?? ''}${stroked?.defs ?? ''}`;
	const hairline = stroked !== undefined && graphics.lineWidth === 0;
	const inGroup = defs !== '' || hairline;
	const width = textLineWidth(graphics.lineWidth, state, inGroup);
	const look = [
		filled === undefined ? ' fill="none"' : fillAttributes(graphics, filled.value, 'nonzero'),
		stroked === undefined
			? ''
			: strokeAttributes({ ...graphics, lineWidth: width }, stroked.value),
		blendStyle(graphics),
	].join('');
	return { walk: stroked?.walk ?? afterFill, look, defs, inGroup, hairline };
};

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
		return outline === undefined || outline.length === 0 || !isFiniteMatrix(glyph.matrix)
			? []
			: [{ ...glyph, outline }];
	});
	const space = times(walk.graphics.ctm, state.matrix);
	if (glyphs.length === 0 || state.size === 0 || !isFiniteMatrix(space)) return walk;
	const painted = textLook(walk, state, space, context);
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
	const hairline = painted.hairline ? ' vector-effect="non-scaling-stroke"' : '';
	const uses = glyphs
		.flatMap((glyph) => {
			if (!painted.inGroup) {
				return [
					`<use href="#${glyphId(glyph.fontChar)}" transform="${matrixText(glyph.matrix)}"/>`,
				];
			}
			const d = pathData(glyph.outline, glyph.matrix);
			return d === undefined ? [] : [`<path d="${d}"${hairline}/>`];
		})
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
 * Text shown: written as outlines where its font has them and its paint can
 * be written (`writesOutlines`, which the picture's filter asks too), and otherwise
 * said to be in the run, which the reader paints as a picture; either way,
 * the text state moved past it. Text in a soft mask that cannot be written is
 * left out of the mask, and said.
 */
export const showsText: Handler = (walk, args, _index, context) => {
	const state = walk.graphics.text;
	const font = state.font === undefined ? undefined : context.objects.fonts.get(state.font);
	const placed = placeText(font, state, args);
	const moved: Walk = { ...withGraphics(walk, { text: placed.after }), textShown: true };
	const { fill, stroke } = walk.graphics;
	if (writesOutlines(context.objects, state, { fill, stroke }, args)) {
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

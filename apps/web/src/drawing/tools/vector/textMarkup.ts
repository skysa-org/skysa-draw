import { SVG_NAMESPACE } from '@skysa/draw-core';

import { XML_NAMESPACE } from '../../document/namespaces.js';
import { MINUS_NUMBER_SOURCE, NUMBER_SOURCE, rounded } from '../../numbers.js';

/** How far apart the lines are, in ems: the field's `line-height` and each line's `dy`. */
export const LINE_HEIGHT = 1.2;

const NOT_WORDS = new Set(['title', 'desc', 'metadata']);

const NUMBER = new RegExp(MINUS_NUMBER_SOURCE, 'i');

/** The first number of an attribute, which may be a list (`x="10 20 30"`, one per character). */
export const firstNumber = (value: string | null): number | undefined => {
	const found = NUMBER.exec(value ?? '');
	return found === null ? undefined : Number(found[0]);
};

/** A field's value as lines; the field gives `\n`, a pasted text may hold `\r\n`. */
export const linesOf = (value: string): readonly string[] => value.split(/\r\n|\r|\n/);

/** Nothing to draw: no line holds anything but spaces, which no one could see or click. */
export const isBlank = (lines: readonly string[]): boolean =>
	lines.every((line) => line.trim() === '');

const withoutTrailing = (lines: readonly string[]): readonly string[] => {
	const last = lines.findLastIndex((line) => line !== '');
	return lines.slice(0, last + 1);
};

const ems = (lines: number): string => `${rounded(lines * LINE_HEIGHT)}em`;

/**
 * The lines as the text's content, in place of the words it had; what is not
 * words (a `<title>`) stays first. Each later line that holds anything is one
 * `<tspan x dy>`, its `dy` one line height for each line it moves down. A
 * blank line is not a `<tspan>` of its own but the next one's extra line
 * height, since an empty `<tspan>` places no character and so moves nothing
 * (SVG 2, §11.8.1, https://www.w3.org/TR/SVG2/text.html#TSpanAttributes).
 */
export const fillText = (text: Element, lines: readonly string[]): void => {
	const owner = text.ownerDocument;
	const x = String(firstNumber(text.getAttribute('x')) ?? 0);
	const [first = '', ...rest] = withoutTrailing(lines);
	const placed = rest
		.map((line, index) => ({ line, index: index + 1 }))
		.filter(({ line }) => line !== '');
	const tspans = placed.map(({ line, index }, k) => {
		const tspan = owner.createElementNS(SVG_NAMESPACE, 'tspan');
		tspan.setAttribute('x', x);
		tspan.setAttribute('dy', ems(index - (placed[k - 1]?.index ?? 0)));
		tspan.append(owner.createTextNode(line));
		return tspan;
	});
	const kept = [...text.children].filter((child) => NOT_WORDS.has(child.localName));
	text.replaceChildren(
		...kept,
		...(first === '' ? [] : [owner.createTextNode(first)]),
		...tspans
	);
	text.setAttributeNS(XML_NAMESPACE, 'xml:space', 'preserve');
};

const keepsSpaces = (element: Element | null): boolean => {
	if (element === null) return false;
	const space = element.getAttributeNS(XML_NAMESPACE, 'space');
	return space === null ? keepsSpaces(element.parentElement) : space === 'preserve';
};

const collapsed = (line: string): string =>
	line
		.replace(/[\r\n]/g, '')
		.replace(/\t/g, ' ')
		.replace(/ {2,}/g, ' ')
		.trim();

const LENGTH = new RegExp(`^\\s*(${NUMBER_SOURCE})(em|px|pt|pc|mm|cm|in)?(?=[\\s,]|$)`, 'i');

// https://www.w3.org/TR/css-values-4/#absolute-lengths
const UNITS: Readonly<Record<string, number>> = {
	px: 1,
	pt: 96 / 72,
	pc: 16,
	mm: 96 / 25.4,
	cm: 96 / 2.54,
	in: 96,
};

type SizeOf = (element: Element) => number;

const lengthOf = (
	element: Element,
	attribute: 'x' | 'y' | 'dx' | 'dy',
	size: number
): number | undefined => {
	const [, number, unit = 'px'] = LENGTH.exec(element.getAttribute(attribute) ?? '0') ?? [];
	if (number === undefined) return undefined;
	const scale = unit.toLowerCase() === 'em' ? size : UNITS[unit.toLowerCase()];
	return scale === undefined ? undefined : Number(number) * scale;
};

const plus = (a: number | undefined, b: number | undefined): number | undefined =>
	a === undefined || b === undefined ? undefined : a + b;

const LINE_SHIFT_EMS = 0.5;
const RAISE_EMS = 1;
const GAP_EMS = 0.2;
const LEVEL_EMS = 0.01;

type Run = Readonly<{ node: Node | undefined; size: number; baseline: number | undefined }>;

type Line = Readonly<{ x: number | undefined; baseline: number | undefined }>;

type Read = Readonly<{ lines: readonly string[]; line: Line; last: Run }>;

const baselineOf = (
	element: Element,
	before: number | undefined,
	size: number
): number | undefined =>
	plus(
		element.hasAttribute('y') ? lengthOf(element, 'y', size) : before,
		lengthOf(element, 'dy', size)
	);

const linesOver = (tspan: Element, moved: number, size: number): number => {
	const inEms = !tspan.hasAttribute('y') && /em\s*$/i.test(tspan.getAttribute('dy') ?? '');
	return inEms ? Math.max(1, Math.round(moved / size / LINE_HEIGHT)) : 1;
};

const measures = (node: Node | undefined): node is SVGTextContentElement =>
	node !== undefined && 'getEndPositionOfChar' in node;

const setsEachCharacter = (tspan: Element): boolean =>
	['y', 'dy'].some((name) => /[\s,]/.test(tspan.getAttribute(name)?.trim() ?? ''));

const gapAfter = (last: Run, run: Run, tspan: Element): number | undefined => {
	if (setsEachCharacter(tspan)) return undefined;
	const before = last.node;
	const count = measures(before) ? before.getNumberOfChars() : 0;
	if (measures(before) && measures(tspan) && count > 0 && tspan.getNumberOfChars() > 0) {
		const end = before.getEndPositionOfChar(count - 1);
		const start = tspan.getStartPositionOfChar(0);
		const said = (run.baseline ?? 0) - (last.baseline ?? 0);
		const unsaid = Math.abs(start.y - end.y - said);
		return unsaid > LINE_SHIFT_EMS * Math.max(last.size, run.size)
			? undefined
			: start.x - end.x;
	}
	const unseen = tspan.hasAttribute('x') || tspan.querySelector('[x], [y], [dx], [dy]') !== null;
	return unseen ? undefined : lengthOf(tspan, 'dx', run.size);
};

type Joint = Readonly<{ breaks: number; spaced: boolean }>;

const newLines = (breaks: number): Joint => ({ breaks, spaced: false });

const jointBefore = (tspan: Element, so: Read, run: Run): Joint => {
	const { size } = run;
	const placed = tspan.hasAttribute('x') || tspan.hasAttribute('y');
	const moved = plus(
		run.baseline,
		so.line.baseline === undefined ? undefined : -so.line.baseline
	);
	if (!so.lines.some((line) => line.trim() !== '')) {
		const down = tspan.hasAttribute('y') ? 0 : (moved ?? 0);
		return newLines(down > LINE_SHIFT_EMS * size ? linesOver(tspan, down, size) : 0);
	}
	if (!placed && !tspan.hasAttribute('dy')) return newLines(0);
	if (moved === undefined) return newLines(1);
	const larger = Math.max(size, so.last.size);
	const raise = (placed ? LINE_SHIFT_EMS : RAISE_EMS) * larger;
	const starts = tspan.hasAttribute('x') && lengthOf(tspan, 'x', size) === so.line.x;
	if (moved > LINE_SHIFT_EMS * larger || moved < -raise || (starts && moved !== 0)) {
		return newLines(linesOver(tspan, moved, size));
	}
	const smaller = Math.min(size, so.last.size);
	const gap = gapAfter(so.last, run, tspan);
	if (gap === undefined || gap < -GAP_EMS * smaller) return newLines(1);
	if (gap <= GAP_EMS * smaller) return newLines(0);
	return Math.abs(moved) <= LEVEL_EMS * smaller ? { breaks: 0, spaced: true } : newLines(1);
};

const appended = (lines: readonly string[], breaks: number, words: string): readonly string[] => {
	const opened = [...lines, ...Array.from({ length: breaks }, () => '')];
	return [...opened.slice(0, -1), `${opened.at(-1) ?? ''}${words}`];
};

const isTextNode = (node: Node): boolean =>
	node.nodeType === node.TEXT_NODE || node.nodeType === node.CDATA_SECTION_NODE;

const joined = (lines: readonly string[], joint: Joint, words: string): readonly string[] => {
	const apart = joint.spaced && !/\s$/.test(lines.at(-1) ?? '') && !/^\s/.test(words);
	return appended(lines, joint.breaks, apart ? ` ${words}` : words);
};

const withText = (so: Read, node: Node, size: number): Read => {
	const words = node.textContent ?? '';
	const lines = appended(so.lines, 0, words);
	return words.trim() === ''
		? { ...so, lines }
		: { ...so, lines, last: { ...so.last, node, size } };
};

const withTspan = (so: Read, tspan: Element, size: number): Read => {
	const run = { node: tspan, size, baseline: baselineOf(tspan, so.last.baseline, size) };
	const joint = jointBefore(tspan, so, run);
	const starts = joint.breaks > 0 || so.lines.every((line) => line.trim() === '');
	const x = tspan.hasAttribute('x') ? lengthOf(tspan, 'x', size) : so.line.x;
	return {
		lines: joined(so.lines, joint, tspan.textContent),
		line: starts ? { x, baseline: run.baseline } : so.line,
		last: run,
	};
};

/**
 * The text's words as lines, for the field to start from. A `<tspan>` placed
 * by `x`, `y` or `dy` starts a line, but for one that carries on the run
 * before it: on its baseline or shifted a little, as a superscript is, and
 * from where it ends. One further along the same baseline is on the line too,
 * after a space. Where the browser cannot say where a run ends, the two are
 * lines, so no words run together. `sizeOf` is an element's font size.
 */
export const linesIn = (text: Element, sizeOf: SizeOf = () => 16): readonly string[] => {
	const size = sizeOf(text);
	const baseline = baselineOf(text, 0, size);
	const { lines } = [...text.childNodes].reduce<Read>(
		(so, node) => {
			if (isTextNode(node)) return withText(so, node, size);
			if (!(node instanceof Element) || NOT_WORDS.has(node.localName)) return so;
			return node.localName === 'tspan'
				? withTspan(so, node, sizeOf(node))
				: withText(so, node, sizeOf(node));
		},
		{
			lines: [''],
			line: { x: lengthOf(text, 'x', size), baseline },
			last: { node: undefined, size, baseline },
		}
	);
	return withoutTrailing(keepsSpaces(text) ? lines : lines.map(collapsed));
};

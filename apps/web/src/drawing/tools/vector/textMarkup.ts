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

const LENGTH = new RegExp(`^\\s*(${NUMBER_SOURCE})(em|px)?(?=[\\s,]|$)`, 'i');

const UNREAD_EMS = LINE_HEIGHT;

const SHIFT_EMS = 0.5;

const emsOf = (length: string, size: number): number => {
	const [, number, unit] = LENGTH.exec(length) ?? [];
	if (number === undefined) return UNREAD_EMS;
	return unit?.toLowerCase() === 'em' ? Number(number) : Number(number) / size;
};

type Baselines = Readonly<{ line: number; now: number }>;

type Read = Readonly<{ lines: readonly string[]; at: Baselines }>;

const baselineOf = (element: Element, before: number, size: number): number => {
	const y = element.getAttribute('y');
	const dy = element.getAttribute('dy');
	return (y === null ? before : emsOf(y, size)) + (dy === null ? 0 : emsOf(dy, size));
};

const linesOver = (tspan: Element, moved: number): number => {
	const inEms = !tspan.hasAttribute('y') && /em\s*$/i.test(tspan.getAttribute('dy') ?? '');
	return inEms ? Math.max(1, Math.round(moved / LINE_HEIGHT)) : 1;
};

const breaksBefore = (tspan: Element, moved: number, started: boolean): number => {
	if (!started) {
		const down = tspan.hasAttribute('y') ? 0 : moved;
		return down > SHIFT_EMS ? linesOver(tspan, down) : 0;
	}
	if (tspan.hasAttribute('x') && tspan.hasAttribute('dy') && moved > 0) {
		return linesOver(tspan, moved);
	}
	const placed = tspan.hasAttribute('x') || tspan.hasAttribute('y');
	return (placed ? Math.abs(moved) : moved) > SHIFT_EMS ? linesOver(tspan, moved) : 0;
};

const appended = (lines: readonly string[], breaks: number, words: string): readonly string[] => {
	const opened = [...lines, ...Array.from({ length: breaks }, () => '')];
	return [...opened.slice(0, -1), `${opened.at(-1) ?? ''}${words}`];
};

/**
 * The text's words as lines, for the field to start from. A `<tspan>` starts a
 * line where it moves the baseline by a line and not where it stays on it, as
 * a run kerned apart does, or shifts it a little, as a superscript does.
 * `size` is the text's own, which a move in user units is told by.
 */
export const linesIn = (text: Element, size = 16): readonly string[] => {
	const start = baselineOf(text, 0, size);
	const { lines } = [...text.childNodes].reduce<Read>(
		(so, node) => {
			if (node.nodeType === node.TEXT_NODE || node.nodeType === node.CDATA_SECTION_NODE) {
				return { ...so, lines: appended(so.lines, 0, node.textContent ?? '') };
			}
			if (!(node instanceof Element) || NOT_WORDS.has(node.localName)) return so;
			if (node.localName !== 'tspan') {
				return { ...so, lines: appended(so.lines, 0, node.textContent) };
			}
			const started = so.lines.some((line) => line.trim() !== '');
			const now = baselineOf(node, so.at.now, size);
			const breaks = breaksBefore(node, now - so.at.line, started);
			return {
				lines: appended(so.lines, breaks, node.textContent),
				at: { line: breaks > 0 || !started ? now : so.at.line, now },
			};
		},
		{ lines: [''], at: { line: start, now: start } }
	);
	return withoutTrailing(keepsSpaces(text) ? lines : lines.map(collapsed));
};

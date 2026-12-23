import { skipped } from './document.js';

/**
 * A run of what a tag's or an attribute's name cannot hold, read from where
 * the pattern is set: whitespace, quotes, `<`, `>`, `/` and `=` end it.
 */
export const NAME = /[^\s"'<>/=]+/y;
const SPACES = /\s*/y;
const BARE_VALUE = /[^\s>]*/y;

/** Where a sticky `pattern` stops matching from `from`; `from` itself where it does not match. */
export const matchedTo = (pattern: RegExp, text: string, from: number): number => {
	// eslint-disable-next-line functional/immutable-data -- a sticky pattern is told where to read by its lastIndex
	pattern.lastIndex = from;
	return pattern.test(text) ? pattern.lastIndex : from;
};

/** Just past the first `close` from `from`, or the end of the text where there is none. */
export const pastClose = (text: string, close: string, from: number): number => {
	const at = text.indexOf(close, from);
	return at === -1 ? text.length : at + close.length;
};

/** An element's local name: what follows its prefix's colon, or all of it. */
export const localName = (name: string): string => name.slice(name.indexOf(':') + 1);

interface Kept {
	readonly name: string;
	readonly from: number;
	readonly to: number;
}

/** A start tag read: where it ends, whether it closes itself, and the attributes asked for. */
export interface Tag {
	readonly end: number;
	readonly selfClosing: boolean;
	readonly kept: readonly Kept[];
}

const LONGEST_KEPT_NAME = 64;

const closesAt = (text: string, at: number): boolean =>
	at >= text.length || text.charAt(at) === '>' || text.startsWith('/>', at);

const attributeEnd = (
	text: string,
	at: number,
	keep: (name: string) => boolean,
	kept: Kept[]
): number => {
	const start = matchedTo(SPACES, text, at);
	if (closesAt(text, start)) return start;
	const nameEnd = matchedTo(NAME, text, start);
	if (nameEnd === start) return start + 1;
	const equals = matchedTo(SPACES, text, nameEnd);
	if (text.charAt(equals) !== '=') return equals;
	const valueStart = matchedTo(SPACES, text, equals + 1);
	const quote = text.charAt(valueStart);
	const quoted = quote === '"' || quote === "'";
	const from = quoted ? valueStart + 1 : valueStart;
	const close = quoted ? text.indexOf(quote, from) : matchedTo(BARE_VALUE, text, from);
	const to = close === -1 ? text.length : close;
	const name = nameEnd - start <= LONGEST_KEPT_NAME ? text.slice(start, nameEnd) : undefined;
	// eslint-disable-next-line functional/immutable-data -- built by the run, and only read once it is done
	if (name !== undefined && keep(name)) kept.push({ name, from, to });
	return quoted ? to + 1 : to;
};

/**
 * The start tag whose name ends at `from`, read to its `>`, and the
 * attributes `keep` asks for. A tag that never closes ends with the text.
 */
export const startTag = (text: string, from: number, keep: (name: string) => boolean): Tag => {
	const kept: Kept[] = [];
	const close = skipped(text, from, (_, at) => attributeEnd(text, at, keep, kept));
	if (close >= text.length) return { end: text.length, selfClosing: false, kept };
	const selfClosing = text.startsWith('/>', close);
	return { end: close + (selfClosing ? 2 : 1), selfClosing, kept };
};

/**
 * Just past a doctype at `open`, and its internal subset where a `[` opens one
 * before its `>`: looked for only up to that `>`, so each of a great many
 * costs its own length, not the rest of the file's.
 */
export const doctypeEnd = (text: string, open: number): number => {
	const close = text.indexOf('>', open);
	if (close === -1) return text.length;
	const subset = text.slice(open, close).indexOf('[');
	return subset === -1 ? close + 1 : pastClose(text, '>', pastClose(text, ']', open + subset));
};

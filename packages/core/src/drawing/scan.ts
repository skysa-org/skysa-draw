/**
 * The pieces every whole-file scan of a drawing's text is made of
 * (`searchable.ts`, `embedded.ts`): a tag's name and its attributes read with
 * sticky patterns of one character class, which have nothing to backtrack
 * over, and a quoted value passed over with `indexOf` of its closing quote,
 * without copying it, so a scan is linear in the text however it is written
 * (`skipped` in `document.ts`). Never `DOMParser`: core runs where there is
 * none.
 */

import { skipped } from './document.js';

/**
 * A run of what a tag's or an attribute's name cannot hold, read from where
 * the pattern is set: whitespace, quotes, `<`, `>`, `/` and `=` end it.
 */
export const NAME = /[^\s"'<>/=]+/y;
const SPACES = /\s*/y;
/** A value with no quotes, as HTML reads one: up to whitespace or `>`. */
const BARE = /[^\s>]*/y;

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

/** An attribute the scan keeps: its name, and where its value is in the text. */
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

/**
 * The longest attribute name kept: anything longer is no name this asks for,
 * and is not copied out of the text to be compared.
 */
const LONGEST_KEPT = 64;

/** Whether a tag closes at `at`, with `>` or `/>`, or the text ends there. */
const closesAt = (text: string, at: number): boolean =>
	at >= text.length || text.charAt(at) === '>' || text.startsWith('/>', at);

/**
 * Past the attribute after whitespace at `at`, for `skipped`: its name, and
 * its value, quoted or bare, passed over with `indexOf` or a sticky pattern;
 * a character that starts neither, a stray quote, `=`, `<` or `/`, passed by
 * one. Where the tag closes, there, which ends the run. An attribute `keep`
 * asks for is put in `kept`.
 */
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
	// Whitespace, `=` and whitespace again, each read on its own so no pattern has two runs to share a space between.
	const equals = matchedTo(SPACES, text, nameEnd);
	if (text.charAt(equals) !== '=') return equals;
	const valueStart = matchedTo(SPACES, text, equals + 1);
	const quote = text.charAt(valueStart);
	const quoted = quote === '"' || quote === "'";
	const from = quoted ? valueStart + 1 : valueStart;
	const close = quoted ? text.indexOf(quote, from) : matchedTo(BARE, text, from);
	const to = close === -1 ? text.length : close;
	const name = nameEnd - start <= LONGEST_KEPT ? text.slice(start, nameEnd) : undefined;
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

/**
 * The words in a drawing that a search may find them by
 * (docs/decisions/0008-search.md): the text of its `<title>`, `<desc>`,
 * `<text>`, `<tspan>` and `<textPath>` elements, and the names its layers were
 * given (`draw:name`, `layers.ts`), in the order the file has them.
 *
 * Read with a scanner, as `document.ts` reads the root, never `DOMParser`:
 * core runs where there is none, and a search wants the words, not the tree.
 * Unlike `document.ts`, this reads the whole file, and is not exact about it:
 * a file another tool left malformed gives some of its words, or none, and
 * nothing here writes anything back. What it is exact about is cost. A drawing
 * with a photo in it is many megabytes of base64 in one attribute, and a
 * search reads every drawing on the device, so the scan is linear in the text
 * however it is written: it moves from `<` to `<` with `indexOf`, in the
 * loop `document.ts` scans in (`skipped`), passes over
 * a quoted value with `indexOf` of its closing quote, without copying it, and
 * reads names with sticky patterns of one character class, which have
 * nothing to backtrack over. What it gives back is at most
 * `MAX_SEARCHABLE_TEXT` characters, and once it has that many it stops.
 *
 * What is not words is passed over: comments, processing instructions, a
 * doctype, every attribute but a layer's name (so a `data:` picture's bytes
 * are never read as text), and whatever is inside `<style>`, `<script>` and
 * `<image>`. Elements are matched by their local name, whatever their prefix,
 * so `svg:text` is a text, and so is an Inkscape metadata `dc:title`.
 */

import { cell } from '@skysa/storage';

import { decodeReferences, DRAWING_NAMESPACE, skipped } from './document.js';
import { LAYER_ATTRIBUTES } from './layers.js';

/**
 * The most characters `searchableText` gives back: a drawing's words, which
 * an index holds for every drawing on the device, are not allowed to be a
 * second copy of a library someone pasted a novel into.
 */
export const MAX_SEARCHABLE_TEXT = 8_000;

/** The elements whose text is the drawing's words. */
const WORDS: ReadonlySet<string> = new Set(['title', 'desc', 'text', 'tspan', 'textPath']);

/** The elements whose content is never words: code, and a picture's. */
const PASSED_OVER: ReadonlySet<string> = new Set(['style', 'script', 'image']);

/**
 * A run of what a tag's or an attribute's name cannot hold, read from where
 * the pattern is set: whitespace, quotes, `<`, `>`, `/` and `=` end it.
 */
const NAME = /[^\s"'<>/=]+/y;
const SPACES = /\s*/y;
/** A value with no quotes, as HTML reads one: up to whitespace or `>`. */
const BARE = /[^\s>]*/y;

/** Where a sticky `pattern` stops matching from `from`; `from` itself where it does not match. */
const matchedTo = (pattern: RegExp, text: string, from: number): number => {
	// eslint-disable-next-line functional/immutable-data -- a sticky pattern is told where to read by its lastIndex
	pattern.lastIndex = from;
	return pattern.test(text) ? pattern.lastIndex : from;
};

/** Just past the first `close` from `from`, or the end of the text where there is none. */
const pastClose = (text: string, close: string, from: number): number => {
	const at = text.indexOf(close, from);
	return at === -1 ? text.length : at + close.length;
};

/** An element's local name: what follows its prefix's colon, or all of it. */
const localName = (name: string): string => name.slice(name.indexOf(':') + 1);

/** An attribute the scan keeps: its name, and where its value is in the text. */
interface Kept {
	readonly name: string;
	readonly from: number;
	readonly to: number;
}

/** A start tag read: where it ends, whether it closes itself, and the attributes asked for. */
interface Tag {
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
const startTag = (text: string, from: number, keep: (name: string) => boolean): Tag => {
	const kept: Kept[] = [];
	const close = skipped(text, from, (_, at) => attributeEnd(text, at, keep, kept));
	if (close >= text.length) return { end: text.length, selfClosing: false, kept };
	const selfClosing = text.startsWith('/>', close);
	return { end: close + (selfClosing ? 2 : 1), selfClosing, kept };
};

/**
 * The names a layer's name may be written under in this file: `name` under
 * each prefix the root binds to this app's namespace (`document.ts`).
 */
const layerNamesOf = (root: Tag, text: string): ReadonlySet<string> =>
	new Set(
		root.kept
			.filter(
				(attribute) =>
					attribute.name.startsWith('xmlns:') &&
					text.slice(attribute.from, attribute.to) === DRAWING_NAMESPACE
			)
			.map((attribute) => `${attribute.name.slice('xmlns:'.length)}:${LAYER_ATTRIBUTES.name}`)
	);

/**
 * Just past a doctype at `open`, and its internal subset where a `[` opens one
 * before its `>`: looked for only up to that `>`, so each of a great many
 * costs its own length, not the rest of the file's.
 */
const doctypeEnd = (text: string, open: number): number => {
	const close = text.indexOf('>', open);
	if (close === -1) return text.length;
	const subset = text.slice(open, close).indexOf('[');
	return subset === -1 ? close + 1 : pastClose(text, '>', pastClose(text, ']', open + subset));
};

/** A run of whitespace, which the words are joined and cut by. */
const WHITESPACE = /\s+/g;

/** Half of a surrogate pair, which a cut is not allowed to leave alone at the end. */
const HIGH_SURROGATE = /[\ud800-\udbff]$/;

/**
 * A drawing's words, for a search to index (see above): one line, its
 * whitespace collapsed, at most `MAX_SEARCHABLE_TEXT` characters. `''` for a
 * file with none, or that is no drawing.
 */
export const searchableText = (svg: string): string => {
	const pieces: string[] = [];
	// How much has been taken, so the scan stops once it is enough.
	const taken = cell(0);
	// How many word elements the scan is inside: their text is the words.
	const inWords = cell(0);
	// The names a layer's name is written under; unknown until the root is read.
	const layerNames = cell<ReadonlySet<string> | undefined>(undefined);

	const take = (piece: string): void => {
		// eslint-disable-next-line functional/immutable-data -- built by the scan, and only read once it is done
		pieces.push(piece, ' ');
		taken.current += piece.length + 1;
	};
	/**
	 * The text from `from` to `to`, references decoded where `decode`, cut a
	 * little past what is still wanted, so a megabyte of text costs no more
	 * than what is left of the budget. The slack keeps a reference whole.
	 */
	const takeText = (from: number, to: number, decode: boolean): void => {
		const raw = svg.slice(from, Math.min(to, from + MAX_SEARCHABLE_TEXT - taken.current + 16));
		take(decode ? decodeReferences(raw) : raw);
	};

	/** Just past a CDATA section at `open`, its text taken inside a word element. */
	const cdataEnd = (open: number): number => {
		const end = svg.indexOf(']]>', open + 9);
		if (inWords.current > 0) takeText(open + 9, end === -1 ? svg.length : end, false);
		return end === -1 ? svg.length : end + 3;
	};

	/** Just past an end tag at `open`, which may close a word element. */
	const endTagEnd = (open: number): number => {
		const nameEnd = matchedTo(NAME, svg, open + 2);
		if (inWords.current > 0 && WORDS.has(localName(svg.slice(open + 2, nameEnd)))) {
			inWords.current -= 1;
			take('');
		}
		return pastClose(svg, '>', nameEnd);
	};

	/**
	 * Just past a start tag at `open`, and past its content where that is
	 * never words; the root's tells which names are a layer's, and every
	 * other's are taken. A `<` that starts no name is text, as a lenient
	 * reader takes it.
	 */
	const startTagEnd = (open: number): number => {
		const nameEnd = matchedTo(NAME, svg, open + 1);
		if (nameEnd === open + 1) {
			if (inWords.current > 0) take('<');
			return open + 1;
		}
		const name = svg.slice(open + 1, nameEnd);
		const names = layerNames.current;
		const tag = startTag(svg, nameEnd, (attribute) =>
			names === undefined ? attribute.startsWith('xmlns:') : names.has(attribute)
		);
		if (names === undefined) layerNames.current = layerNamesOf(tag, svg);
		else
			tag.kept.forEach((attribute) => {
				takeText(attribute.from, attribute.to, true);
			});
		if (tag.selfClosing) return tag.end;
		if (PASSED_OVER.has(localName(name))) {
			return pastClose(svg, '>', pastClose(svg, `</${name}`, tag.end));
		}
		if (WORDS.has(localName(name))) {
			inWords.current += 1;
			take('');
		}
		return tag.end;
	};

	/** Just past the markup at `open`, a `<`. */
	const markupEnd = (open: number): number => {
		if (svg.startsWith('<!--', open)) return pastClose(svg, '-->', open + 4);
		if (svg.startsWith('<![CDATA[', open)) return cdataEnd(open);
		if (svg.startsWith('<?', open)) return pastClose(svg, '?>', open + 2);
		if (svg.startsWith('<!', open)) return doctypeEnd(svg, open);
		if (svg.startsWith('</', open)) return endTagEnd(open);
		return startTagEnd(open);
	};

	skipped(svg, 0, (_, at) => {
		if (taken.current >= MAX_SEARCHABLE_TEXT) return undefined;
		const open = svg.indexOf('<', at);
		const textEnd = open === -1 ? svg.length : open;
		if (inWords.current > 0 && textEnd > at) takeText(at, textEnd, true);
		return open === -1 ? undefined : markupEnd(open);
	});

	const words = pieces.join('').replace(WHITESPACE, ' ').trim();
	const cut = words.slice(0, MAX_SEARCHABLE_TEXT);
	return HIGH_SURROGATE.test(cut) ? cut.slice(0, -1) : cut;
};

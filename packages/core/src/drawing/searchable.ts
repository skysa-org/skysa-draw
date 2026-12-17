import { cell } from '@skysa/storage';

import { decodeReferences, DRAWING_NAMESPACE, skipped } from './document.js';
import { LAYER_ATTRIBUTES } from './layers.js';
import { doctypeEnd, localName, matchedTo, NAME, pastClose, startTag, type Tag } from './scan.js';

/**
 * The most characters `searchableText` gives back: a drawing's words, which
 * an index holds for every drawing on the device, are not allowed to be a
 * second copy of a library someone pasted a novel into.
 */
export const MAX_SEARCHABLE_TEXT = 8_000;

const WORDS: ReadonlySet<string> = new Set(['title', 'desc', 'text', 'tspan', 'textPath']);

const PASSED_OVER: ReadonlySet<string> = new Set(['style', 'script', 'image']);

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

const WHITESPACE = /\s+/g;

const HIGH_SURROGATE = /[\ud800-\udbff]$/;

/**
 * A drawing's words, for a search to index: the text of its `<title>`,
 * `<desc>`, `<text>`, `<tspan>` and `<textPath>` elements under any prefix,
 * and its layers' names, in the order the file has them. One line, its
 * whitespace collapsed, at most `MAX_SEARCHABLE_TEXT` characters. `''` for a
 * file with none, or that is no drawing.
 */
export const searchableText = (svg: string): string => {
	const pieces: string[] = [];
	const taken = cell(0);
	const inWords = cell(0);
	const layerNames = cell<ReadonlySet<string> | undefined>(undefined);

	const take = (piece: string): void => {
		// eslint-disable-next-line functional/immutable-data -- built by the scan, and only read once it is done
		pieces.push(piece, ' ');
		taken.current += piece.length + 1;
	};
	const takeText = (from: number, to: number, decode: boolean): void => {
		const raw = svg.slice(from, Math.min(to, from + MAX_SEARCHABLE_TEXT - taken.current + 16));
		take(decode ? decodeReferences(raw) : raw);
	};

	const cdataEnd = (open: number): number => {
		const end = svg.indexOf(']]>', open + 9);
		if (inWords.current > 0) takeText(open + 9, end === -1 ? svg.length : end, false);
		return end === -1 ? svg.length : end + 3;
	};

	const endTagEnd = (open: number): number => {
		const nameEnd = matchedTo(NAME, svg, open + 2);
		if (inWords.current > 0 && WORDS.has(localName(svg.slice(open + 2, nameEnd)))) {
			inWords.current -= 1;
			take('');
		}
		return pastClose(svg, '>', nameEnd);
	};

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

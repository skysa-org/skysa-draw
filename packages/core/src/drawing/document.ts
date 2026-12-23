import { LAYER_ATTRIBUTES, layerId, type LayerKind } from './layers.js';

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** The namespace of this app's own attributes on a drawing's root element. */
export const DRAWING_NAMESPACE = 'https://skysa.org/draw/1';

const PREFERRED_PREFIX = 'draw';

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const SPACE = /\s/;
const NOT_XML_SPACE = /[^ \t\r\n]/;
const NOT_SPACE = /\S/;

/**
 * Where a run of things from `from` ends, that `item` reads one after another
 * and answers just past each: where the next is none, or one that starts and
 * never ends. Every scan in this file is this loop, and `searchable.ts`'s.
 *
 * This file reads the prolog, the start tags and what lies between them with
 * `indexOf` rather than patterns, and in this loop rather than by recursion,
 * so that it is linear in the text however the text is written. Patterns for
 * them took seconds over a file another tool left half written (a doctype
 * never closed before a long run of spaces, a long run of spaces before no
 * title), or ran out of stack over millions of attributes; recursion would run
 * out of stack over thousands of comments.
 */
export const skipped = (
	text: string,
	from: number,
	item: (text: string, at: number) => number | undefined
): number => {
	// eslint-disable-next-line functional/no-let -- a loop, so a scan is linear in the text and runs out of no stack
	let at = from;
	// eslint-disable-next-line functional/no-loop-statements -- a loop, so a scan is linear in the text and runs out of no stack
	for (;;) {
		const next = item(text, at);
		if (next === undefined || next <= at) return at;
		at = next;
	}
};

const runEnd = (text: string, from: number, stop: RegExp): number => {
	const at = text.slice(from).search(stop);
	return at === -1 ? Math.max(from, text.length) : from + at;
};

const spaceEnd = (text: string, from: number): number => runEnd(text, from, NOT_SPACE);

const closedBy = (text: string, close: string, from: number): number | undefined => {
	const at = text.indexOf(close, from);
	return at === -1 ? undefined : at + close.length;
};

const markClosedAt = (text: string, mark: string, at: number): number | undefined => {
	if (at === -1 || !text.startsWith(mark, at)) return undefined;
	const after = spaceEnd(text, at + mark.length);
	return text.charAt(after) === '>' ? after + 1 : undefined;
};

const markThenClose = (
	text: string,
	mark: string,
	from: number
): Readonly<{ at: number; end: number }> | undefined => {
	const at = skipped(text, text.indexOf(mark, from), (_, at) =>
		at === -1 || markClosedAt(text, mark, at) !== undefined
			? undefined
			: text.indexOf(mark, at + 1)
	);
	const end = markClosedAt(text, mark, at);
	return end === undefined ? undefined : { at, end };
};

const subsetEnd = (text: string, from: number): number | undefined =>
	markThenClose(text, ']', from)?.end;

const doctypeEnd = (text: string, from: number): number | undefined => {
	const close = text.indexOf('>', from);
	if (close === -1) return undefined;
	const open = text.slice(from, close).indexOf('[');
	return open === -1 ? close + 1 : subsetEnd(text, from + open + 1);
};

const commentOrInstructionEnd = (text: string, at: number): number | undefined => {
	if (text.startsWith('<!--', at)) return closedBy(text, '-->', at + 4);
	if (text.startsWith('<?', at)) return closedBy(text, '?>', at + 2);
	return undefined;
};

const miscEnd = (text: string, at: number): number | undefined =>
	SPACE.test(text.charAt(at)) ? spaceEnd(text, at) : commentOrInstructionEnd(text, at);

const prologItemEnd = (text: string, at: number): number | undefined =>
	text.startsWith('<!DOCTYPE', at) ? doctypeEnd(text, at + 9) : miscEnd(text, at);

const prologEnd = (text: string): number => skipped(text, 0, prologItemEnd);

const readRun = <T extends Readonly<{ end: number }>>(
	text: string,
	from: number,
	item: (text: string, at: number) => T | undefined,
	most: number
): Readonly<{ items: readonly T[]; end: number }> => {
	const items: T[] = [];
	const end = skipped(text, from, (_, at) => {
		if (items.length >= most) return undefined;
		const next = item(text, at);
		// eslint-disable-next-line functional/immutable-data -- built here, and only read once returned
		if (next !== undefined && next.end > at) items.push(next);
		return next?.end;
	});
	return { items, end };
};

const MOST_ATTRIBUTES = 1_000_000;

const NOT_NAME = /[\s"'<>/=]/;
const ASCII_LETTER = /[A-Za-z]/;
const NAME_START =
	/[:A-Z_a-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02ff\u0370-\u037d\u037f-\u1fff\u200c-\u200d\u2070-\u218f\u2c00-\u2fef\u3001-\ud7ff\ud800-\udb7f\uf900-\ufdcf\ufdf0-\ufffd]/;
const NOT_BARE = /[\s"'=<>`]/;

interface Attribute {
	readonly start: number;
	readonly end: number;
	readonly nameEnd: number;
	readonly valueStart: number;
	readonly valueEnd: number;
}

const spacedAttributeAt = (text: string, at: number): Attribute | undefined => {
	const start = spaceEnd(text, at);
	const nameEnd = runEnd(text, start, NOT_NAME);
	if (start === at || nameEnd === start) return undefined;
	const equals = spaceEnd(text, nameEnd);
	if (text.charAt(equals) !== '=') {
		return { start, end: nameEnd, nameEnd, valueStart: nameEnd, valueEnd: nameEnd };
	}
	const from = spaceEnd(text, equals + 1);
	const quote = text.charAt(from);
	if (quote === '"' || quote === "'") {
		const close = text.indexOf(quote, from + 1);
		return close === -1
			? undefined
			: { start, end: close + 1, nameEnd, valueStart: from + 1, valueEnd: close };
	}
	const end = runEnd(text, from, NOT_BARE);
	return end === from ? undefined : { start, end, nameEnd, valueStart: from, valueEnd: end };
};

const tagClose = (
	text: string,
	attributesEnd: number
): Readonly<{ end: number; selfClosing: boolean }> | undefined => {
	const close = spaceEnd(text, attributesEnd);
	if (text.startsWith('/>', close)) return { end: close + 2, selfClosing: true };
	return text.charAt(close) === '>' ? { end: close + 1, selfClosing: false } : undefined;
};

interface StartTag {
	readonly text: string;
	readonly start: number;
	readonly end: number;
	readonly attributesEnd: number;
	readonly name: string;
	readonly prefix: string | undefined;
	readonly attributeList: readonly Attribute[];
	readonly selfClosing: boolean;
}

const startTagAt = (
	text: string,
	start: number,
	localName: string,
	most: number
): StartTag | undefined => {
	if (text.charAt(start) !== '<') return undefined;
	const nameEnd = runEnd(text, start + 1, NOT_NAME);
	const name = text.slice(start + 1, nameEnd);
	const colon = name.indexOf(':');
	if (colon === 0 || name.slice(colon + 1) !== localName) return undefined;
	const { items, end: attributesEnd } = readRun(text, nameEnd, spacedAttributeAt, most);
	const close = tagClose(text, attributesEnd);
	if (close === undefined) return undefined;
	return {
		text,
		start,
		end: close.end,
		attributesEnd,
		name,
		prefix: colon === -1 ? undefined : name.slice(0, colon),
		attributeList: items,
		selfClosing: close.selfClosing,
	};
};

const nameOf = (tag: StartTag, attribute: Attribute): string =>
	tag.text.slice(attribute.start, attribute.nameEnd);
const valueOf = (tag: StartTag, attribute: Attribute): string =>
	tag.text.slice(attribute.valueStart, attribute.valueEnd);

const isNamed = (tag: StartTag, attribute: Attribute, name: string): boolean =>
	attribute.nameEnd - attribute.start === name.length &&
	tag.text.startsWith(name, attribute.start);

const lastNamed = (tag: StartTag, name: string): Attribute | undefined =>
	tag.attributeList.filter((attribute) => isNamed(tag, attribute, name)).at(-1);

const valueNamed = (tag: StartTag, name: string): string | undefined => {
	const attribute = lastNamed(tag, name);
	return attribute === undefined ? undefined : valueOf(tag, attribute);
};

const attributesText = (tag: StartTag, dropped: ReadonlySet<string>): string =>
	tag.attributeList
		.filter((attribute) => !dropped.has(nameOf(tag, attribute)))
		.map((attribute) => ` ${tag.text.slice(attribute.start, attribute.end)}`)
		.join('');

const endsInBareSlash = (tag: StartTag): boolean =>
	!tag.selfClosing && tag.text.charAt(tag.end - 2) === '/';

const prefixBindings = (root: StartTag): readonly (readonly [string, string])[] => [
	...new Map(
		root.attributeList
			.filter((attribute) => root.text.startsWith('xmlns:', attribute.start))
			.map((attribute) => [
				root.text.slice(attribute.start + 'xmlns:'.length, attribute.nameEnd),
				valueOf(root, attribute),
			])
	),
];

const drawingPrefixes = (root: StartTag): readonly string[] =>
	prefixBindings(root)
		.filter(([, namespace]) => namespace === DRAWING_NAMESPACE)
		.map(([prefix]) => prefix);

const appAttributes = (root: StartTag): number => {
	const [prefix] = drawingPrefixes(root);
	if (prefix === undefined) return 0;
	return lastNamed(root, `${prefix}:id`) === undefined ? 1 : 2;
};

const rootTagOf = (text: string): StartTag | undefined => {
	const root = startTagAt(text, prologEnd(text), 'svg', MOST_ATTRIBUTES + 2);
	if (root === undefined) return undefined;
	const count = root.attributeList.length;
	return count > MOST_ATTRIBUTES && count - appAttributes(root) > MOST_ATTRIBUTES
		? undefined
		: root;
};

const openedTag = (tag: StartTag): string => tag.text.slice(tag.start, tag.attributesEnd);

const closedTag = (head: string): string => `${head}${head.endsWith('/') ? ' ' : ''}>`;

const isSvgRoot = (root: StartTag): boolean =>
	valueNamed(root, root.prefix === undefined ? 'xmlns' : `xmlns:${root.prefix}`) ===
	SVG_NAMESPACE;

/**
 * Whether text is an SVG document, which is what every `.svg` in the folder is
 * taken to be: one this app wrote, or one another tool did, which the app shows
 * and may give an id to (`withDrawingId`).
 */
export const isDrawingText = (text: string): boolean => {
	const root = rootTagOf(text);
	return root !== undefined && isSvgRoot(root);
};

/**
 * Everything before the root's start tag, byte for byte: a BOM, the XML
 * declaration, processing instructions, comments, a doctype and the whitespace
 * between them; `''` where the root tag opens the file. The editor serializes
 * the tree it holds and puts this back in front of it (docs/ARCHITECTURE.md §7,
 * "The editor"), so a file from Inkscape keeps its comment and its doctype
 * through an edit, and a drawing opened and closed is the same bytes.
 * `undefined` for text that is not an SVG document, which has no root to
 * serialize.
 */
export const readDrawingProlog = (text: string): string | undefined => {
	const root = rootTagOf(text);
	return root === undefined || !isSvgRoot(root) ? undefined : text.slice(0, root.start);
};

/**
 * A drawing's id, or `undefined` for a file with none, or one this app cannot
 * use: the `id` under the first prefix the root binds to `DRAWING_NAMESPACE`,
 * as this file has always read it, so the id a file is known by never changes.
 */
export const readDrawingId = (text: string): string | undefined => {
	const root = rootTagOf(text);
	if (root === undefined || !isSvgRoot(root)) return undefined;
	const [prefix] = drawingPrefixes(root);
	const id = prefix === undefined ? undefined : valueNamed(root, `${prefix}:id`);
	return id !== undefined && ID.test(id) ? id : undefined;
};

/**
 * The prefix to bind the app's namespace to on a root that binds it to none:
 * `draw`, or `draw2`, `draw3`, …, the first that `bound`, the prefixes the
 * root binds already, does not hold. Of one more candidate than it holds, one
 * is free; looked for among them, not by a recursion, so however many are
 * bound it does not run out of stack. The editor's too (`drawingPrefixOf`),
 * so both choose the same one.
 */
export const freeDrawingPrefixAmong = (bound: ReadonlySet<string>): string => {
	const numbered = (n: number): string =>
		n === 1 ? PREFERRED_PREFIX : `${PREFERRED_PREFIX}${n}`;
	const candidates = Array.from({ length: bound.size + 1 }, (_, index) => numbered(index + 1));
	return candidates.find((candidate) => !bound.has(candidate)) ?? numbered(bound.size + 1);
};

const freePrefix = (root: StartTag): string =>
	freeDrawingPrefixAmong(new Set(prefixBindings(root).map(([prefix]) => prefix)));

/**
 * The same text with `id` as the drawing's id: set on a file that has none,
 * replaced on one that has another. The root tag is the only thing rewritten,
 * and the namespace is declared there where the file does not declare it yet.
 * A `RangeError` for an id this app would not write, or text that is not a
 * drawing: neither is something to put in a file.
 */
export const withDrawingId = (text: string, id: string): string => {
	if (!ID.test(id)) throw new RangeError(`a drawing's id is a UUID or the like, not ${id}`);
	const root = rootTagOf(text);
	if (root === undefined || !isSvgRoot(root)) throw new RangeError('not an SVG document');
	const prefixes = drawingPrefixes(root);
	const prefix = prefixes[0] ?? freePrefix(root);
	const declaration = prefixes.length === 0 ? `xmlns:${prefix}="${DRAWING_NAMESPACE}" ` : '';
	const read = lastNamed(root, `${prefix}:id`);
	if (declaration === '' && read !== undefined && valueOf(root, read) === id) return text;
	const others = new Set(prefixes.slice(1).map((other) => `${other}:id`));
	const existing =
		read ??
		root.attributeList
			.filter(
				(attribute) =>
					text.startsWith(':id', attribute.nameEnd - 3) &&
					others.has(nameOf(root, attribute))
			)
			.at(-1);
	return existing === undefined
		? `${text.slice(0, root.start)}${openedTag(root)} ${declaration}${prefix}:id="${id}"${root.selfClosing ? '/>' : '>'}${text.slice(root.end)}`
		: `${text.slice(0, existing.start)}${declaration}${prefix}:id="${id}"${text.slice(existing.end)}`;
};

export interface DrawingSize {
	readonly width: number;
	readonly height: number;
}

const positive = (value: number): boolean => Number.isFinite(value) && value > 0;

const USER_UNITS = /^([+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?:\s*px)?$/i;

const userUnits = (value: string | undefined): number | undefined => {
	const match = USER_UNITS.exec((value ?? '').trim());
	return match?.[1] === undefined ? undefined : Number(match[1]);
};

/**
 * The size of the drawing's canvas in user units: what `viewBox` says, or
 * failing that `width` and `height` where they are plain numbers. `undefined`
 * for a file that says neither, or says it in units only a renderer can
 * resolve; the app then shows it at a size of its own.
 */
export const readDrawingSize = (text: string): DrawingSize | undefined => {
	const root = rootTagOf(text);
	if (root === undefined || !isSvgRoot(root)) return undefined;
	const box = (valueNamed(root, 'viewBox') ?? '')
		.trim()
		.split(/[\s,]+/)
		.map(Number);
	const [, , boxWidth, boxHeight] = box;
	if (box.length === 4 && boxWidth !== undefined && boxHeight !== undefined) {
		return positive(boxWidth) && positive(boxHeight)
			? { width: boxWidth, height: boxHeight }
			: undefined;
	}
	const width = userUnits(valueNamed(root, 'width'));
	const height = userUnits(valueNamed(root, 'height'));
	return width !== undefined && height !== undefined && positive(width) && positive(height)
		? { width, height }
		: undefined;
};

const VIEWPORT: ReadonlySet<string> = new Set(['viewBox', 'width', 'height']);

/**
 * The same text with its root's `viewBox` set to `box`, and its `width` and
 * `height` to `size`, in place of any it has, its other attributes and every
 * byte outside the root tag as they were: how a render asks for the size it
 * wants (the web app's export). `undefined` for text that is not an SVG document.
 */
export const withDrawingViewport = (
	text: string,
	box: Readonly<{ x: number; y: number; width: number; height: number }>,
	size: DrawingSize
): string | undefined => {
	const root = rootTagOf(text);
	if (root === undefined || !isSvgRoot(root)) return undefined;
	const kept = attributesText(root, VIEWPORT);
	const viewport = `viewBox="${box.x} ${box.y} ${box.width} ${box.height}" width="${size.width}" height="${size.height}"`;
	return `${text.slice(0, root.start)}<${root.name}${kept} ${viewport}${root.selfClosing ? '/' : ''}>${text.slice(root.end)}`;
};

/**
 * The five references XML predefines, and numeric ones, as the characters
 * they name. One to half of a surrogate pair names none, and is left out:
 * decoded, two would make one character of what XML reads as neither.
 */
export const decodeReferences = (text: string): string =>
	text.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (whole, name: string) => {
		const lower = name.toLowerCase();
		if (lower === 'lt') return '<';
		if (lower === 'gt') return '>';
		if (lower === 'amp') return '&';
		if (lower === 'quot') return '"';
		if (lower === 'apos') return "'";
		const code = lower.startsWith('#x')
			? Number.parseInt(lower.slice(2), 16)
			: Number(lower.slice(1));
		if (code >= 0xd800 && code <= 0xdfff) return '';
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	});

const namespaceOf = (tag: StartTag, root: StartTag): string => {
	const binding = tag.prefix === undefined ? 'xmlns' : `xmlns:${tag.prefix}`;
	return valueNamed(tag, binding) ?? valueNamed(root, binding) ?? '';
};

const svgIsDefault = (root: StartTag): boolean => valueNamed(root, 'xmlns') === SVG_NAMESPACE;

const titleName = (root: StartTag): string =>
	root.prefix === undefined || svgIsDefault(root) ? 'title' : `${root.prefix}:title`;

interface TitleElement {
	readonly tag: StartTag;
	readonly svg: boolean;
	readonly end: number;
	readonly close: number;
}

const RAW_TEXT: ReadonlySet<string> = new Set([
	'iframe',
	'noembed',
	'noframes',
	'noscript',
	'plaintext',
	'script',
	'style',
	'textarea',
	'title',
	'xmp',
]);

const htmlName = (name: string): string =>
	name.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

const endsAt = (text: string, name: string, from: number, until: number): boolean => {
	const own = htmlName(name);
	const tagEnd = (nameEnd: number): number | undefined => {
		const attributesEnd = skipped(
			text,
			nameEnd,
			(_, next) => spacedAttributeAt(text, next)?.end
		);
		return tagClose(text, attributesEnd)?.end;
	};
	const startTagEnd = (at: number): number | undefined => {
		if (!NAME_START.test(text.charAt(at + 1))) return at + 1;
		const nameEnd = runEnd(text, at + 1, NOT_NAME);
		const tagName = htmlName(text.slice(at + 1, nameEnd));
		return tagName === own || RAW_TEXT.has(tagName) ? undefined : tagEnd(nameEnd);
	};
	const sectionEnd = (at: number): number | undefined => {
		const end = commentOrInstructionEnd(text, at);
		if (end === undefined) return undefined;
		const endsEarlier = text.startsWith('<!--', at)
			? text.startsWith('>', at + 4) ||
				text.startsWith('->', at + 4) ||
				text.slice(at + 4, end).includes('--!>')
			: text.slice(at + 2, end - 1).includes('>');
		return endsEarlier ? undefined : end;
	};
	const past = (at: number): number | undefined => {
		const ownEnd =
			htmlName(text.slice(at, at + name.length + 2)) === `</${own}` &&
			NOT_NAME.test(text.charAt(at + name.length + 2));
		if (ownEnd) return undefined;
		if (text.startsWith('<![CDATA[', at)) return closedBy(text, ']]>', at + 9);
		if (text.startsWith('<!--', at) || text.startsWith('<?', at)) return sectionEnd(at);
		if (text.startsWith('<!', at)) return undefined;
		if (!text.startsWith('</', at)) return startTagEnd(at);
		return ASCII_LETTER.test(text.charAt(at + 2))
			? tagEnd(runEnd(text, at + 2, NOT_NAME))
			: undefined;
	};
	const reached = skipped(text, text.indexOf('<', from), (_, at) => {
		if (at === -1 || at >= until) return undefined;
		const after = past(at);
		return after === undefined || after > until ? undefined : text.indexOf('<', after);
	});
	return reached === until;
};

const firstTitle = (text: string, root: StartTag): TitleElement | undefined => {
	const tag = startTagAt(text, skipped(text, root.end, miscEnd), 'title', MOST_ATTRIBUTES + 1);
	if (tag === undefined || endsInBareSlash(tag)) return undefined;
	const declarations = tag.attributeList.filter((attribute) =>
		isNamed(tag, attribute, 'xmlns')
	).length;
	if (tag.attributeList.length - declarations > MOST_ATTRIBUTES) return undefined;
	const namespace = namespaceOf(tag, root);
	const svg = namespace === SVG_NAMESPACE;
	if (!svg && (tag.prefix !== undefined || namespace !== '')) return undefined;
	if (tag.selfClosing) return { tag, svg, end: tag.end, close: tag.end };
	const end = markThenClose(text, `</${tag.name}`, tag.end);
	if (end === undefined || !endsAt(text, tag.name, tag.end, end.at)) return undefined;
	if (NOT_XML_SPACE.test(text.slice(end.at + tag.name.length + 2, end.end - 1))) return undefined;
	return { tag, svg, end: end.at, close: end.end };
};

/**
 * The drawing's title: the text of the first `<title>` element directly after
 * the root tag (`firstTitle`). `undefined` where there is none, or it is
 * empty; the app then names the drawing by its file (`titleFromFilename`).
 */
export const readDrawingTitle = (text: string): string | undefined => {
	const root = rootTagOf(text);
	if (root === undefined || !isSvgRoot(root) || root.selfClosing) return undefined;
	const found = firstTitle(text, root);
	const title =
		found === undefined
			? ''
			: cleanDrawingTitle(decodeReferences(text.slice(found.tag.end, found.end)));
	return title === '' ? undefined : title;
};

// eslint-disable-next-line no-control-regex -- these control characters are what the pattern finds
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|\p{Surrogate}/gu;

/**
 * A title as it is written: without what XML has no place for, and trimmed.
 * What the store keeps for a drawing's title too, so the row and the file
 * agree, and a title of nothing else is a blank one.
 */
export const cleanDrawingTitle = (title: string): string => title.replace(NOT_XML, '').trim();

const DEFAULT_NAMESPACE: ReadonlySet<string> = new Set(['xmlns']);

const escapeText = (text: string): string =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The same text with `title` as the drawing's title: the first `<title>` after
 * the root tag given it, or one put there where the file has none. An empty
 * title takes the element away, and the drawing goes by its file's name again.
 * A `RangeError` for text that is not a drawing.
 */
export const withDrawingTitle = (text: string, title: string): string => {
	const root = rootTagOf(text);
	if (root === undefined || !isSvgRoot(root)) throw new RangeError('not an SVG document');
	const trimmed = cleanDrawingTitle(title);
	const name = titleName(root);
	const element = `<${name}>${escapeText(trimmed)}</${name}>`;
	const before = text.slice(0, root.start);
	const tag = text.slice(root.start, root.end);
	if (root.selfClosing) {
		if (trimmed === '') return text;
		return `${before}${closedTag(openedTag(root))}${element}</${root.name}>${text.slice(root.end)}`;
	}
	const found = firstTitle(text, root);
	if (found === undefined) {
		return trimmed === '' ? text : `${before}${tag}\n  ${element}${text.slice(root.end)}`;
	}
	const lead = text.slice(root.end, found.tag.start);
	const after = text.slice(found.close);
	if (trimmed === '') return `${before}${tag}${lead.trimEnd()}${after}`;
	const svgDefault = svgIsDefault(root);
	if (!found.svg || (found.tag.prefix !== undefined && svgDefault)) {
		const declared = svgDefault ? '' : ` xmlns="${SVG_NAMESPACE}"`;
		const kept = attributesText(found.tag, DEFAULT_NAMESPACE);
		return `${before}${tag}${lead}${closedTag(`<title${declared}${kept}`)}${escapeText(trimmed)}</title>${after}`;
	}
	const open = found.tag.selfClosing
		? closedTag(openedTag(found.tag))
		: text.slice(found.tag.start, found.tag.end);
	return `${before}${tag}${lead}${open}${escapeText(trimmed)}</${found.tag.name}>${after}`;
};

/** The size a new drawing is given where nothing says otherwise: a 16:10 canvas. */
export const DEFAULT_DRAWING_SIZE: DrawingSize = { width: 1600, height: 1000 };

const FIRST_LAYER_KIND: LayerKind = 'vector';

/**
 * A new, empty drawing: the root with its namespaces, id and canvas, a title
 * where one is given, and one empty vector layer, so the first stroke has a
 * layer to land on (docs/ARCHITECTURE.md §3, "The drawing file"). What the app
 * writes on "new drawing", and the shape every drawing it saves keeps.
 */
export const emptyDrawing = ({
	id,
	title,
	size = DEFAULT_DRAWING_SIZE,
}: {
	id: string;
	title?: string;
	size?: DrawingSize;
}): string => {
	if (!ID.test(id)) throw new RangeError(`a drawing's id is a UUID or the like, not ${id}`);
	if (!positive(size.width) || !positive(size.height)) {
		throw new RangeError('a drawing is wider and taller than nothing');
	}
	const cleaned = title === undefined ? '' : cleanDrawingTitle(title);
	const titled = cleaned === '' ? '' : `\n  <title>${escapeText(cleaned)}</title>`;
	const layer = `\n  <g id="${layerId(1)}" ${PREFERRED_PREFIX}:${LAYER_ATTRIBUTES.kind}="${FIRST_LAYER_KIND}"/>`;
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		`<svg xmlns="${SVG_NAMESPACE}" xmlns:${PREFERRED_PREFIX}="${DRAWING_NAMESPACE}" ${PREFERRED_PREFIX}:id="${id}" viewBox="0 0 ${size.width} ${size.height}" width="${size.width}" height="${size.height}">${titled}${layer}`,
		'</svg>',
		'',
	].join('\n');
};

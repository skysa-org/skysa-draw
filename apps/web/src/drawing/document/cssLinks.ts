import { cell } from '@skysa/storage';

import { idsNamedBy } from './fragments.js';

/** What some CSS, or an `href`, links: whether anything outside the drawing, and the ids inside it. */
export type Links = Readonly<{ outside: boolean; ids: readonly string[] }>;

/** Nothing linked. */
export const NO_LINKS: Links = { outside: false, ids: [] };

const INSIDE = /^\s*(?:data:|#|$)/i;

/** What one link, as an `href` or a `url()` gives it, leads to. */
export const linksOf = (link: string): Links => {
	if (!INSIDE.test(link)) return { outside: true, ids: [] };
	const at = link.trimStart();
	return at.startsWith('#')
		? { outside: false, ids: idsNamedBy(at.slice(1).trimEnd()) }
		: NO_LINKS;
};

const ESCAPE = /\\(?:([0-9a-f]{1,6})\s?|([^]))/gi;
const LAST_CODE_POINT = 0x10ffff;

const unescaped = (css: string): string =>
	css.includes('\\')
		? css.replace(ESCAPE, (_, hex: string | undefined, character: string | undefined) => {
				if (hex === undefined) return character === '\n' ? '' : (character ?? '');
				const code = Number.parseInt(hex, 16);
				return code > LAST_CODE_POINT ? '\ufffd' : String.fromCodePoint(code);
			})
		: css;

const codeOf = (character: string): number => character.charCodeAt(0);
const BACKSLASH = codeOf('\\');
const CLOSE_PAREN = codeOf(')');
const HYPHEN = codeOf('-');
const UNDERSCORE = codeOf('_');

const isSpace = (code: number): boolean =>
	code === 0x20 || code === 0x9 || code === 0xa || code === 0xc || code === 0xd;
const isNewline = (code: number): boolean => code === 0xa || code === 0xc || code === 0xd;
const isNamed = (code: number): boolean =>
	(code >= 0x61 && code <= 0x7a) ||
	(code >= 0x41 && code <= 0x5a) ||
	(code >= 0x30 && code <= 0x39) ||
	code === HYPHEN ||
	code === UNDERSCORE ||
	code >= 0x80;

const isHex = (code: number): boolean =>
	(code >= 0x30 && code <= 0x39) ||
	(code >= 0x61 && code <= 0x66) ||
	(code >= 0x41 && code <= 0x46);

const LONGEST_HEX = 6;

const pastEscape = (css: string, from: number): number => {
	const hex = css.slice(from + 1, from + 1 + LONGEST_HEX);
	const digits = [...hex].findIndex((character) => !isHex(codeOf(character)));
	const end = from + 1 + (digits === -1 ? hex.length : digits);
	if (end === from + 1) return from + 2;
	return isSpace(css.charCodeAt(end)) ? end + 1 : end;
};

const pass = (from: number, next: (at: number) => number | undefined): number => {
	/* eslint-disable functional/no-loop-statements, functional/no-let -- one pass forward over CSS of tens of megabytes: a pattern over it runs out of stack or goes back over it, and so does recursion */
	let at = from;
	for (;;) {
		const following = next(at);
		if (following === undefined) return at;
		at = following;
	}
	/* eslint-enable functional/no-loop-statements, functional/no-let */
};

const pastWhile = (css: string, from: number, goesOn: (code: number) => boolean): number =>
	pass(from, (at) => {
		if (at >= css.length) return undefined;
		const code = css.charCodeAt(at);
		if (code === BACKSLASH && at + 1 < css.length) return pastEscape(css, at);
		return goesOn(code) ? at + 1 : undefined;
	});

const pastSpace = (css: string, from: number): number =>
	pass(from, (at) => (isSpace(css.charCodeAt(at)) ? at + 1 : undefined));

type Opened = '{' | '[' | '(' | 'url' | 'image-set';

const CLOSED_BY: Readonly<Record<Opened, string>> = {
	'{': '}',
	'[': ']',
	'(': ')',
	url: ')',
	'image-set': ')',
};

const FUNCTIONS: ReadonlyMap<string, Opened> = new Map([
	['url', 'url'],
	['src', 'url'],
	['image-set', 'image-set'],
	['-webkit-image-set', 'image-set'],
]);

const NAMES_NO_PICTURE =
	/^(?:type|(?:-webkit-|-moz-|-o-)?(?:repeating-)?(?:linear|radial|conic)-gradient)$/;

type Rule = 'import' | 'namespace' | 'font-face';

const isRule = (name: string): name is Rule =>
	name === 'import' || name === 'namespace' || name === 'font-face';

const isOpening = (character: string): character is '{' | '[' | '(' =>
	character === '{' || character === '[' || character === '(';

const isQuote = (character: string): boolean => character === '"' || character === "'";

/**
 * What the links in some CSS lead to, read in one pass over its tokens
 * (https://www.w3.org/TR/css-syntax-3/#tokenization): a `url()`, quoted or
 * not, and a string in an `image-set()`, whatever is escaped in them, and
 * nothing in a comment or in another string. What another function gives an
 * `image-set()`, a variable's value or a custom function's, cannot be told, so
 * it is taken for a link outside. An `@namespace` links nothing.
 * What an `@import` and an `@font-face` link counts only where `loaded` says
 * to count what is never drawn.
 */
export const linksInCss = (css: string, loaded: 'count' | 'leave'): Links => {
	const outside = cell(false);
	const ids: string[] = [];
	const open: Opened[] = [];
	const rule = cell<Readonly<{ name: Rule; level: number }> | undefined>(undefined);
	const startsRule = cell(true);

	const counted = (): boolean =>
		rule.current === undefined || (rule.current.name !== 'namespace' && loaded === 'count');

	const take = (from: number, to: number): void => {
		if (!counted()) return;
		const links = linksOf(unescaped(css.slice(from, to)));
		outside.current ||= links.outside;
		// eslint-disable-next-line functional/immutable-data -- built by the scan, and only read once it is done
		ids.push(...links.ids);
	};

	const enter = (what: Opened): void => {
		// eslint-disable-next-line functional/immutable-data -- the scan's own stack; a copy for each block would be quadratic
		open.push(what);
	};

	const leave = (character: string): void => {
		const last = open.at(-1);
		if (last === undefined || CLOSED_BY[last] !== character) return;
		// eslint-disable-next-line functional/immutable-data -- the scan's own stack; a copy for each block would be quadratic
		open.pop();
		const level = rule.current?.level ?? 0;
		if (open.length < level || (open.length === level && character === '}')) {
			rule.current = undefined;
		}
	};

	const pastString = (at: number): number => {
		const quote = css.charCodeAt(at);
		const end = pastWhile(css, at + 1, (code) => code !== quote && !isNewline(code));
		const within = open.at(-1);
		if (within === 'url' || within === 'image-set' || rule.current?.name === 'import') {
			take(at + 1, end);
		}
		return end + 1;
	};

	const pastFunction = (name: string, from: number): number => {
		const inside = pastSpace(css, from);
		if (name === 'url' && !isQuote(css.charAt(inside))) {
			const close = pastWhile(css, inside, (code) => code !== CLOSE_PAREN);
			take(inside, close);
			return close + 1;
		}
		const known = FUNCTIONS.has(name) || NAMES_NO_PICTURE.test(name);
		if (open.at(-1) === 'image-set' && !known && counted()) {
			outside.current = true;
		}
		enter(FUNCTIONS.get(name) ?? '(');
		return inside;
	};

	const pastName = (from: number, end: number, first: boolean): number => {
		const name = unescaped(css.slice(from, end)).toLowerCase();
		if (css.charAt(from - 1) !== '@') {
			return css.charAt(end) === '(' ? pastFunction(name, end + 1) : end;
		}
		if (first && rule.current === undefined && isRule(name)) {
			rule.current = { name, level: open.length };
		}
		return end;
	};

	const pastMark = (character: string, at: number): number => {
		startsRule.current = character === '{' || character === '}' || character === ';';
		if (isOpening(character)) enter(character);
		else leave(character);
		if (character === ';' && rule.current?.level === open.length) rule.current = undefined;
		return at + 1;
	};

	const pastComment = (at: number): number => {
		const close = css.indexOf('*/', at + 2);
		return close === -1 ? css.length : close + 2;
	};

	const step = (at: number): number | undefined => {
		if (at >= css.length || outside.current) return undefined;
		const character = css.charAt(at);
		if (isSpace(css.charCodeAt(at))) return at + 1;
		if (css.startsWith('/*', at)) return pastComment(at);
		const first = startsRule.current;
		startsRule.current = false;
		if (isQuote(character)) return pastString(at);
		const from = character === '@' ? at + 1 : at;
		const end = pastWhile(css, from, isNamed);
		return end > from ? pastName(from, end, first) : pastMark(character, at);
	};

	pass(0, step);
	return { outside: outside.current, ids };
};

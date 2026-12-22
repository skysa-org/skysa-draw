import { isSvgElement } from './dom.js';
import { XLINK_NAMESPACE } from './namespaces.js';

const ESCAPE = /\\(?:([0-9a-f]{1,6})\s?|([^]))/gi;
const LAST_CODE_POINT = 0x10ffff;

const unescaped = (css: string): string =>
	css.includes('\\')
		? css.replace(ESCAPE, (_, hex: string | undefined, character: string | undefined) => {
				if (hex === undefined) return character ?? '';
				const code = Number.parseInt(hex, 16);
				return code > LAST_CODE_POINT ? '\ufffd' : String.fromCodePoint(code);
			})
		: css;

const URL_FUNCTION = /(?:url|src)\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)?/gi;
const NAMESPACE_RULE = /@namespace[^;]*;/gi;
const IMPORT_RULE =
	/@import\s*(?:url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)|"[^"]*"|'[^']*')[^;]*(?:;|$)/gi;
const IMPORTED_BY_NAME = /@import\s*["']/i;
const FONT_FACE_RULE = /@font-face\s*\{(?:"[^"]*"|'[^']*'|[^}"'])*\}/gi;
const OWN_STRING = /type\(\s*(?:"[^"]*"|'[^']*')\s*\)|"\s*data:[^"]*"|'\s*data:[^']*'/gi;
const IMAGE_SET_BY_NAME = /image-set\([^;{}]*["']/i;

const INSIDE = /^\s*(?:data:|#|$)/i;

type Found = Readonly<{ outside: boolean; ids: readonly string[] }>;

const NOTHING: Found = { outside: false, ids: [] };

const idOf = (link: string): readonly string[] => {
	const at = link.trim();
	return at.startsWith('#') && at.length > 1 ? [at.slice(1)] : [];
};

const inCss = (text: string): Found => {
	if (!/[(\\@]/.test(text)) return NOTHING;
	const css = unescaped(text).replace(NAMESPACE_RULE, '');
	const urls = [...css.matchAll(URL_FUNCTION)].map(
		([, double, single, bare]) => double ?? single ?? bare ?? ''
	);
	const rest = css.replace(URL_FUNCTION, '').replace(OWN_STRING, '');
	return {
		outside:
			urls.some((url) => !INSIDE.test(url)) ||
			IMAGE_SET_BY_NAME.test(rest) ||
			IMPORTED_BY_NAME.test(rest),
		ids: urls.flatMap(idOf),
	};
};

const inAttribute = (element: Element, attribute: Attr): Found => {
	const link =
		attribute.localName === 'href' &&
		(attribute.namespaceURI === null || attribute.namespaceURI === XLINK_NAMESPACE);
	if (link) {
		if (isSvgElement(element, 'a')) return NOTHING;
		return { outside: !INSIDE.test(attribute.value), ids: idOf(attribute.value) };
	}
	return attribute.namespaceURI === null ? inCss(attribute.value) : NOTHING;
};

const joined = (found: readonly Found[]): Found => ({
	outside: found.some(({ outside }) => outside),
	ids: found.flatMap(({ ids }) => ids),
});

const inElement = (element: Element): Found =>
	joined([
		...[...element.attributes].map((attribute) => inAttribute(element, attribute)),
		...(isSvgElement(element, 'style') ? [inCss(element.textContent)] : []),
	]);

const inTree = (element: Element): Found =>
	joined([element, ...element.querySelectorAll('*')].map(inElement));

const inStylesheet = (style: Element): Found =>
	inCss(unescaped(style.textContent).replace(IMPORT_RULE, '').replace(FONT_FACE_RULE, ''));

/**
 * Whether drawing `layers` as pixels would lose something they link outside
 * the drawing, which a drawing rendered as a picture never loads
 * (docs/decisions/0012-linked-content.md): in the layers, in what they refer
 * to under `root`, or in a stylesheet, which may reach them. A `data:` URL
 * and a `#fragment` are the drawing's own. A stylesheet's `@import` and
 * `@font-face` stay in the drawing and are never loaded, so they count only
 * inside a layer; where an `<a>` leads is not part of what is drawn.
 */
export const linksOutside = (root: Element, layers: readonly Element[]): boolean => {
	const byId = new Map(
		[...root.querySelectorAll('[id]')].map((element) => [
			element.getAttribute('id') ?? '',
			element,
		])
	);
	const reaches = (found: Found, seen: ReadonlySet<string>): boolean => {
		if (found.outside) return true;
		const fresh = [...new Set(found.ids)].filter((id) => !seen.has(id));
		if (fresh.length === 0) return false;
		const next = fresh.flatMap((id) => {
			const element = byId.get(id);
			return element === undefined ? [] : [inTree(element)];
		});
		return reaches(joined(next), new Set([...seen, ...fresh]));
	};
	return reaches(
		joined([
			inElement(root),
			...layers.map(inTree),
			...[...root.querySelectorAll('style')].map(inStylesheet),
		]),
		new Set()
	);
};

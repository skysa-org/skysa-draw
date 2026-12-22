import { type Links, linksInCss, linksOf, NO_LINKS } from './cssLinks.js';
import { isSvgElement } from './dom.js';
import { XLINK_NAMESPACE } from './namespaces.js';

const CSS_ATTRIBUTES: ReadonlySet<string> = new Set([
	'style',
	'fill',
	'stroke',
	'filter',
	'mask',
	'mask-image',
	'clip-path',
	'marker',
	'marker-start',
	'marker-mid',
	'marker-end',
	'cursor',
]);

const inAttribute = (element: Element, attribute: Attr): Links => {
	const { localName, namespaceURI, value } = attribute;
	if (localName === 'href' && (namespaceURI === null || namespaceURI === XLINK_NAMESPACE)) {
		return isSvgElement(element, 'a') ? NO_LINKS : linksOf(value);
	}
	return namespaceURI === null && CSS_ATTRIBUTES.has(localName)
		? linksInCss(value, 'count')
		: NO_LINKS;
};

const inElement = (element: Element): readonly Links[] => [
	...[...element.attributes].map((attribute) => inAttribute(element, attribute)),
	...(isSvgElement(element, 'style') ? [linksInCss(element.textContent, 'count')] : []),
];

const findOutside = (root: Element, layers: readonly Element[]): boolean => {
	const byId = new Map(
		[...root.querySelectorAll('[id]')]
			.reverse()
			.map((element) => [element.getAttribute('id') ?? '', element])
	);
	const waiting = new Set<Element>(layers);
	const reach = (links: Links): void => {
		links.ids.forEach((id) => {
			const element = byId.get(id);
			if (element !== undefined) waiting.add(element);
		});
	};
	const sheets = [...root.querySelectorAll('style')].map((style) =>
		linksInCss(style.textContent, 'leave')
	);
	if (sheets.some(({ outside }) => outside)) return true;
	sheets.forEach(reach);
	// eslint-disable-next-line functional/no-loop-statements -- a set read while it grows, each element once: recursion runs out of stack over a chain of thousands
	for (const element of waiting) {
		const found = inElement(element);
		if (found.some(({ outside }) => outside)) return true;
		found.forEach(reach);
		[...element.children].forEach((child) => waiting.add(child));
	}
	return false;
};

/**
 * Whether drawing `layers` as pixels would lose something they link outside
 * the drawing, which a drawing rendered as a picture never loads
 * (docs/decisions/0012-linked-content.md): in the layers, in what they refer
 * to under `root`, or in a stylesheet, which may reach them. A `data:` URL
 * and a `#fragment` are the drawing's own. A stylesheet's `@import` and
 * `@font-face` stay in the drawing and are never loaded, so they count only
 * inside a layer; where an `<a>` leads is not part of what is drawn, and the
 * root's own attributes stay with it. True where it cannot be told.
 */
export const linksOutside = (root: Element, layers: readonly Element[]): boolean => {
	try {
		return findOutside(root, layers);
	} catch {
		return true;
	}
};

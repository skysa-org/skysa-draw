import { cell } from '@skysa/storage';

import { type Links, linksInCss, linksOf, NO_LINKS } from './cssLinks.js';
import { isSvgElement } from './dom.js';
import { XLINK_NAMESPACE } from './namespaces.js';
import { reached } from './reached.js';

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
	const outside = cell(false);
	const follow = (found: readonly Links[]): readonly Element[] => {
		outside.current ||= found.some((links) => links.outside);
		return found.flatMap(({ ids }) => ids.flatMap((id) => byId.get(id) ?? []));
	};
	const styled = follow(
		[...root.querySelectorAll('style')].map((style) => linksInCss(style.textContent, 'leave'))
	);
	reached([...layers, ...styled], (element) =>
		outside.current ? [] : [...follow(inElement(element)), ...element.children]
	);
	return outside.current;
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

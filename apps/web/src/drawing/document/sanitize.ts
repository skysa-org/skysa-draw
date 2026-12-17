import { SVG_NAMESPACE } from '@skysa/draw-core';
import DOMPurify, { type Config } from 'dompurify';

import {
	MATHML_NAMESPACE,
	XHTML_NAMESPACE,
	XLINK_NAMESPACE,
	XML_NAMESPACE,
	XMLNS_NAMESPACE,
} from './namespaces.js';

export {
	MATHML_NAMESPACE,
	XHTML_NAMESPACE,
	XLINK_NAMESPACE,
	XMLNS_NAMESPACE,
} from './namespaces.js';

const PARSE_ERROR_NAMESPACES = [
	'http://www.mozilla.org/newlayout/xml/parsererror.xml',
	XHTML_NAMESPACE,
];

/**
 * The text as an XML document, or `undefined` where it is not well-formed or
 * its root is not an `svg` element in the SVG namespace: such a file is shown
 * as an image and never rewritten (§3).
 */
export const parseDrawing = (text: string): XMLDocument | undefined => {
	const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
	const failed = PARSE_ERROR_NAMESPACES.some(
		(namespace) => parsed.getElementsByTagNameNS(namespace, 'parsererror').length > 0
	);
	const root = parsed.documentElement;
	if (failed || root.namespaceURI !== SVG_NAMESPACE || root.localName !== 'svg') return undefined;
	return parsed;
};

const LIVE_NAMESPACES: ReadonlySet<string> = new Set([
	SVG_NAMESPACE,
	XHTML_NAMESPACE,
	MATHML_NAMESPACE,
]);

const READ_ATTRIBUTE_NAMESPACES: ReadonlySet<string> = new Set([
	...LIVE_NAMESPACES,
	XLINK_NAMESPACE,
	XML_NAMESPACE,
]);

const isLiveElement = (element: Element): boolean =>
	element.namespaceURI !== null && LIVE_NAMESPACES.has(element.namespaceURI);

const isForeignElement = (element: Element): boolean =>
	element.namespaceURI !== null && !isLiveElement(element);

const isInertAttribute = (attribute: Attr): boolean =>
	attribute.namespaceURI === XMLNS_NAMESPACE ||
	(attribute.namespaceURI !== null && !READ_ATTRIBUTE_NAMESPACES.has(attribute.namespaceURI));

const compactUrl = (value: string): string =>
	[...value]
		.filter((character) => character > ' ')
		.join('')
		.toLowerCase();

const isFragmentReference = (value: string): boolean => compactUrl(value).startsWith('#');

const isDataOtherThanImage = (value: string): boolean => {
	const url = compactUrl(value);
	return url.startsWith('data:') && !url.startsWith('data:image/');
};

const purifier = DOMPurify(window);

purifier.addHook('uponSanitizeElement', (node) => {
	if (!(node instanceof Element)) return;
	if (node.namespaceURI !== SVG_NAMESPACE || node.localName !== 'use') return;
	const references = [
		node.getAttributeNS(null, 'href'),
		node.getAttributeNS(XLINK_NAMESPACE, 'href'),
	].filter((value) => value !== null);
	if (!references.every(isFragmentReference)) node.remove();
});

purifier.addHook('uponSanitizeAttribute', (element, event) => {
	const named = [...element.attributes].filter(
		(attribute) => attribute.name.toLowerCase() === event.attrName
	);
	if (named.length > 0 && named.every(isInertAttribute)) {
		// eslint-disable-next-line functional/immutable-data -- DOMPurify's hooks answer by writing to the event it hands them
		event.forceKeepAttr = true;
		return;
	}
	const isLink = event.attrName === 'href' || event.attrName === 'xlink:href';
	// eslint-disable-next-line functional/immutable-data -- DOMPurify's hooks answer by writing to the event it hands them
	if (isLink && isDataOtherThanImage(event.attrValue)) event.keepAttr = false;
});

const CONFIG: Config & Readonly<{ IN_PLACE: true }> = {
	IN_PLACE: true,
	USE_PROFILES: { svg: true, svgFilters: true },
	ADD_TAGS: ['use'],
	ADD_DATA_URI_TAGS: ['feImage'],
};

const processingInstructionsIn = (element: Element): readonly ProcessingInstruction[] => {
	const walker = element.ownerDocument.createTreeWalker(
		element,
		NodeFilter.SHOW_PROCESSING_INSTRUCTION
	);
	const collect = (found: readonly ProcessingInstruction[]): readonly ProcessingInstruction[] => {
		const next = walker.nextNode();
		return next instanceof ProcessingInstruction ? collect([...found, next]) : found;
	};
	return collect([]);
};

const neutralizeForeign = (element: Element): void => {
	const inside = [...element.querySelectorAll('*')];
	inside.filter(isLiveElement).forEach((live) => live.remove());
	[element, ...element.querySelectorAll('*')].forEach((each) =>
		[...each.attributes]
			.filter(
				(attribute) =>
					attribute.namespaceURI === XLINK_NAMESPACE ||
					(attribute.namespaceURI === null &&
						attribute.localName.toLowerCase().startsWith('on'))
			)
			.forEach((attribute) => each.removeAttributeNode(attribute))
	);
	processingInstructionsIn(element).forEach((instruction) => instruction.remove());
};

const liftForeign = (root: Element): ReadonlyMap<Text, Element> => {
	const lifted = new Map<Text, Element>();
	[...root.querySelectorAll('*')].forEach((element) => {
		if (!isForeignElement(element) || !root.contains(element)) return;
		const standIn = root.ownerDocument.createTextNode('');
		element.replaceWith(standIn);
		neutralizeForeign(element);
		lifted.set(standIn, element);
	});
	return lifted;
};

/**
 * Takes out of the drawing, in place, everything that could run or reach
 * outside it: scripts, event handlers, `javascript:` and other active URLs,
 * `data:` links that are not pictures, `<foreignObject>`, a `<use>` of
 * something elsewhere, an animation of a link. Throws, and leaves the root
 * stripped bare, where DOMPurify will not work on the root in place (an
 * `svg:svg` with a prefix): such a drawing is shown as an image instead.
 */
export const sanitizeDrawing = (document: XMLDocument): void => {
	const root = document.documentElement;
	const lifted = liftForeign(root);
	purifier.sanitize(root, CONFIG);
	lifted.forEach((element, standIn) => {
		if (root.contains(standIn)) standIn.replaceWith(element);
	});
};

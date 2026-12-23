import { SVG_NAMESPACE } from '@skysa/draw-core';

import { XMLNS_NAMESPACE } from './namespaces.js';

const START_TAG_END = /^[\s/>]/;

const unprefixedRoot = (root: Element, serialized: string): string => {
	if (root.prefix !== null || root.getAttributeNS(XMLNS_NAMESPACE, 'xmlns') !== SVG_NAMESPACE) {
		return serialized;
	}
	const prefix = [...root.attributes]
		.filter(
			(attribute) =>
				attribute.namespaceURI === XMLNS_NAMESPACE &&
				attribute.prefix === 'xmlns' &&
				attribute.value === SVG_NAMESPACE
		)
		.map((attribute) => attribute.localName)
		.find((candidate) => {
			const start = `<${candidate}:${root.localName}`;
			return (
				serialized.startsWith(start) && START_TAG_END.test(serialized.slice(start.length))
			);
		});
	if (prefix === undefined) return serialized;
	const start = `<${prefix}:${root.localName}`;
	const end = `</${prefix}:${root.localName}>`;
	const body = serialized.slice(start.length);
	return body.endsWith(end)
		? `<${root.localName}${body.slice(0, -end.length)}</${root.localName}>`
		: `<${root.localName}${body}`;
};

export const serializeDrawing = (root: Element, prolog: string): string =>
	`${prolog}${unprefixedRoot(root, new XMLSerializer().serializeToString(root))}\n`;

import { DRAWING_NAMESPACE, layerNumber, SVG_NAMESPACE } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { compound, previousLayerSibling, wrapLooseLayer } from './commands.js';
import { canvasBoxOf } from './crop.js';
import { removeUnreferenced } from './definitions.js';
import {
	declaring,
	definitionById,
	markupSize,
	soleReference,
	spaceBefore,
	undeclare,
} from './dom.js';
import { type RenderedImage, renderLayers } from './layerPixels.js';
import {
	isLayerHidden,
	isLayerLocked,
	layerBlendOf,
	layerById,
	layerKindOf,
	layerOpacityOf,
	writeLayerBlend,
	writeLayerHidden,
	writeLayerKind,
	writeLayerOpacity,
} from './layers.js';
import type { Command, EditorDocument } from './model.js';
import { XLINK_NAMESPACE, XMLNS_NAMESPACE } from './namespaces.js';

/** What became of a merge or a rasterize, for the panel to tell the user. */
export type LayerJob = 'done' | 'unrenderable' | 'linked' | 'changed' | 'nothing';

type MergeProblem = 'bottom' | 'hidden' | 'locked';

export const mergeProblem = (root: Element, id: string): MergeProblem | undefined => {
	const upper = layerById(root, id);
	const below = upper === undefined ? undefined : previousLayerSibling(upper);
	if (upper === undefined || below === undefined) return 'bottom';
	if (isLayerHidden(upper) || isLayerHidden(below)) return 'hidden';
	if (isLayerLocked(upper) || isLayerLocked(below)) return 'locked';
	return undefined;
};

type Replaced = Readonly<{ before: Element; after: Element; declared: string | undefined }>;

const redeclare = (root: Element, prefix: string | undefined): void => {
	if (prefix !== undefined) {
		root.setAttributeNS(XMLNS_NAMESPACE, `xmlns:${prefix}`, DRAWING_NAMESPACE);
	}
};

const replaceLayer = (
	id: string,
	label: string,
	build: (root: SVGSVGElement, layer: SVGGraphicsElement) => Element
): Command => {
	const done = cell<Replaced | undefined>(undefined);
	return {
		label,
		apply: (root) => {
			const known = done.current;
			if (known !== undefined) {
				redeclare(root, known.declared);
				layerById(root, id)?.replaceWith(known.after.cloneNode(true));
				return;
			}
			const layer = layerById(root, id);
			if (layer === undefined) return;
			const before = layer.cloneNode(true) as Element;
			const made = cell<Element | undefined>(undefined);
			const declared = declaring(root, () => {
				made.current = build(root, layer);
			});
			const after = made.current;
			if (after === undefined) return;
			layer.replaceWith(after);
			done.current = { before, after: after.cloneNode(true) as Element, declared };
		},
		revert: (root) => {
			const known = done.current;
			if (known === undefined) return;
			layerById(root, id)?.replaceWith(known.before.cloneNode(true));
			undeclare(root, known.declared);
		},
		get bytes() {
			const known = done.current;
			return known === undefined ? 0 : markupSize(known.before) + markupSize(known.after);
		},
	};
};

type Merged = Readonly<{
	below: Element;
	upper: Element;
	space: Text | undefined;
	anchor: Node | undefined;
	after: Element;
	declared: string | undefined;
}>;

const mergeInto = (
	belowId: string,
	upperId: string,
	label: string,
	build: (root: SVGSVGElement, below: SVGGraphicsElement, upper: SVGGraphicsElement) => Element
): Command => {
	const done = cell<Merged | undefined>(undefined);
	const takeOutUpper = (root: Element): void => {
		const upper = layerById(root, upperId);
		if (upper === undefined) return;
		spaceBefore(upper)?.remove();
		upper.remove();
	};
	return {
		label,
		apply: (root) => {
			const known = done.current;
			if (known !== undefined) {
				redeclare(root, known.declared);
				takeOutUpper(root);
				layerById(root, belowId)?.replaceWith(known.after.cloneNode(true));
				return;
			}
			const below = layerById(root, belowId);
			const upper = layerById(root, upperId);
			if (below === undefined || upper === undefined) return;
			const space = spaceBefore(upper);
			const before = (space ?? upper).previousSibling;
			const kept = {
				below: below.cloneNode(true) as Element,
				upper: upper.cloneNode(true) as Element,
				space: space?.cloneNode() as Text | undefined,
				anchor: before === below || before === null ? undefined : before,
			};
			takeOutUpper(root);
			const made = cell<Element | undefined>(undefined);
			const declared = declaring(root, () => {
				made.current = build(root, below, upper);
			});
			const after = made.current;
			if (after === undefined) return;
			if (after !== below) below.replaceWith(after);
			done.current = { ...kept, after: after.cloneNode(true) as Element, declared };
		},
		revert: (root) => {
			const known = done.current;
			const merged = layerById(root, belowId);
			if (known === undefined || merged === undefined) return;
			const below = known.below.cloneNode(true) as Element;
			merged.replaceWith(below);
			const upper = known.upper.cloneNode(true) as Element;
			const parent = below.parentNode;
			const anchor =
				known.anchor !== undefined && known.anchor.parentNode === parent
					? known.anchor
					: below;
			const nodes = known.space === undefined ? [upper] : [known.space.cloneNode(), upper];
			const next = anchor.nextSibling;
			nodes.forEach((node) => parent?.insertBefore(node, next));
			undeclare(root, known.declared);
		},
		get bytes() {
			const known = done.current;
			return known === undefined
				? 0
				: markupSize(known.below) + markupSize(known.upper) + markupSize(known.after);
		},
	};
};

const ownLook = (element: Element): readonly Attr[] =>
	[...element.attributes].filter(
		(attribute) => attribute.namespaceURI === null && attribute.name !== 'id'
	);

const wrapper = (root: SVGSVGElement, look: readonly Attr[], nodes: readonly Node[]): Element => {
	const group = root.ownerDocument.createElementNS(SVG_NAMESPACE, 'g');
	look.forEach((attribute) => group.setAttribute(attribute.name, attribute.value));
	group.append(...nodes);
	return group;
};

const mergeVectors = (
	root: SVGSVGElement,
	below: SVGGraphicsElement,
	upper: SVGGraphicsElement
): Element => {
	const belowLook = ownLook(below);
	if (belowLook.length > 0) {
		const inner = wrapper(root, belowLook, [...below.childNodes]);
		belowLook.forEach((attribute) => below.removeAttribute(attribute.name));
		below.appendChild(inner);
	}
	if (upper.localName !== 'g') {
		if (layerNumber(upper.getAttribute('id') ?? '') !== undefined) upper.removeAttribute('id');
		below.appendChild(upper);
		return below;
	}
	const upperLook = ownLook(upper);
	if (upperLook.length === 0) below.append(...upper.childNodes);
	else below.appendChild(wrapper(root, upperLook, [...upper.childNodes]));
	return below;
};

const rasterLayer = (
	root: SVGSVGElement,
	from: Element,
	id: string,
	image: RenderedImage,
	keepLook: boolean
): Element => {
	const layer = root.ownerDocument.createElementNS(SVG_NAMESPACE, 'g');
	layer.setAttribute('id', id);
	[...from.attributes]
		.filter(
			(attribute) =>
				attribute.namespaceURI !== null &&
				attribute.namespaceURI !== XMLNS_NAMESPACE &&
				attribute.namespaceURI !== XLINK_NAMESPACE &&
				!(attribute.namespaceURI === DRAWING_NAMESPACE && attribute.localName === 'kind')
		)
		.forEach((attribute) =>
			layer.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
		);
	writeLayerKind(root, layer, 'raster');
	if (keepLook) {
		writeLayerOpacity(layer, layerOpacityOf(from));
		writeLayerBlend(layer, layerBlendOf(from));
		writeLayerHidden(layer, isLayerHidden(from));
	}
	const picture = root.ownerDocument.createElementNS(SVG_NAMESPACE, 'image');
	picture.setAttribute('href', image.href);
	picture.setAttribute('x', String(image.x));
	picture.setAttribute('y', String(image.y));
	picture.setAttribute('width', String(image.width));
	picture.setAttribute('height', String(image.height));
	picture.setAttribute('preserveAspectRatio', 'none');
	layer.appendChild(picture);
	return layer;
};

const vectorMergeDown = (root: SVGSVGElement, upperId: string, below: Element): Command => {
	const belowId = below.getAttribute('id') ?? '';
	const wrap = below.localName === 'g' ? undefined : wrapLooseLayer(root, belowId);
	const target = wrap?.id ?? belowId;
	return compound('layers.mergeDown', [
		...(wrap === undefined ? [] : [wrap]),
		mergeInto(target, upperId, 'layers.mergeDown', mergeVectors),
	]);
};

const staysVector = (below: Element, upper: Element): boolean =>
	layerKindOf(below) === 'vector' &&
	layerKindOf(upper) === 'vector' &&
	!upper.hasAttribute('mask');

const OWN_DEFINITIONS = [
	{ attribute: 'filter', localName: 'filter', prefixes: ['adjust-', 'style-'] },
	{ attribute: 'mask', localName: 'mask', prefixes: ['clip-', 'mask-'] },
	{ attribute: 'clip-path', localName: 'clipPath', prefixes: ['vector-mask-'] },
] as const;

const ownDefinitionsOf = (
	root: Element,
	layers: readonly Element[]
): readonly Readonly<{ id: string; localName: string }>[] =>
	layers.flatMap((layer) =>
		[layer, ...layer.querySelectorAll('[filter], [mask], [clip-path]')].flatMap((element) =>
			OWN_DEFINITIONS.flatMap(({ attribute, localName, prefixes }) => {
				const id = soleReference(element.getAttribute(attribute));
				return id !== undefined &&
					prefixes.some((prefix) => id.startsWith(prefix)) &&
					definitionById(root, id, localName) !== undefined
					? [{ id, localName }]
					: [];
			})
		)
	);

/** Why the layer cannot be rasterized, or nothing. */
export const rasterizeProblem = (root: Element, id: string): 'raster' | 'locked' | undefined => {
	const layer = layerById(root, id);
	if (layer === undefined || layerKindOf(layer) === 'raster') return 'raster';
	return isLayerLocked(layer) ? 'locked' : undefined;
};

const contentOnly = (layer: Element): Element => {
	const copy = layer.cloneNode(true) as Element;
	writeLayerOpacity(copy, 1);
	writeLayerBlend(copy, 'normal');
	writeLayerHidden(copy, false);
	return copy;
};

const afterRender = (
	document: EditorDocument,
	layers: readonly Element[],
	command: (image: RenderedImage) => Command
): Promise<LayerJob> => {
	const version = document.snapshot().version;
	const box = canvasBoxOf(document.root, document.size);
	const job = renderLayers(document.root, layers, box).then((image): LayerJob => {
		if (image === undefined) return 'unrenderable';
		if (image === 'linked') return 'linked';
		if (document.snapshot().version !== version) return 'changed';
		document.execute(command(image));
		return 'done';
	});
	document.pending(job);
	return job;
};

/**
 * The layer and the one below it made one, in the lower one's place under its
 * id: at once for two vector layers, after a render otherwise. Nothing for a
 * layer `mergeProblem` names.
 */
export const mergeDown = (document: EditorDocument, upperId: string): Promise<LayerJob> => {
	const root = document.root;
	const upper = layerById(root, upperId);
	const below = upper === undefined ? undefined : previousLayerSibling(upper);
	const belowId = below?.getAttribute('id') ?? '';
	if (upper === undefined || below === undefined || mergeProblem(root, upperId) !== undefined) {
		return Promise.resolve('nothing');
	}
	if (staysVector(below, upper)) {
		document.execute(vectorMergeDown(root, upperId, below));
		return Promise.resolve('done');
	}
	const baked = ownDefinitionsOf(root, [below, upper]);
	return afterRender(
		document,
		[below.cloneNode(true) as Element, upper.cloneNode(true) as Element],
		(image) =>
			compound('layers.mergeDown', [
				mergeInto(belowId, upperId, 'layers.mergeDown', (live, lower) =>
					rasterLayer(live, lower, belowId, image, false)
				),
				removeUnreferenced(baked),
			])
	);
};

/** The layer rendered and put in its place as a raster layer under its id, after the render. */
export const rasterizeLayer = (document: EditorDocument, id: string): Promise<LayerJob> => {
	const root = document.root;
	const layer = layerById(root, id);
	if (layer === undefined || rasterizeProblem(root, id) !== undefined) {
		return Promise.resolve('nothing');
	}
	const baked = ownDefinitionsOf(root, [layer]);
	return afterRender(document, [contentOnly(layer)], (image) =>
		compound('layers.rasterize', [
			replaceLayer(id, 'layers.rasterize', (live, old) =>
				rasterLayer(live, old, id, image, true)
			),
			removeUnreferenced(baked),
		])
	);
};

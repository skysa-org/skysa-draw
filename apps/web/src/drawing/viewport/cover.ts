import { setTimer } from '@skysa/client';
import { cell } from '@skysa/storage';

import { clipStateOf } from '../document/clip.js';
import {
	isLayerElement,
	layerBlendOf,
	layerById,
	layerOpacityOf,
	styleValue,
} from '../document/layers.js';
import { quoted } from '../tools/raster/hole.js';
import { shadowOf } from './shadow.js';

const says = (element: Element, property: string): boolean =>
	element.hasAttribute(property) || styleValue(element, property) !== undefined;

const isPassThrough = (element: Element): boolean =>
	layerOpacityOf(element) >= 1 &&
	layerBlendOf(element) === 'normal' &&
	!['mask', 'filter', 'clip-path'].some((property) => says(element, property));

const chainOf = (root: Element, element: Element): readonly Element[] => {
	const parent = element.parentElement;
	if (parent === null) return [];
	return parent === root ? [element] : [element, ...chainOf(root, parent)];
};

const siblingsOf = (element: Element): readonly Element[] => [
	...(element.parentElement?.children ?? []),
];

const layersAfter = (element: Element): readonly Element[] => {
	const siblings = siblingsOf(element);
	return siblings.slice(siblings.indexOf(element) + 1).filter(isLayerElement);
};

const layerUnder = (layer: Element): Element | undefined => {
	const siblings = siblingsOf(layer);
	return siblings.slice(0, siblings.indexOf(layer)).filter(isLayerElement).at(-1);
};

const paintsPlainly = (layer: Element): boolean =>
	layer.id !== '' &&
	layerBlendOf(layer) === 'normal' &&
	layer.querySelector('[style*="blend"]') === null;

const topRun = (
	layers: readonly Element[],
	keeps: (layer: Element) => boolean
): readonly Element[] =>
	layers.slice(layers.reduce((cut, layer, index) => (keeps(layer) ? cut : index + 1), 0));

const withTheirClips = (root: Element, run: readonly Element[]): readonly Element[] =>
	run.slice(
		run.reduce((cut, layer, index) => {
			if (clipStateOf(root, layer) !== 'clipped') return cut;
			const under = layerUnder(layer);
			return under !== undefined && run.slice(cut, index).includes(under) ? cut : index + 1;
		}, 0)
	);

/**
 * The layers lifted over a live stroke on `layer`, in paint order, each a
 * whole one: none where the root itself takes its layers as one picture.
 */
export const liftedOver = (root: Element, layer: Element): readonly Element[] => {
	if (!isPassThrough(root)) return [];
	const chain = chainOf(root, layer);
	const closed = chain
		.slice(1)
		.filter((group) => !isPassThrough(group))
		.at(-1);
	const levels = chain.slice(closed === undefined ? 0 : chain.indexOf(closed));
	return withTheirClips(root, topRun(levels.flatMap(layersAfter), paintsPlainly));
};

const keepOnly = (
	parent: Element,
	lifted: ReadonlySet<string>,
	holding: ReadonlySet<string>
): void => {
	[...parent.children].filter(isLayerElement).forEach((layer) => {
		if (lifted.has(layer.id)) return;
		if (holding.has(layer.id)) {
			keepOnly(layer, lifted, holding);
			return;
		}
		layer.style.setProperty('opacity', '0', 'important');
	});
};

const picturesIn = (copy: Element, lifted: ReadonlySet<string>): readonly Element[] =>
	[...lifted]
		.map((id) => layerById(copy, id))
		.flatMap((layer) =>
			layer === undefined
				? []
				: [
						...(layer.localName === 'image' ? [layer] : []),
						...layer.querySelectorAll('image'),
					]
		);

/** How long the copy waits for its pictures before it is shown anyway, in milliseconds. */
export const PICTURE_WAIT_MS = 250;

const whenLoaded = (pictures: readonly Element[], done: () => void): void => {
	if (pictures.length === 0) {
		done();
		return;
	}
	const left = cell(pictures.length);
	const cancel = setTimer(done, PICTURE_WAIT_MS);
	const one = (): void => {
		left.current -= 1;
		if (left.current !== 0) return;
		cancel();
		done();
	};
	pictures.forEach((picture) => {
		picture.addEventListener('load', one, { once: true });
		picture.addEventListener('error', one, { once: true });
	});
};

type CoverPlace = Readonly<{
	root: SVGSVGElement;
	drawing: ShadowRoot | undefined;
	host: HTMLElement | null;
	canvas: HTMLElement | null;
}>;

export type Cover = Readonly<{
	/**
	 * The layers over the one with this id lifted over the live canvas, which
	 * shows that layer's paint; `undefined` puts them back, as the canvas is
	 * cleared. Lifting again for what is lifted does nothing.
	 */
	lift: (layerId: string | undefined, place?: CoverPlace) => void;
}>;

type Shown = Readonly<{
	layerId: string;
	root: Element;
	copy: Element;
	rule: Element;
	waiting: readonly HTMLElement[];
}>;

export const createCover = (): Cover => {
	const shown = cell<Shown | undefined>(undefined);

	const putBack = (): void => {
		const now = shown.current;
		if (now === undefined) return;
		shown.current = undefined;
		now.rule.remove();
		now.copy.remove();
		now.waiting.forEach((each) => each.style.removeProperty('visibility'));
	};

	const lift = (layerId: string | undefined, place?: CoverPlace): void => {
		const was = shown.current;
		if (was !== undefined && was.layerId === layerId && was.root === place?.root) return;
		putBack();
		if (layerId === undefined || place === undefined) return;
		const { root, drawing, host, canvas } = place;
		const layer = layerById(root, layerId);
		if (layer === undefined || drawing === undefined || host === null) return;
		const lifted = liftedOver(root, layer);
		if (lifted.length === 0) return;
		const ids = new Set(lifted.map((each) => each.id));
		const holding = new Set(
			lifted.flatMap((each) => chainOf(root, each).slice(1)).map((each) => each.id)
		);
		const copy = root.cloneNode(true) as SVGSVGElement;
		keepOnly(copy, ids, holding);
		const rule = root.ownerDocument.createElement('style');
		rule.append(
			`${[...ids].map((id) => `[id=${quoted(id)}]`).join(', ')} { opacity: 0 !important; }`
		);
		const waiting = canvas === null ? [host] : [host, canvas];
		waiting.forEach((each) => each.style.setProperty('visibility', 'hidden'));
		shadowOf(host).append(copy);
		const now: Shown = { layerId, root, copy, rule, waiting };
		shown.current = now;
		whenLoaded(picturesIn(copy, ids), () => {
			if (shown.current !== now || rule.isConnected) return;
			waiting.forEach((each) => each.style.removeProperty('visibility'));
			drawing.append(rule);
		});
	};

	return { lift };
};

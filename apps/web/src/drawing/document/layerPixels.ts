import { SVG_NAMESPACE } from '@skysa/draw-core';

import { renderSvg } from '../export/render.js';
import { canvasToPng } from '../pictures/encode.js';
import { pixelGrid } from '../tools/raster/pixels.js';
import type { CanvasBox } from './crop.js';
import { idsReferencedIn, isSvgElement } from './dom.js';
import { layerElementsOf } from './layers.js';
import { linksOutside } from './outsideLinks.js';

export type RenderedImage = Readonly<{
	href: string;
	x: number;
	y: number;
	width: number;
	height: number;
}>;

const isShared = (element: Element): boolean =>
	isSvgElement(element, 'defs') || isSvgElement(element, 'style');

const firstById = <T extends Element>(elements: readonly T[]): ReadonlyMap<string, T> =>
	new Map([...elements].reverse().map((element) => [element.getAttribute('id') ?? '', element]));

const usedLayers = (
	root: Element,
	from: readonly Element[],
	included: ReadonlySet<string>
): readonly Element[] => {
	const layers = firstById(layerElementsOf(root));
	const definitions = firstById([...root.querySelectorAll('defs [id]')]);
	const waiting = new Set(from.flatMap((element) => [...idsReferencedIn(element)]));
	// eslint-disable-next-line functional/no-loop-statements -- a set read while it grows, each id once: recursion runs out of stack over a chain of thousands
	for (const id of waiting) {
		const source = included.has(id) ? undefined : (layers.get(id) ?? definitions.get(id));
		if (source !== undefined) idsReferencedIn(source).forEach((next) => waiting.add(next));
	}
	return [...waiting].flatMap((id) => {
		const layer = included.has(id) ? undefined : layers.get(id);
		return layer === undefined ? [] : [layer];
	});
};

const layersSvgText = (root: SVGSVGElement, layers: readonly Element[]): string => {
	const svg = root.cloneNode(false) as Element;
	const shared = [...root.children].filter(isShared).map((element) => element.cloneNode(true));
	const included = new Set(layers.map((layer) => layer.getAttribute('id') ?? ''));
	const used = usedLayers(root, layers, included);
	const extra = root.ownerDocument.createElementNS(SVG_NAMESPACE, 'defs');
	extra.append(...used.map((layer) => layer.cloneNode(true)));
	svg.append(...shared, ...(used.length === 0 ? [] : [extra]), ...layers);
	return new XMLSerializer().serializeToString(svg);
};

/**
 * The layers rendered over the canvas and encoded as a PNG `data:` URL, with
 * the canvas as the picture's place; nothing where the browser cannot render
 * (jsdom) or would not encode, and `linked` where the picture would lack what
 * the layers link outside the drawing. Whatever puts pixels in the place of
 * layers gets them here, so it cannot lose such a link.
 */
export const renderLayers = async (
	root: SVGSVGElement,
	layers: readonly Element[],
	box: CanvasBox
): Promise<RenderedImage | 'linked' | undefined> => {
	if (linksOutside(root, layers)) return 'linked';
	const grid = pixelGrid(box);
	const canvas = await renderSvg(layersSvgText(root, layers), box, grid.width, grid.height);
	if (canvas === undefined) return undefined;
	const href = await canvasToPng(canvas).then(
		(url) => url,
		() => undefined
	);
	return href === undefined ? undefined : { href, ...box };
};

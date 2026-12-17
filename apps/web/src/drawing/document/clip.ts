import { SVG_NAMESPACE } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { invert, type Mat, multiply, parseTransform, sameMatrix, translate } from '../geometry.js';
import { isPlainTransform, matrixText, numberOf, tidy } from './canvasTransform.js';
import { attributeCommand, compound, previousLayerSibling } from './commands.js';
import { removeUnreferenced, setDefinition } from './definitions.js';
import {
	attributesOf,
	definitionById,
	freeIdFrom,
	isSvgElement,
	resetAttributes,
	type SavedAttribute,
	savedBytes,
	setTransform,
	SMALL_COMMAND_BYTES,
	soleReference,
} from './dom.js';
import { idsIn, isLayerElement, layerById, layerElementsOf, styleValue } from './layers.js';
import type { Command } from './model.js';

const CLIP_PREFIX = 'clip-';

type ClipState = 'none' | 'clipped' | 'foreign';

const isOwnClip = (mask: Element, id: string): boolean => {
	const children = [...mask.children];
	const [only] = children;
	return (
		id.startsWith(CLIP_PREFIX) &&
		children.length === 1 &&
		isSvgElement(only ?? null, 'use') &&
		(only?.getAttribute('href') ?? '').startsWith('#')
	);
};

const ownClipId = (root: Element, layer: Element): string | undefined => {
	const id = soleReference(layer.getAttribute('mask'));
	if (id === undefined || styleValue(layer, 'mask') !== undefined) return undefined;
	const mask = definitionById(root, id, 'mask');
	return mask !== undefined && isOwnClip(mask, id) ? id : undefined;
};

/** Whether the layer is clipped by the app, masked some other way, or neither. */
export const clipStateOf = (root: Element, layer: Element): ClipState => {
	if (ownClipId(root, layer) !== undefined) return 'clipped';
	const masked = layer.hasAttribute('mask') || styleValue(layer, 'mask') !== undefined;
	return masked ? 'foreign' : 'none';
};

/** The layer below this one among its siblings, which a clip would show it through. */
export const layerBelow = (root: Element, id: string): Element | undefined => {
	const layer = layerById(root, id);
	return layer === undefined ? undefined : previousLayerSibling(layer);
};

const layersUnder = (layer: Element): readonly Element[] => {
	const siblings = [...(layer.parentElement?.children ?? [])];
	return siblings.slice(0, siblings.indexOf(layer)).reverse();
};

/**
 * The layer a clipped layer is shown through: the one its clip's `<use>`
 * names, which is the layer below it for a clip the app made, and the layer
 * under a run of clipped layers for one imported from Photoshop, which clips
 * each of a run to that one (`import/layers.ts`). Only a layer under it among
 * its siblings is taken, so that following clips down always ends: one that
 * names a layer above it, or a group it is in, as a reorder or a hand-made
 * file can leave, is shown through the layer directly below it, as the app's
 * own clip always was. Nothing for a layer the app does not clip.
 */
export const clipBaseOf = (root: Element, layer: Element): Element | undefined => {
	const maskId = ownClipId(root, layer);
	if (maskId === undefined) return undefined;
	const href = clipUseOf(root, maskId)?.getAttribute('href') ?? '';
	const named = layersUnder(layer)
		.filter(isLayerElement)
		.find((each) => `#${each.getAttribute('id') ?? ''}` === href);
	return named ?? previousLayerSibling(layer);
};

const clipUseOf = (root: Element, maskId: string): Element | undefined => {
	const mask = definitionById(root, maskId, 'mask');
	return mask !== undefined && isOwnClip(mask, maskId)
		? (mask.firstElementChild ?? undefined)
		: undefined;
};

const SLACK = 1e-6;

const transformText = (m: Mat): string => {
	const [a, b, c, d, e, f] = m;
	const moves = sameMatrix([a, b, c, d, 0, 0], [1, 0, 0, 1, 0, 0], SLACK);
	if (!moves) return matrixText(m);
	return sameMatrix(m, [1, 0, 0, 1, 0, 0], SLACK) ? '' : `translate(${tidy(e)} ${tidy(f)})`;
};

const inverseOf = (element: Element): Mat | undefined => {
	const text = element.getAttribute('transform')?.trim() ?? '';
	if (text !== '' && !isPlainTransform(text)) return undefined;
	const m = parseTransform(text);
	return Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-12 ? undefined : invert(m);
};

const clipTransformOf = (element: Element, use?: Element): string | undefined => {
	const inverse = inverseOf(element);
	if (inverse === undefined) return undefined;
	const x = use === undefined ? 0 : numberOf(use, 'x');
	const y = use === undefined ? 0 : numberOf(use, 'y');
	return transformText(multiply(inverse, translate(-x, -y)));
};

const sameTransform = (one: string | null | undefined, other: string | undefined): boolean =>
	one !== undefined &&
	other !== undefined &&
	sameMatrix(parseTransform(one), parseTransform(other), SLACK);

const clipMask = (
	live: SVGSVGElement,
	maskId: string,
	below: string,
	transform: string
): Element => {
	const mask = live.ownerDocument.createElementNS(SVG_NAMESPACE, 'mask');
	mask.setAttribute('id', maskId);
	mask.setAttribute('style', 'mask-type:alpha');
	const use = live.ownerDocument.createElementNS(SVG_NAMESPACE, 'use');
	use.setAttribute('href', `#${below}`);
	setTransform(use, transform);
	mask.appendChild(use);
	return mask;
};

/**
 * The layer clipped to the one below it, as one step: the mask made in the
 * `<defs>`, its `<use>` carrying the inverse of the layer's `transform`
 * (`clipTransformOf`), then the attribute on the layer. Nothing, costing
 * nothing, for a layer at the bottom of its group, or one already masked;
 * the panel says why for one masked by another tool (CLAUDE.md: never
 * rewrite what the app did not write).
 */
export const clipToBelow = (root: SVGSVGElement, id: string): Command => {
	const layer = layerById(root, id);
	const below = layerBelow(root, id)?.getAttribute('id') ?? '';
	if (layer === undefined || below === '' || clipStateOf(root, layer) !== 'none') {
		return compound('layers.clip', []);
	}
	const maskId = freeIdFrom(`${CLIP_PREFIX}${id}`, idsIn(root));
	const make = (live: SVGSVGElement): Element => {
		const target = layerById(live, id);
		const transform = target === undefined ? undefined : clipTransformOf(target);
		return clipMask(live, maskId, below, transform ?? '');
	};
	return compound('layers.clip', [
		setDefinition(maskId, 'mask', make),
		attributeCommand(id, 'layers.clip', (_root, target) =>
			target.setAttribute('mask', `url(#${maskId})`)
		),
	]);
};

/**
 * The clip taken off: the attribute first, then the mask, unless something
 * else still uses it, a copy of the layer made by duplicating it.
 */
export const releaseClip = (root: SVGSVGElement, id: string): Command => {
	const layer = layerById(root, id);
	const maskId = layer === undefined ? undefined : ownClipId(root, layer);
	if (maskId === undefined) return compound('layers.unclip', []);
	return compound('layers.unclip', [
		attributeCommand(id, 'layers.unclip', (_root, target) => target.removeAttribute('mask')),
		removeUnreferenced([{ id: maskId, localName: 'mask' }]),
	]);
};

const setClipTransform = (maskId: string, transform: string): Command => {
	const before = cell<readonly SavedAttribute[] | undefined>(undefined);
	return {
		label: 'layers.clip',
		apply: (root) => {
			const use = clipUseOf(root, maskId);
			before.current = use === undefined ? undefined : attributesOf(use);
			if (use !== undefined) setTransform(use, transform);
		},
		revert: (root) => {
			const use = clipUseOf(root, maskId);
			if (use !== undefined && before.current !== undefined) {
				resetAttributes(use, before.current);
			}
		},
		get bytes() {
			const kept = before.current;
			return kept === undefined ? 0 : SMALL_COMMAND_BYTES + savedBytes(kept);
		},
	};
};

const pointClip = (layerId: string, maskId: string): Command => {
	const before = cell<string | null | undefined>(undefined);
	return {
		label: 'layers.clip',
		apply: (root) => {
			const layer = layerById(root, layerId);
			before.current = layer?.getAttribute('mask');
			layer?.setAttribute('mask', `url(#${maskId})`);
		},
		revert: (root) => {
			const layer = layerById(root, layerId);
			const old = before.current;
			if (layer === undefined || old === undefined) return;
			if (old === null) layer.removeAttribute('mask');
			else layer.setAttribute('mask', old);
		},
		get bytes() {
			return before.current === undefined ? 0 : SMALL_COMMAND_BYTES;
		},
	};
};

const forkClip = (
	root: SVGSVGElement,
	layerId: string,
	from: string,
	transform: string
): Command => {
	const maskId = freeIdFrom(`${CLIP_PREFIX}${layerId}`, idsIn(root));
	const make = (live: SVGSVGElement): Element => {
		const source = definitionById(live, from, 'mask');
		const copy = (source?.cloneNode(true) ??
			live.ownerDocument.createElementNS(SVG_NAMESPACE, 'mask')) as Element;
		copy.setAttribute('id', maskId);
		const use = copy.firstElementChild;
		if (use !== null) setTransform(use, transform);
		return copy;
	};
	return compound('layers.clip', [
		setDefinition(maskId, 'mask', make),
		pointClip(layerId, maskId),
	]);
};

const usersOf = (root: Element, maskId: string): readonly Element[] =>
	[...root.querySelectorAll('[mask]')].filter(
		(element) => soleReference(element.getAttribute('mask')) === maskId
	);

const keepClip = (root: SVGSVGElement, layer: Element): Command | undefined => {
	const layerId = layer.getAttribute('id') ?? '';
	const maskId = ownClipId(root, layer);
	const use = maskId === undefined ? undefined : clipUseOf(root, maskId);
	const transform = use === undefined ? undefined : clipTransformOf(layer, use);
	if (maskId === undefined || use === undefined || transform === undefined) return undefined;
	const shared = usersOf(root, maskId).some(
		(other) => other !== layer && !sameTransform(clipTransformOf(other, use), transform)
	);
	if (shared) return forkClip(root, layerId, maskId, transform);
	return sameTransform(use.getAttribute('transform'), transform)
		? undefined
		: setClipTransform(maskId, transform);
};

type ClipTransforms = ReadonlyMap<string, string | null>;

const clipTransformsOf = (root: SVGSVGElement): ClipTransforms =>
	new Map(
		layerElementsOf(root)
			.filter((layer) => ownClipId(root, layer) !== undefined)
			.map((layer) => [layer.getAttribute('id') ?? '', layer.getAttribute('transform')])
	);

const keepClips = (root: SVGSVGElement, before: ClipTransforms): readonly Command[] =>
	[...before].reduce<readonly Command[]>((kept, [id, transform]) => {
		const layer = layerById(root, id);
		if (layer === undefined || layer.getAttribute('transform') === transform) return kept;
		const keep = keepClip(root, layer);
		keep?.apply(root);
		return keep === undefined ? kept : [...kept, keep];
	}, []);

/**
 * `command`, which may change layers' own `transform`s, with the clip of
 * every one it changes kept true in the same step, so one undo puts both
 * back: a move, a nudge, an alignment, a layer carried into or out of a
 * group, an ungroup, the Image operations. What it must do is found once,
 * on the first apply, against the document as the command found it; redo
 * does the same again.
 */
export const keepingClips = (command: Command): Command => {
	const kept = cell<readonly Command[] | undefined>(undefined);
	return {
		label: command.label,
		apply: (root) => {
			const known = kept.current;
			if (known !== undefined) {
				command.apply(root);
				known.forEach((each) => each.apply(root));
				return;
			}
			const before = clipTransformsOf(root);
			command.apply(root);
			kept.current = keepClips(root, before);
		},
		revert: (root) => {
			[...(kept.current ?? [])].reverse().forEach((each) => each.revert(root));
			command.revert(root);
		},
		get bytes() {
			return (kept.current ?? []).reduce((total, each) => total + each.bytes, command.bytes);
		},
	};
};

/** The clips of layers a drag moves live, kept true as it goes, and put back as they were. */
export type ClipPreview = Readonly<{
	/** After the drag set the layers' `transform`s: every clip of a layer it moved kept true. */
	follow: () => void;
	/** Every clip as it was when the drag began, for the drag's command to find. */
	putBack: () => void;
}>;

/**
 * A preview of what `keepingClips` will do once a drag that moves layers by
 * their `transform` ends, so a clipped layer slides over the layer below
 * while the clip stays: each `follow` takes back what the last did and
 * keeps the clips again against the layers as they were when the preview
 * was made. Nothing here is in the history; `putBack` leaves the document
 * as the drag found it, but for the drag's own `transform`s.
 */
export const previewClips = (root: SVGSVGElement): ClipPreview => {
	const before = clipTransformsOf(root);
	const shown = cell<readonly Command[]>([]);
	const putBack = (): void => {
		[...shown.current].reverse().forEach((each) => each.revert(root));
		shown.current = [];
	};
	return {
		follow: () => {
			putBack();
			shown.current = keepClips(root, before);
		},
		putBack,
	};
};

import { cell } from '@skysa/storage';

import {
	formatFineTransform,
	formatTransform,
	IDENTITY,
	type Mat,
	multiply,
	parseTransform,
} from '../geometry.js';
import { layerSpace } from '../tools/vector/guard.js';
import { elementsAtPositions, elementsOf } from '../tools/vector/hit.js';
import { compound, copyOf, editLayer } from './commands.js';
import {
	attributesOf,
	placeAfter,
	resetAttributes,
	type SavedAttribute,
	savedBytes,
	setTransform,
	SMALL_COMMAND_BYTES,
	spaceBefore,
} from './dom.js';
import { isLayerHidden, isLayerLocked, layerById, layerKindOf } from './layers.js';
import type { Command } from './model.js';

/** Where an arrangement puts elements among their layer's own. */
export type ElementArrangement = 'front' | 'forward' | 'backward' | 'back';

/**
 * A command that says where the elements it placed are, once it has run:
 * the layer, and their positions among its elements, ascending, for the
 * caller to select them there.
 */
export type PlacingCommand = Command & Readonly<{ layerId: string; positions: readonly number[] }>;

/**
 * Where elements are moved to: among the vector layer `layerId`'s elements
 * as they are now, directly below the one at `index` in paint order, or on
 * top of them all where `index` is their count.
 */
export type ElementPlace = Readonly<{ layerId: string; index: number }>;

const LABELS = {
	arrange: 'selection.history.arrange',
	duplicate: 'selection.history.duplicate',
	move: 'selection.history.moveElements',
} as const;

const heldFrom = (root: Element, element: Element | null): boolean =>
	element !== null &&
	element !== root &&
	(isLayerHidden(element) || isLayerLocked(element) || heldFrom(root, element.parentElement));

/**
 * Whether the layer `layerId` is out of reach of an edit: locked or hidden,
 * itself or by a group that holds it. Its items are shown, never selected,
 * dragged or dropped on from the layers panel.
 */
export const isLayerHeld = (root: Element, layerId: string): boolean => {
	const layer = layerById(root, layerId);
	return layer === undefined || heldFrom(root, layer);
};

const isVectorGroup = (layer: Element): boolean =>
	layer.localName === 'g' && layerKindOf(layer) === 'vector';

const validPositions = (count: number, positions: readonly number[]): readonly number[] =>
	[
		...new Set(
			positions.filter(
				(position) => Number.isInteger(position) && position >= 0 && position < count
			)
		),
	].sort((a, b) => a - b);

const samePositions = (one: readonly number[], other: readonly number[]): boolean =>
	one.length === other.length && one.every((position, index) => position === other[index]);

const forward = (count: number, sorted: readonly number[]): readonly number[] =>
	sorted.reduceRight<readonly number[]>((placed, position) => {
		const up = position + 1;
		return [up < count && placed[0] !== up ? up : position, ...placed];
	}, []);

const mirrored = (count: number, positions: readonly number[]): readonly number[] =>
	[...positions].reverse().map((position) => count - 1 - position);

const ARRANGED: Readonly<
	Record<ElementArrangement, (count: number, sorted: readonly number[]) => readonly number[]>
> = {
	front: (count, sorted) => sorted.map((_, index) => count - sorted.length + index),
	forward,
	backward: (count, sorted) => mirrored(count, forward(count, mirrored(count, sorted))),
	back: (_count, sorted) => sorted.map((_, index) => index),
};

/**
 * The positions the elements at `positions`, among `count`, have after
 * `how`, ascending: the front moves them all to the top and the back to the
 * bottom, keeping their order among themselves; forward moves each above the
 * next element above it that is not among them, and backward below the next
 * one below, as Illustrator's do.
 */
export const arrangedPositions = (
	count: number,
	positions: readonly number[],
	how: ElementArrangement
): readonly number[] => ARRANGED[how](count, validPositions(count, positions));

/** Whether `how` changes where any of the elements at `positions`, among `count`, are. */
export const canArrange = (
	count: number,
	positions: readonly number[],
	how: ElementArrangement
): boolean => {
	const from = validPositions(count, positions);
	return !samePositions(from, ARRANGED[how](count, from));
};

const orderWith = (
	own: readonly Element[],
	from: readonly number[],
	to: readonly number[]
): readonly Element[] => {
	const moving = from.flatMap((position) => own.slice(position, position + 1));
	const staying = own.filter((_, position) => !from.includes(position));
	return own.flatMap((_, slot) => {
		const index = to.indexOf(slot);
		const element =
			index >= 0 ? moving[index] : staying[slot - to.filter((taken) => taken < slot).length];
		return element === undefined ? [] : [element];
	});
};

const unitOf = (element: Element): readonly ChildNode[] => {
	const space = spaceBefore(element);
	return space === undefined ? [element] : [space, element];
};

const reorder = (order: readonly Element[], moved: ReadonlySet<Element>): void => {
	const first = order.find((element) => !moved.has(element));
	if (first === undefined) return;
	const units = new Map([...moved].map((element) => [element, unitOf(element)]));
	units.forEach((unit) => unit.forEach((node) => node.remove()));
	order.forEach((element, slot) => {
		const unit = units.get(element);
		if (unit === undefined) return;
		const below = order[slot - 1];
		if (below === undefined) {
			(spaceBefore(first) ?? first).before(...unit);
			return;
		}
		below.after(...unit);
	});
};

type Placed = Readonly<{ positions: readonly number[]; changed: boolean }>;

const NOTHING_PLACED: Placed = { positions: [], changed: false };

const placingEdit = (
	layerId: string,
	label: string,
	mutate: (layer: SVGGraphicsElement) => Placed
): PlacingCommand => {
	const placed = cell<Placed>(NOTHING_PLACED);
	const edit = editLayer(layerId, label, (layer) => {
		placed.current = mutate(layer);
	});
	return {
		label,
		apply: edit.apply,
		revert: edit.revert,
		get bytes() {
			return placed.current.changed ? edit.bytes : 0;
		},
		layerId,
		get positions() {
			return placed.current.positions;
		},
	};
};

/** The elements at `positions` in the vector layer `layerId` arranged by `how`. */
export const arrangeElements = (
	layerId: string,
	positions: readonly number[],
	how: ElementArrangement
): PlacingCommand =>
	placingEdit(layerId, LABELS.arrange, (layer) => {
		if (!isVectorGroup(layer)) return NOTHING_PLACED;
		const own = elementsOf(layer);
		const from = validPositions(own.length, positions);
		const to = ARRANGED[how](own.length, from);
		const changed = !samePositions(from, to);
		if (changed) reorder(orderWith(own, from, to), new Set(elementsAtPositions(layer, from)));
		return { positions: to, changed };
	});

/** A copy of each element at `positions` in the layer `layerId`, directly above it; `positions` are the copies'. */
export const duplicateElements = (
	root: SVGSVGElement,
	layerId: string,
	positions: readonly number[]
): PlacingCommand =>
	placingEdit(layerId, LABELS.duplicate, (layer) => {
		if (!isVectorGroup(layer)) return NOTHING_PLACED;
		const own = elementsOf(layer);
		const from = validPositions(own.length, positions);
		from.forEach((position) => {
			const original = own[position];
			if (original !== undefined) placeAfter(original, copyOf(root, original, undefined));
		});
		return {
			positions: from.map((position, index) => position + index + 1),
			changed: from.length > 0,
		};
	});

const movableLayer = (root: Element, layerId: string): SVGGraphicsElement | undefined => {
	const layer = layerById(root, layerId);
	return layer !== undefined && isVectorGroup(layer) && !heldFrom(root, layer)
		? layer
		: undefined;
};

type MovePlan = Readonly<{ from: readonly number[]; to: readonly number[] }>;

const movePlan = (
	root: Element,
	layerId: string,
	positions: readonly number[],
	place: ElementPlace
): MovePlan | undefined => {
	const source = movableLayer(root, layerId);
	const target = movableLayer(root, place.layerId);
	if (source === undefined || target === undefined) return undefined;
	const from = validPositions(elementsOf(source).length, positions);
	const { index } = place;
	const inRange = Number.isInteger(index) && index >= 0 && index <= elementsOf(target).length;
	if (from.length === 0 || !inRange) return undefined;
	const same = source === target;
	const slot = same ? index - from.filter((position) => position < index).length : index;
	const to = from.map((_, offset) => slot + offset);
	return same && samePositions(from, to) ? undefined : { from, to };
};

/**
 * Whether the elements at `positions` in the layer `layerId` can be moved to
 * `to`, and would be anywhere else: `to` a vector layer that is a `<g>`, not
 * held (`isLayerHeld`), and neither is theirs.
 */
export const canMoveElements = (
	root: SVGSVGElement,
	layerId: string,
	positions: readonly number[],
	to: ElementPlace
): boolean => movePlan(root, layerId, positions, to) !== undefined;

const reshapes = (m: Mat): boolean => formatFineTransform([m[0], m[1], m[2], m[3], 0, 0]) !== '';

const keepSeen = (elements: readonly Element[], bridge: Mat): void => {
	if (formatFineTransform(bridge) === '') return;
	const format = reshapes(bridge) ? formatFineTransform : formatTransform;
	elements.forEach((element) =>
		setTransform(
			element,
			format(multiply(bridge, parseTransform(element.getAttribute('transform'))))
		)
	);
};

const insertAt = (layer: Element, index: number, elements: readonly Element[]): void => {
	const own = elementsOf(layer);
	const above = own[index];
	if (above !== undefined) {
		const space = spaceBefore(above);
		elements.forEach((element) => {
			layer.insertBefore(element, space ?? above);
			if (space !== undefined) element.before(space.cloneNode());
		});
		return;
	}
	const last = own.at(-1) ?? layer.lastElementChild ?? undefined;
	if (last === undefined) {
		layer.prepend(...elements);
		return;
	}
	[...elements].reverse().forEach((element) => placeAfter(last, element));
};

type Carried = Readonly<{ elements: readonly Element[]; outOf: Mat }>;

const moveAcross = (layerId: string, to: string, plan: MovePlan): Command => {
	const carried = cell<Carried>({ elements: [], outOf: IDENTITY });
	return compound(LABELS.move, [
		editLayer(layerId, LABELS.move, (layer) => {
			const elements = elementsAtPositions(layer, plan.from);
			carried.current = { elements, outOf: layerSpace(layer).outOf };
			elements.forEach((element) => unitOf(element).forEach((node) => node.remove()));
		}),
		editLayer(to, LABELS.move, (layer) => {
			const { elements, outOf } = carried.current;
			keepSeen(elements, multiply(layerSpace(layer).into, outOf));
			insertAt(layer, plan.to[0] ?? 0, elements);
		}),
	]);
};

/** The elements at `positions` in the layer `layerId` moved to `to`, in their order; `layerId` and `positions` are where they are after. */
export const moveElements = (
	root: SVGSVGElement,
	layerId: string,
	positions: readonly number[],
	to: ElementPlace
): PlacingCommand => {
	const plan = movePlan(root, layerId, positions, to);
	if (plan === undefined) {
		const source = layerById(root, layerId);
		const count = source === undefined ? 0 : elementsOf(source).length;
		return {
			label: LABELS.move,
			apply: () => undefined,
			revert: () => undefined,
			bytes: 0,
			layerId,
			positions: validPositions(count, positions),
		};
	}
	if (layerId === to.layerId) {
		return placingEdit(layerId, LABELS.move, (layer) => {
			const own = elementsOf(layer);
			const order = orderWith(own, plan.from, plan.to);
			reorder(order, new Set(elementsAtPositions(layer, plan.from)));
			return { positions: plan.to, changed: true };
		});
	}
	const command = moveAcross(layerId, to.layerId, plan);
	return {
		label: command.label,
		apply: command.apply,
		revert: command.revert,
		get bytes() {
			return command.bytes;
		},
		layerId: to.layerId,
		positions: plan.to,
	};
};

type ElementTransform = Readonly<{ position: number; value: string }>;

type KeptTransform = Readonly<{
	position: number;
	transform: string | null;
	attributes: readonly SavedAttribute[] | undefined;
}>;

/**
 * The elements of the vector layer `layerId` at the positions of `changes`
 * given their new `transform`s, by one command labeled `label`: the move
 * tool's drag of them, a resize or a turn of them by its box, its arrows'
 * nudge and its alignment. Only the attribute is touched, on the very nodes
 * there are, on every apply and every revert: an undo or a redo leaves the
 * elements in the drawing, so what holds them, the selection, still does, as
 * Illustrator keeps what it moved selected through an undo; and only what
 * the undo needs is kept, the attribute before, or every attribute where the
 * change takes it off, so a nudge held down on a layer of thousands of
 * strokes costs the history a few bytes a step, not two copies of the layer
 * as a layer edit would. An element that is not at its position, or a layer
 * that is not there, is passed over; with none found nothing is recorded
 * (`bytes` is 0).
 */
export const transformElements = (
	layerId: string,
	label: string,
	changes: readonly ElementTransform[]
): Command => {
	const kept = cell<readonly KeptTransform[]>([]);
	const at = (root: Element, position: number): readonly Element[] =>
		elementsAtPositions(layerById(root, layerId), [position]);
	return {
		label,
		apply: (root) => {
			kept.current = changes.flatMap(({ position, value }) =>
				at(root, position).map((element) => {
					const transform = element.getAttribute('transform');
					const takenOff = transform !== null && value === '';
					const attributes = takenOff ? attributesOf(element) : undefined;
					setTransform(element, value);
					return { position, transform, attributes };
				})
			);
		},
		revert: (root) => {
			kept.current.forEach(({ position, transform, attributes }) =>
				at(root, position).forEach((element) => {
					if (attributes !== undefined) resetAttributes(element, attributes);
					else setTransform(element, transform ?? '');
				})
			);
		},
		get bytes() {
			return kept.current.length === 0
				? 0
				: kept.current.reduce(
						(total, { transform, attributes }) =>
							total + (transform?.length ?? 0) + savedBytes(attributes ?? []),
						SMALL_COMMAND_BYTES
					);
		},
	};
};

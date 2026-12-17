import { type KeyboardEvent, type RefObject, useState } from 'react';

import type { MenuPoint } from '../../components/ui/ContextMenu.js';
import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import {
	arrangeElements,
	canArrange,
	isLayerHeld,
	moveElements,
	type PlacingCommand,
} from '../document/elements.js';
import type { EditorDocument, LayerInfo } from '../document/model.js';
import { choiceKeysOf } from '../layerSelection.js';
import { elementsAtPositions } from '../tools/vector/hit.js';
import { IS_MAC } from '../viewport/pointer.js';
import { type ItemsDrag, itemsDragged } from './dragItems.js';
import { itemDropOnItem } from './itemDrop.js';
import { focusItem, itemPickId, type LayerItemRowProps } from './LayerItemRow.js';
import { heldNotice, layerElements, type LayerItem, pressedSelection } from './layerItems.js';
import { focusPick, isMenuKey, plainKey, ROW_STEPS, underButton } from './LayerRow.js';
import type { Entry } from './LayerTree.js';
import type { DragFrom, Dragged, PointerHandlers } from './useLayerDrag.js';

const focusCanvas = (): void => {
	window.document.querySelector<HTMLElement>('.viewport[role="region"]')?.focus({
		preventScroll: true,
	});
};

type ItemDragView = Readonly<{
	items: ItemsDrag | undefined;
	handlers: (begins: () => Dragged<ItemsDrag>, from: DragFrom) => PointerHandlers;
	spentClick: () => boolean;
}>;

type ItemAt = Readonly<{ layerId: string; position: number }>;

export const useItemRows = ({
	document,
	list,
	layers,
	entries,
	selection,
	onActivate,
	onSelectElements,
	onNotify,
}: Readonly<{
	document: EditorDocument;
	list: RefObject<HTMLUListElement | null>;
	layers: readonly LayerInfo[];
	entries: readonly Entry[];
	selection: readonly Element[];
	onActivate: (id: string) => void;
	onSelectElements: (layerId: string, elements: readonly Element[]) => void;
	onNotify: (message: string) => void;
}>) => {
	const [menuAt, setMenuAt] = useState<MenuPoint | undefined>(undefined);
	const [refocus, setRefocus] = useState<ItemAt | undefined>(undefined);
	const selected = new Set(selection);
	const held = (layerId: string): boolean => isLayerHeld(document.root, layerId);
	const elementsIn = (layerId: string) => layerElements(document.layer(layerId));

	useFocusOnMount(list, {
		on: refocus,
		pick: () =>
			refocus === undefined
				? null
				: window.document.getElementById(itemPickId(refocus.layerId, refocus.position)),
	});

	const select = (layerId: string, position: number, toggle: boolean) => {
		const own = elementsIn(layerId);
		const item = own[position];
		if (item !== undefined)
			onSelectElements(layerId, pressedSelection(own, selection, item, toggle));
	};

	const press = (layerId: string, position: number, toggle: boolean) => {
		if (!held(layerId)) {
			select(layerId, position, toggle);
			return;
		}
		const why = heldNotice(layers, layerId);
		if (why !== undefined) onNotify(why);
	};

	const movedWith = (layerId: string, position: number): readonly number[] => {
		const own = elementsIn(layerId);
		const item = own[position];
		return item !== undefined && selected.has(item)
			? own.flatMap((element, at) => (selected.has(element) ? [at] : []))
			: [position];
	};

	const settle = (moved: PlacingCommand, nth: number, by: 'key' | 'pointer') => {
		const now = elementsAtPositions(document.layer(moved.layerId), moved.positions);
		onSelectElements(moved.layerId, now);
		const position = moved.positions[nth];
		setRefocus(
			by === 'pointer' || position === undefined
				? undefined
				: { layerId: moved.layerId, position }
		);
		if (by === 'pointer') focusCanvas();
	};

	const arrange = (layerId: string, position: number, step: -1 | 1) => {
		if (held(layerId)) return;
		const positions = movedWith(layerId, position);
		const how = step < 0 ? 'forward' : 'backward';
		if (!canArrange(elementsIn(layerId).length, positions, how)) return;
		const done = arrangeElements(layerId, positions, how);
		document.execute(done);
		settle(done, positions.indexOf(position), 'key');
	};

	const openMenu = (layerId: string, position: number, at: MenuPoint) => {
		const item = elementsIn(layerId)[position];
		if (held(layerId) || item === undefined) return;
		if (!selected.has(item)) onSelectElements(layerId, [item]);
		setMenuAt(at);
	};

	const goToLayer = (id: string | undefined): boolean => {
		if (id === undefined) return false;
		onActivate(id);
		focusPick(id);
		return true;
	};

	const goTo = (entry: Entry | undefined): boolean => {
		if (entry?.position === undefined) return goToLayer(entry?.layerId);
		if (!held(entry.layerId)) select(entry.layerId, entry.position, false);
		focusItem(entry.layerId, entry.position);
		return true;
	};

	const step = (layerId: string, position: number | undefined, by: number): boolean => {
		const at = entries.findIndex(
			(entry) => entry.layerId === layerId && entry.position === position
		);
		return at >= 0 && goTo(entries[at + by]);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, { layerId, position }: ItemAt) => {
		if (isMenuKey(event)) {
			event.preventDefault();
			openMenu(layerId, position, underButton(event.currentTarget));
			return;
		}
		if (!event.key.startsWith('Arrow')) return;
		event.preventDefault();
		const by = ROW_STEPS[event.key];
		if (event.altKey && by !== undefined) arrange(layerId, position, by);
		if (!plainKey(event)) return;
		if (event.key === 'ArrowLeft') goToLayer(layerId);
		if (by !== undefined) step(layerId, position, by);
	};

	const beginDrag = (layerId: string, position: number) => (): Dragged<ItemsDrag> => {
		const item = elementsIn(layerId)[position];
		const positions = movedWith(layerId, position);
		if (item !== undefined && !selected.has(item)) onSelectElements(layerId, [item]);
		return itemsDragged(document.root, {
			kind: 'items',
			layerId,
			positions,
			pressed: position,
			target: undefined,
		});
	};

	const drop = ({ layerId, positions, pressed, target }: ItemsDrag) => {
		if (target === undefined) return;
		const moved = moveElements(document.root, layerId, positions, target.place);
		document.execute(moved);
		settle(moved, positions.indexOf(pressed), 'pointer');
	};

	const rowProps = (
		layer: LayerInfo,
		isHeld: boolean,
		item: LayerItem,
		under: LayerItemRowProps['drop'],
		drag: ItemDragView
	): LayerItemRowProps => {
		const at = { layerId: layer.id, position: item.position };
		const begins = isHeld ? undefined : beginDrag(layer.id, item.position);
		const moving = drag.items?.layerId === layer.id ? drag.items.positions : [];
		return {
			document,
			layerId: layer.id,
			item,
			depth: layer.depth,
			selected: selected.has(item.element),
			held: isHeld,
			dragged: moving.includes(item.position),
			drop:
				itemDropOnItem(drag.items?.target, layer.id, item.position, layer.depth + 1) ??
				under,
			onPick: (event) => {
				if (drag.spentClick()) return;
				press(
					layer.id,
					item.position,
					event.shiftKey || choiceKeysOf(event, IS_MAC).toggle
				);
				if (event.detail > 0) focusCanvas();
			},
			onKeyDown: (event) => onKeyDown(event, at),
			onMenu: (point) => openMenu(layer.id, item.position, point),
			pickDrag: begins && drag.handlers(begins, 'pick'),
			gripDrag: begins && drag.handlers(begins, 'grip'),
		};
	};

	return {
		menuAt,
		closeMenu: () => setMenuAt(undefined),
		goToLayer,
		step,
		rowProps,
		drop,
	};
};

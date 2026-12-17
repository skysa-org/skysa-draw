import {
	Fragment,
	type KeyboardEvent,
	type MouseEvent,
	useCallback,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';

import { ContextMenu, type MenuPoint } from '../../components/ui/ContextMenu.js';
import type { MenuItem } from '../../components/ui/MenuList.js';
import { Panel } from '../../components/ui/Panel.js';
import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { t } from '../../i18n/t.js';
import { canPlaceLayers, placeLayers, removeLayers } from '../document/arrange.js';
import { isLayerHeld } from '../document/elements.js';
import type { DocumentSnapshot, EditorDocument, LayerInfo } from '../document/model.js';
import { selectedLayersIn } from '../editorState.js';
import {
	choiceKeysOf,
	clickSelection,
	everyLayer,
	type LayerSelection,
	stepSelection,
} from '../layerSelection.js';
import type { Observable } from '../viewport/observable.js';
import { IS_MAC } from '../viewport/pointer.js';
import type { ItemsDrag } from './dragItems.js';
import { beginLayerDrag, type LayersDrag } from './dragLayers.js';
import { itemDropOnLayer } from './itemDrop.js';
import { ItemRows } from './ItemRows.js';
import { LayerActions } from './LayerActions.js';
import { type DropTarget, nextPlace } from './layerDrop.js';
import { LayerItemRow } from './LayerItemRow.js';
import { ITEMS_LEAST, useLayerItems } from './layerItems.js';
import { LayerProperties } from './LayerProperties.js';
import {
	type Disclosure,
	focusPick,
	isMenuKey,
	LayerRow,
	pickId,
	plainKey,
	ROW_STEPS,
	type RowDrop,
	underButton,
} from './LayerRow.js';
import {
	ancestorsOf,
	dropRowsOf,
	entriesOf,
	groupsInside,
	inOrder,
	type Row,
	rowsUnder,
	shutAncestor,
	topLayerOf,
} from './LayerTree.js';
import { useItemRows } from './useItemRows.js';
import { useLayerDrag } from './useLayerDrag.js';

type PanelDrag = LayersDrag | ItemsDrag;

const dropUnderAll = (
	target: DropTarget | undefined,
	at: number,
	count: number
): number | undefined =>
	target?.kind === 'gap' && target.before === count && at === count - 1
		? target.depth
		: undefined;

const dropOn = (
	target: DropTarget | undefined,
	row: Row,
	at: number,
	count: number,
	withItems: boolean
): RowDrop | undefined => {
	if (target === undefined) return undefined;
	if (target.kind === 'into') return target.id === row.layer.id ? { at: 'into' } : undefined;
	if (target.before === at) return { at: 'before', depth: target.depth };
	const under = withItems ? undefined : dropUnderAll(target, at, count);
	return under === undefined ? undefined : { at: 'after', depth: under };
};

const focusedRow = (list: HTMLElement | null): string | undefined => {
	const focused = window.document.activeElement;
	const row = focused === null || list?.contains(focused) !== true ? null : focused.closest('li');
	return row instanceof HTMLElement ? (row.dataset.layerId ?? row.dataset.itemOf) : undefined;
};

export const LayersPanel = ({
	document,
	snapshot,
	activeLayerId,
	selectedLayerIds,
	layerAnchor,
	collapsedGroupIds,
	expandedLayerIds,
	selectedElements,
	onActivate,
	onSelectLayers,
	onCollapseGroups,
	onExpandLayers,
	onSelectElements,
	elementActions,
	withProperties,
	onClose,
	onNotify = () => undefined,
}: Readonly<{
	document: EditorDocument;
	snapshot: DocumentSnapshot;
	activeLayerId: string | undefined;
	selectedLayerIds: readonly string[];
	layerAnchor: string | undefined;
	collapsedGroupIds: readonly string[];
	expandedLayerIds: readonly string[];
	selectedElements: Observable<readonly Element[]>;
	onActivate: (id: string) => void;
	onSelectLayers: (selection: LayerSelection) => void;
	onCollapseGroups: (ids: readonly string[]) => void;
	onExpandLayers: (ids: readonly string[]) => void;
	onSelectElements: (layerId: string, elements: readonly Element[]) => void;
	elementActions: readonly MenuItem[];
	withProperties: boolean;
	onClose?: () => void;
	onNotify?: (message: string) => void;
}>) => {
	const [renaming, setRenaming] = useState<string | undefined>(undefined);
	const [menuAt, setMenuAt] = useState<MenuPoint | undefined>(undefined);
	const list = useRef<HTMLUListElement>(null);
	const [refocus, setRefocus] = useState<Readonly<{ id: string }> | undefined>(undefined);
	const layers = snapshot.layers;
	const activeIndex = layers.findIndex((layer) => layer.id === activeLayerId);
	const active = layers[activeIndex];
	const collapsed = new Set(collapsedGroupIds);
	const rows = rowsUnder(layers, undefined, collapsed);
	const order = rows.map((row) => row.layer.id);
	const everyId = rowsUnder(layers, undefined).map((row) => row.layer.id);
	const chosen = inOrder(everyId, selectedLayersIn(layers, selectedLayerIds, activeLayerId));
	const current: LayerSelection = {
		active: activeLayerId,
		selected: chosen,
		anchor: layerAnchor,
	};
	const holding = new Set(layers.flatMap((layer) => layer.parentId ?? []));
	const expanded = new Set(expandedLayerIds);
	const items = useLayerItems(document, snapshot, expandedLayerIds);
	const entries = entriesOf(rows, items.shownOf);
	const selection = useSyncExternalStore(selectedElements.subscribe, selectedElements.get);
	const itemRows = useItemRows({
		document,
		list,
		layers,
		entries,
		selection,
		onActivate,
		onSelectElements,
		onNotify,
	});
	const expandable = (layer: LayerInfo): boolean =>
		layer.kind === 'vector' && items.countOf(layer.id) >= ITEMS_LEAST;

	useFocusOnMount(list, {
		on: refocus,
		pick: () =>
			refocus === undefined ? null : window.document.getElementById(pickId(refocus.id)),
	});

	const keepFocusShown = (after: readonly LayerInfo[], shut: ReadonlySet<string>) => {
		const focused = focusedRow(list.current);
		const hider = focused === undefined ? undefined : shutAncestor(after, focused, shut);
		if (hider !== undefined) setRefocus({ id: hider });
	};

	const collapse = (ids: readonly string[]) => {
		const shut = new Set(ids);
		keepFocusShown(layers, shut);
		onCollapseGroups(
			layers
				.filter((layer) => layer.kind === 'group' && shut.has(layer.id))
				.map((each) => each.id)
		);
	};

	const toggleGroup = (id: string, deep: boolean) => {
		const affected = deep ? [id, ...groupsInside(layers, id)] : [id];
		collapse(
			collapsed.has(id)
				? collapsedGroupIds.filter((each) => !affected.includes(each))
				: [...collapsedGroupIds, ...affected]
		);
	};

	const toggleItems = (id: string) => {
		const vector = new Set(
			layers.filter((layer) => layer.kind === 'vector').map((layer) => layer.id)
		);
		const kept = expandedLayerIds.filter((each) => each !== id && vector.has(each));
		onExpandLayers(expanded.has(id) ? kept : [...kept, id]);
	};

	const showGroups = (ids: readonly string[]) => {
		if (ids.some((id) => collapsed.has(id))) {
			collapse(collapsedGroupIds.filter((each) => !ids.includes(each)));
		}
	};

	const openMenu = (id: string, at: MenuPoint) => {
		if (!chosen.includes(id)) onActivate(id);
		setMenuAt(at);
	};

	const keepChosen = (ids: readonly string[]) => {
		const after = document.snapshot().layers;
		const top = rowsUnder(after, undefined).map((row) => row.layer.id);
		onSelectLayers({ ...current, selected: inOrder(top, ids) });
		keepFocusShown(after, collapsed);
	};

	const onDrop = (shown: PanelDrag) => {
		if (shown.kind === 'items') {
			itemRows.drop(shown);
			return;
		}
		if (shown.target === undefined) return;
		document.execute(placeLayers(document.root, shown.ids, shown.target.place));
		keepChosen(shown.ids);
	};

	const drag = useLayerDrag<PanelDrag>({ list, onDrop });
	const { letGo } = drag;
	const listed = useCallback(
		(element: HTMLUListElement) => {
			list.current = element;
			return () => {
				letGo();
				list.current = null;
			};
		},
		[letGo]
	);
	const dragging = drag.drag;
	const layersDrag = dragging?.kind === 'layers' ? dragging : undefined;
	const itemDrag = {
		items: dragging?.kind === 'items' ? dragging : undefined,
		handlers: drag.handlers,
		spentClick: drag.spentClick,
	};
	const layerDrag = beginLayerDrag(document.root, chosen, onActivate);

	const moveByKey = (id: string, step: -1 | 1) => {
		const ids = chosen.includes(id) ? chosen : [id];
		const place = nextPlace(
			dropRowsOf(rows, layers, collapsed),
			ids,
			step < 0 ? 'up' : 'down',
			(each) => canPlaceLayers(document.root, ids, each)
		);
		if (place === undefined) return;
		document.execute(placeLayers(document.root, ids, place));
		setRefocus({ id });
		if (chosen.includes(id)) keepChosen(ids);
		else onActivate(id);
	};

	const across = (at: number, right: boolean): boolean => {
		const layer = rows[at]?.layer;
		if (layer === undefined) return false;
		const group = layer.kind === 'group';
		const holds = group ? holding.has(layer.id) : expandable(layer);
		const open = holds && (group ? !collapsed.has(layer.id) : expanded.has(layer.id));
		if (holds && right !== open) {
			if (group) toggleGroup(layer.id, false);
			else toggleItems(layer.id);
			return true;
		}
		if (right) return open && itemRows.step(layer.id, undefined, 1);
		return itemRows.goToLayer(layer.parentId);
	};

	const growRange = (id: string, step: -1 | 1) => {
		const next = stepSelection({ ...current, active: id }, order, step, true);
		if (next.active === id) return;
		onSelectLayers(next);
		focusPick(next.active);
	};

	const walk = (at: number, step: -1 | 1): boolean => {
		const id = rows[at]?.layer.id;
		return id !== undefined && itemRows.step(id, undefined, step);
	};

	const arrowKey = (event: KeyboardEvent<HTMLButtonElement>, at: number): boolean => {
		const id = rows[at]?.layer.id;
		if (id === undefined) return false;
		if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
			return plainKey(event) && across(at, event.key === 'ArrowRight');
		}
		const step = ROW_STEPS[event.key];
		if (step === undefined) return false;
		if (event.altKey) moveByKey(id, step);
		if (!event.altKey && event.shiftKey) growRange(id, step);
		return event.altKey || event.shiftKey || walk(at, step);
	};

	const chooseAll = () => {
		const hidden = activeLayerId !== undefined && !order.includes(activeLayerId);
		const all = hidden ? inOrder(everyId, [...order, activeLayerId]) : order;
		onSelectLayers(everyLayer(all, activeLayerId));
	};

	const onRowKeyDown = (event: KeyboardEvent<HTMLButtonElement>, at: number) => {
		const id = rows[at]?.layer.id;
		if (id === undefined) return;
		if (arrowKey(event, at)) {
			event.preventDefault();
			return;
		}
		const all =
			choiceKeysOf(event, IS_MAC).toggle &&
			!event.shiftKey &&
			!event.altKey &&
			event.key.toLowerCase() === 'a';
		const remove = event.key === 'Delete' || event.key === 'Backspace';
		if (isMenuKey(event)) {
			event.preventDefault();
			openMenu(id, underButton(event.currentTarget));
			return;
		}
		if (!all && !remove && event.key !== 'F2') return;
		event.preventDefault();
		if (all) chooseAll();
		if (event.key === 'F2') setRenaming(id);
		if (remove) {
			document.execute(removeLayers(document.root, chosen.includes(id) ? chosen : [id]));
		}
	};

	const onPick = (event: MouseEvent<HTMLButtonElement>, id: string) => {
		if (drag.spentClick()) return;
		const keys = choiceKeysOf(event, IS_MAC);
		const next = clickSelection(current, order, id, keys);
		const unseen = keys.toggle ? chosen.filter((each) => !order.includes(each)) : [];
		onSelectLayers({ ...next, selected: inOrder(everyId, [...next.selected, ...unseen]) });
	};

	const disclosureOf = ({ layer }: Row): Disclosure => {
		if (expandable(layer)) {
			return {
				expanded: expanded.has(layer.id),
				onToggle: () => toggleItems(layer.id),
				topLayer: undefined,
			};
		}
		if (layer.kind !== 'group') return 'none';
		if (!holding.has(layer.id)) return 'empty';
		const open = !collapsed.has(layer.id);
		return {
			expanded: open,
			onToggle: (deep) => toggleGroup(layer.id, deep),
			topLayer: open ? undefined : topLayerOf(layers, layer.id),
		};
	};

	const moving = new Set(
		layersDrag === undefined
			? []
			: layers
					.filter((layer) =>
						[layer.id, ...ancestorsOf(layers, layer.id)].some((id) =>
							layersDrag.ids.includes(id)
						)
					)
					.map((layer) => layer.id)
	);

	const underAll = (at: number) => {
		const depth = dropUnderAll(layersDrag?.target, at, rows.length);
		return depth === undefined ? undefined : ({ at: 'after', depth } as const);
	};

	const rowDrop = (row: Row, at: number, withItems: boolean): RowDrop | undefined =>
		dragging?.kind === 'items'
			? itemDropOnLayer(dragging.target, row.layer.id)
			: dropOn(layersDrag?.target, row, at, rows.length, withItems);

	return (
		<Panel
			title={t('layers.title')}
			actions={
				<LayerActions
					document={document}
					snapshot={snapshot}
					active={active}
					chosen={chosen}
					order={everyId}
					menuAt={menuAt}
					onMenuClosed={() => setMenuAt(undefined)}
					onActivate={onActivate}
					onSelectLayers={onSelectLayers}
					onShowGroups={showGroups}
					onNotify={onNotify}
				/>
			}
			onClose={onClose}
			className="layers-panel"
		>
			<ul
				ref={listed}
				className="layer-list"
				aria-label={t('layers.title')}
				data-dragging={dragging === undefined ? undefined : ''}
			>
				{rows.map((row, at) => {
					const { layer } = row;
					const shown = items.shownOf(layer.id);
					const held = layer.kind === 'vector' && isLayerHeld(document.root, layer.id);
					const takesItems = layer.kind === 'vector' && !layer.loose && !held;
					return (
						<Fragment key={layer.id}>
							<LayerRow
								document={document}
								row={row}
								isActive={layer.id === activeLayerId}
								isChosen={chosen.includes(layer.id)}
								sayChosen={chosen.length > 1}
								renaming={renaming === layer.id}
								dragged={moving.has(layer.id)}
								drop={rowDrop(row, at, shown.length > 0)}
								disclosure={disclosureOf(row)}
								elementCount={takesItems ? items.countOf(layer.id) : undefined}
								onPick={(event) => onPick(event, layer.id)}
								onRename={() => setRenaming(layer.id)}
								onRenamed={() => setRenaming(undefined)}
								onKeyDown={(event) => onRowKeyDown(event, at)}
								onMenu={(point) => openMenu(layer.id, point)}
								pickDrag={drag.handlers(layerDrag(layer.id), 'pick')}
								gripDrag={drag.handlers(layerDrag(layer.id), 'grip')}
							/>
							<ItemRows
								layerId={layer.id}
								items={shown}
								kept={
									itemDrag.items?.layerId === layer.id
										? [itemDrag.items.pressed]
										: []
								}
								under={underAll(at)}
								row={(item, under) => (
									<LayerItemRow
										key={item.position}
										{...itemRows.rowProps(layer, held, item, under, itemDrag)}
									/>
								)}
							/>
						</Fragment>
					);
				})}
			</ul>
			<ContextMenu
				label={t('layers.items.actions')}
				items={elementActions}
				at={itemRows.menuAt}
				onClose={itemRows.closeMenu}
			/>
			{withProperties && active !== undefined && (
				<LayerProperties document={document} layer={active} indexFromBottom={activeIndex} />
			)}
		</Panel>
	);
};

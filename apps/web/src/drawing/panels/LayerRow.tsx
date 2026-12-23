import { type KeyboardEvent, type MouseEvent, type RefObject, useRef, useState } from 'react';

import type { MenuPoint } from '../../components/ui/ContextMenu.js';
import { IconButton } from '../../components/ui/IconButton.js';
import {
	ChevronDownIcon,
	EyeIcon,
	EyeOffIcon,
	FolderIcon,
	GripIcon,
	GroupToggleIcon,
	ICONS,
	LockIcon,
	UnlockIcon,
	VectorIcon,
} from '../../components/ui/icons.js';
import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { t } from '../../i18n/t.js';
import { setLayerHidden, setLayerLocked } from '../document/commands.js';
import type { EditorDocument, LayerInfo } from '../document/model.js';
import { layerDisplayName } from '../layerName.js';
import { LayerPreview } from './LayerPreview.js';
import { LayerNameField } from './LayerProperties.js';
import type { Row } from './LayerTree.js';
import type { PointerHandlers } from './useLayerDrag.js';

/** A row's button id, for moving the focus to it. */
export const pickId = (layerId: string): string => `layer-pick-${layerId}`;

const useRenameEnded = (
	renaming: boolean,
	item: RefObject<HTMLLIElement | null>,
	pick: RefObject<HTMLButtonElement | null>
) => {
	const [seen, setSeen] = useState(renaming);
	const [ended, setEnded] = useState<object | undefined>(undefined);
	if (seen !== renaming) {
		setSeen(renaming);
		if (!renaming) setEnded({});
	}
	useFocusOnMount(item, {
		on: ended,
		enabled: ended !== undefined,
		pick: () => (window.document.activeElement === window.document.body ? pick.current : null),
	});
};

export const focusPick = (layerId: string | undefined) => {
	if (layerId !== undefined) window.document.getElementById(pickId(layerId))?.focus();
};

/**
 * A row's disclosure: none, for a layer whose preview is in its button; a
 * folder with nothing to show or hide, for an empty group; a group's, or a
 * vector layer's of two or more items, open or shut.
 */
export type Disclosure =
	| 'none'
	| 'empty'
	| Readonly<{
			expanded: boolean;
			/** With Alt, every group inside it too, as Photoshop's does; a vector layer's has nothing inside to do. */
			onToggle: (deep: boolean) => void;
			/** Shut, a group's top layer, which no row shows: what a drop into it goes above. */
			topLayer: string | undefined;
	  }>;

/** What a row shows of a drag: a line over it or under it, at a depth, or itself lit, for into it. */
export type RowDrop =
	Readonly<{ at: 'before' | 'after'; depth: number }> | Readonly<{ at: 'into' }>;

/** The arrow keys walk the rows as they are shown: down the list is down the drawing. */
export const ROW_STEPS: Readonly<Record<string, -1 | 1>> = { ArrowDown: 1, ArrowUp: -1 };

/** Whether a key is pressed with nothing held. */
export const plainKey = (event: KeyboardEvent): boolean =>
	!event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey;

/**
 * Shift F10, a row's menu key, heard on the keydown, since a Mac's browsers
 * make no `contextmenu` of it; spent where it opens one, so the others make
 * no second one.
 */
export const isMenuKey = (event: KeyboardEvent): boolean =>
	event.key === 'F10' && event.shiftKey && !event.altKey;

/**
 * Where a row's menu opens: at the pointer, or under the row's button for the
 * keyboard's Menu key, whose `contextmenu` has no point of its own. The
 * keyboard's is told by its `pointerType`, empty (Pointer Events 3), or, where
 * a browser still sends a plain `MouseEvent`, by its point being none.
 */
export const rowMenuPoint = (
	event: MouseEvent<HTMLElement>,
	button: HTMLElement | null
): MenuPoint => {
	const { pointerType } = event.nativeEvent as Partial<
		Pick<globalThis.PointerEvent, 'pointerType'>
	>;
	const keyboard =
		typeof pointerType === 'string'
			? pointerType === ''
			: event.clientX === 0 && event.clientY === 0;
	return keyboard
		? underButton(button ?? event.currentTarget)
		: { x: event.clientX, y: event.clientY };
};

/** Under a row's button, from its start: where the keyboard opens the row's menu. */
export const underButton = (button: Element): MenuPoint => {
	const box = button.getBoundingClientRect();
	const rtl = getComputedStyle(button).direction === 'rtl';
	return { x: rtl ? box.right : box.left, y: box.bottom };
};

/** A data attribute that is there or not, as the row's CSS reads it. */
export const flag = (on: boolean): '' | undefined => (on ? '' : undefined);

const MARK_PX = 12;

const VectorMark = () => (
	<span className="layer-preview-chip layer-preview-mark">
		<VectorIcon size={MARK_PX} />
	</span>
);

const CaretMark = ({ open }: Readonly<{ open: boolean }>) => {
	const Caret = open ? ChevronDownIcon : ICONS.chevronRight;
	return (
		<span className="layer-preview-chip layer-preview-caret" data-open={flag(open)}>
			<Caret size={MARK_PX} />
		</span>
	);
};

const RowPreview = ({
	document,
	layer,
	open,
}: Readonly<{ document: EditorDocument; layer: LayerInfo; open?: boolean }>) => (
	<LayerPreview document={document} target={{ layerId: layer.id }}>
		{open !== undefined && <CaretMark open={open} />}
		{layer.kind === 'vector' && <VectorMark />}
	</LayerPreview>
);

const disclosureLabel = (kind: LayerInfo['kind'], expanded: boolean): string => {
	if (kind === 'group') return expanded ? t('layers.collapse') : t('layers.expand');
	return expanded ? t('layers.collapseItems') : t('layers.expandItems');
};

const DisclosureSlot = ({
	document,
	layer,
	disclosure,
}: Readonly<{ document: EditorDocument; layer: LayerInfo; disclosure: Disclosure }>) => {
	if (disclosure === 'none') return null;
	if (disclosure === 'empty') {
		return (
			<span className="layer-folder">
				<FolderIcon className="layer-kind-icon" />
			</span>
		);
	}
	return (
		<IconButton
			icon={
				layer.kind === 'group' ? (
					<GroupToggleIcon open={disclosure.expanded} className="layer-kind-icon" />
				) : (
					<RowPreview document={document} layer={layer} open={disclosure.expanded} />
				)
			}
			label={disclosureLabel(layer.kind, disclosure.expanded)}
			expanded={disclosure.expanded}
			className="layer-disclosure"
			onClick={(event) => disclosure.onToggle(event.altKey)}
		/>
	);
};

const ClipMark = () => (
	<span className="layer-clip-mark" aria-hidden="true">
		↳
	</span>
);

/**
 * A line where a drop would go, over a row or under it, drawn in from the
 * left as deep as the place; a gap among a layer's items from where their
 * previews start, past the place of a layer's eye, so it reads as among the
 * items and not as a layer's gap at the same depth.
 */
export const DropLine = ({
	drop,
}: Readonly<{ drop: Readonly<{ at: 'before' | 'after'; depth: number; item?: boolean }> }>) => (
	<span
		className="layer-drop-line"
		data-at={drop.at}
		data-item={flag(drop.item === true)}
		aria-hidden="true"
		style={{ insetInlineStart: `calc(${drop.depth} * var(--space-l))` }}
	/>
);

const PickContent = ({
	document,
	row,
	withPreview,
	saySelected,
}: Readonly<{
	document: EditorDocument;
	row: Row;
	withPreview: boolean;
	saySelected: boolean;
}>) => {
	const { layer, index } = row;
	const clipped = layer.clipped === true;
	return (
		<>
			{clipped && withPreview && <ClipMark />}
			{withPreview && <RowPreview document={document} layer={layer} />}
			<span className="layer-name">{layerDisplayName(layer, index)}</span>
			{clipped && <span className="visually-hidden">{t('layers.clipped')}</span>}
			{saySelected && (
				<>
					{' '}
					<span className="visually-hidden">{t('layers.selected')}</span>
				</>
			)}
		</>
	);
};

export const LayerRow = ({
	document,
	row,
	isActive,
	isChosen,
	sayChosen,
	renaming,
	dragged,
	drop,
	disclosure,
	elementCount,
	onPick,
	onRename,
	onRenamed,
	onKeyDown,
	onMenu,
	pickDrag,
	gripDrag,
}: Readonly<{
	document: EditorDocument;
	row: Row;
	isActive: boolean;
	isChosen: boolean;
	sayChosen: boolean;
	renaming: boolean;
	dragged: boolean;
	drop: RowDrop | undefined;
	disclosure: Disclosure;
	elementCount: number | undefined;
	onPick: (event: MouseEvent<HTMLButtonElement>) => void;
	onRename: () => void;
	onRenamed: () => void;
	onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
	onMenu: (at: MenuPoint) => void;
	pickDrag: PointerHandlers;
	gripDrag: PointerHandlers;
}>) => {
	const { layer, index } = row;
	const shut =
		layer.kind === 'group' && typeof disclosure === 'object' && !disclosure.expanded
			? disclosure
			: undefined;
	const withPreview = layer.kind !== 'group' && disclosure === 'none';
	const pick = useRef<HTMLButtonElement>(null);
	const item = useRef<HTMLLIElement>(null);
	useRenameEnded(renaming, item, pick);
	return (
		<li
			ref={item}
			className="layer-row"
			data-layer-id={layer.id}
			data-depth={layer.depth}
			data-parent-id={layer.parentId}
			data-group={flag(layer.kind === 'group')}
			data-collapsed={flag(shut !== undefined)}
			data-top-layer={shut?.topLayer}
			data-active={flag(isActive)}
			data-selected={flag(isChosen)}
			data-hidden={flag(layer.hidden)}
			data-dragged={flag(dragged)}
			data-drop={drop?.at === 'into' ? 'into' : undefined}
			data-takes-items={flag(elementCount !== undefined)}
			data-item-count={elementCount}
			style={{ paddingInlineStart: `calc(${layer.depth} * var(--space-l))` }}
			onContextMenu={(event) => {
				if (renaming) return;
				event.preventDefault();
				if (event.target instanceof Element && event.target.closest('.layer-grip') !== null)
					return;
				onMenu(rowMenuPoint(event, pick.current));
			}}
		>
			<IconButton
				icon={layer.hidden ? <EyeOffIcon /> : <EyeIcon />}
				label={layer.hidden ? t('layers.show') : t('layers.hide')}
				onClick={() => document.execute(setLayerHidden(layer.id, !layer.hidden))}
			/>
			{layer.clipped === true && !withPreview && <ClipMark />}
			<DisclosureSlot document={document} layer={layer} disclosure={disclosure} />
			{renaming ? (
				<LayerNameField
					document={document}
					layer={layer}
					indexFromBottom={index}
					takeFocus
					onDone={onRenamed}
				/>
			) : (
				<button
					ref={pick}
					type="button"
					id={pickId(layer.id)}
					className="layer-pick"
					aria-current={isActive ? 'true' : undefined}
					onClick={onPick}
					onDoubleClick={onRename}
					onKeyDown={onKeyDown}
					{...pickDrag}
				>
					<PickContent
						document={document}
						row={row}
						withPreview={withPreview}
						saySelected={sayChosen && isChosen}
					/>
				</button>
			)}
			<IconButton
				icon={layer.locked ? <LockIcon /> : <UnlockIcon />}
				label={layer.locked ? t('layers.unlock') : t('layers.lock')}
				onClick={() => document.execute(setLayerLocked(layer.id, !layer.locked))}
			/>
			<span className="layer-grip" aria-hidden="true" {...gripDrag}>
				<GripIcon />
			</span>
			{drop !== undefined && drop.at !== 'into' && <DropLine drop={drop} />}
		</li>
	);
};

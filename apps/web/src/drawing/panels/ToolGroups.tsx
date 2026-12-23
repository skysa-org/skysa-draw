import type { LayerKind } from '@skysa/draw-core';
import { Fragment, useCallback, useState } from 'react';

import { ContextMenu, type MenuPoint } from '../../components/ui/ContextMenu.js';
import { ICONS } from '../../components/ui/icons.js';
import type { MenuItem } from '../../components/ui/Menu.js';
import { type Orientation, ToolBarRule } from '../../components/ui/ToolBar.js';
import { ToolButton } from '../../components/ui/ToolButton.js';
import { t } from '../../i18n/t.js';
import { shortcutLabel } from '../keys.js';
import {
	type BarMetrics,
	foldedGroups,
	groupOf,
	groupsFor,
	shownOf,
	type ToolGroup,
	type ToolGroupId,
} from '../tools/groups.js';
import { availableOn } from '../tools/index.js';
import type { Tool, ToolId } from '../tools/types.js';

const MENU_GAP_PX = 4;

const along = (orientation: Orientation, box: DOMRect | HTMLElement) =>
	box instanceof HTMLElement
		? orientation === 'horizontal'
			? box.offsetWidth
			: box.offsetHeight
		: orientation === 'horizontal'
			? box.width
			: box.height;

const measure = (box: HTMLElement, orientation: Orientation): BarMetrics | undefined => {
	const tool = box.querySelector<HTMLElement>('.tool-button');
	if (tool === null) return undefined;
	const rule = box.querySelector<HTMLElement>('.toolbar-rule');
	const style = getComputedStyle(box);
	const gap = Number.parseFloat(orientation === 'horizontal' ? style.columnGap : style.rowGap);
	return {
		room: orientation === 'horizontal' ? box.clientWidth : box.clientHeight,
		tool: along(orientation, tool),
		rule: rule === null ? 1 : along(orientation, rule),
		gap: Number.isFinite(gap) ? gap : 0,
	};
};

const useBarMetrics = (
	orientation: Orientation
): readonly [BarMetrics | undefined, (element: HTMLDivElement) => () => void] => {
	const [metrics, setMetrics] = useState<BarMetrics | undefined>(undefined);
	const ref = useCallback(
		(element: HTMLDivElement) => {
			if (typeof ResizeObserver !== 'function') return () => undefined;
			const update = () => {
				setMetrics(measure(element, orientation));
			};
			update();
			const observer = new ResizeObserver(update);
			observer.observe(element);
			return () => {
				observer.disconnect();
			};
		},
		[orientation]
	);
	return [metrics, ref];
};

const useLastOfGroups = (inHand: ToolId): Readonly<Partial<Record<ToolGroupId, ToolId>>> => {
	const [last, setLast] = useState<Readonly<Partial<Record<ToolGroupId, ToolId>>>>({});
	const group = groupOf(inHand);
	if (group !== undefined && last[group] !== inHand) setLast({ ...last, [group]: inHand });
	return last;
};

const menuPointFor = (button: HTMLElement, orientation: Orientation): MenuPoint => {
	const box = button.getBoundingClientRect();
	const rtl = getComputedStyle(button).direction === 'rtl';
	if (orientation === 'horizontal') return { x: rtl ? box.right : box.left, y: box.top };
	return { x: rtl ? box.left - MENU_GAP_PX : box.right + MENU_GAP_PX, y: box.top };
};

type Choose = (id: ToolId) => void;

const ToolFor = ({
	tool,
	inHand,
	layerKind,
	onChoose,
	onMenu,
}: Readonly<{
	tool: Tool;
	inHand: ToolId;
	layerKind: LayerKind | undefined;
	onChoose: Choose;
	onMenu?: (button: HTMLButtonElement) => void;
}>) => {
	const Icon = ICONS[tool.id];
	return (
		<ToolButton
			icon={<Icon />}
			label={t(`tools.${tool.id}`)}
			shortcut={shortcutLabel(tool.id)}
			pressed={tool.id === inHand}
			unavailable={!availableOn(tool, layerKind)}
			onClick={() => onChoose(tool.id)}
			onMenu={onMenu}
		/>
	);
};

const menuItems = (group: ToolGroup, inHand: ToolId, onChoose: Choose): readonly MenuItem[] =>
	group.tools.map((tool) => {
		const Icon = ICONS[tool.id];
		return {
			id: tool.id,
			label: t(`tools.${tool.id}`),
			icon: <Icon />,
			shortcut: shortcutLabel(tool.id),
			checked: tool.id === inHand,
			onSelect: () => onChoose(tool.id),
		};
	});

type Open = Readonly<{ group: ToolGroupId; at: MenuPoint }>;

export const ToolGroups = ({
	inHand,
	layerKind,
	orientation,
	onChoose,
}: Readonly<{
	inHand: ToolId;
	layerKind: LayerKind | undefined;
	orientation: Orientation;
	onChoose: Choose;
}>) => {
	const [metrics, box] = useBarMetrics(orientation);
	const last = useLastOfGroups(inHand);
	const [open, setOpen] = useState<Open | undefined>(undefined);
	const groups = groupsFor(layerKind, inHand);
	const folded = foldedGroups(groups, metrics);
	const openGroup = groups.find((group) => group.id === open?.group);
	return (
		<div ref={box} className="tool-groups">
			{groups.map((group, index) => (
				<Fragment key={group.id}>
					{index > 0 && <ToolBarRule orientation={orientation} />}
					{folded.has(group.id) ? (
						<ToolFor
							tool={shownOf(group, inHand, last[group.id])}
							inHand={inHand}
							layerKind={layerKind}
							onChoose={onChoose}
							onMenu={(button) =>
								setOpen({ group: group.id, at: menuPointFor(button, orientation) })
							}
						/>
					) : (
						group.tools.map((tool) => (
							<ToolFor
								key={tool.id}
								tool={tool}
								inHand={inHand}
								layerKind={layerKind}
								onChoose={onChoose}
							/>
						))
					)}
				</Fragment>
			))}
			<ContextMenu
				label={openGroup === undefined ? '' : t(`tools.groups.${openGroup.id}`)}
				items={openGroup === undefined ? [] : menuItems(openGroup, inHand, onChoose)}
				at={openGroup !== undefined && folded.has(openGroup.id) ? open?.at : undefined}
				onClose={() => setOpen(undefined)}
			/>
		</div>
	);
};

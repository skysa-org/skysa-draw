import '../../styles/shortcuts.css';

import { Panel } from '../../components/ui/Panel.js';
import { PanelHost } from '../../components/ui/PanelHost.js';
import type { Floating } from '../../components/ui/placement.js';
import { type MessageKey, t } from '../../i18n/t.js';
import {
	APP_ACTIONS,
	type AppAction,
	appShortcutFor,
	EDIT_ACTIONS,
	type EditAction,
	HELD_ACTIONS,
	type HeldAction,
	heldShortcutFor,
	shortcutFor,
	shortcutLabel,
	SHORTCUTS_KEY,
	TOOL_KEYS,
} from '../keys.js';
import type { ToolId } from '../tools/types.js';
import { IS_MAC } from '../viewport/pointer.js';

type SectionId = 'editing' | 'view' | 'selection' | 'layersAndColor';

type Row = Readonly<{ id: string; label: string; keys: string }>;

type Section = Readonly<{ id: string; title: string; rows: readonly Row[] }>;

const SHORTCUT_META = {
	undo: { section: 'editing', label: 'shortcuts.actions.undo' },
	redo: { section: 'editing', label: 'shortcuts.actions.redo' },
	delete: { section: 'editing', label: 'shortcuts.actions.delete' },
	duplicate: { section: 'editing', label: 'shortcuts.actions.duplicate' },
	commit: { section: 'editing', label: 'shortcuts.actions.commit' },
	escape: { section: 'editing', label: 'shortcuts.actions.escape' },
	fit: { section: 'view', label: 'shortcuts.actions.fit' },
	actualSize: { section: 'view', label: 'shortcuts.actions.actualSize' },
	zoomIn: { section: 'view', label: 'shortcuts.actions.zoomIn' },
	zoomOut: { section: 'view', label: 'shortcuts.actions.zoomOut' },
	toggleSnap: { section: 'view', label: 'shortcuts.actions.toggleSnap' },
	selectAll: { section: 'selection', label: 'shortcuts.actions.selectAll' },
	deselect: { section: 'selection', label: 'shortcuts.actions.deselect' },
	selectInverse: { section: 'selection', label: 'shortcuts.actions.selectInverse' },
	feather: { section: 'selection', label: 'shortcuts.actions.feather' },
	layerViaCut: { section: 'selection', label: 'shortcuts.actions.layerViaCut' },
	fillArea: { section: 'selection', label: 'shortcuts.actions.fillArea' },
	fillAreaStroke: { section: 'selection', label: 'shortcuts.actions.fillAreaStroke' },
	fillDialog: { section: 'selection', label: 'shortcuts.actions.fillDialog' },
	newLayer: { section: 'layersAndColor', label: 'shortcuts.actions.newLayer' },
	sizeDown: { section: 'layersAndColor', label: 'shortcuts.actions.sizeDown' },
	sizeUp: { section: 'layersAndColor', label: 'shortcuts.actions.sizeUp' },
	swapColors: { section: 'layersAndColor', label: 'shortcuts.actions.swapColors' },
	resetColors: { section: 'layersAndColor', label: 'shortcuts.actions.resetColors' },
} as const satisfies Record<EditAction, Readonly<{ section: SectionId; label: MessageKey }>>;

const HELD_META = {
	nudge: { section: 'editing', label: 'shortcuts.actions.nudge' },
	nudgeFar: { section: 'editing', label: 'shortcuts.actions.nudgeFar' },
	pan: { section: 'view', label: 'shortcuts.actions.pan' },
} as const satisfies Record<HeldAction, Readonly<{ section: SectionId; label: MessageKey }>>;

const APP_LABELS = {
	search: 'shortcuts.actions.search',
} as const satisfies Record<AppAction, MessageKey>;

const SECTION_ORDER = [
	{ id: 'editing', title: 'shortcuts.sections.editing' },
	{ id: 'view', title: 'shortcuts.sections.view' },
	{ id: 'selection', title: 'shortcuts.sections.selection' },
	{ id: 'layersAndColor', title: 'shortcuts.sections.layersAndColor' },
] as const satisfies readonly Readonly<{ id: SectionId; title: MessageKey }>[];

const TOOL_IDS_LIST = Object.keys(TOOL_KEYS) as readonly ToolId[];

const sectionsFor = (isMac: boolean): readonly Section[] => {
	const toolRows: readonly Row[] = TOOL_IDS_LIST.map((id) => ({
		id: `tool:${id}`,
		label: t(`tools.${id}`),
		keys: shortcutLabel(id),
	}));

	const editSections: readonly Section[] = SECTION_ORDER.map(({ id, title }) => ({
		id,
		title: t(title),
		rows: [
			...EDIT_ACTIONS.filter((action) => SHORTCUT_META[action].section === id).flatMap(
				(action) => {
					const keys = shortcutFor(action, isMac);
					return keys === undefined
						? []
						: [{ id: `edit:${action}`, label: t(SHORTCUT_META[action].label), keys }];
				}
			),
			...HELD_ACTIONS.filter((action) => HELD_META[action].section === id).map((action) => ({
				id: `held:${action}`,
				label: t(HELD_META[action].label),
				keys: heldShortcutFor(action, isMac),
			})),
		],
	})).filter((section) => section.rows.length > 0);

	const appRows: readonly Row[] = [
		...APP_ACTIONS.map((action) => ({
			id: `app:${action}`,
			label: t(APP_LABELS[action]),
			keys: appShortcutFor(action, isMac),
		})),
		{
			id: 'app:shortcuts',
			label: t('shortcuts.actions.shortcuts'),
			keys: SHORTCUTS_KEY,
		},
	];

	return [
		{ id: 'tools', title: t('shortcuts.sections.tools'), rows: toolRows },
		...editSections,
		{ id: 'app', title: t('shortcuts.sections.app'), rows: appRows },
	];
};

export const ShortcutsDialog = ({
	placement,
	open,
	onClose,
	isMac = IS_MAC,
}: Readonly<{
	placement: Floating;
	open: boolean;
	onClose: () => void;
	isMac?: boolean;
}>) => {
	const sections = sectionsFor(isMac);
	return (
		<PanelHost
			placement={placement}
			open={open}
			modal
			onClose={onClose}
			label={t('shortcuts.title')}
		>
			<Panel title={t('shortcuts.title')} onClose={onClose}>
				<div className="shortcuts-sections">
					{sections.map((section) => (
						<section
							key={section.id}
							className="shortcuts-section"
							aria-label={section.title}
						>
							<h3 className="shortcuts-heading">{section.title}</h3>
							<dl className="shortcuts-list">
								{section.rows.map((row) => (
									<div
										key={row.id}
										className="shortcuts-row"
										data-shortcut={row.id}
									>
										<dt className="shortcuts-label">{row.label}</dt>
										<dd className="shortcuts-key">
											<kbd>{row.keys}</kbd>
										</dd>
									</div>
								))}
							</dl>
						</section>
					))}
				</div>
			</Panel>
		</PanelHost>
	);
};

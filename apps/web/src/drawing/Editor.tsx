import { setTimer, useLatest } from '@skysa/client';
import {
	type Dispatch,
	type ReactNode,
	type RefObject,
	useEffect,
	useReducer,
	useRef,
	useState,
} from 'react';

import { DrawingView } from '../components/drawing/DrawingView.js';
import { OpenDrawingContext } from '../components/list/openDrawing.js';
import { MoveDrawingDialog } from '../components/sidebar/MoveDialog.js';
import { ApplyingProvider } from '../components/ui/Applying.js';
import type { MenuItem } from '../components/ui/Menu.js';
import { Notice } from '../components/ui/Notice.js';
import { Panel } from '../components/ui/Panel.js';
import { PanelHost } from '../components/ui/PanelHost.js';
import {
	LARGE_MIN_WIDTH,
	type SizeClass,
	useMinWidth,
	useSizeClass,
} from '../components/ui/sizeClass.js';
import { ToolBar } from '../components/ui/ToolBar.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { t } from '../i18n/t.js';
import { useDb } from '../store/database.js';
import type { DrawingRecord } from '../store/db.js';
import { getDrawing, renameDrawing } from '../store/drawings.js';
import { canvasBoxOf } from './document/crop.js';
import type { DocumentSnapshot, EditorDocument } from './document/model.js';
import { useDocumentSnapshot } from './document/useDocument.js';
import { type Placing, usePlacePicture } from './document/usePlacePicture.js';
import { useEditorKeys, useLibrarySearchKey } from './editorKeys.js';
import {
	activeLayerIn,
	type ColorSlot,
	type EditorAction,
	editorReducer,
	type EditorState,
	initialEditorState,
	type PanelId,
	selectedLayersIn,
	setOption,
} from './editorState.js';
import { ExportDialog } from './export/ExportDialog.js';
import { shortcutFor } from './keys.js';
import { ColorPanel } from './panels/ColorPanel.js';
import { FillDialog } from './panels/FillDialog.js';
import { useImageMenu } from './panels/imageMenu.js';
import { LayersPanel } from './panels/LayersPanel.js';
import { ModifyDialog } from './panels/ModifyDialog.js';
import { OptionsStrip } from './panels/OptionsStrip.js';
import { PropertiesPanel } from './panels/PropertiesPanel.js';
import { ShortcutsDialog } from './panels/ShortcutsDialog.js';
import { ToolButtons } from './panels/ToolButtons.js';
import { SELECTION_TOOLS, selectionModeOf, useSelectionActions } from './selectionActions.js';
import { arrangedIds, type Arrangement } from './tools/common/align.js';
import { arrangedCount } from './tools/common/arrange.js';
import { toolById } from './tools/index.js';
import type { AreaModify } from './tools/raster/areaOps.js';
import type { Region, Tool } from './tools/types.js';
import { TopBar } from './TopBar.js';
import type { ViewportHandle } from './types.js';
import { useDrawingPin } from './useDrawingPin.js';
import { useOpenDrawing } from './useOpenDrawing.js';
import { Viewport } from './Viewport.js';
import { NO_SELECTION } from './viewport/context.js';
import { IS_MAC } from './viewport/pointer.js';
import { createViewportSelection, useSelectionFacts } from './viewport/selectionState.js';

const NOTICE_MS = 3_000;

const step = (
	viewport: ViewportHandle | null,
	document: EditorDocument | undefined,
	way: 'undo' | 'redo'
): void => {
	if (viewport?.[way]() !== true) document?.[way]();
};

const useNoticeTimeout = (notice: EditorState['notice'], dispatch: Dispatch<EditorAction>) => {
	useEffect(
		() =>
			notice === undefined
				? undefined
				: setTimer(() => {
						dispatch({ type: 'clearNotice' });
					}, NOTICE_MS),
		[notice, dispatch]
	);
};

type FramePanelsProps = Readonly<{
	sizeClass: SizeClass;
	panel: PanelId | undefined;
	dockShown: boolean;
	onCloseDock: () => void;
	onClosePanel: () => void;
	layers: (onClose: () => void) => ReactNode;
	color: ReactNode;
	properties: ReactNode;
}>;

const FramePanels = ({
	sizeClass,
	panel,
	dockShown,
	onCloseDock,
	onClosePanel,
	layers,
	color,
	properties,
}: FramePanelsProps) => {
	if (sizeClass === 'expanded') {
		return (
			<>
				<div className="editor-dock">
					<PanelHost
						placement="dock"
						open={dockShown}
						onClose={onCloseDock}
						label={t('editor.panes.dock')}
					>
						{layers(onCloseDock)}
						{properties}
					</PanelHost>
				</div>
				<PanelHost
					placement="drawer"
					side="end"
					open={panel === 'color'}
					onClose={onClosePanel}
					label={t('editor.color.title')}
				>
					{color}
				</PanelHost>
			</>
		);
	}
	return (
		<PanelHost
			placement={sizeClass === 'compact' ? 'sheet' : 'drawer'}
			side="end"
			open={panel !== undefined}
			onClose={onClosePanel}
			label={panel === 'color' ? t('editor.color.title') : t('layers.title')}
		>
			{panel === 'color' ? color : layers(onClosePanel)}
		</PanelHost>
	);
};

type FrameProps = Readonly<{
	sizeClass: SizeClass;
	document: EditorDocument;
	snapshot: DocumentSnapshot;
	tool: Tool;
	state: EditorState;
	dispatch: Dispatch<EditorAction>;
	activeLayerId: string | undefined;
	notice: string | undefined;
	topBar: (imageItems: readonly MenuItem[]) => ReactNode;
	viewport: RefObject<ViewportHandle | null>;
	onScale: (scale: number) => void;
	placing: Placing;
}>;

const Frame = ({
	sizeClass,
	document,
	snapshot,
	tool,
	state,
	dispatch,
	activeLayerId,
	notice,
	topBar,
	viewport,
	onScale,
	placing,
}: FrameProps) => {
	const wide = useMinWidth(LARGE_MIN_WIDTH);
	const compact = sizeClass === 'compact';
	const expanded = sizeClass === 'expanded';
	const dockShown = expanded && (state.dockOpen ?? wide);
	const setColor = (which: ColorSlot, value: string) =>
		dispatch({ type: 'setColor', which, value });
	const closePanel = () => dispatch({ type: 'closePanel' });
	const notify = (message: string) => dispatch({ type: 'notify', message });
	const closeDock = () => dispatch({ type: 'setDockOpen', open: false });
	const [selection] = useState(createViewportSelection);
	const facts = useSelectionFacts(selection, snapshot, activeLayerId);
	const chosen = selectedLayersIn(snapshot.layers, state.selectedLayerIds, activeLayerId);
	const [modifying, setModifying] = useState<
		Readonly<{ region: Region | undefined; way?: AreaModify }> | undefined
	>(undefined);
	const [filling, setFilling] = useState<Region | undefined>(undefined);
	const dialogPlacement = compact ? 'sheet' : 'drawer';
	const image = useImageMenu({
		document,
		placement: dialogPlacement,
		busy: facts.transforming === true,
		notify,
	});
	const items = useSelectionActions(facts, (action) => viewport.current?.perform(action), IS_MAC);
	const selecting =
		facts.transforming === true ||
		(SELECTION_TOOLS.has(tool.id) && selectionModeOf(facts) !== 'nothing');
	const toggleLayers = () =>
		dispatch(
			expanded
				? { type: 'setDockOpen', open: !dockShown }
				: { type: 'togglePanel', panel: 'layers' }
		);

	const tools = (
		<ToolButtons
			tool={tool}
			layerKind={facts.layer?.kind}
			orientation={compact ? 'horizontal' : 'vertical'}
			fill={state.options.fill}
			stroke={state.options.stroke}
			colorsOpen={state.panel === 'color'}
			layersOpen={expanded ? dockShown : state.panel === 'layers'}
			dispatch={dispatch}
			onLayers={toggleLayers}
		/>
	);
	const align =
		tool.id === 'select'
			? {
					count: arrangedCount(
						arrangedIds(document.root, chosen, activeLayerId),
						facts.elements
					),
					onArrange: (arrangement: Arrangement) => viewport.current?.arrange(arrangement),
				}
			: undefined;
	const options = (
		<OptionsStrip
			tool={tool}
			options={state.options}
			onChange={(key, value) => dispatch(setOption(key, value))}
			actions={selecting ? items : []}
			align={align}
			transforming={facts.transforming === true}
		/>
	);
	const layers = (onClose: () => void) => (
		<LayersPanel
			document={document}
			snapshot={snapshot}
			activeLayerId={activeLayerId}
			selectedLayerIds={chosen}
			layerAnchor={state.layerAnchor}
			onActivate={(id) => dispatch({ type: 'setActiveLayer', id })}
			onSelectLayers={(choice) => dispatch({ type: 'selectLayers', selection: choice })}
			collapsedGroupIds={state.collapsedGroupIds}
			onCollapseGroups={(ids) => dispatch({ type: 'setCollapsedGroups', ids })}
			expandedLayerIds={state.expandedLayerIds}
			onExpandLayers={(ids) => dispatch({ type: 'setExpandedLayers', ids })}
			selectedElements={selection.elements}
			onSelectElements={(id, elements) => {
				dispatch({ type: 'selectInLayer', id });
				selection.elements.set(elements.length === 0 ? NO_SELECTION : elements);
			}}
			elementActions={items}
			withProperties={!expanded}
			onClose={onClose}
			onNotify={notify}
		/>
	);

	return (
		<main className="editor" data-size={sizeClass}>
			{topBar(image.items)}
			{!compact && (
				<ToolBar
					orientation="vertical"
					label={t('editor.panes.tools')}
					className="editor-rail"
				>
					{tools}
				</ToolBar>
			)}
			{!compact && options}
			<div className="editor-canvas" onDragOver={placing.onDragOver} onDrop={placing.onDrop}>
				<Viewport
					ref={viewport}
					document={document}
					tool={tool}
					options={state.options}
					layerId={activeLayerId}
					selectedLayerIds={chosen}
					selection={selection}
					onColor={setColor}
					onNotify={notify}
					onScale={onScale}
					onActivateLayer={(id) => dispatch({ type: 'setActiveLayer', id })}
					onSelectLayers={(choice) =>
						dispatch({ type: 'selectLayers', selection: choice })
					}
					onModify={(way) => setModifying({ region: selection.region.get(), way })}
					onFill={() => setFilling(selection.region.get())}
					onTool={(toolId) => dispatch({ type: 'setTool', toolId })}
					onOptions={(change) => dispatch({ type: 'setOptions', change })}
				/>
				<Notice message={notice} />
			</div>
			{compact && options}
			{compact && (
				<ToolBar
					orientation="horizontal"
					label={t('editor.panes.tools')}
					className="editor-tools"
				>
					{tools}
				</ToolBar>
			)}
			<FramePanels
				sizeClass={sizeClass}
				panel={state.panel}
				dockShown={dockShown}
				onCloseDock={closeDock}
				onClosePanel={closePanel}
				layers={layers}
				color={
					<ColorPanel
						options={state.options}
						recent={state.recentColors}
						onColor={setColor}
						onSwap={() => dispatch({ type: 'swapColors' })}
						onReset={() => dispatch({ type: 'resetColors' })}
						onClose={closePanel}
					/>
				}
				properties={
					<PropertiesPanel
						document={document}
						snapshot={snapshot}
						activeLayerId={activeLayerId}
					/>
				}
			/>
			<ModifyDialog
				placement={dialogPlacement}
				open={modifying !== undefined && modifying.region === facts.region}
				region={modifying?.region}
				way={modifying?.way}
				canvas={canvasBoxOf(document.root, document.size)}
				onApply={(region) => {
					if (region === undefined) {
						notify(t('selection.modify.nothingLeft'));
						return;
					}
					selection.region.set(region);
				}}
				onClose={() => setModifying(undefined)}
			/>
			<FillDialog
				placement={dialogPlacement}
				open={filling !== undefined && filling === facts.region}
				options={state.options}
				recent={state.recentColors}
				onApply={(spec) => viewport.current?.fillArea(spec)}
				onClose={() => setFilling(undefined)}
			/>
			{image.dialogs}
		</main>
	);
};

const StillFrame = ({
	sizeClass,
	title,
	text,
	notice,
	topBar,
}: Readonly<{
	sizeClass: SizeClass;
	title: string;
	text: string | undefined;
	notice: string | undefined;
	topBar: ReactNode;
}>) => (
	<main className="editor editor-still" data-size={sizeClass}>
		{topBar}
		<section className="editor-canvas" aria-label={t('editor.panes.canvas')}>
			{text !== undefined && <DrawingView text={text} title={title} />}
			<Notice message={notice} />
		</section>
	</main>
);

const NotFound = ({ onBack }: Readonly<{ onBack: () => void }>) => (
	<main className="editor editor-missing">
		<p>{t('editor.notFound')}</p>
		<button type="button" className="primary" onClick={onBack}>
			{t('editor.back')}
		</button>
	</main>
);

type EditorProps = Readonly<{
	id: string;
	onBack: () => void;
	onReplaced: (id: string) => void;
	onElsewhere?: (id: string) => void;
	library: ReactNode;
	drawer?: Readonly<{ open: boolean; setOpen: (open: boolean) => void }>;
	onSearch?: () => void;
	onDeleted?: (drawing: DrawingRecord, at: number) => void;
}>;

const useLibraryDrawer = (
	drawer: EditorProps['drawer'],
	own: boolean,
	dispatch: Dispatch<EditorAction>
) =>
	[
		drawer?.open ?? own,
		(open: boolean) => {
			if (drawer === undefined) dispatch({ type: 'setLibraryOpen', open });
			else drawer.setOpen(open);
		},
	] as const;

const useOpenedAnew = (id: string, dispatch: Dispatch<EditorAction>) => {
	const [openedId, setOpenedId] = useState(id);
	if (openedId !== id) {
		setOpenedId(id);
		dispatch({ type: 'setLibraryOpen', open: false });
		dispatch({ type: 'setCollapsedGroups', ids: [] });
		dispatch({ type: 'setExpandedLayers', ids: [] });
	}
};

const useKeptCopyTold = (
	keptCopy: Readonly<{ title: string }> | undefined,
	dispatch: Dispatch<EditorAction>
) => {
	const [toldCopy, setToldCopy] = useState<typeof keptCopy>(undefined);
	if (toldCopy !== keptCopy) {
		setToldCopy(keptCopy);
		if (keptCopy !== undefined)
			dispatch({ type: 'notify', message: t('editor.keptCopy', { title: keptCopy.title }) });
	}
};

const tabTitle = (title: string): string | undefined => {
	const app = import.meta.env.VITE_APP_NAME ?? '';
	if (title === '') return undefined;
	return app === '' ? title : t('editor.documentTitle', { title, app });
};

const EditorScreen = (props: EditorProps) => {
	const { id, onBack, onReplaced, onElsewhere, library, drawer, onDeleted } = props;
	const sizeClass = useSizeClass();
	const db = useDb();
	const {
		row,
		missing,
		document,
		unreadable,
		saving,
		keptCopy,
		connectionId,
		elsewhere,
		written,
		retrySave,
		remove,
		keptInDeleted,
		replacement,
	} = useOpenDrawing(id);
	const snapshot = useDocumentSnapshot(document);
	const [state, dispatch] = useReducer(editorReducer, initialEditorState);
	const [scale, setScale] = useState(1);
	const [exporting, setExporting] = useState(false);
	const [moving, setMoving] = useState(false);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	const pin = useDrawingPin(row);
	const viewport = useRef<ViewportHandle>(null);
	const pictureField = useRef<HTMLInputElement>(null);
	const activeLayerId = activeLayerIn(snapshot?.layers ?? [], state.activeLayerId);
	const placing = usePlacePicture(
		document,
		activeLayerId,
		(placed) => dispatch({ type: 'setActiveLayer', id: placed }),
		(message) => dispatch({ type: 'notify', message })
	);

	const [libraryOpen, setLibraryOpen] = useLibraryDrawer(drawer, state.libraryOpen, dispatch);

	useEditorKeys(document, viewport, dispatch, state.toolId, () => setShortcutsOpen(true));
	useLibrarySearchKey(props.onSearch, sizeClass === 'compact', onBack, () =>
		setLibraryOpen(true)
	);
	useNoticeTimeout(state.notice, dispatch);

	useOpenedAnew(id, dispatch);

	useKeptCopyTold(keptCopy, dispatch);

	const moveTo = useLatest(onReplaced);
	useEffect(() => {
		if (replacement === undefined) return;
		dispatch({
			type: 'notify',
			message: t('editor.keptDeleted', { title: replacement.title }),
		});
		moveTo()(replacement.id);
	}, [replacement, moveTo]);

	const leave = useLatest(() => {
		if (onElsewhere === undefined) onBack();
		else onElsewhere(id);
	});
	useEffect(() => {
		if (elsewhere) leave()();
	}, [elsewhere, leave]);

	const title = row?.title ?? '';
	useDocumentTitle(tabTitle(title));
	const fileActions =
		document === undefined
			? {}
			: {
					onExport: () => setExporting(true),
					onPlacePicture: () => pictureField.current?.click(),
				};
	const closeLibrary = () => setLibraryOpen(false);
	const zoomItems: readonly MenuItem[] = [
		{
			id: 'fit',
			label: t('editor.zoom.fit'),
			shortcut: shortcutFor('fit', IS_MAC),
			onSelect: () => viewport.current?.fit(),
		},
		{
			id: 'actual',
			label: t('editor.zoom.actual'),
			shortcut: shortcutFor('actualSize', IS_MAC),
			onSelect: () => viewport.current?.actualSize(),
		},
		{
			id: 'in',
			label: t('editor.zoom.in'),
			shortcut: shortcutFor('zoomIn', IS_MAC),
			onSelect: () => viewport.current?.zoomIn(),
		},
		{
			id: 'out',
			label: t('editor.zoom.out'),
			shortcut: shortcutFor('zoomOut', IS_MAC),
			onSelect: () => viewport.current?.zoomOut(),
		},
	];
	const deleteOpen = async () => {
		const at = performance.now();
		const shown = await getDrawing(db, id, { connectionId });
		const before = (await remove()) ?? shown;
		onBack();
		if (before !== undefined) onDeleted?.(await keptInDeleted(before), at);
	};
	const topBar = (imageItems: readonly MenuItem[] = []) => (
		<TopBar
			title={title}
			sizeClass={sizeClass}
			onBack={onBack}
			onOpenLibrary={() => setLibraryOpen(true)}
			canUndo={snapshot?.canUndo ?? false}
			canRedo={snapshot?.canRedo ?? false}
			onUndo={() => step(viewport.current, document, 'undo')}
			onRedo={() => step(viewport.current, document, 'redo')}
			saving={saving}
			onRetrySave={retrySave}
			zoomPercent={Math.round(scale * 100)}
			zoomItems={zoomItems}
			onRename={async (next) => {
				await written();
				await renameDrawing(db, id, next, { connectionId });
			}}
			onMove={row === undefined ? undefined : () => setMoving(true)}
			pin={pin}
			onDelete={deleteOpen}
			{...fileActions}
			onShortcuts={() => setShortcutsOpen(true)}
			imageItems={imageItems}
		/>
	);
	const libraryDrawer = sizeClass !== 'compact' && (
		<PanelHost
			placement="drawer"
			side="start"
			open={libraryOpen}
			onClose={closeLibrary}
			label={t('editor.library')}
		>
			<Panel title={t('editor.library')} onClose={closeLibrary} className="library-panel">
				<OpenDrawingContext value={{ id, remove: deleteOpen }}>
					{library}
				</OpenDrawingContext>
			</Panel>
		</PanelHost>
	);
	const dialogPlacement = sizeClass === 'compact' ? 'sheet' : 'drawer';
	const moveDialog = moving && row !== undefined && (
		<MoveDrawingDialog
			row={row}
			placement={dialogPlacement}
			onFailed={() => dispatch({ type: 'notify', message: t('folders.failed') })}
			onClose={() => setMoving(false)}
		/>
	);
	const shortcutsDialog = (
		<ShortcutsDialog
			placement={dialogPlacement}
			open={shortcutsOpen}
			onClose={() => setShortcutsOpen(false)}
		/>
	);
	const tool = toolById(state.toolId);

	if (missing && !elsewhere) return <NotFound onBack={onBack} />;

	if (
		row === undefined ||
		document === undefined ||
		snapshot === undefined ||
		tool === undefined
	) {
		return (
			<>
				<StillFrame
					sizeClass={sizeClass}
					title={title}
					text={unreadable ? row?.text : undefined}
					notice={unreadable ? t('editor.unreadable') : undefined}
					topBar={topBar()}
				/>
				{libraryDrawer}
				{moveDialog}
				{shortcutsDialog}
			</>
		);
	}

	return (
		<>
			<Frame
				sizeClass={sizeClass}
				document={document}
				snapshot={snapshot}
				tool={tool}
				state={state}
				dispatch={dispatch}
				activeLayerId={activeLayerId}
				notice={state.notice?.message}
				topBar={topBar}
				viewport={viewport}
				onScale={setScale}
				placing={placing}
			/>
			{libraryDrawer}
			{moveDialog}
			{shortcutsDialog}
			<ExportDialog
				document={document}
				title={title}
				open={exporting}
				onClose={() => setExporting(false)}
			/>
			<input
				ref={pictureField}
				type="file"
				accept="image/*"
				hidden
				tabIndex={-1}
				aria-label={t('editor.pictureFile')}
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = '';
					if (file !== undefined) placing.place(file);
				}}
			/>
		</>
	);
};

/**
 * The editor inside the frame's indicator (`components/ui/Applying.tsx`), so
 * the work on a whole layer or the drawing that takes a while, a picture
 * placed included, is done under it, over everything the editor has.
 */
export const Editor = (props: EditorProps) => (
	<ApplyingProvider>
		<EditorScreen {...props} />
	</ApplyingProvider>
);

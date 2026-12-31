import { useRouterState } from '@tanstack/react-router';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';

import { AccountPanel, returnPath } from '../../components/account/AccountPanel.js';
import { DrawingList } from '../../components/list/DrawingList.js';
import { DrawingSearchField } from '../../components/search/SearchField.js';
import { type LibraryPane, PathBar, type SearchControls } from '../../components/shell/PathBar.js';
import { Sidebar } from '../../components/sidebar/Sidebar.js';
import { SourcePanel } from '../../components/sources/SourcePanel.js';
import { SourceTabs } from '../../components/sources/SourceTabs.js';
import type { SizeClass } from '../../components/ui/sizeClass.js';
import { type DrawingRecord, drawingRef } from '../../store/db.js';
import type { DeletedFolder } from '../../store/folders.js';
import { useConnectedSources, useDrawing } from '../../store/hooks.js';
import { titleShown } from '../../store/titles.js';
import type { FoundDrawing } from '../../store/words.js';
import { inOrder, tabName } from '../../sync/account.js';
import { useNeedsReconnect } from '../../sync/runtime.js';

/** Where the library is drawn: the screen of its own, or the editor's drawer. */
export type LibraryPlace = 'screen' | 'drawer';

/**
 * Whether the library has its sources as tabs across the top (`SourceTabs`)
 * or as the path bar (`PathBar`): tabs only on its own screen on an expanded
 * window, since a drawer is a column however wide the window is.
 */
export const hasTabs = (place: LibraryPlace, sizeClass: SizeClass): boolean =>
	place === 'screen' && sizeClass === 'expanded';

const useSources = () => inOrder(useConnectedSources() ?? []);

const LibrarySearch = ({
	fieldRef,
	onDismiss,
	showing,
	sourceName,
	onFound,
}: Readonly<{
	fieldRef: RefObject<HTMLInputElement | null>;
	onDismiss?: () => void;
	showing: string | undefined;
	sourceName: (connectionId: string) => string | undefined;
	onFound: (drawing: FoundDrawing) => void;
}>) => {
	const [query, setQuery] = useState('');
	return (
		<DrawingSearchField
			query={query}
			onQuery={setQuery}
			fieldRef={fieldRef}
			showing={showing}
			sourceName={sourceName}
			onOpen={onFound}
			{...(onDismiss === undefined ? {} : { onDismiss })}
		/>
	);
};

const useDrawingName = (id: string | undefined): string | undefined => {
	const found = useDrawing(id ?? '');
	if (id === undefined || typeof found === 'string') return undefined;
	return titleShown(found.title);
};

/**
 * The library — the sources, the folders of the one showing, and the drawings
 * in the open folder — framed by the window's size class
 * (docs/ARCHITECTURE.md §7, "The interface"; docs/decisions/0009-the-sources-bar.md).
 * The frame reads the class and places each piece; none of them asks how wide
 * the window is.
 *
 * On its own screen on an expanded window, the sources are tabs across the top
 * with the search at the bar's end (`SourceTabs`), and the folders a column
 * down the side with the account panel of the source showing at its head,
 * then the drawings, then `aside`, the drawing pane. On a compact or medium
 * window, and in the editor's drawer on every size, the bar is the path
 * (`PathBar`): the source › the folder › the drawing open, the source's step
 * opening the sources and the folder's the tree, over the drawings, which
 * take the rest.
 *
 * A panel is put away once it has done what it was opened for: a source shown,
 * a folder opened. Which is open is the route's, `panel`, held in the history
 * entry (`panel.ts`), so Back puts it away. The search is the same field in both bars, asking every
 * source; `searchWanted` is the screen's `Mod+Shift+F` (`useSearchKey`), which
 * puts the cursor in it.
 */
export const Library = ({
	place,
	sizeClass,
	folderPath,
	openId,
	enterCode,
	searchWanted = false,
	onSearchTaken,
	panel,
	onPanel,
	onOpenFolder,
	onOpenDrawing,
	onDrawingDeleted,
	listTakesFocus,
	onListFocusTaken,
	onLeftOpenDrawing,
	onFolderDeleted,
	onFound,
	aside,
}: Readonly<{
	place: LibraryPlace;
	sizeClass: SizeClass;
	folderPath: string;
	openId?: string | undefined;
	enterCode: number;
	searchWanted?: boolean;
	onSearchTaken?: () => void;
	panel: LibraryPane | null;
	onPanel: (panel: LibraryPane | null, how?: Readonly<{ inPlace?: boolean }>) => void;
	onOpenFolder: (path: string) => void;
	onOpenDrawing: (id: string) => void;
	onDrawingDeleted?: (drawing: DrawingRecord) => void;
	listTakesFocus?: boolean;
	onListFocusTaken?: () => void;
	onLeftOpenDrawing?: () => void;
	onFolderDeleted?: (deleted: DeletedFolder) => void;
	onFound: (drawing: FoundDrawing) => void;
	aside?: ReactNode;
}>) => {
	const tabs = hasTabs(place, sizeClass);
	const returnTo = returnPath(useRouterState({ select: (state) => state.location.href }));
	const sources = useSources();
	const showing = sources.find((source) => source.active);
	const reconnect = useNeedsReconnect();
	const drawingName = useDrawingName(openId);
	const fieldRef = useRef<HTMLInputElement>(null);
	const [accountIn, setAccountIn] = useState<HTMLDivElement | null>(null);

	const codeWas = useRef(place === 'screen' ? 0 : enterCode);
	useEffect(() => {
		if (enterCode <= codeWas.current) return;
		codeWas.current = enterCode;
		if (!tabs) onPanel('sources', { inPlace: true });
	}, [enterCode, tabs, onPanel]);

	useEffect(() => {
		if (!tabs || !searchWanted) return;
		onSearchTaken?.();
		fieldRef.current?.focus();
	}, [tabs, searchWanted, onSearchTaken]);

	const sourceName = (connectionId: string): string | undefined => {
		if (sources.length < 2) return undefined;
		const source = sources.find((each) => each.connectionId === connectionId);
		return source === undefined ? undefined : tabName(source, sources);
	};
	const search = (controls?: SearchControls) => (
		<LibrarySearch
			fieldRef={controls?.fieldRef ?? fieldRef}
			{...(controls === undefined ? {} : { onDismiss: controls.onDismiss })}
			showing={
				openId === undefined || showing === undefined
					? undefined
					: drawingRef({ connectionId: showing.connectionId, id: openId })
			}
			sourceName={sourceName}
			onFound={onFound}
		/>
	);

	const sidebar = (head?: ReactNode) => (
		<Sidebar
			folderPath={folderPath}
			head={head}
			onFolderDeleted={onFolderDeleted}
			onOpen={onOpenFolder}
		/>
	);
	const list = (
		<DrawingList
			folderPath={folderPath}
			openId={openId}
			onOpen={onOpenDrawing}
			onDeleted={onDrawingDeleted}
			takeFocus={listTakesFocus}
			onFocusTaken={onListFocusTaken}
			onLeftOpen={onLeftOpenDrawing}
		/>
	);

	if (tabs) {
		return (
			<div className="library" data-layout="tabs">
				<SourceTabs
					returnTo={returnTo}
					enterCode={enterCode}
					account={(slot) => <AccountPanel slot={slot} />}
					accountIn={accountIn}
					search={search()}
				/>
				<div className="library-panes">
					{sidebar(<div className="sidebar-account" ref={setAccountIn} />)}
					{list}
					{aside}
				</div>
			</div>
		);
	}

	return (
		<div className="library" data-layout="path" data-place={place}>
			<PathBar
				source={
					showing === undefined
						? undefined
						: {
								source: showing,
								name: tabName(showing, sources),
								reconnect,
							}
				}
				folderPath={folderPath}
				drawing={drawingName}
				panel={panel}
				onPanel={onPanel}
				panels={{
					sources: (
						<SourcePanel
							returnTo={returnTo}
							enterCode={enterCode}
							account={(slot) => <AccountPanel slot={slot} />}
						/>
					),
					folders: sidebar(),
				}}
				search={search}
				searchBeside={place === 'screen' && sizeClass === 'medium'}
				searchWanted={searchWanted}
				{...(onSearchTaken === undefined ? {} : { onSearchTaken })}
			/>
			<div className="library-panes">{list}</div>
		</div>
	);
};

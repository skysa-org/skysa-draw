import { ENTITLEMENT_CODES } from '@skysa/protocol';
import { normalizePath, parentPath, ROOT } from '@skysa/storage';
import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useCallback, useState } from 'react';
import { z } from 'zod';

import { AccountProvider } from '../components/account/AccountPanel.js';
import { useSearchKey } from '../components/search/useSearchKey.js';
import { ConnectNotice } from '../components/shell/ConnectNotice.js';
import { DeletedNotice } from '../components/shell/DeletedNotice.js';
import { ErrorScreen } from '../components/shell/ErrorScreen.js';
import { KeptNotice } from '../components/shell/KeptNotice.js';
import { NoticesProvider, useNotices } from '../components/ui/notices.js';
import { PlacementProvider } from '../components/ui/placement.js';
import { useSizeClass } from '../components/ui/sizeClass.js';
import { ToastStack } from '../components/ui/Toast.js';
import { Editor } from '../drawing/Editor.js';
import { t } from '../i18n/t.js';
import { useShowing } from '../store/hooks.js';
import {
	CONNECT_OUTCOMES,
	useCodeAskedAgain,
	useConnectNotice,
	useEnterCode,
} from './-home/connectNotice.js';
import { useKeepOnInstall } from './-home/keepOnInstall.js';
import { hasTabs, Library, type LibraryPlace } from './-home/Library.js';
import { useLayers } from './-home/panel.js';
import { namesPlace, type Place } from './-home/place.js';
import { useAddress } from './-home/useAddress.js';
import { useOpenPlace } from './-home/useOpenPlace.js';
import { useUndoDelete } from './-home/useUndoDelete.js';

const searchSchema = z.object({
	connect: z.enum(CONNECT_OUTCOMES).optional().catch(undefined),
	code: z.enum(ENTITLEMENT_CODES).optional().catch(undefined),
	enter: z.literal('code').optional().catch(undefined),
});

const HomeContent = () => {
	const { connect, code, enter } = Route.useSearch();
	const notices = useNotices();
	const showing = useShowing();
	const { place, settled, go } = useAddress(showing);
	const layers = useLayers();
	const folderPath = !settled || place.folder === undefined ? ROOT : normalizePath(place.folder);
	const d = settled ? place.drawing : undefined;
	const here = (next: Omit<Place, 'source'>): Place => ({ source: showing, ...next });
	const sizeClass = useSizeClass();
	const { connectNotice, dismissConnect } = useConnectNotice(connect, code);
	useCodeAskedAgain(connect);
	const enterCode = useEnterCode(enter);
	useKeepOnInstall();
	useOpenPlace(place.source, folderPath, namesPlace(place), (folder) => {
		void go(here({ folder }), { replace: true });
	});
	const undoing = useUndoDelete(({ folder, drawing }) => {
		void go(here({ folder, drawing }), { replace: true });
	});

	const [searchWanted, setSearchWanted] = useState(false);
	const askSearch = useCallback(() => setSearchWanted(true), []);
	const searchTaken = useCallback(() => setSearchWanted(false), []);
	const [listTakesFocus, setListTakesFocus] = useState(false);
	const listFocusTaken = useCallback(() => setListTakesFocus(false), []);
	const leftOpenDrawing = useCallback(() => setListTakesFocus(true), []);
	useSearchKey(d === undefined ? askSearch : undefined);

	const library = (place: LibraryPlace, aside?: ReactNode) => (
		<Library
			place={place}
			sizeClass={sizeClass}
			folderPath={folderPath}
			openId={d}
			enterCode={enterCode}
			searchWanted={searchWanted}
			onSearchTaken={searchTaken}
			onDrawingDeleted={(drawing) => undoing.wasDeleted({ kind: 'drawing', drawing })}
			listTakesFocus={listTakesFocus && d === undefined}
			onListFocusTaken={listFocusTaken}
			onLeftOpenDrawing={leftOpenDrawing}
			onFolderDeleted={(folder) => undoing.wasDeleted({ kind: 'folder', folder })}
			panel={layers.pane}
			onPanel={layers.setPane}
			onOpenFolder={(path) => {
				notices.moveOn();
				void go(here({ folder: path }));
			}}
			onOpenDrawing={(id) => {
				notices.moveOn();
				void go(here({ folder: folderPath, drawing: id }));
			}}
			onFound={(drawing) => {
				notices.moveOn();
				void go({
					source: drawing.connectionId,
					folder: parentPath(drawing.path),
					drawing: drawing.id,
				});
			}}
			aside={aside}
		/>
	);

	const screen =
		d === undefined ? (
			<main className="home" data-size={sizeClass}>
				{library(
					'screen',
					hasTabs('screen', sizeClass) ? (
						<section className="drawing-view" aria-label={t('shell.panes.drawing')}>
							<p className="pane-empty">{t('drawings.nothingOpen')}</p>
						</section>
					) : undefined
				)}
			</main>
		) : (
			<Editor
				id={d}
				library={library('drawer')}
				drawer={{ open: layers.drawer, setOpen: layers.setDrawer }}
				onSearch={askSearch}
				onBack={() => {
					notices.moveOn();
					void go(here({ folder: folderPath }));
				}}
				onElsewhere={(id) => {
					if (place.drawing === id)
						void go(here({ folder: folderPath }), { replace: true });
				}}
				onDeleted={(drawing, at) => undoing.wasDeleted({ kind: 'drawing', drawing }, at)}
				onReplaced={(id) => {
					void go(here({ folder: folderPath, drawing: id }), { replace: true });
				}}
			/>
		);

	return (
		<AccountProvider>
			<PlacementProvider value={sizeClass === 'compact' ? 'sheet' : 'drawer'}>
				{screen}
				<ToastStack>
					<ConnectNotice notice={connectNotice} onDismiss={dismissConnect} />
					{undoing.notice === undefined ? (
						d === undefined && <KeptNotice />
					) : (
						<DeletedNotice
							key={undoing.notice.key}
							message={undoing.notice.message}
							error={undoing.notice.error}
							keep={undoing.notice.error !== undefined}
							onUndo={undoing.undo}
							onDismiss={undoing.dismiss}
						/>
					)}
				</ToastStack>
			</PlacementProvider>
		</AccountProvider>
	);
};

const Home = () => (
	<NoticesProvider>
		<HomeContent />
	</NoticesProvider>
);

export const Route = createFileRoute('/')({
	component: Home,
	validateSearch: searchSchema,
	errorComponent: ErrorScreen,
});

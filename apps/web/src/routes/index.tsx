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
import { PlacementProvider } from '../components/shell/placement.js';
import { useSizeClass } from '../components/ui/sizeClass.js';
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

/**
 * The one route: the library — the sources, the folders and the drawings in
 * the open folder — and, when a drawing is open, the editor filling the
 * window with the library in a drawer (docs/ARCHITECTURE.md §7, "The
 * interface"). Where the user is is in the hash (`-home/place.ts`), so a link
 * opens it, Back and Forward step through it, and no folder's name reaches the
 * server: `/#c1/Work/<id>`. What is open over it, the drawer and the path
 * bar's panels, is in the history entry (`-home/panel.ts`), so Back puts it
 * away.
 *
 * The query is for the messages other pages leave: what the way back from
 * connecting storage says (`?connect=ok`, or a reason, with `&code=` for an
 * operator's no), and the operator's page asking for the code field
 * (`?enter=code`). Each is read once and taken out of the query
 * (`-home/connectNotice.ts`). A link from before the hash, `?f=&d=`, is put
 * into it before the router reads the address (`upgradeLegacyAddress`, in
 * `main.tsx`).
 */
const searchSchema = z.object({
	/** How connecting storage went, on the way back from the provider. */
	connect: z.enum(CONNECT_OUTCOMES).optional().catch(undefined),
	/** The kind of no an operator's policy gave a connect. */
	code: z.enum(ENTITLEMENT_CODES).optional().catch(undefined),
	/** The operator's page sending the user back to type a code. */
	enter: z.literal('code').optional().catch(undefined),
});

const Home = () => {
	const { connect, code, enter } = Route.useSearch();
	const showing = useShowing();
	const { place, settled, go } = useAddress(showing);
	const layers = useLayers();
	// Until the address is the source showing's, what it names is another
	// source's: the library shows the top of the one showing meanwhile, which
	// keeps it, and what is in it, in place through a tab's switch.
	const folderPath = !settled || place.folder === undefined ? ROOT : normalizePath(place.folder);
	const d = settled ? place.drawing : undefined;
	/** A place in the source showing, the open folder kept unless it says. */
	const here = (next: Omit<Place, 'source'>): Place => ({ source: showing, ...next });
	// The frame reads the size class, and says where a panel the library
	// opens floats: a sheet from the bottom on a phone, a drawer elsewhere.
	const sizeClass = useSizeClass();
	const { connectNotice, dismissConnect } = useConnectNotice(connect, code);
	useCodeAskedAgain(connect);
	const enterCode = useEnterCode(enter);
	useKeepOnInstall();
	// The folder open last in the source showing, where the address names no place.
	useOpenPlace(place.source, folderPath, namesPlace(place), (folder) => {
		void go(here({ folder }), { replace: true });
	});
	const undoing = useUndoDelete(({ folder, drawing }) => {
		void go(here({ folder, drawing }), { replace: true });
	});

	// `Mod+Shift+F` asked for the search, until the field that has it takes it.
	const [searchWanted, setSearchWanted] = useState(false);
	const askSearch = useCallback(() => setSearchWanted(true), []);
	const searchTaken = useCallback(() => setSearchWanted(false), []);
	// The library's own screen hears the key; the editor hears it for its drawer.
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
			onFolderDeleted={(folder) => undoing.wasDeleted({ kind: 'folder', folder })}
			panel={layers.pane}
			onPanel={layers.setPane}
			onOpenFolder={(path) => {
				// Away from the drawing open, if one is: the owner is deciding (#61).
				void go(here({ folder: path }));
			}}
			onOpenDrawing={(id) => {
				void go(here({ folder: folderPath, drawing: id }));
			}}
			onFound={(drawing) => {
				// Where it is: a search crosses every folder, and every source.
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
					void go(here({ folder: folderPath }));
				}}
				onElsewhere={(id) => {
					// The address follows the source showing on its own
					// (`useAddress`), which takes the drawing with it; this is
					// only for a drawing that went with the address still
					// naming it. One opened from the new source meanwhile stays.
					if (place.drawing === id)
						void go(here({ folder: folderPath }), { replace: true });
				}}
				onDeleted={(drawing, at) => undoing.wasDeleted({ kind: 'drawing', drawing }, at)}
				onReplaced={(id) => {
					// In place of the drawing deleted from under its edits, which
					// a step back would only find not here.
					void go(here({ folder: folderPath, drawing: id }), { replace: true });
				}}
			/>
		);

	// Around both screens, so what the account has to go on doing — taking up
	// the credential the way back from the provider brought — goes on whether
	// or not the library, and the account panel in it, is on screen.
	return (
		<AccountProvider>
			<PlacementProvider value={sizeClass === 'compact' ? 'sheet' : 'drawer'}>
				{screen}
				<ConnectNotice notice={connectNotice} onDismiss={dismissConnect} />
				{undoing.notice !== undefined && (
					<DeletedNotice
						// A second delete is a new notice with a new clock.
						key={undoing.notice.key}
						message={undoing.notice.message}
						error={undoing.notice.error}
						keep={undoing.notice.error !== undefined}
						onUndo={undoing.undo}
						onDismiss={undoing.dismiss}
					/>
				)}
			</PlacementProvider>
		</AccountProvider>
	);
};

export const Route = createFileRoute('/')({
	component: Home,
	validateSearch: searchSchema,
	errorComponent: ErrorScreen,
});

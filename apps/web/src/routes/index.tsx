import { basename, ENTITLEMENT_CODES, normalizePath, ROOT } from '@skysa/draw-core';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { AccountProvider } from '../components/account/AccountPanel.js';
import { DrawingList } from '../components/list/DrawingList.js';
import { ConnectNotice } from '../components/shell/ConnectNotice.js';
import { ErrorScreen } from '../components/shell/ErrorScreen.js';
import { PlacementProvider } from '../components/shell/placement.js';
import { Sidebar } from '../components/sidebar/Sidebar.js';
import { FolderIcon } from '../components/ui/icons.js';
import { Panel } from '../components/ui/Panel.js';
import { PanelHost } from '../components/ui/PanelHost.js';
import { useSizeClass } from '../components/ui/sizeClass.js';
import { Editor } from '../drawing/Editor.js';
import { t } from '../i18n/t.js';
import { useDb } from '../store/database.js';
import { createDrawing } from '../store/drawings.js';
import { useActiveConnectionId } from '../store/hooks.js';
import { rememberOpen, resolveLastOpen } from '../store/lastOpen.js';
import {
	CONNECT_OUTCOMES,
	useCodeAskedAgain,
	useConnectNotice,
	useEnterCode,
} from './-home/connectNotice.js';

/**
 * The one route: the library — the sources, the folders and the drawings in
 * the open folder — and, when a drawing is open, the editor filling the
 * window with the library in a drawer (docs/ARCHITECTURE.md §7, "The
 * interface"). What is open is in the query, so a link opens it and the
 * service worker answers it with the shell (`pwa.ts`): `/?f=Work&d=<id>`.
 *
 * And what the way back from connecting storage says (`?connect=ok`, or a
 * reason, with `&code=` for an operator's no), and the operator's page asking
 * for the code field (`?enter=code`). Each is read once and taken out of the
 * query (`-home/connectNotice.ts`).
 */
const searchSchema = z.object({
	/** The open folder's path; the root when absent. */
	f: z.string().optional().catch(undefined),
	/** The open drawing's id. */
	d: z.string().optional().catch(undefined),
	/** How connecting storage went, on the way back from the provider. */
	connect: z.enum(CONNECT_OUTCOMES).optional().catch(undefined),
	/** The kind of no an operator's policy gave a connect. */
	code: z.enum(ENTITLEMENT_CODES).optional().catch(undefined),
	/** The operator's page sending the user back to type a code. */
	enter: z.literal('code').optional().catch(undefined),
});

const Home = () => {
	const { f, d, connect, code, enter } = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const db = useDb();
	const connectionId = useActiveConnectionId();
	const folderPath = f === undefined ? ROOT : normalizePath(f);
	// The frame reads the size class, and says where a panel the library
	// opens floats: a sheet from the bottom on a phone, a drawer elsewhere.
	const sizeClass = useSizeClass();
	const compact = sizeClass === 'compact';
	const [sidebarOpen, setSidebarOpen] = useState(false);
	const { connectNotice, dismissConnect } = useConnectNotice(connect, code);
	useCodeAskedAgain(connect);
	const enterCode = useEnterCode(enter);

	// Resume the last-opened drawing or folder once per active source when
	// landing on `/` with no query parameters.
	const resumedFor = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (connectionId === undefined) return;
		if (resumedFor.current === connectionId) return;
		resumedFor.current = connectionId;
		if (f !== undefined || d !== undefined || connect !== undefined || enter !== undefined) {
			return;
		}
		void resolveLastOpen(db, connectionId).then((resolved) => {
			if (resolved.drawingId !== undefined) {
				void navigate({
					search:
						resolved.folder === ROOT
							? { d: resolved.drawingId }
							: { f: resolved.folder, d: resolved.drawingId },
					replace: true,
				});
				return;
			}
			if (resolved.folder !== ROOT) {
				void navigate({ search: { f: resolved.folder }, replace: true });
			}
		});
	}, [db, connectionId, f, d, connect, enter, navigate]);

	// Persist direct URL visits to a folder or drawing.
	useEffect(() => {
		if (connectionId === undefined) return;
		if (f === undefined && d === undefined) return;
		void rememberOpen(db, folderPath, d, connectionId);
	}, [db, connectionId, f, d, folderPath]);

	const openFolder = (path: string) => {
		setSidebarOpen(false);
		if (connectionId !== undefined) void rememberOpen(db, path, undefined, connectionId);
		void navigate({ search: path === ROOT ? {} : { f: path } });
	};

	const openDrawing = (id: string) => {
		if (connectionId !== undefined) void rememberOpen(db, folderPath, id, connectionId);
		void navigate({ search: (previous) => ({ ...previous, d: id }) });
	};

	const leaveDrawing = () => {
		if (connectionId !== undefined) void rememberOpen(db, folderPath, undefined, connectionId);
		void navigate({ search: ({ d: _gone, ...rest }) => rest });
	};

	const createNewDrawing = () => {
		void createDrawing(db, { title: t('drawings.untitled'), folderPath }).then((made) =>
			openDrawing(made.id)
		);
	};

	const sidebar = <Sidebar folderPath={folderPath} enterCode={enterCode} onOpen={openFolder} />;

	const drawingList = (
		<DrawingList
			folderPath={folderPath}
			openId={d}
			onOpen={openDrawing}
			onDeleted={(deletedId) => {
				if (deletedId === d) leaveDrawing();
			}}
		/>
	);

	const library = (
		<>
			{sidebar}
			{drawingList}
		</>
	);

	const folderLabel = folderPath === ROOT ? t('folders.all') : basename(folderPath);

	const homeScreen = compact ? (
		<main className="home" data-size="compact">
			<header className="home-bar">
				<button
					type="button"
					className="ghost home-folder-switcher"
					aria-label={t('shell.openSourcesAndFolders')}
					onClick={() => setSidebarOpen(true)}
				>
					<FolderIcon size={20} />
					<span className="home-folder-name">{folderLabel}</span>
				</button>
			</header>
			{drawingList}
			<PanelHost
				placement="drawer"
				side="start"
				open={sidebarOpen}
				onClose={() => setSidebarOpen(false)}
				label={t('shell.openSourcesAndFolders')}
			>
				<Panel title={t('shell.panes.folders')} onClose={() => setSidebarOpen(false)}>
					{sidebar}
				</Panel>
			</PanelHost>
		</main>
	) : (
		<main className="home" data-size={sizeClass}>
			{library}
			<section className="drawing-view" aria-label={t('shell.panes.drawing')}>
				<div className="pane-empty-state">
					<p className="pane-empty">{t('drawings.nothingOpen')}</p>
					<button type="button" className="primary" onClick={createNewDrawing}>
						{t('drawings.new')}
					</button>
				</div>
			</section>
		</main>
	);

	const screen =
		d === undefined ? (
			homeScreen
		) : (
			<Editor
				id={d}
				library={library}
				onBack={leaveDrawing}
				onReplaced={(id) => {
					// In place of the drawing deleted from under its edits, which
					// a step back would only find not here.
					if (connectionId !== undefined) {
						void rememberOpen(db, folderPath, id, connectionId);
					}
					void navigate({
						search: (previous) => ({ ...previous, d: id }),
						replace: true,
					});
				}}
			/>
		);

	// Around both screens, so what the account has to go on doing — taking up
	// the credential the way back from the provider brought — goes on whether
	// or not the library, and the account panel in it, is on screen.
	return (
		<AccountProvider>
			<PlacementProvider value={compact ? 'sheet' : 'drawer'}>
				{screen}
				<ConnectNotice notice={connectNotice} onDismiss={dismissConnect} />
			</PlacementProvider>
		</AccountProvider>
	);
};

export const Route = createFileRoute('/')({
	component: Home,
	validateSearch: searchSchema,
	errorComponent: ErrorScreen,
});

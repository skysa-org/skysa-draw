import { api, type ApiClient, type SyncScheduler } from '@skysa/client';
import { type ReactNode, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { t } from '../../i18n/t.js';
import { type ConnectedSource, showConnection } from '../../store/connection.js';
import { useDb } from '../../store/database.js';
import { LOCAL_CONNECTION_ID } from '../../store/db.js';
import { tabName } from '../../sync/account.js';
import { useNeedsReconnect } from '../../sync/runtime.js';
import { IconButton } from '../ui/IconButton.js';
import { AddIcon } from '../ui/icons.js';
import { AddSource } from './AddSource.js';
import { ProviderIcon, sourceKind } from './ProviderIcon.js';
import { RenameField } from './RenameField.js';
import { ShownSourceName, sourceLabel, storeSourceName } from './SourceName.js';
import type { AccountSlot } from './SourcePanel.js';
import { useRenameFocus } from './useRenameFocus.js';
import { useSourceChoices } from './useSourceChoices.js';

/**
 * The sources as tabs across the top of the library, on an expanded window
 * (docs/ARCHITECTURE.md §7, "The interface"; docs/decisions/0009-the-sources-bar.md):
 * a tab for this device's drawings and one for each account connected, the
 * one showing marked as the folder open is (`aria-current`), the `+` that
 * connects another (`AddSource`), and the search field at the bar's end.
 * Ported from skysa-notes' `components/sources/SourceTabs.tsx` (at 2e8d6a3).
 *
 * A tab shows its source by `showConnection`, as a row of `SourcePanel` does,
 * the one way a source comes to show. The showing tab ends in its `⋯`, the
 * account panel's own (`AccountSlot.menuIn`), which renames it, its row
 * becoming the field, as in the list; another source's actions are its own
 * once it is showing. The account panel itself is not the bar's to place:
 * it is drawn into `accountIn`, which the frame puts at the head of the
 * folders' column.
 *
 * `nav` and `aria-current`, not `role="tablist"`, as in skysa-notes: the
 * ARIA tab pattern owes arrow keys, a roving `tabindex` and a panel the tab
 * controls, and the "panel" here is the whole library. A row of places, with
 * the one the user is at marked, is what this is.
 */
export const SourceTabs = ({
	client = api,
	sync,
	returnTo,
	navigate,
	enterCode,
	account,
	accountIn = null,
	search,
}: Readonly<{
	client?: Pick<ApiClient, 'config' | 'startConnect' | 'checkConnectCode'>;
	/** Whether the showing source needs connecting again, which its mark shows. */
	sync?: Pick<SyncScheduler, 'status' | 'subscribe'>;
	/** Where the provider's callback should send the browser back to. */
	returnTo: string;
	/** Seam for tests: jsdom has no navigation. */
	navigate?: (url: string) => void;
	/** How many times the app's URL has asked for the code field (`useEnterCode`). */
	enterCode?: number;
	/** The account panel of the source showing, drawn into `accountIn`. */
	account?: (slot: AccountSlot) => ReactNode;
	/** Where the account panel goes; nowhere while it is `null`. */
	accountIn?: HTMLElement | null;
	/** The search field, at the bar's end: it asks every source, so it is beside them all. */
	search?: ReactNode;
}>) => {
	const db = useDb();
	const choices = useSourceChoices(client);
	const { ordered } = choices;
	const reconnect = useNeedsReconnect(sync);
	// State rather than a ref, as in `SourcePanel`: the account panel draws its
	// menu into this, and has to be drawn again once it is there.
	const [actions, setActions] = useState<HTMLSpanElement | null>(null);
	const [renaming, setRenaming] = useState(false);
	const list = useRef<HTMLUListElement>(null);
	const focusBack = useRenameFocus(list);
	const showing = ordered.find((source) => source.active);
	const name = showing === undefined ? '' : tabName(showing, ordered);

	const tab = (source: ConnectedSource) => {
		const tabWords = tabName(source, ordered);
		const alert = source.active && reconnect;
		const mark = <ProviderIcon kind={sourceKind(source)} alert={alert} />;
		if (source.active && renaming) {
			return (
				<RenameField
					name={tabWords}
					mark={mark}
					className="source-tab source-rename"
					onDone={(chosen, focusMoved) => {
						if (focusMoved) setRenaming(false);
						else
							focusBack(source.connectionId, () => {
								setRenaming(false);
							});
						storeSourceName(db, source.connectionId, tabWords, chosen);
					}}
				/>
			);
		}
		return (
			<>
				<button
					type="button"
					className="source-tab"
					data-source={source.connectionId}
					aria-label={sourceLabel(source, tabWords, alert)}
					{...(alert ? { title: sourceLabel(source, tabWords, alert) } : {})}
					{...(source.active ? { 'aria-current': 'true' as const } : {})}
					onClick={() => {
						if (!source.active) void showConnection(db, source.connectionId);
					}}
				>
					{mark}
					{/* A hidden bold copy of the name, its state with it, holds the
					    tab's width, so a tab lit in bold does not shove those after
					    it (library.css). The button's label names it once. */}
					<span className="source-tab-name">
						<span>
							<ShownSourceName source={source} name={tabWords} />
						</span>
						<span className="source-tab-bold" aria-hidden="true">
							<ShownSourceName source={source} name={tabWords} />
						</span>
					</span>
				</button>
				{source.active && <span className="source-row-options" ref={setActions} />}
			</>
		);
	};

	const slot: AccountSlot = {
		...(showing === undefined || showing.connectionId === LOCAL_CONNECTION_ID
			? {}
			: { onRename: () => setRenaming(true) }),
		menuIn: actions,
		name,
		// No other source has a `⋯` here to ask anything of the one showing.
		asked: null,
		onAsked: () => undefined,
	};

	return (
		<header className="source-bar">
			<nav className="source-tabs" aria-label={t('sources.title')}>
				<ul ref={list}>
					{ordered.map((source) => (
						<li
							key={source.connectionId}
							className="source-tab-item"
							data-active={source.active || undefined}
						>
							{tab(source)}
						</li>
					))}
				</ul>
				<AddSource
					choices={choices}
					enterCode={enterCode}
					client={client}
					returnTo={returnTo}
					navigate={navigate}
					// A bare `+`, as skysa-notes' bar has it, named for what it does,
					// whether or not anything is connected yet.
					button={({ adding, toggle, offering, label }) => (
						<IconButton
							className="source-add-button"
							icon={<AddIcon />}
							label={label}
							onClick={toggle}
							expanded={adding}
							disabled={!offering}
						/>
					)}
				/>
			</nav>
			{search !== undefined && <div className="source-bar-search">{search}</div>}
			{account !== undefined && accountIn !== null && createPortal(account(slot), accountIn)}
		</header>
	);
};

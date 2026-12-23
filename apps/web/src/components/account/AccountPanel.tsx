import { answer, api, type Asked, createStore, useInstanceConfig } from '@skysa/client';
import { cell } from '@skysa/storage';
import { useRouterState } from '@tanstack/react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import {
	createContext,
	type ReactNode,
	useContext,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';

import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { useDb } from '../../store/database.js';
import { activeConnectionId, type SyncStateRecord } from '../../store/db.js';
import { downloadLibrary, downloadUnsent, type Library } from '../../store/exportDrawings.js';
import { type Keeping, keeping as browserKeeping } from '../../store/keeping.js';
import { isLiveSource } from '../../store/rowStates.js';
import type { Unsynced } from '../../store/unsynced.js';
import { type AccountState, claimConnection } from '../../sync/account.js';
import { syncScheduler } from '../../sync/runtime.js';
import type { AccountSlot } from '../sources/SourcePanel.js';
import type { Client, Sync } from './clients.js';
import { Connected } from './Connected.js';
import { Detached } from './Detached.js';
import { NotConnected } from './NotConnected.js';
import { useDisconnects } from './useDisconnects.js';

interface AccountContextValue {
	readonly client: Client;
	readonly bound: Readonly<{ state: SyncStateRecord | undefined }> | undefined;
	readonly account: Asked<AccountState>;
	readonly disconnects: ReturnType<typeof useDisconnects>['disconnects'];
	readonly disconnect: ReturnType<typeof useDisconnects>['disconnect'];
}

const AccountContext = createContext<AccountContextValue | undefined>(undefined);

/** Back to exactly here, minus the outcome of any connect before this one. */
export const returnPath = (href: string): string => {
	const url = new URL(href, 'http://app.invalid');
	url.searchParams.delete('connect');
	url.searchParams.delete('code');
	return url.pathname + url.search;
};

export interface Claims {
	readonly get: () => Asked<AccountState>;
	readonly about: (boundId: string | null) => (listener: () => void) => () => void;
}

export const createClaims = (claim: () => Promise<AccountState>): Claims => {
	const account = createStore<Asked<AccountState>>({ kind: 'asking' });
	const asking = cell(false);
	const askedAbout = cell<string | null>(null);
	const looking = cell<string | null>(null);
	const weigh = (boundId: string | null) => {
		if (boundId === null || asking.current) return;
		const before = askedAbout.current;
		if (before === boundId) return;
		askedAbout.current = boundId;
		const answered = answer(account.get());
		const named = answered?.kind === 'connected' ? answered.connection.id : undefined;
		if (before !== null && (boundId === '' || named === boundId)) return;
		asking.current = true;
		const settle = (next: Asked<AccountState>) => {
			asking.current = false;
			account.set(next);
			weigh(looking.current);
		};
		void claim()
			.then((value) => {
				settle({ kind: 'answered', value });
			})
			.catch(() => {
				settle({ kind: 'unreachable' });
			});
	};
	const last = cell<{ boundId: string | null; subscribe: (listener: () => void) => () => void }>({
		boundId: null,
		subscribe: account.subscribe,
	});
	const about = (boundId: string | null) => {
		if (last.current.boundId === boundId) return last.current.subscribe;
		const subscribe = (listener: () => void) => {
			const stop = account.subscribe(listener);
			looking.current = boundId;
			weigh(boundId);
			return () => {
				stop();
				if (looking.current === boundId) looking.current = null;
			};
		};
		last.current = { boundId, subscribe };
		return subscribe;
	};
	return { get: account.get, about };
};

/**
 * What the account has to go on doing whether or not the panel is on screen,
 * kept mounted under everything by the frame: the way back from the
 * provider's consent page may land on an open drawing, and the credential it
 * brought back is taken up there too. `AccountPanel` reads it.
 */
export const AccountProvider = ({
	client = api,
	children,
}: Readonly<{ client?: Client; children: ReactNode }>) => {
	const database = useDb();
	const bound = useLiveQuery(
		async () => ({ state: await database.syncState.get(await activeConnectionId(database)) }),
		[database]
	);
	const { disconnects, disconnect } = useDisconnects(client);

	const boundId = bound === undefined ? null : (bound.state?.connectionId ?? '');
	const fresh = () => ({
		database,
		client,
		claims: createClaims(() => claimConnection(database, client)),
	});
	const [held, setHeld] = useState(fresh);
	const same = held.database === database && held.client === client;
	const current = same ? held : fresh();
	if (!same) setHeld(current);
	const account = useSyncExternalStore(current.claims.about(boundId), current.claims.get);

	return (
		<AccountContext.Provider value={{ client, bound, account, disconnects, disconnect }}>
			{children}
		</AccountContext.Provider>
	);
};

const useAccount = (): AccountContextValue => {
	const value = useContext(AccountContext);
	if (value === undefined) throw new Error('An AccountPanel is drawn inside an AccountProvider.');
	return value;
};

interface AccountPanelProps {
	sync?: Sync;
	navigate?: (url: string) => void;
	download?: (library: Library) => void;
	downloadAll?: (library: Library) => void;
	keeping?: Keeping;
	slot?: AccountSlot;
}

export const AccountPanel = ({
	sync = syncScheduler,
	navigate,
	download = downloadLibrary,
	downloadAll = downloadLibrary,
	keeping = browserKeeping,
	slot,
}: AccountPanelProps) => {
	const database = useDb();
	const { client, bound, account, disconnects, disconnect } = useAccount();
	const href = useRouterState({ select: (state) => state.location.href });
	const config = useInstanceConfig(client);
	const downloadListed = (listed: Unsynced): Promise<void> =>
		downloadUnsent(database, listed, download);

	const frame = useRef<HTMLDivElement>(null);
	const landing = useRef(false);
	const showing = bound?.state?.connectionId ?? null;
	useFocusOnMount(frame, {
		on: showing,
		pick: (root) => {
			if (!landing.current) return null;
			landing.current = false;
			return root.querySelector<HTMLElement>('button') ?? root;
		},
	});
	const released = () => {
		landing.current = true;
	};

	if (bound === undefined) return null;
	const returnTo = returnPath(href);
	const leave = navigate === undefined ? {} : { navigate };
	const shown = slot === undefined ? {} : { slot };

	const panel = () => {
		if (bound.state === undefined) {
			return (
				<NotConnected config={config} downloadAll={downloadAll} keep={keeping} {...shown} />
			);
		}

		if (!isLiveSource(bound.state)) {
			return (
				<Detached
					key={bound.state.connectionId}
					client={client}
					config={config}
					bound={bound.state}
					download={downloadListed}
					onReleased={released}
					notice={disconnects[bound.state.connectionId]?.problem ?? null}
					returnTo={returnTo}
					{...leave}
					{...shown}
				/>
			);
		}

		return (
			<Connected
				key={bound.state.connectionId}
				disconnects={disconnects}
				onDisconnect={disconnect}
				download={downloadListed}
				downloadAll={downloadAll}
				client={client}
				sync={sync}
				bound={bound.state}
				account={account}
				config={config}
				returnTo={returnTo}
				{...leave}
				{...shown}
			/>
		);
	};
	return (
		<div ref={frame} className="account-frame" tabIndex={-1}>
			{panel()}
		</div>
	);
};

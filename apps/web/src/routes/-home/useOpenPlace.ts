import { ROOT } from '@skysa/storage';
import { useEffect, useRef } from 'react';

import { useDb } from '../../store/database.js';
import { folderPaths } from '../../store/folders.js';
import { useShowing } from '../../store/hooks.js';
import { getLastFolder, rememberFolder } from '../../store/lastOpen.js';

/**
 * The folder open last in each source, on this device (`store/lastOpen.ts`):
 * remembered as it opens, and opened again where nothing more specific asks,
 * the app opened at an address that names no folder or drawing, or another
 * source shown. A folder remembered that is no longer there opens as All
 * drawings. The address wins where it names a place, so a link opens what it
 * says.
 */
export const useOpenPlace = (
	folderPath: string,
	named: boolean,
	open: (folder: string) => void
): void => {
	const db = useDb();
	const showing = useShowing();
	// The source whose place has been put back, and the folder open as each
	// effect ran: a place read back after the user has moved is not put over
	// where they went.
	const placed = useRef<string | undefined>(undefined);
	// Best effort: a place not remembered, with the tab closing, costs nothing.
	const remember = (connectionId: string, folder: string) =>
		void rememberFolder(db, connectionId, folder).catch(() => undefined);
	const latest = useRef(folderPath);
	useEffect(() => {
		latest.current = folderPath;
		if (showing === undefined) return;
		if (placed.current === showing) {
			remember(showing, folderPath);
			return;
		}
		const first = placed.current === undefined;
		placed.current = showing;
		if (first && named) {
			remember(showing, folderPath);
			return;
		}
		const asked = folderPath;
		void Promise.all([getLastFolder(db, showing), folderPaths(db, showing)]).then(
			([folder, there]) => {
				const place = folder !== undefined && there.includes(folder) ? folder : ROOT;
				if (latest.current !== asked || placed.current !== showing) return;
				if (place === folderPath) remember(showing, place);
				else open(place);
			},
			() => undefined
		);
		// Asked again only as the source or the folder changes: `named` and
		// `open` are read as they are then.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [db, showing, folderPath]);
};

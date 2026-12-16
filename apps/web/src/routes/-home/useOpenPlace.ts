import { ROOT } from '@skysa/storage';
import { useEffect, useRef } from 'react';

import { useLatest } from '../../hooks/useLatest.js';
import { useDb } from '../../store/database.js';
import { folderPaths } from '../../store/folders.js';
import { useShowing } from '../../store/hooks.js';
import { getLastFolder, rememberFolder } from '../../store/lastOpen.js';

/**
 * The folder open last in each source, on this device (`store/lastOpen.ts`):
 * remembered as it opens, and opened again where nothing more specific asks,
 * the address naming the source and no place in it, or nothing at all: the
 * app opened at no place, or another source shown by its tab. A folder
 * remembered that is no longer there opens as All drawings. The address wins
 * where it names a place, so a link opens what it says, and so does an entry
 * Back or Forward comes to.
 *
 * Only once the address is the source showing's (`source`): until then its
 * folder is another source's, and neither remembered nor put back over.
 */
export const useOpenPlace = (
	source: string | undefined,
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
	const latest = useLatest(folderPath);
	useEffect(() => {
		if (showing === undefined || source !== showing) return;
		if (placed.current === showing || named) {
			placed.current = showing;
			remember(showing, folderPath);
			return;
		}
		placed.current = showing;
		const asked = folderPath;
		void Promise.all([getLastFolder(db, showing), folderPaths(db, showing)]).then(
			([folder, there]) => {
				const place = folder !== undefined && there.includes(folder) ? folder : ROOT;
				if (latest.current !== asked || placed.current !== showing) return;
				open(place);
			},
			() => undefined
		);
		// Asked again only as the source, the address's or the folder change:
		// `named` and `open` are read as they are then.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [db, showing, source, folderPath]);
};

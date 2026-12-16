import { useEffect, useEffectEvent } from 'react';

import { appActionFor } from '../../drawing/keys.js';
import { isMac } from '../../drawing/viewport/pointer.js';

const MAC = isMac();

/**
 * `Mod+Shift+F`, the app's key for search (`appActionFor` in
 * `drawing/keys.ts`, the one key map), heard on the window wherever the focus
 * is, a field included, and kept from the browser. `onSearch` is what the
 * screen does with it: the library puts the cursor in its field, and the
 * editor opens the library's drawer with the field in it. None while it is
 * `undefined`, so a screen that is not showing hears nothing.
 */
export const useSearchKey = (onSearch: (() => void) | undefined): void => {
	const search = useEffectEvent(() => onSearch?.());
	const listening = onSearch !== undefined;
	useEffect(() => {
		if (!listening) return undefined;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || appActionFor(event, MAC) !== 'search') return;
			event.preventDefault();
			search();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [listening]);
};

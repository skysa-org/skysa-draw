import { appActionFor } from '../../drawing/keys.js';
import { IS_MAC } from '../../drawing/viewport/pointer.js';
import { useListener } from '../../hooks/useListener.js';

/**
 * `Mod+Shift+F`, the app's key for search (`appActionFor` in
 * `drawing/keys.ts`, the one key map), heard on the window wherever the focus
 * is, a field included, and kept from the browser. `onSearch` is what the
 * screen does with it: the library puts the cursor in its field, and the
 * editor opens the library's drawer with the field in it. None while it is
 * `undefined`, so a screen that is not showing hears nothing.
 */
export const useSearchKey = (onSearch: (() => void) | undefined): void => {
	useListener(
		'window',
		'keydown',
		(event) => {
			if (event.defaultPrevented || appActionFor(event, IS_MAC) !== 'search') return;
			event.preventDefault();
			onSearch?.();
		},
		{ enabled: onSearch !== undefined }
	);
};

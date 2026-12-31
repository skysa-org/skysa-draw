import { useEffect, useState } from 'react';

/** Default delay before showing a subtle loading indicator so fast loads never flash. */
const LOADING_DELAY_MS = 200;

/**
 * True only after `loading` has stayed true for `delayMs`. Resets immediately
 * when `loading` becomes false.
 */
export const useDelayedLoading = (loading: boolean, delayMs = LOADING_DELAY_MS): boolean => {
	const [shown, setShown] = useState(false);

	useEffect(() => {
		if (!loading) return undefined;
		const timer = setTimeout(() => setShown(true), delayMs);
		return () => {
			clearTimeout(timer);
			setShown(false);
		};
	}, [loading, delayMs]);

	return loading && shown;
};

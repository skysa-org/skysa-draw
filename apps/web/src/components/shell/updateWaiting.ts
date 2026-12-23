import { cell } from '@skysa/storage';

const waiting = cell<(() => void) | undefined>(undefined);

/** `take` as the way to the build waiting, until the cleanup. */
export const offerUpdate = (take: () => void): (() => void) => {
	waiting.current = take;
	return () => {
		if (waiting.current === take) waiting.current = undefined;
	};
};

/** How to take the build waiting, where there is one. */
export const updateWaiting = (): (() => void) | undefined => waiting.current;

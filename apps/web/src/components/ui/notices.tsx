import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';

import type { ToastAction, ToastTone } from './Toast.js';

/** A notice shown in the shell's unified toast stack. */
export interface Notice {
	readonly message: string;
	readonly tone: ToastTone;
	readonly action?: ToastAction | undefined;
	readonly about?: string | undefined;
}

/** Operations for posting and clearing notices from anywhere inside the shell. */
export interface Notices {
	readonly say: (notice: Notice) => void;
	readonly keep: (notice: Notice) => void;
	readonly unsay: (notice: Notice) => void;
	readonly unkeepAbout: (about: string) => void;
	readonly moveOn: () => void;
}

/** Currently displayed notices for `ToastStack`. */
export interface ShownNotices {
	readonly passing: Notice | null;
	readonly staying: Notice | null;
	readonly dismissPassing: () => void;
	readonly dismissStaying: () => void;
}

const NoticesContext = createContext<Notices | undefined>(undefined);
const ShownContext = createContext<ShownNotices | undefined>(undefined);

/** Holds passing and staying notices for the shell's `ToastStack`. */
export const NoticesProvider = ({ children }: Readonly<{ children: ReactNode }>) => {
	const [passing, setPassing] = useState<Notice | null>(null);
	const [staying, setStaying] = useState<Notice | null>(null);
	const notices = useMemo<Notices>(
		() => ({
			say: setPassing,
			keep: setStaying,
			unsay: (notice) => {
				setPassing((said) => (said === notice ? null : said));
			},
			unkeepAbout: (about) => {
				setStaying((kept) => (kept?.about === about ? null : kept));
			},
			moveOn: () => {
				setPassing(null);
			},
		}),
		[]
	);
	const dismissPassing = useCallback(() => {
		setPassing(null);
	}, []);
	const dismissStaying = useCallback(() => {
		setStaying(null);
	}, []);
	const shown = useMemo(
		() => ({ passing, staying, dismissPassing, dismissStaying }),
		[passing, staying, dismissPassing, dismissStaying]
	);
	return (
		<NoticesContext value={notices}>
			<ShownContext value={shown}>{children}</ShownContext>
		</NoticesContext>
	);
};

/** Accesses the nearest `NoticesProvider` to post or clear notices. */
export const useNotices = (): Notices => {
	const notices = useContext(NoticesContext);
	if (notices === undefined) {
		throw new Error('Notices are only available inside a NoticesProvider');
	}
	return notices;
};

/** Reads the currently shown notices from the nearest `NoticesProvider`. */
export const useShownNotices = (): ShownNotices => {
	const shown = useContext(ShownContext);
	if (shown === undefined) {
		throw new Error('Notices are only available inside a NoticesProvider');
	}
	return shown;
};

import { cell } from '@skysa/draw-core';
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';

import { Toast, type ToastAction, type ToastTone } from './Toast.js';

/** How long a transient (non-persistent info/success) toast stays before auto-dismissing. */
export const NOTICE_TIMEOUT_MS = 3_000;

/** What a caller passes to `notify`. */
export interface NoticeInput {
	readonly message: string;
	readonly tone?: ToastTone;
	readonly action?: ToastAction;
	/**
	 * Keep the notice on screen until dismissed. Warnings and errors are always
	 * persistent (no auto-dismiss, per WCAG 2.2.1); info and success notices
	 * auto-dismiss after `NOTICE_TIMEOUT_MS` unless `persistent` is true.
	 */
	readonly persistent?: boolean;
}

/** A notice currently shown in the toast stack. */
interface NoticeItem {
	readonly id: number;
	readonly message: string;
	readonly tone: ToastTone;
	readonly action?: ToastAction;
	readonly persistent: boolean;
}

/** Controls exposed to descendants via `useNotices`. */
export interface Notices {
	readonly notify: (notice: NoticeInput | string) => number;
	readonly dismiss: (id: number) => void;
	readonly clear: () => void;
}

const nextId = cell(0);

const NoticesContext = createContext<Notices | undefined>(undefined);

const isPersistent = (tone: ToastTone, persistent?: boolean): boolean =>
	tone === 'warning' || tone === 'error' || persistent === true;

/**
 * Route-level stacked toast host (`Toast.tsx`). Holds a stack of active
 * notices so multiple messages sit above one another rather than overwriting
 * each other, and survives screen transitions (such as navigating back from
 * the editor or switching to a replacement drawing).
 */
export const NoticesProvider = ({ children }: Readonly<{ children: ReactNode }>) => {
	const [items, setItems] = useState<readonly NoticeItem[]>([]);
	const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

	const clearTimer = useCallback((id: number) => {
		const timer = timers.current.get(id);
		if (timer === undefined) return;
		clearTimeout(timer);
		timers.current.delete(id);
	}, []);

	const dismiss = useCallback(
		(id: number) => {
			clearTimer(id);
			setItems((current) => current.filter((item) => item.id !== id));
		},
		[clearTimer]
	);

	const clear = useCallback(() => {
		timers.current.forEach(clearTimeout);
		timers.current.clear();
		setItems([]);
	}, []);

	const notify = useCallback((input: NoticeInput | string): number => {
		const spec: NoticeInput = typeof input === 'string' ? { message: input } : input;
		const tone: ToastTone = spec.tone ?? 'info';
		const persistent = isPersistent(tone, spec.persistent);
		nextId.current += 1;
		const id = nextId.current;
		const item: NoticeItem = {
			id,
			message: spec.message,
			tone,
			...(spec.action === undefined ? {} : { action: spec.action }),
			persistent,
		};
		setItems((current) => [...current, item]);
		if (!persistent) {
			const timer = setTimeout(() => {
				timers.current.delete(id);
				setItems((current) => current.filter((each) => each.id !== id));
			}, NOTICE_TIMEOUT_MS);
			timers.current.set(id, timer);
		}
		return id;
	}, []);

	useEffect(
		() => () => {
			timers.current.forEach(clearTimeout);
			timers.current.clear();
		},
		[]
	);

	const api = useMemo<Notices>(() => ({ notify, dismiss, clear }), [notify, dismiss, clear]);

	return (
		<NoticesContext.Provider value={api}>
			{children}
			{items.length > 0 && (
				<div className="toast-stack">
					{items.map((item) => (
						<Toast
							key={item.id}
							message={item.message}
							tone={item.tone}
							action={item.action}
							onDismiss={() => dismiss(item.id)}
						/>
					))}
				</div>
			)}
		</NoticesContext.Provider>
	);
};

/**
 * Provides a fallback `NoticesProvider` when a subtree (such as `Editor` in an
 * isolated test) is rendered outside the root route's provider.
 */
export const EnsureNoticesProvider = ({ children }: Readonly<{ children: ReactNode }>) => {
	const existing = useContext(NoticesContext);
	if (existing !== undefined) return <>{children}</>;
	return <NoticesProvider>{children}</NoticesProvider>;
};

export const useNotices = (): Notices => {
	const notices = useContext(NoticesContext);
	if (notices === undefined) {
		throw new Error('Notices are only available inside a NoticesProvider');
	}
	return notices;
};

import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';

/** Whether the focus went nowhere: to nothing, or to the page's body, as it does with what had it. */
export const focusLost = (): boolean =>
	document.activeElement === null || document.activeElement === document.body;

/** The focus to `to`, if it is still in the page and can take it. */
export const focusBack = (to: Element | null | undefined): void => {
	if (to?.isConnected !== true) return;
	if (to instanceof HTMLElement || to instanceof SVGElement) to.focus();
};

type Had = Readonly<{ to: Element | null | undefined; inside: Element | null }>;

type FocusReturn = Readonly<{
	enabled?: boolean;
	on?: unknown;
	from?: () => Element | null | undefined;
	onlyIfLost?: boolean;
	within?: RefObject<Element | null>;
	timing?: 'effect' | 'read-early' | 'early';
}>;

/**
 * The focus goes back where it came from as something closes or goes, a
 * panel, a question, a menu, a cover, however it closes, by its own keys, by
 * the caller, or by being unmounted. Returns the giving back, for a close
 * that has to give the focus back before it does anything else.
 */
export const useFocusReturn = ({
	enabled = true,
	on,
	from = () => document.activeElement,
	onlyIfLost = false,
	within,
	timing = 'effect',
}: FocusReturn = {}): (() => void) => {
	const had = useRef<Had | null>(null);
	const read = useEffectEvent((): Had => {
		had.current = { to: from(), inside: within?.current ?? null };
		return had.current;
	});
	const giveBack = (was: Had | null) => {
		if (was === null) return;
		const here = !onlyIfLost || focusLost() || was.inside?.contains(document.activeElement);
		if (here === true) focusBack(was.to);
	};
	const give = useEffectEvent(giveBack);

	useLayoutEffect(() => {
		if (!enabled || timing === 'effect') return undefined;
		const was = read();
		return timing === 'early' ? () => give(was) : undefined;
	}, [enabled, on, timing]);

	useEffect(() => {
		if (!enabled || timing === 'early') return undefined;
		const was = timing === 'effect' ? read() : had.current;
		return () => give(was);
	}, [enabled, on, timing]);

	return () => giveBack(had.current);
};

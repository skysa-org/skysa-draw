import { type RefObject, useEffect, useRef } from 'react';

/**
 * The focus given back to a source's row or tab once its rename ends, when
 * it is drawn again in the field's place: the focus was in the field, which
 * has gone, and would otherwise fall to the page (`SourcePanel`,
 * `SourceTabs`). `renaming` is whether a field is showing; what this hands
 * back marks the source the rename ends on, found under `within` by its
 * `data-source`.
 */
export const useRenameFocus = (
	within: RefObject<HTMLElement | null>,
	renaming: boolean
): ((connectionId: string) => void) => {
	const backTo = useRef<string | null>(null);
	useEffect(() => {
		const id = backTo.current;
		if (renaming || id === null) return;
		backTo.current = null;
		const rows = [...(within.current?.querySelectorAll<HTMLElement>('[data-source]') ?? [])];
		rows.find((each) => each.dataset.source === id)?.focus();
	}, [renaming, within]);
	return (connectionId) => {
		backTo.current = connectionId;
	};
};

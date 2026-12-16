import type { RefObject } from 'react';
import { flushSync } from 'react-dom';

/**
 * The focus given back to a source's row or tab once its rename ends, when
 * it is drawn again in the field's place: the focus was in the field, which
 * has gone, and would otherwise fall to the page (`SourcePanel`,
 * `SourceTabs`). What this hands back ends the rename with `end`, at once,
 * and then focuses the source it ended on, found under `within` by its
 * `data-source`.
 */
export const useRenameFocus =
	(within: RefObject<HTMLElement | null>): ((connectionId: string, end: () => void) => void) =>
	(connectionId, end) => {
		flushSync(end);
		const rows = [...(within.current?.querySelectorAll<HTMLElement>('[data-source]') ?? [])];
		rows.find((each) => each.dataset.source === connectionId)?.focus();
	};

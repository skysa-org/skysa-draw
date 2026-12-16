import type { ReactNode, SyntheticEvent } from 'react';

import { t } from '../../i18n/t.js';
import { LABEL_LIMIT } from '../../store/connection.js';
import { useNameField } from '../ui/useNameField.js';

/**
 * A source's row or tab while it is renamed: the field in its place, with the
 * mark beside it as the row has (`SourcePanel`, `SourceTabs`). Enter or
 * leaving the field keeps what was typed, and Escape the name it had; either
 * way the row comes back.
 */
export const RenameField = ({
	name,
	mark,
	onDone,
	className = 'source-row source-rename',
}: Readonly<{
	name: string;
	mark: ReactNode;
	/** The row's box, which the field takes so nothing moves: a list's row or a bar's tab. */
	className?: string;
	/**
	 * What was typed, or `undefined` where the user went back on it, and
	 * whether the focus went on to something else, which keeps it there.
	 */
	onDone: (chosen: string | undefined, focusMoved: boolean) => void;
}>) => {
	// Once: a second answer, from the blur that follows Enter taking the row
	// away, is not an answer.
	const finish = (chosen: string | undefined, focusMoved = false) => {
		if (settle()) onDone(chosen, focusMoved);
	};
	// Escape is not stopped here: the bar around goes by it being marked as
	// handled (`PathBar`).
	const { element, value, onChange, onKeyDown, settle } = useNameField({
		initial: name,
		onCancel: () => {
			finish(undefined);
		},
		stopKeys: 'none',
	});
	const submit = (event: SyntheticEvent) => {
		event.preventDefault();
		finish(value);
	};
	return (
		<form className={className} onSubmit={submit}>
			{mark}
			<label className="source-rename-label">
				<span className="visually-hidden">{t('sources.name')}</span>
				<input
					ref={element}
					value={value}
					maxLength={LABEL_LIMIT}
					onChange={onChange}
					onKeyDown={onKeyDown}
					onBlur={(event) => {
						finish(value, event.relatedTarget !== null);
					}}
				/>
			</label>
		</form>
	);
};

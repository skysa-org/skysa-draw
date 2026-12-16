import { type ReactNode, type SyntheticEvent, useEffect, useRef, useState } from 'react';

import { t } from '../../i18n/t.js';
import { LABEL_LIMIT } from '../../store/connection.js';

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
	/** What was typed, or `undefined` where the user went back on it. */
	onDone: (chosen: string | undefined) => void;
}>) => {
	const [typed, setTyped] = useState(name);
	const field = useRef<HTMLInputElement>(null);
	// Once: a second answer, from the blur that follows Enter taking the row
	// away, is not an answer.
	const done = useRef(false);
	const finish = (chosen: string | undefined) => {
		if (done.current) return;
		done.current = true;
		onDone(chosen);
	};
	useEffect(() => {
		field.current?.select();
	}, []);
	const submit = (event: SyntheticEvent) => {
		event.preventDefault();
		finish(typed);
	};
	return (
		<form className={className} onSubmit={submit}>
			{mark}
			<label className="source-rename-label">
				<span className="visually-hidden">{t('sources.name')}</span>
				<input
					ref={field}
					value={typed}
					maxLength={LABEL_LIMIT}
					onChange={(event) => {
						setTyped(event.target.value);
					}}
					onKeyDown={(event) => {
						if (event.key !== 'Escape') return;
						event.preventDefault();
						finish(undefined);
					}}
					onBlur={() => {
						finish(typed);
					}}
				/>
			</label>
		</form>
	);
};

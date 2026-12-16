import { type SyntheticEvent, useRef } from 'react';

import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { t } from '../../i18n/t.js';
import { drawingsUnderNode, type FolderNode } from '../../store/tree.js';
import { useNameField } from '../ui/useNameField.js';

/**
 * What the folder tree asks in place of a row (`FolderTree`): a name, for a
 * new folder or a rename, and whether to delete one.
 */

/** A field that takes the focus as it appears, the way a prompt would; Escape leaves it. */
export const NameForm = ({
	initial = '',
	submitLabel,
	refused,
	onSubmit,
	onCancel,
}: Readonly<{
	initial?: string;
	submitLabel: string;
	/** Why the last name was not taken, if it was not. */
	refused: string | undefined;
	onSubmit: (name: string) => void;
	onCancel: () => void;
}>) => {
	const { element, value, onChange, onKeyDown } = useNameField({ initial, onCancel });
	const submit = (event: SyntheticEvent) => {
		event.preventDefault();
		onSubmit(value);
	};
	return (
		<form className="inline-form folder-form" onSubmit={submit}>
			<label>
				<span className="visually-hidden">{t('folders.name')}</span>
				<input
					ref={element}
					value={value}
					onChange={onChange}
					aria-invalid={refused !== undefined}
					onKeyDown={onKeyDown}
				/>
			</label>
			{refused !== undefined && (
				<p className="form-error" role="alert">
					{refused}
				</p>
			)}
			<div className="inline-actions">
				<button type="submit" className="primary">
					{submitLabel}
				</button>
				<button type="button" className="ghost" onClick={onCancel}>
					{t('common.cancel')}
				</button>
			</div>
		</form>
	);
};

/** Delete's question, in place of the row. */
export const DeleteQuestion = ({
	node,
	onDelete,
	onCancel,
}: Readonly<{ node: FolderNode; onDelete: () => void; onCancel: () => void }>) => {
	const count = drawingsUnderNode(node);
	const confirm = useRef<HTMLButtonElement>(null);
	useFocusOnMount(confirm);
	return (
		<div
			className="inline-form folder-form"
			role="alertdialog"
			aria-label={t('folders.delete')}
		>
			<span>
				{count === 0
					? t('folders.confirmDeleteEmpty', { name: node.name })
					: t('folders.confirmDelete', { name: node.name, count })}
			</span>
			<div className="inline-actions">
				<button ref={confirm} type="button" className="primary" onClick={onDelete}>
					{t('folders.delete')}
				</button>
				<button type="button" className="ghost" onClick={onCancel}>
					{t('common.cancel')}
				</button>
			</div>
		</div>
	);
};

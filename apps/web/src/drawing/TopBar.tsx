import { type SyntheticEvent, useRef, useState } from 'react';

import { classes } from '../components/ui/classes.js';
import { IconButton } from '../components/ui/IconButton.js';
import { BackIcon, LibraryIcon, MoreIcon, RedoIcon, UndoIcon } from '../components/ui/icons.js';
import { Menu, type MenuItem } from '../components/ui/Menu.js';
import type { SizeClass } from '../components/ui/sizeClass.js';
import { useEscape } from '../components/ui/useEscape.js';
import { focusLost } from '../components/ui/useFocusReturn.js';
import { useNameField } from '../components/ui/useNameField.js';
import { useFocusOnMount } from '../hooks/useFocusOnMount.js';
import { t } from '../i18n/t.js';
import { shortcutFor, SHORTCUTS_KEY } from './keys.js';
import type { SavingState } from './useOpenDrawing.js';
import { IS_MAC } from './viewport/pointer.js';

type TopBarProps = Readonly<{
	title: string;
	sizeClass: SizeClass;
	onBack: () => void;
	onOpenLibrary: () => void;
	canUndo: boolean;
	canRedo: boolean;
	onUndo: () => void;
	onRedo: () => void;
	saving: SavingState;
	onRetrySave?: () => void;
	zoomPercent: number;
	zoomItems: readonly MenuItem[];
	onRename: (title: string) => Promise<void>;
	onDelete: () => Promise<void>;
	onMove?: () => void;
	pin?: Readonly<{ pinned: boolean; toggle: () => void }> | undefined;
	onExport?: () => void;
	onPlacePicture?: () => void;
	onShortcuts?: () => void;
	imageItems?: readonly MenuItem[];
}>;

type Asking = 'nothing' | 'rename' | 'delete';

const group = (items: readonly MenuItem[]): readonly MenuItem[] =>
	items.map((item, index) => (index === 0 ? { ...item, separatorBefore: true } : item));

const statusText = (saving: SavingState): string => {
	if (saving === 'saving') return t('editor.saving');
	if (saving === 'saved') return t('editor.saved');
	return '';
};

const RenameForm = ({
	title,
	onRename,
	onDone,
}: Readonly<{
	title: string;
	onRename: (title: string) => Promise<void>;
	onDone: () => void;
}>) => {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const cancel = () => {
		if (!busy) onDone();
	};
	const form = useRef<HTMLFormElement>(null);
	useEscape('body', cancel, { inside: form });
	const { element, value, onChange, onKeyDown } = useNameField({
		initial: title,
		onCancel: cancel,
	});
	useFocusOnMount(element, { enabled: error !== undefined, on: error });
	const submit = (event: SyntheticEvent) => {
		event.preventDefault();
		if (busy) return;
		setBusy(true);
		setError(undefined);
		void onRename(value).then(
			() => {
				setBusy(false);
				onDone();
			},
			() => {
				setBusy(false);
				setError(t('drawings.renameFailed'));
			}
		);
	};
	return (
		<form ref={form} className="inline-form" onSubmit={submit}>
			<label className="top-bar-field">
				<span className="visually-hidden">{t('drawings.title')}</span>
				<input
					ref={element}
					value={value}
					disabled={busy}
					aria-invalid={error !== undefined || undefined}
					onChange={(event) => {
						setError(undefined);
						onChange(event);
					}}
					onKeyDown={onKeyDown}
				/>
			</label>
			<div className="inline-actions">
				<button type="submit" className="primary" disabled={busy}>
					{t('drawings.save')}
				</button>
				<button type="button" className="ghost" disabled={busy} onClick={cancel}>
					{t('common.cancel')}
				</button>
			</div>
			{error !== undefined && (
				<p className="form-error" role="alert">
					{error}
				</p>
			)}
		</form>
	);
};

const DeleteQuestion = ({
	title,
	onDelete,
	onDone,
}: Readonly<{ title: string; onDelete: () => Promise<void>; onDone: () => void }>) => {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const confirm = useRef<HTMLButtonElement>(null);
	const question = useRef<HTMLDivElement>(null);
	const cancel = () => {
		if (!busy) onDone();
	};
	useFocusOnMount(confirm, { on: error });
	useEscape('body', cancel, { inside: question });
	const confirmDelete = () => {
		if (busy) return;
		setBusy(true);
		setError(undefined);
		void onDelete().then(
			() => {
				setBusy(false);
			},
			() => {
				setBusy(false);
				setError(t('drawings.deleteFailed'));
			}
		);
	};
	return (
		<div
			ref={question}
			className="inline-form"
			role="alertdialog"
			aria-label={t('drawings.delete')}
		>
			<span>{t('drawings.confirmDelete', { title })}</span>
			<div className="inline-actions">
				<button
					ref={confirm}
					type="button"
					className="danger"
					disabled={busy}
					onClick={confirmDelete}
				>
					{t('drawings.delete')}
				</button>
				<button type="button" className="ghost" disabled={busy} onClick={cancel}>
					{t('common.cancel')}
				</button>
			</div>
			{error !== undefined && (
				<p className="form-error" role="alert">
					{error}
				</p>
			)}
		</div>
	);
};

const SaveStatus = ({
	saving,
	compact,
	onRetrySave,
}: Readonly<{ saving: SavingState; compact: boolean; onRetrySave?: () => void }>) => {
	if (saving === 'failed') {
		return (
			<span role="alert" className="top-bar-status top-bar-status-failed">
				{compact && onRetrySave !== undefined ? (
					<button type="button" className="ghost top-bar-retry" onClick={onRetrySave}>
						{t('editor.saveFailed')}
					</button>
				) : (
					<>
						<span>{t('editor.saveFailed')}</span>
						{onRetrySave !== undefined && (
							<button
								type="button"
								className="ghost top-bar-retry"
								onClick={onRetrySave}
							>
								{t('common.tryAgain')}
							</button>
						)}
					</>
				)}
			</span>
		);
	}
	const text = statusText(saving);
	return (
		<span
			role="status"
			className={classes(
				'top-bar-status',
				compact && saving !== 'idle' && `top-bar-status-dot is-${saving}`
			)}
		>
			{compact ? text !== '' && <span className="visually-hidden">{text}</span> : text}
		</span>
	);
};

export const TopBar = ({
	title,
	sizeClass,
	onBack,
	onOpenLibrary,
	canUndo,
	canRedo,
	onUndo,
	onRedo,
	saving,
	onRetrySave,
	zoomPercent,
	zoomItems,
	onRename,
	onDelete,
	onMove,
	pin,
	onExport,
	onPlacePicture,
	onShortcuts,
	imageItems = [],
}: TopBarProps) => {
	const [asking, setAsking] = useState<Asking>('nothing');
	const compact = sizeClass === 'compact';
	const [answered, setAnswered] = useState(false);
	const header = useRef<HTMLElement>(null);
	useFocusOnMount(header, {
		enabled: answered && asking === 'nothing',
		on: asking,
		pick: (root) =>
			focusLost() ? root.querySelector<HTMLElement>('.top-bar-more button') : null,
	});
	const done = () => {
		setAnswered(true);
		setAsking('nothing');
	};

	const items: readonly MenuItem[] = [
		{
			id: 'place',
			label: t('editor.placePicture'),
			disabled: onPlacePicture === undefined,
			onSelect: () => onPlacePicture?.(),
		},
		{
			id: 'export',
			label: t('editor.export'),
			disabled: onExport === undefined,
			onSelect: () => onExport?.(),
		},
		...group(imageItems),
		...group([
			{ id: 'rename', label: t('drawings.rename'), onSelect: () => setAsking('rename') },
			{
				id: 'move',
				label: t('drawings.move'),
				disabled: onMove === undefined,
				onSelect: () => onMove?.(),
			},
			{
				id: 'pin',
				label: pin?.pinned === true ? t('drawings.unpin') : t('drawings.pin'),
				disabled: pin === undefined,
				onSelect: () => pin?.toggle(),
			},
			{
				id: 'delete',
				label: t('drawings.delete'),
				onSelect: () => setAsking('delete'),
				danger: true,
			},
		]),
		...group(compact ? zoomItems : []),
		...group(
			onShortcuts === undefined
				? []
				: [
						{
							id: 'shortcuts',
							label: t('shortcuts.title'),
							shortcut: SHORTCUTS_KEY,
							onSelect: onShortcuts,
						},
					]
		),
	];
	const zoomLabel = t('editor.zoom.level', { percent: zoomPercent });

	return (
		<header ref={header} className="top-bar">
			{compact ? (
				<IconButton icon={<BackIcon />} label={t('editor.back')} onClick={onBack} />
			) : (
				<IconButton
					icon={<LibraryIcon />}
					label={t('editor.library')}
					onClick={onOpenLibrary}
				/>
			)}
			{asking === 'rename' && <RenameForm title={title} onRename={onRename} onDone={done} />}
			{asking === 'delete' && (
				<DeleteQuestion title={title} onDelete={onDelete} onDone={done} />
			)}
			{asking === 'nothing' && (
				<h1
					className="top-bar-title"
					title={t('drawings.renameHint')}
					onDoubleClick={() => setAsking('rename')}
				>
					{title}
				</h1>
			)}
			<SaveStatus saving={saving} compact={compact} onRetrySave={onRetrySave} />
			{asking === 'nothing' && (
				<>
					<IconButton
						icon={<UndoIcon />}
						label={t('editor.undo')}
						shortcut={shortcutFor('undo', IS_MAC)}
						onClick={onUndo}
						disabled={!canUndo}
					/>
					<IconButton
						icon={<RedoIcon />}
						label={t('editor.redo')}
						shortcut={shortcutFor('redo', IS_MAC)}
						onClick={onRedo}
						disabled={!canRedo}
					/>
					{!compact && (
						<Menu
							label={zoomLabel}
							icon={<span className="top-bar-zoom">{zoomLabel}</span>}
							items={zoomItems}
							align="end"
						/>
					)}
					<div className="top-bar-more">
						<Menu
							label={t('editor.more')}
							icon={<MoreIcon />}
							items={items}
							align="end"
						/>
					</div>
				</>
			)}
		</header>
	);
};

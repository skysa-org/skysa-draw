import { type SyntheticEvent, useState } from 'react';

import { IconButton } from '../components/ui/IconButton.js';
import { BackIcon, LibraryIcon, MoreIcon, RedoIcon, UndoIcon } from '../components/ui/icons.js';
import { Menu, type MenuItem } from '../components/ui/Menu.js';
import type { SizeClass } from '../components/ui/sizeClass.js';
import { useNameField } from '../components/ui/useNameField.js';
import { t } from '../i18n/t.js';
import type { SavingState } from './useOpenDrawing.js';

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
	zoomPercent: number;
	zoomItems: readonly MenuItem[];
	onRename: (title: string) => Promise<void>;
	onDelete: () => Promise<void>;
	onMove?: () => void;
	pin?: Readonly<{ pinned: boolean; toggle: () => void }> | undefined;
	onExport?: () => void;
	onPlacePicture?: () => void;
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
	const { element, value, onChange, onKeyDown } = useNameField({
		initial: title,
		onCancel: onDone,
	});
	const submit = (event: SyntheticEvent) => {
		event.preventDefault();
		void onRename(value).then(onDone, onDone);
	};
	return (
		<form className="inline-form" onSubmit={submit}>
			<label className="top-bar-field">
				<span className="visually-hidden">{t('drawings.title')}</span>
				<input ref={element} value={value} onChange={onChange} onKeyDown={onKeyDown} />
			</label>
			<div className="inline-actions">
				<button type="submit" className="primary">
					{t('drawings.save')}
				</button>
				<button type="button" className="ghost" onClick={onDone}>
					{t('common.cancel')}
				</button>
			</div>
		</form>
	);
};

const DeleteQuestion = ({
	title,
	onDelete,
	onDone,
}: Readonly<{ title: string; onDelete: () => Promise<void>; onDone: () => void }>) => (
	<div className="inline-form" role="alertdialog" aria-label={t('drawings.delete')}>
		<span>{t('drawings.confirmDelete', { title })}</span>
		<div className="inline-actions">
			<button
				type="button"
				className="primary"
				onClick={() => {
					void onDelete();
				}}
			>
				{t('drawings.delete')}
			</button>
			<button type="button" className="ghost" onClick={onDone}>
				{t('common.cancel')}
			</button>
		</div>
	</div>
);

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
	zoomPercent,
	zoomItems,
	onRename,
	onDelete,
	onMove,
	pin,
	onExport,
	onPlacePicture,
	imageItems = [],
}: TopBarProps) => {
	const [asking, setAsking] = useState<Asking>('nothing');
	const compact = sizeClass === 'compact';
	const done = () => setAsking('nothing');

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
	];
	const zoomLabel = t('editor.zoom.level', { percent: zoomPercent });

	return (
		<header className="top-bar">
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
			<span role="status" className="top-bar-status">
				{compact ? '' : statusText(saving)}
			</span>
			{asking === 'nothing' && (
				<>
					<IconButton
						icon={<UndoIcon />}
						label={t('editor.undo')}
						onClick={onUndo}
						disabled={!canUndo}
					/>
					<IconButton
						icon={<RedoIcon />}
						label={t('editor.redo')}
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
					<Menu label={t('editor.more')} icon={<MoreIcon />} items={items} align="end" />
				</>
			)}
		</header>
	);
};

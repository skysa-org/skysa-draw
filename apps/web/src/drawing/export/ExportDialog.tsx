import { slugify } from '@skysa/draw-core';
import { useId, useMemo, useRef, useState } from 'react';

import { ColorField } from '../../components/ui/ColorField.js';
import { DialogForm } from '../../components/ui/DialogForm.js';
import { PanelHost } from '../../components/ui/PanelHost.js';
import { Select } from '../../components/ui/Select.js';
import { useSizeClass } from '../../components/ui/sizeClass.js';
import { download } from '../../files/download.js';
import { type MessageKey, t } from '../../i18n/t.js';
import { canvasBoxOf } from '../document/crop.js';
import { layerElementsOf } from '../document/layers.js';
import type { EditorDocument } from '../document/model.js';
import { linksOutside } from '../document/outsideLinks.js';
import { fileName, REVOKE_AFTER_MS } from './download.js';
import {
	DEFAULT_BACKGROUND,
	EXPORT_MAX_SIDE,
	exportBlob,
	type ExportFormat,
	exportSize,
} from './render.js';

const FORMAT_KEYS = {
	png: 'exporting.formats.png',
	jpeg: 'exporting.formats.jpeg',
	webp: 'exporting.formats.webp',
	svg: 'exporting.formats.svg',
} as const satisfies Record<ExportFormat, MessageKey>;

const FORMATS: readonly ExportFormat[] = ['png', 'jpeg', 'webp', 'svg'];

const FORMAT_OPTIONS = FORMATS.map((format) => ({ value: format, label: t(FORMAT_KEYS[format]) }));

const EXTENSIONS: Readonly<Record<ExportFormat, string>> = {
	png: 'png',
	jpeg: 'jpg',
	webp: 'webp',
	svg: 'svg',
};

const SCALES = ['0.5', '1', '2', '3', '4'] as const;

type Scale = (typeof SCALES)[number];

const SCALE_OPTIONS = SCALES.map((scale) => ({
	value: scale,
	label: t('exporting.scaleOption', { n: Number(scale) }),
}));

type Choices = Readonly<{ format: ExportFormat; scale: Scale; background: string }>;

const FIRST_CHOICES: Choices = { format: 'png', scale: '1', background: DEFAULT_BACKGROUND };

const ExportForm = ({
	document,
	title,
	choices,
	onChoose,
	onClose,
}: Readonly<{
	document: EditorDocument;
	title: string;
	choices: Choices;
	onChoose: (choices: Choices) => void;
	onClose: () => void;
}>) => {
	const nameId = useId();
	const [name, setName] = useState(() => slugify(title));
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const form = useRef<HTMLDivElement>(null);

	const { format, scale, background } = choices;
	const size = exportSize(canvasBoxOf(document.root, document.size), Number(scale));

	const leavesOut = useMemo(
		() => linksOutside(document.root, layerElementsOf(document.root)),
		[document]
	);

	const finish = (blob: Blob | undefined) => {
		if (form.current === null) return;
		setBusy(false);
		if (blob === undefined) {
			setFailed(true);
			return;
		}
		download(blob, fileName(name, title, blob.type), REVOKE_AFTER_MS);
		onClose();
	};

	const start = () => {
		setBusy(true);
		setFailed(false);
		const behind = format === 'jpeg' ? background : undefined;
		void exportBlob(document, format, Number(scale), behind).then(finish, () =>
			finish(undefined)
		);
	};

	return (
		<DialogForm
			title={t('exporting.title')}
			applyLabel={busy ? t('exporting.busy') : t('exporting.export')}
			busy={busy}
			closesOnApply={false}
			onApply={start}
			onClose={onClose}
		>
			<Select
				label={t('exporting.format')}
				value={format}
				options={FORMAT_OPTIONS}
				onChange={(next) => onChoose({ ...choices, format: next })}
			/>
			{format === 'svg' ? (
				<p className="export-note">{t('exporting.svgNote')}</p>
			) : (
				<>
					<Select
						label={t('exporting.scale')}
						value={scale}
						options={SCALE_OPTIONS}
						onChange={(next) => onChoose({ ...choices, scale: next })}
					/>
					<p className="export-size">
						{t('exporting.size', { width: size.width, height: size.height })}
					</p>
					{size.capped && (
						<p className="export-note">
							{t('exporting.capped', { max: EXPORT_MAX_SIDE })}
						</p>
					)}
					{leavesOut && <p className="export-note">{t('exporting.linked')}</p>}
				</>
			)}
			{format === 'jpeg' && (
				<ColorField
					label={t('exporting.background')}
					value={background}
					onChange={(next) => onChoose({ ...choices, background: next })}
				/>
			)}
			<div ref={form} className="export-name">
				<label htmlFor={nameId} className="field-label">
					{t('exporting.name')}
				</label>
				<input
					id={nameId}
					type="text"
					value={name}
					autoCapitalize="off"
					autoCorrect="off"
					spellCheck={false}
					onChange={(event) => setName(event.target.value)}
				/>
				<span className="export-extension">.{EXTENSIONS[format]}</span>
			</div>
			{failed && (
				<p role="alert" className="form-error">
					{t('exporting.failed')}
				</p>
			)}
		</DialogForm>
	);
};

/**
 * The dialog, for the frame's More menu. `title` is the drawing's, whose slug
 * the file is named by until the user names it otherwise. Closing it while it
 * renders drops the render: nothing is saved.
 */
export const ExportDialog = ({
	document,
	title,
	open,
	onClose,
}: Readonly<{ document: EditorDocument; title: string; open: boolean; onClose: () => void }>) => {
	const sizeClass = useSizeClass();
	const [choices, setChoices] = useState<Choices>(FIRST_CHOICES);
	return (
		<PanelHost
			placement={sizeClass === 'compact' ? 'sheet' : 'drawer'}
			open={open}
			onClose={onClose}
			label={t('exporting.title')}
		>
			<ExportForm
				document={document}
				title={title}
				choices={choices}
				onChoose={setChoices}
				onClose={onClose}
			/>
		</PanelHost>
	);
};

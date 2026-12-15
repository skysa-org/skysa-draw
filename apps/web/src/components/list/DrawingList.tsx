import { useRef, useState } from 'react';

import { t } from '../../i18n/t.js';
import { importDrawing, type ImportOutcome } from '../../import/importDrawing.js';
import { IMPORT_ACCEPT, IMPORT_FORMATS } from '../../import/registry.js';
import { useDb } from '../../store/database.js';
import { type DrawDatabase, type DrawingRecord, LOCAL_CONNECTION_ID } from '../../store/db.js';
import { createDrawing } from '../../store/drawings.js';
import { useDrawings } from '../../store/hooks.js';
import { keeping } from '../../store/keeping.js';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const formatNames = new Intl.ListFormat(undefined, { type: 'disjunction' });

/** What the user is told of a file imported: nothing where it came through whole. */
const saidOf = (outcome: ImportOutcome): string | undefined => {
	if ('made' in outcome) {
		const [first] = outcome.lost;
		return first === undefined
			? undefined
			: t(`importing.lost.${first}`, { title: outcome.made.title });
	}
	const format = IMPORT_FORMATS.find((each) => each.id === outcome.format);
	const name = format === undefined ? '' : t(format.label);
	switch (outcome.refused) {
		case 'unknown-format':
			return t('importing.unknownFormat', {
				formats: formatNames.format(IMPORT_FORMATS.map((each) => t(each.label))),
			});
		case 'too-large':
			return t('importing.refused.tooLarge');
		case 'unsupported-version':
			return t('importing.refused.unsupportedVersion', { format: name });
		case 'unreadable':
			return t('importing.refused.unreadable', { format: name });
	}
};

/** A drawing made in the device's own library exists nowhere else: the browser is asked to keep it (`store/keeping.ts`). */
const keepIfLocal = (db: DrawDatabase, made: DrawingRecord): void => {
	if (made.connectionId === LOCAL_CONNECTION_ID) void keeping.ask(db, 'first-drawing');
};

/** The drawings in the open folder, newest change first, and the ways to make one: new, or imported from a file. */
export const DrawingList = ({
	folderPath,
	openId,
	onOpen,
}: {
	folderPath: string;
	openId: string | undefined;
	onOpen: (id: string) => void;
}) => {
	const db = useDb();
	const drawings = useDrawings(folderPath);
	const picker = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<string | undefined>(undefined);

	/** The files imported one after another, into the open folder; the last made opens. */
	const importFiles = async (files: readonly File[]): Promise<void> => {
		if (files.length === 0) return;
		setBusy(true);
		setNotice(undefined);
		const outcomes = await files.reduce<Promise<readonly ImportOutcome[]>>(
			async (sofar, file) => [
				...(await sofar),
				await importDrawing(db, file, { folderPath }),
			],
			Promise.resolve([])
		);
		setBusy(false);
		const made = outcomes.flatMap((outcome) => ('made' in outcome ? [outcome.made] : []));
		made.forEach((each) => keepIfLocal(db, each));
		setNotice(outcomes.map(saidOf).find((said) => said !== undefined));
		const last = made.at(-1);
		if (last !== undefined) onOpen(last.id);
	};

	return (
		<section
			className="drawing-list"
			aria-label={t('shell.panes.drawings')}
			aria-busy={busy}
			onDragOver={(event) => {
				if (event.dataTransfer.types.includes('Files')) event.preventDefault();
			}}
			onDrop={(event) => {
				if (event.dataTransfer.files.length === 0) return;
				event.preventDefault();
				void importFiles([...event.dataTransfer.files]);
			}}
		>
			<div className="pane-bar">
				<button
					type="button"
					className="primary"
					onClick={() => {
						void createDrawing(db, { title: t('drawings.untitled'), folderPath }).then(
							(made) => {
								// The moment the browser can be asked to keep it, prompt and
								// all, once per device.
								keepIfLocal(db, made);
								onOpen(made.id);
							}
						);
					}}
				>
					{t('drawings.new')}
				</button>
				<button type="button" disabled={busy} onClick={() => picker.current?.click()}>
					{busy ? t('importing.busy') : t('importing.import')}
				</button>
				<input
					ref={picker}
					type="file"
					hidden
					multiple
					accept={IMPORT_ACCEPT}
					onChange={(event) => {
						const files = [...(event.currentTarget.files ?? [])];
						// Cleared, so that the same file chosen again is a change again.
						event.currentTarget.value = '';
						void importFiles(files);
					}}
				/>
			</div>
			{notice !== undefined && (
				<p className="pane-notice" role="status">
					{notice}
				</p>
			)}
			{drawings !== undefined && drawings.length === 0 && (
				<p className="pane-empty">{t('drawings.none')}</p>
			)}
			<ul>
				{(drawings ?? []).map((drawing) => (
					<li key={drawing.id}>
						<button
							type="button"
							className="drawing-row"
							aria-current={drawing.id === openId ? 'true' : undefined}
							onClick={() => onOpen(drawing.id)}
						>
							<span className="drawing-row-title">{drawing.title}</span>
							<span className="drawing-row-when">
								{t('drawings.changed', { when: when.format(drawing.updatedAt) })}
							</span>
						</button>
					</li>
				))}
			</ul>
		</section>
	);
};

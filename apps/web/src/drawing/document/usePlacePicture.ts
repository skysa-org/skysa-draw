import type { DragEvent } from 'react';

import { useApply } from '../../components/ui/Applying.js';
import { areShortcutsSuspended } from '../../components/ui/modalState.js';
import { useListener } from '../../hooks/useListener.js';
import { t } from '../../i18n/t.js';
import { placePicture } from '../export/place.js';
import { isTyping } from '../keys.js';
import type { EditorDocument } from './model.js';

const isPicture = (file: File): boolean => file.type.startsWith('image/');

const firstPicture = (files: FileList | null | undefined): File | undefined =>
	[...(files ?? [])].find(isPicture);

export type Placing = Readonly<{
	place: (file: Blob) => void;
	/** On the canvas: lets a file be dropped there. */
	onDragOver: (event: DragEvent<HTMLElement>) => void;
	onDrop: (event: DragEvent<HTMLElement>) => void;
}>;

export const usePlacePicture = (
	document: EditorDocument | undefined,
	above: string | undefined,
	onPlaced: (id: string) => void,
	onNotify: (message: string) => void
): Placing => {
	const apply = useApply();
	const place = (file: Blob): void => {
		if (document === undefined) return;
		const job = apply(
			() =>
				placePicture(document, file, above).then(
					(command) => {
						if (command === undefined) {
							onNotify(t('exporting.cannotPlace'));
							return;
						}
						document.execute(command);
						onPlaced(command.id);
					},
					() => onNotify(t('exporting.cannotPlace'))
				),
			t('editor.placingPicture')
		);
		document.pending(job);
	};

	const onPaste = (event: ClipboardEvent) => {
		if (event.defaultPrevented || areShortcutsSuspended() || isTyping(event.target)) return;
		const picture = firstPicture(event.clipboardData?.files);
		if (picture === undefined) return;
		event.preventDefault();
		place(picture);
	};
	useListener('window', 'paste', onPaste);

	return {
		place,
		onDragOver: (event) => {
			if (![...event.dataTransfer.types].includes('Files')) return;
			event.preventDefault();
			// eslint-disable-next-line functional/immutable-data -- the drag's answer, as the DOM asks for it
			event.dataTransfer.dropEffect = 'copy';
		},
		onDrop: (event) => {
			const files = event.dataTransfer.files;
			if (files.length === 0) return;
			event.preventDefault();
			const picture = firstPicture(files);
			if (picture === undefined) {
				onNotify(t('exporting.cannotPlace'));
				return;
			}
			place(picture);
		},
	};
};

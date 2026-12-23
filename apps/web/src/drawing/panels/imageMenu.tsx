import { type ReactNode, useState } from 'react';

import { useApply } from '../../components/ui/Applying.js';
import type { MenuItem } from '../../components/ui/Menu.js';
import type { Floating } from '../../components/ui/placement.js';
import { t } from '../../i18n/t.js';
import {
	type CanvasJob,
	type CanvasTurn,
	resizeCanvas,
	resizeImage,
	revealAll,
	rotateCanvas,
	trimCanvas,
	turnCanvas,
} from '../document/canvasOps.js';
import { canvasBoxOf } from '../document/crop.js';
import type { EditorDocument } from '../document/model.js';
import { layerExtentIn } from '../viewport/layerExtent.js';
import { CanvasSizeDialog } from './CanvasSizeDialog.js';
import { ImageSizeDialog } from './ImageSizeDialog.js';
import { RotateDialog } from './RotateDialog.js';
import { TrimDialog } from './TrimDialog.js';

type ImageDialog = 'imageSize' | 'canvasSize' | 'rotate' | 'trim';

/** What the items do: open a dialog, turn or flip at once, or reveal all. */
export type ImageActions = Readonly<{
	ask: (dialog: ImageDialog) => void;
	turn: (turn: CanvasTurn) => void;
	revealAll: () => void;
}>;

const TURNS: readonly CanvasTurn[] = ['rotate180', 'rotate90cw', 'rotate90ccw'];
const FLIPS: readonly CanvasTurn[] = ['flipHorizontal', 'flipVertical'];

/** The items, in Photoshop's order; all of them disabled while `disabled`. */
export const imageMenuItems = (actions: ImageActions, disabled: boolean): readonly MenuItem[] => {
	const turnItem = (turn: CanvasTurn): MenuItem => ({
		id: turn,
		label: t(`image.turns.${turn}`),
		onSelect: () => actions.turn(turn),
	});
	return [
		{
			id: 'imageSize',
			label: t('image.imageSize'),
			disabled,
			onSelect: () => actions.ask('imageSize'),
		},
		{
			id: 'canvasSize',
			label: t('image.canvasSize'),
			disabled,
			onSelect: () => actions.ask('canvasSize'),
		},
		{
			id: 'rotation',
			label: t('image.rotation'),
			disabled,
			onSelect: () => undefined,
			submenu: [
				...TURNS.map(turnItem),
				{
					id: 'arbitrary',
					label: t('image.turns.arbitrary'),
					onSelect: () => actions.ask('rotate'),
				},
				...FLIPS.map((flip, index) => ({
					...turnItem(flip),
					separatorBefore: index === 0,
				})),
			],
		},
		{ id: 'trim', label: t('image.trim'), disabled, onSelect: () => actions.ask('trim') },
		{
			id: 'revealAll',
			label: t('image.revealAll'),
			disabled,
			onSelect: actions.revealAll,
		},
	];
};

const saidOf = (outcome: CanvasJob, nothing: string): string | undefined => {
	if (outcome === 'nothing') return nothing;
	if (outcome === 'changed') return t('image.changed');
	if (outcome === 'unrenderable') return t('image.unrenderable');
	return undefined;
};

/**
 * The items for More, and the dialogs they open, for the drawing open.
 * `busy` while the frame has something under way the items are not to
 * interrupt.
 */
export const useImageMenu = ({
	document,
	placement,
	busy,
	notify,
}: Readonly<{
	document: EditorDocument;
	placement: Floating;
	busy: boolean;
	notify: (message: string) => void;
}>): Readonly<{ items: readonly MenuItem[]; dialogs: ReactNode }> => {
	const [asking, setAsking] = useState<
		Readonly<{ dialog: ImageDialog; document: EditorDocument }> | undefined
	>(undefined);
	const [running, setRunning] = useState(false);
	const apply = useApply();
	const shown = asking?.document === document ? asking.dialog : undefined;
	const close = () => setAsking(undefined);
	const canvas = canvasBoxOf(document.root, document.size);

	const run = (
		job: (open: EditorDocument) => Promise<CanvasJob>,
		nothing: string,
		working?: string
	) => {
		setRunning(true);
		const started = working === undefined ? job(document) : apply(() => job(document), working);
		void started
			.then(
				(outcome) => {
					const said = saidOf(outcome, nothing);
					if (said !== undefined) notify(said);
				},
				() => notify(t('image.failed'))
			)
			.finally(() => setRunning(false));
	};

	const items = imageMenuItems(
		{
			ask: (dialog) => setAsking({ dialog, document }),
			turn: (turn) => document.execute(turnCanvas(document.root, document.size, turn)),
			revealAll: () =>
				run(
					(open) => revealAll(open, layerExtentIn(open)),
					t('image.nothing.revealAll'),
					t('image.working.revealAll')
				),
		},
		busy || running
	);

	const dialogs = (
		<>
			<ImageSizeDialog
				placement={placement}
				open={shown === 'imageSize'}
				canvas={canvas}
				onApply={(request) =>
					run(
						(open) => resizeImage(open, request),
						t('image.nothing.imageSize'),
						request.resample ? t('image.working.imageSize') : undefined
					)
				}
				onClose={close}
			/>
			<CanvasSizeDialog
				placement={placement}
				open={shown === 'canvasSize'}
				canvas={canvas}
				onApply={({ size, anchor }) => {
					if (size.width === canvas.width && size.height === canvas.height) return;
					document.execute(resizeCanvas(document.root, document.size, size, anchor));
				}}
				onClose={close}
			/>
			<RotateDialog
				placement={placement}
				open={shown === 'rotate'}
				onApply={(degrees) => {
					if (degrees % 360 === 0) return;
					document.execute(rotateCanvas(document.root, document.size, degrees));
				}}
				onClose={close}
			/>
			<TrimDialog
				placement={placement}
				open={shown === 'trim'}
				onApply={({ basis, sides }) =>
					run(
						(open) => trimCanvas(open, basis, sides, layerExtentIn(open)),
						t('image.nothing.trim'),
						t('image.working.trim')
					)
				}
				onClose={close}
			/>
		</>
	);

	return { items, dialogs };
};

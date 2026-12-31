import { cell } from '@skysa/storage';
import { useState } from 'react';

import { DialogForm } from '../../components/ui/DialogForm.js';
import { PanelHost } from '../../components/ui/PanelHost.js';
import type { Floating } from '../../components/ui/placement.js';
import { Toggle } from '../../components/ui/Toggle.js';
import { t } from '../../i18n/t.js';
import type { Anchor, Size } from '../document/canvasOps.js';
import { AnchorGrid } from './AnchorGrid.js';
import {
	fieldText,
	isSide,
	numberIn,
	type Side,
	SizeFields,
	SizeLine,
	type SizeText,
	sizeText,
} from './SizeFields.js';

/** What Apply asks for: the canvas's new size, and where the drawing stays in it. */
export type CanvasSizeRequest = Readonly<{ size: Size; anchor: Anchor }>;

type CanvasChoices = Readonly<{ relative: boolean; anchor: Anchor }>;

const lastApplied = cell<CanvasChoices>({ relative: false, anchor: 'center' });

const remember = (choices: CanvasChoices): void => {
	lastApplied.current = choices;
};

const NO_CHANGE: SizeText = { width: '0', height: '0' };

const CanvasSizeForm = ({
	canvas,
	onApply,
	onClose,
}: Readonly<{
	canvas: Size;
	onApply: (request: CanvasSizeRequest) => void;
	onClose: () => void;
}>) => {
	const [choices, setChoices] = useState(() => lastApplied.current);
	const [text, setText] = useState(() =>
		lastApplied.current.relative ? NO_CHANGE : sizeText(canvas)
	);
	const { relative } = choices;
	const sideOf = (side: Side): number | undefined => {
		const n = numberIn(text[side]);
		return n === undefined || !relative ? n : canvas[side] + n;
	};
	const width = sideOf('width');
	const height = sideOf('height');
	const valid = { width: isSide(width), height: isSide(height) };

	const turned = (side: Side, on: boolean): string => {
		const n = numberIn(text[side]);
		if (n === undefined) return on ? '0' : fieldText(canvas[side]);
		return fieldText(on ? n - canvas[side] : canvas[side] + n);
	};
	const setRelative = (on: boolean) => {
		setText({ width: turned('width', on), height: turned('height', on) });
		setChoices((was) => ({ ...was, relative: on }));
	};

	return (
		<DialogForm
			title={t('image.canvasDialog.title')}
			applyLabel={t('image.fields.apply')}
			canApply={valid.width && valid.height}
			onApply={() => {
				if (!isSide(width) || !isSide(height)) return;
				remember(choices);
				onApply({ size: { width, height }, anchor: choices.anchor });
			}}
			onClose={onClose}
		>
			<SizeLine words="current" size={canvas} />
			<SizeFields
				text={text}
				invalid={{ width: !valid.width, height: !valid.height }}
				signed={relative}
				onChange={(side, value) => setText((was) => ({ ...was, [side]: value }))}
			/>
			{relative && isSide(width) && isSide(height) && (
				<SizeLine words="next" size={{ width, height }} />
			)}
			<div className="image-toggles">
				<Toggle
					label={t('image.canvasDialog.relative')}
					pressed={relative}
					onChange={setRelative}
				/>
			</div>
			<AnchorGrid
				value={choices.anchor}
				onChange={(anchor) => setChoices((was) => ({ ...was, anchor }))}
			/>
		</DialogForm>
	);
};

export const CanvasSizeDialog = ({
	placement,
	open,
	canvas,
	onApply,
	onClose,
}: Readonly<{
	placement: Floating;
	open: boolean;
	canvas: Size;
	onApply: (request: CanvasSizeRequest) => void;
	onClose: () => void;
}>) => (
	<PanelHost
		placement={placement}
		open={open}
		modal
		onClose={onClose}
		label={t('image.canvasDialog.title')}
	>
		<CanvasSizeForm canvas={canvas} onApply={onApply} onClose={onClose} />
	</PanelHost>
);

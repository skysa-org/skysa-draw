import { cell } from '@skysa/storage';
import { useState } from 'react';

import { DialogForm } from '../../components/ui/DialogForm.js';
import { PanelHost } from '../../components/ui/PanelHost.js';
import type { Floating } from '../../components/ui/placement.js';
import { Toggle } from '../../components/ui/Toggle.js';
import { t } from '../../i18n/t.js';
import type { Size } from '../document/canvasOps.js';
import {
	fieldText,
	isSide,
	numberIn,
	otherSide,
	SIDE,
	type Side,
	SizeFields,
	SizeLine,
	sizeText,
} from './SizeFields.js';

/** What Apply asks for: the new size, and whether raster layers are resampled to it. */
export type ImageSizeRequest = Size & Readonly<{ resample: boolean }>;

type SizeChoices = Readonly<{ constrain: boolean; resample: boolean }>;

const lastApplied = cell<SizeChoices>({ constrain: true, resample: true });

const ImageSizeForm = ({
	canvas,
	onApply,
	onClose,
}: Readonly<{
	canvas: Size;
	onApply: (request: ImageSizeRequest) => void;
	onClose: () => void;
}>) => {
	const [choices, setChoices] = useState(() => lastApplied.current);
	const [text, setText] = useState(() => sizeText(canvas));
	const width = numberIn(text.width);
	const height = numberIn(text.height);
	const valid = { width: isSide(width), height: isSide(height) };

	const linked = (side: Side, n: number): string => {
		const ratio = canvas[side] > 0 ? canvas[otherSide(side)] / canvas[side] : 1;
		return fieldText(Math.max(SIDE.min, Math.round(n * ratio)));
	};
	const change = (side: Side, value: string) => {
		const n = numberIn(value);
		const follows =
			choices.constrain && isSide(n) ? { [otherSide(side)]: linked(side, n) } : {};
		setText((was) => ({ ...was, [side]: value, ...follows }));
	};
	const link = (constrain: boolean) => {
		setChoices((was) => ({ ...was, constrain }));
		if (constrain && isSide(width))
			setText((was) => ({ ...was, height: linked('width', width) }));
	};

	return (
		<DialogForm
			title={t('image.sizeDialog.title')}
			applyLabel={t('image.fields.apply')}
			canApply={valid.width && valid.height}
			onApply={() => {
				if (!isSide(width) || !isSide(height)) return;
				lastApplied.current = choices;
				onApply({ width, height, resample: choices.resample });
			}}
			onClose={onClose}
		>
			<SizeLine words="current" size={canvas} />
			<SizeFields
				text={text}
				invalid={{ width: !valid.width, height: !valid.height }}
				onChange={change}
			/>
			<div className="image-toggles">
				<Toggle
					label={t('image.sizeDialog.constrain')}
					pressed={choices.constrain}
					onChange={link}
				/>
				<Toggle
					label={t('image.sizeDialog.resample')}
					pressed={choices.resample}
					onChange={(resample) => setChoices((was) => ({ ...was, resample }))}
				/>
			</div>
		</DialogForm>
	);
};

export const ImageSizeDialog = ({
	placement,
	open,
	canvas,
	onApply,
	onClose,
}: Readonly<{
	placement: Floating;
	open: boolean;
	canvas: Size;
	onApply: (request: ImageSizeRequest) => void;
	onClose: () => void;
}>) => (
	<PanelHost
		placement={placement}
		open={open}
		modal
		onClose={onClose}
		label={t('image.sizeDialog.title')}
	>
		<ImageSizeForm canvas={canvas} onApply={onApply} onClose={onClose} />
	</PanelHost>
);

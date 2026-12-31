import { cell } from '@skysa/storage';
import { useState } from 'react';

import { DialogForm } from '../../components/ui/DialogForm.js';
import { NumberField } from '../../components/ui/NumberField.js';
import { PanelHost } from '../../components/ui/PanelHost.js';
import type { Floating } from '../../components/ui/placement.js';
import { type RadioChoice, RadioRows } from '../../components/ui/RadioRows.js';
import { t } from '../../i18n/t.js';
import { fieldText, numberIn } from './SizeFields.js';

type Direction = 'clockwise' | 'counterclockwise';

type RotateChoices = Readonly<{ angle: number; direction: Direction }>;

const MOST_DEGREES = 359.99;

const lastApplied = cell<RotateChoices>({ angle: 0, direction: 'clockwise' });

const DIRECTIONS: readonly RadioChoice<Direction>[] = [
	{ value: 'clockwise', label: t('image.rotateDialog.clockwise') },
	{ value: 'counterclockwise', label: t('image.rotateDialog.counterclockwise') },
];

const isAngle = (n: number | undefined): n is number =>
	n !== undefined && Math.abs(n) <= MOST_DEGREES;

const RotateForm = ({
	onApply,
	onClose,
}: Readonly<{ onApply: (degrees: number) => void; onClose: () => void }>) => {
	const [direction, setDirection] = useState(() => lastApplied.current.direction);
	const [text, setText] = useState(() => fieldText(lastApplied.current.angle));
	const angle = numberIn(text);
	const valid = isAngle(angle);

	return (
		<DialogForm
			title={t('image.rotateDialog.title')}
			applyLabel={t('image.fields.apply')}
			canApply={valid}
			onApply={() => {
				if (!isAngle(angle)) return;
				lastApplied.current = { angle, direction };
				onApply(direction === 'clockwise' ? angle : -angle);
			}}
			onClose={onClose}
		>
			<NumberField
				label={t('image.rotateDialog.angle')}
				unit={t('image.fields.degrees')}
				value={text}
				invalid={!valid}
				signed
				min={-MOST_DEGREES}
				max={MOST_DEGREES}
				onChange={setText}
			/>
			<RadioRows
				legend={t('image.rotateDialog.direction')}
				choices={DIRECTIONS}
				value={direction}
				onChange={setDirection}
			/>
		</DialogForm>
	);
};

export const RotateDialog = ({
	placement,
	open,
	onApply,
	onClose,
}: Readonly<{
	placement: Floating;
	open: boolean;
	onApply: (degrees: number) => void;
	onClose: () => void;
}>) => (
	<PanelHost
		placement={placement}
		open={open}
		modal
		onClose={onClose}
		label={t('image.rotateDialog.title')}
	>
		<RotateForm onApply={onApply} onClose={onClose} />
	</PanelHost>
);

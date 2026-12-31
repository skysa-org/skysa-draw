import { cell } from '@skysa/storage';
import { useState } from 'react';

import { DialogForm } from '../../components/ui/DialogForm.js';
import { PanelHost } from '../../components/ui/PanelHost.js';
import type { Floating } from '../../components/ui/placement.js';
import { type RadioChoice, RadioRows } from '../../components/ui/RadioRows.js';
import { Toggle } from '../../components/ui/Toggle.js';
import { t } from '../../i18n/t.js';
import type { Sides, TrimBasis } from '../document/canvasOps.js';

/** What Apply asks for: what is cut away, and from where. */
export type TrimRequest = Readonly<{ basis: TrimBasis; sides: Sides }>;

const BASES: readonly RadioChoice<TrimBasis>[] = [
	{ value: 'transparent', label: t('image.trimDialog.bases.transparent') },
	{ value: 'topLeft', label: t('image.trimDialog.bases.topLeft') },
	{ value: 'bottomRight', label: t('image.trimDialog.bases.bottomRight') },
];

const SIDES: readonly (keyof Sides)[] = ['top', 'bottom', 'left', 'right'];

const lastApplied = cell<TrimRequest>({
	basis: 'transparent',
	sides: { top: true, bottom: true, left: true, right: true },
});

const TrimForm = ({
	onApply,
	onClose,
}: Readonly<{ onApply: (request: TrimRequest) => void; onClose: () => void }>) => {
	const [choices, setChoices] = useState(() => lastApplied.current);
	const { sides } = choices;
	return (
		<DialogForm
			title={t('image.trimDialog.title')}
			applyLabel={t('image.fields.apply')}
			canApply={SIDES.some((side) => sides[side])}
			onApply={() => {
				lastApplied.current = choices;
				onApply(choices);
			}}
			onClose={onClose}
		>
			<RadioRows
				legend={t('image.trimDialog.basedOn')}
				choices={BASES}
				value={choices.basis}
				onChange={(basis) => setChoices((was) => ({ ...was, basis }))}
			/>
			<fieldset className="field-group">
				<legend className="field-legend">{t('image.trimDialog.trimAway')}</legend>
				<div className="trim-sides">
					{SIDES.map((side) => (
						<Toggle
							key={side}
							label={t(`image.trimDialog.sides.${side}`)}
							pressed={sides[side]}
							onChange={(on) =>
								setChoices((was) => ({
									...was,
									sides: { ...was.sides, [side]: on },
								}))
							}
						/>
					))}
				</div>
			</fieldset>
		</DialogForm>
	);
};

export const TrimDialog = ({
	placement,
	open,
	onApply,
	onClose,
}: Readonly<{
	placement: Floating;
	open: boolean;
	onApply: (request: TrimRequest) => void;
	onClose: () => void;
}>) => (
	<PanelHost
		placement={placement}
		open={open}
		modal
		onClose={onClose}
		label={t('image.trimDialog.title')}
	>
		<TrimForm onApply={onApply} onClose={onClose} />
	</PanelHost>
);

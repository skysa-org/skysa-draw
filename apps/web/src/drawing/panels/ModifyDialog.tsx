import { cell } from '@skysa/storage';
import { useId, useState } from 'react';

import { useApply } from '../../components/ui/Applying.js';
import { DialogForm } from '../../components/ui/DialogForm.js';
import { PanelHost } from '../../components/ui/PanelHost.js';
import type { Floating } from '../../components/ui/placement.js';
import { SliderField } from '../../components/ui/SliderField.js';
import { t } from '../../i18n/t.js';
import type { Box } from '../geometry.js';
import {
	type AreaModify,
	MODIFY_LIMITS,
	modifyArea,
	modifyRadius,
} from '../tools/raster/areaOps.js';
import type { Region } from '../tools/types.js';

const WAYS: readonly AreaModify[] = ['expand', 'contract', 'smooth', 'border', 'feather'];

const WORDS = {
	expand: {
		name: 'selection.modify.expand.name',
		hint: 'selection.modify.expand.hint',
		radius: 'selection.modify.expand.radius',
		radiusValue: 'selection.modify.expand.radiusValue',
	},
	contract: {
		name: 'selection.modify.contract.name',
		hint: 'selection.modify.contract.hint',
		radius: 'selection.modify.contract.radius',
		radiusValue: 'selection.modify.contract.radiusValue',
	},
	smooth: {
		name: 'selection.modify.smooth.name',
		hint: 'selection.modify.smooth.hint',
		radius: 'selection.modify.smooth.radius',
		radiusValue: 'selection.modify.smooth.radiusValue',
	},
	border: {
		name: 'selection.modify.border.name',
		hint: 'selection.modify.border.hint',
		radius: 'selection.modify.border.radius',
		radiusValue: 'selection.modify.border.radiusValue',
	},
	feather: {
		name: 'selection.modify.feather.name',
		hint: 'selection.modify.feather.hint',
		radius: 'selection.modify.feather.radius',
		radiusValue: 'selection.modify.feather.radiusValue',
	},
} as const;

type ModifyChoices = Readonly<{
	how: AreaModify;
	radius: number;
}>;

type FormChoices = ModifyChoices & Readonly<{ feather: number }>;

const FIRST_CHOICES: ModifyChoices = { how: 'expand', radius: MODIFY_LIMITS.expand.min };

const lastApplied = cell<ModifyChoices>(FIRST_CHOICES);

const px = (n: number): string => t('editor.units.px', { n });

const ModifyForm = ({
	region,
	way,
	canvas,
	onApply,
	onClose,
}: Readonly<{
	region: Region | undefined;
	way: AreaModify | undefined;
	canvas: Box;
	onApply: (region: Region | undefined) => void;
	onClose: () => void;
}>) => {
	const group = useId();
	const apply = useApply();
	const [choices, setChoices] = useState<FormChoices>(() => ({
		...lastApplied.current,
		how: way ?? lastApplied.current.how,
		feather: region?.feather ?? 0,
	}));

	const { how } = choices;
	const feathering = how === 'feather';
	const radius = modifyRadius(how, feathering ? choices.feather : choices.radius);
	const setRadius = (value: number) =>
		setChoices((was) => (feathering ? { ...was, feather: value } : { ...was, radius: value }));

	return (
		<DialogForm
			title={t('selection.modify.title')}
			applyLabel={t('selection.modify.apply')}
			onApply={() => {
				lastApplied.current = { how, radius: feathering ? choices.radius : radius };
				if (region === undefined) return;
				const made = () => onApply(modifyArea(region, how, radius, canvas));
				if (feathering) made();
				else void apply(made, t('selection.modify.working'));
			}}
			onClose={onClose}
		>
			<fieldset className="field-group">
				<legend className="visually-hidden">{t('selection.modify.ways')}</legend>
				{WAYS.map((way) => (
					<label key={way} className="radio-row modify-way">
						<input
							type="radio"
							name={group}
							value={way}
							checked={how === way}
							aria-labelledby={`${group}-${way}`}
							aria-describedby={`${group}-${way}-hint`}
							onChange={() => setChoices((was) => ({ ...was, how: way }))}
						/>
						<span className="modify-words">
							<span id={`${group}-${way}`}>{t(WORDS[way].name)}</span>
							<span id={`${group}-${way}-hint`} className="modify-hint">
								{t(WORDS[way].hint)}
							</span>
						</span>
					</label>
				))}
			</fieldset>
			<SliderField
				label={t(WORDS[how].radius)}
				fieldLabel={t(WORDS[how].radiusValue)}
				value={radius}
				min={MODIFY_LIMITS[how].min}
				max={MODIFY_LIMITS[how].max}
				step={1}
				format={px}
				clamp={(value) => modifyRadius(how, value)}
				onChange={setRadius}
			/>
		</DialogForm>
	);
};

export const ModifyDialog = ({
	placement,
	open,
	region,
	way,
	canvas,
	onApply,
	onClose,
}: Readonly<{
	placement: Floating;
	open: boolean;
	region: Region | undefined;
	way?: AreaModify;
	canvas: Box;
	onApply: (region: Region | undefined) => void;
	onClose: () => void;
}>) => (
	<PanelHost
		placement={placement}
		open={open}
		modal
		onClose={onClose}
		label={t('selection.modify.title')}
	>
		<ModifyForm region={region} way={way} canvas={canvas} onApply={onApply} onClose={onClose} />
	</PanelHost>
);

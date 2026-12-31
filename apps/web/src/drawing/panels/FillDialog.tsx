import '../../styles/fillDialog.css';

import { BLEND_MODES, type BlendMode } from '@skysa/draw-core';
import { cell } from '@skysa/storage';
import { Fragment, useId, useState } from 'react';

import { classes } from '../../components/ui/classes.js';
import { toHex } from '../../components/ui/color.js';
import { ColorField } from '../../components/ui/ColorField.js';
import { DialogForm } from '../../components/ui/DialogForm.js';
import { PanelHost } from '../../components/ui/PanelHost.js';
import type { Floating } from '../../components/ui/placement.js';
import { Select } from '../../components/ui/Select.js';
import { SliderField } from '../../components/ui/SliderField.js';
import { t } from '../../i18n/t.js';
import type { FillContents, FillSpec } from '../tools/raster/areaFill.js';
import type { ToolOptions } from '../tools/types.js';
import { inkOf } from '../tools/vector/svg.js';
import { blendKey } from './blendKey.js';

const CONTENTS: readonly FillContents[] = ['fill', 'stroke', 'color', 'contentAware'];

const CONTENT_WORDS = {
	fill: 'selection.fill.fillColor',
	stroke: 'selection.fill.strokeColor',
	color: 'selection.fill.color',
	contentAware: 'selection.fill.contentAware',
} as const;

const BLEND_OPTIONS: readonly Readonly<{ value: BlendMode; label: string }>[] = BLEND_MODES.map(
	(mode) => ({ value: mode, label: t(blendKey(mode)) })
);

type FillChoices = Readonly<{
	contents: FillContents;
	color: string | undefined;
	mode: BlendMode;
	percent: number;
	preserveTransparency: boolean;
}>;

const FIRST_CHOICES: FillChoices = {
	contents: 'fill',
	color: undefined,
	mode: 'normal',
	percent: 100,
	preserveTransparency: false,
};

const lastApplied = cell<FillChoices>(FIRST_CHOICES);

const percentText = (n: number): string => t('editor.units.percent', { n });

const specOf = (choices: FillChoices, color: string): FillSpec => ({
	contents: choices.contents,
	...(choices.contents === 'color' ? { color } : {}),
	mode: choices.mode,
	opacity: choices.percent / 100,
	preserveTransparency: choices.preserveTransparency,
});

const FillForm = ({
	options,
	recent,
	onApply,
	onClose,
}: Readonly<{
	options: ToolOptions;
	recent: readonly string[] | undefined;
	onApply: (spec: FillSpec) => void;
	onClose: () => void;
}>) => {
	const group = useId();
	const [choices, setChoices] = useState(() => lastApplied.current);
	const set = (change: Partial<FillChoices>) => setChoices((was) => ({ ...was, ...change }));

	const fillInk = inkOf(options, 'fill');
	const color = choices.color ?? toHex(fillInk) ?? '#000000';
	const swatches: Readonly<Record<FillContents, string | undefined>> = {
		fill: fillInk,
		stroke: inkOf(options, 'stroke'),
		color,
		contentAware: undefined,
	};

	return (
		<DialogForm
			title={t('selection.fill.title')}
			applyLabel={t('selection.fill.apply')}
			onApply={() => {
				lastApplied.current = choices;
				onApply(specOf(choices, color));
			}}
			onClose={onClose}
		>
			<fieldset className="field-group">
				<legend className="field-legend">{t('selection.fill.contents')}</legend>
				{CONTENTS.map((contents) => (
					<Fragment key={contents}>
						<label className="radio-row">
							<input
								type="radio"
								name={group}
								value={contents}
								checked={choices.contents === contents}
								onChange={() => set({ contents })}
							/>
							<span
								className={classes(
									'fill-swatch',
									contents === 'contentAware' && 'is-picture'
								)}
								style={{ color: swatches[contents] }}
								aria-hidden="true"
							/>
							<span>{t(CONTENT_WORDS[contents])}</span>
						</label>
						{contents === 'color' && choices.contents === 'color' && (
							<div className="fill-color">
								<ColorField
									layout="stacked"
									label={t('selection.fill.colorValue')}
									hideLabel
									value={color}
									recent={recent}
									onChange={(value) => set({ color: value })}
								/>
							</div>
						)}
					</Fragment>
				))}
			</fieldset>
			<fieldset className="field-group">
				<legend className="field-legend">{t('selection.fill.blending')}</legend>
				<Select
					label={t('selection.fill.mode')}
					value={choices.mode}
					options={BLEND_OPTIONS}
					onChange={(mode) => set({ mode })}
				/>
				<SliderField
					label={t('selection.fill.opacity')}
					fieldLabel={t('selection.fill.opacityValue')}
					value={choices.percent}
					min={0}
					max={100}
					step={1}
					format={percentText}
					onChange={(percent) => set({ percent })}
				/>
				<label className="check-row">
					<input
						type="checkbox"
						checked={choices.preserveTransparency}
						onChange={(event) => set({ preserveTransparency: event.target.checked })}
					/>
					<span>{t('selection.fill.preserveTransparency')}</span>
				</label>
			</fieldset>
		</DialogForm>
	);
};

export const FillDialog = ({
	placement,
	open,
	options,
	recent,
	onApply,
	onClose,
}: Readonly<{
	placement: Floating;
	open: boolean;
	options: ToolOptions;
	recent?: readonly string[];
	onApply: (spec: FillSpec) => void;
	onClose: () => void;
}>) => (
	<PanelHost
		placement={placement}
		open={open}
		modal
		onClose={onClose}
		label={t('selection.fill.title')}
	>
		<FillForm options={options} recent={recent} onApply={onApply} onClose={onClose} />
	</PanelHost>
);

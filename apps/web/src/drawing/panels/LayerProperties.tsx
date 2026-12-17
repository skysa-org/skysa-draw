import { BLEND_MODES, type BlendMode } from '@skysa/draw-core';

import { Select } from '../../components/ui/Select.js';
import { useNameField } from '../../components/ui/useNameField.js';
import { t } from '../../i18n/t.js';
import { renameLayer, setLayerBlend, setLayerOpacity } from '../document/commands.js';
import type { EditorDocument, LayerInfo } from '../document/model.js';
import { layerDisplayName } from '../layerName.js';
import { AdjustmentsPanel } from './AdjustmentsPanel.js';
import { blendKey } from './blendKey.js';
import { LiveSlider } from './LiveSlider.js';
import { usePreview } from './usePreview.js';

const BLEND_OPTIONS: readonly Readonly<{ value: BlendMode; label: string }>[] = BLEND_MODES.map(
	(mode) => ({ value: mode, label: t(blendKey(mode)) })
);

const percent = (n: number): string => t('editor.units.percent', { n: Math.round(n * 100) });

/**
 * The layer's name as the user types it: a row's rename, and the properties'
 * field. It holds `draw:name` alone, with "Layer n" as the placeholder, so an
 * unnamed layer committed unchanged stays unnamed and no English is written
 * into the file (docs/decisions/0003-layers.md). Enter and leaving the field
 * commit, Escape cancels, and an empty field changes nothing.
 */
export const LayerNameField = ({
	document,
	layer,
	indexFromBottom,
	takeFocus = false,
	onDone,
}: Readonly<{
	document: EditorDocument;
	layer: LayerInfo;
	indexFromBottom: number;
	takeFocus?: boolean;
	onDone?: () => void;
}>) => {
	const commit = () => {
		if (!settle()) return;
		const name = value.trim();
		if (name !== '' && name !== layer.name) document.execute(renameLayer(layer.id, name));
		if (name === '') setValue(layer.name ?? '');
		onDone?.();
	};
	const cancel = () => {
		settle();
		setValue(layer.name ?? '');
		onDone?.();
	};
	const { element, value, setValue, onChange, onKeyDown, settle } = useNameField({
		initial: layer.name ?? '',
		onCancel: cancel,
		onEnter: commit,
		takeFocus,
		stopKeys: 'all',
	});

	return (
		<input
			ref={element}
			className="layer-name-field"
			aria-label={t('layers.name')}
			placeholder={layerDisplayName(layer, indexFromBottom)}
			value={value}
			onChange={onChange}
			onBlur={commit}
			onKeyDown={onKeyDown}
		/>
	);
};

export const LayerProperties = ({
	document,
	layer,
	indexFromBottom,
}: Readonly<{
	document: EditorDocument;
	layer: LayerInfo;
	indexFromBottom: number;
}>) => {
	const preview = usePreview(document);
	return (
		<div className="layer-properties">
			<LayerNameField
				key={`${layer.id}/${layer.name ?? ''}`}
				document={document}
				layer={layer}
				indexFromBottom={indexFromBottom}
			/>
			<LiveSlider
				label={t('layers.opacity')}
				value={layer.opacity}
				min={0}
				max={1}
				step={0.01}
				format={percent}
				onPreview={(opacity) => preview.show(() => setLayerOpacity(layer.id, opacity))}
				onCommit={(opacity) => {
					preview.restore();
					if (opacity !== layer.opacity)
						document.execute(setLayerOpacity(layer.id, opacity));
				}}
			/>
			<Select
				label={t('layers.blend')}
				value={layer.blend}
				options={BLEND_OPTIONS}
				onChange={(blend) => document.execute(setLayerBlend(layer.id, blend))}
			/>
			<AdjustmentsPanel key={layer.id} document={document} layer={layer} />
		</div>
	);
};

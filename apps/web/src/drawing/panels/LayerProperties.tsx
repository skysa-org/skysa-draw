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

/**
 * What can be set on a layer besides its place (docs/ARCHITECTURE.md §3,
 * "Layers"): its name, its opacity, its blend mode and its adjustments, each
 * written by a command, so each is undone as a stroke is. One component,
 * under the list in the layers sheet or drawer, and in the properties panel
 * of the dock. The opacity shows live while it is dragged and is one change
 * when it is let go (`LiveSlider`).
 */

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
	/** Focused, with its text selected, as it appears: a rename asked for. */
	takeFocus?: boolean;
	onDone?: () => void;
}>) => {
	// Whether Enter or Escape has had its say on what was typed, so that the
	// blur of a field going away with its row does not commit it again, or
	// commit what Escape threw away (`settle`).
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
	// The row around this field reads Delete and the arrows as its own, and
	// the frame the letters; a key typed into the name is the name's.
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
	/** Where the layer is from the bottom, for the name of a layer that has none. */
	indexFromBottom: number;
}>) => {
	const [preview, host] = usePreview(document);
	return (
		<div ref={host} className="layer-properties">
			{/* Keyed by the layer and its name, so the draft is the layer's own and
			    follows a rename made in the row or undone. */}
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
			{/* Keyed by the layer, so a preview under way stays with the layer it was for. */}
			<AdjustmentsPanel key={layer.id} document={document} layer={layer} />
		</div>
	);
};

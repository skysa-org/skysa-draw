import type { LayerKind } from '@skysa/draw-core';
import type { Dispatch } from 'react';

import { ColorPair } from '../../components/ui/ColorPair.js';
import { LayersIcon } from '../../components/ui/icons.js';
import type { Orientation } from '../../components/ui/ToolBar.js';
import { ToolButton } from '../../components/ui/ToolButton.js';
import { t } from '../../i18n/t.js';
import type { EditorAction } from '../editorState.js';
import type { Tool } from '../tools/types.js';
import { ToolGroups } from './ToolGroups.js';

type ToolButtonsProps = Readonly<{
	tool: Tool;
	layerKind: LayerKind | undefined;
	orientation: Orientation;
	fill: string;
	stroke: string;
	colorsOpen: boolean;
	layersOpen: boolean;
	dispatch: Dispatch<EditorAction>;
	onLayers: () => void;
}>;

/**
 * The tools in their groups (`ToolGroups`), fitted to the active layer's kind
 * and folded where the bar is short of room; then the colors and the layers,
 * which stay at the bar's far end (`editor.css`). The colors are where the
 * tool's options are set (`data-tool-options`, `tools/optionsRegion.ts`), as
 * the color panel they open is: a color picked or swapped there while the
 * text tool's field is open is the text's.
 */
export const ToolButtons = ({
	tool,
	layerKind,
	orientation,
	fill,
	stroke,
	colorsOpen,
	layersOpen,
	dispatch,
	onLayers,
}: ToolButtonsProps) => (
	<>
		<ToolGroups
			inHand={tool.id}
			layerKind={layerKind}
			orientation={orientation}
			onChoose={(toolId) => dispatch({ type: 'setTool', toolId })}
		/>
		<span className="tool-group-end">
			<span className="tool-options" data-tool-options="">
				<ColorPair
					fill={fill}
					stroke={stroke}
					open={colorsOpen}
					onToggle={() => dispatch({ type: 'togglePanel', panel: 'color' })}
				/>
			</span>
			<ToolButton
				icon={<LayersIcon />}
				label={t('layers.title')}
				pressed={layersOpen}
				onClick={onLayers}
			/>
		</span>
	</>
);

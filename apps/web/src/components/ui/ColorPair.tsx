import { useId } from 'react';

import { t } from '../../i18n/t.js';
import { classes } from './classes.js';
import { isNone, toHex } from './color.js';
import { ToolButton } from './ToolButton.js';

type Slot = 'fill' | 'stroke';

const shown = (color: string): string => toHex(color) ?? color.trim();

const NAMES: Readonly<Record<Slot, (color: string) => string>> = {
	fill: (color) =>
		isNone(color) ? t('colorPair.fillNone') : t('colorPair.fill', { color: shown(color) }),
	stroke: (color) =>
		isNone(color) ? t('colorPair.strokeNone') : t('colorPair.stroke', { color: shown(color) }),
};

const Square = ({ color, className }: Readonly<{ color: string; className?: string }>) => (
	<span
		className={classes('color-pair-square', isNone(color) && 'is-none', className)}
		style={isNone(color) ? undefined : { color }}
		aria-hidden="true"
	/>
);

/**
 * Two colors as one mark, the fill in front of the stroke, sized by where it
 * is drawn (`ui.css`): the pair's face in the tool bar, and the color panel's
 * reset, drawn in the colors it puts back, as Photoshop's is. Decoration: the
 * control it is in has the name.
 */
export const ColorPairMark = ({
	fill,
	stroke,
	className,
}: Readonly<{ fill: string; stroke: string; className?: string }>) => (
	<span className={classes('color-pair-mark', className)} aria-hidden="true">
		<Square color={stroke} className="color-pair-mark-stroke" />
		<Square color={fill} className="color-pair-mark-fill" />
	</span>
);

type ColorPairProps = Readonly<{
	fill: string;
	stroke: string;
	open: boolean;
	onToggle: () => void;
}>;

/**
 * The pair as one tool button, its face the two colors, named for the pair
 * and described by what each color is now, which a screen reader says after
 * the name.
 */
export const ColorPair = ({ fill, stroke, open, onToggle }: ColorPairProps) => {
	const id = useId();
	return (
		<span className="color-pair">
			<ToolButton
				icon={<ColorPairMark fill={fill} stroke={stroke} />}
				label={t('colorPair.title')}
				describedBy={`${id}-fill ${id}-stroke`}
				pressed={open}
				onClick={onToggle}
			/>
			<span id={`${id}-fill`} hidden>
				{NAMES.fill(fill)}
			</span>
			<span id={`${id}-stroke`} hidden>
				{NAMES.stroke(stroke)}
			</span>
		</span>
	);
};

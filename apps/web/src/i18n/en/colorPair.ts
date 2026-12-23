/**
 * The two colors in the tool bar (docs/ARCHITECTURE.md §7, "The
 * interface"): one button for the pair, which opens and closes the color
 * panel, described by what each color is; and the reset, which is the color
 * panel's. `{color}` is a color as `#rrggbb` where it has that form, and as
 * the drawing wrote it where it does not.
 */
export const colorPair = {
	title: 'Colors',
	fill: 'Fill color: {color}',
	fillNone: 'Fill color: none',
	stroke: 'Stroke color: {color}',
	strokeNone: 'Stroke color: none',
	reset: 'Reset colors',
} as const;

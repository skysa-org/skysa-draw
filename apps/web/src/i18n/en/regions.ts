/** The marquee and the lasso, and the area they select (docs/ARCHITECTURE.md §7, "Tools"). */
export const regions = {
	clear: 'Clear selected area',
	fill: 'Fill selected area',
	viaCopy: 'Layer via copy',
	viaCut: 'Layer via cut',
	move: 'Move selected pixels',
	empty: 'The selected area of “{name}” is empty.',
} as const;

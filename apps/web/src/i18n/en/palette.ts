/**
 * The command palette and keyboard shortcuts reference (`drawing/CommandPalette.tsx`):
 * one searchable list of tools, actions, and their keys from `keys.ts`.
 * `{query}` is what the user typed when nothing matches.
 */
export const palette = {
	title: 'Command palette and keyboard shortcuts',
	search: 'Search commands and shortcuts',
	placeholder: 'Search commands and shortcuts…',
	close: 'Close',
	noMatch: 'No commands match “{query}”.',
	groups: {
		tools: 'Tools',
		edit: 'Edit',
		selection: 'Selection',
		view: 'View',
		layers: 'Layers',
		color: 'Color',
		file: 'File',
	},
	commands: {
		sizeUp: 'Increase brush size',
		sizeDown: 'Decrease brush size',
		resetColors: 'Reset colors',
		toggleSnap: 'Toggle snap',
		commit: 'Commit active edit',
		escape: 'Cancel active edit',
		toggleLayers: 'Toggle layers panel',
		toggleColor: 'Toggle color panel',
		pan: 'Pan canvas (hold)',
		nudge: 'Nudge selection',
		nudgeFast: 'Nudge selection (10 px)',
	},
	keys: {
		space: 'Space',
		arrows: 'Arrows',
		shiftArrows: 'Shift+Arrows',
		macShiftArrows: '⇧Arrows',
	},
} as const;

/**
 * The shared components (docs/ARCHITECTURE.md §7, "The interface"): the few
 * words a panel, a sheet, a menu or a field says of itself, whatever it holds.
 * `{label}` is a control's name and `{shortcut}` its key, `{hex}` a color as
 * `#rrggbb`.
 */
export const ui = {
	closePanel: 'Close panel',
	sheetHandle: 'Drag to resize',
	labelWithShortcut: '{label} ({shortcut})',
	hex: '{label} (hex)',
	none: 'None',
	recentColors: 'Recent colors',
	recentColor: 'Use {hex}',
	applying: 'Applying…',
} as const;

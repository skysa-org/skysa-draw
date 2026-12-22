/**
 * The editor's frame (docs/ARCHITECTURE.md §7, "The interface"): the top bar,
 * the panes named for a screen reader, zoom and color. `{title}` is the
 * drawing's title, `{percent}` a zoom level, `{n}` an option's value.
 * `conflictTitle` marks a copy's title as its file name is marked, with
 * `{stamp}` the time, UTC to the minute.
 */
export const editor = {
	back: 'Back to drawings',
	library: 'Drawings',
	undo: 'Undo',
	redo: 'Redo',
	more: 'More',
	saved: 'Saved',
	saving: 'Saving…',
	panes: {
		tools: 'Tools',
		options: 'Tool options',
		canvas: 'Canvas',
		properties: 'Properties',
		dock: 'Layers and properties',
	},
	zoom: {
		fit: 'Fit to window',
		actual: 'Actual size',
		in: 'Zoom in',
		out: 'Zoom out',
		level: '{percent}%',
	},
	units: {
		px: '{n} px',
		percent: '{n}%',
		degrees: '{n}°',
	},
	export: 'Export…',
	placePicture: 'Place picture…',
	pictureFile: 'Picture to place',
	placingPicture: 'Placing the picture…',

	color: {
		title: 'Color',
		fill: 'Fill',
		stroke: 'Stroke',
		swap: 'Swap colors',
	},
	linked: {
		blocked:
			'This drawing links to pictures on other sites. They are not loaded, since loading them tells those sites that you opened it.',
		blockedUndoable:
			'This drawing links to pictures on other sites. They are not loaded, since loading them tells those sites that you opened it. Loading them opens the drawing again, and your changes so far can no longer be undone.',
		load: 'Load linked pictures',
		dismiss: 'Dismiss',
		failed: 'The linked pictures were not loaded. Your last changes may not be saved yet. Try again in a moment.',
	},
	unreadable: 'This file cannot be edited here. It is shown as the browser draws it.',
	keptCopy: 'This drawing changed elsewhere, so your edits were kept in a copy, “{title}”.',
	keptDeleted: 'This drawing was deleted elsewhere, so your edits were kept as “{title}”.',
	conflictTitle: '{title} (conflict {stamp})',
	notFound:
		'This drawing is not on this device. It may have been deleted, or not have arrived here yet.',
} as const;

/** The list of drawings, and the one that is open. `{title}` is a drawing's title. */
export const drawings = {
	new: 'New drawing',
	/** The title a drawing is made with, until it is given one. */
	untitled: 'Untitled',
	/** A folder with no drawings in it. */
	none: 'No drawings here yet.',
	/** Nothing open in the drawing pane. */
	nothingOpen: 'Choose a drawing, or make a new one.',
	/** Shown after a short delay while the folder's drawings load. */
	loading: 'Loading drawings…',
	/** The open drawing's picture, for a screen reader. */
	preview: 'Preview of “{title}”',
	/** Search field label and placeholder in the drawing list. */
	searchLabel: 'Filter drawings',
	searchPlaceholder: 'Filter drawings…',
	clearSearch: 'Clear filter',
	/** Shown when the search filter matches no drawings in the current folder. */
	noMatches: 'No drawings match “{query}”.',
	/** Row actions menu button label. */
	more: 'Options for “{title}”',
	rename: 'Rename',
	/** The title's tooltip in the editor's top bar. */
	renameHint: 'Double-click to rename',
	/** The rename field's label. */
	title: 'Title',
	save: 'Save',
	duplicate: 'Duplicate',
	/** Title given to a duplicated drawing. */
	copyTitle: '{title} copy',
	moveTo: 'Move to folder',
	/** Export a single drawing as SVG from the list menu. */
	export: 'Export SVG',
	delete: 'Delete',
	/** Asked before a drawing is deleted. */
	confirmDelete: 'Delete “{title}”? This cannot be undone on this device.',
	/** A list row, for a screen reader: the title and when it last changed. */
	changed: 'Changed {when}',
} as const;

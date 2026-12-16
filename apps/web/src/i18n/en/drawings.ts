/** The list of drawings, and the one that is open. `{title}` is a drawing's title. */
export const drawings = {
	new: 'New drawing',
	/** The title a drawing is made with, until it is given one. */
	untitled: 'Untitled',
	/** A folder with no drawings in it. */
	none: 'No drawings here yet.',
	/** Nothing open in the drawing pane. */
	nothingOpen: 'Choose a drawing, or make a new one.',
	/** The open drawing's picture, for a screen reader. */
	preview: 'Preview of “{title}”',
	rename: 'Rename',
	/** The title's tooltip in the editor's top bar. */
	renameHint: 'Double-click to rename',
	/** The rename field's label. */
	title: 'Title',
	save: 'Save',
	delete: 'Delete',
	/** The top bar's More: moves the open drawing to another folder. */
	move: 'Move to folder…',
	/** Pinned on this device: first in its folder's list. */
	pin: 'Pin to top',
	unpin: 'Unpin',
	/** Said after a pinned drawing's title in the list. */
	pinned: 'Pinned',
	/** Asked before a drawing is deleted, which a notice then offers back for a few seconds. */
	confirmDelete: 'Delete “{title}”?',
	/** A list row, for a screen reader: the title and when it last changed. */
	changed: 'Changed {when}',
} as const;

/** The folders down the side. `{name}` is a folder's name. */
export const folders = {
	/** The root: every drawing not in a folder. */
	all: 'All drawings',
	new: 'New folder',
	/** The new folder field's label. */
	name: 'Folder name',
	create: 'Create',
	/** The name given to a folder with nothing usable in its name. */
	unnamed: 'Untitled',
	exists: 'There is already a folder called “{name}”.',
	/** How many drawings are under a folder, at any depth, said after its name. */
	count: {
		one: '{count} drawing',
		other: '{count} drawings',
	},
	/** A folder's disclosure: `{name}` is the folder's. */
	inside: 'Folders inside “{name}”',
	/** A folder's row menu, and what is in it. */
	more: 'More for “{name}”',
	rename: 'Rename',
	save: 'Save',
	move: 'Move…',
	delete: 'Delete',
	/** Pins, on this device: a pinned folder is first, or last, among the folders beside it. */
	pinTop: 'Pin to top',
	pinBottom: 'Pin to bottom',
	unpin: 'Unpin',
	/** Said after a pinned folder's name. */
	pinnedTop: 'Pinned to the top',
	pinnedBottom: 'Pinned to the bottom',
	/** Asked before a folder is deleted, which a notice then offers back for a few seconds. */
	confirmDelete: {
		one: 'Delete the folder “{name}” and the {count} drawing in it?',
		other: 'Delete the folder “{name}” and the {count} drawings in it?',
	},
	confirmDeleteEmpty: 'Delete the folder “{name}”?',
	/** The move dialog, for a folder or a drawing: `{name}` is what moves. */
	moveTitle: 'Move “{name}”',
	moveTo: 'Move to',
	moveApply: 'Move',
	/** Where a folder or a drawing goes when it goes in no folder: the top of the source. */
	topLevel: 'Top level',
	/** A change to the folders the store did not take, for a reason the user cannot do anything about. */
	failed: 'That did not work. Try again.',
	/** A folder of drawings dragged onto a row of its own, or one inside it. */
	intoItself: 'A folder cannot be moved inside itself.',
} as const;

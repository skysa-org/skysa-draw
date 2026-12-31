/** The folders down the side. `{name}` is a folder's name. */
export const folders = {
	/** The root: every drawing not in a folder. */
	all: 'All drawings',
	new: 'New folder',
	newSubfolder: 'New subfolder',
	/** The new folder field's label. */
	name: 'Folder name',
	create: 'Create',
	save: 'Save',
	rename: 'Rename',
	delete: 'Delete',
	/** Row actions menu button label. */
	more: 'Options for “{name}”',
	expand: 'Expand “{name}”',
	collapse: 'Collapse “{name}”',
	/** Asked before deleting an empty folder. */
	confirmDelete: 'Delete “{name}”?',
	/** Asked before deleting a folder that holds drawings. */
	confirmDeleteWithDrawings: {
		one: 'Delete “{name}” and its {count} drawing? This cannot be undone on this device.',
		other: 'Delete “{name}” and its {count} drawings? This cannot be undone on this device.',
	},
	/** The name given to a folder with nothing usable in its name. */
	unnamed: 'Untitled',
	exists: 'There is already a folder called “{name}”.',
} as const;

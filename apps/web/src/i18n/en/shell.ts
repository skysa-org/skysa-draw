/**
 * The frame around everything: what it says when the app itself is in trouble,
 * and the screen around the drawings.
 */
export const shell = {
	error: {
		title: 'Something went wrong',
		text: 'The app hit an error it could not recover from by itself. The drawings saved on this device have not been touched.',
		details: 'What the error said',
	},
	update: {
		available: 'A new version is available.',
		updating: 'Updating…',
		slow: 'Still updating. If the app has not reloaded in a few minutes, close all of its windows and open it again.',
	},
	/** The three panes, named for a screen reader. */
	panes: {
		folders: 'Folders',
		drawings: 'Drawings',
		drawing: 'Drawing',
	},
	/**
	 * The library's path bar, where there is no room for the sources as tabs:
	 * the source › the folder › the drawing, each step a panel (`PathBar`).
	 */
	bar: {
		/** The bar, named for a screen reader. */
		label: 'Where you are',
		/** The source's step, read out; `{value}` is the source's name. */
		source: 'Source: {value}',
		/** The folder's step, read out; `{value}` is its path, or All drawings. */
		folder: 'Folder: {value}',
		/** The button that swaps the steps for the search field. */
		search: 'Search',
		/** The button that puts the field away and brings the steps back. */
		closeSearch: 'Close search',
	},
	/** A newer build in another window has the database, or is waiting for it (`StaleTabGate`). */
	staleTab: {
		text: 'A newer version of the app is open in another window, and this one can no longer save. Reload to carry on here.',
		notYet: 'Not yet',
		cannotSave:
			'This window is out of date and cannot save. Export what you need, then reload.',
		waiting:
			'Waiting for an older window of this app to finish. If this does not go away, close the other windows.',
	},
	/** The notice that offers a delete back, for a few seconds (`DeletedNotice`). */
	deleted: {
		/** `{title}` is the drawing's. */
		drawing: '“{title}” deleted.',
		/** `{name}` is the folder's; `{count}` the drawings that went with it. */
		folder: {
			one: 'Folder “{name}” and {count} drawing deleted.',
			other: 'Folder “{name}” and {count} drawings deleted.',
		},
		/** A folder that held no drawings. */
		emptyFolder: 'Folder “{name}” deleted.',
		undo: 'Undo',
		dismiss: 'Dismiss',
		/** The undo did not go through; the notice stays until it is dismissed. */
		notBack: 'It could not be brought back. Try again, or dismiss this to leave it deleted.',
		/** The source it was in is no longer on this device. */
		sourceGone:
			'It could not be brought back: the storage it was in is no longer connected on this device.',
	},
	sync: {
		/** A provider request given up on: the words reach the storage panel. */
		timedOut: 'The storage provider did not answer in time.',
	},
} as const;

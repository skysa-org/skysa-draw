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
	panes: {
		folders: 'Folders',
		drawings: 'Drawings',
		drawing: 'Drawing',
	},
	bar: {
		label: 'Where you are',
		source: 'Source: {value}',
		folder: 'Folder: {value}',
		search: 'Search',
		closeSearch: 'Close search',
	},
	staleTab: {
		text: 'A newer version of the app is open in another window, and this one can no longer save. Reload to carry on here.',
		notYet: 'Not yet',
		cannotSave:
			'This window is out of date and cannot save. Export what you need, then reload.',
		waiting:
			'Waiting for an older window of this app to finish. If this does not go away, close the other windows.',
	},
	keptElsewhere: 'Your edits were kept as “{title}”, in {source}.',
	deleted: {
		drawing: '“{title}” deleted.',
		folder: {
			one: 'Folder “{name}” and {count} drawing deleted.',
			other: 'Folder “{name}” and {count} drawings deleted.',
		},
		emptyFolder: 'Folder “{name}” deleted.',
		undo: 'Undo',
		dismiss: 'Dismiss',
		notBack: 'It could not be brought back. Try again, or dismiss this to leave it deleted.',
		sourceGone:
			'It could not be brought back: the storage it was in is no longer connected on this device.',
	},
	sync: {
		timedOut: 'The storage provider did not answer in time.',
	},
} as const;

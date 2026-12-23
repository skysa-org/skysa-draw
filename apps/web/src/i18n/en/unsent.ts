/**
 * What a source holds that its storage was never sent, and what can become of
 * it: the questions before a source is disconnected, the panel of a source
 * this device no longer reaches, and moving that work into another source.
 *
 * {provider} is a storage provider's name ("Dropbox"); {source} is a source's
 * name, which may be the provider's with the account's after it ("Dropbox ·
 * ann@example.com") or the name the user gave it.
 *
 * A message counts one thing, so where more than one kind is going it is
 * chosen by the last one named, and the others are given already said from
 * `counted` ({drawings}, {folders}, {deletes}, {list}: "2 drawings");
 * {leftBehind} is one of the `move.left` sentences.
 */
export const unsent = {
	counted: {
		drawings: { one: '{count} drawing', other: '{count} drawings' },
		drawingsNotSent: {
			one: '{count} drawing not yet sent',
			other: '{count} drawings not yet sent',
		},
		renames: { one: '{count} rename', other: '{count} renames' },
		deletes: { one: '{count} delete', other: '{count} deletes' },
		folders: { one: '{count} folder', other: '{count} folders' },
		folderDeletes: { one: '{count} folder delete', other: '{count} folder deletes' },
		filesNotYetUploaded: {
			one: '{count} file not yet uploaded',
			other: '{count} files not yet uploaded',
		},
		filesNotUploaded: { one: '{count} file not uploaded', other: '{count} files not uploaded' },
	},
	discard: {
		forGood: 'Discard for good',
		downloadFirst: 'Download them first',
		unsentOnly: 'Discard what this source never sent?',
	},
	cannotList:
		'A drawing here has changes that could not be saved yet, so it cannot be listed. Open it and export a copy somewhere safe first.',
	disconnect: {
		group: 'Disconnect',
		confirm: 'Disconnect',
		plain: 'Disconnect {name} from this device? Its drawings are removed from this device. Nothing is deleted from {provider}; connect it again to get them back.',
		headline: {
			one: '{count} change on this device has not reached {provider}, and cannot once it is disconnected.',
			other: '{count} changes on this device have not reached {provider}, and cannot once it is disconnected.',
		},
		unverified:
			'Everything this device holds for {provider} is listed below. This source was connected again and its files have not been checked against {provider} yet, so nothing here can be told apart from work that was never sent. Most of it is probably already there. Cancel, and connecting again while this device is online settles it.',
		offline:
			'They cannot be sent right now (this device is offline). Cancel and try again later to keep them.',
		blocked:
			'They cannot be sent right now (a change has been refused too many times). Cancel and try again later to keep them.',
		others: {
			unknown:
				'Other devices connected to it stay connected. If this is the last one, the account is disconnected too.',
			none: 'This is the only device connected to it, so the account is disconnected too.',
			single: 'The other device connected to it stays connected and keeps syncing.',
			several: {
				other: 'The {count} other devices connected to it stay connected and keep syncing.',
			},
		},
		drawings: 'Drawings that have not been sent',
		more: { one: '… and {count} more', other: '… and {count} more' },
		rest: 'The rest of the drawings that have not been sent',
		movingLeaves: 'Moving takes the drawings, not the rest: {leftBehind}',
		discardThem: 'Discard them…',
		downloadThem: 'Download them',
		discardDrawing: 'Discard this drawing? It exists nowhere else. This cannot be undone.',
		discardDrawings: {
			other: 'Discard these {count} drawings? They exist nowhere else. This cannot be undone.',
		},
		discardDrawingUnverified:
			'Discard this drawing? Most are probably still in {provider}, but this device has not been able to check, so it cannot promise it. This cannot be undone.',
		discardDrawingsUnverified: {
			other: 'Discard these {count} drawings? Most are probably still in {provider}, but this device has not been able to check, so it cannot promise it. This cannot be undone.',
		},
	},
	detached: {
		panel: 'Storage',
		title: '{source} is disconnected',
		nothingWaiting: 'Nothing here is waiting to be sent.',
		waiting: {
			one: '{count} change here was never sent, and is kept on this device until you reconnect, download or discard it.',
			other: '{count} changes here were never sent, and are kept on this device until you reconnect, download or discard them.',
		},
		restRemoved:
			'Everything else of this source’s was removed from this device, and comes back when it is connected again.',
		stillOwed: {
			one: '{count} drawing deleted here will be deleted from {provider} when you reconnect, even if it has been changed there since. Discard withdraws that.',
			other: '{count} drawings deleted here will be deleted from {provider} when you reconnect, even if they have been changed there since. Discard withdraws that.',
		},
		stillOwedUnknown: {
			one: '{count} drawing deleted here will be deleted from the account when you reconnect, even if it has been changed there since. Discard withdraws that.',
			other: '{count} drawings deleted here will be deleted from the account when you reconnect, even if they have been changed there since. Discard withdraws that.',
		},
		unknownAccount:
			'This device no longer knows which account it was, so it cannot be connected again from here.',
		download: 'Download',
		discard: 'Discard…',
		remove: 'Remove this source from this device? Nothing in it is waiting.',
		removeButton: 'Remove',
		discardDrawing: 'Discard this drawing?',
		discardDrawings: { other: 'Discard these {count} drawings?' },
		toDiscard: 'Drawings to discard',
		alsoGoing: 'Also never sent, and also forgotten: {list}.',
		nowhereElse: 'These exist nowhere else. This cannot be undone.',
		cannotMove:
			'A drawing here has changes that could not be saved yet, so it cannot be moved. Open it and export a copy somewhere safe first.',
		notDiscarded: 'That did not work. Nothing has been discarded.',
		notMoved: 'That did not work. Nothing has been moved.',
		heldBack:
			'A drawing here has changes that could not be saved, so the drawing and this source have been kept. Open the drawing and export a copy somewhere safe.',
		discardedAs: {
			kept: 'Something was saved in this source after the list was shown. It was not on the list, so it has been kept.',
			reconnected: 'This source was connected again meanwhile. Nothing has been discarded.',
		},
		movedAs: {
			kept: 'Something was saved in this source after the list was shown. It was not on the list, so it has been kept here.',
			reconnected: 'This source was connected again meanwhile. Nothing has been moved.',
			noTarget: 'That source is not connected any more, so nothing was moved.',
			unverified:
				'This source has not been checked against its account yet, so what it holds cannot be told apart from work that was never sent. Nothing was moved.',
			nothing: 'There was nothing here to move, so nothing was moved.',
		},
	},
	move: {
		which: 'Which source',
		group: 'Move to another source',
		confirm: 'Move them',
		offer: {
			drawings: {
				one: 'Move {count} drawing to {target}…',
				other: 'Move {count} drawings to {target}…',
			},
			folders: {
				one: 'Move {count} folder to {target}…',
				other: 'Move {count} folders to {target}…',
			},
			files: {
				one: 'Move {count} file to {target}…',
				other: 'Move {count} files to {target}…',
			},
			drawingsFolders: {
				one: 'Move {drawings} and {count} folder to {target}…',
				other: 'Move {drawings} and {count} folders to {target}…',
			},
			drawingsFiles: {
				one: 'Move {drawings} and {count} file to {target}…',
				other: 'Move {drawings} and {count} files to {target}…',
			},
			foldersFiles: {
				one: 'Move {folders} and {count} file to {target}…',
				other: 'Move {folders} and {count} files to {target}…',
			},
			all: {
				one: 'Move {drawings}, {folders} and {count} file to {target}…',
				other: 'Move {drawings}, {folders} and {count} files to {target}…',
			},
		},
		going: {
			drawings: {
				one: '{count} drawing will be uploaded to {target}.',
				other: '{count} drawings will be uploaded to {target}.',
			},
			folders: {
				one: '{count} folder will be uploaded to {target}.',
				other: '{count} folders will be uploaded to {target}.',
			},
			files: {
				one: '{count} file will be uploaded to {target}.',
				other: '{count} files will be uploaded to {target}.',
			},
			drawingsFolders: {
				one: '{drawings} and {count} folder will be uploaded to {target}.',
				other: '{drawings} and {count} folders will be uploaded to {target}.',
			},
			drawingsFiles: {
				one: '{drawings} and {count} file will be uploaded to {target}.',
				other: '{drawings} and {count} files will be uploaded to {target}.',
			},
			foldersFiles: {
				one: '{folders} and {count} file will be uploaded to {target}.',
				other: '{folders} and {count} files will be uploaded to {target}.',
			},
			all: {
				one: '{drawings}, {folders} and {count} file will be uploaded to {target}.',
				other: '{drawings}, {folders} and {count} files will be uploaded to {target}.',
			},
		},
		alsoThere: {
			one: '{count} of them also exists in {source} in an older version, which stays there.',
			other: '{count} of them also exist in {source} in an older version, which stays there.',
		},
		linked: 'Pictures and files they link go with them where this device holds them; any it has never downloaded stay in {source}.',
		left: {
			deletes: {
				one: '{count} delete was never sent; {source} keeps those files as they are.',
				other: '{count} deletes were never sent; {source} keeps those files as they are.',
			},
			renames: {
				one: '{count} rename was never sent; {source} keeps those files as they are.',
				other: '{count} renames were never sent; {source} keeps those files as they are.',
			},
			both: {
				one: '{deletes} and {count} rename were never sent; {source} keeps those files as they are.',
				other: '{deletes} and {count} renames were never sent; {source} keeps those files as they are.',
			},
		},
	},
} as const;

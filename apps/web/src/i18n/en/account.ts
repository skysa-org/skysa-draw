/**
 * The account panel under the sources in the library (docs/ARCHITECTURE.md
 * §6): how a source's syncing is going, what it needs from the user, the
 * devices holding it, and letting it go. What a source is called where the
 * user has not named it, and how far a long run has got, are the sync
 * layer's words (`connection`).
 *
 * `{provider}` is a storage provider's name ("Dropbox", "Google Drive"), or
 * `connection.someStorage` where a source no longer says which it was.
 *
 * `{account}` is the account's name at the provider, often an email address;
 * `{time}` and `{when}` are a time today, or a date. "conflict" in `conflicts`
 * is the word in a copy's file name, which stays English in every language,
 * and "Sync now" in `stuck` is the menu item `menu.syncNow`.
 */
export const account = {
	leftAtProvider: {
		onedrive:
			'Microsoft keeps this app’s access to its folder after it is disconnected, until it is removed there: <consent>microsoft.com/consent</consent> for a personal account; <myApps>My Apps</myApps> for a work or school account, or ask your administrator.',
	},
	region: 'Storage',
	menu: {
		sourceLabel: 'Options for “{name}”',
		rename: 'Rename',
		about: 'About {provider}',
		downloadAll: 'Download all drawings',
		syncNow: 'Sync now',
		rescan: 'Re-scan from scratch',
		stopHere: 'Stop syncing on this device',
		disconnect: 'Disconnect',
	},
	local: {
		unreachable: 'Connecting storage needs the server, which cannot be reached.',
		mayClear:
			'This browser may clear them without warning. To keep them, connect storage or download them.',
		line: 'On this device only',
	},
	line: {
		syncing: 'Syncing…',
		waiting: 'Waiting for a tab',
		synced: 'Synced',
		syncedAt: 'Synced {time}',
		offline: 'Offline',
		retrying: 'Trying again shortly',
		notSyncing: 'Not syncing',
		sending: '{done} of {total} sent',
		receiving: '{done} of {total} received',
		looking: {
			one: '{count} drawing found',
			other: '{count} drawings found',
		},
		paused: 'Paused',
		lookingStart: 'Looking for drawings…',
		checking: 'Checking…',
		checkingFound: {
			one: '{count} change found',
			other: '{count} changes found',
		},
	},
	title: {
		syncing: 'Syncing with {provider}',
		syncingAs: 'Syncing with {provider} · {account}',
	},
	progress: 'Sync progress',
	details: {
		title: 'Syncing with {provider}',
		titleAs: 'Syncing with {provider} · {account}',
		pausedTitle: 'Syncing paused',
		pause: 'Pause syncing',
		pauseHint:
			'Pausing stops this sync now. Nothing syncs on this device until you resume it, choose Sync now, or open the app again.',
		resume: 'Resume syncing',
	},
	status: {
		syncing: 'Syncing…',
		waiting:
			'Syncing is waiting for another tab or window of this app to finish with the drawings on this device. If this does not go away, close the app’s other tabs.',
		synced: 'Synced',
		syncedAt: 'Synced {time}',
		offline: 'Offline. Changes are kept on this device and sync when the connection is back.',
		retrying: 'Could not sync with {provider}. Trying again shortly ({error}).',
		paused: 'Syncing with {provider} is paused on this device. Your edits are kept here and sent when it resumes.',
		lookingStart: 'Looking for drawings in {provider}…',
		checking: 'Checking {provider} for changes…',
		cannotSync: 'This app cannot sync with {provider} yet.',
		refused: {
			notAllowed: 'This account is not allowed to sync on this server.',
			lapsed: "This account's access to sync on this server has lapsed.",
			limitReached: 'This server is at its limit for syncing accounts.',
			unspecified: 'This account cannot sync on this server.',
		},
		notFound: 'The server no longer has this {provider} connection.',
		notSent:
			'Some changes could not be sent to {provider}. They will be tried again ({error}).',
		unknownError: 'unknown error',
	},
	stuck: {
		write: {
			one: '{provider} would not take the edit to {path} after {count} try ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
			other: '{provider} would not take the edit to {path} after {count} tries ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
		},
		move: {
			one: '{provider} would not take the rename of {path} after {count} try ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
			other: '{provider} would not take the rename of {path} after {count} tries ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
		},
		delete: {
			one: '{provider} would not take the deletion of {path} after {count} try ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
			other: '{provider} would not take the deletion of {path} after {count} tries ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
		},
		mkdir: {
			one: '{provider} would not take the new folder {path} after {count} try ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
			other: '{provider} would not take the new folder {path} after {count} tries ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
		},
		rmdir: {
			one: '{provider} would not take the removal of the folder {path} after {count} try ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
			other: '{provider} would not take the removal of the folder {path} after {count} tries ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
		},
		upload: {
			one: '{provider} would not take the upload of {path} after {count} try ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
			other: '{provider} would not take the upload of {path} after {count} tries ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
		},
		moveFile: {
			one: '{provider} would not take the move of the file to {path} after {count} try ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
			other: '{provider} would not take the move of the file to {path} after {count} tries ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
		},
		deleteFile: {
			one: '{provider} would not take the deletion of the file {path} after {count} try ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
			other: '{provider} would not take the deletion of the file {path} after {count} tries ({error}). Everything queued behind it is waiting. “Sync now” tries again.',
		},
		malformed: {
			one: 'A change to {path} could not be sent to {provider} after {count} try: this version of the app cannot read it ({error}). Everything queued behind it is waiting. Updating the app may let it through.',
			other: 'A change to {path} could not be sent to {provider} after {count} tries: this version of the app cannot read it ({error}). Everything queued behind it is waiting. Updating the app may let it through.',
		},
	},
	openDrawing: 'Open the drawing',
	conflicts: {
		one: 'A drawing was edited here and elsewhere at once. Both versions are kept; the copy has "conflict" in its name.',
		other: '{count} drawings were edited here and elsewhere at once. Both versions of each are kept; the copies have "conflict" in their names.',
	},
	unreadable: {
		files: {
			one: '<path>{path}</path> in {provider} is not an SVG drawing this app can read, so it is left alone: not shown here, not changed. Save it as an SVG file, or delete it, and it will be read.',
			other: '{count} files in {provider} are not SVG drawings this app can read, so they are left alone: <paths></paths>. Save them as SVG files, or delete them, and they will be read.',
		},
		moved: {
			one: 'A drawing of yours had that name; it is now at <paths></paths>.',
			other: 'Drawings of yours had those names; they are now at <paths></paths>.',
		},
	},
	paths: {
		separator: ', ',
		more: {
			one: '<list></list>, … and {count} more',
			other: '<list></list>, … and {count} more',
		},
	},
	reconnect: {
		cannotReach: 'This device can no longer reach {provider}.',
		needed: '{provider} needs to be connected again.',
		again: 'Connect again',
		detached: 'Reconnect',
	},
	rescan: {
		question:
			'Read everything in {provider} again? This device compares every drawing with the folder from scratch. Drawings that are no longer in {provider} are removed here too, unless they have edits that have not been sent.',
		confirm: 'Re-scan',
	},
	devices: {
		count: {
			one: '{count} other device signed in on this account',
			other: '{count} other devices signed in on this account',
		},
		title: 'Other devices signed in on this account',
		list: 'Other devices',
		none: 'No other device is signed in on this account.',
		named: '{device}, last used {when}',
		unnamed: 'A device, last used {when}',
		namedIdle: '{device}, last used {when} · signed out for being idle',
		unnamedIdle: 'A device, last used {when} · signed out for being idle',
		remove: 'Remove',
		stillSignedIn: 'That device is still signed in: the server would not remove it.',
		failed: {
			answered: 'The server could not remove that device. Try again.',
			unreachable: 'The server cannot be reached, so nothing was removed. Try again.',
			device: 'Something on this device went wrong, so nothing was removed. Try again.',
			unknown: 'Something went wrong. That device may already have been removed; try again.',
		},
	},
	disconnect: {
		refused: {
			notEntitled:
				'This account cannot sync on this server, and it would not disconnect it either.',
			declined: 'The server would not disconnect this account.',
		},
		failed: {
			answered: 'The server could not disconnect the account. Try again.',
			unreachable:
				'The server cannot be reached, so the account is still connected. Try again.',
			deviceOnServer:
				'Something on this device went wrong. The account may already be disconnected; try again.',
			deviceHere:
				'Something on this device went wrong. This device may still be syncing the account; try again.',
			unknownOnServer:
				'Something went wrong. The account may already be disconnected; try again.',
			unknownHere:
				'Something went wrong. This device may still be syncing the account; try again.',
		},
		outcome: {
			detached:
				'Something was saved in this source after the list was shown. It was not on the list, so it has been kept.',
			holding:
				'A drawing here has changes that could not be saved, so the drawing and this source have been kept rather than removed with it. Open the drawing and export a copy somewhere safe.',
			reconnected: 'This source was connected again meanwhile. Nothing has been changed.',
			noTarget: 'That source is not connected any more, so nothing was moved.',
			unverified:
				'This source has not been checked against its account yet, so what it holds could not be told apart from work that was never sent. Nothing was moved.',
			nothingToMove: 'There was nothing here to move, so nothing was moved.',
		},
		unreadable: 'What is on this device could not be read, so nothing was disconnected.',
		sending: 'Sending your last changes',
		sendingNow: 'Sending your last changes…',
	},
} as const;

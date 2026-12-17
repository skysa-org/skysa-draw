/**
 * The connection to a storage account as the sync layer says it
 * (docs/ARCHITECTURE.md §6, §7): what a source is called where the user has
 * not named it, how far a sync or a first import has got, and what a download
 * of a source's drawings is called and says. The screens show these beside
 * their own words (`account`, `firstImport`, `unsent`).
 *
 * `{provider}` is a storage provider's name ("Dropbox", "Google Drive"), or
 * `someStorage` where a source no longer says which it was.
 */
export const connection = {
	pile: 'This device',
	unknownSource: 'A source',
	connectFirst: 'Connect storage provider',
	someStorage: 'storage',
	sourceName: '{provider} · {account}',
	numbered: '{provider} {number}',
	unseen: {
		gdrive: {
			summary: 'Drawings added on the Drive website do not appear here',
			detail: '{provider} lets this app see only the files it made. Drawings added to the {folder} folder any other way, such as on the Drive website, with Drive for desktop or by another app, do not appear here. To bring a drawing in, open it in this app.',
		},
	},
	progress: {
		looking: {
			one: 'Looking for drawings in {provider}: {count} found so far.',
			other: 'Looking for drawings in {provider}: {count} found so far.',
		},
		checkingFound: {
			one: 'Checking {provider} for changes: {count} changed drawing found so far.',
			other: 'Checking {provider} for changes: {count} changed drawings found so far.',
		},
		sending: 'Sending changes to {provider}: {done} of {total}.',
		receiving: 'Receiving drawings from {provider}: {done} of {total}.',
	},
	download: {
		fileName: 'drawings-{date}',
		unnamedFile: 'untitled',
		incomplete:
			'Downloaded, but a drawing here has changes that could not be saved, and the archive does not have them. Export that drawing before you close it.',
		missing: {
			one: "Downloaded, without {count} file this device has no current copy of. It is still in the source's storage.",
			other: "Downloaded, without {count} files this device has no current copy of. They are still in the source's storage.",
		},
		failed: 'The drawings could not be downloaded. Try again.',
		tooMany:
			'There are too many drawings, folders and files here for one archive, which holds at most {most}. Nothing was downloaded.',
		tooLarge:
			'These drawings and files come to more than one archive can hold, which is 4 GB. Nothing was downloaded.',
		tooLong:
			'A drawing, folder or file here has a path too long to put in an archive. Nothing was downloaded.',
	},
} as const;

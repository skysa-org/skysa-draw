/**
 * The libraries the app shows, one for this device and one for each connected
 * account, listed at the top of the library on every size of window: a row
 * for each, renaming one, what can be done to another from its `⋯`, and
 * connecting another account — with the operator's gate and its code in front
 * of the buttons, where the operator has one.
 */
export const sources = {
	title: 'Sources',
	connectAnother: 'Connect another account',
	providers: 'Storage providers',
	chooseProvider: 'Choose a storage provider',
	disconnected: {
		label: '{source} — disconnected',
		shown: '<name>{source}</name><state> — disconnected</state>',
	},
	reconnect: '{source} — needs to be connected again',
	name: 'Source name',
	options: {
		rename: 'Rename',
		download: 'Download all drawings',
		sync: 'Sync now',
		rescan: 'Re-scan from scratch',
		disconnect: 'Disconnect',
	},
	haveAccess: 'Already have access? Connect storage',
	code: {
		use: 'Use code',
		checking: 'Checking…',
		notChecked: 'The code could not be checked. Try again.',
		notAccepted: 'That code was not accepted.',
		tooMany: 'Too many tries from here. Wait a minute, then try again.',
		enter: 'Have a code? Enter it',
		held: '{label}: <code>{value}</code>',
		accepted: '{label} accepted on this device',
		change: 'Change',
		changeLabel: 'Change {label}',
		until: 'Good until {time}',
	},
} as const;

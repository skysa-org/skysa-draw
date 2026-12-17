import { setTimer } from '@skysa/client';

/**
 * `blob` saved as a file called `name`, the way a page can under this app's
 * CSP: an `<a download>` with a `blob:` URL, clicked from script and taken
 * away again. No inline script, and nothing opens in a tab. Nothing of it
 * goes anywhere but the user's own device: no drawing content reaches the
 * API (CLAUDE.md).
 *
 * The link and the URL are let go whatever the click does: a link left in
 * the page is a hidden element for ever, and a URL never revoked keeps the
 * blob in memory for as long as the tab lives. The URL is let go only after
 * `keepFor` milliseconds: the click only asks for the download, the browser
 * reads the blob after it, and Safari has been seen to lose a download whose
 * URL went at once. FileSaver.js waits too, for the same reason
 * (https://github.com/eligrey/FileSaver.js/blob/master/src/FileSaver.js).
 * The link is in the page while it is clicked, which Firefox has needed.
 */
export const download = (blob: Blob, name: string, keepFor: number): void => {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	try {
		link.setAttribute('href', url);
		link.setAttribute('download', name);
		link.setAttribute('hidden', '');
		document.body.append(link);
		link.click();
	} finally {
		link.remove();
		setTimer(() => {
			URL.revokeObjectURL(url);
		}, keepFor);
	}
};

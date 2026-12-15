// The web build's size budget: `node apps/web/scripts/size.mjs`, after
// `vite build`, from anywhere. Every figure is gzipped bytes, which is what a
// phone downloads; the kit's `@skysa/pwa/budget` measures the build against
// them and fails when it is over any line, so growth is a choice someone made
// in a pull request rather than something found later.
//
// The one page is the app's.
//
// Set (2026-11-03) at that day's build plus about five percent. Raising one
// is fine when the growth is wanted; say so in the pull request. Plain Node.
//
// The largest chunk and all scripts raised (2026-12-15), as the owner chose,
// for the readers of other apps' files (§7, "Import"): pdf.js's worker for an
// Illustrator file is about 390 kB, and Photoshop's reader and pdf.js each
// over 100 kB more. Each is a chunk only its import loads, the worker parsed
// on a thread of its own; the lines leave room for the formats to come. What
// the page loads before it runs, `pages`, is held where it was.

import { fileURLToPath, URL } from 'node:url';

import { checkBudget } from '@skysa/pwa/budget';

const KB = 1000;

checkBudget({
	dist: fileURLToPath(new URL('../dist/', import.meta.url)),
	budget: {
		largestChunk: 600 * KB,
		allScripts: 1600 * KB,
		pages: { 'index.html': 320 * KB },
		allStyles: 17 * KB,
	},
	setIn: 'apps/web/scripts/size.mjs',
});

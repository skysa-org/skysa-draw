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
// The largest chunk raised (2026-12-15) for pdf.js's worker, which reads an
// Illustrator file (§7, "Import"): about 390 kB, and a chunk that only that
// import loads, parsed on a thread of its own, never the page's. What the page
// loads before it runs is held where it was. All scripts raised then too, to
// 1200 kB, as the owner chose, for Photoshop's reader beside pdf.js: each a
// chunk only its own import loads.

import { fileURLToPath, URL } from 'node:url';

import { checkBudget } from '@skysa/pwa/budget';

const KB = 1000;

checkBudget({
	dist: fileURLToPath(new URL('../dist/', import.meta.url)),
	budget: {
		largestChunk: 410 * KB,
		allScripts: 1200 * KB,
		pages: { 'index.html': 320 * KB },
		allStyles: 17 * KB,
	},
	setIn: 'apps/web/scripts/size.mjs',
});

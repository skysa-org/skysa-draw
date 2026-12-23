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

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
	resolve: {
		alias: {
			'cloudflare:workers': fileURLToPath(
				new URL('./tests/stubs/cloudflare-workers.ts', import.meta.url).href
			),
		},
	},
	test: {
		environment: 'node',
		server: { deps: { inline: ['@skysa/server'] } },
		include: ['tests/**/*.test.ts'],
	},
});

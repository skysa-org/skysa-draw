import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [react()],
	resolve: {
		alias: {
			'virtual:pwa-register/react': fileURLToPath(
				new URL('./tests/stubs/pwa-register.ts', import.meta.url)
			),
		},
	},
	test: {
		environment: 'jsdom',
		include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
		setupFiles: ['./tests/setup.ts'],
		server: { deps: { inline: ['vite-plugin-pwa'] } },
	},
});

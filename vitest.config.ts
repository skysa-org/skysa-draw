import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		projects: ['packages/core', 'apps/api', 'apps/web'],
		coverage: {
			provider: 'v8',
			include: ['packages/*/src/**/*.{ts,tsx}', 'apps/*/src/**/*.{ts,tsx}'],
			exclude: ['**/*.d.ts', '**/routeTree.gen.ts'],
			reporter: ['text-summary', 'html'],
			thresholds: {
				'packages/core/src/**': { statements: 95, branches: 90, functions: 98, lines: 97 },
				'apps/api/src/**': { statements: 99, branches: 92, functions: 99, lines: 99 },
				'apps/web/src/**': { statements: 93, branches: 84, functions: 93, lines: 95 },
			},
		},
	},
});

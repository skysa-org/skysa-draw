import { readFileSync } from 'node:fs';

import { brandPlugin, loadBrand, pwaOptions } from '@skysa/pwa';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import { DEFAULT_BRAND, DRAW_PWA } from './pwaApp.js';

const API_DEV_ORIGIN = 'http://localhost:8787';

const brand = loadBrand(process.env.DRAW_BRAND ?? DEFAULT_BRAND);

const { version } = JSON.parse(
	readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version: string };

export default defineConfig({
	define: {
		'import.meta.env.VITE_APP_VERSION': JSON.stringify(version),
		'import.meta.env.VITE_APP_NAME': JSON.stringify(brand.name),
	},
	plugins: [
		tanstackRouter({ target: 'react', autoCodeSplitting: true }),
		react(),
		brandPlugin(brand),
		VitePWA(pwaOptions(brand, DRAW_PWA)),
	],
	server: {
		port: 5173,
		proxy: {
			'/api': {
				target: API_DEV_ORIGIN,
				changeOrigin: false,
				ws: true,
			},
		},
	},
	build: {
		outDir: 'dist',
		sourcemap: true,
	},
});

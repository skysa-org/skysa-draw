import { buildMarker, parseMarker, serializeMarker } from '@skysa/storage';
import { describe, expect, it } from 'vitest';

import { DRAW_FOLDER } from '../src/config.js';

describe('DRAW_FOLDER', () => {
	it('names what every library connected since 0.1.0 already holds', () => {
		expect(DRAW_FOLDER).toEqual({
			name: 'skysa-draw',
			driveTag: 'drawapp',
			marker: { file: '.drawapp.json', app: 'skysa-draw', version: 1 },
		});
	});

	it('reads the marker 0.1.0 wrote, and writes the same', () => {
		const written = [
			'{',
			'  "schemaVersion": 1,',
			'  "app": "skysa-draw",',
			'  "createdAt": "2026-11-12T09:14:03.512Z",',
			'  "createdBy": {',
			'    "appVersion": "0.1.0",',
			'    "provider": "gdrive",',
			'    "clientId": "018f3c4e-0000-7000-8000-000000000000",',
			'    "userAgent": "Mozilla/5.0 (test)"',
			'  }',
			'}',
			'',
		].join('\n');

		expect(parseMarker(written, DRAW_FOLDER.marker).status).toBe('ok');
		expect(
			serializeMarker(
				buildMarker({
					marker: DRAW_FOLDER.marker,
					appVersion: '0.1.0',
					provider: 'gdrive',
					clientId: '018f3c4e-0000-7000-8000-000000000000',
					userAgent: 'Mozilla/5.0 (test)',
					now: new Date('2026-11-12T09:14:03.512Z'),
				})
			)
		).toBe(written);
	});
});

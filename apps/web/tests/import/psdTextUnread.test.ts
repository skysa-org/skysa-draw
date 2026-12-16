import { type Layer, type Psd, writePsdUint8Array } from 'ag-psd';
import { describe, expect, it, vi } from 'vitest';

import { t } from '../../src/i18n/t.js';
import { readPsdDrawing } from '../../src/import/formats/psdRead.js';
import type * as PsdText from '../../src/import/formats/psdText.js';

vi.mock('../../src/import/formats/psdText.js', async (original) => ({
	...(await original<typeof PsdText>()),
	textBodyOf: () => 'unread',
}));

/** A Photoshop text layer whose text the importer could not read, as a hostile file's or a bug's would be. */
const textLayer: Layer = {
	name: 'Title',
	left: 0,
	top: 0,
	right: 2,
	bottom: 2,
	imageData: { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) },
	text: { text: 'Hello', transform: [1, 0, 0, 1, 0, 0] },
};

describe('a Photoshop text the importer could not read', () => {
	it('is kept as its pixels, and the user is told its text could not be read', () => {
		const drawing = readPsdDrawing(
			writePsdUint8Array({ width: 4, height: 4, children: [textLayer] } satisfies Psd, {
				noBackground: true,
			}),
			'Poster'
		);

		expect(drawing.layers.map((layer) => layer.kind)).toEqual(['raster']);
		expect(drawing.lost).toEqual(['textUnread']);
		expect(t('importing.lost.textUnread', { title: 'Poster' })).toBe(
			'Some text in “Poster” could not be read, so it was kept as a picture. The file may be damaged.'
		);
	});
});

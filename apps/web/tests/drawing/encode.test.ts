import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
	blobOf,
	canvasToPng,
	decodePicture,
	releaseCanvas,
} from '../../src/drawing/pictures/encode.js';

/**
 * Pictures on the page's thread (`pictures/encode.ts`): an `href` decoded
 * through an `<img>` that never enters the page, and a canvas encoded to a
 * blob or a PNG `data:` URL. jsdom neither decodes nor encodes, so `decode`
 * and `toBlob` are stubbed; `FileReader` is jsdom's own.
 */

let encodes = true;
let decodes = true;
let throws = false;
const encodings: { type: string | undefined; quality: unknown }[] = [];

beforeEach(() => {
	encodes = true;
	decodes = true;
	throws = false;
	encodings.length = 0;
	vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
		(callback, type, quality) => {
			if (throws) throw new DOMException('tainted', 'SecurityError');
			encodings.push({ type, quality });
			const blob = encodes ? new Blob(['pixels'], { type: type ?? 'image/png' }) : null;
			setTimeout(() => callback(blob), 0);
		}
	);
	Object.defineProperty(HTMLImageElement.prototype, 'decode', {
		configurable: true,
		writable: true,
		value: () => (decodes ? Promise.resolve() : Promise.reject(new Error('not a picture'))),
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
});

describe('decodePicture', () => {
	it('is an image with the href as its src, outside the page', async () => {
		const img = await decodePicture('data:image/png;base64,AAAA');
		expect(img.getAttribute('src')).toBe('data:image/png;base64,AAAA');
		expect(img.isConnected).toBe(false);
	});

	it('rejects a picture that will not decode', async () => {
		decodes = false;
		await expect(decodePicture('data:image/png;base64,AAAA')).rejects.toThrow('not a picture');
	});
});

describe('blobOf', () => {
	it('asks for the type and quality given', async () => {
		const blob = await blobOf(document.createElement('canvas'), 'image/jpeg', 0.5);
		expect(blob?.type).toBe('image/jpeg');
		expect(encodings).toEqual([{ type: 'image/jpeg', quality: 0.5 }]);
	});

	it('is null where the canvas cannot be read back', async () => {
		throws = true;
		await expect(blobOf(document.createElement('canvas'), 'image/png')).resolves.toBeNull();
	});
});

describe('canvasToPng', () => {
	it('is the canvas as a PNG data URL', async () => {
		const url = await canvasToPng(document.createElement('canvas'));
		expect(url).toBe(`data:image/png;base64,${btoa('pixels')}`);
		expect(encodings[0]?.type).toBe('image/png');
	});

	it('falls back to toDataURL where toBlob gives nothing', async () => {
		encodes = false;
		vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
			'data:image/png;base64,ZmFsbGJhY2s='
		);
		await expect(canvasToPng(document.createElement('canvas'))).resolves.toBe(
			'data:image/png;base64,ZmFsbGJhY2s='
		);
	});
});

describe('releaseCanvas', () => {
	it('lets the pixels go', () => {
		const canvas = document.createElement('canvas');
		canvas.width = 30;
		canvas.height = 20;
		releaseCanvas(canvas);
		expect([canvas.width, canvas.height]).toEqual([0, 0]);
	});
});

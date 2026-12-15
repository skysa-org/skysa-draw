import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

import { openDocument } from '../../src/drawing/document/openDocument.js';
import { refusalOf } from '../../src/import/formats.js';
import { drawingText } from '../../src/import/layers.js';
import { type PdfPlatform, readIllustrator } from '../../src/import/pdf/read.js';
import { ILLUSTRATOR, plainPdf, WITHOUT_PDF_CONTENT } from './pdf.js';

/**
 * An Illustrator file read by pdf.js itself, which runs here on this thread
 * in place of its worker; the canvas it would encode pictures and paint text
 * with is stood in for.
 */

const PICTURE = 'data:image/png;base64,cGljdHVyZQ==';
const TEXT = 'data:image/png;base64,dGV4dA==';

const platform: PdfPlatform = {
	encodeImage: (image) =>
		Promise.resolve(image.width === 2 && image.height === 1 ? PICTURE : undefined),
	// Painted at a point a pixel, with the word and none of the shapes.
	paintPage: async (page, { scale, filter }) => {
		const operators = await page.getOperatorList();
		const kept = operators.fnArray.filter(
			(fn, index) => filter(index, operators) && fn !== OPS.dependency
		);
		const shows = kept.filter((fn) => fn === OPS.showText).length;
		const paints = kept.filter(
			(fn) => fn === OPS.paintImageXObject || fn === OPS.shadingFill
		).length;
		return scale === 1 && shows === 1 && paints === 0 ? TEXT : undefined;
	},
};

const input = (bytes: Uint8Array, name = 'harbor.ai') => ({
	bytes,
	name,
	stem: name.replace(/\.[^.]*$/, ''),
	declared: '',
});

const refusal = (bytes: Uint8Array) =>
	readIllustrator(input(bytes), platform).then(() => 'opened', refusalOf);

describe('an Illustrator file', () => {
	it('opens its layers as layers, at the artboard’s size', async () => {
		const drawing = await readIllustrator(input(ILLUSTRATOR), platform);
		expect(drawing.size).toEqual({ width: 200, height: 100 });
		expect(drawing.title).toBe('Harbor');
		const [background, ink] = drawing.layers;
		expect(drawing.layers).toHaveLength(2);
		expect(background).toMatchObject({ kind: 'vector', name: 'Background' });
		// A layer with text is its shapes and its text, painted, in a group of its name.
		expect(ink).toMatchObject({ kind: 'group', name: 'Ink', hidden: true });
		if (ink?.kind !== 'group') throw new Error('not a group');
		expect(ink.children.map((child) => child.kind)).toEqual(['vector', 'raster']);
		expect(ink.children[1]).toMatchObject({
			image: { href: TEXT, x: 0, y: 0, width: 200, height: 100 },
		});
	});

	it('writes paths, fills, strokes, gradients, clips and pictures as SVG', async () => {
		const drawing = await readIllustrator(input(ILLUSTRATOR), platform);
		const [background, ink] = drawing.layers;
		if (background?.kind !== 'vector' || ink?.kind !== 'group') throw new Error('not as drawn');
		// The square, 50 × 40 at (10, 10) from the bottom, in the page's flipped space.
		expect(background.body).toBe(
			'<path d="M 0 0 L 50 0 L 50 40 L 0 40 Z" transform="matrix(1 0 0 -1 10 90)" fill="#ff0000"/>'
		);
		const shapes = ink.children[0];
		if (shapes?.kind !== 'vector') throw new Error('no shapes');
		expect(shapes.body).toContain(
			'<path d="M 10 60 L 60 90" transform="matrix(1 0 0 -1 0 100)" fill="none" stroke="#0000ff" stroke-width="3"'
		);
		expect(shapes.body).toMatch(
			/<clipPath id="pdf-clip-\d+-1"><path d="M 0 0 L 100 0 L 100 50 L 0 50 Z"/
		);
		expect(shapes.body).toMatch(
			/<linearGradient id="pdf-paint-\d+" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">/
		);
		expect(shapes.body).toContain('stop-color="#ff0000"');
		expect(shapes.body).toContain(
			`<image href="${PICTURE}" width="1" height="1" preserveAspectRatio="none" transform="matrix(20 0 0 10 120 70)"/>`
		);
	});

	it('says its text was made a picture', async () => {
		const drawing = await readIllustrator(input(ILLUSTRATOR), platform);
		expect(drawing.lost).toEqual(['textRasterized']);
	});

	it('is written as the app’s file', async () => {
		const text = drawingText(await readIllustrator(input(ILLUSTRATOR), platform), 'Harbor');
		expect(text).toContain('draw:name="Background"');
		expect(text).toContain('draw:kind="group" draw:name="Ink" display="none"');
		expect(text).toContain('viewBox="0 0 200 100"');
	});

	it('comes through the editor’s sanitizer whole, as any file it opens does', async () => {
		const text = drawingText(await readIllustrator(input(ILLUSTRATOR), platform), 'Harbor');
		const opened = openDocument(text);
		if (opened === undefined) throw new Error('did not open');
		const kept = (selector: string) => opened.root.querySelectorAll(selector).length;
		expect(kept('clipPath')).toBe(1);
		expect(kept('[clip-path]')).toBe(1);
		expect(kept('linearGradient stop')).toBeGreaterThan(1);
		expect(kept('image[href^="data:image/png"]')).toBe(2);
		expect(kept('path[stroke-width="3"]')).toBe(1);
	});

	it('keeps the first page alone, and says so', async () => {
		const drawing = await readIllustrator(input(plainPdf(2)), platform);
		expect(drawing.lost).toEqual(['pagesDropped']);
		expect(drawing.layers).toEqual([
			{
				kind: 'vector',
				body: '<path d="M 10 10 L 190 10 L 100 90 Z" transform="matrix(1 0 0 -1 0 100)" fill="#008000"/>',
			},
		]);
		expect(drawing.title).toBeUndefined();
	});

	it('is refused where it is PostScript, from before Illustrator 9', async () => {
		const old = new TextEncoder().encode(
			'%!PS-Adobe-3.0\n%%Creator: Adobe Illustrator(TM) 8.0\n'
		);
		expect(await refusal(old)).toBe('unsupported-version');
	});

	it('is refused where it was saved without PDF content', async () => {
		expect(await refusal(WITHOUT_PDF_CONTENT)).toBe('unsupported-version');
	});

	it('is refused as unreadable where it is not a PDF pdf.js can open', async () => {
		expect(await refusal(new TextEncoder().encode('%PDF-1.7\nnothing more'))).toBe(
			'unreadable'
		);
		expect(await refusal(new TextEncoder().encode('not a PDF at all'))).toBe('unreadable');
	});
});

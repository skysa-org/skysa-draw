import { AnnotationMode, ImageKind, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

import { openDocument } from '../../src/drawing/document/openDocument.js';
import { t } from '../../src/i18n/t.js';
import { refusalOf } from '../../src/import/formats.js';
import { drawingText } from '../../src/import/layers.js';
import {
	type ObjectStore,
	objectWhenSent,
	type PdfImage,
	type PdfPlatform,
	readIllustrator,
} from '../../src/import/pdf/read.js';
import {
	ARTBOARDS,
	BROKEN_ARTBOARD,
	ILLUSTRATOR,
	MASKED_AND_LETTERED,
	MESHED,
	meshOfTriangles,
	PATTERNED,
	patternedShapes,
	pictureOf,
	plainPdf,
	SHADED_TEXT,
	WITHOUT_PDF_CONTENT,
} from './pdf.js';

/**
 * An Illustrator file read by pdf.js itself, which runs here on this thread
 * in place of its worker; the canvas it would encode pictures and paint text
 * with is stood in for.
 */

const PICTURE = 'data:image/png;base64,cGljdHVyZQ==';
const STENCIL = 'data:image/png;base64,c3RlbmNpbA==';
const TEXT = 'data:image/png;base64,dGV4dA==';

const platform: PdfPlatform = {
	encodeImage: (image) =>
		Promise.resolve(
			image.stencil === true && image.width === 4 && image.height === 4
				? STENCIL
				: image.width === 2 && image.height === 1
					? PICTURE
					: undefined
		),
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

/** A file of one artboard read: its drawing. */
const readOne = async (...args: Parameters<typeof readIllustrator>) => {
	const read = await readIllustrator(...args);
	if ('drawings' in read) throw new Error('more than one artboard');
	return read;
};

const refusal = (bytes: Uint8Array) =>
	readIllustrator(input(bytes), platform).then(() => 'opened', refusalOf);

describe('an Illustrator file', () => {
	it('opens its layers as layers, at the artboard’s size', async () => {
		const drawing = await readOne(input(ILLUSTRATOR), platform);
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
		const drawing = await readOne(input(ILLUSTRATOR), platform);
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
		const drawing = await readOne(input(ILLUSTRATOR), platform);
		expect(drawing.lost).toEqual(['textRasterized']);
	});

	it('is written as the app’s file', async () => {
		const text = drawingText(await readOne(input(ILLUSTRATOR), platform), 'Harbor');
		expect(text).toContain('draw:name="Background"');
		expect(text).toContain('draw:kind="group" draw:name="Ink" display="none"');
		expect(text).toContain('viewBox="0 0 200 100"');
	});

	it('comes through the editor’s sanitizer whole, as any file it opens does', async () => {
		const text = drawingText(await readOne(input(ILLUSTRATOR), platform), 'Harbor');
		const opened = openDocument(text);
		if (opened === undefined) throw new Error('did not open');
		const kept = (selector: string) => opened.root.querySelectorAll(selector).length;
		expect(kept('clipPath')).toBe(1);
		expect(kept('[clip-path]')).toBe(1);
		expect(kept('linearGradient stop')).toBeGreaterThan(1);
		expect(kept('image[href^="data:image/png"]')).toBe(2);
		expect(kept('path[stroke-width="3"]')).toBe(1);
	});

	it('writes text in a font it embeds as the glyphs’ outlines, and paints the rest', async () => {
		const drawing = await readOne(input(MASKED_AND_LETTERED), platform);
		expect(drawing.lost).toEqual(['textRasterized', 'textOutlined']);
		const [shapes, text] = drawing.layers;
		if (shapes?.kind !== 'vector') throw new Error('no shapes');
		// "Hi", 20 points at (10, 60) from the bottom: its glyphs once each, and used.
		expect(shapes.body).toMatch(
			/<defs><path id="pdf-glyph-[\w-]+-0" d="M [^"]+"\/><path id="pdf-glyph-[\w-]+-0" d="M [^"]+"\/><\/defs>/
		);
		expect(shapes.body).toContain(
			'<g transform="matrix(1 0 0 -1 0 100)"><title>Hi</title><use href="#pdf-glyph-'
		);
		expect(shapes.body).toMatch(
			/<use href="#pdf-glyph-[\w-]+" transform="matrix\(20 0 0 20 10 60\)"\/>/
		);
		// "Lo", in a font the file does not embed, is painted, as it was.
		expect(text).toMatchObject({ kind: 'raster', image: { href: TEXT } });
	});

	it('writes an opacity mask as a mask, and a stencil as a mask of its bits over the fill', async () => {
		const drawing = await readOne(input(MASKED_AND_LETTERED), platform);
		const shapes = drawing.layers[0];
		if (shapes?.kind !== 'vector') throw new Error('no shapes');
		// Its transfer function inverts it: its luminosity, over black, made its alpha, and mapped.
		expect(shapes.body).toMatch(
			/<filter id="(pdf-mask-\d+-\d+)-transfer" filterUnits="userSpaceOnUse" x="0" y="0" width="200" height="100" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.3 0.59 0.11 0 0"\/><feComponentTransfer><feFuncA type="discrete" tableValues="1 0.996078 [\d. ]+ 0"\/><\/feComponentTransfer><\/filter><mask id="\1" maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="100" mask-type="alpha"><g filter="url\(#\1-transfer\)"><rect width="200" height="100" fill="#000000"\/>.*<linearGradient .*<\/g><\/mask><g mask="url\(#\1\)"><path d="M 10 10 L 90 10 L 90 40 L 10 40 Z" transform="matrix\(1 0 0 -1 0 100\)" fill="#ff0000"\/><\/g>/
		);
		const stencil =
			/<mask id="(pdf-stencil-[\w-]+)" maskUnits="userSpaceOnUse" x="0" y="0" width="1" height="1"><image href="([^"]+)" width="1" height="1" preserveAspectRatio="none"\/><\/mask>/.exec(
				shapes.body
			);
		expect(stencil?.[2]).toBe(STENCIL);
		expect(shapes.body).toContain(
			`<path d="M 0 0 L 1 0 L 1 1 L 0 1 Z" transform="matrix(40 0 0 20 120 70)" fill="#008000" mask="url(#${stencil?.[1] ?? ''})"/>`
		);
	});

	it('paints its text once, as shapes or a picture, though the list painted from names its shadings afresh', async () => {
		const shown: string[] = [];
		// As `page.render` does, the page parsed again, not the list the walk had:
		// pdf.js names a shading pattern by a counter it starts again each parse.
		const reparsed: PdfPlatform = {
			...platform,
			paintPage: async (page, { filter }) => {
				const operators = await page.getOperatorList({ intent: 'print' });
				const ids = (
					await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE })
				).argsArray.flatMap((args: unknown) =>
					Array.isArray(args) && args[0] === 'Shading' ? [String(args[1])] : []
				);
				const kept = operators.fnArray.flatMap((fn, index) => {
					const args: unknown = operators.argsArray[index];
					if (fn === OPS.setFillColorN && Array.isArray(args)) {
						expect(ids).not.toContain(args[1]);
					}
					return fn === OPS.showText && filter(index, operators) ? ['text'] : [];
				});
				shown.push(...kept);
				return kept.length === 1 ? TEXT : undefined;
			},
		};
		const drawing = await readOne(input(SHADED_TEXT), reparsed);
		// "Lo", in a font the file does not embed, alone is in the picture.
		expect(shown).toEqual(['text']);
		const shapes = drawing.layers[0];
		if (shapes?.kind !== 'vector') throw new Error('no shapes');
		expect(shapes.body).toMatch(/<linearGradient id="pdf-paint-\d+".*<title>Hi<\/title>/);
		expect(drawing.lost).toEqual(['textRasterized', 'textOutlined']);
	});

	it('comes through the sanitizer with its masks, its glyphs and their uses', async () => {
		const text = drawingText(await readOne(input(MASKED_AND_LETTERED), platform), 'Marks');
		const opened = openDocument(text);
		if (opened === undefined) throw new Error('did not open');
		const kept = (selector: string) => opened.root.querySelectorAll(selector).length;
		expect(kept('mask')).toBe(2);
		expect(kept('[mask]')).toBe(2);
		expect(kept('mask image[href^="data:image/png"]')).toBe(1);
		expect(kept('mask linearGradient')).toBe(1);
		expect(kept('mask > g[filter] > rect')).toBe(1);
		expect(
			opened.root
				.querySelector('filter feComponentTransfer > feFuncA')
				?.getAttribute('tableValues')
		).toMatch(/^1 0.996078 [\d. ]+ 0$/);
		expect(kept('filter > feColorMatrix[values]')).toBe(1);
		expect(opened.root.querySelector('filter')?.getAttribute('filterUnits')).toBe(
			'userSpaceOnUse'
		);
		expect(
			opened.root.querySelector('filter')?.getAttribute('color-interpolation-filters')
		).toBe('sRGB');
		expect(kept('defs path[id^="pdf-glyph-"]')).toBe(2);
		expect(kept('use[href^="#pdf-glyph-"]')).toBe(2);
		expect(kept('g > title')).toBe(1);
		expect(opened.root.querySelector('mask')?.getAttribute('maskUnits')).toBe('userSpaceOnUse');
	});

	it('writes a tiling pattern as an SVG pattern of its cell, walked as the page is', async () => {
		const drawing = await readOne(input(PATTERNED), platform);
		expect(drawing.lost).toBeUndefined();
		const shapes = drawing.layers[0];
		if (shapes?.kind !== 'vector') throw new Error('no shapes');
		// The coloured cell once, its red square clipped to its box, for both shapes it fills.
		expect(shapes.body.match(/<g id="pdf-cell-0-0"/g)).toHaveLength(1);
		expect(shapes.body).toContain(
			'<clipPath id="pdf-cell-0-0-box"><path d="M 0 0 L 10 0 L 10 10 L 0 10 Z"/></clipPath><g id="pdf-cell-0-0" clip-path="url(#pdf-cell-0-0-box)"><path d="M 0 0 L 5 0 L 5 5 L 0 5 Z" transform="matrix(1 0 0 1 0 0)" fill="#ff0000"/></g>'
		);
		// Its tile its steps, in the pattern's space, which its matrix moves.
		expect(shapes.body).toMatch(
			/<pattern id="(pdf-paint-\d+)" patternUnits="userSpaceOnUse" width="10" height="10" patternTransform="matrix\(1 0 0 1 5 5\)"><use href="#pdf-cell-0-0"\/><\/pattern><path d="M 10 10 L 90 10 L 90 50 L 10 50 Z" transform="matrix\(1 0 0 -1 0 100\)" fill="url\(#\1\)"\/>/
		);
		// The uncoloured cell paints in the colour it is set with.
		expect(shapes.body).toContain(
			'<path d="M 0 0 L 4 0 L 4 4 L 0 4 Z" transform="matrix(1 0 0 1 0 0)" fill="currentColor"/>'
		);
		expect(shapes.body).toContain('<use href="#pdf-cell-1-0" color="#0000ff"/>');
	});

	it('comes through the sanitizer with its patterns, their cells and their colour', async () => {
		const text = drawingText(await readOne(input(PATTERNED), platform), 'Tiles');
		const opened = openDocument(text);
		if (opened === undefined) throw new Error('did not open');
		const kept = (selector: string) => opened.root.querySelectorAll(selector).length;
		expect(kept('pattern')).toBe(3);
		expect(kept('pattern > use[href^="#pdf-cell-"]')).toBe(3);
		expect(kept('path[fill^="url(#pdf-paint-"]')).toBe(3);
		expect(kept('defs > g[id^="pdf-cell-"][clip-path]')).toBe(2);
		expect(kept('use[color="#0000ff"]')).toBe(1);
		const pattern = opened.root.querySelector('pattern');
		expect(pattern?.getAttribute('patternUnits')).toBe('userSpaceOnUse');
		expect(pattern?.getAttribute('patternTransform')).toBe('matrix(1 0 0 1 5 5)');
	});

	it('paints a mesh and a function shading as pictures, through the clip and in the shape they fill', async () => {
		const encoded: PdfImage[] = [];
		const meshes: PdfPlatform = {
			...platform,
			encodeImage: (image) => {
				encoded.push(image);
				return Promise.resolve(`data:image/png;base64,${String(encoded.length)}`);
			},
		};
		const drawing = await readOne(input(MESHED), meshes);
		expect(drawing.lost).toBeUndefined();
		// The triangle's box, 100 units square, and the function's, 80 × 40: RGBA, red at their first corner.
		expect(encoded.map(({ width, height, kind }) => [width, height, kind])).toEqual([
			[256, 256, ImageKind.RGBA_32BPP],
			[256, 128, ImageKind.RGBA_32BPP],
		]);
		expect([...(encoded[0]?.data?.slice(0, 4) ?? [])]).toEqual([254, 0, 0, 255]);
		const shapes = drawing.layers[0];
		if (shapes?.kind !== 'vector') throw new Error('no shapes');
		expect(shapes.body).toMatch(
			/<g clip-path="url\(#pdf-clip-\d+-0\)"><use href="#pdf-mesh-[\w-]+-0" transform="matrix\(1 0 0 -1 0 100\)"\/><\/g>/
		);
		expect(shapes.body).toMatch(
			/<pattern id="(pdf-paint-\d+)" patternUnits="userSpaceOnUse" x="110" y="10" width="80" height="40" patternTransform="matrix\(1 0 0 1 0 0\)"><use href="#pdf-mesh-[\w-]+-0" transform="matrix\(1 0 0 1 0 0\)"\/><\/pattern><path d="M 110 10 L 190 10 L 190 50 L 110 50 Z" transform="matrix\(1 0 0 -1 0 100\)" fill="url\(#\1\)"\/>/
		);
	});

	it('comes through the sanitizer with its meshes’ pictures and their uses', async () => {
		const text = drawingText(await readOne(input(MESHED), platform), 'Meshes');
		// The platform here encodes no picture of that size: nothing is painted, and that is said.
		expect(text).not.toContain('pdf-mesh-');
		const encoding: PdfPlatform = {
			...platform,
			encodeImage: () => Promise.resolve('data:image/png;base64,bWVzaA=='),
		};
		const opened = openDocument(drawingText(await readOne(input(MESHED), encoding), 'Meshes'));
		if (opened === undefined) throw new Error('did not open');
		const kept = (selector: string) => opened.root.querySelectorAll(selector).length;
		expect(kept('defs > image[id^="pdf-mesh-"][href^="data:image/png"]')).toBe(2);
		expect(kept('use[href^="#pdf-mesh-"]')).toBe(2);
		expect(kept('pattern > use[href^="#pdf-mesh-"]')).toBe(1);
		expect(kept('path[fill^="url(#pdf-paint-"]')).toBe(1);
	});

	it('opens a page whose pattern pdf.js sends again in each part of its operators, the cell counted once', async () => {
		// 40,000 shapes are a hundred parts and more: the cell, counted in each, would be far past the page's operators.
		const read = await readOne(input(patternedShapes(40_000, 40_000)), platform);
		expect(read.lost).toBeUndefined();
		const [shapes] = read.layers;
		if (shapes?.kind !== 'vector') throw new Error('no shapes');
		expect(shapes.body.match(/<clipPath id="pdf-cell-\d+-\d+-box"/g)).toHaveLength(1);
	}, 20_000);

	it('says a mesh it could not paint was left out', async () => {
		expect((await readOne(input(MESHED), platform)).lost).toEqual(['effectsDropped']);
	});

	it('leaves out, and says so, a mesh that would cost more to paint than a page’s meshes may', async () => {
		const encoded: PdfImage[] = [];
		const counting: PdfPlatform = {
			...platform,
			encodeImage: (image) => {
				encoded.push(image);
				return Promise.resolve('data:image/png;base64,bWVzaA==');
			},
		};
		// Each triangle's box is the page, 400 × 200 pixels: a few hundred of them are within what a page may cost, a thousand are not.
		const few = await readOne(input(meshOfTriangles(4)), counting);
		expect([few.lost, encoded.length]).toEqual([undefined, 1]);
		// Four hundred, as costly as a few dozen ordinary meshes, are painted.
		const several = await readOne(input(meshOfTriangles(400)), counting);
		expect([several.lost, encoded.length]).toEqual([undefined, 2]);
		const many = await readOne(input(meshOfTriangles(1_000)), counting);
		expect([many.lost, encoded.length]).toEqual([['effectsDropped'], 2]);
	});

	it('stops painting a mesh once the read is past its deadline', async () => {
		const encoded: PdfImage[] = [];
		const counting: PdfPlatform = {
			...platform,
			encodeImage: (image) => {
				encoded.push(image);
				return Promise.resolve('data:image/png;base64,bWVzaA==');
			},
		};
		// Within what a page's meshes may cost, and longer than the deadline to paint.
		const outcome = await readOne(input(meshOfTriangles(200)), counting, {
			deadline: 50,
			objectWait: 10_000,
		}).then(() => 'opened', refusalOf);
		expect([outcome, encoded.length]).toEqual(['too-large', 0]);
	});

	it('reads each artboard as a drawing of its own, at its own size, numbered in the file’s order', async () => {
		const read = await readIllustrator(input(ARTBOARDS), platform);
		if (!('drawings' in read)) throw new Error('one drawing');
		expect(
			read.drawings.map(({ size, title, artboard }) => ({ size, title, artboard }))
		).toEqual([
			{ size: { width: 200, height: 100 }, title: 'Harbor', artboard: { number: 1 } },
			{ size: { width: 50, height: 80 }, title: 'Harbor', artboard: { number: 2 } },
		]);
		const [first, second] = read.drawings;
		expect(first.layers).toEqual([
			{
				kind: 'vector',
				body: '<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)" fill="#ff0000"/>',
			},
		]);
		expect(first.lost).toBeUndefined();
		// Its text painted as a picture of its own artboard's size.
		expect(second?.layers.map((layer) => layer.kind)).toEqual(['vector', 'raster']);
		expect(second?.layers[1]).toMatchObject({ image: { width: 50, height: 80 } });
		expect(second?.lost).toEqual(['textRasterized']);
		const plain = await readIllustrator(input(plainPdf(3)), platform);
		expect('drawings' in plain && plain.drawings.map((drawing) => drawing.artboard)).toEqual([
			{ number: 1 },
			{ number: 2 },
			{ number: 3 },
		]);
	});

	it('keeps the artboards read before its deadline, and says the rest were left out', async () => {
		// The second artboard's word is painted, and the painting never ends.
		const stuck: PdfPlatform = { ...platform, paintPage: () => new Promise(() => undefined) };
		const read = await readIllustrator(input(ARTBOARDS), stuck, {
			deadline: 300,
			objectWait: 100,
		});
		if (!('drawings' in read)) throw new Error('one drawing');
		expect(read.drawings).toHaveLength(1);
		expect(read.drawings[0]).toMatchObject({ artboard: { number: 1 }, lost: ['pagesDropped'] });
	});

	it('leaves out an artboard after the first that it cannot read, and says so as it does one past its limits', async () => {
		const read = await readIllustrator(input(BROKEN_ARTBOARD), platform);
		if (!('drawings' in read)) throw new Error('one drawing');
		expect(read.drawings).toHaveLength(1);
		expect(read.drawings[0]).toMatchObject({ artboard: { number: 1 }, lost: ['pagesDropped'] });
		// Said in words true of both: not read, or too large.
		expect(t('importing.lost.pagesDropped', { title: 'Harbor – Artboard 1' })).toBe(
			'Some pages or artboards of the file imported as “Harbor – Artboard 1” could not be imported, and were left out.'
		);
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

	it('says text it could not paint was left out, and makes no layer of it', async () => {
		const failing: PdfPlatform = {
			...platform,
			paintPage: () => Promise.reject(new Error('no canvas')),
		};
		const drawing = await readOne(input(ILLUSTRATOR), failing);
		expect(drawing.lost).toEqual(['textDropped']);
		const ink = drawing.layers[1];
		expect(ink).toMatchObject({ kind: 'vector', name: 'Ink' });
	});

	it('is refused as too large where it takes past the deadline, and pdf.js is stopped', async () => {
		const stuck: PdfPlatform = { ...platform, paintPage: () => new Promise(() => undefined) };
		const outcome = await readOne(input(ILLUSTRATOR), stuck, {
			deadline: 200,
			objectWait: 100,
		}).then(() => 'opened', refusalOf);
		expect(outcome).toBe('too-large');
	});

	it('stops once it is refused past the deadline: nothing more encoded, painted or waited for', async () => {
		const calls = { encoded: 0, painted: 0 };
		const slow: PdfPlatform = {
			encodeImage: async () => {
				calls.encoded += 1;
				await new Promise((resolve) => setTimeout(resolve, 300));
				return PICTURE;
			},
			paintPage: () => {
				calls.painted += 1;
				return Promise.resolve(TEXT);
			},
		};
		const outcome = await readOne(input(ILLUSTRATOR), slow, {
			deadline: 100,
			objectWait: 10_000,
		}).then(() => 'opened', refusalOf);
		expect(outcome).toBe('too-large');
		await new Promise((resolve) => setTimeout(resolve, 600));
		expect(calls).toEqual({ encoded: 1, painted: 0 });
	});

	it('says a picture too large to hold was left out, and keeps the rest', async () => {
		const drawing = await readOne(input(pictureOf(6000, 6000)), platform);
		expect(drawing.lost).toEqual(['picturesDropped']);
		expect(drawing.layers).toEqual([
			{
				kind: 'vector',
				body: '<path d="M 0 0 L 5 0 L 5 5 L 0 5 Z" transform="matrix(1 0 0 -1 0 100)" fill="#ff0000"/>',
			},
		]);
	});
});

describe('an object pdf.js sends after the operator list', () => {
	/** A store that sends `value` after `after` milliseconds, or never; or says it failed. */
	const storeOf = (
		after: number | 'never' | 'fails',
		value: unknown = { width: 1 }
	): ObjectStore => ({
		get: (_id, callback, failed) => {
			if (after === 'fails') {
				setTimeout(() => failed(new Error('lost')), 0);
				return undefined;
			}
			if (after !== 'never') setTimeout(() => callback(value), after);
			return undefined;
		},
	});

	it('is waited for', async () => {
		expect(await objectWhenSent(storeOf(30), 'img_1', 1_000)).toEqual({ width: 1 });
	});

	it('is nothing where it fails, comes as nothing, or does not come in time', async () => {
		expect(await objectWhenSent(storeOf('fails'), 'img_1', 1_000)).toBeUndefined();
		expect(await objectWhenSent(storeOf(0, null), 'img_1', 1_000)).toBeUndefined();
		expect(await objectWhenSent(storeOf('never'), 'img_1', 30)).toBeUndefined();
	});
});

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Small PDFs written here rather than kept as files: a PDF is objects and a
 * table of where each starts, which is little enough to write by hand. Every
 * byte is one character, so a stream's bytes are written as characters below
 * 256.
 */

const pdfOf = (
	objects: readonly string[],
	header = '%PDF-1.6\n%âãÏÓ\n'
): Uint8Array<ArrayBuffer> => {
	const bodies = objects.map((body, index) => `${index + 1} 0 obj\n${body}\nendobj\n`);
	const offsets = bodies.reduce<readonly number[]>(
		(sofar, body, index) => [...sofar, (sofar[index] ?? 0) + body.length],
		[header.length]
	);
	const start = offsets.at(-1) ?? 0;
	const table = [
		'xref',
		`0 ${objects.length + 1}`,
		'0000000000 65535 f ',
		...offsets.slice(0, -1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
		'trailer',
		`<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>`,
		'startxref',
		String(start),
		'%%EOF',
		'',
	].join('\n');
	const text = [header, ...bodies, table].join('');
	return Uint8Array.from(text, (character) => character.charCodeAt(0));
};

const streamOf = (dictionary: string, data: string): string =>
	`<< ${dictionary} /Length ${data.length} >>\nstream\n${data}\nendstream`;

/** The objects of a one-page document of `content`, 200 × 100 points, with `resources`; the last is its information. */
const pageObjects = (
	content: string,
	resources = '',
	{ catalog = '', pages = 1 }: Readonly<{ catalog?: string; pages?: number }> = {}
): readonly string[] => {
	// Object 3 is the first page; any more are 3 + n, each with the same content.
	const kids = Array.from({ length: pages }, (_, at) => (at === 0 ? 3 : 5 + at));
	return [
		`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
		`<< /Type /Pages /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] /Count ${pages} >>`,
		`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << ${resources} >> >>`,
		streamOf('', content),
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
		...kids
			.slice(1)
			.map(
				() =>
					'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << >> >>'
			),
	];
};

/**
 * An Illustrator file as its PDF part has it: two layers, optional content
 * groups, the second hidden; a red square in the first; in the second a blue
 * stroke, a gradient through a clip, a picture and a word.
 */
export const ILLUSTRATOR = (() => {
	const content = [
		'/OC /MC0 BDC',
		'q 1 0 0 1 10 10 cm 1 0 0 rg 0 0 50 40 re f Q',
		'EMC',
		'/OC /MC1 BDC',
		'0 0 1 RG 3 w 10 60 m 60 90 l S',
		'q 0 0 100 50 re W n /Sh0 sh Q',
		'q 20 0 0 10 120 20 cm /Im0 Do Q',
		'BT /F1 12 Tf 120 70 Td (Hi) Tj ET',
		'EMC',
	].join('\n');
	const resources =
		'/Properties << /MC0 6 0 R /MC1 7 0 R >> /Shading << /Sh0 8 0 R >> /XObject << /Im0 9 0 R >> /Font << /F1 5 0 R >>';
	const objects = pageObjects(content, resources, {
		catalog:
			'/OCProperties << /OCGs [6 0 R 7 0 R] /D << /Order [6 0 R 7 0 R] /OFF [7 0 R] >> >>',
	});
	return pdfOf([
		...objects,
		'<< /Type /OCG /Name (Background) >>',
		'<< /Type /OCG /Name (Ink) >>',
		'<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> /Extend [true true] >>',
		streamOf(
			'/Type /XObject /Subtype /Image /Width 2 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8',
			'ÿ\u0000\u0000\u0000ÿ\u0000'
		),
		'<< /Title (Harbor) /Creator (Adobe Illustrator 28.0) >>',
	]);
})();

/** A plain PDF of one path, `pages` pages long, its information naming no title. */
export const plainPdf = (pages = 1): Uint8Array<ArrayBuffer> =>
	pdfOf([...pageObjects('0 0.5 0 rg 10 10 m 190 10 l 100 90 l h f', '', { pages }), '<< >>']);

/** What Illustrator writes for a file saved without PDF content: a page of words, and nothing else. */
export const WITHOUT_PDF_CONTENT = pdfOf([
	...pageObjects(
		'BT /F1 3 Tf 5 50 Td (This is an Adobe Illustrator File that was saved without PDF Content.) Tj ET',
		'/Font << /F1 5 0 R >>'
	),
	'<< >>',
]);

/** A page that places a picture of `width` × `height` pixels, its few bytes padded out by pdf.js, beside a red square. */
export const pictureOf = (width: number, height: number): Uint8Array<ArrayBuffer> =>
	pdfOf([
		...pageObjects(
			'q 50 0 0 50 0 0 cm /Im0 Do Q 1 0 0 rg 0 0 5 5 re f',
			'/XObject << /Im0 6 0 R >>'
		),
		streamOf(
			`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8`,
			'abcdef'
		),
		'<< >>',
	]);

/** A font pdf.js has outlines for, embedded: one of the standard fonts it ships, a Type 1 font, as the characters of its bytes. */
const EMBEDDED_FONT = Array.from(
	readFileSync(
		join(
			dirname(fileURLToPath(import.meta.url)),
			'../../node_modules/pdfjs-dist/standard_fonts/FoxitSerif.pfb'
		)
	),
	(byte) => String.fromCharCode(byte)
).join('');

/**
 * A page of what Illustrator writes beyond paths and pictures: a word in an
 * embedded font and one in a font it does not embed; a red square through an
 * opacity mask, a soft mask of a gradient its transfer function inverts; and a picture used as a stencil,
 * four pixels by four, painted green.
 */
export const MASKED_AND_LETTERED = pdfOf([
	...pageObjects(
		[
			'BT /F2 20 Tf 10 60 Td (Hi) Tj ET',
			'BT /F1 12 Tf 10 85 Td (Lo) Tj ET',
			'q /GS1 gs 1 0 0 rg 10 10 80 30 re f Q',
			'q 0 0.5 0 rg 40 0 0 20 120 10 cm /Im1 Do Q',
		].join('\n'),
		'/Font << /F1 5 0 R /F2 6 0 R >> /ExtGState << /GS1 8 0 R >> /XObject << /Im1 11 0 R >>'
	),
	'<< /Type /Font /Subtype /Type1 /BaseFont /FoxitSerif /FontDescriptor 7 0 R >>',
	'<< /Type /FontDescriptor /FontName /FoxitSerif /Flags 34 /FontBBox [-200 -300 1200 1000] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 /FontFile 12 0 R >>',
	'<< /Type /ExtGState /SMask << /Type /Mask /S /Luminosity /G 9 0 R /TR << /FunctionType 2 /Domain [0 1] /C0 [1] /C1 [0] /N 1 >> >> >>',
	streamOf(
		'/Type /XObject /Subtype /Form /BBox [0 0 200 100] /Group << /S /Transparency /CS /DeviceRGB >> /Resources << /Shading << /Sh0 10 0 R >> >>',
		'/Sh0 sh'
	),
	'<< /ShadingType 2 /ColorSpace /DeviceGray /Coords [10 0 90 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [0] /C1 [1] /N 1 >> /Extend [true true] >>',
	streamOf(
		'/Type /XObject /Subtype /Image /Width 4 /Height 4 /ImageMask true /BitsPerComponent 1',
		'\u00c3\u003c\u003c\u00c3'
	),
	streamOf(`/Length1 ${EMBEDDED_FONT.length} /Length2 0 /Length3 0`, EMBEDDED_FONT),
	'<< >>',
]);

/**
 * A word in an embedded font filled with a shading pattern, a gradient, and
 * one in a font the file does not embed, in the one layer.
 */
export const SHADED_TEXT = pdfOf([
	...pageObjects(
		[
			'BT /F1 12 Tf 10 85 Td (Lo) Tj ET',
			'/Pattern cs /P0 scn BT /F2 20 Tf 10 60 Td (Hi) Tj ET',
		].join('\n'),
		'/Font << /F1 5 0 R /F2 6 0 R >> /Pattern << /P0 8 0 R >>'
	),
	'<< /Type /Font /Subtype /Type1 /BaseFont /FoxitSerif /FontDescriptor 7 0 R >>',
	'<< /Type /FontDescriptor /FontName /FoxitSerif /Flags 34 /FontBBox [-200 -300 1200 1000] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 /FontFile 9 0 R >>',
	'<< /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >> >>',
	streamOf(`/Length1 ${EMBEDDED_FONT.length} /Length2 0 /Length3 0`, EMBEDDED_FONT),
	'<< >>',
]);

/**
 * Two shapes filled with tiling patterns: a coloured one, a red square in
 * each cell, its matrix moving it, filling two shapes; and an uncoloured one,
 * a square in each cell in the blue it is set with.
 */
export const PATTERNED = pdfOf([
	...pageObjects(
		[
			'/Pattern cs /P0 scn 10 10 80 40 re f',
			'10 60 30 30 re f',
			'/CS0 cs 0 0 1 /P1 scn 110 10 80 40 re f',
		].join('\n'),
		'/Pattern << /P0 6 0 R /P1 7 0 R >> /ColorSpace << /CS0 [/Pattern /DeviceRGB] >>'
	),
	streamOf(
		'/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Matrix [1 0 0 1 5 5] /Resources << >>',
		'1 0 0 rg 0 0 5 5 re f'
	),
	streamOf(
		'/PatternType 1 /PaintType 2 /TilingType 1 /BBox [0 0 8 8] /XStep 8 /YStep 8 /Resources << >>',
		'0 0 4 4 re f'
	),
	'<< >>',
]);

/**
 * A mesh, a triangle of red, green and blue corners, painted through a
 * clip; and a rectangle filled with a function shading, red to yellow
 * across it, as a shading pattern.
 */
export const MESHED = pdfOf([
	...pageObjects(
		['q 10 10 80 80 re W n /Sh0 sh Q', '/Pattern cs /P0 scn 110 10 80 40 re f'].join('\n'),
		'/Shading << /Sh0 6 0 R >> /Pattern << /P0 7 0 R >>'
	),
	streamOf(
		'/ShadingType 4 /ColorSpace /DeviceRGB /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [0 100 0 100 0 1 0 1 0 1]',
		'\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿ\u0000\u0000ÿ\u0000\u0000\u0000ÿ\u0000\u0000ÿ'
	),
	'<< /PatternType 2 /Shading << /ShadingType 1 /ColorSpace /DeviceRGB /Domain [0 1 0 1] /Matrix [80 0 0 40 110 10] /Function 8 0 R >> >>',
	streamOf('/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1]', '{ pop 1 exch 0 }'),
	'<< >>',
]);

/**
 * A page painted with a mesh of `triangles` triangles, each over the whole
 * page, red.
 */
export const meshOfTriangles = (triangles: number): Uint8Array<ArrayBuffer> =>
	pdfOf([
		...pageObjects('/Sh0 sh', '/Shading << /Sh0 6 0 R >>'),
		streamOf(
			'/ShadingType 4 /ColorSpace /DeviceRGB /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [0 200 0 100 0 1 0 1 0 1]',
			'\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿ\u0000ÿ\u0000\u0000\u0000\u0000ÿÿ\u0000\u0000'.repeat(
				triangles
			)
		),
		'<< >>',
	]);

/** A page of `shapes` squares, each filled with one tiling pattern of `cell`: pdf.js sends the page's operators in parts of a thousand, and the pattern afresh in each. */
const patternedPage = (shapes: number, cell: string): Uint8Array<ArrayBuffer> =>
	pdfOf([
		...pageObjects(
			`/Pattern cs\n${Array.from({ length: shapes }, () => '/P0 scn 0 0 1 1 re f').join('\n')}`,
			'/Pattern << /P0 6 0 R >>'
		),
		streamOf(
			'/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >>',
			cell
		),
		'<< >>',
	]);

/** `patternedPage` of a cell that sets the line width `operators` times and fills a square. */
export const patternedShapes = (shapes: number, operators: number): Uint8Array<ArrayBuffer> =>
	patternedPage(
		shapes,
		`0 0 1 rg ${Array.from({ length: operators }, () => '1 w').join('\n')}\n0 0 5 5 re f`
	);

/** `patternedPage` of a cell that fills one path of `segments` lines: few operators, many numbers. */
export const patternedPath = (shapes: number, segments: number): Uint8Array<ArrayBuffer> =>
	patternedPage(
		shapes,
		`0 0 m ${Array.from({ length: segments }, (_, at) => `${String(at % 97)} ${String(at % 89)} l`).join(' ')} f`
	);

/** A file of two artboards, of which the second is not a page pdf.js can read. */
export const BROKEN_ARTBOARD = pdfOf([
	'<< /Type /Catalog /Pages 2 0 R >>',
	'<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
	'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << >> >>',
	streamOf('', '1 0 0 rg 0 0 10 10 re f'),
	// Its second page is a number, not a page.
	'42',
	'<< /Title (Harbor) >>',
]);

/**
 * A file of two artboards of their own sizes, a red square on the first and
 * a blue one on the second, which also has a word in a font it does not
 * embed, painted as a picture.
 */
export const ARTBOARDS = pdfOf([
	'<< /Type /Catalog /Pages 2 0 R >>',
	'<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
	'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 5 0 R /Resources << >> >>',
	'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 50 80] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
	streamOf('', '1 0 0 rg 0 0 10 10 re f'),
	streamOf('', '0 0 1 rg 0 0 20 20 re f BT /F1 12 Tf 5 50 Td (Hi) Tj ET'),
	'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
	'<< /Title (Harbor) >>',
]);

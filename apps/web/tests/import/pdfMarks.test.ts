import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

import { type Operators, textFilters } from '../../src/import/pdf/marked.js';
import {
	type Matrix,
	pageContent,
	type PageObjects,
	type PdfFont,
} from '../../src/import/pdf/page.js';
import { writesOutlines } from '../../src/import/pdf/text.js';

/**
 * A page's text, soft masks and stencils, its operators written by hand as
 * pdf.js answers them, walked into SVG.
 */

const FLIP: Matrix = [1, 0, 0, -1, 0, 100];
const SIZE = { width: 100, height: 100 };

/** A font of two glyphs, `a` a square and `b` a triangle, each half an em wide; and one of none. */
const FONTS: ReadonlyMap<string, PdfFont> = new Map([
	[
		'F1',
		{
			matrix: [0.001, 0, 0, 0.001, 0, 0],
			vertical: false,
			outlines: new Map([
				['a', new Float32Array([0, 0, 0, 1, 0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5, 4])],
				['b', new Float32Array([0, 0, 0, 1, 0.5, 0, 1, 0.25, 0.5, 4])],
				[' ', new Float32Array(0)],
			]),
		},
	],
	['F2', { matrix: [0.001, 0, 0, 0.001, 0, 0], vertical: false }],
]);

const OBJECTS: PageObjects = {
	images: new Map(),
	shadings: new Map(),
	groups: new Map(),
	fonts: FONTS,
};

const list = (...operations: ReadonlyArray<readonly [number, ...unknown[]]>): Operators => ({
	fnArray: operations.map(([fn]) => fn),
	argsArray: operations.map(([, ...args]) => (args.length === 0 ? null : args)),
});

const glyph = (fontChar: string, isSpace = false) => ({
	fontChar,
	unicode: fontChar,
	accent: null,
	width: 500,
	isSpace,
	isInFont: true,
	isRotated: false,
});

const square = new Float32Array([0, 0, 0, 1, 10, 0, 1, 10, 10, 1, 0, 10, 4]);

const walked = (operators: Operators, objects = OBJECTS) =>
	pageContent(operators, FLIP, SIZE, objects);
const bodies = (operators: Operators, objects = OBJECTS) =>
	walked(operators, objects).runs.map((run) => run.body);

describe('a PDF page’s text', () => {
	it('is written as its glyphs’ outlines, each once a layer and used where it is shown', () => {
		const content = walked(
			list(
				[OPS.beginText],
				[OPS.setFont, 'F1', 10],
				[OPS.moveText, 5, 5],
				[OPS.showText, [glyph('a'), -500, glyph('b'), glyph('a')]],
				[OPS.endText]
			)
		);
		expect(content.runs.map((run) => run.body)).toEqual([
			'<defs><path id="pdf-glyph-F1-a-0" d="M 0 0 L 0.5 0 L 0.5 0.5 L 0 0.5 Z"/><path id="pdf-glyph-F1-b-0" d="M 0 0 L 0.5 0 L 0.25 0.5 Z"/></defs>' +
				'<g transform="matrix(1 0 0 -1 0 100)"><title>aba</title>' +
				'<use href="#pdf-glyph-F1-a-0" transform="matrix(10 0 0 10 5 5)"/>' +
				'<use href="#pdf-glyph-F1-b-0" transform="matrix(10 0 0 10 15 5)"/>' +
				'<use href="#pdf-glyph-F1-a-0" transform="matrix(10 0 0 10 20 5)"/></g>',
		]);
		expect(content.runs[0]?.text).toBeUndefined();
		expect(content.textOutlined).toBe(true);
		expect(content.shapes).toBe(false);
	});

	it('is placed by the text matrix, the spacing, the scaling and the rise, and moved past', () => {
		const [body] = bodies(
			list(
				[OPS.beginText],
				[OPS.setTextMatrix, [2, 0, 0, 2, 10, 20]],
				[OPS.setFont, 'F1', 10],
				[OPS.setCharSpacing, 1],
				[OPS.setWordSpacing, 4],
				[OPS.setHScale, 50],
				[OPS.setTextRise, 3],
				[OPS.showText, [glyph('a'), glyph(' ', true)]],
				[OPS.showText, [glyph('b')]],
				[OPS.setLeading, 12],
				[OPS.nextLine],
				[OPS.showText, [glyph('a')]],
				[OPS.endText]
			)
		);
		// a at 0; the space at (5 + 1) × 0.5 = 3; b at 3 + (5 + 1 + 4) × 0.5 = 8; the next line's a at 0, 12 down.
		expect(body).toContain(
			'<g transform="matrix(2 0 0 -2 10 80)"><title>a </title><use href="#pdf-glyph-F1-a-0" transform="matrix(5 0 0 10 0 3)"/></g>'
		);
		expect(body).toContain('<use href="#pdf-glyph-F1-b-0" transform="matrix(5 0 0 10 8 3)"/>');
		expect(body).toContain('<use href="#pdf-glyph-F1-a-0" transform="matrix(5 0 0 10 0 -9)"/>');
	});

	it('keeps its state with the rest of the graphics state, and takes a font from a `gs`', () => {
		const [body] = bodies(
			list(
				[OPS.beginText],
				[OPS.setFont, 'F2', 10],
				[OPS.save],
				[OPS.setGState, [['Font', ['F1', 20]]]],
				[OPS.restore],
				[OPS.showText, [glyph('a')]],
				[OPS.setGState, [['Font', ['F1', 20]]]],
				[OPS.showText, [glyph('a')]],
				[OPS.endText]
			)
		);
		// The first a, in F2, which has no outlines, advanced the line by 5.
		expect(body).toContain('<use href="#pdf-glyph-F1-a-0" transform="matrix(20 0 0 20 5 0)"/>');
	});

	it('fills, strokes, or both, in the state’s colour, opacity and blend, and draws invisible text not at all', () => {
		const shown = (mode: number) =>
			walked(
				list(
					[OPS.setFillRGBColor, '#ff0000'],
					[OPS.setStrokeRGBColor, '#0000ff'],
					[OPS.setLineWidth, 2],
					[
						OPS.setGState,
						[
							['ca', 0.5],
							['BM', 'multiply'],
						],
					],
					[OPS.beginText],
					[OPS.setTextRenderingMode, mode],
					[OPS.setFont, 'F1', 10],
					[OPS.showText, [glyph('a')]],
					[OPS.endText]
				)
			);
		const look = (mode: number) =>
			/<g transform="[^"]*"([^>]*)>/.exec(shown(mode).runs[0]?.body ?? '')?.[1];
		expect(look(0)).toBe(' fill="#ff0000" fill-opacity="0.5" style="mix-blend-mode:multiply"');
		// The line's width in the glyph's space: 2 points over a size of 10.
		expect(look(1)).toBe(
			' fill="none" stroke="#0000ff" stroke-width="0.2" stroke-miterlimit="10" style="mix-blend-mode:multiply"'
		);
		expect(look(2)).toBe(
			' fill="#ff0000" fill-opacity="0.5" stroke="#0000ff" stroke-width="0.2" stroke-miterlimit="10" style="mix-blend-mode:multiply"'
		);
		expect(shown(3).runs).toEqual([]);
		expect(shown(3).textShown).toBe(true);
	});

	it('is written into the group’s space where a gradient paints it', () => {
		const shading = [
			'RadialAxial',
			'axial',
			null,
			[
				[0, '#ffffff'],
				[1, '#000000'],
			],
			[0, 0],
			[10, 0],
			0,
			0,
		];
		const [body] = bodies(
			list(
				[OPS.setFillColorN, 'Shading', 'pattern_1', [1, 0, 0, 1, 0, 0]],
				[OPS.beginText],
				[OPS.setFont, 'F1', 10],
				[OPS.moveText, 5, 0],
				[OPS.showText, [glyph('b')]],
				[OPS.endText]
			),
			{ ...OBJECTS, shadings: new Map([['pattern_1', shading]]) }
		);
		expect(body).toBe(
			'<linearGradient id="pdf-paint-1" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="10" y2="0"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#000000"/></linearGradient>' +
				'<g transform="matrix(1 0 0 -1 0 100)" fill="url(#pdf-paint-1)"><title>b</title><path d="M 5 0 L 10 0 L 7.5 5 Z"/></g>'
		);
	});

	it('says a hairline on each glyph it strokes, and leaves out a glyph placed past any number', () => {
		const [body] = bodies(
			list(
				[OPS.setLineWidth, 0],
				[OPS.beginText],
				[OPS.setTextRenderingMode, 1],
				[OPS.setFont, 'F1', 10],
				[OPS.showText, [glyph('a')]],
				[OPS.setFont, 'F1', 1e308],
				[OPS.setHScale, 1e10],
				[OPS.showText, [glyph('b')]],
				[OPS.endText]
			)
		);
		expect(body).toBe(
			'<g transform="matrix(1 0 0 -1 0 100)" fill="none" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" stroke-miterlimit="10"><title>a</title>' +
				'<path d="M 0 0 L 5 0 L 5 5 L 0 5 Z" vector-effect="non-scaling-stroke"/></g>'
		);
	});

	it('strokes with a width that is a number, above zero, whatever its size, and at no size paints nothing', () => {
		const stroked = (size: number) =>
			bodies(
				list(
					[OPS.setLineWidth, 2],
					[OPS.beginText],
					[OPS.setTextRenderingMode, 1],
					[OPS.setFont, 'F1', size],
					[OPS.showText, [glyph('a')]],
					[OPS.endText]
				)
			);
		expect(stroked(0)).toEqual([]);
		const [body] = stroked(-10);
		expect(body).toContain(' stroke-width="0.2"');
		expect(body).not.toMatch(/Infinity|stroke-width="-/);
	});

	it('is painted as a picture where its font has no outlines, or where it clips', () => {
		const shown = (font: string, mode = 0) =>
			walked(
				list(
					[OPS.beginText],
					[OPS.setTextRenderingMode, mode],
					[OPS.setFont, font, 10],
					[OPS.showText, [glyph('a')]],
					[OPS.endText]
				)
			);
		expect(shown('F2').runs).toEqual([{ body: '', ordinal: 0, text: true }]);
		expect(shown('F3').runs).toEqual([{ body: '', ordinal: 0, text: true }]);
		expect(shown('F1', 4).runs).toEqual([{ body: '', ordinal: 0, text: true }]);
		expect(shown('F2').textOutlined).toBe(false);
	});

	it('is painted, as a picture, only where it is not written as outlines', () => {
		const operators = list(
			[OPS.beginText],
			[OPS.setFont, 'F1', 10],
			[OPS.save],
			[OPS.setFont, 'F2', 10],
			[OPS.showText, [glyph('a')]],
			[OPS.restore],
			[OPS.showText, [glyph('a')]],
			[OPS.endText]
		);
		const painted = textFilters(new Map(), (text, paints, args) =>
			writesOutlines(OBJECTS, text, paints, args)
		)(0);
		expect(
			operators.fnArray.flatMap((fn, index) =>
				fn === OPS.showText && painted(index, operators) ? [index] : []
			)
		).toEqual([4]);
	});

	it('is painted as a picture, as it was, where its paint cannot be written, and the walk and the filter agree', () => {
		const operators = list(
			[OPS.beginText],
			[OPS.setFont, 'F1', 10],
			[OPS.setFillColorN, 'TilingPattern', null],
			[OPS.showText, [glyph('a')]],
			[OPS.setFillRGBColor, '#ff0000'],
			[OPS.setStrokeColorN, 'Shading', 'mesh'],
			[OPS.showText, [glyph('a')]],
			[OPS.setTextRenderingMode, 1],
			[OPS.showText, [glyph('a')]],
			[OPS.setStrokeRGBColor, '#00ff00'],
			[OPS.showText, [glyph('a')]],
			[OPS.endText]
		);
		const content = walked(operators);
		expect(content.runs).toEqual([
			{
				body:
					'<defs><path id="pdf-glyph-F1-a-0" d="M 0 0 L 0.5 0 L 0.5 0.5 L 0 0.5 Z"/></defs>' +
					'<g transform="matrix(1 0 0 -1 0 100)" fill="#ff0000"><title>a</title><use href="#pdf-glyph-F1-a-0" transform="matrix(10 0 0 10 5 0)"/></g>' +
					'<g transform="matrix(1 0 0 -1 0 100)" fill="none" stroke="#00ff00" stroke-width="0.1" stroke-miterlimit="10"><title>a</title><use href="#pdf-glyph-F1-a-0" transform="matrix(10 0 0 10 15 0)"/></g>',
				ordinal: 0,
				text: true,
			},
		]);
		const painted = textFilters(new Map(), (text, paints, args) =>
			writesOutlines(OBJECTS, text, paints, args)
		)(0);
		expect(
			operators.fnArray.flatMap((fn, index) =>
				fn === OPS.showText && painted(index, operators) ? [index] : []
			)
		).toEqual([3, 8]);
	});
});

describe('a PDF page’s text in a tiling pattern', () => {
	it('is written as outlines filled with the pattern, and the walk and the filter agree', () => {
		const cell = list([OPS.constructPath, OPS.fill, [square], null]);
		const operators = list(
			[OPS.beginText],
			[OPS.setFont, 'F1', 10],
			[
				OPS.setFillColorN,
				'TilingPattern',
				null,
				cell,
				[1, 0, 0, 1, 0, 0],
				[0, 0, 20, 20],
				20,
				20,
				1,
				1,
				true,
			],
			[OPS.showText, [glyph('a')]],
			[OPS.endText]
		);
		const content = walked(operators);
		expect(content.effectsDropped).toBe(false);
		const [run] = content.runs;
		expect(run?.text).toBeUndefined();
		expect(run?.body).toMatch(
			/<pattern id="(pdf-paint-\d+)" patternUnits="userSpaceOnUse" width="20" height="20" patternTransform="matrix\(1 0 0 1 0 0\)"><use href="#pdf-cell-0-0"\/><\/pattern><g transform="matrix\(1 0 0 -1 0 100\)" fill="url\(#\1\)"><title>a<\/title>/
		);
		const painted = textFilters(new Map(), (text, paints, args) =>
			writesOutlines(OBJECTS, text, paints, args)
		)(0);
		expect(painted(3, operators)).toBe(false);
	});
});

describe('a PDF page’s soft masks', () => {
	/** A soft mask's group, as pdf.js lists it before the `gs` that sets it, its content `inside`. */
	const maskGroup = (smask: unknown, ...inside: ReadonlyArray<readonly [number, ...unknown[]]>) =>
		[
			[OPS.beginGroup, { matrix: null, bbox: null, smask }],
			[OPS.paintFormXObjectBegin, null, null],
			...inside,
			[OPS.paintFormXObjectEnd],
			[OPS.endGroup, { smask }],
		] as const;

	it('masks what is painted while it is set by what its group paints, and paints nothing of the group itself', () => {
		const content = walked(
			list(
				[OPS.save],
				...maskGroup(
					{ subtype: 'Luminosity', backdrop: '#000000' },
					[OPS.setFillRGBColor, '#ffffff'],
					[OPS.constructPath, OPS.fill, [square], null]
				),
				[OPS.setGState, [['SMask', true]]],
				[OPS.constructPath, OPS.fill, [square], null],
				[OPS.restore],
				[OPS.constructPath, OPS.fill, [square], null]
			)
		);
		const path = '<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)"';
		expect(content.runs.map((run) => run.body)).toEqual([
			`<mask id="pdf-mask-1-0" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">${path} fill="#ffffff"/></mask>` +
				`<g mask="url(#pdf-mask-1-0)">${path}/></g>` +
				`${path}/>`,
		]);
		expect(content.effectsDropped).toBe(false);
	});

	it('masks by alpha, over its backdrop, and is ended by a `gs` of none', () => {
		const [body] = bodies(
			list(
				...maskGroup({ subtype: 'Alpha' }, [OPS.constructPath, OPS.fill, [square], null]),
				[OPS.setGState, [['SMask', true]]],
				[OPS.constructPath, OPS.fill, [square], null],
				...maskGroup({ subtype: 'Luminosity', backdrop: '#808080' }),
				[OPS.setGState, [['SMask', true]]],
				[OPS.constructPath, OPS.fill, [square], null],
				[OPS.setGState, [['SMask', false]]],
				[OPS.constructPath, OPS.fill, [square], null]
			)
		);
		expect(body).toContain(
			'<mask id="pdf-mask-1-0" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" mask-type="alpha">'
		);
		expect(body).toContain(
			'<mask id="pdf-mask-2-0" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#808080"/></mask>'
		);
		expect(body?.match(/<g mask=/g)).toHaveLength(2);
		expect(
			body?.endsWith(
				'</g><path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)"/>'
			)
		).toBe(true);
	});

	it('is written once, and its own clips and text in it are its own', () => {
		const [body] = bodies(
			list(
				...maskGroup(
					{ subtype: 'Luminosity' },
					[OPS.clip],
					[OPS.constructPath, OPS.endPath, [square], null],
					[OPS.beginText],
					[OPS.setFont, 'F1', 10],
					[OPS.showText, [glyph('a')]],
					[OPS.endText]
				),
				[OPS.setGState, [['SMask', true]]],
				[OPS.constructPath, OPS.fill, [square], null],
				[OPS.constructPath, OPS.fill, [square], null]
			)
		);
		expect(body?.match(/<mask /g)).toHaveLength(1);
		expect(body).toContain('<clipPath id="pdf-clip-2-m1-0">');
		expect(body).toContain('<path id="pdf-glyph-F1-a-m1-0"');
	});

	it('is written again, with what it defines, in each layer it masks', () => {
		const groups = new Map([
			['A', { name: 'A', visible: true }],
			['B', { name: 'B', visible: true }],
		]);
		const inGroup = (id: string) =>
			[
				[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id }],
				[OPS.constructPath, OPS.fill, [square], null],
				[OPS.endMarkedContent],
			] as const;
		const content = walked(
			list(
				[OPS.save],
				...maskGroup(
					{ subtype: 'Alpha' },
					[OPS.clip],
					[OPS.constructPath, OPS.endPath, [square], null],
					[OPS.constructPath, OPS.fill, [square], null]
				),
				[OPS.setGState, [['SMask', true]]],
				...inGroup('A'),
				...inGroup('B'),
				[OPS.restore]
			),
			{ ...OBJECTS, groups }
		);
		expect(content.runs.map((run) => run.name)).toEqual(['A', 'B']);
		content.runs.forEach((run, at) => {
			expect(run.body).toContain(`<mask id="pdf-mask-1-${at}" `);
			expect(run.body).toContain(`<clipPath id="pdf-clip-2-m1-${at}">`);
			expect(run.body).toContain(`clip-path="url(#pdf-clip-2-m1-${at})"`);
			expect(run.body).toContain(`<g mask="url(#pdf-mask-1-${at})">`);
		});
	});

	it('maps its alpha by its transfer function, through a filter, and over black where it masks by luminosity', () => {
		const inverted = Uint8Array.from({ length: 256 }, (_, at) => 255 - at);
		const table = Array.from(inverted, (value) => String(Number((value / 255).toPrecision(6))));
		const masked = (subtype: string) =>
			bodies(
				list(
					...maskGroup({ subtype, transferMap: inverted }, [
						OPS.constructPath,
						OPS.fill,
						[square],
						null,
					]),
					[OPS.setGState, [['SMask', true]]],
					[OPS.constructPath, OPS.fill, [square], null]
				)
			)[0];
		const path = '<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)"';
		const filter = (luminosity: string) =>
			`<filter id="pdf-mask-1-0-transfer" filterUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" color-interpolation-filters="sRGB">${luminosity}` +
			`<feComponentTransfer><feFuncA type="discrete" tableValues="${table.join(' ')}"/></feComponentTransfer></filter>` +
			'<mask id="pdf-mask-1-0" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" mask-type="alpha"><g filter="url(#pdf-mask-1-0-transfer)">';
		expect(masked('Alpha')).toBe(
			`${filter('')}${path}/></g></mask><g mask="url(#pdf-mask-1-0)">${path}/></g>`
		);
		expect(masked('Luminosity')).toBe(
			`${filter('<feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.3 0.59 0.11 0 0"/>')}` +
				`<rect width="100" height="100" fill="#000000"/>${path}/></g></mask><g mask="url(#pdf-mask-1-0)">${path}/></g>`
		);
	});

	it('is left out, and said, where the page ends before its group does', () => {
		const content = walked(
			list(
				[OPS.constructPath, OPS.fill, [square], null],
				[OPS.beginGroup, { matrix: null, bbox: null, smask: { subtype: 'Alpha' } }],
				[OPS.clip],
				[OPS.constructPath, OPS.endPath, [square], null],
				[OPS.constructPath, OPS.fill, [square], null]
			)
		);
		expect(content.runs.map((run) => run.body)).toEqual([
			'<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)"/>',
		]);
		expect(content.effectsDropped).toBe(true);
	});

	it('says a mask it was not given, or a transfer function that is not a table, was left out', () => {
		expect(walked(list([OPS.setGState, [['SMask', true]]])).effectsDropped).toBe(true);
		expect(
			walked(
				list(...maskGroup({ subtype: 'Luminosity', transferMap: [0, 1] }), [
					OPS.setGState,
					[['SMask', true]],
				])
			).effectsDropped
		).toBe(true);
	});

	it('leaves its text out of the run’s, which is painted as a picture', () => {
		const operators = list(
			...maskGroup(
				{ subtype: 'Luminosity' },
				[OPS.beginText],
				[OPS.setFont, 'F2', 10],
				[OPS.showText, [glyph('a')]],
				[OPS.endText]
			),
			[OPS.setGState, [['SMask', true]]]
		);
		const content = walked(operators);
		expect(content.runs).toEqual([]);
		expect(content.effectsDropped).toBe(true);
		const painted = textFilters(new Map())(0);
		expect(
			operators.fnArray.some((fn, index) => fn === OPS.showText && painted(index, operators))
		).toBe(false);
	});
});

describe('a PDF page’s stencils', () => {
	const STENCIL = 'data:image/png;base64,c3RlbmNpbA==';
	const objects = { ...OBJECTS, images: new Map([['mask_1', STENCIL]]) };
	const mask = `<mask id="pdf-stencil-mask_1-0" maskUnits="userSpaceOnUse" x="0" y="0" width="1" height="1"><image href="${STENCIL}" width="1" height="1" preserveAspectRatio="none"/></mask>`;

	it('fills the unit square through a mask of its bits, the mask written once a layer', () => {
		const [body] = bodies(
			list(
				[OPS.setFillRGBColor, '#00ff00'],
				[OPS.transform, 40, 0, 0, 20, 10, 10],
				[OPS.paintImageMaskXObject, { data: 'mask_1', width: 4, height: 4, count: 1 }],
				[
					OPS.paintImageMaskXObjectRepeat,
					{ data: 'mask_1', width: 4, height: 4 },
					0.5,
					0,
					0,
					0.5,
					[0, 0, 1, 1],
				]
			),
			objects
		);
		const square = '<path d="M 0 0 L 1 0 L 1 1 L 0 1 Z"';
		expect(body).toBe(
			mask +
				`${square} transform="matrix(40 0 0 20 10 70)" fill="#00ff00" mask="url(#pdf-stencil-mask_1-0)"/>` +
				`${square} transform="matrix(20 0 0 10 10 80)" fill="#00ff00" mask="url(#pdf-stencil-mask_1-0)"/>` +
				`${square} transform="matrix(20 0 0 10 50 60)" fill="#00ff00" mask="url(#pdf-stencil-mask_1-0)"/>`
		);
	});

	it('places each of a group by its own matrix, and says one it could not read was left out', () => {
		const content = walked(
			list([
				OPS.paintImageMaskXObjectGroup,
				[
					{ data: 'mask_1', width: 4, height: 4, transform: [10, 0, 0, 10, 0, 0] },
					{ data: 'mask_2', width: 4, height: 4, transform: [10, 0, 0, 10, 0, 0] },
				],
			]),
			objects
		);
		expect(content.runs[0]?.body).toBe(
			`${mask}<path d="M 0 0 L 1 0 L 1 1 L 0 1 Z" transform="matrix(10 0 0 10 0 90)" mask="url(#pdf-stencil-mask_1-0)"/>`
		);
		expect(content.picturesDropped).toBe(true);
	});
});

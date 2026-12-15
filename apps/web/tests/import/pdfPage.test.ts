import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

import {
	type Matrix,
	type Operators,
	pageContent,
	type PageObjects,
	paintsTextOf,
} from '../../src/import/pdf/page.js';
import { pathData } from '../../src/import/pdf/svg.js';

/** A page's operators written by hand, as pdf.js answers them, walked into layers of SVG. */

const FLIP: Matrix = [1, 0, 0, -1, 0, 100];
const SIZE = { width: 100, height: 100 };

const NOTHING: PageObjects = { images: new Map(), shadings: new Map(), groups: new Map() };

const list = (...operations: ReadonlyArray<readonly [number, ...unknown[]]>): Operators => ({
	fnArray: operations.map(([fn]) => fn),
	argsArray: operations.map(([, ...args]) => (args.length === 0 ? null : args)),
});

/** A path of pdf.js's codes: 0 moves, 1 draws a line, 4 closes. */
const square = (side: number) =>
	new Float32Array([0, 0, 0, 1, side, 0, 1, side, side, 1, 0, side, 4]);

const path = (paint: number, data = square(10)) =>
	[OPS.constructPath, paint, [data], [0, 0, 10, 10]] as const;

const bodies = (operators: Operators, objects = NOTHING) =>
	pageContent(operators, FLIP, SIZE, objects).runs.map((run) => run.body);

describe('a PDF page as SVG', () => {
	it('writes pdf.js’s path codes as path data', () => {
		expect(pathData(new Float32Array([0, 1, 2, 2, 3.5, 4, 5, 6, 7, 8, 3, 1, 1, 2, 2, 4]))).toBe(
			'M 1 2 C 3.5 4 5 6 7 8 Q 1 1 2 2 Z'
		);
		expect(pathData(new Float32Array([0, 1, 2, 9, 3, 4]))).toBe('M 1 2');
	});

	it('paints in the colour, opacity and blend the state has, through every transform', () => {
		const [body] = bodies(
			list(
				[OPS.save],
				[OPS.transform, 2, 0, 0, 2, 5, 5],
				[OPS.setFillRGBColor, '#336699'],
				[
					OPS.setGState,
					[
						['ca', 0.5],
						['BM', 'multiply'],
					],
				],
				path(OPS.eoFill),
				[OPS.restore],
				path(OPS.fill)
			)
		);
		expect(body).toBe(
			'<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(2 0 0 -2 5 95)" fill="#336699" fill-rule="evenodd" fill-opacity="0.5" style="mix-blend-mode:multiply"/>' +
				'<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)"/>'
		);
	});

	it('strokes with the line’s width, ends, joins and dashes', () => {
		const [body] = bodies(
			list(
				[OPS.setStrokeRGBColor, '#ff0000'],
				[OPS.setLineWidth, 2],
				[OPS.setLineCap, 1],
				[OPS.setLineJoin, 2],
				[OPS.setDash, [4, 2], 1],
				path(OPS.closeStroke, new Float32Array([0, 0, 0, 1, 5, 5]))
			)
		);
		expect(body).toBe(
			'<path d="M 0 0 L 5 5 Z" transform="matrix(1 0 0 -1 0 100)" fill="none" stroke="#ff0000" stroke-width="2" stroke-linecap="round" stroke-linejoin="bevel" stroke-miterlimit="10" stroke-dasharray="4 2" stroke-dashoffset="1"/>'
		);
	});

	it('clips what follows a clip, each clip inside the one before it', () => {
		const [body] = bodies(
			list(
				[OPS.clip],
				path(OPS.endPath, square(50)),
				[OPS.eoClip],
				path(OPS.endPath, square(20)),
				path(OPS.fill)
			)
		);
		expect(body).toBe(
			'<clipPath id="pdf-clip-1-0"><path d="M 0 0 L 50 0 L 50 50 L 0 50 Z" transform="matrix(1 0 0 -1 0 100)"/></clipPath>' +
				'<clipPath id="pdf-clip-2-0" clip-path="url(#pdf-clip-1-0)"><path d="M 0 0 L 20 0 L 20 20 L 0 20 Z" transform="matrix(1 0 0 -1 0 100)" clip-rule="evenodd"/></clipPath>' +
				'<g clip-path="url(#pdf-clip-2-0)"><path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)"/></g>'
		);
	});

	it('makes each optional content group a run of its name, and what is outside them runs between', () => {
		const groups = new Map([
			['5R', { name: 'Sky', visible: true }],
			['6R', { name: 'Notes', visible: false }],
		]);
		const content = pageContent(
			list(
				path(OPS.fill),
				[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id: '5R' }],
				[OPS.beginMarkedContent, 'Layer'],
				path(OPS.fill),
				[OPS.endMarkedContent],
				[OPS.endMarkedContent],
				[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id: '6R' }],
				[OPS.beginText],
				[OPS.showText, []],
				[OPS.endText],
				[OPS.endMarkedContent],
				// An empty group is no layer.
				[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id: '5R' }],
				[OPS.endMarkedContent]
			),
			FLIP,
			SIZE,
			{ ...NOTHING, groups }
		);
		expect(content.runs.map(({ body, ...run }) => ({ ...run, painted: body !== '' }))).toEqual([
			{ painted: true },
			{ name: 'Sky', painted: true },
			{ name: 'Notes', hidden: true, painted: false, text: { from: 8, to: 9 } },
		]);
	});

	it('places a picture on the unit square, upright', () => {
		const [body] = bodies(
			list([OPS.transform, 40, 0, 0, 20, 10, 10], [OPS.paintImageXObject, 'img_1', 4, 2]),
			{ ...NOTHING, images: new Map([['img_1', 'data:image/png;base64,AA==']]) }
		);
		expect(body).toBe(
			'<image href="data:image/png;base64,AA==" width="1" height="1" preserveAspectRatio="none" transform="matrix(40 0 0 20 10 70)"/>'
		);
	});

	it('fills with a radial gradient, in the pattern’s space', () => {
		const shading = [
			'RadialAxial',
			'radial',
			null,
			[
				[0, '#ffffff'],
				[1, '#000000'],
			],
			[5, 5],
			[5, 5],
			0,
			5,
		];
		const [body] = bodies(
			list([OPS.setFillColorN, 'Shading', 'pattern_1', [2, 0, 0, 2, 0, 0]], path(OPS.fill)),
			{
				...NOTHING,
				shadings: new Map([['pattern_1', shading]]),
			}
		);
		expect(body).toBe(
			'<radialGradient id="pdf-paint-1" gradientUnits="userSpaceOnUse" gradientTransform="matrix(2 0 0 2 0 0)" fx="5" fy="5" cx="5" cy="5" r="5"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#000000"/></radialGradient>' +
				'<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)" fill="url(#pdf-paint-1)"/>'
		);
	});

	it('says what it leaves out: a soft mask, a tiling pattern, a mesh, a stencil', () => {
		const dropped = (operators: Operators) =>
			pageContent(operators, FLIP, SIZE, NOTHING).effectsDropped;
		expect(dropped(list(path(OPS.fill)))).toBe(false);
		expect(dropped(list([OPS.setGState, [['SMask', { subtype: 'Alpha' }]]]))).toBe(true);
		expect(dropped(list([OPS.setFillColorN, 'TilingPattern', null, []], path(OPS.fill)))).toBe(
			true
		);
		expect(dropped(list([OPS.shadingFill, 'mesh']))).toBe(true);
		expect(dropped(list([OPS.paintImageMaskXObject, {}]))).toBe(true);
	});

	it('paints a run’s text alone: its own words, the state, the clips, and no shapes', () => {
		const operators = list(
			[OPS.setFillRGBColor, '#000000'],
			path(OPS.fill),
			[OPS.clip],
			path(OPS.endPath),
			[OPS.showText, []],
			[OPS.paintImageXObject, 'img_1'],
			[OPS.showText, []]
		);
		const kept = operators.fnArray
			.map((_, index) => index)
			.filter((index) => paintsTextOf({ from: 4, to: 5 })(index, operators));
		expect(kept).toEqual([0, 2, 3, 4]);
	});
});

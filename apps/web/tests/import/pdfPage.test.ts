import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

import { MAX_DEPTH, type Operators, textFilters } from '../../src/import/pdf/marked.js';
import {
	type Matrix,
	PAGE_LIMITS,
	pageContent,
	type PageObjects,
} from '../../src/import/pdf/page.js';
import { pathData } from '../../src/import/pdf/svg.js';

/** A page's operators written by hand, as pdf.js answers them, walked into layers of SVG. */

const FLIP: Matrix = [1, 0, 0, -1, 0, 100];
const SIZE = { width: 100, height: 100 };

const NOTHING: PageObjects = {
	images: new Map(),
	shadings: new Map(),
	groups: new Map(),
	fonts: new Map(),
};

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
		expect(pathData(new Float32Array([0, 1, 2, 1, Infinity, 4]))).toBeUndefined();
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
			{ ordinal: 0, painted: true },
			{ name: 'Sky', ordinal: 1, painted: true },
			{ name: 'Notes', hidden: true, ordinal: 3, painted: false, text: true },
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

	it('says what it leaves out: a soft mask it was not given, a pattern it cannot read, a mesh it has no picture of', () => {
		const dropped = (operators: Operators) =>
			pageContent(operators, FLIP, SIZE, NOTHING).effectsDropped;
		expect(dropped(list(path(OPS.fill)))).toBe(false);
		expect(dropped(list([OPS.setGState, [['SMask', { subtype: 'Alpha' }]]]))).toBe(true);
		expect(dropped(list([OPS.setFillColorN, 'TilingPattern', null, []], path(OPS.fill)))).toBe(
			true
		);
		expect(dropped(list([OPS.shadingFill, 'mesh']))).toBe(true);
	});

	it('says a picture it could not read was left out', () => {
		const content = pageContent(
			list([OPS.paintImageXObject, 'img_1', 4, 2]),
			FLIP,
			SIZE,
			NOTHING
		);
		expect(content.picturesDropped).toBe(true);
		expect(content.runs).toEqual([]);
	});

	it('draws a line of no width as the thinnest the screen has, not as nothing', () => {
		const [body] = bodies(list([OPS.setLineWidth, 0], path(OPS.stroke)));
		expect(body).toContain(
			' stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke"'
		);
		expect(body).not.toContain('stroke-width="0"');
	});

	it('writes nothing whose numbers are not numbers: a path, a transform, a shading’s box', () => {
		const shading = [
			'RadialAxial',
			'axial',
			null,
			[
				[0, '#ffffff'],
				[1, '#000000'],
			],
			[0, 0],
			[1, 0],
			null,
			null,
		];
		const content = pageContent(
			list(
				path(OPS.fill, new Float32Array([0, 0, 0, 1, Infinity, 0])),
				[OPS.save],
				[OPS.transform, 1e300, 0, 0, 1e300, 0, 0],
				[OPS.transform, 1e300, 0, 0, 1e300, 0, 0],
				path(OPS.fill),
				[OPS.paintImageXObject, 'img_1'],
				[OPS.shadingFill, 'axial'],
				[OPS.restore],
				[OPS.clip],
				path(OPS.endPath, new Float32Array([0, NaN, 0, 1, 1, 1])),
				path(OPS.fill)
			),
			FLIP,
			SIZE,
			{
				...NOTHING,
				images: new Map([['img_1', 'data:image/png;base64,AA==']]),
				shadings: new Map([['axial', shading]]),
			}
		);
		// The one square drawn, unclipped: the clip that was not a path clips nothing.
		expect(content.runs.map((run) => run.body)).toEqual([
			'<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)"/>',
		]);
		expect(content.runs[0]?.body).not.toMatch(/Infinity|NaN/);
	});

	it('clips a transparency group to its box, in its own space', () => {
		const [body] = bodies(
			list(
				[OPS.beginGroup, { matrix: [2, 0, 0, 2, 0, 0], bbox: [0, 0, 5, 5], smask: null }],
				[OPS.paintFormXObjectBegin, [2, 0, 0, 2, 0, 0], null],
				path(OPS.fill),
				[OPS.paintFormXObjectEnd],
				[OPS.endGroup]
			)
		);
		expect(body).toBe(
			'<clipPath id="pdf-clip-1-0"><path d="M 0 0 L 5 0 L 5 5 L 0 5 Z" transform="matrix(2 0 0 -2 0 100)"/></clipPath>' +
				'<g clip-path="url(#pdf-clip-1-0)"><path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(2 0 0 -2 0 100)"/></g>'
		);
	});

	it('refuses as too large a page past its limits: operators, nesting, clips, runs, markup', () => {
		const refused = (operators: Operators, objects = NOTHING) => {
			try {
				pageContent(operators, FLIP, SIZE, objects);
				return 'walked';
			} catch (error) {
				return error instanceof Error ? error.message : 'thrown';
			}
		};
		const many = <T>(count: number, each: T): readonly T[] =>
			Array.from({ length: count }, () => each);
		expect(refused({ fnArray: many(PAGE_LIMITS.operators + 1, OPS.save), argsArray: [] })).toBe(
			'too-large'
		);
		expect(refused(list(...many(MAX_DEPTH, [OPS.save] as const)))).toBe('walked');
		expect(refused(list(...many(MAX_DEPTH + 1, [OPS.save] as const)))).toBe('too-large');
		expect(
			refused(list(...many(MAX_DEPTH + 1, [OPS.beginMarkedContent, 'Tag'] as const)))
		).toBe('too-large');
		const clip = [[OPS.clip], path(OPS.endPath)] as const;
		expect(refused(list(...many(MAX_DEPTH + 1, clip).flat()))).toBe('too-large');
		const groups = new Map([['1R', { name: 'Layer', visible: true }]]);
		const layer = [
			[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id: '1R' }],
			path(OPS.fill),
			[OPS.endMarkedContent],
		] as const;
		expect(refused(list(...many(PAGE_LIMITS.runs, layer).flat()), { ...NOTHING, groups })).toBe(
			'walked'
		);
		expect(
			refused(list(...many(PAGE_LIMITS.runs + 1, layer).flat()), { ...NOTHING, groups })
		).toBe('too-large');
		const huge = `data:image/png;base64,${'A'.repeat(PAGE_LIMITS.markup / 4)}`;
		const ids = ['img_1', 'img_2', 'img_3', 'img_4', 'img_5'];
		const pictures = { ...NOTHING, images: new Map(ids.map((id) => [id, huge])) };
		const painting = (count: number) =>
			list(...ids.slice(0, count).map((id) => [OPS.paintImageXObject, id] as const));
		expect(refused(painting(3), pictures)).toBe('walked');
		expect(refused(painting(5), pictures)).toBe('too-large');
		// One picture painted again and again is written once.
		expect(
			refused(list(...many(50, [OPS.paintImageXObject, 'img_1'] as const)), pictures)
		).toBe('walked');
	});

	it('paints a run’s text alone: its own words, the state, the clips, and no shapes', () => {
		const groups = new Map([
			['1R', { name: 'A', visible: true }],
			['2R', { name: 'B', visible: true }],
		]);
		const text = [[OPS.beginText], [OPS.showText, []], [OPS.endText]] as const;
		const layer = (id: string, ...inside: ReadonlyArray<readonly [number, ...unknown[]]>) => [
			[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id }] as const,
			...inside,
			[OPS.endMarkedContent] as const,
		];
		// Shapes and a word in A, a word in B: as the walk reads them, and as
		// pdf.js paints them, where five `q cm path Q` are each one path.
		const shapes = Array.from(
			{ length: 5 },
			() =>
				[
					[OPS.save],
					[OPS.transform, 1, 0, 0, 1, 5, 5],
					path(OPS.fill),
					[OPS.restore],
				] as const
		).flat();
		const read = list(
			...layer('1R', [OPS.clip], path(OPS.endPath), ...shapes, ...text),
			...layer('2R', ...text)
		);
		const painted = list(
			...layer(
				'1R',
				[OPS.clip],
				path(OPS.endPath),
				...Array.from({ length: 5 }, () => path(OPS.fill)),
				...text
			),
			...layer('2R', ...text)
		);
		const runs = pageContent(read, FLIP, SIZE, { ...NOTHING, groups }).runs;
		expect(runs.map((run) => [run.name, run.ordinal, run.text])).toEqual([
			['A', 1, true],
			['B', 3, true],
		]);
		const textOf = textFilters(groups);
		const kept = (ordinal: number) =>
			painted.fnArray.flatMap((fn, index) => (textOf(ordinal)(index, painted) ? [fn] : []));
		const [a, b] = runs;
		// A's word and none of its shapes; its clip, which paints nothing.
		expect(kept(a?.ordinal ?? -1).filter((fn) => fn === OPS.showText)).toHaveLength(1);
		expect(kept(a?.ordinal ?? -1).filter((fn) => fn === OPS.constructPath)).toHaveLength(1);
		const shown = (ordinal: number) =>
			painted.fnArray.flatMap((fn, index) =>
				fn === OPS.showText && textOf(ordinal)(index, painted) ? [index] : []
			);
		expect(shown(a?.ordinal ?? -1)).toEqual([9]);
		expect(shown(b?.ordinal ?? -1)).toEqual([14]);
	});

	it('writes a picture painted more than once once a layer, and uses it each time', () => {
		const [body] = bodies(
			list(
				[OPS.paintImageXObject, 'img_1'],
				[OPS.transform, 2, 0, 0, 2, 0, 0],
				[OPS.paintImageXObject, 'img_1'],
				[OPS.paintImageXObject, 'img_2']
			),
			{
				...NOTHING,
				images: new Map([
					['img_1', 'data:image/png;base64,AA=='],
					['img_2', 'data:image/png;base64,BB=='],
				]),
			}
		);
		expect(body).toBe(
			'<defs><image id="pdf-image-img_1-0" href="data:image/png;base64,AA==" width="1" height="1" preserveAspectRatio="none"/></defs>' +
				'<use href="#pdf-image-img_1-0" transform="matrix(1 0 0 1 0 99)"/>' +
				'<use href="#pdf-image-img_1-0" transform="matrix(2 0 0 2 0 98)"/>' +
				'<image href="data:image/png;base64,BB==" width="1" height="1" preserveAspectRatio="none" transform="matrix(2 0 0 2 0 98)"/>'
		);
	});

	it('reads which run each operator is in once, however the list grows', () => {
		const groups = new Map([['1R', { name: 'A', visible: true }]]);
		const layer = [
			[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id: '1R' }],
			[OPS.beginText],
			[OPS.showText, []],
			[OPS.endText],
			[OPS.endMarkedContent],
			path(OPS.fill),
		] as const;
		const whole = list(...Array.from({ length: 400 }, () => layer).flat());
		// The list as pdf.js hands it over, a chunk at a time, every read of an operator counted.
		const reads = { count: 0 };
		const fnArray: number[] = [];
		const counted = new Proxy(fnArray, {
			get: (target, key, receiver) => {
				if (typeof key === 'string' && /^\d+$/.test(key)) reads.count += 1;
				return Reflect.get(target, key, receiver) as unknown;
			},
		});
		const growing = { fnArray: counted, argsArray: [] as unknown[] };
		const one = textFilters(groups);
		const chunked = textFilters(groups);
		// The k-th layer's word is its third operator, and the layer is run 2k + 1.
		const runOf = (index: number) => ((index - 2) / layer.length) * 2 + 1;
		const shown = whole.fnArray.flatMap((fn, index) => (fn === OPS.showText ? [index] : []));
		const answers = Array.from({ length: 20 }, (_, chunk) => {
			const end = ((chunk + 1) * whole.fnArray.length) / 20;
			fnArray.push(...whole.fnArray.slice(fnArray.length, end));
			growing.argsArray.push(...whole.argsArray.slice(growing.argsArray.length, end));
			return shown
				.filter((index) => index < end && index >= (chunk * whole.fnArray.length) / 20)
				.map((index) => chunked(runOf(index))(index, growing));
		}).flat();
		expect(answers.every(Boolean)).toBe(true);
		expect(shown.map((index) => one(runOf(index))(index, whole))).toEqual(answers);
		// Each operator read about once to find its run, and once more where it is asked about.
		expect(reads.count).toBeLessThan(whole.fnArray.length * 2);
	});
});

describe('a tiling pattern', () => {
	/** A pattern as pdf.js's `scn` lists it: its cell's operators, its matrix, box and steps, coloured or not. */
	const tiling = (
		cell: Operators,
		{
			box = [0, 0, 10, 10],
			step = [10, 10],
			uncoloured = false,
			color = null as string | null,
			matrix = [1, 0, 0, 1, 0, 0],
		} = {}
	) =>
		[
			OPS.setFillColorN,
			'TilingPattern',
			color,
			{ ...cell, length: cell.fnArray.length },
			matrix,
			box,
			step[0],
			step[1],
			uncoloured ? 2 : 1,
			1,
			true,
		] as const;
	const dot = list([OPS.setFillRGBColor, '#ff0000'], path(OPS.fill, square(4)));

	it('is an SVG pattern of its cell, walked as the page is and defined once in the run', () => {
		const [body] = bodies(list(tiling(dot), path(OPS.fill), tiling(dot), path(OPS.fill)));
		expect(body).toBe(
			'<defs><clipPath id="pdf-cell-0-0-box"><path d="M 0 0 L 10 0 L 10 10 L 0 10 Z"/></clipPath>' +
				'<g id="pdf-cell-0-0" clip-path="url(#pdf-cell-0-0-box)"><path d="M 0 0 L 4 0 L 4 4 L 0 4 Z" transform="matrix(1 0 0 1 0 0)" fill="#ff0000"/></g></defs>' +
				'<pattern id="pdf-paint-2" patternUnits="userSpaceOnUse" width="10" height="10" patternTransform="matrix(1 0 0 1 0 0)"><use href="#pdf-cell-0-0"/></pattern>' +
				'<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)" fill="url(#pdf-paint-2)"/>' +
				'<pattern id="pdf-paint-3" patternUnits="userSpaceOnUse" width="10" height="10" patternTransform="matrix(1 0 0 1 0 0)"><use href="#pdf-cell-0-0"/></pattern>' +
				'<path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)" fill="url(#pdf-paint-3)"/>'
		);
		expect(
			pageContent(list(tiling(dot), path(OPS.fill)), FLIP, SIZE, NOTHING).effectsDropped
		).toBe(false);
	});

	it('is in the page’s space, or the form’s it is set in, and its matrix, not the shape’s', () => {
		const [body] = bodies(
			list(
				[OPS.transform, 2, 0, 0, 2, 0, 0],
				tiling(dot, { matrix: [1, 0, 0, 1, 3, 4] }),
				path(OPS.fill)
			)
		);
		// The shape's space is twice the page's: the pattern is back to the page's, then moved.
		expect(body).toContain('patternTransform="matrix(0.5 0 0 0.5 1.5 2)"');
	});

	it('paints an uncoloured cell in the colour it is set with, whatever colours the cell sets', () => {
		const [body] = bodies(
			list(tiling(dot, { uncoloured: true, color: '#00ff00' }), path(OPS.fill))
		);
		expect(body).toContain('fill="currentColor"/></g>');
		expect(body).not.toContain('#ff0000');
		expect(body).toContain('<use href="#pdf-cell-0-0" color="#00ff00"/>');
		expect(body).toContain('fill="url(#pdf-paint-2)"');
	});

	it('draws the copies of a cell whose box reaches past its steps into each tile', () => {
		const [body] = bodies(
			list(tiling(dot, { box: [-2, 0, 12, 10], step: [10, 10] }), path(OPS.fill))
		);
		expect(body).toContain(
			'<use href="#pdf-cell-0-0" transform="translate(-10 0)"/><use href="#pdf-cell-0-0"/><use href="#pdf-cell-0-0" transform="translate(10 0)"/>'
		);
	});

	it('writes its cell again in each layer that paints with it, named for the layer', () => {
		const groups = new Map([['1R', { name: 'A', visible: true }]]);
		const content = pageContent(
			list(
				tiling(dot),
				path(OPS.fill),
				[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id: '1R' }],
				path(OPS.fill),
				[OPS.endMarkedContent]
			),
			FLIP,
			SIZE,
			{ ...NOTHING, groups }
		);
		const [outside, layer] = content.runs.map((run) => run.body);
		expect(outside).toContain('<g id="pdf-cell-0-0" ');
		expect(layer).toContain('<g id="pdf-cell-0-1" ');
		expect(layer).toContain('<use href="#pdf-cell-0-1"/>');
	});

	it('walks a pattern in its cell, and a picture in its content by the cell it is in', () => {
		const inner = tiling(dot, { box: [0, 0, 5, 5], step: [5, 5] });
		const outer = list(inner, path(OPS.fill, square(5)), [
			OPS.paintInlineImageXObject,
			{ width: 1, height: 1 },
		]);
		const [body] = bodies(list(tiling(outer), path(OPS.fill)), {
			...NOTHING,
			images: new Map([['inline:c1:2', 'data:image/png;base64,AA==']]),
		});
		// The inner cell is defined in the outer's own scope, and used there.
		expect(body).toMatch(/<g id="pdf-cell-0-c\d+-0" clip-path=/);
		expect(body).toMatch(/<use href="#pdf-cell-0-c\d+-0"\/>/);
		expect(body).toContain('<image href="data:image/png;base64,AA=="');
	});

	it('says what it leaves out: text in a cell it cannot write as shapes, patterns nested too deep', () => {
		const words = list(
			[OPS.beginText],
			[OPS.setFont, 'F1', 10],
			[OPS.showText, []],
			[OPS.endText]
		);
		const lettered = pageContent(list(tiling(words), path(OPS.fill)), FLIP, SIZE, NOTHING);
		expect(lettered.textDropped).toBe(true);
		expect(lettered.runs[0]?.text).toBeUndefined();
		const nested = Array.from({ length: 10 }).reduce<Operators>(
			(cell, _, at) =>
				list(
					tiling(cell, { box: [0, 0, 10 + at, 10], step: [10 + at, 10] }),
					path(OPS.fill)
				),
			dot
		);
		expect(pageContent(nested, FLIP, SIZE, NOTHING).effectsDropped).toBe(true);
	});
});

describe('a mesh or function shading', () => {
	const MESH = 'data:image/png;base64,bWVzaA==';
	const shaded: PageObjects = {
		...NOTHING,
		shadings: new Map([['pattern_1', ['Mesh', 4]]]),
		meshes: new Map([['pattern_1', { href: MESH, box: [0, 0, 20, 10] }]]),
	};

	it('is painted as its picture where it sits, inside the clip that bounds it', () => {
		const content = pageContent(
			list(
				[OPS.clip],
				path(OPS.endPath),
				[OPS.setGState, [['ca', 0.5]]],
				[OPS.shadingFill, 'pattern_1']
			),
			FLIP,
			SIZE,
			shaded
		);
		expect(content.effectsDropped).toBe(false);
		expect(content.runs[0]?.body).toBe(
			'<clipPath id="pdf-clip-1-0"><path d="M 0 0 L 10 0 L 10 10 L 0 10 Z" transform="matrix(1 0 0 -1 0 100)"/></clipPath>' +
				`<defs><image id="pdf-mesh-pattern_1-0" href="${MESH}" width="20" height="10" preserveAspectRatio="none"/></defs>` +
				'<g clip-path="url(#pdf-clip-1-0)"><use href="#pdf-mesh-pattern_1-0" transform="matrix(1 0 0 -1 0 100)" opacity="0.5"/></g>'
		);
	});

	it('fills a shape as a pattern of its picture, one tile over the shape and the picture both', () => {
		const [body] = bodies(
			list(
				[OPS.setFillColorN, 'Shading', 'pattern_1', [1, 0, 0, 1, 5, 5]],
				path(OPS.fill, square(40))
			),
			shaded
		);
		// The shape, 40 square at the origin, is from -5 to 35 in the pattern's space, the picture from 0 to 20.
		expect(body).toBe(
			`<defs><image id="pdf-mesh-pattern_1-0" href="${MESH}" width="20" height="10" preserveAspectRatio="none"/></defs>` +
				'<pattern id="pdf-paint-1" patternUnits="userSpaceOnUse" x="-5" y="-5" width="40" height="40" patternTransform="matrix(1 0 0 1 5 5)"><use href="#pdf-mesh-pattern_1-0" transform="matrix(1 0 0 1 5 5)"/></pattern>' +
				'<path d="M 0 0 L 40 0 L 40 40 L 0 40 Z" transform="matrix(1 0 0 -1 0 100)" fill="url(#pdf-paint-1)"/>'
		);
	});

	it('is left out, and said, where it has no picture', () => {
		const unpainted = { ...shaded, meshes: new Map() };
		const painted = (objects: PageObjects, operators: Operators) =>
			pageContent(operators, FLIP, SIZE, objects);
		expect(painted(unpainted, list([OPS.shadingFill, 'pattern_1'])).effectsDropped).toBe(true);
		const filled = painted(
			unpainted,
			list([OPS.setFillColorN, 'Shading', 'pattern_1', null], path(OPS.fill))
		);
		expect(filled.effectsDropped).toBe(true);
		expect(filled.runs).toEqual([]);
	});
});

describe('two tiling patterns of one cell and two boxes', () => {
	it('clips each to its own box', () => {
		const dot = () => list([OPS.setFillRGBColor, '#ff0000'], path(OPS.fill, square(5)));
		const set = (box: readonly number[], step: number) =>
			[
				OPS.setFillColorN,
				'TilingPattern',
				null,
				dot(),
				[1, 0, 0, 1, 0, 0],
				box,
				step,
				step,
				1,
				1,
				false,
			] as const;
		const [body] = bodies(
			list(set([0, 0, 10, 10], 10), path(OPS.fill), set([0, 0, 3, 3], 5), path(OPS.fill))
		);
		expect(body).toContain(
			'<clipPath id="pdf-cell-0-0-box"><path d="M 0 0 L 10 0 L 10 10 L 0 10 Z"/>'
		);
		expect(body).toContain(
			'<clipPath id="pdf-cell-1-0-box"><path d="M 0 0 L 3 0 L 3 3 L 0 3 Z"/>'
		);
		expect(body).toContain('<use href="#pdf-cell-1-0"/>');
	});
});

describe('one large cell in many layers', () => {
	const patternOf = (cell: Operators) => [
		'TilingPattern',
		null,
		cell,
		[1, 0, 0, 1, 0, 0],
		[0, 0, 10, 10],
		10,
		10,
		1,
		1,
		false,
	];
	/** A page of `count` layers, each filling a square with a pattern of `cell`. */
	const layered = (cell: Operators, count: number) => {
		const layers = Array.from({ length: count }, (_, at) => `${String(at)}R`);
		const groups = new Map(layers.map((id) => [id, { name: id, visible: true }]));
		return pageContent(
			list(
				...layers.flatMap((id) => [
					[OPS.beginMarkedContentProps, 'OC', { type: 'OCG', id }] as const,
					[OPS.setFillColorN, ...patternOf(cell)] as const,
					path(OPS.fill),
					[OPS.endMarkedContent] as const,
				])
			),
			FLIP,
			SIZE,
			{ ...NOTHING, groups }
		);
	};
	const walkedIn = (content: ReturnType<typeof pageContent>) =>
		content.runs.filter((run) => run.body.includes('<clipPath')).length;

	it('walks it within the page’s operators, and says what it left out', () => {
		const size = Math.floor(PAGE_LIMITS.operators / 8);
		const cell: Operators = {
			fnArray: [
				...Array.from({ length: size }, () => OPS.setLineWidth),
				OPS.constructPath,
				OPS.fill,
			],
			argsArray: [
				...Array.from({ length: size }, () => [1]),
				[OPS.fill, [square(1)], [0, 0, 1, 1]],
				null,
			],
		};
		const content = layered(cell, 12);
		const walked = walkedIn(content);
		expect(walked).toBeGreaterThan(0);
		expect(walked * (size + 2)).toBeLessThanOrEqual(PAGE_LIMITS.operators);
		expect(content.runs).toHaveLength(12);
		expect(content.effectsDropped).toBe(true);
	});

	it('charges each walk by its arguments: one long path is many numbers, not two operators', () => {
		// One path of 400,000 lines, two operators and some 1.2 million numbers, in sixty layers.
		const segments = 400_000;
		const data = new Float32Array([
			0,
			0,
			0,
			...Array.from({ length: segments }, (_, at) => [1, at % 97, at % 89]).flat(),
		]);
		const cell = list([OPS.constructPath, OPS.fill, [data], [0, 0, 97, 89]], [OPS.fill]);
		const started = Date.now();
		const content = layered(cell, 60);
		const took = Date.now() - started;
		const walked = walkedIn(content);
		expect(walked).toBeGreaterThan(0);
		expect(walked * data.length).toBeLessThanOrEqual(PAGE_LIMITS.operators);
		expect(content.runs).toHaveLength(60);
		expect(content.effectsDropped).toBe(true);
		expect(took).toBeLessThan(5_000);
	}, 30_000);

	it('walks an ordinary cell in every layer that paints with it', () => {
		const cell = list(path(OPS.fill, square(1)), path(OPS.stroke, square(2)));
		const content = layered(cell, 200);
		expect(walkedIn(content)).toBe(200);
		expect(content.effectsDropped).toBe(false);
	});
});

describe('cells that differ only in the patterns nested in them', () => {
	it('draws each with its nested pattern’s own colour and steps', () => {
		const inner = list(path(OPS.fill, square(1)));
		const nested = (color: string, step: number) =>
			[
				'TilingPattern',
				color,
				inner,
				[1, 0, 0, 1, 0, 0],
				[0, 0, 4, 4],
				step,
				step,
				2,
				1,
				false,
			] as const;
		const outer = (color: string, step: number) =>
			list([OPS.setFillColorN, ...nested(color, step)], path(OPS.fill));
		const set = (cell: Operators) =>
			[
				OPS.setFillColorN,
				'TilingPattern',
				null,
				cell,
				[1, 0, 0, 1, 0, 0],
				[0, 0, 10, 10],
				10,
				10,
				1,
				1,
				false,
			] as const;
		const [body = ''] = bodies(
			list(
				set(outer('#ff0000', 4)),
				path(OPS.fill),
				set(outer('#0000ff', 4)),
				path(OPS.fill),
				set(outer('#ff0000', 8)),
				path(OPS.fill)
			)
		);
		// Three cells, each with its own pattern of the one nested cell.
		expect(body.match(/<g id="pdf-cell-\d+-0" /g)).toHaveLength(3);
		expect(body).toContain('color="#0000ff"');
		expect(body).toMatch(/<pattern [^>]*width="8" height="8"/);
		expect(body).toMatch(
			/<pattern [^>]*width="4" height="4"[^>]*>(?:(?!<\/pattern>).)*color="#ff0000"/
		);
	});
});

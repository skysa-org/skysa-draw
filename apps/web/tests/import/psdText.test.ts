import { withDrawingId } from '@skysa/draw-core';
import { type Layer, type LayerTextData, type Psd, writePsdUint8Array } from 'ag-psd';
import { describe, expect, it } from 'vitest';

import { openDocument } from '../../src/drawing/document/openDocument.js';
import { linesIn } from '../../src/drawing/tools/vector/textMarkup.js';
import { readPsdDrawing } from '../../src/import/formats/psdRead.js';
import { textBodyOf } from '../../src/import/formats/psdText.js';
import { drawingText, type ImportedDrawing, type ImportedLayer } from '../../src/import/layers.js';

/**
 * A Photoshop text layer opened as the editor's own text (§7, "Import"),
 * each file written here by `ag-psd` itself rather than kept as bytes in the
 * repository.
 */

/** A text layer, its pixels one colour over its bounds, as Photoshop keeps a text's. */
const textLayer = (
	text: LayerTextData,
	bounds: Readonly<{ left: number; top: number; width: number; height: number }> = {
		left: 10,
		top: 10,
		width: 40,
		height: 12,
	},
	more: Partial<Layer> = {}
): Layer => ({
	name: 'Title',
	left: bounds.left,
	top: bounds.top,
	right: bounds.left + bounds.width,
	bottom: bounds.top + bounds.height,
	imageData: {
		width: bounds.width,
		height: bounds.height,
		data: Uint8ClampedArray.from({ length: bounds.width * bounds.height * 4 }, (_, index) =>
			index % 4 === 3 ? 255 : 0
		),
	},
	text,
	...more,
});

const drawingOf = (children: Layer[]): ImportedDrawing =>
	readPsdDrawing(
		writePsdUint8Array({ width: 200, height: 100, children } satisfies Psd, {
			noBackground: true,
		}),
		'Poster'
	);

const STYLE = {
	font: { name: 'ArialMT' },
	fontSize: 20,
	fillColor: { r: 200, g: 30, b: 10 },
};

/** The drawing's one `<text>`, as the editor opens it. */
const openedText = (drawing: ImportedDrawing) => {
	const document = openDocument(drawingText(drawing, 'Poster'));
	const text = document?.root.querySelector('text');
	if (text === null || text === undefined) throw new Error('no text in the drawing');
	return text;
};

const vectorBody = (layer: ImportedLayer | undefined): string => {
	if (layer?.kind !== 'vector') throw new Error('not a vector layer');
	return layer.body;
};

describe('a Photoshop text layer', () => {
	it('is a vector layer of the editor’s own text, placed by its transform, in its face, size and colour', () => {
		const drawing = drawingOf([
			textLayer({ text: 'Hello', transform: [1, 0, 0, 1, 12, 30], style: STYLE }),
		]);

		expect(drawing.lost).toBe(undefined);
		expect(drawing.layers).toHaveLength(1);
		expect(drawing.layers[0]).toMatchObject({ kind: 'vector', name: 'Title' });
		expect(vectorBody(drawing.layers[0])).toBe(
			'<text x="12" y="30" font-family="\'Arial\', sans-serif" font-size="20" fill="#c81e0a" xml:space="preserve">Hello</text>'
		);
		const text = openedText(drawing);
		expect(linesIn(text)).toEqual(['Hello']);
		expect(text.getAttribute('font-size')).toBe('20');
	});

	it('writes a line to a `<tspan>`, at the text’s `x` and a line’s leading down, as the text tool does', () => {
		const auto = drawingOf([
			textLayer(
				{ text: 'One\nTwo\n\nFour', transform: [1, 0, 0, 1, 20, 40], style: STYLE },
				{ left: 20, top: 20, width: 60, height: 80 }
			),
		]);
		const led = drawingOf([
			textLayer(
				{
					text: 'One\nTwo',
					transform: [1, 0, 0, 1, 20, 40],
					style: { ...STYLE, autoLeading: false, leading: 30 },
				},
				{ left: 20, top: 20, width: 60, height: 50 }
			),
		]);

		// A blank line is the next line's extra leading, as the text tool writes one.
		expect(vectorBody(auto.layers[0])).toContain(
			'>One<tspan x="20" dy="1.2em">Two</tspan><tspan x="20" dy="2.4em">Four</tspan></text>'
		);
		expect(linesIn(openedText(auto))).toEqual(['One', 'Two', '', 'Four']);
		expect(vectorBody(led.layers[0])).toContain(
			'>One<tspan x="20" dy="1.5em">Two</tspan></text>'
		);
		expect(linesIn(openedText(led))).toEqual(['One', 'Two']);
		expect(auto.lost).toBe(undefined);
	});

	it('keeps style runs as `<tspan>`s of what differs, its face’s weight and slant from its name', () => {
		const drawing = drawingOf([
			textLayer({
				text: 'Big sale\nnow',
				transform: [1, 0, 0, 1, 0, 50],
				style: { font: { name: 'Roboto-Regular' }, fillColor: { r: 0, g: 0, b: 0 } },
				styleRuns: [
					{ length: 4, style: { fontSize: 24 } },
					{
						length: 4,
						style: {
							fontSize: 24,
							font: { name: 'Roboto-BoldItalic' },
							fillColor: { r: 255, g: 0, b: 0 },
							underline: true,
						},
					},
					{ length: 4, style: { fontSize: 12, tracking: 100 } },
				],
				paragraphStyle: { justification: 'center' },
			}),
		]);

		expect(vectorBody(drawing.layers[0])).toBe(
			'<text x="0" y="50" font-family="\'Roboto\', sans-serif" font-size="24" fill="#000000" text-anchor="middle" xml:space="preserve">Big <tspan font-weight="bold" font-style="italic" fill="#ff0000" text-decoration="underline">sale</tspan><tspan x="0" dy="0.6em"><tspan font-size="12" letter-spacing="1.2">now</tspan></tspan></text>'
		);
		expect(linesIn(openedText(drawing))).toEqual(['Big sale', 'now']);
		expect(drawing.lost).toBe(undefined);
	});

	it('takes a scale the same both ways into its size, and keeps any other transform as the text’s own', () => {
		const scaled = drawingOf([
			textLayer({ text: 'Big', transform: [2, 0, 0, 2, 30, 60], style: STYLE }),
		]);
		const turned = drawingOf([
			textLayer({ text: 'Turned', transform: [0, 1, -1, 0, 100, 10], style: STYLE }),
		]);

		expect(vectorBody(scaled.layers[0])).toBe(
			'<text x="30" y="60" font-family="\'Arial\', sans-serif" font-size="40" fill="#c81e0a" xml:space="preserve">Big</text>'
		);
		expect(vectorBody(turned.layers[0])).toBe(
			'<text x="0" y="0" font-family="\'Arial\', sans-serif" font-size="20" fill="#c81e0a" transform="matrix(0 1 -1 0 100 10)" xml:space="preserve">Turned</text>'
		);
		expect(openedText(turned).getAttribute('transform')).toBe('matrix(0 1 -1 0 100 10)');
	});

	it('writes characters as XML text, never markup, and a face’s name as a name alone', () => {
		const words = 'a < b && "c" \'d\' > e — café 東京 🎨';
		const drawing = drawingOf([
			textLayer({
				text: words,
				transform: [1, 0, 0, 1, 0, 20],
				style: { ...STYLE, font: { name: 'Evil"/><script>-Bold' } },
			}),
		]);

		const body = vectorBody(drawing.layers[0]);
		expect(body).toContain(
			"a &lt; b &amp;&amp; &quot;c&quot; 'd' &gt; e — café 東京 🎨</text>"
		);
		expect(body).not.toContain('<script');
		expect(body).toContain(
			'font-family="\'Evilscript\', sans-serif" font-size="20" font-weight="bold"'
		);
		const text = openedText(drawing);
		expect(text.textContent).toBe(words);
		expect(text.children).toHaveLength(0);
	});

	it('keeps the layer’s order, opacity, blend mode and clip', () => {
		const drawing = drawingOf([
			textLayer({ text: 'Base', transform: [1, 0, 0, 1, 0, 20], style: STYLE }, undefined, {
				name: 'Base',
				opacity: 0.5,
				blendMode: 'multiply',
			}),
			textLayer({ text: 'Over', transform: [1, 0, 0, 1, 0, 20], style: STYLE }, undefined, {
				name: 'Over',
				clipping: true,
			}),
		]);

		expect(
			drawing.layers.map((layer) => [layer.kind, layer.name, layer.clipped === true])
		).toEqual([
			['vector', 'Base', false],
			['vector', 'Over', true],
		]);
		expect(drawing.layers[0]?.opacity).toBeCloseTo(0.5, 2);
		expect(drawing.layers[0]?.blend).toBe('multiply');
		const opened = openDocument(drawingText(drawing));
		expect(opened?.snapshot().layers.map((layer) => layer.clipped === true)).toEqual([
			false,
			true,
		]);
	});

	it('keeps a layer mask on the text’s layer, and the pixels where a clip would take the mask’s place', () => {
		const mask = {
			left: 10,
			top: 10,
			right: 30,
			bottom: 22,
			defaultColor: 0,
			imageData: {
				width: 20,
				height: 12,
				data: new Uint8ClampedArray(20 * 12 * 4).fill(255),
			},
		};
		const masked = drawingOf([
			textLayer({ text: 'Half', transform: [1, 0, 0, 1, 10, 20], style: STYLE }, undefined, {
				mask,
			}),
		]);
		const clipped = drawingOf([
			textLayer({ text: 'Base', transform: [1, 0, 0, 1, 10, 20], style: STYLE }, undefined, {
				name: 'Base',
			}),
			textLayer({ text: 'Half', transform: [1, 0, 0, 1, 10, 20], style: STYLE }, undefined, {
				mask,
				clipping: true,
			}),
		]);

		expect(masked.layers[0]?.kind).toBe('vector');
		expect(masked.layers[0]?.mask?.image).toMatchObject({
			x: 10,
			y: 10,
			width: 20,
			height: 12,
		});
		expect(drawingText(masked)).toContain(
			'<g id="layer-1" draw:kind="vector" draw:name="Title" mask="url(#mask-layer-1)">'
		);
		expect(clipped.layers.map((layer) => [layer.kind, layer.clipped === true])).toEqual([
			['vector', false],
			['raster', true],
		]);
		expect(clipped.lost).toEqual(['textRasterized']);
	});

	it('takes a colour overlay as the text’s colour', () => {
		const drawing = drawingOf([
			textLayer({ text: 'Blue', transform: [1, 0, 0, 1, 0, 20], style: STYLE }, undefined, {
				effects: {
					solidFill: [
						{
							enabled: true,
							blendMode: 'normal',
							opacity: 1,
							color: { r: 0, g: 0, b: 255 },
						},
					],
				},
			}),
		]);

		expect(vectorBody(drawing.layers[0])).toContain('fill="#0000ff"');
		expect(drawing.lost).toBe(undefined);
	});

	it('keeps its pixels, hidden, under text drawn only near, and says so', () => {
		const drawing = drawingOf([
			textLayer({
				text: 'Caps',
				transform: [1, 0, 0, 1, 0, 20],
				style: { ...STYLE, fontCaps: 2 },
			}),
		]);

		expect(
			drawing.layers.map((layer) => [layer.kind, layer.name, layer.hidden === true])
		).toEqual([
			['raster', 'Title', true],
			['vector', 'Title', false],
		]);
		expect(vectorBody(drawing.layers[1])).toContain('>CAPS</text>');
		expect(drawing.lost).toEqual(['textApproximated']);
	});

	it('places text in a box at its box, near, and keeps the pixels where Photoshop wrapped its lines', () => {
		const fits = drawingOf([
			textLayer(
				{
					text: 'Fits',
					transform: [1, 0, 0, 1, 50, 10],
					style: STYLE,
					shapeType: 'box',
					boxBounds: [0, 0, 100, 60],
					paragraphStyle: { justification: 'right' },
				},
				{ left: 110, top: 12, width: 40, height: 20 }
			),
		]);
		const wrapped = drawingOf([
			textLayer(
				{
					text: 'A line Photoshop wraps',
					transform: [1, 0, 0, 1, 50, 10],
					style: STYLE,
					shapeType: 'box',
					boxBounds: [0, 0, 100, 60],
				},
				// Two lines of ink, where the text has one.
				{ left: 50, top: 12, width: 100, height: 44 }
			),
		]);

		expect(fits.layers.map((layer) => layer.kind)).toEqual(['raster', 'vector']);
		expect(vectorBody(fits.layers[1])).toContain('<text x="150" y="28" ');
		expect(vectorBody(fits.layers[1])).toContain('text-anchor="end"');
		expect(fits.lost).toEqual(['textApproximated']);
		expect(wrapped.layers.map((layer) => [layer.kind, layer.hidden === true])).toEqual([
			['raster', false],
		]);
		expect(wrapped.lost).toEqual(['textRasterized']);
	});

	it('keeps warped text, text on a path and vertical text as their pixels, and says so', () => {
		const drawing = drawingOf([
			textLayer({
				text: 'Arc',
				transform: [1, 0, 0, 1, 0, 20],
				style: STYLE,
				warp: { style: 'arc', value: 50 },
			}),
			textLayer({
				text: 'Down',
				transform: [1, 0, 0, 1, 0, 20],
				style: STYLE,
				orientation: 'vertical',
			}),
		]);

		expect(drawing.layers.map((layer) => [layer.kind, layer.hidden === true])).toEqual([
			['raster', false],
			['raster', false],
		]);
		expect(drawing.lost).toEqual(['textRasterized']);
	});

	it('takes an adjustment clipped to a text with styles as near, its hidden pixels left under it', () => {
		const shadow = {
			effects: {
				dropShadow: [
					{
						enabled: true,
						color: { r: 0, g: 0, b: 0 },
						opacity: 0.5,
						distance: { units: 'Pixels' as const, value: 1 },
						size: { units: 'Pixels' as const, value: 1 },
					},
				],
			},
		};
		const negative: Layer = {
			name: 'Negative',
			adjustment: { type: 'invert' },
			clipping: true,
		};
		const exact = drawingOf([
			textLayer(
				{ text: 'Sea', transform: [1, 0, 0, 1, 0, 20], style: STYLE },
				undefined,
				shadow
			),
			negative,
		]);
		const near = drawingOf([
			textLayer(
				{ text: 'Sea', transform: [1, 0, 0, 1, 0, 20], style: { ...STYLE, fontCaps: 2 } },
				undefined,
				shadow
			),
			negative,
		]);

		const shape = (layers: readonly ImportedLayer[]): readonly unknown[] =>
			layers.map((layer) =>
				layer.kind === 'group'
					? [layer.name, shape(layer.children)]
					: [layer.kind, layer.hidden === true]
			);
		expect(shape(exact.layers)).toEqual([['Negative', [['vector', false]]]]);
		expect(exact.lost).toEqual(['adjustmentsNear']);
		expect(shape(near.layers)).toEqual([
			['raster', true],
			['Negative', [['vector', false]]],
		]);
		expect(near.lost).toEqual(['textApproximated', 'adjustmentsNear']);
	});

	it('keeps a text of more lines than any set by hand as its pixels', () => {
		const drawing = drawingOf([
			textLayer({
				text: Array.from({ length: 2001 }, () => 'x').join('\n'),
				transform: [1, 0, 0, 1, 0, 20],
				style: STYLE,
			}),
		]);

		expect(drawing.layers.map((layer) => layer.kind)).toEqual(['raster']);
		expect(drawing.lost).toEqual(['textRasterized']);
	});

	it('is the same bytes given its id twice', () => {
		const text = drawingText(
			drawingOf([
				textLayer({
					text: 'Twice <&>\nover',
					transform: [1, 0, 0, 1, 0, 20],
					style: STYLE,
				}),
			]),
			'Poster'
		);

		const once = withDrawingId(text, 'abc');
		expect(withDrawingId(once, 'abc')).toBe(once);
	});
});

/** The text's markup from text data built by hand, as a file may hold it whatever its types. */
const readOf = (
	data: Record<string, unknown>,
	ink?: Readonly<{ x: number; y: number; width: number; height: number }>
) =>
	textBodyOf({ transform: [1, 0, 0, 1, 10, 30], ...data } as unknown as LayerTextData, ink, {
		recolour: (colour) => colour,
		opacity: undefined,
	});

const bodyOf = (
	data: Record<string, unknown>,
	ink?: Readonly<{ x: number; y: number; width: number; height: number }>
) => {
	const read = readOf(data, ink);
	if (read === 'unread') throw new Error('reading the text threw');
	return read;
};

/** The editor's lines of a body, opened as the editor opens a drawing. */
const linesOfBody = (body: string): readonly string[] => {
	const document = openDocument(
		drawingText({ size: { width: 200, height: 100 }, layers: [{ kind: 'vector', body }] })
	);
	const text = document?.root.querySelector('text');
	if (text === null || text === undefined) throw new Error('no text');
	return linesIn(text);
};

describe('a Photoshop text the editor’s text cannot draw as it was', () => {
	it('keeps a stroked text, and one with its fill off, as its pixels', () => {
		expect(
			bodyOf({
				text: 'Outline',
				style: {
					...STYLE,
					fillFlag: false,
					strokeFlag: true,
					strokeColor: { r: 255, g: 0, b: 0 },
				},
			})
		).toBe(undefined);
		expect(bodyOf({ text: 'Unfilled', style: { ...STYLE, fillFlag: false } })).toBe(undefined);
		expect(bodyOf({ text: 'Stroked', style: { ...STYLE, strokeFlag: true } })).toBe(undefined);
	});

	it('puts a decoration on the runs that have it, never on the text, so it does not spread', () => {
		const body = bodyOf({
			text: 'Sale now',
			style: STYLE,
			styleRuns: [
				{ length: 4, style: { underline: true } },
				{ length: 4, style: {} },
			],
		});
		const all = bodyOf({ text: 'All', style: { ...STYLE, strikethrough: true } });

		expect(body?.body).toBe(
			'<text x="10" y="30" font-family="\'Arial\', sans-serif" font-size="20" fill="#c81e0a" xml:space="preserve"><tspan text-decoration="underline">Sale</tspan> now</text>'
		);
		expect(linesOfBody(body?.body ?? '')).toEqual(['Sale now']);
		expect(all?.body).toContain(
			'xml:space="preserve"><tspan text-decoration="line-through">All</tspan></text>'
		);
		expect(all?.body.match(/text-decoration/g)).toHaveLength(1);
	});

	it('keeps a text in a box as its pixels where its lines pass the box’s bottom, or its pixels are much shorter than its lines', () => {
		const lines = 'a\nb\nc\nd\ne\nf\ng\nh';
		const box = { shapeType: 'box', boxBounds: [0, 0, 200, 30] };

		expect(bodyOf({ text: lines, style: STYLE, ...box })).toBe(undefined);
		expect(
			bodyOf(
				{ text: lines, style: STYLE, shapeType: 'box', boxBounds: [0, 0, 200, 400] },
				{ x: 10, y: 30, width: 20, height: 25 }
			)
		).toBe(undefined);
		expect(
			bodyOf(
				{ text: lines, style: STYLE, shapeType: 'box', boxBounds: [0, 0, 200, 400] },
				{ x: 10, y: 30, width: 20, height: 190 }
			)?.near
		).toBe(true);
	});

	it('keeps a text in a box aligned to its middle or bottom as its pixels', () => {
		const box = { shapeType: 'box', boxBounds: [0, 0, 200, 100] };

		expect(bodyOf({ text: 'Mid', style: STYLE, ...box, verticalAlignment: 1 })).toBe(undefined);
		expect(bodyOf({ text: 'Low', style: STYLE, ...box, verticalAlignment: 2 })).toBe(undefined);
		expect(bodyOf({ text: 'Odd', style: STYLE, ...box, verticalAlignment: 'top' })).toBe(
			undefined
		);
		expect(bodyOf({ text: 'Old', style: STYLE, ...box })?.near).toBe(true);
		expect(bodyOf({ text: 'Top', style: STYLE, ...box, verticalAlignment: 0 })?.near).toBe(
			true
		);
	});

	it('takes the text’s size and baseline from a run on the baseline, not a superscript it starts with', () => {
		const body = bodyOf({
			text: 'x2\nnext',
			style: STYLE,
			styleRuns: [
				{ length: 1, style: { fontBaseline: 1 } },
				{ length: 6, style: {} },
			],
		});

		expect(body?.body).toBe(
			'<text x="10" y="30" font-family="\'Arial\', sans-serif" font-size="20" fill="#c81e0a" xml:space="preserve"><tspan font-size="11.66" baseline-shift="super">x</tspan>2<tspan x="10" dy="1.2em">next</tspan></text>'
		);
		expect(body?.near).toBe(true);
		expect(bodyOf({ text: 'x', style: { ...STYLE, fontBaseline: 1 } })).toBe(undefined);
	});

	it('keeps a character past the Basic Multilingual Plane whole where a run ends inside it', () => {
		const body = bodyOf({
			text: 'a\u{1F600}b',
			style: STYLE,
			styleRuns: [
				{ length: 2, style: {} },
				{ length: 2, style: { fillColor: { r: 255, g: 0, b: 0 } } },
			],
		});

		expect(body?.body).toContain('>a\u{1F600}<tspan fill="#ff0000">b</tspan></text>');
	});

	it('writes no number that is not finite, and keeps the pixels instead', () => {
		const cases: readonly Record<string, unknown>[] = [
			{
				text: 'One\n\nThree',
				style: STYLE,
				styleRuns: [
					{ length: 4, style: {} },
					{ length: 1, style: { fontSize: Number.NaN } },
					{ length: 5, style: {} },
				],
			},
			{ text: 'One\n\n\nFour', style: { ...STYLE, autoLeading: false, leading: 1e308 } },
			{
				text: 'Hi',
				style: { ...STYLE, fontSize: 1e200 },
				transform: [1e200, 0, 0, 1e200, 0, 0],
			},
			{ text: 'Hi', style: { ...STYLE, fillColor: { r: Number.NaN, g: 0, b: 0 } } },
			{
				text: '\nHi',
				style: STYLE,
				shapeType: 'box',
				boxBounds: [0, 0, 200, 100],
				styleRuns: [
					{ length: 1, style: { fontSize: Number.NaN } },
					{ length: 2, style: {} },
				],
			},
			{
				text: 'One\n\nThree',
				style: STYLE,
				styleRuns: [
					{ length: 4, style: {} },
					{ length: 1, style: { fontSize: -500 } },
					{ length: 5, style: {} },
				],
			},
			{
				text: 'Far',
				style: STYLE,
				transform: [1, 0, 0, 1, 1e308, 0],
				shapeType: 'box',
				boxBounds: [0, 0, 1e308, 100],
			},
		];

		cases.forEach((data) => {
			expect(bodyOf(data)).toBe(undefined);
		});
	});

	it('keeps the pixels for a number too large or too small to draw, though finite', () => {
		const cases: readonly Record<string, unknown>[] = [
			{ text: 'One\nTwo', style: { ...STYLE, autoLeading: false, leading: 1e300 } },
			{ text: 'One\nTwo', paragraphStyle: { autoLeading: 1e300 }, style: STYLE },
			{ text: 'Hi', style: STYLE, transform: [1e300, 0, 0.5, 1, 0, 0] },
			{ text: 'Hi', style: STYLE, transform: [1, 0, 0, 1e-300, 0, 0] },
			{ text: 'Hi', style: { ...STYLE, fontSize: 1e-300 } },
			{ text: 'Hi', style: { ...STYLE, fontSize: 0.0004 } },
			{ text: 'Hi', style: { ...STYLE, fontSize: 1e12 } },
			{ text: 'Hi', style: STYLE, transform: [1e-6, 0, 0, 1e-6, 10, 30] },
			{ text: 'Hi', style: STYLE, transform: [0.0003, 0, 0, 0.0004, 10, 30] },
			{ text: 'Hi', style: STYLE, transform: [0.0003, 0.0003, -0.0003, 0.0003, 10, 30] },
			{ text: 'A\nB', style: { ...STYLE, autoLeading: false, leading: 0.0001 } },
			{ text: 'Hi', style: { ...STYLE, tracking: 1e300 } },
			{ text: 'Hi', style: STYLE, transform: [1, 0, 0, 1, 1e12, 0] },
		];

		cases.forEach((data) => {
			expect(bodyOf(data)).toBe(undefined);
		});
		expect(bodyOf({ text: 'Hi', style: { ...STYLE, fontSize: 0.001 } })?.body).toContain(
			'font-size="0.001"'
		);
		expect(
			bodyOf({ text: 'One\nTwo', style: { ...STYLE, autoLeading: false, leading: 40 } })?.body
		).toContain('dy="2em"');
	});

	it('says a text it could not read, where reading it threw, apart from one it keeps as pixels', () => {
		const hostile = Object.defineProperty({ text: 'Hi', style: STYLE }, 'styleRuns', {
			get: () => {
				throw new Error('a hostile file');
			},
		}) as unknown as LayerTextData;

		expect(
			textBodyOf(hostile, undefined, { recolour: (colour) => colour, opacity: undefined })
		).toBe('unread');
		expect(readOf({ text: 'Hi', style: { ...STYLE, strokeFlag: true } })).toBe(undefined);
	});

	it('keeps a layer whose text has values of the wrong type as its pixels, and the file opens', () => {
		const cases: readonly Record<string, unknown>[] = [
			{ text: 'Hi', style: { ...STYLE, font: { name: 5 } } },
			{ text: 'Hi', style: STYLE, shapeType: 'box', boxBounds: 5 },
			{ text: 'Hi', style: { ...STYLE, fillColor: 7 } },
			{ text: 'Hi', style: STYLE, styleRuns: 'runs' },
			{ text: 'Hi', style: STYLE, transform: 3 },
			{ text: 5, style: STYLE },
			{ text: 'Hi', style: STYLE, paragraphStyle: { justification: 4 } },
		];

		expect(bodyOf({ text: 'Hi', style: { ...STYLE, font: { name: 5 } } })?.body).toContain(
			'font-family="sans-serif"'
		);
		cases.slice(1).forEach((data) => {
			const body = bodyOf(data);
			expect(body === undefined || !/NaN|Infinity|undefined/.test(body.body)).toBe(true);
		});
		expect(bodyOf({ text: 'Hi', style: STYLE, shapeType: 'box', boxBounds: 5 })).toBe(
			undefined
		);
		expect(bodyOf({ text: 'Hi', style: { ...STYLE, fillColor: 7 } })).toBe(undefined);
		expect(bodyOf({ text: 5, style: STYLE })).toBe(undefined);
		expect(
			bodyOf({ text: 'x', style: { ...STYLE, fontBaseline: 'constructor' } })?.body
		).not.toContain('baseline-shift');
		expect(
			bodyOf({ text: 'x', style: STYLE, paragraphStyle: { justification: 'constructor' } })
				?.body
		).not.toContain('text-anchor');
	});
});

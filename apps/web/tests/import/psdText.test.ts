import { withDrawingId } from '@skysa/draw-core';
import { type Layer, type LayerTextData, type Psd, writePsdUint8Array } from 'ag-psd';
import { describe, expect, it } from 'vitest';

import { openDocument } from '../../src/drawing/document/openDocument.js';
import { linesIn } from '../../src/drawing/tools/vector/textMarkup.js';
import { readPsdDrawing } from '../../src/import/formats/psdRead.js';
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

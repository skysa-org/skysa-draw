import { isDrawingText, readDrawingSize, readDrawingTitle } from '@skysa/draw-core';
import { describe, expect, it } from 'vitest';

import { drawingText } from '../../src/import/layers.js';

/**
 * The drawing an importer hands over, written as the app's own file
 * (`decisions/0003-layers.md`): each layer a `<g>` with its kind, numbered as
 * the app numbers layers, its look said SVG's way and its name and lock the
 * app's.
 */

const IMAGE = { href: 'data:image/png;base64,AAAA', x: 0, y: 0, width: 20, height: 10 };

describe('drawingText', () => {
	it('writes a drawing of the size and title given, which the app reads back', () => {
		const text = drawingText({ size: { width: 20, height: 10 }, layers: [] }, 'Harbor');

		expect(isDrawingText(text)).toBe(true);
		expect(readDrawingSize(text)).toEqual({ width: 20, height: 10 });
		expect(readDrawingTitle(text)).toBe('Harbor');
		// No layer given: one empty vector layer, as a new drawing has.
		expect(text).toContain('<g id="layer-1" draw:kind="vector"/>');
		// No id: `createDrawing` gives the drawing its own.
		expect(text).not.toContain('draw:id');
	});

	it('writes each layer bottom first, groups around their children, numbered depth first', () => {
		const text = drawingText({
			size: { width: 20, height: 10 },
			layers: [
				{ kind: 'raster', name: 'Background', image: IMAGE },
				{
					kind: 'group',
					name: 'Sky',
					children: [
						{ kind: 'raster', image: undefined },
						{ kind: 'vector', body: '<rect width="5" height="5"/>' },
					],
				},
				{ kind: 'raster', name: 'Top', image: IMAGE },
			],
		});

		const ids = [...text.matchAll(/<g id="(layer-\d+)" draw:kind="(\w+)"/g)].map(
			([, id, kind]) => `${id ?? ''} ${kind ?? ''}`
		);
		expect(ids).toEqual([
			'layer-1 raster',
			'layer-2 group',
			'layer-3 raster',
			'layer-4 vector',
			'layer-5 raster',
		]);
		expect(text).toContain(
			'<g id="layer-1" draw:kind="raster" draw:name="Background"><image href="data:image/png;base64,AAAA" x="0" y="0" width="20" height="10" preserveAspectRatio="none"/></g>'
		);
		expect(text).toContain('<g id="layer-3" draw:kind="raster"/>');
		expect(text).toContain(
			'<g id="layer-4" draw:kind="vector"><rect width="5" height="5"/></g>'
		);
		expect(text.indexOf('layer-4')).toBeLessThan(text.indexOf('</g>\n  <g id="layer-5"'));
	});

	it('says what SVG can say SVG’s way, and leaves out what is the default', () => {
		const text = drawingText({
			size: { width: 20, height: 10 },
			layers: [
				{
					kind: 'raster',
					image: IMAGE,
					hidden: true,
					opacity: 0.4567,
					blend: 'multiply',
					locked: true,
				},
				{ kind: 'raster', image: IMAGE, opacity: 1, blend: 'normal', hidden: false },
			],
		});

		expect(text).toContain(
			'<g id="layer-1" draw:kind="raster" draw:locked="true" display="none" opacity="0.457" style="mix-blend-mode:multiply">'
		);
		expect(text).toContain('<g id="layer-2" draw:kind="raster"><image');
	});

	it('escapes names and titles, and leaves out what XML has no place for', () => {
		const text = drawingText(
			{
				size: { width: 20, height: 10 },
				layers: [{ kind: 'raster', name: 'Fish & "chips" <1>\u0001', image: undefined }],
			},
			'A < B'
		);

		expect(text).toContain('draw:name="Fish &amp; &quot;chips&quot; &lt;1&gt;"');
		expect(text).toContain('<title>A &lt; B</title>');
		expect(isDrawingText(text)).toBe(true);
	});

	it('refuses a drawing of no size', () => {
		expect(() => drawingText({ size: { width: 0, height: 10 }, layers: [] })).toThrow(
			RangeError
		);
	});
});

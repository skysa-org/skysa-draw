import { isDrawingText, readDrawingSize, readDrawingTitle } from '@skysa/draw-core';
import { describe, expect, it } from 'vitest';

import { adjustmentsOf } from '../../src/drawing/document/adjustments.js';
import { clipStateOf } from '../../src/drawing/document/clip.js';
import { openDocument } from '../../src/drawing/document/openDocument.js';
import { EXPORT_MAX_SIDE } from '../../src/drawing/export/render.js';
import { drawingText, type ImportedLayer } from '../../src/import/layers.js';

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

	describe('with masks, clips and filters', () => {
		const MASK = { image: { ...IMAGE, x: 2, width: 10 }, outside: 0 };
		const PATH = { paths: [{ d: 'M0 0 L10 0 L5 8Z', rule: 'evenodd' as const }] };
		const FILTER = { body: '<feOffset dx="2" dy="2"/>', margin: 4 };
		const LAYERS: readonly ImportedLayer[] = [
			{ kind: 'raster', name: 'Base', image: IMAGE },
			{ kind: 'raster', name: 'Over', image: IMAGE, clipped: true, mask: MASK },
			{ kind: 'raster', name: 'Over that', image: IMAGE, clipped: true },
			{
				kind: 'group',
				name: 'Group',
				mask: { image: undefined, outside: 0.5 },
				clipPath: PATH,
				filter: FILTER,
				children: [{ kind: 'raster', image: IMAGE, clipPath: PATH, filter: FILTER }],
			},
		];
		const text = drawingText({ size: { width: 20, height: 10 }, layers: LAYERS });

		it('writes them in the root’s <defs>, each named after its layer', () => {
			expect(text).toContain(
				'<defs>\n    <mask id="clip-layer-2" style="mask-type:alpha"><use href="#layer-1"/></mask>'
			);
			expect(text).toContain(
				'<g id="layer-2" draw:kind="raster" draw:name="Over" mask="url(#clip-layer-2)"><image href="data:image/png;base64,AAAA" x="0" y="0" width="20" height="10" preserveAspectRatio="none" mask="url(#mask-layer-2)"/></g>'
			);
			// A run of clipped layers is clipped to the layer under the run, as in Photoshop.
			expect(text).toContain(
				'<mask id="clip-layer-3" style="mask-type:alpha"><use href="#layer-1"/></mask>'
			);
			expect(text).toContain(
				'<mask id="mask-layer-2" maskUnits="userSpaceOnUse" x="-1000000" y="-1000000" width="2000000" height="2000000"><image href="data:image/png;base64,AAAA" x="2" y="0" width="10" height="10" preserveAspectRatio="none"/></mask>'
			);
			expect(text).toContain(
				'<mask id="mask-layer-4" maskUnits="userSpaceOnUse" x="-1000000" y="-1000000" width="2000000" height="2000000"><rect x="-1000000" y="-1000000" width="2000000" height="2000000" fill="#808080"/></mask>'
			);
			expect(text).toContain(
				'<g id="layer-4" draw:kind="group" draw:name="Group" mask="url(#mask-layer-4)" clip-path="url(#vector-mask-layer-4)" filter="url(#style-layer-4)">'
			);
			expect(text).toContain(
				'<clipPath id="vector-mask-layer-4"><path d="M0 0 L10 0 L5 8Z" clip-rule="evenodd"/></clipPath>'
			);
			// The filter's region is the layer's box and its margin as a share of the
			// picture's width across and height down, so it follows the box as it grows;
			// its group's the reach of its layers' filters too.
			expect(text).toContain(
				'<filter id="style-layer-5" x="-0.2" y="-0.4" width="1.4" height="1.8" color-interpolation-filters="sRGB"><feOffset dx="2" dy="2"/></filter>'
			);
			expect(text).toContain(
				'<filter id="style-layer-4" x="-0.4" y="-0.8" width="1.8" height="2.6"'
			);
			expect(text).toContain(
				'<g id="layer-5" draw:kind="raster" filter="url(#style-layer-5)"><image href="data:image/png;base64,AAAA" x="0" y="0" width="20" height="10" preserveAspectRatio="none" clip-path="url(#vector-mask-layer-5)"/></g>'
			);
			expect(isDrawingText(text)).toBe(true);
		});

		it('opens in the editor as they were written, the clips as the editor’s own and the filters as another tool’s', () => {
			const document = openDocument(text);
			if (document === undefined) throw new Error('the drawing does not open');
			const { root } = document;

			expect(
				document.snapshot().layers.map((layer) => [layer.name, layer.clipped === true])
			).toEqual([
				['Base', false],
				['Over', true],
				['Over that', true],
				['Group', false],
				[undefined, false],
			]);
			const over = document.layer('layer-2');
			const group = document.layer('layer-4');
			if (over === undefined || group === undefined) throw new Error('a layer is missing');
			expect(clipStateOf(root, over)).toBe('clipped');
			expect(clipStateOf(root, group)).toBe('foreign');
			expect(adjustmentsOf(root, group)).toEqual({ own: false });
			// The sanitizer leaves every one of them, and every attribute they need, as it was.
			expect(root.querySelector('mask#mask-layer-2 image')?.getAttribute('href')).toBe(
				IMAGE.href
			);
			expect(root.querySelector('mask#mask-layer-4 rect')?.getAttribute('fill')).toBe(
				'#808080'
			);
			expect(root.querySelector('#vector-mask-layer-4 path')?.getAttribute('clip-rule')).toBe(
				'evenodd'
			);
			expect(root.querySelector('#style-layer-4')?.getAttribute('height')).toBe('2.6');
			expect(over.querySelector('image')?.getAttribute('mask')).toBe('url(#mask-layer-2)');
			expect(group.getAttribute('clip-path')).toBe('url(#vector-mask-layer-4)');
			expect(document.text()).toBe(text);
		});

		it('reads a mask over a region no canvas or picture reaches, wherever the canvas grows or a crop puts the view', () => {
			const far = { ...IMAGE, x: 800, width: 200, height: 200 };
			const written = drawingText({
				size: { width: 1000, height: 200 },
				layers: [{ kind: 'raster', image: far, mask: { image: far, outside: 1 } }],
			});
			const mask = openDocument(written)?.root.querySelector('mask#mask-layer-1');
			const region = ['x', 'y', 'width', 'height'].map((name) =>
				Number(mask?.getAttribute(name))
			);
			const [x = 0, y = 0, width = 0, height = 0] = region;
			const rect = ['x', 'y', 'width', 'height'].map((name) =>
				Number(mask?.querySelector('rect')?.getAttribute(name))
			);

			// Not percentages, which are of the viewport's size from the user space's origin:
			// a crop to `viewBox="800 0 200 200"` would leave them short of the layer.
			expect(mask?.getAttribute('maskUnits')).toBe('userSpaceOnUse');
			// Nor the canvas's box grown by its side: Canvas Size grows the canvas to
			// 4000 across, and the picture with the strokes painted there, past it.
			// A region past the widest picture the app exports, on every side, holds them.
			expect(x).toBeLessThanOrEqual(-EXPORT_MAX_SIDE);
			expect(y).toBeLessThanOrEqual(-EXPORT_MAX_SIDE);
			expect(x + width).toBeGreaterThanOrEqual(EXPORT_MAX_SIDE);
			expect(y + height).toBeGreaterThanOrEqual(EXPORT_MAX_SIDE);
			// What the mask's picture does not cover is the grey outside it, all of the region.
			expect(rect).toEqual(region);
		});

		const groupFilter = (children: readonly ImportedLayer[]) =>
			openDocument(
				drawingText({
					size: { width: 1000, height: 1000 },
					layers: [
						{
							kind: 'group',
							filter: { body: '<feOffset dx="50" dy="0"/>', margin: 52 },
							children,
						},
					],
				})
			)?.root.querySelector('filter#style-layer-1');

		it('gives a filter a region its styles reach past for any box its group can shrink to', () => {
			const big = { ...IMAGE, width: 1000, height: 1000 };
			const small = { ...IMAGE, x: 500, y: 500, width: 60, height: 60 };
			const filter = groupFilter([
				{ kind: 'raster', image: big },
				{ kind: 'raster', image: small },
			]);
			const across = -Number(filter?.getAttribute('x'));
			const down = -Number(filter?.getAttribute('y'));

			// Deleting the big layer leaves the group's box the small one's, 60 wide:
			// a share of the box imported, 1000 wide, would leave 6 units of the 52.
			expect(across * small.width).toBeGreaterThanOrEqual(52);
			expect(down * small.height).toBeGreaterThanOrEqual(52);
			expect(Number(filter?.getAttribute('width'))).toBeCloseTo(1 + 2 * across, 4);
		});

		it('holds a filter’s region to three times its box each way, whatever thin picture its group holds', () => {
			const card = { ...IMAGE, width: 1000, height: 800 };
			const rule = { ...IMAGE, x: 20, y: 400, width: 960, height: 1 };
			const dot = { ...IMAGE, x: 10, y: 10, width: 1, height: 1 };
			const divided = groupFilter([
				{ kind: 'raster', image: card },
				{ kind: 'raster', image: rule },
			]);
			const dotted = groupFilter([
				{ kind: 'raster', image: card },
				{ kind: 'raster', image: dot },
			]);

			// The rule is narrow only down: across the share is of the narrowest width.
			expect(divided?.getAttribute('x')).toBe('-0.0542');
			expect(divided?.getAttribute('y')).toBe('-1');
			expect(divided?.getAttribute('height')).toBe('3');
			// Never past the box's own size, where a 1-unit picture would make it 52.
			expect(dotted?.getAttribute('width')).toBe('3');
			expect(dotted?.getAttribute('height')).toBe('3');
		});

		it('gives a layer smaller than its styles’ reach a region its styles reach past as imported', () => {
			// A thin rule with a shadow reaching 52 past it: 100 across, 10 down.
			const filter = groupFilter([
				{ kind: 'raster', image: { ...IMAGE, width: 100, height: 10 } },
			]);

			expect(-Number(filter?.getAttribute('y')) * 10).toBeGreaterThanOrEqual(52);
			expect(-Number(filter?.getAttribute('x')) * 100).toBeGreaterThanOrEqual(52);
		});

		it('leaves a hidden layer out of the box its group’s filter reaches past, as a browser does', () => {
			const shadowed = (children: readonly ImportedLayer[]) =>
				openDocument(
					drawingText({
						size: { width: 100, height: 100 },
						layers: [
							{
								kind: 'group',
								filter: { body: '<feOffset dx="30" dy="0"/>', margin: 30 },
								children,
							},
						],
					})
				)?.root.querySelector('filter#style-layer-1');
			const shown = { kind: 'raster', image: { ...IMAGE, width: 10, height: 10 } } as const;
			const over = { ...IMAGE, x: 15, width: 10, height: 10 };

			// The group's box is the shown picture's, 10 across: the shadow's 30 is a share of 3.
			expect(
				shadowed([shown, { kind: 'raster', hidden: true, image: over }])?.getAttribute('x')
			).toBe('-3');
			// Inside a hidden group, too.
			expect(
				shadowed([
					shown,
					{ kind: 'group', hidden: true, children: [{ kind: 'raster', image: over }] },
				])?.getAttribute('x')
			).toBe('-3');
			// Where none is shown, the box is all of them, as it is drawn once one is.
			expect(
				shadowed([
					{ ...shown, hidden: true },
					{ kind: 'raster', hidden: true, image: over },
				])?.getAttribute('x')
			).toBe('-1.2');
		});

		it('gives a filter on a layer of no size SVG’s own region', () => {
			const written = drawingText({
				size: { width: 20, height: 10 },
				layers: [{ kind: 'raster', image: { ...IMAGE, width: 0 }, filter: FILTER }],
			});

			expect(written).toContain(
				'<filter id="style-layer-1" color-interpolation-filters="sRGB">'
			);
		});

		it('leaves out a clip with no layer under it, and a group’s mask where the group is clipped', () => {
			const written = drawingText({
				size: { width: 20, height: 10 },
				layers: [
					{ kind: 'raster', image: IMAGE, clipped: true },
					{ kind: 'raster', image: IMAGE },
					{ kind: 'group', clipped: true, mask: MASK, children: [] },
					{ kind: 'raster', image: undefined, mask: MASK },
				],
			});

			expect(written).not.toContain('clip-layer-1');
			expect(written).toContain(
				'<g id="layer-3" draw:kind="group" mask="url(#clip-layer-3)">'
			);
			expect(written).toContain('<use href="#layer-2"/>');
			expect(written).not.toContain('"mask-layer-');
		});
	});

	it('refuses a drawing of no size', () => {
		expect(() => drawingText({ size: { width: 0, height: 10 }, layers: [] })).toThrow(
			RangeError
		);
	});
});

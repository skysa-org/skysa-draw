import { withDrawingId } from '@skysa/draw-core';
import { type AdjustmentLayer, type Layer, writePsdUint8Array } from 'ag-psd';
import { describe, expect, it } from 'vitest';

import type { Adjustment } from '../../src/drawing/document/adjustmentKinds.js';
import { adjustmentsOf } from '../../src/drawing/document/adjustments.js';
import { openDocument } from '../../src/drawing/document/openDocument.js';
import { fadedBy, mapPsdAdjustment } from '../../src/import/formats/psdAdjustments.js';
import { readPsdDrawing } from '../../src/import/formats/psdRead.js';
import { drawingText, type ImportedDrawing, type ImportedLayer } from '../../src/import/layers.js';

/**
 * Photoshop's adjustment layers as the editor's own adjustments (§7,
 * "Import"; decisions/0006-import.md), each file written here by `ag-psd`
 * rather than kept as bytes in the repository.
 */

/** A layer of one colour at `left`, `top`. */
const pixelLayer = (
	name: string,
	left: number,
	top: number,
	width: number,
	height: number,
	rgba: readonly number[],
	more: Partial<Layer> = {}
): Layer => ({
	name,
	left,
	top,
	right: left + width,
	bottom: top + height,
	imageData: {
		width,
		height,
		data: Uint8ClampedArray.from(
			{ length: width * height * 4 },
			(_, index) => rgba[index % 4] ?? 0
		),
	},
	...more,
});

const adjustmentLayer = (
	name: string,
	adjustment: AdjustmentLayer,
	more: Partial<Layer> = {}
): Layer => ({ name, adjustment, ...more });

const drawingOf = (children: readonly Layer[]): ImportedDrawing =>
	readPsdDrawing(
		writePsdUint8Array(
			{ width: 4, height: 4, children: [...children] },
			{
				noBackground: true,
			}
		),
		'Harbor'
	);

/**
 * What the editor's adjustments do to a tone, 0 to 1, as SVG draws them
 * (`drawing/document/adjustmentKinds.ts`): the kinds that change the three
 * channels alike.
 */
const toneAfter = (list: readonly Adjustment[], tone: number): number =>
	list.reduce((value, adjustment) => {
		const amount = (adjustment.values.amount ?? 0) / 100;
		const clamp = (each: number) => Math.min(1, Math.max(0, each));
		switch (adjustment.kind) {
			case 'brightness':
				return clamp(value * (1 + amount));
			case 'contrast':
				return clamp(value * (1 + amount) + 0.5 - 0.5 * (1 + amount));
			case 'invert':
				return amount + value * (1 - 2 * amount);
			default:
				throw new Error(`no tone for ${adjustment.kind}`);
		}
	}, tone);

/** Photoshop's levels on the composite channel at a gamma of 1, a tone 0 to 255. */
const levels = (
	tone: number,
	inBlack: number,
	inWhite: number,
	outBlack: number,
	outWhite: number
) =>
	outBlack +
	(outWhite - outBlack) * Math.min(1, Math.max(0, (tone - inBlack) / (inWhite - inBlack)));

const TONES = [0, 10, 64, 128, 200, 250, 255];

const UNCHANGED = {
	shadowInput: 0,
	highlightInput: 255,
	shadowOutput: 0,
	highlightOutput: 255,
	midtoneInput: 1,
};

describe('a Photoshop adjustment as the editor’s', () => {
	it('is an invert, exactly', () => {
		expect(mapPsdAdjustment({ type: 'invert' })).toEqual({
			list: [{ kind: 'invert', values: { amount: 100 } }],
			near: false,
		});
	});

	it.each([
		[20, 235, 0, 255],
		[0, 200, 0, 255],
		[0, 255, 0, 200],
		[0, 255, 30, 255],
		[40, 255, 0, 255],
	])(
		'is levels from %i–%i to %i–%i as a brightness and a contrast, exactly',
		(inBlack, inWhite, outBlack, outWhite) => {
			const mapped = mapPsdAdjustment({
				type: 'levels',
				channels: [
					{
						shadowInput: inBlack,
						highlightInput: inWhite,
						shadowOutput: outBlack,
						highlightOutput: outWhite,
						midtoneInput: 1,
					},
				],
			});

			expect(mapped?.near).toBe(false);
			expect(
				mapped?.list.every((each) => ['brightness', 'contrast'].includes(each.kind))
			).toBe(true);
			TONES.forEach((tone) =>
				expect(toneAfter(mapped?.list ?? [], tone / 255) * 255).toBeCloseTo(
					levels(tone, inBlack, inWhite, outBlack, outWhite),
					6
				)
			);
		}
	);

	it('is levels that hold both ends inside, near, as SVG holds tones only at black and white', () => {
		const mapped = mapPsdAdjustment({
			type: 'levels',
			channels: [{ ...UNCHANGED, shadowInput: 20, shadowOutput: 30 }],
		});

		expect(mapped?.near).toBe(true);
	});

	it('is none for levels at a gamma, or of one channel', () => {
		expect(
			mapPsdAdjustment({ type: 'levels', channels: [{ ...UNCHANGED, midtoneInput: 1.5 }] })
		).toBe(undefined);
		expect(
			mapPsdAdjustment({
				type: 'levels',
				channels: [UNCHANGED, { ...UNCHANGED, highlightInput: 200 }],
			})
		).toBe(undefined);
	});

	it('is a straight curve as the levels it is, exactly, and none for a curve that bends or is drawn', () => {
		const straight = mapPsdAdjustment({
			type: 'curves',
			channels: [
				[
					{ input: 0, output: 255 },
					{ input: 128, output: 127 },
					{ input: 255, output: 0 },
				],
			],
		});

		expect(straight?.near).toBe(false);
		TONES.forEach((tone) =>
			expect(toneAfter(straight?.list ?? [], tone / 255) * 255).toBeCloseTo(255 - tone, 6)
		);
		expect(
			mapPsdAdjustment({
				type: 'curves',
				channels: [
					[
						{ input: 0, output: 0 },
						{ input: 128, output: 180 },
						{ input: 255, output: 255 },
					],
				],
			})
		).toBe(undefined);
		expect(
			mapPsdAdjustment({
				type: 'curves',
				values: [Array.from({ length: 256 }, (_, index) => 255 - index)],
			})
		).toBe(undefined);
	});

	it('is a hue/saturation’s hue and saturation, near, and its lightness toward black exactly', () => {
		expect(
			mapPsdAdjustment({
				type: 'hue/saturation',
				master: { hue: 30, saturation: -40, lightness: 0 },
			})
		).toEqual({
			list: [
				{ kind: 'hue', values: { angle: 30 } },
				{ kind: 'saturation', values: { amount: -40 } },
			],
			near: true,
		});
		expect(
			mapPsdAdjustment({
				type: 'hue/saturation',
				master: { hue: 0, saturation: 0, lightness: -30 },
			})
		).toEqual({ list: [{ kind: 'brightness', values: { amount: -30 } }], near: false });
		expect(
			mapPsdAdjustment({
				type: 'hue/saturation',
				master: { hue: 0, saturation: 0, lightness: 0 },
				colorize: true,
				colorization: { hue: 200, saturation: 25, lightness: 0 },
			})
		).toBe(undefined);
		expect(
			mapPsdAdjustment({
				type: 'hue/saturation',
				master: { hue: 0, saturation: 0, lightness: 0 },
				reds: { a: 315, b: 345, c: 15, d: 45, hue: 20, saturation: 0, lightness: 0 },
			})
		).toBe(undefined);
	});

	it('is a black & white as a grayscale, a brightness/contrast, an exposure and a vibrance’s saturation, each near', () => {
		expect(mapPsdAdjustment({ type: 'black & white' })).toEqual({
			list: [{ kind: 'grayscale', values: { amount: 100 } }],
			near: true,
		});
		expect(
			mapPsdAdjustment({ type: 'brightness/contrast', brightness: 51, contrast: 20 })
		).toEqual({
			list: [
				{ kind: 'brightness', values: { amount: 40 } },
				{ kind: 'contrast', values: { amount: 20 } },
			],
			near: true,
		});
		const exposure = mapPsdAdjustment({ type: 'exposure', exposure: 1, offset: 0, gamma: 1 });
		expect(exposure?.near).toBe(true);
		expect(exposure?.list.map((each) => each.kind)).toEqual(['brightness']);
		expect(mapPsdAdjustment({ type: 'vibrance', saturation: 25 })).toEqual({
			list: [{ kind: 'saturation', values: { amount: 25 } }],
			near: true,
		});
	});

	it.each<[string, AdjustmentLayer]>([
		['a tinted black & white', { type: 'black & white', useTint: true }],
		['an exposure with an offset', { type: 'exposure', exposure: 1, offset: 0.1, gamma: 1 }],
		['a vibrance', { type: 'vibrance', vibrance: 30 }],
		['a threshold', { type: 'threshold', level: 128 }],
		['a posterize', { type: 'posterize', levels: 4 }],
		[
			'a colour balance',
			{ type: 'color balance', midtones: { cyanRed: 20, magentaGreen: 0, yellowBlue: 0 } },
		],
		['a photo filter', { type: 'photo filter', density: 0.25 }],
		['a channel mixer', { type: 'channel mixer', monochrome: true }],
		['a gradient map', { type: 'gradient map', gradientType: 'solid' }],
		['a selective colour', { type: 'selective color', mode: 'relative' }],
	])('is none for %s', (_, adjustment) => {
		expect(mapPsdAdjustment(adjustment)).toBe(undefined);
	});

	it('fades by its opacity: exactly for one adjustment, near for more', () => {
		const invert = mapPsdAdjustment({ type: 'invert' });
		const turned = mapPsdAdjustment({
			type: 'hue/saturation',
			master: { hue: 0, saturation: 50, lightness: 0 },
		});
		if (invert === undefined || turned === undefined) throw new Error('not mapped');

		expect(fadedBy(invert, 0.5)).toEqual({
			list: [{ kind: 'invert', values: { amount: 50 } }],
			near: false,
		});
		expect(fadedBy(turned, 0.5).list).toEqual([{ kind: 'saturation', values: { amount: 25 } }]);
		const both = mapPsdAdjustment({
			type: 'levels',
			channels: [{ ...UNCHANGED, shadowInput: 20, highlightInput: 200 }],
		});
		if (both === undefined) throw new Error('not mapped');
		expect(both.near).toBe(false);
		expect(fadedBy(both, 0.5).near).toBe(true);
		expect(fadedBy(both, 1)).toBe(both);
	});

	it('fades one adjustment that raises near, as Photoshop mixes the tones it holds at white', () => {
		const raised = mapPsdAdjustment({
			type: 'levels',
			channels: [{ ...UNCHANGED, highlightInput: 200 }],
		});
		const lowered = mapPsdAdjustment({
			type: 'levels',
			channels: [{ ...UNCHANGED, highlightOutput: 200 }],
		});
		if (raised === undefined || lowered === undefined) throw new Error('not mapped');

		const faded = fadedBy(raised, 0.5);
		expect(raised.near).toBe(false);
		expect(faded.near).toBe(true);
		// At 0.9, Photoshop mixes 0.9 with white half and half; the lower slope is past white.
		expect(0.5 * 0.9 + 0.5 * Math.min(1, (0.9 * 255) / 200)).toBeCloseTo(0.95, 6);
		expect(toneAfter(faded.list, 0.9)).toBe(1);
		// What lowers never reaches white, so the lower slope is Photoshop's mix.
		const fadedLower = fadedBy(lowered, 0.5);
		expect(fadedLower.near).toBe(false);
		TONES.forEach((tone) =>
			expect(toneAfter(fadedLower.list, tone / 255) * 255).toBeCloseTo(
				0.5 * tone + 0.5 * levels(tone, 0, 255, 0, 200),
				6
			)
		);
		const grey = {
			list: [{ kind: 'grayscale' as const, values: { amount: 100 } }],
			near: false,
		};
		expect(fadedBy(grey, 0.5)).toEqual({
			list: [{ kind: 'grayscale', values: { amount: 50 } }],
			near: false,
		});
	});

	it('is exact for every levels it says it is, at every tone', () => {
		const steps = (from: number, to: number, by: number): readonly number[] =>
			Array.from(
				{ length: Math.floor((to - from) / by) + 1 },
				(_, index) => from + index * by
			);
		const outs = steps(0, 255, 51);
		const wrong = steps(0, 249, 17).flatMap((inBlack) =>
			steps(inBlack + 3, 255, 23).flatMap((inWhite) =>
				outs.flatMap((outBlack) =>
					outs.flatMap((outWhite) => {
						const mapped = mapPsdAdjustment({
							type: 'levels',
							channels: [
								{
									shadowInput: inBlack,
									highlightInput: inWhite,
									shadowOutput: outBlack,
									highlightOutput: outWhite,
									midtoneInput: 1,
								},
							],
						});
						if (mapped === undefined || mapped.near) return [];
						return steps(0, 255, 1)
							.filter(
								(tone) =>
									Math.abs(
										toneAfter(mapped.list, tone / 255) -
											levels(tone, inBlack, inWhite, outBlack, outWhite) / 255
									) > 0.003
							)
							.slice(0, 1)
							.map((tone) => [inBlack, inWhite, outBlack, outWhite, tone]);
					})
				)
			)
		);

		expect(wrong).toEqual([]);
	});
});

const INVERT: AdjustmentLayer = { type: 'invert' };

/** The layers' names and kinds, as a tree. */
const shapeOf = (layers: readonly ImportedLayer[]): readonly unknown[] =>
	layers.map((layer) =>
		layer.kind === 'group'
			? [layer.name, layer.clipped === true, shapeOf(layer.children)]
			: [layer.name, layer.clipped === true]
	);

describe('a Photoshop file’s adjustment layers', () => {
	it('puts an adjustment over several layers in a group of its name that takes it, which the editor reads as its own', () => {
		const drawing = drawingOf([
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			pixelLayer('Boat', 1, 1, 2, 2, [255, 0, 0, 255]),
			adjustmentLayer('Negative', INVERT),
			pixelLayer('Sun', 0, 0, 1, 1, [255, 255, 0, 255]),
		]);

		expect(shapeOf(drawing.layers)).toEqual([
			[
				'Negative',
				false,
				[
					['Sea', false],
					['Boat', false],
				],
			],
			['Sun', false],
		]);
		expect(drawing.layers[0]?.adjustments).toEqual([
			{ kind: 'invert', values: { amount: 100 } },
		]);
		expect(drawing.lost).toBe(undefined);
		const text = drawingText(drawing, 'Harbor');
		expect(text).toContain(
			'<filter id="adjust-layer-1" color-interpolation-filters="sRGB" x="0%" y="0%" width="100%" height="100%"><feComponentTransfer draw:adjust="invert" draw:amount="100"><feFuncR type="table" tableValues="1 0"/><feFuncG type="table" tableValues="1 0"/><feFuncB type="table" tableValues="1 0"/></feComponentTransfer></filter>'
		);
		expect(text).toContain(
			'<g id="layer-1" draw:kind="group" draw:name="Negative" filter="url(#adjust-layer-1)">'
		);
		const document = openDocument(text);
		const group = document?.layer('layer-1');
		if (document === undefined || group === undefined) throw new Error('it does not open');
		expect(adjustmentsOf(document.root, group)).toEqual({
			own: true,
			filterId: 'adjust-layer-1',
			list: [{ kind: 'invert', values: { amount: 100 } }],
		});
		// The editor's view of it is the file, and the file given its id twice is the same bytes.
		expect(document.text()).toBe(text);
		const once = withDrawingId(text, 'harbor-id');
		expect(withDrawingId(once, 'harbor-id')).toBe(once);
	});

	it('gives one layer under an adjustment the adjustment as its own, and stacks a second on it', () => {
		const drawing = drawingOf([
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			adjustmentLayer('Negative', INVERT),
			adjustmentLayer('Grey', { type: 'black & white' }),
		]);

		expect(shapeOf(drawing.layers)).toEqual([['Sea', false]]);
		expect(drawing.layers[0]?.adjustments?.map((each) => each.kind)).toEqual([
			'invert',
			'grayscale',
		]);
		expect(drawing.lost).toEqual(['adjustmentsNear']);
	});

	it('changes nothing for an adjustment over nothing', () => {
		const drawing = drawingOf([
			adjustmentLayer('Negative', INVERT),
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
		]);

		expect(drawing.layers).toEqual([expect.objectContaining({ name: 'Sea' })]);
		expect(drawing.layers[0]?.adjustments).toBe(undefined);
		expect(drawing.lost).toBe(undefined);
	});

	it('gives a clipped adjustment to the layer it is clipped to, and the layers clipped above it stay clipped to that layer', () => {
		const drawing = drawingOf([
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			pixelLayer('Island', 1, 1, 2, 2, [0, 255, 0, 255]),
			adjustmentLayer('Negative', INVERT, { clipping: true }),
			pixelLayer('Tree', 1, 0, 1, 4, [0, 90, 0, 255], { clipping: true }),
		]);

		expect(shapeOf(drawing.layers)).toEqual([
			['Sea', false],
			['Island', false],
			['Tree', true],
		]);
		expect(drawing.layers[1]?.adjustments).toEqual([
			{ kind: 'invert', values: { amount: 100 } },
		]);
		expect(drawing.layers[0]?.adjustments).toBe(undefined);
		const text = drawingText(drawing, 'Harbor');
		expect(text).toContain(
			'<mask id="clip-layer-3" style="mask-type:alpha"><use href="#layer-2"/></mask>'
		);
		expect(
			openDocument(text)
				?.snapshot()
				.layers.map((layer) => layer.clipped === true)
		).toEqual([false, false, true]);
	});

	it('puts a clipped adjustment over a run of clipped layers in a group with the run and the layer under it, which takes its opacity and blend, and the layers above are clipped to the group', () => {
		const drawing = drawingOf([
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			pixelLayer('Island', 1, 1, 2, 2, [0, 255, 0, 255], {
				opacity: 0.5,
				blendMode: 'multiply',
			}),
			pixelLayer('Sand', 0, 1, 4, 1, [255, 255, 0, 255], { clipping: true }),
			adjustmentLayer('Negative', INVERT, { clipping: true }),
			pixelLayer('Tree', 1, 0, 1, 4, [0, 90, 0, 255], { clipping: true }),
		]);

		expect(shapeOf(drawing.layers)).toEqual([
			['Sea', false],
			[
				'Negative',
				false,
				[
					['Island', false],
					['Sand', true],
				],
			],
			['Tree', true],
		]);
		const group = drawing.layers[1];
		expect(group).toMatchObject({ opacity: 128 / 255, blend: 'multiply' });
		expect(group?.kind === 'group' && group.children[0]).toMatchObject({
			opacity: 1,
			blend: 'normal',
		});
		const text = drawingText(drawing, 'Harbor');
		// The group is layer-2, Island layer-3 and Sand layer-4 inside it, Tree layer-5.
		expect(text).toContain(
			'<mask id="clip-layer-4" style="mask-type:alpha"><use href="#layer-3"/></mask>'
		);
		expect(text).toContain(
			'<mask id="clip-layer-5" style="mask-type:alpha"><use href="#layer-2"/></mask>'
		);
		expect(text).toContain(
			'<g id="layer-2" draw:kind="group" draw:name="Negative" opacity="0.502" style="mix-blend-mode:multiply" filter="url(#adjust-layer-2)">'
		);
		expect(drawing.lost).toBe(undefined);
	});

	it('puts a clipped adjustment over a layer with styles in a group with it, as a layer has one filter', () => {
		const drawing = drawingOf([
			pixelLayer('Island', 1, 1, 2, 2, [0, 255, 0, 255], {
				effects: {
					dropShadow: [
						{
							enabled: true,
							color: { r: 0, g: 0, b: 0 },
							opacity: 0.5,
							distance: { units: 'Pixels', value: 1 },
							size: { units: 'Pixels', value: 1 },
						},
					],
				},
			}),
			adjustmentLayer('Negative', INVERT, { clipping: true }),
		]);

		expect(shapeOf(drawing.layers)).toEqual([['Negative', false, [['Island', false]]]]);
		const text = drawingText(drawing, 'Harbor');
		expect(text).toContain('filter="url(#adjust-layer-1)"');
		expect(text).toContain('filter="url(#style-layer-2)"');
		// The adjustment is drawn over the shadow too, where Photoshop leaves it: near.
		expect(drawing.lost).toEqual(['adjustmentsNear']);
	});

	it('draws a group’s adjustments as far past its box as its layers’ styles reach, and a layer’s own over its box', () => {
		const shadow = {
			effects: {
				dropShadow: [
					{
						enabled: true,
						color: { r: 0, g: 0, b: 0 },
						opacity: 1,
						distance: { units: 'Pixels' as const, value: 2 },
						size: { units: 'Pixels' as const, value: 0 },
					},
				],
			},
		};
		const grouped = drawingText(
			drawingOf([
				pixelLayer('Island', 2, 2, 2, 2, [0, 255, 0, 255], shadow),
				adjustmentLayer('Negative', INVERT, { clipping: true }),
			]),
			'Harbor'
		);
		const alone = drawingText(
			drawingOf([
				pixelLayer('Island', 2, 2, 2, 2, [0, 255, 0, 255]),
				adjustmentLayer('Negative', INVERT, { clipping: true }),
			]),
			'Harbor'
		);

		const region =
			/<filter id="adjust-layer-1" color-interpolation-filters="sRGB" x="-([\d.]+)" y="-([\d.]+)" width="([\d.]+)" height="([\d.]+)">/u.exec(
				grouped
			);
		// The shadow is 2 past a box 2 wide: the region reaches past it by at least as much.
		expect(Number(region?.[1])).toBeGreaterThanOrEqual(1);
		expect(Number(region?.[2])).toBeGreaterThanOrEqual(1);
		expect(Number(region?.[3])).toBeGreaterThanOrEqual(3);
		const document = openDocument(grouped);
		const group = document?.layer('layer-1');
		if (document === undefined || group === undefined) throw new Error('it does not open');
		expect(adjustmentsOf(document.root, group)).toMatchObject({ own: true });
		expect(alone).toContain(
			'<filter id="adjust-layer-1" color-interpolation-filters="sRGB" x="0%" y="0%" width="100%" height="100%">'
		);
	});

	it('fades an adjustment by its opacity, and says one in a blend of its own is near', () => {
		const faded = drawingOf([
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			adjustmentLayer('Negative', INVERT, { opacity: 0.5 }),
		]);
		const blended = drawingOf([
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			adjustmentLayer('Negative', INVERT, { blendMode: 'luminosity' }),
		]);

		expect(faded.layers[0]?.adjustments).toEqual([
			{ kind: 'invert', values: { amount: (128 / 255) * 100 } },
		]);
		expect(faded.lost).toBe(undefined);
		expect(blended.layers[0]?.adjustments).toEqual([
			{ kind: 'invert', values: { amount: 100 } },
		]);
		expect(blended.lost).toEqual(['adjustmentsNear']);
	});

	it('leaves out, as before, and says so, an adjustment the editor has none for, a hidden one and one masked', () => {
		const sea = pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]);
		const boat = pixelLayer('Boat', 1, 1, 2, 2, [255, 0, 0, 255]);
		const cases: readonly Layer[] = [
			adjustmentLayer('Two tones', { type: 'threshold', level: 128 }),
			adjustmentLayer('Negative', INVERT, { hidden: true }),
			adjustmentLayer('Negative', INVERT, {
				mask: {
					left: 0,
					top: 0,
					right: 2,
					bottom: 4,
					defaultColor: 0,
					imageData: {
						width: 2,
						height: 4,
						data: new Uint8ClampedArray(2 * 4 * 4).fill(255),
					},
				},
			}),
		];

		cases.forEach((adjustment) => {
			const drawing = drawingOf([sea, boat, adjustment]);
			expect(shapeOf(drawing.layers)).toEqual([
				['Sea', false],
				['Boat', false],
			]);
			expect(drawing.layers.map((layer) => layer.adjustments)).toEqual([
				undefined,
				undefined,
			]);
			expect(drawing.lost).toEqual(['adjustmentsDropped']);
		});
	});

	it('reads the white mask Photoshop gives an adjustment layer as none', () => {
		const drawing = drawingOf([
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			adjustmentLayer('Negative', INVERT, {
				mask: {
					left: 0,
					top: 0,
					right: 4,
					bottom: 4,
					defaultColor: 255,
					imageData: {
						width: 4,
						height: 4,
						data: new Uint8ClampedArray(4 * 4 * 4).fill(255),
					},
				},
			}),
		]);

		expect(drawing.layers[0]?.adjustments).toEqual([
			{ kind: 'invert', values: { amount: 100 } },
		]);
		expect(drawing.lost).toBe(undefined);
	});

	it('says an adjustment not clipped in a group that passes its layers through is near, as Photoshop applies it under the group too', () => {
		const inGroup = (blendMode: Layer['blendMode']) =>
			drawingOf([
				pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
				{
					name: 'Harbour',
					blendMode,
					children: [
						pixelLayer('Boat', 1, 1, 2, 2, [255, 0, 0, 255]),
						adjustmentLayer('Negative', INVERT),
					],
				},
			]);

		const through = inGroup('pass through');
		const isolated = inGroup('normal');

		expect(shapeOf(through.layers)).toEqual([
			['Sea', false],
			['Harbour', false, [['Boat', false]]],
		]);
		expect(through.lost).toEqual(['adjustmentsNear']);
		expect(isolated.lost).toBe(undefined);
	});

	it('leaves a layer clipped to an adjustment drawn whole unclipped, as Photoshop draws it, and says nothing is lost', () => {
		const drawing = drawingOf([
			pixelLayer('Sea', 0, 0, 4, 4, [0, 0, 255, 255]),
			adjustmentLayer('Negative', INVERT),
			pixelLayer('Boat', 0, 0, 2, 2, [255, 0, 0, 255], { clipping: true }),
		]);

		expect(shapeOf(drawing.layers)).toEqual([
			['Sea', false],
			['Boat', false],
		]);
		expect(drawing.lost).toBe(undefined);
	});
});

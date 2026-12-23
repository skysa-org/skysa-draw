import { SVG_NAMESPACE } from '@skysa/draw-core';
import { act, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { placeLayers } from '../../src/drawing/document/arrange.js';
import { clipToBelow } from '../../src/drawing/document/clip.js';
import { setLayerHidden } from '../../src/drawing/document/commands.js';
import type { EditorDocument } from '../../src/drawing/document/model.js';
import { openDocument } from '../../src/drawing/document/openDocument.js';
import type { LayerSelection } from '../../src/drawing/layerSelection.js';
import { autoSelect } from '../../src/drawing/tools/common/autoSelect.js';
import { toolById } from '../../src/drawing/tools/index.js';
import { cachedSurface, surfaceFor } from '../../src/drawing/tools/raster/surface.js';
import {
	DEFAULT_TOOL_OPTIONS,
	type PointerSample,
	type Region,
	type Tool,
	type ToolContext,
	type ToolId,
	type ToolOptions,
} from '../../src/drawing/tools/types.js';
import { attributeBox, type Measure } from '../../src/drawing/tools/vector/measure.js';
import { Viewport } from '../../src/drawing/Viewport.js';
import { createToolContext } from '../../src/drawing/viewport/context.js';
import { observable } from '../../src/drawing/viewport/observable.js';
import {
	createViewportSelection,
	type ViewportSelection,
} from '../../src/drawing/viewport/selectionState.js';
import { IDENTITY_VIEW } from '../../src/drawing/viewport/transform.js';
import { t } from '../../src/i18n/t.js';
import { drawingText as importedText, type ImportedLayer } from '../../src/import/layers.js';
import {
	fakeOf,
	installFakeCanvas,
	leaveUndecoded,
	pictureAt,
	registerPicture,
	uninstallFakeCanvas,
} from './fakeCanvas.js';
import { noop, openDrawing } from './support/tools.js';

type Rgba = readonly [number, number, number, number];

const RED: Rgba = [255, 0, 0, 255];
const CLEAR: Rgba = [0, 0, 0, 0];

const leftHalf = (): string => registerPicture(100, 100, (x) => (x < 50 ? RED : CLEAR));

const atAlpha = (alpha: number): string => registerPicture(100, 100, () => [0, 0, 0, alpha]);

const image = (href: string, width = 100, height = 100): string =>
	`<image href="${href}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none"/>`;

const open = (layers: string): EditorDocument => openDrawing(layers, { width: 100, height: 100 });

const pressAt = (x: number, y: number, init: Partial<PointerSample> = {}): PointerSample => ({
	x,
	y,
	pressure: 0.5,
	tiltX: 0,
	tiltY: 0,
	pointerType: 'mouse',
	time: 0,
	shiftKey: false,
	altKey: false,
	primaryKey: false,
	...init,
});

const ON: ToolOptions = { ...DEFAULT_TOOL_OPTIONS, autoSelect: true };

type ContextSetup = Readonly<{
	active?: string;
	chosen?: readonly string[];
	options?: ToolOptions;
	scale?: number;
	selected?: readonly Element[];
}>;

const contextFor = (editor: EditorDocument, setup: ContextSetup = {}): ToolContext =>
	createToolContext({
		document: editor,
		layer: editor.snapshot().layers.find((layer) => layer.id === (setup.active ?? 'layer-1')),
		...(setup.chosen === undefined ? {} : { layers: setup.chosen }),
		options: setup.options ?? ON,
		overlay: document.createElementNS(SVG_NAMESPACE, 'svg'),
		canvas: document.createElement('canvas'),
		pixelRatio: () => 1,
		view: observable({ ...IDENTITY_VIEW, scale: setup.scale ?? 1 }),
		selection: observable(setup.selected ?? []),
		region: observable<Region | undefined>(undefined),
		host: document.createElement('div'),
		fit: noop,
		actualSize: noop,
		setColor: noop,
		notify: noop,
	});

const pick = autoSelect(attributeBox);

const pickedAt = (
	editor: EditorDocument,
	x: number,
	y: number,
	setup: ContextSetup = {},
	init: Partial<PointerSample> = {}
): string | undefined => pick(contextFor(editor, setup), pressAt(x, y, init))?.id;

const getContext = () => vi.spyOn(HTMLCanvasElement.prototype, 'getContext');

const canvasesSince = (from: number): readonly string[] =>
	getContext()
		.mock.contexts.slice(from)
		.map((canvas) => {
			const { width, height } = canvas as HTMLCanvasElement;
			return `${width}x${height}`;
		});

const contextsAsked = (): number => getContext().mock.contexts.length;

beforeEach(() => {
	installFakeCanvas();
});

afterEach(() => {
	uninstallFakeCanvas();
});

describe('Auto-Select’s pick', () => {
	const twoRects = () =>
		open(
			[
				'<g id="layer-1" draw:kind="vector"><rect x="0" y="0" width="50" height="50"/></g>',
				'<g id="layer-2" draw:kind="vector"><rect x="40" y="40" width="20" height="20"/></g>',
			].join('\n')
		);

	it('is off by default, picks with it on, and Ctrl or ⌘ does the other for the press', () => {
		const editor = twoRects();
		const off = { options: DEFAULT_TOOL_OPTIONS };
		expect(DEFAULT_TOOL_OPTIONS.autoSelect).toBe(false);
		expect(pickedAt(editor, 45, 45, off)).toBeUndefined();
		expect(pickedAt(editor, 45, 45, off, { primaryKey: true })).toBe('layer-2');
		expect(pickedAt(editor, 45, 45)).toBe('layer-2');
		expect(pickedAt(editor, 45, 45, {}, { primaryKey: true })).toBeUndefined();
	});

	it('walks the paint order from the top down to the first layer with something under the press', () => {
		const editor = twoRects();
		expect(pickedAt(editor, 45, 45)).toBe('layer-2');
		expect(pickedAt(editor, 10, 10)).toBe('layer-1');
		expect(pickedAt(editor, 55, 55, { active: 'layer-2' })).toBe('layer-2');
	});

	it('picks none over nothing, which keeps the active layer', () => {
		expect(pickedAt(twoRects(), 90, 90)).toBeUndefined();
	});

	it('hits a vector layer’s element as the select tool does, its box grown by 4 CSS px', () => {
		const editor = twoRects();
		expect(pickedAt(editor, 63, 50)).toBe('layer-2');
		expect(pickedAt(editor, 65, 50)).toBeUndefined();
		expect(pickedAt(editor, 63, 50, { scale: 2 })).toBeUndefined();
		expect(pickedAt(editor, 61.5, 50, { scale: 2 })).toBe('layer-2');
	});

	it('reads a raster layer by its pixel under the press, seeing through one no more than half opaque', () => {
		const layers = (picture: string) =>
			open(
				[
					'<g id="layer-1" draw:kind="vector"><rect x="0" y="0" width="100" height="100"/></g>',
					`<g id="layer-2" draw:kind="raster">${image(picture)}</g>`,
				].join('\n')
			);
		const halves = layers(leftHalf());
		expect(pickedAt(halves, 20, 20)).toBe('layer-2');
		expect(pickedAt(halves, 70, 20)).toBe('layer-1');
		expect(pickedAt(layers(atAlpha(128)), 20, 20)).toBe('layer-2');
		expect(pickedAt(layers(atAlpha(127)), 20, 20)).toBe('layer-1');
	});

	it('reads one pixel of the picture, and makes no surface of the layer', () => {
		const editor = open(`<g id="layer-1" draw:kind="raster">${image(leftHalf())}</g>`);
		const from = contextsAsked();
		expect(pickedAt(editor, 20, 20)).toBe('layer-1');
		expect(pickedAt(editor, 70, 20)).toBeUndefined();
		expect(canvasesSince(from)).toEqual(['1x1', '1x1']);
		expect(cachedSurface(editor, 'layer-1')).toBeUndefined();
	});

	it('reads the layer’s surface where one is decoded, with what it holds that the file does not yet', async () => {
		const editor = open(`<g id="layer-1" draw:kind="raster">${image(leftHalf())}</g>`);
		const surface = surfaceFor(contextFor(editor));
		if (surface === undefined) throw new Error('a raster layer has a surface');
		await surface.ready;
		fakeOf(surface.canvas)
			.pixels()
			.set(RED, (20 * 100 + 70) * 4);
		const from = contextsAsked();
		expect(pickedAt(editor, 70, 20)).toBe('layer-1');
		expect(pickedAt(editor, 70, 21)).toBeUndefined();
		expect(canvasesSince(from).filter((size) => size === '1x1')).toEqual([]);
	});

	it('finds a raster layer by its picture’s box where its pixels cannot be read', () => {
		const editor = open(
			[
				'<g id="layer-1" draw:kind="vector"><rect x="0" y="0" width="100" height="100"/></g>',
				`<g id="layer-2" draw:kind="raster">${image(
					registerPicture(50, 50, () => CLEAR),
					50,
					50
				)}</g>`,
			].join('\n')
		);
		getContext().mockImplementation(() => null);
		expect(pickedAt(editor, 20, 20)).toBe('layer-2');
		expect(pickedAt(editor, 70, 20)).toBe('layer-1');
	});

	it('counts the layer’s opacity and its groups’, so a faint layer is seen through', () => {
		const layers = (layerOpacity: number, groupOpacity: number) =>
			open(
				[
					'<g id="layer-1" draw:kind="vector"><rect x="0" y="0" width="100" height="100"/></g>',
					`<g id="layer-2" draw:kind="group" opacity="${groupOpacity}">`,
					`<g id="layer-3" draw:kind="raster" opacity="${layerOpacity}">${image(atAlpha(255))}</g>`,
					'</g>',
				].join('\n')
			);
		expect(pickedAt(layers(0.6, 1), 20, 20)).toBe('layer-3');
		expect(pickedAt(layers(0.5, 1), 20, 20)).toBe('layer-1');
		expect(pickedAt(layers(0.6, 0.9), 20, 20)).toBe('layer-3');
		expect(pickedAt(layers(0.6, 0.8), 20, 20)).toBe('layer-1');
	});

	it('picks the layer inside a group, never the group, and passes over hidden layers and hidden groups', () => {
		const layers = (group: string, inner: string) =>
			open(
				[
					'<g id="layer-1" draw:kind="vector"><rect x="0" y="0" width="100" height="100"/></g>',
					`<g id="layer-2" draw:kind="group"${group}>`,
					`<g id="layer-3" draw:kind="vector"${inner}><rect x="10" y="10" width="20" height="20"/></g>`,
					'</g>',
				].join('\n')
			);
		expect(pickedAt(layers('', ''), 20, 20)).toBe('layer-3');
		expect(pickedAt(layers('', ''), 20, 20, { active: 'layer-2' })).toBe('layer-3');
		expect(pickedAt(layers('', ' display="none"'), 20, 20)).toBe('layer-1');
		expect(pickedAt(layers(' style="display:none"', ''), 20, 20)).toBe('layer-1');
	});

	it('passes over a locked layer, and a locked group’s layers, to what lies under them', () => {
		const lockedOnTop = (below: string) =>
			open(
				[
					below,
					`<g id="layer-2" draw:kind="raster" draw:locked="true">${image(leftHalf())}</g>`,
				].join('\n')
			);
		const ground =
			'<g id="layer-1" draw:kind="vector"><rect x="0" y="0" width="100" height="100"/></g>';
		expect(pickedAt(lockedOnTop(ground), 20, 20)).toBe('layer-1');
		expect(
			pickedAt(lockedOnTop('<g id="layer-1" draw:kind="vector"/>'), 20, 20)
		).toBeUndefined();
		const inGroup = (group: string) =>
			open(
				[
					ground,
					`<g id="layer-2" draw:kind="group"${group}>`,
					'<g id="layer-3" draw:kind="vector"><rect x="10" y="10" width="20" height="20"/></g>',
					'</g>',
				].join('\n')
			);
		expect(pickedAt(inGroup(''), 20, 20)).toBe('layer-3');
		expect(pickedAt(inGroup(' draw:locked="true"'), 20, 20)).toBe('layer-1');
	});

	it('finds a layer clipped to the one below only where that one has paint', () => {
		const editor = open(
			[
				'<defs><mask id="clip-layer-2" style="mask-type:alpha"><use href="#layer-1"/></mask></defs>',
				`<g id="layer-1" draw:kind="raster">${image(leftHalf())}</g>`,
				'<g id="layer-2" draw:kind="vector" mask="url(#clip-layer-2)"><rect x="0" y="0" width="100" height="100"/></g>',
			].join('\n')
		);
		expect(editor.snapshot().layers.find((layer) => layer.id === 'layer-2')?.clipped).toBe(
			true
		);
		expect(pickedAt(editor, 20, 20)).toBe('layer-2');
		expect(pickedAt(editor, 70, 20)).toBeUndefined();
	});

	it('finds a layer of a run clipped to the layer under the run where that one has paint', () => {
		const editor = open(
			[
				'<defs><mask id="clip-layer-2" style="mask-type:alpha"><use href="#layer-1"/></mask>',
				'<mask id="clip-layer-3" style="mask-type:alpha"><use href="#layer-1"/></mask></defs>',
				`<g id="layer-1" draw:kind="raster">${image(leftHalf())}</g>`,
				'<g id="layer-2" draw:kind="vector" mask="url(#clip-layer-2)"><rect x="60" y="0" width="40" height="100"/></g>',
				'<g id="layer-3" draw:kind="vector" mask="url(#clip-layer-3)"><rect x="0" y="0" width="100" height="100"/></g>',
			].join('\n')
		);
		expect(pickedAt(editor, 20, 20)).toBe('layer-3');
		expect(pickedAt(editor, 70, 20)).toBeUndefined();
	});

	describe('follows a clip only down to a layer under it, so clips that name each other end', () => {
		it('with two layers clipped to each other, which draw nothing', () => {
			const editor = open(
				[
					'<defs><mask id="clip-layer-2" style="mask-type:alpha"><use href="#layer-1"/></mask>',
					'<mask id="clip-layer-1" style="mask-type:alpha"><use href="#layer-2"/></mask></defs>',
					'<g id="layer-2" draw:kind="vector" mask="url(#clip-layer-2)"><rect x="0" y="0" width="100" height="100"/></g>',
					'<g id="layer-1" draw:kind="vector" mask="url(#clip-layer-1)"><rect x="0" y="0" width="100" height="100"/></g>',
				].join('\n')
			);
			expect(pickedAt(editor, 20, 20)).toBeUndefined();
		});

		it('with a layer clipped to the group it is in, which it is shown through the layer below it', () => {
			const editor = open(
				[
					'<defs><mask id="clip-layer-3" style="mask-type:alpha"><use href="#layer-1"/></mask></defs>',
					'<g id="layer-1" draw:kind="group"><g id="layer-2" draw:kind="vector"><rect x="0" y="0" width="50" height="100"/></g>',
					'<g id="layer-3" draw:kind="vector" mask="url(#clip-layer-3)"><rect x="0" y="0" width="100" height="100"/></g></g>',
				].join('\n')
			);
			expect(pickedAt(editor, 20, 20)).toBe('layer-3');
			expect(pickedAt(editor, 70, 20)).toBeUndefined();
		});

		it('with the clips the editor makes when a clipped layer’s base is moved over it and clipped to it', () => {
			const editor = open(
				[
					'<g id="layer-1" draw:kind="vector"><rect x="0" y="0" width="100" height="100"/></g>',
					'<g id="layer-2" draw:kind="vector"><rect x="0" y="0" width="100" height="100"/></g>',
				].join('\n')
			);
			editor.execute(clipToBelow(editor.root, 'layer-2'));
			editor.execute(
				placeLayers(editor.root, ['layer-1'], { parentId: undefined, aboveId: 'layer-2' })
			);
			editor.execute(clipToBelow(editor.root, 'layer-1'));
			expect(editor.snapshot().layers.map((layer) => [layer.id, layer.clipped])).toEqual([
				['layer-2', true],
				['layer-1', true],
			]);
			expect(pickedAt(editor, 20, 20)).toBeUndefined();
		});
	});

	it('leaves a press on a handle of the box around what is selected to resize it', () => {
		const editor = open(
			[
				'<g id="layer-1" draw:kind="vector"><rect id="small" x="10" y="10" width="20" height="20"/></g>',
				'<g id="layer-2" draw:kind="vector"><rect x="25" y="25" width="30" height="30"/></g>',
			].join('\n')
		);
		const small = editor.root.querySelector('#small');
		if (small === null) throw new Error('the drawing has its rect');
		expect(pickedAt(editor, 30, 30, { selected: [small] })).toBeUndefined();
		expect(pickedAt(editor, 30, 30)).toBe('layer-2');
	});
});

const GROUP_ON: ToolOptions = { ...ON, autoSelectMode: 'group' };

describe('Auto-Select’s pick through masks and clip paths', () => {
	const FULL = '<rect x="0" y="0" width="100" height="100"/>';
	const BELOW = `<g id="below" draw:kind="vector">${FULL}</g>`;

	const over = (attributes: string, defs: string, body = FULL): EditorDocument =>
		open(
			`<defs>${defs}</defs>\n${BELOW}\n<g id="top" draw:kind="vector" ${attributes}>${body}</g>`
		);

	const measure: Measure = (element) =>
		element.localName === 'g' ? { x: 0, y: 0, width: 100, height: 100 } : attributeBox(element);
	const pickThrough = autoSelect(measure);

	const pickedNear = (editor: EditorDocument, x: number, y: number) =>
		pickThrough(contextFor(editor), pressAt(x, y));

	const picks = (editor: EditorDocument, ...points: readonly (readonly [number, number])[]) =>
		points.map(([x, y]) => pickedNear(editor, x, y)?.id);

	const imported = (...layers: readonly ImportedLayer[]): EditorDocument => {
		const editor = openDocument(
			importedText({ size: { width: 100, height: 100 }, layers }, 'Imported')
		);
		if (editor === undefined) throw new Error('the drawing opens');
		return editor;
	};

	const picture = (href: string) => ({ href, x: 0, y: 0, width: 100, height: 100 });

	const greys = (left: number, right: number): string =>
		registerPicture(100, 100, (x) => {
			const grey = x < 50 ? left : right;
			return [grey, grey, grey, 255];
		});

	it('falls through where a layer’s mask hides it to the layer below', () => {
		const mask = '<mask id="m"><rect x="0" y="0" width="50" height="100" fill="#fff"/></mask>';
		expect(picks(over('mask="url(#m)"', mask), [20, 20], [70, 20])).toEqual(['top', 'below']);
		expect(picks(over('style="mask:url(#m)"', mask), [70, 20])).toEqual(['below']);
	});

	it('falls through where a clip path leaves a layer out, by its clip-rule', () => {
		const ring = (rule: string) =>
			over(
				'clip-path="url(#c)"',
				`<clipPath id="c"><path d="M0 0 L80 0 L80 80 L0 80 Z M20 20 L60 20 L60 60 L20 60 Z" clip-rule="${rule}"/></clipPath>`
			);
		const points = [
			[10, 10],
			[40, 40],
			[90, 90],
		] as const;
		expect(picks(ring('evenodd'), ...points)).toEqual(['top', 'below', 'below']);
		expect(picks(ring('nonzero'), ...points)).toEqual(['top', 'top', 'below']);
	});

	it('reads a luminance mask by its color and an alpha mask by its alpha', () => {
		const content = '<rect x="0" y="0" width="50" height="100" fill="#000"/>';
		const luminance = over('mask="url(#m)"', `<mask id="m">${content}</mask>`);
		const alpha = over('mask="url(#m)"', `<mask id="m" mask-type="alpha">${content}</mask>`);
		expect(picks(luminance, [20, 20], [70, 20])).toEqual(['below', 'below']);
		expect(picks(alpha, [20, 20], [70, 20])).toEqual(['top', 'below']);
	});

	it('counts a mask with the layer’s opacity against the half', () => {
		const grey = '<mask id="m"><rect x="0" y="0" width="100" height="100" fill="#ccc"/></mask>';
		expect(picks(over('mask="url(#m)"', grey), [20, 20])).toEqual(['top']);
		expect(picks(over('mask="url(#m)" opacity="0.6"', grey), [20, 20])).toEqual(['below']);
	});

	it('paints what is in a mask in order', () => {
		const editor = over(
			'mask="url(#m)"',
			`<mask id="m"><rect x="0" y="0" width="100" height="100" fill="#fff"/><g><rect x="50" y="0" width="50" height="100" fill="#000"/></g><defs><rect x="0" y="0" width="100" height="100"/></defs></mask>`
		);
		expect(picks(editor, [20, 20], [70, 20])).toEqual(['top', 'below']);
	});

	it('places a mask by its region and the transforms on the layer and inside it', () => {
		const white = 'fill="#fff"';
		const region = over(
			'mask="url(#r)"',
			`<mask id="r" maskUnits="userSpaceOnUse" x="0" y="50" width="100" height="50"><rect x="0" y="0" width="100" height="100" ${white}/></mask>`
		);
		expect(picks(region, [20, 20], [20, 70])).toEqual(['below', 'top']);
		const moved = over(
			'mask="url(#m)" transform="translate(30 0)"',
			`<mask id="m" maskUnits="userSpaceOnUse" x="-500" y="-500" width="1000" height="1000"><g transform="translate(10 0)"><rect x="0" y="0" width="10" height="50" ${white} transform="scale(2)"/></g></mask>`
		);
		expect(picks(moved, [35, 20], [45, 20], [55, 20], [65, 20])).toEqual([
			'below',
			'top',
			'top',
			'below',
		]);
	});

	const WHOLE = 'x="0" y="0" width="100" height="100"';
	const SMALL = '<rect x="90" y="90" width="5" height="5" fill="#fff"/>';
	const DARK = `<rect ${WHOLE} fill="#000"/>`;
	const clipChain = (length: number): string =>
		Array.from(
			{ length },
			(_, i) =>
				`<clipPath id="c${i}" clip-path="${i === 0 ? 'none' : `url(#c${i - 1})`}">${SMALL}</clipPath>`
		).join('');

	it.each([
		['missing', 'mask="url(#gone)" clip-path="url(#lost)"', ''],
		[
			'of units of its own',
			'mask="url(#m)"',
			`<mask id="m" maskUnits="userSpaceOnUse" x="0mm" y="0" width="10mm" height="1mm"><rect ${WHOLE} fill="#fff"/></mask>`,
		],
		[
			'of a box’s units',
			'mask="url(#m)"',
			'<mask id="m" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="#fff"/></mask>',
		],
		[
			'of a gradient',
			'mask="url(#m)"',
			`<linearGradient id="g"/><mask id="m"><rect x="80" y="80" width="9" height="9" fill="url(#g)"/></mask>`,
		],
		[
			'of what a use inherits',
			'mask="url(#m)"',
			`<rect id="r" ${WHOLE}/><mask id="m" fill="white"><use href="#r"/></mask>`,
		],
		[
			'painted by the mask around it',
			'mask="url(#m)"',
			`<mask id="m" fill="white"><rect ${WHOLE}/></mask>`,
		],
		[
			'painted by a group around it',
			'mask="url(#m)"',
			`<g fill="white"><mask id="m"><rect ${WHOLE}/></mask></g>`,
		],
		[
			'ruled by a group around it',
			'clip-path="url(#c)"',
			`<g clip-rule="nonzero"><clipPath id="c">${SMALL}</clipPath></g>`,
		],
		['not displayed', 'mask="url(#m)"', `<mask id="m" display="none">${DARK}</mask>`],
		[
			'in what is not displayed',
			'mask="url(#m)"',
			`<g display="none"><mask id="m">${DARK}</mask></g>`,
		],
		[
			'moved by its style',
			'clip-path="url(#c)"',
			'<clipPath id="c"><rect x="90" y="90" width="5" height="5" style="transform:translate(-80px,-80px)"/></clipPath>',
		],
		[
			'turned about an origin',
			'mask="url(#m)"',
			`<mask id="m"><g transform="rotate(180)" transform-origin="50 50">${SMALL}</g></mask>`,
		],
		[
			'with a marker',
			'mask="url(#m)"',
			'<mask id="m"><path d="M90 90 L95 95" fill="#fff" marker-end="url(#k)"/></mask>',
		],
		[
			'with a stroke',
			'mask="url(#m)"',
			'<mask id="m"><path d="M0 0 L95 95" fill="none" stroke="#fff" stroke-width="50"/></mask>',
		],
		[
			'with a text',
			'mask="url(#m)"',
			'<mask id="m"><text x="0" y="50" fill="#fff">Words</text></mask>',
		],
		['with a filter', 'mask="url(#m)"', `<mask id="m"><g filter="url(#f)">${SMALL}</g></mask>`],
		[
			'whose id another element took first',
			'mask="url(#m)"',
			`<g id="m"/><mask id="m">${DARK}</mask>`,
		],
		[
			'that masks itself',
			'mask="url(#m)"',
			`<mask id="m"><g mask="url(#m)">${DARK}</g></mask>`,
		],
		[
			'of a rounded box',
			'mask="url(#m)"',
			`<mask id="m"><rect ${WHOLE} fill="#fff"/><rect ${WHOLE} rx="50" fill="#000"/></mask>`,
		],
		[
			'of a picture that is broken',
			'mask="url(#m)"',
			`<mask id="m">${image('data:image/png;base64,AAAA')}</mask>`,
		],
		[
			'of a picture fitted in its box',
			'mask="url(#m)"',
			`<mask id="m"><image ${WHOLE} href="data:image/png;base64,AAAA"/></mask>`,
		],
		[
			'deeper than it reads',
			'mask="url(#m)"',
			`<mask id="m">${'<g>'.repeat(40)}${DARK}${'</g>'.repeat(40)}</mask>`,
		],
		['of more clip paths than it reads', 'clip-path="url(#c39)"', clipChain(40)],
		[
			'longer than a press reads',
			'clip-path="url(#c)"',
			`<clipPath id="c"><path d="M90 90 L95 90 L95 95${' L95 95'.repeat(40_000)} Z"/></clipPath>`,
		],
		[
			'with a style',
			'mask="url(#m)"',
			`<mask id="m"><rect ${WHOLE} style="fill:#000"/></mask>`,
		],
		[
			'named by an !important mask among several',
			'style="mask:url(#w)!important;mask:url(#m)"',
			`<mask id="m">${DARK}</mask><mask id="w"><rect ${WHOLE} fill="#fff"/></mask>`,
		],
		[
			'named by an !important mask',
			'style="mask:url(#m)!important"',
			`<mask id="m">${DARK}</mask>`,
		],
		['named twice', 'style="mask:url(#m);mask:url(#m)"', `<mask id="m">${DARK}</mask>`],
	])('lets everything show through a definition %s', (_, attributes, defs) => {
		expect(picks(over(attributes, defs), [20, 20])).toEqual(['top']);
	});

	it('reads groups and clip paths a few deep', () => {
		const groups = `<mask id="m">${'<g>'.repeat(10)}${DARK}${'</g>'.repeat(10)}</mask>`;
		expect(picks(over('mask="url(#m)"', groups), [20, 20])).toEqual(['below']);
		expect(picks(over('clip-path="url(#c9)"', clipChain(10)), [20, 20])).toEqual(['below']);
	});

	it('reads a long style a few times a press, not once for each thing it declares', () => {
		const long = Array.from({ length: 500 }, () => 'fill:#000').join(';');
		const editor = over(
			`mask="url(#m)" style="${long}"`,
			`<mask id="n"><rect ${WHOLE} style="${long}"/></mask><mask id="m">${DARK}</mask>`,
			`<rect ${WHOLE} style="${long}" mask="url(#n)"/>`
		);
		const reads = vi.spyOn(Element.prototype, 'getAttribute');
		expect(picks(editor, [20, 20])).toEqual(['below']);
		expect(reads.mock.calls.filter(([name]) => name === 'style').length).toBeLessThan(60);
	});

	it('reads no definition of a drawing with a style sheet, whose rules could change any', () => {
		const mask = `<mask id="m">${DARK}</mask>`;
		expect(picks(over('mask="url(#m)"', mask), [20, 20])).toEqual(['below']);
		expect(
			picks(
				over('mask="url(#m)"', `<style>rect{fill:white!important}</style>${mask}`),
				[20, 20]
			)
		).toEqual(['top']);
	});

	it('takes the first element with an id, as the browser does', () => {
		const editor = over(
			'mask="url(#m)"',
			`<mask id="m">${DARK}</mask><mask id="m"><rect ${WHOLE} fill="#fff"/></mask>`
		);
		expect(picks(editor, [20, 20])).toEqual(['below']);
	});

	it('lets everything show through a mask picture not decoded yet, and picks a layer’s by its box', () => {
		const clear = registerPicture(100, 100, () => CLEAR);
		const editor = open(
			`<defs><mask id="m">${image(clear)}</mask></defs>\n${BELOW}\n<g id="top" draw:kind="raster">${image(atAlpha(255)).replace('/>', ' mask="url(#m)"/>')}</g>`
		);
		expect(picks(editor, [20, 20])).toEqual(['below']);
		const [inMask, own] = [...editor.root.querySelectorAll('image')];
		if (inMask === undefined || own === undefined) throw new Error('two pictures');
		leaveUndecoded(inMask);
		expect(picks(editor, [20, 20])).toEqual(['top']);
		leaveUndecoded(own);
		expect(picks(editor, [20, 20])).toEqual(['top']);
	});

	it('reads a mask picture in a box of one unit at its own pixels', () => {
		const unit = `<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="1" height="1"><image href="${greys(0, 255)}" width="1" height="1" preserveAspectRatio="none"/></mask>`;
		const editor = over(
			'',
			unit,
			'<path d="M0 0 L1 0 L1 1 L0 1 Z" transform="scale(100)" mask="url(#m)"/>'
		);
		expect(picks(editor, [30, 20], [70, 20])).toEqual(['below', 'top']);
	});

	it('looks the definitions up once a press, however many elements are clipped', () => {
		const editor = over(
			'',
			`<clipPath id="c">${SMALL}</clipPath>`,
			`<g clip-path="url(#c)">${FULL}</g>`.repeat(20)
		);
		const lookups = vi.spyOn(editor.root, 'querySelectorAll');
		expect(picks(editor, [20, 20])).toEqual(['below']);
		expect(lookups.mock.calls.filter(([selector]) => selector === '[id]')).toHaveLength(1);
	});

	it.each([
		['clip path', 'clip-path', `<clipPath id="c">${'<desc/>'.repeat(1000)}${SMALL}</clipPath>`],
		['mask', 'mask', `<mask id="c">${'<desc/>'.repeat(1000)}${DARK}</mask>`],
	])('reads what draws nothing in a %s once a press, however many use it', (_, name, defs) => {
		const users = `<g ${name}="url(#c)">${FULL}</g>`.repeat(200);
		const editor = over('', defs, users);
		const inert = new Set<Element>(editor.root.querySelectorAll('desc'));
		const reads = vi.spyOn(Element.prototype, 'localName', 'get');
		expect(picks(editor, [20, 20])).toEqual(['below']);
		const read = reads.mock.contexts.filter((each) => inert.has(each as Element));
		expect(inert.size).toBe(1000);
		expect(read.length).toBeLessThan(10 * inert.size);
	});

	it('reads each layer once a press, however deep the groups that others are clipped to', () => {
		const nested = Array.from({ length: 12 }).reduce<string>(
			(inside, _, i) =>
				`<g id="g${i}" draw:kind="group">${inside}<g id="on${i}" draw:kind="vector" mask="url(#clip-${i})">${FULL}</g></g>`,
			`<g id="base" draw:kind="vector">${FULL}</g>`
		);
		const clips = Array.from(
			{ length: 12 },
			(_, i) =>
				`<mask id="clip-${i}" style="mask-type:alpha"><use href="#${i === 0 ? 'base' : `g${i - 1}`}"/></mask>`
		).join('');
		const editor = open(`<defs>${clips}</defs>${nested}`);
		const measured = vi.fn(measure);
		const found = autoSelect(measured)(contextFor(editor), pressAt(20, 20));
		expect(editor.snapshot().layers.filter((layer) => layer.clipped)).toHaveLength(12);
		expect(found?.id).toBe('on11');
		expect(measured.mock.calls.length).toBeLessThan(100);
	});

	it('ends a press at its limit however the clip paths multiply, and shows the rest', () => {
		const doubling = Array.from({ length: 30 }, (_, i) => {
			const inside =
				i === 0 ? SMALL : `<rect ${WHOLE} clip-path="url(#c${i - 1})"/>`.repeat(2);
			return `<clipPath id="c${i}">${inside}</clipPath>`;
		}).join('');
		const editor = over('clip-path="url(#c29)"', doubling);
		expect(picks(editor, [20, 20])).toEqual(['top']);
		expect(picks(over('clip-path="url(#c3)"', doubling), [20, 20])).toEqual(['below']);
	});

	it.each([
		['an open parenthesis', 'fill:rgb(;clip-path:url(#c)'],
		['a closed one too many', 'fill:red);clip-path:url(#c)'],
		['a string', 'fill:url("x;clip-path:url(#c);fill:")'],
		['a comment', 'fill:red/*;clip-path:url(#c);fill:*/'],
		['braces', 'fill:{;clip-path:url(#c);fill:}'],
		['an escape', 'fill:\\;clip-path:url(#c)'],
		['brackets', 'fill:[;clip-path:url(#c);fill:]'],
	])('reads no clip path from a style with %s, which may hold it as text', (_, style) => {
		const defs = `<clipPath id="c">${SMALL}</clipPath>`;
		const styled = (text: string) => over(`style='${text}'`, defs);
		expect(picks(styled('fill:rgb(0,0,0);clip-path:url(#c)'), [20, 20])).toEqual(['below']);
		expect(picks(styled(style), [20, 20])).toEqual(['top']);
	});

	it('keeps the 4 px off an edge round a clip path, so a thin line clipped to its box is as easy to hit', () => {
		const line = (body: string) =>
			over(
				'',
				'<clipPath id="c"><rect x="0" y="49" width="100" height="2"/></clipPath>',
				body
			);
		const clipped = '<g clip-path="url(#c)"><line x1="0" y1="50" x2="100" y2="50"/></g>';
		const thin = '<line x1="0" y1="50" x2="100" y2="50" clip-path="url(#c)"/>';
		expect(picks(line(thin), [50, 50], [50, 53.5], [50, 60])).toEqual(['top', 'top', 'below']);
		expect(picks(line(clipped), [50, 50], [50, 54], [50, 60])).toEqual(['top', 'top', 'below']);
	});

	it('is on the element it picked the layer by, not on one over it that a clip hides there', () => {
		const editor = over(
			'',
			`<clipPath id="c">${SMALL}</clipPath>`,
			`<rect id="seen" x="0" y="0" width="50" height="50"/><rect id="cut" ${WHOLE} clip-path="url(#c)"/>`
		);
		const context = contextFor(editor, { active: 'top' });
		toolById('select')?.behaviors.vector?.begin(context, pressAt(20, 20));
		expect(picks(editor, [20, 20], [70, 70])).toEqual(['top', 'below']);
		expect(context.selection.elements.map((element) => element.id)).toEqual(['seen']);
	});

	it('reads what a Photoshop file’s masks were written as, on a picture and on a group', () => {
		const solid = atAlpha(255);
		const layers = (masked: ImportedLayer): EditorDocument =>
			imported({ kind: 'raster', image: picture(solid), name: 'Below' }, masked);
		const names = (editor: EditorDocument, ...points: readonly (readonly [number, number])[]) =>
			points.map(([x, y]) => pickedNear(editor, x, y)?.name);
		const mask = {
			image: { href: greys(0, 255), x: 20, y: 0, width: 60, height: 100 },
			outside: 1,
		};
		const clipPath = {
			paths: [{ d: 'M0 0 L100 0 L100 50 L0 50 Z', rule: 'nonzero' as const }],
		};
		const onPicture = layers({
			kind: 'raster',
			image: picture(solid),
			name: 'Top',
			mask,
			clipPath,
		});
		const onGroup = layers({
			kind: 'group',
			mask,
			clipPath,
			children: [{ kind: 'raster', image: picture(solid), name: 'Top' }],
		});
		const points = [
			[10, 20],
			[30, 20],
			[70, 20],
			[70, 70],
		] as const;
		expect(names(onPicture, ...points)).toEqual(['Top', 'Below', 'Top', 'Below']);
		expect(names(onGroup, ...points)).toEqual(['Top', 'Below', 'Top', 'Below']);
	});

	it('shows a layer clipped to a masked one only where the mask shows that one', () => {
		const editor = open(
			[
				'<defs><mask id="m"><rect x="0" y="0" width="50" height="100" fill="#fff"/></mask>',
				'<mask id="clip-top" style="mask-type:alpha"><use href="#base"/></mask></defs>',
				BELOW,
				`<g id="base" draw:kind="vector" mask="url(#m)">${FULL}</g>`,
				`<g id="top" draw:kind="vector" mask="url(#clip-top)">${FULL}</g>`,
			].join('\n')
		);
		expect(picks(editor, [20, 20], [70, 20])).toEqual(['top', 'below']);
	});

	it('reads the clip and the mask an Illustrator file’s runs are wrapped in inside a layer', () => {
		const editor = over(
			'',
			'',
			[
				'<clipPath id="a"><path d="M0 0 L50 0 L50 100 L0 100 Z"/></clipPath>',
				'<clipPath id="b" clip-path="url(#a)"><path d="M0 0 L100 0 L100 50 L0 50 Z" transform="translate(0 10)"/></clipPath>',
				'<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" mask-type="alpha"><path d="M10 0 L100 0 L100 100 L10 100 Z"/></mask>',
				`<g clip-path="url(#b)"><g mask="url(#m)"><path d="M0 0 L100 0 L100 100 L0 100 Z"/></g></g>`,
			].join('')
		);
		expect(picks(editor, [20, 20], [70, 20], [20, 5], [20, 70], [5, 20])).toEqual([
			'top',
			'below',
			'below',
			'below',
			'below',
		]);
	});

	it('finds a filtered layer where its paint is, not where a blur or a shadow spreads it', () => {
		const editor = over(
			'filter="url(#f)"',
			'<filter id="f"><feGaussianBlur stdDeviation="20"/></filter>',
			'<rect x="0" y="0" width="50" height="100"/>'
		);
		expect(picks(editor, [20, 20], [60, 20])).toEqual(['top', 'below']);
	});

	it('reads no mask of a layer with nothing under the press, and one pixel of one that has', () => {
		const href = greys(255, 255);
		const defs = `<mask id="m">${image(href)}</mask>`;
		const body = '<rect x="0" y="0" width="50" height="100"/>';
		const editor = over('mask="url(#m)"', defs, body);
		const from = contextsAsked();
		expect(pickedNear(editor, 70, 20)?.id).toBe('below');
		expect(canvasesSince(from)).toEqual([]);
		expect(pickedNear(editor, 20, 20)?.id).toBe('top');
		expect(canvasesSince(from)).toEqual(['1x1']);
	});
});

describe('Auto-Select’s pick in Group mode', () => {
	const nested = (
		setup: Readonly<{ outer?: string; inner?: string; more?: string; moreInner?: string }> = {}
	) =>
		open(
			[
				'<g id="layer-1" draw:kind="vector"><rect x="0" y="0" width="100" height="100"/></g>',
				`<g id="layer-2" draw:kind="group"${setup.outer ?? ''}>`,
				`<g id="layer-3" draw:kind="group"${setup.inner ?? ''}>`,
				'<g id="layer-4" draw:kind="vector"><rect x="10" y="10" width="20" height="20"/></g>',
				setup.moreInner ?? '',
				'</g>',
				setup.more ?? '',
				'</g>',
				'<g id="layer-5" draw:kind="vector"><rect x="60" y="60" width="20" height="20"/></g>',
			].join('\n')
		);

	const group = { options: GROUP_ON };

	it('is Layer mode by default, and in Group mode picks the outermost group of the layer it finds', () => {
		const editor = nested();
		expect(DEFAULT_TOOL_OPTIONS.autoSelectMode).toBe('layer');
		expect(pickedAt(editor, 20, 20)).toBe('layer-4');
		expect(pickedAt(editor, 20, 20, group)).toBe('layer-2');
		expect(pickedAt(editor, 20, 20, { ...group, active: 'layer-2' })).toBe('layer-2');
		expect(pickedAt(editor, 20, 20, { ...group, active: 'layer-4' })).toBe('layer-2');
	});

	it('picks a layer in no group itself, and none over nothing', () => {
		const editor = nested();
		expect(pickedAt(editor, 70, 70, group)).toBe('layer-5');
		expect(pickedAt(editor, 90, 90, group)).toBe('layer-1');
		const bare = open(
			'<g id="layer-1" draw:kind="group"><g id="layer-2" draw:kind="vector"/></g>'
		);
		expect(pickedAt(bare, 20, 20, group)).toBeUndefined();
	});

	it('does the other with Ctrl or ⌘, which pick in Group mode with Auto-select off', () => {
		const editor = nested();
		const off = { options: { ...DEFAULT_TOOL_OPTIONS, autoSelectMode: 'group' as const } };
		expect(pickedAt(editor, 20, 20, off)).toBeUndefined();
		expect(pickedAt(editor, 20, 20, off, { primaryKey: true })).toBe('layer-2');
		expect(pickedAt(editor, 20, 20, group, { primaryKey: true })).toBeUndefined();
	});

	it('passes over the layers of a hidden or a locked group, at any depth, to what lies under them', () => {
		expect(pickedAt(nested({ outer: ' display="none"' }), 20, 20, group)).toBe('layer-1');
		expect(pickedAt(nested({ inner: ' style="display:none"' }), 20, 20, group)).toBe('layer-1');
		expect(pickedAt(nested({ outer: ' draw:locked="true"' }), 20, 20, group)).toBe('layer-1');
		expect(pickedAt(nested({ inner: ' draw:locked="true"' }), 20, 20, group)).toBe('layer-1');
	});

	it('picks the outermost group that may move whole where a locked layer keeps the one round it, else the layer', () => {
		const locked = '<g id="layer-6" draw:kind="vector" draw:locked="true"/>';
		expect(pickedAt(nested({ more: locked }), 20, 20, group)).toBe('layer-3');
		expect(pickedAt(nested({ moreInner: locked }), 20, 20, group)).toBe('layer-4');
		const hidden = '<g id="layer-6" draw:kind="vector" display="none"/>';
		expect(pickedAt(nested({ more: hidden }), 20, 20, group)).toBe('layer-2');
	});

	it('picks the layer it finds where that moves with the layers chosen, so the choice is kept', () => {
		const editor = nested();
		const chosen = (ids: readonly string[]) => ({ ...group, active: ids[0], chosen: ids });
		expect(pickedAt(editor, 20, 20, chosen(['layer-4', 'layer-5']))).toBe('layer-4');
		expect(pickedAt(editor, 20, 20, chosen(['layer-3', 'layer-5']))).toBe('layer-4');
		expect(pickedAt(editor, 20, 20, chosen(['layer-2', 'layer-5']))).toBe('layer-4');
		expect(pickedAt(editor, 20, 20, chosen(['layer-1', 'layer-5']))).toBe('layer-2');
		expect(pickedAt(editor, 20, 20, chosen(['layer-4']))).toBe('layer-2');
	});

	it('leaves a press on a handle of the box around what is selected to resize it, and picks the group inside it', () => {
		const editor = open(
			[
				'<g id="layer-1" draw:kind="group">',
				'<g id="layer-2" draw:kind="vector"><rect id="small" x="10" y="10" width="20" height="20"/></g>',
				'</g>',
				'<g id="layer-3" draw:kind="vector"><rect x="25" y="25" width="30" height="30"/></g>',
			].join('\n')
		);
		const small = editor.root.querySelector('#small');
		if (small === null) throw new Error('the drawing has its rect');
		const selected = { ...group, active: 'layer-2', selected: [small] };
		expect(pickedAt(editor, 30, 30, selected)).toBeUndefined();
		expect(pickedAt(editor, 30, 30, group)).toBe('layer-3');
		expect(pickedAt(editor, 20, 20, selected)).toBe('layer-1');
	});
});

const Frame = ({
	editor,
	options,
	initial,
	chosen,
	selection,
	onActivate,
	onSelect,
	onNotify,
}: Readonly<{
	editor: EditorDocument;
	options: ToolOptions;
	initial: string;
	chosen?: readonly string[];
	selection: ViewportSelection;
	onActivate: (id: string) => void;
	onSelect?: (choice: LayerSelection) => void;
	onNotify: (message: string) => void;
}>) => {
	const [layerId, setLayerId] = useState(initial);
	const [alone, setAlone] = useState<string | undefined>(undefined);
	const [toolId, setToolId] = useState<ToolId>('select');
	return (
		<Viewport
			document={editor}
			tool={toolById(toolId) as Tool}
			options={options}
			layerId={layerId}
			selectedLayerIds={alone === undefined ? (chosen ?? [layerId]) : [alone]}
			selection={selection}
			onColor={noop}
			onNotify={onNotify}
			onActivateLayer={(id) => {
				onActivate(id);
				setLayerId(id);
				setAlone(id);
			}}
			{...(onSelect === undefined ? {} : { onSelectLayers: onSelect })}
			onTool={setToolId}
		/>
	);
};

type PointerType = 'pointerdown' | 'pointermove' | 'pointerup';

const pointer = (
	type: PointerType,
	clientX: number,
	clientY: number,
	init: Readonly<{ at?: number; primary?: boolean }> = {}
): PointerEvent => {
	const event = new PointerEvent(type, {
		bubbles: true,
		cancelable: true,
		pointerId: 1,
		pointerType: 'mouse',
		isPrimary: true,
		button: type === 'pointermove' ? -1 : 0,
		buttons: type === 'pointerup' ? 0 : 1,
		clientX,
		clientY,
		ctrlKey: init.primary === true,
		metaKey: init.primary === true,
	});
	Object.defineProperty(event, 'timeStamp', { value: init.at ?? 0 });
	return event;
};

const fire = (target: EventTarget, event: Event): void => {
	act(() => {
		target.dispatchEvent(event);
	});
};

const drag = (
	target: EventTarget,
	from: readonly [number, number],
	to: readonly [number, number],
	init: Readonly<{ at?: number; primary?: boolean }> = {}
): void => {
	fire(target, pointer('pointerdown', ...from, init));
	fire(target, pointer('pointermove', ...to, init));
	fire(target, pointer('pointerup', ...to, init));
};

const SCENE = (picture: string, rasterAttributes = '') =>
	[
		'<g id="layer-1" draw:kind="vector"><rect id="ground" x="0" y="0" width="100" height="90"/></g>',
		`<g id="layer-2" draw:kind="raster" draw:name="Photo"${rasterAttributes}>${image(picture)}</g>`,
		'<g id="layer-3" draw:kind="vector"><rect id="card" x="60" y="60" width="20" height="20"/><text id="word" x="70" y="20">Hi</text></g>',
	].join('\n');

const setup = (
	setupOptions: Readonly<{ options?: ToolOptions; initial?: string; raster?: string }> = {}
) => {
	const editor = open(SCENE(leftHalf(), setupOptions.raster ?? ''));
	const original = editor.text();
	const selection = createViewportSelection();
	const onActivate = vi.fn<(id: string) => void>();
	const onNotify = vi.fn<(message: string) => void>();
	const utils = render(
		<Frame
			editor={editor}
			options={setupOptions.options ?? ON}
			initial={setupOptions.initial ?? 'layer-1'}
			selection={selection}
			onActivate={onActivate}
			onNotify={onNotify}
		/>
	);
	const region = utils.getByRole('region', { name: t('editor.panes.canvas') });
	const element = (id: string): Element => {
		const found = editor.root.querySelector(`[id="${id}"]`);
		if (found === null) throw new Error(`the drawing has #${id}`);
		return found;
	};
	return { ...utils, editor, original, selection, onActivate, onNotify, region, element };
};

describe('Auto-Select in the viewport', () => {
	it('shows the option in the move tool’s strip, and nowhere else', () => {
		expect(toolById('select')?.options).toEqual(['autoSelect', 'autoSelectMode', 'snap']);
		expect(toolById('select')?.pick).toBeDefined();
		expect(toolById('node')?.pick).toBeUndefined();
		expect(t('tools.options.autoSelect')).toBe('Auto-select');
	});

	it('makes the vector layer under the press active, and the same press selects and drags its element', () => {
		const { editor, original, selection, onActivate, region, element } = setup();
		drag(region, [70, 70], [75, 72]);
		expect(onActivate.mock.calls).toEqual([['layer-3']]);
		expect(element('card').getAttribute('transform')).toBe('matrix(1 0 0 1 5 2)');
		expect(element('ground').hasAttribute('transform')).toBe(false);
		expect(selection.elements.get()).toEqual([element('card')]);
		act(() => {
			editor.undo();
		});
		expect(editor.snapshot().canUndo).toBe(false);
		expect(editor.text()).toBe(original);
	});

	it('keeps the element a click on another layer selected, once the frame shows that layer', () => {
		const { selection, onActivate, region, element, container } = setup();
		fire(region, pointer('pointerdown', 70, 70));
		fire(region, pointer('pointerup', 70, 70));
		expect(onActivate.mock.calls).toEqual([['layer-3']]);
		expect(selection.elements.get()).toEqual([element('card')]);
		expect(element('card').hasAttribute('transform')).toBe(false);
		expect(container.querySelector('.viewport-overlay')?.childElementCount).toBeGreaterThan(0);
	});

	it('moves a raster layer it picks whole, as the move tool does there', () => {
		const { onActivate, region, element } = setup();
		drag(region, [20, 50], [26, 47]);
		expect(onActivate.mock.calls).toEqual([['layer-2']]);
		expect(element('layer-2').getAttribute('transform')).toBe('translate(6 -3)');
		expect(element('ground').hasAttribute('transform')).toBe(false);
	});

	it('moves the area’s pixels of a raster layer it picks, where the area reaches them', async () => {
		const { editor, selection, onActivate, region, element } = setup();
		const href = () => element('layer-2').querySelector('image')?.getAttribute('href');
		const before = href();
		act(() => {
			selection.region.set({
				path: 'M 40 10 L 60 10 L 60 30 L 40 30 Z',
				inverted: false,
				feather: 0,
			});
		});
		drag(region, [45, 20], [50, 20]);
		await act(() => editor.settle());
		expect(onActivate.mock.calls).toEqual([['layer-2']]);
		expect(element('layer-2').hasAttribute('transform')).toBe(false);
		expect(href()).not.toBe(before);
		expect(pictureAt(href(), 52, 20)).toEqual([...RED]);
		expect(pictureAt(href(), 42, 20)).toEqual([...CLEAR]);
		expect(pictureAt(href(), 20, 20)).toEqual([...RED]);
	});

	it('sees through a raster layer’s clear pixels to the layer below', () => {
		const { onActivate, region, element } = setup({ initial: 'layer-3' });
		drag(region, [90, 40], [92, 40]);
		expect(onActivate.mock.calls).toEqual([['layer-1']]);
		expect(element('ground').getAttribute('transform')).toBe('matrix(1 0 0 1 2 0)');
	});

	it('presses through a locked layer, and the same press moves what lies under it', () => {
		const { onActivate, onNotify, region, element } = setup({
			raster: ' draw:locked="true"',
			initial: 'layer-3',
		});
		drag(region, [20, 50], [26, 47]);
		expect(onActivate.mock.calls).toEqual([['layer-1']]);
		expect(element('ground').getAttribute('transform')).toBe('matrix(1 0 0 1 6 -3)');
		expect(element('layer-2').hasAttribute('transform')).toBe(false);
		expect(onNotify).not.toHaveBeenCalledWith(t('layers.locked', { name: 'Photo' }));
	});

	it('keeps the active layer over nothing, and does what the tool does there', () => {
		const { onActivate, region, element, editor } = setup({ initial: 'layer-2' });
		drag(region, [90, 97], [95, 99]);
		expect(onActivate).not.toHaveBeenCalled();
		expect(element('layer-2').getAttribute('transform')).toBe('translate(5 2)');
		expect(editor.snapshot().canUndo).toBe(true);
	});

	it('picks nothing with it off, and picks with Ctrl or ⌘ held for that press', () => {
		const { onActivate, region, element } = setup({ options: DEFAULT_TOOL_OPTIONS });
		drag(region, [70, 70], [75, 70]);
		expect(onActivate).not.toHaveBeenCalled();
		expect(element('ground').getAttribute('transform')).toBe('matrix(1 0 0 1 5 0)');
		drag(region, [70, 70], [72, 70], { primary: true, at: 1000 });
		expect(onActivate.mock.calls).toEqual([['layer-3']]);
		expect(element('card').getAttribute('transform')).toBe('matrix(1 0 0 1 2 0)');
	});

	it('keeps the active layer with Ctrl or ⌘ held while it is on', () => {
		const { onActivate, region, element } = setup();
		drag(region, [70, 70], [74, 70], { primary: true });
		expect(onActivate).not.toHaveBeenCalled();
		expect(element('ground').getAttribute('transform')).toBe('matrix(1 0 0 1 4 0)');
	});

	it('acts on a group’s layers while the group is active, and moves the group whole over nothing', () => {
		const editor = open(
			[
				'<g id="layer-1" draw:kind="group">',
				'<g id="layer-2" draw:kind="vector"><rect id="inside" x="10" y="10" width="20" height="20"/></g>',
				'</g>',
			].join('\n')
		);
		const onActivate = vi.fn<(id: string) => void>();
		const onNotify = vi.fn<(message: string) => void>();
		const utils = render(
			<Frame
				editor={editor}
				options={ON}
				initial="layer-1"
				selection={createViewportSelection()}
				onActivate={onActivate}
				onNotify={onNotify}
			/>
		);
		const region = utils.getByRole('region', { name: t('editor.panes.canvas') });
		expect(region.style.cursor).toBe('default');
		drag(region, [90, 90], [92, 90]);
		expect(onNotify).not.toHaveBeenCalled();
		expect(onActivate).not.toHaveBeenCalled();
		expect(editor.root.querySelector('#layer-1')?.getAttribute('transform')).toBe(
			'translate(2 0)'
		);
		drag(region, [21, 20], [24, 20], { at: 1000 });
		expect(onActivate.mock.calls).toEqual([['layer-2']]);
		expect(editor.root.querySelector('#inside')?.getAttribute('transform')).toBe(
			'matrix(1 0 0 1 3 0)'
		);
	});

	it('gives the layer back when the press is canceled, and leaves what it moved as it was', () => {
		const { onActivate, region, element } = setup();
		fire(region, pointer('pointerdown', 70, 70));
		fire(region, pointer('pointermove', 78, 70));
		expect(element('card').getAttribute('transform')).toBe('matrix(1 0 0 1 8 0)');
		fire(window, new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(onActivate.mock.calls).toEqual([['layer-3'], ['layer-1']]);
		expect(element('card').hasAttribute('transform')).toBe(false);
	});

	it('gives back the whole choice when a press that picked another layer is canceled', () => {
		const editor = open(SCENE(leftHalf()));
		const onActivate = vi.fn<(id: string) => void>();
		const onSelect = vi.fn<(choice: LayerSelection) => void>();
		const utils = render(
			<Frame
				editor={editor}
				options={ON}
				initial="layer-1"
				chosen={['layer-2', 'layer-1']}
				selection={createViewportSelection()}
				onActivate={onActivate}
				onSelect={onSelect}
				onNotify={vi.fn()}
			/>
		);
		const region = utils.getByRole('region', { name: t('editor.panes.canvas') });
		fire(region, pointer('pointerdown', 70, 70));
		expect(onActivate.mock.calls).toEqual([['layer-3']]);
		fire(window, new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(onActivate.mock.calls).toEqual([['layer-3']]);
		expect(onSelect.mock.calls).toEqual([
			[{ active: 'layer-1', selected: ['layer-2', 'layer-1'], anchor: 'layer-1' }],
		]);
	});

	it('opens a text in the text tool on a double press, the first of which picked its layer', () => {
		const { onActivate, region, container } = setup();
		fire(region, pointer('pointerdown', 70, 20, { at: 0 }));
		fire(region, pointer('pointerup', 70, 20, { at: 50 }));
		fire(region, pointer('pointerdown', 70, 20, { at: 200 }));
		fire(region, pointer('pointerup', 70, 20, { at: 250 }));
		expect(onActivate.mock.calls).toEqual([['layer-3']]);
		const field = container.querySelector('textarea');
		expect(field?.value).toBe('Hi');
	});
});

const NESTED = (more = '') =>
	[
		'<g id="layer-1" draw:kind="vector"><rect id="ground" x="0" y="0" width="100" height="90"/></g>',
		'<g id="layer-2" draw:kind="group">',
		'<g id="layer-3" draw:kind="group">',
		'<g id="layer-4" draw:kind="vector"><rect id="inner" x="10" y="10" width="20" height="20"/></g>',
		'</g>',
		'<g id="layer-5" draw:kind="vector"><rect id="beside" x="40" y="10" width="10" height="10"/></g>',
		more,
		'</g>',
		'<g id="layer-6" draw:kind="vector"><rect id="card" x="60" y="60" width="20" height="20"/></g>',
	].join('\n');

describe('Auto-Select in Group mode in the viewport', () => {
	type Grouped = Readonly<{
		options?: ToolOptions;
		initial?: string;
		chosen?: readonly string[];
		more?: string;
	}>;

	const grouped = (setupOptions: Grouped = {}) => {
		const editor = open(NESTED(setupOptions.more));
		const original = editor.text();
		const selection = createViewportSelection();
		const onActivate = vi.fn<(id: string) => void>();
		const onNotify = vi.fn<(message: string) => void>();
		const utils = render(
			<Frame
				editor={editor}
				options={setupOptions.options ?? GROUP_ON}
				initial={setupOptions.initial ?? 'layer-1'}
				{...(setupOptions.chosen === undefined ? {} : { chosen: setupOptions.chosen })}
				selection={selection}
				onActivate={onActivate}
				onNotify={onNotify}
			/>
		);
		const region = utils.getByRole('region', { name: t('editor.panes.canvas') });
		const transformOf = (id: string): string | null =>
			editor.root.querySelector(`[id="${id}"]`)?.getAttribute('transform') ?? null;
		return { ...utils, editor, original, selection, onActivate, onNotify, region, transformOf };
	};

	it('makes the outermost group of the layer under the press active, and the same press moves it whole', () => {
		const { editor, original, onActivate, onNotify, region, transformOf } = grouped();
		drag(region, [20, 20], [24, 23]);
		expect(onActivate.mock.calls).toEqual([['layer-2']]);
		expect(transformOf('layer-2')).toBe('translate(4 3)');
		expect(['layer-3', 'layer-4', 'inner', 'ground'].map(transformOf)).toEqual([
			null,
			null,
			null,
			null,
		]);
		expect(onNotify).not.toHaveBeenCalled();
		act(() => {
			editor.undo();
		});
		expect(editor.snapshot().canUndo).toBe(false);
		expect(editor.text()).toBe(original);
		drag(region, [45, 15], [47, 15], { at: 1000 });
		expect(onActivate.mock.calls).toEqual([['layer-2']]);
		expect(transformOf('layer-2')).toBe('translate(2 0)');
	});

	it('moves a layer in no group as Layer mode does', () => {
		const { onActivate, region, transformOf } = grouped();
		drag(region, [70, 70], [75, 72]);
		expect(onActivate.mock.calls).toEqual([['layer-6']]);
		expect(transformOf('card')).toBe('matrix(1 0 0 1 5 2)');
		expect(transformOf('layer-2')).toBeNull();
	});

	it('picks the group with Ctrl or ⌘ held where Auto-select is off', () => {
		const { onActivate, region, transformOf } = grouped({
			options: { ...DEFAULT_TOOL_OPTIONS, autoSelectMode: 'group' },
		});
		drag(region, [20, 20], [22, 20], { primary: true });
		expect(onActivate.mock.calls).toEqual([['layer-2']]);
		expect(transformOf('layer-2')).toBe('translate(2 0)');
	});

	it('keeps the layers chosen where the press is on one of them inside a group, and moves them all', () => {
		const { onActivate, region, transformOf } = grouped({
			initial: 'layer-6',
			chosen: ['layer-6', 'layer-4'],
		});
		drag(region, [20, 20], [24, 20]);
		expect(onActivate).not.toHaveBeenCalled();
		expect(transformOf('layer-4')).toBe('translate(4 0)');
		expect(transformOf('layer-6')).toBe('translate(4 0)');
		expect(transformOf('layer-2')).toBeNull();
	});

	it('moves the group under it that may move where a locked layer keeps the outer one, and says nothing', () => {
		const { onActivate, onNotify, region, transformOf } = grouped({
			more: '<g id="layer-7" draw:kind="vector" draw:name="Sketch" draw:locked="true"/>',
		});
		drag(region, [20, 20], [24, 20]);
		expect(onActivate.mock.calls).toEqual([['layer-3']]);
		expect(transformOf('layer-3')).toBe('translate(4 0)');
		expect(transformOf('layer-2')).toBeNull();
		expect(onNotify).not.toHaveBeenCalled();
	});

	it('resizes what is selected from a handle of its box, and keeps the active layer', () => {
		const { editor, selection, onActivate, region, transformOf } = grouped({
			initial: 'layer-4',
		});
		const inner = editor.root.querySelector('#inner');
		if (inner === null) throw new Error('the drawing has its rect');
		act(() => {
			selection.elements.set([inner]);
		});
		drag(region, [30, 30], [40, 40]);
		expect(onActivate).not.toHaveBeenCalled();
		expect(transformOf('layer-2')).toBeNull();
		expect(transformOf('inner')).not.toBeNull();
		expect(selection.elements.get()).toEqual([inner]);
	});
});

const boxesIn = (container: HTMLElement): readonly string[] =>
	[
		...container.querySelectorAll(
			'.viewport-overlay [data-draw-selection] > rect:not([data-handle])'
		),
	].map((rect) => ['x', 'y', 'width', 'height'].map((name) => rect.getAttribute(name)).join(' '));

const hoverAt = (target: EventTarget, clientX: number, clientY: number): void => {
	fire(
		target,
		new PointerEvent('pointermove', {
			bubbles: true,
			pointerId: 1,
			pointerType: 'mouse',
			isPrimary: true,
			button: -1,
			buttons: 0,
			clientX,
			clientY,
		})
	);
};

const AREA: Region = { path: 'M 90 0 L 100 0 L 100 10 L 90 10 Z', inverted: false, feather: 0 };

describe('A selection on a layer no longer active', () => {
	it('moves to what an Auto-select press on another vector layer is on, which the same drag moves', () => {
		const { selection, onActivate, region, element, container } = setup({ initial: 'layer-3' });
		fire(region, pointer('pointerdown', 90, 40, { at: 0 }));
		fire(region, pointer('pointerup', 90, 40, { at: 50 }));
		expect(selection.elements.get()).toEqual([element('ground')]);
		expect(boxesIn(container)).toEqual(['0 0 100 90']);
		drag(region, [70, 70], [75, 72], { at: 1000 });
		expect(onActivate.mock.calls).toEqual([['layer-1'], ['layer-3']]);
		expect(selection.elements.get()).toEqual([element('card')]);
		expect(element('card').getAttribute('transform')).toBe('matrix(1 0 0 1 5 2)');
		expect(element('ground').hasAttribute('transform')).toBe(false);
		expect(boxesIn(container)).toEqual(['65 62 20 20']);
	});

	it('lets go of the element and its box when an Auto-select press picks a raster layer, and keeps the area', () => {
		const { selection, onActivate, region, element, container } = setup({ initial: 'layer-3' });
		fire(region, pointer('pointerdown', 70, 70, { at: 0 }));
		fire(region, pointer('pointerup', 70, 70, { at: 50 }));
		expect(selection.elements.get()).toEqual([element('card')]);
		expect(boxesIn(container)).toEqual(['60 60 20 20']);
		act(() => {
			selection.region.set(AREA);
		});
		fire(region, pointer('pointerdown', 20, 50, { at: 1000 }));
		expect(onActivate.mock.calls).toEqual([['layer-2']]);
		expect(selection.elements.get()).toEqual([]);
		expect(boxesIn(container)).toEqual([]);
		expect(selection.region.get()).toBe(AREA);
		fire(region, pointer('pointermove', 26, 47, { at: 1010 }));
		fire(region, pointer('pointerup', 26, 47, { at: 1020 }));
		hoverAt(region, 70, 70);
		expect(boxesIn(container)).toEqual([]);
		expect(element('card').hasAttribute('transform')).toBe(false);
	});
});

const mount = (layerId: string, scene: string = SCENE(leftHalf())) => {
	const editor = open(scene);
	const selection = createViewportSelection();
	const viewport = (id: string) => (
		<Viewport
			document={editor}
			tool={toolById('select') as Tool}
			options={DEFAULT_TOOL_OPTIONS}
			layerId={id}
			selection={selection}
			onColor={noop}
			onNotify={noop}
			onActivateLayer={noop}
		/>
	);
	const utils = render(viewport(layerId));
	const region = utils.getByRole('region', { name: t('editor.panes.canvas') });
	const element = (id: string): Element => {
		const found = editor.root.querySelector(`[id="${id}"]`);
		if (found === null) throw new Error(`the drawing has #${id}`);
		return found;
	};
	return {
		...utils,
		editor,
		selection,
		region,
		element,
		activate: (id: string) => {
			utils.rerender(viewport(id));
		},
	};
};

describe('A selection when the frame makes another layer active', () => {
	it('lets go of the element and its box on a press on another layer’s row, and keeps the area', () => {
		const { selection, region, element, container, activate } = mount('layer-3');
		fire(region, pointer('pointerdown', 70, 70));
		fire(region, pointer('pointerup', 70, 70));
		expect(selection.elements.get()).toEqual([element('card')]);
		expect(boxesIn(container)).toEqual(['60 60 20 20']);
		act(() => {
			selection.region.set(AREA);
		});
		activate('layer-1');
		expect(selection.elements.get()).toEqual([]);
		expect(boxesIn(container)).toEqual([]);
		hoverAt(region, 70, 70);
		expect(boxesIn(container)).toEqual([]);
		expect(selection.region.get()).toBe(AREA);
		activate('layer-3');
		hoverAt(region, 72, 72);
		expect(selection.elements.get()).toEqual([]);
		expect(boxesIn(container)).toEqual([]);
	});
});

const selectAllKey = (): KeyboardEvent =>
	new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, metaKey: true, bubbles: true });

describe('A selection on a hidden layer', () => {
	const hide = (editor: EditorDocument, id: string, hidden: boolean): void => {
		act(() => {
			editor.execute(setLayerHidden(id, hidden));
		});
	};

	it('stays selected with no box while its layer is hidden, and shows its box again with the layer', () => {
		const { editor, selection, region, element, container } = mount('layer-3');
		fire(region, pointer('pointerdown', 70, 70));
		fire(region, pointer('pointerup', 70, 70));
		expect(boxesIn(container)).toEqual(['60 60 20 20']);
		hide(editor, 'layer-3', true);
		expect(selection.elements.get()).toEqual([element('card')]);
		expect(boxesIn(container)).toEqual([]);
		hoverAt(region, 70, 70);
		expect(boxesIn(container)).toEqual([]);
		hide(editor, 'layer-3', false);
		hoverAt(region, 72, 72);
		expect(selection.elements.get()).toEqual([element('card')]);
		expect(boxesIn(container)).toEqual(['60 60 20 20']);
		act(() => {
			editor.undo();
		});
		expect(boxesIn(container)).toEqual([]);
		act(() => {
			editor.redo();
		});
		hoverAt(region, 70, 70);
		expect(boxesIn(container)).toEqual(['60 60 20 20']);
	});

	it('draws no box for everything selected on a hidden layer, or on a layer in a hidden group', () => {
		const hidden = mount(
			'layer-3',
			SCENE(leftHalf()).replace('id="layer-3"', 'id="layer-3" display="none"')
		);
		fire(window, selectAllKey());
		expect(hidden.selection.elements.get()).toEqual([
			hidden.element('card'),
			hidden.element('word'),
		]);
		hoverAt(hidden.region, 70, 70);
		expect(boxesIn(hidden.container)).toEqual([]);
		hidden.unmount();
		const grouped = mount(
			'layer-2',
			[
				'<g id="layer-1" draw:kind="group" display="none">',
				'<g id="layer-2" draw:kind="vector"><rect id="inside" x="10" y="10" width="20" height="20"/></g>',
				'</g>',
			].join('\n')
		);
		fire(window, selectAllKey());
		expect(grouped.selection.elements.get()).toEqual([grouped.element('inside')]);
		hoverAt(grouped.region, 20, 20);
		expect(boxesIn(grouped.container)).toEqual([]);
		hide(grouped.editor, 'layer-1', false);
		hoverAt(grouped.region, 22, 22);
		expect(boxesIn(grouped.container)).toEqual(['10 10 20 20']);
	});

	it('keeps no handle out of sight from Auto-select, which picks the layer under it', () => {
		const editor = open(
			[
				'<g id="layer-1" draw:kind="vector" display="none"><rect id="small" x="10" y="10" width="20" height="20"/></g>',
				'<g id="layer-2" draw:kind="vector"><rect x="25" y="25" width="30" height="30"/></g>',
			].join('\n')
		);
		const small = editor.root.querySelector('#small');
		if (small === null) throw new Error('the drawing has its rect');
		expect(pickedAt(editor, 30, 30, { selected: [small] })).toBe('layer-2');
	});
});

const outlinesIn = (container: HTMLElement): number =>
	container.querySelectorAll('.viewport-overlay [data-draw-region-outline] > *').length;

const arrow = (key: string, shiftKey = false): KeyboardEvent =>
	new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });

describe('The move tool with several layers chosen', () => {
	type Chosen = Readonly<{
		initial: string;
		chosen: readonly string[];
		options?: ToolOptions;
		scene?: string;
	}>;

	const choose = ({ initial, chosen, options, scene }: Chosen) => {
		const editor = open(scene ?? SCENE(leftHalf()));
		const original = editor.text();
		const selection = createViewportSelection();
		const onActivate = vi.fn<(id: string) => void>();
		const onNotify = vi.fn<(message: string) => void>();
		const frame = (now: readonly string[]) => (
			<Frame
				editor={editor}
				options={options ?? DEFAULT_TOOL_OPTIONS}
				initial={initial}
				chosen={now}
				selection={selection}
				onActivate={onActivate}
				onNotify={onNotify}
			/>
		);
		const utils = render(frame(chosen));
		const region = utils.getByRole('region', { name: t('editor.panes.canvas') });
		const transformOf = (id: string): string | null =>
			editor.root.querySelector(`[id="${id}"]`)?.getAttribute('transform') ?? null;
		const rechoose = (now: readonly string[]): void => {
			utils.rerender(frame(now));
		};
		return {
			...utils,
			editor,
			original,
			selection,
			onActivate,
			onNotify,
			region,
			transformOf,
			rechoose,
		};
	};

	it('moves every one whole by one command, whatever the active layer’s kind, and leaves the area be', () => {
		const { editor, original, selection, onActivate, region, transformOf } = choose({
			initial: 'layer-2',
			chosen: ['layer-3', 'layer-2'],
		});
		act(() => {
			selection.region.set(AREA);
		});
		expect(region.style.cursor).toBe('default');
		drag(region, [20, 50], [26, 47]);
		expect(onActivate).not.toHaveBeenCalled();
		expect(transformOf('layer-2')).toBe('translate(6 -3)');
		expect(transformOf('layer-3')).toBe('translate(6 -3)');
		expect(transformOf('layer-1')).toBeNull();
		expect(selection.region.get()).toBe(AREA);
		act(() => {
			editor.undo();
		});
		expect(editor.snapshot().canUndo).toBe(false);
		expect(editor.text()).toBe(original);
	});

	it('keeps the choice where Auto-select picks one of them, and chooses another layer alone', () => {
		const { onActivate, region, transformOf } = choose({
			initial: 'layer-1',
			chosen: ['layer-3', 'layer-1'],
			options: ON,
		});
		drag(region, [70, 70], [75, 72]);
		expect(onActivate).not.toHaveBeenCalled();
		expect(transformOf('layer-1')).toBe('translate(5 2)');
		expect(transformOf('layer-3')).toBe('translate(5 2)');
		expect(transformOf('card')).toBeNull();
		drag(region, [20, 50], [26, 47], { at: 1000 });
		expect(onActivate.mock.calls).toEqual([['layer-2']]);
		expect(transformOf('layer-2')).toBe('translate(6 -3)');
		expect(transformOf('layer-1')).toBe('translate(5 2)');
	});

	it('keeps the choice where Auto-select picks a layer inside a chosen group, and moves the group', () => {
		const { onActivate, region, transformOf } = choose({
			initial: 'layer-3',
			chosen: ['layer-3', 'layer-1'],
			options: ON,
			scene: [
				'<g id="layer-1" draw:kind="group">',
				'<g id="layer-2" draw:kind="vector"><rect id="inside" x="10" y="10" width="20" height="20"/></g>',
				'</g>',
				'<g id="layer-3" draw:kind="vector"><rect x="60" y="60" width="20" height="20"/></g>',
			].join('\n'),
		});
		drag(region, [20, 20], [24, 20]);
		expect(onActivate).not.toHaveBeenCalled();
		expect(transformOf('layer-1')).toBe('translate(4 0)');
		expect(transformOf('layer-2')).toBeNull();
		expect(transformOf('layer-3')).toBe('translate(4 0)');
	});

	it('refuses the move for a locked one, and says so', () => {
		const { editor, onNotify, region, transformOf } = choose({
			initial: 'layer-3',
			chosen: ['layer-3', 'layer-2'],
			scene: SCENE(leftHalf(), ' draw:locked="true"'),
		});
		drag(region, [70, 70], [75, 72]);
		expect(onNotify).toHaveBeenCalledWith(t('layers.locked', { name: 'Photo' }));
		expect(transformOf('layer-3')).toBeNull();
		expect(editor.snapshot().canUndo).toBe(false);
	});

	it('nudges every one with the arrows, a unit or ten with Shift, each by one command', () => {
		const { editor, region, transformOf } = choose({
			initial: 'layer-3',
			chosen: ['layer-3', 'layer-1'],
		});
		const right = arrow('ArrowRight');
		fire(window, right);
		expect(right.defaultPrevented).toBe(true);
		fire(window, arrow('ArrowDown', true));
		expect(transformOf('layer-1')).toBe('translate(1 10)');
		expect(transformOf('layer-3')).toBe('translate(1 10)');
		expect(transformOf('layer-2')).toBeNull();
		act(() => {
			editor.undo();
		});
		expect(transformOf('layer-3')).toBe('translate(1 0)');
		expect(region.style.cursor).toBe('default');
	});

	it('nudges a group active alone whole, and a vector layer alone whole with nothing selected on it', () => {
		const grouped = choose({
			initial: 'layer-1',
			chosen: ['layer-1'],
			scene: [
				'<g id="layer-1" draw:kind="group">',
				'<g id="layer-2" draw:kind="vector"><rect x="10" y="10" width="20" height="20"/></g>',
				'</g>',
			].join('\n'),
		});
		fire(window, arrow('ArrowLeft'));
		expect(grouped.transformOf('layer-1')).toBe('translate(-1 0)');
		grouped.unmount();
		const single = choose({ initial: 'layer-3', chosen: ['layer-3'] });
		const left = arrow('ArrowLeft');
		fire(window, left);
		expect(left.defaultPrevented).toBe(true);
		expect(single.transformOf('layer-3')).toBe('translate(-1 0)');
	});

	it('lets go of the elements selected, and their box, as the choice grows past one layer', () => {
		const { selection, region, container, rechoose } = choose({
			initial: 'layer-3',
			chosen: ['layer-3'],
		});
		fire(region, pointer('pointerdown', 70, 70));
		fire(region, pointer('pointerup', 70, 70));
		expect(selection.elements.get()).toHaveLength(1);
		expect(boxesIn(container)).toEqual(['60 60 20 20']);
		rechoose(['layer-3', 'layer-1']);
		expect(selection.elements.get()).toEqual([]);
		expect(boxesIn(container)).toEqual([]);
		hoverAt(region, 70, 70);
		expect(boxesIn(container)).toEqual([]);
	});

	it('outlines what select all selects, with no handles, and lets go of it as the layers move', () => {
		const { selection, region, container, transformOf } = choose({
			initial: 'layer-3',
			chosen: ['layer-3', 'layer-1'],
		});
		fire(window, selectAllKey());
		expect(selection.elements.get()).toHaveLength(2);
		expect(boxesIn(container)).toEqual([]);
		expect(outlinesIn(container)).toBe(2);
		drag(region, [80, 80], [83, 80]);
		expect(transformOf('layer-3')).toBe('translate(3 0)');
		expect(selection.elements.get()).toEqual([]);
		expect(outlinesIn(container)).toBe(0);
	});
});

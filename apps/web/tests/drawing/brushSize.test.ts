import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorDocument } from '../../src/drawing/document/model.js';
import { rasterBehaviors } from '../../src/drawing/tools/raster/index.js';
import type { Rgba } from '../../src/drawing/tools/raster/pixels.js';
import {
	DEFAULT_TOOL_OPTIONS,
	type PointerSample,
	type ToolBehavior,
	type ToolContext,
	type ToolId,
	type ToolOptions,
} from '../../src/drawing/tools/types.js';
import {
	fakeOf,
	installFakeCanvas,
	pictureAt,
	registerPicture,
	uninstallFakeCanvas,
} from './fakeCanvas.js';
import {
	hrefOf,
	indented,
	layerOf,
	openDrawing,
	rasterLayer,
	screenCanvas,
	screenOf,
	toolContext,
	VECTOR_LAYER,
} from './support/tools.js';

const space = vi.hoisted(() => ({ scale: 1 }));
vi.mock('../../src/drawing/tools/raster/space.js', () => ({
	toLocal: (_layer: unknown, _root: unknown, x: number, y: number) => [
		x / space.scale,
		y / space.scale,
	],
	moveInParent: (_layer: unknown, _root: unknown, dx: number, dy: number) => [dx, dy],
}));

const open = (picture: string): EditorDocument =>
	openDrawing(
		indented(VECTOR_LAYER, rasterLayer({ attributes: ' transform="scale(2)"', picture })),
		{ width: 80, height: 60 }
	);

const RED: Rgba = [255, 0, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const CLEAR = [0, 0, 0, 0];

type Fake = Readonly<{
	context: ToolContext;
	document: EditorDocument;
	at: (x: number, y: number) => number[];
}>;

const createFake = (picture: string, options: Partial<ToolOptions> = {}): Fake => {
	const opened = open(picture);
	const context = toolContext(opened, {
		layer: layerOf(opened, 'layer-2'),
		options: { ...DEFAULT_TOOL_OPTIONS, ...options },
		screen: screenOf(screenCanvas({ width: 80, height: 60 })),
	});
	return { context, document: opened, at: (x, y) => pictureAt(hrefOf(opened), x, y) };
};

const sampleAt = (x: number, y: number): PointerSample => ({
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
});

const tool = (id: ToolId): ToolBehavior => {
	const behavior = rasterBehaviors[id];
	if (behavior === undefined) throw new Error(`no raster ${id}`);
	return behavior;
};

const click = (behavior: ToolBehavior, context: ToolContext, x: number, y: number): void => {
	behavior.begin(context, sampleAt(x, y));
	behavior.end(context, sampleAt(x, y));
};

const HARD = { size: 10, hardness: 1, opacity: 1, pressure: false } as const;

beforeEach(() => {
	installFakeCanvas();
	space.scale = 2;
});
afterEach(() => {
	uninstallFakeCanvas();
});

describe('a size on a scaled layer', () => {
	it.each(['brush', 'pencil'] as const)(
		'is the %s’s in the drawing’s units: a dab covers half as many of the layer’s pixels',
		async (id) => {
			const fake = createFake(
				registerPicture(40, 30, () => [0, 0, 0, 0]),
				{
					...HARD,
					fill: '#0000ff',
					stroke: '#0000ff',
				}
			);
			click(tool(id), fake.context, 40, 30);
			await fake.document.settle();
			expect(fake.at(21, 15)).toEqual([...BLUE]);
			expect(fake.at(18, 15)).toEqual([...BLUE]);
			expect(fake.at(23, 15)).toEqual(CLEAR);
			expect(fake.at(16, 15)).toEqual(CLEAR);
			expect(fake.at(20, 12)).toEqual(CLEAR);
		}
	);

	it('is the eraser’s in the drawing’s units', async () => {
		const fake = createFake(
			registerPicture(40, 30, () => RED),
			HARD
		);
		click(tool('eraser'), fake.context, 40, 30);
		await fake.document.settle();
		expect(fake.at(21, 15)).toEqual(CLEAR);
		expect(fake.at(23, 15)).toEqual([...RED]);
		expect(fake.at(20, 12)).toEqual([...RED]);
	});

	it('shows the live stroke on the screen as it will land', () => {
		const fake = createFake(
			registerPicture(40, 30, () => [0, 0, 0, 0]),
			{
				...HARD,
				stroke: '#0000ff',
			}
		);
		tool('pencil').begin(fake.context, sampleAt(40, 30));
		const screen = fakeOf(fake.context.screen.canvas);
		expect(screen.at(44, 30)).toEqual([...BLUE]);
		expect(screen.at(46, 30)).toEqual(CLEAR);
		tool('pencil').cancel(fake.context);
	});

	it('is the smudge’s in the drawing’s units: a dab reaches half as many of the layer’s rows', async () => {
		const fake = createFake(
			registerPicture(40, 30, (x) => (x < 20 ? RED : BLUE)),
			{ size: 8, hardness: 1, strength: 0.8 }
		);
		const smudge = tool('smudge');
		smudge.begin(fake.context, sampleAt(32, 31));
		[36, 40, 44, 48].forEach((x) => smudge.move(fake.context, sampleAt(x, 31)));
		smudge.end(fake.context, sampleAt(48, 31));
		await fake.document.settle();
		expect(fake.at(21, 15)).not.toEqual([...BLUE]);
		expect(fake.at(21, 12)).toEqual([...BLUE]);
		expect(fake.at(22, 18)).toEqual([...BLUE]);
	});
});

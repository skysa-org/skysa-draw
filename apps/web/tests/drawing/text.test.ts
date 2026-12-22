import { emptyDrawing, SVG_NAMESPACE } from '@skysa/draw-core';
import { fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorDocument, LayerInfo } from '../../src/drawing/document/model.js';
import { editActionFor, isHandKey, isTyping, toolFor } from '../../src/drawing/keys.js';
import {
	DEFAULT_TOOL_OPTIONS,
	type PointerSample,
	type ToolContext,
	type ToolOptions,
} from '../../src/drawing/tools/types.js';
import { createText } from '../../src/drawing/tools/vector/text.js';
import { HIDDEN_TEXT_MARK, hideText } from '../../src/drawing/tools/vector/textHide.js';
import { shadowOf } from '../../src/drawing/viewport/shadow.js';
import { t } from '../../src/i18n/t.js';
import { attributesBut, expectOnCanvasAsWritten, PLACEMENTS } from './placements.js';
import {
	layerInfo,
	noop,
	recording,
	stubDocument,
	toolContext,
	viewportAt,
} from './support/tools.js';

vi.mock('../../src/drawing/document/commands.js', () => ({
	editLayer: (id: string, label: string, mutate: (layer: SVGGraphicsElement) => void) => ({
		label,
		bytes: 0,
		apply: (root: SVGSVGElement) => {
			const layer = root.querySelector(`[id="${id}"]`);
			if (layer !== null) mutate(layer as unknown as SVGGraphicsElement);
		},
		revert: () => undefined,
	}),
	wrapLooseLayer: (root: SVGSVGElement, id: string) => ({
		id: 'layer-9',
		label: 'layers.wrap',
		bytes: 0,
		apply: () => {
			const loose = root.querySelector(`[id="${id}"]`);
			if (loose === null) return;
			const g = root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
			g.setAttribute('id', 'layer-9');
			loose.replaceWith(g);
			g.appendChild(loose);
		},
		revert: () => undefined,
	}),
}));

const XML_NS = 'http://www.w3.org/XML/1998/namespace';

const createDrawing = (markup = '') => {
	const parsed = new DOMParser().parseFromString(emptyDrawing({ id: 'd-1' }), 'image/svg+xml');
	const root = parsed.documentElement as unknown as SVGSVGElement;
	const layer = parsed.getElementById('layer-1');
	if (layer === null) throw new Error('an empty drawing starts with layer-1');
	if (markup !== '') {
		const fragment = new DOMParser().parseFromString(
			`<g xmlns="${SVG_NAMESPACE}">${markup}</g>`,
			'image/svg+xml'
		).documentElement;
		[...fragment.childNodes].forEach((node) =>
			layer.appendChild(parsed.importNode(node, true))
		);
	}
	return { root, layer };
};

const hosts: HTMLElement[] = [];

afterEach(() => {
	hosts.splice(0).forEach((host) => host.remove());
});

const createHost = (): HTMLElement => {
	const host = document.createElement('div');
	host.setAttribute('tabindex', '0');
	document.body.append(host);
	hosts.push(host);
	return host;
};

type View = Readonly<{ scale: number; tx: number; ty: number; ratio: number }>;

type FakeSetup = Readonly<{
	layers?: LayerInfo[];
	active?: LayerInfo | undefined;
	options?: Partial<ToolOptions>;
	view?: View;
	host?: HTMLElement;
}>;

const createFake = (root: SVGSVGElement, setup: FakeSetup = {}) => {
	const layers = setup.layers ?? [layerInfo('layer-1')];
	const active = 'active' in setup ? setup.active : layers[0];
	const view = setup.view ?? { scale: 1, tx: 0, ty: 0, ratio: 1 };
	const notices: string[] = [];
	const { document: editor, labels } = recording(
		stubDocument(root, layers, {
			layer: (id) =>
				(root.querySelector(`[id="${id}"]`) as unknown as SVGGraphicsElement | null) ??
				undefined,
		})
	);
	const host = setup.host ?? createHost();
	const context = toolContext(editor, {
		layer: active,
		options: { ...DEFAULT_TOOL_OPTIONS, ...setup.options },
		screen: {
			canvas: document.createElement('canvas'),
			toScreen: (x, y) => [
				(x * view.scale + view.tx) * view.ratio,
				(y * view.scale + view.ty) * view.ratio,
			],
			pixelRatio: view.ratio,
		},
		viewport: viewportAt(view.scale),
		host,
		notify: (message) => notices.push(message),
	});
	return { context, labels, notices, host };
};

const at = (x: number, y: number): PointerSample => ({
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

const click = (tool: ReturnType<typeof createText>, context: ToolContext, x: number, y: number) => {
	tool.begin(context, at(x, y));
	tool.end(context, at(x, y));
};

const fieldIn = (host: HTMLElement): HTMLTextAreaElement | null => host.querySelector('textarea');

const openField = (host: HTMLElement): HTMLTextAreaElement => {
	const field = fieldIn(host);
	if (field === null) throw new Error('no field is open');
	return field;
};

const type = (field: HTMLTextAreaElement, value: string): void => {
	field.value = value;
	fireEvent.input(field);
};

const textsIn = (layer: Element): Element[] =>
	[...layer.children].filter((child) => child.localName === 'text');

describe('the text tool on a vector layer', () => {
	it('opens a focused, labeled field where the click was, in the size and color the text will have', () => {
		const { root } = createDrawing();
		const { context, host, labels } = createFake(root, {
			options: { fontSize: 40, fill: '#ff0000' },
			view: { scale: 2, tx: 30, ty: 20, ratio: 2 },
		});
		click(createText(), context, 100, 50);
		const field = openField(host);
		expect(field.parentElement).toBe(host);
		expect(document.activeElement).toBe(field);
		expect(field.getAttribute('aria-label')).toBe(t('text.field'));
		expect(field.getAttribute('class')).toBe('text-field');
		expect(field.style.fontSize).toBe('80px');
		expect(field.style.left).toBe('230px');
		expect(Number.parseFloat(field.style.top)).toBeCloseTo(120 - 0.95 * 80);
		expect(field.style.color).toBe('rgb(255, 0, 0)');
		expect(field.style.lineHeight).toBe('1.2');
		expect(field.value).toBe('');
		expect(labels).toEqual([]);
	});

	it('sets a text smaller than a phone will type in at the floor, and scales it down to size', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root, {
			options: { fontSize: 20 },
			view: { scale: 0.4, tx: 0, ty: 0, ratio: 1 },
		});
		click(createText(), context, 10, 10);
		const field = openField(host);
		expect(field.style.fontSize).toBe('16px');
		expect(field.style.transform).toBe('scale(0.5)');
	});

	it('types a new text in the face it is written in', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root);
		host.style.fontFamily = 'Inter';
		click(createText(), context, 10, 10);
		expect(openField(host).style.fontFamily).toBe('sans-serif');
	});

	it('writes what is typed on Escape as one <text>, at the click, in the options, through one command', () => {
		const { root, layer } = createDrawing();
		const { context, host, labels } = createFake(root, {
			options: { fontSize: 32, fill: '#123456' },
		});
		click(createText(), context, 120.456, 80.004);
		const field = openField(host);
		type(field, 'Hello  world');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		const [text, ...others] = textsIn(layer);
		expect(others).toEqual([]);
		expect(text?.getAttribute('x')).toBe('120.46');
		expect(text?.getAttribute('y')).toBe('80');
		expect(text?.getAttribute('font-size')).toBe('32');
		expect(text?.getAttribute('font-family')).toBe('sans-serif');
		expect(text?.getAttribute('fill')).toBe('#123456');
		expect(text?.getAttributeNS(XML_NS, 'space')).toBe('preserve');
		expect(text?.textContent).toBe('Hello  world');
		expect(text?.children).toHaveLength(0);
		expect(fieldIn(host)).toBeNull();
		expect(document.activeElement).toBe(host);
	});

	it('writes each line after the first as a tspan at the same x, a line height down', () => {
		const { root, layer } = createDrawing();
		const { context, host } = createFake(root);
		click(createText(), context, 10, 20);
		type(openField(host), 'one\ntwo\n\nfour\n\n');
		fireEvent.keyDown(openField(host), { key: 'Enter', ctrlKey: true });
		const [text] = textsIn(layer);
		const serialized = new XMLSerializer().serializeToString(text as Element);
		expect(serialized).toContain(
			'>one<tspan x="10" dy="1.2em">two</tspan><tspan x="10" dy="2.4em">four</tspan></text>'
		);
	});

	it('finishes on Ctrl or ⌘ with Enter, and leaves a bare Enter to the field', () => {
		const { root, layer } = createDrawing();
		const { context, host } = createFake(root);
		click(createText(), context, 10, 20);
		const field = openField(host);
		type(field, 'a');
		expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(true);
		expect(fieldIn(host)).toBe(field);
		fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
		expect(fieldIn(host)).toBeNull();
		expect(textsIn(layer)).toHaveLength(1);
	});

	it('leaves Escape to an input method that is composing', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root);
		click(createText(), context, 10, 20);
		fireEvent.keyDown(openField(host), { key: 'Escape', isComposing: true });
		expect(fieldIn(host)).not.toBeNull();
	});

	it('writes nothing for a field left empty or blank, and leaves no field', () => {
		const { root, layer } = createDrawing();
		const { context, host, labels } = createFake(root);
		const tool = createText();
		click(tool, context, 10, 20);
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		click(tool, context, 10, 20);
		type(openField(host), '  \n ');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(labels).toEqual([]);
		expect(textsIn(layer)).toEqual([]);
		expect(fieldIn(host)).toBeNull();
	});

	it('stores < and & as words, never as markup', () => {
		const { root, layer } = createDrawing();
		const { context, host } = createFake(root);
		click(createText(), context, 10, 20);
		type(openField(host), '<b onclick="x()">&amp; 1 < 2</b>');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		const [text] = textsIn(layer);
		expect(text?.children).toHaveLength(0);
		expect(text?.textContent).toBe('<b onclick="x()">&amp; 1 < 2</b>');
		expect(new XMLSerializer().serializeToString(text as Element)).toContain(
			'&lt;b onclick="x()"&gt;&amp;amp; 1 &lt; 2&lt;/b&gt;'
		);
	});

	it('finishes when the focus goes elsewhere, but not when the window loses it', () => {
		const { root, layer } = createDrawing();
		const { context, host } = createFake(root);
		click(createText(), context, 10, 20);
		const field = openField(host);
		type(field, 'kept');
		field.dispatchEvent(new FocusEvent('blur'));
		expect(fieldIn(host)).toBe(field);
		field.blur();
		expect(fieldIn(host)).toBeNull();
		expect(textsIn(layer).map((text) => text.textContent)).toEqual(['kept']);
		expect(document.activeElement).toBe(document.body);
	});

	it('finishes on the next click on the canvas, which opens no other field', () => {
		const { root, layer } = createDrawing();
		const { context, host, labels } = createFake(root);
		const tool = createText();
		click(tool, context, 10, 20);
		type(openField(host), 'first');
		click(tool, context, 300, 300);
		expect(fieldIn(host)).toBeNull();
		expect(labels).toEqual(['tools.text']);
		click(tool, context, 300, 300);
		expect(fieldIn(host)).not.toBeNull();
		expect(textsIn(layer)).toHaveLength(1);
	});

	it('finishes the field on cancel, and writes it once', () => {
		const { root, layer } = createDrawing();
		const { context, host } = createFake(root);
		const tool = createText();
		click(tool, context, 10, 20);
		type(openField(host), 'typed');
		tool.cancel(context);
		expect(fieldIn(host)).toBeNull();
		expect(textsIn(layer).map((text) => text.textContent)).toEqual(['typed']);
		tool.cancel(context);
		expect(textsIn(layer)).toHaveLength(1);
	});

	it('opens the field as the pointer lifts, and none for a press a second finger canceled', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root);
		const tool = createText();
		tool.begin(context, at(10, 20));
		expect(fieldIn(host)).toBeNull();
		tool.cancel(context);
		tool.end(context, at(10, 20));
		expect(fieldIn(host)).toBeNull();
		tool.begin(context, at(10, 20));
		tool.end(context, at(10, 20));
		expect(fieldIn(host)).not.toBeNull();
	});

	it('writes at the options’ size on a scaled layer, as the field shows it', () => {
		const { root, layer } = createDrawing();
		layer.setAttribute('transform', 'translate(100 0) scale(2)');
		const { context, host } = createFake(root, { options: { fontSize: 10 } });
		click(createText(), context, 300, 50);
		const field = openField(host);
		expect(field.style.fontSize).toBe('16px');
		expect(field.style.transform).toBe('scale(0.625)');
		type(field, 'scaled');
		fireEvent.keyDown(field, { key: 'Escape' });
		const [text] = textsIn(layer);
		expect(text?.getAttribute('x')).toBe('300');
		expect(text?.getAttribute('y')).toBe('50');
		expect(text?.getAttribute('font-size')).toBe('10');
		expect(text?.getAttribute('transform')).toBe('matrix(0.5 0 0 0.5 -50 0)');
	});

	it('fills with the stroke color, else black, where the fill is none', () => {
		const { root, layer } = createDrawing();
		const { context, host } = createFake(root, {
			options: { fill: 'none', stroke: '#00ff00' },
		});
		click(createText(), context, 10, 20);
		type(openField(host), 'seen');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(textsIn(layer)[0]?.getAttribute('fill')).toBe('#00ff00');
	});

	it('edits a text of the layer in the same field, keeping its id and its other attributes', () => {
		const { root, layer } = createDrawing(
			'<rect x="0" y="0" width="500" height="500"/>' +
				'<text id="t-1" x="40" y="60" font-size="20" fill="#0000ff" class="title" transform="translate(5 5)">old<tspan x="40" dy="1.2em">words</tspan></text>'
		);
		const { context, host, labels } = createFake(root, {
			view: { scale: 1, tx: 0, ty: 0, ratio: 1 },
		});
		click(createText(), context, 50, 60);
		const field = openField(host);
		expect(field.value).toBe('old\nwords');
		expect(field.style.fontSize).toBe('20px');
		expect(field.style.left).toBe('45px');
		expect(field.style.color).toBe('rgb(0, 0, 255)');
		type(field, 'new\nlines here');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		const [text, ...others] = textsIn(layer);
		expect(others).toEqual([]);
		expect(text?.getAttribute('id')).toBe('t-1');
		expect(text?.getAttribute('class')).toBe('title');
		expect(text?.getAttribute('transform')).toBe('translate(5 5)');
		expect(text?.getAttribute('font-size')).toBe('20');
		expect(text?.getAttribute('fill')).toBe('#0000ff');
		expect(text?.getAttributeNS(XML_NS, 'space')).toBe('preserve');
		expect(new XMLSerializer().serializeToString(text as Element)).toContain(
			'>new<tspan x="40" dy="1.2em">lines here</tspan></text>'
		);
	});

	it('reads the lines Inkscape writes, a tspan placed at its own x and y for each', () => {
		const { root } = createDrawing(
			'<text x="40" y="60" style="font-size:20px">\n  <tspan x="40" y="60">first   line</tspan>\n  <tspan x="40" y="84"><tspan font-weight="bold">bold</tspan> second</tspan>\n</text>'
		);
		const { context, host } = createFake(root);
		click(createText(), context, 45, 55);
		expect(openField(host).value).toBe('first line\nbold second');
	});

	it.each([
		[
			'a first tspan that moves nothing',
			'<tspan x="40" dy="0">a</tspan><tspan x="40" dy="1.2em">b</tspan>',
			'a\nb',
		],
		[
			'a first tspan’s 0em, and its small shift',
			'<tspan x="40" dy="0em">a</tspan><tspan x="40" dy="24">b</tspan>',
			'a\nb',
		],
		[
			'the small shift a chart centers by',
			'<tspan x="40" y="60" dy="0.35em">a</tspan><tspan x="40" y="60" dy="1.45em">b</tspan>',
			'a\nb',
		],
		[
			'blank lines first, as the editor writes them',
			'<tspan x="40" dy="2.4em">a</tspan><tspan x="40" dy="1.2em">b</tspan>',
			'\n\na\nb',
		],
		['a first line moved down in user units', '<tspan x="40" dy="24px">a</tspan>', '\na'],
		[
			'lines by y with none between, whatever the size',
			'<tspan x="0" y="60">a</tspan><tspan x="0" y="180">b</tspan>',
			'a\nb',
		],
		[
			'lines written from the bottom up',
			'<tspan x="0" y="60">a</tspan><tspan x="0" y="36">b</tspan>',
			'a\nb',
		],
		[
			'a superscript and the way back',
			'a<tspan dy="-0.6em">2</tspan><tspan dy="0.6em">b</tspan><tspan x="40" dy="1.2em">c</tspan>',
			'a2b\nc',
		],
		[
			'a superscript in user units',
			'a<tspan dy="-12">2</tspan><tspan dy="12">b</tspan>',
			'a2b',
		],
		['a run moved along the line', 'a <tspan dx="4" dy="0">b</tspan>', 'a b'],
		['tight leading', 'a<tspan x="40" dy="0.4em">b</tspan>', 'a\nb'],
		['a unit it does not read', 'a<tspan x="40" dy="5%">b</tspan>', 'a\nb'],
	])('reads the lines where the baseline moves: %s', (_, words, lines) => {
		const { root } = createDrawing(`<text x="40" y="60" font-size="20">${words}</text>`);
		const { context, host } = createFake(root);
		click(createText(), context, 41, 60);
		expect(openField(host).value).toBe(lines);
	});

	it.each([
		[
			'small type a text says nothing of',
			'x="40" y="100"',
			'<tspan x="40" y="100" font-size="4px">One</tspan><tspan x="40" y="105" font-size="4px">Two</tspan>',
		],
		[
			'small type under a heading',
			'x="40" y="100" font-size="40"',
			'<tspan x="40" y="100">One</tspan><tspan x="40" y="119" font-size="14">Two</tspan>',
		],
		[
			'lines under half their size apart',
			'x="40" y="100" font-size="20"',
			'<tspan x="40" y="100">One</tspan><tspan x="40" y="109">Two</tspan>',
		],
		[
			'lines placed in millimetres',
			'font-size="20"',
			'<tspan x="10mm" y="20mm">One</tspan><tspan x="10mm" y="27mm">Two</tspan>',
		],
		[
			'lines placed in a unit it does not read',
			'x="40" y="100" font-size="20"',
			'<tspan x="40" y="20%">One</tspan><tspan x="40" y="25%">Two</tspan>',
		],
		[
			'a run whose characters are each set, the later ones lower',
			'x="40" y="100" font-size="20"',
			'One<tspan dy="0 24">Two</tspan>',
		],
		[
			'a run placed inside another, after bare words',
			'x="40" y="100" font-size="20"',
			'One<tspan dy="0"><tspan x="40" y="124">Two</tspan></tspan>',
		],
		[
			'small type moved down and not back',
			'x="40" y="100"',
			'<tspan font-size="4px">One</tspan><tspan font-size="4px" dy="5">Two</tspan>',
		],
		[
			'runs apart where nothing measures them',
			'x="40" y="100" font-size="20"',
			'<tspan x="40">One</tspan><tspan x="140">Two</tspan>',
		],
	])('keeps lines apart in the file through an edit: %s', (_, attributes, words) => {
		const { root, layer } = createDrawing(`<text ${attributes}>${words}</text>`);
		const { context, host } = createFake(root);
		const [text] = textsIn(layer);
		if (text === undefined) throw new Error('the drawing has a text');
		behaviorOf(createText()).edit(context, { element: text, at: { x: 0, y: 0 } });
		expect(openField(host).value).toBe('One\nTwo');
		type(openField(host), 'One\nTwoz');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(text.childNodes).toHaveLength(2);
		expect([...text.childNodes].map((node) => node.textContent)).toEqual(['One', 'Twoz']);
	});

	const measured = (text: Element, advance: number): void => {
		text.querySelectorAll('tspan').forEach((tspan) => {
			if (!tspan.hasAttribute('x') && tspan.querySelector('[x]') === null) return;
			const own = (name: 'x' | 'y'): number =>
				Number((tspan.querySelector(`[${name}]`) ?? tspan).getAttribute(name));
			const [x, y] = [own('x'), own('y')];
			Object.assign(tspan, {
				getNumberOfChars: () => tspan.textContent.length,
				getStartPositionOfChar: (index: number) => new DOMPoint(x + index * advance, y),
				getEndPositionOfChar: (index: number) => new DOMPoint(x + (index + 1) * advance, y),
			});
		});
	};

	it.each([
		[
			'a kerned run, which is one with the last',
			'<tspan x="0" y="60">T</tspan><tspan x="9" y="60">oday</tspan><tspan x="0" y="84">c</tspan>',
			'Today\nc',
		],
		[
			'a superscript set by x and y',
			'<tspan x="0" y="60">mc</tspan><tspan x="20" y="52" font-size="12">2</tspan><tspan x="30" y="60">b</tspan>',
			'mc2b',
		],
		[
			'a table’s cells, by x alone',
			'<tspan x="0">Name</tspan><tspan x="100">Age</tspan><tspan x="200">City</tspan>',
			'Name Age City',
		],
		[
			'words set apart by x',
			'<tspan x="0" y="60">To</tspan><tspan x="28" y="60">day is</tspan>',
			'To day is',
		],
		[
			'words that have their space',
			'<tspan x="0" y="60">To </tspan><tspan x="40" y="60">day</tspan>',
			'To day',
		],
		[
			'a run further along and a little lower',
			'<tspan x="0" y="60">a</tspan><tspan x="60" y="66">b</tspan>',
			'a\nb',
		],
		[
			'a run back over the last',
			'<tspan x="50" y="60">ab</tspan><tspan x="0" y="60">c</tspan>',
			'ab\nc',
		],
		[
			'a narrow line under another',
			'<tspan x="0" y="60">i</tspan><tspan x="0" y="67">j</tspan>',
			'i\nj',
		],
		[
			'a run set apart by an x inside it',
			'<tspan x="60" y="100">A</tspan><tspan y="100"><tspan x="160">B</tspan></tspan>',
			'A B',
		],
		[
			'a run set lower by a y inside it',
			'<tspan x="60" y="100">A</tspan><tspan dy="0"><tspan x="70" y="124">B</tspan></tspan>',
			'A\nB',
		],
		[
			'a run moved along by dx',
			'<tspan x="0">Name</tspan><tspan dx="50" dy="0">Age</tspan>',
			'Name Age',
		],
	])('reads by where the browser says a run ends: %s', (_, words, lines) => {
		const { root, layer } = createDrawing(`<text y="60" font-size="20">${words}</text>`);
		const { context, host } = createFake(root);
		const [text] = textsIn(layer);
		if (text === undefined) throw new Error('the drawing has a text');
		measured(text, 10);
		behaviorOf(createText()).edit(context, { element: text, at: { x: 0, y: 0 } });
		expect(openField(host).value).toBe(lines);
	});

	it('writes the first line back on the text’s own baseline after a first dy of 0', () => {
		const { root, layer } = createDrawing(
			'<text x="40" y="60" font-size="20"><tspan x="40" dy="0">a</tspan><tspan x="40" dy="24">b</tspan></text>'
		);
		const { context, host } = createFake(root);
		click(createText(), context, 41, 55);
		type(openField(host), 'a\nc');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(textsIn(layer)[0]?.innerHTML).toBe(
			'a<tspan xmlns="http://www.w3.org/2000/svg" x="40" dy="1.2em">c</tspan>'
		);
	});

	it('writes nothing for an edit that changed nothing', () => {
		const { root } = createDrawing('<text x="40" y="60" font-size="20">same</text>');
		const { context, host, labels } = createFake(root);
		click(createText(), context, 45, 55);
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(labels).toEqual([]);
	});

	it('takes away a text whose words were all deleted', () => {
		const { root, layer } = createDrawing(
			'<text x="40" y="60" font-size="20">gone</text><rect x="0" y="0" width="1" height="1"/>'
		);
		const { context, host, labels } = createFake(root);
		click(createText(), context, 45, 55);
		type(openField(host), '');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		expect(textsIn(layer)).toEqual([]);
		expect(layer.querySelector('rect')).not.toBeNull();
	});

	it('wraps a loose text in a layer of its own before it edits it', () => {
		const { root, layer } = createDrawing();
		layer.remove();
		const loose = root.ownerDocument.createElementNS(SVG_NAMESPACE, 'text');
		loose.setAttribute('id', 'layer-1');
		loose.setAttribute('x', '10');
		loose.setAttribute('y', '30');
		loose.append(root.ownerDocument.createTextNode('loose'));
		root.appendChild(loose);
		const info = layerInfo('layer-1', { loose: true });
		const { context, host, labels } = createFake(root, { layers: [info], active: info });
		click(createText(), context, 12, 25);
		expect(openField(host).value).toBe('loose');
		type(openField(host), 'wrapped');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(labels).toEqual(['layers.wrap', 'tools.text']);
		const g = root.ownerDocument.getElementById('layer-9');
		expect(g?.firstElementChild?.textContent).toBe('wrapped');
	});

	it('says why and opens no field on a locked or a hidden layer, or with none', () => {
		const { root } = createDrawing();
		const cases: [LayerInfo | undefined, string][] = [
			[layerInfo('layer-1', { locked: true }), t('layers.locked', { name: 'Layer 1' })],
			[layerInfo('layer-1', { hidden: true }), t('layers.hidden', { name: 'Layer 1' })],
			[undefined, t('layers.noneActive')],
		];
		cases.forEach(([active, message]) => {
			const { context, host, notices } = createFake(root, {
				layers: active === undefined ? [] : [active],
				active,
			});
			click(createText(), context, 10, 20);
			expect(notices).toEqual([message]);
			expect(fieldIn(host)).toBeNull();
		});
	});

	it('keeps a pointer in the field from the canvas, so it begins no stroke', () => {
		const onPointerDown = vi.fn();
		const { container } = render(createElement('div', { onPointerDown, tabIndex: 0 }));
		const host = container.firstElementChild as HTMLElement;
		const { root } = createDrawing();
		const { context } = createFake(root, { host });
		click(createText(), context, 10, 20);
		const field = openField(host);
		fireEvent.pointerDown(field);
		fireEvent.pointerUp(field);
		expect(onPointerDown).not.toHaveBeenCalled();
		fireEvent.pointerDown(host);
		expect(onPointerDown).toHaveBeenCalledOnce();
	});

	it('keeps the focus in the field when the canvas is pressed, and lets a press in the field place the caret', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root);
		click(createText(), context, 10, 20);
		const field = openField(host);
		expect(fireEvent.mouseDown(host)).toBe(false);
		expect(fireEvent.mouseDown(field)).toBe(true);
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(fireEvent.mouseDown(host)).toBe(true);
	});

	it('is typing to the keys the editor maps: no tool letter, no Delete, and Space is a space', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root);
		click(createText(), context, 10, 20);
		const field = openField(host);
		const key = (name: string) => ({
			key: name,
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
			altKey: false,
			target: field,
		});
		expect(isTyping(field)).toBe(true);
		expect(toolFor(key('t'), false)).toBeUndefined();
		expect(toolFor(key('v'), false)).toBeUndefined();
		expect(editActionFor(key('Delete'), false)).toBeUndefined();
		expect(editActionFor(key('x'), false)).toBeUndefined();
		expect(editActionFor(key(']'), false)).toBeUndefined();
		expect(isHandKey(key(' '))).toBe(false);
	});
});

const createOptions = () => {
	const region = document.createElement('div');
	region.setAttribute('data-tool-options', '');
	const slider = document.createElement('input');
	slider.setAttribute('type', 'range');
	const button = document.createElement('button');
	button.setAttribute('type', 'button');
	const hex = document.createElement('input');
	hex.setAttribute('type', 'text');
	region.append(slider, button, hex);
	document.body.append(region);
	hosts.push(region);
	return { region, slider, button, hex };
};

const createElsewhere = (): HTMLButtonElement => {
	const button = document.createElement('button');
	button.setAttribute('type', 'button');
	document.body.append(button);
	hosts.push(button);
	return button;
};

const withOptions = (context: ToolContext, options: Partial<ToolOptions>): ToolContext => ({
	...context,
	options: { ...context.options, ...options },
});

const behaviorOf = (tool: ReturnType<typeof createText>) => {
	const { optionsChanged, edit } = tool;
	if (optionsChanged === undefined || edit === undefined)
		throw new Error('the text tool has both');
	return { optionsChanged, edit };
};

describe('the text tool’s field and the tool’s options', () => {
	it('stays open with its selection while the focus is in the options, and finishes when it goes anywhere else', () => {
		const { root, layer } = createDrawing();
		const { context, host, labels } = createFake(root);
		const { slider, hex } = createOptions();
		click(createText(), context, 10, 20);
		const field = openField(host);
		type(field, 'Hello world');
		field.setSelectionRange(6, 11, 'backward');
		slider.focus();
		expect(fieldIn(host)).toBe(field);
		expect(labels).toEqual([]);
		hex.focus();
		expect(fieldIn(host)).toBe(field);
		expect([field.selectionStart, field.selectionEnd]).toEqual([6, 11]);
		createElsewhere().focus();
		expect(fieldIn(host)).toBeNull();
		expect(textsIn(layer).map((text) => text.textContent)).toEqual(['Hello world']);
	});

	it('gives the focus back, selection and all, when a slider is let go or a button pressed', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root);
		const { slider, button } = createOptions();
		click(createText(), context, 10, 20);
		const field = openField(host);
		type(field, 'Hello world');
		field.setSelectionRange(0, 5, 'forward');
		fireEvent.pointerDown(slider);
		slider.focus();
		fireEvent.change(slider);
		expect(document.activeElement).toBe(field);
		expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([
			0,
			5,
			'forward',
		]);
		fireEvent.pointerDown(button);
		button.focus();
		fireEvent.click(button);
		expect(document.activeElement).toBe(field);
		expect([field.selectionStart, field.selectionEnd]).toEqual([0, 5]);
	});

	it('keeps the focus in a control worked by keys until Enter, which gives it back', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root);
		const { slider, hex } = createOptions();
		click(createText(), context, 10, 20);
		const field = openField(host);
		type(field, 'stepped');
		field.setSelectionRange(2, 4);
		slider.focus();
		fireEvent.keyDown(slider, { key: 'ArrowRight' });
		fireEvent.change(slider);
		expect(document.activeElement).toBe(slider);
		hex.focus();
		fireEvent.keyDown(hex, { key: '3' });
		fireEvent.change(hex);
		expect(document.activeElement).toBe(hex);
		fireEvent.keyDown(hex, { key: 'Enter' });
		expect(document.activeElement).toBe(hex);
		fireEvent.keyUp(hex, { key: 'Enter' });
		expect(document.activeElement).toBe(field);
		expect([field.selectionStart, field.selectionEnd]).toEqual([2, 4]);
		expect(fieldIn(host)).toBe(field);
	});

	it('stays open for a press in the options that takes no focus, as in Safari', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root);
		const { button } = createOptions();
		click(createText(), context, 10, 20);
		const field = openField(host);
		fireEvent.pointerDown(button);
		field.blur();
		expect(fieldIn(host)).toBe(field);
		fireEvent.click(button);
		expect(document.activeElement).toBe(field);
	});

	it('finishes on a press elsewhere while the focus is in the options, and leaves a press on the canvas to the tool', () => {
		const { root, layer } = createDrawing();
		const elsewhere = createFake(root);
		const { slider } = createOptions();
		const tool = createText();
		click(tool, elsewhere.context, 10, 20);
		type(openField(elsewhere.host), 'first');
		slider.focus();
		fireEvent.pointerDown(document.body);
		expect(fieldIn(elsewhere.host)).toBeNull();
		expect(elsewhere.labels).toEqual(['tools.text']);

		click(tool, elsewhere.context, 10, 60);
		type(openField(elsewhere.host), 'second');
		slider.focus();
		fireEvent.pointerDown(elsewhere.host);
		expect(fieldIn(elsewhere.host)).not.toBeNull();
		click(tool, elsewhere.context, 300, 300);
		expect(fieldIn(elsewhere.host)).toBeNull();
		expect(textsIn(layer).map((text) => text.textContent)).toEqual(['first', 'second']);
	});

	it('shows a size and a color chosen while typing a new text, and writes it in them', () => {
		const { root, layer } = createDrawing();
		const { context, host, labels } = createFake(root, {
			options: { fontSize: 40, fill: '#ff0000' },
			view: { scale: 2, tx: 0, ty: 0, ratio: 1 },
		});
		const tool = createText();
		click(tool, context, 10, 20);
		const field = openField(host);
		type(field, 'Bigger');
		behaviorOf(tool).optionsChanged(withOptions(context, { fontSize: 64, fill: '#00ff00' }));
		expect(fieldIn(host)).toBe(field);
		expect(field.style.fontSize).toBe('128px');
		expect(Number.parseFloat(field.style.top)).toBeCloseTo(40 - 0.95 * 128);
		expect(field.style.color).toBe('rgb(0, 255, 0)');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		const [text] = textsIn(layer);
		expect(text?.getAttribute('font-size')).toBe('64');
		expect(text?.getAttribute('fill')).toBe('#00ff00');
	});

	it('rewrites an edited text’s size in the same command as its words, throughout, keeping everything else', () => {
		const { root, layer } = createDrawing(
			'<text id="t-1" x="40" y="60" fill="#0000ff" class="title" style="font-size:20px;letter-spacing:1px">old<tspan x="40" dy="1.2em" font-size="12" style="fill:red">words</tspan></text>'
		);
		const { context, host, labels } = createFake(root);
		const tool = createText();
		click(tool, context, 45, 55);
		const field = openField(host);
		expect(field.style.fontSize).toBe('20px');
		behaviorOf(tool).optionsChanged(withOptions(context, { fontSize: 30 }));
		expect(field.style.fontSize).toBe('30px');
		expect(field.style.color).toBe('rgb(0, 0, 255)');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		const [text] = textsIn(layer);
		expect(text?.getAttribute('font-size')).toBe('30');
		expect(text?.getAttribute('style')).toBe('letter-spacing:1px');
		expect(text?.getAttribute('fill')).toBe('#0000ff');
		expect(text?.getAttribute('class')).toBe('title');
		expect(text?.getAttribute('id')).toBe('t-1');
		const tspan = text?.querySelector('tspan');
		expect(tspan?.hasAttribute('font-size')).toBe(false);
		expect(tspan?.getAttribute('style')).toBe('fill:red');
		expect(tspan?.textContent).toBe('words');
		expect(tspan?.getAttribute('dy')).toBe('1.2em');
	});

	it('rewrites an edited text’s fill and its words in one command, taking the fill out of its style', () => {
		const { root, layer } = createDrawing(
			'<text x="40" y="60" font-size="20" style="fill:#0000ff">old</text>'
		);
		const { context, host, labels } = createFake(root);
		const tool = createText();
		click(tool, context, 45, 55);
		const field = openField(host);
		type(field, 'new');
		behaviorOf(tool).optionsChanged(withOptions(context, { fill: '#123456' }));
		expect(field.style.color).toBe('rgb(18, 52, 86)');
		expect(field.style.fontSize).toBe('20px');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		const [text] = textsIn(layer);
		expect(text?.getAttribute('fill')).toBe('#123456');
		expect(text?.hasAttribute('style')).toBe(false);
		expect(text?.getAttribute('font-size')).toBe('20');
		expect(text?.textContent).toBe('new');
	});

	it('writes nothing for an edited text whose size was changed back to its own', () => {
		const { root } = createDrawing('<text x="40" y="60" font-size="20">same</text>');
		const { context, host, labels } = createFake(root);
		const tool = createText();
		click(tool, context, 45, 55);
		const { optionsChanged } = behaviorOf(tool);
		optionsChanged(withOptions(context, { fontSize: 33 }));
		optionsChanged(withOptions(context, { fontSize: 20 }));
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(labels).toEqual([]);
	});

	it('takes up no options with no field open, or for a field on another canvas', () => {
		const { root } = createDrawing();
		const { context, host } = createFake(root, { options: { fontSize: 40 } });
		const tool = createText();
		const { optionsChanged } = behaviorOf(tool);
		optionsChanged(withOptions(context, { fontSize: 10 }));
		click(tool, context, 10, 20);
		const field = openField(host);
		const other = createFake(root, { options: { fontSize: 10 } });
		optionsChanged(other.context);
		expect(field.style.fontSize).toBe('40px');
	});
});

describe('the text tool handed a text to edit', () => {
	afterEach(() => {
		Reflect.deleteProperty(document, 'caretPositionFromPoint');
	});

	it('opens the field on that text, its caret at the end where the browser cannot say where the press fell', () => {
		const { root, layer } = createDrawing(
			'<text x="40" y="60" font-size="20" fill="#0000ff">Hello</text>'
		);
		const { context, host, labels } = createFake(root);
		const tool = createText();
		const [text] = textsIn(layer);
		if (text === undefined) throw new Error('the drawing has a text');
		behaviorOf(tool).edit(context, { element: text, at: { x: 50, y: 55 } });
		const field = openField(host);
		expect(field.value).toBe('Hello');
		expect(document.activeElement).toBe(field);
		expect([field.selectionStart, field.selectionEnd]).toEqual([5, 5]);
		type(field, 'Hello there');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		expect(textsIn(layer).map((each) => each.textContent)).toEqual(['Hello there']);
	});

	it('puts the caret where the press was, as the browser reads the point', () => {
		const { root, layer } = createDrawing('<text x="40" y="60" font-size="20">Hello</text>');
		const { context, host } = createFake(root, {
			view: { scale: 2, tx: 10, ty: 20, ratio: 2 },
		});
		const caretPositionFromPoint = vi.fn((x: number, y: number) => ({
			offsetNode: host.querySelector('textarea'),
			offset: x > 0 && y > 0 ? 2 : 0,
		}));
		Object.defineProperty(document, 'caretPositionFromPoint', {
			configurable: true,
			value: caretPositionFromPoint,
		});
		const [text] = textsIn(layer);
		if (text === undefined) throw new Error('the drawing has a text');
		behaviorOf(createText()).edit(context, { element: text, at: { x: 50, y: 55 } });
		const field = openField(host);
		expect(caretPositionFromPoint).toHaveBeenCalledWith(110, 130);
		expect([field.selectionStart, field.selectionEnd]).toEqual([2, 2]);
	});

	it('opens nothing for an element that is not a text of the active layer', () => {
		const { root, layer } = createDrawing('<rect x="0" y="0" width="10" height="10"/>');
		const { context, host } = createFake(root);
		const { edit } = behaviorOf(createText());
		const rect = layer.querySelector('rect');
		if (rect === null) throw new Error('the drawing has a rect');
		edit(context, { element: rect, at: { x: 5, y: 5 } });
		const stray = root.ownerDocument.createElementNS(SVG_NAMESPACE, 'text');
		root.appendChild(stray);
		edit(context, { element: stray, at: { x: 5, y: 5 } });
		expect(fieldIn(host)).toBeNull();
	});
});

describe('the field’s baseline', () => {
	const layOut = (ascents: Readonly<Record<string, number>>, descent = 0.2) => {
		const measured: string[] = [];
		const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect');
		spy.mockImplementation(() => {
			const asked = spy.mock.contexts.at(-1) as Element;
			const line = asked.closest('div[style*="line-height"]');
			if (!(line instanceof HTMLElement)) return new DOMRect();
			const { fontFamily, fontSize, lineHeight } = line.style;
			const ascent = ascents[fontFamily] ?? 0;
			const size = Number.parseFloat(fontSize);
			const leading = (Number(lineHeight) - ascent - descent) / 2;
			if (asked === line) {
				measured.push(`${fontFamily} ${fontSize}`);
				return new DOMRect(0, 500, 0, Number(lineHeight) * size);
			}
			return asked.children.length > 0
				? new DOMRect(0, 500 + leading * size, 0, (ascent + descent) * size)
				: new DOMRect(0, 500 + (leading + ascent) * size, 0, 0);
		});
		return measured;
	};

	const topOf = (field: HTMLElement): number => Number.parseFloat(field.style.top);

	afterEach(() => {
		vi.restoreAllMocks();
		Reflect.deleteProperty(document, 'fonts');
	});

	it('is the face’s own, measured with the line’s half-leading, and leaves nothing behind', () => {
		const measured = layOut({ 'sans-serif': 0.7 });
		const { root } = createDrawing();
		const { context, host } = createFake(root, { options: { fontSize: 20 } });
		click(createText(), context, 40, 200);
		const field = openField(host);
		expect(measured).toEqual(['sans-serif 20px']);
		expect(topOf(field)).toBeCloseTo(200 - (0.15 + 0.7) * 20);
		expect(field.style.paddingBlock).toBe('0px');
		expect([...host.children]).toEqual([field]);
	});

	it('gives a face taller than the line the room it needs, so the field clips none of it', () => {
		layOut({ 'sans-serif': 1.6 });
		const { root } = createDrawing();
		const { context, host } = createFake(root, { options: { fontSize: 20 } });
		click(createText(), context, 40, 200);
		const field = openField(host);
		expect(Number.parseFloat(field.style.paddingBlock)).toBeCloseTo(0.3 * 20);
		expect(topOf(field)).toBeCloseTo(200 - 1.6 * 20);
	});

	it('is measured at the size the field is set at, and scaled down with a small text', () => {
		const measured = layOut({ 'sans-serif': 0.7 });
		const { root } = createDrawing();
		const { context, host } = createFake(root, { options: { fontSize: 8 } });
		click(createText(), context, 40, 200);
		expect(measured).toEqual(['sans-serif 16px']);
		expect(topOf(openField(host))).toBeCloseTo(200 - 0.85 * 8);
	});

	it('is measured again once a font finishes loading, until the field closes', () => {
		const fonts = new EventTarget();
		Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
		const ascents: Record<string, number> = { 'sans-serif': 0.7 };
		const measured = layOut(ascents);
		const { root } = createDrawing();
		const { context, host } = createFake(root, { options: { fontSize: 20 } });
		click(createText(), context, 40, 200);
		const field = openField(host);
		ascents['sans-serif'] = 0.9;
		fonts.dispatchEvent(new Event('loadingdone'));
		expect(topOf(field)).toBeCloseTo(200 - (0.05 + 0.9) * 20);
		fireEvent.keyDown(field, { key: 'Escape' });
		fonts.dispatchEvent(new Event('loadingdone'));
		expect(measured).toHaveLength(2);
	});
});

describe('the options an edited text shows', () => {
	const withSetOptions = (context: ToolContext) => {
		const setOptions = vi.fn<NonNullable<ToolContext['setOptions']>>();
		return { context: { ...context, setOptions }, setOptions };
	};

	it('puts the text’s own size and plain fill in the options as its field opens, and writes nothing for that', () => {
		const { root } = createDrawing(
			'<text x="40" y="60" font-size="20" fill="#00F">Hello</text>'
		);
		const fake = createFake(root, { options: { fontSize: 48, fill: '#ff0000' } });
		const { context, setOptions } = withSetOptions(fake.context);
		const tool = createText();
		click(tool, context, 45, 55);
		expect(setOptions).toHaveBeenCalledExactlyOnceWith({ fontSize: 20, fill: '#0000ff' });
		const field = openField(fake.host);
		behaviorOf(tool).optionsChanged(withOptions(context, { fontSize: 20, fill: '#0000ff' }));
		expect(field.style.fontSize).toBe('20px');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(fake.labels).toEqual([]);
	});

	it('gives the size seen on the canvas for a text its own transform and its layer’s scale, and writes the user’s back in the text’s own', () => {
		const { root, layer } = createDrawing(
			'<text x="10" y="20" font-size="10" transform="scale(2)">Hi</text>'
		);
		layer.setAttribute('transform', 'scale(3)');
		const fake = createFake(root);
		const { context, setOptions } = withSetOptions(fake.context);
		const tool = createText();
		click(tool, context, 65, 115);
		expect(setOptions).toHaveBeenCalledWith({ fontSize: 60, fill: '#000000' });
		const { optionsChanged } = behaviorOf(tool);
		const own = withOptions(context, { fontSize: 60, fill: '#000000' });
		optionsChanged(own);
		const field = openField(fake.host);
		expect(field.style.fontSize).toBe('60px');
		optionsChanged(withOptions(own, { fontSize: 30 }));
		expect(field.style.fontSize).toBe('30px');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(fake.labels).toEqual(['tools.text']);
		expect(textsIn(layer)[0]?.getAttribute('font-size')).toBe('5');
		expect(textsIn(layer)[0]?.hasAttribute('fill')).toBe(false);
	});

	it('leaves the fill out where it is not a plain color, and sets nothing for a new text', () => {
		const { root, layer } = createDrawing(
			'<text x="40" y="60" font-size="12.345" fill="url(#g)">Shaded</text>'
		);
		const fake = createFake(root);
		const { context, setOptions } = withSetOptions(fake.context);
		const tool = createText();
		click(tool, context, 45, 55);
		expect(setOptions).toHaveBeenCalledExactlyOnceWith({ fontSize: 12.35 });
		fireEvent.keyDown(openField(fake.host), { key: 'Escape' });
		click(tool, context, 300, 300);
		expect(setOptions).toHaveBeenCalledOnce();
		expect(textsIn(layer)[0]?.getAttribute('font-size')).toBe('12.345');
	});

	it('shows the words in a color that is seen: the element’s own for currentColor, and the stroke’s where the fill shows nothing', () => {
		const { root } = createDrawing(
			'<text x="40" y="60" font-size="20" fill="currentColor" color="rebeccapurple">Hello</text>' +
				'<text x="40" y="160" font-size="20" fill="transparent" stroke="red">Outlined</text>'
		);
		const fake = createFake(root);
		const { context, setOptions } = withSetOptions(fake.context);
		const tool = createText();
		click(tool, context, 45, 55);
		expect(setOptions).toHaveBeenLastCalledWith({ fontSize: 20, fill: '#663399' });
		expect(openField(fake.host).style.color).toBe('rebeccapurple');
		tool.cancel(context);
		click(tool, context, 45, 155);
		expect(openField(fake.host).style.color).toBe('red');
	});

	it('puts them in the options for a text handed to it too', () => {
		const { root, layer } = createDrawing('<text x="40" y="60" font-size="18">Hello</text>');
		const fake = createFake(root);
		const { context, setOptions } = withSetOptions(fake.context);
		const [text] = textsIn(layer);
		if (text === undefined) throw new Error('the drawing has a text');
		behaviorOf(createText()).edit(context, { element: text, at: { x: 45, y: 55 } });
		expect(setOptions).toHaveBeenCalledExactlyOnceWith({ fontSize: 18, fill: '#000000' });
	});
});

describe('the text a field is open on', () => {
	const mountIn = (host: HTMLElement, root: SVGSVGElement): ShadowRoot => {
		const mount = document.createElement('div');
		host.append(mount);
		const shadow = shadowOf(mount);
		shadow.append(root);
		return shadow;
	};

	const ruleIn = (shadow: ShadowRoot): Element | null =>
		shadow.querySelector(`[${HIDDEN_TEXT_MARK}]`);

	const hiddenBy = (shadow: ShadowRoot): Element[] => {
		const rule = ruleIn(shadow)?.textContent ?? '';
		return rule === '' ? [] : [...shadow.querySelectorAll(rule.slice(0, rule.indexOf(' {')))];
	};

	const withChanges = (context: ToolContext) => {
		const listeners = new Set<() => void>();
		const tell = (): void => {
			[...listeners].forEach((listener) => {
				listener();
			});
		};
		const changing: EditorDocument = {
			...context.document,
			execute: (command) => {
				context.document.execute(command);
				tell();
			},
			subscribe: (listener) => {
				listeners.add(listener);
				return () => {
					listeners.delete(listener);
				};
			},
		};
		const change = (mutate: () => void): void => {
			mutate();
			tell();
		};
		return { context: { ...context, document: changing }, listeners, change };
	};

	const TWO_TEXTS =
		'<rect x="0" y="0" width="10" height="10"/>' +
		'<text id="t-1" x="40" y="60" font-size="20">old<tspan x="40" dy="1.2em">words</tspan></text>' +
		'<text id="t-2" x="300" y="300" font-size="20">other</text>';

	const setUp = (markup = TWO_TEXTS) => {
		const drawing = createDrawing(markup);
		const fake = createFake(drawing.root);
		const shadow = mountIn(fake.host, drawing.root);
		const [first, second] = textsIn(drawing.layer);
		if (first === undefined || second === undefined)
			throw new Error('the drawing has two texts');
		return { ...drawing, ...fake, shadow, first, second, tool: createText() };
	};

	it('is hidden under the field by a rule beside the drawing, it and its lines and nothing else', () => {
		const { root, context, host, shadow, first, second, tool, labels } = setUp();
		const before = context.document.text();
		click(tool, context, 50, 60);
		expect(openField(host).value).toBe('old\nwords');
		const style = ruleIn(shadow);
		expect(style?.nextSibling).toBe(root);
		expect(style?.textContent).toContain('visibility: hidden !important');
		expect(hiddenBy(shadow)).toEqual([first, first.firstElementChild]);
		expect(getComputedStyle(first).visibility).toBe('hidden');
		expect(getComputedStyle(second).visibility).toBe('visible');
		expect(root.querySelector(`[${HIDDEN_TEXT_MARK}]`)).toBeNull();
		expect(context.document.text()).toBe(before);
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(ruleIn(shadow)).toBeNull();
		expect(getComputedStyle(first).visibility).toBe('visible');
		expect(labels).toEqual([]);
		expect(context.document.text()).toBe(before);
	});

	it('hides nothing for a new text', () => {
		const { context, host, shadow, tool } = setUp();
		click(tool, context, 200, 100);
		expect(fieldIn(host)).not.toBeNull();
		expect(ruleIn(shadow)).toBeNull();
	});

	it.each<
		[
			string,
			(
				tool: ReturnType<typeof createText>,
				context: ToolContext,
				field: HTMLTextAreaElement
			) => void,
		]
	>([
		['Escape', (_, __, field) => fireEvent.keyDown(field, { key: 'Escape' })],
		[
			'Ctrl with Enter',
			(_, __, field) => fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true }),
		],
		['the focus going elsewhere', (_, __, field) => field.blur()],
		['a press on the canvas', (tool, context) => click(tool, context, 200, 100)],
		['a cancel, as a switch of tools gives', (tool, context) => tool.cancel(context)],
	])('is shown again when the field closes by %s, and the edit written', (_, close) => {
		const { context, host, shadow, first, tool, labels } = setUp();
		click(tool, context, 50, 60);
		const field = openField(host);
		type(field, 'new');
		expect(hiddenBy(shadow)).toContain(first);
		close(tool, context, field);
		expect(fieldIn(host)).toBeNull();
		expect(ruleIn(shadow)).toBeNull();
		expect(labels).toEqual(['tools.text']);
		expect(context.document.text()).not.toContain('visibility');
	});

	it('is shown again, and the field finished, when the drawing leaves the viewport', async () => {
		const { root, context, host, shadow, tool, labels } = setUp();
		click(tool, context, 50, 60);
		type(openField(host), 'new');
		root.remove();
		await Promise.resolve();
		expect(fieldIn(host)).toBeNull();
		expect(ruleIn(shadow)).toBeNull();
		expect(labels).toEqual(['tools.text']);
		const next = createDrawing(TWO_TEXTS);
		shadow.append(next.root);
		await Promise.resolve();
		expect(ruleIn(shadow)).toBeNull();
	});

	it('moves to a text handed to the tool while a field is open', () => {
		const { context, host, shadow, second, tool } = setUp();
		click(tool, context, 50, 60);
		behaviorOf(tool).edit(context, { element: second, at: { x: 310, y: 295 } });
		expect(openField(host).value).toBe('other');
		expect(hiddenBy(shadow)).toEqual([second]);
		expect(shadow.querySelectorAll(`[${HIDDEN_TEXT_MARK}]`)).toHaveLength(1);
	});

	it('follows the text through a change that moves it, and writes it where it now is', () => {
		const fake = setUp();
		const { context, change } = withChanges(fake.context);
		const { root, host, shadow, tool, first, second, labels } = fake;
		click(tool, context, 50, 60);
		expect(hiddenBy(shadow)).toEqual([first, first.firstElementChild]);
		change(() => {
			fake.layer.prepend(root.ownerDocument.createElementNS(SVG_NAMESPACE, 'title'));
			fake.layer.querySelector('rect')?.remove();
		});
		expect(ruleIn(shadow)?.textContent).toContain(' > :nth-child(2), ');
		expect(hiddenBy(shadow)).toEqual([first, first.firstElementChild]);
		type(openField(host), 'moved');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		expect(first.textContent).toBe('moved');
		expect(second.textContent).toBe('other');
	});

	it('follows the text into a copy of its layer an undo puts in its place, even one that moves it', () => {
		const fake = setUp();
		const { context, change } = withChanges(fake.context);
		const { host, shadow, tool, labels } = fake;
		click(tool, context, 50, 60);
		const copy = fake.layer.cloneNode(true) as Element;
		const before = copy.ownerDocument.createElementNS(SVG_NAMESPACE, 'text');
		before.append('restored');
		copy.insertBefore(before, copy.querySelector('text'));
		change(() => {
			fake.layer.replaceWith(copy);
		});
		const [restored, copied, other] = textsIn(copy);
		expect(restored).toBe(before);
		expect(hiddenBy(shadow)).toEqual([copied, copied?.firstElementChild]);
		type(openField(host), 'kept');
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(labels).toEqual(['tools.text']);
		expect(textsIn(copy).map((text) => text.textContent)).toEqual([
			'restored',
			'kept',
			other?.textContent,
		]);
	});

	it('shows nothing hidden and writes nothing once the text is gone, over another or in its place', () => {
		const fake = setUp();
		const { context, change } = withChanges(fake.context);
		const { host, shadow, tool, first, second, labels } = fake;
		click(tool, context, 50, 60);
		type(openField(host), 'lost');
		change(() => {
			first.remove();
		});
		expect(ruleIn(shadow)).toBeNull();
		expect(fieldIn(host)).not.toBeNull();
		fireEvent.keyDown(openField(host), { key: 'Escape' });
		expect(fieldIn(host)).toBeNull();
		expect(labels).toEqual([]);
		expect(textsIn(fake.layer)).toEqual([second]);
		expect(second.textContent).toBe('other');
	});

	it('stops listening to the document once the field closes', () => {
		const fake = setUp();
		const { context, listeners } = withChanges(fake.context);
		click(fake.tool, context, 50, 60);
		expect(listeners.size).toBe(1);
		fireEvent.keyDown(openField(fake.host), { key: 'Escape' });
		expect(listeners.size).toBe(0);
	});

	it('hides a text of a layer nested in a group, by its own layer’s id', () => {
		const { root, layer } = createDrawing(
			'<rect x="0" y="0" width="10" height="10"/><text x="40" y="60" font-size="20">nested</text>'
		);
		const group = root.ownerDocument.createElementNS(SVG_NAMESPACE, 'g');
		group.setAttribute('id', 'group-1');
		layer.replaceWith(group);
		group.append(root.ownerDocument.createElementNS(SVG_NAMESPACE, 'rect'), layer);
		const info = layerInfo('layer-1', { parentId: 'group-1', depth: 1 });
		const { context, host } = createFake(root, {
			layers: [layerInfo('group-1', { kind: 'group' }), info],
			active: info,
		});
		const shadow = mountIn(host, root);
		click(createText(), context, 50, 55);
		expect(openField(host).value).toBe('nested');
		expect(ruleIn(shadow)?.textContent).toMatch(/^\[id="layer-1"\] > :nth-child\(2\), /);
		expect(hiddenBy(shadow)).toEqual(textsIn(layer));
	});

	it('names an element deeper in its layer child by child, and a layer’s id however it is spelled', () => {
		const { root, layer } = createDrawing(
			'<rect/><g><rect/><text>deep</text></g><text>shallow</text>'
		);
		layer.setAttribute('id', 'a "quoted" \\ id');
		const shadow = mountIn(createHost(), root);
		const deep = layer.querySelector('g > text');
		if (deep === null) throw new Error('the drawing has a text in a group');
		const hidden = hideText(root, noop);
		hidden.hide({ layer, element: deep });
		expect(ruleIn(shadow)?.textContent).toContain(' > :nth-child(2) > :nth-child(2), ');
		expect(hiddenBy(shadow)).toEqual([deep]);
		hidden.hide({ layer, element: layer });
		expect(hiddenBy(shadow)).toEqual([layer, ...layer.querySelectorAll('*')]);
		expect(shadow.querySelectorAll(`[${HIDDEN_TEXT_MARK}]`)).toHaveLength(1);
		hidden.hide(undefined);
		expect(ruleIn(shadow)).toBeNull();
		hidden.hide({ layer, element: deep });
		hidden.remove();
		expect(ruleIn(shadow)).toBeNull();
		hidden.hide({ layer, element: deep });
		expect(ruleIn(shadow)).toBeNull();
	});

	it('hides nothing where the root is not in a shadow root', () => {
		const { root, layer } = createDrawing('<text x="40" y="60" font-size="20">Hello</text>');
		const [text] = textsIn(layer);
		if (text === undefined) throw new Error('the drawing has a text');
		hideText(root, noop).hide({ layer, element: text });
		expect(document.querySelector(`[${HIDDEN_TEXT_MARK}]`)).toBeNull();
		const { context, host } = createFake(root);
		click(createText(), context, 50, 55);
		expect(openField(host).value).toBe('Hello');
		expect(document.querySelector(`[${HIDDEN_TEXT_MARK}]`)).toBeNull();
	});
});

describe('the text tool on a layer turned, flipped or scaled', () => {
	const options = { fontSize: 24, fill: '#123456' };

	const typedOn = (transform: string) => {
		const drawing = createDrawing();
		drawing.layer.setAttribute('transform', transform);
		const fake = createFake(drawing.root, { options });
		const tool = createText();
		click(tool, fake.context, 300, 200);
		const field = openField(fake.host);
		const look = { fontSize: field.style.fontSize, left: field.style.left };
		type(field, 'Upright');
		fireEvent.keyDown(field, { key: 'Escape' });
		const [text] = textsIn(drawing.layer);
		return { ...drawing, ...fake, tool, look, text };
	};

	describe.each(PLACEMENTS)('%s', (_, transform) => {
		it('writes the text upright at the click and the options’ size, as its field showed it', () => {
			const { look, labels, text } = typedOn(transform);
			expect(look).toEqual({ fontSize: '24px', left: '300px' });
			expect(labels).toEqual(['tools.text']);
			expect(attributesBut(text)).toMatchObject({
				x: '300',
				y: '200',
				'font-size': '24',
				fill: '#123456',
			});
			expect(text?.hasAttribute('transform')).toBe(true);
			expectOnCanvasAsWritten(text);
		});

		it('edits it in place, its field over it at its size, keeping its transform', () => {
			const { context, host, labels, layer, tool, text } = typedOn(transform);
			const written = text?.getAttribute('transform');
			const setOptions = vi.fn<NonNullable<ToolContext['setOptions']>>();
			click(tool, { ...context, setOptions }, 320, 190);
			expect(setOptions).toHaveBeenCalledExactlyOnceWith({ fontSize: 24, fill: '#123456' });
			const field = openField(host);
			expect(field.value).toBe('Upright');
			expect(Number.parseFloat(field.style.fontSize)).toBeCloseTo(24, 6);
			expect(Number.parseFloat(field.style.left)).toBeCloseTo(300, 3);
			expect(Number.parseFloat(field.style.top)).toBeCloseTo(200 - 0.95 * 24, 3);
			type(field, 'Upright still');
			fireEvent.keyDown(field, { key: 'Escape' });
			expect(labels).toEqual(['tools.text', 'tools.text']);
			const [edited, ...others] = textsIn(layer);
			expect(others).toEqual([]);
			expect(edited?.textContent).toBe('Upright still');
			expect(edited?.getAttribute('transform')).toBe(written);
			expect(edited?.getAttribute('font-size')).toBe('24');
			expectOnCanvasAsWritten(edited);
		});
	});

	it('writes in the layer’s numbers with no transform on a layer only moved, as ever', () => {
		const { look, text } = typedOn('translate(100 50)');
		expect(look).toEqual({ fontSize: '24px', left: '300px' });
		expect(text?.hasAttribute('transform')).toBe(false);
		expect(attributesBut(text)).toMatchObject({ x: '200', y: '150', 'font-size': '24' });
	});
});

import { DRAWING_NAMESPACE, SVG_NAMESPACE } from '@skysa/draw-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAdjustments } from '../../src/drawing/document/adjustments.js';
import { clipStateOf, clipToBelow, releaseClip } from '../../src/drawing/document/clip.js';
import { duplicateLayer, editLayer } from '../../src/drawing/document/commands.js';
import { describeLayers } from '../../src/drawing/document/describe.js';
import { groupLayer, ungroupLayer, ungroupProblem } from '../../src/drawing/document/groups.js';
import { giveLayerIds, layerById, layersOf } from '../../src/drawing/document/layers.js';
import {
	mergeDown,
	mergeProblem,
	rasterizeLayer,
	rasterizeProblem,
} from '../../src/drawing/document/merge.js';
import type { Command, EditorDocument } from '../../src/drawing/document/model.js';
import { openDocument } from '../../src/drawing/document/openDocument.js';
import { parseDrawing } from '../../src/drawing/document/sanitize.js';
import type * as Encode from '../../src/drawing/pictures/encode.js';

const render = vi.hoisted(() => ({
	texts: [] as string[],
	sizes: [] as (readonly [number, number])[],
	boxes: [] as unknown[],
	canvas: true,
}));

vi.mock('../../src/drawing/export/render.js', () => ({
	renderSvg: (
		text: string,
		box: unknown,
		width: number,
		height: number
	): Promise<HTMLCanvasElement | undefined> => {
		render.texts.push(text);
		render.boxes.push(box);
		render.sizes.push([width, height]);
		return Promise.resolve(render.canvas ? document.createElement('canvas') : undefined);
	},
}));

vi.mock('../../src/drawing/pictures/encode.js', async (importOriginal) => ({
	...(await importOriginal<typeof Encode>()),
	canvasToPng: () => Promise.resolve('data:image/png;base64,UkVOREVSRUQ='),
}));

const RENDERED = 'data:image/png;base64,UkVOREVSRUQ=';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

beforeEach(() => {
	render.texts.length = 0;
	render.sizes.length = 0;
	render.boxes.length = 0;
	render.canvas = true;
});

afterEach(() => {
	window.document.body.replaceChildren();
});

const DRAWING = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}" draw:id="d1" viewBox="0 0 100 80">
  <title>Harbor</title>
  <g id="layer-1" draw:kind="vector" draw:name="Sea" style="fill:red">
    <rect width="10" height="10"/>
  </g>
  <g id="layer-2" draw:kind="vector" opacity="0.5" transform="translate(5 5)">
    <circle r="3"/>
  </g>
  <g id="layer-3" draw:kind="raster">
    <image href="${PNG}" x="0" y="0" width="10" height="10" preserveAspectRatio="none"/>
  </g>
  <g id="layer-4" draw:kind="group" transform="translate(1 2)" style="display:inline">
    <g id="layer-5" draw:kind="vector"><path d="M0 0"/></g>
    <g id="layer-6" draw:kind="vector" transform="scale(2)"><path d="M1 1"/></g>
  </g>
</svg>
`;

const FOREIGN = `<svg xmlns="${SVG_NAMESPACE}" viewBox="0 0 10 10">
  <g id="a"><rect width="1" height="1"/></g>
  <g id="b"><rect width="2" height="2"/></g>
</svg>`;

const placements = ['in its own document', 'in the page'] as const;

const openRoot = (text: string, placement: (typeof placements)[number]): SVGSVGElement => {
	const parsed = parseDrawing(text);
	if (parsed === undefined) throw new Error('the test drawing parses');
	const root = parsed.documentElement as unknown as SVGSVGElement;
	giveLayerIds(root);
	if (placement === 'in the page') window.document.body.appendChild(root);
	return root;
};

const opened = (text = DRAWING): EditorDocument => {
	const document = openDocument(text);
	if (document === undefined) throw new Error('the test drawing opens');
	return document;
};

const roundTrips = (root: SVGSVGElement, command: Command): void => {
	const before = root.outerHTML;
	command.apply(root);
	const after = root.outerHTML;
	expect(after).not.toBe(before);
	command.revert(root);
	expect(root.outerHTML).toBe(before);
	command.apply(root);
	expect(root.outerHTML).toBe(after);
	command.revert(root);
	expect(root.outerHTML).toBe(before);
	command.apply(root);
};

const ids = (root: Element): readonly string[] => layersOf(root).map((layer) => layer.id);

describe.each(placements)('the layer operations, with the root %s', (placement) => {
	const root = (text = DRAWING): SVGSVGElement => openRoot(text, placement);

	describe('group', () => {
		it('puts the layer in a new group of its own, in its place', () => {
			const live = root();
			const command = groupLayer(live, 'layer-2');
			expect(command.id).toBe('layer-7');
			roundTrips(live, command);
			const layers = layersOf(live);
			expect(ids(live).slice(0, 3)).toEqual(['layer-1', 'layer-7', 'layer-2']);
			expect(layers.find((layer) => layer.id === 'layer-7')?.kind).toBe('group');
			expect(layers.find((layer) => layer.id === 'layer-2')).toMatchObject({
				depth: 1,
				parentId: 'layer-7',
			});
		});

		it('declares the app namespace on a file that has none, and takes it back', () => {
			const live = root(FOREIGN);
			roundTrips(live, groupLayer(live, 'a'));
			expect(layerById(live, 'layer-1')?.getAttributeNS(DRAWING_NAMESPACE, 'kind')).toBe(
				'group'
			);
		});
	});

	describe('ungroup', () => {
		it("puts the group's layers in its place, each with the group's transform before its own", () => {
			const live = root();
			roundTrips(live, ungroupLayer(live, 'layer-4'));
			expect(ids(live)).toEqual(['layer-1', 'layer-2', 'layer-3', 'layer-5', 'layer-6']);
			expect(layerById(live, 'layer-5')?.getAttribute('transform')).toBe('translate(1 2)');
			expect(layerById(live, 'layer-6')?.getAttribute('transform')).toBe(
				'translate(1 2) scale(2)'
			);
			expect(layersOf(live).every((layer) => layer.depth === 0)).toBe(true);
		});

		it('refuses a group whose look its layers would lose, and anything that is not a group', () => {
			const live = root(DRAWING.replace('style="display:inline"', 'opacity="0.4"'));
			expect(ungroupProblem(live, 'layer-4')).toBe('styled');
			expect(ungroupLayer(live, 'layer-4').bytes).toBe(0);
			expect(ungroupProblem(live, 'layer-1')).toBe('notGroup');
			const filled = root(DRAWING.replace('style="display:inline"', 'style="fill:blue"'));
			expect(ungroupProblem(filled, 'layer-4')).toBe('styled');
			expect(ungroupProblem(root(), 'layer-4')).toBeUndefined();
		});

		it('deletes a group with nothing in it', () => {
			const live = root(
				DRAWING.replace(
					/<g id="layer-5"[\s\S]*?<\/g>\n {4}<g id="layer-6"[\s\S]*?<\/g>/,
					''
				)
			);
			roundTrips(live, ungroupLayer(live, 'layer-4'));
			expect(layerById(live, 'layer-4')).toBeUndefined();
		});
	});

	describe('clip to the layer below', () => {
		it('masks the layer with a use of the one below, in a defs made after the title', () => {
			const live = root();
			const layer = (): Element | undefined => layerById(live, 'layer-2');
			roundTrips(live, clipToBelow(live, 'layer-2'));
			expect(layer()?.getAttribute('mask')).toBe('url(#clip-layer-2)');
			const mask = live.querySelector('defs > mask');
			expect(mask?.getAttribute('id')).toBe('clip-layer-2');
			expect(mask?.getAttribute('style')).toBe('mask-type:alpha');
			expect([...(mask?.children ?? [])].map((child) => child.localName)).toEqual(['use']);
			expect(mask?.firstElementChild?.getAttribute('href')).toBe('#layer-1');
			expect(live.children[1]?.localName).toBe('defs');
			expect(clipStateOf(live, layer() ?? live)).toBe('clipped');
			expect(describeLayers(live).find((each) => each.id === 'layer-2')?.clipped).toBe(true);
		});

		it('releases the clip, taking the mask away with the attribute', () => {
			const live = root();
			clipToBelow(live, 'layer-2').apply(live);
			const clipped = live.outerHTML;
			const release = releaseClip(live, 'layer-2');
			release.apply(live);
			expect(live.querySelector('mask')).toBeNull();
			expect(layerById(live, 'layer-2')?.hasAttribute('mask')).toBe(false);
			release.revert(live);
			expect(live.outerHTML).toBe(clipped);
		});

		it('keeps the mask a duplicate of the layer still uses', () => {
			const live = root();
			clipToBelow(live, 'layer-2').apply(live);
			duplicateLayer(live, 'layer-2').apply(live);
			releaseClip(live, 'layer-2').apply(live);
			expect(live.querySelector('mask')?.getAttribute('id')).toBe('clip-layer-2');
		});

		it('does nothing at the bottom, or on a layer masked by another tool', () => {
			const live = root();
			expect(clipToBelow(live, 'layer-1').bytes).toBe(0);
			const masked = root(DRAWING.replace('opacity="0.5"', 'mask="url(#theirs)"'));
			const command = clipToBelow(masked, 'layer-2');
			command.apply(masked);
			expect(command.bytes).toBe(0);
			expect(clipStateOf(masked, layerById(masked, 'layer-2') ?? masked)).toBe('foreign');
		});
	});
});

describe('the clip, as the file has it', () => {
	it('is a mask in a defs after the title, indented as the title is, the use undoing the layer’s move', () => {
		const document = opened();
		document.execute(clipToBelow(document.root, 'layer-2'));
		expect(document.text()).toContain(
			'<title>Harbor</title>\n  <defs><mask id="clip-layer-2" style="mask-type:alpha"><use href="#layer-1" transform="translate(-5 -5)"/></mask></defs>'
		);
		expect(document.text()).toContain(
			'opacity="0.5" transform="translate(5 5)" mask="url(#clip-layer-2)"'
		);
		expect(opened(document.text()).snapshot().layers[1]?.clipped).toBe(true);
	});
});

describe('merge down', () => {
	it('merges a vector layer onto a vector one, each side in a group with its own look', async () => {
		const document = opened();
		expect(await mergeDown(document, 'layer-2')).toBe('done');
		const merged = document.layer('layer-1');
		expect(document.layer('layer-2')).toBeUndefined();
		expect(merged?.getAttribute('style')).toBeNull();
		expect(merged?.getAttributeNS(DRAWING_NAMESPACE, 'name')).toBe('Sea');
		const [own, upper] = [...(merged?.children ?? [])];
		expect(own?.getAttribute('style')).toBe('fill:red');
		expect(own?.querySelector('rect')).not.toBeNull();
		expect(upper?.getAttribute('opacity')).toBe('0.5');
		expect(upper?.getAttribute('transform')).toBe('translate(5 5)');
		expect(upper?.querySelector('circle')).not.toBeNull();
		expect(render.texts).toHaveLength(0);
		document.undo();
		expect(document.text()).toBe(DRAWING);
		document.redo();
		expect(document.layer('layer-2')).toBeUndefined();
	});

	it('wraps a loose element below in a layer first, as one step', async () => {
		const text = DRAWING.replace(/<g id="layer-1"[\s\S]*?<\/g>/, '<path id="shore" d="M0 0"/>');
		const document = opened(text);
		expect(await mergeDown(document, 'layer-2')).toBe('done');
		const merged = document.layer('layer-7');
		expect(merged?.querySelector('#shore')).not.toBeNull();
		expect(merged?.querySelector('circle')).not.toBeNull();
		document.undo();
		expect(document.text()).toBe(text);
	});

	it('names why it will not merge: nothing below, a hidden layer, a locked one', () => {
		const document = opened();
		expect(mergeProblem(document.root, 'layer-1')).toBe('bottom');
		expect(mergeProblem(document.root, 'layer-5')).toBe('bottom');
		const hidden = opened(DRAWING.replace('opacity="0.5"', 'display="none"'));
		expect(mergeProblem(hidden.root, 'layer-2')).toBe('hidden');
		const locked = opened(DRAWING.replace('draw:name="Sea"', 'draw:locked="true"'));
		expect(mergeProblem(locked.root, 'layer-2')).toBe('locked');
		expect(mergeProblem(document.root, 'layer-2')).toBeUndefined();
	});

	it('renders a raster merge into one raster layer under the lower one’s id', async () => {
		const document = opened();
		expect(await mergeDown(document, 'layer-3')).toBe('done');
		expect(document.layer('layer-3')).toBeUndefined();
		const merged = document.layer('layer-2');
		expect(merged?.getAttributeNS(DRAWING_NAMESPACE, 'kind')).toBe('raster');
		expect(merged?.hasAttribute('opacity')).toBe(false);
		expect(merged?.hasAttribute('transform')).toBe(false);
		const image = merged?.querySelector('image');
		expect(image?.getAttribute('href')).toBe(RENDERED);
		expect(['x', 'y', 'width', 'height'].map((name) => image?.getAttribute(name))).toEqual([
			'0',
			'0',
			'100',
			'80',
		]);
		expect(image?.getAttribute('preserveAspectRatio')).toBe('none');
		expect(render.boxes[0]).toEqual({ x: 0, y: 0, width: 100, height: 80 });
		expect(render.sizes[0]).toEqual([100, 80]);
		expect(render.texts[0]).toContain('<circle r="3"/>');
		expect(render.texts[0]).toContain(PNG);
		expect(render.texts[0]).not.toContain('layer-1');
		document.undo();
		expect(document.text()).toBe(DRAWING);
		document.redo();
		expect(document.layer('layer-2')?.querySelector('image')?.getAttribute('href')).toBe(
			RENDERED
		);
	});
});

describe('rasterize', () => {
	it('keeps the id, name, opacity, blend and lock, and draws the transform into the pixels', async () => {
		const document = opened();
		expect(rasterizeProblem(document.root, 'layer-2')).toBeUndefined();
		expect(await rasterizeLayer(document, 'layer-2')).toBe('done');
		const raster = document.layer('layer-2');
		expect(raster?.getAttributeNS(DRAWING_NAMESPACE, 'kind')).toBe('raster');
		expect(raster?.getAttribute('opacity')).toBe('0.5');
		expect(raster?.hasAttribute('transform')).toBe(false);
		expect(raster?.querySelector('image')?.getAttribute('href')).toBe(RENDERED);
		expect(render.texts[0]).toContain('transform="translate(5 5)"');
		expect(render.texts[0]).not.toContain('opacity');
		document.undo();
		expect(document.text()).toBe(DRAWING);
	});

	it('draws a clip in with the layer it uses, and lets the clip and the filter go', async () => {
		const document = opened();
		document.execute(clipToBelow(document.root, 'layer-2'));
		document.execute(
			setAdjustments(document.root, 'layer-2', [{ kind: 'blur', values: { radius: 2 } }], 'x')
		);
		const adjusted = document.text();
		expect(await rasterizeLayer(document, 'layer-2')).toBe('done');
		expect(render.texts[0]).toMatch(/<defs><g id="layer-1"/);
		expect(document.root.querySelector('mask')).toBeNull();
		expect(document.root.querySelector('filter')).toBeNull();
		expect(document.layer('layer-2')?.hasAttribute('mask')).toBe(false);
		document.undo();
		expect(document.text()).toBe(adjusted);
	});

	it('lets an imported layer’s styles, mask and vector mask go once they are drawn in', async () => {
		const imported = DRAWING.replace(
			'<title>Harbor</title>',
			[
				'<title>Harbor</title>',
				'<defs><filter id="style-layer-3"><feOffset dx="1" dy="1"/></filter>',
				'<mask id="mask-layer-3"><rect width="5" height="5" fill="#fff"/></mask>',
				'<clipPath id="vector-mask-layer-3"><path d="M0 0 L5 0 L5 5Z"/></clipPath></defs>',
			].join('')
		).replace(
			`<g id="layer-3" draw:kind="raster">
    <image href="${PNG}"`,
			`<g id="layer-3" draw:kind="raster" filter="url(#style-layer-3)">
    <image mask="url(#mask-layer-3)" clip-path="url(#vector-mask-layer-3)" href="${PNG}"`
		);
		const document = opened(imported);
		expect(document.root.querySelectorAll('defs > *')).toHaveLength(3);
		expect(await mergeDown(document, 'layer-3')).toBe('done');
		expect(render.texts[0]).toContain('style-layer-3');
		expect(document.root.querySelector('filter, mask, clipPath')).toBeNull();
		document.undo();
		expect(document.text()).toBe(imported);
	});

	it('is not for a raster layer, nor a locked one', () => {
		const document = opened(DRAWING.replace('draw:name="Sea"', 'draw:locked="true"'));
		expect(rasterizeProblem(document.root, 'layer-3')).toBe('raster');
		expect(rasterizeProblem(document.root, 'layer-1')).toBe('locked');
	});

	const layerTwoOf = (inside: string, before = '', attributes = '') =>
		DRAWING.replace('<title>Harbor</title>', `<title>Harbor</title>${before}`)
			.replace('<g id="layer-2" ', `<g id="layer-2" ${attributes} `)
			.replace('<circle r="3"/>', inside)
			.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ');
	const FAR = 'https://pictures.example/a.png';
	const image = (href: string) => `<image href="${href}" width="9" height="9"/>`;

	it.each([
		['a picture', layerTwoOf(image(FAR))],
		['a picture by xlink', layerTwoOf(`<image xlink:href="${FAR}" width="9" height="9"/>`)],
		['a file beside the drawing', layerTwoOf(image('photo.png'))],
		['a picture in nested groups', layerTwoOf(`<g><g opacity="0.5">${image(FAR)}</g></g>`)],
		['a fill', layerTwoOf(`<rect fill="url(${FAR}#p)"/>`)],
		['a style', layerTwoOf(`<rect style="mask-image: url('${FAR}')"/>`)],
		['an escaped style', layerTwoOf(`<rect style="mask-image: \\75rl(${FAR})"/>`)],
		['an image-set', layerTwoOf(`<rect style='mask-image: image-set("a.png" 1x)'/>`)],
		['its own mask', layerTwoOf('<rect/>', '', `mask="url(${FAR}#m)"`)],
		[
			'a mask in the drawing that holds one',
			layerTwoOf(
				'<rect/>',
				`<defs><mask id="m">${image(FAR)}</mask></defs>`,
				'mask="url(#m)"'
			),
		],
		[
			'a filter a definition reaches',
			layerTwoOf(
				'<rect fill="url(#p)"/>',
				`<defs><filter id="f"><feImage href="${FAR}"/></filter><pattern id="p"><rect filter="url(#f)"/></pattern></defs>`
			),
		],
		[
			'a stylesheet of the drawing',
			layerTwoOf('<rect class="a"/>', `<style>.a{mask-image:url(${FAR})}</style>`),
		],
		[
			'a stylesheet, after an import in a comment',
			layerTwoOf(
				'<rect class="a"/>',
				`<style>/* @import url(x) */.a{mask-image:url(${FAR})}</style>`
			),
		],
		[
			'a mask named by its encoded id',
			layerTwoOf(
				'<rect mask="url(#c%C3%A9)"/>',
				`<defs><mask id="cé">${image(FAR)}</mask></defs>`
			),
		],
		['a font in a stylesheet of its own', layerTwoOf(`<style>@import "${FAR}";</style>`)],
	])('is refused where it would lose what the layer links as %s', async (_what, text) => {
		const document = opened(text);
		expect(await rasterizeLayer(document, 'layer-2')).toBe('linked');
		expect(render.texts).toEqual([]);
		expect(document.snapshot().dirty).toBe(false);
		expect(document.text()).toBe(text);
	});

	it.each([
		['a picture of its own bytes', layerTwoOf(image(PNG))],
		[
			'references inside the drawing',
			layerTwoOf(
				'<rect style="fill:url(&quot;#p&quot;)"/><use xlink:href="#layer-1"/>',
				`<defs><pattern id="p">${image(PNG)}</pattern></defs>`
			),
		],
		[
			'words that only look like links',
			layerTwoOf(
				`<rect aria-label="see url(${FAR})" data-name="url(a.png)"/><title>url(${FAR})</title>`
			),
		],
		[
			'a linked background on the root, which stays there',
			layerTwoOf('<rect/>').replace('<svg ', `<svg style="background:url(${FAR})" `),
		],
		[
			'an address in a comment',
			layerTwoOf('<rect/>', `<style>/* from url(${FAR}) */.a{fill:red}</style>`),
		],
		['a link to follow', layerTwoOf('<a href="https://pictures.example/"><rect/></a>')],
		['a linked picture in another layer', layerTwoOf('<rect/>').replace(PNG, FAR)],
		[
			'a linked picture in a definition it does not use',
			layerTwoOf('<rect/>', `<defs><mask id="m">${image(FAR)}</mask></defs>`),
		],
		[
			'web fonts and a namespace in the drawing’s stylesheet',
			layerTwoOf(
				'<text>a</text>',
				`<style>@namespace svg url(http://www.w3.org/2000/svg);@import url('https://fonts.example/css2?family=A:wght@400;700&amp;display=swap');@font-face{font-family:A;src:url(https://fonts.example/a.woff2)}</style>`
			),
		],
		[
			'pictures of their own bytes in a stylesheet',
			layerTwoOf(
				'<rect class="a"/>',
				`<style>.a{mask-image:url("${PNG}");background:image-set("${PNG}" 1x);font-family:"A"}</style>`
			),
		],
	])('is done for %s', async (_what, text) => {
		expect(await rasterizeLayer(opened(text), 'layer-2')).toBe('done');
	});

	it('is done beside an embedded font of 20 MB, and rules never closed, in time', async () => {
		const styled = (css: string) => layerTwoOf('<rect/>', `<style>${css}</style>`);
		const font = `@font-face{font-family:A;src:url(data:font/woff2;base64,${'A'.repeat(20_000_000)})}`;
		expect(await rasterizeLayer(opened(styled(font)), 'layer-2')).toBe('done');
		const document = opened(styled('@font-face{'.repeat(60_000)));
		const began = performance.now();
		expect(await rasterizeLayer(document, 'layer-2')).toBe('done');
		expect(performance.now() - began).toBeLessThan(10_000);
	}, 30_000);

	it('walks a chain of 10,000 definitions, to a link at its end and to none', async () => {
		const chain = (end: string) =>
			layerTwoOf(
				'<rect fill="url(#p0)"/>',
				`<defs>${Array.from(
					{ length: 10_000 },
					(_, index) =>
						`<pattern id="p${String(index)}"><rect fill="url(#p${String(index + 1)})"/></pattern>`
				).join('')}<pattern id="p10000">${end}</pattern></defs>`
			);
		expect(await rasterizeLayer(opened(chain(image(FAR))), 'layer-2')).toBe('linked');
		expect(await rasterizeLayer(opened(chain(image(PNG))), 'layer-2')).toBe('done');
	}, 30_000);

	it('is done where definitions refer round in a circle', async () => {
		const circle = layerTwoOf(
			'<rect fill="url(#one)"/>',
			'<defs><pattern id="one"><rect fill="url(#two)"/></pattern><pattern id="two"><rect fill="url(#one)"/></pattern></defs>'
		);
		expect(await rasterizeLayer(opened(circle), 'layer-2')).toBe('done');
	});

	it('is refused, and says so, where the links cannot be read', async () => {
		const document = opened();
		vi.spyOn(document.root, 'querySelectorAll').mockImplementationOnce(() => {
			throw new RangeError('Maximum call stack size exceeded');
		});
		expect(await rasterizeLayer(document, 'layer-2')).toBe('linked');
	});

	it('is refused as a merge into pixels is, on either layer, and not as a merge of vectors', async () => {
		const lower = opened(layerTwoOf(image(FAR)));
		expect(await mergeDown(lower, 'layer-3')).toBe('linked');
		expect(lower.snapshot().dirty).toBe(false);
		const upper = opened(DRAWING.replace(PNG, FAR));
		expect(await mergeDown(upper, 'layer-3')).toBe('linked');
		expect(upper.snapshot().dirty).toBe(false);

		const vectors = opened(layerTwoOf(image(FAR)));
		expect(await mergeDown(vectors, 'layer-2')).toBe('done');
		expect(vectors.text()).toContain(`href="${FAR}"`);
	});

	it('changes nothing where the browser cannot render', async () => {
		render.canvas = false;
		const document = opened();
		expect(await rasterizeLayer(document, 'layer-2')).toBe('unrenderable');
		expect(document.snapshot().dirty).toBe(false);
	});

	it('changes nothing where the drawing changed while it rendered, and a save waits for it', async () => {
		const document = opened();
		const job = rasterizeLayer(document, 'layer-2');
		const settled = document.settle();
		document.execute(groupLayer(document.root, 'layer-1'));
		expect(await job).toBe('changed');
		await settled;
		expect(document.layer('layer-2')?.getAttributeNS(DRAWING_NAMESPACE, 'kind')).toBe('vector');
	});
});

describe('the operations in a history whose later steps replace the layers they moved', () => {
	const stroke = (id: string): Command =>
		editLayer(id, 'tools.brush', (layer) => {
			layer.appendChild(layer.ownerDocument.createElementNS(SVG_NAMESPACE, 'path'));
		});

	it.each([
		['a group', (document: EditorDocument) => groupLayer(document.root, 'layer-2'), 'layer-2'],
		[
			'an ungroup',
			(document: EditorDocument) => ungroupLayer(document.root, 'layer-4'),
			'layer-5',
		],
		['a clip', (document: EditorDocument) => clipToBelow(document.root, 'layer-2'), 'layer-1'],
	])('undoes %s and a stroke after it back to the file', (_name, make, edited) => {
		const document = opened();
		document.execute(make(document));
		const done = document.text();
		document.execute(stroke(edited));
		document.undo();
		document.undo();
		expect(document.text()).toBe(DRAWING);
		document.redo();
		expect(document.text()).toBe(done);
	});

	it('undoes a vector merge and a stroke on the merged layer back to the file', async () => {
		const document = opened();
		await mergeDown(document, 'layer-2');
		document.execute(stroke('layer-1'));
		document.undo();
		document.undo();
		expect(document.text()).toBe(DRAWING);
	});
});

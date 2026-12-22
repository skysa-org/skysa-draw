import { SVG_NAMESPACE } from '@skysa/draw-core';
import { describe, expect, it } from 'vitest';

import { copyOf } from '../../src/drawing/document/commands.js';
import { isReferenced } from '../../src/drawing/document/dom.js';
import { fragmentFor, idsNamedBy } from '../../src/drawing/document/fragments.js';

const rootOf = (body: string): Element =>
	new DOMParser().parseFromString(`<svg xmlns="${SVG_NAMESPACE}">${body}</svg>`, 'image/svg+xml')
		.documentElement;

describe('the ids a fragment names', () => {
	it.each([
		['mask', ['mask']],
		['c%C3%A9', ['c%C3%A9', 'cé']],
		['%C3%A9%zz', ['%C3%A9%zz', 'é%zz']],
		['a%zz', ['a%zz']],
		['a%FF', ['a%FF']],
		['100%', ['100%']],
	])('of %s are %j', (fragment, ids) => {
		expect(idsNamedBy(fragment)).toEqual(ids);
	});

	it('are found again from the fragment written for one', () => {
		const id = `a b('é")%41`;
		expect(fragmentFor(id)).toMatch(/^[\w%]+$/);
		expect(idsNamedBy(fragmentFor(id))).toContain(id);
	});
});

describe('an encoded reference', () => {
	it.each(['<rect fill="url(#c%C3%A9)"/>', '<use href="#c%C3%A9"/>'])(
		'keeps the definition it names in use: %s',
		(body) => {
			expect(isReferenced(rootOf(body), 'cé')).toBe(true);
		}
	);

	it('points at the copy in what is copied with it, and stays as written otherwise', () => {
		const root = rootOf(
			'<g id="layer-1"><path id="a é"/><path id="b"/><rect fill="url(#a%20%C3%A9)"/><use href="#a%20%C3%A9"/><use href="#b"/><use href="#z%C3%A9"/></g>'
		);
		const layer = root.firstElementChild;
		if (layer === null) throw new Error('the layer is there');
		const copy = copyOf(root, layer, 'layer-2');
		const [first] = copy.children;
		expect(first?.id).toBe('a é-copy');
		expect(copy.querySelector('rect')?.getAttribute('fill')).toBe('url(#a%20%C3%A9-copy)');
		expect([...copy.querySelectorAll('use')].map((use) => use.getAttribute('href'))).toEqual([
			'#a%20%C3%A9-copy',
			'#b-copy',
			'#z%C3%A9',
		]);
	});
});

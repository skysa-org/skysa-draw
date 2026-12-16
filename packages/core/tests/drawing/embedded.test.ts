import { describe, expect, it } from 'vitest';

import { SVG_NAMESPACE } from '../../src/drawing/document.js';
import { embeddedPictures, withPictureHrefs } from '../../src/drawing/embedded.js';

/**
 * The pictures in a drawing's own bytes (`embedded.ts`,
 * docs/decisions/0010-the-address-and-thumbnails.md): which `href`s are found,
 * which are left out as read two ways, and the text with some swapped, every
 * other byte as it was.
 */

const svg = (inner: string) => `<svg xmlns="${SVG_NAMESPACE}" viewBox="0 0 10 10">${inner}</svg>`;

const PNG = `data:image/png;base64,${'A'.repeat(200)}`;
const JPEG = `data:image/jpeg;base64,${'B'.repeat(200)}`;
const SMALL = 'data:image/png;base64,AAAA';
const BOX = 'x="0" y="0" width="10" height="10"';

/** How long `work` took, in milliseconds. */
const timed = (work: () => unknown): number => {
	const started = performance.now();
	work();
	return performance.now() - started;
};

describe('embeddedPictures', () => {
	it('finds a large picture under either name and in either quote, where the text has it', () => {
		const text = svg(
			`<g><image ${BOX} href="${PNG}"/></g><image ${BOX} xlink:href='${JPEG}'></image>`
		);
		const found = embeddedPictures(text, 100);
		expect(found.map((picture) => picture.href)).toEqual([PNG, JPEG]);
		found.forEach((picture) => {
			expect(text.slice(picture.from, picture.to)).toBe(picture.href);
		});
	});

	it('leaves a picture under the size, an SVG, a URL that is no data and data that is not base64', () => {
		const text = svg(
			[
				`<image ${BOX} href="${SMALL}"/>`,
				`<image ${BOX} href="data:image/svg+xml;base64,${'C'.repeat(200)}"/>`,
				`<image ${BOX} href="https://example.com/${'d'.repeat(200)}.png"/>`,
				`<image ${BOX} href="data:image/png,${'%00'.repeat(100)}"/>`,
			].join('')
		);
		expect(embeddedPictures(text, 100)).toEqual([]);
	});

	it('reads an `<image>` under a prefix, and a picture beside its type’s parameters', () => {
		const href = `data:image/png;name=a.png;base64,${'A'.repeat(200)}`;
		const text = svg(`<svg:image ${BOX} href="${href}"/>`);
		expect(embeddedPictures(text, 100).map((picture) => picture.href)).toEqual([href]);
	});

	it('decodes XML’s references in a value, and leaves one read two ways', () => {
		const wrapped = `data:image/png;base64,${'A'.repeat(100)}&#10;${'A'.repeat(100)}`;
		const unknown = `data:image/png;base64,${'A'.repeat(100)}&nbsp;${'A'.repeat(100)}`;
		const text = svg(
			`<image ${BOX} href="${wrapped}"/><image ${BOX} href="${unknown}"/><image ${BOX} href="${PNG}<"/>`
		);
		expect(embeddedPictures(text, 100).map((picture) => picture.href)).toEqual([
			`data:image/png;base64,${'A'.repeat(100)}\n${'A'.repeat(100)}`,
		]);
	});

	it('leaves a value not in quotes, or whose quote never closes', () => {
		expect(embeddedPictures(svg(`<image ${BOX} href=${PNG} />`), 100)).toEqual([]);
		expect(embeddedPictures(`<svg><image ${BOX} href="${PNG}`, 100)).toEqual([]);
	});

	it('leaves an `<image>` whose box is its picture’s size', () => {
		const text = svg(
			[
				`<image href="${PNG}"/>`,
				`<image width="10" href="${PNG}"/>`,
				`<image width="auto" height="10" href="${PNG}"/>`,
			].join('')
		);
		expect(embeddedPictures(text, 100)).toEqual([]);
	});

	it('leaves an `<image>` whose own style could size it, or reads two ways, and keeps one whose style cannot', () => {
		const text = svg(
			[
				`<image ${BOX} style="width:auto" href="${PNG}"/>`,
				`<image ${BOX} style="HEIGHT: 20px" href="${PNG}"/>`,
				`<image ${BOX} style="inline-size: 5px" href="${PNG}"/>`,
				`<image ${BOX} style="opacity:&unknown;" href="${PNG}"/>`,
				`<image ${BOX} style="opacity: 0.5" href="${JPEG}"/>`,
			].join('')
		);
		expect(embeddedPictures(text, 100).map((picture) => picture.href)).toEqual([JPEG]);
	});

	it('finds none in a file with a stylesheet, wherever it is, which a selector could size any picture by', () => {
		const image = `<image ${BOX} href="${PNG}"/>`;
		expect(embeddedPictures(svg(`${image}<style>image { width: auto }</style>`), 100)).toEqual(
			[]
		);
		expect(embeddedPictures(svg(`<svg:style/>${image}`), 100)).toEqual([]);
		expect(
			embeddedPictures(
				`<?xml-stylesheet href="data:text/css,image{width:auto}"?>${svg(image)}`,
				100
			)
		).toEqual([]);
		// A style on another element cannot reach the picture.
		expect(embeddedPictures(svg(`<g style="width: 1px">${image}</g>`), 100)).toHaveLength(1);
	});

	it('passes over what is not an element: comments, CDATA, code, a doctype and other elements’ attributes', () => {
		const text = [
			`<!DOCTYPE svg [<!ENTITY x "<image ${BOX} href='${PNG}'/>">]>`,
			svg(
				[
					`<!-- <image ${BOX} href="${PNG}"/> -->`,
					`<style><![CDATA[<image ${BOX} href="${PNG}"/>]]></style>`,
					`<script><image ${BOX} href="${PNG}"/></script>`,
					`<use ${BOX} href="${PNG}"/>`,
					`<rect data-x="<image ${BOX} href='${PNG}'/>"/>`,
				].join('')
			),
		].join('');
		expect(embeddedPictures(text, 100)).toEqual([]);
	});

	it('finds nothing in text that is no SVG, and does not throw on any', () => {
		[
			'',
			'<',
			'<<<>>>',
			'<image',
			'<image href="',
			'plain text',
			'<!--',
			'<![CDATA[',
			'<?x',
		].forEach((text) => {
			expect(embeddedPictures(text, 1)).toEqual([]);
		});
	});

	it('costs time in proportion to the text, whatever its shape', () => {
		const photo = `data:image/png;base64,${'A'.repeat(4_000_000)}`;
		const one = svg(`<image ${BOX} href="${photo}"/>`);
		expect(timed(() => embeddedPictures(one, 100))).toBeLessThan(1000);
		const many = svg(`<image ${BOX} href="${SMALL}"/>`.repeat(50_000));
		expect(timed(() => embeddedPictures(many, 100))).toBeLessThan(1000);
		const broken = `<svg ${'<'.repeat(200_000)}<image ${'"'.repeat(200_000)}`;
		expect(timed(() => embeddedPictures(broken, 100))).toBeLessThan(1000);
	});
});

describe('withPictureHrefs', () => {
	it('swaps the pictures given, and keeps every other byte', () => {
		const text = svg(
			`<image ${BOX} href="${PNG}"/>\n  <image ${BOX}   xlink:href='${JPEG}'  />`
		);
		const [first, second] = embeddedPictures(text, 100);
		if (first === undefined || second === undefined) throw new Error('two pictures');
		const swapped = withPictureHrefs(text, [
			{ ...second, href: 'data:image/png;base64,BB' },
			{ ...first, href: 'data:image/png;base64,AA' },
		]);
		expect(swapped).toBe(
			svg(
				`<image ${BOX} href="data:image/png;base64,AA"/>\n  <image ${BOX}   xlink:href='data:image/png;base64,BB'  />`
			)
		);
	});

	it('is the very text where nothing is swapped', () => {
		const text = svg(`<image ${BOX} href="${PNG}"/>`);
		expect(withPictureHrefs(text, [])).toBe(text);
	});

	it('escapes a value for either quote', () => {
		const text = svg(`<image ${BOX} href='${PNG}'/>`);
		const [picture] = embeddedPictures(text, 100);
		if (picture === undefined) throw new Error('a picture');
		expect(withPictureHrefs(text, [{ ...picture, href: `a"b'c&d<e` }])).toBe(
			svg(`<image ${BOX} href='a&quot;b&apos;c&amp;d&lt;e'/>`)
		);
	});

	it('passes over a place outside the text, or overlapping one before it', () => {
		const text = 'abcdefghij';
		expect(
			withPictureHrefs(text, [
				{ from: 2, to: 4, href: 'X' },
				{ from: 3, to: 5, href: 'Y' },
				{ from: 8, to: 20, href: 'Z' },
				{ from: -1, to: 1, href: 'W' },
				{ from: 6, to: 5, href: 'V' },
				{ from: 1.5, to: 2, href: 'U' },
			])
		).toBe('abXefghij');
		expect(withPictureHrefs(text, [{ from: 8, to: 20, href: 'Z' }])).toBe(text);
	});
});

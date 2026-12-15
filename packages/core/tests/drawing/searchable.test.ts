import { describe, expect, it } from 'vitest';

import { DRAWING_NAMESPACE, SVG_NAMESPACE } from '../../src/drawing/document.js';
import { MAX_SEARCHABLE_TEXT, searchableText } from '../../src/drawing/searchable.js';

/**
 * The words a search finds a drawing by (`searchableText`,
 * docs/decisions/0008-search.md): what it reads, what it passes over, and
 * that a file of any shape costs it time in proportion to its length.
 */

const svg = (inner: string, root = `xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}"`) =>
	`<svg ${root}>${inner}</svg>`;

/** How long `work` took, in milliseconds. */
const timed = (work: () => unknown): number => {
	const started = performance.now();
	work();
	return performance.now() - started;
};

describe('searchableText', () => {
	it('reads the title, the description and the text, in the order the file has them', () => {
		const text = svg(
			'<title>Garden plan</title><desc>Spring beds</desc><g><text x="1" y="2">Tomatoes</text></g>'
		);
		expect(searchableText(text)).toBe('Garden plan Spring beds Tomatoes');
	});

	it('reads a text’s lines, each a word apart, and a text on a path', () => {
		const text = svg(
			'<text>First<tspan x="0" dy="1.2em">second</tspan><tspan x="0" dy="1.2em">third</tspan></text>' +
				'<text><textPath href="#p">along <tspan>the</tspan> curve</textPath></text>'
		);
		expect(searchableText(text)).toBe('First second third along the curve');
	});

	it('reads the layers’ names, under whatever prefix the root binds the app’s namespace to', () => {
		const text = svg(
			'<g draw:kind="vector" draw:name="Sky &amp; clouds"/><g d2:name="Ground" draw:name="no"/>',
			`xmlns="${SVG_NAMESPACE}" xmlns:d2="${DRAWING_NAMESPACE}"`
		);
		expect(searchableText(text)).toBe('Ground');
		expect(
			searchableText(svg('<g draw:kind="vector" draw:name="Sky &amp; clouds"><path/></g>'))
		).toBe('Sky & clouds');
	});

	it('reads no layer name in a file that does not bind the app’s namespace', () => {
		expect(searchableText(`<svg xmlns="${SVG_NAMESPACE}"><g draw:name="Sky"/></svg>`)).toBe('');
	});

	it('reads an element by its local name, whatever its prefix', () => {
		const text = `<svg:svg xmlns:svg="${SVG_NAMESPACE}"><svg:title>Map</svg:title><svg:text>North</svg:text></svg:svg>`;
		expect(searchableText(text)).toBe('Map North');
	});

	it('decodes the references XML predefines and numeric ones', () => {
		const text = svg(
			'<text>Fish &amp; chips &lt;3 &#x41;&#66; &quot;caf&#xe9;&quot; &nbsp;</text>'
		);
		expect(searchableText(text)).toBe('Fish & chips <3 AB "café" &nbsp;');
	});

	it('reads a CDATA section in a text as it is, and passes over a comment', () => {
		const text = svg(
			'<text><![CDATA[a &amp; <b>]]> and <!-- <text>hidden</text> --> shown</text>'
		);
		expect(searchableText(text)).toBe('a &amp; <b> and shown');
	});

	it('collapses whitespace into single spaces', () => {
		expect(searchableText(svg('<text>\n\t  one\n\n  two  </text>'))).toBe('one two');
	});

	it('passes over what is not words: other elements’ text, styles, scripts and pictures', () => {
		const text = svg(
			'<style>text { fill: red } .title{}</style>' +
				'<script>alert("title")</script>' +
				'<image href="data:image/png;base64,QUJD"><title>inside a picture</title></image>' +
				'<g>loose words</g><metadata>meta</metadata>' +
				'<text>kept</text>'
		);
		expect(searchableText(text)).toBe('kept');
	});

	it('never reads an attribute’s value as text, a `>` in it included', () => {
		const text = svg(
			'<text font-family="a > b" data-x=\'<text>no</text>\'>yes</text><image href="data:x>y"/>'
		);
		expect(searchableText(text)).toBe('yes');
	});

	it('ends a tag at its `>` after a value left empty', () => {
		expect(searchableText(svg('<text a=>one</text><text b= >two</text>'))).toBe('one two');
	});

	it('reads nothing of a self-closing text, and is not left inside it', () => {
		expect(searchableText(svg('<text/><g>after</g><title/>'))).toBe('');
	});

	it('passes over the prolog: declaration, doctype with a subset, comments', () => {
		const text = `<?xml version="1.0"?><!DOCTYPE svg [ <!ENTITY x "<text>no</text>"> ]><!-- <title>no</title> -->${svg('<title>yes</title>')}`;
		expect(searchableText(text)).toBe('yes');
	});

	it('is empty for no drawing, or nothing at all', () => {
		expect(searchableText('')).toBe('');
		expect(searchableText('just some text')).toBe('');
		expect(searchableText('<html><body>words</body></html>')).toBe('');
	});

	it('reads what it can of a file left unfinished, and stops at its end', () => {
		expect(searchableText(svg('<text>half written'))).toBe('half written');
		expect(searchableText('<svg><text>open <tspan x="1')).toBe('open');
		expect(searchableText('<svg><text>a < b</text></svg>')).toBe('a < b');
		expect(searchableText('<svg><style>never closed <text>x</text>')).toBe('');
		expect(searchableText('<svg><!-- never closed <text>x</text>')).toBe('');
		expect(searchableText('<svg><text>a<![CDATA[never closed')).toBe('a never closed');
	});

	it('gives back at most its limit, and stops reading there', () => {
		const words = 'word '.repeat(MAX_SEARCHABLE_TEXT);
		const result = searchableText(svg(`<text>${words}</text><title>after the limit</title>`));
		expect(result.length).toBeLessThanOrEqual(MAX_SEARCHABLE_TEXT);
		expect(result.startsWith('word word')).toBe(true);
		expect(result).not.toContain('after');
	});

	it('does not leave half of a surrogate pair at the cut', () => {
		const text = svg(`<text>${'a'.repeat(MAX_SEARCHABLE_TEXT - 1)}😀😀</text>`);
		const result = searchableText(text);
		expect(result).toBe('a'.repeat(MAX_SEARCHABLE_TEXT - 1));
	});

	it('takes a few milliseconds over a drawing of many megabytes of picture', () => {
		const picture = 'QUJD'.repeat(5_000_000);
		const text = svg(
			`<title>Holiday</title><g draw:name="Photo"><image href="data:image/png;base64,${picture}"/></g><text>Beach</text>`
		);
		const took = timed(() => {
			expect(searchableText(text)).toBe('Holiday Photo Beach');
		});
		expect(took).toBeLessThan(500);
	});

	describe('costs time in proportion to the text, however it is written', () => {
		const hostile: readonly (readonly [string, string])[] = [
			['a great many `<`', `<svg><text>${'<'.repeat(1_000_000)}`],
			['a great many tags', svg('<g>'.repeat(300_000))],
			['a great many attributes', `<svg ${'a="b" '.repeat(300_000)}>`],
			['a great many bare attributes', `<svg><g ${'a '.repeat(500_000)}>`],
			['a great many stray characters in a tag', `<svg><g ${'"=/'.repeat(300_000)}>`],
			['a great many doctypes', `${'<!DOCTYPE>'.repeat(300_000)}<svg/>`],
			['a great many doctypes before a `[`', `${'<!x>'.repeat(300_000)}[`],
			['a great many unclosed comments', '<!--'.repeat(500_000)],
			['a great many end tags', `<svg><text>${'</tspan>'.repeat(300_000)}`],
			['a great many text elements', svg('<text>a</text>'.repeat(200_000))],
			['a great many empty ones', svg('<tspan></tspan>'.repeat(200_000))],
			['a great many references', svg(`<text>${'&#x'.repeat(500_000)}</text>`)],
			['a long run of whitespace', svg(`<text>${' '.repeat(2_000_000)}x</text>`)],
			['a long name', `<svg ${'n'.repeat(2_000_000)}="x">`],
			[
				'long runs of whitespace after names with no `=`',
				`<svg><g ${`a${' '.repeat(10_000)}`.repeat(200)}>`,
			],
			[
				'long runs of whitespace around `=`',
				`<svg><g ${`a${' '.repeat(5_000)}=${' '.repeat(5_000)}b `.repeat(200)}>`,
			],
			['an unclosed value', `<svg a="${'x'.repeat(2_000_000)}`],
			['nested pictures never closed', svg('<image>'.repeat(200_000))],
		];
		it.each(hostile)('%s', (_, text) => {
			const took = timed(() => searchableText(text));
			expect(took).toBeLessThan(1_000);
		});
	});
});

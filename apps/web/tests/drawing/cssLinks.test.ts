import { describe, expect, it } from 'vitest';

import { linksInCss } from '../../src/drawing/document/cssLinks.js';

const FAR = 'https://pictures.example/a.png';
const MASKED = `.a{mask-image:url(${FAR})}`;

const outside = (css: string, loaded: 'count' | 'leave' = 'leave') =>
	linksInCss(css, loaded).outside;

describe('the links in CSS', () => {
	it.each([
		['bare', `fill:url(${FAR}#p)`],
		['in double quotes', `fill:url( "${FAR}" )`],
		['in single quotes', `fill:url('${FAR}')`],
		['in capitals', `fill:URL(${FAR})`],
		['relative', 'fill:url(a.svg#p)'],
		['with an escaped name', `fill:\\75 rl(${FAR})`],
		['with an escaped address', 'fill:url(\\68ttps://pictures.example/a.png)'],
		['beside one of the drawing’s own', `mask:url(#m),url("${FAR}")`],
		['in a custom property', `--u:url(${FAR})`],
		['never closed', `fill:url(${FAR}`],
		['with what looks like a comment in it', `mask:url(/**/${FAR})`],
		['in an image-set', 'background:image-set("a.png" 1x)'],
		['later in an image-set', 'background:-webkit-image-set(url(data:,) 1x, "a.png" 2x)'],
		['by a variable in an image-set', '--u:"a.png";background:image-set(var(--u) 1x)'],
		['by a condition in an image-set', 'background:image-set(if(style(--x):"a.png") 1x)'],
		['by a custom function in an image-set', 'background:image-set(--f() 1x)'],
		['by an inherited value in an image-set', 'background:image-set(inherit(--u) 1x)'],
		['by a random item in an image-set', 'background:image-set(random-item(auto,"a.png") 1x)'],
		['after an import in a comment', `/* @import url(x) */${MASKED}`],
		['after an import by name', `@import "a.css";${MASKED}`],
		['after an import that ends in a block', `@import "a.css" .x{}${MASKED}`],
		['after a namespace', `@namespace svg "http://www.w3.org/2000/svg";${MASKED}`],
		['after a word in a comment', `/* uses @namespace and @font-face{ */${MASKED}`],
		['after an at-rule in a string', `.b{content:"@font-face{"}${MASKED}`],
		['after a string with an escaped quote', `.b{content:"\\"url("}${MASKED}`],
		['after a string never closed on its line', `.b{content:"x\n}${MASKED}`],
		['after a font with a brace in its address', `@font-face{src:url(a}b.woff)}${MASKED}`],
		['after a font in a block', `@media print{@font-face{src:url(a.woff)}}${MASKED}`],
	])('are found %s', (_what, css) => {
		expect(outside(css)).toBe(true);
	});

	it.each([
		['in a comment', `/* font from url(${FAR}) */.a{fill:red}`],
		['in a comment never closed', `.a{fill:red}/* url(${FAR})`],
		['in a string', `.a{content:"url(${FAR})"}`],
		[
			'of the drawing’s own bytes',
			'mask:url( "data:image/svg+xml;utf8,<svg fill=\'url(x)\'>" )',
		],
		[
			'of its own bytes in an image-set',
			'image-set("data:image/png;base64,A/*" type("image/png") 1x)',
		],
		[
			'of gradients in an image-set',
			'image-set(linear-gradient(red,blue) 1x,repeating-conic-gradient(red,blue 9deg) 2x,image-set(url(#a) 1x) 3x)',
		],
		['to an id', 'fill:url(#a);stroke:url("#b")'],
		['of a namespace', '@namespace svg url(http://www.w3.org/2000/svg);'],
	])('are not found %s', (_what, css) => {
		expect(outside(css, 'count')).toBe(false);
	});

	it('of fonts and imports count only where asked', () => {
		const css = `@import url('https://f.example/css2?family=A:wght@400;700');@import "b.css" screen;@font-face{font-family:"A";src:local("A"),url(${FAR}) format("woff2")}.a{fill:url(#a)}`;
		expect(linksInCss(css, 'leave')).toEqual({ outside: false, ids: ['a'] });
		expect(outside('@import url(b.css);', 'count')).toBe(true);
		expect(outside('@import "b.css";', 'count')).toBe(true);
		expect(outside(`@font-face{src:url(${FAR})}`, 'count')).toBe(true);
	});

	it('to an id are told, unescaped', () => {
		expect(linksInCss('fill:url(#a);mask:url( "#b\\63" )', 'count').ids).toEqual(['a', 'bc']);
	});

	it('to an id are told as written and decoded, and as written where that is malformed', () => {
		expect(linksInCss('mask:url(#c%C3%A9)', 'count').ids).toEqual(['c%C3%A9', 'cé']);
		expect(linksInCss('mask:url(#a%zz%FF)', 'count').ids).toEqual(['a%zz%FF']);
	});

	it('are read past an embedded font of 20 MB', () => {
		const font = `@font-face{font-family:A;src:url(data:font/woff2;base64,${'A'.repeat(20_000_000)}) format("woff2")}`;
		expect(outside(font)).toBe(false);
		expect(outside(`${font}${MASKED}`)).toBe(true);
	});

	const LOOSE_MS = 10_000;
	const TIMEOUT_MS = 30_000;

	it.each([
		'@font-face{',
		'@font-face{"',
		'@import url(',
		'@import url("x',
		'@import ',
		'image-set(',
		'@namespace ',
		'type( ',
		'url( ',
		'url("',
		'/*',
		'/* */',
		'"',
		"'\n",
		'\\',
		'a\\b',
		'({[',
		')}]',
		'@',
	])(
		'are read in time in the length of %j over and over, never closed',
		(piece) => {
			const css = piece.repeat(Math.ceil(2_000_000 / piece.length));
			const began = performance.now();
			linksInCss(css, 'count');
			linksInCss(css, 'leave');
			expect(performance.now() - began).toBeLessThan(LOOSE_MS);
		},
		TIMEOUT_MS
	);
});

import { describe, expect, it } from 'vitest';

import { isClear, parseColor, toCss } from '../../src/lib/color.js';

describe('parseColor', () => {
	it('reads the hex forms, short and long, with and without alpha', () => {
		expect(parseColor('#f00')).toEqual([255, 0, 0, 255]);
		expect(parseColor('#f008')).toEqual([255, 0, 0, 136]);
		expect(parseColor('#1A2B3C')).toEqual([26, 43, 60, 255]);
		expect(parseColor('#ff000080')).toEqual([255, 0, 0, 128]);
	});

	it('reads rgb() and rgba(), with commas or spaces, numbers or percentages', () => {
		expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3, 255]);
		expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3, 128]);
		expect(parseColor('rgb(100% 0% 50% / 50%)')).toEqual([255, 0, 128, 128]);
		expect(parseColor(' rgb(300, -1, 2) ')).toEqual([255, 0, 2, 255]);
	});

	it('reads the named colors, in either case, and transparent as no color at all', () => {
		expect(parseColor('red')).toEqual([255, 0, 0, 255]);
		expect(parseColor(' RebeccaPurple ')).toEqual([102, 51, 153, 255]);
		expect(parseColor('transparent')).toEqual([0, 0, 0, 0]);
	});

	it('reads hsl() and hsla(), with commas or spaces, in any unit of angle', () => {
		expect(parseColor('hsl(0, 100%, 50%)')).toEqual([255, 0, 0, 255]);
		expect(parseColor('hsl(270 50% 40%)')).toEqual([102, 51, 153, 255]);
		expect(parseColor('hsla(120, 100%, 25%, 0.5)')).toEqual([0, 128, 0, 128]);
		expect(parseColor('HSL(-120DEG 100% 50% / 50%)')).toEqual([0, 0, 255, 128]);
		expect(parseColor('hsl(0.5turn 100% 50%)')).toEqual([0, 255, 255, 255]);
		expect(parseColor('hsl(200grad 100% 50%)')).toEqual([0, 255, 255, 255]);
		expect(parseColor('hsl(3.14159265rad 100% 50%)')).toEqual([0, 255, 255, 255]);
		expect(parseColor('hsl(40 0% 100%)')).toEqual([255, 255, 255, 255]);
	});

	it('reads the modern form of either function, its numbers bare or percentages, and exponents', () => {
		expect(parseColor('rgb(1e2 0 50% / .5)')).toEqual([100, 0, 128, 128]);
		expect(parseColor('hsl(120 100 25)')).toEqual([0, 128, 0, 255]);
	});

	it('reads a value in time that grows with its length, so a hostile file cannot hold the tab', () => {
		const timeOf = (length: number): number => {
			const digits = '1'.repeat(length);
			const spaces = ' '.repeat(length);
			const hostile = [
				`rgb(${digits}`,
				`rgb(${digits}x, 0, 0)`,
				`rgb(0.${digits}x 0 0)`,
				`hsl(${digits}e x x)`,
				`rgb(1${spaces}2${spaces}x)`,
				`#${digits}`,
			];
			const from = performance.now();
			expect(hostile.map(parseColor).every((read) => read === undefined)).toBe(true);
			return performance.now() - from;
		};
		expect(timeOf(400_000)).toBeLessThan(5000);
	});

	it.each([
		'none',
		'currentColor',
		'inherit',
		'url(#gradient)',
		'url(#gradient) red',
		'#12',
		'rgb(1.2.3, 0, 0)',
		'rgb(1, 2)',
		'hsl(0, 100%)',
		'constructor',
		'rgb(1, 2 3)',
		'rgb(1 2, 3)',
		'rgb(1, 2, 3 / 0.5)',
		'rgb(1 2 3, 0.5)',
		'rgb(1 2 3 4)',
		'rgb(1 2 3 / 0.5 / 0.5)',
		'rgb(1 2 3 / half)',
		'rgb(1, 2, 3,)',
		'rgb(1, 2%, 3)',
		'rgb(1deg 2 3)',
		'hsl(1, 2, 3)',
		'hsl(1% 2% 3%)',
		'hsl(1e999 2% 3%)',
		'',
	])('is undefined for %j, which says no color of its own', (css) => {
		expect(parseColor(css)).toBeUndefined();
	});
});

describe('isClear', () => {
	it('is so of a color with no alpha, and not of none or of any color that shows', () => {
		expect(['transparent', 'rgba(1, 2, 3, 0)', '#ff000000'].every(isClear)).toBe(true);
		expect(['none', 'red', '#ff000001', 'url(#gradient)'].some(isClear)).toBe(false);
	});
});

describe('toCss', () => {
	it('writes #rrggbb and drops the alpha, since the color field has none', () => {
		expect(toCss([255, 128, 0, 10])).toBe('#ff8000');
		expect(toCss([0, 0, 0, 255])).toBe('#000000');
	});

	it('round-trips with parseColor', () => {
		const parsed = parseColor('#1a2b3c');
		expect(parsed).toBeDefined();
		expect(toCss(parsed ?? [0, 0, 0, 0])).toBe('#1a2b3c');
		expect(parseColor(toCss([26, 43, 60, 255]))).toEqual([26, 43, 60, 255]);
	});
});

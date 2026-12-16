import { describe, expect, it } from 'vitest';

import { coordinate, rounded, roundTo } from '../../src/drawing/numbers.js';

/** How the editor writes a number into the file (`numbers.ts`): one rule for every tool. */

describe('roundTo', () => {
	it('rounds to the places asked for', () => {
		expect(roundTo(1.23456, 3)).toBe(1.235);
		expect(roundTo(1.5, 0)).toBe(2);
	});

	it('never gives -0', () => {
		expect(Object.is(roundTo(-0.0001, 2), 0)).toBe(true);
		expect(Object.is(roundTo(-0, 4), 0)).toBe(true);
	});
});

describe('a coordinate', () => {
	it('is two decimals, with no trailing zeros and no -0', () => {
		expect(rounded(10.456)).toBe(10.46);
		expect(rounded(-0.004)).toBe(0);
		expect(coordinate(10.5)).toBe('10.5');
		expect(coordinate(3)).toBe('3');
		expect(coordinate(-0.001)).toBe('0');
		expect(coordinate(-12.346)).toBe('-12.35');
	});
});

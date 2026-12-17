import { describe, expect, it } from 'vitest';

import { freeName, freePath, namesIn, pathDepth, respell } from '../../src/store/naming.js';

describe('freeName', () => {
	it('keeps a name nothing is in the way of', () => {
		expect(freeName('My Report.svg', ['other.svg'])).toBe('My Report.svg');
	});

	it('gives way to a name that differs only in case', () => {
		expect(freeName('report.svg', ['Report.svg'])).toBe('report-2.svg');
	});

	it('gives way to a name that differs only in Unicode normalization', () => {
		const composed = 'caf\u00e9.svg';
		const decomposed = 'cafe\u0301.svg';
		expect(composed).not.toBe(decomposed);
		const answer = freeName(decomposed, [composed]);
		expect(answer.normalize('NFC')).not.toBe(composed.normalize('NFC'));
	});

	it('gives way whichever side the composed form is on', () => {
		const composed = 'caf\u00e9.svg';
		const decomposed = 'cafe\u0301.svg';
		const answer = freeName(composed, [decomposed]);
		expect(answer).not.toBe(composed);
		expect(answer.normalize('NFC')).not.toBe(decomposed.normalize('NFC'));
	});

	it('does not take a capitalized extension for part of the name', () => {
		expect(freeName('Report.SVG', ['report.SVG'])).toBe('report-2.svg');
	});
});

describe('freePath', () => {
	it('keeps a path nothing is in the way of', () => {
		expect(freePath('archive/report.svg', ['archive/other.svg'])).toBe('archive/report.svg');
	});

	it('gives way inside its own folder', () => {
		expect(freePath('archive/report.svg', ['archive/report.svg'])).toBe('archive/report-2.svg');
	});

	it('gives way when the folder it is landing in is spelled differently', () => {
		expect(freePath('archive/report.svg', ['Archive/report.svg'])).toBe('archive/report-2.svg');
	});

	it('counts only the names in the folder it is landing in', () => {
		expect(
			freePath('archive/report.svg', ['archive/report.svg', 'elsewhere/report-2.svg'])
		).toBe('archive/report-2.svg');
	});

	it('is not fooled by a path that was never normalized', () => {
		expect(freePath('archive/report.svg', ['archive//report.svg'])).toBe(
			'archive/report-2.svg'
		);
	});
});

describe('respell', () => {
	it("takes a source's spelling of each folder along a path, and the first one seen where it has none", () => {
		const spellings = new Map([['work', 'Work']]);

		expect(respell(spellings, 'work/Plans')).toBe('Work/Plans');
		expect(respell(spellings, 'WORK/plans/2026')).toBe('Work/Plans/2026');
		expect(respell(spellings, '')).toBe('');
	});
});

describe('namesIn', () => {
	it('lists what a folder holds directly, the folder compared folded', () => {
		expect(namesIn(['Work/a.svg', 'work/b.svg', 'Work/sub/c.svg', 'd.svg'], 'WORK')).toEqual([
			'a.svg',
			'b.svg',
		]);
		expect(namesIn(['Work/a.svg', 'd.svg'], '')).toEqual(['d.svg']);
	});
});

describe('pathDepth', () => {
	it.each([
		['', 0],
		['a.svg', 1],
		['Work/a.svg', 2],
		['Work/sub/c.svg', 3],
	])('%j is %i deep', (path, depth) => {
		expect(pathDepth(path)).toBe(depth);
	});
});

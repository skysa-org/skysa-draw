import { describe, expect, it, vi } from 'vitest';

import {
	fragmentOf,
	legacyAddress,
	namesPlace,
	placeHash,
	readPlaceHash,
	upgradeLegacyAddress,
} from '../../src/routes/-home/place.js';

/**
 * Where the user is, in the URL's hash (docs/ARCHITECTURE.md §7, "Where the
 * user is, in the URL"): the source, the folder and the drawing, and a link
 * from before the hash, `?f=&d=`, read once into it.
 */

describe('the place in the hash', () => {
	it('writes the source, the folder between slashes, and the drawing last', () => {
		expect(placeHash({ source: 'c1', folder: 'Work/Projects' })).toBe('c1/Work/Projects/');
		expect(placeHash({ source: 'c1', folder: 'Work', drawing: 'abc' })).toBe('c1/Work/abc');
		expect(placeHash({ source: 'c1', folder: '' })).toBe('c1/');
		expect(placeHash({ source: 'c1', drawing: 'abc' })).toBe('c1/abc');
		expect(placeHash({ source: 'c1' })).toBe('c1');
		expect(placeHash({ folder: 'Work' })).toBe('/Work/');
		expect(placeHash({})).toBe('');
	});

	it('reads back what it writes', () => {
		const places = [
			{ source: 'c1', folder: 'Work/Projects' },
			{ source: 'c1', folder: 'Work', drawing: 'abc' },
			{ source: 'c1', folder: '' },
			{ source: 'c1', folder: '', drawing: 'abc' },
			{ source: 'c1' },
			{ folder: 'Work' },
			{ folder: '', drawing: 'abc' },
			{},
		];
		places.forEach((place) => {
			expect(readPlaceHash(placeHash(place))).toEqual(place);
		});
	});

	it('escapes each name, so a slash, a hash, a percent or a space stays in it', () => {
		const place = { source: 'c 1', folder: 'R&D #2/50% off', drawing: 'a/b' };
		const hash = placeHash(place);
		expect(hash).toBe('c%201/R%26D%20%232/50%25%20off/a%2Fb');
		expect(readPlaceHash(hash)).toEqual(place);
		expect(readPlaceHash(placeHash({ source: 'local', folder: 'Café/Ünïcode' }))).toEqual({
			source: 'local',
			folder: 'Café/Ünïcode',
		});
	});

	it('reads the source alone from what is not a place it writes', () => {
		expect(readPlaceHash('c1/Work//')).toEqual({ source: 'c1' });
		expect(readPlaceHash('c1/../Work/')).toEqual({ source: 'c1' });
		expect(readPlaceHash('c1/%E0%A4%A/')).toEqual({ source: 'c1' });
		expect(readPlaceHash('%E0%A4%A')).toEqual({});
		expect(readPlaceHash('')).toEqual({});
	});

	it('says whether a place names a folder or a drawing, and not a source alone', () => {
		expect(namesPlace(readPlaceHash('c1'))).toBe(false);
		expect(namesPlace(readPlaceHash('c1/'))).toBe(true);
		expect(namesPlace(readPlaceHash('/abc'))).toBe(true);
	});

	it('takes the fragment from an href exactly as written', () => {
		expect(fragmentOf('/?enter=code#c1/50%25/')).toBe('c1/50%25/');
		expect(fragmentOf('/')).toBe('');
	});
});

describe('a link from before the hash', () => {
	it('is put into the hash, every other key of the query kept', () => {
		expect(legacyAddress('/?f=Work&d=abc')).toBe('/#/Work/abc');
		expect(legacyAddress('/?f=Work%2FQ3')).toBe('/#/Work/Q3/');
		expect(legacyAddress('/?d=abc')).toBe('/#/abc');
		expect(legacyAddress('/?f=Work&enter=code')).toBe('/?enter=code#/Work/');
		expect(legacyAddress('/?connect=ok&f=Work&code=lapsed')).toBe(
			'/?connect=ok&code=lapsed#/Work/'
		);
	});

	it('reads a folder the router wrote in quotes, as one whose name reads as a number', () => {
		expect(legacyAddress('/?f=%222026%22')).toBe('/#/2026/');
		expect(legacyAddress('/?f=2026')).toBe('/#/2026/');
	});

	it('leaves a hash already there, and only takes the keys out', () => {
		expect(legacyAddress('/?f=Work#c1/Play/')).toBe('/#c1/Play/');
	});

	it('is nothing for an address without them', () => {
		expect(legacyAddress('/')).toBeUndefined();
		expect(legacyAddress('/?enter=code#c1/Work/')).toBeUndefined();
	});

	it('is put in place of the entry once, with the history’s replaceState', () => {
		window.history.replaceState(null, '', '/?f=Work&d=abc&enter=code');
		const replace = vi.spyOn(window.history, 'replaceState');

		expect(upgradeLegacyAddress()).toBe(true);
		expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
			'/?enter=code#/Work/abc'
		);
		expect(window.history.length).toBe(1);

		// Done: the address it gave has neither key, so the next read leaves it.
		expect(upgradeLegacyAddress()).toBe(false);
		expect(replace).toHaveBeenCalledTimes(1);
		replace.mockRestore();
		window.history.replaceState(null, '', '/');
	});
});

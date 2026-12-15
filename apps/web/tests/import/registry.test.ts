import { describe, expect, it } from 'vitest';

import { formatOf } from '../../src/import/importDrawing.js';
import { IMPORT_ACCEPT, IMPORT_FORMATS } from '../../src/import/registry.js';
import { GIF, JPEG, PNG, SVG, WEBP } from './fixtures.js';

/** Which format a file is, by its first bytes, and what the file picker offers. */

const input = (bytes: Uint8Array, name?: string, declared = '') => ({
	bytes,
	name,
	stem: name?.replace(/\.[^.]*$/, ''),
	declared,
});

describe('the import formats', () => {
	it('know each picture by its bytes, whatever its name says', () => {
		expect(formatOf(input(PNG, 'a.jpg'))?.id).toBe('png');
		expect(formatOf(input(JPEG, 'a.png'))?.id).toBe('jpeg');
		expect(formatOf(input(GIF, 'a'))?.id).toBe('gif');
		expect(formatOf(input(WEBP))?.id).toBe('webp');
	});

	it('know an SVG by its text, or by what the file says it is', () => {
		expect(formatOf(input(new TextEncoder().encode(SVG), 'a.txt'))?.id).toBe('svg');
		expect(formatOf(input(new TextEncoder().encode('﻿  <svg/>')))?.id).toBe('svg');
		expect(formatOf(input(new Uint8Array([1, 2, 3]), 'a.svg', 'image/svg+xml'))?.id).toBe(
			'svg'
		);
	});

	it('know an SVG behind a doctype, and take other markup for none', () => {
		const encoded = (text: string) => new TextEncoder().encode(text);
		expect(
			formatOf(input(encoded('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"><svg>')))?.id
		).toBe('svg');
		expect(formatOf(input(encoded('<?xml version="1.0"?><mxfile><diagram/></mxfile>')))).toBe(
			undefined
		);
		expect(formatOf(input(encoded('<!-- a page --><html><body/></html>')))).toBe(undefined);
	});

	it('know nothing of other bytes', () => {
		expect(formatOf(input(new TextEncoder().encode('just words'), 'a.txt', 'text/plain'))).toBe(
			undefined
		);
		expect(formatOf(input(new Uint8Array([]), 'a.png'))).toBe(undefined);
	});

	it('each have an id of their own', () => {
		const ids = IMPORT_FORMATS.map((format) => format.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('offer every extension and type in the file picker', () => {
		expect(IMPORT_ACCEPT.split(',')).toEqual(
			expect.arrayContaining(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', 'image/png'])
		);
	});
});

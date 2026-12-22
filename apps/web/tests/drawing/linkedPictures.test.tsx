import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
	createLinkedPictures,
	LINKED_PICTURES_BLOCKED,
	type LinkedPictures,
} from '../../src/drawing/linkedPictures.js';
import { LinkedPicturesNotice } from '../../src/drawing/LinkedPicturesNotice.js';
import { beforeClosing } from '../../src/store/heldEdits.js';

const tab = () => {
	const kept = new Map<string, string>();
	const storage = {
		getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, value: string) => {
			kept.set(key, value);
		},
		removeItem: (key: string) => {
			kept.delete(key);
		},
	};
	const loadPage = () => {
		const page = document.implementation.createHTMLDocument();
		const reload = vi.fn();
		const pictures = createLinkedPictures({ document: page, storage: () => storage, reload });
		pictures.start();
		return {
			page,
			reload,
			pictures,
			policies: () =>
				[...page.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')].map(
					(meta) => meta.getAttribute('content')
				),
		};
	};
	return { loadPage };
};

const refuse = (page: Document, effectiveDirective = 'img-src') => {
	page.dispatchEvent(Object.assign(new Event('securitypolicyviolation'), { effectiveDirective }));
};

describe('the pictures a drawing links on other hosts', () => {
	it('are blocked from the start of a page, once, by a policy that names no host', () => {
		const { policies, pictures } = tab().loadPage();
		expect(policies()).toEqual([LINKED_PICTURES_BLOCKED]);
		pictures.opening('a');
		pictures.opening('b');
		expect(policies()).toHaveLength(1);
		expect(LINKED_PICTURES_BLOCKED.split(' ').slice(1)).toEqual(["'self'", 'data:', 'blob:']);
	});

	it('are let through in the one page load asked for, for the one drawing, until another opens', () => {
		const { loadPage } = tab();
		const first = loadPage();
		expect(first.pictures.load('a')).toBe(true);
		expect(first.reload).toHaveBeenCalledTimes(1);

		const second = loadPage();
		second.pictures.opening('a');
		expect(second.policies()).toEqual([]);
		second.pictures.opening('b');
		expect(second.policies()).toEqual([LINKED_PICTURES_BLOCKED]);

		expect(loadPage().policies()).toEqual([LINKED_PICTURES_BLOCKED]);
	});

	it('are blocked where the tab keeps nothing, and are not asked for', () => {
		const page = document.implementation.createHTMLDocument();
		const reload = vi.fn();
		const pictures = createLinkedPictures({
			document: page,
			storage: () => {
				throw new DOMException('no storage', 'SecurityError');
			},
			reload,
		});
		pictures.start();
		expect(page.head.querySelectorAll('meta')).toHaveLength(1);
		expect(pictures.load('a')).toBe(false);
		expect(reload).not.toHaveBeenCalled();
	});

	it('are told of only when the browser refused one, and forgotten as a drawing opens', () => {
		const { page, pictures } = tab().loadPage();
		refuse(page, 'style-src-elem');
		expect(pictures.refused()).toBe(false);
		refuse(page);
		expect(pictures.refused()).toBe(true);
		pictures.opening('b');
		expect(pictures.refused()).toBe(false);
	});
});

const shown = ({ undoable = false } = {}) => {
	const { page, pictures } = tab().loadPage();
	const load = vi.fn<LinkedPictures['load']>(() => true);
	const onNotify = vi.fn();
	render(
		<LinkedPicturesNotice
			drawing="a"
			undoable={undoable}
			onNotify={onNotify}
			pictures={{ ...pictures, load }}
		/>
	);
	return { refusal: () => act(() => refuse(page)), load, onNotify };
};

const press = () => fireEvent.click(screen.getByRole('button', { name: 'Load linked pictures' }));

describe('the notice of them', () => {
	it('is there only once one was refused, and is put away by its ✕', () => {
		const { refusal } = shown();
		expect(screen.queryByRole('status')).toBeNull();
		refusal();
		expect(screen.getByRole('status').textContent).toContain('pictures on other sites');
		expect(screen.getByRole('status').textContent).not.toContain('undone');
		fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('says an undo history ends with the load, where there is one', () => {
		const { refusal } = shown({ undoable: true });
		refusal();
		expect(screen.getByRole('status').textContent).toContain('can no longer be undone');
	});

	it('loads them only after the editor has written what it holds', async () => {
		const { refusal, load } = shown();
		const held = Promise.withResolvers<readonly string[]>();
		const letGo = beforeClosing(() => held.promise);
		refusal();
		press();
		await Promise.resolve();
		expect(load).not.toHaveBeenCalled();
		held.resolve([]);
		await waitFor(() => expect(load).toHaveBeenCalledWith('a'));
		letGo();
	});

	it('loads nothing where the last changes could not be written, and says so', async () => {
		const { refusal, load, onNotify } = shown();
		const letGo = beforeClosing(() => Promise.resolve(['a']));
		refusal();
		press();
		await waitFor(() => expect(onNotify).toHaveBeenCalledTimes(1));
		expect(load).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: 'Load linked pictures' })).toHaveProperty(
			'disabled',
			false
		);
		letGo();
	});
});

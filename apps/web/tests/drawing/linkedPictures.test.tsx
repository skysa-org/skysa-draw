import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
	createLinkedPictures,
	LINKED_PICTURES_BLOCKED,
	type LinkedPictures,
	RELOAD_WAIT_MS,
} from '../../src/drawing/linkedPictures.js';
import { LinkedPicturesNotice } from '../../src/drawing/LinkedPicturesNotice.js';
import { beforeClosing } from '../../src/store/heldEdits.js';

afterEach(() => {
	vi.useRealTimers();
});

const ORIGIN = 'https://draw.example';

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
		const pictures = createLinkedPictures({
			document: page,
			origin: ORIGIN,
			storage: () => storage,
			reload,
		});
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
	return { loadPage, kept };
};

const refuse = (
	page: Document,
	effectiveDirective = 'img-src',
	blockedURI = 'https://pictures.example/a.png'
) => {
	page.dispatchEvent(
		Object.assign(new Event('securitypolicyviolation'), { effectiveDirective, blockedURI })
	);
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
		first.pictures.opening('a');
		void first.pictures.load('a');
		expect(first.reload).toHaveBeenCalledTimes(1);

		const second = loadPage();
		second.pictures.opening('a');
		expect(second.policies()).toEqual([]);
		second.pictures.opening('b');
		expect(second.policies()).toEqual([LINKED_PICTURES_BLOCKED]);

		expect(loadPage().policies()).toEqual([LINKED_PICTURES_BLOCKED]);
	});

	it('are blocked where the tab keeps nothing, and are not asked for', async () => {
		const page = document.implementation.createHTMLDocument();
		const reload = vi.fn();
		const pictures = createLinkedPictures({
			document: page,
			origin: ORIGIN,
			storage: () => {
				throw new DOMException('no storage', 'SecurityError');
			},
			reload,
		});
		pictures.start();
		expect(page.head.querySelectorAll('meta')).toHaveLength(1);
		pictures.opening('a');
		expect(await pictures.load('a')).toBe('refused');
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

	it('are not told of again once that is put away, until a drawing is opened', () => {
		const { page, pictures } = tab().loadPage();
		pictures.opening('a');
		refuse(page);
		pictures.dismiss();
		refuse(page);
		expect(pictures.refused()).toBe(false);
		pictures.opening('a');
		refuse(page);
		expect(pictures.refused()).toBe(true);
	});

	it.each(['cid', 'http://pictures.example/a.png', 'file', 'https'])(
		'are not offered where loading would not let %s through',
		(uri) => {
			const { page, pictures } = tab().loadPage();
			refuse(page, 'img-src', uri);
			expect(pictures.refused()).toBe(false);
		}
	);

	it('are offered for one this origin redirects to another host', () => {
		const { page, pictures } = tab().loadPage();
		refuse(page, 'img-src', `${ORIGIN}/away`);
		expect(pictures.refused()).toBe(true);
	});

	it('are not offered again where they are let through and one is refused all the same', () => {
		const { loadPage } = tab();
		const first = loadPage();
		first.pictures.opening('a');
		void first.pictures.load('a');
		const second = loadPage();
		second.pictures.opening('a');
		refuse(second.page);
		expect(second.pictures.refused()).toBe(false);
	});

	it('are not loaded for a drawing no longer open', async () => {
		const { loadPage, kept } = tab();
		const { pictures, reload } = loadPage();
		pictures.opening('a');
		pictures.opening('b');
		expect(await pictures.load('a')).toBe('stayed');
		expect(reload).not.toHaveBeenCalled();
		expect(kept.size).toBe(0);
	});

	it('are not let through by a later load where the user kept the page from leaving', async () => {
		vi.useFakeTimers();
		const { loadPage, kept } = tab();
		const { pictures } = loadPage();
		pictures.opening('a');
		const answer = pictures.load('a');
		expect(kept.size).toBe(1);
		await vi.advanceTimersByTimeAsync(RELOAD_WAIT_MS);
		expect(await answer).toBe('stayed');
		expect(kept.size).toBe(0);
	});
});

const shown = ({ undoable = false } = {}) => {
	const { page, pictures } = tab().loadPage();
	const load = vi.fn<LinkedPictures['load']>(() => Promise.resolve('stayed'));
	const onNotify = vi.fn();
	const at = (drawing: string) => (
		<>
			<div aria-label="Canvas" role="region" tabIndex={-1} />
			<button type="button">Before</button>
			<LinkedPicturesNotice
				drawing={drawing}
				undoable={undoable}
				onNotify={onNotify}
				pictures={{ ...pictures, load }}
			/>
		</>
	);
	pictures.opening('a');
	const { rerender } = render(at('a'));
	return {
		refusal: () => act(() => refuse(page)),
		leave: () => {
			act(() => pictures.opening('b'));
			rerender(at('b'));
		},
		load,
		onNotify,
	};
};

const loadButton = () => screen.getByRole('button', { name: 'Load linked pictures' });

const press = () => fireEvent.click(loadButton());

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

	it('loads nothing where another drawing opened, and was refused one, while the editor wrote', async () => {
		const { refusal, leave, load, onNotify } = shown();
		const held = Promise.withResolvers<readonly string[]>();
		const letGo = beforeClosing(() => held.promise);
		refusal();
		press();
		leave();
		refusal();
		await act(async () => {
			held.resolve([]);
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(load).not.toHaveBeenCalled();
		expect(onNotify).not.toHaveBeenCalled();
		expect(loadButton().getAttribute('aria-disabled')).toBe('false');
		letGo();
	});

	it('gives the focus back where it came from as it is put away, or to the canvas', () => {
		const { refusal, leave } = shown();
		const before = screen.getByRole('button', { name: 'Before' });
		const putAway = () => {
			const dismiss = screen.getByRole('button', { name: 'Dismiss' });
			act(() => dismiss.focus());
			fireEvent.click(dismiss);
		};
		refusal();
		before.focus();
		putAway();
		expect(document.activeElement).toBe(before);

		before.blur();
		leave();
		refusal();
		putAway();
		expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Canvas' }));
	});

	it('loads nothing where the last changes could not be written, and says so', async () => {
		const { refusal, load, onNotify } = shown();
		const letGo = beforeClosing(() => Promise.resolve(['a']));
		refusal();
		press();
		await waitFor(() => expect(onNotify).toHaveBeenCalledTimes(1));
		expect(load).not.toHaveBeenCalled();
		expect(loadButton().getAttribute('aria-disabled')).toBe('false');
		letGo();
	});
});

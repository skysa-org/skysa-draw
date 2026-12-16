import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { routeTree } from '../../src/routeTree.gen';
import { bindConnection, finishImport } from '../../src/store/connection.js';
import { DatabaseProvider } from '../../src/store/database.js';
import { activeConnectionId, type DrawDatabase, LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing } from '../../src/store/drawings.js';
import { createFolder } from '../../src/store/folders.js';
import { stubWindowWidth, type Width } from '../drawing/support.js';
import { holdCredential } from '../support/connection.js';
import { freshDatabase } from '../support/db.js';

/**
 * The library framed by the window's size class (docs/decisions/0009-the-sources-bar.md):
 * the sources as tabs across the top on an expanded window, with the search at
 * the bar's end; the path bar, its steps opening panels, on a medium or
 * compact one and in the editor's drawer; and `Mod+Shift+F` putting the
 * cursor in the search wherever the library is.
 */

afterEach(() => {
	Reflect.deleteProperty(window, 'matchMedia');
});

// jsdom has no `scrollIntoView`, which brings the search's highlight into view.
beforeAll(() => {
	Object.defineProperty(Element.prototype, 'scrollIntoView', {
		value: () => undefined,
		configurable: true,
	});
});
afterAll(() => {
	Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

const renderApp = (width: Width, path: string, db: DrawDatabase) => {
	stubWindowWidth(width);
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: [path] }),
	});
	render(
		<DatabaseProvider database={db}>
			<RouterProvider router={router} />
		</DatabaseProvider>
	);
	return router;
};

/** A Dropbox account connected and showing, with a drawing of its own, and one on this device. */
const twoSources = async () => {
	const db = freshDatabase();
	await bindConnection(db, { connectionId: 'c1', provider: 'dropbox', accountId: 'dbid:1' });
	await finishImport(db, 'c1');
	// Held, or the account's check lets the source go for having none.
	await holdCredential(db, 'c1');
	await createDrawing(db, { title: 'Cloud plan', connectionId: 'c1' });
	// Made after the connect, which takes in what this device held before it.
	await createDrawing(db, { title: 'Pile sketch', connectionId: LOCAL_CONNECTION_ID });
	return db;
};

const searchField = () => screen.getByRole('combobox', { name: 'Search drawings' });
const pathBar = () => screen.findByRole('navigation', { name: 'Where you are' });
/** The search key: the primary key with Shift and F, Ctrl here, as jsdom is no Mac. */
const searchKey = '{Control>}{Shift>}F{/Shift}{/Control}';

describe('the library on an expanded window', () => {
	it('has a tab for each source across the top, the search at its end, and no path bar', async () => {
		const db = await twoSources();
		renderApp('expanded', '/', db);

		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		await waitFor(() => {
			expect(
				within(tabs)
					.getAllByRole('button', { name: /^(This device|Dropbox)$/ })
					.map((tab) => tab.textContent)
			).toEqual(['Dropbox', 'This device']);
		});
		expect(
			within(tabs).getByRole('button', { name: 'Dropbox' }).getAttribute('aria-current')
		).toBe('true');
		const bar = tabs.closest('.source-bar');
		expect(bar?.contains(searchField())).toBe(true);
		expect(screen.queryByRole('navigation', { name: 'Where you are' })).toBeNull();
		// The folders are a column of their own, beside the drawings.
		expect(screen.getByRole('navigation', { name: 'Folders' })).toBeDefined();
		expect(await screen.findByRole('button', { name: /^Cloud plan/ })).toBeDefined();
	});

	it('shows another source when its tab is pressed, by the one switch the app has', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		renderApp('expanded', '/', db);

		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		await user.click(await within(tabs).findByRole('button', { name: 'This device' }));

		await waitFor(async () => {
			expect(await activeConnectionId(db)).toBe(LOCAL_CONNECTION_ID);
		});
		await waitFor(() => {
			expect(
				within(tabs)
					.getByRole('button', { name: 'This device' })
					.getAttribute('aria-current')
			).toBe('true');
		});
		expect(await screen.findByRole('button', { name: /^Pile sketch/ })).toBeDefined();
		expect(screen.queryByRole('button', { name: /^Cloud plan/ })).toBeNull();
	});

	it('puts the account panel of the source showing at the head of the folders, its ⋯ on its tab', async () => {
		const db = await twoSources();
		renderApp('expanded', '/', db);

		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		expect(
			await within(tabs).findByRole('button', { name: 'Options for “Dropbox”' })
		).toBeDefined();
		const column = screen.getByRole('navigation', { name: 'Folders' }).closest('.sidebar');
		await waitFor(() => {
			expect(column?.querySelector('.sidebar-account .account-frame')).not.toBeNull();
		});
	});

	it('puts the cursor in the search at Mod+Shift+F', async () => {
		const user = userEvent.setup();
		renderApp('expanded', '/', freshDatabase());
		await screen.findByRole('navigation', { name: 'Sources' });

		await user.keyboard(searchKey);
		expect(document.activeElement).toBe(searchField());
	});
});

describe('the library on a compact or medium window', () => {
	it('is a path bar of the source and the folder, with no tabs and no folders until asked', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		renderApp('compact', '/?f=Work', db);

		const bar = await screen.findByRole('navigation', { name: 'Where you are' });
		expect(
			await within(bar).findByRole('button', { name: 'Source: This device' })
		).toBeDefined();
		expect(within(bar).getByRole('button', { name: 'Folder: Work' })).toBeDefined();
		expect(screen.queryByRole('navigation', { name: 'Sources' })).toBeNull();
		expect(screen.queryByRole('navigation', { name: 'Folders' })).toBeNull();
		expect(screen.queryByRole('region', { name: 'Drawing' })).toBeNull();
		// The search is a button on a compact bar, not a field.
		expect(screen.queryByRole('combobox', { name: 'Search drawings' })).toBeNull();
		expect(within(bar).getByRole('button', { name: 'Search' })).toBeDefined();
	});

	it('opens the folders from the folder’s step, and puts them away once one is opened', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const router = renderApp('compact', '/', db);

		const step = await within(await pathBar()).findByRole('button', {
			name: 'Folder: All drawings',
		});
		await user.click(step);
		expect(step.getAttribute('aria-expanded')).toBe('true');
		const tree = screen.getByRole('navigation', { name: 'Folders' });
		await user.click(await within(tree).findByRole('button', { name: 'Work' }));

		await waitFor(() => {
			expect(router.state.location.search).toEqual({ f: 'Work' });
		});
		expect(screen.queryByRole('navigation', { name: 'Folders' })).toBeNull();
		const chosen = within(await pathBar()).getByRole('button', { name: 'Folder: Work' });
		// The focus goes back to the step, rather than falling to the page.
		expect(document.activeElement).toBe(chosen);
		expect(chosen.hasAttribute('aria-haspopup')).toBe(false);
	});

	it('opens the sources from the source’s step, and puts them away by the step or Escape', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		renderApp('compact', '/', db);

		const step = await within(await pathBar()).findByRole('button', {
			name: 'Source: Dropbox',
		});
		await user.click(step);
		const sources = screen.getByRole('region', { name: 'Sources' });
		expect(await within(sources).findByRole('button', { name: 'This device' })).toBeDefined();
		await user.click(step);
		expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();

		await user.click(step);
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();
		expect(document.activeElement).toBe(step);
	});

	it('shows another source chosen in the sources’ panel, and puts the panel away', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		renderApp('compact', '/', db);

		await user.click(
			await within(await pathBar()).findByRole('button', { name: 'Source: Dropbox' })
		);
		const sources = screen.getByRole('region', { name: 'Sources' });
		await user.click(await within(sources).findByRole('button', { name: 'This device' }));

		await waitFor(async () => {
			expect(await activeConnectionId(db)).toBe(LOCAL_CONNECTION_ID);
		});
		expect(
			await within(await pathBar()).findByRole('button', { name: 'Source: This device' })
		).toBeDefined();
		expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();
	});

	it('swaps the steps for the search field and back, the cursor going into it', async () => {
		const user = userEvent.setup();
		renderApp('compact', '/', freshDatabase());

		await user.click(await within(await pathBar()).findByRole('button', { name: 'Search' }));
		expect(document.activeElement).toBe(searchField());
		expect(within(await pathBar()).queryByRole('button', { name: /^Folder:/ })).toBeNull();

		await user.click(within(await pathBar()).getByRole('button', { name: 'Close search' }));
		expect(screen.queryByRole('combobox', { name: 'Search drawings' })).toBeNull();
		expect(within(await pathBar()).getByRole('button', { name: /^Folder:/ })).toBeDefined();
	});

	it('opens the search with the cursor in it at Mod+Shift+F', async () => {
		const user = userEvent.setup();
		renderApp('compact', '/', freshDatabase());
		await within(await screen.findByRole('navigation', { name: 'Where you are' })).findByRole(
			'button',
			{ name: 'Search' }
		);

		await user.keyboard(searchKey);
		await waitFor(() => {
			expect(document.activeElement).toBe(searchField());
		});
	});

	it('puts an open panel away as Mod+Shift+F swaps the steps for the field', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createFolder(db, 'Work');
		renderApp('compact', '/', db);
		await user.click(
			await within(await pathBar()).findByRole('button', { name: 'Folder: All drawings' })
		);
		expect(screen.getByRole('navigation', { name: 'Folders' })).toBeDefined();

		await user.keyboard(searchKey);
		await waitFor(() => {
			expect(document.activeElement).toBe(searchField());
		});
		expect(screen.queryByRole('navigation', { name: 'Folders' })).toBeNull();
	});

	it('has the field beside the steps on a medium window', async () => {
		renderApp('medium', '/', freshDatabase());

		const bar = await screen.findByRole('navigation', { name: 'Where you are' });
		expect(bar.contains(searchField())).toBe(true);
		expect(within(bar).getByRole('button', { name: /^Folder:/ })).toBeDefined();
	});
});

describe('the library in the editor', () => {
	it('opens its drawer with the cursor in the search at Mod+Shift+F', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		renderApp('expanded', `/?d=${made.id}`, db);
		await screen.findByRole('toolbar', { name: 'Tool options' });
		expect(screen.queryByRole('dialog', { name: 'Drawings' })).toBeNull();

		await act(async () => {
			await user.keyboard(searchKey);
		});

		const drawer = await screen.findByRole('dialog', { name: 'Drawings' });
		// The path bar, not the tabs, however wide the window: a drawer is a column.
		expect(within(drawer).getByRole('navigation', { name: 'Where you are' })).toBeDefined();
		await waitFor(() => {
			expect(document.activeElement).toBe(within(drawer).getByRole('combobox'));
		});
		// Escape empties the field and puts it away, leaving the drawer.
		await user.keyboard('{Escape}');
		expect(screen.getByRole('dialog', { name: 'Drawings' })).toBeDefined();
	});

	it('goes back to the library with the cursor in the search on a compact window', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const router = renderApp('compact', `/?d=${made.id}`, db);
		await screen.findByRole('toolbar', { name: 'Tool options' });

		await act(async () => {
			await user.keyboard(searchKey);
		});

		await waitFor(() => {
			expect(router.state.location.search).toEqual({});
		});
		await waitFor(() => {
			expect(document.activeElement).toBe(searchField());
		});
	});
});

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../../src/styles/library.css'), 'utf8').replace(
	/\/\*[\s\S]*?\*\//g,
	''
);

/** Every declaration of every rule whose selector list names `selector`. */
const declarationsOf = (selector: string): string =>
	[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter(([, selectors]) =>
			(selectors ?? '')
				.split(',')
				.map((each) => each.trim())
				.includes(selector)
		)
		.map(([, , body]) => body)
		.join('\n');

describe('library.css', () => {
	it.each(['.source-tab', '.path-step'])(
		'keeps %s at least a target in either direction',
		(selector) => {
			const rule = declarationsOf(selector);
			expect(rule).toMatch(/min-height: var\(--target\)/);
			expect(rule).toMatch(/min-width: var\(--target\)/);
		}
	);

	it('reads no window width: the frame says the layout, and a bar fits itself', () => {
		expect(css).not.toMatch(/@media/);
		expect(css).toMatch(/@container path-bar/);
	});
});

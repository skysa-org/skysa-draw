import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { routeTree } from '../../src/routeTree.gen';
import { bindConnection, finishImport } from '../../src/store/connection.js';
import { DatabaseProvider } from '../../src/store/database.js';
import { activeConnectionId, type DrawDatabase, LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing } from '../../src/store/drawings.js';
import { createFolder } from '../../src/store/folders.js';
import { rememberFolder } from '../../src/store/lastOpen.js';
import { stubWindowWidth, type Width } from '../drawing/support/window.js';
import { holdCredential } from '../support/connection.js';
import { freshDatabase } from '../support/db.js';
import { openIn, placeOf } from '../support/place.js';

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
					// The words shown, not the hidden bold copy that holds the tab's width.
					.map(
						(tab) =>
							tab.querySelector('.source-tab-name > span:first-child')?.textContent
					)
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

	it('gives the focus back to the tab once it is renamed from its ⋯', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		renderApp('expanded', '/', db);

		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		await user.click(
			await within(tabs).findByRole('button', { name: 'Options for “Dropbox”' })
		);
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		const field = await within(tabs).findByRole('textbox', { name: 'Source name' });
		await user.clear(field);
		await user.type(field, 'Work{Enter}');

		const tab = await within(tabs).findByRole('button', { name: 'Work' });
		await waitFor(() => {
			expect(document.activeElement).toBe(tab);
		});
	});

	it('keeps the focus where a click took it while a tab was renamed, keeping the name', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		renderApp('expanded', '/', db);

		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		await user.click(
			await within(tabs).findByRole('button', { name: 'Options for “Dropbox”' })
		);
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		const field = await within(tabs).findByRole('textbox', { name: 'Source name' });
		await user.clear(field);
		await user.type(field, 'Work');
		await user.click(searchField());

		expect(await within(tabs).findByRole('button', { name: 'Work' })).toBeDefined();
		expect(document.activeElement).toBe(searchField());
	});

	it('gives the focus back to the tab at once when its rename is let go with Escape', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		renderApp('expanded', '/', db);

		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		await user.click(
			await within(tabs).findByRole('button', { name: 'Options for “Dropbox”' })
		);
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		const field = await within(tabs).findByRole('textbox', { name: 'Source name' });
		await user.type(field, ' typed{Escape}');

		expect(within(tabs).queryByRole('textbox', { name: 'Source name' })).toBeNull();
		expect(document.activeElement).toBe(within(tabs).getByRole('button', { name: 'Dropbox' }));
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
		renderApp('compact', '/#/Work/', db);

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
			expect(openIn(router)).toEqual({ folder: 'Work' });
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

	it('puts the focus back on the Search button as the field is put away, with no frame to wait for', async () => {
		const user = userEvent.setup();
		renderApp('compact', '/', freshDatabase());

		const bar = await pathBar();
		await user.click(await within(bar).findByRole('button', { name: 'Search' }));
		act(() => {
			fireEvent.click(within(bar).getByRole('button', { name: 'Close search' }));
		});
		expect(document.activeElement).toBe(within(bar).getByRole('button', { name: 'Search' }));

		await user.click(within(bar).getByRole('button', { name: 'Search' }));
		act(() => {
			fireEvent.keyDown(searchField(), { key: 'Escape' });
		});
		expect(document.activeElement).toBe(within(bar).getByRole('button', { name: 'Search' }));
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
		renderApp('expanded', `/#/${made.id}`, db);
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
		const router = renderApp('compact', `/#/${made.id}`, db);
		await screen.findByRole('toolbar', { name: 'Tool options' });

		await act(async () => {
			await user.keyboard(searchKey);
		});

		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: '' });
		});
		await waitFor(() => {
			expect(document.activeElement).toBe(searchField());
		});
	});
});

/** The router's position in the tab's history: a push moves it on, Back back, a replace nowhere. */
const indexIn = (router: ReturnType<typeof renderApp>): number =>
	router.history.location.state.__TSR_index;

/** Back, as the browser's button or a swipe gives it. */
const back = async (router: ReturnType<typeof renderApp>) => {
	await act(async () => {
		router.history.back();
		await Promise.resolve();
	});
};

describe('the address and the history', () => {
	it('puts the source showing into the hash, and the folder open last after it', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		await rememberFolder(db, LOCAL_CONNECTION_ID, 'Work');
		const router = renderApp('expanded', '/?enter=code', db);

		await waitFor(() => {
			expect(placeOf(router)).toEqual({ source: LOCAL_CONNECTION_ID, folder: 'Work' });
		});
		// Read and taken out of the query, the place in the hash staying.
		await waitFor(() => {
			expect(router.state.location.search).toEqual({});
		});
		expect(placeOf(router)).toEqual({ source: LOCAL_CONNECTION_ID, folder: 'Work' });
		expect(indexIn(router)).toBe(0);
	});

	it('puts a path bar’s panel away at Back, and leaves the place as it was', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const router = renderApp('compact', '/#local/', db);
		const step = await within(await pathBar()).findByRole('button', {
			name: 'Folder: All drawings',
		});
		const before = indexIn(router);

		await user.click(step);
		expect(await screen.findByRole('navigation', { name: 'Folders' })).toBeDefined();
		expect(indexIn(router)).toBe(before + 1);

		await back(router);
		await waitFor(() => {
			expect(screen.queryByRole('navigation', { name: 'Folders' })).toBeNull();
		});
		expect(indexIn(router)).toBe(before);
		expect(placeOf(router)).toEqual({ source: LOCAL_CONNECTION_ID, folder: '' });
	});

	it('leaves no step behind for a panel opened and put away by its step', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		const router = renderApp('compact', '/', db);
		const step = await within(await pathBar()).findByRole('button', {
			name: 'Source: Dropbox',
		});
		await waitFor(() => {
			expect(placeOf(router)).toEqual({ source: 'c1', folder: '' });
		});
		const before = indexIn(router);

		await user.click(step);
		expect(screen.getByRole('region', { name: 'Sources' })).toBeDefined();
		await user.click(step);
		await waitFor(() => {
			expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();
		});
		expect(indexIn(router)).toBe(before);

		// Nor for one put away by Escape.
		await user.click(step);
		await user.keyboard('{Escape}');
		await waitFor(() => {
			expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();
		});
		expect(indexIn(router)).toBe(before);
	});

	it('takes the panel’s step for a folder chosen in it, so Back goes to the place before', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const router = renderApp('compact', '/#local/', db);
		const before = indexIn(router);

		await user.click(
			await within(await pathBar()).findByRole('button', { name: 'Folder: All drawings' })
		);
		const tree = screen.getByRole('navigation', { name: 'Folders' });
		await user.click(await within(tree).findByRole('button', { name: 'Work' }));
		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: 'Work' });
		});
		expect(indexIn(router)).toBe(before + 1);
		expect(screen.queryByRole('navigation', { name: 'Folders' })).toBeNull();

		await back(router);
		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: '' });
		});
		expect(screen.queryByRole('navigation', { name: 'Folders' })).toBeNull();
		expect(
			await within(await pathBar()).findByRole('button', { name: 'Folder: All drawings' })
		).toBeDefined();
	});

	it('closes the editor’s library drawer at Back, the drawing staying open', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const router = renderApp('expanded', `/#local/${made.id}`, db);
		await screen.findByRole('toolbar', { name: 'Tool options' });
		const before = indexIn(router);

		await user.click(screen.getByRole('button', { name: 'Drawings' }));
		const drawer = await screen.findByRole('dialog', { name: 'Drawings' });
		await user.click(
			await within(drawer).findByRole('button', { name: 'Folder: All drawings' })
		);
		expect(within(drawer).getByRole('navigation', { name: 'Folders' })).toBeDefined();
		expect(indexIn(router)).toBe(before + 2);

		// The panel in it first, then the drawer.
		await back(router);
		await waitFor(() => {
			expect(screen.queryByRole('navigation', { name: 'Folders' })).toBeNull();
		});
		expect(screen.getByRole('dialog', { name: 'Drawings' })).toBeDefined();
		await back(router);
		await waitFor(() => {
			expect(screen.queryByRole('dialog', { name: 'Drawings' })).toBeNull();
		});
		expect(openIn(router)).toEqual({ folder: '', drawing: made.id });
		expect(screen.getByRole('toolbar', { name: 'Tool options' })).toBeDefined();
		expect(indexIn(router)).toBe(before);
	});

	it('closes the drawer by its button without a step left behind', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const router = renderApp('expanded', `/#local/${made.id}`, db);
		await screen.findByRole('toolbar', { name: 'Tool options' });
		const before = indexIn(router);

		await user.click(screen.getByRole('button', { name: 'Drawings' }));
		const drawer = await screen.findByRole('dialog', { name: 'Drawings' });
		await user.click(within(drawer).getByRole('button', { name: 'Close panel' }));
		await waitFor(() => {
			expect(screen.queryByRole('dialog', { name: 'Drawings' })).toBeNull();
		});
		expect(indexIn(router)).toBe(before);
	});

	it('pushes another source shown, and shows the one before again at Back', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		const router = renderApp('expanded', '/', db);
		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		await waitFor(() => {
			expect(placeOf(router)).toEqual({ source: 'c1', folder: '' });
		});

		await user.click(await within(tabs).findByRole('button', { name: 'This device' }));
		await waitFor(() => {
			expect(placeOf(router)).toEqual({ source: LOCAL_CONNECTION_ID, folder: '' });
		});
		expect(await screen.findByRole('button', { name: /^Pile sketch/ })).toBeDefined();

		await back(router);
		await waitFor(async () => {
			expect(await activeConnectionId(db)).toBe('c1');
		});
		expect(await screen.findByRole('button', { name: /^Cloud plan/ })).toBeDefined();
		expect(placeOf(router)).toEqual({ source: 'c1', folder: '' });
	});

	it('opens the sources’ panel the address asked for in place, so it can be put away', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const router = renderApp('compact', '/?enter=code', db);
		expect(await screen.findByRole('region', { name: 'Sources' })).toBeDefined();
		await waitFor(() => {
			expect(router.state.location.search).toEqual({});
		});
		// In the entry that asked, not a step over it: the entry before would be
		// the address still asking, and Back to it would open the panel again.
		expect(indexIn(router)).toBe(0);

		await user.keyboard('{Escape}');
		await waitFor(() => {
			expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();
		});
		// And stays put away, the ask gone from the address for good.
		await new Promise((done) => setTimeout(done, 100));
		expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();
		expect(router.state.location.search).toEqual({});
		expect(indexIn(router)).toBe(0);
	});

	it('lands where Forward went when Back to another source is overtaken by it', async () => {
		const user = userEvent.setup();
		const db = await twoSources();
		const router = renderApp('expanded', '/', db);
		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		await waitFor(() => {
			expect(placeOf(router)).toEqual({ source: 'c1', folder: '' });
		});
		await user.click(await within(tabs).findByRole('button', { name: 'This device' }));
		await waitFor(() => {
			expect(placeOf(router)).toEqual({ source: LOCAL_CONNECTION_ID, folder: '' });
		});
		const top = indexIn(router);

		// Forward before the source Back asked for has shown.
		await act(async () => {
			router.history.back();
			await Promise.resolve();
		});
		await act(async () => {
			router.history.forward();
			await Promise.resolve();
		});
		await new Promise((done) => setTimeout(done, 300));

		await waitFor(async () => {
			expect(await activeConnectionId(db)).toBe(LOCAL_CONNECTION_ID);
		});
		expect(placeOf(router)).toEqual({ source: LOCAL_CONNECTION_ID, folder: '' });
		// No step pushed over the Forward history.
		expect(indexIn(router)).toBe(top);
		expect(router.history.length).toBe(top + 1);
	});

	it('opens a drawing a link names in another source, showing that source', async () => {
		const db = await twoSources();
		const sketch = (await db.drawings.toArray()).find((row) => row.title === 'Pile sketch');
		renderApp('expanded', `/#${LOCAL_CONNECTION_ID}/${sketch?.id ?? ''}`, db);

		expect(await screen.findByRole('heading', { name: 'Pile sketch' })).toBeDefined();
		expect(await activeConnectionId(db)).toBe(LOCAL_CONNECTION_ID);
	});

	it('puts an address naming a source this device does not have right', async () => {
		const db = freshDatabase();
		const router = renderApp('compact', '/#gone/Work/', db);

		await waitFor(() => {
			expect(placeOf(router)).toEqual({ source: LOCAL_CONNECTION_ID, folder: '' });
		});
		expect(await activeConnectionId(db)).toBe(LOCAL_CONNECTION_ID);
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

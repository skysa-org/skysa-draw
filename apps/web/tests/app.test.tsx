import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { routeTree } from '../src/routeTree.gen';
import { bindConnection, finishImport } from '../src/store/connection.js';
import { DatabaseProvider } from '../src/store/database.js';
import { type DrawDatabase, drawingKey } from '../src/store/db.js';
import { createDrawing } from '../src/store/drawings.js';
import { KEEP_ASKED_KEY } from '../src/store/keeping.js';
import { isTombstone } from '../src/store/rowStates.js';
import { holdCredential } from './support/connection.js';
import { freshDatabase } from './support/db.js';
import { openIn } from './support/place.js';

/**
 * The app at `/`, over a database of the test's own: the library, and a
 * drawing opened in the editor, with the library in a drawer from its top bar
 * (docs/ARCHITECTURE.md §7, "The interface"). jsdom has no `matchMedia`, so
 * the window is expanded.
 */
const renderApp = (path = '/', db: DrawDatabase = freshDatabase()) => {
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: [path] }),
	});
	render(
		<DatabaseProvider database={db}>
			<RouterProvider router={router} />
		</DatabaseProvider>
	);
	return { db, router };
};

/** The drawings not deleted: a delete keeps a tombstone until the source hears of it. */
const liveDrawings = async (db: DrawDatabase): Promise<number> =>
	(await db.drawings.toArray()).filter((row) => !isTombstone(row)).length;

/**
 * The drawing called `title`, open, with its tools. While it loads the frame
 * is a still one with a top bar of its own, which gives way to the open
 * frame's, and a menu, a drawer or a field opened on it goes with it: on a
 * slow runner a test that pressed the bar as soon as the title showed pressed
 * the still one.
 */
const opened = async (title: string) => {
	await screen.findByRole('toolbar', { name: 'Tool options' });
	return screen.getByRole('heading', { name: title });
};

/** The top bar's More menu, open, and the item named, once the drawing is open. */
const more = async (user: ReturnType<typeof userEvent.setup>, item: string) => {
	await screen.findByRole('toolbar', { name: 'Tool options' });
	await user.click(screen.getByRole('button', { name: 'More' }));
	await user.click(await screen.findByRole('menuitem', { name: item }));
};

describe('the app', () => {
	it('starts with no drawings, and makes one into the open folder, opening it', async () => {
		const user = userEvent.setup();
		const { db, router } = renderApp();
		expect(await screen.findByText('No drawings here yet.')).toBeDefined();

		await user.click(screen.getByRole('button', { name: 'New drawing' }));

		expect(await screen.findByRole('heading', { name: 'Untitled' })).toBeDefined();
		expect(await db.drawings.count()).toBe(1);
		const [made] = await db.drawings.toArray();
		expect(openIn(router)).toEqual({ folder: '', drawing: made?.id });
		// Found, not got: under a loaded run the editor's frame may come a moment after the title.
		expect(await screen.findByRole('toolbar', { name: 'Tools' })).toBeDefined();

		// The library is a drawer from the top bar, with the drawing current in it.
		await user.click(screen.getByRole('button', { name: 'Drawings' }));
		const library = await screen.findByRole('dialog', { name: 'Drawings' });
		expect(
			(await within(library).findByRole('button', { name: /^Untitled/ })).getAttribute(
				'aria-current'
			)
		).toBe('true');
	});

	it('opens a folder, refuses a second of the same name, and makes a drawing there', async () => {
		const user = userEvent.setup();
		const { db, router } = renderApp();

		await user.click(await screen.findByRole('button', { name: 'New folder' }));
		await user.type(screen.getByLabelText('Folder name'), 'Work{Enter}');

		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: 'Work' });
		});
		const work = await screen.findByRole('button', { name: 'Work' });
		expect(work.getAttribute('aria-current')).toBe('page');

		await user.click(screen.getByRole('button', { name: 'New folder' }));
		await user.type(screen.getByLabelText('Folder name'), 'work{Enter}');
		expect(await screen.findByRole('alert')).toHaveProperty(
			'textContent',
			'There is already a folder called “work”.'
		);
		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		await user.click(screen.getByRole('button', { name: 'New drawing' }));
		await waitFor(async () => {
			expect((await db.drawings.toArray()).map((row) => row.path)).toEqual([
				'Work/untitled.svg',
			]);
		});
		expect(await screen.findByRole('heading', { name: 'Untitled' })).toBeDefined();
		expect(openIn(router)).toMatchObject({ folder: 'Work' });
	});

	it('lists every drawing under All drawings, and a folder’s inner ones under their paths', async () => {
		const db = freshDatabase();
		await createDrawing(db, { title: 'Deep', folderPath: 'Work/Q3', now: () => 1 });
		await createDrawing(db, { title: 'Own', folderPath: 'Work', now: () => 2 });
		await createDrawing(db, { title: 'Loose', now: () => 3 });
		renderApp('/', db);

		const list = await screen.findByRole('region', { name: 'Drawings' });
		const q3 = await within(list).findByRole('region', { name: 'Work/Q3' });
		expect(within(q3).getByRole('button', { name: /^Deep/ })).toBeDefined();
		const work = within(list).getByRole('region', { name: 'Work' });
		expect(within(work).getByRole('button', { name: /^Own/ })).toBeDefined();
		// The loose one first, under no heading, then each folder in the sidebar's order.
		expect(
			within(list)
				.getAllByRole('button', { name: /^(Deep|Own|Loose)/ })
				.map((row) => row.querySelector('.drawing-row-title')?.textContent)
		).toEqual(['Loose', 'Own', 'Deep']);
	});

	it('has the sources as tabs over the library, and as the path bar’s first step in the editor’s drawer', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const { router } = renderApp('/', db);

		const tabs = await screen.findByRole('navigation', { name: 'Sources' });
		expect(
			(await within(tabs).findByRole('button', { name: 'This device' })).getAttribute(
				'aria-current'
			)
		).toBe('true');
		await user.click(await screen.findByRole('button', { name: /^Plan/ }));
		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: '', drawing: made.id });
		});
		expect(await opened('Plan')).toBeDefined();

		await user.click(await screen.findByRole('button', { name: 'Drawings' }));
		const library = await screen.findByRole('dialog', { name: 'Drawings' });
		const bar = within(library).getByRole('navigation', { name: 'Where you are' });
		// The drawing's name comes from a live query: waited for, not assumed there.
		expect(await within(bar).findByText('Plan')).toBeDefined();
		await user.click(await within(bar).findByRole('button', { name: 'Source: This device' }));
		expect(within(library).getByRole('region', { name: 'Sources' })).toBeDefined();
	});

	it('says how connecting went on the way back from the provider, once, until put away', async () => {
		const user = userEvent.setup();
		const { router } = renderApp('/?connect=ok#/Work/');

		const said = await screen.findByText('Storage connected. Your drawings will sync with it.');
		// Out of the address at once, so a reload does not say it again.
		await waitFor(() => {
			expect(router.state.location.search).toEqual({});
		});
		// Where the user is stays where it was.
		expect(openIn(router)).toEqual({ folder: 'Work' });
		expect(said.closest('[role="status"]')).not.toBeNull();

		await user.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(
			screen.queryByText('Storage connected. Your drawings will sync with it.')
		).toBeNull();
	});

	it('says why the operator would not take the account, as an alert', async () => {
		renderApp('/?connect=refused&code=lapsed');

		expect((await screen.findByRole('alert')).textContent).toContain(
			"This account's access to sync on this server has lapsed, so storage was not connected."
		);
	});

	it('says nothing for an outcome this build has no words for', async () => {
		const { router } = renderApp('/?connect=signin');

		await screen.findByText('No drawings here yet.');
		expect(screen.queryByRole('alert')).toBeNull();
		expect(router.state.location.search).toEqual({});
	});

	it('renames the open drawing on a double-click of its title, and Escape keeps the old one', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Before' });
		renderApp(`/#/${made.id}`, db);
		const heading = await opened('Before');
		expect(heading.getAttribute('title')).toBe('Double-click to rename');

		await user.dblClick(heading);
		expect(document.activeElement).toBe(screen.getByLabelText('Title'));
		await user.keyboard('{Escape}');
		expect(screen.queryByLabelText('Title')).toBeNull();
		expect(screen.getByRole('heading', { name: 'Before' })).toBeDefined();

		await user.dblClick(screen.getByRole('heading', { name: 'Before' }));
		await user.keyboard('After{Enter}');
		expect(await screen.findByRole('heading', { name: 'After' })).toBeDefined();
		expect((await db.drawings.get(drawingKey(made)))?.title).toBe('After');
	});

	it('renames and deletes the open drawing from the top bar', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Before' });
		const { router } = renderApp(`/#/${made.id}`, db);
		expect(await screen.findByRole('heading', { name: 'Before' })).toBeDefined();

		await more(user, 'Rename');
		await user.clear(screen.getByLabelText('Title'));
		await user.type(screen.getByLabelText('Title'), 'After{Enter}');
		expect(await screen.findByRole('heading', { name: 'After' })).toBeDefined();
		expect((await db.drawings.get(drawingKey(made)))?.path).toBe('after.svg');

		await more(user, 'Delete');
		const asked = await screen.findByRole('alertdialog');
		expect(asked.textContent).toContain('Delete “After”?');
		await user.click(within(asked).getByRole('button', { name: 'Cancel' }));
		expect(await liveDrawings(db)).toBe(1);

		await more(user, 'Delete');
		await user.click(
			within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
		);
		expect(await screen.findByText('Choose a drawing, or make a new one.')).toBeDefined();
		// Kept as a tombstone, for the delete to reach the source's storage.
		expect(await liveDrawings(db)).toBe(0);
		expect(openIn(router)).toEqual({ folder: '' });

		// And offered back, for a few seconds: Undo brings it back, open.
		const notice = await screen.findByText('“After” deleted.');
		await user.click(
			within(notice.closest('.deleted-notice') as HTMLElement).getByRole('button', {
				name: 'Undo',
			})
		);
		expect(await opened('After')).toBeDefined();
		expect(await liveDrawings(db)).toBe(1);
		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: '', drawing: made.id });
		});
		expect(screen.queryByText('“After” deleted.')).toBeNull();
	});
});

describe('asking the browser to keep the drawings', () => {
	/** `navigator.storage` as a browser that has not agreed, and says no when asked. */
	const standIn = () => {
		const keeper = {
			persisted: vi.fn(() => Promise.resolve(false)),
			persist: vi.fn(() => Promise.resolve(false)),
		};
		Object.defineProperty(navigator, 'storage', { configurable: true, value: keeper });
		return keeper;
	};

	afterEach(() => {
		Reflect.deleteProperty(navigator, 'storage');
	});

	/** Long enough for a request made after a write to have been made. */
	const settled = () =>
		act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});

	it('asks once, when the first drawing is made on a device with nothing connected', async () => {
		const user = userEvent.setup();
		const keeper = standIn();
		const { db } = renderApp();
		// Not on load: in Firefox the request is a prompt, and nothing is stored yet.
		await screen.findByText('No drawings here yet.');
		await settled();
		expect(keeper.persist).not.toHaveBeenCalled();

		await user.click(screen.getByRole('button', { name: 'New drawing' }));
		await waitFor(() => {
			expect(keeper.persist).toHaveBeenCalledTimes(1);
		});
		expect(await db.prefs.get(KEEP_ASKED_KEY)).toBeDefined();

		await opened('Untitled');
		await user.click(screen.getByRole('button', { name: 'Drawings' }));
		const library = await screen.findByRole('dialog', { name: 'Drawings' });
		await user.click(within(library).getByRole('button', { name: 'New drawing' }));
		await waitFor(async () => {
			expect(await liveDrawings(db)).toBe(2);
		});
		await settled();
		expect(keeper.persist).toHaveBeenCalledTimes(1);
	});

	it('does not ask for a drawing made in a source that syncs', async () => {
		const user = userEvent.setup();
		const keeper = standIn();
		const db = freshDatabase();
		await bindConnection(db, { connectionId: 'c1', provider: 'dropbox', accountId: 'dbid:1' });
		await finishImport(db, 'c1');
		// Held, or the account's check lets the source go for having none, and a
		// slow run makes the drawing in the device's own pile.
		await holdCredential(db, 'c1');
		renderApp('/', db);

		await user.click(await screen.findByRole('button', { name: 'New drawing' }));
		// Where it was made, not only that it was: a drawing in the device's own
		// pile is the one thing that would ask, so a failure here says which of
		// the two went wrong, the source chosen or the request.
		await waitFor(async () => {
			expect((await db.drawings.toArray()).map((row) => row.connectionId)).toEqual(['c1']);
		});
		await settled();

		expect(keeper.persist).not.toHaveBeenCalled();
	});

	it('asks again when the app is installed, without spending the first drawing’s request', async () => {
		const keeper = standIn();
		const { db } = renderApp();
		await screen.findByText('No drawings here yet.');

		act(() => {
			window.dispatchEvent(new Event('appinstalled'));
		});
		await waitFor(() => {
			expect(keeper.persist).toHaveBeenCalledTimes(1);
		});
		expect(await db.prefs.get(KEEP_ASKED_KEY)).toBeUndefined();
	});
});

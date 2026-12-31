import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { DRAWING_TYPE, FOLDER_TYPE } from '../../src/components/sidebar/FolderTree.js';
import { routeTree } from '../../src/routeTree.gen';
import { DatabaseProvider } from '../../src/store/database.js';
import { type DrawDatabase, LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing, getDrawing } from '../../src/store/drawings.js';
import { createFolder } from '../../src/store/folders.js';
import { rememberFolder } from '../../src/store/lastOpen.js';
import { setDrawingPinned } from '../../src/store/pins.js';
import { isLive } from '../../src/store/rowStates.js';
import { freshDatabase } from '../support/db.js';
import { openIn } from '../support/place.js';

const renderApp = (path: string, db: DrawDatabase) => {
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

const library = async () => {
	const db = freshDatabase();
	await createFolder(db, 'Work');
	await createFolder(db, 'Q3', { parentPath: 'Work' });
	await createFolder(db, 'Play');
	const deep = await createDrawing(db, { title: 'Deep', folderPath: 'Work/Q3' });
	return { db, deep };
};

const folders = () => screen.getByRole('navigation', { name: 'Folders' });
const row = async (name: string) =>
	within(await screen.findByRole('navigation', { name: 'Folders' })).findByRole('button', {
		name,
	});

const transfer = () => {
	const data = new Map<string, string>();
	return {
		get types() {
			return [...data.keys()];
		},
		setData: (type: string, value: string) => data.set(type, value),
		getData: (type: string) => data.get(type) ?? '',
		effectAllowed: 'all',
		dropEffect: 'none',
	};
};

const livePaths = async (db: DrawDatabase) =>
	(await db.drawings.toArray()).filter(isLive).map((each) => each.path);

describe('the folder tree', () => {
	it('shows a folder’s folders only while it is open, by its chevron or Right and Left', async () => {
		const user = userEvent.setup();
		const { db } = await library();
		renderApp('/', db);

		const work = await row('Work');
		expect(work.getAttribute('aria-expanded')).toBe('false');
		expect(within(folders()).queryByRole('button', { name: 'Q3' })).toBeNull();
		expect(work.textContent).toBe('Work1');
		expect(
			document.getElementById(work.getAttribute('aria-describedby') ?? '')?.textContent
		).toBe('1 drawing');
		expect((await row('Play')).hasAttribute('aria-expanded')).toBe(false);

		await user.click(screen.getByRole('button', { name: 'Folders inside “Work”' }));
		expect(await row('Q3')).toBeDefined();
		expect(work.getAttribute('aria-expanded')).toBe('true');

		work.focus();
		await user.keyboard('{ArrowLeft}');
		await waitFor(() => {
			expect(within(folders()).queryByRole('button', { name: 'Q3' })).toBeNull();
		});
		await user.keyboard('{ArrowRight}');
		const q3 = await row('Q3');
		await user.keyboard('{ArrowRight}');
		expect(document.activeElement).toBe(q3);
		await user.keyboard('{ArrowLeft}');
		expect(document.activeElement).toBe(work);
		await user.keyboard('{ArrowUp}');
		expect(document.activeElement).toBe(await row('Play'));
		await user.keyboard('{ArrowUp}');
		expect(document.activeElement).toBe(await row('All drawings'));
	});

	it('opens the folders an open folder is in', async () => {
		const { db } = await library();
		renderApp('/#/Work/Q3/', db);
		expect((await row('Q3')).getAttribute('aria-current')).toBe('page');
	});

	it('makes a folder inside another from its menu', async () => {
		const user = userEvent.setup();
		const { db } = await library();
		const router = renderApp('/', db);

		await user.click(await screen.findByRole('button', { name: 'More for “Play”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'New folder' }));
		await user.type(screen.getByLabelText('Folder name'), 'Games{Enter}');
		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: 'Play/Games' });
		});
		expect((await row('Games')).getAttribute('aria-current')).toBe('page');
	});

	it('renames a folder from its menu, keeping the open folder open where it went', async () => {
		const user = userEvent.setup();
		const { db, deep } = await library();
		const router = renderApp('/#/Work/Q3/', db);

		await user.click(await screen.findByRole('button', { name: 'More for “Work”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		const field = screen.getByLabelText('Folder name');
		expect(field).toHaveProperty('value', 'Work');
		await user.clear(field);
		await user.type(field, 'Jobs{Enter}');

		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: 'Jobs/Q3' });
		});
		expect((await getDrawing(db, deep.id))?.path).toBe('Jobs/Q3/deep.svg');
	});

	it('refuses a rename onto a folder that is there, in the form', async () => {
		const user = userEvent.setup();
		const { db } = await library();
		renderApp('/', db);

		await user.click(await screen.findByRole('button', { name: 'More for “Play”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		const field = screen.getByLabelText('Folder name');
		await user.clear(field);
		await user.type(field, 'work{Enter}');
		expect(await screen.findByRole('alert')).toHaveProperty(
			'textContent',
			'There is already a folder called “work”.'
		);
		expect((await db.folders.toArray()).map((each) => each.path)).toContain('Play');
	});

	it('moves a folder from its menu into another, or to the top level', async () => {
		const user = userEvent.setup();
		const { db, deep } = await library();
		renderApp('/', db);

		await user.click(await screen.findByRole('button', { name: 'More for “Work”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Move…' }));
		const dialog = await screen.findByRole('dialog', { name: 'Move “Work”' });
		expect(
			within(dialog)
				.getAllByRole('radio')
				.map((radio) => radio.closest('label')?.textContent)
		).toEqual(['Play']);
		await user.click(within(dialog).getByRole('button', { name: 'Move' }));

		await waitFor(async () => {
			expect((await getDrawing(db, deep.id))?.path).toBe('Play/Work/Q3/deep.svg');
		});
		expect(await row('Work')).toBeDefined();
	});

	it('asks before deleting a folder, and offers it back with its drawings', async () => {
		const user = userEvent.setup();
		const { db, deep } = await library();
		const router = renderApp('/#/Work/', db);

		await user.click(await screen.findByRole('button', { name: 'More for “Work”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		const question = await screen.findByRole('alertdialog', { name: 'Delete' });
		expect(question.textContent).toContain('Delete the folder “Work” and the 1 drawing in it?');
		await user.click(within(question).getByRole('button', { name: 'Delete' }));

		await screen.findByText('Folder “Work” and 1 drawing deleted.');
		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: '' });
		});
		expect(await livePaths(db)).toEqual([]);
		await waitFor(() => {
			expect(within(folders()).queryByRole('button', { name: 'Work' })).toBeNull();
		});

		await user.click(screen.getByRole('button', { name: 'Undo' }));
		await waitFor(async () => {
			expect((await getDrawing(db, deep.id))?.path).toBe('Work/Q3/deep.svg');
		});
		expect(await row('Work')).toBeDefined();
	});

	it('puts the focus back on the row when Rename or Delete is put away', async () => {
		const user = userEvent.setup();
		const { db } = await library();
		renderApp('/', db);

		await user.click(await screen.findByRole('button', { name: 'More for “Play”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		await user.keyboard('{Escape}');
		await waitFor(async () => {
			expect(document.activeElement).toBe(await row('Play'));
		});

		await user.click(screen.getByRole('button', { name: 'More for “Play”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		const question = await screen.findByRole('alertdialog', { name: 'Delete' });
		await user.click(within(question).getByRole('button', { name: 'Cancel' }));
		await waitFor(async () => {
			expect(document.activeElement).toBe(await row('Play'));
		});
	});

	it('leaves a folder be when its delete is cancelled', async () => {
		const user = userEvent.setup();
		const { db } = await library();
		renderApp('/', db);

		await user.click(await screen.findByRole('button', { name: 'More for “Play”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		const question = await screen.findByRole('alertdialog', { name: 'Delete' });
		expect(question.textContent).toContain('Delete the folder “Play”?');
		await user.click(within(question).getByRole('button', { name: 'Cancel' }));
		expect(await row('Play')).toBeDefined();
		expect((await db.folders.toArray()).map((each) => each.path)).toContain('Play');
	});

	it('takes a drawing dragged from the list onto a folder', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Play');
		const made = await createDrawing(db, { title: 'Kite' });
		renderApp('/', db);

		const list = await screen.findByRole('region', { name: 'Drawings' });
		const drawing = await within(list).findByRole('button', { name: /^Kite/ });
		const data = transfer();
		fireEvent.dragStart(drawing, { dataTransfer: data });
		expect(data.getData(DRAWING_TYPE)).toBe(made.id);
		const play = await row('Play');
		fireEvent.dragOver(play, { dataTransfer: data });
		fireEvent.drop(play, { dataTransfer: data });

		await waitFor(async () => {
			expect((await getDrawing(db, made.id))?.path).toBe('Play/kite.svg');
		});
	});

	it('takes a folder dragged onto another, and refuses one dragged into itself', async () => {
		const { db, deep } = await library();
		renderApp('/', db);

		const work = await row('Work');
		const data = transfer();
		fireEvent.dragStart(work, { dataTransfer: data });
		expect(data.getData(FOLDER_TYPE)).toBe('Work');
		fireEvent.drop(work, { dataTransfer: data });
		expect((await screen.findByRole('alert')).textContent).toBe(
			'A folder cannot be moved inside itself.'
		);

		fireEvent.drop(await row('Play'), { dataTransfer: data });
		await waitFor(async () => {
			expect((await getDrawing(db, deep.id))?.path).toBe('Play/Work/Q3/deep.svg');
		});
	});

	it('pins a folder to the top or the bottom of the folders beside it, from its menu', async () => {
		const user = userEvent.setup();
		const { db } = await library();
		renderApp('/', db);
		const order = () =>
			[...folders().querySelectorAll('.folder-row')].map((each) => each.textContent);
		await row('Work');
		expect(order()).toEqual(['All drawings', 'Play0', 'Work1']);

		await user.click(screen.getByRole('button', { name: 'More for “Work”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Pin to top' }));
		await waitFor(() => {
			expect(order()).toEqual(['All drawings', 'Work1', 'Play0']);
		});
		const work = await row('Work');
		expect(
			(work.getAttribute('aria-describedby') ?? '')
				.split(' ')
				.map((id) => document.getElementById(id)?.textContent)
		).toEqual(['1 drawing', 'Pinned to the top']);

		await user.click(screen.getByRole('button', { name: 'More for “Play”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Pin to top' }));
		await waitFor(async () => {
			expect((await row('Play')).closest('.folder-item')?.getAttribute('data-pinned')).toBe(
				'top'
			);
		});
		await user.click(screen.getByRole('button', { name: 'More for “Work”' }));
		expect(screen.queryByRole('menuitem', { name: 'Pin to top' })).toBeNull();
		await user.click(await screen.findByRole('menuitem', { name: 'Pin to bottom' }));
		await waitFor(async () => {
			expect((await row('Work')).closest('.folder-item')?.getAttribute('data-pinned')).toBe(
				'bottom'
			);
		});
		expect(order()).toEqual(['All drawings', 'Play0', 'Work1']);

		await user.click(screen.getByRole('button', { name: 'More for “Work”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Unpin' }));
		await waitFor(async () => {
			expect((await row('Work')).closest('.folder-item')?.hasAttribute('data-pinned')).toBe(
				false
			);
		});
	});

	it('keeps the folders open on this device, and opens the folder open last', async () => {
		const user = userEvent.setup();
		const { db } = await library();
		const first = renderApp('/#/Play/', db);
		await user.click(await screen.findByRole('button', { name: 'Folders inside “Work”' }));
		expect(await row('Q3')).toBeDefined();
		await waitFor(() => {
			expect(openIn(first)).toEqual({ folder: 'Play' });
		});
		cleanup();

		const again = renderApp('/', db);
		await waitFor(() => {
			expect(openIn(again)).toEqual({ folder: 'Play' });
		});
		expect((await row('Q3')).getAttribute('aria-current')).toBeNull();
		cleanup();

		const named = renderApp('/#/Work/', db);
		expect((await row('Work')).getAttribute('aria-current')).toBe('page');
		expect(openIn(named)).toEqual({ folder: 'Work' });
	});

	it('opens All drawings where the folder open last is gone', async () => {
		const { db } = await library();
		await rememberFolder(db, LOCAL_CONNECTION_ID, 'Gone');
		const router = renderApp('/', db);
		expect((await row('All drawings')).getAttribute('aria-current')).toBe('page');
		await waitFor(() => {
			expect(openIn(router)).toEqual({ folder: '' });
		});
	});

	it('uses a danger button for folder delete confirmation and cancels on Escape', async () => {
		const user = userEvent.setup();
		const { db } = await library();
		renderApp('/', db);

		await user.click(await screen.findByRole('button', { name: 'More for “Play”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

		const dialog = await screen.findByRole('alertdialog', { name: 'Delete' });
		const confirm = within(dialog).getByRole('button', { name: 'Delete' });
		expect(confirm.className).toBe('danger');
		await waitFor(() => expect(document.activeElement).toBe(confirm));

		await user.keyboard('{Escape}');
		expect(screen.queryByRole('alertdialog', { name: 'Delete' })).toBeNull();
		expect((await db.folders.toArray()).map((each) => each.path)).toContain('Play');
	});

	it('lists a pinned drawing first in its group', async () => {
		const db = freshDatabase();
		const old = await createDrawing(db, { title: 'Old', now: () => 1 });
		await createDrawing(db, { title: 'New', now: () => 2 });
		await setDrawingPinned(db, LOCAL_CONNECTION_ID, old.id, true);
		renderApp('/', db);

		const list = await screen.findByRole('region', { name: 'Drawings' });
		await within(list).findByRole('button', { name: /^Old/ });
		expect(
			[...list.querySelectorAll('.drawing-row')].map((each) => [
				each.querySelector('.drawing-row-title')?.textContent,
				each.hasAttribute('data-pinned'),
			])
		).toEqual([
			['Old', true],
			['New', false],
		]);
	});
});

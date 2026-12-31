import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useDelayedLoading } from '../src/components/ui/useDelayedLoading.js';
import { routeTree } from '../src/routeTree.gen';
import { DatabaseProvider } from '../src/store/database.js';
import type { DrawDatabase } from '../src/store/db.js';
import { createDrawing, deleteDrawing, getDrawing } from '../src/store/drawings.js';
import { createFolder, foldersOf } from '../src/store/folders.js';
import { rememberOpen } from '../src/store/lastOpen.js';
import { freshDatabase } from './support/db.js';

const renderApp = (path = '/', db: DrawDatabase = freshDatabase()) => {
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: [path] }),
	});
	const view = render(
		<DatabaseProvider database={db}>
			<RouterProvider router={router} />
		</DatabaseProvider>
	);
	return { db, router, ...view };
};

const mockCompactViewport = () => {
	const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');
	Object.defineProperty(window, 'matchMedia', {
		configurable: true,
		writable: true,
		value: (query: string) => ({
			matches: query.includes('600px') || query.includes('840px'),
			media: query,
			onchange: null,
			addEventListener: () => undefined,
			removeEventListener: () => undefined,
			addListener: () => undefined,
			removeListener: () => undefined,
			dispatchEvent: () => false,
		}),
	});
	return () => {
		if (original === undefined) {
			Reflect.deleteProperty(window, 'matchMedia');
			return;
		}
		Object.defineProperty(window, 'matchMedia', original);
	};
};

afterEach(() => {
	vi.useRealTimers();
});

describe('compact home layout', () => {
	it('hides the empty drawing pane and opens Sources & Folders in a drawer on compact viewports', async () => {
		const restore = mockCompactViewport();
		try {
			const user = userEvent.setup();
			const db = freshDatabase();
			await createFolder(db, 'Work');
			await createDrawing(db, { title: 'Sketch', folderPath: 'Work' });
			const { router } = renderApp('/', db);

			expect(screen.queryByRole('region', { name: 'Drawing' })).toBeNull();
			const switcher = await screen.findByRole('button', { name: 'Sources and folders' });
			await user.click(switcher);

			const drawer = await screen.findByRole('dialog', { name: 'Sources and folders' });
			await user.click(within(drawer).getByRole('button', { name: /^Work/ }));

			await waitFor(() => {
				expect(router.state.location.search).toEqual({ f: 'Work' });
			});
			expect(screen.queryByRole('dialog', { name: 'Sources and folders' })).toBeNull();
			expect(await screen.findByRole('button', { name: /^Sketch/ })).toBeDefined();
		} finally {
			restore();
		}
	});
});

describe('library search, thumbnails, and row menu', () => {
	it('renders SVG thumbnails, filters drawings by title, and supports rename, duplicate, move, and delete', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createFolder(db, 'Archive');
		const alpha = await createDrawing(db, { title: 'Alpha' });
		await createDrawing(db, { title: 'Beta' });

		renderApp('/', db);
		expect(await screen.findByRole('button', { name: /^Alpha/ })).toBeDefined();

		// Thumbnails use blob: URLs inside .drawing-thumb
		const thumbs = document.querySelectorAll('.drawing-thumb img');
		expect(thumbs.length).toBe(2);
		expect(thumbs[0]?.getAttribute('src')).toMatch(/^blob:/);

		// Search filters the list and shows no-matches message
		const search = screen.getByRole('searchbox', { name: 'Filter drawings' });
		await user.type(search, 'alp');
		expect(screen.queryByRole('button', { name: /^Beta/ })).toBeNull();
		expect(screen.getByRole('button', { name: /^Alpha/ })).toBeDefined();

		await user.clear(search);
		await user.type(search, 'zzz');
		expect(await screen.findByText('No drawings match “zzz”.')).toBeDefined();
		await user.click(screen.getByRole('button', { name: 'Clear filter' }));
		expect(await screen.findByRole('button', { name: /^Beta/ })).toBeDefined();

		// Rename via row menu
		await user.click(screen.getByRole('button', { name: 'Options for “Alpha”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		const renameInput = screen.getByLabelText('Title');
		await user.clear(renameInput);
		await user.type(renameInput, 'Alpha Prime{Enter}');
		expect(await screen.findByRole('button', { name: /^Alpha Prime/ })).toBeDefined();

		// Duplicate via row menu
		await user.click(screen.getByRole('button', { name: 'Options for “Alpha Prime”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
		expect(await screen.findByRole('button', { name: /^Alpha Prime copy/ })).toBeDefined();

		// Move via row menu submenu
		await user.click(screen.getByRole('button', { name: 'Options for “Alpha Prime”' }));
		await user.hover(await screen.findByRole('menuitem', { name: 'Move to folder' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
		await waitFor(async () => {
			expect((await getDrawing(db, alpha.id))?.path).toBe('Archive/alpha-prime.svg');
		});

		// Delete via row menu with confirmation
		await user.click(screen.getByRole('button', { name: 'Options for “Beta”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		const confirm = await screen.findByRole('alertdialog', { name: 'Delete' });
		await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
		await waitFor(() => {
			expect(screen.queryByRole('button', { name: /^Beta/ })).toBeNull();
		});
	});
});

describe('folder CRUD and NameField', () => {
	it('supports nested folders, Escape cancel, clearing refused on change, rename, and delete', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createFolder(db, 'Work');
		await createFolder(db, 'Q1', { parentPath: 'Work' });
		await createDrawing(db, { title: 'Chart', folderPath: 'Work/Q1' });
		const { router } = renderApp('/?f=Work/Q1', db);

		expect(await screen.findByRole('button', { name: /^Q1/ })).toBeDefined();

		// Collapse and expand parent folder
		await user.click(screen.getByRole('button', { name: 'Collapse “Work”' }));
		expect(screen.queryByRole('button', { name: /^Q1/ })).toBeNull();
		await user.click(screen.getByRole('button', { name: 'Expand “Work”' }));
		expect(screen.getByRole('button', { name: /^Q1/ })).toBeDefined();

		// NameField: duplicate shows error, typing clears error, Escape cancels
		await user.click(screen.getByRole('button', { name: 'New folder' }));
		const input = screen.getByLabelText('Folder name');
		await user.type(input, 'work{Enter}');
		expect(await screen.findByRole('alert')).toBeDefined();
		await user.type(input, '2');
		expect(screen.queryByRole('alert')).toBeNull();
		await user.keyboard('{Escape}');
		expect(screen.queryByLabelText('Folder name')).toBeNull();

		// Rename folder updates active route path
		await user.click(screen.getByRole('button', { name: 'Options for “Work”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		const renameField = screen.getByLabelText('Folder name');
		await user.clear(renameField);
		await user.type(renameField, 'Projects{Enter}');
		await waitFor(() => {
			expect(router.state.location.search).toEqual({ f: 'Projects/Q1' });
		});

		// Delete folder with confirmation returns to root
		await user.click(await screen.findByRole('button', { name: 'Options for “Projects”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		const dialog = await screen.findByRole('alertdialog', { name: 'Delete' });
		expect(dialog.textContent).toContain('1 drawing');
		await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
		await waitFor(async () => {
			expect(await foldersOf(db)).toEqual([]);
			expect(router.state.location.search).toEqual({});
		});
	});
});

describe('empty states, delayed loading, and lastOpen resume', () => {
	it('offers a New drawing CTA in the desktop empty drawing pane', async () => {
		const user = userEvent.setup();
		const { db } = renderApp();
		const pane = await screen.findByRole('region', { name: 'Drawing' });
		await user.click(within(pane).getByRole('button', { name: 'New drawing' }));

		expect(await screen.findByRole('heading', { name: 'Untitled' })).toBeDefined();
		expect(await db.drawings.count()).toBe(1);
	});

	it('delays loading indicators by 200ms so fast loads do not flash', () => {
		vi.useFakeTimers();
		const Probe = ({ loading }: { loading: boolean }) => {
			const shown = useDelayedLoading(loading);
			return <div>{shown ? 'loading' : 'idle'}</div>;
		};
		const { rerender } = render(<Probe loading />);
		expect(screen.getByText('idle')).toBeDefined();
		act(() => {
			vi.advanceTimersByTime(199);
		});
		expect(screen.getByText('idle')).toBeDefined();
		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(screen.getByText('loading')).toBeDefined();

		rerender(<Probe loading={false} />);
		expect(screen.getByText('idle')).toBeDefined();
	});

	it('resumes the last-opened drawing on reload and falls back if deleted', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const drawing = await createDrawing(db, { title: 'Saved Plan', folderPath: 'Work' });
		await rememberOpen(db, 'Work', drawing.id);

		const first = renderApp('/', db);
		await waitFor(() => {
			expect(first.router.state.location.search).toEqual({ f: 'Work', d: drawing.id });
		});
		first.unmount();

		await deleteDrawing(db, drawing.id);
		const second = renderApp('/', db);
		await waitFor(() => {
			expect(second.router.state.location.search).toEqual({ f: 'Work' });
		});
	});
});

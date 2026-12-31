import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DrawingList, LOADING_DELAY_MS } from '../../src/components/list/DrawingList.js';
import { OpenDrawingContext } from '../../src/components/list/openDrawing.js';
import { NoticesProvider } from '../../src/components/ui/notices.js';
import { PlacementProvider } from '../../src/components/ui/placement.js';
import { ToastStack } from '../../src/components/ui/Toast.js';
import { DatabaseProvider } from '../../src/store/database.js';
import type { DrawDatabase } from '../../src/store/db.js';
import { createDrawing, getDrawing } from '../../src/store/drawings.js';
import { createFolder } from '../../src/store/folders.js';
import { isLive } from '../../src/store/rowStates.js';
import { freshDatabase } from '../support/db.js';

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const renderList = (
	db: DrawDatabase,
	{
		folderPath = '',
		onOpen = vi.fn(),
		onDeleted = vi.fn(),
	}: {
		folderPath?: string;
		onOpen?: (id: string) => void;
		onDeleted?: (drawing: unknown) => void;
	} = {}
) => {
	render(
		<DatabaseProvider database={db}>
			<PlacementProvider value="drawer">
				<NoticesProvider>
					<DrawingList
						folderPath={folderPath}
						openId={undefined}
						onOpen={onOpen}
						onDeleted={onDeleted}
					/>
					<ToastStack />
				</NoticesProvider>
			</PlacementProvider>
		</DatabaseProvider>
	);
	return { onOpen, onDeleted };
};

describe('DrawingList row menus', () => {
	it('renames a drawing from its ⋯ menu and returns focus to the row', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Sketch' });
		renderList(db);

		await user.click(await screen.findByRole('button', { name: 'More for “Sketch”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

		const input = await screen.findByRole('textbox', { name: 'Title' });
		await user.clear(input);
		await user.type(input, 'Final plan{Enter}');

		const row = await screen.findByRole('button', { name: /^Final plan/ });
		expect((await getDrawing(db, made.id))?.title).toBe('Final plan');
		await waitFor(() => {
			expect(document.activeElement).toBe(row);
		});
	});

	it('moves a drawing to another folder from its ⋯ menu via MoveDialog', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Sketch' });
		await createFolder(db, 'Work');
		renderList(db);

		await user.click(await screen.findByRole('button', { name: 'More for “Sketch”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Move to folder…' }));

		const dialog = await screen.findByRole('dialog', { name: 'Move “Sketch”' });
		await user.click(within(dialog).getByRole('button', { name: 'Move' }));

		await waitFor(async () => {
			expect((await getDrawing(db, made.id))?.path).toBe('Work/sketch.svg');
		});
	});

	it('confirms delete from its ⋯ menu and calls onDeleted for undo', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Sketch' });
		const { onDeleted } = renderList(db);

		await user.click(await screen.findByRole('button', { name: 'More for “Sketch”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

		const confirm = await screen.findByRole('alertdialog', { name: 'Delete' });
		expect(confirm.textContent).toContain('Delete “Sketch”?');
		await user.click(within(confirm).getByRole('button', { name: 'Delete' }));

		await waitFor(() => {
			expect(onDeleted).toHaveBeenCalledWith(expect.objectContaining({ id: made.id }));
		});
		const row = await getDrawing(db, made.id);
		expect(row !== undefined && isLive(row)).toBe(false);
	});

	it('opens a context menu on right-click offering Rename, Move, and Delete', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createDrawing(db, { title: 'Sketch' });
		renderList(db);

		const row = await screen.findByRole('button', { name: /^Sketch/ });
		fireEvent.contextMenu(row, { clientX: 40, clientY: 60 });

		const menu = await screen.findByRole('menu', { name: 'More for “Sketch”' });
		expect(within(menu).getByRole('menuitem', { name: 'Rename' })).toBeDefined();
		expect(within(menu).getByRole('menuitem', { name: 'Move to folder…' })).toBeDefined();
		expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeDefined();

		await user.click(within(menu).getByRole('menuitem', { name: 'Rename' }));
		expect(await screen.findByRole('textbox', { name: 'Title' })).toBeDefined();
	});
});

describe('DrawingList focus after a row’s action', () => {
	it('puts the focus on the next row after a delete, the one before at the end, and New drawing once none is left', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createDrawing(db, { title: 'Alpha' });
		await createDrawing(db, { title: 'Beta' });
		renderList(db);

		const deleteRow = async (title: string) => {
			await user.click(await screen.findByRole('button', { name: `More for “${title}”` }));
			await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
			const confirm = await screen.findByRole('alertdialog', { name: 'Delete' });
			await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
		};

		const [first] = await screen.findAllByRole('button', { name: /^(Alpha|Beta)/ });
		const firstTitle = first?.textContent.startsWith('Alpha') === true ? 'Alpha' : 'Beta';
		const secondTitle = firstTitle === 'Alpha' ? 'Beta' : 'Alpha';

		await deleteRow(firstTitle);
		await waitFor(() => {
			expect(document.activeElement).toBe(
				screen.getByRole('button', { name: new RegExp(`^${secondTitle}`) })
			);
		});

		await deleteRow(secondTitle);
		await waitFor(() => {
			expect(document.activeElement).toBe(
				screen.getByRole('button', { name: 'New drawing' })
			);
		});
	});

	it('keeps the focus on the row when a rename fails, and says so', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createDrawing(db, { title: 'Sketch' });
		renderList(db);

		await user.click(await screen.findByRole('button', { name: 'More for “Sketch”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		const input = await screen.findByRole('textbox', { name: 'Title' });
		vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
		await user.clear(input);
		await user.type(input, 'Plan{Enter}');

		expect((await screen.findByRole('alert')).textContent).toBe(
			'Could not rename the drawing. Try again.'
		);
		expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Sketch/ }));
	});

	it('keeps the focus on the row when a delete fails, and says so', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createDrawing(db, { title: 'Sketch' });
		const { onDeleted } = renderList(db);

		await user.click(await screen.findByRole('button', { name: 'More for “Sketch”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		const confirm = await screen.findByRole('alertdialog', { name: 'Delete' });
		vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
		await user.click(within(confirm).getByRole('button', { name: 'Delete' }));

		expect((await screen.findByRole('alert')).textContent).toBe(
			'Could not delete the drawing. Try again.'
		);
		expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Sketch/ }));
		expect(onDeleted).not.toHaveBeenCalled();
	});
});

describe('DrawingList focus after a move, and when it is asked to take it', () => {
	const moveTo = async (user: ReturnType<typeof userEvent.setup>, title: string, to: string) => {
		await user.click(await screen.findByRole('button', { name: `More for “${title}”` }));
		await user.click(await screen.findByRole('menuitem', { name: 'Move to folder…' }));
		const dialog = await screen.findByRole('dialog', { name: `Move “${title}”` });
		await user.click(within(dialog).getByRole('radio', { name: to }));
		await user.click(within(dialog).getByRole('button', { name: 'Move' }));
	};

	it('keeps the focus on the row where the drawing moved to a folder the list still shows', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Sketch' });
		await createFolder(db, 'Work');
		renderList(db);

		await moveTo(user, 'Sketch', 'Work');

		await waitFor(async () => {
			expect((await getDrawing(db, made.id))?.path).toBe('Work/sketch.svg');
		});
		await waitFor(() => {
			expect(document.activeElement?.getAttribute('data-path')).toBe('Work/sketch.svg');
		});
	});

	it('puts the focus on the next row where the drawing moved out of the list, and on New drawing once none is left', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		await createFolder(db, 'Work');
		await createDrawing(db, { title: 'Alpha', folderPath: 'Work' });
		await createDrawing(db, { title: 'Beta', folderPath: 'Work' });
		renderList(db, { folderPath: 'Work' });

		const [first] = await screen.findAllByRole('button', { name: /^(Alpha|Beta)/ });
		const firstTitle = first?.textContent.startsWith('Alpha') === true ? 'Alpha' : 'Beta';
		const secondTitle = firstTitle === 'Alpha' ? 'Beta' : 'Alpha';

		await moveTo(user, firstTitle, 'Top level');
		await waitFor(() => {
			expect(document.activeElement).toBe(
				screen.getByRole('button', { name: new RegExp(`^${secondTitle}`) })
			);
		});

		await moveTo(user, secondTitle, 'Top level');
		await waitFor(() => {
			expect(document.activeElement).toBe(
				screen.getByRole('button', { name: 'New drawing' })
			);
		});
	});

	it('takes the focus to its first row when asked, once its drawings are there', async () => {
		const db = freshDatabase();
		await createDrawing(db, { title: 'Sketch' });
		const onFocusTaken = vi.fn();
		render(
			<DatabaseProvider database={db}>
				<PlacementProvider value="drawer">
					<NoticesProvider>
						<DrawingList
							folderPath=""
							openId={undefined}
							onOpen={vi.fn()}
							takeFocus
							onFocusTaken={onFocusTaken}
						/>
					</NoticesProvider>
				</PlacementProvider>
			</DatabaseProvider>
		);

		await waitFor(() => {
			expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Sketch/ }));
		});
		expect(onFocusTaken).toHaveBeenCalledOnce();
	});

	it('deletes the drawing the editor has open through the editor, and says when it has left', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Sketch' });
		const remove = vi.fn(() => Promise.resolve());
		const onLeftOpen = vi.fn();
		const onDeleted = vi.fn();
		render(
			<DatabaseProvider database={db}>
				<PlacementProvider value="drawer">
					<NoticesProvider>
						<OpenDrawingContext value={{ id: made.id, remove }}>
							<DrawingList
								folderPath=""
								openId={made.id}
								onOpen={vi.fn()}
								onDeleted={onDeleted}
								onLeftOpen={onLeftOpen}
							/>
						</OpenDrawingContext>
					</NoticesProvider>
				</PlacementProvider>
			</DatabaseProvider>
		);

		await user.click(await screen.findByRole('button', { name: 'More for “Sketch”' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		const confirm = await screen.findByRole('alertdialog', { name: 'Delete' });
		await user.click(within(confirm).getByRole('button', { name: 'Delete' }));

		await waitFor(() => expect(onLeftOpen).toHaveBeenCalledOnce());
		expect(remove).toHaveBeenCalledOnce();
		expect(onDeleted).not.toHaveBeenCalled();
		const row = await getDrawing(db, made.id);
		expect(row !== undefined && isLive(row)).toBe(true);
	});
});

describe('DrawingList errors and loading state', () => {
	it('surfaces createDrawing failures via an error toast', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
		const { onOpen } = renderList(db);

		await user.click(screen.getByRole('button', { name: 'New drawing' }));

		expect((await screen.findByRole('alert')).textContent).toBe(
			'Could not create the drawing. Try again.'
		);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it('sets aria-busy while loading and shows a delayed loading status after 150ms', () => {
		vi.useFakeTimers();
		const db = freshDatabase();
		vi.spyOn(db.drawings, 'where').mockReturnValue({
			equals: () => ({
				toArray: () => new Promise(() => undefined),
			}),
		} as unknown as ReturnType<DrawDatabase['drawings']['where']>);

		renderList(db);

		const region = screen.getByRole('region', { name: 'Drawings' });
		expect(region.getAttribute('aria-busy')).toBe('true');
		expect(screen.queryByRole('status')).toBeNull();

		act(() => {
			vi.advanceTimersByTime(LOADING_DELAY_MS - 1);
		});
		expect(screen.queryByRole('status')).toBeNull();

		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(screen.getByRole('status').textContent).toBe('Loading drawings…');
		vi.useRealTimers();
	});
});

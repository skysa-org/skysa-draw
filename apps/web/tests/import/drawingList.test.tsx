import { readDrawingSize } from '@skysa/draw-core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { DrawingList } from '../../src/components/list/DrawingList.js';
import { NoticesProvider } from '../../src/components/ui/notices.js';
import { ToastStack } from '../../src/components/ui/Toast.js';
import { DatabaseProvider } from '../../src/store/database.js';
import type { DrawDatabase } from '../../src/store/db.js';
import { getDrawing } from '../../src/store/drawings.js';
import { isLive } from '../../src/store/rowStates.js';
import { freshDatabase } from '../support/db.js';
import { fileOf, PNG, SVG } from './fixtures.js';

const liveDrawings = async (db: DrawDatabase) => (await db.drawings.toArray()).filter(isLive);

const renderList = () => {
	const db = freshDatabase();
	const onOpen = vi.fn();
	render(
		<DatabaseProvider database={db}>
			<NoticesProvider>
				<DrawingList folderPath="" openId={undefined} onOpen={onOpen} />
				<ToastStack />
			</NoticesProvider>
		</DatabaseProvider>
	);
	const picker = document.querySelector<HTMLInputElement>('input[type="file"]');
	if (picker === null) throw new Error('no file picker');
	return { db, onOpen, picker };
};

describe('the library’s Import', () => {
	it('offers every format the app opens, and opens the drawing a file becomes', async () => {
		const user = userEvent.setup();
		const { db, onOpen, picker } = renderList();
		expect(picker.accept).toContain('.png');
		expect(screen.getByRole('button', { name: 'Import…' })).toBeDefined();

		await user.upload(picker, fileOf(PNG, 'Harbor.png', 'image/png'));

		await waitFor(() => expect(onOpen).toHaveBeenCalledOnce());
		const id = String(onOpen.mock.calls[0]?.[0]);
		const made = await getDrawing(db, id);
		expect(made?.title).toBe('Harbor');
		expect(readDrawingSize(made?.text ?? '')).toEqual({ width: 2, height: 2 });
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('opens several files, one drawing each, and the last of them', async () => {
		const user = userEvent.setup();
		const { db, onOpen, picker } = renderList();

		await user.upload(picker, [
			fileOf(PNG, 'One.png', 'image/png'),
			fileOf(SVG, 'Two.svg', 'image/svg+xml'),
		]);

		await waitFor(() => expect(onOpen).toHaveBeenCalledOnce());
		const titles = (await liveDrawings(db)).map((drawing) => drawing.title).sort();
		expect(titles).toEqual(['Harbor at dusk', 'One']);
		expect((await getDrawing(db, String(onOpen.mock.calls[0]?.[0])))?.title).toBe(
			'Harbor at dusk'
		);
	});

	it('says which formats it opens when a file is none of them, and opens nothing', async () => {
		const { db, onOpen, picker } = renderList();

		fireEvent.change(picker, {
			target: { files: [fileOf('words', 'notes.txt', 'text/plain')] },
		});

		expect((await screen.findByRole('alert')).textContent).toBe(
			'“notes.txt” cannot be imported. The app opens PNG, JPEG, GIF, WebP, Photoshop, SVG, or Illustrator.'
		);
		expect(onOpen).not.toHaveBeenCalled();
		expect(await liveDrawings(db)).toEqual([]);
	});

	it('takes back the last import’s notice when the next import starts', async () => {
		const { onOpen, picker } = renderList();

		fireEvent.change(picker, {
			target: { files: [fileOf('words', 'notes.txt', 'text/plain')] },
		});
		await screen.findByRole('alert');

		fireEvent.change(picker, { target: { files: [fileOf(PNG, 'Harbor.png', 'image/png')] } });

		await waitFor(() => expect(onOpen).toHaveBeenCalledOnce());
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('takes back an earlier list’s import notice when a list shown since imports', async () => {
		const db = freshDatabase();
		const onOpen = vi.fn();
		const Remounting = () => {
			const [shown, setShown] = useState(0);
			return (
				<>
					<button type="button" onClick={() => setShown((count) => count + 1)}>
						Show again
					</button>
					<DrawingList key={shown} folderPath="" openId={undefined} onOpen={onOpen} />
				</>
			);
		};
		render(
			<DatabaseProvider database={db}>
				<NoticesProvider>
					<Remounting />
					<ToastStack />
				</NoticesProvider>
			</DatabaseProvider>
		);
		const picker = () => {
			const found = document.querySelector<HTMLInputElement>('input[type="file"]');
			if (found === null) throw new Error('no file picker');
			return found;
		};

		fireEvent.change(picker(), {
			target: { files: [fileOf('words', 'notes.txt', 'text/plain')] },
		});
		await screen.findByRole('alert');
		fireEvent.click(screen.getByRole('button', { name: 'Show again' }));
		expect(screen.getByRole('alert')).toBeDefined();

		fireEvent.change(picker(), { target: { files: [fileOf(PNG, 'Harbor.png', 'image/png')] } });

		await waitFor(() => expect(onOpen).toHaveBeenCalledOnce());
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('imports a file dropped on the list', async () => {
		const { onOpen } = renderList();
		const list = screen.getByRole('region', { name: 'Drawings' });
		const files = [fileOf(PNG, 'Dropped.png', 'image/png')];

		fireEvent.drop(list, { dataTransfer: { files, types: ['Files'] } });

		await waitFor(() => expect(onOpen).toHaveBeenCalledOnce());
	});

	it('says what became of each file of several, by name, and opens the one made', async () => {
		const { onOpen, picker } = renderList();

		fireEvent.change(picker, {
			target: {
				files: [
					fileOf('words', 'notes.txt', 'text/plain'),
					fileOf(PNG, 'Harbor.png', 'image/png'),
					fileOf(
						new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
						'Torn.png'
					),
				],
			},
		});

		await waitFor(() => expect(onOpen).toHaveBeenCalledOnce());
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain(
			'“notes.txt” cannot be imported. The app opens PNG, JPEG, GIF, WebP, Photoshop, SVG, or Illustrator.'
		);
		expect(alert.textContent).toContain(
			'“Torn.png” could not be read as PNG. It may be damaged.'
		);
	});
});

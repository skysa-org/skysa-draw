import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { DrawingList } from '../../src/components/list/DrawingList.js';
import type { ImportConverter } from '../../src/import/formats.js';
import { DatabaseProvider } from '../../src/store/database.js';
import { getDrawing } from '../../src/store/drawings.js';
import { isLive } from '../../src/store/rowStates.js';
import { freshDatabase } from '../support/db.js';
import { fileOf } from './fixtures.js';

/**
 * An Illustrator file of several artboards imported from the library
 * (docs/ARCHITECTURE.md §7, "Import"), its converter, which needs pdf.js's
 * worker and a canvas, stood in for.
 */

vi.mock('../../src/import/formats/ai.js', () => {
	const board = (number: number) => ({
		size: { width: 10, height: 10 },
		layers: [],
		title: 'Harbor',
		artboard: { number },
	});
	const convertIllustrator: ImportConverter = () =>
		Promise.resolve({
			drawings: [board(1), { ...board(2), lost: ['textRasterized' as const] }] as const,
		});
	return { convertIllustrator };
});

describe('the library’s Import of a file of several artboards', () => {
	it('makes a drawing of each, opens the first, and says what became of each', async () => {
		const user = userEvent.setup();
		const db = freshDatabase();
		const onOpen = vi.fn();
		render(
			<DatabaseProvider database={db}>
				<DrawingList folderPath="" openId={undefined} onOpen={onOpen} />
			</DatabaseProvider>
		);
		const picker = document.querySelector<HTMLInputElement>('input[type="file"]');
		if (picker === null) throw new Error('no file picker');

		await user.upload(picker, fileOf('%PDF-1.6\n', 'Harbor.ai', 'application/illustrator'));

		await waitFor(() => expect(onOpen).toHaveBeenCalledOnce());
		expect((await getDrawing(db, String(onOpen.mock.calls[0]?.[0])))?.title).toBe(
			'Harbor – Artboard 1'
		);
		const titles = (await db.drawings.toArray())
			.filter(isLive)
			.map((drawing) => drawing.title)
			.sort();
		expect(titles).toEqual(['Harbor – Artboard 1', 'Harbor – Artboard 2']);
		expect(screen.getByRole('status').textContent).toBe(
			'Text in “Harbor – Artboard 2” was turned into pictures, and can no longer be edited as text.'
		);
	});
});

import { ROOT } from '@skysa/draw-core';
import { describe, expect, it } from 'vitest';

import { LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing, deleteDrawing } from '../../src/store/drawings.js';
import { createFolder, deleteFolder } from '../../src/store/folders.js';
import { getLastOpen, rememberOpen, resolveLastOpen } from '../../src/store/lastOpen.js';
import { freshDatabase } from '../support/db.js';

describe('lastOpen', () => {
	it('remembers and resolves the last-opened drawing and its folder', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const drawing = await createDrawing(db, { title: 'Diagram', folderPath: 'Work' });

		await rememberOpen(db, 'Work', drawing.id);
		expect(await getLastOpen(db)).toEqual({ folder: 'Work', drawingId: drawing.id });
		expect(await resolveLastOpen(db)).toEqual({ folder: 'Work', drawingId: drawing.id });
	});

	it('falls back to the remembered folder when the drawing was deleted, and to root if the folder was deleted too', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const drawing = await createDrawing(db, { title: 'Diagram', folderPath: 'Work' });
		await rememberOpen(db, 'Work', drawing.id);

		await deleteDrawing(db, drawing.id);
		expect(await resolveLastOpen(db)).toEqual({ folder: 'Work' });

		await deleteFolder(db, 'Work');
		expect(await resolveLastOpen(db)).toEqual({ folder: ROOT });
	});

	it('keeps lastOpen isolated per connection and tolerates invalid stored JSON', async () => {
		const db = freshDatabase();
		const drawing = await createDrawing(db, { title: 'Local' });
		await rememberOpen(db, ROOT, drawing.id, LOCAL_CONNECTION_ID);
		await db.prefs.put({ key: 'lastOpen:other-conn', value: '{not json' });

		expect(await getLastOpen(db, 'other-conn')).toEqual({});
		expect(await resolveLastOpen(db, 'other-conn')).toEqual({ folder: ROOT });
		expect(await resolveLastOpen(db, LOCAL_CONNECTION_ID)).toEqual({
			folder: ROOT,
			drawingId: drawing.id,
		});
	});
});

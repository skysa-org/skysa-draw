import { DRAWING_NAMESPACE, SVG_NAMESPACE } from '@skysa/draw-core';
import { describe, expect, it } from 'vitest';

import {
	createThumbnailTexts,
	THUMBNAIL_PICTURE_LEAST,
} from '../../src/components/list/thumbnailTexts.js';
import type { Shrink } from '../../src/drawing/panels/previewPictures.js';
import { bindConnection, detachConnection } from '../../src/store/connection.js';
import type { DrawDatabase, DrawingRecord } from '../../src/store/db.js';
import { sweepThumbnails, watchThumbnailSweeps } from '../../src/store/thumbnails.js';
import { freshDatabase } from '../support/db.js';
import { importedFile } from '../support/drawingRows.js';

/**
 * The library's pictures' texts let go of with their source
 * (`store/thumbnails.ts`, docs/decisions/0010-the-address-and-thumbnails.md):
 * once a source has left the device, no text made of its drawings stays in
 * the `thumbnails` table or in the page's memory, and another source's do.
 */

const ADA = { connectionId: 'c-ada', provider: 'dropbox', accountId: 'dbid:ada' } as const;
const BOB = { connectionId: 'c-bob', provider: 'dropbox', accountId: 'dbid:bob' } as const;

const photoDrawing = (fill: string) =>
	`<svg xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}" viewBox="0 0 10 10"><image x="0" y="0" width="10" height="10" href="data:image/png;base64,${fill.repeat(THUMBNAIL_PICTURE_LEAST)}"/></svg>`;

const shrink: Shrink = () => Promise.resolve('data:image/png;base64,small');

/** A drawing with a photo in it, as a pull leaves it in `connectionId`. */
const pulled = (db: DrawDatabase, connectionId: string, fill: string): Promise<DrawingRecord> =>
	importedFile(db, {
		connectionId,
		path: `${fill}.svg`,
		source: photoDrawing(fill),
		remoteId: `r:${connectionId}`,
		remoteVersion: 'v1',
	});

describe('the thumbnails of a source let go of', () => {
	it('are gone from the database and the page, and another source’s stay', async () => {
		const db = freshDatabase();
		await bindConnection(db, ADA);
		await bindConnection(db, BOB);
		const adas = await pulled(db, ADA.connectionId, 'A');
		const bobs = await pulled(db, BOB.connectionId, 'B');
		const texts = createThumbnailTexts({ store: db, shrink });
		const stop = watchThumbnailSweeps(db, texts);
		await texts.textOf(adas.text, adas.contentHash);
		await texts.textOf(bobs.text, bobs.contentHash);
		expect((await db.thumbnails.toCollection().primaryKeys()).sort()).toEqual(
			[adas.contentHash, bobs.contentHash].sort()
		);

		expect(await detachConnection(db, { connectionId: ADA.connectionId })).toBe(true);

		expect(await db.drawings.where('connectionId').equals(ADA.connectionId).count()).toBe(0);
		expect(await db.thumbnails.toCollection().primaryKeys()).toEqual([bobs.contentHash]);
		expect(texts.hashes()).toEqual([bobs.contentHash]);
		stop();
	});

	it('keeps a text another source’s drawing has the same hash for', async () => {
		const db = freshDatabase();
		await bindConnection(db, ADA);
		await bindConnection(db, BOB);
		const adas = await pulled(db, ADA.connectionId, 'A');
		// The same file, copied into Bob's account, is the same text, id and all.
		const bobs = await importedFile(db, {
			connectionId: BOB.connectionId,
			path: 'copy.svg',
			source: adas.text,
			remoteId: 'r:copy',
			remoteVersion: 'v1',
		});
		expect(bobs.contentHash).toBe(adas.contentHash);
		const texts = createThumbnailTexts({ store: db, shrink });
		await texts.textOf(adas.text, adas.contentHash);

		await detachConnection(db, { connectionId: ADA.connectionId });

		expect(await db.thumbnails.toCollection().primaryKeys()).toEqual([adas.contentHash]);
	});

	it('is not stored by a stand-in that finishes while a sweep runs', async () => {
		// The drawing has gone: no row has its hash. The sweep, which finds
		// nothing yet to take, and the stand-in's store race; however they land,
		// nothing of the drawing may be left.
		const db = freshDatabase();
		const held: { done?: (small: string) => void } = {};
		const waiting: Shrink = () =>
			new Promise<string>((resolve) => {
				held.done = resolve;
			});
		const texts = createThumbnailTexts({ store: db, shrink: waiting });
		const stop = watchThumbnailSweeps(db, texts);
		const making = texts.textOf(photoDrawing('A'), 'h-gone');
		await expect.poll(() => held.done).toBeDefined();

		const sweep = sweepThumbnails(db);
		held.done?.('data:image/png;base64,small');
		await Promise.all([sweep, making]);

		expect(await db.thumbnails.count()).toBe(0);
		stop();
	});
});

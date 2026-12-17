import { SYNC_WAIT_MS } from '@skysa/client';
import { describePausing, reaches, stopSchedulers } from '@skysa/client/testing';
import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { heldUpOf } from '../../src/store/heldUp.js';
import { dexieDevice } from '../support/dexieDevice.js';
import { svgOf } from '../support/drawingRows.js';
import { holding, otherTab } from '../support/otherTab.js';
import { bound, type Harness, started } from '../support/scheduler.js';

describePausing('over the app’s database', dexieDevice);

afterEach(stopSchedulers);

describe('a run held up on another tab, in this app', () => {
	const waitedOn = async (h: Harness) => {
		const held = heldUpOf(h.db);
		await vi.waitFor(async () => {
			const wait = held?.waiting();
			expect(wait).toBeDefined();
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(held?.waiting()).toBe(wait);
			expect(h.env.pending()).toContain(SYNC_WAIT_MS);
		});
	};

	it('says so behind the reads a frozen tab starts as the pull commits, as on the phone', async () => {
		const db = await bound();
		const h = started(db);
		await reaches(h.scheduler, 'idle');
		const other = await otherTab(db);
		const held: { release?: () => void } = {};
		db.syncState.hook('updating', (changes: object) => {
			if ('lastSyncAt' in changes && held.release === undefined) {
				held.release = holding(other, ['prefs'], 'readonly');
			}
			return undefined;
		});

		h.env.advance(1);
		h.env.fire('focus');
		await vi.waitFor(() => {
			expect(held.release).toBeDefined();
		});
		await waitedOn(h);
		h.env.advance(SYNC_WAIT_MS);
		expect(h.scheduler.status()).toMatchObject({ phase: 'syncing', waiting: true });

		held.release?.();
		await reaches(h.scheduler, 'idle');
		expect(h.scheduler.status().waiting).toBeUndefined();
	});

	it('stops saying so while the run gets further, though the tab is still held up', async () => {
		const db = await bound();
		const h = started(db);
		await reaches(h.scheduler, 'idle');
		await h.remote.fake.write('one.svg', svgOf('one'), {});
		await h.remote.fake.write('two.svg', svgOf('two'), {});
		const other = await otherTab(db);
		const release = holding(other, ['fileBytes'], 'readwrite');
		const held = db.fileBytes.count();
		const gate: { open: () => void } = { open: () => undefined };
		h.remote.gate.set(
			'read',
			new Promise<void>((resolve) => {
				gate.open = resolve;
			})
		);

		h.env.fire('focus');
		await vi.waitFor(() => {
			expect(h.remote.gated('read')).toBeGreaterThan(0);
		});
		await waitedOn(h);
		h.env.advance(SYNC_WAIT_MS);
		expect(h.scheduler.status()).toMatchObject({ phase: 'syncing', waiting: true });

		h.remote.gate.delete('read');
		gate.open();
		await vi.waitFor(() => {
			h.env.advance(150);
			expect(h.scheduler.status().progress?.done).toBeGreaterThan(0);
		});
		expect(h.scheduler.status().waiting).toBeUndefined();
		expect(heldUpOf(db)?.waiting()).toBeDefined();

		release();
		expect(await held).toBe(0);
		await reaches(h.scheduler, 'idle');
	});

	it('does not take a wait behind this tab’s own long write for another tab', async () => {
		const db = await bound();
		const h = started(db);
		await reaches(h.scheduler, 'idle');
		const gate: { open: () => void } = { open: () => undefined };
		const gated = new Promise<void>((resolve) => {
			gate.open = resolve;
		});
		const running: { yes: boolean } = { yes: false };
		const own = db.transaction('rw', db.prefs, db.syncState, async () => {
			await db.prefs.get('anything');
			running.yes = true;
			await Dexie.waitFor(gated);
		});
		await vi.waitFor(() => {
			expect(running.yes).toBe(true);
		});

		h.env.fire('focus');
		await reaches(h.scheduler, 'syncing');
		h.env.advance(SYNC_WAIT_MS);
		expect(h.scheduler.status().waiting).toBeUndefined();

		gate.open();
		await own;
		await reaches(h.scheduler, 'idle');
	});
});

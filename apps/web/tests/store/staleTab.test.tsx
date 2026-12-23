import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type Dexie from 'dexie';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { StaleTabGate } from '../../src/components/shell/StaleTabGate.js';
import { offerUpdate } from '../../src/components/shell/updateWaiting.js';
import { createDatabase, type DrawDatabase, watchTab } from '../../src/store/db.js';
import { beforeClosing } from '../../src/store/heldEdits.js';
import { CLOSE_GRACE_MS, tabState } from '../../src/store/staleTab.js';
import { deleteAfterTest, watchedDatabase } from '../support/db.js';

const NEWER = 99;

const thisTab = async (): Promise<DrawDatabase> => {
	const db = watchedDatabase();
	await db.prefs.put({ key: 'before', value: 'kept' });
	return db;
};

const newerBuild = (name: string): Dexie => {
	const db = createDatabase(name) as Dexie;
	db.version(NEWER).stores({ somethingNew: 'id' });
	deleteAfterTest(db);
	return db;
};

const App = ({ reload, gated = true }: { reload: () => void; gated?: boolean }) => (
	<>
		<p>the app</p>
		<button type="button">Draw</button>
		{gated && <StaleTabGate reload={reload} />}
	</>
);

const gate = (reload = vi.fn()) => {
	render(<App reload={reload} />);
	return reload;
};

const outOfDate = async () => {
	const db = await thisTab();
	await newerBuild(db.name).open();
	expect(tabState()).toBe('stale');
};

describe('a window whose database a newer build has asked for', { shuffle: false }, () => {
	it('says nothing while it is the newest there is', async () => {
		await thisTab();
		gate();

		expect(tabState()).toBe('current');
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(screen.getByRole('status').textContent).toBe('');
		expect(screen.getByText('the app').closest('[inert]')).toBeNull();
	});

	it('says it is waiting while an older window holds its upgrade, and stops once it lets go', async () => {
		const name = `waiting-${crypto.randomUUID()}`;
		const older = createDatabase(name) as Dexie;
		older.on('versionchange', () => false);
		deleteAfterTest(older);
		await older.open();
		const db = newerBuild(name);
		onTestFinished(watchTab(db));
		gate();

		const notice = screen.getByRole('status');
		expect(notice.textContent).toBe('');

		const opening = db.open();
		await vi.waitFor(
			() => {
				expect(notice.textContent).toMatch(/Waiting for an older window/);
			},
			{ timeout: 3000 }
		);
		expect(tabState()).toBe('waiting');
		expect(screen.getByText('the app').closest('[inert]')).toBeNull();

		older.close();
		await act(async () => {
			await opening;
		});
		expect(tabState()).toBe('current');
		expect(notice.textContent).toBe('');
	});

	it('is not out of date because the database was deleted', async () => {
		const db = await thisTab();

		await (createDatabase(db.name) as Dexie).delete();

		expect(tabState()).toBe('current');
		await db.prefs.put({ key: 'after', value: 'a fresh start' });
		expect(await db.prefs.get('before')).toBeUndefined();
	});

	it('finishes the writes that are under way before it lets go, and only then', async () => {
		const db = await thisTab();
		const held: { release: () => void } = { release: () => undefined };
		const release = beforeClosing(async () => {
			await new Promise<void>((resolve) => {
				held.release = resolve;
			});
			await db.prefs.put({ key: 'drawn', value: 'just now' });
		});
		const newer = newerBuild(db.name);

		const upgraded = newer.open();
		await vi.waitFor(() => {
			expect(tabState()).toBe('stale');
		});
		expect(db.isOpen()).toBe(true);

		held.release();
		await upgraded;
		release();

		expect(db.isOpen()).toBe(false);
		expect(await newer.table('prefs').get('drawn')).toEqual({
			key: 'drawn',
			value: 'just now',
		});
	});

	it('does not open the database again, whatever is asked of it afterwards', async () => {
		const db = await thisTab();
		const newer = newerBuild(db.name);
		await newer.open();

		await expect(db.prefs.put({ key: 'after', value: 'lost?' })).rejects.toMatchObject({
			name: 'DatabaseClosedError',
		});
		await expect(db.prefs.get('before')).rejects.toMatchObject({ name: 'DatabaseClosedError' });
		expect(db.isOpen()).toBe(false);
		expect(await newer.table('prefs').get('after')).toBeUndefined();
		expect(newer.verno).toBe(NEWER);
	});

	it('does not keep the upgrade waiting for ever on a write that never ends', async () => {
		const db = await thisTab();
		const release = beforeClosing(() => new Promise(() => undefined));
		const newer = newerBuild(db.name);
		const began = Date.now();

		const upgraded = newer.open();
		await vi.waitFor(() => {
			expect(tabState()).toBe('stale');
		});
		expect(db.isOpen()).toBe(true);
		await upgraded;
		release();

		expect(db.isOpen()).toBe(false);
		expect(Date.now() - began).toBeGreaterThanOrEqual(CLOSE_GRACE_MS - 50);
	}, 10_000);

	it('is out of date when it opens on a database already upgraded, with no event to say so', async () => {
		const name = `stale-${crypto.randomUUID()}`;
		const newer = newerBuild(name);
		await newer.open();
		newer.close();

		const old = createDatabase(name);
		onTestFinished(watchTab(old));
		deleteAfterTest(old);
		const finish = vi.fn(() => old.prefs.put({ key: 'held', value: 'by the editor' }));
		const release = beforeClosing(finish);
		await old.open().catch(() => undefined);

		await vi.waitFor(() => {
			expect(old.isOpen()).toBe(false);
		});
		release();
		expect(finish).not.toHaveBeenCalled();
		expect(tabState()).toBe('stale');
		await expect(old.prefs.put({ key: 'after', value: 'lost?' })).rejects.toMatchObject({
			name: 'DatabaseClosedError',
		});
	});

	it('blocks the app behind a notice that offers the one thing left to do', async () => {
		const user = userEvent.setup();
		await outOfDate();
		const reload = gate();

		const notice = screen.getByRole('alertdialog', { name: /can no longer save/ });
		expect(notice.textContent).toMatch(/newer version of the app is open in another window/);
		expect(screen.getByText('the app').closest('[inert]')).not.toBeNull();
		expect(document.activeElement).toBe(notice);
		await user.keyboard('{Enter}[Space]');
		expect(reload).not.toHaveBeenCalled();
		expect(screen.getByRole('alertdialog')).toBe(notice);
		await user.pointer({ keys: '[MouseLeft]', target: notice.parentElement ?? document.body });
		expect(document.activeElement).toBe(notice);

		await user.click(screen.getByRole('button', { name: 'Reload' }));
		expect(reload).toHaveBeenCalledTimes(1);
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reload' }));
	});

	it("reloads through the new build's worker where one is waiting, so as not to come back out of date", async () => {
		const user = userEvent.setup();
		await outOfDate();
		const take = vi.fn();
		onTestFinished(offerUpdate(take));
		const reload = gate();

		await user.click(screen.getByRole('button', { name: 'Reload' }));
		expect(take).toHaveBeenCalledOnce();
		expect(reload).not.toHaveBeenCalled();
		await user.click(screen.getByRole('button', { name: 'Not yet' }));
		await user.click(screen.getByRole('button', { name: 'Reload' }));
		expect(take).toHaveBeenCalledTimes(2);
		expect(reload).not.toHaveBeenCalled();
	});

	it('blocks what the app has put in the page outside itself, a sheet or a drawer, and only while it shows', async () => {
		const user = userEvent.setup();
		await outOfDate();
		const sheet = document.body.appendChild(document.createElement('div'));
		const inertAlready = document.body.appendChild(document.createElement('div'));
		inertAlready.setAttribute('inert', '');
		onTestFinished(() => {
			sheet.remove();
			inertAlready.remove();
		});
		gate();

		expect(sheet.hasAttribute('inert')).toBe(true);
		expect(screen.getByRole('alertdialog').closest('[inert]')).toBeNull();
		const later = document.body.appendChild(document.createElement('div'));
		onTestFinished(() => {
			later.remove();
		});
		await vi.waitFor(() => {
			expect(later.hasAttribute('inert')).toBe(true);
		});

		await user.click(screen.getByRole('button', { name: 'Not yet' }));
		expect(sheet.hasAttribute('inert')).toBe(false);
		expect(later.hasAttribute('inert')).toBe(false);
		expect(inertAlready.hasAttribute('inert')).toBe(true);
	});

	it('keeps every key pressed, paste and drop from the page while it shows: the editor hears none', async () => {
		const user = userEvent.setup();
		await outOfDate();
		const shortcut = vi.fn();
		const released = vi.fn();
		window.addEventListener('keydown', shortcut);
		window.addEventListener('keyup', released);
		onTestFinished(() => {
			window.removeEventListener('keydown', shortcut);
			window.removeEventListener('keyup', released);
		});
		const placed = vi.fn();
		window.addEventListener('paste', placed);
		window.addEventListener('drop', placed);
		onTestFinished(() => {
			window.removeEventListener('paste', placed);
			window.removeEventListener('drop', placed);
		});
		const reload = gate();

		await user.keyboard('z');
		expect(shortcut).not.toHaveBeenCalled();
		expect(released).toHaveBeenCalled();
		const paste = new Event('paste', { bubbles: true, cancelable: true });
		const drop = new Event('drop', { bubbles: true, cancelable: true });
		screen.getByRole('button', { name: 'Reload' }).dispatchEvent(paste);
		screen.getByRole('button', { name: 'Reload' }).dispatchEvent(drop);
		expect(placed).not.toHaveBeenCalled();
		expect(drop.defaultPrevented).toBe(true);
		const over = Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), {
			dataTransfer: { dropEffect: 'copy' },
		});
		screen.getByRole('button', { name: 'Reload' }).dispatchEvent(over);
		expect(over.dataTransfer.dropEffect).toBe('none');
		await user.keyboard('{Tab}{Enter}');
		expect(reload).not.toHaveBeenCalled();
		expect(screen.queryByRole('alertdialog')).toBeNull();

		await user.keyboard('z');
		expect(shortcut).toHaveBeenCalled();
	});

	it('can be put aside to export what the drawing holds, and goes on saying it cannot save', async () => {
		const user = userEvent.setup();
		await outOfDate();
		const reload = vi.fn();
		const { rerender } = render(<App reload={reload} gated={false} />);
		const draw = screen.getByRole('button', { name: 'Draw' });
		draw.focus();
		rerender(<App reload={reload} />);
		expect(document.activeElement).toBe(screen.getByRole('alertdialog'));

		await user.click(screen.getByRole('button', { name: 'Not yet' }));

		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(screen.getByText('the app').closest('[inert]')).toBeNull();
		expect(document.activeElement).toBe(draw);
		expect(screen.getByRole('alert').textContent).toMatch(/cannot save/);
		await user.click(screen.getByRole('button', { name: 'Reload' }));
		expect(reload).toHaveBeenCalledTimes(1);
	});
});

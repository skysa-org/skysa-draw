import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UNDO_WINDOW_MS } from '../../src/components/shell/DeletedNotice.js';
import { KeptNotice } from '../../src/components/shell/KeptNotice.js';
import { DatabaseProvider } from '../../src/store/database.js';
import { keptElsewhere } from '../../src/store/keptElsewhere.js';
import { freshDatabase } from '../support/db.js';

const renderNotice = async () => {
	const db = freshDatabase();
	await db.syncState.bulkPut([
		{ connectionId: 'c1', provider: 'dropbox', clientId: 'client', boundAt: 1 },
		{ connectionId: 'c2', provider: 'dropbox', clientId: 'client', boundAt: 2 },
	]);
	render(
		<DatabaseProvider database={db}>
			<KeptNotice />
		</DatabaseProvider>
	);
};

const keep = (title: string, connectionId: string) => {
	act(() => {
		keptElsewhere.add({ title, connectionId });
	});
};

const dismiss = () => userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

describe('KeptNotice', () => {
	afterEach(() => {
		vi.useRealTimers();
		keptElsewhere.clear();
	});

	it('names the drawing and the source it is in, with nothing to undo, until it is dismissed', async () => {
		await renderNotice();
		expect(screen.queryByRole('status')).toBeNull();

		keep('Harbor', 'c2');

		const notice = await screen.findByRole('status');
		expect(notice.textContent).toBe('Your edits were kept as “Harbor”, in Dropbox 2.');
		expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
		await dismiss();
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('stays past the time a delete is told for, since the tab may be in the background', async () => {
		await renderNotice();
		keep('Harbor', 'c2');
		await screen.findByRole('status');
		await dismiss();
		vi.useFakeTimers();
		keep('Pier', 'c2');
		act(() => {
			vi.advanceTimersByTime(UNDO_WINDOW_MS * 2);
		});
		expect(screen.getByRole('status').textContent).toContain('Pier');
	});

	it('says every drawing kept, one after another', async () => {
		await renderNotice();
		keep('Harbor', 'c1');
		keep('Pier', 'c2');

		expect((await screen.findByRole('status')).textContent).toContain('“Harbor”, in Dropbox.');
		await dismiss();
		expect(screen.getByRole('status').textContent).toContain('“Pier”, in Dropbox 2.');
		await dismiss();
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('passes over a drawing whose source has gone since', async () => {
		await renderNotice();
		keep('Harbor', 'gone');
		keep('Pier', 'c2');
		expect((await screen.findByRole('status')).textContent).toContain('Pier');
	});

	it('calls a drawing with no title untitled', async () => {
		await renderNotice();
		keep('', 'c1');
		expect((await screen.findByRole('status')).textContent).toContain('“Untitled”');
	});
});

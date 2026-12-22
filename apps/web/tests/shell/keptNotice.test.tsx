import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { KeptNotice } from '../../src/components/shell/KeptNotice.js';
import { DatabaseProvider } from '../../src/store/database.js';
import { keptElsewhere } from '../../src/store/keptElsewhere.js';
import { freshDatabase } from '../support/db.js';

describe('KeptNotice', () => {
	afterEach(() => {
		keptElsewhere.set(undefined);
	});

	it('names the drawing and the source it is in, with nothing to undo, until it is dismissed', async () => {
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
		expect(screen.queryByRole('status')).toBeNull();

		act(() => {
			keptElsewhere.set({ title: 'Harbor', connectionId: 'c2' });
		});

		const notice = await screen.findByRole('status');
		expect(notice.textContent).toBe('Your edits were kept as “Harbor”, in Dropbox 2.');
		expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
		await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(screen.queryByRole('status')).toBeNull();
	});
});

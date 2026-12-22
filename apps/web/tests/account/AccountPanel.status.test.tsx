import { type InstanceConfig, PROGRESS_FROM } from '@skysa/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { bindConnection, finishImport } from '../../src/store/connection.js';
import type { SyncStateRecord } from '../../src/store/db.js';
import { createDrawing } from '../../src/store/drawings.js';
import { freshDatabase } from '../support/db.js';
import { updateDrawing } from '../support/drawingRows.js';
import { clientWith, fakeSync, holding, renderPanel, statusLine } from './support.js';

type Status = Parameters<typeof fakeSync>[0];

const shown = async (
	initial: Status,
	{
		provider = 'dropbox',
		label = 'Dropbox',
		importing = false,
		config,
	}: {
		provider?: SyncStateRecord['provider'] & string;
		label?: string;
		importing?: boolean;
		config?: InstanceConfig;
	} = {}
) => {
	const db = freshDatabase();
	await bindConnection(db, {
		connectionId: 'c1',
		provider,
		accountId: 'dbid:1',
		displayName: 'ada@example.com',
	});
	if (!importing) await finishImport(db, 'c1');
	await holding(db, 'c1');
	const sync = fakeSync(initial);
	renderPanel(
		clientWith(config === undefined ? {} : { config: () => Promise.resolve(config) }),
		db,
		{ sync }
	);
	const line = await statusLine(label);
	return { db, sync, line, panel: screen.getByRole('region', { name: 'Storage' }) };
};

const said = (panel: HTMLElement): (string | null)[] =>
	[...panel.querySelectorAll('p, progress')].map((part) =>
		part.tagName === 'PROGRESS' ? '(bar)' : part.textContent
	);

const panelSays = (panel: HTMLElement, parts: unknown[]): Promise<void> =>
	waitFor(() => {
		expect(said(panel)).toEqual(parts);
	});

const barIn = (part: HTMLElement) => within(part).getByRole('progressbar');

const filled = (bar: HTMLElement) => [bar.getAttribute('value'), bar.getAttribute('max')];

const thousand = (1000).toLocaleString();

const STOPPED = { phase: 'attention', error: 'write a.svg failed 8 times' } as const;

const WHY =
	'Some changes could not be sent to Dropbox. They will be tried again (write a.svg failed 8 times).';

describe('the sentence above the status line', () => {
	it('is there once syncing has stopped on something, is not in the tooltip too, and goes with it', async () => {
		const { sync, line, panel } = await shown({ phase: 'idle' });
		await panelSays(panel, ['Synced']);

		sync.say(STOPPED);
		await panelSays(panel, [WHY, 'Not syncing']);
		expect(line.title).toBe('Syncing with Dropbox · ada@example.com');

		sync.say({ phase: 'idle' });
		await panelSays(panel, ['Synced']);
	});

	it.each<[string, Status, string, string]>([
		[
			'offline',
			{ phase: 'offline' },
			'Offline',
			'Offline. Changes are kept on this device and sync when the connection is back.',
		],
		[
			'trying again',
			{ phase: 'retrying', error: 'timed out' },
			'Trying again shortly',
			'Could not sync with Dropbox. Trying again shortly (timed out).',
		],
		[
			'paused',
			{ phase: 'paused' },
			'Paused',
			'Syncing with Dropbox is paused on this device. Your edits are kept here and sent when it resumes.',
		],
	])(
		'is not there while syncing is %s: it is in the line’s tooltip',
		async (_, status, text, rest) => {
			const { line, panel } = await shown(status);

			await panelSays(panel, [text]);
			expect(line.title).toBe(`Syncing with Dropbox · ada@example.com\n${rest}`);
		}
	);

	it('gives way to the reconnect, where that is what to do', async () => {
		const { panel } = await shown({ phase: 'attention', refusal: 'reauthorize_required' });

		expect(await within(panel).findByRole('button', { name: 'Connect again' })).toBeTruthy();
		await panelSays(panel, ['Dropbox needs to be connected again.', 'Not syncing']);
	});

	it('says a provider this build cannot sync is one, and not the reason of a refusal', async () => {
		const { panel } = await shown(
			{
				phase: 'attention',
				refusal: 'not_entitled',
				denial: { reason: 'Not on the list.' },
			},
			{ provider: 'webdav', label: 'WebDAV' }
		);

		await panelSays(panel, ['This app cannot sync with WebDAV yet.', 'Not syncing']);
	});

	it('has the operator’s reason and what their gate offers under it, while the refusal lasts', async () => {
		const refused = {
			refusal: 'not_entitled',
			denial: { code: 'lapsed', reason: 'Your plan ended on 3 May.' },
		} as const;
		const { sync, panel } = await shown(
			{ phase: 'attention', ...refused },
			{
				config: {
					providers: ['dropbox'],
					connectGate: {
						message: 'Sync here is part of the paid plan.',
						action: { label: 'Renew', url: 'https://example.com/renew' },
					},
				},
			}
		);

		const link = await within(panel).findByRole('link', { name: 'Renew' });
		expect(link.getAttribute('href')).toBe('https://example.com/renew');
		await panelSays(panel, [
			"This account's access to sync on this server has lapsed.",
			'Your plan ended on 3 May. Renew',
			'Not syncing',
		]);

		sync.say({ phase: 'idle', ...refused });
		await panelSays(panel, ['Synced']);
	});

	it('has the way to the drawing a stuck change is about under it, while it says so and the drawing is there', async () => {
		const { db, sync, panel } = await shown({ phase: 'idle' });
		const drawing = await createDrawing(db, {
			connectionId: 'c1',
			title: 'Plan',
			folderPath: 'Work',
		});
		const stuck = {
			op: 'write',
			path: drawing.path,
			noteId: drawing.id,
			attempts: 5,
			error: 'nope',
		} as const;

		sync.say({ phase: 'attention', stuck });
		const link = await within(panel).findByRole('link', { name: 'Open the drawing' });
		expect(link.getAttribute('href')).toBe(`/#/Work/${drawing.id}`);
		await panelSays(panel, [
			'Dropbox would not take the edit to Work/plan.svg after 5 tries (nope). Everything queued behind it is waiting. “Sync now” tries again.',
			'Open the drawing',
			'Not syncing',
		]);

		sync.say({ phase: 'syncing', stuck });
		await panelSays(panel, ['Syncing…']);

		sync.say({ phase: 'attention', stuck });
		await within(panel).findByRole('link', { name: 'Open the drawing' });
		await act(() => updateDrawing(db, drawing.id, { deletedLocally: 1 }));
		await waitFor(() => {
			expect(within(panel).queryByRole('link')).toBeNull();
		});
	});

	it('is followed by the conflict copies and the files left alone, which are said however syncing stands', async () => {
		const { db, sync, panel } = await shown({ ...STOPPED, conflicts: ['a (conflict).svg'] });
		await act(() =>
			db.syncState.update('c1', { unreadable: [{ remoteId: 'id:1', path: 'Work/old.svg' }] })
		);
		const unreadable = await within(panel).findByText(/is not an SVG drawing/);
		const conflict: unknown = expect.stringMatching(
			/^A drawing was edited here and elsewhere at once/
		);
		const leftAlone: unknown = expect.stringMatching(
			/^Work\/old\.svg in Dropbox is not an SVG drawing/
		);

		await panelSays(panel, [WHY, conflict, leftAlone, 'Not syncing']);
		expect([...unreadable.querySelectorAll('bdi')].map((path) => path.textContent)).toEqual([
			'Work/old.svg',
		]);

		sync.say({ phase: 'idle', conflicts: ['a (conflict).svg'] });
		await panelSays(panel, [conflict, leftAlone, 'Synced']);
	});
});

describe('the progress bar', () => {
	it('is under the line for a long run, as full as the run, and gone for a short one and after', async () => {
		const { sync, line, panel } = await shown({
			phase: 'syncing',
			progress: { stage: 'uploading', done: 3, total: PROGRESS_FROM - 1 },
		});
		await panelSays(panel, ['Syncing…']);

		sync.say({
			phase: 'syncing',
			progress: { stage: 'uploading', done: 120, total: 1000 },
		});
		await panelSays(panel, [`120 of ${thousand} sent`, '(bar)']);
		expect(filled(within(panel).getByRole('progressbar', { name: 'Sync progress' }))).toEqual([
			'120',
			'1000',
		]);
		expect(line.title).toBe(
			`Syncing with Dropbox · ada@example.com\nSending changes to Dropbox: 120 of ${thousand}.`
		);

		sync.say({ phase: 'idle' });
		await panelSays(panel, ['Synced']);
	});

	it('does not say how full it is until a re-scan has found everything', async () => {
		const { sync, panel } = await shown({
			phase: 'syncing',
			progress: { stage: 'scanning', found: 40, done: 0, listing: true },
		});
		await panelSays(panel, ['40 drawings found', '(bar)']);
		expect(filled(barIn(panel))).toEqual([null, null]);

		sync.say({
			phase: 'syncing',
			progress: { stage: 'scanning', found: 40, done: 10, listing: false },
		});
		await waitFor(() => {
			expect(filled(barIn(panel))).toEqual(['10', '40']);
		});
	});

	it('is in the details the line opens too, over the file being synced, and not once paused', async () => {
		const user = userEvent.setup();
		const { sync, line } = await shown({
			phase: 'syncing',
			progress: {
				stage: 'receiving',
				done: 120,
				total: 1000,
				listing: false,
				path: 'Work/Plan.svg',
			},
		});
		await user.click(within(line).getByRole('button'));

		const details = await screen.findByRole('dialog', {
			name: 'Syncing with Dropbox · ada@example.com',
		});
		expect(within(details).getByRole('status').textContent).toBe(
			`Receiving drawings from Dropbox: 120 of ${thousand}.`
		);
		const bar = barIn(details);
		expect(filled(bar)).toEqual(['120', '1000']);
		expect(bar.nextElementSibling?.textContent).toBe('Work/Plan.svg');

		sync.say({ phase: 'paused' });
		const paused = await screen.findByRole('dialog', { name: 'Syncing paused' });
		expect(within(paused).queryByRole('progressbar')).toBeNull();
		await user.click(within(paused).getByRole('button', { name: 'Resume syncing' }));
		expect(sync.syncNow).toHaveBeenCalledOnce();
	});
});

describe('the status line', () => {
	it('is one button whatever it says, so a focus on it is kept as its words change', async () => {
		const { sync, line } = await shown({ phase: 'idle' });
		const button = within(line).getByRole('button', { name: 'Synced' });
		button.focus();

		sync.say({ phase: 'syncing' });
		expect(await within(line).findByRole('button', { name: 'Syncing…' })).toBe(button);
		sync.say(STOPPED);
		expect(await within(line).findByRole('button', { name: 'Not syncing' })).toBe(button);
		expect(document.activeElement).toBe(button);
	});

	it('is the source’s name alone, with nothing to open, before the scheduler has picked it up', async () => {
		const { line, panel } = await shown({ phase: 'local' });

		await panelSays(panel, ['Dropbox']);
		expect(within(line).queryByRole('button')).toBeNull();
	});

	it('opens nothing while a first import holds the source', async () => {
		const { line } = await shown({ phase: 'syncing' }, { importing: true });

		expect(line.textContent).toBe('Syncing…');
		expect(within(line).queryByRole('button')).toBeNull();
	});
});

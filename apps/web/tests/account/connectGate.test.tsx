import { dropConnectCode, holdConnectCode } from '@skysa/client';
import type { ConnectGate } from '@skysa/protocol';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectChoice } from '../../src/components/sources/connect/ConnectChoice.js';
import { useHeldCode } from '../../src/components/sources/connect/ConnectCode.js';
import { DatabaseProvider } from '../../src/store/database.js';
import { freshDatabase } from '../support/db.js';
import { clientWith } from './support.js';

/**
 * The operator's gate in front of the connect buttons (`ConnectChoice`): where
 * the focus goes as its steps open, and the code it holds, which ends by the
 * clock (`useHeldCode`).
 */

afterEach(() => {
	vi.useRealTimers();
	dropConnectCode();
});

const GATE: ConnectGate = {
	message: 'Sync here is part of the paid plan.',
	action: { label: 'See the plans', url: 'https://operator.example/plans' },
	connectCode: { label: 'Invite code' },
};

const renderGate = (client = clientWith(), openAt?: number) => {
	const db = freshDatabase();
	const gate = (at: number | undefined) => (
		<DatabaseProvider database={db}>
			<ConnectChoice
				client={client}
				offerable={['dropbox']}
				returnTo="/"
				navigate={() => undefined}
				gate={GATE}
				live={false}
				openAt={at}
			/>
		</DatabaseProvider>
	);
	const { rerender } = render(gate(openAt));
	return {
		openAt: (at: number) => {
			rerender(gate(at));
		},
	};
};

const field = () => screen.getByRole('textbox', { name: 'Invite code' });
const dropboxButton = () => screen.getByRole('button', { name: 'Dropbox' });

describe('the gate’s steps', () => {
	it('puts the focus on the buttons once they open, and in the field once it opens again', async () => {
		const user = userEvent.setup();
		renderGate();

		await user.click(
			screen.getByRole('button', { name: 'Already have access? Connect storage' })
		);
		expect(document.activeElement).toBe(dropboxButton());

		await user.click(screen.getByRole('button', { name: 'Have a code? Enter it' }));
		expect(document.activeElement).toBe(field());
	});

	it('puts the focus on the buttons once a code is accepted, and back in the field on Change', async () => {
		const user = userEvent.setup();
		renderGate();

		await user.type(field(), 'abc{Enter}');
		expect(await screen.findByRole('button', { name: 'Dropbox' })).toBe(document.activeElement);

		await user.click(screen.getByRole('button', { name: 'Change Invite code' }));
		expect(document.activeElement).toBe(field());
	});

	it('keeps the focus in the field when a code is refused', async () => {
		const user = userEvent.setup();
		renderGate(
			clientWith({
				checkConnectCode: () =>
					Promise.resolve({
						ok: true,
						value: { accepted: false, reason: 'Not that one.' },
					}),
			})
		);

		await user.type(field(), 'abc{Enter}');
		expect(await screen.findByText('Not that one.')).toBeDefined();
		expect(document.activeElement).toBe(field());
	});

	it('opens at the field, the focus in it, when the app’s URL asks', async () => {
		const user = userEvent.setup();
		const gate = renderGate(clientWith(), 1);
		expect(document.activeElement).toBe(field());

		await user.click(
			screen.getByRole('button', { name: 'Already have access? Connect storage' })
		);
		expect(document.activeElement).toBe(dropboxButton());
		gate.openAt(2);
		expect(document.activeElement).toBe(field());
	});
});

describe('the code held', () => {
	const Held = ({ onLapse }: Readonly<{ onLapse: (code: string) => void }>) => (
		<p>{useHeldCode(onLapse)?.code ?? 'none'}</p>
	);

	/** A day, in seconds, as a hold's length is given. */
	const DAY = 24 * 60 * 60;
	/** The longest delay a browser's timer takes as meant. */
	const LONGEST_TIMER_MS = 2 ** 31 - 1;

	it('lapses once, at its end', () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		const onLapse = vi.fn<(code: string) => void>();
		holdConnectCode('abc', 60);
		render(<Held onLapse={onLapse} />);
		expect(screen.getByText('abc')).toBeDefined();

		act(() => {
			vi.advanceTimersByTime(59_000);
		});
		expect(onLapse).not.toHaveBeenCalled();
		act(() => {
			vi.advanceTimersByTime(1_100);
		});
		expect(onLapse).toHaveBeenCalledExactlyOnceWith('abc');
		expect(screen.getByText('none')).toBeDefined();
		act(() => {
			vi.advanceTimersByTime(LONGEST_TIMER_MS);
		});
		expect(onLapse).toHaveBeenCalledOnce();
	});

	it('wakes past what a timer can count, and lapses only at the hold’s true end', () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		const onLapse = vi.fn<(code: string) => void>();
		holdConnectCode('abc', 30 * DAY);
		render(<Held onLapse={onLapse} />);

		act(() => {
			vi.advanceTimersByTime(LONGEST_TIMER_MS);
		});
		expect(onLapse).not.toHaveBeenCalled();
		expect(screen.getByText('abc')).toBeDefined();
		expect(vi.getTimerCount()).toBe(1);

		act(() => {
			vi.advanceTimersByTime(30 * DAY * 1000 - LONGEST_TIMER_MS + 100);
		});
		expect(onLapse).toHaveBeenCalledExactlyOnceWith('abc');
		expect(screen.getByText('none')).toBeDefined();
	});

	it('sets no timer once it is not drawn', () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		const onLapse = vi.fn<(code: string) => void>();
		holdConnectCode('abc', 60);
		const { unmount } = render(<Held onLapse={onLapse} />);
		unmount();

		expect(vi.getTimerCount()).toBe(0);
		act(() => {
			vi.advanceTimersByTime(61_000);
		});
		expect(onLapse).not.toHaveBeenCalled();
	});
});

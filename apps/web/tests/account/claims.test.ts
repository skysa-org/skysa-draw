import { describe, expect, it, vi } from 'vitest';

import { createClaims } from '../../src/components/account/AccountPanel.js';
import type { AccountState } from '../../src/sync/account.js';

/** A request whose answers the test gives, one per call, in the order asked. */
const answers = <T>() => {
	const pending: ((value: T) => void)[] = [];
	const ask = vi.fn(
		() =>
			new Promise<T>((resolve) => {
				pending.push(resolve);
			})
	);
	const give = async (index: number, value: T) => {
		pending[index]?.(value);
		await Promise.resolve();
		await Promise.resolve();
	};
	return { ask, give };
};

const connectedTo = (id: string): AccountState =>
	({ kind: 'connected', connection: { id } }) as AccountState;

describe('the claim the provider makes of the binding', () => {
	it('claims once as the first look at a binding begins, even under StrictMode', () => {
		const { ask } = answers<AccountState>();
		const claims = createClaims(ask);

		claims.about('c1')(() => undefined)();
		claims.about('c1')(() => undefined);

		expect(ask).toHaveBeenCalledTimes(1);
		expect(claims.get()).toEqual({ kind: 'asking' });
	});

	it('hands the same subscribe for the same binding', () => {
		const claims = createClaims(answers<AccountState>().ask);
		expect(claims.about('c1')).toBe(claims.about('c1'));
		expect(claims.about('c2')).not.toBe(claims.about('c1'));
	});

	it('claims nothing before the binding is read', () => {
		const { ask } = answers<AccountState>();
		createClaims(ask).about(null)(() => undefined);
		expect(ask).not.toHaveBeenCalled();
	});

	it('does not claim again because of an answer alone', async () => {
		const { ask, give } = answers<AccountState>();
		const claims = createClaims(ask);
		const heard = vi.fn();
		claims.about('c1')(heard);

		await give(0, connectedTo('other'));
		expect(claims.get()).toEqual({ kind: 'answered', value: connectedTo('other') });
		expect(heard).toHaveBeenCalledTimes(1);

		claims.about('c1')(() => undefined);
		expect(ask).toHaveBeenCalledTimes(1);
	});

	it('does not ask a server it cannot reach in a loop', async () => {
		const ask = vi.fn(() => Promise.reject(new Error('offline')));
		const claims = createClaims(ask);
		claims.about('c1')(() => undefined);
		await vi.waitFor(() => {
			expect(claims.get()).toEqual({ kind: 'unreachable' });
		});
		expect(ask).toHaveBeenCalledTimes(1);
	});

	it('weighs a binding that moved while a claim was out once the answer is in', async () => {
		const { ask, give } = answers<AccountState>();
		const claims = createClaims(ask);
		const stop = claims.about('c1')(() => undefined);
		stop();
		claims.about('c2')(() => undefined);
		expect(ask).toHaveBeenCalledTimes(1);

		await give(0, connectedTo('c1'));

		expect(ask).toHaveBeenCalledTimes(2);
	});

	it('does not claim a binding the answer already names, nor one that is gone', async () => {
		const { ask, give } = answers<AccountState>();
		const claims = createClaims(ask);
		claims.about('c1')(() => undefined)();
		await give(0, connectedTo('c2'));

		claims.about('c2')(() => undefined)();
		claims.about('')(() => undefined)();
		expect(ask).toHaveBeenCalledTimes(1);

		claims.about('c3')(() => undefined);
		expect(ask).toHaveBeenCalledTimes(2);
	});

	it('claims nothing more once nobody is looking', async () => {
		const { ask, give } = answers<AccountState>();
		const claims = createClaims(ask);
		claims.about('c1')(() => undefined)();
		await give(0, connectedTo('c1'));
		expect(ask).toHaveBeenCalledTimes(1);
	});
});

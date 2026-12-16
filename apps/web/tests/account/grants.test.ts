import type { Asked, Grant } from '@skysa/client';
import { describe, expect, it, vi } from 'vitest';

import { createGrants } from '../../src/components/account/Devices.js';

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

const grant = (id: string): Grant => ({
	id,
	createdAt: 0,
	lastUsedAt: 0,
	expired: false,
	current: false,
});

describe('the devices on a source', () => {
	it('asks as the first look begins, and once however many look', () => {
		const { ask } = answers<Asked<Grant[]>>();
		const grants = createGrants(ask);
		expect(ask).not.toHaveBeenCalled();

		grants.subscribe(() => undefined);
		grants.subscribe(() => undefined);

		expect(ask).toHaveBeenCalledTimes(1);
		expect(grants.get()).toEqual({ kind: 'asking' });
	});

	it('keeps only the newest answer when asked again', async () => {
		const { ask, give } = answers<Asked<Grant[]>>();
		const grants = createGrants(ask);
		grants.subscribe(() => undefined);
		grants.refresh();

		await give(1, { kind: 'answered', value: [grant('new')] });
		await give(0, { kind: 'answered', value: [grant('old')] });

		expect(grants.get()).toEqual({ kind: 'answered', value: [grant('new')] });
	});

	it('drops an answer that lands once nobody is looking', async () => {
		const { ask, give } = answers<Asked<Grant[]>>();
		const grants = createGrants(ask);
		const heard = vi.fn();
		const stop = grants.subscribe(heard);
		stop();

		await give(0, { kind: 'unreachable' });

		expect(grants.get()).toEqual({ kind: 'asking' });
		expect(heard).not.toHaveBeenCalled();
	});

	it('asks again under StrictMode as an effect would, and keeps the second answer', async () => {
		const { ask, give } = answers<Asked<Grant[]>>();
		const grants = createGrants(ask);
		grants.subscribe(() => undefined)();
		grants.subscribe(() => undefined);

		await give(0, { kind: 'answered', value: [grant('first')] });
		expect(grants.get()).toEqual({ kind: 'asking' });
		await give(1, { kind: 'answered', value: [grant('second')] });
		expect(grants.get()).toEqual({ kind: 'answered', value: [grant('second')] });
	});
});

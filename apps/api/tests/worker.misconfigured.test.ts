import { afterEach, describe, expect, it, vi } from 'vitest';

import worker from '../src/worker.js';

const env = {
	APP_ORIGIN: 'not an origin',
	SECRETS_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
	RELAY: 'false',
	AUTH_MODE: 'storage-first',
} as unknown as Parameters<typeof worker.fetch>[1];

afterEach(() => {
	vi.restoreAllMocks();
});

describe('the Worker entry, misconfigured', () => {
	it('answers server_misconfigured, logs why, and warns of settings that do nothing all the same', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

		const answer = await worker.fetch(
			new Request('https://draw.example.com/api/config'),
			env,
			{} as ExecutionContext
		);

		expect(answer.status).toBe(500);
		expect(await answer.json()).toEqual({ error: 'server_misconfigured' });
		expect(String(logged.mock.calls[0]?.[0])).toMatch(/^Invalid environment:\n.*APP_ORIGIN/);
		expect(warned.mock.calls.map(([line]) => String(line))).toEqual([
			expect.stringMatching(/^Environment: AUTH_MODE: no longer read/),
		]);
	});
});

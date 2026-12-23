import { describe, expect, it } from 'vitest';

import worker from '../src/worker.js';

const env = {
	APP_ORIGIN: 'https://draw.example.com',
	SECRETS_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
	DROPBOX_CLIENT_ID: 'id',
	DROPBOX_CLIENT_SECRET: 'secret',
	RELAY: 'true',
	RELAY_HUB: {},
} as unknown as Parameters<typeof worker.fetch>[1];

describe('the Worker entry, with the relay on', () => {
	it('hands the app the relay, which its config says is there', async () => {
		const answer = await worker.fetch(
			new Request('https://draw.example.com/api/config'),
			env,
			{} as ExecutionContext
		);

		expect(answer.status).toBe(200);
		expect((await answer.json<{ relay?: unknown }>()).relay).toBe(true);
	});
});

import 'fake-indexeddb/auto';

import { cleanup, configure } from '@testing-library/react';
import { afterEach, expect, vi } from 'vitest';

import { editorsRegistered } from '../src/store/heldEdits.js';
import { leavingHeld } from '../src/store/leaving.js';
import { deleteFreshDatabases, resetSharedDb } from './support/db.js';

afterEach(async () => {
	cleanup();
	await vi.waitFor(
		() => {
			expect(editorsRegistered()).toBe(0);
			expect(leavingHeld()).toBe(false);
		},
		{ timeout: 4_000 }
	);
	await deleteFreshDatabases();
	await resetSharedDb();
});

configure({ asyncUtilTimeout: 4_000 });

Object.defineProperty(URL, 'createObjectURL', {
	value: () => `blob:${crypto.randomUUID()}`,
	writable: true,
});
Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, writable: true });

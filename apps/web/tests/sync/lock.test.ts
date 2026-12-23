import { describe, expect, it } from 'vitest';

import { SYNC_LOCK } from '../../src/sync/lock.js';

describe('SYNC_LOCK', () => {
	it('is the name every build since 0.1.0 has taken a connection’s sync by', () => {
		expect(SYNC_LOCK('c1')).toBe('skysa-draw:sync:c1');
	});
});

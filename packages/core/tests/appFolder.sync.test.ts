import { syncWorld } from '@skysa/sync/testing';
import { describe, expect, it } from 'vitest';

import { syncsHidden } from '../src/config.js';
import { DRAW_FORMAT } from '../src/drawing/format.js';
import { svg } from './support/drawings.js';

const { world, remoteFile } = syncWorld(DRAW_FORMAT, { syncsHidden });

describe('a hidden folder at the root', () => {
	it.each(['.scratchpad', '.vault', '.clipboard'])(
		'passes over %s and what is in it',
		async (folder) => {
			await world.provider.createFolder(folder);
			await remoteFile(`${folder}/untitled.svg`, svg('x\n'));
			await world.provider.createFile(
				`${folder}/item.txt`,
				new TextEncoder().encode('copied')
			);

			const result = await world.engine.pull();

			expect(result).toEqual({ status: 'ok', pulled: 0, pushed: 0, conflicts: [] });
			expect(world.store.notes()).toEqual([]);
			expect(world.store.files()).toEqual([]);
			expect(world.store.folders()).toEqual([]);
		}
	);

	it('passes over a key file at the root', async () => {
		await world.provider.write('.encryption.json', '{"schemaVersion":1}\n', {});

		expect(await world.engine.pull()).toEqual({
			status: 'ok',
			pulled: 0,
			pushed: 0,
			conflicts: [],
		});
		expect(world.store.notes()).toEqual([]);
		expect(world.store.files()).toEqual([]);
		expect(world.store.folders()).toEqual([]);
	});
});

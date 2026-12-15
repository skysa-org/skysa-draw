// The worker's entry, loaded here as a worker loads it: it listens on `self`.
import '../../src/import/formats/psd.worker.js';

import * as agPsd from 'ag-psd';
import { type Psd, writePsdUint8Array } from 'ag-psd';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { refusalOf } from '../../src/import/formats.js';
import { convertPsd } from '../../src/import/formats/psd.js';
import { answerPsd, type PsdReply, type PsdRequest } from '../../src/import/formats/psdRead.js';

/**
 * A Photoshop file is read in a worker of its own (§7, "Import"): the page
 * posts a copy of the bytes, transferred, settles on the reply, and
 * terminates the worker once it has answered. jsdom has no `Worker`, so a
 * fake stands in for one, passing messages through `structuredClone` with
 * their transfers, as a real one does.
 */

vi.mock('ag-psd', async (original) => {
	const module = await original<typeof agPsd>();
	return { ...module, readPsd: vi.fn(module.readPsd) };
});

const SMALL: Psd = {
	width: 2,
	height: 2,
	children: [
		{
			name: 'Only',
			left: 0,
			top: 0,
			right: 2,
			bottom: 2,
			imageData: { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(200) },
		},
	],
};

type Fake = { posted: PsdRequest[]; transferred: Transferable[]; terminated: number };

/** A stand-in for `Worker` that answers with `answerPsd`, or fails as a worker out of memory does. */
const fakeWorker = (behavior: 'answer' | 'fail') => {
	const fakes: Fake[] = [];
	const make = () => {
		const target = new EventTarget();
		const fake: Fake = { posted: [], transferred: [], terminated: 0 };
		fakes.push(fake);
		return Object.assign(target, {
			postMessage: (message: PsdRequest, transfer: Transferable[]) => {
				const request = structuredClone(message, { transfer });
				fake.posted.push(request);
				fake.transferred.push(...transfer);
				setTimeout(() => {
					if (behavior === 'fail') target.dispatchEvent(new Event('error'));
					else {
						const data: PsdReply = structuredClone(answerPsd(request));
						target.dispatchEvent(new MessageEvent('message', { data }));
					}
				}, 0);
			},
			terminate: () => {
				fake.terminated += 1;
			},
		});
	};
	vi.stubGlobal(
		'Worker',
		// A class whose constructor returns the fake, since `new` needs a constructor.
		class {
			// eslint-disable-next-line functional/prefer-tacit -- `new` needs a constructor, which cannot be passed point-free
			constructor() {
				return make();
			}
		}
	);
	return fakes;
};

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const inputOf = (bytes: Uint8Array) => ({ bytes, name: 'a.psd', stem: 'Harbor', declared: '' });

describe('a Photoshop file’s worker', () => {
	it('is posted a copy of the bytes, transferred, answers the drawing, and is terminated', async () => {
		const fakes = fakeWorker('answer');
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });

		const result = await convertPsd(inputOf(bytes));

		expect('layers' in result && result.layers.map((layer) => layer.name)).toEqual(['Only']);
		expect(fakes).toHaveLength(1);
		expect(fakes[0]?.posted[0]?.stem).toBe('Harbor');
		expect(fakes[0]?.transferred).toHaveLength(1);
		expect(fakes[0]?.terminated).toBe(1);
		// The caller's own bytes are whole.
		expect(bytes.byteLength).toBeGreaterThan(0);
		expect(bytes[0]).toBe(0x38);
	});

	it('refuses the file as unreadable where there is no worker', async () => {
		vi.stubGlobal('Worker', undefined);
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });

		expect(await convertPsd(inputOf(bytes)).then(() => undefined, refusalOf)).toBe(
			'unreadable'
		);
	});

	it('refuses the file as unreadable where the worker fails', async () => {
		const fakes = fakeWorker('fail');
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });

		expect(await convertPsd(inputOf(bytes)).then(() => undefined, refusalOf)).toBe(
			'unreadable'
		);
		expect(fakes[0]?.terminated).toBe(1);
	});

	it('passes on a refusal as it was', async () => {
		fakeWorker('answer');
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });
		// Version 3.
		const later = Uint8Array.from(bytes, (byte, index) => (index === 5 ? 3 : byte));

		expect(await convertPsd(inputOf(later)).then(() => undefined, refusalOf)).toBe(
			'unsupported-version'
		);
	});

	it('answers a request posted to it', async () => {
		const posted = vi.spyOn(self, 'postMessage').mockImplementation(() => undefined);
		const bytes = writePsdUint8Array(SMALL, { noBackground: true });
		const request: PsdRequest = { bytes: bytes.slice().buffer, stem: 'Harbor' };

		self.dispatchEvent(new MessageEvent('message', { data: request }));

		await vi.waitFor(() => {
			expect(posted).toHaveBeenCalledTimes(1);
		});
		const reply = posted.mock.calls[0]?.[0] as PsdReply;
		expect('drawing' in reply && reply.drawing.size).toEqual({ width: 2, height: 2 });
	});

	it('reads the file’s structure with a small memory limit, so its patterns are not decoded', () => {
		const read = vi.mocked(agPsd.readPsd);
		read.mockClear();

		answerPsd({
			bytes: writePsdUint8Array(SMALL, { noBackground: true }).slice().buffer,
			stem: '',
		});

		expect(read).toHaveBeenCalledTimes(1);
		const limit = read.mock.calls[0]?.[1]?.totalMemoryLimit;
		expect(limit).toBeDefined();
		expect(limit).toBeLessThanOrEqual(64 * 1024 * 1024);
	});
});

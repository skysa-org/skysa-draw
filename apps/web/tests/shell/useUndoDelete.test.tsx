import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useUndoDelete } from '../../src/routes/-home/useUndoDelete.js';
import { DatabaseProvider } from '../../src/store/database.js';
import type { DrawingRecord } from '../../src/store/db.js';
import { createDrawing } from '../../src/store/drawings.js';
import * as undelete from '../../src/store/undelete.js';
import { freshDatabase } from '../support/db.js';

/**
 * The notice's Undo is pressed once: the notice goes at the press, so a second
 * press has nothing to press, and comes back saying so only if the undo failed
 * (docs/decisions/0007-folders.md, "Undo, and no trash").
 */
describe('useUndoDelete', () => {
	const pending = () => {
		const answers: Array<{
			resolve: (row: DrawingRecord) => void;
			reject: (error: unknown) => void;
		}> = [];
		const spy = vi.spyOn(undelete, 'undeleteDrawing').mockImplementation(
			() =>
				new Promise((resolve, reject) => {
					answers.push({ resolve, reject });
				})
		);
		return { spy, answers };
	};

	const rendered = async () => {
		const db = freshDatabase();
		const drawing = await createDrawing(db, { title: 'Plan' });
		const go = vi.fn();
		const wrapper = ({ children }: { children: ReactNode }) => (
			<DatabaseProvider database={db}>{children}</DatabaseProvider>
		);
		const hook = renderHook(() => useUndoDelete(go), { wrapper });
		act(() => {
			hook.result.current.wasDeleted({ kind: 'drawing', drawing });
		});
		return { hook, drawing, go };
	};

	it('takes the notice away at the first press, and undoes once however often it is pressed', async () => {
		const { spy, answers } = pending();
		const { hook, drawing, go } = await rendered();
		expect(hook.result.current.notice?.message).toBe('“Plan” deleted.');

		act(() => {
			hook.result.current.undo();
		});
		expect(hook.result.current.notice).toBeUndefined();
		act(() => {
			hook.result.current.undo();
		});
		expect(spy).toHaveBeenCalledTimes(1);

		await act(async () => {
			answers[0]?.resolve(drawing);
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(hook.result.current.notice).toBeUndefined();
		expect(go).toHaveBeenCalledTimes(1);
		spy.mockRestore();
	});

	it('brings the notice back, saying so, where the undo failed, and lets it be tried again', async () => {
		const { spy, answers } = pending();
		const { hook } = await rendered();

		act(() => {
			hook.result.current.undo();
		});
		await act(async () => {
			answers[0]?.reject(new Error('boom'));
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(hook.result.current.notice?.error).toBe(
			'It could not be brought back. Try again, or dismiss this to leave it deleted.'
		);

		act(() => {
			hook.result.current.undo();
		});
		expect(spy).toHaveBeenCalledTimes(2);
		spy.mockRestore();
	});

	it('keeps the notice of a later delete when an earlier one’s comes after it', async () => {
		const { hook, drawing } = await rendered();
		const earlier = { ...drawing, id: 'earlier', title: 'Sketch' };
		const later = { ...drawing, id: 'later', title: 'Harbor' };
		const now = performance.now();

		act(() => {
			hook.result.current.wasDeleted({ kind: 'drawing', drawing: later }, now + 2);
		});
		// The editor's, which waited for a stroke being encoded as it was deleted.
		act(() => {
			hook.result.current.wasDeleted({ kind: 'drawing', drawing: earlier }, now + 1);
		});

		expect(hook.result.current.notice?.message).toBe('“Harbor” deleted.');
		// A delete made after both.
		act(() => {
			hook.result.current.wasDeleted({ kind: 'drawing', drawing: earlier }, now + 3);
		});
		expect(hook.result.current.notice?.message).toBe('“Sketch” deleted.');
	});
});

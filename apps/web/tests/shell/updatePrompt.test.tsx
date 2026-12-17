import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { UpdatePrompt } from '../../src/components/shell/UpdatePrompt.js';
import { updateWaiting } from '../../src/components/shell/updateWaiting.js';
import type * as HeldEdits from '../../src/store/heldEdits.js';
import { beforeClosing } from '../../src/store/heldEdits.js';
import { holdLeaving, letLeave } from '../../src/store/leaving.js';
import { asksBeforeLeaving } from '../support/leaving.js';

const worker = vi.hoisted(() => ({ update: vi.fn(() => Promise.resolve()) }));
const registration = vi.hoisted(
	(): {
		registered: boolean;
		options: { onNeedReload?: () => void; onNeedRefresh?: () => void };
	} => ({
		registered: false,
		options: {},
	})
);
const settling = vi.hoisted(() => ({ rejects: false }));
const bar = vi.hoisted(() => ({ shown: true }));

vi.mock('virtual:pwa-register/react', () => ({
	useRegisterSW: (options: { onNeedReload?: () => void; onNeedRefresh?: () => void } = {}) => {
		if (!registration.registered) {
			registration.registered = true;
			registration.options = options;
		}
		return {
			needRefresh: [bar.shown, () => undefined],
			offlineReady: [false, () => undefined],
			updateServiceWorker: worker.update,
		};
	},
}));

vi.mock('../../src/store/heldEdits.js', async (importOriginal) => {
	const actual = await importOriginal<typeof HeldEdits>();
	return {
		...actual,
		settleEditors: () =>
			settling.rejects
				? Promise.reject(new Error('settling failed'))
				: actual.settleEditors(),
	};
});

beforeEach(() => {
	worker.update.mockReset();
	worker.update.mockResolvedValue(undefined);
	registration.registered = false;
	registration.options = {};
	settling.rejects = false;
	bar.shown = true;
});

const heldEditor = () => {
	const held: { release: () => void } = { release: () => undefined };
	const withdraw = beforeClosing(
		() =>
			new Promise<void>((resolve) => {
				held.release = resolve;
			})
	);
	return {
		release: () => {
			held.release();
		},
		withdraw,
	};
};

const takeOver = () => {
	act(() => {
		registration.options.onNeedReload?.();
	});
};

describe("the new build's bar", () => {
	it('pauses syncing before it asks the new build to take over', async () => {
		const user = userEvent.setup();
		const order: string[] = [];
		const beforeUpdate = vi.fn(() => {
			order.push('sync paused');
			return Promise.resolve();
		});
		worker.update.mockImplementation(() => {
			order.push('take-over asked');
			return Promise.resolve();
		});
		render(<UpdatePrompt beforeUpdate={beforeUpdate} />);

		await user.click(screen.getByRole('button', { name: 'Reload' }));

		expect(await screen.findByText('Updating…')).toBeDefined();
		await vi.waitFor(() => expect(order).toEqual(['sync paused', 'take-over asked']));
		expect(worker.update).toHaveBeenCalledWith(true);
	});

	it('says a newer build waiting again, though the one before was put aside', async () => {
		const user = userEvent.setup();
		render(<UpdatePrompt />);
		await user.click(screen.getByRole('button', { name: 'Later' }));
		expect(screen.queryByRole('status')).toBeNull();

		act(() => {
			registration.options.onNeedRefresh?.();
		});

		expect(screen.getByRole('status').textContent).toContain(
			screen.getByRole('button', { name: 'Reload' }).textContent
		);
	});

	it("offers its Reload to the out-of-date window's notice while the new worker waits, put aside or not", async () => {
		const user = userEvent.setup();
		const beforeUpdate = vi.fn(() => Promise.resolve());
		const view = render(<UpdatePrompt beforeUpdate={beforeUpdate} />);
		await user.click(screen.getByRole('button', { name: 'Later' }));
		expect(screen.queryByRole('status')).toBeNull();

		const take = updateWaiting();
		expect(take).toBeDefined();
		act(() => {
			take?.();
		});

		await vi.waitFor(() => expect(worker.update).toHaveBeenCalledWith(true));
		expect(beforeUpdate).toHaveBeenCalledOnce();
		expect(screen.getByRole('status').textContent).toBe('Updating…');
		view.unmount();
		expect(updateWaiting()).toBeUndefined();
	});

	it('offers nothing where no new worker waits', () => {
		bar.shown = false;
		render(<UpdatePrompt />);
		expect(updateWaiting()).toBeUndefined();
	});

	it('has the open drawing write what it holds before the new build reloads the window', async () => {
		const editor = heldEditor();
		try {
			const reload = vi.fn();
			render(<UpdatePrompt reload={reload} />);

			takeOver();
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(reload).not.toHaveBeenCalled();
			editor.release();

			await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
		} finally {
			editor.release();
			editor.withdraw();
		}
	});

	it.each([
		['whose Reload was pressed', true],
		['whose Reload was not pressed', false],
	] as const)(
		'says it is updating while the drawing is written, and never that it is slow, in a window %s',
		async (_, pressed) => {
			const user = userEvent.setup();
			const editor = heldEditor();
			try {
				render(<UpdatePrompt reload={vi.fn()} slowAfter={200} />);
				if (pressed) await user.click(screen.getByRole('button', { name: 'Reload' }));

				takeOver();

				const said = () => screen.getByRole('status').textContent;
				await vi.waitFor(() => expect(said()).toBe('Updating…'));
				await new Promise((resolve) => setTimeout(resolve, 300));
				expect(said()).toBe('Updating…');
			} finally {
				editor.release();
				editor.withdraw();
			}
		}
	);

	it('says it is updating while the drawing is written in a window whose bar was put aside', async () => {
		const user = userEvent.setup();
		const editor = heldEditor();
		try {
			render(<UpdatePrompt reload={vi.fn()} />);
			await user.click(screen.getByRole('button', { name: 'Later' }));
			expect(screen.queryByRole('status')).toBeNull();

			takeOver();

			expect(screen.getByRole('status').textContent).toBe('');
			await vi.waitFor(() =>
				expect(screen.getByRole('status').textContent).toBe('Updating…')
			);
		} finally {
			editor.release();
			editor.withdraw();
		}
	});

	it('takes nothing while the drawing is written: the page behind is inert, and hears no key, paste or drop', async () => {
		const user = userEvent.setup();
		const heard = vi.fn();
		const kinds = ['keydown', 'paste', 'dragover', 'drop'] as const;
		kinds.forEach((kind) => window.addEventListener(kind, heard));
		onTestFinished(() => {
			kinds.forEach((kind) => window.removeEventListener(kind, heard));
		});
		const editor = heldEditor();
		try {
			render(
				<>
					<p>the drawing</p>
					<UpdatePrompt reload={vi.fn()} />
				</>
			);
			expect(screen.getByText('the drawing').closest('[inert]')).toBeNull();

			takeOver();

			expect(screen.getByText('the drawing').closest('[inert]')).not.toBeNull();
			expect(screen.getByRole('status').closest('[inert]')).toBeNull();
			await user.keyboard('z');
			const paste = new Event('paste', { bubbles: true, cancelable: true });
			const drop = new Event('drop', { bubbles: true, cancelable: true });
			screen.getByText('the drawing').dispatchEvent(paste);
			screen.getByText('the drawing').dispatchEvent(drop);
			expect(drop.defaultPrevented).toBe(true);
			const over = Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), {
				dataTransfer: { dropEffect: 'copy' },
			});
			screen.getByText('the drawing').dispatchEvent(over);
			expect(over.dataTransfer.dropEffect).toBe('none');
			expect(heard).not.toHaveBeenCalled();
		} finally {
			editor.release();
			editor.withdraw();
		}
	});

	it('blocks the page before the drawing starts to be written', () => {
		const blocked: boolean[] = [];
		const withdraw = beforeClosing(() => {
			blocked.push(screen.getByText('the drawing').closest('[inert]') !== null);
			return Promise.resolve();
		});
		try {
			render(
				<>
					<p>the drawing</p>
					<UpdatePrompt reload={vi.fn()} />
				</>
			);

			takeOver();

			expect(blocked).toEqual([true]);
		} finally {
			withdraw();
		}
	});

	it('reloads without asking first, whatever the open drawing still holds', async () => {
		const asked: boolean[] = [];
		const reload = vi.fn(() => {
			asked.push(asksBeforeLeaving());
		});
		holdLeaving(Symbol('a drawing'), () => true);
		try {
			render(<UpdatePrompt reload={reload} />);

			takeOver();

			await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
			expect(asked).toEqual([false]);
		} finally {
			letLeave();
		}
	});

	it("reloads however settling went, the page being the new build's", async () => {
		settling.rejects = true;
		const reload = vi.fn();
		render(<UpdatePrompt reload={reload} />);

		takeOver();

		await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
	});
});

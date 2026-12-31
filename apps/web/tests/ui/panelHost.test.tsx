import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { areShortcutsSuspended } from '../../src/components/ui/modalState.js';
import { Panel } from '../../src/components/ui/Panel.js';
import { PanelHost } from '../../src/components/ui/PanelHost.js';

const capture = vi.fn();

beforeEach(() => {
	capture.mockClear();
	Element.prototype.setPointerCapture = capture;
});

afterEach(() => {
	Reflect.deleteProperty(Element.prototype, 'setPointerCapture');
});

const Opened = ({
	placement,
	side,
	children = <p>Inside</p>,
}: {
	placement: 'sheet' | 'drawer' | 'dock';
	side?: 'start' | 'end';
	children?: ReactNode;
}) => {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button type="button" onClick={() => setOpen(true)}>
				Open
			</button>
			<PanelHost
				placement={placement}
				side={side}
				open={open}
				onClose={() => setOpen(false)}
				label="Layers"
			>
				{children}
			</PanelHost>
		</>
	);
};

describe('Panel', () => {
	it('is a section headed by its title, with its actions, a close control and a body', async () => {
		const user = userEvent.setup();
		const onClose = vi.fn();
		render(
			<Panel title="Layers" onClose={onClose} actions={<button type="button">Add</button>}>
				<p>Rows</p>
			</Panel>
		);
		const panel = screen.getByRole('region', { name: 'Layers' });
		expect(screen.getByRole('heading', { level: 2, name: 'Layers' })).toBeDefined();
		expect(panel.querySelector('.panel-actions')?.textContent).toBe('Add');
		expect(panel.querySelector('.panel-body')?.textContent).toBe('Rows');

		await user.click(screen.getByRole('button', { name: 'Close panel' }));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('has no close control when it cannot be put away', () => {
		render(<Panel title="Properties">body</Panel>);
		expect(screen.queryByRole('button', { name: 'Close panel' })).toBeNull();
	});
});

describe('PanelHost', () => {
	it('is nothing while closed, whatever the placement', () => {
		(['sheet', 'drawer', 'dock'] as const).forEach((placement) => {
			const { container, unmount } = render(
				<PanelHost placement={placement} open={false} onClose={vi.fn()} label="Layers">
					<p>Inside</p>
				</PanelHost>
			);
			expect(container.innerHTML).toBe('');
			expect(screen.queryByText('Inside')).toBeNull();
			unmount();
		});
	});

	it('docks as a column in the flow: no dialog, no backdrop, and Escape is not its own', () => {
		const onClose = vi.fn();
		const { container } = render(
			<PanelHost placement="dock" open onClose={onClose} label="Layers">
				<p>Inside</p>
			</PanelHost>
		);
		const dock = screen.getByRole('complementary', { name: 'Layers' });
		expect(dock.tagName).toBe('ASIDE');
		expect(dock.className).toBe('panel-dock');
		expect(container.contains(dock)).toBe(true);
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(document.querySelector('.panel-backdrop')).toBeNull();

		fireEvent.keyDown(document, { key: 'Escape' });
		expect(onClose).not.toHaveBeenCalled();
	});

	it('opens a sheet as a dialog over the page, with a handle, outside the frame', () => {
		const { container } = render(
			<PanelHost placement="sheet" open onClose={vi.fn()} label="Layers">
				<p>Inside</p>
			</PanelHost>
		);
		const sheet = screen.getByRole('dialog', { name: 'Layers' });
		expect(sheet.className).toBe('panel-host panel-sheet');
		expect(container.contains(sheet)).toBe(false);
		expect(sheet.parentElement).toBe(document.body);
		expect(screen.getByRole('separator', { name: 'Drag to resize' })).toBeDefined();
		expect(document.querySelector('.panel-backdrop')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('opens a drawer from the end, or from the start when asked, without a handle', () => {
		const { rerender } = render(
			<PanelHost placement="drawer" open onClose={vi.fn()} label="Layers">
				<p>Inside</p>
			</PanelHost>
		);
		expect(screen.getByRole('dialog', { name: 'Layers' }).className).toBe(
			'panel-host panel-drawer panel-drawer-end'
		);
		expect(screen.queryByRole('separator')).toBeNull();

		rerender(
			<PanelHost placement="drawer" side="start" open onClose={vi.fn()} label="Layers">
				<p>Inside</p>
			</PanelHost>
		);
		expect(screen.getByRole('dialog', { name: 'Layers' }).className).toContain(
			'panel-drawer-start'
		);
	});

	it('takes the focus as it opens and gives it back to what opened it as it closes', async () => {
		const user = userEvent.setup();
		render(<Opened placement="sheet" />);
		const opener = screen.getByRole('button', { name: 'Open' });

		await user.click(opener);
		expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Layers' }));

		await user.keyboard('{Escape}');
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(document.activeElement).toBe(opener);
	});

	it('closes on a tap beside it, on the backdrop', async () => {
		const user = userEvent.setup();
		render(<Opened placement="drawer" />);
		await user.click(screen.getByRole('button', { name: 'Open' }));

		const backdrop = document.querySelector('.panel-backdrop');
		expect(backdrop).not.toBeNull();
		if (backdrop !== null) await user.click(backdrop);
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(document.querySelector('.panel-backdrop')).toBeNull();
	});

	it('leaves Escape to a control inside that has already taken it', async () => {
		const user = userEvent.setup();
		render(
			<Opened placement="sheet">
				<input
					aria-label="Name"
					onKeyDown={(event) => {
						if (event.key === 'Escape') event.preventDefault();
					}}
				/>
			</Opened>
		);
		await user.click(screen.getByRole('button', { name: 'Open' }));
		await user.click(screen.getByRole('textbox', { name: 'Name' }));

		await user.keyboard('{Escape}');
		expect(screen.getByRole('dialog', { name: 'Layers' })).toBeDefined();
	});

	it('closes only the one on top with Escape', () => {
		const under = vi.fn();
		const over = vi.fn();
		render(
			<>
				<PanelHost placement="drawer" side="start" open onClose={under} label="Library">
					<p>Drawings</p>
				</PanelHost>
				<PanelHost placement="drawer" open onClose={over} label="Layers">
					<p>Rows</p>
				</PanelHost>
			</>
		);
		fireEvent.keyDown(document, { key: 'Escape' });
		expect(over).toHaveBeenCalledTimes(1);
		expect(under).not.toHaveBeenCalled();
	});

	it('resizes a sheet by its handle, settles back from a short drag down, and closes from a long one', () => {
		const onClose = vi.fn();
		render(
			<PanelHost placement="sheet" open onClose={onClose} label="Layers">
				<p>Inside</p>
			</PanelHost>
		);
		const sheet = screen.getByRole('dialog', { name: 'Layers' });
		const handle = screen.getByRole('separator', { name: 'Drag to resize' });
		Object.defineProperty(sheet, 'offsetHeight', { value: 300, configurable: true });

		fireEvent.pointerDown(handle, { clientY: 500, pointerId: 1 });
		expect(capture).toHaveBeenCalledWith(1);
		fireEvent.pointerMove(handle, { clientY: 440, pointerId: 1 });
		expect(sheet.style.height).toBe('360px');
		fireEvent.pointerUp(handle, { clientY: 440, pointerId: 1 });
		expect(sheet.style.height).toBe('360px');

		fireEvent.pointerDown(handle, { clientY: 500, pointerId: 2 });
		fireEvent.pointerMove(handle, { clientY: 540, pointerId: 2 });
		expect(sheet.style.height).toBe('260px');
		fireEvent.pointerUp(handle, { clientY: 540, pointerId: 2 });
		expect(sheet.style.height).toBe('');
		expect(onClose).not.toHaveBeenCalled();

		fireEvent.pointerDown(handle, { clientY: 500, pointerId: 3 });
		fireEvent.pointerUp(handle, { clientY: 620, pointerId: 3 });
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('ignores a move on the handle with no drag begun', () => {
		render(
			<PanelHost placement="sheet" open onClose={vi.fn()} label="Layers">
				<p>Inside</p>
			</PanelHost>
		);
		const sheet = screen.getByRole('dialog', { name: 'Layers' });
		fireEvent.pointerMove(screen.getByRole('separator'), { clientY: 10, pointerId: 1 });
		expect(sheet.style.height).toBe('');
	});

	it('marks modal hosts aria-modal="true", traps Tab/Shift+Tab, and suspends shortcuts while mounted', () => {
		expect(areShortcutsSuspended()).toBe(false);
		const { unmount } = render(
			<>
				<button type="button">Outside</button>
				<PanelHost placement="drawer" open modal onClose={vi.fn()} label="Resize">
					<input aria-label="Width" />
					<button type="button">Cancel</button>
					<button type="button">Apply</button>
				</PanelHost>
			</>
		);

		const dialog = screen.getByRole('dialog', { name: 'Resize' });
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		expect(areShortcutsSuspended()).toBe(true);

		const width = screen.getByRole('textbox', { name: 'Width' });
		const cancel = screen.getByRole('button', { name: 'Cancel' });
		const apply = screen.getByRole('button', { name: 'Apply' });

		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(width);

		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(cancel);

		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(apply);

		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(width);

		fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
		expect(document.activeElement).toBe(apply);

		unmount();
		expect(areShortcutsSuspended()).toBe(false);
	});

	it('stops Tab once per radio group, on its checked radio, and skips what is out of the tab order', () => {
		render(
			<PanelHost placement="drawer" open modal onClose={vi.fn()} label="Rotate">
				<label>
					<input type="radio" name="angle" value="90" />
					90°
				</label>
				<label>
					<input type="radio" name="angle" value="180" defaultChecked />
					180°
				</label>
				<label>
					<input type="radio" name="angle" value="270" />
					270°
				</label>
				<label>
					<input type="radio" name="way" value="left" />
					Left
				</label>
				<label>
					<input type="radio" name="way" value="right" />
					Right
				</label>
				<button type="button" tabIndex={-1}>
					Skipped
				</button>
				<div hidden>
					<button type="button">Hidden</button>
				</div>
				<div inert>
					<button type="button">Inert</button>
				</div>
				<button type="button">Apply</button>
			</PanelHost>
		);
		const half = screen.getByRole('radio', { name: '180°' });
		const quarter = screen.getByRole('radio', { name: '90°' });
		const left = screen.getByRole('radio', { name: 'Left' });
		const apply = screen.getByRole('button', { name: 'Apply' });

		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(half);
		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(left);
		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(apply);
		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(half);
		fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
		expect(document.activeElement).toBe(apply);

		quarter.focus();
		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(left);
	});

	it('keeps non-modal hosts aria-modal="false" and does not suspend shortcuts', () => {
		render(
			<PanelHost placement="drawer" open onClose={vi.fn()} label="Layers">
				<button type="button">Add</button>
			</PanelHost>
		);
		expect(screen.getByRole('dialog', { name: 'Layers' }).getAttribute('aria-modal')).toBe(
			'false'
		);
		expect(areShortcutsSuspended()).toBe(false);
	});

	it('traps Tab only in the topmost stacked modal and keeps shortcuts suspended until all close', () => {
		const { rerender } = render(
			<>
				<PanelHost placement="drawer" open modal onClose={vi.fn()} label="First">
					<button type="button">First action</button>
				</PanelHost>
				<PanelHost placement="drawer" open modal onClose={vi.fn()} label="Second">
					<button type="button">Second A</button>
					<button type="button">Second B</button>
				</PanelHost>
			</>
		);

		expect(areShortcutsSuspended()).toBe(true);
		const secondA = screen.getByRole('button', { name: 'Second A' });
		const secondB = screen.getByRole('button', { name: 'Second B' });

		secondB.focus();
		fireEvent.keyDown(document, { key: 'Tab' });
		expect(document.activeElement).toBe(secondA);

		rerender(
			<PanelHost placement="drawer" open modal onClose={vi.fn()} label="First">
				<button type="button">First action</button>
			</PanelHost>
		);
		expect(areShortcutsSuspended()).toBe(true);

		rerender(
			<PanelHost placement="drawer" open={false} modal onClose={vi.fn()} label="First">
				<button type="button">First action</button>
			</PanelHost>
		);
		expect(areShortcutsSuspended()).toBe(false);
	});

	it('fits a sheet to visualViewport resize/scroll and reveals the focused field on the next frame', () => {
		vi.useFakeTimers();
		const originalViewport = window.visualViewport;
		const originalInnerHeight = window.innerHeight;
		const listeners = new Map<string, Set<EventListener>>();
		const viewportState = { height: 500, offsetTop: 0 };
		const mockViewport = {
			get height() {
				return viewportState.height;
			},
			get offsetTop() {
				return viewportState.offsetTop;
			},
			addEventListener: vi.fn((type: string, fn: EventListener) => {
				const set = listeners.get(type) ?? new Set<EventListener>();
				set.add(fn);
				listeners.set(type, set);
			}),
			removeEventListener: vi.fn((type: string, fn: EventListener) => {
				listeners.get(type)?.delete(fn);
			}),
		};
		Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
		Object.defineProperty(window, 'visualViewport', {
			value: mockViewport,
			configurable: true,
		});

		try {
			const { unmount } = render(
				<PanelHost placement="sheet" open modal onClose={vi.fn()} label="Export">
					<Panel title="Export" onClose={vi.fn()}>
						<input aria-label="Filename" />
					</Panel>
				</PanelHost>
			);

			const sheet = screen.getByRole('dialog', { name: 'Export' });
			expect(sheet.style.getPropertyValue('--viewport-bottom')).toBe('300px');
			expect(sheet.style.getPropertyValue('--viewport-height')).toBe('500px');

			const body = sheet.querySelector<HTMLElement>('.panel-body');
			const input = screen.getByRole('textbox', { name: 'Filename' });
			expect(body).not.toBeNull();
			const scrollBy = vi.fn();
			if (body !== null) {
				body.scrollBy = scrollBy;
				body.getBoundingClientRect = () =>
					({ top: 100, bottom: 300, height: 200 }) as DOMRect;
			}
			input.getBoundingClientRect = () => ({ top: 310, bottom: 350, height: 40 }) as DOMRect;
			input.focus();

			viewportState.height = 400;
			viewportState.offsetTop = 20;
			act(() => {
				listeners.get('resize')?.forEach((fn) => fn(new Event('resize')));
			});
			expect(sheet.style.getPropertyValue('--viewport-bottom')).toBe('380px');
			expect(sheet.style.getPropertyValue('--viewport-height')).toBe('400px');

			act(() => {
				vi.advanceTimersByTime(20);
			});
			expect(scrollBy).toHaveBeenCalledWith({ top: 62, behavior: 'instant' });

			viewportState.offsetTop = 50;
			act(() => {
				listeners.get('scroll')?.forEach((fn) => fn(new Event('scroll')));
			});
			expect(sheet.style.getPropertyValue('--viewport-bottom')).toBe('350px');

			unmount();
			expect(mockViewport.removeEventListener).toHaveBeenCalledWith(
				'resize',
				expect.any(Function)
			);
			expect(mockViewport.removeEventListener).toHaveBeenCalledWith(
				'scroll',
				expect.any(Function)
			);
		} finally {
			Object.defineProperty(window, 'visualViewport', {
				value: originalViewport,
				configurable: true,
			});
			Object.defineProperty(window, 'innerHeight', {
				value: originalInnerHeight,
				configurable: true,
			});
			vi.useRealTimers();
		}
	});
});

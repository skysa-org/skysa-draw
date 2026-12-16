import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { PanelHost } from '../../src/components/ui/PanelHost.js';
import { Select } from '../../src/components/ui/Select.js';
import { ToolBar } from '../../src/components/ui/ToolBar.js';

/**
 * One of a few named choices (docs/ARCHITECTURE.md §7, "The interface"): a
 * drop menu's list under a button, after the WAI-ARIA select-only combobox
 * pattern, named by its label, giving back the caller's own value.
 */

type Blend = 'normal' | 'multiply' | 'screen' | 'soft-light' | 'saturation';

const OPTIONS: readonly { value: Blend; label: string }[] = [
	{ value: 'normal', label: 'Normal' },
	{ value: 'multiply', label: 'Multiply' },
	{ value: 'screen', label: 'Screen' },
	{ value: 'soft-light', label: 'Soft light' },
	{ value: 'saturation', label: 'Saturation' },
];

/** A select that keeps what is chosen, as its callers do. */
const Kept = ({
	initial = 'multiply',
	onChange,
}: Readonly<{ initial?: Blend; onChange?: (value: Blend) => void }>) => {
	const [value, setValue] = useState<Blend>(initial);
	return (
		<>
			<Select
				label="Blend mode"
				value={value}
				options={OPTIONS}
				onChange={(next) => {
					setValue(next);
					onChange?.(next);
				}}
			/>
			<button type="button">After</button>
		</>
	);
};

const show = (initial?: Blend) => {
	const onChange = vi.fn<(value: Blend) => void>();
	render(<Kept initial={initial} onChange={onChange} />);
	return { onChange, trigger: screen.getByRole('combobox', { name: 'Blend mode' }) };
};

const focused = () => document.activeElement?.textContent;

describe('Select', () => {
	it('is a combobox named by its label, showing the value it is given, its list closed', () => {
		const { trigger } = show();
		expect(trigger.tagName).toBe('BUTTON');
		expect(trigger.textContent).toBe('Multiply');
		expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
		expect(trigger.getAttribute('aria-controls')).toBeNull();
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(screen.getByText('Blend mode').className).toBe('field-label');
		expect(screen.getByLabelText('Blend mode')).toBe(trigger);
	});

	it('opens on a click a drop menu’s list of options, the one in force selected and focused', async () => {
		const user = userEvent.setup();
		const { trigger } = show();
		await user.click(trigger);
		const list = screen.getByRole('listbox', { name: 'Blend mode' });
		expect(trigger.getAttribute('aria-expanded')).toBe('true');
		expect(trigger.getAttribute('aria-controls')).toBe(list.id);
		expect(list.classList.contains('menu-list')).toBe(true);
		const options = screen.getAllByRole('option');
		expect(options.map((option) => option.textContent)).toEqual(OPTIONS.map((o) => o.label));
		expect(options.map((option) => option.getAttribute('aria-selected'))).toEqual([
			'false',
			'true',
			'false',
			'false',
			'false',
		]);
		options.forEach((option) => expect(option.classList.contains('menu-item')).toBe(true));
		expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Multiply' }));
	});

	it('closes on a second click of its button, with nothing changed', async () => {
		const user = userEvent.setup();
		const { trigger, onChange } = show();
		await user.click(trigger);
		await user.click(trigger);
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
	});

	it.each([
		['Enter', '{Enter}'],
		['Space', ' '],
		['ArrowDown', '{ArrowDown}'],
		['ArrowUp', '{ArrowUp}'],
		['Alt+ArrowDown', '{Alt>}{ArrowDown}{/Alt}'],
	])('opens from its button with %s, on the option in force', async (_, keys) => {
		const user = userEvent.setup();
		const { trigger } = show();
		trigger.focus();
		await user.keyboard(keys);
		expect(screen.getByRole('listbox')).toBeDefined();
		expect(focused()).toBe('Multiply');
	});

	it('moves with the arrows, wrapping, and with Home and End', async () => {
		const user = userEvent.setup();
		const { trigger } = show();
		await user.click(trigger);
		await user.keyboard('{ArrowDown}');
		expect(focused()).toBe('Screen');
		await user.keyboard('{End}');
		expect(focused()).toBe('Saturation');
		await user.keyboard('{ArrowDown}');
		expect(focused()).toBe('Normal');
		await user.keyboard('{ArrowUp}');
		expect(focused()).toBe('Saturation');
		await user.keyboard('{Home}');
		expect(focused()).toBe('Normal');
	});

	it.each([
		['Enter', '{Enter}'],
		['Space', ' '],
		['Alt+ArrowUp', '{Alt>}{ArrowUp}{/Alt}'],
	])(
		'chooses with %s, closing, giving the focus back and the caller’s value',
		async (_, keys) => {
			const user = userEvent.setup();
			const { trigger, onChange } = show();
			await user.click(trigger);
			await user.keyboard('{ArrowDown}');
			await user.keyboard(keys);
			expect(screen.queryByRole('listbox')).toBeNull();
			expect(onChange).toHaveBeenCalledExactlyOnceWith('screen');
			expect(document.activeElement).toBe(trigger);
			expect(trigger.textContent).toBe('Screen');
		}
	);

	it('chooses with a click', async () => {
		const user = userEvent.setup();
		const { trigger, onChange } = show();
		await user.click(trigger);
		await user.click(screen.getByRole('option', { name: 'Soft light' }));
		expect(onChange).toHaveBeenCalledExactlyOnceWith('soft-light');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(document.activeElement).toBe(trigger);
	});

	it('gives nothing back when the choice in force is chosen again', async () => {
		const user = userEvent.setup();
		const { trigger, onChange } = show();
		await user.click(trigger);
		await user.keyboard('{Enter}');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
	});

	it('closes on Escape with nothing changed, giving the focus back', async () => {
		const user = userEvent.setup();
		const { trigger, onChange } = show();
		await user.click(trigger);
		await user.keyboard('{ArrowDown}{Escape}');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(trigger);
		expect(trigger.textContent).toBe('Multiply');
	});

	it('chooses the option focused on Tab, closes, and moves on', async () => {
		const user = userEvent.setup();
		const { trigger, onChange } = show();
		await user.click(trigger);
		await user.keyboard('{ArrowDown}{Tab}');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(onChange).toHaveBeenCalledExactlyOnceWith('screen');
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
	});

	it('closes on a press anywhere else, with nothing changed', async () => {
		const user = userEvent.setup();
		const { trigger, onChange } = show();
		await user.click(trigger);
		await user.click(screen.getByRole('button', { name: 'After' }));
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
	});

	it('moves to the next option beginning with the letters typed', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		try {
			const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
			const { trigger } = show('normal');
			await user.click(trigger);
			await user.keyboard('s');
			expect(focused()).toBe('Screen');
			// The same letter again goes on to the next with it.
			await user.keyboard('s');
			expect(focused()).toBe('Soft light');
			await user.keyboard('s');
			expect(focused()).toBe('Saturation');
			vi.advanceTimersByTime(1000);
			// Letters typed together are one search, a space among them.
			await user.keyboard('soft l');
			expect(focused()).toBe('Soft light');
			expect(screen.getByRole('listbox')).toBeDefined();
			vi.advanceTimersByTime(1000);
			await user.keyboard('m');
			expect(focused()).toBe('Multiply');
			// A space, with no search under way, chooses.
			vi.advanceTimersByTime(1000);
			await user.keyboard(' ');
			expect(screen.queryByRole('listbox')).toBeNull();
			expect(trigger.textContent).toBe('Multiply');
		} finally {
			vi.useRealTimers();
		}
	});

	it('keeps a key pressed in its list from what holds it', async () => {
		const user = userEvent.setup();
		const { trigger } = show();
		await user.click(trigger);
		const keys = vi.fn();
		window.addEventListener('keydown', keys);
		await user.keyboard('n{Delete}{ArrowDown}{Escape}');
		window.removeEventListener('keydown', keys);
		expect(keys).not.toHaveBeenCalled();
	});

	it('hides the label from the eye, not from a screen reader, when asked', () => {
		render(
			<Select label="Format" value="normal" options={OPTIONS} onChange={vi.fn()} hideLabel />
		);
		expect(screen.getByRole('combobox', { name: 'Format' })).toBeDefined();
		expect(screen.getByText('Format').className).toBe('visually-hidden');
	});

	it('is a button along a bar, its options not', async () => {
		const user = userEvent.setup();
		render(
			<ToolBar orientation="horizontal" label="Options">
				<button type="button">Before</button>
				<Select label="Mode" value="normal" options={OPTIONS} onChange={vi.fn()} />
			</ToolBar>
		);
		const trigger = screen.getByRole('combobox', { name: 'Mode' });
		screen.getByRole('button', { name: 'Before' }).focus();
		await user.keyboard('{ArrowRight}');
		expect(document.activeElement).toBe(trigger);
		await user.keyboard('{ArrowDown}');
		expect(focused()).toBe('Normal');
		screen.getAllByRole('option').forEach((option) => expect(option.tabIndex).toBe(-1));
		await user.keyboard('{ArrowDown}');
		expect(focused()).toBe('Multiply');
	});
});

/** A drawer the test opens, holding what it is given, as the frame's dialogs are. */
const InDialog = ({ children }: Readonly<{ children: ReactNode }>) => {
	const [open, setOpen] = useState(true);
	return (
		<PanelHost placement="drawer" open={open} onClose={() => setOpen(false)} label="Export">
			{children}
		</PanelHost>
	);
};

describe('Select in a dialog', () => {
	it('closes its list alone on Escape, the dialog staying open', async () => {
		const user = userEvent.setup();
		render(
			<InDialog>
				<Kept />
			</InDialog>
		);
		const trigger = screen.getByRole('combobox', { name: 'Blend mode' });
		await user.click(trigger);
		expect(screen.getByRole('listbox')).toBeDefined();
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(screen.getByRole('dialog', { name: 'Export' })).toBeDefined();
		expect(document.activeElement).toBe(trigger);

		// Closed, Escape is the dialog's again.
		fireEvent.keyDown(trigger, { key: 'Escape' });
		expect(screen.queryByRole('dialog', { name: 'Export' })).toBeNull();
	});
});

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Question, QuestionActions } from '../../src/components/account/Question.js';
import { PanelHost } from '../../src/components/ui/PanelHost.js';
import { Select } from '../../src/components/ui/Select.js';

/**
 * A question asked in place (`components/account/Question.tsx`): Escape is
 * its Cancel, unless something inside it took the key first.
 */

const FORMATS = [
	{ value: 'png', label: 'PNG' },
	{ value: 'jpeg', label: 'JPEG' },
] as const;

type Format = (typeof FORMATS)[number]['value'];

/** A question holding a select, open until it is put away, as its callers keep it. */
const Asked = ({ busy = false }: Readonly<{ busy?: boolean }>) => {
	const [open, setOpen] = useState(true);
	const [format, setFormat] = useState<Format>('png');
	if (!open) return <p>Put away</p>;
	return (
		<Question label="Export" role="alertdialog" busy={busy} onClose={() => setOpen(false)}>
			<Select label="Format" value={format} options={FORMATS} onChange={setFormat} />
			<QuestionActions primary={<button type="button">Export</button>} />
		</Question>
	);
};

describe('Question', () => {
	it('closes a select’s open list alone on the first Escape, and itself on the second', async () => {
		const user = userEvent.setup();
		render(<Asked />);
		const format = screen.getByRole('combobox', { name: 'Format' });
		await user.click(format);
		expect(screen.getByRole('listbox', { name: 'Format' })).toBeDefined();

		await user.keyboard('{Escape}');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(screen.getByRole('alertdialog', { name: 'Export' })).toBeDefined();
		expect(document.activeElement).toBe(format);

		await user.keyboard('{Escape}');
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(screen.getByText('Put away')).toBeDefined();
	});

	it('leaves an Escape a field inside has taken to the field', () => {
		const onClose = vi.fn();
		render(
			<Question label="Rename" onClose={onClose}>
				<input
					type="text"
					aria-label="Name"
					onKeyDown={(event) => {
						if (event.key === 'Escape') event.preventDefault();
					}}
				/>
			</Question>
		);
		fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name' }), { key: 'Escape' });
		expect(onClose).not.toHaveBeenCalled();
	});

	it('takes Escape without closing while busy', () => {
		render(<Asked busy />);
		const answer = screen.getByRole('button', { name: 'Export' });
		expect(fireEvent.keyDown(answer, { key: 'Escape' })).toBe(false);
		expect(screen.getByRole('alertdialog', { name: 'Export' })).toBeDefined();
	});

	it('keeps its Escape from the drawer it is in, and hears none from outside it', () => {
		const onDrawerClose = vi.fn();
		const onClose = vi.fn();
		render(
			<>
				<button type="button">Outside</button>
				<PanelHost placement="drawer" open onClose={onDrawerClose} label="Account">
					<Question label="Disconnect" onClose={onClose}>
						<QuestionActions primary={<button type="button">Disconnect</button>} />
					</Question>
				</PanelHost>
			</>
		);
		fireEvent.keyDown(screen.getByRole('button', { name: 'Disconnect' }), { key: 'Escape' });
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onDrawerClose).not.toHaveBeenCalled();

		fireEvent.keyDown(screen.getByRole('button', { name: 'Outside' }), { key: 'Escape' });
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});

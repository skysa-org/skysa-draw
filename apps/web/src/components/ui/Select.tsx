import { type KeyboardEvent, useId } from 'react';

import { ICONS } from './icons.js';
import { type MenuItem, MenuList } from './MenuList.js';
import { useDropMenu } from './useDropMenu.js';

const ChevronIcon = ICONS.chevronDown;

/**
 * One of a few named choices (docs/ARCHITECTURE.md §7, "The interface"): a
 * blend mode, an export format. Its list is a drop menu's, drawn, keyed and
 * placed as the menus under a button and at a point are (`MenuList`,
 * `useDropMenu`), so that every list the app drops looks and answers alike
 * (docs/decisions/0004-the-interface.md, "One look for every drop menu").
 *
 * After the WAI-ARIA select-only combobox pattern
 * (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/):
 * the button, in a hit area `--target` tall, is a `combobox` named by the
 * label and showing the choice in force. Enter, Space, a click, ArrowDown,
 * ArrowUp and Alt+ArrowDown open the list with the focus on that choice, in
 * view; in it the arrows, Home, End and letters typed move, Enter, Space, a
 * click and Alt+ArrowUp choose and close, Tab chooses, closes and moves on,
 * and Escape or a press elsewhere close with nothing changed, Escape giving
 * the focus back and keeping the key from what holds the select, a dialog's
 * Escape among it. The list is at least as wide as the button. What is given
 * back is the caller's own value, and only when it changed.
 */
export const Select = <T extends string>({
	label,
	value,
	options,
	onChange,
	hideLabel,
}: {
	label: string;
	value: T;
	options: readonly { value: T; label: string }[];
	onChange: (value: T) => void;
	hideLabel?: boolean;
}) => {
	const { open, setOpen, fitted, place, root, button, list, onClose } = useDropMenu({
		matchWidth: true,
	});
	const id = useId();
	const labelId = `${id}-label`;
	const listId = `${id}-list`;
	const shown = options.find((option) => option.value === value)?.label ?? '';
	const items: readonly MenuItem[] = options.map((option) => ({
		id: option.value,
		label: option.label,
		checked: option.value === value,
		onSelect: () => {
			if (option.value !== value) onChange(option.value);
		},
	}));

	// The arrows up and down open the list, on the choice in force; along a
	// bar, the arrows across, Home and End are the bar's, as they are a
	// menu's button's.
	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		event.preventDefault();
		setOpen('selected');
	};

	return (
		<div className="select">
			<span id={labelId} className={hideLabel === true ? 'visually-hidden' : 'field-label'}>
				{label}
			</span>
			<div ref={root} className="menu">
				<button
					ref={button}
					type="button"
					role="combobox"
					className="select-button"
					aria-labelledby={labelId}
					aria-haspopup="listbox"
					aria-expanded={open !== 'closed'}
					aria-controls={open === 'closed' ? undefined : listId}
					onClick={() => setOpen(open === 'closed' ? 'selected' : 'closed')}
					onKeyDown={onKeyDown}
				>
					<span className="select-value">{shown}</span>
					<span className="select-chevron" aria-hidden="true">
						<ChevronIcon size={16} />
					</span>
				</button>
				{open !== 'closed' && (
					<MenuList
						ref={list}
						id={listId}
						label={label}
						items={items}
						kind="listbox"
						style={place}
						className={`select-list menu-${fitted}`}
						onClose={onClose}
					/>
				)}
			</div>
		</div>
	);
};

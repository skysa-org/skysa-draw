import { type KeyboardEvent, type ReactNode, useId } from 'react';

import { IconButton } from './IconButton.js';
import { type MenuItem, MenuList } from './MenuList.js';
import { type Align, useDropMenu } from './useDropMenu.js';

export type { MenuItem } from './MenuList.js';

/**
 * A menu under an icon button (docs/ARCHITECTURE.md §7, "The interface"): the
 * top bar's More, a layer's own. After the WAI-ARIA menu button pattern
 * (https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/): the arrows move
 * among the items and wrap, Home and End go to the ends, Enter and Space
 * choose, Escape closes and gives the focus back, so does choosing, and a
 * press anywhere else closes it where it is. `align` says which side of the
 * button the menu lines up with; without it the menu finds the side that
 * keeps it in the window. Open, it is in the top layer (`raise`), so a panel
 * that clips what overflows it, as the dock does, does not cut it off. The
 * list itself, its items and its keys, is `MenuList`, which `ContextMenu`
 * shares, and so is an item's submenu, which is inside the menu for the press
 * that closes it; where it sits and what closes it are `useDropMenu`'s, which
 * `Select` shares.
 */
export const Menu = ({
	label,
	icon,
	items,
	align,
}: {
	label: string;
	icon: ReactNode;
	items: readonly MenuItem[];
	align?: Align;
}) => {
	const { open, setOpen, fitted, place, root, button, list, onClose } = useDropMenu({ align });
	const id = useId();

	const onButtonKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (event.key === 'Escape' && open !== 'closed') {
			event.preventDefault();
			event.stopPropagation();
			setOpen('closed');
		}
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			setOpen('first');
		}
		if (event.key === 'ArrowUp') {
			event.preventDefault();
			setOpen('last');
		}
	};

	return (
		<div ref={root} className="menu">
			<IconButton
				ref={button}
				icon={icon}
				label={label}
				haspopup="menu"
				expanded={open !== 'closed'}
				controls={open === 'closed' ? undefined : id}
				onClick={() => setOpen(open === 'closed' ? 'first' : 'closed')}
				onKeyDown={onButtonKeyDown}
			/>
			{open !== 'closed' && (
				<MenuList
					ref={list}
					id={id}
					label={label}
					items={items}
					style={place}
					className={`menu-${align ?? fitted}`}
					onClose={onClose}
				/>
			)}
		</div>
	);
};

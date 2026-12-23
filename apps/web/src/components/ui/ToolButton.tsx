import { setTimer } from '@skysa/client';
import { type PointerEvent, type ReactNode, useCallback, useRef } from 'react';

import { t } from '../../i18n/t.js';
import type { Cancel } from '../../lib/timers.js';
import { classes } from './classes.js';

const LONG_PRESS_MS = 500;

/**
 * A tool in the tool bar (docs/ARCHITECTURE.md §7, "The interface"): pressed
 * when it is the active tool, with the tool's key in its tooltip and, when a
 * `badge` is given, a corner mark such as the current color.
 *
 * With `onMenu`, the button has more under it, as a collapsed tool group has
 * its other tools, and says so (`aria-haspopup`, and a mark in its corner,
 * as Photoshop's tools with more under them have). A long press — the
 * pointer held `LONG_PRESS_MS` without leaving — asks for it, which a phone
 * has no other way to; the click the browser sends as the pointer comes up
 * is then swallowed. So does a right-click, and the keyboard's menu key, which
 * the browser sends as one. A key is never a long press. Pointer Events only,
 * as everything here (docs/decisions/0004-the-interface.md): the one handler
 * sees a finger, a pen and a mouse alike.
 */
export const ToolButton = ({
	icon,
	label,
	shortcut,
	pressed,
	disabled,
	unavailable,
	describedBy,
	onClick,
	onMenu,
	badge,
}: {
	icon: ReactNode;
	label: string;
	shortcut?: string;
	pressed?: boolean;
	disabled?: boolean;
	unavailable?: boolean;
	describedBy?: string;
	onClick: () => void;
	onMenu?: (button: HTMLButtonElement) => void;
	badge?: ReactNode;
}) => {
	const timer = useRef<Cancel | undefined>(undefined);
	const longPressed = useRef(false);

	const cancel = () => {
		if (timer.current === undefined) return;
		timer.current();
		timer.current = undefined;
	};

	const ref = useCallback(
		() => () => {
			timer.current?.();
			timer.current = undefined;
		},
		[]
	);

	const start = (event: PointerEvent<HTMLButtonElement>) => {
		longPressed.current = false;
		if (onMenu === undefined || event.button !== 0) return;
		const button = event.currentTarget;
		cancel();
		timer.current = setTimer(() => {
			timer.current = undefined;
			longPressed.current = true;
			onMenu(button);
		}, LONG_PRESS_MS);
	};

	const click = () => {
		if (longPressed.current) {
			longPressed.current = false;
			return;
		}
		onClick();
	};

	return (
		<button
			ref={ref}
			type="button"
			className={classes('icon-button tool-button', unavailable === true && 'is-unavailable')}
			aria-pressed={pressed}
			aria-haspopup={onMenu === undefined ? undefined : 'menu'}
			aria-label={label}
			aria-describedby={describedBy}
			title={shortcut === undefined ? label : t('ui.labelWithShortcut', { label, shortcut })}
			disabled={disabled}
			onClick={click}
			onKeyDown={() => {
				longPressed.current = false;
			}}
			onPointerDown={start}
			onPointerUp={cancel}
			onPointerLeave={cancel}
			onPointerCancel={cancel}
			onContextMenu={
				onMenu === undefined
					? undefined
					: (event) => {
							event.preventDefault();
							if (longPressed.current || timer.current !== undefined) return;
							onMenu(event.currentTarget);
						}
			}
		>
			<span className="tool-button-icon">{icon}</span>
			{badge !== undefined && <span className="tool-button-badge">{badge}</span>}
		</button>
	);
};

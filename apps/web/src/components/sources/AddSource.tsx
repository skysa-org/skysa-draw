import { type ComponentProps, type ReactNode, type RefObject, useRef } from 'react';

import { t } from '../../i18n/t.js';
import { useEscape } from '../ui/useEscape.js';
import { usePressAway } from '../ui/usePressAway.js';
import { ConnectChoice } from './connect/ConnectChoice.js';
import { useAdding } from './useAdding.js';
import type { useSourceChoices } from './useSourceChoices.js';

interface AddButton {
	readonly adding: boolean;
	readonly toggle: () => void;
	readonly first: boolean;
	readonly offering: boolean;
	readonly label: string;
}

const Popover = ({
	children,
	label,
	frame,
	onClose,
}: Readonly<{
	children: ReactNode;
	label: string;
	frame: RefObject<HTMLElement | null>;
	onClose: () => void;
}>) => {
	useEscape(
		'body',
		() => {
			onClose();
			frame.current?.querySelector<HTMLElement>('button')?.focus();
		},
		{ inside: frame }
	);
	usePressAway([frame], onClose, true, { capture: true });

	return (
		<div className="source-add-menu" role="group" aria-label={label}>
			{children}
		</div>
	);
};

/**
 * The way to connect another account: the `+` and the popover it opens, with
 * the operator's gate and a button per provider (`ConnectChoice`).
 *
 * The place it is in draws its own control (`button`): with words while
 * nothing is connected, and an icon once something is, there even with
 * nothing to offer, disabled, so the header keeps its shape. The control's
 * shape is not the popover's business; whether it is open is.
 */
export const AddSource = ({
	choices: { offerable, gate, live, connectLabel, first },
	enterCode,
	button,
	...connect
}: Omit<ComponentProps<typeof ConnectChoice>, 'gate' | 'live' | 'openAt' | 'offerable'> &
	Readonly<{
		choices: Pick<
			ReturnType<typeof useSourceChoices>,
			'offerable' | 'gate' | 'live' | 'connectLabel' | 'first'
		>;
		enterCode: number | undefined;
		button: (control: AddButton) => ReactNode;
	}>) => {
	const offering = offerable.length > 0;
	const { adding, openAt, toggle, stopAdding } = useAdding(enterCode, offering);
	const frame = useRef<HTMLDivElement>(null);
	return (
		<div className="source-add" ref={frame}>
			{button({ adding, toggle, first, offering, label: connectLabel })}
			{adding && (
				<Popover label={t('sources.providers')} frame={frame} onClose={stopAdding}>
					<p className="source-add-heading">
						{first ? t('sources.chooseProvider') : connectLabel}
					</p>
					<ConnectChoice
						gate={gate}
						live={live}
						openAt={openAt}
						offerable={offerable}
						{...connect}
					/>
				</Popover>
			)}
		</div>
	);
};

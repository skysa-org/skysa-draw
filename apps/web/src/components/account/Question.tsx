import {
	createContext,
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
	useContext,
	useRef,
} from 'react';

import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { t } from '../../i18n/t.js';
import { Panel } from '../ui/Panel.js';
import { PanelHost } from '../ui/PanelHost.js';
import { useFloatingPlacement } from '../ui/placement.js';
import { takeEscape } from '../ui/useEscape.js';
import { useFocusReturn } from '../ui/useFocusReturn.js';

interface Closing {
	readonly onClose: () => void;
	readonly busy: boolean;
}

const ClosingContext = createContext<Closing | undefined>(undefined);

const firstOf = (element: Element): HTMLElement | null =>
	element.querySelector<HTMLElement>(
		'input:not(:disabled):not([type="hidden"]), [data-answer] button:not(:disabled)'
	) ?? element.querySelector<HTMLElement>('button:not(:disabled), a[href]');

const typingElsewhere = (element: Element): boolean => {
	const active = document.activeElement;
	return (
		active instanceof HTMLElement &&
		!element.contains(active) &&
		(active.matches('input, textarea, select') || active.isContentEditable)
	);
};

/**
 * A question asked in place. Each step of a question that has more than one is
 * drawn as a `Question` of its own, keyed by the step, so the next step's
 * answer takes the focus as the first one's did. Put away, it gives the focus
 * back to what had it as it opened, where the focus went with it: a menu's
 * `⋯`, the button that asked.
 *
 * `alertdialog` for a question that has to be answered before anything goes
 * on, as the editor's own delete question is (`TopBar`).
 */
export const Question = ({
	label,
	role = 'group',
	onClose,
	busy = false,
	returnFocus,
	className,
	children,
}: Readonly<{
	label: string;
	role?: 'group' | 'alertdialog';
	onClose: () => void;
	busy?: boolean;
	returnFocus?: RefObject<HTMLElement | null>;
	className?: string;
	children: ReactNode;
}>) => {
	const ref = useRef<HTMLDivElement>(null);

	useFocusReturn({
		from: () => {
			const active = document.activeElement;
			return (
				returnFocus?.current ??
				(active instanceof HTMLElement && active !== document.body ? active : null)
			);
		},
		onlyIfLost: true,
	});
	useFocusOnMount(ref, {
		pick: (element) => (typingElsewhere(element) ? null : firstOf(element)),
	});

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		takeEscape(event, () => {
			if (!busy) onClose();
		});
	};

	return (
		<div
			ref={ref}
			role={role}
			aria-label={label}
			className={className === undefined ? 'question' : `question ${className}`}
			onKeyDown={onKeyDown}
		>
			<ClosingContext.Provider value={{ onClose, busy }}>{children}</ClosingContext.Provider>
		</div>
	);
};

/**
 * A question's buttons: one row at its end — Cancel and whatever else can be
 * done first, the answer last, where the focus starts. With nothing to put in
 * it, no row.
 */
export const QuestionActions = ({
	primary,
	children,
}: Readonly<{ primary?: ReactNode; children?: ReactNode }>) => {
	const closing = useContext(ClosingContext);
	return (
		<div className="question-actions">
			{closing !== undefined && (
				<button type="button" disabled={closing.busy} onClick={closing.onClose}>
					{t('common.cancel')}
				</button>
			)}
			{children}
			{primary !== undefined && (
				<span className="question-answer" data-answer="">
					{primary}
				</span>
			)}
		</div>
	);
};

/**
 * Something said at length, over the library: a titled panel in the sheet or
 * drawer the frame places, put away by its ✕, by Escape, or by a press beside
 * it, the focus going back to what opened it (`PanelHost`). `actions` are what
 * can be done about what it says, in a row at its end.
 */
export const InfoSheet = ({
	title,
	onClose,
	actions,
	children,
}: Readonly<{
	title: string;
	onClose: () => void;
	actions?: ReactNode;
	children: ReactNode;
}>) => {
	const placement = useFloatingPlacement();
	return (
		<PanelHost placement={placement} open modal onClose={onClose} label={title} side="end">
			<Panel title={title} onClose={onClose} className="info-sheet">
				{children}
				{actions !== undefined && <div className="question-actions">{actions}</div>}
			</Panel>
		</PanelHost>
	);
};

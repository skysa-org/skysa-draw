import { type ApiClient, heldConnectCode, heldConnectCodeShown } from '@skysa/client';
import type { ConnectGate, ProviderKind } from '@skysa/protocol';
import { useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { useFocusOnMount } from '../../../hooks/useFocusOnMount.js';
import { t } from '../../../i18n/t.js';
import { PROVIDER_LABELS } from '../../../sync/account.js';
import { ProviderIcon } from '../ProviderIcon.js';
import { ConnectButton } from './ConnectButton.js';
import {
	askAbout,
	ConnectCodeForm,
	ConnectCodeLine,
	openStep,
	useHeldCode,
} from './ConnectCode.js';

interface ConnectButtonsProps {
	readonly client: Pick<ApiClient, 'config' | 'startConnect' | 'checkConnectCode'>;
	readonly offerable: readonly ProviderKind[];
	readonly returnTo: string;
	readonly navigate: ((url: string) => void) | undefined;
	readonly className?: string;
}

const ConnectButtons = ({
	client,
	offerable,
	returnTo,
	navigate,
	className = 'source-add-item',
}: ConnectButtonsProps) =>
	offerable.map((provider) => (
		<ConnectButton
			key={provider}
			client={client}
			provider={provider}
			returnTo={returnTo}
			className={className}
			{...(navigate === undefined ? {} : { navigate })}
		>
			<ProviderIcon kind={provider} />
			{PROVIDER_LABELS[provider]}
		</ConnectButton>
	));

const GateLink = ({ action }: Readonly<{ action: ConnectGate['action'] }>) => (
	<a href={action.url} rel="noreferrer">
		{action.label}
	</a>
);

/**
 * The connect buttons, or what the operator of this instance says in front of
 * them (`ConnectGate` in `@skysa/draw-core`, served from `/api/config`): "sync here
 * is part of the paid plan", and where to go about it. Without a gate this is
 * the buttons and nothing else.
 *
 * With one, a device that already has an account syncing here sees the
 * buttons anyway, with the gate as a line above them: its account was let in
 * at least once, and a notice standing between it and a second account would
 * be a wall in front of someone already inside. A device with none sees the
 * gate instead, and one more control that shows the buttons after all —
 * someone the policy allows has to have a way in, and showing them grants
 * nothing, since the server decides at the callback either way
 * (docs/ARCHITECTURE.md §6).
 *
 * Rendered inside the group each caller already names — the `+` menu's — so the gate is read out as part
 * of connecting, as the buttons are.
 *
 * A gate that asks for a code is two steps, one open at a time: the gate with
 * its code field, then the buttons. A code the policy accepts is held for as
 * long as it said (`holdConnectCode`, the kit's client's), and while it is, the gate is folded
 * to a line naming it, or saying it was accepted where the policy gave
 * something to hold in its place (`ConnectCodeLine`), from which it opens again
 * and the buttons close. When the hold ends, here or while the app was closed, the gate
 * asks again. Where the operator made the code `required`, that is the only
 * way to the buttons, for every device. Where not, "Already have access?"
 * shows them without one, and a device with an account syncing here starts on
 * them, since it is there already.
 */
export const ConnectChoice = ({
	gate,
	live,
	openAt,
	...buttons
}: ConnectButtonsProps &
	Readonly<{
		gate: ConnectGate | undefined;
		live: boolean;
		openAt: number | undefined;
	}>) => {
	const [picked, setPicked] = useState<'gate' | 'buttons'>();
	const [code, setCode] = useState(() =>
		heldConnectCodeShown() ? (heldConnectCode() ?? '') : ''
	);
	const [checking, setChecking] = useState(false);
	const [problem, setProblem] = useState<string>();
	const choices = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLInputElement>(null);
	const move = (on: 'buttons' | 'field', change: () => void) => {
		flushSync(change);
		if (on === 'buttons') choices.current?.querySelector('button')?.focus();
		if (on === 'field') field.current?.focus();
	};

	const [openedAt, setOpenedAt] = useState<number>();
	if (openAt !== undefined && openAt !== openedAt) {
		setOpenedAt(openAt);
		setPicked('gate');
	}
	useFocusOnMount(field, { enabled: openedAt !== undefined, on: openedAt });

	const held = useHeldCode(
		useCallback((lapsed: string) => {
			setCode((typed) => (typed.trim() === lapsed ? '' : typed));
		}, [])
	);

	if (gate === undefined) return <ConnectButtons {...buttons} />;

	const asked = gate.connectCode;
	const open = openStep(asked, picked, held !== undefined, live);

	const use = async () => {
		setChecking(true);
		setProblem(undefined);
		const said = await askAbout(buttons.client, code);
		move(said === undefined ? 'buttons' : 'field', () => {
			setChecking(false);
			setProblem(said);
			if (said === undefined) setPicked('buttons');
		});
	};

	if (open === 'gate') {
		return (
			<div className="connect-gate">
				<p>{gate.message}</p>
				<p>
					<GateLink action={gate.action} />
				</p>
				{asked !== undefined && (
					<ConnectCodeForm
						label={asked.label}
						code={code}
						field={field}
						checking={checking}
						problem={problem}
						onChange={(typed) => {
							setCode(typed);
							setProblem(undefined);
						}}
						onUse={() => {
							void use();
						}}
					/>
				)}
				{asked?.required !== true && (
					<button
						type="button"
						className="link-button"
						onClick={() => {
							move('buttons', () => {
								setPicked('buttons');
							});
						}}
					>
						{t('sources.haveAccess')}
					</button>
				)}
			</div>
		);
	}
	return (
		<>
			{asked === undefined ? (
				<p className="connect-gate-line">
					{gate.message} <GateLink action={gate.action} />
				</p>
			) : (
				<ConnectCodeLine
					label={asked.label}
					held={held}
					onOpen={() => {
						move('field', () => {
							setPicked('gate');
						});
					}}
				/>
			)}
			<div ref={choices} className="connect-choices">
				<ConnectButtons {...buttons} />
			</div>
		</>
	);
};

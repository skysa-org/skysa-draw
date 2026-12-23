import {
	answer,
	api,
	connectCodeAskedAt,
	dropConnectCode,
	heldConnectCode,
	heldConnectCodeShown,
	holdAcceptedCode,
	useInstanceConfig,
} from '@skysa/client';
import type { ConnectGate, EntitlementCode } from '@skysa/protocol';
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { ConnectNoticeShown } from '../../components/shell/ConnectNotice.js';
import { t } from '../../i18n/t.js';

export const CONNECT_OUTCOMES = [
	'ok',
	'denied',
	'failed',
	'partial',
	'refused',
	'expired',
] as const;

type ConnectOutcome = (typeof CONNECT_OUTCOMES)[number];

const refusedText = (code: EntitlementCode | undefined): string => {
	switch (code) {
		case 'not_allowed':
			return t('connect.outcome.refused.notAllowed');
		case 'lapsed':
			return t('connect.outcome.refused.lapsed');
		case 'limit_reached':
			return t('connect.outcome.refused.limitReached');
		case undefined:
			return t('connect.outcome.refused.cannotSync');
	}
};

const connectMessage = (
	outcome: ConnectOutcome,
	code: EntitlementCode | undefined,
	gate: ConnectGate | undefined,
	codeRefused: boolean
): ConnectNoticeShown => {
	switch (outcome) {
		case 'ok':
			return { message: t('connect.outcome.ok'), tone: 'success' };
		case 'denied':
			return { message: t('connect.outcome.denied'), tone: 'warning' };
		case 'failed':
			return { message: t('connect.outcome.failed'), tone: 'error' };
		case 'partial':
			return { message: t('connect.outcome.partial'), tone: 'warning' };
		case 'refused':
			return {
				message: codeRefused ? t('connect.outcome.refused.code') : refusedText(code),
				tone: 'error',
				...(gate === undefined ? {} : { action: gate.action }),
			};
		case 'expired':
			return { message: t('connect.outcome.expired'), tone: 'warning' };
	}
};

const codeWasRefused = (
	connect: ConnectOutcome | undefined,
	code: EntitlementCode | undefined
): boolean =>
	connect === 'refused' &&
	(code === undefined || code === 'not_allowed') &&
	heldConnectCode() !== undefined &&
	heldConnectCodeShown();

const ASK_AGAIN_MS = 60 * 60_000;

/**
 * What the operator's policy gave to hold in place of the gate's code,
 * asked about again once as the app loads, where the instance's gate asks for
 * a code: at most once an hour since the policy last answered, and at once
 * after a refused connect.
 *
 * A typed code is not asked about again: it is good for as long as the policy
 * said when it took it, minutes as a rule. Each asking costs one of the
 * guesses the instance allows an address, which the people behind one
 * carrier's or one office's address share, and someone typing a fresh code
 * must not find them spent by the others opening the app.
 *
 * One the policy no longer takes is let go of here, and the gate asks for a
 * code again before any consent screen rather than after one. Not asked, or
 * not answered, it is kept: the callback still decides. An answer about a
 * value no longer held, because a new code was typed meanwhile, changes
 * nothing.
 */
export const useCodeAskedAgain = (connect: ConnectOutcome | undefined) => {
	const config = useInstanceConfig(api);
	const asksForCode = answer(config)?.connectGate?.connectCode !== undefined;
	const asked = useRef(false);
	const [refused] = useState(connect === 'refused');
	useEffect(() => {
		if (!asksForCode || asked.current) return;
		asked.current = true;
		const held = heldConnectCode();
		if (held === undefined || heldConnectCodeShown()) return;
		if (!refused && Date.now() - (connectCodeAskedAt() ?? 0) < ASK_AGAIN_MS) return;
		void api.checkConnectCode(held).then(
			(result) => {
				if (!result.ok || heldConnectCode() !== held) return;
				if (result.value.accepted) holdAcceptedCode(held, result.value);
				else dropConnectCode();
			},
			() => undefined
		);
	}, [asksForCode, refused]);
};

/**
 * The notice for how a connect went, read once as the app opens on the way
 * back from the provider and taken out of the URL straight away: left there,
 * a reload or a bookmark would say "connected" again about a connection that
 * may since have gone.
 *
 * A refusal waits for the instance's config, answered or not: its link is
 * part of the message, and an alert that grows a link a moment after it
 * appears is an alert a screen reader reads twice. Never for long — the
 * server has only just sent the browser here.
 */
export const useConnectNotice = (
	connect: ConnectOutcome | undefined,
	code: EntitlementCode | undefined
) => {
	const navigate = useNavigate({ from: '/' });
	const [outcome, setOutcome] = useState(connect);
	const [refusedAs] = useState(code);
	const [codeRefused] = useState(() => codeWasRefused(connect, code));
	useEffect(() => {
		if (codeRefused) dropConnectCode();
	}, [codeRefused]);
	const config = useInstanceConfig(api);
	const gate = answer(config)?.connectGate;
	useEffect(() => {
		if (connect === undefined && code === undefined) return;
		void navigate({
			search: ({ connect: _outcome, code: _code, ...rest }) => rest,
			hash: true,
			state: true,
			replace: true,
		});
	}, [connect, code, navigate]);

	const dismissConnect = useCallback(() => {
		setOutcome(undefined);
	}, []);
	const waiting = outcome === 'refused' && config.kind === 'asking';
	const connectNotice =
		outcome === undefined || waiting
			? undefined
			: connectMessage(outcome, refusedAs, gate, codeRefused);
	return { connectNotice, dismissConnect };
};

/**
 * The code field asked for by the app's URL (`?enter=code`), which is where
 * the operator's page sends the user back to with a code to type: counted, so
 * each ask opens the `+` at the field once (`useAdding`), and taken out of
 * the URL at once, so a reload does not open it again.
 */
export const useEnterCode = (enter: 'code' | undefined): number => {
	const navigate = useNavigate({ from: '/' });
	const [asked, setAsked] = useState(0);
	const [seen, setSeen] = useState<'code' | undefined>(undefined);
	if (enter !== seen) {
		setSeen(enter);
		if (enter !== undefined) setAsked(asked + 1);
	}
	useEffect(() => {
		if (enter === undefined) return;
		void navigate({
			search: ({ enter: _enter, ...rest }) => rest,
			hash: true,
			state: true,
			replace: true,
		});
	}, [enter, navigate]);
	return asked;
};

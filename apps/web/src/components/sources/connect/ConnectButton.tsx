import { type ApiClient, beginConnect, heldConnectCode } from '@skysa/client';
import type { ProviderKind } from '@skysa/protocol';
import { type ReactNode, useRef, useState } from 'react';

import { failedAt, saying } from '../../../errors/reached.js';
import { t } from '../../../i18n/t.js';
import { pileContents } from '../../../store/connection.js';
import { useDb } from '../../../store/database.js';
import { PROVIDER_LABELS } from '../../../sync/account.js';
import { Question, QuestionActions } from '../../account/Question.js';

interface ConnectButtonProps {
	readonly client: Pick<ApiClient, 'startConnect'>;
	readonly provider: ProviderKind;
	readonly returnTo: string;
	readonly children: ReactNode;
	readonly className?: string;
	readonly navigate?: (url: string) => void;
}

type Pile = Awaited<ReturnType<typeof pileContents>>;

/** "Your 2 folders and 5 drawings …", leaving out a count of nothing. */
export const pileMoveMessage = ({ folders, drawings }: Pile, provider: string): string => {
	if (drawings === 0) return t('connect.move.folders', { count: folders, provider });
	if (folders === 0) return t('connect.move.drawings', { count: drawings, provider });
	return t('connect.move.both', {
		count: drawings,
		provider,
		folders: t('connect.move.folderCount', { count: folders }),
	});
};

const MESSAGES: Partial<Record<string, () => string>> = {
	forbidden_origin: () => t('connect.refused.forbiddenOrigin'),
	not_found: () => t('connect.refused.notFound'),
};

/**
 * Start connecting a storage account: asked first where the device holds
 * drawings of its own, which connecting moves into the account; then the
 * credential written down and awaited, the hash posted, and only once that is
 * answered the browser sent to the provider.
 */
export const ConnectButton = ({
	client,
	provider,
	returnTo,
	children,
	className,
	navigate = (url) => {
		globalThis.location.assign(url);
	},
}: ConnectButtonProps) => {
	const db = useDb();
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const [asking, setAsking] = useState<Pile | null>(null);

	const startButton = useRef<HTMLButtonElement>(null);

	const begin = (confirmed: boolean) => {
		setBusy(true);
		setFailed(null);
		setAsking(null);
		void (async () => {
			try {
				const pile = confirmed
					? undefined
					: await failedAt('device', () => pileContents(db));
				if (pile !== undefined && pile.folders + pile.drawings > 0) {
					setAsking(pile);
					setBusy(false);
					return;
				}
				const { credentialHash } = await failedAt('device', () =>
					beginConnect(db, provider)
				);
				const connectCode = heldConnectCode();
				const result = await failedAt('server', () =>
					connectCode === undefined
						? client.startConnect(provider, credentialHash, returnTo)
						: client.startConnect(provider, credentialHash, returnTo, connectCode)
				);
				if (!result.ok) {
					setFailed(MESSAGES[result.refusal]?.() ?? t('connect.refused.declined'));
					setBusy(false);
					return;
				}
				navigate(result.value);
			} catch (error) {
				setFailed(
					saying(error, {
						answered: t('connect.failed.answered'),
						unreachable: t('connect.failed.unreachable'),
						device: t('connect.failed.device'),
						unknown: t('connect.failed.unknown'),
					})
				);
				setBusy(false);
			}
		})();
	};

	return (
		<>
			<button
				ref={startButton}
				type="button"
				className={className}
				onClick={() => {
					begin(false);
				}}
				disabled={busy}
			>
				{children}
			</button>
			{asking !== null && (
				<Question
					role="alertdialog"
					className="connect-move"
					label={t('connect.move.title', { provider: PROVIDER_LABELS[provider] })}
					returnFocus={startButton}
					onClose={() => {
						setAsking(null);
					}}
				>
					<p className="question-title">
						{t('connect.move.title', { provider: PROVIDER_LABELS[provider] })}
					</p>
					<p>{pileMoveMessage(asking, PROVIDER_LABELS[provider])}</p>
					<QuestionActions
						primary={
							<button
								type="button"
								className="primary"
								onClick={() => {
									begin(true);
								}}
							>
								{t('connect.move.confirm')}
							</button>
						}
					/>
				</Question>
			)}
			{failed !== null && (
				<p className="muted" role="alert">
					{failed}
				</p>
			)}
		</>
	);
};

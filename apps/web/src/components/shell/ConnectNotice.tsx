import type { ConnectGate } from '@skysa/protocol';

import { Toast } from '../ui/Toast.js';

/** What is said on the way back from connecting storage, and how it is said. */
export interface ConnectNoticeShown {
	readonly message: string;
	/** Connected; nothing connected but nothing broken; or something went wrong. */
	readonly tone: 'success' | 'warning' | 'error';
	/** The operator's link, where a refusal has somewhere to send the user. */
	readonly action?: ConnectGate['action'];
}

/**
 * How connecting storage went, said once on the way back from the provider
 * through the unified toast stack.
 */
export const ConnectNotice = ({
	notice,
	onDismiss,
}: Readonly<{ notice: ConnectNoticeShown | undefined; onDismiss: () => void }>) =>
	notice === undefined ? null : (
		<Toast
			message={notice.message}
			tone={notice.tone}
			action={notice.action}
			onDismiss={onDismiss}
		/>
	);

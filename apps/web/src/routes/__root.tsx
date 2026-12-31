import { createRootRoute, Outlet } from '@tanstack/react-router';

import { useFileDropGuard } from '../components/clipboard/useFileDropGuard.js';
import { ErrorScreen } from '../components/shell/ErrorScreen.js';
import { StaleTabGate } from '../components/shell/StaleTabGate.js';
import { UpdatePrompt } from '../components/shell/UpdatePrompt.js';
import { makeWay, updateChannel } from '../sync/beforeUpdate.js';
import { syncScheduler } from '../sync/runtime.js';

/**
 * Before a new build takes over: syncing paused here and in every other tab,
 * so no request of the old build's is cut off half way (`sync/beforeUpdate.ts`).
 */
const beforeUpdate = (): Promise<void> => makeWay(syncScheduler, updateChannel());

const RootLayout = () => {
	useFileDropGuard();
	return (
		<div className="app">
			<StaleTabGate>
				<Outlet />
			</StaleTabGate>
			<UpdatePrompt beforeUpdate={beforeUpdate} />
		</div>
	);
};

export const Route = createRootRoute({
	component: RootLayout,
	// The last boundary there is: a route without one of its own lands here, and
	// so does anything the layout itself throws.
	errorComponent: ErrorScreen,
});

import { createRootRoute, Outlet } from '@tanstack/react-router';

import { ErrorScreen } from '../components/shell/ErrorScreen.js';
import { UpdatePrompt } from '../components/shell/UpdatePrompt.js';
import { NoticesProvider } from '../components/ui/notices.js';
import { makeWay, updateChannel } from '../sync/beforeUpdate.js';
import { syncScheduler } from '../sync/runtime.js';

/**
 * Before a new build takes over: syncing paused here and in every other tab,
 * so no request of the old build's is cut off half way (`sync/beforeUpdate.ts`).
 */
const beforeUpdate = (): Promise<void> => makeWay(syncScheduler, updateChannel());

const RootLayout = () => (
	<NoticesProvider>
		<div className="app">
			<Outlet />
			<UpdatePrompt beforeUpdate={beforeUpdate} />
		</div>
	</NoticesProvider>
);

export const Route = createRootRoute({
	component: RootLayout,
	// The last boundary there is: a route without one of its own lands here, and
	// so does anything the layout itself throws.
	errorComponent: ErrorScreen,
});

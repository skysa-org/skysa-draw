import './jitless.js';
import './styles/index.css';

import { keepAwakeWhileSyncing, makeWay, makeWayWhenAsked, updateChannel } from '@skysa/client';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { AppFoot } from './components/shell/AppFoot.js';
import { linkedPictures } from './drawing/linkedPictures.js';
import { upgradeLegacyAddress } from './routes/-home/place.js';
import { routeTree } from './routeTree.gen';
import { syncScheduler } from './sync/runtime.js';

linkedPictures.start();
upgradeLegacyAddress();

const router = createRouter({
	routeTree,
	defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
	interface Register {
		router: typeof router;
	}
}

syncScheduler.start();
keepAwakeWhileSyncing(syncScheduler);
makeWayWhenAsked(syncScheduler, updateChannel());

const beforeUpdate = (): Promise<void> => makeWay(syncScheduler, updateChannel());

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('#root is missing from index.html');

createRoot(rootElement).render(
	<StrictMode>
		<RouterProvider router={router} />
		<AppFoot beforeUpdate={beforeUpdate} />
	</StrictMode>
);

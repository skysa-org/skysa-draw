import { createRootRoute, Outlet } from '@tanstack/react-router';

import { ErrorScreen } from '../components/shell/ErrorScreen.js';

const RootLayout = () => (
	<div className="app">
		<Outlet />
	</div>
);

export const Route = createRootRoute({
	component: RootLayout,
	errorComponent: ErrorScreen,
});

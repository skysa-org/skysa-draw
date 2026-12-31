import { createRootRoute, Outlet } from '@tanstack/react-router';

import { ErrorScreen } from '../components/shell/ErrorScreen.js';
import { useFileDropGuard } from '../hooks/useFileDropGuard.js';

const RootLayout = () => {
	useFileDropGuard();
	return (
		<div className="app">
			<Outlet />
		</div>
	);
};

export const Route = createRootRoute({
	component: RootLayout,
	errorComponent: ErrorScreen,
});

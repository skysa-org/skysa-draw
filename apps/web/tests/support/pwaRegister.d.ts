declare module 'vite-plugin-pwa/dist/client/build/register.js' {
	export const registerSW: (options?: {
		immediate?: boolean;
		onNeedRefresh?: () => void;
		onNeedReload?: () => void;
	}) => (reloadPage?: boolean) => Promise<void>;
}

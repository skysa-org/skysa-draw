import type { ApiClient, SyncScheduler } from '@skysa/client';

export type Client = Pick<ApiClient, 'config' | 'withCredential' | 'startConnect'>;

export type Sync = Pick<
	SyncScheduler,
	'status' | 'subscribe' | 'syncNow' | 'resync' | 'halt' | 'pause'
>;

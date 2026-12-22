import { createStore } from '@skysa/client';

/** Edits kept in a source that is not the one showing: the drawing they are in, and where. */
export type KeptElsewhere = Readonly<{ title: string; connectionId: string }>;

const store = createStore<KeptElsewhere | undefined>(undefined);

/**
 * What was kept elsewhere last, until it is said and dismissed (`KeptNotice`).
 * Here and not the editor's, which has gone back to the library by then.
 */
export const keptElsewhere = {
	get: (): KeptElsewhere | undefined => store.get(),
	set: (next: KeptElsewhere | undefined): void => {
		store.set(next);
	},
	subscribe: (listener: () => void): (() => void) => store.subscribe(listener),
};

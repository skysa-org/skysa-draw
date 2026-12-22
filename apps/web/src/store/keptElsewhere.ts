import { createStore } from '@skysa/client';

/** Edits kept in a source that is not the one showing: the drawing they are in, and where. */
export type KeptElsewhere = Readonly<{ title: string; connectionId: string }>;

const store = createStore<readonly KeptElsewhere[]>([]);

/**
 * What was kept elsewhere, the earliest first, each until it is dismissed
 * (`KeptNotice`). Here and not the editor's, which has gone back to the library
 * by then.
 */
export const keptElsewhere = {
	get: (): readonly KeptElsewhere[] => store.get(),
	add: (kept: KeptElsewhere): void => {
		store.set([...store.get(), kept]);
	},
	dismiss: (kept: KeptElsewhere): void => {
		store.set(store.get().filter((each) => each !== kept));
	},
	clear: (): void => {
		store.set([]);
	},
	subscribe: (listener: () => void): (() => void) => store.subscribe(listener),
};

import { sleep } from '@skysa/client';
import { cell } from '@skysa/storage';

/** What the page may show as pictures until the user loads a drawing's linked ones: its own, and nothing of another host. */
export const LINKED_PICTURES_BLOCKED = "img-src 'self' data: blob:";

const LOAD_NEXT_KEY = 'draw-load-linked-pictures';

/** How long a page told to load again is waited for before it is taken to stay, as when the user cancels the leaving. */
export const RELOAD_WAIT_MS = 10_000;

type Page = Readonly<{
	document: Document;
	origin: string;
	storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
	reload: () => void;
}>;

export type LinkedPictures = Readonly<{
	/** As the page starts, before anything is shown: the block, unless this load is the one `load` asked for. */
	start: () => void;
	/** A drawing's text is about to be put in the page: the block, unless it is the one the user loaded pictures for. */
	opening: (drawing: string) => void;
	/**
	 * Load the page again with this one drawing's linked pictures let through.
	 * Answers only where the page is still here: `refused` where it could not
	 * be told to, `stayed` where it did not go or the drawing is no longer the
	 * open one, and then the next load has the block.
	 */
	load: (drawing: string) => Promise<'refused' | 'stayed'>;
	/** The notice put away until a drawing is opened again, whatever is refused meanwhile. */
	dismiss: () => void;
	subscribe: (listener: () => void) => () => void;
	/** Whether the block refused a picture of the open drawing that loading would let through, and the user has not put that away. */
	refused: () => boolean;
}>;

/**
 * The pictures a drawing links on other hosts (docs/decisions/0012-linked-content.md).
 * The browser refuses them, by a policy in the page's head that covers every
 * way a drawing can name one, and says so itself, so nothing here reads the
 * drawing or changes it. A policy cannot be lifted from a page, so loading
 * them is the page loaded again without it, for the one drawing, and the
 * policy goes in as soon as another opens.
 */
export const createLinkedPictures = (page: Page): LinkedPictures => {
	const blocked = cell(false);
	const allowed = cell<string | undefined>(undefined);
	const refused = cell(false);
	const dismissed = cell(false);
	const open = cell<string | undefined>(undefined);
	const listeners = new Set<() => void>();

	const setRefused = (next: boolean): void => {
		if (refused.current === next) return;
		refused.current = next;
		listeners.forEach((listener) => listener());
	};

	const block = (): void => {
		if (blocked.current) return;
		const policy = page.document.createElement('meta');
		policy.setAttribute('http-equiv', 'Content-Security-Policy');
		policy.setAttribute('content', LINKED_PICTURES_BLOCKED);
		page.document.head.append(policy);
		blocked.current = true;
	};

	const forgetAsked = (): void => {
		try {
			page.storage().removeItem(LOAD_NEXT_KEY);
		} catch {
			return;
		}
	};

	const loadable = (uri: string): boolean =>
		uri.startsWith('https://') || uri.startsWith(`${page.origin}/`);

	const takeAsked = (): string | undefined => {
		try {
			const asked = page.storage().getItem(LOAD_NEXT_KEY) ?? undefined;
			page.storage().removeItem(LOAD_NEXT_KEY);
			return asked;
		} catch {
			return undefined;
		}
	};

	page.document.addEventListener('securitypolicyviolation', (event) => {
		const ours =
			blocked.current && event.effectiveDirective === 'img-src' && loadable(event.blockedURI);
		if (ours && !dismissed.current) setRefused(true);
	});

	return {
		start: () => {
			allowed.current = takeAsked();
			if (allowed.current === undefined) block();
		},
		opening: (drawing) => {
			if (allowed.current !== drawing) block();
			open.current = drawing;
			dismissed.current = false;
			setRefused(false);
		},
		load: async (drawing) => {
			if (open.current !== drawing) return 'stayed';
			try {
				page.storage().setItem(LOAD_NEXT_KEY, drawing);
			} catch {
				return 'refused';
			}
			page.reload();
			await sleep(RELOAD_WAIT_MS);
			forgetAsked();
			return 'stayed';
		},
		dismiss: () => {
			dismissed.current = true;
			setRefused(false);
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		refused: () => refused.current,
	};
};

/** This page's. */
export const linkedPictures = createLinkedPictures({
	document,
	origin: window.location.origin,
	storage: () => window.sessionStorage,
	reload: () => {
		window.location.reload();
	},
});

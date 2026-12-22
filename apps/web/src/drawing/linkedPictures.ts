import { cell } from '@skysa/storage';

/** What the page may show as pictures until the user loads a drawing's linked ones: its own, and nothing of another host. */
export const LINKED_PICTURES_BLOCKED = "img-src 'self' data: blob:";

const LOAD_NEXT_KEY = 'draw-load-linked-pictures';

type Page = Readonly<{
	document: Document;
	storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
	reload: () => void;
}>;

export type LinkedPictures = Readonly<{
	/** As the page starts, before anything is shown: the block, unless this load is the one `load` asked for. */
	start: () => void;
	/** A drawing's text is about to be put in the page: the block, unless it is the one the user loaded pictures for. */
	opening: (drawing: string) => void;
	/** Load the page again with this one drawing's linked pictures let through; false where the page cannot be told to. */
	load: (drawing: string) => boolean;
	/** The notice put away until a drawing is opened again. */
	dismiss: () => void;
	subscribe: (listener: () => void) => () => void;
	/** Whether the browser refused a picture of the open drawing. */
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
		if (event.effectiveDirective === 'img-src') setRefused(true);
	});

	return {
		start: () => {
			allowed.current = takeAsked();
			if (allowed.current === undefined) block();
		},
		opening: (drawing) => {
			if (allowed.current !== drawing) block();
			setRefused(false);
		},
		load: (drawing) => {
			try {
				page.storage().setItem(LOAD_NEXT_KEY, drawing);
			} catch {
				return false;
			}
			page.reload();
			return true;
		},
		dismiss: () => setRefused(false),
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
	storage: () => window.sessionStorage,
	reload: () => {
		window.location.reload();
	},
});

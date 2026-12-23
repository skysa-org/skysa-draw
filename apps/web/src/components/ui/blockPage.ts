import { cell } from '@skysa/storage';

import { focusBack } from './useFocusReturn.js';

const keepKey = (event: Event): void => {
	event.stopImmediatePropagation();
};

const refuse = (event: Event): void => {
	event.preventDefault();
	event.stopImmediatePropagation();
};

const refuseDrag = (event: Event): void => {
	const { dataTransfer } = event as Partial<DragEvent>;
	// eslint-disable-next-line functional/immutable-data -- the drag's answer, as the DOM asks for it
	if (dataTransfer) dataTransfer.dropEffect = 'none';
	refuse(event);
};

const KEPT = [
	['keydown', keepKey],
	['paste', refuse],
	['dragover', refuseDrag],
	['drop', refuse],
] as const;

const covers = cell<readonly Element[]>([]);
const made = cell<readonly Element[]>([]);
const had = cell<Element | null>(null);

const quieten = (nodes: readonly Node[]): void => {
	const fresh = nodes.filter(
		(node): node is Element =>
			node instanceof Element && !covers.current.includes(node) && !node.hasAttribute('inert')
	);
	fresh.forEach((element) => element.setAttribute('inert', ''));
	made.current = [...made.current, ...fresh];
};

const watch = cell<MutationObserver | undefined>(undefined);
const later = (): MutationObserver => {
	watch.current ??= new MutationObserver((records) => {
		quieten(records.flatMap((record) => Array.from(record.addedNodes)));
	});
	return watch.current;
};

const block = (cover: Element): void => {
	covers.current = [...covers.current, cover];
	if (made.current.includes(cover)) {
		cover.removeAttribute('inert');
		made.current = made.current.filter((each) => each !== cover);
	}
	if (covers.current.length > 1) return;
	had.current = document.activeElement;
	quieten(Array.from(document.body.children));
	later().observe(document.body, { childList: true });
	KEPT.forEach(([type, listener]) => window.addEventListener(type, listener, true));
};

const unblock = (cover: Element): void => {
	covers.current = covers.current.filter((each) => each !== cover);
	if (covers.current.length > 0) return;
	later().disconnect();
	KEPT.forEach(([type, listener]) => window.removeEventListener(type, listener, true));
	made.current.forEach((element) => element.removeAttribute('inert'));
	made.current = [];
	const back = had.current;
	had.current = null;
	focusBack(back);
};

/**
 * The page blocked behind `cover` until the cleanup. Called in the commit
 * that puts the cover in the page, before anything after it can reach the
 * page, a key, a press or another block's watch on it, which would take the
 * cover for the page.
 */
export const blockPage = (cover: Element): (() => void) => {
	block(cover);
	return () => {
		unblock(cover);
	};
};

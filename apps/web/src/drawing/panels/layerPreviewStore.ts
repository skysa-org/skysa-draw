import { setTimer } from '@skysa/client';
import { type Cell, cell } from '@skysa/storage';

import type { Cancel } from '../../lib/timers.js';
import { isLayerElement } from '../document/layers.js';
import type { EditorDocument } from '../document/model.js';
import {
	buildPreview,
	type PreviewContext,
	previewContext,
	type PreviewFit,
	type PreviewTarget,
	topLevelOf,
} from './layerPreviews.js';
import { browserShrink, canShrink, createStandIns, type StandIns } from './previewPictures.js';

/** How long the pictures wait for the changes to stop: past a drag's end and a stroke's landing, and too short to be seen waiting. */
export const PREVIEW_DELAY_MS = 250;

/** What a preview shows: a `blob:` URL of the picture's SVG, and the canvas's size in the box. */
export type PreviewPicture = Readonly<{ url: string; fit: PreviewFit }>;

type Shown = Readonly<{
	picture: PreviewPicture;
	parts: readonly string[];
	sources: ReadonlySet<string>;
	pictures: readonly string[];
}>;

type Entry = Readonly<{
	target: PreviewTarget;
	listeners: Set<() => void>;
	shown: Cell<Shown | undefined>;
}>;

type Watch = Readonly<{
	document: EditorDocument;
	entries: Map<string, Entry>;
	dirty: Set<string>;
	everything: Cell<boolean>;
	timer: Cell<Cancel | undefined>;
	observer: MutationObserver;
	standIns: StandIns;
	again: Set<string>;
}>;

const watches = new WeakMap<EditorDocument, Watch>();

const standIns = new WeakMap<EditorDocument, StandIns>();

const standInsOf = (document: EditorDocument): StandIns => {
	const known = standIns.get(document) ?? createStandIns(canShrink() ? browserShrink : undefined);
	standIns.set(document, known);
	return known;
};

const canPreview = (): boolean =>
	typeof URL.createObjectURL === 'function' && typeof MutationObserver === 'function';

const keyOf = (target: PreviewTarget): string =>
	JSON.stringify([target.layerId, target.position ?? null]);

const idOf = (element: Element): string => element.getAttribute('id') ?? '';

const sameParts = (one: readonly string[], other: readonly string[]): boolean =>
	one.length === other.length && one.every((part, index) => part === other[index]);

const release = (shown: Shown | undefined): void => {
	if (shown !== undefined) URL.revokeObjectURL(shown.picture.url);
};

const contextOf = (watch: Watch): PreviewContext =>
	previewContext(watch.document.root, watch.document.size, undefined, watch.standIns.get);

const rebuild = (watch: Watch, context: PreviewContext, key: string, entry: Entry): boolean => {
	const built = buildPreview(context, entry.target);
	const was = entry.shown.current;
	if (built === undefined) {
		entry.shown.current = undefined;
		release(was);
		return was !== undefined;
	}
	if (built.wanted.length > 0) {
		void watch.standIns.make(built.wanted).then(() => {
			watch.again.add(key);
			schedule(watch, 0);
		});
		return false;
	}
	const shown = { parts: built.parts, sources: built.sources, pictures: built.pictures };
	if (was !== undefined && sameParts(was.parts, built.parts)) {
		entry.shown.current = { ...shown, picture: was.picture };
		return false;
	}
	const url = URL.createObjectURL(new Blob([...built.parts], { type: 'image/svg+xml' }));
	entry.shown.current = { ...shown, picture: { url, fit: built.fit } };
	release(was);
	return true;
};

const touches = (context: PreviewContext, entry: Entry, dirty: ReadonlySet<string>): boolean => {
	const layer = context.layer(entry.target.layerId);
	if (layer === undefined) return true;
	const top = topLevelOf(context.root, layer);
	const own = top instanceof Element && dirty.has(idOf(top));
	return own || [...(entry.shown.current?.sources ?? [])].some((id) => dirty.has(id));
};

const notify = (entry: Entry): void => {
	entry.listeners.forEach((listener) => {
		listener();
	});
};

const keepShown = (watch: Watch): void => {
	watch.standIns.keep(
		new Set([...watch.entries.values()].flatMap((entry) => entry.shown.current?.pictures ?? []))
	);
};

const flush = (watch: Watch): void => {
	watch.timer.current = undefined;
	const everything = watch.everything.current;
	const dirty: ReadonlySet<string> = new Set(watch.dirty);
	const again: ReadonlySet<string> = new Set(watch.again);
	watch.everything.current = false;
	watch.dirty.clear();
	watch.again.clear();
	const context = contextOf(watch);
	[...watch.entries]
		.filter(([key, entry]) => everything || again.has(key) || touches(context, entry, dirty))
		.filter(([key, entry]) => rebuild(watch, context, key, entry))
		.forEach(([, entry]) => {
			notify(entry);
		});
	keepShown(watch);
};

const mark = (watch: Watch, record: MutationRecord): boolean => {
	const root = watch.document.root;
	const top = topLevelOf(root, record.target);
	if (top === undefined) return false;
	if (top !== root) {
		if (isLayerElement(top)) watch.dirty.add(idOf(top));
		else watch.everything.current = true;
		return true;
	}
	if (record.type === 'characterData') return false;
	if (record.type === 'attributes') {
		watch.everything.current = true;
		return true;
	}
	const elements = [...record.addedNodes, ...record.removedNodes].filter(
		(node): node is Element => node instanceof Element
	);
	if (elements.some((element) => !isLayerElement(element))) watch.everything.current = true;
	elements.filter(isLayerElement).forEach((layer) => watch.dirty.add(idOf(layer)));
	return elements.length > 0;
};

const schedule = (watch: Watch, delay = PREVIEW_DELAY_MS): void => {
	watch.timer.current?.();
	watch.timer.current = setTimer(() => {
		flush(watch);
	}, delay);
};

const startWatch = (document: EditorDocument): Watch => {
	const watch: Watch = {
		document,
		entries: new Map(),
		dirty: new Set(),
		everything: cell(false),
		timer: cell(undefined),
		standIns: standInsOf(document),
		again: new Set(),
		observer: new MutationObserver((records) => {
			const marked = records.map((record) => mark(watch, record)).some(Boolean);
			if (marked) schedule(watch);
		}),
	};
	watch.observer.observe(document.root, {
		subtree: true,
		attributes: true,
		childList: true,
		characterData: true,
	});
	watches.set(document, watch);
	return watch;
};

const stopWatch = (watch: Watch): void => {
	watch.observer.disconnect();
	watch.timer.current?.();
	watch.timer.current = undefined;
	watches.delete(watch.document);
};

const addEntry = (watch: Watch, key: string, target: PreviewTarget): Entry => {
	const entry: Entry = { target, listeners: new Set(), shown: cell(undefined) };
	watch.entries.set(key, entry);
	rebuild(watch, contextOf(watch), key, entry);
	return entry;
};

const dropEntry = (watch: Watch, key: string, entry: Entry): void => {
	watch.entries.delete(key);
	release(entry.shown.current);
	entry.shown.current = undefined;
	if (watch.entries.size === 0) stopWatch(watch);
};

/**
 * Shows the target's picture to `listener` from now on, built now where no
 * preview shows it yet; the function given back stops, and the last to stop
 * lets the picture go.
 */
export const subscribePreview = (
	document: EditorDocument,
	target: PreviewTarget,
	listener: () => void
): (() => void) => {
	if (!canPreview()) return () => undefined;
	const watch = watches.get(document) ?? startWatch(document);
	const key = keyOf(target);
	const entry = watch.entries.get(key) ?? addEntry(watch, key, target);
	entry.listeners.add(listener);
	return () => {
		entry.listeners.delete(listener);
		if (entry.listeners.size === 0 && watch.entries.get(key) === entry) {
			dropEntry(watch, key, entry);
		}
	};
};

/** The target's picture as it is now, the same object until it changes; nothing while none is built. */
export const previewPicture = (
	document: EditorDocument,
	target: PreviewTarget
): PreviewPicture | undefined =>
	watches.get(document)?.entries.get(keyOf(target))?.shown.current?.picture;

import { cell } from '@skysa/storage';

/** Marks the `<style>` that hides the text being edited, for a test to find and nothing else. */
export const HIDDEN_TEXT_MARK = 'data-draw-text-hidden';

/** An element to hide, and the layer it is in, or is. */
export type Edited = Readonly<{ layer: Element; element: Element }>;

export type HiddenText = Readonly<{
	/** `edited` hidden, in place of what was; nothing, for none. */
	hide: (edited: Edited | undefined) => void;
	/** The rule taken away, and the watch on the root with it. */
	remove: () => void;
}>;

const NOTHING_HIDDEN: HiddenText = { hide: () => undefined, remove: () => undefined };

const quoted = (value: string): string => {
	const css = (globalThis as { CSS?: { escape?: (ident: string) => string } }).CSS;
	const escaped = css?.escape?.(value) ?? value.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ');
	return `"${escaped}"`;
};

const stepsDown = (layer: Element, element: Element): readonly number[] | undefined => {
	if (element === layer) return [];
	const parent = element.parentElement;
	const above = parent === null ? undefined : stepsDown(layer, parent);
	return parent === null || above === undefined
		? undefined
		: [...above, [...parent.children].indexOf(element) + 1];
};

const hidingRule = (edited: Edited | undefined): string => {
	const id = edited?.layer.getAttribute('id') ?? '';
	const steps = edited === undefined ? undefined : stepsDown(edited.layer, edited.element);
	if (id === '' || steps === undefined) return '';
	const selector = [`[id=${quoted(id)}]`, ...steps.map((step) => `:nth-child(${step})`)].join(
		' > '
	);
	return `${selector}, ${selector} * { visibility: hidden !important; }`;
};

/** A rule beside `root` that hides what it is told to, until `remove`; `gone` told once the root has left its shadow root. */
export const hideText = (root: SVGSVGElement, gone: () => void): HiddenText => {
	const parent = root.parentNode;
	if (!(parent instanceof ShadowRoot)) return NOTHING_HIDDEN;
	const style = parent.ownerDocument.createElement('style');
	style.setAttribute(HIDDEN_TEXT_MARK, '');
	const shown = cell('');
	const removed = cell(false);
	const hide = (edited: Edited | undefined): void => {
		const rule = root.parentNode === parent && !removed.current ? hidingRule(edited) : '';
		if (rule === shown.current) return;
		shown.current = rule;
		if (rule === '') {
			style.remove();
			return;
		}
		style.replaceChildren(rule);
		if (style.parentNode !== parent) parent.insertBefore(style, root);
	};
	const release = (watch: MutationObserver): void => {
		removed.current = true;
		watch.disconnect();
		style.remove();
	};
	const watch = new MutationObserver((_, observer) => {
		if (root.parentNode === parent) return;
		release(observer);
		gone();
	});
	watch.observe(parent, { childList: true });
	return { hide, remove: () => release(watch) };
};

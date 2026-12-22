const SHADOW_RULES =
	':host { display: block; width: 100%; height: 100%; color: #000; } :host > svg { display: block; width: 100%; height: 100%; }';

const shadowSheet = (): CSSStyleSheet | undefined => {
	if (typeof CSSStyleSheet !== 'function' || !('replaceSync' in CSSStyleSheet.prototype)) {
		return undefined;
	}
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(SHADOW_RULES);
	return sheet;
};

const SHEET = shadowSheet();

const refuse = (event: Event): void => {
	event.preventDefault();
};

const keepLinksUnfollowed = (host: HTMLElement, shadow: ShadowRoot): void => {
	// https://html.spec.whatwg.org/multipage/interaction.html#sequential-focus-navigation
	host.setAttribute('tabindex', '-1');
	shadow.addEventListener('click', refuse, { capture: true });
	shadow.addEventListener('auxclick', refuse, { capture: true });
};

/**
 * Where the drawing's root goes: a shadow root on the mount, made once, so the
 * drawing's own `<style>`, which the sanitizer keeps (docs/ARCHITECTURE.md
 * §9), applies to the drawing and to nothing of the app's — an inline SVG's
 * stylesheet is otherwise the whole page's, and could restyle the app or lay
 * a `position: fixed` element over it. Pointer events still reach the
 * viewport's handlers: they bubble out of the shadow, retargeted to the host.
 * Its `color` is black and not the page's, so `currentColor` in a drawing that
 * sets none is what the file shows anywhere else, in either theme.
 * A link in the drawing would take the page to another site, so nothing in
 * the shadow is reached by Tab, and no click there, a key's or a middle
 * button's among them, does what a click does by itself.
 */
export const shadowOf = (host: HTMLElement): ShadowRoot => {
	if (host.shadowRoot !== null) return host.shadowRoot;
	const shadow = host.attachShadow({ mode: 'open' });
	keepLinksUnfollowed(host, shadow);
	if (SHEET !== undefined && 'adoptedStyleSheets' in shadow) {
		// eslint-disable-next-line functional/immutable-data -- a shadow root adopts sheets by assignment, as the DOM asks for it
		shadow.adoptedStyleSheets = [SHEET];
		return shadow;
	}
	const style = host.ownerDocument.createElement('style');
	style.append(SHADOW_RULES);
	shadow.appendChild(style);
	return shadow;
};

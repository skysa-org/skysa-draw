import { cell } from '@skysa/storage';

import { t } from '../../../i18n/t.js';
import type { Point } from '../../geometry.js';
import { inToolOptions } from '../optionsRegion.js';
import type { ToolContext } from '../types.js';
import { LINE_HEIGHT } from './textMarkup.js';

const UNMEASURED_BASELINE_EM = 0.95;

const FIELD_FLOOR_PX = 16;

const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;

export type FieldSpec = Readonly<{
	/** The first line's baseline, where the text starts, in the drawing's user units. */
	at: Point;
	/** The text's size in the drawing's user units, as it is seen: its own, by the scale of what it is placed in. */
	size: number;
	color: string;
	/** The face the text is drawn in, where it is known; otherwise the field's own, which is the page's, as a text in the drawing inherits it. */
	family: string | undefined;
	/** What the field starts with: the words of a text being edited. */
	initial: string;
}>;

/** What of the text's look the options change while it is typed. */
export type FieldLook = Pick<FieldSpec, 'size' | 'color'>;

/** How the user finished: a key that means done, or the focus going elsewhere. */
export type FieldEnd = 'key' | 'blur';

export type TextField = Readonly<{
	value: () => string;
	/** The text's size or color changed while it is typed: the field shows it so. */
	restyle: (look: FieldLook) => void;
	/** Off the canvas, and everything it listened to with it. */
	remove: () => void;
}>;

type Kept = Readonly<{
	start: number;
	end: number;
	direction: HTMLTextAreaElement['selectionDirection'];
}>;

const finishes = (event: KeyboardEvent): boolean =>
	!event.isComposing &&
	(event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey)));

const fitContent = (field: HTMLTextAreaElement): void => {
	const lines = field.value.split('\n');
	field.setAttribute('rows', String(lines.length));
	field.setAttribute('cols', String(Math.max(...lines.map((line) => line.length)) + 2));
};

type LineMetrics = Readonly<{ baselineBelowTop: number; faceBeyondLine: number }>;

const PROBE_STYLE = {
	position: 'absolute',
	visibility: 'hidden',
	'white-space': 'pre',
	'line-height': String(LINE_HEIGHT),
} as const;

const MARK_STYLE = { display: 'inline-block', width: '0', height: '0' } as const;

const styled = (
	owner: Document,
	tag: 'div' | 'span',
	style: Readonly<Record<string, string>>
): HTMLElement => {
	const element = owner.createElement(tag);
	Object.entries(style).forEach(([property, value]) => {
		element.style.setProperty(property, value);
	});
	return element;
};

// https://www.w3.org/TR/CSS22/visudet.html#leading
const measuredLine = (
	field: HTMLTextAreaElement,
	family: string | undefined,
	font: number
): LineMetrics => {
	const owner = field.ownerDocument;
	const line = styled(owner, 'div', {
		...PROBE_STYLE,
		'font-size': `${font}px`,
		...(family === undefined ? {} : { 'font-family': family }),
	});
	const words = styled(owner, 'span', {});
	const mark = styled(owner, 'span', MARK_STYLE);
	words.append(mark);
	line.append(words);
	field.after(line);
	const { top } = line.getBoundingClientRect();
	const baselineBelowTop = mark.getBoundingClientRect().bottom - top;
	const faceBeyondLine = Math.max(0, top - words.getBoundingClientRect().top);
	line.remove();
	return baselineBelowTop > 0
		? { baselineBelowTop, faceBeyondLine }
		: { baselineBelowTop: UNMEASURED_BASELINE_EM * font, faceBeyondLine: 0 };
};

const place = (context: ToolContext, field: HTMLTextAreaElement, spec: FieldSpec): void => {
	const px = spec.size * context.viewport.scale;
	const font = Math.max(px, FIELD_FLOOR_PX);
	const [sx, sy] = context.screen.toScreen(spec.at.x, spec.at.y);
	const ratio = context.screen.pixelRatio;
	field.style.setProperty('left', `${sx / ratio}px`);
	const { baselineBelowTop, faceBeyondLine } = measuredLine(field, spec.family, font);
	field.style.setProperty('padding-block', `${faceBeyondLine}px`);
	field.style.setProperty(
		'top',
		`${sy / ratio - (baselineBelowTop + faceBeyondLine) * (px / font)}px`
	);
	field.style.setProperty('font-size', `${font}px`);
	if (font === px) {
		field.style.removeProperty('transform');
		return;
	}
	field.style.setProperty('transform', `scale(${px / font})`);
};

// https://drafts.csswg.org/cssom-view/#dom-document-caretpositionfrompoint
const caretIndexAt = (
	context: ToolContext,
	field: HTMLTextAreaElement,
	at: Point
): number | undefined => {
	const owner = field.ownerDocument;
	if (!('caretPositionFromPoint' in owner)) return undefined;
	const [sx, sy] = context.screen.toScreen(at.x, at.y);
	const ratio = context.screen.pixelRatio;
	const corner = context.host.getBoundingClientRect();
	const position = owner.caretPositionFromPoint(
		corner.left + sx / ratio,
		corner.top + sy / ratio
	);
	return position?.offsetNode === field
		? Math.min(position.offset, field.value.length)
		: undefined;
};

const keptOf = (field: HTMLTextAreaElement): Kept => ({
	start: field.selectionStart,
	end: field.selectionEnd,
	direction: field.selectionDirection,
});

const keepThroughOptions = (
	context: ToolContext,
	field: HTMLTextAreaElement,
	end: (how: FieldEnd) => void
): (() => void) => {
	const owner = field.ownerDocument;
	const away = cell<Kept | undefined>(undefined);
	const pressed = cell(false);
	const byKeys = cell(false);

	const back = (): void => {
		const kept = away.current;
		if (kept === undefined) return;
		field.focus({ preventScroll: true });
		field.setSelectionRange(kept.start, kept.end, kept.direction);
	};

	const onBlur = (event: FocusEvent): void => {
		if (owner.activeElement === field) return;
		if (inToolOptions(event.relatedTarget) || pressed.current) {
			away.current = keptOf(field);
			return;
		}
		end('blur');
	};
	const onFocus = (): void => {
		away.current = undefined;
		pressed.current = false;
	};
	const onPointerDown = (event: Event): void => {
		const { target } = event;
		if (target instanceof Node && field.contains(target)) return;
		pressed.current = inToolOptions(target);
		byKeys.current = false;
		if (away.current === undefined || pressed.current) return;
		if (target instanceof Node && context.host.contains(target)) return;
		end('blur');
	};
	const onKeyDown = (event: Event): void => {
		pressed.current = false;
		if (inToolOptions(event.target)) byKeys.current = true;
	};
	const onFocusIn = (event: Event): void => {
		if (away.current === undefined || event.target === field) return;
		if (!inToolOptions(event.target)) end('blur');
	};
	const onDone = (event: Event): void => {
		if (away.current === undefined || byKeys.current || !inToolOptions(event.target)) return;
		if (
			event.type === 'click' &&
			!(event.target instanceof Element && event.target.closest('button'))
		) {
			return;
		}
		back();
	};
	const onKeyUp = (event: KeyboardEvent): void => {
		if (event.key === 'Enter' && inToolOptions(event.target)) back();
	};

	field.addEventListener('blur', onBlur);
	field.addEventListener('focus', onFocus);
	owner.addEventListener('pointerdown', onPointerDown, true);
	owner.addEventListener('keydown', onKeyDown, true);
	owner.addEventListener('focusin', onFocusIn);
	owner.addEventListener('change', onDone);
	owner.addEventListener('click', onDone);
	owner.addEventListener('keyup', onKeyUp);
	return () => {
		owner.removeEventListener('pointerdown', onPointerDown, true);
		owner.removeEventListener('keydown', onKeyDown, true);
		owner.removeEventListener('focusin', onFocusIn);
		owner.removeEventListener('change', onDone);
		owner.removeEventListener('click', onDone);
		owner.removeEventListener('keyup', onKeyUp);
	};
};

/**
 * Opens the field over the canvas, focused, and calls `onEnd` once when the
 * user finishes with it. The text tool removes it, and writes what it holds.
 * The caret goes where `caretAt` is, a point of the drawing, where the
 * browser can say which character that is, else after the last.
 */
export const openTextField = (
	context: ToolContext,
	spec: FieldSpec,
	onEnd: (how: FieldEnd) => void,
	caretAt?: Point
): TextField => {
	const { host } = context;
	const owner = host.ownerDocument;
	const field = owner.createElement('textarea');
	const live = cell(true);
	const shown = cell(spec);
	const end = (how: FieldEnd): void => {
		if (live.current) onEnd(how);
	};

	field.setAttribute('class', 'text-field');
	field.setAttribute('aria-label', t('text.field'));
	field.append(owner.createTextNode(spec.initial));
	field.style.setProperty('color', spec.color);
	field.style.setProperty('line-height', String(LINE_HEIGHT));
	if (spec.family !== undefined) field.style.setProperty('font-family', spec.family);
	fitContent(field);

	POINTER_EVENTS.forEach((type) => {
		field.addEventListener(type, (event) => {
			event.stopPropagation();
		});
	});
	field.addEventListener('input', () => {
		fitContent(field);
	});
	field.addEventListener('keydown', (event) => {
		if (!finishes(event)) return;
		event.preventDefault();
		event.stopPropagation();
		end('key');
	});
	const unlisten = keepThroughOptions(context, field, end);

	const keepFocus = (event: MouseEvent): void => {
		if (event.target instanceof Node && field.contains(event.target)) return;
		event.preventDefault();
	};
	const follow = (): void => {
		place(context, field, shown.current);
	};
	const fonts = 'fonts' in owner ? owner.fonts : undefined;
	const unscroll = (): void => {
		host.scrollTo({ left: 0, top: 0 });
	};
	host.addEventListener('mousedown', keepFocus);
	host.addEventListener('wheel', follow, { passive: true });
	host.addEventListener('scroll', unscroll);

	host.append(field);
	place(context, field, spec);
	fonts?.addEventListener('loadingdone', follow);
	field.focus({ preventScroll: true });
	const caret =
		(caretAt === undefined ? undefined : caretIndexAt(context, field, caretAt)) ??
		field.value.length;
	field.setSelectionRange(caret, caret);

	return {
		value: () => field.value,
		restyle: (look) => {
			shown.current = { ...shown.current, ...look };
			field.style.setProperty('color', look.color);
			place(context, field, shown.current);
		},
		remove: () => {
			live.current = false;
			unlisten();
			fonts?.removeEventListener('loadingdone', follow);
			host.removeEventListener('mousedown', keepFocus);
			host.removeEventListener('wheel', follow);
			host.removeEventListener('scroll', unscroll);
			field.remove();
		},
	};
};

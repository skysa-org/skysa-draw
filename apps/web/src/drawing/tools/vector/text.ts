import { cell } from '@skysa/storage';

import { toHex } from '../../../components/ui/color.js';
import { isClear } from '../../../lib/color.js';
import { editLayer } from '../../document/commands.js';
import { apply, lengthScale, multiply, parseTransform, type Point } from '../../geometry.js';
import { rounded } from '../../numbers.js';
import type { ToolBehavior, ToolContext, ToolOptions } from '../types.js';
import {
	activeLayerElement,
	guardLayer,
	layerSpace,
	newElementSpace,
	targetLayer,
} from './guard.js';
import {
	declaredUp,
	elementsAt,
	elementsAtPositions,
	elementsOf,
	paintedColor,
	positionsIn,
	withoutStyleProperty,
} from './hit.js';
import { type Measure, measureOf } from './measure.js';
import { createSvg, inkOf } from './svg.js';
import {
	type FieldEnd,
	type FieldLook,
	type FieldSpec,
	openTextField,
	type TextField,
} from './textField.js';
import { type Edited, type HiddenText, hideText } from './textHide.js';
import { fillText, firstNumber, isBlank, LINE_HEIGHT, linesIn, linesOf } from './textMarkup.js';

const HIT_SLOP_PX = 4;

const DEFAULT_FONT_SIZE = 16;

const DEFAULT_INK = '#000000';

const NEW_FACE = 'sans-serif';

type Target =
	| Readonly<{ kind: 'new'; at: Point }>
	| Readonly<{ kind: 'edit'; before: string; size: number; color: string; fill: string }>;

type Touched = Readonly<{ size: boolean; fill: boolean }>;

type Editing = Readonly<{
	context: ToolContext;
	target: Target;
	unit: number;
	touched: Touched;
	field: TextField;
	edited: Edited | undefined;
	hidden: HiddenText;
	unsubscribe: () => void;
}>;

type Opening = Readonly<{
	target: Target;
	spec: FieldSpec;
	unit: number;
	edited: Edited | undefined;
}>;

type Restyle = Readonly<{ size: number | undefined; fill: string | undefined }>;

const nothing = (): undefined => undefined;

const PLAIN_SIZE = /^(\d+(?:\.\d*)?|\.\d+)(?:px)?$/;

const computedOf = (context: ToolContext, element: Element): CSSStyleDeclaration | undefined =>
	context.host.ownerDocument.defaultView?.getComputedStyle(element);

const fontSizeOf = (context: ToolContext, element: Element): number => {
	const declared = PLAIN_SIZE.exec(declaredUp(element, 'font-size', context.document.root) ?? '');
	if (declared?.[1] !== undefined) return Number(declared[1]);
	const computed = Number.parseFloat(computedOf(context, element)?.fontSize ?? '');
	return Number.isFinite(computed) && computed > 0 ? computed : DEFAULT_FONT_SIZE;
};

const familyOf = (context: ToolContext, element: Element): string | undefined => {
	const family = computedOf(context, element)?.fontFamily;
	return family === undefined || family === '' ? undefined : family;
};

const inkOfText = (element: Element, root: Element): string => {
	const plain = (paint: string): boolean =>
		paint !== 'none' && !isClear(paint) && !paint.startsWith('url(');
	const fill = paintedColor(element, 'fill', root, DEFAULT_INK);
	if (plain(fill)) return fill;
	const stroke = paintedColor(element, 'stroke', root, 'none');
	return plain(stroke) ? stroke : DEFAULT_INK;
};

const textMeasure =
	(sizeOf: (element: Element) => number): Measure =>
	(element) => {
		const box = measureOf(element);
		if (box.width > 0 || box.height > 0) return box;
		const size = sizeOf(element);
		const lines = linesIn(element, sizeOf);
		return {
			x: firstNumber(element.getAttribute('x')) ?? 0,
			y: (firstNumber(element.getAttribute('y')) ?? 0) - size,
			width: 0.6 * size * Math.max(1, ...lines.map((line) => line.length)),
			height: size * (1.25 + LINE_HEIGHT * Math.max(0, lines.length - 1)),
		};
	};

const textAt = (context: ToolContext, layer: Element, point: Point): Element | undefined => {
	const texts = elementsOf(layer).filter((element) => element.localName === 'text');
	const measure = textMeasure((element) => fontSizeOf(context, element));
	const slop = HIT_SLOP_PX / context.viewport.scale;
	return elementsAt(texts, point, measure, slop, layerSpace(layer).outOf).at(-1);
};

const newText = (context: ToolContext, at: Point): Opening => ({
	target: { kind: 'new', at },
	unit: 1,
	edited: undefined,
	spec: {
		at,
		size: context.options.fontSize,
		color: inkOf(context.options, 'fill'),
		family: NEW_FACE,
		initial: '',
	},
});

const existingText = (context: ToolContext, layer: Element, text: Element): Opening | undefined => {
	if (positionsIn(layer, [text]).length === 0) return undefined;
	const placement = multiply(
		layerSpace(layer).outOf,
		parseTransform(text.getAttribute('transform'))
	);
	const anchor = {
		x: firstNumber(text.getAttribute('x')) ?? 0,
		y: firstNumber(text.getAttribute('y')) ?? 0,
	};
	const { root } = context.document;
	const size = fontSizeOf(context, text);
	const before = linesIn(text, (each) => fontSizeOf(context, each)).join('\n');
	const color = inkOfText(text, root);
	const unit = lengthScale(placement);
	return {
		target: {
			kind: 'edit',
			before,
			size,
			color,
			fill: paintedColor(text, 'fill', root, DEFAULT_INK),
		},
		unit,
		edited: { layer, element: text },
		spec: {
			at: apply(placement, anchor),
			size: size * unit,
			color,
			family: familyOf(context, text),
			initial: before,
		},
	};
};

type Placed = Readonly<{ element: Element; at: number }>;

const refound = (context: ToolContext, last: Edited): Edited | undefined => {
	const layer = activeLayerElement(context);
	if (layer === undefined) return undefined;
	const own = elementsOf(layer);
	if (own.includes(last.element)) return { layer, element: last.element };
	if (layer === last.layer) return undefined;
	const [place = -1] = positionsIn(last.layer, [last.element]);
	const texts = own.flatMap((element, at): Placed[] =>
		element.localName === 'text' ? [{ element, at }] : []
	);
	const nearer = (best: Placed | undefined, each: Placed): Placed =>
		best === undefined || Math.abs(each.at - place) < Math.abs(best.at - place) ? each : best;
	const same = texts
		.filter(({ element }) => element.isEqualNode(last.element))
		.reduce<Placed | undefined>(nearer, undefined);
	const element = (same ?? texts.find(({ at }) => at === place))?.element;
	return element === undefined ? undefined : { layer, element };
};

const lookOf = (editing: Editing): FieldLook => {
	const { context, target, touched, unit } = editing;
	const ink = inkOf(context.options, 'fill');
	if (target.kind === 'new') return { size: context.options.fontSize, color: ink };
	return {
		size: touched.size ? context.options.fontSize : target.size * unit,
		color: touched.fill ? ink : target.color,
	};
};

const declares = (style: string, property: string): boolean =>
	new RegExp(`(?:^|;)\\s*${property}\\s*:`, 'i').test(style);

const unstyle = (element: Element, property: string): void => {
	const style = element.getAttribute('style');
	if (style === null || !declares(style, property)) return;
	const rest = withoutStyleProperty(style, property);
	if (rest === '') {
		element.removeAttribute('style');
		return;
	}
	element.setAttribute('style', rest);
};

const setThroughout = (text: Element, property: string, value: string): void => {
	unstyle(text, property);
	text.querySelectorAll('tspan').forEach((tspan) => {
		unstyle(tspan, property);
		tspan.removeAttribute(property);
	});
	text.setAttribute(property, value);
};

const writeNew = (context: ToolContext, at: Point, lines: readonly string[]): void => {
	const layer = targetLayer(context);
	if (layer === undefined) return;
	const { into, transform } = newElementSpace(layer);
	const point = apply(into, at);
	const attributes = {
		x: rounded(point.x),
		y: rounded(point.y),
		'font-size': context.options.fontSize,
		'font-family': NEW_FACE,
		fill: inkOf(context.options, 'fill'),
		transform,
	};
	context.document.execute(
		editLayer(layer.id, 'tools.text', (g: Element) => {
			const text = createSvg(g.ownerDocument, 'text', attributes);
			fillText(text, lines);
			g.appendChild(text);
		})
	);
};

const rewrite = (
	context: ToolContext,
	position: number,
	lines: readonly string[] | undefined,
	restyle: Restyle
): void => {
	const layer = targetLayer(context);
	if (layer === undefined) return;
	const blank = lines !== undefined && isBlank(lines);
	context.document.execute(
		editLayer(layer.id, 'tools.text', (g: Element) => {
			elementsAtPositions(g, [position])
				.filter((element) => element.localName === 'text')
				.forEach((text) => {
					if (blank) {
						text.remove();
						return;
					}
					if (lines !== undefined) fillText(text, lines);
					if (restyle.size !== undefined) {
						setThroughout(text, 'font-size', String(restyle.size));
					}
					if (restyle.fill !== undefined) setThroughout(text, 'fill', restyle.fill);
				});
		})
	);
};

const write = (editing: Editing, value: string): void => {
	const { context, target, touched, edited, unit } = editing;
	const lines = linesOf(value);
	if (target.kind === 'new') {
		if (!isBlank(lines)) writeNew(context, target.at, lines);
		return;
	}
	const found = edited === undefined ? undefined : refound(context, edited);
	const [position] = found === undefined ? [] : positionsIn(found.layer, [found.element]);
	if (position === undefined) return;
	const size = rounded(context.options.fontSize / unit);
	const ink = inkOf(context.options, 'fill');
	const restyle = {
		size: touched.size && size !== rounded(target.size) ? size : undefined,
		fill: touched.fill && ink !== target.fill ? ink : undefined,
	};
	const words = value === target.before ? undefined : lines;
	if (words === undefined && restyle.size === undefined && restyle.fill === undefined) return;
	rewrite(context, position, words, restyle);
};

const UNTOUCHED: Touched = { size: false, fill: false };

const optionsOf = (target: Target, unit: number): Partial<ToolOptions> => {
	if (target.kind === 'new') return {};
	const fill = toHex(target.fill);
	return {
		fontSize: rounded(target.size * unit),
		...(fill === undefined ? {} : { fill }),
	};
};

export const createText = (): ToolBehavior => {
	const editing = cell<Editing | undefined>(undefined);
	const pressed = cell<Opening | undefined>(undefined);

	const finish = (how: FieldEnd | 'press' | 'cancel'): void => {
		const current = editing.current;
		if (current === undefined) return;
		editing.current = undefined;
		current.unsubscribe();
		current.hidden.remove();
		const value = current.field.value();
		current.field.remove();
		if (how === 'key') current.context.host.focus({ preventScroll: true });
		write(current, value);
	};

	const follow = (current: Editing): void => {
		const found =
			current.edited === undefined ? undefined : refound(current.context, current.edited);
		if (found !== undefined) editing.current = { ...current, edited: found };
		current.hidden.hide(found);
	};

	const open = (context: ToolContext, opening: Opening, caretAt?: Point): void => {
		const own = context.setOptions === undefined ? {} : optionsOf(opening.target, opening.unit);
		const field = openTextField(context, opening.spec, finish, caretAt);
		const mine = (): Editing | undefined =>
			editing.current?.field === field ? editing.current : undefined;
		const { edited } = opening;
		const hidden = hideText(context.document.root, () => {
			if (mine() !== undefined) finish('cancel');
		});
		editing.current = {
			context: { ...context, options: { ...context.options, ...own } },
			target: opening.target,
			unit: opening.unit,
			touched: UNTOUCHED,
			field,
			edited,
			hidden,
			unsubscribe:
				edited === undefined
					? nothing
					: context.document.subscribe(() => {
							const current = mine();
							if (current !== undefined) follow(current);
						}),
		};
		hidden.hide(edited);
		if (Object.keys(own).length > 0) context.setOptions?.(own);
	};

	return {
		begin: (context, sample) => {
			pressed.current = undefined;
			const previous = editing.current;
			finish('press');
			if (previous?.context.host === context.host) return;
			if (guardLayer(context) === undefined) return;
			const layer = activeLayerElement(context);
			if (layer === undefined) return;
			const at = { x: sample.x, y: sample.y };
			const hit = textAt(context, layer, at);
			pressed.current =
				hit === undefined ? newText(context, at) : existingText(context, layer, hit);
		},
		move: nothing,
		end: (context) => {
			const opening = pressed.current;
			pressed.current = undefined;
			if (opening !== undefined) open(context, opening);
		},
		cancel: () => {
			pressed.current = undefined;
			finish('cancel');
		},

		optionsChanged: (context) => {
			const current = editing.current;
			if (current === undefined || current.context.host !== context.host) return;
			const before = current.context.options;
			const now = context.options;
			const next: Editing = {
				...current,
				context,
				touched: {
					size: current.touched.size || now.fontSize !== before.fontSize,
					fill: current.touched.fill || inkOf(now, 'fill') !== inkOf(before, 'fill'),
				},
			};
			editing.current = next;
			current.field.restyle(lookOf(next));
		},

		edit: (context, { element, at }) => {
			pressed.current = undefined;
			finish('cancel');
			if (guardLayer(context) === undefined) return;
			const layer = activeLayerElement(context);
			if (layer === undefined || element.localName !== 'text') return;
			if (!elementsOf(layer).includes(element)) return;
			const opening = existingText(context, layer, element);
			if (opening !== undefined) open(context, opening, at);
		},
	};
};

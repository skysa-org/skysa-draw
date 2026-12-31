import { afterThis } from '@skysa/client';
import { cell } from '@skysa/storage';

import { areShortcutsSuspended } from '../../../components/ui/modalState.js';
import { editLayer } from '../../document/commands.js';
import { constrainLine, distance, type Point } from '../../geometry.js';
import { isTyping } from '../../keys.js';
import { pointOf } from '../../viewport/pointer.js';
import type { PointerSample, ToolBehavior, ToolContext, ToolOptions } from '../types.js';
import { guardLayer, newElementSpace, targetLayer } from './guard.js';
import { mirror } from './path/edit.js';
import { formatPath } from './path/format.js';
import { anchorMark, handleMarks, type Mark, outlineMark, REACH_PX } from './path/marks.js';
import { type Anchor, corner, mapAnchors, samePlace } from './path/model.js';
import { type Attributes, createSvg, inkOf, paintOf } from './svg.js';

const DRAG_PX = 3;

const MARK = 'data-draw-pen';

type Press = Readonly<{
	kind: 'add' | 'close' | 'last';
	index: number;
	before: Anchor;
	from: Point;
	dragged: boolean;
}>;

type Drawing = Readonly<{
	layerId: string;
	anchors: readonly Anchor[];
	press: Press | undefined;
	pointer: Readonly<{ at: Point; shift: boolean }> | undefined;
	context: ToolContext;
	preview: SVGElement;
	restoring: boolean;
	stop: () => void;
}>;

const paintFor = (options: ToolOptions, closed: boolean): Attributes => {
	const paint = paintOf(options);
	if (options.stroke !== 'none' || (closed && options.fill !== 'none')) return paint;
	return {
		...paint,
		fill: 'none',
		stroke: inkOf(options, 'stroke'),
		'stroke-width': options.strokeWidth,
	};
};

const settled = (drawing: Drawing): Drawing => {
	const { press } = drawing;
	if (press === undefined) return drawing;
	const anchors =
		press.kind === 'add'
			? drawing.anchors.filter((_, i) => i !== press.index)
			: drawing.anchors.map((anchor, i) => (i === press.index ? press.before : anchor));
	return { ...drawing, anchors, press: undefined };
};

const shaped = (kind: Press['kind'], anchor: Anchor, handle: Point, alt: boolean): Anchor => {
	if (kind === 'last') return { ...anchor, out: handle };
	if (!alt) return { point: anchor.point, in: mirror(anchor.point, handle), out: handle };
	return kind === 'close'
		? { ...anchor, in: mirror(anchor.point, handle) }
		: { ...anchor, out: handle };
};

const pulled = (
	drawing: Drawing,
	press: Press,
	context: ToolContext,
	sample: PointerSample
): Drawing => {
	const at = pointOf(sample);
	const dragged = press.dragged || distance(press.from, at) * context.viewport.scale >= DRAG_PX;
	if (!dragged) return { ...drawing, context };
	const anchor = drawing.anchors[press.index] ?? press.before;
	const handle = constrainLine(anchor.point, at, sample.shiftKey);
	const next = shaped(press.kind, anchor, handle, sample.altKey);
	return {
		...drawing,
		context,
		anchors: drawing.anchors.map((each, i) => (i === press.index ? next : each)),
		press: { ...press, dragged: true },
	};
};

const handlesOf = (anchor: Anchor, scale: number): readonly Mark[] =>
	[anchor.in, anchor.out]
		.filter((handle) => !samePlace(handle, anchor.point))
		.flatMap((handle) => handleMarks(anchor.point, handle, scale));

const marksOf = (drawing: Drawing): readonly Mark[] => {
	const { anchors, press, pointer, context } = drawing;
	const first = anchors[0];
	const last = anchors.at(-1);
	if (first === undefined || last === undefined) return [];
	const scale = context.viewport.scale;
	const closing =
		press === undefined &&
		pointer !== undefined &&
		anchors.length >= 2 &&
		distance(pointer.at, first.point) <= REACH_PX / scale;
	const d = formatPath([{ anchors, closed: press?.kind === 'close' }]);
	const path: readonly Mark[] =
		anchors.length < 2
			? []
			: [
					{
						name: 'path',
						attributes: { d, ...paintFor(context.options, press?.kind === 'close') },
					},
					outlineMark(d),
				];
	const toward = closing
		? first
		: corner(constrainLine(last.point, pointer?.at ?? last.point, pointer?.shift ?? false));
	const band: readonly Mark[] =
		press === undefined && pointer !== undefined
			? [outlineMark(formatPath([{ anchors: [last, toward], closed: false }]))]
			: [];
	const shaping = (press === undefined ? undefined : anchors[press.index]) ?? last;
	return [
		...path,
		...band,
		...handlesOf(shaping, scale),
		...anchors.map((anchor, i) =>
			anchorMark(anchor.point, scale, i === anchors.length - 1, i === 0 && closing ? 1.5 : 1)
		),
	];
};

const draw = (drawing: Drawing): void => {
	const { overlay } = drawing.context;
	const owner = overlay.ownerDocument;
	if (drawing.preview.parentNode !== overlay) overlay.appendChild(drawing.preview);
	drawing.preview.replaceChildren(
		...marksOf(drawing).map((mark) => createSvg(owner, mark.name, mark.attributes))
	);
};

export const createPen = (): ToolBehavior => {
	const drawing = cell<Drawing | undefined>(undefined);

	const show = (next: Drawing): void => {
		drawing.current = next;
		draw(next);
	};

	const stop = (current: Drawing): void => {
		current.stop();
		current.preview.remove();
		if (drawing.current === current) drawing.current = undefined;
	};

	const finish = (current: Drawing, closed: boolean): void => {
		stop(current);
		if (current.anchors.length < 2) return;
		const info = current.context.document
			.snapshot()
			.layers.find((each) => each.id === current.layerId);
		if (info === undefined) return;
		const context: ToolContext = { ...current.context, layer: info };
		const layer = targetLayer(context);
		if (layer === undefined) return;
		const { into, transform } = newElementSpace(layer);
		const anchors = mapAnchors(into, current.anchors);
		const attributes: Attributes = {
			d: formatPath([{ anchors, closed }]),
			...paintFor(context.options, closed),
			transform,
		};
		context.document.execute(
			editLayer(layer.id, 'tools.pen', (g: Element) => {
				g.appendChild(createSvg(g.ownerDocument, 'path', attributes));
			})
		);
	};

	const listen = (context: ToolContext): (() => void) => {
		const owner = context.overlay.ownerDocument;
		const onKey = (event: KeyboardEvent): void => {
			const current = drawing.current;
			if (current === undefined) return;
			if (!current.context.overlay.isConnected) {
				stop(current);
				return;
			}
			if (event.defaultPrevented || areShortcutsSuspended()) return;
			if (event.key === 'Escape') {
				finish(settled(current), false);
				return;
			}
			const bare = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
			if (event.key !== 'Enter' || !bare || isTyping(event.target)) return;
			event.preventDefault();
			finish(settled(current), false);
		};
		const observer = new MutationObserver(() => {
			const current = drawing.current;
			if (current === undefined || current.restoring) return;
			if (current.preview.parentNode === current.context.overlay) return;
			finish(settled(current), false);
		});
		owner.addEventListener('keydown', onKey);
		observer.observe(context.overlay, { childList: true });
		return () => {
			owner.removeEventListener('keydown', onKey);
			observer.disconnect();
		};
	};

	const start = (context: ToolContext, layerId: string, at: Point): void => {
		const anchor = corner(at);
		show({
			layerId,
			anchors: [anchor],
			press: { kind: 'add', index: 0, before: anchor, from: at, dragged: false },
			pointer: undefined,
			context,
			preview: createSvg(context.overlay.ownerDocument, 'g', {
				[MARK]: '',
				'pointer-events': 'none',
			}),
			restoring: false,
			stop: listen(context),
		});
	};

	const press = (current: Drawing, context: ToolContext, sample: PointerSample): void => {
		const at = pointOf(sample);
		const reach = REACH_PX / context.viewport.scale;
		const first = current.anchors[0];
		const lastIndex = current.anchors.length - 1;
		const last = current.anchors[lastIndex];
		if (first === undefined || last === undefined) return;
		const toFirst = current.anchors.length >= 2 ? distance(at, first.point) : Infinity;
		const toLast = distance(at, last.point);
		const base = { from: at, dragged: false };
		const next: Press =
			toFirst <= reach && toFirst <= toLast
				? { ...base, kind: 'close', index: 0, before: first }
				: toLast <= reach
					? { ...base, kind: 'last', index: lastIndex, before: last }
					: {
							...base,
							kind: 'add',
							index: lastIndex + 1,
							before: corner(constrainLine(last.point, at, sample.shiftKey)),
						};
		show({
			...current,
			context,
			press: next,
			pointer: undefined,
			anchors: next.kind === 'add' ? [...current.anchors, next.before] : current.anchors,
		});
	};

	return {
		begin: (context, sample) => {
			const before = drawing.current;
			if (before !== undefined && before.layerId !== context.layer?.id) {
				finish(settled(before), false);
			}
			const layer = guardLayer(context);
			if (layer === undefined) return;
			const current = drawing.current;
			if (current === undefined) {
				start(context, layer.id, pointOf(sample));
				return;
			}
			press(settled(current), context, sample);
		},

		move: (context, sample) => {
			const current = drawing.current;
			if (current?.press === undefined) return;
			show(pulled(current, current.press, context, sample));
		},

		end: (context, sample) => {
			const current = drawing.current;
			if (current?.press === undefined) return;
			const { kind } = current.press;
			const after = pulled(current, current.press, context, sample);
			const dragged = after.press?.dragged ?? false;
			const done: Drawing = {
				...after,
				press: undefined,
				pointer: { at: pointOf(sample), shift: sample.shiftKey },
			};
			if (kind === 'close') {
				finish(done, true);
				return;
			}
			if (kind === 'last' && !dragged) {
				finish(done, false);
				return;
			}
			show(done);
		},

		cancel: () => {
			const current = drawing.current;
			if (current === undefined) return;
			drawing.current = { ...settled(current), restoring: true };
			afterThis(() => {
				const now = drawing.current;
				if (now?.restoring !== true) return;
				show({ ...now, restoring: false });
			});
		},

		hover: (context, sample) => {
			const current = drawing.current;
			if (current === undefined || current.press !== undefined) return;
			show({ ...current, context, pointer: { at: pointOf(sample), shift: sample.shiftKey } });
		},
	};
};

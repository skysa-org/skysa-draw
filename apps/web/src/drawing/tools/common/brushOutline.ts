import type { Point } from '../../geometry.js';
import type { PointerSample, ToolBehavior, ToolContext, ToolOptions } from '../types.js';
import { createSvg, setAttributes } from '../vector/svg.js';
import { viewScale } from './view.js';

const OUTLINE_MARK = 'data-brush-outline';

const RING_MIN_PX = 6;

const ARM_PX = 4;

const PARTS = [
	['circle', 'brush-outline-halo'],
	['path', 'brush-outline-halo'],
	['circle', 'brush-outline-line'],
	['path', 'brush-outline-line'],
] as const;

const outlineOf = (overlay: SVGSVGElement): Element | null =>
	overlay.querySelector(`[${OUTLINE_MARK}]`);

const outlineIn = (overlay: SVGSVGElement): Element => {
	const found = outlineOf(overlay);
	if (found !== null) {
		if (overlay.lastElementChild !== found) overlay.append(found);
		return found;
	}
	const owner = overlay.ownerDocument;
	const outline = createSvg(owner, 'g', { [OUTLINE_MARK]: '', class: 'brush-outline' });
	outline.append(
		...PARTS.map(([name, kind]) =>
			createSvg(owner, name, { class: kind, 'vector-effect': 'non-scaling-stroke' })
		)
	);
	overlay.append(outline);
	return outline;
};

/**
 * How much of its size a tool's mark is seen across: the whole for a hard
 * one; for a soft one, where its paint is half opaque (`softEdge`).
 */
export type BrushEdge = (options: ToolOptions) => number;

const HARD: BrushEdge = () => 1;

/**
 * Where a soft brush's paint is half opaque, as a share of its size: it is
 * solid to `hardness` of its radius and fades evenly to nothing at the edge
 * (`brushEngine.ts`'s stamp, `pixels.ts`'s smudge dab), so half way between,
 * as Photoshop's Normal Brush Tip draws a soft brush.
 */
export const softEdge: BrushEdge = (options) =>
	(1 + Math.min(1, Math.max(0, Number.isFinite(options.hardness) ? options.hardness : 1))) / 2;

const diameterOf = (context: ToolContext, edge: BrushEdge): number => {
	const { size } = context.options;
	return Number.isFinite(size) && size > 0 ? size * edge(context.options) : 0;
};

const place = (outline: Element, at: Point, diameter: number, scale: number): void => {
	const arm = ARM_PX / scale;
	const ring = diameter * scale >= RING_MIN_PX;
	const cross = `M ${at.x - arm} ${at.y} H ${at.x + arm} M ${at.x} ${at.y - arm} V ${at.y + arm}`;
	Array.from(outline.children).forEach((part) => {
		if (part.localName === 'path') {
			setAttributes(part, { d: cross });
			return;
		}
		setAttributes(part, {
			cx: at.x,
			cy: at.y,
			r: diameter / 2,
			display: ring ? undefined : 'none',
		});
	});
};

const centerOf = (outline: Element): Point | undefined => {
	const circle = outline.querySelector('circle');
	const x = Number(circle?.getAttribute('cx'));
	const y = Number(circle?.getAttribute('cy'));
	return circle === null || !Number.isFinite(x) || !Number.isFinite(y) ? undefined : { x, y };
};

const hide = (context: ToolContext): void => {
	outlineOf(context.overlay)?.remove();
};

const follow = (context: ToolContext, sample: PointerSample, edge: BrushEdge): void => {
	if (sample.pointerType === 'touch') {
		hide(context);
		return;
	}
	place(
		outlineIn(context.overlay),
		{ x: sample.x, y: sample.y },
		diameterOf(context, edge),
		viewScale(context)
	);
};

/**
 * A tool with a size, with the brush's outline as its pointer: `behavior`
 * does what it does, and the outline is drawn over what it draws on the
 * overlay, as wide as `edge` says the mark is seen.
 */
export const withBrushOutline = (behavior: ToolBehavior, edge: BrushEdge = HARD): ToolBehavior => ({
	...behavior,
	begin: (context, sample) => {
		behavior.begin(context, sample);
		follow(context, sample, edge);
	},
	move: (context, sample) => {
		behavior.move(context, sample);
		follow(context, sample, edge);
	},
	end: (context, sample) => {
		behavior.end(context, sample);
		follow(context, sample, edge);
	},
	cancel: (context) => {
		behavior.cancel(context);
		hide(context);
	},
	hover: (context, sample) => {
		behavior.hover?.(context, sample);
		follow(context, sample, edge);
	},
	leave: (context) => {
		behavior.leave?.(context);
		hide(context);
	},
	optionsChanged: (context) => {
		behavior.optionsChanged?.(context);
		const outline = outlineOf(context.overlay);
		const at = outline === null ? undefined : centerOf(outline);
		if (outline === null || at === undefined) return;
		place(outline, at, diameterOf(context, edge), viewScale(context));
	},
});

import { cell } from '@skysa/storage';

import { editLayer } from '../../document/commands.js';
import { apply, type Point } from '../../geometry.js';
import type { PointerSample, ToolBehavior, ToolOptions } from '../types.js';
import { guardLayer, newElementSpace, targetLayer } from './guard.js';
import { type Attributes, createSvg, setAttributes } from './svg.js';

type StrokeSpec<P extends Point> = Readonly<{
	label: string;
	point: (sample: PointerSample, options: ToolOptions) => P;
	attributes: (options: ToolOptions) => Attributes;
	path: (points: readonly P[], options: ToolOptions) => string;
}>;

type Stroke = Readonly<{ samples: readonly PointerSample[]; preview: SVGElement }>;

export const createStrokeBehavior = <P extends Point>(spec: StrokeSpec<P>): ToolBehavior => {
	const stroke = cell<Stroke | undefined>(undefined);

	const pathOf = (samples: readonly PointerSample[], options: ToolOptions): string =>
		spec.path(
			samples.map((sample) => spec.point(sample, options)),
			options
		);

	const forget = (): void => {
		stroke.current?.preview.remove();
		stroke.current = undefined;
	};

	return {
		begin: (context, sample) => {
			forget();
			if (guardLayer(context) === undefined) return;
			const samples = [sample];
			const preview = createSvg(context.overlay.ownerDocument, 'path', {
				...spec.attributes(context.options),
				d: pathOf(samples, context.options),
			});
			context.overlay.appendChild(preview);
			stroke.current = { samples, preview };
		},

		move: (context, sample) => {
			const current = stroke.current;
			if (current === undefined) return;
			const samples = [...current.samples, sample];
			stroke.current = { ...current, samples };
			setAttributes(current.preview, { d: pathOf(samples, context.options) });
		},

		end: (context, sample) => {
			const current = stroke.current;
			if (current === undefined) return;
			const samples = [...current.samples, sample];
			forget();
			const layer = targetLayer(context);
			if (layer === undefined) return;
			const { into, transform } = newElementSpace(layer);
			const placed = samples.map((each) => ({ ...each, ...apply(into, each) }));
			const attributes: Attributes = {
				...spec.attributes(context.options),
				d: pathOf(placed, context.options),
				transform,
			};
			context.document.execute(
				editLayer(layer.id, spec.label, (g: Element) => {
					g.appendChild(createSvg(g.ownerDocument, 'path', attributes));
				})
			);
		},

		cancel: forget,
	};
};

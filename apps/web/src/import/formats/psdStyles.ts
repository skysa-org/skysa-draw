import type {
	BlendMode,
	Color,
	EffectContour,
	Layer,
	LayerEffectInnerGlow,
	LayerEffectShadow,
	LayerEffectsOuterGlow,
	LayerEffectStroke,
	UnitsValue,
} from 'ag-psd';

import type { ImportedFilter } from '../layers.js';

/** What of the layer's styles this filter draws, and whether any of them is not as Photoshop drew it. */
export type Styled = Readonly<{
	filter: ImportedFilter | undefined;
	lost: boolean;
	/** Whether any style it draws paints past the layer's own shape: a shadow, a glow, a stroke not inside it. */
	outside: boolean;
}>;

const MOST_SIZE = 250;
const MOST_DISTANCE = 1000;

/** Photoshop's global light when a file says none: 120°, from the upper left. */
export const DEFAULT_ANGLE = 120;

type Context = Readonly<{
	angle: number;
	fill: number;
	overlaid: boolean;
	graded?: boolean;
}>;

type Drawn = Readonly<{
	markup: string;
	result: string;
	reach: number;
	exact: boolean;
	outside: boolean;
	added?: boolean;
}>;

type Step = Readonly<{ markup: string; out: string }>;

const chain = (input: string, steps: readonly ((input: string) => Step)[]): Step =>
	steps.reduce<Step>(
		(sofar, step) => {
			const next = step(sofar.out);
			return { markup: sofar.markup + next.markup, out: next.out };
		},
		{ markup: '', out: input }
	);

const num = (value: number): string =>
	Number.isFinite(value) ? String(Math.round(value * 1000) / 1000 + 0) : '0';

const morph =
	(result: string, operator: 'dilate' | 'erode', radius: number) =>
	(input: string): Step =>
		radius <= 0
			? { markup: '', out: input }
			: {
					markup: `<feMorphology in="${input}" operator="${operator}" radius="${num(radius)}" result="${result}"/>`,
					out: result,
				};

const blur =
	(result: string, deviation: number) =>
	(input: string): Step =>
		deviation <= 0
			? { markup: '', out: input }
			: {
					markup: `<feGaussianBlur in="${input}" stdDeviation="${num(deviation)}" result="${result}"/>`,
					out: result,
				};

const offset =
	(result: string, dx: number, dy: number) =>
	(input: string): Step =>
		Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001
			? { markup: '', out: input }
			: {
					markup: `<feOffset in="${input}" dx="${num(dx)}" dy="${num(dy)}" result="${result}"/>`,
					out: result,
				};

const composite =
	(result: string, operator: 'in' | 'out', with_: string) =>
	(input: string): Step => ({
		markup: `<feComposite in="${input}" in2="${with_}" operator="${operator}" result="${result}"/>`,
		out: result,
	});

const inverse =
	(result: string) =>
	(input: string): Step => ({
		markup: `<feComponentTransfer in="${input}" result="${result}"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>`,
		out: result,
	});

const paint =
	(result: string, color: string, opacity: number) =>
	(input: string): Step => ({
		markup: `<feFlood flood-color="${color}" flood-opacity="${num(opacity)}" result="${result}-color"/><feComposite in="${result}-color" in2="${input}" operator="in" result="${result}"/>`,
		out: result,
	});

const faded =
	(result: string, alpha: number) =>
	(input: string): Step =>
		alpha === 1
			? { markup: '', out: input }
			: {
					markup: `<feComponentTransfer in="${input}" result="${result}"><feFuncA type="linear" slope="${num(Math.max(0, alpha))}"/></feComponentTransfer>`,
					out: result,
				};

const hex = (value: number): string =>
	Math.round(Number.isFinite(value) ? Math.min(255, Math.max(0, value)) : 0)
		.toString(16)
		.padStart(2, '0');

const colorOf = (color: Color | undefined): string | undefined => {
	if (color === undefined) return undefined;
	if ('r' in color) return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
	if ('fr' in color) return `#${hex(color.fr * 255)}${hex(color.fg * 255)}${hex(color.fb * 255)}`;
	return undefined;
};

const clamp = (value: number, most: number): number =>
	Number.isFinite(value) ? Math.min(most, Math.max(0, value)) : 0;

const pixels = (value: UnitsValue | undefined, scale: number, most: number): number =>
	clamp((value?.value ?? 0) * scale, most);

const shareOf = (value: UnitsValue | undefined): number => clamp((value?.value ?? 0) / 100, 1);

const blendsAsNormal = (mode: BlendMode | undefined, color: string): boolean =>
	mode === undefined ||
	mode === 'normal' ||
	(mode === 'multiply' && color === '#000000') ||
	(mode === 'screen' && color === '#ffffff');

const isLinear = (contour: EffectContour | undefined): boolean =>
	contour === undefined || contour.curve.every((point) => point.x === point.y);

const reachOf = (size: number, spread: number): number => size * spread + 1.5 * size * (1 - spread);

type Shadow = LayerEffectShadow;

const shadowOffset = (style: Shadow, context: Context, scale: number) => {
	const angle =
		((style.useGlobalLight === true ? context.angle : (style.angle ?? context.angle)) *
			Math.PI) /
		180;
	const distance = pixels(style.distance, scale, MOST_DISTANCE);
	return { dx: -Math.cos(angle) * distance, dy: Math.sin(angle) * distance, distance };
};

const dropShadow = (style: Shadow, name: string, context: Context, scale: number): Drawn => {
	const color = colorOf(style.color) ?? '#000000';
	const size = pixels(style.size, scale, MOST_SIZE);
	const spread = shareOf(style.choke);
	const { dx, dy, distance } = shadowOffset(style, context, scale);
	const drawn = chain('SourceAlpha', [
		morph(`${name}-spread`, 'dilate', size * spread),
		blur(`${name}-blur`, (size * (1 - spread)) / 2),
		offset(`${name}-offset`, dx, dy),
		paint(name, color, style.opacity ?? 1),
		...(style.layerConceals === false ? [] : [composite(`${name}-out`, 'out', 'SourceAlpha')]),
	]);
	return {
		markup: drawn.markup,
		result: drawn.out,
		reach: distance + reachOf(size, spread),
		exact: blendsAsNormal(style.blendMode, color) && isLinear(style.contour),
		outside: true,
	};
};

const innerShadow = (style: Shadow, name: string, context: Context, scale: number): Drawn => {
	const color = colorOf(style.color) ?? '#000000';
	const size = pixels(style.size, scale, MOST_SIZE);
	const choke = shareOf(style.choke);
	const { dx, dy, distance } = shadowOffset(style, context, scale);
	const drawn = chain('SourceAlpha', [
		inverse(`${name}-inverse`),
		morph(`${name}-choke`, 'dilate', size * choke),
		blur(`${name}-blur`, (size * (1 - choke)) / 2),
		offset(`${name}-offset`, dx, dy),
		paint(name, color, style.opacity ?? 1),
	]);
	return {
		markup: drawn.markup,
		result: drawn.out,
		reach: distance + reachOf(size, choke),
		exact: blendsAsNormal(style.blendMode, color) && isLinear(style.contour),
		outside: false,
	};
};

const plainGlow = (style: LayerEffectsOuterGlow | LayerEffectInnerGlow): boolean =>
	(style.noise ?? 0) === 0 && (style.jitter ?? 0) === 0 && isLinear(style.contour);

const rangeOf = (style: LayerEffectsOuterGlow | LayerEffectInnerGlow): number =>
	Number.isFinite(style.range) ? Math.min(1, Math.max(0.01, style.range ?? 0.5)) : 0.5;

const outerGlow = (
	style: LayerEffectsOuterGlow,
	color: string,
	name: string,
	scale: number
): Drawn => {
	const size = pixels(style.size, scale, MOST_SIZE);
	const spread = shareOf(style.choke);
	const drawn = chain('SourceAlpha', [
		morph(`${name}-spread`, 'dilate', size * spread),
		blur(`${name}-blur`, (size * (1 - spread)) / 2),
		faded(`${name}-range`, 1 / rangeOf(style)),
		paint(`${name}-paint`, color, style.opacity ?? 1),
		composite(name, 'out', 'SourceAlpha'),
	]);
	return {
		markup: drawn.markup,
		result: drawn.out,
		reach: reachOf(size, spread),
		exact: blendsAsNormal(style.blendMode, color) && plainGlow(style),
		outside: true,
	};
};

const innerGlow = (
	style: LayerEffectInnerGlow,
	color: string,
	name: string,
	scale: number
): Drawn => {
	const size = pixels(style.size, scale, MOST_SIZE);
	const choke = shareOf(style.choke);
	const steps =
		style.source === 'center'
			? [
					morph(`${name}-choke`, 'erode', size * choke),
					blur(`${name}-blur`, (size * (1 - choke)) / 2),
				]
			: [
					inverse(`${name}-inverse`),
					morph(`${name}-choke`, 'dilate', size * choke),
					blur(`${name}-blur`, (size * (1 - choke)) / 2),
				];
	const drawn = chain('SourceAlpha', [
		...steps,
		faded(`${name}-range`, 1 / rangeOf(style)),
		paint(name, color, style.opacity ?? 1),
	]);
	return {
		markup: drawn.markup,
		result: drawn.out,
		reach: reachOf(size, choke),
		exact: blendsAsNormal(style.blendMode, color) && plainGlow(style),
		outside: false,
	};
};

const stroke = (style: LayerEffectStroke, color: string, name: string, scale: number): Drawn => {
	const size = pixels(style.size, scale, MOST_SIZE);
	const position = style.position ?? 'outside';
	const ring =
		position === 'inside'
			? chain('SourceAlpha', [
					morph(`${name}-in`, 'erode', size),
					(input) => composite(`${name}-ring`, 'out', input)('SourceAlpha'),
				])
			: position === 'center'
				? chain('SourceAlpha', [
						morph(`${name}-in`, 'erode', size / 2),
						(inner) => {
							const outer = morph(`${name}-out`, 'dilate', size / 2)('SourceAlpha');
							const cut = composite(`${name}-ring`, 'out', inner)(outer.out);
							return { markup: outer.markup + cut.markup, out: cut.out };
						},
					])
				: chain('SourceAlpha', [morph(`${name}-out`, 'dilate', size)]);
	const painted = paint(name, color, style.opacity ?? 1)(ring.out);
	return {
		markup: ring.markup + painted.markup,
		result: painted.out,
		reach: position === 'inside' ? 0 : position === 'center' ? size / 2 : size,
		exact: blendsAsNormal(style.blendMode, color),
		outside: position !== 'inside',
		added: position === 'outside',
	};
};

const on = <T extends Readonly<{ enabled?: boolean }>>(
	styles: readonly T[] | undefined
): readonly T[] => (styles ?? []).filter((style) => style.enabled !== false);

const one = <T>(style: T | undefined): readonly T[] => (style === undefined ? [] : [style]);

const merge = (results: readonly string[], result?: string): string =>
	`<feMerge${result === undefined ? '' : ` result="${result}"`}>${results.map((each) => `<feMergeNode in="${each}"/>`).join('')}</feMerge>`;

const interiorOf = (insides: readonly string[], fill: number, together: boolean): Step => {
	if (insides.length === 0) return faded('content', fill)('SourceGraphic');
	const opaque = `<feComponentTransfer in="SourceGraphic" result="opaque"><feFuncA type="linear" slope="255"/></feComponentTransfer>`;
	if (together) {
		const kept = composite('interior', 'in', 'SourceAlpha')('merged');
		const fade = faded('content', fill)(kept.out);
		return {
			markup: opaque + merge(['opaque', ...insides], 'merged') + kept.markup + fade.markup,
			out: fade.out,
		};
	}
	const fade = faded('paint', fill)('opaque');
	const kept = composite('content', 'in', 'SourceAlpha')('merged');
	return {
		markup: opaque + fade.markup + merge([fade.out, ...insides], 'merged') + kept.markup,
		out: kept.out,
	};
};

const withOutsideStrokes = (content: string, strokes: readonly string[]): Step => {
	if (strokes.length === 0) return { markup: '', out: content };
	const together = strokes.length === 1 ? '' : merge(strokes, 'outside-strokes');
	const ring = composite(
		'outside-ring',
		'out',
		'SourceAlpha'
	)(strokes.length === 1 ? (strokes[0] ?? '') : 'outside-strokes');
	return {
		markup: `${together}${ring.markup}<feComposite in="${ring.out}" in2="${content}" operator="arithmetic" k2="1" k3="1" result="edged"/>`,
		out: 'edged',
	};
};

const outsidesUnder = (lines: readonly Drawn[]): boolean =>
	lines.every(
		(each, index) =>
			each.added === true || lines.slice(index).every((above) => above.added !== true)
	);

const laidOver = (line: Drawn): Step =>
	line.added === true
		? composite(`${line.result}-ring`, 'out', 'SourceAlpha')(line.result)
		: { markup: '', out: line.result };

/**
 * The layer's styles as a filter, with whether any is left out or not drawn
 * as it was; no filter where it has none the filter draws. `context.fill` is
 * the opacity the layer's own paint is drawn at inside it.
 */
export const stylesOf = (layer: Layer, context: Context): Styled => {
	const effects = layer.effects;
	if (effects === undefined || effects.disabled === true)
		return { filter: undefined, lost: false, outside: false };
	const scale = clamp(effects.scale ?? 1, 10);
	const glowOuter = on(one(effects.outerGlow)).map((style) => ({
		style,
		color: colorOf(style.color),
	}));
	const glowInner = on(one(effects.innerGlow)).map((style) => ({
		style,
		color: colorOf(style.color),
	}));
	const strokes = on(effects.stroke).map((style) => ({ style, color: colorOf(style.color) }));
	const drawsStroke = (each: (typeof strokes)[number]) =>
		(each.style.fillType ?? 'color') === 'color' && each.color !== undefined;
	const fill = clamp(context.fill, 1);
	const blendsInside = layer.blendInteriorElements === true;
	const shadows = [...on(effects.dropShadow)]
		.reverse()
		.map((style, index) => dropShadow(style, `drop-shadow-${index + 1}`, context, scale));
	const glows = glowOuter.flatMap(({ style, color }) =>
		color === undefined ? [] : [outerGlow(style, color, 'outer-glow', scale)]
	);
	const insides = [
		...glowInner.flatMap(({ style, color }) =>
			color === undefined ? [] : [innerGlow(style, color, 'inner-glow', scale)]
		),
		...[...on(effects.innerShadow)]
			.reverse()
			.map((style, index) => innerShadow(style, `inner-shadow-${index + 1}`, context, scale)),
	];
	const lines = [...strokes]
		.reverse()
		.filter(drawsStroke)
		.map((each, index) => stroke(each.style, each.color ?? '', `stroke-${index + 1}`, scale));
	const drawn = [...shadows, ...glows, ...insides, ...lines];
	const left =
		on(one(effects.bevel)).length > 0 ||
		on(one(effects.satin)).length > 0 ||
		(context.graded !== true && on(effects.gradientOverlay).length > 0) ||
		on(one(effects.patternOverlay)).length > 0 ||
		(!context.overlaid && on(effects.solidFill).length > 0) ||
		glowOuter.some(({ color }) => color === undefined) ||
		glowInner.some(({ color }) => color === undefined) ||
		!strokes.every(drawsStroke);
	if (drawn.length === 0) return { filter: undefined, lost: left, outside: false };

	const interior = interiorOf(
		insides.map((each) => each.result),
		fill,
		blendsInside
	);
	const adding = outsidesUnder(lines);
	const edged = withOutsideStrokes(
		interior.out,
		adding ? lines.filter((each) => each.added === true).map((each) => each.result) : []
	);
	const over = (adding ? lines.filter((each) => each.added !== true) : lines).map(laidOver);
	const order = [
		...shadows.map((each) => each.result),
		...glows.map((each) => each.result),
		edged.out,
		...over.map((each) => each.out),
	];
	const body = [
		...drawn.map((each) => each.markup),
		interior.markup,
		edged.markup,
		...over.map((each) => each.markup),
		merge(order),
	].join('');
	return {
		filter: { body, margin: Math.ceil(Math.max(...drawn.map((each) => each.reach)) + 2) },
		lost: left || drawn.some((each) => !each.exact),
		outside: drawn.some((each) => each.outside),
	};
};

/**
 * What an adjustment is, and SVG's own primitive for each, apart from the
 * DOM (`./adjustments.ts` has the filter in the document, and the commands
 * that set it): so that an importer writes the same filter as text, as
 * `import/layers.ts` writes a Photoshop adjustment layer
 * (docs/decisions/0006-import.md), without taking the editor's commands into
 * its chunk.
 */

export const ADJUSTMENT_KINDS = [
	'brightness',
	'contrast',
	'hue',
	'saturation',
	'blur',
	'invert',
	'grayscale',
	'shadow',
] as const;

export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];

/** How a parameter's number reads beside its slider. */
type ParameterUnit = 'percent' | 'degrees' | 'units';

export type AdjustmentParameter = Readonly<{
	/** The local name of its `draw:` attribute, and its catalog key under `layers.adjustments.parameters`. */
	name: 'amount' | 'angle' | 'radius' | 'dx' | 'dy' | 'blur' | 'opacity';
	min: number;
	max: number;
	step: number;
	/** What a new adjustment starts at. */
	initial: number;
	unit: ParameterUnit;
}>;

const percent = (initial: number, min = -100): AdjustmentParameter => ({
	name: 'amount',
	min,
	max: 100,
	step: 1,
	initial,
	unit: 'percent',
});

const length = (
	name: AdjustmentParameter['name'],
	initial: number,
	min: number
): AdjustmentParameter => ({ name, min, max: 100, step: 0.5, initial, unit: 'units' });

/** Each adjustment's parameters, in the order the panel shows them. */
export const ADJUSTMENT_PARAMETERS: Readonly<
	Record<AdjustmentKind, readonly AdjustmentParameter[]>
> = {
	brightness: [percent(0)],
	contrast: [percent(0)],
	hue: [{ name: 'angle', min: -180, max: 180, step: 1, initial: 0, unit: 'degrees' }],
	saturation: [percent(0)],
	blur: [length('radius', 4, 0)],
	invert: [percent(100, 0)],
	grayscale: [percent(100, 0)],
	shadow: [
		length('dx', 4, -100),
		length('dy', 4, -100),
		length('blur', 4, 0),
		{ ...percent(50, 0), name: 'opacity' },
	],
};

export type Adjustment = Readonly<{
	kind: AdjustmentKind;
	/** By parameter name; every parameter of the kind is here. */
	values: Readonly<Partial<Record<AdjustmentParameter['name'], number>>>;
}>;

/** What the id of a layer's own filter of adjustments starts with: `adjust-<layer id>`. */
export const ADJUSTMENT_FILTER_PREFIX = 'adjust-';

export const isAdjustmentKind = (value: string | null): value is AdjustmentKind =>
	value !== null && (ADJUSTMENT_KINDS as readonly string[]).includes(value);

export const clampTo = (parameter: AdjustmentParameter, value: number): number =>
	Math.min(parameter.max, Math.max(parameter.min, value));

/** A new adjustment of `kind`, at its parameters' starting values. */
export const newAdjustment = (kind: AdjustmentKind): Adjustment => ({
	kind,
	values: Object.fromEntries(
		ADJUSTMENT_PARAMETERS[kind].map((parameter) => [parameter.name, parameter.initial])
	),
});

/** A parameter's value, or where it starts for one not given. */
export const parameterValue = (adjustment: Adjustment, parameter: AdjustmentParameter): number =>
	adjustment.values[parameter.name] ?? parameter.initial;

/** A number as an attribute: a few places, no float noise, no `-0`. */
const written = (value: number): string => String(Number(value.toFixed(4)) + 0);

type Built = Readonly<{
	name: string;
	attributes: Readonly<Record<string, string>>;
	/** Each of red, green and blue, for a component transfer. */
	channels?: Readonly<Record<string, string>>;
}>;

const linear = (slope: number, intercept: number): Built => ({
	name: 'feComponentTransfer',
	attributes: {},
	channels: { type: 'linear', slope: written(slope), intercept: written(intercept) },
});

const saturate = (value: number): Built => ({
	name: 'feColorMatrix',
	attributes: { type: 'saturate', values: written(value) },
});

/**
 * SVG's own primitive for each adjustment, from the parameters as the panel
 * holds them: the CSS filter functions' definitions, which every browser and
 * every other tool draws alike.
 * https://drafts.fxtf.org/filter-effects/#ShorthandEquivalents
 */
const BUILD: Readonly<
	Record<AdjustmentKind, (value: (name: AdjustmentParameter['name']) => number) => Built>
> = {
	brightness: (value) => linear(1 + value('amount') / 100, 0),
	contrast: (value) => {
		const slope = 1 + value('amount') / 100;
		return linear(slope, 0.5 - 0.5 * slope);
	},
	hue: (value) => ({
		name: 'feColorMatrix',
		attributes: { type: 'hueRotate', values: written(value('angle')) },
	}),
	saturation: (value) => saturate(1 + value('amount') / 100),
	blur: (value) => ({
		name: 'feGaussianBlur',
		attributes: { stdDeviation: written(value('radius')) },
	}),
	invert: (value) => {
		const amount = value('amount') / 100;
		return {
			name: 'feComponentTransfer',
			attributes: {},
			channels: { type: 'table', tableValues: `${written(amount)} ${written(1 - amount)}` },
		};
	},
	grayscale: (value) => saturate(1 - value('amount') / 100),
	shadow: (value) => ({
		name: 'feDropShadow',
		attributes: {
			dx: written(value('dx')),
			dy: written(value('dy')),
			stdDeviation: written(value('blur')),
			'flood-color': '#000000',
			'flood-opacity': written(value('opacity') / 100),
		},
	}),
};

/** The children of a component transfer, each given the same `channels`. */
export const TRANSFER_CHANNELS = ['feFuncR', 'feFuncG', 'feFuncB'] as const;

/**
 * One adjustment as its primitive: the element's name, its `draw:`
 * parameters by local name, which the app reads back, and SVG's own
 * attributes, written from those and never read.
 */
export type AdjustmentPrimitive = Built &
	Readonly<{ kind: AdjustmentKind; parameters: readonly (readonly [string, string])[] }>;

export const primitiveOf = (adjustment: Adjustment): AdjustmentPrimitive => {
	const parameters = ADJUSTMENT_PARAMETERS[adjustment.kind];
	const value = (name: AdjustmentParameter['name']): number => {
		const parameter = parameters.find((each) => each.name === name);
		return parameter === undefined ? 0 : parameterValue(adjustment, parameter);
	};
	return {
		...BUILD[adjustment.kind](value),
		kind: adjustment.kind,
		parameters: parameters.map(
			(parameter) => [parameter.name, written(parameterValue(adjustment, parameter))] as const
		),
	};
};

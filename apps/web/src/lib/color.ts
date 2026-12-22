/** A color as a canvas holds it: four channels, each 0 to 255. */
export type Rgba = readonly [number, number, number, number];

// https://www.w3.org/TR/css-color-4/#named-colors
const NAMED_TABLE = `
aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc
bisque:ffe4c4 black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a
burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50
cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b
darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b
darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000
darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f
darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff
dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0
forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520
gray:808080 green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4
indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5
lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff
lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1
lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899
lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32
linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd
mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee
mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970
mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6
olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa
palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9
peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399
red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460
seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd
slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c
teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff
whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32
`;

const NAMED: ReadonlyMap<string, string> = new Map(
	NAMED_TABLE.trim()
		.split(/\s+/)
		.map((entry) => entry.split(':'))
		.flatMap(([name, hex]): [string, string][] =>
			name !== undefined && hex !== undefined ? [[name, hex]] : []
		)
);

const CLEAR: Rgba = [0, 0, 0, 0];

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

const CALL = /^(rgb|hsl)a?\(([^()]*)\)$/;

const VALUE = /^([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/;

const DEGREES: Readonly<Record<string, number>> = {
	deg: 1,
	grad: 0.9,
	rad: 180 / Math.PI,
	turn: 360,
};

const clamp255 = (value: number): number => Math.min(255, Math.max(0, Math.round(value)));

type Value = Readonly<{ number: number; unit: string }>;

type Triple = readonly [Value, Value, Value];

const channelOf = ({ number, unit }: Value): number =>
	clamp255(unit === '%' ? (number * 255) / 100 : number);

const alphaOf = ({ number, unit }: Value): number =>
	clamp255((unit === '%' ? number / 100 : number) * 255);

const eightDigits = (hex: string): string => {
	if (hex.length === 6) return `${hex}ff`;
	if (hex.length === 8) return hex;
	const doubled = [...hex].map((digit) => `${digit}${digit}`).join('');
	return hex.length === 3 ? `${doubled}ff` : doubled;
};

const fromHex = (hex: string): Rgba => {
	const digits = eightDigits(hex);
	const at = (i: number): number => Number.parseInt(digits.slice(i, i + 2), 16);
	return [at(0), at(2), at(4), at(6)];
};

const fraction = (percent: number): number => Math.min(1, Math.max(0, percent / 100));

// https://www.w3.org/TR/css-color-4/#hsl-to-rgb
const fromHsl = (hue: number, saturation: number, lightness: number, alpha: number): Rgba => {
	const turned = ((hue % 360) + 360) % 360;
	const reach = saturation * Math.min(lightness, 1 - lightness);
	const at = (n: number): number => {
		const k = (n + turned / 30) % 12;
		return clamp255(255 * (lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
	};
	return [at(0), at(8), at(4), alpha];
};

const OPAQUE: Value = { number: 1, unit: '' };

const valueOf = (text: string): Value | undefined => {
	const [, number, unit = ''] = VALUE.exec(text.trim()) ?? [];
	return Number.isFinite(Number(number)) ? { number: Number(number), unit } : undefined;
};

// https://www.w3.org/TR/css-color-4/#color-syntax
const argumentsOf = (text: string): readonly string[] => {
	if (text.includes(',')) return text.split(',');
	const [channels = '', ...alpha] = text.split('/');
	const three = channels.trim().split(/\s+/);
	return three.length === 3 ? [...three, ...alpha] : [];
};

const isPlain = ({ unit }: Value): boolean => unit === '' || unit === '%';

const rgbOf = ([r, g, b]: Triple, legacy: boolean, alpha: number): Rgba | undefined => {
	if (![r, g, b].every(isPlain)) return undefined;
	if (legacy && (r.unit !== g.unit || g.unit !== b.unit)) return undefined;
	return [channelOf(r), channelOf(g), channelOf(b), alpha];
};

const hslOf = ([h, s, l]: Triple, legacy: boolean, alpha: number): Rgba | undefined => {
	if (h.unit === '%' || ![s, l].every(legacy ? ({ unit }) => unit === '%' : isPlain)) {
		return undefined;
	}
	const degrees = h.number * (DEGREES[h.unit] ?? 1);
	return fromHsl(degrees, fraction(s.number), fraction(l.number), alpha);
};

/**
 * A CSS color as an SVG file writes one, as channels: a hex form, `rgb()`,
 * `hsl()`, a name or `transparent`; `undefined` for anything else, `none` and
 * `url(#…)` among them, and `currentColor`, which only its element can say
 * (`paintedColor`).
 */
export const parseColor = (css: string): Rgba | undefined => {
	const text = css.trim().toLowerCase();
	if (text === 'transparent') return CLEAR;
	const hex = HEX.exec(text)?.[1] ?? NAMED.get(text);
	if (hex !== undefined) return fromHex(hex);
	const [, kind, inside] = CALL.exec(text) ?? [];
	if (inside === undefined) return undefined;
	const given = argumentsOf(inside).map(valueOf);
	const values = given.filter((value) => value !== undefined);
	const [first, second, third, alpha = OPAQUE] = values;
	if (first === undefined || second === undefined || third === undefined) return undefined;
	if (values.length < given.length || given.length > 4 || !isPlain(alpha)) return undefined;
	const read = kind === 'rgb' ? rgbOf : hslOf;
	return read([first, second, third], inside.includes(','), alphaOf(alpha));
};

/** A color that shows nothing, `transparent` or any with no alpha, which paints as `none` does. */
export const isClear = (css: string): boolean => parseColor(css)?.[3] === 0;

const twoDigits = (value: number): string => clamp255(value).toString(16).padStart(2, '0');

/** A color as the color field shows it, `#rrggbb`; the alpha is dropped, since the field has none. */
export const toCss = (rgba: Rgba): string =>
	`#${twoDigits(rgba[0])}${twoDigits(rgba[1])}${twoDigits(rgba[2])}`;

import { parseColor, toCss } from '../../lib/color.js';

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `none`: no fill, or no stroke, as SVG spells it. */
export const isNone = (value: string): boolean => value.trim().toLowerCase() === 'none';

/** `#rgb` or `#rrggbb`, in either case: what the hex field takes. */
export const isValidHex = (value: string): boolean => HEX.test(value.trim());

/** The color as `#rrggbb`, lower case, or `undefined` for one that has no such form. */
export const toHex = (value: string): string | undefined => {
	const rgba = parseColor(value);
	return rgba?.[3] === 255 ? toCss(rgba) : undefined;
};

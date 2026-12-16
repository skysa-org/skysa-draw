/**
 * The pictures a drawing holds in its own bytes, found in its text, and the
 * text with some of them swapped for others
 * (docs/decisions/0010-the-address-and-thumbnails.md, "Thumbnails"): a raster
 * layer's picture is a base64 `data:` URL of its every pixel, megabytes of it
 * for a photo, and the library's 40 px picture of a drawing has no need of
 * them, so it is drawn from the text with each large one swapped for a small
 * stand-in.
 *
 * Read with the scanner `searchable.ts` reads with (`scan.ts`), never
 * `DOMParser`: core runs where there is none. Linear in the text however it is
 * written, never throws, and not exact about a file another tool left
 * malformed: what it finds there is fewer pictures, never a wrong one. An
 * attribute value that could be read two ways is left out: one not in quotes,
 * or whose quote never closes, or holding a reference that is not XML's own,
 * or a `<`. So is an `<image>` without a `width` and a `height` of its own,
 * whose box is its picture's size, which a smaller picture would change.
 *
 * In SVG 2 `width` and `height` are properties as well, which CSS may set
 * over the attributes, `auto` among what it may set them to, and then a
 * smaller picture draws smaller. So an `<image>` whose own `style` names a
 * width, a height or a size, or whose `style` reads two ways, is left out;
 * and in a file with any stylesheet, a `<style>` element anywhere or an
 * `xml-stylesheet` instruction, which could reach any `<image>` by a selector
 * that only a whole CSS engine could match, none is found at all. A `style`
 * on another element cannot reach an `<image>`: neither property is inherited
 * but by `inherit`, which the `<image>`'s own `style` would have to say.
 *
 * Only a picture in a `data:` URL of base64, of any type but SVG, is one: an
 * SVG is drawn at any size from the same bytes, and a picture named by any
 * other URL is not in the file.
 */

import { cell } from '@skysa/storage';

import { decodeReferences, skipped } from './document.js';
import { doctypeEnd, localName, matchedTo, NAME, pastClose, startTag, type Tag } from './scan.js';

/** A picture in the file's own bytes: where its `href`'s value is in the text, quotes not included, and the value. */
export interface EmbeddedPicture {
	/** Where the value starts in the text. */
	readonly from: number;
	/** Just past where it ends. */
	readonly to: number;
	/** The value, its references decoded. */
	readonly href: string;
}

/** Where an `<image>` names its picture: SVG 2's `href`, or the `xlink:href` an older file writes. */
const PICTURE_ATTRIBUTES: ReadonlySet<string> = new Set(['href', 'xlink:href']);

/** What else of an `<image>`'s is read: its box. */
const BOX_ATTRIBUTES: ReadonlySet<string> = new Set(['width', 'height']);

/** What in an `<image>`'s own `style` could set its box: `width`, `height`, and the logical `inline-size` and `block-size`. */
const BOX_PROPERTY = /width|height|size/i;

/** The elements whose content is code, never an element. */
const CODE: ReadonlySet<string> = new Set(['style', 'script']);

/**
 * Whether `href` is a raster picture in a `data:` URL of base64: its media
 * type, before the first comma, any but SVG, and its last parameter `base64`.
 */
const isRasterData = (href: string): boolean => {
	const comma = href.indexOf(',');
	if (comma < 0 || !/^data:/i.test(href)) return false;
	const [type = '', ...parameters] = href.slice('data:'.length, comma).split(';');
	return (
		parameters.at(-1)?.trim().toLowerCase() === 'base64' &&
		type.trim().toLowerCase() !== 'image/svg+xml'
	);
};

/** The value at `from` to `to`, where it is in quotes that close, and reads one way only; nothing where not. */
const plainValue = (text: string, from: number, to: number): string | undefined => {
	const quote = text.charAt(from - 1);
	if ((quote !== '"' && quote !== "'") || text.charAt(to) !== quote) return undefined;
	const raw = text.slice(from, to);
	if (raw.includes('<')) return undefined;
	if (!raw.includes('&')) return raw;
	const decoded = decodeReferences(raw);
	// A reference left as it was is one XML does not know, or one to no character.
	return decoded.includes('&') ? undefined : decoded;
};

/** Whether a box's side is given, as a length and not `auto`. */
const givenSide = (value: string | undefined): boolean =>
	value !== undefined && value.trim() !== '' && value.trim().toLowerCase() !== 'auto';

/**
 * The pictures in the file's own bytes whose `href` is at least `least`
 * characters (see above), in the order the text has them. None for a file
 * with none, or that is no SVG at all.
 */
export const embeddedPictures = (svg: string, least: number): readonly EmbeddedPicture[] => {
	const found: EmbeddedPicture[] = [];
	// Whether the file has a stylesheet, which could size any `<image>`.
	const styled = cell(false);

	/** The `<image>` tag read: its pictures put in `found`, where its box is its own. */
	const takeImage = (kept: Tag['kept']): void => {
		const side = (name: string): string | undefined => {
			const attribute = kept.find((one) => one.name === name);
			return attribute === undefined
				? undefined
				: plainValue(svg, attribute.from, attribute.to);
		};
		if (!givenSide(side('width')) || !givenSide(side('height'))) return;
		const style = kept.find((one) => one.name === 'style');
		if (style !== undefined) {
			const value = plainValue(svg, style.from, style.to);
			if (value === undefined || BOX_PROPERTY.test(value)) return;
		}
		kept.filter(
			(attribute) =>
				PICTURE_ATTRIBUTES.has(attribute.name) && attribute.to - attribute.from >= least
		).forEach(({ from, to }) => {
			const href = plainValue(svg, from, to);
			// eslint-disable-next-line functional/immutable-data -- built by the scan, and only read once it is done
			if (href !== undefined && isRasterData(href)) found.push({ from, to, href });
		});
	};

	/**
	 * Just past a start tag at `open`, and past its content where that is code.
	 * A `<` that starts no name is text.
	 */
	const startTagEnd = (open: number): number => {
		const nameEnd = matchedTo(NAME, svg, open + 1);
		if (nameEnd === open + 1) return open + 1;
		const name = svg.slice(open + 1, nameEnd);
		const local = localName(name);
		const image = local === 'image';
		const tag = startTag(
			svg,
			nameEnd,
			(attribute) =>
				image &&
				(PICTURE_ATTRIBUTES.has(attribute) ||
					BOX_ATTRIBUTES.has(attribute) ||
					attribute === 'style')
		);
		if (image) takeImage(tag.kept);
		if (local === 'style') styled.current = true;
		if (!tag.selfClosing && CODE.has(local)) {
			return pastClose(svg, '>', pastClose(svg, `</${name}`, tag.end));
		}
		return tag.end;
	};

	/** Just past the markup at `open`, a `<`. */
	const markupEnd = (open: number): number => {
		if (svg.startsWith('<!--', open)) return pastClose(svg, '-->', open + 4);
		if (svg.startsWith('<![CDATA[', open)) return pastClose(svg, ']]>', open + 9);
		if (svg.startsWith('<?', open)) {
			if (svg.startsWith('<?xml-stylesheet', open)) styled.current = true;
			return pastClose(svg, '?>', open + 2);
		}
		if (svg.startsWith('<!', open)) return doctypeEnd(svg, open);
		if (svg.startsWith('</', open)) return pastClose(svg, '>', open + 2);
		return startTagEnd(open);
	};

	skipped(svg, 0, (_, at) => {
		const open = svg.indexOf('<', at);
		return open === -1 ? undefined : markupEnd(open);
	});
	return styled.current ? [] : found;
};

/** A value as an attribute in either quote holds it. */
const escapeValue = (value: string): string =>
	value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&apos;');

/**
 * The text with each value at `from` to `to` swapped for `href`, escaped for
 * an attribute in either quote; the rest byte for byte as it was, and the
 * text itself where there is nothing to swap. Meant for the places
 * `embeddedPictures` gave: a place outside the text, or one that overlaps
 * another before it, is passed over.
 */
export const withPictureHrefs = (svg: string, swaps: readonly EmbeddedPicture[]): string => {
	const taken = [...swaps]
		.filter(
			({ from, to }) =>
				Number.isInteger(from) &&
				Number.isInteger(to) &&
				from >= 0 &&
				from <= to &&
				to <= svg.length
		)
		.sort((one, other) => one.from - other.from)
		.reduce<readonly EmbeddedPicture[]>(
			(kept, swap) => ((kept.at(-1)?.to ?? 0) <= swap.from ? [...kept, swap] : kept),
			[]
		);
	if (taken.length === 0) return svg;
	const pieces = taken.flatMap((swap, index) => [
		svg.slice(taken[index - 1]?.to ?? 0, swap.from),
		escapeValue(swap.href),
	]);
	return [...pieces, svg.slice(taken.at(-1)?.to ?? 0)].join('');
};

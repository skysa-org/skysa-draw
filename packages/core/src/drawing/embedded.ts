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

const PICTURE_ATTRIBUTES: ReadonlySet<string> = new Set(['href', 'xlink:href']);

const BOX_ATTRIBUTES: ReadonlySet<string> = new Set(['width', 'height']);

const BOX_PROPERTY = /width|height|size/i;

const CODE: ReadonlySet<string> = new Set(['style', 'script']);

const isRasterData = (href: string): boolean => {
	const comma = href.indexOf(',');
	if (comma < 0 || !/^data:/i.test(href)) return false;
	const [type = '', ...parameters] = href.slice('data:'.length, comma).split(';');
	return (
		parameters.at(-1)?.trim().toLowerCase() === 'base64' &&
		type.trim().toLowerCase() !== 'image/svg+xml'
	);
};

const plainValue = (text: string, from: number, to: number): string | undefined => {
	const quote = text.charAt(from - 1);
	if ((quote !== '"' && quote !== "'") || text.charAt(to) !== quote) return undefined;
	const raw = text.slice(from, to);
	if (raw.includes('<')) return undefined;
	if (!raw.includes('&')) return raw;
	const decoded = decodeReferences(raw);
	return decoded.includes('&') ? undefined : decoded;
};

const givenSide = (value: string | undefined): boolean =>
	value !== undefined && value.trim() !== '' && value.trim().toLowerCase() !== 'auto';

/**
 * The raster pictures in base64 `data:` URLs in the file's own bytes whose
 * `href` is at least `least` characters, in the order the text has them,
 * each in an `<image>` with a `width` and a `height` of its own and no
 * `style` that could set them. A value that reads two ways is left out, and
 * so is every picture in a file with a stylesheet, which could size an
 * `<image>`. None for a file with none, or that is no SVG at all.
 */
export const embeddedPictures = (svg: string, least: number): readonly EmbeddedPicture[] => {
	const found: EmbeddedPicture[] = [];
	const styled = cell(false);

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

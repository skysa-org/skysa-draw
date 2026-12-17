import { cell } from '@skysa/storage';

type PictureFormat = 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp';

export interface PictureInfo {
	readonly format: PictureFormat;
	/** Its width as drawn: a JPEG's orientation of 5 to 8 turns it a quarter. */
	readonly width: number;
	readonly height: number;
	/** More than one frame: an APNG, or a GIF or WebP that moves. */
	readonly animated: boolean;
	/** It may have pixels that are not opaque, which a copy has to keep. */
	readonly alpha: boolean;
	/** A JPEG's EXIF orientation, 1 to 8; 1, upright, where it gives none. */
	readonly orientation: number;
}

type Step<T> = Readonly<{ found: T }> | Readonly<{ next: number }> | undefined;

const walk = <T>(from: number, step: (at: number) => Step<T>): T | undefined => {
	// eslint-disable-next-line functional/no-let -- a loop, since a GIF's thousands of blocks would run a recursion out of stack
	let at = from;
	// eslint-disable-next-line functional/no-loop-statements -- a loop, since a GIF's thousands of blocks would run a recursion out of stack
	for (;;) {
		const next = step(at);
		if (next === undefined) return undefined;
		if ('found' in next) return next.found;
		if (next.next <= at) return undefined;
		at = next.next;
	}
};

const fits = (view: DataView, at: number, length: number): boolean =>
	at >= 0 && at + length <= view.byteLength;

const u8 = (view: DataView, at: number): number | undefined =>
	fits(view, at, 1) ? view.getUint8(at) : undefined;

const u16 = (view: DataView, at: number, little = false): number | undefined =>
	fits(view, at, 2) ? view.getUint16(at, little) : undefined;

const u24le = (view: DataView, at: number): number | undefined =>
	fits(view, at, 3) ? view.getUint16(at, true) + view.getUint8(at + 2) * 0x10000 : undefined;

const u32 = (view: DataView, at: number, little = false): number | undefined =>
	fits(view, at, 4) ? view.getUint32(at, little) : undefined;

const i32 = (view: DataView, at: number, little = false): number | undefined =>
	fits(view, at, 4) ? view.getInt32(at, little) : undefined;

const text = (view: DataView, at: number, length: number): string | undefined =>
	fits(view, at, length)
		? String.fromCharCode(...Array.from({ length }, (_, index) => view.getUint8(at + index)))
		: undefined;

const sized = (width: number | undefined, height: number | undefined): boolean =>
	width !== undefined && height !== undefined && width > 0 && height > 0;

const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n';
const PNG_CHUNK_LENGTH_NAME_AND_CRC = 12;
const PNG_GRAY_WITH_ALPHA = 4;
const PNG_RGBA = 6;

const png = (view: DataView): PictureInfo | undefined => {
	if (text(view, 12, 4) !== 'IHDR') return undefined;
	const width = u32(view, 16);
	const height = u32(view, 20);
	const colorType = u8(view, 25);
	if (!sized(width, height) || colorType === undefined) return undefined;
	const chunks = new Map<string, number>();
	const reached = walk(8, (at): Step<true> => {
		const length = u32(view, at);
		const type = text(view, at + 4, 4);
		if (length === undefined || type === undefined || type === 'IEND') return undefined;
		if (type === 'IDAT') return { found: true };
		chunks.set(type, at + 8);
		return { next: at + PNG_CHUNK_LENGTH_NAME_AND_CRC + length };
	});
	if (reached === undefined) return undefined;
	const control = chunks.get('acTL');
	const frames = control === undefined ? undefined : u32(view, control);
	return {
		format: 'png',
		width: width ?? 0,
		height: height ?? 0,
		animated: frames !== undefined && frames > 1,
		alpha: colorType === PNG_GRAY_WITH_ALPHA || colorType === PNG_RGBA || chunks.has('tRNS'),
		orientation: 1,
	};
};

const exifOrientation = (view: DataView, tiff: number, end: number): number | undefined => {
	const order = text(view, tiff, 2);
	const little = order === 'II' ? true : order === 'MM' ? false : undefined;
	if (little === undefined || u16(view, tiff + 2, little) !== 42) return undefined;
	const directory = u32(view, tiff + 4, little);
	const count = directory === undefined ? undefined : u16(view, tiff + directory, little);
	if (directory === undefined || count === undefined) return undefined;
	const first = tiff + directory + 2;
	const room = Math.floor((Math.min(end, view.byteLength) - first) / 12);
	const entry = Array.from(
		{ length: Math.max(0, Math.min(count, room)) },
		(_, index) => first + index * 12
	).find((at) => u16(view, at, little) === 0x0112);
	const value = entry === undefined ? undefined : u16(view, entry + 8, little);
	return value !== undefined && value >= 1 && value <= 8 ? value : undefined;
};

const startsFrame = (marker: number): boolean =>
	marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

const standsAlone = (marker: number): boolean =>
	marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);

const JPEG_MARKER = 0xff;
const JPEG_START_OF_SCAN = 0xda;
const JPEG_END_OF_IMAGE = 0xd9;
const JPEG_APP1 = 0xe1;

const jpeg = (view: DataView): PictureInfo | undefined => {
	const exif = cell<number | undefined>(undefined);
	const turn = cell<number | undefined>(undefined);
	const frameSize = cell<{ width: number; height: number } | undefined>(undefined);
	const reached = walk(2, (at): Step<true> => {
		const lead = u8(view, at);
		const marker = u8(view, at + 1);
		if (lead === undefined || marker === undefined) return undefined;
		if (lead !== JPEG_MARKER) return { found: true };
		const isFill = marker === JPEG_MARKER;
		if (isFill) return { next: at + 1 };
		if (standsAlone(marker)) return { next: at + 2 };
		if (marker === JPEG_START_OF_SCAN || marker === JPEG_END_OF_IMAGE) return { found: true };
		const length = u16(view, at + 2);
		if (length === undefined || length < 2) return undefined;
		const end = at + 2 + length;
		if (
			marker === JPEG_APP1 &&
			exif.current === undefined &&
			text(view, at + 4, 5) === 'Exif\0'
		) {
			exif.current = at;
			const orientation = exifOrientation(view, at + 10, end);
			if (orientation !== undefined) turn.current = orientation;
		}
		if (startsFrame(marker) && frameSize.current === undefined) {
			const height = u16(view, at + 5);
			const width = u16(view, at + 7);
			if (!sized(width, height)) return undefined;
			frameSize.current = { width: width ?? 0, height: height ?? 0 };
		}
		return { next: end };
	});
	const frame = frameSize.current;
	if (reached === undefined || frame === undefined) return undefined;
	const orientation = turn.current ?? 1;
	const quarterTurned = orientation >= 5;
	return {
		format: 'jpeg',
		width: quarterTurned ? frame.height : frame.width,
		height: quarterTurned ? frame.width : frame.height,
		animated: false,
		alpha: false,
		orientation,
	};
};

const colorTable = (flags: number): number => (flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0);

const pastBlocks = (view: DataView, from: number): number | undefined =>
	walk(from, (at) => {
		const size = u8(view, at);
		if (size === undefined) return undefined;
		return size === 0 ? { found: at + 1 } : { next: at + 1 + size };
	});

const GIF_EXTENSION = 0x21;
const GIF_GRAPHIC_CONTROL = 0xf9;
const GIF_IMAGE_DESCRIPTOR = 0x2c;

const gif = (view: DataView): PictureInfo | undefined => {
	const screen = { width: u16(view, 6, true), height: u16(view, 8, true) };
	const flags = u8(view, 10);
	if (!sized(screen.width, screen.height) || flags === undefined) return undefined;
	const frameCount = cell(0);
	const alpha = cell(false);
	const edges = cell<{ left: number; top: number; right: number; bottom: number } | undefined>(
		undefined
	);
	const reached = walk(13 + colorTable(flags), (at): Step<true> => {
		const introducer = u8(view, at);
		if (introducer === undefined) return undefined;
		if (introducer === GIF_EXTENSION) {
			const transparentColorFlag = (u8(view, at + 3) ?? 0) & 0x01;
			if (u8(view, at + 1) === GIF_GRAPHIC_CONTROL && transparentColorFlag === 1) {
				alpha.current = true;
			}
			const next = pastBlocks(view, at + 2);
			return next === undefined ? undefined : { next };
		}
		if (introducer === GIF_IMAGE_DESCRIPTOR) {
			const frames = frameCount.current + 1;
			frameCount.current = frames;
			if (frames > 1) return { found: true };
			const left = u16(view, at + 1, true);
			const top = u16(view, at + 3, true);
			const across = u16(view, at + 5, true);
			const down = u16(view, at + 7, true);
			const local = u8(view, at + 9);
			if (
				left === undefined ||
				top === undefined ||
				across === undefined ||
				down === undefined ||
				local === undefined
			) {
				return undefined;
			}
			edges.current = { left, top, right: left + across, bottom: top + down };
			const next = pastBlocks(view, at + 10 + colorTable(local) + 1);
			return next === undefined ? undefined : { next };
		}
		return { found: true };
	});
	const frame = edges.current;
	if (reached === undefined || frame === undefined) return undefined;
	const { left, top, right, bottom } = frame;
	const width = Math.max(screen.width ?? 0, right);
	const height = Math.max(screen.height ?? 0, bottom);
	const covered = left === 0 && top === 0 && right >= width && bottom >= height;
	return {
		format: 'gif',
		width,
		height,
		animated: frameCount.current > 1,
		alpha: alpha.current || !covered,
		orientation: 1,
	};
};

const webp = (view: DataView): PictureInfo | undefined => {
	const chunk = text(view, 12, 4);
	const still = { format: 'webp', animated: false, orientation: 1 } as const;
	if (chunk === 'VP8X') {
		const flags = u8(view, 20);
		const width = u24le(view, 24);
		const height = u24le(view, 27);
		if (flags === undefined || width === undefined || height === undefined) return undefined;
		return {
			...still,
			width: width + 1,
			height: height + 1,
			animated: (flags & 0x02) !== 0,
			alpha: (flags & 0x10) !== 0,
		};
	}
	if (chunk === 'VP8 ') {
		if (u8(view, 23) !== 0x9d || u8(view, 24) !== 0x01 || u8(view, 25) !== 0x2a)
			return undefined;
		const width = u16(view, 26, true);
		const height = u16(view, 28, true);
		if (width === undefined || height === undefined) return undefined;
		const size = { width: width & 0x3fff, height: height & 0x3fff };
		return sized(size.width, size.height) ? { ...still, ...size, alpha: false } : undefined;
	}
	if (chunk === 'VP8L') {
		const bits = u32(view, 21, true);
		if (u8(view, 20) !== 0x2f || bits === undefined) return undefined;
		return {
			...still,
			width: (bits & 0x3fff) + 1,
			height: ((bits >>> 14) & 0x3fff) + 1,
			alpha: ((bits >>> 28) & 0x01) === 1,
		};
	}
	return undefined;
};

const BMP_BITS: ReadonlySet<number> = new Set([1, 4, 8, 16, 24, 32]);

const bmp = (view: DataView): PictureInfo | undefined => {
	const header = u32(view, 14, true);
	if (header === undefined) return undefined;
	const old = header === 12;
	const width = old ? u16(view, 18, true) : i32(view, 18, true);
	const stored = old ? u16(view, 20, true) : i32(view, 22, true);
	const bits = old ? u16(view, 24, true) : u16(view, 28, true);
	const height = stored === undefined ? undefined : Math.abs(stored);
	if (
		(!old && header < 40) ||
		!sized(width, height) ||
		bits === undefined ||
		!BMP_BITS.has(bits)
	) {
		return undefined;
	}
	return {
		format: 'bmp',
		width: width ?? 0,
		height: height ?? 0,
		animated: false,
		alpha: bits === 32,
		orientation: 1,
	};
};

/**
 * What a picture's bytes say about it, or `undefined` for one this does not
 * read: SVG, AVIF, HEIC, not a picture at all, or one cut short. It is
 * handed the whole file: a GIF is walked as far as its second frame to know
 * whether it moves, a PNG as far as its data to know whether it moves or is
 * see-through, and a JPEG as far as its data to know how it is turned. One
 * that ends before then is not read, rather than taken to be still, opaque
 * or upright.
 */
export const imageInfo = (bytes: Uint8Array): PictureInfo | undefined => {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (text(view, 0, 8) === PNG_SIGNATURE) return png(view);
	if (u8(view, 0) === 0xff && u8(view, 1) === 0xd8 && u8(view, 2) === 0xff) return jpeg(view);
	const signature = text(view, 0, 6);
	if (signature === 'GIF87a' || signature === 'GIF89a') return gif(view);
	if (text(view, 0, 4) === 'RIFF' && text(view, 8, 4) === 'WEBP') return webp(view);
	if (text(view, 0, 2) === 'BM') return bmp(view);
	return undefined;
};

/** The copies made of a picture: one for a card's box, and widths for a drawing. */
export type PictureVariant = 'thumb' | 'w960' | 'w1280' | 'w1920' | 'w2560';

/**
 * The box a card or a clipboard item shows a picture in, in device pixels: a
 * card is 240 CSS px wide and its picture no more than 8rem tall, at 3×.
 */
export const THUMB_BOX = { width: 720, height: 384 } as const;

/**
 * The widths a drawing's pictures are copied at. A view is shown the first at
 * least as wide as it is in device pixels; an iPhone held upright, 1170, is
 * shown w1280.
 */
export const PICTURE_WIDTHS = [960, 1280, 1920, 2560] as const;

/**
 * The most pixels a copy is made with. A copy is drawn on a canvas, and iOS
 * draws none over 16.7 MP; a panorama or a long screenshot copied for its
 * width alone could be more.
 */
export const MAX_COPY_PIXELS = 12_000_000;

const BY_WIDTH = {
	960: 'w960',
	1280: 'w1280',
	1920: 'w1920',
	2560: 'w2560',
} as const satisfies Record<(typeof PICTURE_WIDTHS)[number], PictureVariant>;

const TOO_CLOSE_TO_ORIGINAL = 0.8;

export interface PictureVariantSize {
	readonly variant: PictureVariant;
	readonly width: number;
	readonly height: number;
}

/**
 * The copy of a picture to show for what a view wants — `'thumb'` for a
 * card's box, or a width in device pixels for a drawing — or `undefined`, to
 * show the original as it is: one that moves, which a copy would stop; or
 * one a copy would barely shrink.
 */
export const pictureVariant = (
	picture: Pick<PictureInfo, 'width' | 'height' | 'animated'>,
	want: 'thumb' | Readonly<{ width: number }>
): PictureVariantSize | undefined => {
	const { width, height } = picture;
	if (picture.animated || !(width > 0 && height > 0 && Number.isFinite(width * height))) {
		return undefined;
	}
	const step =
		want === 'thumb'
			? undefined
			: (PICTURE_WIDTHS.find((each) => each >= want.width) ?? PICTURE_WIDTHS[3]);
	const fit =
		step === undefined
			? Math.min(THUMB_BOX.width / width, THUMB_BOX.height / height)
			: step / width;
	const scale = Math.min(1, fit, Math.sqrt(MAX_COPY_PIXELS / (width * height)));
	const copy = {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
	};
	if (copy.width * copy.height >= TOO_CLOSE_TO_ORIGINAL * width * height) return undefined;
	return { variant: step === undefined ? 'thumb' : BY_WIDTH[step], ...copy };
};

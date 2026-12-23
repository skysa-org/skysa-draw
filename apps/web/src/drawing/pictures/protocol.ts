type ShrinkRequest = Readonly<{ id: number; kind: 'shrink'; href: string; most: number }>;

type EncodeRequest = Readonly<{ id: number; kind: 'encode'; bitmap: ImageBitmap }>;

export type PictureRequest = ShrinkRequest | EncodeRequest;

export type PictureReply =
	| Readonly<{ id: number; href: string }>
	| Readonly<{ id: number; error: string; bitmap?: ImageBitmap }>;

/** What the worker posts once it listens: the page posts it nothing it would want back before then. */
export type PictureHello = Readonly<{ ready: true }>;

/** Whether a message is a request, so whatever else reaches the worker is let be. */
export const isPictureRequest = (message: unknown): message is PictureRequest =>
	typeof message === 'object' &&
	message !== null &&
	'id' in message &&
	'kind' in message &&
	(message.kind === 'shrink' || message.kind === 'encode');

/**
 * The media type of a `data:` URL whose data is base64, lowercased and
 * without its parameters, empty where it names none; nothing for any other
 * `href`. Only the part before the first comma is read.
 */
export const base64TypeOf = (href: string): string | undefined => {
	const comma = href.indexOf(',');
	if (comma < 0 || !/^data:/i.test(href)) return undefined;
	const [type = '', ...parameters] = href.slice('data:'.length, comma).split(';');
	return parameters.at(-1)?.trim().toLowerCase() === 'base64'
		? type.trim().toLowerCase()
		: undefined;
};

/**
 * Whether the worker can decode the picture: a base64 `data:` URL, which it
 * reads without a fetch the page's policy would refuse, of anything but SVG,
 * which a worker has no decoder for.
 */
export const decodesInWorker = (href: string): boolean => {
	const type = base64TypeOf(href);
	return type !== undefined && type !== 'image/svg+xml';
};

type PictureBytes = Readonly<{ type: string; bytes: Uint8Array<ArrayBuffer> }>;

type FromBase64 = Readonly<{ fromBase64?: (text: string) => Uint8Array<ArrayBuffer> }>;

const decodeBase64 = (text: string): Uint8Array<ArrayBuffer> =>
	(Uint8Array as FromBase64).fromBase64?.(text) ??
	Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

/** The picture in a base64 `data:` URL; nothing for any other `href`, or for data that is not base64. */
export const pictureBytes = (href: string): PictureBytes | undefined => {
	const type = base64TypeOf(href);
	if (type === undefined) return undefined;
	try {
		return { type, bytes: decodeBase64(href.slice(href.indexOf(',') + 1)) };
	} catch {
		return undefined;
	}
};

/** A size held to `most` on its longer side, at its own aspect, a pixel at least either way. */
export const shrunkSize = (
	width: number,
	height: number,
	most: number
): Readonly<{ width: number; height: number }> => {
	const scale = most / Math.max(width, height);
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
	};
};

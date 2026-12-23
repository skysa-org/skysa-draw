import { pictureBytes, type PictureReply, type PictureRequest, shrunkSize } from './protocol.js';

/** A reply, and what posting it transfers. */
export type PictureAnswer = Readonly<{ reply: PictureReply; transfer: readonly Transferable[] }>;

type ReadsSync = new () => Readonly<{ readAsDataURL: (blob: Blob) => string }>;

const dataUrlOf = (blob: Blob): string => {
	const Reader = (globalThis as Partial<Readonly<{ FileReaderSync: ReadsSync }>>).FileReaderSync;
	if (Reader === undefined) throw new Error('there is no FileReaderSync here');
	return new Reader().readAsDataURL(blob);
};

const pngOf = async (source: ImageBitmap): Promise<string> => {
	const canvas = new OffscreenCanvas(source.width, source.height);
	const ctx = canvas.getContext('2d');
	if (ctx === null) throw new Error('there is no 2D canvas in this worker');
	ctx.drawImage(source, 0, 0);
	return dataUrlOf(await canvas.convertToBlob({ type: 'image/png' }));
};

const shrink = async (href: string, most: number): Promise<string> => {
	const picture = pictureBytes(href);
	if (picture === undefined) throw new Error('the picture is not a base64 data: URL');
	const whole = await createImageBitmap(new Blob([picture.bytes], { type: picture.type }));
	try {
		if (Math.max(whole.width, whole.height) <= most) return href;
		const size = shrunkSize(whole.width, whole.height, most);
		const small = await createImageBitmap(whole, {
			resizeWidth: size.width,
			resizeHeight: size.height,
			resizeQuality: 'high',
		});
		try {
			return await pngOf(small);
		} finally {
			small.close();
		}
	} finally {
		whole.close();
	}
};

const messageOf = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

const failed = (request: PictureRequest, error: unknown): PictureAnswer => {
	const bitmap =
		request.kind === 'encode' && request.bitmap.width > 0 ? request.bitmap : undefined;
	return bitmap === undefined
		? { reply: { id: request.id, error: messageOf(error) }, transfer: [] }
		: { reply: { id: request.id, error: messageOf(error), bitmap }, transfer: [bitmap] };
};

/** The reply to a request; never rejects. The pixels of one to encode are let go of once encoded. */
export const answerPicture = async (request: PictureRequest): Promise<PictureAnswer> => {
	try {
		if (request.kind === 'shrink') {
			const href = await shrink(request.href, request.most);
			return { reply: { id: request.id, href }, transfer: [] };
		}
		const href = await pngOf(request.bitmap);
		request.bitmap.close();
		return { reply: { id: request.id, href }, transfer: [] };
	} catch (error) {
		return failed(request, error);
	}
};

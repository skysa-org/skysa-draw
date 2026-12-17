import { searchableText, withDrawingId } from '@skysa/draw-core';
import { bytesHash } from '@skysa/storage';

export interface DigestAsked {
	/** Which request a reply answers: the page may have several waiting. */
	readonly seq: number;
	readonly text: string;
	/** The drawing's id, to be written into the text before it is digested. */
	readonly id?: string;
	/** Whether to send back a compact copy of the file, where there is one. */
	readonly compact: boolean;
}

interface WordsAsked {
	readonly seq: number;
	readonly words: true;
	readonly text: string;
}

export type DigestRequest = DigestAsked | WordsAsked;

interface DigestDone {
	readonly seq: number;
	readonly hash: string;
	readonly text?: string;
}

interface DigestFailed {
	readonly seq: number;
	readonly error: string;
}

interface WordsDone {
	readonly seq: number;
	readonly words: string;
}

export type DigestReply = DigestDone | DigestFailed | WordsDone;

/** The file a text makes: itself, or itself with the drawing's id written in. */
export const fileOf = (text: string, id: string | undefined): string =>
	id === undefined ? text : withDrawingId(text, id);

const compactCopy = (file: string, bytes: Uint8Array): string | undefined => {
	if (bytes.length !== file.length) return undefined;
	const copy = new TextDecoder().decode(bytes);
	return copy === file ? copy : undefined;
};

const digestAnswer = async ({ seq, text, id, compact }: DigestAsked): Promise<DigestReply> => {
	try {
		const file = fileOf(text, id);
		const bytes = new TextEncoder().encode(file);
		const hash = await bytesHash(bytes);
		const copy = compact ? compactCopy(file, bytes) : undefined;
		if (copy !== undefined) return { seq, hash, text: copy };
		return file === text ? { seq, hash } : { seq, hash, text: file };
	} catch (error) {
		return { seq, error: String(error) };
	}
};

/** The worker's answer to a request: a digest, or a drawing's words. */
export const answer = async (request: DigestRequest): Promise<DigestReply> => {
	if (!('words' in request)) return digestAnswer(request);
	try {
		return { seq: request.seq, words: searchableText(request.text) };
	} catch (error) {
		return { seq: request.seq, error: String(error) };
	}
};

import { isDrawingText } from '@skysa/draw-core';

import { type ImportConverter, ImportRefused } from '../formats.js';
import { textOf } from '../picture.js';

/**
 * An SVG is a drawing already (`decisions/0001-the-drawing-file.md`): its text
 * is kept as it came, byte for byte but for the id `createDrawing` writes into
 * it, and read as layers by `decisions/0003-layers.md`'s rules when it opens.
 * It is untrusted like any file from elsewhere, and the editor sanitizes it
 * as it opens it (docs/ARCHITECTURE.md §9).
 */
export const convertSvg: ImportConverter = (input) => {
	const text = textOf(input.bytes);
	return text === undefined || !isDrawingText(text)
		? Promise.reject(new ImportRefused('unreadable'))
		: Promise.resolve({ text });
};

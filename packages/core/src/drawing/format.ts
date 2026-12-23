import type { DocumentFormat } from '@skysa/storage';

import { DRAWING_EXTENSION } from '../config.js';
import { isDrawingText, readDrawingId, withDrawingId } from './document.js';

/**
 * What happens when both sides changed the same drawing (docs/ARCHITECTURE.md
 * §7, "Conflict rule (concrete)"): the copy is written beside the drawing,
 * holding the contents this builds.
 *
 * The local file exactly as it was, with a fresh `draw:id`. The id has to
 * change or the two drawings are the same drawing — the app tracks identity
 * through it, and two files claiming one id is the state the whole scheme is
 * built to avoid. `withDrawingId` rewrites the root tag and nothing else, so
 * every other byte is kept, the attributes this app knows nothing about with
 * them.
 *
 * Text that is not an SVG document has no id to share, so its copy is the
 * text as it is: nobody's drawing is claimed by it, and nothing is made up to
 * put in the user's file.
 */
export const conflictContent = (localContent: string, id: string): string =>
	isDrawingText(localContent) ? withDrawingId(localContent, id) : localContent;

/**
 * What the kit's sync engine and adapters are handed of a drawing's file. The
 * id a file claims is the root's `draw:id`; a file another tool made has none,
 * and the engine's is written into it only when the user edits it. A `.svg`
 * that is not an SVG document is held as one that will not decode is: left
 * alone, listed, never rewritten.
 */
export const DRAW_FORMAT: DocumentFormat = {
	extension: DRAWING_EXTENSION,
	mediaType: 'image/svg+xml',
	claimedId: readDrawingId,
	conflictContent,
	isDocumentText: isDrawingText,
};

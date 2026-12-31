import { createContext, useContext } from 'react';

/**
 * The drawing the editor has open, and the editor's own delete of it: what
 * a row's Delete in the library beside it goes through, so that the edits
 * not yet written are kept in what is deleted and offered back, as the
 * editor's top bar's Delete keeps them (docs/decisions/0007-folders.md).
 */
export interface OpenDrawing {
	readonly id: string;
	readonly remove: () => Promise<void>;
}

/** Given by the editor around the library it shows beside the drawing. */
export const OpenDrawingContext = createContext<OpenDrawing | undefined>(undefined);

/** The editor's open drawing, where the library is shown beside one. */
export const useOpenDrawing = (): OpenDrawing | undefined => useContext(OpenDrawingContext);

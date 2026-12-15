import type { English } from '../i18n/t.js';
import type { ImportedDrawing, ImportedDrawings, ImportLoss } from './layers.js';

/**
 * The formats a file can be opened from as a drawing of its own (§7,
 * "Import"), one entry each in `IMPORT_FORMATS`. A format says how it knows
 * its files, from their first bytes and their name, and how it turns one into
 * a drawing (`ImportedDrawing`, written by `drawingText`). Its converter is
 * loaded only when a file of it is opened, so a format that needs a library
 * of its own puts it in a chunk of its own, and the app's first load is no
 * larger for it. A format is added by writing its module under `formats/` and
 * its entry here, with its words in the catalog's `importing.formats`.
 */

/** What a format is handed: the file's bytes, and what its name and type say. */
export type ImportInput = Readonly<{
	bytes: Uint8Array;
	/** The file's name, where it has one: a blob pasted or dropped from a page may not. */
	name: string | undefined;
	/** The file's name without its extension. */
	stem: string | undefined;
	/** What the file says it is: its type, or what its extension names. */
	declared: string;
}>;

/** Why a file of a format the app knows did not open: the catalog's `importing.refused` has the words. */
export type ImportRefusal = 'unreadable' | 'too-large' | 'unsupported-version';

const REFUSALS: readonly ImportRefusal[] = ['unreadable', 'too-large', 'unsupported-version'];

/** A converter's refusal of a file of its format: `new ImportRefused('unsupported-version')`. The reason is the message. */
export class ImportRefused extends Error {
	override readonly name = 'ImportRefused';
}

/** Why a converter refused, by what it threw: a refusal's reason, or `unreadable` for anything else it met. */
export const refusalOf = (error: unknown): ImportRefusal =>
	error instanceof ImportRefused && (REFUSALS as readonly string[]).includes(error.message)
		? (error.message as ImportRefusal)
		: 'unreadable';

/**
 * A drawing's text as the file had it, for a format that is a drawing already:
 * an SVG is kept byte for byte, not read into layers and written again.
 */
export type ImportedText = Readonly<{ text: string; lost?: readonly ImportLoss[] }>;

export type ImportConverter = (
	input: ImportInput
) => Promise<ImportedDrawing | ImportedDrawings | ImportedText>;

/** A format's name in the catalog: each is a word with nothing to fill in. */
type FormatLabel = `importing.formats.${keyof English['importing']['formats']}`;

export type ImportFormat = Readonly<{
	/** The format's key, and its name's in the catalog's `importing.formats`. */
	id: string;
	label: FormatLabel;
	/** Extensions, lower case and without the dot, offered in the file picker and used where the bytes do not say. */
	extensions: readonly string[];
	/** Media types offered in the file picker. */
	types: readonly string[];
	/**
	 * Whether the bytes are this format's, by their first bytes (`head`, at
	 * least `HEAD_BYTES` of them where the file has as many) and the input's
	 * name and type. Asked in `IMPORT_FORMATS`' order, the first yes wins, so
	 * a format whose files another's would also take (an Illustrator file is
	 * a PDF) comes before it.
	 */
	detects: (head: Uint8Array, input: Omit<ImportInput, 'bytes'>) => boolean;
	/** The converter, loaded the first time a file of this format is opened. */
	load: () => Promise<ImportConverter>;
}>;

/** How many of a file's first bytes `detects` is handed. */
export const HEAD_BYTES = 1024;

/** `head` starts with `signature`, from `at`. */
export const startsWith = (head: Uint8Array, signature: readonly number[], at = 0): boolean =>
	signature.every((byte, index) => head[at + index] === byte);

/** The file's name ends in one of `extensions`, in any case. */
export const hasExtension = (name: string | undefined, extensions: readonly string[]): boolean =>
	name !== undefined &&
	extensions.some((extension) => name.toLowerCase().endsWith(`.${extension}`));

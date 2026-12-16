import { sanitizeFolderName, slugify } from '@skysa/draw-core';
import { extensionForType } from '@skysa/storage';

/**
 * A file handed to the user (docs/ARCHITECTURE.md §7, "Export"), through
 * `files/download.ts`.
 */

/** How long an export's `blob:` URL is kept before it is let go (`download`). */
export const REVOKE_AFTER_MS = 40_000;

/** A name's extension, where it is one an export is given, so `plan.png` is not saved as `plan.png.png`. */
const EXPORT_EXTENSION = /\.(?:png|jpe?g|webp|svg)$/i;

/**
 * The name the file is saved as: what the user typed, less what a file
 * system refuses, a leading dot and an export's extension typed after it;
 * the title's slug where that leaves nothing; and the extension of the type
 * the blob actually is, so a WebP a browser could only make as PNG is not
 * named `.webp`.
 */
export const fileName = (typed: string, title: string, type: string): string => {
	const stem = sanitizeFolderName(typed.trim().replace(EXPORT_EXTENSION, ''), slugify(title));
	const extension = extensionForType(type);
	return extension === undefined ? stem : `${stem}.${extension}`;
};

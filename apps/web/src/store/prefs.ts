import type { z } from 'zod';

/**
 * A row of JSON, read whatever is in it. One written by a later version, or
 * hand-edited in devtools, is a value the app cannot use, and so the same as
 * none (`undefined`) rather than an error on the way into the app.
 */
export const readJson = <T>(value: string | undefined, schema: z.ZodType<T>): T | undefined => {
	if (value === undefined) return undefined;
	try {
		const parsed = schema.safeParse(JSON.parse(value));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
};

/**
 * Every pref kept for each source, by name. `sourceKey` takes nothing else, so
 * a pref added for a source is added here, and `store/sourcePrefs.ts`, which
 * holds a source's prefs for its account and carries them to it under a new
 * id, is made to say how it merges.
 */
export const PREF_KEYS = [
	'lastOpen',
	'openFolders',
	'pinnedFolders',
	'bottomPinnedFolders',
	'pinnedDrawings',
] as const;

export type SourcePref = (typeof PREF_KEYS)[number];

/** The key of a pref kept for each source: `<name>:<connectionId>`. */
export const sourceKey = (name: SourcePref, connectionId: string): string =>
	`${name}:${connectionId}`;

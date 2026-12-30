const ENCODED = /(?:%[0-9a-f]{2})+/gi;

const decoded = (fragment: string): string =>
	fragment.replace(ENCODED, (run) => {
		try {
			return decodeURIComponent(run);
		} catch {
			return run;
		}
	});

/**
 * The ids a link's `#fragment`, given without its `#`, may name: as it is
 * written, and with its percent-encoding read, which is how a browser finds
 * `id="cé"` by `#c%C3%A9`. What is not well encoded stays as it is written.
 */
export const idsNamedBy = (fragment: string): readonly string[] => [
	...new Set([fragment, decoded(fragment)]),
];

/** `id` as a fragment that can stand in a `url()` without quotes, and in quotes of either kind. */
export const fragmentFor = (id: string): string =>
	encodeURIComponent(id).replace(
		/['()]/g,
		(character) => `%${character.charCodeAt(0).toString(16)}`
	);

declare module '@skysa/eslint-config' {
	/**
	 * Each comment in `code` that switches a `skysa/` rule off, or every rule,
	 * as `line:column message`; a file it cannot parse, or finds no
	 * configuration for, is a finding of its own. The kit ships it untyped.
	 */
	export const switchedOff: (code: string, filename: string) => readonly string[];
}

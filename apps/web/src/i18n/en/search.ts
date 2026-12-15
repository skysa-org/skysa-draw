/** The search field, and the list of drawings that drops from it (docs/decisions/0008-search.md). */
export const search = {
	/** The field's label and placeholder. */
	field: 'Search drawings',
	results: 'Search results',
	/** Over the drawings opened lately, listed while nothing is typed. */
	recent: 'Recently opened',
	searching: 'Searching…',
	noMatch: 'Nothing matches “{query}”.',
	/** More drawings matched than are listed; `{count}` is how many are. */
	limited: {
		one: 'Showing the first {count}. Add a word to narrow the search.',
		other: 'Showing the first {count}. Add a word to narrow the search.',
	},
} as const;

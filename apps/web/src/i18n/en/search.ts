/** The search field, and the list of drawings that drops from it (docs/decisions/0008-search.md). */
export const search = {
	field: 'Search drawings',
	results: 'Search results',
	recent: 'Recently opened',
	searching: 'Searching…',
	noMatch: 'Nothing matches “{query}”.',
	limited: {
		one: 'Showing the first {count}. Add a word to narrow the search.',
		other: 'Showing the first {count}. Add a word to narrow the search.',
	},
} as const;

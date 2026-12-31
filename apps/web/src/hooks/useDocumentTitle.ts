import { useEffect } from 'react';

/** Names the tab `title` after a draw in which it changed, restoring what it was on leave. */
export const useDocumentTitle = (title: string | undefined): void => {
	useEffect(() => {
		if (title === undefined) return undefined;
		const previous = document.title;
		// eslint-disable-next-line functional/immutable-data -- the tab’s name is document.title, which only an assignment sets
		document.title = title;
		return () => {
			// eslint-disable-next-line functional/immutable-data -- the tab’s name is document.title, which only an assignment sets
			document.title = previous;
		};
	}, [title]);
};

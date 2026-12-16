import type { AnyRouter } from '@tanstack/react-router';

import { fragmentOf, type Place, readPlaceHash } from '../../src/routes/-home/place.js';

/** Where the router's address says the user is, read from its hash as the app reads it. */
export const placeOf = (router: AnyRouter): Place =>
	readPlaceHash(fragmentOf(router.state.location.href));

/** The folder and the drawing the router's address names, without the source. */
export const openIn = (router: AnyRouter): Omit<Place, 'source'> => {
	const { source: _source, ...rest } = placeOf(router);
	return rest;
};

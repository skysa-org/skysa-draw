import { ApiError } from '@skysa/client';
import { messageOf } from '@skysa/draw-core';

/** A call to `apps/api`, or work that never left this device. */
export type Reached = 'server' | 'device';

class Failed extends Error {
	override readonly name = 'Failed';

	constructor(
		readonly reached: Reached,
		cause: unknown
	) {
		super(messageOf(cause), { cause });
	}
}

/**
 * Label what a call fails with. The innermost label wins: a server call made
 * inside work labeled `device` is still a server call, and an outer label must
 * not overwrite it with something else for the user to act on.
 *
 * The call itself is the argument, not the promise it returns, so that making
 * it is inside the label too. Handed a promise, the work would already have run
 * by the time this saw anything, and a caller that threw on the way to its own
 * `await` — a stubbed client, a seam raising for an argument it will not take —
 * would have that throw claimed by whatever label is outermost. Calling it in
 * a promise's executor is what turns such a throw into this label's rejection.
 */
export const failedAt = <T>(reached: Reached, work: () => Promise<T>): Promise<T> =>
	new Promise<T>((resolve) => {
		resolve(work());
	}).catch((cause: unknown) => {
		throw cause instanceof Failed ? cause : new Failed(reached, cause);
	});

/**
 * One of four true things, by how far the failure got, in words this app
 * wrote: a failure's own message is whatever the store, the browser or
 * `fetch` put in it, and is never rendered.
 *
 * The server is two, because a server that answered and a server that never did
 * are not the same thing to do about — `ApiError` is the client's word for an
 * answer it could not use (a 5xx, a body it cannot read), and anything else
 * from a call is nothing having come back at all.
 *
 * `unknown` is for a failure from neither call — something in answering one,
 * which is to say after that one had already done whatever it did. Nothing here
 * can place it, so that wording has to claim neither where it happened nor
 * whether the work landed.
 */
export const saying = (
	error: unknown,
	said: Readonly<{
		answered: string;
		unreachable: string;
		device: string;
		unknown: string;
	}>
): string => {
	if (!(error instanceof Failed)) return said.unknown;
	if (error.reached === 'device') return said.device;
	return error.cause instanceof ApiError ? said.answered : said.unreachable;
};

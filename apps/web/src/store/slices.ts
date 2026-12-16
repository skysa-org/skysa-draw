/**
 * Work over a whole library, done on the main thread a slice at a time:
 * search's index (`store/search.ts`). Done in one piece, it was a second on a
 * phone in skysa-notes (its #275), in which nothing the user did was answered.
 * Ported from skysa-notes' `store/slices.ts`
 * (docs/decisions/0008-search.md), less what only its imports use.
 */

/**
 * How long a slice holds the thread, in milliseconds. A key pressed meanwhile
 * waits for at most one slice, where it waited for the whole of the work when
 * that was one piece.
 */
export const SLICE_MS = 8;

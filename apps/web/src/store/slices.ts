/**
 * How long a slice holds the thread, in milliseconds. A key pressed meanwhile
 * waits for at most one slice, where it waited for the whole of the work when
 * that was one piece.
 */
export const SLICE_MS = 8;

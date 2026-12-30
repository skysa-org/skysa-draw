/**
 * What `start` leads to, itself included, each once, in the order it is
 * reached: `onward` says where one leads, and is asked once of each, so a
 * circle ends. A set read while it grows rather than recursion, which runs
 * out of stack over a chain of thousands.
 */
export const reached = <T>(
	start: Iterable<T>,
	onward: (each: T) => Iterable<T>
): ReadonlySet<T> => {
	const seen = new Set(start);
	seen.forEach((each) => {
		[...onward(each)].forEach((next) => seen.add(next));
	});
	return seen;
};

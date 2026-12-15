import { cell } from '@skysa/storage';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { ImportRefused } from '../formats.js';

/**
 * Which run of a PDF page an operator is in (`page.ts`): an optional content
 * group, Illustrator's layer, opens a run where none is open, and the content
 * outside any group is a run between them. Runs are counted, empty ones too,
 * so that a run is the same run in any operator list of the page: pdf.js
 * paints from a list of its own, which merges some operators of the one it
 * answers `getOperatorList` with, so an operator's place in one is not its
 * place in the other, but the marked content, which it never merges, is the
 * same in both.
 */

/** The operator list as pdf.js answers it: what each operator is, and its arguments. */
export type Operators = Readonly<{ fnArray: readonly number[]; argsArray: readonly unknown[] }>;

/** An optional content group: its name and whether it shows. */
export type ContentGroup = Readonly<{ name: string; visible: boolean }>;

/** The marked content open, innermost last, each whether it opened a run; and the run open, by its count. */
export type Marking = Readonly<{ marked: readonly boolean[]; ordinal: number }>;

export const NO_MARKING: Marking = { marked: [], ordinal: 0 };

/**
 * How deep anything nests, marked content, saved states, clips, before a file
 * is refused as too large. PDF's own limit for saved states is 28 (ISO 32000-1,
 * annex C); Illustrator nests clip groups a few dozen deep at most. Past this
 * a file is built to be costly, not drawn.
 */
export const MAX_DEPTH = 256;

/** The group a `BDC` opens, where it is an optional content group the document names. */
const groupOf = (
	args: readonly unknown[],
	groups: ReadonlyMap<string, ContentGroup>
): ContentGroup | undefined => {
	const properties: unknown = args[1];
	if (args[0] !== 'OC' || typeof properties !== 'object' || properties === null) return undefined;
	const { type, id } = properties as Readonly<{ type?: unknown; id?: unknown }>;
	return type === 'OCG' && typeof id === 'string' ? groups.get(id) : undefined;
};

/**
 * The marking after the operator; `opened` is the run it opened, a group's or
 * the one outside them, where it opened one.
 */
export const markingAfter = (
	marking: Marking,
	fn: number,
	args: readonly unknown[],
	groups: ReadonlyMap<string, ContentGroup>
): Readonly<{ marking: Marking; opened?: ContentGroup | 'outside' }> => {
	if (fn === OPS.endMarkedContent) {
		const ended = marking.marked.at(-1) === true;
		const marked = marking.marked.slice(0, -1);
		return ended
			? { marking: { marked, ordinal: marking.ordinal + 1 }, opened: 'outside' }
			: { marking: { ...marking, marked } };
	}
	if (fn !== OPS.beginMarkedContent && fn !== OPS.beginMarkedContentProps) return { marking };
	if (marking.marked.length >= MAX_DEPTH) throw new ImportRefused('too-large');
	const group = fn === OPS.beginMarkedContentProps ? groupOf(args, groups) : undefined;
	if (group === undefined || marking.marked.includes(true)) {
		return { marking: { ...marking, marked: [...marking.marked, false] } };
	}
	return {
		marking: { marked: [...marking.marked, true], ordinal: marking.ordinal + 1 },
		opened: group,
	};
};

const argumentsAt = (operators: Operators, index: number): readonly unknown[] => {
	const args: unknown = operators.argsArray[index];
	return Array.isArray(args) ? args : [];
};

/** Which run each operator of a list is in, as far as the list has been read. */
type Known = Readonly<{
	operators: Operators;
	/** How many of its operators have been read. */
	length: number;
	/** The marking after the last of them. */
	marking: Marking;
	/** The run each is in, by its count: the first `length` of them. */
	runs: Int32Array;
}>;

/** `runs` with room for `length`: grown by doubling, so a list read in chunks is copied a few times over at most. */
const roomFor = (runs: Int32Array, length: number): Int32Array => {
	if (runs.length >= length) return runs;
	const grown = new Int32Array(Math.max(length, runs.length * 2, 1024));
	grown.set(runs);
	return grown;
};

/**
 * Which run each operator of `operators` is in, read on from where `was` left
 * off where it is the same list grown, and from the start where it is another:
 * pdf.js hands its list over in chunks as it reads the page, and each operator
 * is read once.
 */
const knownRuns = (
	was: Known | undefined,
	operators: Operators,
	groups: ReadonlyMap<string, ContentGroup>
): Known => {
	const goesOn = was?.operators === operators && was.length <= operators.fnArray.length;
	const from = goesOn ? was.length : 0;
	const marking = cell(goesOn ? was.marking : NO_MARKING);
	const added = operators.fnArray.slice(from).map((fn, at) => {
		const before = marking.current.ordinal;
		marking.current = markingAfter(
			marking.current,
			fn,
			argumentsAt(operators, from + at),
			groups
		).marking;
		return before;
	});
	const runs = roomFor(goesOn ? was.runs : new Int32Array(0), from + added.length);
	runs.set(added, from);
	return { operators, length: from + added.length, marking: marking.current, runs };
};

/** The operators that paint something other than text: what is left out when a run's text is painted alone. */
const PAINTING: ReadonlySet<number> = new Set([
	OPS.shadingFill,
	OPS.paintImageXObject,
	OPS.paintInlineImageXObject,
	OPS.paintImageMaskXObject,
	OPS.paintImageMaskXObjectGroup,
	OPS.paintImageMaskXObjectRepeat,
	OPS.paintImageXObjectRepeat,
	OPS.paintInlineImageXObjectGroup,
	OPS.paintSolidColorImageMask,
	OPS.rawFillPath,
]);

const TEXT_SHOWING: ReadonlySet<number> = new Set([
	OPS.showText,
	OPS.showSpacedText,
	OPS.nextLineShowText,
	OPS.nextLineSetSpacingShowText,
]);

/**
 * For a run, by its count, whether the operator at `index` of the list pdf.js
 * paints from runs when the run's text is painted alone (its
 * `operationsFilter`): every operator that sets the state, the text of the
 * run and none other, and of the paths only those that clip, which paint
 * nothing. Which run each operator is in is read from the list it is handed,
 * once for every run, each operator once as the list grows (`knownRuns`).
 */
export const textFilters = (groups: ReadonlyMap<string, ContentGroup>) => {
	const known = cell<Known | undefined>(undefined);
	const runOf = (index: number, operators: Operators): number | undefined => {
		const was = known.current;
		const now =
			was?.operators === operators && index < was.length
				? was
				: knownRuns(was, operators, groups);
		known.current = now;
		return index < now.length ? now.runs[index] : undefined;
	};
	return (ordinal: number) =>
		(index: number, operators: Operators): boolean => {
			const fn = operators.fnArray[index];
			if (fn === undefined || PAINTING.has(fn)) return false;
			if (TEXT_SHOWING.has(fn)) return runOf(index, operators) === ordinal;
			if (fn !== OPS.constructPath) return true;
			return argumentsAt(operators, index)[0] === OPS.endPath;
		};
};

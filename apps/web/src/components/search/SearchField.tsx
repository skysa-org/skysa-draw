import { parentPath, ROOT } from '@skysa/storage';
import { type RefObject, useDeferredValue, useId, useRef, useState } from 'react';

import { t } from '../../i18n/t.js';
import { showConnection } from '../../store/connection.js';
import { useDb } from '../../store/database.js';
import { drawingRef } from '../../store/db.js';
import { useDrawingSearch, useRecentDrawings, useShowing } from '../../store/hooks.js';
import type { DrawingHit } from '../../store/search.js';
import { titleShown } from '../../store/titles.js';
import type { FoundDrawing } from '../../store/words.js';
import { usePointerMoved } from '../ui/usePointerMoved.js';
import { usePressAway } from '../ui/usePressAway.js';

/**
 * The app's search field, and its answers in a list that drops from it
 * (docs/ARCHITECTURE.md §7, "Search"; docs/decisions/0008-search.md).
 * Ported from skysa-notes' `components/shell/SearchField.tsx` (at 2e8d6a3).
 *
 * It searches every source on the device and every folder in them, so it
 * belongs to no one of them: the frame places it, in the sources bar
 * (`SourceTabs`, `PathBar`; docs/decisions/0009-the-sources-bar.md), and it
 * reads no viewport of its own. The answers hang from the field
 * rather than taking the library over, so the folder the user was in is still
 * there behind them, and choosing one is the end of the search: the drawing
 * opens, the field empties, and the list goes.
 *
 * Before anything is typed, the list is the drawings opened lately on this
 * device, under a heading that says so (`store/recentDrawings.ts`). The first
 * letter makes it the search.
 *
 * A combobox driving a listbox: the cursor stays in the field, the arrows move
 * the highlight (`aria-activedescendant`), and so does the pointer, which is
 * the list's hover, so one row is lit and it is the one Enter opens. Escape
 * empties the field and puts the list away. A press on a row is taken on
 * `mousedown`, its default prevented, so the field keeps the focus, which a
 * `pointerdown`'s does not keep; the canvas's rule of Pointer Events only is
 * the canvas's (docs/decisions/0004-the-interface.md).
 */
export interface SearchFieldProps {
	/** What is in the field. Empty means no search is open. */
	readonly query: string;
	readonly onQuery: (query: string) => void;
	/** Matches for `asked`, or `undefined` while the first are being worked out. */
	readonly results?: readonly DrawingHit[] | undefined;
	/** The drawings opened lately, newest first, listed while the field is empty. */
	readonly recent?: readonly FoundDrawing[] | undefined;
	/**
	 * The query `results` answer, where that is not `query`: a step behind it
	 * while the answers to the latest letter are worked out. The list goes by
	 * this, so it never says that nothing matches a letter nobody has asked it
	 * about yet.
	 */
	readonly asked?: string;
	/**
	 * A drawing was chosen: the drawing, not its id, since an id names one only
	 * inside its source. The field has emptied itself by the time this is called.
	 */
	readonly onChoose?: (drawing: FoundDrawing) => void;
	/** What to call a drawing's source, or `undefined` to leave it unsaid, as with only one. */
	readonly sourceName?: (connectionId: string) => string | undefined;
	/** So the key that puts the cursor in the field can, without hunting the DOM. */
	readonly fieldRef?: RefObject<HTMLInputElement | null>;
	/** After Escape has emptied the field, or a drawing was chosen. */
	readonly onDismiss?: () => void;
	/** The field took the cursor (true) or lost it (false). */
	readonly onFocusChange?: (focused: boolean) => void;
}

/** What the list says about itself, above the matches or instead of them. */
const statusFor = (query: string, results: readonly DrawingHit[] | undefined): string => {
	if (results === undefined) return t('search.searching');
	if (results.length === 0) return t('search.noMatch', { query });
	return results.length <= SEARCH_SHOWN ? '' : t('search.limited', { count: SEARCH_SHOWN });
};

/**
 * How many matches the list shows: the search's limit (`SEARCH_LIMIT` in
 * `store/search.ts`), which hands back one more so a list cut short is told
 * from one exactly this long. Written here rather than imported, since the
 * search's module is loaded only as a search opens; a test holds the two
 * equal.
 */
export const SEARCH_SHOWN = 50;

/** The matched words marked in place, with `<mark>`, which forced colours keep. */
const Excerpt = ({ hit }: { hit: DrawingHit }) => (
	<span className="search-excerpt">
		{/* The runs are one string decomposed, in order: where they sit is the only key. */}
		{hit.excerpt.map((run, index) =>
			run.hit ? (
				<mark key={`${String(index)}:${run.text}`}>{run.text}</mark>
			) : (
				<span key={`${String(index)}:${run.text}`}>{run.text}</span>
			)
		)}
	</span>
);

/** The folder a drawing is in, as a row says it: its path, or the root's name. */
const folderLabel = (drawing: FoundDrawing): string => {
	const folder = parentPath(drawing.path);
	return folder === ROOT ? t('folders.all') : folder;
};

// The highlight is an `aria-activedescendant`, so nothing scrolls it into view by itself.
const scrollNearest = (element: Element | null) => {
	element?.scrollIntoView({ block: 'nearest' });
};

const scrollers = new WeakMap<FoundDrawing, (element: Element | null) => void>();

const scrollerFor = (drawing: FoundDrawing): ((element: Element | null) => void) =>
	scrollers.get(drawing) ??
	scrollers.set(drawing, scrollNearest.bind(undefined)).get(drawing) ??
	scrollNearest;

/**
 * A drawing in the list: a match, with its excerpt, or one opened lately. The
 * row is the option, with nothing focusable in it.
 */
const Row = ({
	id,
	drawing,
	hit,
	active,
	scrollTo,
	sourceName,
	onChoose,
	onPoint,
}: {
	id: string;
	drawing: FoundDrawing;
	hit: DrawingHit | undefined;
	active: boolean;
	scrollTo: (element: Element | null) => void;
	sourceName: SearchFieldProps['sourceName'];
	onChoose: (drawing: FoundDrawing) => void;
	onPoint: (event: { clientX: number; clientY: number }) => void;
}) => (
	<li
		ref={active ? scrollTo : undefined}
		id={id}
		role="option"
		aria-selected={active}
		className={active ? 'search-result active' : 'search-result'}
		onMouseDown={(event) => {
			event.preventDefault();
			onChoose(drawing);
		}}
		onMouseMove={onPoint}
	>
		<span className="search-title">{titleShown(drawing.title)}</span>
		{/* Which source and which folder: the list crosses all of them, and two
		    drawings can share a name. */}
		<span className="search-meta">
			{[sourceName?.(drawing.connectionId), folderLabel(drawing)]
				.filter((part) => part !== undefined)
				.join(' · ')}
		</span>
		{hit !== undefined && hit.excerpt.length > 0 && <Excerpt hit={hit} />}
	</li>
);

/** What the list offers: while there is a search, its matches; before, the drawings opened lately. */
const offered = (
	query: string,
	asked: string,
	results: readonly DrawingHit[] | undefined,
	recent: readonly FoundDrawing[] | undefined
) => {
	const typed = query.trim() !== '';
	// Both: the answers are for `asked`, and an empty field is no search
	// whatever was last asked.
	const searching = typed && asked.trim() !== '';
	const hits = searching ? (results ?? []).slice(0, SEARCH_SHOWN) : [];
	const recents = typed ? [] : (recent ?? []);
	// The first letter, its answers a draw behind it: where the drawings opened
	// lately were listed, the list stays, empty, until the answers fill it.
	const waiting = typed && !searching && (recent?.length ?? 0) > 0;
	return {
		searching,
		waiting,
		hits,
		options: searching ? hits.map((hit) => hit.drawing) : recents,
	};
};

export const SearchField = ({
	query,
	onQuery,
	results,
	recent,
	onChoose,
	sourceName,
	fieldRef,
	onDismiss,
	asked = query,
	onFocusChange,
}: SearchFieldProps) => {
	const frame = useRef<HTMLDivElement>(null);
	const ownField = useRef<HTMLInputElement>(null);
	const field = fieldRef ?? ownField;
	const [open, setOpen] = useState(false);
	usePressAway(
		[frame],
		() => {
			setOpen(false);
		},
		open
	);
	const [at, setAt] = useState(0);
	const moved = usePointerMoved();
	const id = useId();

	const { searching, waiting, hits, options } = offered(query, asked, results, recent);
	// A search that matched nothing is still a list, which says so; no drawings
	// opened lately are none.
	const listed = open && (searching || waiting || options.length > 0);
	const cursor = options.length === 0 ? 0 : Math.min(at, options.length - 1);
	const active = listed ? options[cursor] : undefined;
	const optionId = (drawing: FoundDrawing) => `${id}-${drawingRef(drawing)}`;
	const scrollTo = active === undefined ? scrollNearest : scrollerFor(active);

	const close = () => {
		onQuery('');
		setOpen(false);
		setAt(0);
		onDismiss?.();
	};

	const choose = (drawing: FoundDrawing) => {
		close();
		// Put away, so a phone's keyboard goes with the list.
		field.current?.blur();
		onChoose?.(drawing);
	};

	/** Back to the top as the list comes back: Enter opens what it is on. */
	const reopen = () => {
		if (!open) setAt(0);
		setOpen(true);
	};

	return (
		<div className="search-box" ref={frame}>
			<div role="search">
				<input
					ref={field}
					type="search"
					className="search-field"
					aria-label={t('search.field')}
					placeholder={t('search.field')}
					role="combobox"
					aria-autocomplete="list"
					aria-expanded={listed}
					aria-controls={listed ? `${id}-list` : undefined}
					aria-activedescendant={active === undefined ? undefined : optionId(active)}
					value={query}
					onChange={(event) => {
						onQuery(event.target.value);
						setAt(0);
						setOpen(true);
					}}
					onFocus={() => {
						reopen();
						onFocusChange?.(true);
					}}
					onClick={reopen}
					onBlur={(event) => {
						// Not when the window lost the focus and the field kept it.
						if (!document.hasFocus() && document.activeElement === event.currentTarget)
							return;
						onFocusChange?.(false);
					}}
					onKeyDown={(event) => {
						if (event.key === 'Escape') {
							// The field's: not also a drawer's the field is in.
							event.preventDefault();
							close();
							return;
						}
						if (!listed || options.length === 0) return;
						if (event.key === 'ArrowDown') {
							event.preventDefault();
							setAt((cursor + 1) % options.length);
							return;
						}
						if (event.key === 'ArrowUp') {
							event.preventDefault();
							setAt((cursor - 1 + options.length) % options.length);
							return;
						}
						if (event.key === 'Enter' && active !== undefined) {
							event.preventDefault();
							choose(active);
						}
					}}
				/>
			</div>

			{listed && (
				<div className="search-results">
					{/* Spoken when it changes, and always here while the list is,
					    empty when there is nothing to say: a region that appears
					    with its words already in it is often not spoken. */}
					<p className="search-status" role="status">
						{searching ? statusFor(asked, results) : ''}
					</p>
					{!searching && !waiting && (
						<p className="search-heading" id={`${id}-recent`}>
							{t('search.recent')}
						</p>
					)}
					{options.length > 0 && (
						<ul
							id={`${id}-list`}
							role="listbox"
							aria-label={searching ? t('search.results') : undefined}
							aria-labelledby={searching ? undefined : `${id}-recent`}
						>
							{options.map((drawing, index) => (
								<Row
									key={drawingRef(drawing)}
									id={optionId(drawing)}
									drawing={drawing}
									hit={hits[index]}
									active={index === cursor}
									scrollTo={scrollTo}
									sourceName={sourceName}
									onChoose={choose}
									onPoint={(event) => {
										if (moved(event) && index !== cursor) setAt(index);
									}}
								/>
							))}
						</ul>
					)}
				</div>
			)}
		</div>
	);
};

/**
 * The search field with the drawings' answers, its index its own, begun as it
 * takes the cursor and let go with it (`useDrawingSearch`), and the drawings
 * opened lately read then too, less the one on screen (`showing`, a
 * `drawingRef`). The answers follow the field a step behind
 * (`useDeferredValue`), so a letter goes in at once and its matches are worked
 * out where the next can cut in.
 *
 * A drawing chosen in a source other than the one showing switches to that
 * source first, since the editor opens a drawing in the source showing; then
 * `onOpen` is told, to open it there.
 */
export const DrawingSearchField = ({
	showing,
	onOpen,
	...props
}: Omit<SearchFieldProps, 'results' | 'recent' | 'asked' | 'onFocusChange' | 'onChoose'> &
	Readonly<{
		/** The drawing on screen, as a `drawingRef`, if one is. */
		showing?: string | undefined;
		/** A drawing to open, in the source that now shows. */
		onOpen: (drawing: FoundDrawing) => void;
	}>) => {
	const db = useDb();
	const source = useShowing();
	const [focused, setFocused] = useState(false);
	const asked = useDeferredValue(props.query);
	const results = useDrawingSearch(asked, focused);
	const recent = useRecentDrawings(focused, showing);
	return (
		<SearchField
			{...props}
			results={results}
			recent={recent}
			asked={asked}
			onFocusChange={setFocused}
			onChoose={(drawing) => {
				if (drawing.connectionId === source) {
					onOpen(drawing);
					return;
				}
				// A source this device no longer has opens nothing.
				showConnection(db, drawing.connectionId).then(
					(shown) => {
						if (shown) onOpen(drawing);
					},
					() => undefined
				);
			}}
		/>
	);
};

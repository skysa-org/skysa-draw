import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
	DrawingSearchField,
	SEARCH_SHOWN,
	SearchField,
	type SearchFieldProps,
} from '../../src/components/search/SearchField.js';
import { activeConnectionId, db, LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing } from '../../src/store/drawings.js';
import { rememberRecent } from '../../src/store/recentDrawings.js';
import { type DrawingHit, SEARCH_LIMIT } from '../../src/store/search.js';
import type { FoundDrawing } from '../../src/store/words.js';

/**
 * The search field and the list that hangs from it (`SearchField`,
 * docs/decisions/0008-search.md): a combobox over a listbox, drawn alone
 * here; where the frame places it is `tests/shell/library.test.tsx`.
 */

// jsdom lays nothing out, and has no `scrollIntoView` to bring the highlight into view.
const scrolled = vi.fn();
beforeAll(() => {
	Object.defineProperty(Element.prototype, 'scrollIntoView', {
		value: scrolled,
		configurable: true,
	});
});
afterAll(() => {
	Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

const drawing = (title: string, extra: Partial<FoundDrawing> = {}): FoundDrawing => ({
	id: title,
	connectionId: 'local',
	path: `${title}.svg`,
	title,
	contentHash: title,
	dirty: 0,
	deletedLocally: 0,
	createdAt: 1,
	updatedAt: 1,
	...extra,
});

const hit = (found: FoundDrawing, excerpt: DrawingHit['excerpt'] = []): DrawingHit => ({
	drawing: found,
	excerpt,
});

/** The field, holding its own query, as the frame will. */
const Field = (props: Omit<SearchFieldProps, 'query' | 'onQuery'> & { initial?: string }) => {
	const [query, setQuery] = useState(props.initial ?? '');
	return <SearchField {...props} query={query} onQuery={setQuery} />;
};

const field = () => screen.getByRole('combobox', { name: 'Search drawings' });
const options = () => screen.queryAllByRole('option');
const optionNames = () =>
	options().map((option) => option.querySelector('.search-title')?.textContent);

describe('SearchField', () => {
	it('is a search landmark with a field at least a target tall, and no list until it is used', () => {
		render(<Field results={[]} />);
		expect(screen.getByRole('search').contains(field())).toBe(true);
		expect(field().getAttribute('aria-expanded')).toBe('false');
		expect(field().className).toBe('search-field');
		expect(screen.queryByRole('listbox')).toBeNull();
	});

	it('lists the drawings opened lately as it takes the cursor, under a heading', async () => {
		const user = userEvent.setup();
		render(<Field recent={[drawing('Yesterday'), drawing('Last week')]} />);
		await user.click(field());
		expect(screen.getByRole('listbox', { name: 'Recently opened' })).toBeDefined();
		expect(optionNames()).toEqual(['Yesterday', 'Last week']);
		expect(field().getAttribute('aria-expanded')).toBe('true');
	});

	it('lists nothing for an empty field with nothing opened lately', async () => {
		const user = userEvent.setup();
		render(<Field recent={[]} />);
		await user.click(field());
		expect(screen.queryByRole('listbox')).toBeNull();
	});

	it('lists the matches once something is typed, each with its folder and its excerpt', async () => {
		const user = userEvent.setup();
		const found = drawing('Map', { path: 'Trips/Lisbon/map.svg' });
		render(
			<Field
				recent={[drawing('Recent')]}
				results={[
					hit(found, [
						{ text: 'the ', hit: false },
						{ text: 'harbour', hit: true },
					]),
					hit(drawing('Loose')),
				]}
			/>
		);
		await user.type(field(), 'harb');
		expect(screen.getByRole('listbox', { name: 'Search results' })).toBeDefined();
		expect(optionNames()).toEqual(['Map', 'Loose']);
		expect(options()[0]?.textContent).toContain('Trips/Lisbon');
		expect(options()[1]?.textContent).toContain('All drawings');
		expect(screen.getByText('harbour').tagName).toBe('MARK');
	});

	it('names each drawing’s source where it is told how', async () => {
		const user = userEvent.setup();
		render(
			<Field
				results={[hit(drawing('Here', { connectionId: 'one' }))]}
				sourceName={(id) => (id === 'one' ? 'Dropbox' : undefined)}
			/>
		);
		await user.type(field(), 'here');
		expect(options()[0]?.textContent).toContain('Dropbox · All drawings');
	});

	it('says that it is searching, that nothing matches, or that the list was cut short', async () => {
		const user = userEvent.setup();
		const { rerender } = render(
			<SearchField query="x" onQuery={vi.fn()} results={undefined} />
		);
		await user.click(field());
		expect(screen.getByRole('status').textContent).toBe('Searching…');
		rerender(<SearchField query="x" onQuery={vi.fn()} results={[]} />);
		expect(screen.getByRole('status').textContent).toBe('Nothing matches “x”.');
		const many = Array.from({ length: SEARCH_SHOWN + 1 }, (_, n) =>
			hit(drawing(`D${String(n)}`))
		);
		rerender(<SearchField query="x" onQuery={vi.fn()} results={many} />);
		expect(options()).toHaveLength(SEARCH_SHOWN);
		expect(screen.getByRole('status').textContent).toBe(
			`Showing the first ${String(SEARCH_SHOWN)}. Add a word to narrow the search.`
		);
	});

	it('shows as many as the search hands back less the one that says there are more', () => {
		expect(SEARCH_SHOWN).toBe(SEARCH_LIMIT);
	});

	it('says nothing of a letter the answers have not caught up with', async () => {
		const user = userEvent.setup();
		render(
			<SearchField
				query="ha"
				asked=""
				onQuery={vi.fn()}
				results={[]}
				recent={[drawing('R')]}
			/>
		);
		await user.click(field());
		expect(screen.getByRole('status').textContent).toBe('');
		expect(options()).toHaveLength(0);
	});

	it('moves the highlight with the arrows, round the ends, and opens it with Enter', async () => {
		const user = userEvent.setup();
		const onChoose = vi.fn();
		const onDismiss = vi.fn();
		render(
			<Field
				results={[hit(drawing('One')), hit(drawing('Two')), hit(drawing('Three'))]}
				onChoose={onChoose}
				onDismiss={onDismiss}
			/>
		);
		await user.type(field(), 't');
		const selected = () =>
			options()
				.filter((option) => option.getAttribute('aria-selected') === 'true')
				.map((option) => option.querySelector('.search-title')?.textContent);
		expect(selected()).toEqual(['One']);
		expect(field().getAttribute('aria-activedescendant')).toBe(options()[0]?.id);
		await user.keyboard('{ArrowDown}{ArrowDown}');
		expect(selected()).toEqual(['Three']);
		expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest' });
		await user.keyboard('{ArrowDown}');
		expect(selected()).toEqual(['One']);
		await user.keyboard('{ArrowUp}');
		expect(selected()).toEqual(['Three']);
		await user.keyboard('{Enter}');
		expect(onChoose).toHaveBeenCalledWith(drawing('Three'));
		expect(onDismiss).toHaveBeenCalledTimes(1);
		expect((field() as HTMLInputElement).value).toBe('');
		expect(screen.queryByRole('listbox')).toBeNull();
	});

	it('empties the field and puts the list away with Escape', async () => {
		const user = userEvent.setup();
		const onChoose = vi.fn();
		render(<Field results={[hit(drawing('One'))]} onChoose={onChoose} />);
		await user.type(field(), 'one');
		expect(options()).toHaveLength(1);
		await user.keyboard('{Escape}');
		expect((field() as HTMLInputElement).value).toBe('');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(document.activeElement).toBe(field());
		expect(onChoose).not.toHaveBeenCalled();
	});

	it('opens a row pressed, keeping the cursor in the field until then', async () => {
		const user = userEvent.setup();
		const onChoose = vi.fn();
		render(<Field results={[hit(drawing('One')), hit(drawing('Two'))]} onChoose={onChoose} />);
		await user.type(field(), 'o');
		await user.click(screen.getByText('Two'));
		expect(onChoose).toHaveBeenCalledWith(drawing('Two'));
	});

	it('puts the list away at a press outside it, and back as the field is pressed', async () => {
		const user = userEvent.setup();
		render(
			<>
				<button type="button">Elsewhere</button>
				<Field recent={[drawing('Recent')]} />
			</>
		);
		await user.click(field());
		expect(options()).toHaveLength(1);
		await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
		expect(screen.queryByRole('listbox')).toBeNull();
		await user.click(field());
		expect(options()).toHaveLength(1);
	});

	it('brings the highlight into view again where new results come under it, and not at every render', async () => {
		const user = userEvent.setup();
		const first = [hit(drawing('Map')), hit(drawing('Loose'))];
		const { rerender } = render(<Field results={first} />);
		await user.type(field(), 'm');
		const times = scrolled.mock.calls.length;
		rerender(<Field results={first} />);
		expect(scrolled.mock.calls.length).toBe(times);

		rerender(<Field results={[hit(drawing('Map')), hit(drawing('Moor'))]} />);
		expect(scrolled.mock.calls.length).toBe(times + 1);
	});
});

describe('DrawingSearchField', () => {
	it('answers from every drawing on the device, and opens one of another source there', async () => {
		const user = userEvent.setup();
		const here = await createDrawing(db, { title: 'Lighthouse sketch' });
		await db.syncState.put({ connectionId: 'c1', clientId: 'test' });
		await db.drawings.put({
			...here,
			id: 'other',
			connectionId: 'c1',
			path: 'Coast/lighthouse.svg',
			title: 'Lighthouse plan',
		});
		const onOpen = vi.fn();
		render(<Searching onOpen={onOpen} />);
		await user.type(field(), 'lighthouse');
		await waitFor(() => {
			expect(optionNames().sort()).toEqual(['Lighthouse plan', 'Lighthouse sketch']);
		});
		const plan = options().findIndex((option) => option.textContent.includes('plan'));
		await act(async () => {
			await user.keyboard(plan === 0 ? '{Enter}' : '{ArrowDown}{Enter}');
		});
		await waitFor(() => {
			expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'other' }));
		});
		expect(await activeConnectionId(db)).toBe('c1');
	});

	it('lists the drawings opened lately but the one on screen, as it takes the cursor', async () => {
		const user = userEvent.setup();
		const one = await createDrawing(db, { title: 'One' });
		const two = await createDrawing(db, { title: 'Two' });
		await rememberRecent(db, LOCAL_CONNECTION_ID, one.id);
		await rememberRecent(db, LOCAL_CONNECTION_ID, two.id);
		render(
			<Searching onOpen={vi.fn()} showing={JSON.stringify([LOCAL_CONNECTION_ID, two.id])} />
		);
		await user.click(field());
		await waitFor(() => {
			expect(optionNames()).toEqual(['One']);
		});
	});
});

/** The field with the store's answers, holding its own query. */
const Searching = (props: { onOpen: (drawing: FoundDrawing) => void; showing?: string }) => {
	const [query, setQuery] = useState('');
	return <DrawingSearchField {...props} query={query} onQuery={setQuery} />;
};

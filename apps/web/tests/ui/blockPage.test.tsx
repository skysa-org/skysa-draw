import { fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { Cover } from '../../src/components/ui/Cover.js';

const Blocking = ({ name }: { name: string }) => {
	const button = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		button.current?.focus();
	}, []);
	return (
		<Cover className="cover" blocks>
			<button ref={button} type="button">
				{name}
			</button>
		</Cover>
	);
};

const Page = ({ covers }: { covers: readonly string[] }) => (
	<>
		<button type="button">the drawing</button>
		{covers.map((name) => (
			<Blocking key={name} name={name} />
		))}
	</>
);

describe('the page blocked behind a cover', () => {
	it('stacks: a second cover is not blocked by the first, and the page is let go only once the last goes', async () => {
		const heard = vi.fn();
		window.addEventListener('keydown', heard);
		onTestFinished(() => {
			window.removeEventListener('keydown', heard);
		});
		const page = () => screen.getByRole('button', { name: 'the drawing' });
		const blocked = (element: Element) => element.closest('[inert]') !== null;
		const view = render(<Page covers={[]} />);
		page().focus();

		view.rerender(<Page covers={['settling']} />);
		view.rerender(<Page covers={['settling', 'out of date']} />);
		const later = document.body.appendChild(document.createElement('div'));
		onTestFinished(() => {
			later.remove();
		});
		await vi.waitFor(() => {
			expect(later.hasAttribute('inert')).toBe(true);
		});

		expect(blocked(page())).toBe(true);
		expect(blocked(screen.getByRole('button', { name: 'settling' }))).toBe(false);
		expect(blocked(screen.getByRole('button', { name: 'out of date' }))).toBe(false);

		view.rerender(<Page covers={['settling']} />);
		expect(blocked(page())).toBe(true);
		fireEvent.keyDown(page(), { key: 'z' });
		expect(heard).not.toHaveBeenCalled();

		view.rerender(<Page covers={[]} />);
		expect(blocked(page())).toBe(false);
		fireEvent.keyDown(page(), { key: 'z' });
		expect(heard).toHaveBeenCalledOnce();
		expect(document.activeElement).toBe(page());
	});

	it('stacks covers that come in the one commit, neither blocked by the other', () => {
		const blocked = (name: string) =>
			screen.getByRole('button', { name }).closest('[inert]') !== null;
		const view = render(<Page covers={[]} />);

		view.rerender(<Page covers={['out of date', 'settling']} />);

		expect(blocked('the drawing')).toBe(true);
		expect(blocked('out of date')).toBe(false);
		expect(blocked('settling')).toBe(false);
		view.rerender(<Page covers={['settling']} />);
		expect(blocked('settling')).toBe(false);
	});
});

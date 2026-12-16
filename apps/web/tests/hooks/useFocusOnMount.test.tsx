import { render, screen } from '@testing-library/react';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useFocusOnMount } from '../../src/hooks/useFocusOnMount.js';

type Options = NonNullable<Parameters<typeof useFocusOnMount>[1]>;

const Field = ({ options }: Readonly<{ options?: Options }>) => {
	const ref = useRef<HTMLInputElement>(null);
	useFocusOnMount(ref, options);
	return <input aria-label="Name" ref={ref} defaultValue="Untitled" />;
};

const Box = ({ options, children }: Readonly<{ options?: Options; children?: ReactNode }>) => {
	const ref = useRef<HTMLDivElement>(null);
	useFocusOnMount(ref, options);
	return (
		<div ref={ref} tabIndex={-1} aria-label="Box" role="group">
			<button type="button">First</button>
			<button type="button">Second</button>
			{children}
		</div>
	);
};

describe('useFocusOnMount', () => {
	it('focuses its element as it appears', () => {
		render(<Field />);
		expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }));
	});

	it('selects a field’s text when asked', () => {
		render(<Field options={{ select: true }} />);
		const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
		expect(document.activeElement).toBe(field);
		expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'Untitled'.length]);
	});

	it('focuses nothing while not enabled', () => {
		render(<Field options={{ enabled: false }} />);
		expect(document.activeElement).toBe(document.body);
	});

	it('focuses what `pick` picks, and nothing where it picks none', () => {
		const { unmount } = render(
			<Box
				options={{ pick: (root) => root.querySelector<HTMLElement>('button:last-of-type') }}
			/>
		);
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Second' }));
		unmount();
		render(<Box options={{ pick: () => null }} />);
		expect(document.activeElement).toBe(document.body);
	});

	it('leaves the focus where it is already inside, with `unlessInside`', () => {
		const Inner = () => {
			const ref = useRef<HTMLButtonElement>(null);
			useFocusOnMount(ref);
			return (
				<button type="button" ref={ref}>
					Inner
				</button>
			);
		};
		render(
			<Box options={{ unlessInside: true }}>
				<Inner />
			</Box>
		);
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Inner' }));
	});

	it('focuses again when `on` changes, and only then', () => {
		const { rerender } = render(<Box options={{ on: 1 }} />);
		const box = screen.getByRole('group', { name: 'Box' });
		expect(document.activeElement).toBe(box);
		screen.getByRole('button', { name: 'First' }).focus();
		rerender(<Box options={{ on: 1 }} />);
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'First' }));
		rerender(<Box options={{ on: 2 }} />);
		expect(document.activeElement).toBe(box);
	});

	it('focuses after a parent’s layout work of the same commit', () => {
		const seen = vi.fn();
		const Parent = ({ children }: Readonly<{ children: ReactNode }>) => {
			useLayoutEffect(() => {
				seen(document.activeElement);
			}, []);
			return <div>{children}</div>;
		};
		render(
			<Parent>
				<Field />
			</Parent>
		);
		expect(seen).toHaveBeenCalledWith(document.body);
		expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }));
	});
});

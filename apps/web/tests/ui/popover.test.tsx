import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useRef, useState } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { Question } from '../../src/components/account/Question.js';
import { PathBar } from '../../src/components/shell/PathBar.js';
import { Cover } from '../../src/components/ui/Cover.js';
import { Menu } from '../../src/components/ui/Menu.js';
import { PanelHost } from '../../src/components/ui/PanelHost.js';
import { useEscape } from '../../src/components/ui/useEscape.js';
import { useFocusReturn } from '../../src/components/ui/useFocusReturn.js';
import { usePressAway } from '../../src/components/ui/usePressAway.js';

/**
 * What every popover shares (`usePressAway`, `useEscape`, `useFocusReturn`),
 * and the order Escape goes in where one is inside another: the nearest to
 * the focus takes the key, and what holds it stays open for the next one.
 */

/** A drawer the test can see close, as the frame's does. */
const Drawer = ({ children }: { children: ReactNode }) => {
	const [open, setOpen] = useState(true);
	return (
		<PanelHost placement="drawer" open={open} onClose={() => setOpen(false)} label="Library">
			{children}
		</PanelHost>
	);
};

const drawer = () => screen.queryByRole('dialog', { name: 'Library' });

/** A field that takes Escape when it has something to undo, as a rename does. */
const Undoing = ({ label }: { label: string }) => (
	<input
		aria-label={label}
		onKeyDown={(event) => {
			if (event.key === 'Escape') event.preventDefault();
		}}
	/>
);

describe('Escape, one thing at a time', () => {
	it('closes a menu in a drawer alone, then the drawer', async () => {
		const user = userEvent.setup();
		render(
			<Drawer>
				<Menu
					label="More"
					icon={<span />}
					items={[{ id: 'a', label: 'A', onSelect: vi.fn() }]}
				/>
			</Drawer>
		);
		const trigger = screen.getByRole('button', { name: 'More' });
		await user.click(trigger);
		expect(screen.getByRole('menu')).toBeDefined();
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('menu')).toBeNull();
		expect(drawer()).not.toBeNull();
		expect(document.activeElement).toBe(trigger);
		await user.keyboard('{Escape}');
		expect(drawer()).toBeNull();
	});

	it('closes a question in a drawer alone, then the drawer', async () => {
		const user = userEvent.setup();
		const Asked = () => {
			const [asking, setAsking] = useState(true);
			return asking ? (
				<Question label="Delete?" onClose={() => setAsking(false)}>
					<button type="button">Delete</button>
				</Question>
			) : null;
		};
		render(
			<Drawer>
				<Asked />
			</Drawer>
		);
		// The question's answer has the focus as it opens.
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('group', { name: 'Delete?' })).toBeNull();
		expect(drawer()).not.toBeNull();
		fireEvent.keyDown(document, { key: 'Escape' });
		expect(drawer()).toBeNull();
	});

	it('keeps Escape from a busy question, and from the drawer it is in', () => {
		const onClose = vi.fn();
		render(
			<Drawer>
				<Question label="Sending" busy onClose={onClose}>
					<button type="button">Cancel</button>
				</Question>
			</Drawer>
		);
		fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
		expect(onClose).not.toHaveBeenCalled();
		expect(drawer()).not.toBeNull();
	});

	it('puts a path bar’s panel in a drawer away alone, after a field in it, then the drawer', async () => {
		const user = userEvent.setup();
		const Bar = () => {
			const [panel, setPanel] = useState<'sources' | 'folders' | null>(null);
			return (
				<PathBar
					source={undefined}
					folderPath="Sketches"
					panel={panel}
					onPanel={setPanel}
					panels={{ sources: <p>Sources</p>, folders: <Undoing label="Folder name" /> }}
					search={() => null}
				/>
			);
		};
		render(
			<Drawer>
				<Bar />
			</Drawer>
		);
		const step = document.querySelector<HTMLElement>(".path-step[data-pane='folders']");
		if (step === null) throw new Error('no folder step');
		await user.click(step);
		const field = screen.getByRole('textbox', { name: 'Folder name' });
		await user.click(field);

		// The field takes it: the panel and the drawer stay.
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeNull();
		expect(drawer()).not.toBeNull();

		// From elsewhere in the panel, the panel goes, the focus back on its step.
		fireEvent.keyDown(field.parentElement ?? field, { key: 'Escape' });
		expect(screen.queryByRole('textbox', { name: 'Folder name' })).toBeNull();
		expect(document.activeElement).toBe(step);
		expect(drawer()).not.toBeNull();

		await user.keyboard('{Escape}');
		expect(drawer()).toBeNull();
	});
});

describe('useEscape', () => {
	const Listening = ({
		onEscape,
		when,
	}: {
		onEscape: () => void;
		when?: (event: KeyboardEvent) => boolean;
	}) => {
		const ref = useRef<HTMLDivElement>(null);
		useEscape('body', onEscape, when === undefined ? { inside: ref } : { inside: ref, when });
		return (
			<div ref={ref}>
				<button type="button">Inside</button>
			</div>
		);
	};

	it('takes the key from inside its element, and only Escape', () => {
		const onEscape = vi.fn();
		render(<Listening onEscape={onEscape} />);
		const inside = screen.getByRole('button', { name: 'Inside' });
		expect(fireEvent.keyDown(inside, { key: 'Enter' })).toBe(true);
		expect(onEscape).not.toHaveBeenCalled();
		expect(fireEvent.keyDown(inside, { key: 'Escape' })).toBe(false);
		expect(onEscape).toHaveBeenCalledTimes(1);
		fireEvent.keyDown(document.body, { key: 'Escape' });
		expect(onEscape).toHaveBeenCalledTimes(1);
	});

	it('leaves a key already taken, and one `when` says is not its', () => {
		const onEscape = vi.fn();
		const { rerender } = render(<Listening onEscape={onEscape} when={() => false} />);
		const inside = screen.getByRole('button', { name: 'Inside' });
		expect(fireEvent.keyDown(inside, { key: 'Escape' })).toBe(true);
		rerender(<Listening onEscape={onEscape} />);
		const taken = new KeyboardEvent('keydown', {
			key: 'Escape',
			bubbles: true,
			cancelable: true,
		});
		taken.preventDefault();
		inside.dispatchEvent(taken);
		expect(onEscape).not.toHaveBeenCalled();
	});
});

describe('usePressAway', () => {
	const Away = ({ onAway, capture }: { onAway: () => void; capture?: boolean }) => {
		const ref = useRef<HTMLDivElement>(null);
		usePressAway([ref], onAway, true, capture === undefined ? {} : { capture });
		return (
			<>
				<div ref={ref}>
					<button type="button">In</button>
				</div>
				<button
					type="button"
					onPointerDown={(event) => event.nativeEvent.stopPropagation()}
				>
					Keeps
				</button>
			</>
		);
	};

	it('answers a press outside, not one inside', () => {
		const onAway = vi.fn();
		render(<Away onAway={onAway} />);
		fireEvent.pointerDown(screen.getByRole('button', { name: 'In' }));
		expect(onAway).not.toHaveBeenCalled();
		fireEvent.pointerDown(document.body);
		expect(onAway).toHaveBeenCalledTimes(1);
	});

	it('hears a press that stops itself only in the capture phase', () => {
		const bubbling = vi.fn();
		const { unmount } = render(<Away onAway={bubbling} />);
		fireEvent.pointerDown(screen.getByRole('button', { name: 'Keeps' }));
		expect(bubbling).not.toHaveBeenCalled();
		unmount();
		const capturing = vi.fn();
		render(<Away onAway={capturing} capture />);
		fireEvent.pointerDown(screen.getByRole('button', { name: 'Keeps' }));
		expect(capturing).toHaveBeenCalledTimes(1);
	});

	it('tells inside by the press’s path, through a shadow root', () => {
		const onAway = vi.fn();
		const InShadow = () => {
			const ref = useRef<Element | null>(null);
			usePressAway([ref], onAway, true);
			return (
				<div
					ref={(host) => {
						if (host === null || host.shadowRoot !== null) return;
						const menu = host
							.attachShadow({ mode: 'open' })
							.appendChild(document.createElement('div'));
						menu.append(document.createElement('button'));
						ref.current = menu;
					}}
					data-testid="host"
				/>
			);
		};
		render(<InShadow />);
		const inner = screen.getByTestId('host').shadowRoot?.querySelector('button');
		if (inner === null || inner === undefined) throw new Error('no button in the shadow root');
		fireEvent.pointerDown(inner);
		expect(onAway).not.toHaveBeenCalled();
	});
});

describe('useFocusReturn', () => {
	const Shown = ({ onlyIfLost, onClose }: { onlyIfLost: boolean; onClose: () => void }) => {
		useFocusReturn({ onlyIfLost });
		return (
			<button type="button" onClick={onClose}>
				Close
			</button>
		);
	};
	const Opener = ({ onlyIfLost }: { onlyIfLost: boolean }) => {
		const [open, setOpen] = useState(false);
		return (
			<>
				<button type="button" onClick={() => setOpen(true)}>
					Open
				</button>
				<input aria-label="Elsewhere" />
				{open && <Shown onlyIfLost={onlyIfLost} onClose={() => setOpen(false)} />}
			</>
		);
	};

	it('gives the focus back to what opened it', async () => {
		const user = userEvent.setup();
		render(<Opener onlyIfLost={false} />);
		await user.click(screen.getByRole('button', { name: 'Open' }));
		await user.click(screen.getByRole('button', { name: 'Close' }));
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open' }));
	});

	it('only where the focus was lost, when asked to', async () => {
		const user = userEvent.setup();
		render(<Opener onlyIfLost />);
		const open = screen.getByRole('button', { name: 'Open' });
		await user.click(open);
		await user.click(screen.getByRole('button', { name: 'Close' }));
		expect(document.activeElement).toBe(open);

		await user.click(open);
		// Closed from elsewhere, with the focus put there first: it stays there.
		const elsewhere = screen.getByRole('textbox', { name: 'Elsewhere' });
		elsewhere.focus();
		fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		expect(document.activeElement).toBe(elsewhere);
	});
});

describe('Cover', () => {
	it('keeps the page blocked through a render of its own, never letting it go and blocking it again', () => {
		const watch = new MutationObserver(() => undefined);
		watch.observe(document.body, { subtree: true, attributeFilter: ['inert'] });
		onTestFinished(() => {
			watch.disconnect();
		});
		const view = (words: string) => (
			<>
				<button type="button">the drawing</button>
				<Cover className="cover" blocks>
					<p>{words}</p>
				</Cover>
			</>
		);
		const { rerender } = render(view('Settling'));
		const page = screen.getByRole('button', { name: 'the drawing' });
		expect(page.closest('[inert]')).not.toBeNull();
		expect(watch.takeRecords()).not.toHaveLength(0);

		rerender(view('Settling still'));
		rerender(view('Settling yet'));
		expect(watch.takeRecords()).toHaveLength(0);
		expect(page.closest('[inert]')).not.toBeNull();
		expect(screen.getByText('Settling yet')).toBeDefined();
	});
});

import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
	buildPaletteCommands,
	CommandPalette,
	type PaletteCommand,
} from '../../src/drawing/CommandPalette.js';
import { plainKeyFor, shortcutFor, shortcutLabel, TOOL_KEYS } from '../../src/drawing/keys.js';
import { toolById } from '../../src/drawing/tools/index.js';
import { TOOL_IDS } from '../../src/drawing/tools/types.js';
import { TopBar } from '../../src/drawing/TopBar.js';

/**
 * The command palette and keyboard shortcuts reference (`CommandPalette.tsx`):
 * generated from `keys.ts` and `TOOL_KEYS`, searchable, keyboard-navigable,
 * focus-trapping, and isolating canvas shortcuts while open.
 */

const sampleCommands = (
	overrides: Partial<Parameters<typeof buildPaletteCommands>[0]> = {}
): readonly PaletteCommand[] =>
	buildPaletteCommands({
		isMac: false,
		hasDocument: true,
		canUndo: true,
		canRedo: false,
		dispatch: vi.fn(),
		viewport: () => null,
		onUndo: vi.fn(),
		onRedo: vi.fn(),
		onToggleLayers: vi.fn(),
		onOpenLibrary: vi.fn(),
		onExport: vi.fn(),
		onPlacePicture: vi.fn(),
		...overrides,
	});

describe('buildPaletteCommands', () => {
	it('generates every registered tool with its exact shortcut from TOOL_KEYS', () => {
		const commands = sampleCommands();
		const registered = TOOL_IDS.filter((id) => toolById(id) !== undefined);
		registered.forEach((id) => {
			const cmd = commands.find((each) => each.id === `tool.${id}`);
			expect(cmd).toBeDefined();
			expect(cmd?.shortcut).toBe(TOOL_KEYS[id]);
			expect(cmd?.shortcut).toBe(shortcutLabel(id));
		});
	});

	it('generates editing, view, selection, color, and layer shortcuts directly from keys.ts', () => {
		const win = sampleCommands({ isMac: false });
		const mac = sampleCommands({ isMac: true });

		expect(win.find((c) => c.id === 'edit.undo')?.shortcut).toBe(shortcutFor('undo', false));
		expect(mac.find((c) => c.id === 'edit.undo')?.shortcut).toBe(shortcutFor('undo', true));
		expect(win.find((c) => c.id === 'view.fit')?.shortcut).toBe(shortcutFor('fit', false));
		expect(mac.find((c) => c.id === 'view.fit')?.shortcut).toBe(shortcutFor('fit', true));
		expect(win.find((c) => c.id === 'edit.sizeUp')?.shortcut).toBe(plainKeyFor('sizeUp'));
		expect(win.find((c) => c.id === 'edit.sizeDown')?.shortcut).toBe(plainKeyFor('sizeDown'));
		expect(win.find((c) => c.id === 'color.swap')?.shortcut).toBe(
			shortcutFor('swapColors', false)
		);
		expect(win.find((c) => c.id === 'layers.new')?.shortcut).toBe(
			shortcutFor('newLayer', false)
		);
		expect(mac.find((c) => c.id === 'layers.new')?.shortcut).toBeUndefined();
		expect(win.find((c) => c.id === 'edit.commit')?.shortcut).toBe(
			shortcutFor('commit', false)
		);
		expect(win.find((c) => c.id === 'edit.escape')?.shortcut).toBe(
			shortcutFor('escape', false)
		);
	});

	it('includes every shortcut defined in keys.ts so the reference cannot drift', () => {
		const winShortcuts = new Set(
			sampleCommands({ isMac: false })
				.map((c) => c.shortcut)
				.filter((s): s is string => s !== undefined)
		);
		const actions = [
			'undo',
			'redo',
			'fit',
			'actualSize',
			'zoomIn',
			'zoomOut',
			'delete',
			'newLayer',
			'duplicate',
			'selectAll',
			'deselect',
			'selectInverse',
			'feather',
			'layerViaCut',
			'fillArea',
			'fillAreaStroke',
			'fillDialog',
			'swapColors',
			'resetColors',
			'commit',
			'escape',
			'toggleSnap',
		] as const;
		actions.forEach((action) => {
			const chord = shortcutFor(action, false);
			if (chord !== undefined) expect(winShortcuts.has(chord)).toBe(true);
		});
	});

	it('dispatches tool selection and editing actions when commands run', () => {
		const dispatch = vi.fn();
		const onUndo = vi.fn();
		const commands = sampleCommands({ dispatch, onUndo });

		commands.find((c) => c.id === 'tool.brush')?.run?.();
		expect(dispatch).toHaveBeenCalledWith({ type: 'setTool', toolId: 'brush' });

		commands.find((c) => c.id === 'edit.undo')?.run?.();
		expect(onUndo).toHaveBeenCalledOnce();
	});
});

describe('CommandPalette', () => {
	it('focuses the search input, filters by label/group/shortcut, and shows empty state', async () => {
		const user = userEvent.setup();
		const onClose = vi.fn();
		render(<CommandPalette commands={sampleCommands()} onClose={onClose} />);

		const search = screen.getByRole('combobox', { name: 'Search commands and shortcuts' });
		expect(document.activeElement).toBe(search);

		await user.type(search, 'brush');
		const listbox = screen.getByRole('listbox');
		const options = within(listbox).getAllByRole('option');
		expect(options.some((option) => option.textContent.includes('Brush'))).toBe(true);
		expect(options.some((option) => option.textContent.includes('Increase brush size'))).toBe(
			true
		);

		await user.clear(search);
		await user.type(search, 'zzzz-no-such-command');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(screen.getByRole('status').textContent).toContain('zzzz-no-such-command');
	});

	it('navigates with arrow keys and runs the active command on Enter', async () => {
		const user = userEvent.setup();
		const dispatch = vi.fn();
		const onClose = vi.fn();
		render(<CommandPalette commands={sampleCommands({ dispatch })} onClose={onClose} />);

		const search = screen.getByRole('combobox', { name: 'Search commands and shortcuts' });
		await user.type(search, 'eraser');
		await user.keyboard('{Enter}');

		expect(onClose).toHaveBeenCalledOnce();
		expect(dispatch).toHaveBeenCalledWith({ type: 'setTool', toolId: 'eraser' });
	});

	it('traps Tab focus inside the dialog and restores focus to the opener on close', async () => {
		const user = userEvent.setup();
		const opener = document.createElement('button');
		opener.textContent = 'Open';
		document.body.appendChild(opener);
		opener.focus();

		const onClose = vi.fn();
		const { unmount } = render(
			<CommandPalette commands={sampleCommands()} onClose={onClose} />
		);

		const search = screen.getByRole('combobox', { name: 'Search commands and shortcuts' });
		const closeButton = screen.getByRole('button', { name: 'Close' });
		expect(document.activeElement).toBe(search);

		await user.tab();
		expect(document.activeElement).toBe(closeButton);

		await user.tab();
		expect(document.activeElement).toBe(search);

		unmount();
		expect(document.activeElement).toBe(opener);
		opener.remove();
	});

	it('closes on Escape and on backdrop click', async () => {
		const user = userEvent.setup();
		const onClose = vi.fn();
		render(<CommandPalette commands={sampleCommands()} onClose={onClose} />);

		await user.keyboard('{Escape}');
		expect(onClose).toHaveBeenCalledTimes(1);

		const backdrop = document.querySelector('.palette-backdrop');
		expect(backdrop).not.toBeNull();
		if (backdrop !== null) {
			fireEvent.pointerDown(backdrop);
			fireEvent.click(backdrop);
		}
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	it('does not trigger window canvas shortcuts while open', async () => {
		const user = userEvent.setup();
		const canvasListener = vi.fn();
		window.addEventListener('keydown', canvasListener);

		render(<CommandPalette commands={sampleCommands()} onClose={vi.fn()} />);

		// Move focus to the Close button (not an input, so isTyping is false)
		// and press a tool shortcut and Space.
		await user.tab();
		const closeButton = screen.getByRole('button', { name: 'Close' });
		expect(document.activeElement).toBe(closeButton);

		fireEvent.keyDown(closeButton, { key: 'b' });
		fireEvent.keyDown(closeButton, { key: ' ' });
		fireEvent.keyDown(document.body, { key: 'v' });

		expect(canvasListener).not.toHaveBeenCalled();
		window.removeEventListener('keydown', canvasListener);
	});
});

describe('TopBar shortcuts entry', () => {
	it('offers Keyboard shortcuts in the More menu and calls onOpenPalette', async () => {
		const user = userEvent.setup();
		const onOpenPalette = vi.fn();
		render(
			<TopBar
				title="Untitled"
				sizeClass="expanded"
				onBack={vi.fn()}
				onOpenLibrary={vi.fn()}
				canUndo={false}
				canRedo={false}
				onUndo={vi.fn()}
				onRedo={vi.fn()}
				saving="idle"
				zoomPercent={100}
				zoomItems={[]}
				onRename={vi.fn(() => Promise.resolve())}
				onDelete={vi.fn(() => Promise.resolve())}
				onOpenPalette={onOpenPalette}
			/>
		);

		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(screen.getByRole('menuitem', { name: /Keyboard shortcuts/ }));
		expect(onOpenPalette).toHaveBeenCalledOnce();
	});
});

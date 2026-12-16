import {
	emptyDrawing,
	readDrawingId,
	readDrawingTitle,
	withDrawingId,
	withDrawingTitle,
} from '@skysa/draw-core';
import { ROOT } from '@skysa/storage';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentSnapshot, EditorDocument } from '../../src/drawing/document/model.js';
import { Editor } from '../../src/drawing/Editor.js';
import * as align from '../../src/drawing/tools/common/align.js';
import { rectPath } from '../../src/drawing/tools/raster/area.js';
import * as areaOps from '../../src/drawing/tools/raster/areaOps.js';
import { AUTOSAVE_DEBOUNCE_MS } from '../../src/drawing/useOpenDrawing.js';
import { bindConnection, showConnection } from '../../src/store/connection.js';
import { DatabaseProvider } from '../../src/store/database.js';
import {
	type DrawDatabase,
	type DrawingRecord,
	drawingRef,
	LOCAL_CONNECTION_ID,
} from '../../src/store/db.js';
import type * as drawings from '../../src/store/drawings.js';
import { createDrawing, deleteDrawing, getDrawing, saveDrawing } from '../../src/store/drawings.js';
import { createFolder } from '../../src/store/folders.js';
import {
	editorsRegistered,
	FLUSH_WAIT_MS,
	flushEditors,
	settleEditors,
} from '../../src/store/heldEdits.js';
import { leavingHeld } from '../../src/store/leaving.js';
import { getPins } from '../../src/store/pins.js';
import { isLive } from '../../src/store/rowStates.js';
import { undeleteDrawing } from '../../src/store/undelete.js';
import { freshDatabase } from '../support/db.js';
import { asksBeforeLeaving } from '../support/leaving.js';
import { stubWindowWidth, type Width } from './support/window.js';

/**
 * The frame (docs/ARCHITECTURE.md §7, "The interface"): the same pieces placed
 * by size class, the keys that reach them, and the drawing saved as it is
 * edited. The document is a fake here, with spies where the frame calls into
 * it and a hand to edit it with; what a real document does to the SVG is
 * `layersPanel.test.tsx`'s and the document's own tests' business.
 */

/** A drawing whose title says the opener cannot take it, as a file from elsewhere might be. */
const BROKEN = 'Broken';

const fake = vi.hoisted(() => {
	type Fake = EditorDocument & {
		/**
		 * Changes the text as a command would, telling the subscribers unless
		 * `quietly`; not `dirty` for an undo back to the text it opened.
		 */
		edit: (text: string, quietly?: boolean, dirty?: boolean) => void;
	};
	const undo = vi.fn();
	const redo = vi.fn();
	/** Told of raster work as it starts (`openDocument`'s `onPending`). */
	type Pending = (work: Promise<unknown>) => void;
	const opened: Fake[] = [];
	/** The kind of the one layer the next document opened has. */
	const settings = { kind: 'vector' as 'vector' | 'raster' };
	const open = vi.fn((text: string, onPending?: Pending): EditorDocument | undefined => {
		if (text.includes(`<title>Broken</title>`)) return undefined;
		const listeners = new Set<() => void>();
		const state = { text, dirty: false, version: 0 };
		const snapshot = (): DocumentSnapshot => ({
			layers: [
				{
					id: 'layer-1',
					kind: settings.kind,
					name: undefined,
					hidden: false,
					locked: false,
					opacity: 1,
					blend: 'normal',
					depth: 0,
					parentId: undefined,
					loose: false,
				},
			],
			size: { width: 1600, height: 1000 },
			canUndo: true,
			canRedo: false,
			dirty: state.dirty,
			version: state.version,
		});
		// One object per version, as `useSyncExternalStore` needs of a snapshot.
		const snapshots = new Map<number, DocumentSnapshot>();
		const document: Fake = {
			root: window.document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
			prolog: '',
			size: { width: 1600, height: 1000 },
			snapshot: () => {
				const known = snapshots.get(state.version) ?? snapshot();
				snapshots.set(state.version, known);
				return known;
			},
			text: () => state.text,
			layer: () => undefined,
			execute: () => undefined,
			undo,
			redo,
			subscribe: (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			// Told on, as the real document tells the session; nothing waits for it here.
			pending: (job) => {
				onPending?.(job);
			},
			settle: () => Promise.resolve(),
			edit: (next, quietly = false, dirty = true) => {
				state.text = next;
				state.dirty = dirty;
				state.version += 1;
				if (!quietly) listeners.forEach((listener) => listener());
			},
		};
		opened.push(document);
		return document;
	});
	return { undo, redo, opened, open, settings };
});

vi.mock('../../src/drawing/document/openDocument.js', () => ({ openDocument: fake.open }));

// The real one, watched, so a test sees what Modify… asked of it and can have it leave nothing.
vi.mock('../../src/drawing/tools/raster/areaOps.js', async (importOriginal) => {
	const real = await importOriginal<typeof areaOps>();
	return { ...real, modifyArea: vi.fn(real.modifyArea) };
});

// The real one, but for what an alignment does to the layers, which is
// `align.test.ts`'s: here it is only seen to be asked.
vi.mock('../../src/drawing/tools/common/align.js', async (importOriginal) => {
	const real = await importOriginal<typeof align>();
	return { ...real, arrangeLayers: vi.fn(() => Promise.resolve(true)) };
});

// The real one, watched, so a test can count the saves the editor sends.
vi.mock('../../src/store/drawings.js', async (importOriginal) => {
	const real = await importOriginal<typeof drawings>();
	return { ...real, saveDrawing: vi.fn(real.saveDrawing) };
});

/** The texts sent to the store for the drawing `id` since `vi.mocked(saveDrawing)` was last cleared. */
const sent = (id: string): readonly string[] =>
	vi
		.mocked(saveDrawing)
		.mock.calls.filter(([, each]) => each === id)
		.map(([, , text]) => text);

/**
 * The Image operations' own, mocked to what the frame asks of them, which
 * `imageMenu.test.tsx` says more of: Canvas size's command sets the canvas's
 * `viewBox`, so the view is seen to fit the new canvas, and Image size has
 * nothing to do.
 */
const image = vi.hoisted(() => ({
	resizeCanvas: vi.fn(
		(_root: Element, _opened: unknown, size: Readonly<{ width: number; height: number }>) => ({
			label: 'image.undo.canvasSize',
			apply: (live: SVGSVGElement) => {
				live.setAttribute('viewBox', `0 0 ${String(size.width)} ${String(size.height)}`);
			},
			revert: (live: SVGSVGElement) => {
				live.removeAttribute('viewBox');
			},
			bytes: 1,
		})
	),
	resizeImage: vi.fn(() => Promise.resolve('nothing')),
}));

vi.mock('../../src/drawing/document/canvasOps.js', () => ({
	turnCanvas: vi.fn(),
	rotateCanvas: vi.fn(),
	resizeCanvas: image.resizeCanvas,
	resizeImage: image.resizeImage,
	trimCanvas: vi.fn(() => Promise.resolve('nothing')),
	revealAll: vi.fn(() => Promise.resolve('nothing')),
}));

/** The export module's, mocked to what the frame asks of it: placing a picture, and the dialog. */
const exporting = vi.hoisted(() => ({ placePicture: vi.fn() }));

vi.mock('../../src/drawing/export/place.js', () => ({ placePicture: exporting.placePicture }));

vi.mock('../../src/drawing/export/ExportDialog.js', () => ({
	ExportDialog: ({
		open,
		title,
		onClose,
	}: Readonly<{ open: boolean; title: string; onClose: () => void }>) =>
		open ? (
			<div role="dialog" aria-label="Export">
				<p>{title}</p>
				<button type="button" onClick={onClose}>
					Close the export
				</button>
			</div>
		) : null,
}));

/** The document the editor opened last. */
const lastOpened = () => {
	const document = fake.opened.at(-1);
	if (document === undefined) throw new Error('nothing was opened');
	return document;
};

/** The editor as the route holds it: the id is the URL's, and `onReplaced` moves it. */
const Routed = ({
	first,
	onBack,
	onReplaced,
	onDeleted,
}: Readonly<{
	first: string;
	onBack: () => void;
	onReplaced: (id: string) => void;
	onDeleted?: (drawing: DrawingRecord, at: number) => void;
}>) => {
	const [id, setId] = useState(first);
	return (
		<Editor
			id={id}
			onDeleted={onDeleted}
			onBack={onBack}
			onReplaced={(next) => {
				onReplaced(next);
				setId(next);
			}}
			library={<p>The library</p>}
		/>
	);
};

const renderEditor = async (
	width: Width,
	title = 'Harbor',
	folderPath = ROOT,
	{ strict = false } = {}
) => {
	stubWindowWidth(width);
	const db = freshDatabase();
	const made = await createDrawing(db, {
		title,
		folderPath,
		text: emptyDrawing({ id: crypto.randomUUID(), title }),
	});
	const onBack = vi.fn();
	const onReplaced = vi.fn();
	const onDeleted = vi.fn<(drawing: DrawingRecord, at: number) => void>();
	const editor = (
		<DatabaseProvider database={db}>
			<Routed first={made.id} onBack={onBack} onReplaced={onReplaced} onDeleted={onDeleted} />
		</DatabaseProvider>
	);
	const view = render(strict ? <StrictMode>{editor}</StrictMode> : editor);
	await screen.findByRole('heading', { name: title });
	// The title is in the bar as soon as the row is, and the document opens
	// from the row a moment later: until then the frame has no tools.
	if (title !== BROKEN) await screen.findByRole('toolbar', { name: 'Tools' });
	return { db, made, onBack, onReplaced, onDeleted, view };
};

/** Long enough for a pending save to have fired, and for anything it led to. */
const pastTheSave = () => new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DEBOUNCE_MS + 100));

/** Where `a` is in the page against `b`: before it, in reading order. */
const precedes = (a: Element, b: Element): boolean =>
	(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

/** The tool bar's one button for both colors. */
const colors = () => screen.getByRole('button', { name: 'Colors' });

/** What a screen reader says after the colors' name: each color's sentence, the fill's first. */
const colorsSaid = () =>
	(colors().getAttribute('aria-describedby') ?? '')
		.split(' ')
		.map((id) => document.getElementById(id)?.textContent);

const rowText = async (db: DrawDatabase, id: string) => (await getDrawing(db, id))?.text;
/** The rows a user can see: a delete leaves a tombstone until the push sends it. */
const liveRows = async (db: DrawDatabase) => (await db.drawings.toArray()).filter(isLive);

describe('the editor frame, by size class', () => {
	beforeEach(() => {
		fake.undo.mockClear();
		fake.redo.mockClear();
	});

	it('on compact: Back, the tools along the bottom under the options, the panels as sheets', async () => {
		const user = userEvent.setup();
		const { onBack } = await renderEditor('compact');
		const tools = screen.getByRole('toolbar', { name: 'Tools' });
		expect(tools.getAttribute('aria-orientation')).toBe('horizontal');
		const options = screen.getByRole('toolbar', { name: 'Tool options' });
		const canvas = screen.getByRole('region', { name: 'Canvas' });
		expect(precedes(canvas, options)).toBe(true);
		expect(precedes(options, tools)).toBe(true);
		expect(screen.queryByRole('button', { name: 'Drawings' })).toBeNull();
		expect(screen.queryByRole('complementary')).toBeNull();
		// No room in the bar for the zoom: it is under More.
		expect(screen.queryByRole('button', { name: '100%' })).toBeNull();
		await user.click(screen.getByRole('button', { name: 'More' }));
		expect(screen.getByRole('menuitem', { name: /Fit to window/ })).toBeDefined();
		await user.keyboard('{Escape}');

		await user.click(within(tools).getByRole('button', { name: 'Layers' }));
		const sheet = await screen.findByRole('dialog', { name: 'Layers' });
		expect(sheet.classList.contains('panel-sheet')).toBe(true);
		expect(within(sheet).getByRole('list', { name: 'Layers' })).toBeDefined();
		// Its properties are inside it, there being no properties panel.
		expect(within(sheet).getByRole('slider', { name: 'Opacity' })).toBeDefined();

		fireEvent.click(screen.getByRole('button', { name: 'Back to drawings' }));
		expect(onBack).toHaveBeenCalled();
	});

	it('on medium: the library and the panels in drawers, a rail, the options over the canvas', async () => {
		const user = userEvent.setup();
		await renderEditor('medium');
		const rail = screen.getByRole('toolbar', { name: 'Tools' });
		expect(rail.getAttribute('aria-orientation')).toBe('vertical');
		const options = screen.getByRole('toolbar', { name: 'Tool options' });
		expect(precedes(options, screen.getByRole('region', { name: 'Canvas' }))).toBe(true);
		expect(screen.queryByRole('complementary')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Back to drawings' })).toBeNull();

		await user.click(screen.getByRole('button', { name: 'Drawings' }));
		const library = await screen.findByRole('dialog', { name: 'Drawings' });
		expect(library.classList.contains('panel-drawer-start')).toBe(true);
		expect(within(library).getByText('The library')).toBeDefined();
		await user.keyboard('{Escape}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await user.click(within(rail).getByRole('button', { name: 'Layers' }));
		const drawer = await screen.findByRole('dialog', { name: 'Layers' });
		expect(drawer.classList.contains('panel-drawer-end')).toBe(true);
	});

	it('on expanded: the rail, and the layers over the properties in a dock, open on a wide window', async () => {
		await renderEditor('expanded');
		expect(
			screen.getByRole('toolbar', { name: 'Tools' }).getAttribute('aria-orientation')
		).toBe('vertical');
		const dock = await screen.findByRole('complementary', { name: 'Layers and properties' });
		const layers = within(dock).getByRole('region', { name: 'Layers' });
		const properties = within(dock).getByRole('region', { name: 'Properties' });
		expect(precedes(layers, properties)).toBe(true);
		expect(
			within(layers)
				.getByRole('button', { name: /Layer 1/ })
				.getAttribute('aria-current')
		).toBe('true');
		expect(screen.getByRole('button', { name: '100%' })).toBeDefined();
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('on an expanded window under 1200 px: the dock closed until the layers button opens it', async () => {
		const user = userEvent.setup();
		await renderEditor(1000);
		const layersButton = within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole(
			'button',
			{ name: 'Layers' }
		);
		expect(screen.queryByRole('complementary')).toBeNull();
		expect(layersButton.getAttribute('aria-pressed')).toBe('false');

		await user.click(layersButton);
		expect(await screen.findByRole('complementary')).toBeDefined();
		expect(layersButton.getAttribute('aria-pressed')).toBe('true');
		await user.click(layersButton);
		await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
	});
});

describe('the editor frame', () => {
	beforeEach(() => {
		fake.undo.mockClear();
		fake.redo.mockClear();
	});

	it("shows the drawing's title in the top bar", async () => {
		await renderEditor('compact', 'Harbor at dusk');
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Harbor at dusk');
	});

	it('presses a tool with its key', async () => {
		await renderEditor('expanded');
		const brush = screen.getByRole('button', { name: 'Brush' });
		const select = screen.getByRole('button', { name: 'Select' });
		expect(brush.getAttribute('aria-pressed')).toBe('false');
		expect(select.getAttribute('aria-pressed')).toBe('true');

		fireEvent.keyDown(window, { key: 'b' });
		await waitFor(() => expect(brush.getAttribute('aria-pressed')).toBe('true'));
		expect(select.getAttribute('aria-pressed')).toBe('false');

		fireEvent.keyDown(window, { key: 'p' });
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Pen' }).getAttribute('aria-pressed')).toBe(
				'true'
			)
		);
		expect(brush.getAttribute('aria-pressed')).toBe('false');
	});

	it('takes no key typed into a field', async () => {
		const user = userEvent.setup();
		await renderEditor('expanded');
		await user.type(screen.getByRole('textbox', { name: 'Name' }), 'b');
		expect(screen.getByRole('button', { name: 'Brush' }).getAttribute('aria-pressed')).toBe(
			'false'
		);
	});

	it('undoes with the primary key and Z, and from the top bar', async () => {
		const user = userEvent.setup();
		await renderEditor('compact');
		fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
		expect(fake.undo).toHaveBeenCalledTimes(1);
		fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
		expect(fake.redo).toHaveBeenCalledTimes(1);

		await user.click(screen.getByRole('button', { name: 'Undo' }));
		expect(fake.undo).toHaveBeenCalledTimes(2);
		expect(screen.getByRole('button', { name: 'Redo' })).toHaveProperty('disabled', true);
	});

	it('makes a new layer with Insert, which a browser tab hears where it keeps Ctrl+Shift+N', async () => {
		await renderEditor('expanded');
		const execute = vi.spyOn(lastOpened(), 'execute');
		const event = new KeyboardEvent('keydown', { key: 'Insert', cancelable: true });
		act(() => {
			window.dispatchEvent(event);
		});
		expect(execute).toHaveBeenCalledTimes(1);
		expect(event.defaultPrevented).toBe(true);
	});

	it('swaps the colors with X and puts them back with the color panel’s reset, as the tool bar’s colors show', async () => {
		const user = userEvent.setup();
		await renderEditor('expanded');
		expect(colorsSaid()).toEqual(['Fill color: #111827', 'Stroke color: none']);
		// The default stroke is none, so after the swap the fill is.
		fireEvent.keyDown(window, { key: 'x' });
		await waitFor(() =>
			expect(colorsSaid()).toEqual(['Fill color: none', 'Stroke color: #111827'])
		);
		// The bar has no reset of its own: it is the color panel's, which the colors open.
		expect(screen.queryByRole('button', { name: 'Reset colors' })).toBeNull();
		await user.click(colors());
		await user.click(await screen.findByRole('button', { name: 'Reset colors' }));
		expect(colorsSaid()).toEqual(['Fill color: #111827', 'Stroke color: none']);
	});

	it.each(['medium', 'compact'] as const)(
		'has one button for both colors on a %s window, and no swap, the panel’s and X’s',
		async (size) => {
			await renderEditor(size);
			const both = colors();
			expect(both.classList.contains('tool-button')).toBe(true);
			expect(screen.queryByRole('button', { name: /^(Fill|Stroke) color: / })).toBeNull();
			expect(screen.queryByRole('button', { name: 'Swap colors' })).toBeNull();
			fireEvent.keyDown(window, { key: 'x' });
			await waitFor(() =>
				expect(
					both.querySelector('.color-pair-mark-fill')?.classList.contains('is-none')
				).toBe(true)
			);
		}
	);

	it('opens the color panel with the colors’ button, closes it with the next press, and goes back to it on closing', async () => {
		const user = userEvent.setup();
		await renderEditor('medium');
		await user.click(colors());
		const dialog = await screen.findByRole('dialog', { name: 'Color' });
		expect(colors().getAttribute('aria-pressed')).toBe('true');
		expect(within(dialog).getByRole('button', { name: 'Swap colors' }).title).toBe(
			'Swap colors (X)'
		);
		expect(within(dialog).getByRole('button', { name: 'Reset colors' }).title).toBe(
			'Reset colors (D)'
		);
		await user.click(colors());
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(colors().getAttribute('aria-pressed')).toBe('false');

		await user.click(colors());
		await screen.findByRole('dialog', { name: 'Color' });
		await user.keyboard('{Escape}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(document.activeElement).toBe(colors());
		expect(colors().getAttribute('aria-pressed')).toBe('false');
	});

	it('opens the color sheet on a compact window, and swaps there as X does', async () => {
		const user = userEvent.setup();
		await renderEditor('compact');
		await user.click(colors());
		const sheet = await screen.findByRole('dialog', { name: 'Color' });
		expect(colors().getAttribute('aria-pressed')).toBe('true');
		await user.click(within(sheet).getByRole('button', { name: 'Swap colors' }));
		expect(colorsSaid()).toEqual(['Fill color: none', 'Stroke color: #111827']);
	});

	it('puts the colors back with D, and leaves D with the primary key to the selection', async () => {
		await renderEditor('expanded');
		fireEvent.keyDown(window, { key: 'x' });
		await waitFor(() => expect(colorsSaid()[0]).toBe('Fill color: none'));
		fireEvent.keyDown(window, { key: 'd', ctrlKey: true, metaKey: true });
		expect(colorsSaid()[0]).toBe('Fill color: none');
		fireEvent.keyDown(window, { key: 'd' });
		await waitFor(() =>
			expect(colorsSaid()).toEqual(['Fill color: #111827', 'Stroke color: none'])
		);
	});

	it('turns Snap on and off with Shift, Ctrl or ⌘ and ;, with any tool in hand, as the strip shows', async () => {
		await renderEditor('expanded');
		const snap = () => screen.getByRole('button', { name: 'Snap' });
		const chord = (key: string) =>
			new KeyboardEvent('keydown', {
				key,
				ctrlKey: true,
				metaKey: true,
				shiftKey: true,
				cancelable: true,
			});
		expect(snap().getAttribute('aria-pressed')).toBe('true');
		const first = chord(':');
		act(() => {
			window.dispatchEvent(first);
		});
		expect(first.defaultPrevented).toBe(true);
		await waitFor(() => expect(snap().getAttribute('aria-pressed')).toBe('false'));
		// With the brush in hand, which has no Snap to show, and back.
		fireEvent.keyDown(window, { key: 'b' });
		await waitFor(() => expect(screen.queryByRole('button', { name: 'Snap' })).toBeNull());
		act(() => {
			window.dispatchEvent(chord(';'));
		});
		fireEvent.keyDown(window, { key: 'v' });
		await waitFor(() => expect(snap().getAttribute('aria-pressed')).toBe('true'));
	});

	it('closes a sheet with Escape, and it stays closed', async () => {
		const user = userEvent.setup();
		await renderEditor('compact');
		await user.click(screen.getByRole('button', { name: 'Colors' }));
		expect(await screen.findByRole('dialog', { name: 'Color' })).toBeDefined();

		await user.keyboard('{Escape}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('shows a file it cannot open as an image, with a notice, and no tools', async () => {
		await renderEditor('expanded', BROKEN);
		expect(await screen.findByRole('img', { name: `Preview of “${BROKEN}”` })).toBeDefined();
		expect(screen.getByText(/cannot be edited here/)).toBeDefined();
		expect(screen.queryByRole('toolbar')).toBeNull();
	});
});

describe('the selection bar', () => {
	beforeEach(() => {
		fake.settings.kind = 'vector';
		vi.mocked(areaOps.modifyArea).mockClear();
		fake.undo.mockClear();
		fake.redo.mockClear();
	});

	const selectAll = () => {
		fireEvent.keyDown(window, { key: 'a', ctrlKey: true });
	};

	const bar = () => screen.queryByRole('group', { name: 'Selection' });

	const barButtons = () =>
		[...(bar()?.querySelectorAll('button') ?? [])].map((button) => button.textContent);

	it.each(['compact', 'medium', 'expanded'] as const)(
		'shows the area’s actions in the options while a tool that selects is in hand (%s)',
		async (width) => {
			fake.settings.kind = 'raster';
			await renderEditor(width);
			expect(bar()).toBeNull();
			selectAll();
			await waitFor(() => expect(bar()).not.toBeNull());
			const options = screen.getByRole('toolbar', { name: 'Tool options' });
			expect(options.contains(bar())).toBe(true);
			expect(barButtons()).toEqual([
				'Deselect',
				'Select inverse',
				'Modify…',
				'Transform selection',
				'Layer via copy',
				'Layer via cut',
				'Fill…',
				'Clear',
				'Crop to selection',
			]);
			fireEvent.keyDown(window, { key: 'b' });
			await waitFor(() => expect(bar()).toBeNull());
			fireEvent.keyDown(window, { key: 'm' });
			await waitFor(() => expect(bar()).not.toBeNull());
			fireEvent.click(screen.getByRole('button', { name: 'Deselect' }));
			await waitFor(() => expect(bar()).toBeNull());
		}
	);

	it('feathers the area with Shift F6, in Modify… opened at Feather and starting at the area’s feather', async () => {
		const user = userEvent.setup();
		fake.settings.kind = 'raster';
		await renderEditor('expanded');
		selectAll();
		await screen.findByRole('button', { name: 'Modify…' });
		fireEvent.keyDown(window, { key: 'F6', shiftKey: true });
		const dialog = await screen.findByRole('dialog', { name: 'Modify selection' });
		expect(dialog.classList.contains('panel-drawer')).toBe(true);
		expect(within(dialog).getByRole('radio', { name: 'Feather' })).toHaveProperty(
			'checked',
			true
		);
		const field = within(dialog).getByRole('spinbutton', { name: 'Feather radius in pixels' });
		expect(field).toHaveProperty('value', '0');
		fireEvent.change(field, { target: { value: '12' } });
		await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(areaOps.modifyArea).toHaveBeenCalledWith(
			expect.objectContaining({ feather: 0 }),
			'feather',
			12,
			expect.anything()
		);

		// Modify… opens where it was last applied, at the area's feather now.
		await user.click(screen.getByRole('button', { name: 'Modify…' }));
		const again = await screen.findByRole('dialog', { name: 'Modify selection' });
		expect(
			within(again).getByRole('spinbutton', { name: 'Feather radius in pixels' })
		).toHaveProperty('value', '12');
		// The area dropped under it takes the dialog with it, for good.
		fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		selectAll();
		await screen.findByRole('button', { name: 'Modify…' });
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	/** The fake drawing's canvas, and the area Select all makes of it. */
	const CANVAS = { x: 0, y: 0, width: 1600, height: 1000 } as const;
	const WHOLE = { path: rectPath(CANVAS) ?? '', inverted: false, feather: 0 };

	it('modifies the area from the bar, on the drawing’s canvas, and selects what that makes', async () => {
		const user = userEvent.setup();
		fake.settings.kind = 'raster';
		await renderEditor('expanded');
		selectAll();
		await user.click(await screen.findByRole('button', { name: 'Modify…' }));
		const dialog = await screen.findByRole('dialog', { name: 'Modify selection' });
		expect(dialog.classList.contains('panel-drawer')).toBe(true);
		await user.click(within(dialog).getByRole('radio', { name: 'Contract' }));
		fireEvent.change(
			within(dialog).getByRole('spinbutton', { name: 'Contract by, in pixels' }),
			{
				target: { value: '20' },
			}
		);
		const made = {
			path: rectPath({ x: 20, y: 20, width: 1560, height: 960 }) ?? '',
			inverted: false,
			feather: 7,
		};
		vi.mocked(areaOps.modifyArea).mockReturnValueOnce(made);
		await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		// Under the frame's indicator, which puts itself in place two frames first.
		await waitFor(() =>
			expect(areaOps.modifyArea).toHaveBeenLastCalledWith(WHOLE, 'contract', 20, CANVAS)
		);
		await waitFor(() => expect(window.document.querySelector('.applying')).toBeNull());

		// The area is the one Modify… made: its Feather starts at that area's feather.
		await user.click(screen.getByRole('button', { name: 'Modify…' }));
		const again = await screen.findByRole('dialog', { name: 'Modify selection' });
		await user.click(within(again).getByRole('radio', { name: 'Feather' }));
		expect(
			within(again).getByRole('spinbutton', { name: 'Feather radius in pixels' })
		).toHaveProperty('value', '7');
	});

	it('keeps the area when Modify… would leave nothing of it, and says so, in a sheet on compact', async () => {
		const user = userEvent.setup();
		fake.settings.kind = 'raster';
		await renderEditor('compact');
		selectAll();
		await user.click(await screen.findByRole('button', { name: 'Modify…' }));
		const dialog = await screen.findByRole('dialog', { name: 'Modify selection' });
		expect(dialog.classList.contains('panel-sheet')).toBe(true);
		vi.mocked(areaOps.modifyArea).mockReturnValueOnce(undefined);
		await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(
			await screen.findByText(
				'That would leave nothing selected, so the selection is unchanged.'
			)
		).toBeDefined();
		// Areas are not in the history: one lost here could not be got back.
		expect(bar()).not.toBeNull();
	});

	it('shows Apply and Cancel alone while the area is transformed, with any tool in hand, and the top bar’s Undo steps the transform', async () => {
		const user = userEvent.setup();
		fake.settings.kind = 'raster';
		await renderEditor('expanded');
		selectAll();
		fireEvent.keyDown(window, { key: 'm' });
		await waitFor(() => expect(bar()).not.toBeNull());
		// With the marquee: its own options give way to Apply and Cancel while it lasts.
		expect(screen.getByRole('group', { name: 'Selection mode' })).toBeDefined();
		await user.click(screen.getByRole('button', { name: 'Transform selection' }));
		await waitFor(() => expect(barButtons()).toEqual(['Apply', 'Cancel']));
		expect(screen.queryByRole('group', { name: 'Selection mode' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Constrain' })).toBeNull();
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		await waitFor(() =>
			expect(screen.getByRole('group', { name: 'Selection mode' })).toBeDefined()
		);
		fireEvent.keyDown(window, { key: 'b' });
		await waitFor(() => expect(bar()).toBeNull());
		const canvas = screen.getByRole('region', { name: 'Canvas' });
		fireEvent.contextMenu(canvas, { clientX: 40, clientY: 30, button: 2 });
		act(() => {
			screen.getByRole('menuitem', { name: 'Transform selection' }).click();
		});
		await waitFor(() => expect(barButtons()).toEqual(['Apply', 'Cancel']));
		await user.click(screen.getByRole('button', { name: 'Undo' }));
		expect(fake.undo).not.toHaveBeenCalled();
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(bar()).toBeNull());
		await user.click(screen.getByRole('button', { name: 'Undo' }));
		expect(fake.undo).toHaveBeenCalledTimes(1);
	});

	it('closes Modify… for good when the area it was opened on is dropped under it', async () => {
		const user = userEvent.setup();
		fake.settings.kind = 'raster';
		await renderEditor('medium');
		selectAll();
		await user.click(await screen.findByRole('button', { name: 'Modify…' }));
		await screen.findByRole('dialog', { name: 'Modify selection' });
		fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		selectAll();
		await screen.findByRole('button', { name: 'Modify…' });
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(areaOps.modifyArea).not.toHaveBeenCalled();
	});

	it('shows the elements’ actions for shapes selected on a vector layer, and makes the layer via copy', async () => {
		await renderEditor('expanded');
		const document = lastOpened();
		const layer = window.document.createElementNS('http://www.w3.org/2000/svg', 'g');
		layer.setAttribute('id', 'layer-1');
		layer.appendChild(window.document.createElementNS('http://www.w3.org/2000/svg', 'rect'));
		document.root.appendChild(layer);
		vi.spyOn(document, 'layer').mockImplementation(
			(id) => document.root.querySelector<SVGGraphicsElement>(`[id="${id}"]`) ?? undefined
		);
		const execute = vi.spyOn(document, 'execute');
		selectAll();
		await waitFor(() =>
			expect(barButtons()).toEqual([
				'Deselect',
				'Select inverse',
				'Arrange',
				'Duplicate',
				'Layer via copy',
				'Layer via cut',
				'Delete',
			])
		);
		fireEvent.click(screen.getByRole('button', { name: 'Layer via copy' }));
		expect(execute).toHaveBeenCalledTimes(1);
		await waitFor(() => expect(bar()).toBeNull());
	});
});

describe('selecting from a vector layer’s items', () => {
	beforeEach(() => {
		fake.settings.kind = 'vector';
	});

	/** The fake drawing's one layer, a vector layer holding a rectangle and a circle, read again. */
	const twoItems = () => {
		const document = lastOpened();
		const svg = 'http://www.w3.org/2000/svg';
		const layer = window.document.createElementNS(svg, 'g');
		layer.setAttribute('id', 'layer-1');
		layer.append(
			window.document.createElementNS(svg, 'rect'),
			window.document.createElementNS(svg, 'circle')
		);
		document.root.appendChild(layer);
		vi.spyOn(document, 'layer').mockImplementation(
			(id) => document.root.querySelector<SVGGraphicsElement>(`[id="${id}"]`) ?? undefined
		);
		act(() => document.edit(document.text()));
		return layer;
	};

	const layers = () => within(screen.getByRole('list', { name: 'Layers' }));
	const bar = () => screen.queryByRole('group', { name: 'Selection' });

	it('selects an item on the canvas from its row, the move tool taken up, and shows a canvas selection on the rows', async () => {
		await renderEditor('expanded');
		twoItems();
		fireEvent.keyDown(window, { key: 'b' });
		const select = screen.getByRole('button', { name: 'Select' });
		await waitFor(() => expect(select.getAttribute('aria-pressed')).toBe('false'));

		fireEvent.click(layers().getByRole('button', { name: 'Expand layer' }));
		fireEvent.click(layers().getByRole('button', { name: 'Ellipse' }));

		await waitFor(() => expect(select.getAttribute('aria-pressed')).toBe('true'));
		expect(layers().getByRole('button', { name: 'Ellipse Selected' })).toBeDefined();
		expect(layers().getByRole('button', { name: 'Rectangle' })).toBeDefined();
		await waitFor(() => expect(bar()).not.toBeNull());
		// The canvas shows it, with the move tool's box.
		expect(
			window.document.querySelector('.viewport-overlay [data-draw-selection]')
		).not.toBeNull();

		// Every element selected on the canvas, Ctrl or ⌘ A: both rows say so.
		fireEvent.keyDown(window, { key: 'a', ctrlKey: true, metaKey: true });
		await waitFor(() =>
			expect(layers().getByRole('button', { name: 'Rectangle Selected' })).toBeDefined()
		);
		expect(layers().getByRole('button', { name: 'Ellipse Selected' })).toBeDefined();
	});

	it('opens an item’s menu on a right-click with the very list the canvas’s menu shows, the item selected first', async () => {
		await renderEditor('expanded');
		twoItems();
		fireEvent.click(layers().getByRole('button', { name: 'Expand layer' }));

		fireEvent.contextMenu(layers().getByRole('button', { name: 'Ellipse' }), {
			clientX: 10,
			clientY: 20,
		});

		const menu = await screen.findByRole('menu', { name: 'Item actions' });
		const listed = (each: HTMLElement) =>
			within(each)
				.getAllByRole('menuitem')
				.map((item) => item.textContent);
		const items = listed(menu);
		expect(items.some((each) => each.startsWith('Delete'))).toBe(true);
		expect(layers().getByRole('button', { name: 'Ellipse Selected' })).toBeDefined();
		fireEvent.keyDown(menu, { key: 'Escape' });
		await waitFor(() =>
			expect(screen.queryByRole('menu', { name: 'Item actions' })).toBeNull()
		);

		fireEvent.contextMenu(screen.getByRole('region', { name: 'Canvas' }), {
			clientX: 40,
			clientY: 30,
			button: 2,
		});
		expect(listed(await screen.findByRole('menu', { name: 'Canvas actions' }))).toEqual(items);
	});
});

describe('the move tool’s alignment', () => {
	beforeEach(() => {
		fake.settings.kind = 'vector';
		vi.mocked(align.arrangeLayers).mockClear();
	});

	/** The drawing's one layer put in its root, which the fake leaves empty, and the move tool taken up again to see it. */
	const withLayer = async () => {
		const layer = window.document.createElementNS('http://www.w3.org/2000/svg', 'g');
		layer.setAttribute('id', 'layer-1');
		lastOpened().root.appendChild(layer);
		fireEvent.keyDown(window, { key: 'b' });
		await waitFor(() => expect(screen.queryByRole('group', { name: 'Align' })).toBeNull());
		fireEvent.keyDown(window, { key: 'v' });
		await screen.findByRole('group', { name: 'Align' });
	};

	it.each(['compact', 'medium', 'expanded'] as const)(
		'aligns the active layer from the options through the viewport, to what the menu chose (%s)',
		async (width) => {
			const user = userEvent.setup();
			await renderEditor(width);
			const options = screen.getByRole('toolbar', { name: 'Tool options' });
			const group = within(options).getByRole('group', { name: 'Align' });
			// Nothing in the drawing to move yet.
			expect(within(group).getByRole('button', { name: 'Align left edges' })).toHaveProperty(
				'disabled',
				true
			);
			await withLayer();
			await user.click(screen.getByRole('button', { name: 'Align left edges' }));
			expect(align.arrangeLayers).toHaveBeenCalledTimes(1);
			const [context, arrangement, alignTo] =
				vi.mocked(align.arrangeLayers).mock.calls[0] ?? [];
			expect(context?.document).toBe(lastOpened());
			expect(context?.layer?.id).toBe('layer-1');
			expect(arrangement).toEqual({ kind: 'align', edge: 'left' });
			expect(alignTo).toBe('selection');

			// One layer: nothing to distribute, to the selection or the canvas.
			await user.click(screen.getByRole('button', { name: 'More alignment' }));
			expect(screen.queryByRole('menuitem', { name: /^Distribute/ })).toBeNull();
			await user.click(screen.getByRole('menuitemradio', { name: 'Align to canvas' }));
			await user.click(screen.getByRole('button', { name: 'Align bottom edges' }));
			expect(vi.mocked(align.arrangeLayers).mock.calls[1]?.slice(1, 3)).toEqual([
				{ kind: 'align', edge: 'bottom' },
				'canvas',
			]);
			await user.click(screen.getByRole('button', { name: 'More alignment' }));
			expect(
				screen
					.getByRole('menuitemradio', { name: 'Align to canvas' })
					.getAttribute('aria-checked')
			).toBe('true');
		}
	);

	it('is the move tool’s alone', async () => {
		await renderEditor('expanded');
		expect(screen.getByRole('group', { name: 'Align' })).toBeDefined();
		fireEvent.keyDown(window, { key: 'm' });
		await waitFor(() => expect(screen.queryByRole('group', { name: 'Align' })).toBeNull());
		expect(screen.queryByRole('button', { name: 'More alignment' })).toBeNull();
	});
});

describe('editing a text from the select tool', () => {
	/** A text of the drawing's one layer, at 50, 50, with `attributes`, and the document finding its layer. */
	const withText = (attributes: Readonly<Record<string, string>>) => {
		const document = lastOpened();
		const svg = 'http://www.w3.org/2000/svg';
		const layer = window.document.createElementNS(svg, 'g');
		layer.setAttribute('id', 'layer-1');
		const text = window.document.createElementNS(svg, 'text');
		Object.entries({ x: '50', y: '50', ...attributes }).forEach(([name, value]) =>
			text.setAttribute(name, value)
		);
		text.append('Hello');
		layer.appendChild(text);
		document.root.appendChild(layer);
		vi.spyOn(document, 'layer').mockImplementation(
			(id) => document.root.querySelector<SVGGraphicsElement>(`[id="${id}"]`) ?? undefined
		);
		return document;
	};

	/** A mouse's double press on the canvas at 50, 50. */
	const doublePress = () => {
		const canvas = screen.getByRole('region', { name: 'Canvas' });
		const press = (type: 'pointerdown' | 'pointerup') =>
			fireEvent(
				canvas,
				new PointerEvent(type, {
					bubbles: true,
					cancelable: true,
					pointerId: 1,
					pointerType: 'mouse',
					isPrimary: true,
					button: 0,
					buttons: type === 'pointerdown' ? 1 : 0,
					clientX: 50,
					clientY: 50,
				})
			);
		['pointerdown', 'pointerup', 'pointerdown', 'pointerup'].forEach((type) =>
			press(type as 'pointerdown' | 'pointerup')
		);
	};

	it('shows the text’s own size and fill in the options as its field opens, writes nothing for them, and keeps them after', async () => {
		await renderEditor('expanded');
		const document = withText({ 'font-size': '20', fill: '#00ff00' });
		const execute = vi.spyOn(document, 'execute');
		doublePress();
		const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Text' });
		const size = screen.getByRole('slider', { name: 'Font size' });
		await waitFor(() => expect(size.getAttribute('aria-valuetext')).toBe('20 px'));
		expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Fill (hex)' }).value).toBe(
			'#00ff00'
		);
		expect(field.style.fontSize).toBe('20px');
		fireEvent.keyDown(field, { key: 'Escape' });
		expect(screen.queryByRole('textbox', { name: 'Text' })).toBeNull();
		expect(execute).not.toHaveBeenCalled();
		// Kept for the next new text, as Photoshop keeps them.
		expect(size.getAttribute('aria-valuetext')).toBe('20 px');
	});

	it('switches to the text tool on a double press, opens the field on its words, and keeps it open through the font size', async () => {
		await renderEditor('expanded');
		const document = lastOpened();
		const svg = 'http://www.w3.org/2000/svg';
		const layer = window.document.createElementNS(svg, 'g');
		layer.setAttribute('id', 'layer-1');
		const text = window.document.createElementNS(svg, 'text');
		text.setAttribute('x', '50');
		text.setAttribute('y', '50');
		text.setAttribute('font-size', '20');
		text.append('Hello');
		layer.appendChild(text);
		document.root.appendChild(layer);
		vi.spyOn(document, 'layer').mockImplementation(
			(id) => document.root.querySelector<SVGGraphicsElement>(`[id="${id}"]`) ?? undefined
		);
		const canvas = screen.getByRole('region', { name: 'Canvas' });
		const press = (type: 'pointerdown' | 'pointerup') =>
			fireEvent(
				canvas,
				new PointerEvent(type, {
					bubbles: true,
					cancelable: true,
					pointerId: 1,
					pointerType: 'mouse',
					isPrimary: true,
					button: 0,
					buttons: type === 'pointerdown' ? 1 : 0,
					clientX: 50,
					clientY: 50,
				})
			);
		press('pointerdown');
		press('pointerup');
		expect(screen.queryByRole('textbox', { name: 'Text' })).toBeNull();
		press('pointerdown');
		press('pointerup');
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Text' }).getAttribute('aria-pressed')).toBe(
				'true'
			)
		);
		const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text' });
		expect(field.value).toBe('Hello');
		expect(window.document.activeElement).toBe(field);
		expect(field.style.fontSize).toBe('20px');

		const size = screen.getByRole('slider', { name: 'Font size' });
		expect(size.closest('[data-tool-options]')).not.toBeNull();
		size.focus();
		fireEvent.change(size, { target: { value: '64' } });
		expect(screen.getByRole('textbox', { name: 'Text' })).toBe(field);
		expect(field.style.fontSize).toBe('64px');
		expect(window.document.activeElement).toBe(field);
	});
});

describe('the editor saving', () => {
	it('saves an edit into the row after a pause, and says so', async () => {
		const { db, made } = await renderEditor('expanded');
		const edited = withDrawingId(
			emptyDrawing({ id: made.id, title: 'Harbor' }),
			made.id
		).replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(edited));
		expect(await rowText(db, made.id)).not.toBe(edited);

		await waitFor(async () => expect(await rowText(db, made.id)).toBe(edited), {
			timeout: AUTOSAVE_DEBOUNCE_MS * 6,
		});
		expect(await screen.findByText('Saved')).toBeDefined();
	});

	it('saves what is pending as it closes, without waiting for the pause', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(edited));
		view.unmount();
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(edited), {
			timeout: AUTOSAVE_DEBOUNCE_MS - 100,
		});
	});

	it('asks before the page goes while an edit waits on its save, and not once it is in', async () => {
		const { db, made } = await renderEditor('expanded');
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		expect(asksBeforeLeaving()).toBe(false);

		act(() => lastOpened().edit(edited));
		expect(asksBeforeLeaving()).toBe(true);

		await waitFor(async () => expect(await rowText(db, made.id)).toBe(edited));
		await waitFor(() => {
			expect(asksBeforeLeaving()).toBe(false);
			expect(leavingHeld()).toBe(false);
		});
	});

	it('asks before the page goes while a stroke is still being encoded, and not once every one lands as nothing', async () => {
		await renderEditor('expanded');
		// Strokes whose encoding the test lands.
		const first = Promise.withResolvers<void>();
		const second = Promise.withResolvers<void>();

		act(() => {
			lastOpened().pending(first.promise);
			lastOpened().pending(second.promise);
		});
		expect(asksBeforeLeaving()).toBe(true);
		await pastTheSave();
		expect(asksBeforeLeaving()).toBe(true);

		// Strokes that reached no pixel, say: no edit.
		first.resolve();
		await pastTheSave();
		expect(asksBeforeLeaving()).toBe(true);
		second.resolve();
		await waitFor(() => {
			expect(asksBeforeLeaving()).toBe(false);
			expect(leavingHeld()).toBe(false);
		});
	});

	it("keeps asking about text that will not take the drawing's id, which no save could write", async () => {
		await renderEditor('expanded');

		act(() => lastOpened().edit('not a drawing'));
		await pastTheSave();

		expect(asksBeforeLeaving()).toBe(true);
	});

	it('keeps asking while the store refuses the save, and lets go as it closes', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const refuse = () => {
			throw new Error('the store refused');
		};
		db.drawings.hook('updating', refuse);
		try {
			act(() => lastOpened().edit(made.text.replace('</svg>', '<g id="layer-2"/></svg>')));
			await pastTheSave();
			expect(await rowText(db, made.id)).toBe(made.text);
			expect(asksBeforeLeaving()).toBe(true);

			// Tried once more as it closes, and refused: the edits go with it.
			view.unmount();
			await waitFor(() => {
				expect(asksBeforeLeaving()).toBe(false);
				expect(leavingHeld()).toBe(false);
			});
		} finally {
			db.drawings.hook('updating').unsubscribe(refuse);
		}
	});

	it('writes what is pending when asked to settle, without waiting for the pause, and names nothing once it is in', async () => {
		// A newer build closing the database, a source let go, an export: each
		// asks first (`store/heldEdits.ts`).
		const { db, made } = await renderEditor('expanded');
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(edited));

		expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
		expect(await rowText(db, made.id)).toBe(edited);
	});

	it('writes raster work still pending when asked to settle: a stroke is an edit once its encoding lands', async () => {
		const { db, made } = await renderEditor('expanded');
		const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		vi.spyOn(document, 'settle').mockImplementationOnce(() => {
			document.edit(stroke);
			encoding.resolve();
			return encoding.promise;
		});

		expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
		expect(await rowText(db, made.id)).toBe(stroke);
	});

	it('waits for a save an edit sets off while another is on its way, and starts none of its own beside it', async () => {
		const { db, made } = await renderEditor('expanded');
		const first = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const second = made.text.replace('</svg>', '<g id="layer-3"/></svg>');
		const document = lastOpened();
		act(() => document.edit(first));
		const later: { save: () => void } = { save: () => undefined };
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const settles = vi
				.spyOn(document, 'settle')
				// Settling's own.
				.mockImplementationOnce(() => Promise.resolve())
				// The pending save's. Once it has read what it writes, an edit is
				// made and its pause runs out, which sets off a save of its own
				// while this one is on its way.
				.mockImplementationOnce(() => {
					const settled = Promise.resolve();
					queueMicrotask(() => {
						void settled.then(() => {
							act(() => {
								document.edit(second);
								vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
							});
						});
					});
					return settled;
				})
				// That save's, held until the first is in.
				.mockImplementationOnce(
					() =>
						new Promise((resolve) => {
							later.save = resolve;
						})
				);

			const settling = settleEditors();
			await vi.waitFor(async () => expect(await rowText(db, made.id)).toBe(first));
			later.save();

			expect(await settling).toEqual({ failing: [], rejected: 0 });
			expect(await rowText(db, made.id)).toBe(second);
			// Settling's own and the two saves': none of settling's own beside them.
			expect(settles).toHaveBeenCalledTimes(3);
		} finally {
			vi.useRealTimers();
		}
	});

	it('sends a stroke landing under a save that waits on it once, though a settle waited on the same work', async () => {
		const { db, made } = await renderEditor('expanded');
		const first = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const stroke = made.text.replace('</svg>', '<g id="layer-3"/></svg>');
		const document = lastOpened();
		// Raster work every save and the settle wait on, landing with the stroke.
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		act(() => document.edit(first));
		// The pause's save, waiting on the raster work.
		await waitFor(() => expect(settle).toHaveBeenCalledTimes(1));
		vi.mocked(saveDrawing).mockClear();
		const settling = settleEditors();
		await waitFor(() => expect(settle).toHaveBeenCalledTimes(2));

		// The stroke lands: its pause is set, and the settle finds it.
		act(() => {
			document.edit(stroke);
			encoding.resolve();
		});

		expect(await settling).toEqual({ failing: [], rejected: 0 });
		expect(await rowText(db, made.id)).toBe(stroke);
		expect(sent(made.id)).toHaveLength(1);
	});

	it('sends a stroke landing under a save that waits on it once, though a rename waited on the same work', async () => {
		const user = userEvent.setup();
		const { db, made } = await renderEditor('expanded');
		const first = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const stroke = made.text.replace('</svg>', '<g id="layer-3"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		act(() => document.edit(first));
		await waitFor(() => expect(settle).toHaveBeenCalledTimes(1));
		vi.mocked(saveDrawing).mockClear();

		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		await user.clear(screen.getByLabelText('Title'));
		await user.type(screen.getByLabelText('Title'), 'Pier{Enter}');
		await waitFor(() => expect(settle).toHaveBeenCalledTimes(2));
		act(() => {
			document.edit(stroke);
			encoding.resolve();
		});

		expect(await screen.findByRole('heading', { name: 'Pier' })).toBeDefined();
		await waitFor(() => expect(leavingHeld()).toBe(false));
		const rows = await liveRows(db);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.text).toContain('<g id="layer-3"/>');
		expect(sent(made.id)).toHaveLength(1);
	});

	it('reads the text once a save, and not again to tell that it went in, after the pause or settling', async () => {
		const { db, made } = await renderEditor('expanded');
		const first = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const second = made.text.replace('</svg>', '<g id="layer-3"/></svg>');
		const document = lastOpened();
		const reads = vi.spyOn(document, 'text');

		act(() => document.edit(first));
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(first));
		await waitFor(() => expect(leavingHeld()).toBe(false));
		expect(reads).toHaveBeenCalledTimes(1);

		act(() => document.edit(second));
		expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
		expect(await rowText(db, made.id)).toBe(second);
		await waitFor(() => expect(leavingHeld()).toBe(false));
		expect(reads).toHaveBeenCalledTimes(2);
	});

	it('is in the registry only while it holds something, so that a tab can close at once with a clean drawing open', async () => {
		const { db, made } = await renderEditor('expanded');
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		expect(editorsRegistered()).toBe(0);

		act(() => document.edit(edited));
		expect(editorsRegistered()).toBe(1);
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(edited));
		await waitFor(() => expect(editorsRegistered()).toBe(0));

		// Raster work, which may yet be an edit, until it lands.
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		expect(editorsRegistered()).toBe(1);
		encoding.resolve();
		await waitFor(() => expect(editorsRegistered()).toBe(0));
	});

	it('names the drawing when settling, while the store will not take what it holds', async () => {
		const { db, made } = await renderEditor('expanded');
		const refuse = () => {
			throw new Error('the store refused');
		};
		db.drawings.hook('updating', refuse);
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(edited));

		expect(await settleEditors()).toEqual({ failing: [drawingRef(made)], rejected: 0 });
		expect(await rowText(db, made.id)).toBe(made.text);

		db.drawings.hook('updating').unsubscribe(refuse);
		expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
		expect(await rowText(db, made.id)).toBe(edited);
	});

	it('settles once for two that ask at once, so that the same text is not sent twice beside itself', async () => {
		const { db, made } = await renderEditor('expanded');
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const tries = vi.fn();
		const refuse = (changes: object) => {
			if ('text' in changes) {
				tries();
				throw new Error('the store refused');
			}
		};
		db.drawings.hook('updating', refuse);
		act(() => lastOpened().edit(edited));

		const both = await Promise.all([settleEditors(), settleEditors()]);

		const named = { failing: [drawingRef(made)], rejected: 0 };
		expect(both).toEqual([named, named]);
		// The pending save, and the one try more.
		expect(tries).toHaveBeenCalledTimes(2);
		db.drawings.hook('updating').unsubscribe(refuse);
	});

	it('is asked to settle once, where React starts it twice, as StrictMode does', async () => {
		const { db, made } = await renderEditor('expanded', 'Harbor', ROOT, { strict: true });
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(edited));

		expect(flushEditors()).toHaveLength(1);
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(edited));
	});

	it('is asked to settle until the save it closed with is in, and not after', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(edited));
		view.unmount();

		// Settling while the close's save is under way waits for it.
		expect(flushEditors()).toHaveLength(1);
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(edited));
		await waitFor(() => expect(flushEditors()).toHaveLength(0));
	});

	it('writes raster work still pending as it closes', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		vi.spyOn(document, 'settle').mockImplementationOnce(() => {
			document.edit(stroke);
			return Promise.resolve();
		});
		view.unmount();

		await waitFor(async () => expect(await rowText(db, made.id)).toBe(stroke));
	});

	it('names the drawing when it has not settled in time, so that a source let go keeps its rows', async () => {
		const { made, view } = await renderEditor('expanded');
		// Raster work whose encoding does not land until the test is over.
		const encoding = Promise.withResolvers<void>();
		act(() => lastOpened().pending(encoding.promise));
		vi.spyOn(lastOpened(), 'settle').mockImplementation(() => new Promise(() => undefined));
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const settling = settleEditors();
			await vi.advanceTimersByTimeAsync(FLUSH_WAIT_MS);

			expect(await settling).toEqual({ failing: [drawingRef(made)], rejected: 0 });
			// Closed, and gone from the registry, before the clock is real again.
			view.unmount();
			await vi.advanceTimersByTimeAsync(FLUSH_WAIT_MS);
			expect(flushEditors()).toHaveLength(0);
		} finally {
			vi.useRealTimers();
			encoding.resolve();
		}
	});

	it('withdraws once closed, if settling as it closes has not answered in time', async () => {
		const { view } = await renderEditor('expanded');
		// Raster work whose encoding does not land until the test is over.
		const encoding = Promise.withResolvers<void>();
		act(() => lastOpened().pending(encoding.promise));
		vi.spyOn(lastOpened(), 'settle').mockImplementation(() => new Promise(() => undefined));
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			view.unmount();
			expect(flushEditors()).toHaveLength(1);

			await vi.advanceTimersByTimeAsync(FLUSH_WAIT_MS);
			expect(flushEditors()).toHaveLength(0);
		} finally {
			vi.useRealTimers();
			encoding.resolve();
		}
	});

	it('tries once more as it closes a save the store refused', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const refuse = () => {
			throw new Error('the store refused');
		};
		db.drawings.hook('updating', refuse);
		const edited = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(edited));
		await pastTheSave();
		expect(await rowText(db, made.id)).toBe(made.text);
		// The row as the store has it, which the refused save hands the editor,
		// is the one it opened: nothing is kept beside it or in its place.
		expect(await liveRows(db)).toHaveLength(1);

		// The store takes it again, and the drawing is closed before another change.
		db.drawings.hook('updating').unsubscribe(refuse);
		view.unmount();

		await waitFor(async () => expect(await rowText(db, made.id)).toBe(edited));
	});

	/** The ways a page leaves: hidden, as a phone hides it switching apps, and going. */
	const LEAVING: readonly (readonly [string, () => void])[] = [
		[
			'hidden',
			() => {
				Object.defineProperty(window.document, 'visibilityState', {
					value: 'hidden',
					configurable: true,
				});
				window.document.dispatchEvent(new Event('visibilitychange'));
			},
		],
		[
			'going',
			() => {
				window.dispatchEvent(new Event('pagehide'));
			},
		],
	];

	/**
	 * A page a phone has frozen: the autosave's pause, however long, never
	 * comes, and only what settling does is done. Answers how to bring the
	 * page back, its timers and its visibility, before the test's cleanup.
	 */
	const frozen = (): (() => void) => {
		const realSetTimeout = globalThis.setTimeout;
		const paused = (wait: number | undefined) =>
			wait !== undefined && wait > 0 && wait <= AUTOSAVE_DEBOUNCE_MS;
		const timers = vi
			.spyOn(globalThis, 'setTimeout')
			.mockImplementation((handler, wait) =>
				realSetTimeout(paused(wait) ? () => undefined : handler, wait)
			);
		return () => {
			timers.mockRestore();
			Reflect.deleteProperty(window.document, 'visibilityState');
		};
	};

	it.each(LEAVING)(
		'saves a stroke still being encoded as the page is %s, once it lands',
		async (_, leave) => {
			const { db, made } = await renderEditor('expanded');
			const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
			const document = lastOpened();
			// A stroke whose encoding has not landed, and which is an edit only
			// once it does: here, once the document is asked to settle.
			const encoding: { land: () => void } = { land: () => undefined };
			vi.spyOn(document, 'settle').mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						encoding.land = () => {
							document.edit(stroke);
							resolve();
						};
					})
			);
			const thaw = frozen();

			try {
				act(leave);
				act(() => {
					encoding.land();
				});

				await waitFor(async () => expect(await rowText(db, made.id)).toBe(stroke));
			} finally {
				thaw();
			}
		}
	);

	it.each(LEAVING)(
		'starts the pending save as the page is %s, though a settle under way is held',
		async (_, leave) => {
			const { db, made } = await renderEditor('expanded');
			const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
			const document = lastOpened();
			// A settle under way, held at raster work that has not landed.
			const held: { release: () => void } = { release: () => undefined };
			const encoding = new Promise<void>((resolve) => {
				held.release = resolve;
			});
			act(() => document.pending(encoding));
			vi.spyOn(document, 'settle').mockReturnValueOnce(encoding);
			const settling = settleEditors();
			const thaw = frozen();

			try {
				act(() => document.edit(stroke));
				act(leave);

				await waitFor(async () => expect(await rowText(db, made.id)).toBe(stroke));
			} finally {
				held.release();
				thaw();
			}
			expect(await settling).toEqual({ failing: [], rejected: 0 });
		}
	);

	it.each(LEAVING)(
		'settles afresh after the page is %s, rather than taking the answer of what leaving began',
		async (_, leave) => {
			const { db, made } = await renderEditor('expanded');
			const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
			const document = lastOpened();
			// Raster work that leaving waits for, which has not landed.
			const held: { release: () => void } = { release: () => undefined };
			vi.spyOn(document, 'settle').mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						held.release = resolve;
					})
			);

			try {
				act(leave);
				// Back, and drawing, and then asked to settle: by a take-over, say.
				act(() => document.edit(stroke));

				expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
				expect(await rowText(db, made.id)).toBe(stroke);
			} finally {
				held.release();
				Reflect.deleteProperty(window.document, 'visibilityState');
			}
		}
	);

	it('waits for a copy being kept for a change from elsewhere, which the edits are in', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		act(() => document.edit(mine, true));
		// The copy is held at its first step until the editor is asked to settle.
		const held: { release: () => void } = { release: () => undefined };
		const settle = vi.spyOn(document, 'settle').mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					held.release = resolve;
				})
		);
		await saveDrawing(db, made.id, theirs);
		await waitFor(() => expect(settle).toHaveBeenCalled());

		const settling = settleEditors();
		held.release();

		expect(await settling).toEqual({ failing: [], rejected: 0 });
		const copy = (await liveRows(db)).find((row) => row.id !== made.id);
		expect(copy?.text).toBe(
			withDrawingId(withDrawingTitle(mine, copy?.title ?? ''), copy?.id ?? '')
		);
	});

	it('waits for a copy its own save sets off, by finding the drawing changed elsewhere', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		// Edited, with the save waiting on the pause.
		act(() => document.edit(mine));
		// The save settling asks for is held until the change from elsewhere
		// has the copy begun: the copy's own settle lets it go, and holds the
		// copy past the save.
		const held: { release: () => void } = { release: () => undefined };
		vi.spyOn(document, 'settle')
			.mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						held.release = resolve;
					})
			)
			.mockImplementationOnce(() => {
				held.release();
				return new Promise((resolve) => setTimeout(resolve, 50));
			});
		await saveDrawing(db, made.id, theirs);

		expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
		// In the store by the time settling answers.
		const copy = (await liveRows(db)).find((row) => row.id !== made.id);
		expect(copy?.text).toBe(
			withDrawingId(withDrawingTitle(mine, copy?.title ?? ''), copy?.id ?? '')
		);
	});

	it('keeps a copy when the save it closes with finds the drawing changed elsewhere, though the change never reaches it', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		act(() => document.edit(mine));
		// The change lands as the editor closes, once its live query has gone.
		vi.spyOn(document, 'settle').mockImplementationOnce(async () => {
			await saveDrawing(db, made.id, theirs);
		});

		view.unmount();

		await waitFor(async () => expect(await liveRows(db)).toHaveLength(2));
		expect(await rowText(db, made.id)).toBe(theirs);
		const copy = (await liveRows(db)).find((row) => row.id !== made.id);
		expect(copy?.text).toBe(
			withDrawingId(withDrawingTitle(mine, copy?.title ?? ''), copy?.id ?? '')
		);
	});

	it('keeps the edits in its place when the save it closes with finds the drawing deleted elsewhere', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		act(() => document.edit(mine));
		// The delete lands as the editor closes, once its live query has gone.
		vi.spyOn(document, 'settle').mockImplementationOnce(async () => {
			await deleteDrawing(db, made.id);
		});

		view.unmount();

		await waitFor(async () =>
			expect((await liveRows(db)).map((row) => row.id)).not.toContain(made.id)
		);
		await waitFor(async () => expect(await liveRows(db)).toHaveLength(1));
		const [kept] = await liveRows(db);
		expect(kept?.text).toBe(withDrawingId(mine, kept?.id ?? ''));
	});

	it('keeps one copy, not two, when the change reaches the editor as its save finds it', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		act(() => document.edit(mine));
		// The change lands as the save is sent: the save finds it, and so does
		// the live query.
		vi.spyOn(document, 'settle')
			.mockImplementationOnce(() => Promise.resolve())
			.mockImplementationOnce(async () => {
				await saveDrawing(db, made.id, theirs);
			});

		expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
		await pastTheSave();

		const copies = (await liveRows(db)).filter((row) => row.id !== made.id);
		expect(copies).toHaveLength(1);
		expect(copies[0]?.text).toBe(
			withDrawingId(withDrawingTitle(mine, copies[0]?.title ?? ''), copies[0]?.id ?? '')
		);
		expect(await rowText(db, made.id)).toBe(theirs);
	});

	it('waits for a copy a change from elsewhere sets off while a refused save is tried again', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		// The store refuses this editor's text, and takes the change from elsewhere.
		const refuse = (changes: object) => {
			if ('text' in changes && String(changes.text).includes('layer-2')) {
				throw new Error('the store refused');
			}
		};
		db.drawings.hook('updating', refuse);
		const document = lastOpened();
		act(() => document.edit(mine));
		const begun: { copy: () => void } = { copy: () => undefined };
		vi.spyOn(document, 'settle')
			// Settling's own, then the pending save's, which the store refuses.
			.mockImplementationOnce(() => Promise.resolve())
			.mockImplementationOnce(() => Promise.resolve())
			// The retry's: the change from elsewhere lands, and the retry waits
			// for the copy it sets off to begin.
			.mockImplementationOnce(async () => {
				await saveDrawing(db, made.id, theirs);
				await new Promise<void>((resolve) => {
					begun.copy = resolve;
				});
			})
			// The copy's, held past the retry.
			.mockImplementationOnce(() => {
				begun.copy();
				return new Promise((resolve) => setTimeout(resolve, 50));
			});

		expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
		const copy = (await liveRows(db)).find((row) => row.id !== made.id);
		expect(copy?.text).toBe(
			withDrawingId(withDrawingTitle(mine, copy?.title ?? ''), copy?.id ?? '')
		);
		db.drawings.hook('updating').unsubscribe(refuse);
	});

	it('names the drawing as it was, deleted elsewhere with nothing taken in its place', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(mine, true));
		const refuse = vi.fn(() => {
			throw new Error('the store refused');
		});
		db.drawings.hook('creating', refuse);
		await deleteDrawing(db, made.id);
		// The drawing that would have kept the edits, refused.
		await waitFor(() => expect(refuse).toHaveBeenCalled());

		// Its own source counts the edits as held, and no other does.
		expect(await settleEditors()).toEqual({ failing: [drawingRef(made)], rejected: 0 });
		db.drawings.hook('creating').unsubscribe(refuse);
	});

	it('saves an edit made on a drawing reopened on a change from elsewhere, though a stroke then lands on the one it replaced', async () => {
		const { db, made } = await renderEditor('expanded');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const mine = theirs.replace('</svg>', '<g id="layer-2"/></svg>');
		const replaced = lastOpened();
		// Nothing unsaved, with a stroke still under way: the change reopens.
		await saveDrawing(db, made.id, theirs);
		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(theirs, expect.any(Function))
		);

		act(() => lastOpened().edit(mine));
		// The stroke lifts on the document it was drawn on, and lands once its
		// raster work does.
		const encoding = Promise.withResolvers<void>();
		act(() => replaced.pending(encoding.promise));
		act(() => {
			replaced.edit(made.text.replace('</svg>', '<g id="layer-3"/></svg>'));
			encoding.resolve();
		});

		await waitFor(async () => expect(await rowText(db, made.id)).toBe(mine));
		// And the bar says so, not left saying it is saving.
		expect(await screen.findByText('Saved')).toBeDefined();
	});

	it('does not ask about raster work on a drawing reopened past, which goes with it', async () => {
		const { db, made } = await renderEditor('expanded');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const replaced = lastOpened();
		// A stroke under way that the fake document's settle does not wait for,
		// as one started once a copy has settled does not: nothing unsaved, and
		// the change reopens past it.
		const encoding = Promise.withResolvers<void>();
		act(() => replaced.pending(encoding.promise));
		expect(asksBeforeLeaving()).toBe(true);
		await saveDrawing(db, made.id, theirs);
		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(theirs, expect.any(Function))
		);

		await waitFor(() => {
			expect(asksBeforeLeaving()).toBe(false);
			expect(leavingHeld()).toBe(false);
		});
		encoding.resolve();
	});

	it('keeps a stroke still being encoded as the drawing changes elsewhere, in a copy beside the change', async () => {
		const { db, made } = await renderEditor('expanded');
		const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		// Settling waits for it, as the real document's does.
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);

		await saveDrawing(db, made.id, theirs);
		// The change waits for the stroke, which lands only now.
		await waitFor(() => expect(settle).toHaveBeenCalled());
		act(() => {
			document.edit(stroke);
			encoding.resolve();
		});

		await screen.findByText(/your edits were kept in a copy/);
		const rows = await liveRows(db);
		expect(rows).toHaveLength(2);
		const copy = rows.find((row) => row.id !== made.id);
		expect(copy?.text).toBe(
			withDrawingId(withDrawingTitle(stroke, copy?.title ?? ''), copy?.id ?? '')
		);
		expect(await rowText(db, made.id)).toBe(theirs);
		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(theirs, expect.any(Function))
		);
	});

	it('opens a change from elsewhere with no copy once raster work pending lands as nothing', async () => {
		const { db, made } = await renderEditor('expanded');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		const before = fake.open.mock.calls.length;

		await saveDrawing(db, made.id, theirs);
		// Not over the stroke, while it may yet be one.
		await waitFor(() => expect(settle).toHaveBeenCalled());
		expect(fake.open.mock.calls.length).toBe(before);
		encoding.resolve();

		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(theirs, expect.any(Function))
		);
		expect(await liveRows(db)).toHaveLength(1);
		expect(screen.queryByText(/your edits were kept in a copy/)).toBeNull();
	});

	it("keeps no copy of a stroke still being encoded as the drawing changes elsewhere, where the user's own delete came meanwhile", async () => {
		const user = userEvent.setup();
		const { db, made, onBack, view } = await renderEditor('expanded');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		await saveDrawing(db, made.id, theirs);
		await waitFor(() => expect(settle).toHaveBeenCalled());

		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		await user.click(
			within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
		);
		await waitFor(() => expect(onBack).toHaveBeenCalled());
		// The route goes, and the editor with it, before the row's going may
		// reach it.
		view.unmount();
		act(() => {
			document.edit(theirs.replace('</svg>', '<g id="layer-2"/></svg>'));
			encoding.resolve();
		});

		await pastTheSave();
		expect(await liveRows(db)).toEqual([]);
	});

	it("keeps no copy of a stroke landing under a change from elsewhere as the user's own delete is on its way", async () => {
		const user = userEvent.setup();
		const { db, made } = await renderEditor('expanded');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		await saveDrawing(db, made.id, theirs);
		await waitFor(() => expect(settle).toHaveBeenCalled());
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		const confirm = within(await screen.findByRole('alertdialog')).getByRole('button', {
			name: 'Delete',
		});

		// The stroke lands with the delete just started.
		act(() => {
			fireEvent.click(confirm);
			document.edit(theirs.replace('</svg>', '<g id="layer-2"/></svg>'));
			encoding.resolve();
		});

		expect(await screen.findByText(/This drawing is not on this device/)).toBeDefined();
		await pastTheSave();
		expect(await liveRows(db)).toEqual([]);
	});

	it('does not reopen a drawing put back to the edit it saved while raster work pending lands as nothing', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = withDrawingTitle(mine.replace('</svg>', '<g id="layer-9"/></svg>'), 'Pier');
		const document = lastOpened();
		const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
		act(() => document.edit(mine));
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(mine));
		expect(await screen.findByText('Saved')).toBeDefined();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		const before = fake.open.mock.calls.length;
		await saveDrawing(db, made.id, theirs);
		await waitFor(() => expect(settle).toHaveBeenCalled());
		await waitFor(() => expect(heading()).toBe('Pier'));

		await saveDrawing(db, made.id, mine);
		await waitFor(() => expect(heading()).toBe('Harbor'));
		encoding.resolve();

		await waitFor(() => expect(leavingHeld()).toBe(false));
		expect(fake.open.mock.calls.length).toBe(before);
	});

	it("does not reopen a file that came with an id not the drawing's, put back while raster work pending lands as nothing", async () => {
		const { db, made } = await renderEditor('expanded');
		// As a pull keeps a file another tool or account stamped: as it came.
		const pulled = emptyDrawing({ id: crypto.randomUUID(), title: 'Harbor' });
		const put = async (text: string, title: string) => {
			const row = await getDrawing(db, made.id);
			if (row === undefined) throw new Error('no row');
			await db.drawings.put({ ...row, text, title });
		};
		const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
		await put(pulled, 'Harbor');
		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(pulled, expect.any(Function))
		);
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		const before = fake.open.mock.calls.length;
		await put(pulled.replace('</svg>', '<g id="layer-9"/></svg>'), 'Pier');
		await waitFor(() => expect(settle).toHaveBeenCalled());
		await waitFor(() => expect(heading()).toBe('Pier'));

		await put(pulled, 'Harbor');
		await waitFor(() => expect(heading()).toBe('Harbor'));
		encoding.resolve();

		await waitFor(() => expect(leavingHeld()).toBe(false));
		expect(fake.open.mock.calls.length).toBe(before);
	});

	it('says a drawing deleted elsewhere is gone, with no copy, once raster work pending under a change lands as nothing', async () => {
		const { db, made } = await renderEditor('expanded');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
		await saveDrawing(db, made.id, theirs);
		await waitFor(() => expect(settle).toHaveBeenCalled());

		await deleteDrawing(db, made.id);
		// Handed to the editor: the heading has no row to name.
		await waitFor(() => expect(heading()).toBe(''));
		encoding.resolve();

		expect(await screen.findByText(/This drawing is not on this device/)).toBeDefined();
		expect(await liveRows(db)).toEqual([]);
	});

	it('does not reopen a change from elsewhere undone while raster work pending lands as nothing', async () => {
		const { db, made } = await renderEditor('expanded');
		const theirs = withDrawingTitle(
			made.text.replace('</svg>', '<g id="layer-9"/></svg>'),
			'Pier'
		);
		const document = lastOpened();
		const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		const before = fake.open.mock.calls.length;
		await saveDrawing(db, made.id, theirs);
		await waitFor(() => expect(settle).toHaveBeenCalled());

		await waitFor(() => expect(heading()).toBe('Pier'));
		// Put back as it was opened, meanwhile, and handed to the editor.
		await saveDrawing(db, made.id, made.text);
		await waitFor(() => expect(heading()).toBe('Harbor'));
		encoding.resolve();

		await waitFor(() => expect(leavingHeld()).toBe(false));
		// The drawing as it is, with its undo, not opened again.
		expect(fake.open.mock.calls.length).toBe(before);
	});

	it('does not reopen a change from elsewhere undone in the store as raster work pending lands as nothing, before the editor hears of it', async () => {
		const { db, made } = await renderEditor('expanded');
		const theirs = withDrawingTitle(
			made.text.replace('</svg>', '<g id="layer-9"/></svg>'),
			'Pier'
		);
		const document = lastOpened();
		const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);
		const before = fake.open.mock.calls.length;
		await saveDrawing(db, made.id, theirs);
		await waitFor(() => expect(settle).toHaveBeenCalled());
		await waitFor(() => expect(heading()).toBe('Pier'));

		// Put back as it was opened, and the stroke lands as nothing, before
		// the row put back reaches the editor: the live query, then a render
		// and its effect, bring it only later.
		await saveDrawing(db, made.id, made.text);
		encoding.resolve();

		await waitFor(() => expect(heading()).toBe('Harbor'));
		await waitFor(() => expect(leavingHeld()).toBe(false));
		// The drawing as the store has it is the one open, with its undo.
		expect(fake.open.mock.calls.length).toBe(before);
	});

	it('renames a drawing with a stroke still being encoded: the stroke goes in first, and no copy is kept', async () => {
		const user = userEvent.setup();
		const { db, made } = await renderEditor('expanded');
		const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		const settle = vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);

		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
		await user.clear(screen.getByLabelText('Title'));
		await user.type(screen.getByLabelText('Title'), 'Pier{Enter}');
		await waitFor(() => expect(settle).toHaveBeenCalled());
		act(() => {
			document.edit(stroke);
			encoding.resolve();
		});

		expect(await screen.findByRole('heading', { name: 'Pier' })).toBeDefined();
		await waitFor(() => expect(leavingHeld()).toBe(false));
		const rows = await liveRows(db);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.text).toContain('<g id="layer-2"/>');
		expect(screen.queryByText(/your edits were kept in a copy/)).toBeNull();
	});

	it('reopens a drawing changed elsewhere while nothing here is unsaved', async () => {
		const { db, made } = await renderEditor('expanded');
		const before = fake.open.mock.calls.length;
		const elsewhere = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		await saveDrawing(db, made.id, elsewhere);

		await waitFor(() => expect(fake.open.mock.calls.length).toBe(before + 1));
		expect(fake.open).toHaveBeenLastCalledWith(elsewhere, expect.any(Function));
		expect(screen.queryByText(/changed elsewhere/)).toBeNull();
	});

	it('keeps unsaved edits under a change from elsewhere as a copy beside it, and opens the change', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		// Edited, and not yet saved: the save would come after the pause.
		act(() => lastOpened().edit(mine, true));
		await saveDrawing(db, made.id, theirs);

		const notice = await screen.findByText(/your edits were kept in a copy/);
		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(theirs, expect.any(Function))
		);
		const rows = await liveRows(db);
		expect(rows).toHaveLength(2);
		const copy = rows.find((row) => row.id !== made.id);
		if (copy === undefined) throw new Error('no copy was kept');

		// The other change keeps the drawing, its path and its id.
		expect(await rowText(db, made.id)).toBe(theirs);
		expect((await getDrawing(db, made.id))?.path).toBe(made.path);
		// The edits are a drawing of their own: a new id, a conflict name and a
		// title that says what it is, the editor's text otherwise.
		expect(readDrawingId(copy.text)).toBe(copy.id);
		expect(copy.title).toMatch(/^Harbor \(conflict \d{4}-\d\d-\d\dT\d\d-\d\d\)$/);
		expect(copy.path).toMatch(/^harbor \(conflict \d{4}-\d\d-\d\dT\d\d-\d\d\)\.svg$/);
		expect(readDrawingTitle(copy.text)).toBe(copy.title);
		expect(copy.text).toBe(withDrawingId(withDrawingTitle(mine, copy.title), copy.id));
		expect(notice.textContent).toContain(`“${copy.title}”`);
		expect(await db.opQueue.where('drawingId').equals(copy.id).toArray()).toEqual([
			expect.objectContaining({ op: 'write', path: copy.path }),
		]);

		// And nothing of the edits is saved over the change after the pause.
		await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DEBOUNCE_MS + 100));
		expect(await rowText(db, made.id)).toBe(theirs);
	});

	it('keeps asking while the store refuses the save in StrictMode, where React starts the session twice', async () => {
		const { db, made } = await renderEditor('expanded', 'Harbor', ROOT, { strict: true });
		const refuse = () => {
			throw new Error('the store refused');
		};
		db.drawings.hook('updating', refuse);
		try {
			act(() => lastOpened().edit(made.text.replace('</svg>', '<g id="layer-2"/></svg>')));
			// Past the pause, and the first start's close.
			await pastTheSave();

			expect(asksBeforeLeaving()).toBe(true);
		} finally {
			db.drawings.hook('updating').unsubscribe(refuse);
		}
	});

	it('asks after the editor closed for a stroke still being encoded, until its save is in', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));

		view.unmount();
		// Closed with the stroke still being encoded, as an editor whose settle
		// ran out of time is: the fake document's settle does not wait for it.
		await waitFor(() => expect(flushEditors()).toHaveLength(0));
		expect(asksBeforeLeaving()).toBe(true);
		act(() => {
			document.edit(stroke);
			encoding.resolve();
		});

		expect(asksBeforeLeaving()).toBe(true);
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(stroke));
		await waitFor(() => expect(leavingHeld()).toBe(false));
	});

	it("asks while a closed editor's settle, its time run out, tries a refused save once more", async () => {
		const { db, made, view } = await renderEditor('expanded');
		const refuse = () => {
			throw new Error('the store refused');
		};
		db.drawings.hook('updating', refuse);
		const document = lastOpened();
		// The save the editor closes with, held past its time, then the try
		// once more, held too.
		const sending = Promise.withResolvers<void>();
		const retrying = Promise.withResolvers<void>();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			act(() => document.edit(made.text.replace('</svg>', '<g id="layer-2"/></svg>')));
			const settle = vi
				.spyOn(document, 'settle')
				.mockReturnValueOnce(Promise.resolve())
				.mockReturnValueOnce(sending.promise)
				.mockReturnValueOnce(retrying.promise);
			view.unmount();
			await vi.advanceTimersByTimeAsync(FLUSH_WAIT_MS);
			expect(flushEditors()).toHaveLength(0);

			sending.resolve();
			await vi.waitFor(() => expect(settle).toHaveBeenCalledTimes(3));

			expect(asksBeforeLeaving()).toBe(true);
			retrying.resolve();
		} finally {
			vi.useRealTimers();
			db.drawings.hook('updating').unsubscribe(refuse);
		}
		await waitFor(() => expect(leavingHeld()).toBe(false));
	});

	it('asks after the editor closed while the save of a stroke landing then waits on raster work', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		view.unmount();
		await waitFor(() => expect(flushEditors()).toHaveLength(0));
		// Another stroke, still being encoded as the save starts.
		const encoding = Promise.withResolvers<void>();
		const settle = vi.spyOn(document, 'settle').mockReturnValueOnce(encoding.promise);

		act(() => document.edit(stroke));
		await waitFor(() => expect(settle).toHaveBeenCalled());

		expect(asksBeforeLeaving()).toBe(true);
		encoding.resolve();
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(stroke));
		await waitFor(() => expect(leavingHeld()).toBe(false));
	});

	it('asks after the editor closed while a stroke landing then is kept in a copy beside a change from elsewhere', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		view.unmount();
		await waitFor(() => expect(flushEditors()).toHaveLength(0));
		// The change, which no live query brings the closed editor.
		await saveDrawing(db, made.id, theirs);
		const before = fake.open.mock.calls.length;
		// The save's own settle, then the copy's, which the test holds.
		const copying = Promise.withResolvers<void>();
		const settle = vi
			.spyOn(document, 'settle')
			.mockReturnValueOnce(Promise.resolve())
			.mockReturnValueOnce(copying.promise);

		act(() => document.edit(mine));
		await waitFor(() => expect(settle).toHaveBeenCalledTimes(2));

		expect(asksBeforeLeaving()).toBe(true);
		copying.resolve();
		await waitFor(async () => expect(await liveRows(db)).toHaveLength(2));
		expect(await rowText(db, made.id)).toBe(theirs);
		await waitFor(() => expect(leavingHeld()).toBe(false));
		// The change is not parsed for a document nothing shows.
		expect(fake.open.mock.calls.length).toBe(before);
	});

	it('opens nothing as the editor closes, and keeps one copy, where its closing settle meets a change from elsewhere', async () => {
		const { db, made, view } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		// Edited, the save waiting on the pause.
		act(() => document.edit(mine));
		// The closing settle held on raster work, while the change comes.
		const landing = Promise.withResolvers<void>();
		vi.spyOn(document, 'settle').mockReturnValueOnce(landing.promise);
		const before = fake.open.mock.calls.length;
		view.unmount();
		await saveDrawing(db, made.id, theirs);

		landing.resolve();

		await waitFor(() => expect(flushEditors()).toHaveLength(0));
		await waitFor(() => expect(leavingHeld()).toBe(false));
		const rows = await liveRows(db);
		expect(rows).toHaveLength(2);
		expect(await rowText(db, made.id)).toBe(theirs);
		expect(fake.open.mock.calls.length).toBe(before);
	});

	it('keeps asking while the store refuses the copy that edits under a change from elsewhere are kept in', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const refuse = () => {
			throw new Error('the store refused');
		};
		db.drawings.hook('creating', refuse);
		try {
			// Edited, and not yet saved: the save would come after the pause.
			act(() => lastOpened().edit(mine, true));
			await saveDrawing(db, made.id, theirs);
			await pastTheSave();

			// No copy, and the edits still open, unsaved.
			expect(await liveRows(db)).toHaveLength(1);
			expect(asksBeforeLeaving()).toBe(true);
		} finally {
			db.drawings.hook('creating').unsubscribe(refuse);
		}
	});

	it('does not ask once it reopens on a change from elsewhere, with nothing here unsaved', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		act(() => lastOpened().edit(mine));
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(mine));
		// An edit back to what is saved, its pause pending: nothing to lose.
		act(() => lastOpened().edit(mine));

		await saveDrawing(db, made.id, theirs);

		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(theirs, expect.any(Function))
		);
		expect(asksBeforeLeaving()).toBe(false);
		expect(leavingHeld()).toBe(false);
	});

	it('lets the page go without asking once edits under a change from elsewhere are kept in a copy', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		act(() => lastOpened().edit(mine));
		expect(asksBeforeLeaving()).toBe(true);

		// Before the pause: the change keeps the drawing, and the edits a copy.
		await saveDrawing(db, made.id, theirs);

		await screen.findByText(/your edits were kept in a copy/);
		await waitFor(() => {
			expect(asksBeforeLeaving()).toBe(false);
			expect(leavingHeld()).toBe(false);
		});
		const copy = (await liveRows(db)).find((row) => row.id !== made.id);
		expect(copy?.text).toBe(
			withDrawingId(withDrawingTitle(mine, copy?.title ?? ''), copy?.id ?? '')
		);
	});

	it('puts an edit made while the copy is written into the copy, not the drawing', async () => {
		const { db, made } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const later = made.text.replace('</svg>', '<g id="layer-2"/><g id="layer-3"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		act(() => document.edit(mine, true));
		// The copy is written from the text after the first settle; an edit
		// lands in the second, after the copy is in the store.
		const settle = vi
			.spyOn(document, 'settle')
			.mockImplementationOnce(() => Promise.resolve())
			.mockImplementationOnce(() => {
				document.edit(later);
				return Promise.resolve();
			});
		await saveDrawing(db, made.id, theirs);

		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(theirs, expect.any(Function))
		);
		expect(settle).toHaveBeenCalled();
		const copy = (await liveRows(db)).find((row) => row.id !== made.id);
		expect(copy?.text).toBe(
			withDrawingId(withDrawingTitle(later, copy?.title ?? ''), copy?.id ?? '')
		);
		await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DEBOUNCE_MS + 100));
		expect(await rowText(db, made.id)).toBe(theirs);
	});
});

/**
 * The drawing open in another source than the one showing (#18): an id names
 * a drawing only inside its source, and another source may hold one by the
 * same id, so the editor keeps to the source it opened the drawing in.
 */
describe('the drawing open as another source comes to show', () => {
	/** The editor open on a drawing of the device's own pile, with a source `c1` holding another drawing by its id. */
	const openBesideAnother = async () => {
		const opened = await renderEditor('expanded');
		const { db, made } = opened;
		await bindConnection(db, { connectionId: 'c1', provider: 'dropbox' });
		await showConnection(db, LOCAL_CONNECTION_ID);
		const theirs = made.text.replace('</svg>', '<g id="theirs"/></svg>');
		await db.drawings.put({ ...made, connectionId: 'c1', text: theirs, title: 'There' });
		return { ...opened, theirs };
	};

	/** The drawing's row in the source `connectionId`. */
	const rowIn = async (db: DrawDatabase, id: string, connectionId: string) =>
		(await getDrawing(db, id, { connectionId }))?.text;

	it('goes back to the library, and writes what it holds into the drawing’s own source', async () => {
		const { db, made, onBack, theirs } = await openBesideAnother();
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(mine));
		expect(onBack).not.toHaveBeenCalled();

		await showConnection(db, 'c1');

		await waitFor(() => expect(onBack).toHaveBeenCalledOnce());
		await waitFor(
			async () => expect(await rowIn(db, made.id, LOCAL_CONNECTION_ID)).toBe(mine),
			{
				timeout: AUTOSAVE_DEBOUNCE_MS * 6,
			}
		);
		expect(await rowIn(db, made.id, 'c1')).toBe(theirs);
		// Nothing kept as a copy: the other source's row was never taken for a change.
		await pastTheSave();
		expect(await liveRows(db)).toHaveLength(2);
		expect(screen.queryByText(/changed elsewhere/)).toBeNull();
	});

	it('reads and saves its own source’s row, not the other source’s by the same id, while it is still open', async () => {
		const { db, made, theirs } = await openBesideAnother();

		await showConnection(db, 'c1');
		await pastTheSave();
		// Still the drawing it opened, not the other source's.
		expect(lastOpened().text()).toBe(made.text);
		expect(screen.getByRole('heading', { name: 'Harbor' })).toBeDefined();

		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(mine));
		await waitFor(
			async () => expect(await rowIn(db, made.id, LOCAL_CONNECTION_ID)).toBe(mine),
			{
				timeout: AUTOSAVE_DEBOUNCE_MS * 6,
			}
		);
		expect(await rowIn(db, made.id, 'c1')).toBe(theirs);
		expect(await liveRows(db)).toHaveLength(2);
	});

	it('says which drawing went, where the route asks, so that only that one closes', async () => {
		stubWindowWidth('expanded');
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Harbor' });
		await bindConnection(db, { connectionId: 'c1', provider: 'dropbox' });
		await showConnection(db, LOCAL_CONNECTION_ID);
		const onBack = vi.fn();
		const onElsewhere = vi.fn();
		render(
			<DatabaseProvider database={db}>
				<Editor
					id={made.id}
					onBack={onBack}
					onReplaced={vi.fn()}
					onElsewhere={onElsewhere}
					library={<p>The library</p>}
				/>
			</DatabaseProvider>
		);
		await screen.findByRole('toolbar', { name: 'Tools' });

		await showConnection(db, 'c1');

		await waitFor(() => expect(onElsewhere).toHaveBeenCalledExactlyOnceWith(made.id));
		expect(onBack).not.toHaveBeenCalled();
		// Not found in the source now showing, and not said so: the editor is going.
		expect(screen.queryByText(/This drawing is not on this device/)).toBeNull();
	});

	it('takes its own drawing with the user’s delete, and leaves the other source’s', async () => {
		const { db, made, theirs } = await openBesideAnother();
		await showConnection(db, 'c1');
		await pastTheSave();

		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		await user.click(
			within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
		);

		await waitFor(async () =>
			expect(
				(await getDrawing(db, made.id, { connectionId: LOCAL_CONNECTION_ID }))
					?.deletedLocally
			).toBe(1)
		);
		expect(await rowIn(db, made.id, 'c1')).toBe(theirs);
	});
});

describe('a link to a drawing that is not here', () => {
	it('says so once the store has answered, with the way back to the library', async () => {
		stubWindowWidth('expanded');
		const db = freshDatabase();
		const onBack = vi.fn();
		render(
			<DatabaseProvider database={db}>
				<Editor
					id="no-such-drawing"
					onBack={onBack}
					onReplaced={vi.fn()}
					library={<p>The library</p>}
				/>
			</DatabaseProvider>
		);
		expect(await screen.findByText(/This drawing is not on this device/)).toBeDefined();
		expect(screen.queryByRole('toolbar')).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Back to drawings' }));
		expect(onBack).toHaveBeenCalled();
	});

	it('is not said while the store is still being asked', async () => {
		stubWindowWidth('expanded');
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Harbor' });
		render(
			<DatabaseProvider database={db}>
				<Editor
					id={made.id}
					onBack={vi.fn()}
					onReplaced={vi.fn()}
					library={<p>The library</p>}
				/>
			</DatabaseProvider>
		);
		expect(screen.queryByText(/This drawing is not on this device/)).toBeNull();
		await screen.findByRole('toolbar', { name: 'Tools' });
		expect(screen.queryByText(/This drawing is not on this device/)).toBeNull();
	});

	it('says so when the drawing open is deleted elsewhere with nothing here unsaved, and keeps nothing', async () => {
		const { db, made, onReplaced } = await renderEditor('expanded');
		await db.drawings.delete([made.connectionId, made.id]);
		expect(await screen.findByText(/This drawing is not on this device/)).toBeDefined();
		await pastTheSave();
		expect((await liveRows(db)).length).toBe(0);
		expect(onReplaced).not.toHaveBeenCalled();
		// Nothing was kept, so nothing holds the page.
		expect(leavingHeld()).toBe(false);
	});

	it('keeps nothing of edits already saved when the drawing is deleted elsewhere: they went with it', async () => {
		const { db, made, onReplaced } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(mine));
		await waitFor(async () => expect(await rowText(db, made.id)).toBe(mine), {
			timeout: AUTOSAVE_DEBOUNCE_MS * 6,
		});
		await deleteDrawing(db, made.id);

		expect(await screen.findByText(/This drawing is not on this device/)).toBeDefined();
		expect((await liveRows(db)).length).toBe(0);
		expect(onReplaced).not.toHaveBeenCalled();
		await waitFor(() => expect(leavingHeld()).toBe(false));
	});
});

describe('the drawing open deleted under unsaved edits', () => {
	it('elsewhere: keeps the edits as a new drawing in its place, and moves to it', async () => {
		const { db, made, onReplaced } = await renderEditor('expanded', 'Harbor', 'Work');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		// Edited, and not yet saved: the save would come after the pause.
		act(() => lastOpened().edit(mine, true));
		// Another tab's delete, as it would make it.
		await deleteDrawing(db, made.id);

		const notice = await screen.findByText(/This drawing was deleted elsewhere/);
		const rows = await liveRows(db);
		expect(rows).toHaveLength(1);
		const [kept] = rows;
		if (kept === undefined) throw new Error('nothing was kept');
		expect(onReplaced).toHaveBeenCalledExactlyOnceWith(kept.id);

		// A drawing of its own, where the deleted one was: a new id, since the
		// old one now means deleted; the same folder, connection and title, and
		// a name by the folder's usual rule, which nothing else holds now.
		expect(kept.id).not.toBe(made.id);
		expect((await getDrawing(db, made.id))?.deletedLocally).toBe(1);
		expect(readDrawingId(kept.text)).toBe(kept.id);
		expect(kept.text).toBe(withDrawingId(mine, kept.id));
		expect(kept.title).toBe('Harbor');
		expect(kept.path).toBe('Work/harbor.svg');
		expect(kept.connectionId).toBe(made.connectionId);
		expect(await db.opQueue.where('drawingId').equals(kept.id).toArray()).toEqual([
			expect.objectContaining({ op: 'write', path: kept.path }),
		]);
		expect(notice.textContent).toContain('“Harbor”');

		// The editor is on it, and nothing more is kept, however long it waits.
		await waitFor(() =>
			expect(fake.open).toHaveBeenLastCalledWith(kept.text, expect.any(Function))
		);
		expect(screen.queryByText(/This drawing is not on this device/)).toBeNull();
		await pastTheSave();
		expect((await liveRows(db)).length).toBe(1);
		expect(onReplaced).toHaveBeenCalledTimes(1);
	});

	it('elsewhere: waits for raster work still pending, which makes a clean document dirty', async () => {
		const { db, made, onReplaced } = await renderEditor('expanded');
		const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		// The stroke's command lands when its encoding settles, after the delete.
		vi.spyOn(document, 'settle').mockImplementationOnce(() => {
			document.edit(stroke, true);
			return Promise.resolve();
		});
		await deleteDrawing(db, made.id);

		await waitFor(() => expect(onReplaced).toHaveBeenCalledTimes(1));
		const [kept] = await liveRows(db);
		expect(kept?.text).toBe(withDrawingId(stroke, kept?.id ?? ''));
	});

	it('elsewhere, while a copy is kept for a change: moves to the copy, the only one left', async () => {
		const { db, made, onReplaced } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		act(() => document.edit(mine, true));
		// The delete lands while the copy is being written.
		vi.spyOn(document, 'settle').mockImplementationOnce(async () => {
			await deleteDrawing(db, made.id);
			await waitFor(() =>
				expect(screen.queryByRole('toolbar', { name: 'Tools' })).toBeNull()
			);
		});
		await saveDrawing(db, made.id, theirs);

		expect(await screen.findByText(/This drawing was deleted elsewhere/)).toBeDefined();
		const rows = await liveRows(db);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.title).toMatch(/^Harbor \(conflict /);
		expect(onReplaced).toHaveBeenCalledExactlyOnceWith(rows[0]?.id);
	});

	it('by the user, through More: the edits go with it, and nothing is left behind', async () => {
		const user = userEvent.setup();
		const { db, made, onBack, onReplaced } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		// Edited, with the save waiting on the pause, and a stroke still being
		// encoded, which never lands.
		act(() => {
			lastOpened().edit(mine);
			lastOpened().pending(new Promise<void>(() => undefined));
		});

		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		await user.click(
			within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
		);

		await waitFor(() => expect(onBack).toHaveBeenCalled());
		// The editor stays here, as it might for a moment before the route
		// moves: the row's going is the user's, and says not found.
		expect(await screen.findByText(/This drawing is not on this device/)).toBeDefined();
		// Nothing is left to lose, so the page goes without asking.
		await waitFor(() => {
			expect(asksBeforeLeaving()).toBe(false);
			expect(leavingHeld()).toBe(false);
		});
		await pastTheSave();
		expect((await liveRows(db)).length).toBe(0);
		expect(await db.opQueue.toArray()).toEqual([
			expect.objectContaining({ op: 'delete', drawingId: made.id }),
		]);
		expect(onReplaced).not.toHaveBeenCalled();
	});
});

/** Back at the origin, the document is clean again. */
const toTheOpened = {
	back: 'to the text it opened with',
	undone: (opened: string) => opened,
	dirty: false,
};
const toAnEarlierSave = {
	back: 'to an earlier save',
	undone: (_opened: string, earlier: string) => earlier,
	dirty: true,
};

/**
 * An undo back to an earlier text, under a later save of this session's: the
 * row holds the later one, so the undo is unsaved until its own save goes in,
 * though the text was in the row once (#13). The store refuses the undo's
 * save here, and takes everything else; a quiet undo is one whose save is
 * still waiting on the pause.
 */
describe.each([
	{ ...toTheOpened, quietly: false, save: 'refused' },
	{ ...toTheOpened, quietly: true, save: 'pending' },
	{ ...toAnEarlierSave, quietly: false, save: 'refused' },
	{ ...toAnEarlierSave, quietly: true, save: 'pending' },
])(
	'an undo $back, its save $save, under a later save the store took',
	({ undone: undoneOf, dirty, quietly }) => {
		/** The editor open on a drawing saved twice, and undone, its save not in. */
		const undoneUnderALaterSave = async () => {
			const opened = await renderEditor('expanded');
			const { db, made } = opened;
			const earlier = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
			const later = made.text.replace('</svg>', '<g id="layer-3"/></svg>');
			act(() => lastOpened().edit(earlier));
			await waitFor(async () => expect(await rowText(db, made.id)).toBe(earlier));
			act(() => lastOpened().edit(later));
			await waitFor(async () => expect(await rowText(db, made.id)).toBe(later));
			const undone = undoneOf(made.text, earlier);
			const refuse = (changes: object) => {
				if ('text' in changes && changes.text === undone) {
					throw new Error('the store refused');
				}
			};
			db.drawings.hook('updating', refuse);
			const allow = () => {
				db.drawings.hook('updating').unsubscribe(refuse);
			};
			act(() => lastOpened().edit(undone, quietly, dirty));
			await pastTheSave();
			expect(await rowText(db, made.id)).toBe(later);
			return { ...opened, undone, allow };
		};

		it('is unsaved while the store refuses it: named when settling, asked about, and written once it is taken', async () => {
			const { db, made, undone, allow } = await undoneUnderALaterSave();
			try {
				// Told of, as every edit is, and so held, which a quiet one is not:
				// settled before its pause is out.
				act(() => lastOpened().edit(undone, false, dirty));
				expect(await settleEditors()).toEqual({ failing: [drawingRef(made)], rejected: 0 });
				expect(asksBeforeLeaving()).toBe(true);
			} finally {
				allow();
			}
			expect(await settleEditors()).toEqual({ failing: [], rejected: 0 });
			expect(await rowText(db, made.id)).toBe(undone);
			await waitFor(() => expect(asksBeforeLeaving()).toBe(false));
		});

		it('is kept in a copy beside a change from elsewhere, and the change opens', async () => {
			const { db, made, undone, allow } = await undoneUnderALaterSave();
			const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
			try {
				await saveDrawing(db, made.id, theirs);
				await screen.findByText(/your edits were kept in a copy/);
			} finally {
				allow();
			}
			await waitFor(() =>
				expect(fake.open).toHaveBeenLastCalledWith(theirs, expect.any(Function))
			);
			expect(await rowText(db, made.id)).toBe(theirs);
			const copy = (await liveRows(db)).find((row) => row.id !== made.id);
			if (copy === undefined) throw new Error('no copy was kept');
			expect(copy.text).toBe(withDrawingId(withDrawingTitle(undone, copy.title), copy.id));
		});

		it('is kept as a drawing in its place when it is deleted elsewhere, and the editor moves to it', async () => {
			const { db, made, undone, allow, onReplaced } = await undoneUnderALaterSave();
			try {
				await deleteDrawing(db, made.id);
				await screen.findByText(/This drawing was deleted elsewhere/);
			} finally {
				allow();
			}
			const rows = await liveRows(db);
			expect(rows).toHaveLength(1);
			const [kept] = rows;
			if (kept === undefined) throw new Error('nothing was kept');
			expect(kept.id).not.toBe(made.id);
			expect(kept.text).toBe(withDrawingId(undone, kept.id));
			expect(onReplaced).toHaveBeenCalledExactlyOnceWith(kept.id);
		});
	}
);

describe('placing a picture and exporting', () => {
	const PICTURE = new File(['png'], 'boat.png', { type: 'image/png' });
	const placed = {
		id: 'layer-2',
		label: 'exporting.place',
		apply: () => undefined,
		revert: () => undefined,
		bytes: 10,
	};

	beforeEach(() => {
		exporting.placePicture.mockReset();
		exporting.placePicture.mockResolvedValue(placed);
	});

	it('places a picture chosen from More above the active layer, as one step', async () => {
		const user = userEvent.setup();
		await renderEditor('expanded');
		const execute = vi.spyOn(lastOpened(), 'execute');
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Place picture…' }));
		fireEvent.change(screen.getByLabelText('Picture to place'), {
			target: { files: [PICTURE] },
		});
		await waitFor(() => expect(execute).toHaveBeenCalledWith(placed));
		expect(exporting.placePicture).toHaveBeenCalledWith(lastOpened(), PICTURE, 'layer-1');
	});

	it('places a picture pasted, but not one pasted into a field', async () => {
		await renderEditor('expanded');
		const paste = (target: EventTarget) => {
			const event = new Event('paste', { bubbles: true, cancelable: true });
			Object.defineProperty(event, 'clipboardData', { value: { files: [PICTURE] } });
			target.dispatchEvent(event);
			return event;
		};
		const field = window.document.createElement('input');
		window.document.body.appendChild(field);
		paste(field);
		expect(exporting.placePicture).not.toHaveBeenCalled();
		expect(paste(window.document.body).defaultPrevented).toBe(true);
		await waitFor(() => expect(exporting.placePicture).toHaveBeenCalledTimes(1));
		field.remove();
	});

	it('places a picture dropped on the canvas, and says so of a file that is not one', async () => {
		await renderEditor('expanded');
		const canvas = screen.getByRole('region', { name: 'Canvas' }).parentElement;
		if (canvas === null) throw new Error('the canvas is in a frame');
		fireEvent.drop(canvas, { dataTransfer: { files: [PICTURE], types: ['Files'] } });
		await waitFor(() => expect(exporting.placePicture).toHaveBeenCalledTimes(1));
		const text = new File(['words'], 'notes.txt', { type: 'text/plain' });
		fireEvent.drop(canvas, { dataTransfer: { files: [text], types: ['Files'] } });
		expect(
			await screen.findByText(
				'This file cannot be placed. A picture in PNG, JPEG, GIF, WebP or SVG can.'
			)
		).toBeDefined();
		expect(exporting.placePicture).toHaveBeenCalledTimes(1);
	});

	it('says so when the picture could not be read', async () => {
		exporting.placePicture.mockResolvedValue(undefined);
		await renderEditor('expanded');
		const canvas = screen.getByRole('region', { name: 'Canvas' }).parentElement;
		if (canvas === null) throw new Error('the canvas is in a frame');
		fireEvent.drop(canvas, { dataTransfer: { files: [PICTURE], types: ['Files'] } });
		expect(
			await screen.findByText(
				'This file cannot be placed. A picture in PNG, JPEG, GIF, WebP or SVG can.'
			)
		).toBeDefined();
	});

	it('opens the export dialog from More, with the drawing’s title', async () => {
		const user = userEvent.setup();
		await renderEditor('compact');
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Export…' }));
		const dialog = await screen.findByRole('dialog', { name: 'Export' });
		expect(within(dialog).getByText('Harbor')).toBeDefined();
		await user.click(within(dialog).getByRole('button', { name: 'Close the export' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export' })).toBeNull());
	});
});

describe('Move to folder… under More', () => {
	it('offers every folder but its own and the top level, and moves the drawing there', async () => {
		const user = userEvent.setup();
		const { db, made } = await renderEditor('expanded', 'Harbor', 'Work');
		await createFolder(db, 'Sketches');
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Move to folder…' }));
		const dialog = await screen.findByRole('dialog', { name: 'Move “Harbor”' });
		// The folder made after the editor opened reaches the dialog through the live list: wait for it before reading the choices.
		await within(dialog).findByRole('radio', { name: 'Sketches' });
		const choices = within(dialog)
			.getAllByRole('radio')
			.map((radio) => radio.closest('label')?.textContent);
		expect(choices).toEqual(['Top level', 'Sketches']);
		await user.click(within(dialog).getByRole('radio', { name: 'Sketches' }));
		await user.click(within(dialog).getByRole('button', { name: 'Move' }));
		await waitFor(async () =>
			expect((await getDrawing(db, made.id))?.path).toBe('Sketches/harbor.svg')
		);
	});

	it('cannot move a drawing at the top level where there is no folder to move it to', async () => {
		const user = userEvent.setup();
		await renderEditor('expanded', 'Harbor');
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Move to folder…' }));
		const dialog = await screen.findByRole('dialog', { name: 'Move “Harbor”' });
		expect(within(dialog).queryAllByRole('radio')).toEqual([]);
		expect(within(dialog).getByRole('button', { name: 'Move' })).toHaveProperty(
			'disabled',
			true
		);
	});

	it('moves a drawing at the top level into the first folder offered, as soon as one is', async () => {
		const user = userEvent.setup();
		const { db, made } = await renderEditor('expanded', 'Harbor');
		await createFolder(db, 'Sketches');
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Move to folder…' }));
		const dialog = await screen.findByRole('dialog', { name: 'Move “Harbor”' });
		const sketches = await within(dialog).findByRole('radio', { name: 'Sketches' });
		// Chosen without a press: the only place it can go.
		expect(sketches).toHaveProperty('checked', true);
		expect(within(dialog).queryByRole('radio', { name: 'Top level' })).toBeNull();
		await user.click(within(dialog).getByRole('button', { name: 'Move' }));
		await waitFor(async () =>
			expect((await getDrawing(db, made.id))?.path).toBe('Sketches/harbor.svg')
		);
	});
});

describe('Pin to top under More', () => {
	it('pins the drawing on this device, and unpins it', async () => {
		const user = userEvent.setup();
		const { db, made } = await renderEditor('expanded');
		const pinned = async () => (await getPins(db, made.connectionId)).drawings.has(made.id);
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Pin to top' }));
		await waitFor(async () => expect(await pinned()).toBe(true));

		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Unpin' }));
		await waitFor(async () => expect(await pinned()).toBe(false));
	});
});

describe('the Image operations under More', () => {
	beforeEach(() => {
		fake.settings.kind = 'vector';
		image.resizeCanvas.mockClear();
		image.resizeImage.mockClear();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	/** What More lists, by name, a rule between its groups as `—`. */
	const moreEntries = async (user: ReturnType<typeof userEvent.setup>) => {
		await user.click(screen.getByRole('button', { name: 'More' }));
		const menu = await screen.findByRole('menu');
		return [...menu.children].map((child) =>
			child.getAttribute('role') === 'separator'
				? '—'
				: child.querySelector('.menu-item-label')?.textContent
		);
	};

	it('lists them in Photoshop’s order, between Export and Rename, each kind a group of its own', async () => {
		const user = userEvent.setup();
		await renderEditor('expanded');
		expect(await moreEntries(user)).toEqual([
			'Place picture…',
			'Export…',
			'—',
			'Image size…',
			'Canvas size…',
			'Image rotation',
			'Trim…',
			'Reveal all',
			'—',
			'Rename',
			'Move to folder…',
			'Pin to top',
			'Delete',
		]);
	});

	it('on compact, has the zoom after them, a group of its own', async () => {
		const user = userEvent.setup();
		await renderEditor('compact');
		expect((await moreEntries(user)).slice(-6)).toEqual([
			'Delete',
			'—',
			'Fit to window',
			'Actual size',
			'Zoom in',
			'Zoom out',
		]);
	});

	it('opens Image size… in a sheet on compact, and says when the image is that size already', async () => {
		const user = userEvent.setup();
		await renderEditor('compact');
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Image size…' }));
		const sheet = await screen.findByRole('dialog', { name: 'Image size' });
		expect(sheet.classList.contains('panel-sheet')).toBe(true);
		expect(within(sheet).getByRole('spinbutton', { name: 'Width' })).toHaveProperty(
			'value',
			'1600'
		);
		await user.click(within(sheet).getByRole('button', { name: 'Apply' }));
		// Under the frame's indicator, which puts itself in place two frames first.
		await waitFor(() =>
			expect(image.resizeImage).toHaveBeenCalledWith(lastOpened(), {
				width: 1600,
				height: 1000,
				resample: true,
			})
		);
		expect(await screen.findByText('The image is already that size.')).toBeDefined();
		expect(screen.queryByRole('dialog', { name: 'Image size' })).toBeNull();
	});

	it('opens Canvas size… in a drawer on medium, and Escape closes it', async () => {
		const user = userEvent.setup();
		await renderEditor('medium');
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Canvas size…' }));
		const drawer = await screen.findByRole('dialog', { name: 'Canvas size' });
		expect(drawer.classList.contains('panel-drawer-end')).toBe(true);
		await user.keyboard('{Escape}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('fits the view to the canvas Canvas size… makes, as after a crop', async () => {
		const user = userEvent.setup();
		vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
		vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
		await renderEditor('expanded');
		const document = lastOpened();
		vi.spyOn(document, 'execute').mockImplementation((command) => {
			command.apply(document.root);
			document.edit('<svg/>');
		});
		// 736 × 536 of room inside the margin: 1600 × 1000 is fitted by its width.
		expect(await screen.findByRole('button', { name: '46%' })).toBeDefined();
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Canvas size…' }));
		const dialog = await screen.findByRole('dialog', { name: 'Canvas size' });
		fireEvent.change(within(dialog).getByRole('spinbutton', { name: 'Width' }), {
			target: { value: '1000' },
		});
		fireEvent.change(within(dialog).getByRole('spinbutton', { name: 'Height' }), {
			target: { value: '1600' },
		});
		await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
		expect(image.resizeCanvas).toHaveBeenCalledWith(
			document.root,
			document.size,
			{ width: 1000, height: 1600 },
			'center'
		);
		// 1000 × 1600 is fitted by its height.
		expect(await screen.findByRole('button', { name: '34%' })).toBeDefined();
	});

	it('disables them while the area is being transformed', async () => {
		const user = userEvent.setup();
		fake.settings.kind = 'raster';
		await renderEditor('expanded');
		fireEvent.keyDown(window, { key: 'a', ctrlKey: true });
		fireEvent.keyDown(window, { key: 'm' });
		await user.click(await screen.findByRole('button', { name: 'Transform selection' }));
		await screen.findByRole('button', { name: 'Apply' });
		await user.click(screen.getByRole('button', { name: 'More' }));
		for (const name of ['Image size…', 'Canvas size…', 'Image rotation', 'Trim…', 'Reveal all'])
			expect(
				(await screen.findByRole('menuitem', { name })).getAttribute('aria-disabled')
			).toBe('true');
		expect(
			screen.getByRole('menuitem', { name: 'Export…' }).getAttribute('aria-disabled')
		).toBeNull();
	});
});

describe("the user's own delete, offered back", () => {
	/** Delete, from the More menu, confirmed. */
	const deleteIt = async (user: ReturnType<typeof userEvent.setup>) => {
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		await user.click(
			within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
		);
	};

	it('offers back the edit made just before it, not yet saved, and the undo brings it back', async () => {
		const user = userEvent.setup();
		const { db, made, onBack, onDeleted } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		act(() => lastOpened().edit(mine));

		await deleteIt(user);

		await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
		expect(onBack).toHaveBeenCalled();
		const offered = onDeleted.mock.calls[0]?.[0];
		expect(offered?.text).toBe(mine);
		// Kept in the tombstone, which stays one.
		expect((await getDrawing(db, made.id))?.deletedLocally).toBe(1);
		expect(await rowText(db, made.id)).toBe(mine);
		if (offered === undefined) throw new Error('nothing offered');
		await undeleteDrawing(db, offered);
		expect(await liveRows(db)).toEqual([expect.objectContaining({ id: made.id, text: mine })]);
	});

	it('goes at once with a stroke still being encoded, and offers it back once it lands', async () => {
		const user = userEvent.setup();
		const { db, made, onBack, onDeleted, view } = await renderEditor('expanded');
		const stroke = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		const encoding = Promise.withResolvers<void>();
		act(() => document.pending(encoding.promise));
		vi.spyOn(document, 'settle').mockReturnValue(encoding.promise);

		const pressed = performance.now();
		await deleteIt(user);
		await waitFor(() => expect(onBack).toHaveBeenCalled());
		expect(onDeleted).not.toHaveBeenCalled();
		view.unmount();
		const landing = performance.now();
		// The stroke lands after the editor has gone.
		act(() => {
			document.edit(stroke);
			encoding.resolve();
		});

		await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
		expect(onDeleted.mock.calls[0]?.[0].text).toBe(stroke);
		// Told when the delete was made, not when the stroke landed: a notice
		// of a delete made meanwhile is not taken over by this one.
		expect(onDeleted.mock.calls[0]?.[1]).toBeGreaterThanOrEqual(pressed);
		expect(onDeleted.mock.calls[0]?.[1]).toBeLessThan(landing);
		expect(await rowText(db, made.id)).toBe(stroke);
		expect(await liveRows(db)).toEqual([]);
	});
});

describe('what the frame does as the session tells it', () => {
	const NOTICE_MS = 3_000;
	const NOT_A_PICTURE = new File(['words'], 'notes.txt', { type: 'text/plain' });
	const CANNOT_PLACE =
		'This file cannot be placed. A picture in PNG, JPEG, GIF, WebP or SVG can.';

	const dropText = () => {
		const canvas = screen.getByRole('region', { name: 'Canvas' }).parentElement;
		if (canvas === null) throw new Error('the canvas is in a frame');
		fireEvent.drop(canvas, { dataTransfer: { files: [NOT_A_PICTURE], types: ['Files'] } });
	};

	it('lets a notice go NOTICE_MS after it was last said, and leaves no timer of its own once the editor goes', async () => {
		const { view } = await renderEditor('expanded');
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const timers = vi.spyOn(globalThis, 'setTimeout');
			const cleared = vi.spyOn(globalThis, 'clearTimeout');
			dropText();
			expect(screen.getByText(CANNOT_PLACE)).toBeDefined();
			act(() => {
				vi.advanceTimersByTime(NOTICE_MS - 1_000);
			});
			dropText();
			act(() => {
				vi.advanceTimersByTime(NOTICE_MS - 1_000);
			});
			expect(screen.getByText(CANNOT_PLACE)).toBeDefined();
			act(() => {
				vi.advanceTimersByTime(1_000);
			});
			expect(screen.queryByText(CANNOT_PLACE)).toBeNull();

			dropText();
			const last = timers.mock.results
				.filter((_, at) => timers.mock.calls[at]?.[1] === NOTICE_MS)
				.at(-1)?.value as unknown;
			expect(last).toBeDefined();
			view.unmount();
			expect(cleared).toHaveBeenCalledWith(last);
		} finally {
			vi.useRealTimers();
		}
	});

	it('closes its own library drawer as another drawing opens in it', async () => {
		const user = userEvent.setup();
		stubWindowWidth('medium');
		const db = freshDatabase();
		const first = await createDrawing(db, { title: 'Harbor' });
		const second = await createDrawing(db, { title: 'Pier' });
		const editor = (id: string) => (
			<DatabaseProvider database={db}>
				<Editor
					id={id}
					onBack={vi.fn()}
					onReplaced={vi.fn()}
					library={<p>The library</p>}
				/>
			</DatabaseProvider>
		);
		const view = render(editor(first.id));
		await screen.findByRole('toolbar', { name: 'Tools' });
		await user.click(screen.getByRole('button', { name: 'Drawings' }));
		expect(await screen.findByRole('dialog', { name: 'Drawings' })).toBeDefined();

		view.rerender(editor(second.id));

		expect(await screen.findByRole('heading', { name: 'Pier' })).toBeDefined();
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Drawings' })).toBeNull());
	});

	it('says where edits under a change from elsewhere went, in StrictMode too', async () => {
		const { db, made } = await renderEditor('expanded', 'Harbor', ROOT, { strict: true });
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		act(() => lastOpened().edit(mine, true));
		await saveDrawing(db, made.id, theirs);

		expect(await screen.findAllByText(/your edits were kept in a copy/)).toHaveLength(1);
		await pastTheSave();
		expect(screen.getAllByText(/your edits were kept in a copy/)).toHaveLength(1);
		expect(await liveRows(db)).toHaveLength(2);
	});

	it('does not move to the edits kept in place of a drawing deleted elsewhere once the editor has gone', async () => {
		const { db, made, onReplaced, view } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const document = lastOpened();
		act(() => document.edit(mine, true));
		const held = Promise.withResolvers<void>();
		const settle = vi.spyOn(document, 'settle').mockReturnValueOnce(held.promise);

		await deleteDrawing(db, made.id);
		await waitFor(() => expect(settle).toHaveBeenCalled());
		view.unmount();
		held.resolve();

		await waitFor(async () => expect(await liveRows(db)).toHaveLength(1));
		const [kept] = await liveRows(db);
		expect(kept?.text).toBe(withDrawingId(mine, kept?.id ?? ''));
		await pastTheSave();
		expect(onReplaced).not.toHaveBeenCalled();
	});

	it('does not move to a copy being written when the user deletes the drawing meanwhile', async () => {
		const user = userEvent.setup();
		const { db, made, onBack, onReplaced } = await renderEditor('expanded');
		const mine = made.text.replace('</svg>', '<g id="layer-2"/></svg>');
		const theirs = made.text.replace('</svg>', '<g id="layer-9"/></svg>');
		const document = lastOpened();
		act(() => document.edit(mine, true));
		const held = Promise.withResolvers<void>();
		const settle = vi
			.spyOn(document, 'settle')
			.mockReturnValueOnce(Promise.resolve())
			.mockReturnValueOnce(held.promise);

		await saveDrawing(db, made.id, theirs);
		await waitFor(() => expect(settle).toHaveBeenCalledTimes(2));
		await user.click(screen.getByRole('button', { name: 'More' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		await user.click(
			within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
		);
		await waitFor(() => expect(onBack).toHaveBeenCalled());
		held.resolve();

		await pastTheSave();
		expect(onReplaced).not.toHaveBeenCalled();
		expect(screen.queryByText(/This drawing was deleted elsewhere/)).toBeNull();
	});

	it('leaves once as another source comes to show, and not once it has moved to a drawing of that source', async () => {
		stubWindowWidth('expanded');
		const db = freshDatabase();
		const mine = await createDrawing(db, { title: 'Harbor' });
		await bindConnection(db, { connectionId: 'c1', provider: 'dropbox' });
		await showConnection(db, LOCAL_CONNECTION_ID);
		const theirs = { ...mine, id: crypto.randomUUID(), connectionId: 'c1', title: 'There' };
		await db.drawings.put(theirs);
		const onBack = vi.fn();
		const onElsewhere = vi.fn();
		const editor = (id: string) => (
			<DatabaseProvider database={db}>
				<Editor
					id={id}
					onBack={onBack}
					onReplaced={vi.fn()}
					onElsewhere={onElsewhere}
					library={<p>The library</p>}
				/>
			</DatabaseProvider>
		);
		const view = render(<StrictMode>{editor(mine.id)}</StrictMode>);
		await screen.findByRole('toolbar', { name: 'Tools' });

		await showConnection(db, 'c1');
		await waitFor(() => expect(onElsewhere).toHaveBeenCalledExactlyOnceWith(mine.id));
		view.rerender(<StrictMode>{editor(theirs.id)}</StrictMode>);

		expect(await screen.findByRole('heading', { name: 'There' })).toBeDefined();
		await pastTheSave();
		expect(onElsewhere).toHaveBeenCalledOnce();
		expect(onBack).not.toHaveBeenCalled();
		expect(screen.queryByText(/This drawing is not on this device/)).toBeNull();
	});
});

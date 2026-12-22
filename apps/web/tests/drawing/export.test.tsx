import { emptyDrawing } from '@skysa/draw-core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorDocument } from '../../src/drawing/document/model.js';
import { openDocument } from '../../src/drawing/document/openDocument.js';
import { fileName } from '../../src/drawing/export/download.js';
import { ExportDialog } from '../../src/drawing/export/ExportDialog.js';
import type * as SaveModule from '../../src/files/download.js';
import { download } from '../../src/files/download.js';
import { t } from '../../src/i18n/t.js';
import { chooseOption } from '../support/select.js';
import { stubWindowWidth } from './support/window.js';

vi.mock('../../src/files/download.js', () => ({ download: vi.fn() }));

const DRAWING_ID = '11111111-2222-4333-8444-555555555555';

const open = (): EditorDocument => {
	const document = openDocument(emptyDrawing({ id: DRAWING_ID, title: 'Floor plan' }));
	if (document === undefined) throw new Error('a drawing opens');
	return document;
};

let contextShown = true;
let release: (() => void) | undefined;

beforeEach(() => {
	contextShown = true;
	release = undefined;
	vi.mocked(download).mockClear();
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
		() =>
			(contextShown
				? { fillStyle: '', fillRect: () => undefined, drawImage: () => undefined }
				: null) as never
	);
	vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
		setTimeout(() => callback(new Blob(['pixels'], { type: type ?? 'image/png' })), 0);
	});
	Object.defineProperty(HTMLImageElement.prototype, 'decode', {
		configurable: true,
		writable: true,
		value: () =>
			new Promise<void>((resolve) => {
				release = resolve;
			}),
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
	Reflect.deleteProperty(window, 'matchMedia');
});

const show = (document = open(), onClose = vi.fn()) => {
	render(<ExportDialog document={document} title="Floor plan" open onClose={onClose} />);
	return { document, onClose };
};

const dialog = () => screen.getByRole('dialog', { name: t('exporting.title') });

const exportButton = () => within(dialog()).getByRole('button', { name: t('exporting.export') });

const decodeNow = async () => {
	await waitFor(() => expect(release).toBeDefined());
	release?.();
};

describe('ExportDialog', () => {
	it('renders nothing while closed', () => {
		render(
			<ExportDialog document={open()} title="Floor plan" open={false} onClose={vi.fn()} />
		);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('says linked pictures are left out of a render, only where the drawing has one', async () => {
		const user = userEvent.setup();
		const { unmount } = render(
			<ExportDialog document={open()} title="Floor plan" open onClose={vi.fn()} />
		);
		expect(screen.queryByText(t('exporting.linked'))).toBeNull();
		unmount();
		const linked = openDocument(
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><g id="layer-1"><image href="https://pictures.example/a.png" width="9" height="9"/></g></svg>'
		);
		show(linked);
		expect(screen.getByText(t('exporting.linked'))).toBeDefined();
		await chooseOption(user, t('exporting.format'), t('exporting.formats.svg'));
		expect(screen.queryByText(t('exporting.linked'))).toBeNull();
	});

	it('shows the format, the scale with its pixels, the name and the two buttons', () => {
		show();
		const within_ = within(dialog());
		expect(within_.getByRole('combobox', { name: t('exporting.format') })).toHaveProperty(
			'textContent',
			t('exporting.formats.png')
		);
		expect(within_.getByRole('combobox', { name: t('exporting.scale') })).toHaveProperty(
			'textContent',
			t('exporting.scaleOption', { n: 1 })
		);
		expect(within_.getByText('1,600 × 1,000 px')).toBeTruthy();
		expect(within_.getByRole('textbox', { name: t('exporting.name') })).toHaveProperty(
			'value',
			'floor-plan'
		);
		expect(within_.getByText('.png')).toBeTruthy();
		expect(within_.getByRole('button', { name: t('common.cancel') })).toBeTruthy();
		expect(exportButton()).toBeTruthy();
		expect(dialog().classList.contains('panel-drawer')).toBe(true);
	});

	it('computes the pixels for the scale chosen', async () => {
		show();
		const user = userEvent.setup();
		await chooseOption(user, t('exporting.scale'), t('exporting.scaleOption', { n: 3 }));
		expect(screen.getByText('4,800 × 3,000 px')).toBeTruthy();
		await chooseOption(user, t('exporting.scale'), t('exporting.scaleOption', { n: 0.5 }));
		expect(screen.getByText('800 × 500 px')).toBeTruthy();
	});

	it('offers a background for JPEG alone, and no scale for SVG', async () => {
		show();
		const user = userEvent.setup();
		expect(screen.queryByLabelText(t('exporting.background'))).toBeNull();
		await chooseOption(user, t('exporting.format'), t('exporting.formats.jpeg'));
		expect(screen.getByLabelText(t('exporting.background'))).toBeTruthy();
		expect(screen.getByText('.jpg')).toBeTruthy();
		await chooseOption(user, t('exporting.format'), t('exporting.formats.svg'));
		expect(screen.queryByRole('combobox', { name: t('exporting.scale') })).toBeNull();
		expect(screen.queryByText(/ px$/)).toBeNull();
		expect(screen.getByText(t('exporting.svgNote'))).toBeTruthy();
	});

	it('saves the SVG as the drawing’s own text, named by its title, and closes', async () => {
		const { document, onClose } = show();
		const user = userEvent.setup();
		await chooseOption(user, t('exporting.format'), t('exporting.formats.svg'));
		await user.click(exportButton());
		await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
		const [blob, name, keepFor] = vi.mocked(download).mock.calls[0] ?? [];
		expect(name).toBe('floor-plan.svg');
		expect(keepFor).toBe(40_000);
		expect(blob?.type).toBe('image/svg+xml');
		await expect(blob?.text()).resolves.toBe(document.text());
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('is busy while it renders, then saves a PNG under the name typed', async () => {
		const { onClose } = show();
		const user = userEvent.setup();
		const name = screen.getByRole('textbox', { name: t('exporting.name') });
		await user.clear(name);
		await user.type(name, 'Site plan.png');
		await user.click(exportButton());
		const busy = within(dialog()).getByRole('button', { name: t('exporting.busy') });
		expect(busy).toHaveProperty('disabled', true);
		expect(download).not.toHaveBeenCalled();
		await decodeNow();
		await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
		const [blob, saved] = vi.mocked(download).mock.calls[0] ?? [];
		expect(saved).toBe('Site plan.png');
		expect(blob?.type).toBe('image/png');
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('starts the focus on the format, whose list Enter opens and Escape closes, the dialog staying open', async () => {
		const { onClose } = show();
		const user = userEvent.setup();
		const format = within(dialog()).getByRole('combobox', { name: t('exporting.format') });
		await waitFor(() => expect(document.activeElement).toBe(format));
		await user.keyboard('{Enter}');
		expect(within(dialog()).getByRole('listbox', { name: t('exporting.format') })).toBeTruthy();
		expect(dialog().querySelector('form')?.hasAttribute('aria-busy')).toBe(false);
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('listbox')).toBeNull();
		expect(dialog()).toBeTruthy();
		expect(document.activeElement).toBe(format);
		expect(onClose).not.toHaveBeenCalled();
		expect(download).not.toHaveBeenCalled();
	});

	it('chooses a format from the keyboard, the choice shown and the name’s extension following it', async () => {
		show();
		const user = userEvent.setup();
		const format = within(dialog()).getByRole('combobox', { name: t('exporting.format') });
		await waitFor(() => expect(document.activeElement).toBe(format));
		await user.keyboard('{ArrowDown}');
		expect(document.activeElement?.textContent).toBe(t('exporting.formats.png'));
		await user.keyboard('{ArrowDown}{Enter}');
		expect(format.textContent).toBe(t('exporting.formats.jpeg'));
		expect(screen.getByText('.jpg')).toBeTruthy();
		expect(document.activeElement).toBe(format);
	});

	it('names the file by the title again where the name is left empty', async () => {
		show();
		const user = userEvent.setup();
		await user.clear(screen.getByRole('textbox', { name: t('exporting.name') }));
		await chooseOption(user, t('exporting.format'), t('exporting.formats.webp'));
		await user.click(exportButton());
		await decodeNow();
		await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
		expect(vi.mocked(download).mock.calls[0]?.[1]).toBe('floor-plan.webp');
	});

	it('says so where the drawing could not be rendered, and saves nothing', async () => {
		contextShown = false;
		const { onClose } = show();
		await userEvent.setup().click(exportButton());
		expect(await screen.findByRole('alert')).toHaveProperty(
			'textContent',
			t('exporting.failed')
		);
		expect(download).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
		expect(exportButton()).toHaveProperty('disabled', false);
	});

	it('says when the scale asks for more pixels than an export has', async () => {
		const document = openDocument(
			emptyDrawing({ id: DRAWING_ID, size: { width: 5000, height: 2500 } })
		);
		if (document === undefined) throw new Error('a drawing opens');
		show(document);
		await chooseOption(
			userEvent.setup(),
			t('exporting.scale'),
			t('exporting.scaleOption', { n: 4 })
		);
		expect(screen.getByText('16,384 × 8,192 px')).toBeTruthy();
		expect(screen.getByText(t('exporting.capped', { max: 16_384 }))).toBeTruthy();
	});

	it('drops a render it was closed during: nothing is saved', async () => {
		const document = open();
		const onClose = vi.fn();
		const { rerender } = render(
			<ExportDialog document={document} title="Floor plan" open onClose={onClose} />
		);
		await userEvent.setup().click(exportButton());
		rerender(
			<ExportDialog document={document} title="Floor plan" open={false} onClose={onClose} />
		);
		await decodeNow();
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(download).not.toHaveBeenCalled();
	});

	it('in StrictMode, saves a render that ends while open, and drops one it was closed during', async () => {
		const document = open();
		const onClose = vi.fn();
		const { rerender } = render(
			<StrictMode>
				<ExportDialog document={document} title="Floor plan" open onClose={onClose} />
			</StrictMode>
		);
		await userEvent.setup().click(exportButton());
		await decodeNow();
		await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
		expect(onClose).toHaveBeenCalledTimes(1);

		release = undefined;
		await userEvent.setup().click(exportButton());
		rerender(
			<StrictMode>
				<ExportDialog
					document={document}
					title="Floor plan"
					open={false}
					onClose={onClose}
				/>
			</StrictMode>
		);
		await decodeNow();
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(download).toHaveBeenCalledTimes(1);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('keeps the choices for the next time it opens, and the name follows the title', async () => {
		const document = open();
		const onClose = vi.fn();
		const { rerender } = render(
			<ExportDialog document={document} title="Floor plan" open onClose={onClose} />
		);
		await chooseOption(userEvent.setup(), t('exporting.format'), t('exporting.formats.jpeg'));
		rerender(
			<ExportDialog document={document} title="Floor plan" open={false} onClose={onClose} />
		);
		rerender(<ExportDialog document={document} title="Site plan" open onClose={onClose} />);
		expect(screen.getByRole('combobox', { name: t('exporting.format') })).toHaveProperty(
			'textContent',
			t('exporting.formats.jpeg')
		);
		expect(screen.getByRole('textbox', { name: t('exporting.name') })).toHaveProperty(
			'value',
			'site-plan'
		);
	});

	it('is a sheet on a compact window', () => {
		stubWindowWidth('compact');
		show();
		expect(dialog().classList.contains('panel-sheet')).toBe(true);
	});
});

describe('the file saved', () => {
	it('is named by what was typed, less what a file system refuses, with the type’s extension', () => {
		expect(fileName('floor-plan', 'Floor plan', 'image/png')).toBe('floor-plan.png');
		expect(fileName('Site plan', 'Floor plan', 'image/jpeg')).toBe('Site plan.jpg');
		expect(fileName('plan.PNG', 'Floor plan', 'image/png')).toBe('plan.png');
		expect(fileName('a/b:c', 'Floor plan', 'image/webp')).toBe('a b c.webp');
		expect(fileName('.hidden', 'Floor plan', 'image/svg+xml')).toBe('hidden.svg');
		expect(fileName('   ', 'Floor plan', 'image/png')).toBe('floor-plan.png');
		expect(fileName('plan.webp', 'Floor plan', 'image/png')).toBe('plan.png');
	});

	it('is saved through a link to a blob: URL, clicked, taken away, and the URL let go after', async () => {
		const { download: save } = await vi.importActual<typeof SaveModule>(
			'../../src/files/download.js'
		);
		vi.useFakeTimers();
		try {
			const revoke = vi.spyOn(URL, 'revokeObjectURL');
			vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:saved');
			const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
				const link = click.mock.contexts.at(-1) as HTMLAnchorElement;
				expect(link.isConnected).toBe(true);
				expect(link.getAttribute('href')).toBe('blob:saved');
				expect(link.getAttribute('download')).toBe('floor-plan.png');
			});
			save(new Blob(['pixels'], { type: 'image/png' }), 'floor-plan.png', 40_000);
			expect(click).toHaveBeenCalledTimes(1);
			expect((click.mock.contexts[0] as HTMLAnchorElement).isConnected).toBe(false);
			vi.advanceTimersByTime(39_999);
			expect(revoke).not.toHaveBeenCalled();
			vi.advanceTimersByTime(1);
			expect(revoke).toHaveBeenCalledWith('blob:saved');
		} finally {
			vi.useRealTimers();
		}
	});
});

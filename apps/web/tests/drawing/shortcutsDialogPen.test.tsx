import { SVG_NAMESPACE } from '@skysa/draw-core';
import { cell } from '@skysa/storage';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ShortcutsDialog } from '../../src/drawing/panels/ShortcutsDialog.js';
import { DEFAULT_TOOL_OPTIONS, type PointerSample } from '../../src/drawing/tools/types.js';
import { createPen } from '../../src/drawing/tools/vector/pen.js';
import {
	layerInfo,
	liveSelection,
	recording,
	stubDocument,
	toolContext,
	vectorDrawing,
	viewportAt,
} from './support/tools.js';

vi.mock('../../src/drawing/document/commands.js', () => import('./support/commandsMock.js'));

const at = (x: number, y: number): PointerSample => ({
	x,
	y,
	pressure: 0.5,
	tiltX: 0,
	tiltY: 0,
	pointerType: 'mouse',
	time: 0,
	shiftKey: false,
	altKey: false,
	primaryKey: false,
});

const penOnALayer = () => {
	const drawing = vectorDrawing();
	const info = layerInfo('layer-1');
	const onExecute = cell<(() => void) | undefined>(undefined);
	const { document: editor, labels } = recording(stubDocument(drawing.root, [info]), () =>
		onExecute.current?.()
	);
	const overlay = document.createElementNS(SVG_NAMESPACE, 'svg');
	document.body.appendChild(overlay);
	const context = toolContext(editor, {
		layer: info,
		options: DEFAULT_TOOL_OPTIONS,
		overlay,
		viewport: viewportAt(1),
		selection: liveSelection(),
		notify: vi.fn(),
	});
	const pen = createPen();
	const click = (x: number, y: number) => {
		pen.begin(context, at(x, y));
		pen.end(context, at(x, y));
	};
	return { click, context, labels, layer: drawing.layer };
};

afterEach(() => {
	document.body.replaceChildren();
});

describe('the shortcuts dialog over a pen path under way', () => {
	it('closes on Escape and leaves the path to be finished afterward', async () => {
		const user = userEvent.setup();
		const { click, context, labels, layer } = penOnALayer();
		click(0, 0);
		click(25, 0);
		const onClose = vi.fn();
		const { rerender } = render(<ShortcutsDialog placement="drawer" open onClose={onClose} />);
		const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

		await user.keyboard('{Escape}');
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(labels).toEqual([]);
		expect(layer.children.length).toBe(0);
		expect(context.overlay.children.length).toBe(1);

		rerender(<ShortcutsDialog placement="drawer" open={false} onClose={onClose} />);
		await user.keyboard('{Enter}');
		expect(labels).toEqual(['tools.pen']);
	});
});

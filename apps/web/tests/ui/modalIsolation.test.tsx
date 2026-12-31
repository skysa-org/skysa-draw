import { emptyDrawing } from '@skysa/draw-core';
import { fireEvent, render } from '@testing-library/react';
import { type Dispatch, useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ApplyingProvider } from '../../src/components/ui/Applying.js';
import { areShortcutsSuspended, suspendShortcuts } from '../../src/components/ui/modalState.js';
import { PanelHost } from '../../src/components/ui/PanelHost.js';
import type { EditorDocument } from '../../src/drawing/document/model.js';
import { openDocument } from '../../src/drawing/document/openDocument.js';
import { usePlacePicture } from '../../src/drawing/document/usePlacePicture.js';
import { useEditorKeys } from '../../src/drawing/editorKeys.js';
import type { EditorAction } from '../../src/drawing/editorState.js';
import { toolById } from '../../src/drawing/tools/index.js';
import { DEFAULT_TOOL_OPTIONS } from '../../src/drawing/tools/types.js';
import type { ViewportHandle } from '../../src/drawing/types.js';
import { Viewport } from '../../src/drawing/Viewport.js';

const DRAWING_ID = '11111111-2222-4333-8444-555555555555';

const open = (): EditorDocument => {
	const document = openDocument(emptyDrawing({ id: DRAWING_ID }));
	if (document === undefined) throw new Error('expected drawing to open');
	return document;
};

const KeysHarness = ({
	document,
	dispatch,
	modalOpen,
}: {
	document: EditorDocument;
	dispatch: Dispatch<EditorAction>;
	modalOpen: boolean;
}) => {
	const viewport = useRef<ViewportHandle | null>(null);
	useEditorKeys(document, viewport, dispatch, 'select');
	return (
		<PanelHost placement="drawer" open={modalOpen} modal onClose={vi.fn()} label="Dialog">
			<button type="button">OK</button>
		</PanelHost>
	);
};

const PasteHarness = ({
	document,
	onNotify,
	onPlaced,
}: {
	document: EditorDocument;
	onNotify: (message: string) => void;
	onPlaced: (id: string) => void;
}) => {
	usePlacePicture(document, undefined, onPlaced, onNotify);
	return <div />;
};

describe('modalState', () => {
	it('reference-counts nested suspensions and makes cleanup idempotent', () => {
		expect(areShortcutsSuspended()).toBe(false);
		const first = suspendShortcuts();
		const second = suspendShortcuts();
		expect(areShortcutsSuspended()).toBe(true);

		first();
		first();
		expect(areShortcutsSuspended()).toBe(true);

		second();
		expect(areShortcutsSuspended()).toBe(false);
	});
});

describe('canvas shortcut and paste suspension', () => {
	it('suspends useEditorKeys while a modal PanelHost is open and resumes after close', () => {
		const document = open();
		const dispatch = vi.fn<Dispatch<EditorAction>>();
		const { rerender } = render(
			<KeysHarness document={document} dispatch={dispatch} modalOpen />
		);

		fireEvent.keyDown(window, { key: 'b' });
		expect(dispatch).not.toHaveBeenCalled();

		rerender(<KeysHarness document={document} dispatch={dispatch} modalOpen={false} />);

		fireEvent.keyDown(window, { key: 'b' });
		expect(dispatch).toHaveBeenCalledWith({ type: 'setTool', toolId: 'brush' });
	});

	it('suspends Viewport keydown handling while shortcuts are suspended', () => {
		const document = open();
		const tool = toolById('select');
		if (tool === undefined) throw new Error('expected select tool');
		const release = suspendShortcuts();
		try {
			const { container } = render(
				<Viewport
					document={document}
					tool={tool}
					options={DEFAULT_TOOL_OPTIONS}
					layerId={document.snapshot().layers[0]?.id}
					onColor={vi.fn()}
					onNotify={vi.fn()}
				/>
			);
			const viewport = container.querySelector<HTMLElement>('.viewport');
			expect(viewport).not.toBeNull();

			fireEvent.keyDown(window, { key: ' ' });
			expect(viewport?.style.cursor).not.toBe('grab');

			release();

			fireEvent.keyDown(window, { key: ' ' });
			expect(viewport?.style.cursor).toBe('grab');
		} finally {
			release();
		}
	});

	it('suspends usePlacePicture paste handling while shortcuts are suspended', () => {
		const document = open();
		const onNotify = vi.fn();
		const onPlaced = vi.fn();
		const release = suspendShortcuts();
		try {
			render(
				<ApplyingProvider>
					<PasteHarness document={document} onNotify={onNotify} onPlaced={onPlaced} />
				</ApplyingProvider>
			);

			const file = new File([new Uint8Array([1, 2, 3])], 'pic.png', { type: 'image/png' });
			const suspendedEvent = new Event('paste', { bubbles: true, cancelable: true });
			Object.defineProperty(suspendedEvent, 'clipboardData', {
				value: { files: [file] },
			});
			window.dispatchEvent(suspendedEvent);
			expect(suspendedEvent.defaultPrevented).toBe(false);

			release();

			const activeEvent = new Event('paste', { bubbles: true, cancelable: true });
			Object.defineProperty(activeEvent, 'clipboardData', {
				value: { files: [file] },
			});
			window.dispatchEvent(activeEvent);
			expect(activeEvent.defaultPrevented).toBe(true);
		} finally {
			release();
		}
	});
});

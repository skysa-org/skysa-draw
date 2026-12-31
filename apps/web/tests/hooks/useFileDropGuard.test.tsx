import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useFileDropGuard } from '../../src/hooks/useFileDropGuard.js';

const GuardHost = () => {
	useFileDropGuard();
	return (
		<div>
			<div className="outside" />
			<div
				className="editor-canvas"
				onDragOver={(event) => {
					if ([...event.dataTransfer.types].includes('Files')) {
						event.preventDefault();
						event.dataTransfer.dropEffect = 'copy';
					}
				}}
				onDrop={(event) => {
					event.preventDefault();
				}}
			/>
			<section
				className="drawing-list"
				onDragOver={(event) => {
					if (event.dataTransfer.types.includes('Files')) event.preventDefault();
				}}
				onDrop={(event) => {
					event.preventDefault();
				}}
			/>
		</div>
	);
};

const dragEvent = (
	type: 'dragover' | 'drop',
	types: readonly string[],
	dropEffect = 'all'
): { event: Event; dataTransfer: { types: readonly string[]; dropEffect: string } } => {
	const dataTransfer = { types, dropEffect };
	const event = new Event(type, { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'dataTransfer', { value: dataTransfer, configurable: true });
	return { event, dataTransfer };
};

describe('useFileDropGuard', () => {
	it('refuses unhandled Files dragover and drop on the window', () => {
		const { container, unmount } = render(<GuardHost />);
		const outside = container.querySelector('.outside');
		expect(outside).not.toBeNull();

		const over = dragEvent('dragover', ['Files']);
		outside?.dispatchEvent(over.event);
		expect(over.event.defaultPrevented).toBe(true);
		expect(over.dataTransfer.dropEffect).toBe('none');

		const dropped = dragEvent('drop', ['Files']);
		outside?.dispatchEvent(dropped.event);
		expect(dropped.event.defaultPrevented).toBe(true);
		expect(dropped.dataTransfer.dropEffect).toBe('none');

		unmount();

		const afterUnmount = dragEvent('dragover', ['Files']);
		window.dispatchEvent(afterUnmount.event);
		expect(afterUnmount.event.defaultPrevented).toBe(false);
	});

	it('ignores non-file drags', () => {
		const { container } = render(<GuardHost />);
		const outside = container.querySelector('.outside');
		const over = dragEvent('dragover', ['text/plain']);
		outside?.dispatchEvent(over.event);
		expect(over.event.defaultPrevented).toBe(false);
		expect(over.dataTransfer.dropEffect).toBe('all');
	});

	it('preserves handled drops on .editor-canvas and .drawing-list', () => {
		const { container } = render(<GuardHost />);
		const canvas = container.querySelector('.editor-canvas');
		const list = container.querySelector('.drawing-list');

		const canvasOver = dragEvent('dragover', ['Files']);
		canvas?.dispatchEvent(canvasOver.event);
		expect(canvasOver.event.defaultPrevented).toBe(true);
		expect(canvasOver.dataTransfer.dropEffect).toBe('copy');

		const listOver = dragEvent('dragover', ['Files']);
		list?.dispatchEvent(listOver.event);
		expect(listOver.event.defaultPrevented).toBe(true);
		expect(listOver.dataTransfer.dropEffect).toBe('all');
	});
});

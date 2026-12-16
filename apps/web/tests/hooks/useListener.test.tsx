import { fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useListener } from '../../src/hooks/useListener.js';

afterEach(() => {
	vi.restoreAllMocks();
});

const OnWindow = ({
	handler,
	enabled,
}: Readonly<{ handler: (event: KeyboardEvent) => void; enabled?: boolean }>) => {
	useListener('window', 'keydown', handler, enabled === undefined ? {} : { enabled });
	return null;
};

describe('useListener', () => {
	it('listens while in the page, and not once it has gone', () => {
		const handler = vi.fn();
		const { unmount } = render(<OnWindow handler={handler} />);
		fireEvent.keyDown(window, { key: 'a' });
		expect(handler).toHaveBeenCalledTimes(1);
		unmount();
		fireEvent.keyDown(window, { key: 'a' });
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('calls the handler last rendered, without listening again', () => {
		const adding = vi.spyOn(window, 'addEventListener');
		const first = vi.fn();
		const second = vi.fn();
		const { rerender } = render(<OnWindow handler={first} />);
		rerender(<OnWindow handler={second} />);
		fireEvent.keyDown(window, { key: 'a' });
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledTimes(1);
		expect(adding.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(1);
	});

	it('listens to nothing while not enabled', () => {
		const handler = vi.fn();
		const { rerender } = render(<OnWindow handler={handler} enabled={false} />);
		fireEvent.keyDown(window, { key: 'a' });
		expect(handler).not.toHaveBeenCalled();
		rerender(<OnWindow handler={handler} enabled />);
		fireEvent.keyDown(window, { key: 'a' });
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('hears in the capture phase when asked, before what stops the event', () => {
		const heard = vi.fn();
		const Capturing = () => {
			useListener('document', 'pointerdown', heard, { capture: true });
			return (
				<button
					type="button"
					onPointerDown={(event) => {
						event.stopPropagation();
					}}
				>
					Stops
				</button>
			);
		};
		const { getByRole } = render(<Capturing />);
		fireEvent.pointerDown(getByRole('button'));
		expect(heard).toHaveBeenCalledTimes(1);
	});

	it('listens on the body, and on the window for an event its map does not name', () => {
		const onBody = vi.fn();
		const installed = vi.fn();
		const Both = () => {
			useListener('body', 'keyup', onBody);
			useListener('window', 'appinstalled', installed);
			return null;
		};
		render(<Both />);
		fireEvent.keyUp(document.body, { key: 'a' });
		window.dispatchEvent(new Event('appinstalled'));
		expect(onBody).toHaveBeenCalledTimes(1);
		expect(installed).toHaveBeenCalledTimes(1);
	});
});

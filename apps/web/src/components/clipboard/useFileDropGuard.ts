import { useEffect } from 'react';

/**
 * A file dragged over the app where nothing takes it is refused, rather than
 * left to the browser — which opens a dropped file in place of the app, and an
 * open drawing goes with it (skysa-notes #187). The canvas takes dropped
 * pictures (`usePlacePicture`) and says so first (`preventDefault`), so the
 * guard stands aside for anything already taken, and for anything editable
 * (`contenteditable`) that takes a drop by default.
 */

const carriesFiles = (event: DragEvent): boolean =>
	event.dataTransfer?.types.includes('Files') === true;

/** Whether a drag is over editable text, which takes a dropped file itself. */
const inEditable = (target: EventTarget | null): boolean => {
	const element =
		target instanceof Node && !(target instanceof Element) ? target.parentElement : target;
	// Anything but `false` is editable: `true`, the empty string, `plaintext-only`.
	const value =
		element instanceof Element
			? element.closest('[contenteditable]')?.getAttribute('contenteditable')
			: undefined;
	return value !== undefined && value !== null && value.toLowerCase() !== 'false';
};

const refuse = (event: DragEvent): void => {
	if (event.defaultPrevented || !carriesFiles(event) || inEditable(event.target)) return;
	event.preventDefault();
	// The browser reads the answer back off the event: there is nothing to return.
	// eslint-disable-next-line functional/immutable-data
	if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none';
};

export const useFileDropGuard = (): void => {
	useEffect(() => {
		window.addEventListener('dragover', refuse);
		window.addEventListener('drop', refuse);
		return () => {
			window.removeEventListener('dragover', refuse);
			window.removeEventListener('drop', refuse);
		};
	}, []);
};

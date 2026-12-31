import { useListener } from './useListener.js';

const carriesFiles = (event: DragEvent): boolean =>
	event.dataTransfer?.types.includes('Files') === true;

const refuse = (event: DragEvent): void => {
	if (event.defaultPrevented || !carriesFiles(event)) return;
	event.preventDefault();
	// eslint-disable-next-line functional/immutable-data -- the browser reads dropEffect back off the event, and there is nothing to return
	if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none';
};

/**
 * Refuse unhandled file drags on the window so dropping a file outside a drop
 * target does not navigate the page away. Drop targets such as `.editor-canvas`
 * and `.drawing-list` handle the event first and call `preventDefault()`, which
 * leaves them untouched here.
 */
export const useFileDropGuard = (): void => {
	useListener('window', 'dragover', refuse);
	useListener('window', 'drop', refuse);
};

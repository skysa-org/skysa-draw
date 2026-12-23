const MARK = '[data-tool-options]';

/**
 * Whether `target` is where the options are set: inside a marked region, or
 * a sheet or a drawer that holds one, a dialog that takes the focus itself as
 * it opens (`PanelHost`).
 */
export const inToolOptions = (target: EventTarget | null): boolean =>
	target instanceof Element &&
	(target.closest(MARK) !== null ||
		(target.matches('[role="dialog"]') && target.querySelector(`:scope > ${MARK}`) !== null));

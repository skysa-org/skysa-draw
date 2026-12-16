import { useCallback } from 'react';

import { t } from '../../i18n/t.js';

/**
 * The SVG as an image: a `blob:` URL in an `<img>`, which the browser renders
 * with no script of the file's running and no reach into the page
 * (docs/ARCHITECTURE.md §7, "Still an image"; §9). The editor puts a drawing
 * into the DOM through a sanitizer so it can be worked on; this is how a file
 * the editor cannot open stays shown, as the browser draws it, and never
 * rewritten.
 */
const useObjectUrl = (text: string): ((img: HTMLImageElement | null) => (() => void) | undefined) =>
	useCallback(
		(img: HTMLImageElement | null) => {
			if (img === null) return undefined;
			const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
			img.setAttribute('src', url);
			return () => {
				URL.revokeObjectURL(url);
			};
		},
		[text]
	);

export const DrawingView = ({ text, title }: { text: string; title: string }) => {
	const shown = useObjectUrl(text);
	return (
		<div className="drawing-canvas">
			<img ref={shown} alt={t('drawings.preview', { title })} />
		</div>
	);
};

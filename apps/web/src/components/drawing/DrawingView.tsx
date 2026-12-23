import { useCallback } from 'react';

import { t } from '../../i18n/t.js';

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

/**
 * Exporting a drawing, and placing a picture in one (docs/ARCHITECTURE.md §7,
 * "Export"). `{width}` and `{height}` are an export's size in pixels, `{n}` a
 * scale, `{max}` the most pixels an export has on its longer side.
 */
export const exporting = {
	title: 'Export',
	format: 'Format',
	formats: {
		png: 'PNG',
		jpeg: 'JPEG',
		webp: 'WebP',
		svg: 'SVG',
	},
	scale: 'Scale',
	scaleOption: '{n}×',
	size: '{width} × {height} px',
	capped: 'An export is at most {max} px on its longer side, so this one is smaller.',
	svgNote: 'The drawing’s own file, which stays sharp at any size.',
	linked: 'Pictures this drawing links to outside itself are left out. An SVG export keeps the links.',
	background: 'Background',
	name: 'File name',
	export: 'Export',
	busy: 'Exporting…',
	failed: 'The drawing could not be exported. Try a smaller scale.',
	place: 'Place picture',
	cannotPlace: 'This file cannot be placed. A picture in PNG, JPEG, GIF, WebP or SVG can.',
} as const;

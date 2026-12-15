/**
 * Opening a file from elsewhere as a drawing of its own (docs/ARCHITECTURE.md
 * §7, "Import"). `{title}` is the drawing made, `{format}` a format's name.
 */
export const importing = {
	/** The library's button, which opens the file picker. */
	import: 'Import…',
	/** While a file is being read: a large one can take a moment. */
	busy: 'Importing…',
	formats: {
		png: 'PNG',
		jpeg: 'JPEG',
		gif: 'GIF',
		webp: 'WebP',
		svg: 'SVG',
	},
	/** A file whose bytes are none of the formats the app opens. */
	unknownFormat: 'This file cannot be imported. The app opens {formats}.',
	refused: {
		unreadable: 'This {format} file could not be read. It may be damaged.',
		tooLarge: 'This file is too large to import.',
		unsupportedVersion: 'This {format} file was saved by a version the app cannot read.',
	},
	/** Said once the drawing is made, where something of the file did not come through. */
	lost: {
		textRasterized:
			'Text in “{title}” was turned into pictures, and can no longer be edited as text.',
		effectsDropped: 'Some layer effects in “{title}” were left out.',
		adjustmentsDropped: 'Some adjustment layers in “{title}” were left out.',
		pagesDropped: 'Only the first page or artboard was imported into “{title}”.',
	},
} as const;

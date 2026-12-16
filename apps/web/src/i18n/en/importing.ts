/**
 * Opening a file from elsewhere as a drawing of its own (docs/ARCHITECTURE.md
 * §7, "Import"). `{title}` is the drawing made, `{name}` the file's name,
 * `{format}` a format's name.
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
		psd: 'Photoshop',
		svg: 'SVG',
		ai: 'Illustrator',
	},
	/**
	 * The title of a drawing made of one of a file's artboards, where it has
	 * more than one: `{title}` the file's, `{artboard}` the artboard's name, or
	 * `artboardNumber`.
	 */
	artboardTitle: '{title} – {artboard}',
	/** An artboard the file gives no name. */
	artboardNumber: 'Artboard {number}',
	/** A file whose bytes are none of the formats the app opens. */
	unknownFormat: '“{name}” cannot be imported. The app opens {formats}.',
	refused: {
		unreadable: '“{name}” could not be read as {format}. It may be damaged.',
		tooLarge: '“{name}” is too large to import.',
		unsupportedVersion: '“{name}” was saved by a version of {format} the app cannot read.',
	},
	/** Said once the drawing is made, where something of the file did not come through. */
	lost: {
		textRasterized:
			'Text in “{title}” was turned into pictures, and can no longer be edited as text.',
		textOutlined:
			'Text in “{title}” was turned into shapes, and can no longer be edited as text.',
		textApproximated:
			'Some text in “{title}” is editable but may look a little different, so the original is kept as a hidden layer under it.',
		textUnread:
			'Some text in “{title}” could not be read, so it was kept as a picture. The file may be damaged.',
		textDropped: 'Some text in “{title}” could not be imported and was left out.',
		picturesDropped: 'Some pictures in “{title}” could not be imported and were left out.',
		effectsDropped: 'Some layer effects in “{title}” were left out.',
		adjustmentsDropped: 'Some adjustment layers in “{title}” were left out.',
		adjustmentsNear:
			'Some adjustment layers in “{title}” were made the nearest adjustments the editor has, and may look a little different.',
		pagesDropped:
			'Some pages or artboards of the file imported as “{title}” could not be imported, and were left out.',
		drawingsNotMade:
			'Some artboards of the file imported as “{title}” could not be saved as drawings of their own, and were left out.',
	},
} as const;

/**
 * The drawing's Image operations, in the editor's menu, as Photoshop's Image
 * menu has them (`drawing/document/canvasOps.ts`): the image's size, the
 * canvas's, its rotation, trim and reveal all; their dialogs; and what is
 * said when one of them changes nothing. `{width}` and `{height}` are a size
 * in the drawing's pixels.
 */
export const image = {
	imageSize: 'Image size…',
	canvasSize: 'Canvas size…',
	rotation: 'Image rotation',
	trim: 'Trim…',
	revealAll: 'Reveal all',
	turns: {
		rotate180: '180°',
		rotate90cw: '90° clockwise',
		rotate90ccw: '90° counterclockwise',
		arbitrary: 'Arbitrary…',
		flipHorizontal: 'Flip canvas horizontal',
		flipVertical: 'Flip canvas vertical',
	},
	undo: {
		imageSize: 'Image size',
		canvasSize: 'Canvas size',
		rotate: 'Rotate canvas',
		flip: 'Flip canvas',
		trim: 'Trim',
		revealAll: 'Reveal all',
	},
	fields: {
		current: 'Current size: {width} × {height} px',
		next: 'New size: {width} × {height} px',
		width: 'Width',
		height: 'Height',
		px: 'px',
		degrees: '°',
		apply: 'Apply',
	},
	sizeDialog: {
		title: 'Image size',
		constrain: 'Constrain proportions',
		resample: 'Resample',
	},
	canvasDialog: {
		title: 'Canvas size',
		relative: 'Relative',
		anchor: 'Anchor',
		anchors: {
			topLeft: 'Top left',
			top: 'Top',
			topRight: 'Top right',
			left: 'Left',
			center: 'Center',
			right: 'Right',
			bottomLeft: 'Bottom left',
			bottom: 'Bottom',
			bottomRight: 'Bottom right',
		},
	},
	rotateDialog: {
		title: 'Rotate canvas',
		angle: 'Angle',
		direction: 'Direction',
		clockwise: 'Clockwise',
		counterclockwise: 'Counterclockwise',
	},
	trimDialog: {
		title: 'Trim',
		basedOn: 'Based on',
		bases: {
			transparent: 'Transparent pixels',
			topLeft: 'Top left pixel color',
			bottomRight: 'Bottom right pixel color',
		},
		trimAway: 'Trim away',
		sides: {
			top: 'Top',
			bottom: 'Bottom',
			left: 'Left',
			right: 'Right',
		},
	},
	working: {
		imageSize: 'Resizing the image…',
		trim: 'Trimming the canvas…',
		revealAll: 'Growing the canvas to hold everything…',
	},
	nothing: {
		imageSize: 'The image is already that size.',
		trim: 'There is nothing to trim.',
		revealAll: 'Everything is already on the canvas.',
	},
	changed: 'The drawing changed before this could finish, so it is as it was. Try again.',
	unrenderable:
		'This browser could not read the picture of a layer, so the drawing is as it was.',
	failed: 'That could not be done, so the drawing is as it was.',
} as const;

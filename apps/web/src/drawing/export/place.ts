import type { DrawingSize } from '@skysa/draw-core';

import { dataUrlOf, declaredType, pictureOf, stemOf } from '../../import/picture.js';
import { addLayer, compound, renameLayer, replaceRasterImage } from '../document/commands.js';
import { canvasBoxOf } from '../document/crop.js';
import type { Command, EditorDocument } from '../document/model.js';
import type { Box } from '../tools/vector/geometry.js';

/**
 * A picture placed in a drawing from a file, a paste or a drop
 * (docs/ARCHITECTURE.md §3, "Layers"): a new raster layer holding one
 * `<image>` whose `href` is the file's own bytes, inline as a `data:` URL, of
 * the type they are. Nothing is decoded or re-encoded: a picture placed keeps
 * its bytes and its type until a pixel of it changes. What the bytes are is
 * `import/picture.ts`'s, which opening a picture as a drawing shares.
 *
 * An SVG is placed the same way, as `data:image/svg+xml`: an SVG an `<image>`
 * shows is drawn as a picture, with no script run, no handler fired and
 * nothing loaded from outside it, so its bytes are kept as they came, as any
 * other picture's are, and are as inert in the drawing as in an `<img>`.
 */

/** User units to a thousandth: enough for any screen, and an attribute a person can read. */
const tidy = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * A picture of `size` inside the canvas: made smaller to fit where it is
 * larger, never larger, and centered, one pixel a user unit where it fits.
 */
const fitted = (size: DrawingSize, box: Box): Box => {
	const scale = Math.min(1, box.width / size.width, box.height / size.height);
	const width = size.width * scale;
	const height = size.height * scale;
	return {
		x: tidy(box.x + (box.width - width) / 2),
		y: tidy(box.y + (box.height - height) / 2),
		width: tidy(width),
		height: tidy(height),
	};
};

/**
 * The command that places `file` as a new raster layer above the layer
 * `above`, or on top of everything, fitted to the canvas and named after the
 * file: one step of the history, which undo takes away whole. `id` is the
 * new layer's, for the caller to make it the active one. `undefined` for a
 * file that is not a PNG, JPEG, GIF, WebP or SVG, or that cannot be read.
 *
 * Nothing is executed: the caller does that, at once, since the layer's id is
 * the one free when this was made.
 */
export const placePicture = async (
	document: EditorDocument,
	file: Blob,
	above: string | undefined
): Promise<(Command & Readonly<{ id: string }>) | undefined> => {
	const bytes = await file.arrayBuffer().then(
		(buffer) => new Uint8Array(buffer),
		() => undefined
	);
	if (bytes === undefined) return undefined;
	const picture = pictureOf(bytes, declaredType(file));
	if (picture === undefined) return undefined;
	const href = dataUrlOf(bytes, picture.type);
	const layer = addLayer(document.root, 'raster', above === undefined ? undefined : { above });
	const name = stemOf(file);
	const step = compound('exporting.place', [
		layer,
		replaceRasterImage(layer.id, 'exporting.place', {
			href,
			...fitted(picture.size, canvasBoxOf(document.root, document.size)),
		}),
		...(name === undefined ? [] : [renameLayer(layer.id, name)]),
	]);
	// Not spread: `bytes` is a getter, worth nothing until the command has run.
	return {
		id: layer.id,
		label: step.label,
		apply: step.apply,
		revert: step.revert,
		get bytes() {
			return step.bytes;
		},
	};
};

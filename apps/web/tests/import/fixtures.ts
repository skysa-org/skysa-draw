/** Small real pictures for the import tests, read by `imageInfo` as any other file would be. */

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> =>
	Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));

/** A 2 × 2 RGBA PNG, every pixel red. */
export const PNG = bytesOf(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR42mP4z8DwH4QZYAwAR8oH+Rq28akAAAAASUVORK5CYII='
);

/** The start of a JPEG as far as its data, a 200 × 100 frame: all `imageInfo` reads of one. */
export const JPEG = new Uint8Array([
	0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x64, 0x00, 0xc8, 0x03, 0x01, 0x22, 0x00, 0x02,
	0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xda,
]);

/** A 1 × 1 GIF89a, one transparent pixel. */
export const GIF = bytesOf('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==');

/** A 1 × 1 lossless WebP. */
export const WEBP = bytesOf('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==');

export const SVG = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Drawn elsewhere. -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200">
  <title>Harbor at dusk</title>
  <rect width="300" height="200" fill="navy"/>
</svg>
`;

export const fileOf = (bytes: Uint8Array<ArrayBuffer> | string, name: string, type = ''): File =>
	new File([bytes], name, { type });

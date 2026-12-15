# 0006. Import

*2026-12-15. Cited in the code as §7, "Import". A `§` here means a section of [`ARCHITECTURE.md`](../ARCHITECTURE.md).*

**A file from elsewhere is opened as a drawing of its own by the format its bytes are, each format an entry in one registry whose converter is loaded only when a file of it is opened, and each converter hands over layers in the app's own vocabulary rather than writing SVG of its own.**
The app placed a picture in an open drawing, and took an SVG as a drawing, but a PNG, a Photoshop file or an Illustrator file could not be opened as one, and the question was how to open many formats without each growing its own path into the store.

Three ways were weighed.
A converter per format called from the library, each writing the drawing's SVG itself, is the least code for the first format and the most for the tenth: each would write layers, groups, names and blend modes its own way, and a change to the file's shape (`decisions/0003-layers.md`) would be made in every one.
Converting on the server, where libraries for every format are at hand, sends a user's drawing to it, which the app never does (§9).
One registry, with a writer of the drawing shared by every format, keeps what a layer is in one place and what a format is in its own module, which is what lets formats be added side by side.
So a format is an entry in `IMPORT_FORMATS` (`apps/web/src/import/registry.ts`): its extensions and media types for the file picker, a test of the file's first bytes and name, and a converter loaded by a dynamic `import()`, so that a format that needs a library, a Photoshop reader or a PDF reader, puts it in a chunk of its own and the app's first load is no larger for it.
A converter answers an `ImportedDrawing`, its size and its layers bottom first, each `raster` with one picture, `vector` with SVG markup, or `group` with children, and a layer's name, visibility, opacity, blend mode and lock; `drawingText` (`import/layers.ts`) writes it as the app's file.
A format that is a drawing already, SVG, answers its text, which is kept byte for byte.
A Photoshop file, PSD or PSB, is read in a worker of its own, as content-aware fill runs, by `ag-psd` (MIT) with each layer's pixels decoded only when that layer is converted and written as PNG a row at a time by the app's own encoder over `pako` (MIT and Zlib), not a canvas, which would premultiply them and caps their size; its layers are bottom first in the drawing as in the file's layer records, though Photoshop's panel lists them top first, a layer's opacity is its opacity times its fill's, but for a pixel layer with a colour overlay in normal blend, which is painted into its pixels over them at the fill's opacity, as Photoshop draws a style, and a file whose layers show nothing of their own is its composite picture.
Before a pixel is decoded, the header's colour mode, depth and size are checked, the file's structure is read with `ag-psd`'s memory limit at 64 MiB so that the patterns it would decode on the way are skipped, and the pixels every layer and the canvas say they hold are summed: past 8192 × 8192 for one, or 512 MiB decoded for all, two and a half times the largest file opened, the file is refused as too large, since a small file can claim far more than it holds.
An Illustrator file is read by pdf.js from the PDF it has been since Illustrator 9, its first page walked operator by operator into SVG rather than painted, so its shapes stay shapes, each of its layers (an optional content group) a layer here; what SVG cannot be told from it, text in the file's own fonts, soft masks, patterns, meshes, is painted as pixels or left out and said.

A file is known by its bytes before its name, as a picture placed is (`imageInfo`): a JPEG named `.png` opens as the JPEG it is, and the formats are asked in order, so one whose files another's would also take comes first, as an Illustrator file, which is a PDF, will come before PDF.
A picture keeps its bytes as they came, inline as a `data:` URL, until a pixel of it changes, as a placed picture does; the drawing is the picture's size, one pixel a user unit.
What a format holds that a drawing cannot, text that is only pixels now, effects, adjustment layers, pages past the first, is named by the converter (`ImportLoss`) and said to the user once the drawing is made, in the catalog's words.
A file the app cannot read is refused with a reason, not opened as something else, and nothing is made; the file itself is never kept, only the drawing made of it.
A file is untrusted wherever it comes from: what a converter writes is opened by the editor through the one sanitizer, like any file (§9).

The library offers Import beside New drawing, and takes files dropped on its list, each made in the folder open, as a new drawing is, and the last of them opened.
Rejected for now: importing into an open drawing as layers, which placing a picture already does for pictures and a later format may want too; and keeping the file beside the drawing it became, which waits for attachments (§3).

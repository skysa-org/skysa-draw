# @skysa/draw-core

## 0.5.0

No changes in this release.

## 0.4.0

### Minor Changes

- 75a3526: A drawing with a photo in it no longer has the whole photo copied and decoded for its small picture in the library: each large picture is drawn there by a small copy of itself, made once, off the page where the browser can, and kept on the device, so scrolling back or reloading makes nothing again.
  
  Core can now find the pictures a drawing holds in its own bytes, and give the drawing's text with some of them swapped for others, every other byte as it was (`embeddedPictures`, `withPictureHrefs`).

### Patch Changes

- 4d5f259: Every kit package at 1.2.0.
  The sync engine counts no attempt for a request it aborted, a refusal from the server stays in the sync status until a token is had again, and the change relay stops asking for a ticket where it cannot be reached from the page, falling back to polling.
  The web app takes its timers and `useLatest` from `@skysa/client`, and the kit's lint now refuses an effect or a timer outside the modules `docs/decisions/0011-hardening.md` names, with what is left counted in `eslint-suppressions.json`; nothing you see or do changes.
- b1158c3: The kit is at 1.2.1, whose effects rule counts each use of an effect: the baseline holds the same effects, now 31, one for each.
- 9419046: The lint refuses a new comment in the code, under the kit's `skysa/no-comments`; the comments already written are baselined and come out a part at a time.

## 0.3.0

### Minor Changes

- af7fc0b: Search across every drawing on the device, in every source: by a drawing's name, the folder it is in, and the words inside it (its title, description, text and layer names). Each device remembers the drawings opened on it lately, for an empty search to list.
- e9f6b72: A Photoshop group's layer styles are no longer cut short by a hidden layer inside it.
  Linear dodge (add) is a layer blend mode, drawn as CSS's `plus-lighter`, offered in the editor and kept from a Photoshop file.
  Photoshop gradient overlays, linear, radial, reflected and diamond, are now painted into the layer's pixels rather than left out.

## 0.2.0

### Minor Changes

- 6b71621: The layer model and the editor's first increment (docs/decisions/0003-layers.md, 0004-the-interface.md).
  Core: `emptyDrawing` writes one empty vector layer, `readDrawingProlog`, the layer vocabulary (`LAYER_KINDS`, `LAYER_ATTRIBUTES`, `BLEND_MODES`, `RASTER_MAX_SIDE`, `layerId`, `layerNumber`, `isGraphicsElement`), and `conflictStamp` for a conflict copy's title.
  Web: the shared component set placed by window size class, the editor's document model (DOMPurify in place, commands with inverses, a byte-capped history), vector and raster layers, and the first tools: select, hand, zoom, pencil, brush, eraser, fill, eyedropper, rectangle, ellipse, line.
  The drawing is mounted in a shadow root, so its own `<style>` stays inside it; a drawing changed elsewhere under unsaved edits keeps the change, and the edits are saved beside it as a conflict copy; a link to a drawing that is not on the device says so.
  A drawing deleted elsewhere under unsaved edits keeps them as a new drawing in its place, with a new id, and the editor moves to it; the user's own delete from More takes the unsaved edits with it.
- 167f6d5: The lint, the compiler's settings and Prettier's are the shared kit's `@skysa/eslint-config` 1.1.0 (skysa-notes' record 0018, step 4).
  Every package's tsconfig extends the kit's settings through the root `tsconfig.base.json`, so a deployment that builds this repository as a git submodule, without installing its root `package.json`, adds `@skysa/eslint-config` at the version this repository pins to its own devDependencies.
- 5953894: The storage layer is the shared kit's `@skysa/storage` 1.1.0 (skysa-notes' record 0018, step 4), so `@skysa/draw-core` no longer offers what 0.1.0's did of it: `cell`, the provider adapters and their errors, the paths, the hashes, the media types and the conflict names but this app's own.
  A Worker entry of your own that took `cell` from `@skysa/draw-core` takes it from `@skysa/storage`, at the version this repository pins, as `apps/api/src/worker.ts` does.
  The protocol is still offered from `@skysa/draw-core`, the types an entitlement or rate-limit policy is written against among it, so a policy written against 0.1.0 builds as it did.
  `AUTH_MODES` and `AuthMode` are gone with `AUTH_MODE`.
- 928eb4a: Sync, on the shared kit's engine (`@skysa/sync` 1.1.0, skysa-notes' record 0018, step 4) behind this app's document format (docs/ARCHITECTURE.md §7, "Sync engine"): `DRAW_FORMAT`, which reads the `draw:id` a drawing carries and builds its conflict copy (`conflictContent`), and `DRAW_FOLDER`, the folder, marker and Drive tag the kit's adapters keep, as 0.1.0 named them.
  A `.svg` that is not an SVG document is listed as unreadable and never rewritten.
  The test doubles are the kit's: `@skysa/storage/testing`, `@skysa/sync/testing` and `@skysa/client/testing`.

### Patch Changes

- 40fbf80: Renaming a drawing whose title closes itself, `<title/>`, no longer takes away everything up to the next `</title>`, such as a layer whose shapes have titles of their own: such a title is an empty one, and is filled where it is.
  A title that could end in two places is not read, and a rename puts a new title ahead of it and takes nothing away: one whose start tag ends in a bare value that runs into its `/>`, as `<title id=t/>`, and one whose first `</title>` something in it holds or runs past.
  That something is a comment, a CDATA section, a processing instruction, a start or end tag whose quoted value holds it, a `<` or `</` before a name that no `>` closes, or a `<!`, or a `</` before anything but an ASCII letter, that an HTML parser reads as a comment; so is a comment or instruction that an HTML parser ends sooner than XML, at its first `>` or a `--!>`.
  So is a tag of the title's own name in any case, closing itself or not, as `<title/>`, or of an element whose text HTML reads as text, as `<textarea>` or `<script/>`, and an end tag of its name that XML does not end it at and HTML does, as `</TITLE>` or `</title x>`.
  An end tag with a space XML does not count as one before its `>`, as a no-break space, does not end a title either.
  A title in which an element is opened and not closed before its first `</title>`, which no XML parser reads and an HTML parser ends past it, is still read up to that end tag, as on 0.1.0, and a rename leaves what follows it.
  On 0.1.0, renaming such a title could take away the layers after it, or leave an end tag with nothing to close, so that no XML parser read the file.
  Giving a drawing its id no longer writes into another attribute's value that holds the same characters, which could leave a file that is no longer a drawing.
  Where a root has the id attribute twice, the one read is the one replaced.
  Where a root binds the app's namespace under two prefixes and has the id only under the second, which is not read, as it never was, giving the drawing its id writes it under the first in that one's place, instead of beside it as a second attribute of the same expanded name, which XML parsers refuse.
  Where a root has the id in an undeclared namespace, the namespace is declared with it.
  Giving a drawing the id it already has keeps the file's bytes, however the attribute is written, so a save undone back to what it was is no change.
  A free prefix for the app's namespace is found however many are taken, in core and in the editor.
  Where a value without quotes in the root tag ends in a slash before its `>`, as `xml:base=http://a/b/>`, the id is written after it, as the root is read, instead of taking the slash for the tag's close and changing the value.
  A start tag is read by a scanner instead of a pattern, so one with hundreds of thousands of attributes no longer runs out of stack, in core or in an export, which now sets the root's size through core's `withDrawingViewport`.
  A root with more than a million, which the pattern could not read either, is not a drawing, so the memory a file can take to read is bounded; the app's namespace and id are not counted, so a root given its id is read as it was.
  A title with more than a million is not read, though 0.1.0 read one, and a rename puts a new title ahead of it; its `xmlns` are not counted, so one a rename makes SVG's is read again.
  A rename keeps the title's own start tag and its attributes, so an `id` that the root's `aria-labelledby` names still names it; where its last value is bare and ends in a slash, a space stays before its `>`, so the title is read back.
  A title's start tag is read as the root's is, so a `>` in a quoted value no longer ends it.
  SVG's title is read under whatever prefix binds it, and after a processing instruction, as XML allows one there; where SVG is the root's default namespace, a rename names it `title`, as the editor keeps it.
  Under a root such as `svg:svg`, where SVG is not the default namespace, a new title is written under the root's prefix, so that it is SVG's; a `<title>` in no namespace, as 0.1.0 wrote there, is still read, and a rename makes SVG's namespace its default, keeping its attributes.
  Characters that XML does not allow, such as most control characters, are left out of a title, written or read, in the file and in the drawing's row alike, so a pasted name no longer leaves a file that no parser reads, and one made of nothing else changes nothing.
  A reference to half of a surrogate pair is left out of a title read, so two of them no longer make one character that no XML tool shows.
  A drawing's title and size are read, and its id and title written, in time to the file's length.
  A long run of whitespace or comments before no title, a `width` of many digits or spaces, or a long run of whitespace inside the root tag held the tab for seconds or more each time the file was read or written.
  A comment before a title ends at its first `-->`, as XML's do: a malformed one with text after that close is no longer read past to find a title, so such a file is named by its filename.
- 5953894: A `.svg` that opens a doctype and never closes it is answered at once as no drawing, where a long run of spaces in one held the tab for seconds each time it was read, a sync's read included.

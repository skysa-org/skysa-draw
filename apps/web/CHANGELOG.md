# @skysa/draw-web

## 0.5.0

### Minor Changes

- 47ec69c: A dialog over the editor keeps the keyboard to itself: Tab stays inside it, once per group of choices, and Escape, Enter, an undo or a paste no longer reach the drawing or a tool at work behind it. On a phone, a sheet sits above the keyboard. A file dropped anywhere but the canvas or the list of drawings no longer makes the browser leave the app.
- 17108f5: A save, a rename or a delete that fails now says so in the top bar, with a way to try the save again, and the focus stays where it can answer. Undo and Redo show their keys, a phone shows whether the drawing is saved, the drawing's title shows it can be renamed, and the browser's tab is named after the open drawing. A color typed that is not one is marked as such.
- 2b3d745: Notices stack above the foot of the window instead of covering each other, and close at their ✕ or a press outside them. Each drawing in the list has a `⋯` menu, and the same menu on a right-click, to rename, move or delete it in place; a change that fails says so. While drawings load, the list says it is loading. Deleting the open drawing from the list keeps its last change, and Undo brings it back whole.
- afedcbd: `?`, or Keyboard shortcuts in the More menu, lists every tool's key and every shortcut, `[` and `]` for size, Space to pan and the arrows to nudge among them. Every field, list and row shows the same focus ring when reached from the keyboard, and a row of choices shows one ring, not two.

### Patch Changes

- @skysa/draw-core@0.5.0

## 0.4.0

### Minor Changes

- ecc73a9: Every list you choose from, the blend mode, the export's format and scale, the fill's mode and what Auto-select picks, now opens the same menu as the app's other menus, in its colors and type, rather than the browser's own. It opens on the choice in force, under the list or above it where there is no room below, and takes the keys a select does: the arrows, Home and End to move, letters to jump, Enter or Space to choose, and Escape to close it without closing the dialog it is in.
  
  In a question asked in the account panel, Escape now closes only what inside it took the key, an open list or a field going back to what it held, and a second Escape closes the question.
- f9a945f: A Photoshop file's adjustment layers are now the editor's own adjustments, which the Adjustments panel edits, where the editor has one for them: an invert, levels and straight curves exactly, and a hue/saturation, black & white, brightness/contrast, exposure and vibrance's saturation as near as the editor's come.
  Each keeps its place: one clipped to a layer is that layer's adjustment, and one over several layers is a group of its name around them, at the adjustment layer's opacity.
  The kinds the editor has no adjustment for, and hidden or masked adjustment layers, are left out and said, as before, and one drawn only near Photoshop is said to be.
- e2ec587: A Photoshop file's text layers open as editable text: one `<text>` with a `<tspan>` to a line, in the file's face, size, colour and alignment, with style runs kept; text drawn only near keeps its pixels under it as a hidden layer, and warped, path or wrapped text stays as its pixels.

### Patch Changes

- f89fc39: Auto-Select counts a layer's masks and clip paths, and its groups', so a press where a mask hides a layer picks the layer below, as in Photoshop. A blur or a shadow still does not spread where a layer is found.
- 6393ace: An Illustrator file whose pattern is one very long path, painted in many layers, opens in seconds rather than a minute: each layer's walk of the pattern counts the path's points, not only its two operators, so past the page's limit the pattern is left out of the layers still to come and said, as with any other large pattern. A path of a few hundred thousand points no longer stops the import with an error either.
- 41773e2: The editor no longer lets a pan, a scroll, a zoom or a resize move the canvas wholly out of the window: as Photoshop with Overscroll on, the canvas may go past the window's edges, but none of its edges past the window's middle.
- f89fc39: A color a drawing from elsewhere writes by name, as `hsl()` or as `currentColor` is now read as that color: the magic wand matches it on a vector layer, the paint bucket and a soft brush paint with it once the eyedropper took it, where they used black or faded to it before, and the color field shows its hex. A fill or a stroke that is wholly transparent counts as none: the wand goes by the stroke of a shape with such a fill, and the eyedropper reads it as None.
- f89fc39: A drawing that paints with `currentColor` and sets no `color` is drawn black in the editor, as it is everywhere else, rather than in the app's text color, which is nearly white in the dark theme.
- 5de0dd8: An Escape that only ends an IME composition no longer cancels the rename of a source or a layer, as it already did not for a folder or a drawing's title. Renaming a source from its tab gives the focus back to the tab, as renaming it from the list gives it back to the row.
  
  A click elsewhere while a source is being renamed keeps the focus where the click took it; only Enter, Escape or a click on nothing gives it back to the source. Two drawings with the same name in an exported archive are numbered before the extension the kit's path rules find, so `notes.final draft` becomes `notes.final draft (2)`, not `notes (2).final draft`.
- 36ea0c7: The editor does its work after a change where the change happens, in the handler, the element or the store that causes it, with its timers through one module, ready for the kit's lint rules on effects and timers.
  Nothing you see or do in the editor changes.
- a413df6: Edits not yet saved in a drawing that another tab moves into another source, as connecting an account again does, now go into the drawing where it went, rather than into a source no longer on the device.
- 8e8d5e4: The account panel asks for its claim, its devices and whether the browser keeps the drawings through stores, and gives the focus back in the handlers that close its questions, rather than in effects.
- 8e8d5e4: The library's search field gives the focus back to the Search button as it is put away, and a folder row takes it back from Rename or Delete, in the same moment rather than a frame later.
- 8e8d5e4: Timers and the page's own listeners now go through one module each, with no change a user sees.
- 8e8d5e4: The download's grace, the pictures worker's patience, the cover's wait for its pictures, the layer previews' rounds and the fill's yield run on the app's one timers module, and the cover leaves no wait behind once its pictures have loaded.
- 8e8d5e4: The deleted notice's undo window and the settling window's status run on the one timers module, from the element they belong to, not from an effect.
- 8e8d5e4: A source's row or tab, the gate's steps and a folder's delete question take the focus as they appear without an effect behind them, and a held code ends by one timer.
- 8e8d5e4: Search loads its module and builds its index without an effect, and lets go of an index once, even where React subscribes twice.
- 8e8d5e4: The list's thumbnails and the still image of a drawing hold their pictures through the elements that show them, with no change a user sees.
- 8e8d5e4: Menus, covers, the tool bar and dialogs place and focus themselves without effects; no change a user sees.
- a413df6: Edits not yet saved in a drawing whose source another tab disconnects are now kept in sight, under the source listed again as disconnected, rather than in a source nothing in the app shows.
- a413df6: Edits to a drawing deleted in another tab, which the store refused to take as they were being kept in a drawing of their own, are tried again the next time the editor writes, and as it closes, rather than dropped with it.
- 4d5f259: Every kit package at 1.2.0.
  The sync engine counts no attempt for a request it aborted, a refusal from the server stays in the sync status until a token is had again, and the change relay stops asking for a ticket where it cannot be reached from the page, falling back to polling.
  The web app takes its timers and `useLatest` from `@skysa/client`, and the kit's lint now refuses an effect or a timer outside the modules `docs/decisions/0011-hardening.md` names, with what is left counted in `eslint-suppressions.json`; nothing you see or do changes.
- b1158c3: The kit is at 1.2.1, whose effects rule counts each use of an effect: the baseline holds the same effects, now 31, one for each.
- 9419046: The lint refuses a new comment in the code, under the kit's `skysa/no-comments`; the comments already written are baselined and come out a part at a time.
- bcab5d3: The sources bar looks as skysa-notes' does: the tabs sit on the bar's bottom edge, the one showing in bold over a lit edge, on the bar's own shade, and the way to connect storage is a bare `+`, named for what it does, whether or not anything is connected yet.
- a413df6: Edits kept in a copy that the store took only in part are now finished in that copy the next time, instead of in a second one beside it.
- 7c492a1: Photoshop import keeps a text layer as its pixels where its leading, transform or size is too large or too small to draw, and says so apart where its text could not be read.
- 7c492a1: A Photoshop text layer whose transform or leading would be written as zero, so that the text draws nothing or its lines overprint, is kept as its pixels.
- 330c3e1: When edits are kept in a source other than the one showing, as another tab disconnects or moves the one they were made in, the library now says which drawing and which source they are in, until it is dismissed; and on a device with nothing else to show, the disconnected source that holds them comes to show.
  An edit made in the moment those edits are being kept is kept with them, rather than lost as the editor leaves.
  A stroke finished as you delete the drawing yourself comes back with Undo.
- f89fc39: The words no longer jump when the text tool opens or closes its field: the field measures the baseline of the font it shows instead of taking it to be Arial's, again when a font finishes loading, a tall font is no longer cut off in it, and a new text is typed in the font it will be drawn in.
- f89fc39: Editing a text whose first line says it moves by nothing (`dy="0"`), as charts and other tools write one, no longer opens with a blank line above it and moves the words a line down. A run that carries on the one before it, kerned apart by Illustrator or raised as a superscript, is no longer taken for a line of its own, and words set apart along one line are on that line with a space between them.
- 75a3526: A drawing with a photo in it no longer has the whole photo copied and decoded for its small picture in the library: each large picture is drawn there by a small copy of itself, made once, off the page where the browser can, and kept on the device, so scrolling back or reloading makes nothing again.
  
  Core can now find the pictures a drawing holds in its own bytes, and give the drawing's text with some of them swapped for others, every other byte as it was (`embeddedPictures`, `withPictureHrefs`).
- 7c492a1: Undoing a delete on Google Drive now gives each of two drawings in the way that differ only in case a free name of its own, instead of the same one.
- c28610e: On Google Drive, undoing the delete of a folder puts that folder back with its drawings, even where Drive also holds a folder of the same name in another case, such as `Work` beside `work`. Before, the drawings went into the other folder and the deleted one was not made again.
- Updated dependencies [4d5f259]
- Updated dependencies [b1158c3]
- Updated dependencies [9419046]
- Updated dependencies [75a3526]
  - @skysa/draw-core@0.4.0

## 0.3.0

### Minor Changes

- 8c2a081: An imported Illustrator file of several artboards makes a drawing of each, at its own size and named after the file and the artboard, rather than keeping only the first; if one cannot be stored, those made before it are kept and the rest said to be not made.
- 8c2a081: An imported Illustrator file keeps its mesh gradients and function shadings as pictures where they sit, clipped to their shapes, rather than leaving them out.
- 8c2a081: An imported Illustrator file keeps its pattern fills as SVG patterns, each tile drawn from the pattern's own shapes, rather than leaving them out.
- c542dd2: An imported Illustrator file keeps its text in embedded fonts as sharp vector shapes rather than a picture, and its opacity masks and stencil pictures as SVG masks rather than leaving them out.
- 1cfc527: Folders can be renamed, moved and deleted, and a drawing moved from one folder to another, each synced as the provider's own folders and files.
  
  A deleted drawing or folder can be brought back from the notice that follows the delete, a drawing deleted in the editor with the strokes made just before it.
  
  All drawings lists every drawing in the source, and a folder lists the drawings of the folders inside it too, each under its path, newest made first.
  
  The folders are a tree in the sidebar, each with a menu to make a folder inside it, rename, move or delete it, and a folder or a drawing can be dragged onto a folder; the editor's More has Move to folder… for the open drawing.
  
  A folder can be pinned to the top or the bottom of the folders beside it, and a drawing to the top of its folder's list; which folders are open, the pins, and the folder open last are kept on this device for each source, and come back when the source is connected again.
- 2b65654: Where you are in the library — the source, the folder and the drawing — is now in the address after the `#`, which is never sent to the server, so folder names stay on your device. Back and Forward step through the places you have been, showing the source each was in, and a link or bookmark from before this change still opens what it named.
  
  On a tablet or a phone, the sources and folders panels, and the library drawer in the editor, are steps of their own: Back puts them away rather than leaving the app.
  
  Each drawing in the library shows a small picture of itself, made as its row comes into view. A file that is not a drawing shows a plain box.
- af7fc0b: Search across every drawing on the device, in every source: by a drawing's name, the folder it is in, and the words inside it (its title, description, text and layer names). Each device remembers the drawings opened on it lately, for an empty search to list.
- 9d21f2b: The library has a sources bar. On a wide window each source is a tab across the top, with the search at its end, over the folders, the drawings and the drawing side by side. On a tablet or a phone, and in the editor's library drawer, the bar shows where you are, source › folder › drawing: the source opens the sources and the folder opens the folders, and the search is a button on the bar.
  
  Ctrl+Shift+F, or ⇧⌘F on a Mac, puts the cursor in the search from anywhere, and in the editor opens the library drawer for it.
- e9f6b72: A Photoshop group's layer styles are no longer cut short by a hidden layer inside it.
  Linear dodge (add) is a layer blend mode, drawn as CSS's `plus-lighter`, offered in the editor and kept from a Photoshop file.
  Photoshop gradient overlays, linear, radial, reflected and diamond, are now painted into the layer's pixels rather than left out.
- 1084d08: Photoshop files now open with their clipping masks, layer masks, vector masks, drop shadows, glows, inner shadows and strokes kept, written as SVG masks, clip paths and filters.

### Patch Changes

- 3f2205a: The server runs on a Hono without its six recent advisories, and the server and app validate with a Zod that cannot be made to exhaust memory on an oversized collection; the build's glob and the lint's minimatch are their patched versions too.
- da2e5e9: A Photoshop file's layers are imported in their own order, no longer upside down, and a layer's colour overlay is painted into its pixels as Photoshop draws it.
- Updated dependencies [af7fc0b]
- Updated dependencies [e9f6b72]
  - @skysa/draw-core@0.3.0

## 0.2.0

### Minor Changes

- c3a7c89: The fill and the stroke are one button in the tool bar that shows both, as Photoshop's foreground and background are: a press opens the color panel and another closes it, and the panel swaps them (X) and puts back the defaults (D).
  The color panel lays out each color as Fill… does its groups, the name over the swatch, the hex and None, which no longer wrap, and the recent colors under them; the options strip's colors stay on one row.
  The move tool has Auto-select, as in Photoshop: a press makes the topmost layer with something under it the active one and moves it, passing over hidden and locked layers, and Ctrl or ⌘ does the other for that press.
  An option that is on or off, Auto-select, Contiguous, Pressure or Constrain, shows its name beside a check box instead of a check mark alone.
  Space presses a button the keyboard is on, instead of always holding the hand; held after a tool is clicked, it still pans.
  The marquee, the lasso and the magic wand select in Photoshop's four modes, New selection, Add to, Subtract from and Intersect with selection, from the options strip or with Shift, Alt or Option, or both, held as the drag or click begins; subtracting from and intersecting with an inverted selection work too.
  Modify… opens one dialog for Photoshop's Expand, Contract, Smooth, Border and Feather, with a radius in px remembered for the session; Feather joins it there, so the menu and the selection bar no longer carry a Feather… of their own, and Shift F6 opens Modify… at Feather. One that would leave nothing selected keeps the selection as it was, and says so.
  Transform selection puts a box with handles on the marching ants that moves, scales and rotates the selection's outline, applied with Enter and canceled with Escape, as in Photoshop; Ctrl or ⌘ Z steps back through its drags, and the options strip shows only Apply and Cancel while it lasts.
  Fill… and Modify… no longer show a slider's value cut off under the number field beside it.
  The tool bar shows only the tools that work on the active layer: no Smudge on a vector layer, no Pen, Node or Text on a raster one, and the move tool and the view's tools on a group; the tool in hand stays, faded, until another is chosen.
  A checkered transparency grid is behind the drawing, as in Photoshop, so clear and empty parts show as such; its squares keep one size on screen at every zoom.
  A double press with the move tool edits a text in the text tool and a path or a shape in the node tool; a text's size and fill can be changed while it is typed, without closing it, and the options show an edited text's own.
  While a text is edited, the old text is hidden under the field instead of showing through it until the field closes.
  A double-click on the drawing's title renames it.
  The eyedropper's icon no longer looks like the pencil's.
  The app's words are in US English: Color, Swap colors, Recent colors, Color dodge, Color burn, Grayscale.
  The tool bar keeps Photoshop's groups and order, a light rule between each two, and folds a group into one button only where the bar is too short to show every tool: the button shows the tool last used in the group, with a mark in its corner, and a long press or a right-click opens the group's menu.
  The Remove tool (J): paint over something on a raster layer and it is made again from what is around it, by the same content-aware engine as Fill…, in one undoable step.
  The Red eye tool (J, with Remove) darkens a pupil a flash turned red, by a click or a box dragged around it, with Pupil size and Darken amount; Remove and Red eye have icons of their own.
  The move tool's Auto-select takes the selected shape's handles away when a press picks a raster layer, instead of leaving them around a shape no longer selected.
  The options strip spaces each option from the next, and a slider in it no longer squeezes under its neighbor's name where the strip is short: the strip scrolls instead.
  A selected shape's handles go away while its layer is hidden and come back when it is shown; the shape stays selected.
  The brush, the pencil, the eraser, the smudge and Remove show their size over the canvas as a circle exactly as big as what they paint, as in Photoshop, at any zoom and on vector and raster layers alike, following `[`, `]` and the Size slider; under a few pixels it is a crosshair.
  A stroke on a scaled layer now lands at the size it was shown instead of larger or smaller.
  Painting on a raster layer that was moved, or that covers only part of the canvas, now lands wherever it is painted on the canvas instead of being cut off at the layer's old edge: the brush, the pencil, the shapes, the paint bucket, Fill…, Remove and the smudge grow the layer to hold what they put down, and the move tool keeps pixels moved past the layer's edge, off the canvas too, in one undoable step; the eraser never grows a layer.
  What is painted live on a raster layer shows only on the canvas, as it will once it lands.
  The brush's circle matches the paint: a mouse or a finger now paints the whole size, since pressure changes the width only from a pen, as in Photoshop, and a soft brush's circle is drawn where its paint is half opaque, as Photoshop's Normal Brush Tip is.
  The brush's circle and the marching ants now show over a stroke being painted on a raster layer instead of under it.
  What is being painted, smudged or moved on a raster layer now shows under the layers over it, as it will once it lands, instead of over every layer.
  Several layers can be chosen in the layers panel with Ctrl or ⌘ and Shift, as in Photoshop, and grouped, moved up or down, deleted, duplicated and moved on the canvas with the move tool together.
  Layers can be dragged to another place in the layers panel, into and out of groups, keeping where they are drawn, and moved a step with Alt and an arrow.
  Groups in the layers panel collapse by their folder icon, whose caret turns, and an empty group's folder has none; an unnamed group is called "Group n".
  The panel's New menu makes a vector layer, a raster layer or an empty group; Move up and Move down moved from the panel's head into its actions menu, since dragging a row moves a layer.
  A right-click on a layer opens the layer actions menu, which now lists only what applies to the layers chosen.
  The move tool's options bar aligns and distributes the layers chosen, as Photoshop's does: by their edges or centers, or with even spacing, to the selection or to the canvas.
  The move tool's Auto-select can pick the layer or its outermost group, as Photoshop's Layer and Group modes do.
  A move with the move tool snaps to the canvas and to the other layers' edges and centers, showing a guide, as Photoshop's smart guides do; Snap turns it off, Ctrl or ⌘ Shift ; toggles it, and Control held during a move suspends it.
  The editor's More menu has Photoshop's Image menu: Image size…, Canvas size…, Image rotation (180°, 90° either way, any angle, and flips), Trim… and Reveal all, each one step of undo.
  A menu item can now open a submenu beside it, by the arrow keys, Enter, a press or the pointer resting on it.
  Export, Fill… and Modify… now share one dialog form with the Image dialogs, so Enter applies from any control but a button or a text field in each, and Export opens with the focus on its format.
  A clipped layer keeps its clip where the layer below is when it is dragged, nudged, aligned, carried into or out of a group, ungrouped, or turned, flipped or resized with the canvas, and a clip made on a moved or turned layer no longer shows the layer below moved twice.
  What a vector tool draws after Image rotation, a flip, Image size or a Free Transform of its layer is upright, unmirrored and at the sizes the options say, and the move tool, the marquee and the pickers find it by its own box rather than a larger one.
  Align and distribute now line up the elements selected on a vector layer with each other, such as a text, a shape and a line, instead of moving their whole layer.
  The layers panel shows a preview of each layer, a vector layer's marked in its corner; a vector layer of two or more items expands into a row per item, and a press on one selects it on the canvas.
  An item in the layers panel has its own menu, the canvas's, which now arranges and duplicates what is selected on a vector layer; items are dragged within their layer or into another vector layer, and a locked or hidden layer's items are shown but not selected from the panel.
  The layers panel's preview of a large raster layer no longer stalls the page after each stroke, or each time the panel is shown: it is drawn from a small copy of the layer's picture, made once.
  A vector layer of hundreds or thousands of items expands at once in the layers panel and no longer stalls the page after each change to it: only the rows in view are drawn.
  A stroke on a large raster layer no longer stalls the page while it is written: the layer's picture is encoded, and the layers panel's small copy of it made, in a background worker, and the save works out the drawing's hash there too.
  With the move tool the arrows nudge the elements selected on a vector layer, or with nothing selected the active layer whole, and an undo of a move, a nudge or an alignment keeps the elements selected; a press on an item in the layers panel, or a drag of one, hands the arrows to the canvas, so they nudge it.
  A layer inside a locked or hidden group can no longer be painted on or moved, as the group's lock and visibility now reach every layer in it.
  Work that holds the page on a large layer — Image size with Resample, Trim, Reveal all, Place picture…, Merge down, Modify…, and Fill, Clear and Layer via copy or cut on a raster layer — shows an "Applying…" card in its own words once it has gone on 300 ms, and nothing can be pressed until it is done.
- 928eb4a: The rest of the editor's tools (docs/decisions/0004-the-interface.md): the pen and the node tool, which edit any path and turn a shape into one; text typed in place; the marquee and the lasso, whose area every raster tool paints inside and Delete clears; smudge; and crop, which sets the canvas's `viewBox`.
  The layer operations: group and ungroup, clip to the layer below, merge down, rasterize, and a stack of adjustments on each layer, all in SVG's own terms (docs/decisions/0003-layers.md).
  Export to PNG, JPEG, WebP and SVG, and a picture placed from a file, a paste or a drop as a new raster layer.
- 2e9ece9: The open drawing's edits are written before anything acts on what the device holds: a newer version of the app closing this window's database, a disconnect, a source let go, or an export.
  Until now a drawing's last half-second of strokes could be left out, or lost when another window updated the app.
  A window a newer version has closed now says so over the whole window, and stops taking strokes or keys it cannot save.
  It can be put aside to export the drawing first.
  A window waiting for an older one to let go says that too, instead of hanging.
  The bar that says a new version is ready no longer covers a sheet's buttons on a phone.
  The browser is asked to keep the drawings when the first is made in the device's own library, and again when the app is installed, so Safari or Chromium does not clear a library that exists nowhere else.
- aa4432e: Import opens an Illustrator file as a drawing: the first artboard's paths, fills, strokes, gradients, clips and pictures as vector layers, one per Illustrator layer, with its text painted as a picture above them.
- f308e46: Import opens a PNG, JPEG, GIF, WebP or SVG file as a drawing of its own, from the library's Import button or by dropping files on the list of drawings.
- f92f2c3: Import opens a Photoshop file, PSD or PSB, as a drawing of its canvas's size: each pixel layer a raster layer at its place, each group a group, keeping names, visibility, opacity, blend modes and locks.
  Text layers come in as their pixels, and adjustment layers, layer styles, masks, clipping and blend modes the web has no name for are left out; the app says which once the drawing is made.
  The file is read in a worker, so the page stays responsive while a large one is converted.
  A file whose layers would take more than 512 MiB decoded, or with a layer or canvas past 8192 × 8192 pixels, is refused as too large before any of it is decoded.
- 6b71621: The layer model and the editor's first increment (docs/decisions/0003-layers.md, 0004-the-interface.md).
  Core: `emptyDrawing` writes one empty vector layer, `readDrawingProlog`, the layer vocabulary (`LAYER_KINDS`, `LAYER_ATTRIBUTES`, `BLEND_MODES`, `RASTER_MAX_SIDE`, `layerId`, `layerNumber`, `isGraphicsElement`), and `conflictStamp` for a conflict copy's title.
  Web: the shared component set placed by window size class, the editor's document model (DOMPurify in place, commands with inverses, a byte-capped history), vector and raster layers, and the first tools: select, hand, zoom, pencil, brush, eraser, fill, eyedropper, rectangle, ellipse, line.
  The drawing is mounted in a shadow root, so its own `<style>` stays inside it; a drawing changed elsewhere under unsaved edits keeps the change, and the edits are saved beside it as a conflict copy; a link to a drawing that is not on the device says so.
  A drawing deleted elsewhere under unsaved edits keeps them as a new drawing in its place, with a new id, and the editor moves to it; the user's own delete from More takes the unsaved edits with it.
- 5bbfe12: The PWA build is the shared kit's `@skysa/pwa` 1.1.0 (skysa-notes' record 0018, step 4): the brand plugin, the manifest, the service worker's options and the size budget.
  What the app hands it of its own, its one route and its default brand, is `apps/web/pwaApp.ts`.
  The built app is the same, manifest and service worker rules included, and `DRAW_BRAND` works as before: a brand file that built before builds now.
  One that does not is refused in the kit's words, which spell a bad color "a colour is #RRGGBB".
  The brand file's schema is unchanged, and is now the kit's: point your own brand file's `$schema` at `apps/web/node_modules/@skysa/pwa/brand.schema.json` if your editor used it.
- c3a7c89: A context menu on the canvas, opened by a right-click, a pen's barrel button, the Menu key or Shift F10, listing what can be done with what is selected (docs/decisions/0004-the-interface.md, "The context menu"); the options strip shows the same actions as a selection bar, for a touch screen.
  The area selection can be inverted and feathered, and every raster tool honors both.
  Fill… asks for the contents (the fill color, the stroke color, a color of your own, or Content-Aware, which makes the selected pixels again from the picture around them), a blend mode, an opacity and whether to preserve transparency.
  Layer via copy and Layer via cut work on an area of a raster layer and on the selected elements of a vector one, each in one command.
  The move tool moves the selected pixels of a raster layer, Alt for a copy and the arrows to nudge, and a marquee or lasso drag inside the area moves its outline.
  The magic wand (W) selects pixels of a color near the one clicked, joined to it or anywhere, and on a vector layer the elements painted in it.
  New keys, as in Photoshop: Select inverse Ctrl or ⌘ Shift I, Feather Shift F6, Layer via copy Ctrl or ⌘ J while something is selected, Layer via cut Ctrl or ⌘ Shift J, Fill… Shift F5 or Shift Backspace, with the fill color Alt or Option Backspace and with the stroke color Ctrl or ⌘ Backspace.
- 2286301: The sync layer (docs/ARCHITECTURE.md §7): the Dexie `SyncStore` over a schema rewritten in place at version 1, held to the kit's store contract; the shared kit's scheduler (`@skysa/client` 1.1.0), which runs the engine for each connected account under this app's lock; the account flow, over the kit's connection, credential, token, relay and API clients; and a source, or what it never sent, downloaded as a zip of `.svg` files.
  The connect flow's screens: the sources at the top of the library, the account panel with its devices, sync state and disconnect, and the return from the provider.
  `saveDrawing` takes `expected` and answers `changed`, writing nothing, where the row changed from elsewhere since; the editor then keeps its edits as a copy.
  A deleted drawing is a tombstone until the push sends its delete.

### Patch Changes

- 042eec7: Closing or reloading a tab while a stroke is not saved yet, in the moment after drawing it, asks first, where the browser can, rather than losing it.
- 0abfd23: A change from elsewhere put back while a stroke was still being encoded no longer reopens the drawing twice, losing its undo, when the stroke lands before the editor has heard of the row put back: the editor reads the row from the store as the stroke lands.
- 24bcab7: An editor closing no longer parses the drawing it keeps a copy beside, as nothing shows it.
- a215fc4: A drawing left for another screen just as another window or a sync changed or deleted it keeps what was drawn since the last save, as a conflict copy beside the change or a drawing in its place, instead of losing it.
- 8852e44: Switching to another storage source with a drawing open closes the editor and saves its edits into the drawing's own source, rather than into a drawing with the same id in the other source, or a conflict copy beside one.
- 483474e: A window out of date reloads into the new build where its worker is waiting, rather than back into the old one, and undo and redo no longer step an open selection transform behind the notice or behind work under way.
- 6112218: An edit made on a drawing just reopened on a change from elsewhere is saved after its pause, though a stroke still being encoded then lands on the drawing it replaced, which stopped it until the next edit.
- 86b9908: The editor sends one save at a time, so a stroke that lands while a save waits on it is sent once, not again by a settle or a rename beside it; telling that a save went in no longer reads the whole drawing; an open drawing with nothing unsaved no longer keeps a tab closing for a newer build waiting; and a stroke still under way on a drawing reopened past is no longer asked about as the page goes.
- ee7b8f1: The month's dependency updates, among them DOMPurify 3.5.1, React 19.3.1, Vite 8.4, Wrangler 4.173 and jsdom 31; the oldest Node the workspace runs on is now 22.22.2, as jsdom 31 asks.
- 8b9a21d: A rename waits for a stroke still being encoded, so the stroke is in the renamed drawing, rather than kept in a conflict copy beside it, or lost.
- 87a13b0: When a new version takes over, every window of the app writes what its open drawing holds before it reloads, the last half-second of strokes among it, which the reload took with it until now.
  A drawing whose page is hidden, as when a phone switches to another app, writes a stroke still being finished as well as the ones before it.
- 5dfe9f1: A window writing its drawing as a new build takes over takes no strokes meanwhile, which the reload would lose, and says it is updating even where its bar was put aside.
- a677156: A stroke still being encoded when the drawing changes elsewhere is kept in a conflict copy beside the change, as any unsaved edit is, rather than lost when the editor reopens on the change.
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
- 564f5aa: An undo back to an earlier text counts as unsaved until its own save goes in, so a refused or pending save of it is named when settling, asked about before the page goes, and kept under a change or a delete from elsewhere.
- Updated dependencies [6b71621]
- Updated dependencies [167f6d5]
- Updated dependencies [5953894]
- Updated dependencies [928eb4a]
- Updated dependencies [40fbf80]
- Updated dependencies [5953894]
  - @skysa/draw-core@0.2.0

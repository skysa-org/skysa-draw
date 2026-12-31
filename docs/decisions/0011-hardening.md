# 0011. Effects, timers and comments

*2026-12-16; the comments 2026-12-17. Cited in the code as §7, "Effects, timers and comments", and by its number. A `§` here means a section of [`ARCHITECTURE.md`](../ARCHITECTURE.md).*

**Product code runs no effect and sets no timer of its own: each goes through the kit's clock and `useLatest`, from `@skysa/client`, or one of five allow-listed modules of this app's, and the kit's rules hold it there.**
An effect that reacts to state the component could have reacted to in its handler runs a render late, runs again where nothing changed, and is where most of the focus and timing bugs this repository fixed were.
A timer set by hand is a timer someone forgets to clear, and a test that replaces the clock cannot find it.
The kit's `@skysa/eslint-config` 1.2.0 refuses both, `skysa/no-effects` and `skysa/no-timers`, outside the files a repository names, so the work that follows a change goes in the handler that made it, a ref callback, or a store read with `useSyncExternalStore`.
`eslint.config.js` names this app's modules in the kit's `hardening` option, and each rule's message ends with a hint that names them.

## The kit's clock and `useLatest`

`@skysa/client` exports what the kit's own code calls, and this app imports it rather than keeping copies, which needs no entry in the allow list, since the lint never reads `node_modules`.

- **`setTimer`** (once, `ms` from now, returning its cancel), **`sleep`** (a promise of the same) and **`afterThis`** (after the turn that called it, a microtask later).
  Each looks its global up as it is called, so fake timers are the ones used (`apps/web/tests/lib/timers.test.ts`).
- **`useLatest`**, a getter, the same one for the component's life, for the last value committed, read at call time in a handler, a timer or a listener without being stale; it is also the replacement for `useEffectEvent`, which the kit refuses outside the allow-listed files.
  It writes in an insertion effect (kit#31), so a child's layout effect and a child's ref callback in the commit that brought the value read it.
  The component's own cleanups and every passive cleanup then read the incoming value, and only a child's layout cleanup reads the one being left, so a cleanup uses the value it closed over and never the getter (`apps/web/tests/hooks/useLatest.test.tsx`, which pins the ref callback the kit's own tests leave out).
  No call site reads it in a cleanup.

## The allow-listed modules

- **`apps/web/src/lib/timers.ts`**, the timers the kit does not have: `nextFrame` (before the next frame is drawn, or a frame's length from now where there are none, as in jsdom), `framesDrawn` (whether there are), and `handBack` (the thread handed back for a turn between slices of work, by a message, since nested timeouts are held back to 4 ms).
- **`apps/web/src/hooks/useListener.ts`**, a listener on the window, the document or the body, named rather than given, for as long as the component is in the page; an element's own listener goes in React's props or a ref callback.
- **`apps/web/src/hooks/useFocusOnMount.ts`**, the focus given to an element as it appears, after every layout step of the same commit, a parent's `showPopover` and `Cover`'s blocking of the page, which a child's ref callback runs before; it runs after `useFocusReturn`'s read of where the focus was where that read is in the same component and comes first, or is timed `read-early` or `early`.
- **`apps/web/src/components/ui/useFocusReturn.ts`**, the focus given back where it came from as a panel, a question, a menu or a cover closes, however it closes.
- **`apps/web/src/hooks/useDocumentTitle.ts`**, the browser tab named after what is open, `document.title`, and named back as it closes; the name follows a value that changes without a handler of this app's, the drawing's row as sync renames it, and the tab is no element a ref callback could be given, so an effect in one named module is where it goes.
  It came with the editor's tab title, 2026-12-31.

## Adopted at 1.2.0, counted per use from 1.2.1

Both rules run in the one `eslint .` pass, with `skysa/no-comments` (below).
What they found that this record keeps is counted in `eslint-suppressions.json` at the root, written by `eslint . --suppress-rule skysa/no-effects --suppress-rule skysa/no-timers --suppress-rule skysa/no-comments`, a baseline that only goes down: for the effects, 31 since 1.2.1, which counts each use of an effect, one for each effect listed below.
`pnpm lint:prune` (`eslint . --prune-suppressions`) lowers it as a file's last use of an effect goes, and that change lowers the ceiling with it.
In it go the editor's few after-commit reactions (below), and outside the editor the few sites whose replacement changes behaviour enough to need its own change: the address and the opened place (`routes/-home/useAddress.ts`, `useOpenPlace.ts`), the connect notice's four (`routes/-home/connectNotice.ts`: the held code asked about again, a refused code dropped, and the `connect` and `code` parameters and `?enter=code` each taken out of the URL), the library's opening of the sources panel for `?enter=code` (`Library.tsx`), the library's and the path bar's answers to the search key (`Library.tsx`, `PathBar.tsx`), the folder tree's open ancestors (`FolderTree.tsx`), another source's ask (`components/account/useAsked.ts`), the update prompt's offer and its slow timer (`UpdatePrompt.tsx`), the drop menu's scroll of its focused item (`useDropMenu.ts`) and the dialog form's Enter and first focus (`DialogForm.tsx`).
No timer is in it: the four the rules found outside the controlled modules moved onto them as 1.2.0 was taken, the dialog form's first focus onto `afterThis`, the update prompt's slow timer onto `setTimer`, `Applying`'s test for frames onto `framesDrawn`, and `failedAt` (`errors/reached.ts`), which turned a throw into its rejection with `Promise.resolve().then`, onto a promise's executor, which does the same without deferring the call.
`apps/web/tests/hardening.test.ts` holds the baseline to the kit's rules, these two and `skysa/no-comments`, each rule's total equal to its own ceiling, so a comment taken out cannot make room for an effect; and it runs the kit's `switchedOff` over every `.ts`, `.tsx`, `.js`, `.mjs` and `.cjs` file but the generated ones, refusing a `skysa/` rule switched off inline, or any rule switched off without being named.
Since 1.2.1 `skysa/no-effects` reports each use of an effect, a copy under another name included, so another effect in a listed file raises the count; an effect reached through a wrapper function, an object, an array, a class field or a call argument is still counted once however often it runs (the kit's record 0004).
An effect switched off inline would move no count, and `switchedOff` in `apps/web/tests/hardening.test.ts` is what refuses it.

## The editor

The editor, `apps/web/src/drawing/**`, is migrated through the same modules, with no new allow-listed file of its own; it names its tab through `useDocumentTitle`, which is in `hooks/`.
Its listeners on the window go through `useListener`, and its work bound to an element's life through ref callbacks that return a cleanup.
The open drawing's session starts, and watches its row, from its store's `subscribe`, so `useSyncExternalStore` starts and stops it with the component.
Its timers and its one-microtask deferrals go through the kit's `setTimer`, `sleep` and `afterThis`, and its frames through `nextFrame` in `lib/timers.ts`.
Two shapes carry this and have limits.
A store's `subscribe` that starts work (the session, the transform's connection, the scale told to the frame) is kept to the store that is its cause, made for one component instance, and what it tells a caller must be a stable setter.
A ref callback acts on its own element and is keyed on that element's needs; it never runs work for a value unrelated to the element, which would be an effect under another name, and always returns a cleanup, so React never calls it with `null`.

What stays in the baseline, each an after-commit reaction with no element or handler of its own, kept as an effect where any other shape would change what it does:

- The viewport's tool-change effect (`Viewport.tsx`): a tool put down is cancelled, with the committed tool context and before the handover.
- The transform applied on a change of tool or layer (`viewport/areaTransform.ts`): the tool changes from the keys, the tool bar and the viewport's handover, and the layer is derived, so it also changes on undo, a layer removed and a reopen, with no one handler; it comes before the tool-change effect.
- The area cleared for another drawing (`Viewport.tsx`): the region's listeners, the transform's `stop` among them, and the readers outside React must be told, after the transform is applied.
- The view fitted for each drawing and box (`Viewport.tsx`): a box changes on a crop, a resize, a trim, a turn, an undo and a reopen, and fitting is a write to the view's store, which may not happen during render.
- The view held to the box (`viewport/heldView.ts`): the same box changes, and the same write.
- The options told to the tool in hand (`viewport/toolHandover.ts`), the selection following the layer and the drawing (`viewport/selectionFollows.ts`, four) and the selection shown (`viewport/selectionShown.ts`): reactions to the frame's state that need the committed tool context and a fixed order among themselves.
- The notice's expiry (`Editor.tsx`): the notice is the reducer's, said from many handlers and from a render, and a store of its own is a change for its own PR.
- The editor moved to the copy a drawing deleted elsewhere left (`Editor.tsx`): the copy is the session's state, and only the editor still showing that session may follow it; an event called from the session could reach an editor already gone, or one opened on another drawing, before the session is closed.
- The editor leaving when another source shows (`Editor.tsx`): `elsewhere` comes from the session's store, and leaving navigates, which may not happen during render.
- A preview reverted on the drawing it was shown on (`panels/usePreview.ts`): when the drawing changes under a panel still open, or the panel goes; there is no element the preview is of.
- The item window's measure after every render (`panels/itemWindow.ts`): while the rows are not windowed there is no element of its own to carry a ref, yet the window must follow the count before the render that first windows them.

## Comments

The owner chose the full ban: `skysa/no-comments` runs on every code file the lint reads, the tests, the scripts and the configs included, with no file exempted.
A comment is not checked by anything, so it goes stale; what one said goes in a name, a type or a test, a decision in `docs/ARCHITECTURE.md` or `docs/decisions/`, and a vendor's behaviour in a comment that is only its URL.
What the rule lets stand is what a tool reads or a reader of an API needs: a directive that switches a check off with its reason after ` -- `, the other tool directives, a comment that is only URLs, and JSDoc on what a module exports.
The comments written before the ban were in the baseline beside the effects, 16,967 lines of them when the rule was turned on, and came out a part of the code at a time, what they said that is still true moved where it is checked: into a name, a test, an assertion's message, JSDoc on an export, a URL, or a sentence in these docs.
None is left, and the ceiling for `skysa/no-comments` is 0, as it is for the timers, so a comment cannot be put back into the baseline.

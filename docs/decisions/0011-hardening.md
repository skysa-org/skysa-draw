# 0011. Effects and timers

*2026-12-16. Cited in the code as §7, "Effects and timers", and by its number. A `§` here means a section of [`ARCHITECTURE.md`](../ARCHITECTURE.md).*

**Product code outside the editor runs no effect and sets no timer of its own: each goes through one of five allow-listed modules, and the kit's rules hold it there.**
An effect that reacts to state the component could have reacted to in its handler runs a render late, runs again where nothing changed, and is where most of the focus and timing bugs this repository fixed were.
A timer set by hand is a timer someone forgets to clear, and a test that replaces the clock cannot find it.
The kit's `@skysa/eslint-config` 1.2.0 refuses both, `skysa/no-effects` and `skysa/no-timers`, outside the files a repository names, so the work that follows a change goes in the handler that made it, a ref callback, or a store read with `useSyncExternalStore`.

## The allow-listed modules

- **`apps/web/src/lib/timers.ts`**, every timer: `setTimer` (once, `ms` from now, cancellable), `sleep` (a promise of the same), `nextFrame` (before the next frame is drawn, or a frame's length from now where there are none, as in jsdom), and `handBack` (the thread handed back for a turn between slices of work, by a message, since nested timeouts are held back to 4 ms).
  Each looks its global up as it is called, so fake timers are the ones used.
- **`apps/web/src/hooks/useLatest.ts`**, a ref holding the last value rendered, read at call time in a handler, a timer or a listener without being stale; it is also the replacement for `useEffectEvent`, which the kit refuses outside these files.
- **`apps/web/src/hooks/useListener.ts`**, a listener on the window, the document or the body, named rather than given, for as long as the component is in the page; an element's own listener goes in React's props or a ref callback.
- **`apps/web/src/hooks/useFocusOnMount.ts`**, the focus given to an element as it appears, after every layout step of the same commit, a parent's `showPopover` and `Cover`'s blocking of the page, which a child's ref callback runs before; it runs after `useFocusReturn`'s read of where the focus was where that read is in the same component and comes first, or is timed `read-early` or `early`.
- **`apps/web/src/components/ui/useFocusReturn.ts`**, the focus given back where it came from as a panel, a question, a menu or a cover closes, however it closes.

## Until 1.2.0 is adopted

This repository pins `@skysa/eslint-config` 1.1.0, which has neither rule, so nothing yet enforces this record.
When 1.2.0 is released and taken, its rules run in the one `eslint .` pass, and what is left is written once to `eslint-suppressions.json` at the root, a baseline that only goes down.
In it go the editor's effects and timers (below), and outside the editor the few sites whose replacement changes behaviour enough to need its own change: the address and the opened place (`routes/-home/useAddress.ts`, `useOpenPlace.ts`), the connect notice's checks and the URL it tidies (`routes/-home/connectNotice.ts`), the library's and the path bar's answers to the search key (`Library.tsx`, `PathBar.tsx`), the folder tree's open ancestors (`FolderTree.tsx`), another source's ask (`components/account/useAsked.ts`), the update prompt's offer and its slow timer (`UpdatePrompt.tsx`), the drop menu's scroll of its focused item (`useDropMenu.ts`) and the dialog form's Enter and first focus (`DialogForm.tsx`).
`apps/web/tests/hardening.test.ts` holds the baseline to the kit's rules, these two and `skysa/no-comments`, which this repository has not yet turned on, and to a ceiling, and refuses a `skysa/` rule switched off inline, or any rule switched off without being named.
Its ceiling is 0 while there is no baseline; the change that adopts 1.2.0 writes the baseline and sets the ceiling to its total in the same commit, and from then on the ceiling only goes down.

## The editor

The editor, `apps/web/src/drawing/**`, is not yet migrated: its effects follow the live SVG and the viewport, and whether they move, with an amendment to §7, "The editor", or stay in the baseline, waits on the owner's decision.
Its timers in files with no effect already go through `lib/timers.ts`; the ones beside its effects wait with them.

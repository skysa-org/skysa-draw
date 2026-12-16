# 0008. Search

*2026-12-15. Cited in the code as §7, "Search". A `§` here means a section of [`ARCHITECTURE.md`](../ARCHITECTURE.md). Numbered 0008 because 0007 is being written at the same time for folders.*

**Search is skysa-notes' search, carried over: one field that asks every drawing on the device, in every source, by its name, the folder it is in and the words inside it, answered here from an index in memory that is built as the field takes the cursor and let go when it has neither the cursor nor a query.**
The app listed the open folder of the source showing and nothing else, so a drawing was found by remembering where it was; the owner chose to adopt skysa-notes' search, the field across the top and how it behaves, as part of the sources bar (skysa-org/skysa-draw#61).

What came across, from skysa-notes at `2e8d6a3528b203d7825576c53fbf1d581af22325`, both AGPL-3.0-only under the same CLA, and what changed on the way:

| skysa-notes | here | changed |
|---|---|---|
| `apps/web/src/store/search.ts` | `apps/web/src/store/search.ts` | a drawing's name, folder and words for a note's title, tags and body; its big drawings' words read in a worker; loaded only as a search opens |
| `apps/web/src/store/hooks.ts`, `useNoteSearch`, `useRecentNotes` | `apps/web/src/store/hooks.ts`, `useDrawingSearch`, `useRecentDrawings` | the search's module fetched by a dynamic `import()` as the search opens |
| `apps/web/src/store/recentNotes.ts` | `apps/web/src/store/recentDrawings.ts` | no scratch cards or passwords to leave out; carried wherever `moveRowsTo` moves a drawing, a new id included, and cleared with a source forgotten |
| `apps/web/src/store/slices.ts` | `apps/web/src/store/slices.ts` | `SLICE_MS` and `handBack` only |
| `apps/web/src/components/shell/SearchField.tsx` | `apps/web/src/components/search/SearchField.tsx` | rows of a name and a folder with no edited time; every row and the field a target tall; a choice in another source switches to it before it opens |
| `apps/web/src/components/ui/usePointerMoved.ts`, `usePressAway.ts` | the same | `usePressAway` without the options only notes' other lists use |
| `apps/web/src/i18n/en/search.ts` | the same | "Search drawings" |
| the search's rules in `styles/search.css` and `styles/shell.css` | `apps/web/src/styles/search.css` | the card only: where the field and its list sit in a compact window is the frame's |
| `Mod+Shift+F`, `app.search` | `appActionFor` in `apps/web/src/drawing/keys.ts` | in the one key map, beside the editor's keys and reading none of them |

**Every source, and the words inside.**
The owner's choices: search covers every source on the device, not the one showing, since a search the user must be standing in the right place for cannot answer "where did I draw that"; and it indexes a drawing's name, weighted three times, the path of its folder, weighted twice, and the words inside it, which are the text of its `<title>`, `<desc>`, `<text>`, `<tspan>` and `<textPath>` elements and its layers' names (`draw:name`).
Choosing a drawing from another source shows that source and then opens it, since the editor opens a drawing in the source showing.

**The words are read by a scanner in core, bounded in time and in length.**
`searchableText` (`packages/core/src/drawing/searchable.ts`) reads the SVG text as `document.ts` reads a root, with `indexOf` from `<` to `<` and sticky patterns of one character class, never `DOMParser`, and in the loop `document.ts` scans in, so it is linear in the text however it is written; a test holds it to that over hostile files of hundreds of thousands of tags, attributes, references or unclosed comments.
It passes over every attribute value but a layer's name with `indexOf` of the closing quote, so a `data:` picture of many megabytes is never copied or read as text, and over what is inside `<style>`, `<script>` and `<image>`; it gives back at most 8,000 characters, and stops reading once it has them.
It is lenient where `document.ts` is exact: a malformed file gives some of its words or none, and nothing is ever written from it.

**A big drawing's words are read off the page's thread, and kept by their text's hash.**
A drawing of 64 KB or more is read in the worker that digests a drawing's text on save (`store/digest.ts`), one at a time, after every other drawing is indexed, so its name is found at once and its words a moment later, and typing waits for none of it; a smaller one is read on the page, which costs less than posting it.
The words are kept on the page by the `contentHash` of the text they came from (`store/words.ts`), up to two million characters, the oldest let go first, so a search opened again over a library nobody has changed reads no drawing's text, and the rows handed to the search carry a text only where its words are not known, and the words, taken as the row is read, where they are, so words let go while other drawings are read are not lost to the search.
The index's entry for a drawing is refreshed when its `contentHash`, its path or its title moves.

**Built when a search opens, and let go when it closes.**
As in skysa-notes, the index is built as the field takes the cursor, a slice of 8 ms at a time, the thread handed back between them, and a refresh begun while another is going takes over from it; it follows the drawings while it is open, from a live query over every row, and is let go once the field has neither the cursor nor a query.
Unlike skysa-notes, the module that indexes, and MiniSearch with it, is fetched only then, by a dynamic `import()`, so the app's first load does not carry it.
At most fifty matches are listed, ties going to the most recently changed, with a line of the words around the first match, the matched words marked.

**MiniSearch** 7.2.0 (MIT), pinned to an exact version, is the one dependency added: it is what skysa-notes indexes with, and IndexedDB, which finds a key or its prefix and nothing inside a text, cannot rank or match a word in the middle of a drawing.

**Recently opened, per device.**
An empty field lists up to eight drawings opened lately on this device, newest first, under "Recently opened", less the one on screen and any deleted or no longer here; the editor puts a drawing at the head as it opens it.
The list is twenty `[source, id]` pairs in `prefs`, so it is never synced and holds no title or path, and a drawing renamed or moved keeps its place in it, as does one the first account connected takes in or a resumed source brings back under another id; a source let go of takes its drawings out of it.

**The field is a combobox, built alone and placed by the sources bar.**
`SearchField` keeps the cursor in the field while the arrows, Enter, Escape and the pointer move through the list; the field and every row are at least a target, 44 px, tall; its words are the catalog's (`search.*`).
`Mod+Shift+F`, skysa-notes' key, puts the cursor in it, read by `appActionFor` in the one key map, which no editing action or tool reads.
Where it sits is the sources bar's (record 0009): at the end of the tabs on an expanded window, beside the path bar's steps on a medium one, and on compact and in the editor's drawer a button that swaps the steps for it.

**What it costs.**
A search reads every live drawing's row from IndexedDB as it opens, and again whenever a drawing changes under it, since IndexedDB reads a row whole; the texts are let go as soon as their words are read, and on the second search are not held at all.
It is revisited, by keeping the words beside the rows or persisting the index, if a large library shows it.

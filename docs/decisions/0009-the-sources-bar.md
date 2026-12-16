# 0009. The sources bar

*2026-12-16. Cited in the code as §7, "The interface", and by its number. A `§` here means a section of [`ARCHITECTURE.md`](../ARCHITECTURE.md).*

**The library is framed by the window's size class: on an expanded window the sources are tabs across the top, with the search at the bar's end; on a medium or compact window, and in the editor's drawer on every size, the bar is the path, source › folder › drawing, each step opening its panel.**
The library was one layout squeezed by a media query of its own, `.home`'s three columns stacked under 960 px, with the sources a list at the head of the folders' column, which is the arrangement record 0004 rejected for the editor.
The owner asked to borrow skysa-notes' sources bar for it (#61), decided 2026-12-15: account tabs across the top on expanded, the compact path bar with panels on a tablet and a phone, and in the editor the library's drawer holding the compact bar, with `Mod+Shift+F` opening it with search focused.

What came across, from skysa-notes at `2e8d6a3528b203d7825576c53fbf1d581af22325`, both AGPL-3.0-only under the same CLA, as record 0002 carried the first layers, and what changed on the way:

| skysa-notes | here | changed |
|---|---|---|
| `apps/web/src/components/sources/SourceTabs.tsx` | `apps/web/src/components/sources/SourceTabs.tsx` | the showing tab's `⋯` is the account panel's, as a row of `SourcePanel` has it, and Rename is in it, where notes renames on a second press of the tab; the account panel is drawn at the head of the folders' column; the `+` is `AddSource`'s, as in the list |
| `apps/web/src/components/shell/CompactBar.tsx` | `apps/web/src/components/shell/PathBar.tsx` | steps of a source, a folder and the drawing open, where notes has three dropdowns; the drawing's step says which and opens nothing, since the list under the bar is where another is chosen; no middle ellipsis or measured origins, the words cut at their end and the source's name hidden by a container query on a short bar; whether the field sits beside the steps is the frame's to say, not measured |
| `apps/web/src/routes/-home/HomeBar.tsx`, `HomeLayout.tsx`, `SourceDropdown.tsx` | `apps/web/src/routes/-home/Library.tsx` | one frame for both bars, placed by the size class and by whether it is the library's own screen or the editor's drawer |
| `apps/web/src/i18n/en/shell.ts`, `compact` | `apps/web/src/i18n/en/shell.ts`, `bar` | "Source: …" and "Folder: …" for the steps, "Where you are" for the bar |
| the bar's rules in `styles/sources.css` and `styles/shell.css` | `apps/web/src/styles/library.css` | the frame's layouts by `data-layout`, with no `@media`; the tabs and the steps a target either way |

## The two bars

- **Tabs on the library's own screen on an expanded window** (`SourceTabs`): a tab per source, the device's own pile and each account, the one showing marked by `aria-current`, the `+` after them, a bare one with no words even before anything is connected, and the search field at the bar's end.
  The bar is styled as skysa-notes' is: the tabs on its bottom edge, the one showing in bold over a lit edge, on the bar's own shade.
  A tab shows its source by `showConnection`, the one way a source comes to show, as a row of the list does.
  The showing tab ends in its `⋯`, the account panel's, drawn into the tab as into the showing row of the list (`AccountSlot.menuIn`), which renames it, the tab becoming the field; another source's actions are its own once it is showing.
  The account panel itself is at the head of the folders' column, drawn there through a portal, so the bar stays one row.
  `nav` and `aria-current`, not `role="tablist"`, as in skysa-notes: the tab pattern owes arrow keys and a panel each tab controls, and the panel here is the whole library.
- **The path bar everywhere else** (`PathBar`): on a medium or compact window, and in the editor's drawer on every size, since a drawer is a column however wide the window is.
  Its steps are the source, by its mark and name, the folder, by its path or All drawings, and the drawing open, if one is.
  The source's step opens the sources as the list (`SourcePanel`, with the account panel under them), and the folder's opens the folders as the tree (`Sidebar`): the same components the expanded screen shows, dropped from the bar over the drawings, one at a time.
  A step's next press puts its panel away, as Escape inside it does, the focus going back to the step; the frame puts it away once it has done its work, a source shown or a folder opened.
  Which panel is open is the history entry's, so Back puts it away too (record 0010).
  On a bar short of room the source's step is its mark alone, its name in its tooltip and in what a screen reader is told.
  The address asking for the operator's code field opens the sources' panel, where the `+` that has it is.
- **The search is the bar's last step.**
  On a medium window the field sits beside the steps; on compact, and in the drawer, it is a button that swaps the steps for the field, with a button to put it back, as skysa-notes' compact bar has it.
  A drawing chosen from it opens in the folder it is in, the source switched to first where it is another's (record 0008); a drawing chosen from the list opens where the list is (record 0007).
- **The drawings take the rest**, under the bar; on expanded they are the middle column, between the folders and the drawing pane.

## `Mod+Shift+F`

- **Heard by the screen showing** (`useSearchKey`), through `appActionFor` in the one key map, which no editing action or tool reads: the library's own screen, or the editor.
- **The library puts the cursor in its field**: the tabs' field, which is always there, or the path bar's, which comes for it.
- **The editor opens the library's drawer** with the path bar's field in it and the cursor there, on medium and expanded; on compact, where the library is the screen before the drawing, it goes back to the library, and the field comes there.
- The drawer takes the focus as it opens unless something inside it took it first, so the field keeps it (`PanelHost`); Escape in the field empties it and puts it away and leaves the drawer open.

## Rejected

- **Tabs in the editor's drawer on an expanded window**: the drawer is as narrow on a wide window as on a tablet, and two bars for one drawer would be two places to look.
- **A `⋯` on every tab**, as the list has on every row: a bar of tabs each with a menu is twice as long, and what another source offers is offered once it shows.
- **Measuring the bar to place the field**, as skysa-notes does: the frame knows which bar it drew and where, and a container query hides what a short bar has no room for; nothing reads a width in script.
- **The panels as steps in the history**, so Back puts one away: left for phase 4 of #61, and since done (record 0010, "What is open over the place, in the history").

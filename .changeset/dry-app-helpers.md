---
'@skysa/draw-web': patch
---

An Escape that only ends an IME composition no longer cancels the rename of a source or a layer, as it already did not for a folder or a drawing's title. Renaming a source from its tab gives the focus back to the tab, as renaming it from the list gives it back to the row.

A click elsewhere while a source is being renamed keeps the focus where the click took it; only Enter, Escape or a click on nothing gives it back to the source. Two drawings with the same name in an exported archive are numbered before the extension the kit's path rules find, so `notes.final draft` becomes `notes.final draft (2)`, not `notes (2).final draft`.

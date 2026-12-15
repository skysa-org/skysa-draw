---
'@skysa/draw-web': patch
---

The editor sends one save at a time, so a stroke that lands while a save waits on it is sent once, not again by a settle or a rename beside it; telling that a save went in no longer reads the whole drawing; an open drawing with nothing unsaved no longer keeps a tab closing for a newer build waiting; and a stroke still under way on a drawing reopened past is no longer asked about as the page goes.

---
'@skysa/draw-web': minor
---

A drawing no longer contacts another site when it is opened. A picture it links to on another site was loaded as the drawing opened, which told that site when it was opened and from which address. The browser now refuses all of them, however the drawing names them, and the links stay in the file as they were.

Where a drawing links such pictures, a notice over the canvas says so and has "Load linked pictures", which loads them for that drawing until another is opened or the page is reloaded. The drawing opens again for it, saved first, so its undo history starts over.

---
'@skysa/draw-web': patch
---

On Google Drive, undoing the delete of a folder puts that folder back with its drawings, even where Drive also holds a folder of the same name in another case, such as `Work` beside `work`. Before, the drawings went into the other folder and the deleted one was not made again.

---
'@skysa/draw-web': patch
---

A change from elsewhere put back while a stroke was still being encoded no longer reopens the drawing twice, losing its undo, when the stroke lands before the editor has heard of the row put back: the editor reads the row from the store as the stroke lands.

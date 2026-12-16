---
'@skysa/draw-web': patch
---

Search loads its module and builds its index without an effect, and lets go of an index once, even where React subscribes twice.

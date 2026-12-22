---
'@skysa/draw-web': patch
---

Auto-Select counts a layer's masks and clip paths, and its groups', so a press where a mask hides a layer picks the layer below, as in Photoshop. A blur or a shadow still does not spread where a layer is found.

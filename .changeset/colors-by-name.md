---
'@skysa/draw-web': patch
---

A color a drawing from elsewhere writes by name, as `hsl()` or as `currentColor` is now read as that color: the magic wand matches it on a vector layer, the paint bucket and a soft brush paint with it once the eyedropper took it, where they used black or faded to it before, and the color field shows its hex. A fill or a stroke that is wholly transparent counts as none: the wand goes by the stroke of a shape with such a fill, and the eyedropper reads it as None.

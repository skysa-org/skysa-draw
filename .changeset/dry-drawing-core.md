---
---

A refactor, with nothing observable moved: the editor's duplicated drawing internals (canvas encoding, the viewBox parse, box and point helpers, coordinate formatting, the whole-pixel clamp, matrix, number-pattern, DOM and pointer helpers, and the flood's walk) are each written once.

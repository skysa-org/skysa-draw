---
'@skysa/draw-web': patch
---

An Illustrator file whose pattern is one very long path, painted in many layers, opens in seconds rather than a minute: each layer's walk of the pattern counts the path's points, not only its two operators, so past the page's limit the pattern is left out of the layers still to come and said, as with any other large pattern. A path of a few hundred thousand points no longer stops the import with an error either.

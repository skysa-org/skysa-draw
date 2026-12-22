---
'@skysa/draw-web': patch
---

Rasterize layer and Merge down no longer lose a picture that a layer links to outside the drawing. The link used to go without a word, since a layer drawn as pixels cannot hold it; now they change nothing and say why, and Place picture… is the way to put the picture itself in first. Exporting as a picture says when linked pictures are left out.

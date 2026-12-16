---
'@skysa/draw-core': minor
'@skysa/draw-web': patch
---

A drawing with a photo in it no longer has the whole photo copied and decoded for its small picture in the library: each large picture is drawn there by a small copy of itself, made once, off the page where the browser can, and kept on the device, so scrolling back or reloading makes nothing again.

Core can now find the pictures a drawing holds in its own bytes, and give the drawing's text with some of them swapped for others, every other byte as it was (`embeddedPictures`, `withPictureHrefs`).

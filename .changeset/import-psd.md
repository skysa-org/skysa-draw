---
'@skysa/draw-web': minor
---

Import opens a Photoshop file, PSD or PSB, as a drawing of its canvas's size: each pixel layer a raster layer at its place, each group a group, keeping names, visibility, opacity, blend modes and locks.
Text layers come in as their pixels, and adjustment layers, layer styles, masks, clipping and blend modes the web has no name for are left out; the app says which once the drawing is made.
The file is read in a worker, so the page stays responsive while a large one is converted.
A file whose layers would take more than 512 MiB decoded, or with a layer or canvas past 8192 × 8192 pixels, is refused as too large before any of it is decoded.

---
'@skysa/draw-web': patch
---

When edits are kept in a source other than the one showing, as another tab disconnects or moves the one they were made in, the library now says which drawing and which source they are in, until it is dismissed; and on a device with nothing else to show, the disconnected source that holds them comes to show.
An edit made in the moment those edits are being kept is kept with them, rather than lost as the editor leaves.
A stroke finished as you delete the drawing yourself comes back with Undo.

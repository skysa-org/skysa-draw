# 0007. Folders

*2026-12-15. Cited in the code as §7, "Folders". A `§` here means a section of [`ARCHITECTURE.md`](../ARCHITECTURE.md).*

**A folder is a directory on the provider, made, renamed, moved and deleted here as skysa-notes does its notebooks, file by file through the op queue, and every choice about how the library is shown is this device's, per source, never synced.**
The app could make a folder and nothing else: no rename, no move, no delete, and a drawing stayed in the folder it was made in.
The owner asked to borrow skysa-notes' library (#61): how its notebooks are structured, and how they behave across devices.
What follows is carried over from skysa-notes at `2e8d6a3528b203d7825576c53fbf1d581af22325`, under the same licence and CLA, as record 0002 carried the first layers: its `store/folders.ts` moves and deletes, its records [0004](https://github.com/skysa-org/skysa-notes/blob/2e8d6a3528b203d7825576c53fbf1d581af22325/docs/decisions/0004-the-sidebar-opens-as-far-as-it-is-asked.md) (the sidebar opens as far as it is asked), [0005](https://github.com/skysa-org/skysa-notes/blob/2e8d6a3528b203d7825576c53fbf1d581af22325/docs/decisions/0005-pinned-to-the-top.md) (pinned to the top) and [0009](https://github.com/skysa-org/skysa-notes/blob/2e8d6a3528b203d7825576c53fbf1d581af22325/docs/decisions/0009-a-notebook-lists-what-is-inside-it.md) (a notebook lists what is inside it).

The owner's choices (2026-12-15): the word is "folders", not notebooks, which this app already used; drawings may sit at the top of a source, outside any folder; a list is newest created first; a delete is undone from a notice, with no trash in the app; pins, which folders are open and where the user was are kept per device and per source; and the layout on the provider does not change, so no drawing moves for this.

## Rename, move and delete

- **A folder's rename or move is a move of each file in it**, since the engine has no op that moves a directory: every drawing a `move`, every file beside them a `move-file`, a `mkdir` for each folder where it lands, outermost first, and an `rmdir` behind them for each directory left, outermost first (`moveFolder` in `store/folders.ts`).
  A rename is a move within the parent (`renameFolder`).
  The moved rows lose their `remoteId` until the moves land, so a full scan in between does not read the folder at the old path as moved back.
  A drawing keeps its text and its dirty flag: the move is metadata, and cannot conflict with an edit.
  A drawing that lands where one is already takes a free name beside it (`freePath`), a deleted one keeps the path it lands on, and a `mkdir` the remote never received is withdrawn rather than sent.
- **A move onto a folder that is there, however it is cased, is refused** (`FolderExistsError`), as is a move of a folder into itself: merging two folders is not what a rename means, and it cannot be undone.
- **A folder's delete tombstones every drawing in it**, each owed its `delete` as `deleteDrawing` owes one, and removes every folder in it, an `rmdir` queued behind the deletes, which the engine refuses while the directory still holds a file another device put there.
  Unlike skysa-notes, a file in it that is not a drawing is kept, and so is every folder that holds one: the app does not show such a file, so it is not the app's to delete, and a drawing's delete can be undone where a file's could not.
- **A drawing moves between folders** by `moveDrawing` in `store/drawings.ts`, under the filename it has or a free one beside it, into the folder as the source spells it; a `move` is queued where the provider has the file, and a drawing it never had goes wherever its write finds it.
- Each of these is one transaction over the rows and the queue, as every writer in `store/` is (§7, "What the app does to drawings"), so a change made offline waits in the queue and a change from elsewhere meets it under the rules the sync store already has for a remote folder's move or delete.

## Undo, and no trash

- **A delete is offered back by a notice for ten seconds** (`DeletedNotice`, `UNDO_WINDOW_MS`), as skysa-notes offers a note's: a status that takes no focus, held while a mouse rests on it or the focus is in it, a second delete taking it over and the first staying deleted.
  The owner chose this over a trash in the app: a drawing deleted is gone from every device once its delete is sent, and the notice is the way back.
- **The notice holds what was deleted, as it was** (`useUndoDelete` in `routes/-home/`): the drawing's row as the store had it when the editor deleted it, or what a folder's delete answers (`DeletedFolder`).
  Edits the editor had not saved yet go with the delete and are not offered back, since the delete does not wait for a stroke still being encoded.
- **The undo is one transaction** (`store/undelete.ts`).
  A tombstone still there is restored, its `delete` withdrawn and a `write` owed, and whatever took its name meanwhile moves to a free one beside it.
  One already gone, its delete sent, is made again from the notice's copy: the same id, cut loose from the remote file, dirty, a `write` queued, at its path or a free one beside it, in the source it was deleted from.
  Where a pull put other text into the tombstone meanwhile and the drawing held an edit never sent, the edit is kept beside it as a conflict copy.
  A folder's undo puts its folder rows back, each owed a `mkdir`, which withdraws an `rmdir` not yet sent, and brings each of its drawings back the same way, into a folder made again meanwhile at the path however it is cased.
- **Never into another source.**
  Undo brings a drawing back to the source it was deleted from, and opens it there only if that source is the one showing.
  Where that source has gone from the device meanwhile, the undo is refused and the notice stays, saying so, until it is dismissed; skysa-notes would make the source again detached to hold it, which this app does not yet (§10).

## What a list shows

- **A folder lists its own drawings, then those of every folder inside it, at any depth** (`groupedUnder` in `store/tree.ts`), each folder's together under its path from the open one (`Projects/Q3` under `Work`), in the sidebar's order, as skysa-notes' record 0009 has a notebook's list.
- **"All drawings" is every drawing in the source**: the ones in no folder first, under no heading, then each folder's under its path.
  Before, it listed only the drawings at the top of the source, and a drawing in a folder was found only by opening the folder.
- **Newest made first** within each group (`newestFirst` in `store/drawings.ts`), the owner's choice, where it was newest changed.
  An SVG says nothing of when it was made, so `createdAt` is when this device made the drawing or first saw it, which a rename, a move or a save leaves alone; a library pulled in one go is all of one time, and those are by path, which every device agrees on.
- **A drawing chosen from a group inside opens where the list is**, the open folder staying the open folder, where skysa-notes opens the notebook the note is in: the editor fills the window anyway, and the list is where the user was browsing when they come back.
- The tree and the drawings are separate live queries, so a drawing in a folder the tree does not have yet goes in a group after the rest, by path, rather than nowhere.
- A folder that has not changed is the tree node it was (`keptTree`), so a row is drawn again only when what it shows changes.

## The tree

- **The folders are a tree down the side** (`FolderTree` in `components/sidebar/`), as skysa-notes' notebooks are: a folder with folders in it shows them only while it is open, by the chevron before its name, a button of its own, or by Right and Left on its row, Right going into it once it is open and Left going out to the folder it is in, as a tree view's keys do; Up and Down walk the rows.
  The folders the open folder is in open with it, once, so one shut afterwards stays shut (skysa-notes' record 0004).
- **Each row counts every drawing under it**, at any depth, which a screen reader hears after its name.
- **Each row has a `⋯` menu**: New folder, inside it; Rename, in place of the row; Move…, a dialog; and Delete, a question in place of the row that says how many drawings go with it, after which the notice offers it all back.
  A rename onto a folder that is there is refused in the field, saying so.
- **Moving is a command and a drag** (WCAG 2.5.7): Move… lists every folder a folder can go to, and the top level, and the editor's More has Move to folder… for the open drawing; a folder's row dragged onto another's moves it there, and a drawing's row from the list onto a folder's, or onto All drawings for the top level.
  A drop of a folder into itself is refused, saying so.
- **The open folder follows its folder**: renamed or moved, the folder open in the list, or one inside it, stays open where it went; deleted, its parent opens.
- **Every row is 44 px tall** (record 0004), a folder's chevron and its menu 44 px square beside it, and each level inside indented by a step.

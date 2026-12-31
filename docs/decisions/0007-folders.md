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
  **The ops follow the provider's rule for case** (`store/caseRule.ts`): no `rmdir` is queued for a directory a folder lands on, and a `mkdir` withdraws a queued `rmdir` of its path or of a folder above it, where the provider would take the two for one directory.
  On Dropbox and OneDrive, which do not tell `Work` from `work`, a rename that changes only case never removes the folder: the directory is the folder itself, its drawings are moved to the new spelling, and the directory keeps the spelling it had there.
  A `Work` deleted and made again as `work` before the push is the same directory there, and its `rmdir` is withdrawn.
  On Google Drive, which tells them apart, `work` is a directory of its own: the drawings go into it and `Work` is removed behind them, or the next pull would bring it back; and a `Work` deleted stays deleted when `work` is made.
  A source with no provider, the local pile among them, folds, as does WebDAV, whose servers differ: the local pile can be moved into a source of any kind, and folding where the provider would not leaves at worst an empty folder that a pull brings back, never a folder removed under the one the user just made.
  **The library folds on every provider**: two folders that differ only in case are refused beside each other on Drive too, so that a library moves between sources whole, and Drive's two would be one on Dropbox.
  Where a pull brings both from elsewhere, each is its own, and a drawing undone or moved by path goes into the one spelled as it asked before one spelled another way.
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
  It sits in the shell's one stack of toasts (`ToastStack`), and goes sooner at its ✕ or at a press away from it that is not in a dialog, as skysa-notes' `DeletedNotice` in its `HomeToasts` does (2026-12-31).
  An undo that failed turns it into an alert with no clock and no press away, kept until it is dismissed, since it is then the only copy of what was deleted.
  The owner chose this over a trash in the app: a drawing deleted is gone from every device once its delete is sent, and the notice is the way back.
- **The notice holds what was deleted, as it was** (`useUndoDelete` in `routes/-home/`): the drawing as the editor last showed it, or what a folder's delete answers (`DeletedFolder`).
  The editor's delete goes at once, and its edits not saved yet go with it, a stroke still being encoded among them: once that lands they are kept in the tombstone (`keepInDeleted`), still deleted and owing the remote nothing more, as skysa-notes' `deleteForUndo` does, and the notice comes then, holding them.
  The notice waits for a stroke no longer than a closing editor does (`FLUSH_WAIT_MS`).
  It is told when the delete was made, and a notice that comes after the notice of a delete made since does not take that one over.
  A tombstone a pull changed meanwhile is not written over: the notice holds the edits, and the undo keeps them beside it.
  With no edits, the notice holds the drawing as it was, clean where it was: one the remote has as it is holds nothing an undo should keep beside a pull's text.
- **The undo is one transaction** (`store/undelete.ts`).
  A tombstone still there is restored, its `delete` withdrawn and a `write` owed, and whatever took its name meanwhile moves to a free one beside it.
  Each takes a name of its own: on Drive, `plan.svg` and `Plan.svg` in the way are two drawings, and the second is given a free name that the first has not just taken.
  One already gone, its delete sent, is made again from the notice's copy: the same id, cut loose from the remote file, dirty, a `write` queued, at its path or a free one beside it, in the source it was deleted from.
  Where a pull put other text into the tombstone meanwhile and the drawing held an edit never sent, the edit is kept beside it as a conflict copy, in the same transaction and only by the undo that brought the drawing back, so a second press makes no second copy and a copy that cannot be made leaves the drawing deleted, to be tried again.
- **Undo is pressed once**: the notice goes at the press and comes back, saying so, only if the undo failed.
  A folder's undo puts its folder rows back, each owed a `mkdir`, which withdraws an `rmdir` not yet sent, and brings each of its drawings back the same way, into a folder made again meanwhile at the path compared as the provider compares (`store/caseRule.ts`): however it is cased on Dropbox and OneDrive, and only as it is spelled on Drive.
  On Drive a folder beside it in another case is a directory of its own, whether made elsewhere or by this app, or renamed by another device, after the delete was sent, so the undo puts the deleted folder back beside it rather than its drawings into it; the library refuses to make such a pair, but an undo puts back what was there.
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
- **Each drawing's row shows its picture** at its start, from its stored text through an `<img>` of a `blob:` URL (record 0010, "Thumbnails").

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
- **Where the tree is drawn is the frame's** (record 0009): the first column of the library on an expanded window, under the account panel of the source showing, and elsewhere, and in the editor's drawer, the panel the path bar's folder step opens, put away once a folder is opened.

## Kept on this device

- **Which folders are open, the pins, and the folder open last are this device's, per source**, rows of `prefs`, never synced, as skysa-notes keeps them (its `notebookPaths.ts`, `openNotebooks.ts`, `pins.ts`, `lastOpen.ts`, `sourcePrefs.ts`): two devices reading one library are two people's places, or one person's in two, and a path or an id in one source names nothing in another.
- **Open rather than shut is what is kept** (`store/openFolders.ts`), so a folder nobody opened is shut wherever it came from; the folders the open one is in are opened with it, once for each opening, and kept so (skysa-notes' record 0004).
- **A folder is pinned to the top or the bottom of the folders beside it**, from its menu, one end at a time, and its row is marked at its start edge and says so after its count; **a drawing is pinned to the top of its group**, from the editor's More (skysa-notes' record 0005).
  A pin to the bottom is skysa-notes' too, for a folder of old work kept out of the way.
- **Kept by path, and so moved with the folder**: a rename, a move and a pull that moves it carry its pins and whether it is open, and every folder's inside it, in the transaction that moves it; a delete lets go of them, but not of a folder the delete kept for a file in it.
  A drawing's pin is kept by its id, which nothing changes, and is let go of the next time a pin changes once its row is gone, so a drawing deleted and brought back keeps it.
  An undo of a folder's delete does not give back its pins or whether it was open.
- **The folder open last is opened where nothing more specific asks**: the app opened at an address that names no folder or drawing, or another source shown (`useOpenPlace` in `routes/-home/`); All drawings where the folder is gone.
  An address that names a place wins, so a link opens what it says.
  skysa-notes also remembers the note open last in each notebook and opens it; a drawing here opens only when it is chosen, so only the folder is kept.
- **They go where the source's drawings go** (`store/sourcePrefs.ts`): held under the account (`heldFor`) when its source leaves the device, and given back when the account is connected again under any id, at the bind or once the account is named; carried with the device's own drawings into the first source they go into, once its import is done; merged where they meet what is there, the newer's last in a list and its end for a folder pinned at both.
  A source whose account was never named has nothing to come back to, and its prefs are forgotten with it.
- **The drawings opened lately are not among them** (record 0008): one list for every source, which search lists before anything is typed, carried drawing by drawing where `moveRowsTo` moves the rows and leaving with a source let go of, as skysa-notes' recent notes leave with theirs rather than wait for the account.

# 0010. The address and thumbnails

*2026-12-16. Cited in the code as §7, "Where the user is, in the URL", and by its number. A `§` here means a section of [`ARCHITECTURE.md`](../ARCHITECTURE.md).*

**Where the user is, the source, the folder and the drawing, is in the URL's hash, so no folder's name reaches the server; what is open over it, the editor's library drawer and the path bar's panels, is in the history entry, so Back puts it away; and each drawing in the list shows a picture of itself, its stored text through an `<img>` of a `blob:` URL.**
The open folder and drawing were the query, `/?f=<folder path>&d=<drawing id>`, so every load sent the folder's name to the server and its logs, and the return path of a connect carried it in `rt=`.
The path bar's panels were the library's own state, so Back on a phone left the page rather than putting one away (record 0009, "Rejected"), and the list was names and times with no picture.
The owner asked for all three as phase 4 of #61, decided 2026-12-15: the location in the hash, Back stepping through panels, and thumbnails in the list.

What came across, from skysa-notes at `2e8d6a3528b203d7825576c53fbf1d581af22325`, both AGPL-3.0-only under the same CLA, as record 0002 carried the first layers, and what changed on the way:

| skysa-notes | here | changed |
|---|---|---|
| `apps/web/src/routes/place.ts` | `apps/web/src/routes/-home/place.ts` | the source's id at the head of the hash, the folder's path and the drawing's id each name escaped as it is, where notes spells each as a slug and holds the place by id in the history entry; `fragmentOf` as it is; and the link from before the hash read once into it, where notes drops it |
| `apps/web/src/routes/-home/useOpenPlace.ts`, `useStanding` | `apps/web/src/routes/-home/useAddress.ts` | which of the two moved, the address or the source showing, told by what the last run saw, where notes tells four standings by the entry's index; the step written through the history itself |
| `apps/web/src/routes/panel.ts`, `holdPanel` | `apps/web/src/routes/-home/panel.ts` | two layers, the drawer and the panel in it, with the steps that opened them listed in the entry, where notes has one dropdown and an `opened` flag; no press-away or slide, which the path bar has of its own |
| `apps/web/src/lib/objectUrls.ts` | `apps/web/src/components/list/thumbnailUrls.ts` | keyed by the drawing's `contentHash`, a grace of 30 s, and no `reuse` |

## The place in the hash

- **The hash is the source's id, the folder's path between slashes, and the drawing's id last** (`placeHash`, `readPlaceHash`): `#c1/Work/Projects/` is the folder `Work/Projects` of the source `c1`, `#c1/Work/Projects/<id>` the drawing `<id>` open over it, `#c1/` All drawings and `#c1/<id>` a drawing open over it.
  A drawing's id is the last name, after the folder's closing slash, so no folder name is read as an id, nor an id as a folder.
  The folder is the one the list shows, which need not be the drawing's own (record 0007, "A drawing chosen from a group inside opens where the list is").
- **Names as they are, each escaped** with `encodeURIComponent`, so a `/`, a `#`, a `%` or a space in a name stays in it; a name of letters and digits needs no escape.
  Not skysa-notes' slugs: notes holds the place by id in the history entry and reads a slug back by searching the names, since its notes are named by their files; a folder here has only its path, which the hash can say exactly, and a drawing has an id already.
  The hash is read from the href as written (`fragmentOf`), since TanStack Router decodes its own `hash`.
- **A hash, not a path or the query.**
  A fragment never reaches the server, so the names stay off the wire, out of request logs and out of a connect's `rt=`; the server and the service worker still see only `/`, so §8's one-route allowlist and the messages other pages leave in the query (`?connect=`, `?code=`, `?enter=code`) are untouched.
  The router's search is kept for those messages, typed by its schema as before; the place is read from the hash beside it, and every navigation that takes a message out of the query keeps the hash and the entry's state (`hash: true`, `state: true`).
  A hash history (`createHashHistory`) would have put the whole route in the hash, and lost the query the server's redirect writes.
- **The source is in it**, so Back or Forward to a place in another source shows that source again, the one way a source comes to show (`showConnection`), and a link names which source it is a place in (`useAddress`).
  When the source showing changes under the address — its tab, the sources' panel, another window — the new source is a step pushed, `#<source>` alone, and the folder open last there opens in its place (`useOpenPlace`); Back comes to the place left in the other.
  When the address changes under the source showing — Back, Forward, a link, the app opened — and names another, that source is shown; one this device does not have is not shown, and the address is put right to the source showing.
  A source the hook asked to show that lands after the address has moved on, as Back then Forward before it lands, is told from a switch from outside (`asking`): the address's own source is shown again, and nothing is pushed over the Forward history.
  An address that names no source, `#/Work/`, is the source showing's, and it is written in, in place.
  Until the address is the source showing's, its folder and its drawing are another source's: the library shows the top of the source showing meanwhile, and no editor opens, so no drawing is looked for in the wrong source.
- **`#c1` and `#c1/` are two places**, the source with the folder open last to come and its top, and the router's `navigate` takes two addresses that differ only by a closing slash for one, so a step is written through the history itself (`router.history.push` and `replace`), which the router follows as it follows Back.
- **A step is pushed, a correction replaces**, as in skysa-notes: a folder, a drawing, a search answer or a source chosen is pushed; the folder open last put back, a source written in, an undo, the drawing that took a deleted one's place, and a message taken out of the query replace.
- **A link from before the hash** (`?f=<folder>&d=<id>`) is read once, before the router reads the address (`upgradeLegacyAddress` in `main.tsx`): the two keys are taken out of the query, which the router wrote, quoting a name that reads as a number, and the place is written into the hash with no source, so the source showing has it, with `history.replaceState`, every other key of the query kept.
  The address it gives has neither key, so it is done once, and a hash already there wins.
  skysa-notes drops such a link's place rather than translate it; a bookmark to a drawing here is worth keeping.
- **Left as it was: a folder chosen in the editor's drawer opens it, leaving the drawing**, as before; the owner is deciding whether it should (#61).
- **The way back from connecting storage** returns to the path and the query (`returnPath`), as before, which never carried the hash: the place remembered on the device opens there, as it does for a source new to it.

## What is open over the place, in the history

- **The editor's library drawer and the path bar's panel, the sources or the folders, are held by the history entry** (`history.state.drawer`, `pane`, and `opened`, the layers whose opening pushed an entry, in order), by `useLayers` in `routes/-home/panel.ts`, as skysa-notes' `usePanel` holds a compact window's dropdowns.
- **Opened over nothing, each is a step pushed**, so Back puts it away: the panel first, then the drawer it is in.
- **Put away any other way — its step pressed again, Escape, the drawer's close button — it is Back**, as far as the steps that opened it, so a panel opened and put away leaves no step behind; one that came in place, not pushed, is taken out of the entry in place.
  The panel swapped for the other takes its place.
  A put-away asked while another is landing waits for it, so two never go Back past the place.
- **A step to another place from inside one** — a folder or a drawing chosen in it, a source shown, a search answer — first goes Back past every step they made (`unwind`) and then is pushed, so the entry Back comes to is the place left, with nothing open over it.
- **A correction keeps what is open over the entry**; a step opens nothing.
- **The address asking for the code field** (`?enter=code`) opens the sources' panel in the entry that asked, not as a step over it, in an effect rather than in render, since it writes to the history.
  As a step, the entry before it was the address still asking, since the ask is taken out of the entry in front only: putting the panel away went Back to it, which asked again, and the panel could never be put away.
- **The editor takes the drawer from the route** (`drawer` on `Editor`), and keeps its own state where it is not given, as a test renders it outside the router.
- **A reload keeps them**, since `history.state` survives one, as skysa-notes' does.

## Thumbnails

- **Each drawing's row shows its picture**, 40 px square at the row's start, beside its name and when it changed, the row still at least a target tall (record 0004), the picture fitted at its own aspect over the transparency grid (`components/list/Thumbnail.tsx`).
- **From the stored text, through an `<img>` of a `blob:` URL**, the way the drawing view shows a file the editor cannot open: the browser draws an SVG in an `<img>` with no script of the file's running, no reach into the page and nothing fetched from elsewhere, so a file from another tool is never put into the DOM, sanitized or not (§9).
  `img-src` already allowed `blob:` (`public/_headers`), for the drawing view and the layers panel's previews, so the policy is unchanged.
- **Read, never written**: the row's text is only read, never parsed into a document or serialized, so a drawing shown is never made dirty, and nothing is queued; a test holds the row and the queue to what they were.
- **Lazily, only for rows near the screen**: an `IntersectionObserver` per row, a screen's worth ahead, after which the row keeps its picture, so a scroll back makes nothing; where a browser has none, at once.
- **Kept by the text's hash** (`contentHash`), one URL however many rows show it (`thumbnailUrls`): a drawing changed has a new picture and lets its old one go, and a URL nothing holds is revoked after 30 s, so a folder opened again, or the list drawn again in the editor's drawer, finds its pictures made.
  The URLs are in memory, not in IndexedDB: a URL lives only as long as the page.
- **A file that is no SVG document** (`isDrawingText`), **or one the browser cannot draw**, is a plain box of the same size, so the row lines up with the rest and says nothing it does not know.
- **Decorative to a screen reader** (`aria-hidden`, `alt=""`): the row is named by the drawing's title, as before.
- **A large picture in the file's own bytes is drawn by a small stand-in** (`components/list/thumbnailTexts.ts`), amended 2026-12-16.
  The picture was the whole file as the browser draws it, so a drawing with a raster layer of megabytes had its text copied into a blob and every pixel decoded for a 40 px picture (§10, until then).
  Now each `<image>`'s `href` or `xlink:href` that is a base64 `data:` URL of 64 K characters or more, of anything but SVG, is swapped in a copy of the text for a PNG 128 px on its longer side, about three device pixels to one of the 40 px box, and the blob is made from that copy.
  The pictures are found by a scanner in core (`embeddedPictures` in `packages/core/src/drawing/embedded.ts`), the one `searchableText` reads with (`scan.ts`), never `DOMParser`, and swapped by `withPictureHrefs`, which changes only those values and gives the very text back where nothing is swapped.
  A value that reads two ways is left as it is: one not in quotes, or whose quote never closes, or with a reference XML does not know, or a `<`; so is an `<image>` without a `width` and a `height` of its own, whose box would shrink with its picture.
  In SVG 2 `width` and `height` are properties too, which CSS may set over the attributes, `auto` among the values; the simplest rule that is safe is taken: an `<image>` whose own `style` names a width, a height or a size, or reads two ways, is left as it is, and a file with any stylesheet, a `<style>` element anywhere or an `xml-stylesheet` instruction, has none of its pictures swapped, since only a CSS engine could tell which `<image>` a selector reaches.
  A `style` on another element is let be: neither property is inherited, but by an `inherit` the `<image>`'s own `style` would have to say.
  The stand-ins are made as the layers panel's are (`browserShrink`), in the pictures worker where it can, two at a time however many rows come into view, in the order they came; a picture the browser cannot shrink stands for itself, as in the panel.
  A drawing with no such picture, most of them, is drawn from its own text as before, with nothing made and nothing kept.
- **What is made is kept by the hash of the text it was made from**, on the page and in a table of its own, `thumbnails` (Dexie version 2, which adds it and an index, and changes no row), so neither a scroll nor a reload makes it again; the table lets the oldest go past 300.
  Only a text of 256 K characters or less is kept (`THUMBNAIL_TEXT_MOST`), some ten times what a drawing of stand-ins needs: a drawing whose text is longer than that without its pictures is drawn from its own text at once, with nothing made, and one whose stand-ins leave it longer is drawn from its own text too.
  So is one with a picture that would not shrink: a text with one megabyte picture left in it is no smaller to keep.
  For both the page keeps a mark, never a copy of the text, and the database nothing, so a worker that failed once is tried again after a reload, and no text of megabytes is held twice.
  It is derived data: never a drawing's row, never synced, never queued, and made again whenever it is not there; a test holds the row and the queue to what they were.
  It does not outlive its source: what it holds is a drawing's text less its large pictures.
  The table is no source's, since a picture is its text's whichever source holds it, and a table keyed by source would join every transaction that moves one (`store/scopes.ts`).
  Instead, every path that removes a source's rows — `detachConnection`, `releaseConnection`, `moveUnsyncedTo` and `abandonImport` — sweeps it once its own transaction has committed, in a transaction of its own, so a sweep that failed never undoes a disconnect (`sweepThumbnails` in `store/thumbnails.ts`).
  The sweep deletes every stored text whose hash no drawing left on the device has, in any source, found by an index on the drawings' `contentHash` that version 2 adds, and the page's memory forgets the same; a text is stored only in a transaction that finds a drawing with its hash, so a stand-in that finishes while a sweep runs, whichever commits first, stores nothing of a drawing that has gone, and a test races the two.
  A test holds a disconnected source's texts to gone and another source's to kept.

## Rejected

- **Skysa-notes' slugs and a place held by id in the history entry**: a folder here is only its path, and a drawing is named by its id already, so the hash can say exactly what is open without a second record of it.
- **A hash history for the whole router**: the server's way back from a connect writes the query, which a hash history does not read.
- **The source left out of the hash**, as the query left it out: Back to a place in another source would open it in the source showing, where its folder and drawing name nothing or something else.
- **Thumbnails stored in IndexedDB**, as the drawing's text: they would be that text again; the page keeps the URLs, and the browser its decoded pictures.
  What is stored is only the smaller text made for a drawing with a large picture, which is not the drawing's text, and costs a shrink to make again.
- **The stand-ins at the layers panel's 256 px**: four times the pixels a 40 px box needs at three device pixels to one, and the blob grows with them.
- **Shrinking in the database's row, or in the file**: the text is the source of truth and a drawing is never made dirty by being shown, so the stand-ins live beside it, never in it.
- **Widening the CSP**: nothing was needed; `blob:` was already in `img-src`.

# 0012. Linked content

*2026-12-22. Cited in the code by its number. A `§` here means a section of [`ARCHITECTURE.md`](../ARCHITECTURE.md).*

**A drawing contacts no other host when it is opened: the browser refuses every picture it links, the links stay in the file as they are, and the user can load them for the open drawing.**
An SVG can name a picture on any host, and the page used to load it as the drawing opened, which told whoever wrote the file when it was opened and from which IP address.
The owner decided that this is blocked by default, with "Load linked pictures" as the way to have them.

## How it is blocked

- **By a policy the browser enforces.**
  `linkedPictures.start()` (`apps/web/src/drawing/linkedPictures.ts`) puts `<meta http-equiv="Content-Security-Policy" content="img-src 'self' data: blob:">` in the page's head, as the app starts and before anything is shown; a session does it again before it puts a drawing in the page, which changes nothing where it is there.
  A second policy only tightens the header's, so `img-src https:` in `public/_headers` is what a drawing may load once asked, and `default-src`, `style-src`, `font-src` and `connect-src` refuse a linked stylesheet, font or anything else always.
- **It covers every way a drawing names a picture**, since it is the request that is refused: `<image>`, `<feImage>`, `mask`, `clip-path`, `fill`, `stroke`, `marker-*`, `cursor`, and in CSS `background`, `border-image`, `list-style`, `content`, `image-set()`, `shape-outside`, a custom property and a keyframe, whatever escapes they are written with, and one that a later edit, undo, paste or sync puts there.
  The block reads no CSS to find them.
- **The file is not touched.**
  The DOM keeps the links, so what is serialized does, and a drawing opened is not dirty.
- **The browser says when it refused one**, with a `securitypolicyviolation` event for `img-src`, and that is what shows the notice; so a drawing that links nothing has none, and one whose link is only reached later has it then.
  Only a refusal that loading would undo counts, of an `https:` URL or of one on this origin, which may lead elsewhere, and only while the block is on; a link the header refuses anyway, such as `cid:` or `file:`, is never loaded, and nothing is said of it.
  Put away, the notice stays away until a drawing is opened, though an edit of the layer has its link refused again.
- **What is drawn through an `<img>` of a `blob:` URL loads nothing**, blocked or not, as browsers draw an SVG picture: the library's thumbnails, the layers panel's previews, the view of a file that cannot be edited, an export, a merge and a rasterize.

## How it is loaded

- **A policy cannot be lifted from a page, so the page is loaded again.**
  The button has the editor write what it holds (`settleEditors`), and does nothing but say so where a write failed; then it leaves the drawing's name in `sessionStorage` and reloads.
  The new page takes the name out as it starts, and does not add the policy.
  It does not reload where the drawing was left while the editor wrote, and the name is taken out again where the page is still there after 10 s, as it is when the user keeps it from leaving.
  A reload that takes longer than that loses the request with it, so the page comes back with the pictures blocked and the notice offers them again.
- **For that one drawing.**
  The policy goes in before any other drawing is put in the page, and a page loaded in any other way has it from the start.
- **The cost is the undo history**, which is in memory; the notice says so where there is one.

## Where a layer becomes pixels

- **Rasterize, and a merge that involves pixels, are refused where they would lose a link**, blocked or loaded, since the render draws nothing linked and what is put in the layer's place would hold neither the picture nor its link.
  Both get their pixels from `renderLayers` (`document/layerPixels.ts`), which asks `linksOutside` (`document/outsideLinks.ts`) first; whatever else is ever to replace layers with pixels goes through it too.
  Before, the link went without a word, and with the picture blocked the user could not see that there had been one.
- **It counts any link out of the drawing**, in the layers, in what they refer to however far, and in a stylesheet: an `href` or a `url()` that is not a `data:` URL or a `#fragment`, a file beside the drawing among them.
  A stylesheet's own `url()` counts whichever elements it reaches, so a layer it does not style is refused too: that loses none of the drawing, but the layer cannot be drawn as pixels until the rule is out of the file, which the editor has no way to do.
  An `@import` and an `@font-face` in the drawing's own stylesheets do not count, since they stay in it and are never loaded, nor where an `<a>` leads.
  Of an element's attributes it reads `href`, `style` and the presentation attributes that take a `url()`, and not the root's own, which stay in the file.
  This is the one place that reads CSS for links, and only to refuse; the block does not rest on it.
- **It is a tokenizer of our own**, one pass forward over strings, comments, escapes, `url()` and at-rules (`document/cssLinks.ts`), and a list of the elements reached, each read once, so a stylesheet of tens of megabytes or one never closed takes time in its length and no stack; where it fails all the same, the answer is that something would be lost.
  Not patterns, which ran out of stack over an embedded font and took seconds over a rule never closed.
  Not the browser's own `CSSStyleSheet`, which fetches nothing but crashes Chromium's tab over 5,000 blocks open one in another, leaves the links in a custom property as they are written, and drops what it does not know.
- The notice says to use Place picture… in the link's place, which puts the picture's own bytes in the drawing.
- Image size with Resample is refused for a linked picture as it was, since its pixels cannot be read.

## A link to follow

An `<a href>` in a drawing asks for nothing by itself, but following it would take the app's page to another site, or open one, from inside a drawing.
The shadow root the drawing is in refuses what a click does by itself, a key's and a middle button's among them, and its host has `tabindex="-1"`, which keeps Tab out of everything in it (`viewport/shadow.ts`).
The link stays in the DOM and in the file as it is; the editor has no way to follow it.

## Rejected

- **Stand-ins in the DOM, the links kept aside and put back as the text is written.**
  It needs the app to find every link itself, CSS and its escapes included, and a form it missed is a request; and every path out of the DOM, a save, a copy, an undo, a merge, must put them back, and one that did not would lose the user's link.
- **`https:` out of the header's `img-src` for good.**
  The pictures could then come only through a `fetch`, which needs `connect-src` opened to every host and works only for a host that allows it by CORS, or through the Worker, which must never see what a drawing holds.
- **The header strict, and a second page with a laxer one for a drawing whose pictures are loaded.**
  It needs a second address, a second entry in the service worker and a header rule every self-hoster must carry, and it reloads the page as this does; the drawing is put in the page only by the app's own script, which puts the policy in first.
- **The drawing in a frame with a policy of its own**, laxer or stricter, without a reload.
  The editor, its tools and its measurements work on the root in the page's own document, and moving it to another one is a change to all of them.
- **Asking the user before every open.**
  Most drawings link nothing.

## What it does not do

- A raster tool cannot paint on a linked picture, blocked or loaded, since a canvas that another host's picture was drawn on cannot be read back; it says so and writes nothing, as before.
- An export as a picture leaves a linked picture out, blocked or loaded, and its dialog says so; an SVG export keeps the link.
- Once loaded, a change to the same drawing that sync brings is loaded with it.
- It was tested in Chromium and in WebKitGTK 2.52, Safari's engine; Safari itself and Firefox were not run.
  Both are expected to enforce a policy a script adds to the head, as HTML and CSP ask and as their sources read: <https://html.spec.whatwg.org/multipage/semantics.html#attr-meta-http-equiv-content-security-policy>, <https://w3c.github.io/webappsec-csp/#meta-element>.

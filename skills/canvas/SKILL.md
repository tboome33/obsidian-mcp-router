---
name: canvas
description: Create or modify Obsidian canvas (.canvas) files — visual layout layer where wiki pages, images, PDFs, and free-form text cards are arranged spatially. Supports adding nodes, defining zones (labeled regions), and laying out content with auto-positioning. Use when the user says "create a canvas", "add to canvas", "/canvas", "visualize this on a canvas", "make a canvas of <topic>", "add image to canvas", "add note to canvas", or any phrasing about visual/spatial organization of vault content.
---

# canvas

Obsidian's `.canvas` files are JSON. This skill writes them programmatically with sensible auto-layout so you don't have to hand-position nodes.

## .canvas format primer

A canvas file is a JSON object:

```json
{
  "nodes": [
    {
      "id": "<unique-id>",
      "type": "file|text|link|group",
      "x": <int>, "y": <int>,
      "width": <int>, "height": <int>,
      "color": "1-6 or #hex"   // optional
      // type-specific fields below
    }
  ],
  "edges": [
    {
      "id": "<unique-id>",
      "fromNode": "<node-id>",
      "fromSide": "top|right|bottom|left",
      "toNode": "<node-id>",
      "toSide": "top|right|bottom|left",
      "label": "<optional>"
    }
  ]
}
```

Type-specific fields:
- `type: "file"` → adds `"file": "<vault-relative-path>"` (any file: .md, .png, .pdf, etc.)
- `type: "text"` → adds `"text": "<markdown content>"`
- `type: "link"` → adds `"url": "<https://...>"`
- `type: "group"` → adds `"label": "<zone label>"`, `"background": "<optional>"`

## Operations

### `canvas-new <name>`
Create a new canvas at `wiki/canvases/<slug>.canvas` (extension is `.canvas` only — Obsidian renders these with a canvas icon in the file tree). Empty `nodes` and `edges` arrays.

### `canvas-add-text <canvas> <text>`
Append a text node. Auto-position: rightmost node's `x + width + 50`, same `y`. Default size 300×120.

### `canvas-add-file <canvas> <path>`
Append a file node. Auto-detect size based on file type:
- Markdown: 400×300
- Image (.png/.jpg/.webp): 400×400
- PDF: 600×800
- Other: 400×300

### `canvas-add-link <canvas> <url>`
Append an external link card. Default size 400×120.

### `canvas-zone <canvas> <label>`
Add a `group` node. Default size 800×600. Position: below or right of the rightmost group, with a 50px gap.

### `canvas-add-to-zone <canvas> <zone-label> <node>`
Place the new node WITHIN the bounding box of the named zone. Useful for organized layouts ("add this image to the 'References' zone").

### `canvas-list <canvas>`
Read the canvas file, list all nodes with their type/label/file/text-preview. Read-only.

### `canvas-capture-recent-images <canvas> [folder]`
Add the most recently modified image files from a vault folder (default: `_attachments/`) as file nodes to the named canvas. Useful for capturing a batch of generated images into a visual board. Optional `count` parameter — defaults to the 8 most recent.

## Pre-conditions

1. Target vault is online.
2. For mutating ops: target canvas file path is determined (or being created).

## Steps

### 1. Resolve the canvas path

If the user gave a name without folder, default to `wiki/canvases/<slug>.canvas` (note: extension is `.canvas`, not `.md`). Slugify the name.

### 2. Read the existing canvas (or initialize)

```
mcp__obsidian-router__get_file({ vault, path: "<canvas-path>" })
```

What the read means depends on **which operation you are running**, so decide that first:

- **`canvas-new`** — the canvas must not exist yet.
  - 404 → initialize with `{ "nodes": [], "edges": [] }` and go on. Step 5 writes it with `ifNew: true`.
  - **Found → stop here.** The name is taken. Tell the user and ask for another name, or whether to
    add to the existing canvas instead. Do not go on to step 5: you hold an empty canvas, and the
    read just handed you a valid hash for the file you would be erasing.
- **`canvas-list`** — reads and reports, nothing else.
  - Found → list the nodes and **stop**. No step below applies.
  - 404 → say the canvas does not exist and **stop**. Do not create it.
- **`canvas-add-to-zone`** — needs a zone that is already on the canvas.
  - 404, or found without a group node carrying that label → **stop** and say which is missing. Do
    not create the canvas or the zone on your own.
  - Found with the zone → as the adds below.
- **The adds, the zone, the image capture** — work on what is there.
  - Found → keep the `contentSha256` the read returned (step 5 needs it), then parse the JSON. If
    parsing fails, bail — don't trash a malformed canvas.
  - 404 → the canvas does not exist yet: initialize with `{ "nodes": [], "edges": [] }`, remember
    that it **did not exist**, and go on. Step 5 creates it with `ifNew: true`.

**Check `contentAlteredForDisplay` before anything else, on every read that found the canvas.** The
router escapes some sequences in what it shows you (`<system>` in a card or a zone label comes back
as `&lt;system>`, a control character is dropped), while `contentSha256` stays the hash of the text
before that escaping. Rebuilding the canvas from altered text and writing it back would change the
user's content — with a valid hash, and without any way for you to see it in the text.

- `contentAlteredForDisplay: false` → what you read is the text the router decoded. Go on.
- `true` → do not write. Tell the user this canvas holds text the router cannot hand back
  unchanged, and that the node has to be added in Obsidian.
- **the field is missing** → do not write either, but say what is true: the router did not say
  whether the text came through unchanged, so you cannot tell (not: "the canvas holds such text").
  The node has to be added in Obsidian.

`canvas-list` is fine in every case: it writes nothing.

Do not try to judge this yourself from the text. A card where the user really typed `&lt;div>` is
unaltered, and a dropped character leaves no trace at all.

### 3. Compute node positions

Auto-layout heuristics (in order):

1. **First node**: place at (0, 0).
2. **Subsequent nodes (no zone target)**: rightmost existing node's `x + width + 50`, same `y` as the rightmost. Wrap to a new row at y + 500 every 4 nodes.
3. **Zone target**: place inside the zone's bounding box, top-left within the zone, offset 30,30. If multiple nodes go in the same zone, stack vertically with 30px gap.
4. **Group node (zone)**: place below the bottommost existing node row, or right of the rightmost zone if multiple zones already exist.

### 4. Generate IDs

Random 16-char hex string per node. Don't reuse IDs.

### 5. Write the modified canvas

Write the entire file (canvases are small; a whole-file write is safer than a string patch) with
`mcp__obsidian-router__write_file` — **never without a precondition**. The user usually has the
canvas open in Obsidian and moves cards while you work; a plain overwrite would silently erase
whatever they did between your read and your write.

- **`canvas-new`** → `ifNew: true`, always. (If the canvas existed you stopped at step 2.)
- **Another operation, and the canvas did not exist (step 2 got a 404)** → `ifNew: true`.
- **Another operation, and the canvas existed** → `ifMatch: <the contentSha256 from the step 2 read>`.

```
mcp__obsidian-router__write_file({
  vault: <name>,
  path: "<canvas-path>",
  content: <the verified candidate text: the text you read, with the insertion, checked as below>,
  ifMatch: "<contentSha256 from step 2>"     // or ifNew: true for a new canvas
})
```

Either precondition can be refused with a 409 conflict, and nothing is written when it is. **A
refusal never changes what the operation is** — a creation stays a creation, an edit stays an edit:

- `ifNew` refused during **`canvas-new`** → the name is taken: someone created that canvas since
  your read. **Stop**, exactly as when step 2 finds it: tell the user and ask for another name, or
  whether to add to the existing canvas instead. Do not re-read and write with `ifMatch`: you hold
  an empty canvas, and that write would replace theirs with nothing — with a perfectly valid hash.
  **`canvas-new` never sends `ifMatch`, on any path.**
- `ifNew` refused during an **add** to a canvas that did not exist yet → the canvas exists now. Go
  back to step 2 and add your node to what is there.
- `ifMatch` refused → the canvas changed since your read. Go back to step 2: read again, redo
  step 3 on the **current** nodes (positions are computed from what is on the canvas, so the old
  layout is stale too), and write with the fresh hash.
- That re-read returns **404** → the canvas was deleted or moved. **Stop** and ask the user. Do not
  recreate it with `ifNew`.

Never answer a 409 by dropping the precondition and writing anyway — that is the overwrite the
guard exists to prevent. If it is refused a second time, say so to the user instead of looping.
Report the refusal, not a cause: the canvas may be being edited, or its text may hash differently
for another reason — a 409 does not say which.

**What the precondition does not do.** It narrows the window; it does not close it.

- The precondition refuses what the router **sees when it compares**: for `ifNew`, that the file
  exists; for `ifMatch`, that the file's decoded text no longer has that hash. It does not hold the
  file still afterwards.
- `ifNew` (result `mode: "create-only"`), and `ifMatch` when the result says
  `mode: "if-match:fallback"`, are a check followed by a write: an edit landing between the two is
  still overwritten. That includes the two stops above: a canvas somebody creates between the
  `ifNew` check and the write is replaced by yours, and a canvas deleted between the `ifMatch`
  check and the write is recreated. Both report success. The stops hold for what the check saw.
- `mode: "if-match:atomic"` (vault running the bridge plugin ≥ 0.7.0) compares and writes in one
  step, and that step is serialized only with **other writes that use the same compare-and-write
  route**. A write that carries no precondition, from this router or from anything else, and
  Obsidian's own editor saving the canvas at that instant, do not wait for it. A vault that has the
  plugin can still answer a given write through the fallback: read `mode` each time.
- So after a canvas write, tell the user which mode it was when it was not the atomic one, and never
  describe the write as unable to lose an edit.

**Adding is the only thing this skill does without asking.** Every operation above appends nodes and
leaves the existing nodes and edges exactly as read. If what you are about to write removes or
changes anything that was already on the canvas, show the user what changes and ask first — the
rule `write-create-or-replace` sets for replacing a file.

**"Exactly as read" is about values, and the safest way to keep them is not to retype them.** The
`content` you received is a string. Build the new file from that string, in three moves:

1. **Find the place.** The target is the `"nodes"` array that is a key of the **top-level** object —
   not a `"nodes"` key inside a node, and not the first `]` in the text (a card's text can contain
   one). Insert the new node's JSON just before the `]` that closes that array, after a `,` when
   the array is not empty. If the top-level object has no `"nodes"` key (Obsidian writes `{}` for
   an empty canvas), insert `"nodes":[ … ]` right after the opening `{`, followed by a `,` when
   other keys follow. Leave every other character where it is.
2. **Check the result before writing — always.** Parse the original string and the new one. The
   new one must parse; its top-level `nodes` must be the original nodes, in order and unchanged,
   followed by exactly the nodes you added; `edges` and every other top-level key must be equal to
   the original. Removing what you inserted from the new string must give back the original string.
3. **If any of that fails, do not write.** Say what you found and that the node has to be added in
   Obsidian. The usual causes: a top-level object that repeats the `"nodes"` key (your insertion
   went into an array a parser ignores), or text that is not what it looked like.

There is no fallback that rebuilds the whole file from parsed values. That rebuild loses the
spelling of what was there (`1.0` becomes `1`, a character written as an escape comes back unescaped, indentation changes) and can
change values outright: a repeated key keeps only its last value, a long integer or a
high-precision fraction comes back as a different number, `1e400` comes back as `null`.

One thing no way of writing preserves: a byte-order mark at the start of the file. The router
drops it on read without saying so (see `read-get`), so the rewritten canvas no longer has it.

Several nodes in one request → insert them all, check once, write once. For a later, separate
operation, read the canvas again rather than reuse the hash the write returned: the user may have
touched the canvas in between, and the read costs one call.

### 6. Confirm to the user

Tell the user what was added and where to open it:
> ✅ Added text node to `wiki/canvases/<name>.canvas`. Open it in Obsidian to view.

## Anti-patterns

- Don't try to use `patch_file` on a canvas — JSON is too brittle to patch by string. Read-modify-write the whole file.
- Don't call `write_file` on a canvas with neither `ifNew` nor `ifMatch`. That form overwrites without error whatever is there, including edits made after your read.
- Don't generate a canvas with hundreds of nodes from a single command. If the user asks "put my whole vault on a canvas", clarify first — that's almost certainly the wrong tool.
- Don't add file nodes pointing to files that don't exist in the vault. Use `mcp__obsidian-router__list_files` first to verify.
- Don't auto-create edges. Let the user draw connections in Obsidian's UI.

## Output format

For each operation:
> ✅ `canvas <op>` on `<canvas-path>`:
> - <what was added>
> - position: (<x>, <y>), size: <w>×<h>
> Open in Obsidian to view.

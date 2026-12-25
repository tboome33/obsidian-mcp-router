---
description: Create or modify Obsidian canvas (.canvas) files — visual layout with auto-positioning for wiki pages, images, links, zones. (Skill `canvas` handles natural-language triggers.)
---

Invoke the `canvas` skill.

Sub-operations:
- `/canvas new <name>` → create at `wiki/canvases/<slug>.canvas`
- `/canvas add text <canvas> <text>` → append a text card
- `/canvas add file <canvas> <vault-relative-path>` → append a file/note/image/PDF node
- `/canvas add link <canvas> <url>` → append an external link card
- `/canvas zone <canvas> <label>` → add a labeled group region
- `/canvas add to zone <canvas> <zone-label> <node>` → place inside a zone
- `/canvas list <canvas>` → read-only inspection of the canvas
- `/canvas capture recent images <canvas> [folder]` → add the most recently modified image files from a vault folder (default `_attachments/`) as file nodes to the canvas

Canvas file format is JSON. `list` only reads. `new` writes an empty canvas. The other operations read the file, add to it and write the whole file back, since JSON is brittle to patch. Every write carries a precondition — `ifNew` for a new canvas, `ifMatch` (the hash from the read) for an existing one — so what the router sees when it compares (the file exists, or its text no longer has that hash) is refused instead of silently overwritten. A change made after that comparison — an edit in Obsidian, a canvas created or deleted by someone else — can still be lost or undone: the precondition narrows the window, it does not close it. `new` stops when the read or the `ifNew` check finds the canvas, and a canvas is not rewritten when the router altered its text for display (`contentAlteredForDisplay` true) or did not say (the field is missing: unknown, treated the same). See the skill for the details.

Auto-layout: rightmost+50px for new sibling nodes, wrap rows at 4-wide. Zones go below or right of existing zones.

# 3 · Writing and editing

🇫🇷 [Lire cette page en français](03-ecriture-et-edition.md)

Everything that **changes** the content of a vault: creating notes, completing them, editing them surgically, managing their metadata, moving them, deleting them. Each writing tool returns a click-to-open URL ([sheet 10](10-liens-et-navigation.en.md)) to check the result in Obsidian in one click.

## `write_file` — creating or replacing a note

**The need.** Create a new note (minutes, trade sheet, wiki page) or completely rewrite an existing note.

**What it does.** Writes the complete content of the file at the given path — creation if the file does not exist, full replacement otherwise. The `ifNew: true` flag turns the call into a strict creation: it **refuses** to overwrite an existing file, which is useful when you want the guarantee of losing nothing.

**How to use it.**

> "create a note Trades/2026-05-02 - GLE Long", "save this as X.md" — or `/obsidian-router:write-create-or-replace`

```jsonc
{
  "vault": "tradingview",
  "path": "Trades/2026-05-02 - GLE Long.md",
  "content": "---\nstatus: open\nticker: GLE\n---\n\n# GLE Long\n\nEntry: ...",
  "ifNew": true
}
```

**Good to know.** To change *a part* of an existing note, prefer `patch_file` (below): rewriting the whole file to change three lines is the best way to overwrite content by accident.

## `append_to_file` — adding at the end

**The need.** Journals, logs and captures on the fly: you want to add an entry at the end of a file without touching what comes before.

**What it does.** Adds the content to the end of the file. If the file does not exist yet, it is created automatically — unless you pass `requireExisting: true` to require that it already exists.

**How to use it.**

> "add to today's journal: TSLA breakout invalidated, stop hit at 178.40" — or `/obsidian-router:write-append`

```jsonc
{
  "vault": "tradingview",
  "path": "Sessions/2026-05-02.md",
  "content": "\n## 14:32 — TSLA breakout invalidated\n\nStop hit at 178.40\n"
}
```

## `patch_file` — surgical editing

**The need.** Change **one precise section** of a long note — insert a line under a heading, replace a block, change a frontmatter key — without rewriting the whole file or risking damage to the rest.

**What it does.** Applies an operation (`append`, `prepend`, `replace`) to a target designated by its type:

- **`heading`** — targets a section by its complete heading path, delimited by `::` (e.g. `Session 2026-05-02::Today's trades`).
- **`block`** — targets a block by its `^block-id` identifier.
- **`frontmatter`** — targets a frontmatter key by its name.

**How to use it.**

> "add this line under the Today's trades section", "set the status of note X to closed" — or `/obsidian-router:write-patch`

```jsonc
// Insert under a heading:
{
  "vault": "tradingview",
  "path": "Sessions/2026-05-02.md",
  "operation": "append",
  "targetType": "heading",
  "target": "Session 2026-05-02::Today's trades",
  "content": "- TSLA: stopped out -1.2%\n"
}
// Update a frontmatter key:
{
  "vault": "tradingview",
  "path": "Trades/2026-05-02 - GLE Long.md",
  "operation": "replace",
  "targetType": "frontmatter",
  "target": "status",
  "content": "closed"
}
```

**Good to know — the classic trap.** For a `heading` target under the H1 of the document, you must give the **complete path of ancestor headings** (`H1::H2::H3`), not just the leaf heading. A leaf heading alone returns `invalid-target` — it only works for root headings.

## `set_frontmatter` and `merge_frontmatter` — managing metadata

**The need.** The frontmatter is the backbone of Obsidian workflows (statuses, tags, dates, relations): you need to be able to update it cleanly, without breaking types or rewriting the note.

**What it does.**

- **`set_frontmatter`** — sets or replaces **one** property. Types are preserved: string, number, boolean, null, array, object.
- **`merge_frontmatter`** — applies **several** updates in one pass. The writes are sequential, **not atomic**: in case of partial failure, the report says which keys were written and which ones failed.

**How to use it.**

> "set the status of X to closed", "tag this note with strategy" — or `/obsidian-router:write-frontmatter-set`
> "on X, set status=closed and outcome=tp1" — or `/obsidian-router:write-frontmatter-merge`

**Good to know.** As soon as there are two or more properties to change on the same file, `merge_frontmatter` is the right choice (one call instead of N).

## `move_file` — moving or renaming

**The need.** Reorganize the vault: rename a note, move it to another folder.

**What it does.** The Local REST API has no native "move" operation, so the router composes it: read the source → write to the destination → delete the source. `overwrite: true` allows replacing an existing destination.

**How to use it.**

> "rename X to Y", "move X into the Archives folder" — or `/obsidian-router:manage-move`

**Good to know.** If the last step (deleting the source) fails, the router **says so explicitly** instead of failing silently: you know that a temporary duplicate exists and where to clean up. Obsidian `[[wikilinks]]` resolve by file name, so moving a note from one folder to another does not break the links pointing to it (renaming does).

## `delete_file` — deleting, with a guard

**The need.** Delete a note, but never by accident — a deletion through the API is permanent, and a language model can pick the wrong file.

**What it does.** Deletion requires an **explicit** `confirm: true`. The two-step flow of the slash command first shows a preview of the targeted file and refuses to act; you must confirm for the deletion to actually happen.

**How to use it.**

> "delete _scratch/old.md" → preview and request for confirmation → "yes, confirm" — or `/obsidian-router:manage-delete`

```jsonc
{ "vault": "tradingview", "path": "_scratch/old.md", "confirm": true }
```

**Good to know.** In read-only multi-tenant mode (`OBSIDIAN_ROUTER_READONLY=true`, [sheet 11](11-securite-et-isolation.en.md)), all the writing tools of this sheet — deletion included — are disabled and refused even when called directly.

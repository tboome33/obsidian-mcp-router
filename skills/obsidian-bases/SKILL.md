---
name: obsidian-bases
description: Create or edit Obsidian Bases (.base files) — the native database layer for dynamic tables, card views, list views, kanban boards, filters, formulas, and summaries over vault notes. Bases query the vault by frontmatter properties and tags, then render as table/cards/list/kanban views. Use when the user says "create a base", "make a database view", "obsidian base", "filter notes into a table", "task tracker base", "reading list base", "kanban base", "/obsidian-bases", or any phrasing implying a queryable, filterable view of vault content.
---

# obsidian-bases

Obsidian Bases are YAML files with a `.base` extension that produce live database-like views.

**A base can be wrong and report no error.** Every mistake measured for this page behaved that way:
a key Obsidian does not know, a wrong property name, an operator that does not exist were each
dropped or evaluated to nothing, and the view rendered anyway — unsorted, ungrouped, or empty, with
no message. Those are the "WRONG" forms below. Mistakes that were not measured may behave
differently (a wrong function name was not tried; malformed YAML, per Obsidian's own skill, shows a
YAML error). So do not count on a message: the syntax has to be right on the first write, and
step 5 (look at the result) is not optional.

## What was measured, and what was not

The rules marked **measured** were established on 2026-11-29 against Obsidian 1.15.1 (installer
1.14.4): 32 single-purpose `.base` files over four notes, each opened in the app, the rendered rows
and column headers read back from the DOM, with an unsorted control base beside the sorted ones.
Anything not marked measured comes from Obsidian's own documentation
(<https://help.obsidian.md/bases/syntax>) and was not exercised here. Bases are young and their
syntax moves between releases: when a base misbehaves on a newer Obsidian, re-measure rather than
trust this page.

Two published sources disagree on one point, and the measurement settles it: the syntax page of the
Obsidian help shows a bare `status:` key under `properties:`, the `obsidian-bases` skill Obsidian
publishes says that form is ignored. It is ignored (see "Properties").

## When to use

- The user wants a dynamic view of notes by some property (dates, tags, status, project).
- The user has a frontmatter convention (e.g., every project note has `status: active|done`) and wants a filtered table.
- A wiki dashboard — `wiki/meta/dashboard.base` is a common pattern: tasks-by-status, recent saves, source list.

## When NOT to use

- The user wants a static list → just write a markdown file with a list.
- The user wants chart visualizations → Bases don't render charts; suggest the Charts plugin or the `canvas` skill.

## .base file format

```yaml
filters:
  and:
    - file.inFolder("Projects")
    - 'file.ext == "md"'
    - 'status != "archived"'

formulas:
  days_left: 'if(due, (date(due) - today()).days, "")'

properties:
  note.status:
    displayName: "Status"
  note.due:
    displayName: "Due Date"
  formula.days_left:
    displayName: "Days left"

views:
  - type: table
    name: "Active Projects"
    order:
      - file.name
      - status
      - due
      - formula.days_left
    sort:
      - property: due
        direction: ASC
    columnSize:
      file.name: 280
      note.status: 100

  - type: cards
    name: "By Status"
    groupBy:
      property: status
      direction: ASC
    order:
      - file.name
      - status
```

### Filters

A boolean tree: `and`, `or`, `not`, each holding a list of filter strings or nested trees. Filters
exist at the top level (all views) and inside a view (that view only); the two are combined with AND.
`limit: N` on a view caps its rows. A base with no filter lists every file in the vault, attachments
and other `.base` files included — scope it, and add `'file.ext == "md"'` when only notes are wanted.

| Write | Status | Do NOT write | What the wrong form does |
|---|---|---|---|
| `file.inFolder("Projects")` | measured | — | — |
| `file.path.startsWith("Projects/")` | measured | — | — |
| `file.hasTag("task")` | measured | — | `tags.contains("task")` also matched frontmatter tags (measured); `file.hasTag` is the documented form and the one to write |
| `file.mtime > date("2026-01-01")`, `file.ctime` | measured (`mtime`) | `file.mday`, `file.cday` | the filter matches **nothing**: 0 rows, no error (measured) |
| `status.contains("act")` | measured | `status contains "act"` | 0 rows, no error (measured) |
| `["active", "done"].contains(status)` | measured | `status in ["active", "done"]` | 0 rows, no error (measured) |
| `status == "x"`, `!=`, `>`, `<`, `>=`, `<=` | measured (`==`, `!=`) | — | — |
| `not:` with a list under it | measured | — | — |

`contains` is a method, never an infix operator; there is no `in` operator. Combine conditions
inside one string with `&&`, `||`, `!` (documented).

`file.name == "a"` and `file.basename == "a"` both selected the note `a.md` (measured).

### Properties

Three kinds: note properties (frontmatter — `status`, or `note.status`), file properties
(`file.name`, `file.path`, `file.folder`, `file.ext`, `file.size`, `file.ctime`, `file.mtime`,
`file.tags`, `file.links`), and formula properties (`formula.<name>`).

In `order`, `filters`, `sort` and `groupBy` a note property may be written bare (`status`).
**Under the top-level `properties:` key it must carry the `note.` prefix**:

```yaml
# WRONG — measured: the column header stays "status", displayName is ignored
properties:
  status:
    displayName: "Status"

# RIGHT — measured: the column header reads "Status"
properties:
  note.status:
    displayName: "Status"
```

The same holds for `columnSize`: key the widths as `file.name`, `note.status` (measured — the two
columns rendered at exactly the widths given).

### Views

`type` is `table`, `cards`, `list` or `kanban` — all four rendered (measured; `kanban` needs
Obsidian 1.14+). A `map` type exists and needs the Maps community plugin (documented, not measured).

**Sort** — a list, applied in order:

```yaml
sort:
  - property: due
    direction: ASC      # uppercase ASC or DESC, nothing else
```

- `direction: desc` in lowercase → the entry is dropped, the view is unsorted (measured).
- An entry whose key is neither `property` nor `column` → dropped (measured).
- `column:` in place of `property:` is an older spelling Obsidian still sorts by, and it rewrites
  the file to `property:` the first time the base is opened (measured). Write `property:`.

**Group** — one property per view:

```yaml
groupBy:
  property: status
  direction: ASC
```

`grouping: { by: status }` is not a key Obsidian knows: the view renders ungrouped (measured). A
kanban view needs `groupBy` — its columns are the groups. `groupOrder:` (a list of values, `null`
for "no value") limits and orders the groups (documented, not measured).

**Cards** — `cardSize` takes a number of pixels (`cardSize: 420` widened the cards, measured). Do
not write a word such as `medium`: its effect was not established.

### Formulas and summaries

Formulas are ordinary and reliable for arithmetic and `if()` — `'price * 2'` and
`'if(status == "done", "FINI", "ENCOURS")'` rendered the expected values on every row, and
`summaries: { formula.total: Sum }` on the view rendered the correct total (measured). Reference a
formula as `formula.<name>` in `order`, `properties` and `summaries`, and define every one you
reference: an undefined `formula.x` is, per the documentation, another silent failure.

Rules worth knowing before writing date formulas (documented, not measured here):

- Subtracting two dates gives a Duration, not a number: take `.days` (or `.hours`, …) before
  applying a number function — `(date(due) - today()).days`.
- A property may be missing on some notes: guard with `if(due, …, "")`.
- Quote a formula that contains double quotes in single quotes: `'if(done, "Yes", "No")'`.

The function list is at <https://help.obsidian.md/bases/functions>. Read it rather than guess a
function name. What a wrong function name does was not measured here; the measured mistakes above
all failed with no message, so do not count on one.

## Steps

### 1. Clarify the schema

Before writing the base, you need:
- Which folder/path scope (root? `Projects/`? `wiki/`?)
- Which frontmatter properties the user uses
- Which property values are meaningful (status enum? tag list?)
- What views they want (table/cards/list/kanban, sorted by what?)

Ask 1-2 short questions if unclear. Don't write a base on assumptions — a wrong filter returns an
empty view with no explanation.

### 2. Verify properties exist

Sample a few notes from the target scope (`mcp__obsidian-router__list_files` then `get_frontmatter` on 3-5 of them) to confirm the frontmatter keys you're filtering on actually appear. If they don't, surface this — the base will return empty results.

### 3. Compose the YAML

Build the filter, properties, and views per the format above. Common patterns:

**Task tracker** (`tasks.base`):
```yaml
filters:
  and:
    - file.hasTag("task")
    - 'status != "done"'
properties:
  note.due:
    displayName: "Due"
  note.priority:
    displayName: "P"
views:
  - type: table
    name: "Open Tasks"
    order:
      - file.name
      - priority
      - due
    sort:
      - property: priority
        direction: ASC
      - property: due
        direction: ASC
```

**Reading list** (`reading.base`):
```yaml
filters:
  and:
    - file.inFolder("Reading")
    - 'file.ext == "md"'
properties:
  note.status:
    displayName: "Status"
  note.rating:
    displayName: "Rating"
views:
  - type: cards
    name: "By Status"
    groupBy:
      property: status
      direction: ASC
    order:
      - file.name
      - status
      - rating
```

**Wiki dashboard** (`wiki/meta/dashboard.base`):
```yaml
filters:
  and:
    - file.inFolder("wiki")
    - 'file.ext == "md"'
    - 'type != "fold"'
properties:
  note.type:
    displayName: "Type"
  note.saved_at:
    displayName: "Filed"
views:
  - type: table
    name: "All Pages"
    order:
      - file.name
      - type
      - saved_at
    sort:
      - property: saved_at
        direction: DESC
  - type: table
    name: "By Type"
    groupBy:
      property: type
      direction: ASC
    order:
      - file.name
      - saved_at
```

### 4. Write the file

```
mcp__obsidian-router__write_file({
  vault: <name>,
  path: "<path>.base",
  content: <yaml>,
  ifNew: true
})
```

If the path already exists: read it, propose a diff, ask before overwriting.

**Obsidian rewrites a `.base` file when it opens it.** All 32 test bases had a different content
hash after being opened once, without anyone touching the view: quotes and key order are
normalised, a `column:` sort key becomes `property:`, and a sort entry Obsidian could not read
is replaced by `sort: []`. Two consequences:

- The `contentSha256` returned by the write is stale as soon as the user has opened the base. Before
  editing an existing base, read it again and use the hash from that read as `ifMatch`.
- A base that lost its sort this way stays unsorted after the syntax is "fixed" in a copy you still
  hold. Re-read the file: what is on disk is what Obsidian kept.

### 5. Tell the user where to see it — and that it has to be looked at

Bases render in the Obsidian UI when opened. The user must open the `.base` file in Obsidian to see the live view. Mention this — they might not realize it's not a markdown file.

Because none of the mistakes measured here showed a message, say plainly what to check on first
open: the row count, the
column headers (a header showing the raw property name means a `properties:` key is missing its
`note.` prefix), and that the rows are in the order and the groups asked for. An empty view on a
scope that has notes means a filter matched nothing — suspect the property name first.

## Anti-patterns

- Don't fabricate frontmatter properties the vault doesn't actually use. Verify first.
- Don't write `.base` files at the vault root unless the user asked. Default to `wiki/meta/` or a sensible domain folder.
- Don't try to filter by free-text body content — Bases filter on properties (frontmatter + tags + file.*), not on body content.
- Don't report a base as working because the write succeeded. The write only proves the file exists; whether the view shows what was asked is established by opening it.
- Don't reuse a key from memory or from another tool's query language (`column:`, `grouping:`, `file.mday`, `in`). If it is not on this page or on Obsidian's syntax page, it is not a Bases key.

## Output format

> ✅ Created `<path>.base` with N filters, M properties, V views.
> Open it in Obsidian to see the live view, and check: <row count expected>, headers, sort order.
> Schema preview:
> ```yaml
> <key fields>
> ```

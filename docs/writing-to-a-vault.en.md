# Writing to a vault from a script

🇫🇷 [Lire cette page en français](writing-to-a-vault.md)

This document answers a single question: **which way does a write go, and which one really protects against overwriting.**

It exists because the answer is counter-intuitive, and a session learned it by breaking the rule it knew by heart.

## The rule in one sentence

A write to a vault goes through `writeFileIfMatch` from `src/rest-client.mjs`, or through a router tool. Never through a hand-written `fetch`.

## Why `If-Match` is not enough

The natural reflex is this one:

```js
// DOES NOTHING. The header is ignored.
await fetch(`${base}/vault/${p}`, {
  method: 'PUT',
  headers: { ...auth, 'If-Match': `"${sha}"` },
  body: content,
});
```

This write goes out **with no protection at all**, and the server does not report it.

The reason: the Local REST API plugin does not implement `If-Match` on `PUT /vault/`. Its only `if-match` code is in the `send` library that it bundles, and that library serves GET requests for static files. Verified in the plugin's code, not assumed.

A second trap, independent of the first: the JSON returned by the note route (`Accept: application/vnd.olrapi.note+json`) carries a `stat` field that contains `ctime`, `mtime` and `size` — **and no `contentSha256`**. That field belongs to the router, which computes it itself. A script that reads it there gets `undefined`, and code of the form `sha ? { 'If-Match': … } : {}` then does not even send the header any more.

The two traps add up, and neither of them produces an error.

## The route that protects

The real precondition is `If-Match-Content-Sha256`, on `PUT /vault-cas/<path>`. This route is served by the bridge plugin, which does read-compare-write under a lock, inside the Obsidian process.

`writeFileIfMatch` uses it, with a fallback if the bridge is absent:

| Tier | What happens | What it guarantees |
|---|---|---|
| `atomic` | `PUT /vault-cas/` accepted by the bridge | the check and the write are indivisible **between CAS writers** |
| `fallback` | bridge absent → read again, compare, then `PUT /vault/` | the window is reduced to one round trip, not closed |

**What it does not guarantee, in both cases**: nothing protects against the Obsidian editor open on the file, or against a Sync or LiveSync application. Those writers do not take part in the protocol. The function says so in its own contract; an honest caller reports `casMode` instead of letting people believe in a single guarantee.

## The tool to use

```bash
node scripts/vault-edit.mjs \
  --vault "<vault name>" \
  --path "wiki-meta/hot.md" \
  --spec mon-edit.json \
  --dry-run
```

The spec file contains the changes. Two forms:

```json
{ "edits": [
  { "kind": "unique", "from": "<exact text>", "to": "<replacement>" },
  { "kind": "line",   "startsWith": "<start of line>", "to": "<whole line>" }
] }
```

or a complete replacement of the file:

```json
{ "contentFile": "mon-nouveau-contenu.md" }
```

The text lives in a JSON file, never on the command line: a shell silently eats backslashes and backticks.

The `line` form exists for a precise case. A straight apostrophe `'` and a typographic apostrophe `’` cannot be told apart in a terminal; targeting a line by its start avoids having to guess which one is in the file.

### What the tool refuses

- **Zero matches** — the marker is out of date, your picture of the file is wrong.
- **Two matches or more** — the marker does not point to what you think.
- **A change that hides another one** — the original is rebuilt from the result and compared byte for byte; if it does not come out exactly right, nothing is written.
- **A missing file** — a content hash cannot guard what does not exist. Create it with `write_file` and `ifNew: true`, then edit it here.

In all these cases, the file stays intact and the exit code is 1.

## The guard

`tests/vault-write-door.test.mjs` reads all the code of `src/`, `scripts/`, `hooks/` and `bin/`, and makes the suite fail if a file:

- names a `/vault/` route with a write verb (`PUT`, `POST`, `PATCH`, `DELETE`), outside `src/rest-client.mjs`;
- calls `fetch()` outside an allowlist of four files, each one given with its reason.

Two points about how it is built, because they explain why it does not settle for a `grep`:

**It looks for the forbidden thing, not the required thing.** A guard that checks that a file *mentions* the right helper passes on a file where the real call has been removed — it happened here, and the lesson is written in `tests/security-invariants.test.mjs`.

**It is run against real offenders.** A pattern that matches nothing would report a clean repository for ever. The controls cover the hand-written `PUT`, a bare `fetch`, the same code placed in a comment (which must **not** be reported — this document and the script both quote the defect), and a `//` inside a string that a naive parser would swallow.

### What the guard cannot do

It only sees the repository. A script written in a temporary folder escapes it, and nothing in this repository can reach it. That is precisely why `scripts/vault-edit.mjs` exists: the right door must be shorter to take than the wrong one.

## Adding an entry to the allowlist

It is a deliberate act, and that is the point. The entry carries a file name **and** a reason, and the guard checks that the file still exists. An allowlist that outlives its files stops being a list of decisions and becomes a list of names, and the next reader widens it out of habit.

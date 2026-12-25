---
name: write-append
description: |
  Append content at the end of a file. Auto-creates the file unless requireExisting=true. Best for daily journals, logs, running captures.

  EN triggers: "add to X", "append to my journal", "log this in X", "tack on the end of X", "add a line to X".
  FR triggers : "ajoute à X", "append dans mon journal", "log ça dans X", "rajoute à la fin de X", "ajoute une ligne à X".

  Example / Exemple:
    EN: "append 'closed AAPL position +2.3%' to Trades/journal.md"
    FR: "ajoute 'fermé position AAPL +2,3%' à Trades/journal.md"
---

# write-append

Call the obsidian-router `append_to_file` MCP tool with arguments parsed from $ARGUMENTS.

## Arguments

**Required**:
- `path` — file path relative to vault root.
- `content` — markdown to append.

**Optional**:
- `vault` — vault name. Omit for default.
- `requireExisting` — if true, fail when the file does not exist. Default false (auto-create).
- `ifMatch` — a `contentSha256` from a prior `get_file`. The append is refused with a 409 conflict if the file changed since you read it (checked before the append, not atomically with it). For a long note, `get_file` with `outline: true` gives the same hash as `noteContentSha256` without the text.

With `ifMatch`, the result also carries the note's new `contentSha256`: pass it as the `ifMatch` of the next write to the same note instead of re-reading it. If it carries `contentSha256Unavailable` instead, the write landed but the note is not provably "what you read + this change" — `get_file` it before the next guarded write, and never repeat the write to obtain a hash.

## Argument parsing from $ARGUMENTS

- if the slash line has only a path, ask the user for the content to append
- `path=X content="..."` for one-shot
- `--require-existing` or `requireExisting=true` → set the flag

## Use cases

- Daily journals, logs, running notes, captures
- For surgical edits under a specific heading or block, prefer `write-patch` instead

## On failure — remediate, NEVER fall back to filesystem writes

If the call fails, do NOT silently redo it with direct-filesystem tools (`Read`/`Edit`/`Write` on the vault's real path):
- **Connection error** (`ECONNREFUSED`, timeout) → vault closed; `list_vaults`, then ask the user to open it via the `openUri` link and wait.
- **Validation / API error** (HTTP 4xx) → fix the arguments, or use a coarser router tool (`write_file`).

Rationale + message template: the `default-vault-health-check` convention (canonical source).

## Output

After the append, report `vault`, `path`, `bytesAppended`.

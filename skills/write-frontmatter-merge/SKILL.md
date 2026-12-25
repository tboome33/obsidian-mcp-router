---
name: write-frontmatter-merge
description: |
  Apply multiple frontmatter updates at once (sequential, NOT atomic — partial failures are reported per-key). Use when you want to update 2+ properties on the same file in one call.

  EN triggers: "update multiple properties on X", "set status, score, and tags on X", "mark Y as closed with outcome stopped", "bulk-update the metadata of X".
  FR triggers : "mets à jour plusieurs propriétés sur X", "définis status, score et tags sur X en une fois", "marque Y comme closed avec outcome stopped", "mets à jour plusieurs métadonnées de X d'un coup".

  Example / Exemple:
    EN: "on Trades/AAPL.md set status=closed outcome=tp1 closed_at=2026-05-03"
    FR: "sur Trades/AAPL.md mets status=closed outcome=tp1 closed_at=2026-05-03"
---

# write-frontmatter-merge

Call the obsidian-router `merge_frontmatter` MCP tool with arguments parsed from $ARGUMENTS.

## Arguments

**Required**:
- `path` — file path relative to vault root.
- `values` — object map of keys/values to set.

**Optional**:
- `vault` — omit for default.
- `createIfMissing` — create absent keys. Default true.
- `ifMatch` — a `contentSha256` from a prior `get_file`. Checked ONCE before any key is written; a mismatch throws a 409 before the first mutation. Guards against merging into a file that changed since you read it (it does not make the multi-key update atomic — see the warning below).

With `ifMatch`, the result also carries the note's new `contentSha256`: pass it as the `ifMatch` of the next write to the same note instead of re-reading it. If it carries `contentSha256Unavailable` instead, the note is not provably "what you read + this change" — read `applied` and `failed` to know what was written (possibly nothing), and `get_file` it before the next guarded write, and never repeat the write to obtain a hash. For frontmatter this happens on the first write to a note whose other properties were laid out differently (inline lists, quotes, comments): Obsidian's REST plugin rewrites the whole block. It also happens (`key-failed`) when one of the keys failed.

## Argument parsing from $ARGUMENTS

- `path=X k1=v1 k2=v2 k3=v3` — most natural form
- `path=X values={"k1":"v1","k2":"v2"}` — JSON-explicit form
- the user might phrase it conversationally: *"marque le trade comme closed avec outcome=stopped"* → infer values

## Type inference per value

- numeric → number
- `true`/`false` → boolean
- `null` → null
- `[...]` → JSON array
- `{...}` → JSON object
- otherwise → string

## ⚠️ Not atomic on its own

Called directly, this is NOT atomic. If applying 5 updates and the 3rd fails, the first two are already applied. The tool returns a per-key status — surface that result honestly:

- N succeeded, M failed
- list the failed keys with their error

**To make it all-or-nothing (v0.66.0+, borrowing C2): run it as a `write_bundle` step.** The bundle captures the file's content before the first key is written, and treats a partial merge (`failed > 0`) as a **failed step** — so the file goes back to exactly what it was:

```
write_bundle({
  vault, steps: [
    { op: "merge_frontmatter", path: "wiki/<page>.md", values: { status: "closed", outcome: "tp1" } }
  ]
})
```

Then read `outcome`: `applied` or `rolled-back`, never a half-updated file. This is the intended remedy — see the `write-bundle` skill. The older workaround (read the frontmatter, modify it client-side, `write-create-or-replace` the whole file) still works but rewrites the body too.

## On failure — remediate, NEVER fall back to filesystem writes

If the call fails entirely (not a per-key partial failure), do NOT silently redo it with direct-filesystem tools (`Read`/`Edit`/`Write` on the vault's real path):
- **Connection error** (`ECONNREFUSED`, timeout) → vault closed; `list_vaults`, then ask the user to open it via the `openUri` link and wait.
- **Validation / API error** (HTTP 4xx) → fix the arguments — still through the router.

Rationale + message template: the `default-vault-health-check` convention (canonical source).

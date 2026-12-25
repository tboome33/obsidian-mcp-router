---
name: read-search
description: |
  Plain-text (substring) search inside a vault, with surrounding context.

  EN triggers: "find <text> in my vault", "search for the literal string X", "grep for X", "where do I mention X", "find files containing X".
  FR triggers : "trouve <texte> dans mon vault", "cherche la chaîne X littéralement", "grep <X>", "où est-ce que je mentionne X", "trouve les fichiers contenant X".

  Example / Exemple:
    EN: "find 'risk management' in my vault"
    FR: "cherche 'gestion du risque' dans mes notes"
---

# read-search

Call the obsidian-router `search` MCP tool with arguments parsed from $ARGUMENTS.

## Arguments

**Required**:
- `query` — the substring to find.

**Optional**:
- `vault` — vault name. Omit for default. Pass `@bound` to search this workspace's primary and secondaries in one call (paused secondaries left out) — the normal choice when the workspace has a binding. Pass `*` to fan-out across ALL reachable vaults: exceptional; in a bound workspace by default (search scope `ask`) the router refuses it unless `confirmAllVaults: true`; the user can allow it without asking (`auto`) or forbid it (`never`, even with the flag).
- `contextLength` — number of characters of surrounding context per match. Default 100.
- `confirmAllVaults` — `true` only after the user said yes to searching every vault (see below). Never speculatively.
- `maxResponseChars` — size budget for the whole response, default 40000; `0` = no budget. Leave it alone unless the user asks for everything at once.
- `maxMatchesPerFile` — when the budget is exceeded, how many match positions each file keeps (default 5; `0` = all).
- `fileOffset` — one vault only (with `@bound` or `*` it is refused, zero included): skip that many matching files. Never compute it yourself: copy it from `truncated.continueWith`.
- `excerptsOnly` — pass `true`: you render excerpts, not offsets. Each match in a note's text is then its excerpt alone (a string, the same text as in the default answer): the answer can be lighter (about a fifth, measured on 178 recorded searches), or, when the budget cuts it, can show more files. Any other match is sent as in the default answer: one on the file's name (`match.source` is `filename`), or one of another shape. Leave it out only when you need `start`/`end`.

## When the response was cut

A response over the budget (measured as sent) is cut, and says so; nothing is cut silently. The budget never shortens a match: each one is shown whole or not at all. (The router's usual output sanitising still applies to every response, cut or not.)

- `budget` (top level) gives the counts — `filesShown`, `filesNotShown`, `matchPositionsOmitted` — the measured `responseChars`, and a `note`.
- `budget.overBudget: true` means the router found no page under the budget (its search is a heuristic, not exhaustive): the response is the smaller, as sent, of the first file with its first positions and the smallest page the router measured, and `overBudgetReason` says why THIS page is over, measured on it: `first-file` (that file does not fit), `files` (the smallest page the router measured; its files do not fit together, a vault cut costing more than the files it would hide) or `envelope` (what is not a file — the query, errors, scope report — already exceeds the budget). The client may then divert the response to a file; narrowing the query or lowering `contextLength` usually helps.
- A file with `matchesOmitted: N` has N more occurrences of the query than shown. It is a match either way; read it with `get_file` to see them all.
- An entry (the response itself, or a vault in `perVault`) with `truncated` has more matching files. Its `truncated.continueWith` holds the arguments of the next page, without the query: pass them as they are, plus the same `query`. Ask for the next page only if the user needs more than what is shown, or narrow the query.
- `continueWith: null` (with a `continueNote`) means a call naming that vault would not reach it — another vault shares its name, its name is altered on the way to you, or it is registered under a reserved name. Its remaining files cannot be fetched page by page: tell the user.
- With `fileOffset` (zero included), the files come in the router's paging order — score, then file name — the order a cut page is shown in; the counts and `truncated` describe the files from that offset on.
- An argument outside the list above, or of the wrong type (`vault` not a string, `confirmAllVaults` not `true`/`false`, `excerptsOnly` not `true`/`false`, `query` not a string, `contextLength` not a number ≥ 0, a knob not a whole number ≥ 0), is refused before any vault is contacted. A file name that is not a string is paged after the others; it never fails the call.
- When you render a cut result, tell the user how many files and positions were left out — from `budget.filesNotShown` and `budget.matchPositionsOmitted`, only when they are not zero.
- The budget applies to results. An error the call throws (a vault that answers with an HTTP error, a refused argument) is not budgeted.

## Argument parsing from $ARGUMENTS

- the entire $ARGUMENTS as `query` is fine for the most common case
- `vault=X query="some words"` or `vault=@bound query="words"`
- if user includes `--bound` or "in the bound vaults" / "dans les vaults liés", set `vault` to `@bound`
- if user includes `--all` or "across all vaults", set `vault` to `*` AND `confirmAllVaults: true` — the user asking for it in their own words is the explicit yes. Never set it on your own initiative: ask first, *"Do you want me to search all declared and reachable vaults?"*, in the user's language.
- The workspace's search scope (`list_vaults` → `workspaceBinding.searchScope`, set by the user in the vault panel) decides what `*` needs: `ask` (default) — the yes above; `auto` — nothing; `never` — `*` is refused whatever you pass, and so is naming a vault outside the binding. Relay a refusal under `never`; never change the scope yourself.
- In a multi-vault response, a `coverageWarning` names bound vaults that were skipped or silent (a real gap — tell the user); `unansweredOutsideBinding` lists vaults outside the workspace that did not answer during an accepted `*` search (NOT a gap — never call them "unverified").

## Output format

Render results as a markdown list, one per matching file:

```
<path> (vault name if cross-vault)
  - <text snippet with surrounding context>
```

A match is a string (print it) or an object (print its `context` when that is a string). For anything else, list the file and its count, and invent no snippet. Say that a match is on the file's name only when its `match.source` is `filename`.

If many matches (>20), summarize counts and show the first 20. Suggest `read-search-smart` (semantic) if the user seems to be looking by meaning rather than literal text.

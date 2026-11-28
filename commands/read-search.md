---
description: Plain-text (substring) search inside a vault, with surrounding context. (Skill `read-search` handles natural-language triggers + multi-vault search via `vault=@bound`.)
---

Invoke the `read-search` skill.

Required: `query`. Optional: `vault` (default; `@bound` for the vaults this workspace is bound to, in one call; `*` for every reachable vault), `contextLength` (default 100).

In a workspace with a vault binding, `*` is refused by default (search scope `ask`) unless the user has explicitly agreed to search all vaults (the call then carries `confirmAllVaults: true`); the user can allow it without asking (`auto`) or forbid it (`never`): prefer `@bound`.

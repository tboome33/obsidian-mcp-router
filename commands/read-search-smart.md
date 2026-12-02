---
description: Semantic search via Smart Connections embeddings — ranked chunks with cosine scores and breadcrumbs. Use when the query is conceptual (meaning, not literal substring). (Skill `read-search-smart` handles natural-language triggers + pre-req check.)
---

Invoke the `read-search-smart` skill.

Required: `query`. Optional: `vault` (default; `@bound` for the vaults this workspace is bound to, in one call; `*` for every reachable vault), `folders`, `excludeFolders`, `limit` (default 10).

In a workspace with a vault binding, `*` is refused by default (search scope `ask`) unless the user has explicitly agreed to search all vaults (the call then carries `confirmAllVaults: true`); the user can allow it without asking (`auto`) or forbid it (`never`): prefer `@bound`.

Requires the `obsidian-mcp-router-bridge` and `smart-connections` plugins on the target vault.

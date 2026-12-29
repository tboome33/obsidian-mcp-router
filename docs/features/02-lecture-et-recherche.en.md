# 2 · Reading and searching

🇫🇷 [Lire cette page en français](02-lecture-et-recherche.md)

Everything that lets you **explore and read** the content of your vaults without changing anything. This is where every session starts: find out what exists, locate a note, read it.

## `list_vaults` — the starting point of every session

**The need.** Before reading or writing anything, you need to know which vaults exist, which ones are reachable (is Obsidian open? is the REST plugin active?), and which one will be used by default.

**What it does.** Returns the catalog of all configured vaults with, for each one: online/offline state, latency, missing or present API key, and a ready-to-click `obsidian://` link to open the vault. The response also carries the global fields `defaultVault` (the vault that a call without `vault` would resolve to), `lockedTo` (non-null if the router is locked, see [sheet 11](11-securite-et-isolation.en.md)) and `disabled` (the hidden vaults).

**How to use it.**

> "list my vaults", "are my vaults online?" — or `/obsidian-router:discover-list-vaults`

**Good to know.** If the default vault is offline, it is usually because Obsidian is not running on the target machine, or because the Local REST API plugin is disabled there. `list_vaults` is the number one diagnostic reflex.

## `list_files` — exploring the folder tree

**The need.** See what a vault folder contains before deciding what to read, or check where a note was filed.

**What it does.** Lists the files and subfolders of a directory in the vault (or of the root if the directory is omitted).

**How to use it.**

> "list the files in the Sessions folder", "what is in wiki/Decisions?" — or `/obsidian-router:discover-list-files`

```jsonc
{ "vault": "tradingview", "directory": "Sessions" }
```

## `get_file` — reading a whole note

**The need.** Read the full content of a note: the markdown body, but also its frontmatter and its metadata.

**What it does.** Returns the complete file — markdown, parsed frontmatter, metadata — plus a ready-to-paste click-to-open URL (see [sheet 10](10-liens-et-navigation.en.md)) to open the note in Obsidian in one click.

**How to use it.**

> "show me the note Sessions/2026-04-29", "open file X" — or `/obsidian-router:read-get`

```jsonc
{ "vault": "tradingview", "path": "Sessions/2026-04-29.md" }
```

**Good to know.** For a long note, the agent can read only the outline (`outline: true`) or a single section (`section: "<title>"`): see [sheet 15](15-reponses-allegees.en.md).

## `search` — full-text search

**The need.** Find an exact string — a ticker, a proper name, a piece of a command — whatever file it is in.

**What it does.** Substring search across the whole vault, returning each occurrence with its surrounding context (adjustable length). Accepts `vault: "@bound"` to search, in one call, the vaults the workspace is bound to, and `vault: "*"` to search **all** accessible vaults in parallel. In a bound workspace, `"*"` is refused by default (search scope `ask`) as long as the user has not explicitly said yes and the call does not carry `confirmAllVaults: true` (the user can also allow it without being asked each time, or forbid it): the wide search is the exception, not the reflex (details: [sheet 1](01-routage-multi-vault.en.md)).

**How to use it.**

> "find AL2SI in my vault", "grep "money management" in all my vaults" — or `/obsidian-router:read-search`

```jsonc
{ "vault": "tradingview", "query": "AL2SI", "contextLength": 80 }
{ "vault": "@bound", "query": "money management" }
// All accessible vaults, by default (scope `ask`) after an explicit yes from the user in a bound workspace:
{ "vault": "*", "confirmAllVaults": true, "query": "money management" }
```

**Good to know.** This is a **literal** search: it finds what is written exactly as it is. To search by meaning ("my notes on risk management" without those exact words appearing), use `search_smart` below. A response that is too long is split, and says so: [sheet 15](15-reponses-allegees.en.md) explains how to get the rest.

## `search_smart` — semantic search

**The need.** Find notes by their **meaning**, not by their words: *"my break-even and trailing stop rules"* must bring up the right note even if it talks about "securing a position" without ever using those terms.

**What it does.** Queries the embeddings of the Smart Connections plugin and returns excerpts (chunks) ranked by cosine similarity, with the breadcrumb of each excerpt (file → section). You can restrict to certain folders (`folders`), exclude some (`excludeFolders`), limit the number of results, and search semantically across several vaults with `vault: "@bound"` (the vaults of the binding) or, as an exception, `vault: "*"` with `confirmAllVaults: true` (by default, scope `ask`, this needs the user's agreement in a bound workspace).

**How to use it.**

> "find my notes on X", "semantic search on trailing stops" — or `/obsidian-router:read-search-smart`

```jsonc
{
  "vault": "tradingview",
  "query": "break-even and trailing stop rules",
  "folders": ["Formations", "Indicators"],
  "limit": 10
}
```

**Good to know.** Two plugins are required in the target vault: **obsidian-mcp-router-bridge** (which exposes the `/search/smart` route on Local REST API) and **Smart Connections** (the embeddings backend). Without them, the tool explains what is missing. A useful reflex: literal search → `search`; search by meaning → `search_smart`.

### Temporal validity — keep only what applies

**The need.** Some pages are only true for a period: a 2026 price, a procedure valid until a migration, a rule that only takes effect next month. A page can declare this in its frontmatter with `valid_from` and `valid_through` (bounds **included**, see [Dating a piece of knowledge](07-wiki-gestion-de-connaissances.en.md#dating-a-piece-of-knowledge--valid_from-and-valid_through) in sheet 07). `search_smart` can then say where each result stands — and, if asked, return only what applies.

**Two parameters, both optional.**

| parameter | what it is for |
|---|---|
| `asOf` | the **reference day**, as `YYYY-MM-DD`. By default, today in UTC. Resolved **only once** for the whole call, so that two results of the same response are never classified against two different days. An unreadable value makes the call fail rather than silently falling back to today. |
| `validityStates` | the **list of states to keep**, among `in-force`, `not-yet-in-force`, `no-longer-in-force`, `unreadable`. Omitted — or an empty list, which means the same thing — nothing is filtered: each result is simply annotated. |

```jsonc
{
  "vault": "tradingview",
  "query": "break-even rules",
  "validityStates": ["in-force"],
  "asOf": "2026-12-31"
}
```

**Three kinds of result are NEVER discarded**, even when you ask for `["in-force"]`:

| the result… | why it stays |
|---|---|
| declares **no** window | a page that says nothing about how long it lasts does not claim to be out of date. Silence is not a date, and the vast majority of the pages in a vault are in this case. |
| declares an **unreadable** window (`unreadable`) | "I could not read this bound" is not "this bound has passed". Discarding on a doubt would amount to hiding a page because of a typo. |
| **could not be read** (`validityUnverified`) | the page was over budget, unreachable, or its path did not resolve. We do not know, so we do not remove it. |

In other words, the filter only removes what it has **really read** and whose state is **certain** — and that state is not part of the requested list. This is the ground rule of the whole feature: **no page is hidden by default**, and the only way to exclude one is to ask for it explicitly.

**What the response adds.** Two blocks, never one without the other when the filter is requested:

```jsonc
"validitySummary": {
  "asOf": "2026-12-31",        // the day retained, once for the whole call
  "annotatedEntries": 5,        // how many RETURNED results carry a window
  "inspectedPages": 12,         // pages actually read to establish these windows
  "unverifiedPages": 0,         // pages known but not established (budget, reading)
  "budgetExhausted": false,     // was the read cap reached
  "revisionCoherence": "not-verified"
},
"validityFilter": {
  "states": ["in-force"],
  "excludedHits": 20,           // discarded by the FILTER
  "cutByLimit": 0,              // admissible, but cut by `limit`
  "moreCandidates": "unknown"   // are there candidates left unexamined?
}
```

`excludedHits` and `cutByLimit` are named separately on purpose: a short page has two possible causes, and the reader needs to know which one.

`moreCandidates` answers a question of existence, not a count. On the local tier it is `true` or `false`, because the index knows how many chunks were eligible. On the **semantic** tier it is `"unknown"`: Smart Connections does not say how many candidates it had, so claiming "there is nothing else" would be a statement that nothing supports. In fan-out (`vault: "*"`), an unreachable vault makes the overall answer `"unknown"` — **unless another vault already establishes that candidates remain**, in which case the answer is `true`: a question of existence is settled by the first positive answer, and a corpus that nobody has read cannot undo a certainty, only prevent forming a negative one.

**`revisionCoherence` is always `not-verified`**, and that is information, not a defect: the window describes the page as it was **at the time of the query**, not the revision the excerpt was taken from. It is written in every response rather than left to be guessed.

**The semantic tier addresses blocks, not files.** Smart Connections returns paths of the form `Page.md#Title#Subtitle#{1}`: this is not a file, and asking Obsidian for it as is gives a 404. The router therefore extracts the page from it before reading the window — otherwise half of the semantic results would have been reported as "unverifiable" while their page declares its validity perfectly. A visible consequence: twenty excerpts from the same document count as **one** page in `inspectedPages`, and cost **one** read.

**When the path is ambiguous, the router does not guess.** A `#` is legal in a file name and `.md` is legal in a section heading, so a string like `a.md#b.md` designates either a file with that name, or the section `b.md` of the page `a.md` — and nothing in the string allows deciding. In that case the router **reads nothing**: the result is marked `validityUnverified`, therefore annotated with no window and **never discarded by the filter**. You lose the annotation, never the result. This is a deliberate choice: a window attributed to the wrong page could make a result disappear because of a date that does not concern it, which is exactly what this piece of work rules out. The case only occurs on the semantic tier — a path from the local tier comes out of an index built on real file names, so it is exact and read as is.

**`search` does not carry these fields.** Full-text search returns literal occurrences, not pages, and reads no frontmatter; grafting validity onto it would have meant reading one note per occurrence. For a dated search, go through `search_smart`.

## `get_frontmatter` — reading a note's metadata

**The need.** Look up the status, the tags or any property of a note without loading all its content.

**What it does.** Returns the complete frontmatter — or a single key if you name it — with **types preserved**: numbers stay numbers, booleans stay booleans, lists stay lists. No wild conversion into character strings.

**How to use it.**

> "what is the status of note X?", "show the metadata of X" — or `/obsidian-router:read-frontmatter`

**Three states, not two.** An empty frontmatter and an *unreadable* frontmatter both used to return `{}`, and nothing made it possible to tell them apart: "this note declares nothing" and "I did not manage to read what it declares" are nevertheless very different statements about a page. The return therefore carries `frontmatterStatus`:

| value | what it means |
|---|---|
| `absent` | the note does not open with any `---` block — there is nothing to read |
| `ok` | the block was read (including a deliberately empty block) |
| `invalid` | there is indeed a block, and Obsidian's YAML parser got no property out of it |

In the `invalid` case, a `parseError` field names the likely cause and the way to repair it. Obsidian displays these pages with the "Invalid properties" banner.

**Repairing an invalid block is done by a complete rewrite**, with `write_file` and its `ifMatch`. Neither `patch_file` nor `set_frontmatter` can do it: to change a property, the block must first be parsed — that is exactly what the defect prevents, and the call returns a Local REST API error rather than a repair.

**Good to know.** To *change* the frontmatter, see `set_frontmatter` / `merge_frontmatter` in [sheet 3](03-ecriture-et-edition.en.md). On writing, `write_file` and `write_bundle` themselves flag a block that looks malformed (`frontmatterWarning`) — a warning, never a refusal: the detection is heuristic, and blocking a legitimate write would cost more than letting a doubtful case through.

# 7 · Wiki and knowledge management

🇫🇷 [Lire cette page en français](07-wiki-gestion-de-connaissances.md)

The highest layer of the router: turning an Obsidian vault into a **self-maintaining wiki** — a structured knowledge base that the LLM feeds, queries and maintains over the sessions (the "LLM wiki" model popularized by Andrej Karpathy). All the features on this sheet work on this structure.

## The structure: `wiki/` and `wiki-meta/`

Knowledge lives in two separate trees:

- **`wiki/`** — your pages: people, concepts, decisions, references, sessions, projects. This is the content.
- **`wiki-meta/`** — the four scaffolds that make the wiki navigable by an LLM:
  - `catalog.md` — the **catalog** of all pages, organized by folder. The entry point of any search.
  - `journal.md` — the append-only **history**: one line per operation/session, each pointing to the detail.
  - `hot.md` — the **recent context cache**: the last ~10 topics touched, reloaded automatically at the start of each session (through a hook, [sheet 12](12-hooks-et-automatisations.en.md)).
  - `overview.md` — the **executive summary** of the vault: scope and conventions.

This separation ensures that the machinery files never get mixed with your notes.

## Dating a piece of knowledge — `valid_from` and `valid_through`

**The need.** Some pages describe a rule that was not always true and will not stay true: a rate, a rate schedule, a regulatory obligation, an internal procedure. Without a marker, a page that describes a **repealed** rule reads exactly like a rule in force, and an agent applies it.

**What it does.** Two optional fields, at the top level of the frontmatter, as ISO calendar dates:

```yaml
valid_from: 2026-01-01
valid_through: 2026-12-31
```

**Both bounds are inclusive.** A page whose `valid_through` is today still applies today, and stops tomorrow. Only one of the two fields is enough: `valid_from` alone describes a rule that has come into force and is still active, `valid_through` alone a rule with no known start date.

From this, the router derives four states — in force, not yet, no longer, unreadable — and repeats them everywhere it presents a page to an agent: the decision recall, the wiki health check ([`/wiki-lint`](#wiki-lint--the-health-check), Check R), the context pack ([sheet 08](08-graphe-de-connaissances.en.md)) and semantic search ([sheet 02](02-lecture-et-recherche.en.md#temporal-validity--keep-only-what-applies)).

`search_smart` is the **only** one of these read points that can also *filter*: it accepts `validityStates` and then returns only the states requested. This is a deliberate exception, and it stays within the frame set below — the filter has to be requested explicitly, and even when requested it never excludes a page with no window, an unreadable window or a page it could not read.

**Three things these fields do not do.**

- **They do not replace `status`.** An `accepted` decision whose window is closed remains an accepted decision: it has simply stopped applying. The two axes are independent and are shown together.
- **They do not replace `review_after`.** That one means "review me", not "I no longer apply". A page can carry both.
- **They hide nothing on their own.** A page outside its window can still be found, surfaced and read: it is **annotated**, not hidden — including when its window is unreadable, in which case the router says so instead of guessing. No tool removes anything by default; the only possible removal is the one a caller asks `search_smart` for by name, and it never applies to a page with no window, nor to a window whose state is uncertain.

**Nothing is guessed.** No existing page is rewritten, no field is added automatically, and ingestion never derives a period from a publication date. These fields appear only if someone writes them, because the source itself states a period of application.

The installable convention `temporal-validity` describes all of this to an agent that writes in the vault: `/obsidian-router:conventions install temporal-validity`.

## `/wiki` — scaffold the wiki

**The need.** Start from an empty vault (or a messy one) and get a structure that Claude can then maintain on its own.

**What it does.** Creates the four scaffolds of `wiki-meta/`, the `wiki/` structure, and updates the vault's `CLAUDE.md` with the navigation rules — so that every future session knows where to look and where to file.

**How to use it.**

> "scaffold a wiki in this vault", "create my knowledge base" — or `/obsidian-router:wiki`

## `/wiki-ingest` — feed the wiki

**The need.** You come across an article, a PDF, a video that deserves to enter your knowledge base — not as a dead copy and paste, but as **structured, linked** pages.

**What it does.** Reads the source (URL, file or pasted text), extracts the entities and concepts that matter, files them as wiki pages cross-linked with `[[wikilinks]]`, writes the source page with reliable frontmatter (through `extract_page_metadata`, [sheet 6](06-ingestion-web.en.md)), then updates `catalog.md`, `journal.md` and `hot.md` so that future sessions find everything.

**How to use it.**

> "ingest this URL", "absorb this article into the wiki" — or `/obsidian-router:wiki-ingest`

**Good to know.** For a **batch** of sources, a dedicated `wiki-ingest` sub-agent lets you work in parallel: one agent per source, and a single consolidation of `hot.md` at the end (*"ingest all these URLs"*).

## `/wiki-query` — query the wiki (and only the wiki)

**The need.** "What do **my notes** say about X?" — an answer grounded in what you have really filed, without the model making things up or searching the web.

**What it does.** A three-stage RAG over the vault: first `hot.md` (recent context), then `catalog.md` (catalog), then reading the relevant pages — with `search_smart` as support for topics that are found by meaning. The answer cites the pages used. No web request.

**How to use it.**

> "according to my notes, …", "what does my wiki say about X?" — or `/obsidian-router:wiki-query`

## `/save` — archive the current conversation

**The need.** A Claude session has just produced something valuable — a decision, an explanation, a procedure. If nobody archives it, it is lost when the tab is closed.

**What it does.** Files the current conversation (or a specific insight) as a **typed** wiki note: the skill detects whether it is a decision, an answer, a session log, a technique or an ADR, writes the matching frontmatter, places the file in the right folder and updates index/log/hot.

**How to use it.**

> "save this", "archive this conversation", "keep this answer" — or `/obsidian-router:save`

## `/autoresearch` — autonomous web research

**The need.** "Document this topic for me": several hours of web research, sorting and filing that you would like to delegate entirely.

**What it does.** An autonomous loop bounded by a research program: web search → fetching and cleaning the sources (with `defuddle`) → synthesis → filing as wiki pages — then iteration, each round narrowing the gap between what the wiki already knows and what is missing, down to the requested depth.

**How to use it.**

> "do a web search on X and file everything in the wiki", "investigate X online" — or `/obsidian-router:autoresearch`

**Good to know.** The loop costs real tokens. If your "research X" is ambiguous, Claude must ask: answer from the existing wiki → `wiki-query`; go and get **new** material from the web → `autoresearch`.

## Auto-enrichment — the wiki that fills itself

**The need.** The weak point of any knowledge base: we forget to put into it what we learn. The best notes are the ones we never wrote.

**What it does.** Claude proposes (or performs) wiki saves at three natural moments of the conversation: when you **approve** something ("OK", "approved"), when a **result** is obtained (commit pushed, tests green), and at a **change of topic** (checkpoint before moving on to something else). Four modes set the level of autonomy:

| Mode | Behavior | When to choose it |
|---|---|---|
| `ClaudeAsk` (default) | Proposes, always asks for confirmation | Discovering the feature; calibration period; vaults where a false positive is costly. |
| `Hybrid` | Saves the safe items on its own (facts, URLs, preferences); asks for decisions/ADRs/rules | The sweet spot after calibration. |
| `FullAuto` | Saves everything on its own — with an audit log in `journal.md`, a sensitivity filter (never credentials/medical/financial) and a safety cap (goes back to `ClaudeAsk` after 5 saves/session) | Personal journal, family chronicles, long unsupervised sessions. |
| `off` | No suggestions; manual `/save` only | Debugging sessions, sensitive conversations, legal/medical vaults. |

**How to use it.**

> "switch to Hybrid mode", "save everything automatically" (→ FullAuto), "stop saving automatically" (→ off) — or `/obsidian-router:auto-mode <Mode>`, with `--persist` to write it into the workspace's `.env`

**One exception to `--persist`, since v0.89.0.** `FullAuto` is not written into a workspace's `.env`, and is not read back from it either: this mode is a permanent authorization to write into a vault without asking again, and a cloned repository arrives with its `.env`. The mode still applies to the session; for it to survive a restart, it is set in the server declaration on the MCP host side or in the shell. The other three modes are persisted as before.

**Good to know.** The auto-enrichment instruction can live in five places (the vault's CLAUDE.md, Claude Desktop Project instructions, Memory, the global CLAUDE.md, the CLAUDE.md of a repository bound to a vault) — the detailed guide with the boilerplates to copy and paste is in [`docs/auto-enrichment.md`](../auto-enrichment.md).

## `/wiki-lint` — the health check

**The need.** A growing wiki drifts: orphan pages that nothing references, dead wikilinks, a catalog lagging behind reality, incomplete frontmatter.

**What it does.** Scans the wiki and produces a structured report by severity level: orphans, dead links, index drift, missing frontmatter fields, empty sections, outdated claims. **Read-only by default** — fixes are proposed, never applied without your consent.

**How to use it.**

> "lint the wiki", "audit my wiki", "what is broken in the wiki?" — or `/obsidian-router:wiki-lint`

**Good to know.** A `wiki-lint` sub-agent (read-only) can run the diagnosis in a separate context — handy after a big ingestion session. The `--deep` mode relies on the page digests (below).

## `/wiki-refresh-digests` — the per-page summaries

**The need.** Deep analyses (lint `--deep`, graph) need a digest per page — concepts, claims, keywords — without rereading the whole vault every time.

**What it does.** Regenerates the "digest" files associated with each page, consumed by `wiki-lint --deep` and the knowledge graph ([sheet 8](08-graphe-de-connaissances.en.md)).

**How to use it.**

> "refresh the digests", "regenerate the page digests" — or `/obsidian-router:wiki-refresh-digests`

## `/wiki-fold` — compact the history

**The need.** `journal.md` grows without end; after a few months, "what happened recently?" becomes unreadable.

**What it does.** Rolls the log entries into summary pages under `wiki/folds/` — an extractive summary with backlinks to the original entries. The operation is **structurally idempotent**: running the fold again duplicates nothing.

**How to use it.**

> "compact the journal", "summarize this week's wiki activity" — or `/obsidian-router:wiki-fold`

## `/who-is-speaking` — the family vault

**The need.** A single vault shared by a family, where several people talk to the same Claude: a note about Camille must go into Camille's folder, and what concerns everyone into the shared folder.

**What it does.** Identifies who is speaking, from the vault's Members section, so that the [`family-routing`](../conventions/family-routing.en.md) convention files each note in the right place. The save mode is not changed; locking onto the vault is offered, never imposed. The folders are not private: any member can read the whole vault.

**How to use it.**

> "who is speaking?", "this is Camille" — or `/obsidian-router:who-is-speaking`

**Good to know.** For isolation by whole vault (rather than by member), see lock mode on [sheet 11](11-securite-et-isolation.en.md); for attributing writes in a shared deployment, see `OBSIDIAN_ROUTER_USER_ID` on the same sheet.

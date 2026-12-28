# 8 · Knowledge graph

🇫🇷 [Lire cette page en français](08-graphe-de-connaissances.md)

A wiki is pages **and** the links between them. These tools turn this topology into a typed graph, then make use of it: visualize the communities, generate a reading path, ask "what is linked to X?" or "how are A and B related?".

## `build_wiki_graph` — build the graph

**The need.** Obsidian's native graph shows links, but without semantics: you cannot tell a page from a concept in it, or a source from a decision, or see the real groupings in the vault.

**What it does.** Assembles the whole vault into a **typed** knowledge graph (Understand-Anything schema: 21 node types, 35 edge types) and writes it to `wiki-meta/graph/knowledge-graph.json`. The groupings (`layers[]`) are computed by **Louvain** community detection — the real structure of the links, not the table of contents of the index — in a fully deterministic way: same vault, same file byte for byte. The manual taxonomy of `catalog.md` is not lost: it coexists as `topic` nodes (curated) next to the communities (discovered).

**How to use it.**

> "build the wiki graph", "generate the knowledge graph" — or `/obsidian-router:wiki-graph`

**Good to know.** This is the prerequisite for the three query tools below: they read the **persisted** graph, they do not rescan the vault. After a big writing session, run the build again to refresh it. Results carry a `graphAnalyzedAt` so you can judge how fresh they are.

## `build_wiki_tour` — the guided tour

**The need.** Faced with a rich vault (yours after six months, or someone else's): **where to start**? What reading order makes sense?

**What it does.** Generates a teaching-oriented reading path, ordered and deterministic, derived from the topology of the links: the foundational pages first, then what builds on them. Read-only.

**How to use it.**

> "give me a tour of the vault", "where do I start?" — or `/obsidian-router:wiki-tour`

## `get_page_neighbors` — the neighborhood of a page

**The need.** "Which pages are linked to X?" — what X references, and above all what references X (the backlinks), up to a few hops away.

**What it does.** Returns the neighbors of **one** page in the graph: `forward` (the pages it links to), `backward` (the pages that link to it), or both, up to `depth` hops. By default, only page↔page links count (`nodeTypes: ["article"]`); widen the types (`["entity"]`, `["article","topic"]`…) to ask instead "which **concepts** does this page mention?". Results are sorted (distance, then id), capped (`maxNeighbors`, default 50) with a `truncated` flag for hub pages.

**How to use it.**

> "which pages are linked to X?", "show me the backlinks of X" — or `/obsidian-router:wiki-neighbors`

**Good to know.** An **ambiguous** page name (two `notes.md` in two folders) is refused with the list of candidates — never silently resolved to whichever comes first. Read-only.

## `wiki_path` — the path between two pages

**The need.** "How are A and B related?" — two pages that seem to have nothing in common are often connected by a revealing chain of intermediaries.

**What it does.** Finds the **shortest chain of links** between two pages and returns it hop by hop. Two design choices to know about: the traversal is **undirected** (a link read in one direction or the other still connects the two topics), and two unconnected pages are **not an error** — the tool answers `found: false` with `path: null`, because two pages may simply be unrelated. `maxDepth` (default 6) limits the search.

**How to use it.**

> "how are X and Y related?", "path between X and Y" — or `/obsidian-router:wiki-path`

**Good to know.** Widening `nodeTypes` (e.g. `["article","entity","topic"]`) allows paths "connected through a **shared concept**" — often the most interesting answer to "what connects A and B?". Read-only.

## `find_boundary_pages` — the "boundary" pages

**The need.** Some pages are crossroads: everyone points to them, but they stay thin. These are the places where writing pays off the most — but you still need to spot them by something other than instinct.

**What it does.** Ranks pages by **link pressure relative to substance**, with a nudge for age:

```
score = inbound links / (1 + words/100) × (1 + min(age, 365)/365)
```

The score is **inbound links damped by length** — and not, despite the tempting shortcut, "inbound links per 100 words": the `1 +` in the denominator means that an empty page keeps its full count instead of dividing by zero, and that a 100-word page is divided by two rather than left untouched. The whole is multiplied by ×1 (page edited on the day the graph was built, or unknown date) up to ×2 (nothing for a year). Read-only, a single file read, no LLM: **same graph ⇒ same ranking, always** — recency is measured against the graph's own timestamp, not against the clock.

**How to use it.**

> "what should I write about?", "where are the gaps in the wiki?" — or `/obsidian-router:wiki-boundary`

**What the score claims, and what it does not claim.** It **suggests attention**, it does **not** establish importance. A high score says only one thing: many pages point here, and there is not much once you arrive.

**The limit, acknowledged in writing.** "Substance" is a **count of prose words**, and it is a frankly weak proxy: it rewards chatter, punishes density, cannot tell 89 words of real definition from 89 words of redirect text, and counts bilingual FR+EN pages twice. It is shipped as it is rather than as a five-coefficient formula that nobody would know how to tune — with two safeguards that make it usable:

1. **The bias is chosen.** Over-counting substance (code, tables and lists of links count as words) produces false **negatives** — a thin page that is not flagged. Under-counting would produce false **positives** — a healthy page sent back for rework. For a list of suggestions, silence is the cheaper mistake.
2. **The exemption policy weighs more than the formula.** Measured on the router's vault: without exemptions, **12 of the top 20 were `type: redirect`** — all exactly 89 words of the same boilerplate text, thin *by construction*. No refinement of the word count separates them from real content; only the declared `type:` does. `redirect` / `source` / `answer` are therefore excluded by default (the last two reuse verbatim the exemptions of Check A in `wiki-lint`), and **the number of excluded pages is always reported** — a silent exemption would read as "I looked at everything".

**Good to know.** Index pages and hub pages legitimately rise to the top: a page whose job is to point elsewhere is thin by construction, and the score cannot tell that apart from a page thin through neglect. Expecting one or two of them to dismiss at a glance is part of normal operation.

A graph built before this feature carries no measure of substance: the tool **refuses** rather than treating all pages as empty — a ranking by raw inbound links that would look as if it had measured thinness. `graphAnalyzedAt` travels with every answer, because a stale graph ranks pages that may no longer exist.

## `get_wiki_context_pack` — the vault consumable by other agents

**The need.** An agent that is not Claude Code (a script, another LLM, a pipeline) wants to use the vault: it needs **structured** context, not a conversation.

**What it does.** For a given query, returns a structured JSON envelope: `primaryPages` (the central pages), `semanticChunks` (the relevant excerpts), `graphNeighbors` (the graph neighborhood) and `citations` — everything needed to answer while citing sources, in a single programmatic call.

**How to use it.** A direct MCP call from any client — that is precisely its reason for being:

```jsonc
{ "vault": "recherche", "query": "risk management in swing trading" }
```

### Temporal validity — each entry says whether it still applies

A page can declare a period of application with `valid_from` and `valid_through` (see the `temporal-validity` convention). When it does, the corresponding entry carries a `validity` field:

```jsonc
"validity": { "state": "no-longer-in-force", "from": null, "through": "2025-12-31", "asOf": "2026-09-12" }
```

The four states are `in-force`, `not-yet-in-force`, `no-longer-in-force` and `unreadable`. The last one reports a window that the page declares but that nobody can read — a date that does not exist, a bound that is not a string, a period that ends before it starts — and it then carries a `problems` array that names the defect.

**Three rules that do not change.**

- **A page with no window carries nothing.** Not `validity: null`, not an empty state: the field is absent. A page that does not date its content makes no temporal claim, and the envelope does not attribute one to it.
- **This tool annotates, it never filters.** An expired page is exactly as present as a page in force. Filtering by state is a parameter of `search_smart`, never a default behavior, and never here.
- **What could not be verified says so.** An entry whose page could not be read carries `validityUnverified: true` instead of `validity`. It stays in the envelope. Silence is never a "no window" in disguise.

**The `asOf` parameter** sets the reference day (`YYYY-MM-DD`). If omitted, it is the current day in UTC. It is resolved **only once per call**, so two entries of the same answer are never classified as of different days. An unreadable value makes **the call fail** rather than silently falling back to today.

**`validitySummary`, always present at the top level**, says what the call actually looked at:

| Field | What it counts |
|---|---|
| `asOf` | the reference day used |
| `annotatedEntries` | the **returned** entries that carry a window |
| `inspectedPages` | the distinct pages read successfully |
| `unverifiedPages` | the distinct pages the call could not read |
| `budgetExhausted` | true if some entries remained unverified for lack of read budget |
| `revisionCoherence` | always `not-verified` |

That last field deserves a sentence. The window describes the page **as it is read at the time of the request**, whereas an excerpt may come from an earlier revision of the same page. These two things are not compared, and the field says so rather than letting the reader assume it.

**The cost in reads.** The annotation reads the frontmatter of the pages concerned, only once per page and per call, including when three different collections cite the same page. The primary pages are already read and cost nothing more. The chunks are capped by the requested `maxSemanticChunks`. The graph neighbors get a dedicated cap of **50 reads** (`NEIGHBOR_VALIDITY_READS`): it is the only collection that had none, since all the wikilinks of the primary pages are poured into it. Beyond that, the remaining neighbors keep their entry, carry `validityUnverified` and `budgetExhausted` becomes true.

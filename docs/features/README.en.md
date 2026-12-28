# The router's features, explained

🇫🇷 [Lire cette page en français](README.md)

> 🇫🇷 This folder is the **readable** version of the feature documentation. The main [README](../../README.md) lists everything in compact tables — handy as a cheat sheet, but hard to read when you are discovering the project. Here, each feature is explained in prose: **which need it meets, what it concretely does, and how to use it**.

## How to read these sheets

Each category has its own page. Inside it, each feature follows the same structure:

- **The need** — the concrete problem the feature solves, before talking about technology.
- **What it does** — the actual behavior, without needless jargon.
- **How to use it** — the three possible entry points (see below), with examples.
- **Good to know** — prerequisites, known pitfalls, limits. Present only when there is something to know.

## The three ways to invoke any feature

Almost everything the router does is accessible through three equivalent paths — choose the one that comes naturally to you:

1. **In natural language** — you describe what you want to Claude (*"list my vaults"*, *"ingest this URL"*, *"lock onto tradingview"*). Each skill of the plugin documents its trigger phrases in French and in English; this is the recommended way for everyday use.
2. **By slash command** — type `/obsidian-router:` in Claude Code and autocomplete shows the 40+ commands. Useful when you want to be explicit and avoid any ambiguity.
3. **By direct MCP tool call** — the tools (`get_file`, `search_smart`, `write_file`…) can be called from any MCP client, not only Claude Code. The sheets give the JSON shape of the arguments when it is useful.

## The categories

| # | Sheet | What it covers |
|---|---|---|
| 1 | [Multi-vault routing](01-routage-multi-vault.en.md) | The heart of the project: a single MCP server for all your vaults, the `vault` parameter, cross-vault search, default vault resolution, remote vaults. |
| 2 | [Reading and search](02-lecture-et-recherche.en.md) | Explore and read the vaults: list of vaults and files, reading notes, full-text search and semantic search. |
| 3 | [Writing and editing](03-ecriture-et-edition.en.md) | Create, complete, surgically edit, move and delete notes; manage the frontmatter. |
| 4 | [Templates and Obsidian content](04-templates-et-contenu-obsidian.en.md) | Run Templater templates, create visual canvases and databases (.base), "Obsidian-style" markdown. |
| 5 | [Document conversion](05-conversion-de-documents.en.md) | Turn PDF, Word, Excel, PowerPoint, images, audio… into markdown; render the pages of a PDF visually; extract the images of a presentation, attached to their slides. |
| 6 | [Web ingestion](06-ingestion-web.en.md) | Bring the web into the vault: web pages, YouTube videos, git repositories, noise cleanup, metadata, images. |
| 7 | [Wiki and knowledge management](07-wiki-gestion-de-connaissances.en.md) | The self-maintaining "Karpathy-style" wiki: scaffolding, ingestion, querying, saving conversations, autonomous research, auto-enrichment. |
| 8 | [Knowledge graph](08-graphe-de-connaissances.en.md) | Build and query the wiki graph: communities, guided tours, neighbors of a page, path between two pages. |
| 9 | [Export and interoperability](09-export-et-interoperabilite.en.md) | Get knowledge out of the vault: `llms.txt` export, OKF (Open Knowledge Format) bundles, compliance validation. |
| 10 | [Links and navigation](10-liens-et-navigation.en.md) | Links that really open Obsidian: click-to-open, server-side opening, view links and smart links for remote vaults. |
| 11 | [Security and isolation](11-securite-et-isolation.en.md) | Single-vault lock mode, multi-tenant (whitelist, read-only, audit), network guards, **repairing a binding** (what it keeps, and from a terminal) and the accident-prevention gates. |
| 12 | [Hooks and automations](12-hooks-et-automatisations.en.md) | The 11 Claude Code hooks that log, reload context, check links and keep the documentation in sync — automatically. |
| 13 | [Installation and administration](13-installation-et-administration.en.md) | Install the router, create and attach vaults (wizard), diagnose, synchronize the reference vault, conventions, updates, server deployment. |
| 14 | [Hooks guide](14-guide-des-hooks.en.md) | The help for the hooks: the three always active, the eight to enable project by project from the panel, and for each one what it is for, when to enable it and what it does (reads, writes, blocks, network). |
| 15 | [Lighter answers](15-reponses-allegees.en.md) | The "compression" explained simply: what the router removes from its answers, what it never touches, how to get the full version, and the measured gain. |

## Where the information comes from

These sheets are derived from the [README](../../README.md) (EN + FR), the [CHANGELOG](../../CHANGELOG.md) and the skills shipped in [`skills/`](../../skills/). In case of divergence, the CHANGELOG is authoritative — please report the discrepancy. For an ultra-condensed printable format, see the quick reference PDFs: [French](../quick-reference-fr.pdf) · [English](../quick-reference-en.pdf).

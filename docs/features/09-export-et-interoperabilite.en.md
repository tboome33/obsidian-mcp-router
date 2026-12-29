# 9 · Export and interoperability

🇫🇷 [Lire cette page en français](09-export-et-interoperabilite.md)

The knowledge accumulated in a vault must not stay locked in it. These features get it out in standard formats: a single file for LLMs (`llms.txt`), or an **OKF** (Open Knowledge Format, the knowledge exchange format proposed by Google) bundle that can be shared with any compatible agent.

## `/wiki-export` — the vault in a single file

**The need.** Give all the context of a vault to another tool — an LLM without MCP access, a colleague, an online service — without sending it 300 files.

**What it does.** Exports the vault as a single portable file, following the `llms.txt` conventions (the condensed index) or `llms-full.txt` (the full content). The same command can also produce an OKF bundle (see below).

**How to use it.**

> "export the wiki as llms.txt", "export as an OKF bundle" — or `/obsidian-router:wiki-export`

## `/okf-export` — publish an OKF bundle

**The need.** Share **part** of your wiki — a folder, a project — with someone else (human or agent), in a format the recipient can consume without knowing anything about Obsidian or the router.

**What it does.** Exports a subset of the wiki as an **OKF v0.1 bundle** compliant with the spec: slugified file names, links converted to relative links, an index per folder, a compliance self-check before delivery, and an optional accompanying README to guide the agent that will receive the bundle.

**How to use it.**

> "export this folder as an OKF bundle", "publish my wiki as a knowledge bundle" — or `/obsidian-router:okf-export`

**Good to know.** The project's philosophy: OKF is the exchange format **at the edges** — the vault's internal format never migrates. You export to OKF, you import OKF, but your wiki remains your wiki.

## `/okf-check` — validate an OKF bundle

**The need.** Before publishing a bundle (or ingesting someone else's), check that it really respects the format — rather than discovering the problems at the recipient's end.

**What it does.** Validates any bundle — yours or a third party's — against the compliance rules of Open Knowledge Format v0.1, and reports precisely what is wrong. It is one of the first OKF validators in the ecosystem.

**How to use it.**

> "validate this OKF bundle", "is this bundle compliant?" — or `/obsidian-router:okf-check`

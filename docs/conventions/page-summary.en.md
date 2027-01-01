# Summary at the top of the page (`page-summary`) — a short summary at the top of every page, always

🇫🇷 [Lire cette page en français](page-summary.md)

> Every page of the wiki opens with a short summary: what it concludes, and what you will find in it. It is the only convention that is not a choice: it holds in every vault.

**Version 0.141.1 of the router and earlier do not have this rule.** This page describes the version that follows.

## What the convention does, and when it applies

A vault has two kinds of readers: people and agents. The summary serves both. You know at once what the page holds. The assistant knows whether it needs to read all of it.

The summary takes **two to four plain sentences**, right under the title and before the first section. It is written for someone who has read nothing else. In a page with several languages, it opens the section of each language.

The rule covers every page filed under `wiki/`. The files used to navigate or to keep the journal (`index.md`, `catalog.md`, `journal.md`, `log.md`, `hot.md`, `overview.md`), the `CLAUDE.md` instruction files and Excalidraw drawings do not need one.

### Not to be confused with the description

The [page description](description-frontmatter.en.md) is **a single sentence**, kept in the header of the page. It is made for the indexes. The summary is read **on the page itself**. A page can carry both, if the description convention is installed.

## A concrete example

**Before.** The page opens on "## Context", then three paragraphs of history. You have to reach the middle to learn what was decided.

**After.**

```markdown
# Database of the application

We keep SQLite for the desktop application. This page explains
why, and when that will have to change.

## Context
```

## Advantages

- You understand a page in a few seconds, without going through it.
- The assistant reads less text to find the right page.
- Pages stay pleasant to re-read for a person, and not only useful to an agent.

## Drawbacks

- There are a few more sentences to write for each page.
- When the page changes, the summary must change too. An outdated summary misleads the reader.
- The rule cannot be switched off, even in a vault where you find it useless.

## Limits

- The router sees that there is text at the top of the page. It does not know whether that text is a good summary, nor whether it is still right.
- A page without a section counts as its own summary, if it holds at least one sentence of text.
- Your older pages are not rewritten in bulk. Each one gets its summary the day it is changed.

## What the router really checks

- **Before writing.** The router reminds the assistant of the rule, along with the other rules of the vault.
- **When writing.** When the assistant has just written or changed a page, the router looks at whether it opens with text. If there is none, it says so in its answer. It is a warning, not a refusal: the page is written all the same, and it is up to the assistant to add the summary. A list, a table, an image or a line of links does not count as a summary.

A simple addition at the end of a page is not checked, unless it creates the page. When a single call writes more than ten pages, only the first ten are; the answer names the others.

## Install or remove

There is nothing to install or remove. The rule comes from the router, not from the conventions file of the vault.

**In "Memory"**, the vault's **⚙ Conventions** button, it is the first of the list. It is marked **Always on**, with a lock in place of the switch.

See also: [the list of conventions](README.en.md).

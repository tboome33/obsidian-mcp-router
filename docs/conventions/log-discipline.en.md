# Short journal (`log-discipline`) — a short journal, the detail elsewhere

🇫🇷 [Lire cette page en français](log-discipline.md)

> With this convention, the vault journal stays an index of one short entry per step, and the detailed story of each session goes into a separate file, connected by a link.

## What the convention does, and when it applies

Each vault has a **journal**: the file `wiki-meta/journal.md`, where an entry is added at each important step. Without a rule, this file grows fast: each entry becomes several paragraphs, and nobody reads it any more.

The convention separates two things:

- **In the journal**: a dated heading, a one-sentence summary, and a link to the detail. Entries are always added at the end.
- **In the `wiki-meta/Sessions/` folder**: one file per session, with all the detail (what was done, the files touched, the pitfalls met).

The link used is a **wikilink**, the form of link specific to Obsidian, written between double square brackets.

The convention applies each time Claude writes in the journal or summarizes a session.

## A concrete example

**Before.** A journal entry:

```markdown
## 2026-12-16 — import fixed
Three paragraphs in French, three in English, the list of the twelve changed files…
```

**After.** In the journal:

```markdown
## 2026-12-16 — import fixed · [[2026-12-16-import-corrige]]
**FR** — L'import échouait sur les fichiers vides ; c'est réparé.
**EN** — The import failed on empty files; fixed.
```

And the full story of the debugging in `wiki-meta/Sessions/2026-12-16-import-corrige.md`.

## Advantages

- The journal can be read again in a minute: one line per step.
- The detail is not lost, it is one click away.
- The journal stays light enough to be loaded by Claude at no cost.

## Drawbacks

- Two files to write instead of one.
- If the link is forgotten or badly written, the detail becomes hard to find.

## Limits

- The entry template is written for the French-English pair. It does not follow the list of languages declared by the [`languages`](languages.en.md) convention.
- Three kinds of entry coexist in the journal, each with a different shape: the manual entry described here, the line written by the journal automation, and the one from the save command. The convention does not unify them.
- The convention assumes that the journal automation runs. But it is turned off by default (see below).

## What the router really checks

**Nothing checks that a journal entry is short, or that it carries its link.** This point rests on Claude, which follows the instruction.

Two mechanisms touch the journal, without checking the rule:

- A **hook**, that is, a small program that Claude Code runs by itself at precise moments, named `session-auto-journal`. It writes itself a thin line in the journal and a raw file in `Sessions/` at the end of the session. It is **opt-in and turned off by default**: you turn it on project by project, in the vault panel.
- The `/obsidian-router:wiki-lint` command, run on request, reports dates that are out of order or duplicated in the journal. It does not measure the length of entries.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **⚙ Conventions** button, **Short journal**.

**From the vault panel**: **Configuration** tab, **Conventions** section. Tick `log-discipline` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install log-discipline` or `/obsidian-router:conventions remove log-discipline`.

See also: [the list of conventions](README.en.md).

# Headings in order (`heading-hierarchy`) — a readable outline in every page

🇫🇷 [Lire cette page en français](heading-hierarchy.md)

> With this convention, each page has a single main title, then sections and subsections in order, and decision pages also carry required fields.

## What the convention does, and when it applies

In a note, headings have levels: the **H1** is the main title of the page (a line that starts with `#`), the **H2** headings are the sections (`##`), the **H3** headings the subsections (`###`). Obsidian uses them to show the outline of the note and to move around in it.

The convention sets four rules for all pages: a single H1, at the top; H2 headings to divide the body; never a skipped level (no H3 without an H2 above it); and at least two H2 headings as soon as the note goes over about 200 words.

It also sets minimum sections **by page type**: a decision page has "Context", "Decision", "Consequences" and "Alternatives considered"; a procedure page has "Prerequisites", "Steps", "Gotchas".

Finally, for decision pages, it makes some header fields required, including a **status** (proposed, accepted, superseded or rejected) and a **scope** (what the decision applies to).

## A concrete example

**Before.** A note of a whole page, without a single heading, that says somewhere in the middle: "we use SQLite".

**After.**

```markdown
# Database: SQLite

## Context
## Decision
## Consequences
## Alternatives considered
```

With, in the header, `status: proposed` and `scope: desktop application`. You see the outline at a glance, and the "Alternatives considered" section explains why PostgreSQL was ruled out.

## Advantages

- The outline of the note shows in Obsidian; a long page can be scanned quickly.
- Pages of the same type look alike: you know where to look.
- A decision keeps track of what was ruled out, and not only of what was kept.

## Drawbacks

- A small note can end up cut into almost empty sections.
- The required sections by type mean you have to know the list.
- The section is long for Claude to read.

## Limits

- In a vault with several languages, the [`languages`](languages.en.md) convention already uses H2 headings to separate the languages. The two rules overlap, and nothing says which one comes first.
- The expected section names are recognized in French and in English, not in other languages.
- The presence of a section says nothing about its content: an "Alternatives considered" section can be three words long.

## What the router really checks

- **On writing, for decision pages only.** The router checks the page Claude has just written and reports, in its response: a status that is missing or not in the list, a missing scope, a missing "Context", "Decision" or "Consequences" section, a missing "Alternatives considered" section. These are warnings: the page is written anyway, and it is up to Claude to fix it afterwards.
- **On request.** The `/obsidian-router:wiki-lint` command checks the decision pages of the wiki, but **on only some of these rules**: the status, the scope and the links between decisions. It does **not** check for the presence of the "Context", "Decision" and "Consequences" sections: those three are only checked at the time of writing.

**The "Alternatives considered" section is only checked when two conditions are both met.** The page must be a verdict (type `decision` or `adr`): a page of type `decision-input`, which prepares a decision, is not concerned. And the check must have received the text of the page: when the lint reads only the header fields of pages, it says nothing about this section. So a lint with no remark does not prove that the section exists.

The check on writing also has its limits:

- **Depending on the kind of write.** When Claude creates or replaces a single page, the router checks the text Claude sent to it, without reading the vault again. When Claude changes a passage or the header fields, or makes a bundled write, the router reads the page again in the vault. A simple **addition at the end of a page** is not checked.
- **Ten pages per call.** When a single call writes more than ten pages, only the first ten are checked. The response names the others.
- **Five seconds in all.** The router gives itself five seconds for the whole check of one call. Past that delay, the pages already checked keep their result; those that could not be read again are named in the response as "not checked".

**For everything else, the router checks nothing**: the single H1, skipped levels, the 200-word rule and the sections of the other page types rest on Claude, which follows the instruction.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **⚙ Conventions** button, **Headings in order**.

**From the vault panel**: **Configuration** tab, **Conventions** section. Tick `heading-hierarchy` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install heading-hierarchy` or `/obsidian-router:conventions remove heading-hierarchy`.

The warnings on decision pages do not depend on the installation: they stay active after a removal.

See also: [the list of conventions](README.en.md).

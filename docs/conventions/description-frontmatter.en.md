# Page descriptions (`description-frontmatter`) — one sentence that says what you learn from the page

🇫🇷 [Lire cette page en français](description-frontmatter.md)

> With this convention, each wiki page carries a description sentence, stored in its header, that says what the reader learns by opening it.

## What the convention does, and when it applies

Each note can begin with a **frontmatter**: a small block of settings, placed at the very top of the file between two lines of dashes, which tools read without displaying it. This convention asks to put a `description` field there: **a single sentence**, in the main language of the vault, without formatting.

The sentence must say what the page **is or concludes**, not only its subject. It serves the wiki indexes: each folder has an index page that lists its pages, with their description next to the title.

The convention applies to all the pages of the wiki. It explains **how to write** the sentence; the requirement to have a description, for its part, exists even when the convention is not installed.

## A concrete example

**Before.**

```yaml
description: "Search"
```

In the index, the line repeats the title and teaches nothing.

**After.**

```yaml
description: "Decision: search ranks pages with BM25 rather than with embeddings, because it is faster and sufficient at our size."
```

The reader knows, from the index, what was decided and why.

## Advantages

- The indexes become a real map: you choose the right page without opening them all.
- The sentence is written by someone who knows the page, never made by a machine.
- The automatic reminders of decisions and the exports rely on the same sentence.

## Drawbacks

- One more sentence to write, and to keep up to date when the page changes.
- A good sentence takes effort: "what the page concludes" is harder to write than "what it is about".

## Limits

- Nothing judges the **quality** of the sentence. A description empty of meaning ("Note about search") passes all the checks.
- The indexes only cover the pages stored in the `wiki/` folder.
- The convention announces that the tool that regenerates the indexes lists the pages without a description. In the current code, this tool does not return that list; it is the lint, described below, that gives it.

## What the router really checks

- **At the time of writing, for decision pages only.** When Claude writes a page of type decision without a description, the router's answer contains a warning. The page is written anyway: it is a notice, not a refusal. For other page types, there is no warning at the time of writing. A simple addition at the end of a page is not checked, and a call that writes more than ten pages is only checked on the first ten.
- **On request, for all pages.** The command `/obsidian-router:wiki-lint` (an overall check of the wiki) lists the pages without a description. It is a procedure that Claude follows when you run it. It deliberately refuses to fill in the sentence for you.

Outside these two cases, writing the description relies on Claude, which follows the instruction.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **⚙ Conventions** button, **Page descriptions**.

**From the vault panel**: **Configuration** tab, section **Conventions**. Tick `description-frontmatter` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install description-frontmatter` or `/obsidian-router:conventions remove description-frontmatter`.

Removing the convention removes the writing guide. The checks above keep reporting the pages without a description.

See also: [the list of conventions](README.en.md).

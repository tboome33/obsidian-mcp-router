# Origin of the content (`source-type`) — saying where the content of a page comes from

🇫🇷 [Lire cette page en français](source-type.md)

> With this convention, each content page states whether its content is quoted from a source, inferred from a source, or written by Claude without direct support.

## What the convention does, and when it applies

In a wiki written partly by Claude, a sentence can be three very different things: a faithful reuse of a document, a reasonable interpretation, or an idea of Claude's. Without a mark, the reader cannot know which.

The convention asks each content page to carry, in its header (the **frontmatter**, the block of settings placed at the top of the file), a `source_type` field with one of these three values:

| Value | What it means | Confidence on "what does the source say?" |
|---|---|---|
| `extracted` | Taken as is, or nearly, from a source. | High |
| `inferred` | Inferred by Claude from reading the source. | Medium |
| `claude_synthesized` | Written by Claude, without direct textual support. | Low |

When a page mixes several origins, a paragraph can carry its own mark, which takes precedence over that of the page.

When in doubt, the rule asks for the most cautious value.

It applies to content pages: sources, answers, decisions, references, concepts. To say **at which lines** of the source a claim is found, see [`claim-citations`](claim-citations.en.md).

## A concrete example

**Before.** Meeting minutes state: "The budget is approved." Is it a sentence that was spoken, or the conclusion Claude drew from the discussion?

**After.** The page carries `source_type: inferred`, because it is a summary. And the only sentence reused word for word is marked separately:

```markdown
> [!extracted]
> "We approve the budget, but not before January."
```

The reader sees what was said, and what was understood.

## Advantages

- A quotation can be told from an interpretation at a glance.
- When Claude cites a page in an answer, it can recall its level of reliability.
- The "when in doubt, the most cautious" rule avoids false assurance.

## Drawbacks

- One more field to fill in, and a choice to make on each page.
- On a page that mixes origins, marking each paragraph takes care.

## Limits

- The mark describes **the way the text was written**. It proves neither that the source exists, nor that what it says is true.
- `extracted` does not say **which** source the text comes from, or that there is only one.
- The border between "inferred" and "written by Claude" is a judgment; two sessions can decide differently.

## What the router really checks

- **On writing, for decision pages only.** When Claude writes a page of type decision without `source_type`, the router's response reports it: as a warning if the convention is installed in the vault, as a simple piece of information otherwise. The page is written in all cases. A simple addition at the end of a page is not checked, and a call that writes more than ten pages is only checked on the first ten.

For all other page types, **nothing is checked**. And nowhere does the router verify that the chosen value is the right one: it cannot know whether a text is a quotation or an interpretation.

The rest rests on Claude, which follows the instruction, and on the save commands of the router, whose instructions ask to fill in this field.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **Conventions** button, **Origin of the content**.

**From the vault panel**: **Configuration** tab, **Conventions** section. Tick `source-type` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install source-type` or `/obsidian-router:conventions remove source-type`.

Removing the convention does not delete the marks already written in your pages.

See also: [the list of conventions](README.en.md).

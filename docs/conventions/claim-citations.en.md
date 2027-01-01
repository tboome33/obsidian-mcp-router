# Citing the source passages (`claim-citations`) — saying which lines of the source back up a claim

🇫🇷 [Lire cette page en français](claim-citations.md)

> With this convention, a paragraph that relies on a specific passage of a long source ends with a small marker that gives the name of the source file and the line numbers concerned.

## What the convention does, and when it applies

When Claude summarizes a long document in the wiki (an article, a transcript, a code file), the reader cannot check a claim without reading the whole source again. This convention asks for a **citation marker** to be added at the end of the paragraph: the name of the source file, followed by the lines that back up what has just been said.

It applies mostly to sources of more than about a hundred lines. For a short source, or one whose lines are not stable (a web page, for example), the marker cites the file alone, without numbers. And when the whole page is already declared as taken from a single source, the marker is considered unnecessary.

This convention complements [`source-type`](source-type.en.md), which says where a page as a whole comes from.

## A concrete example

**Before.**

```markdown
PKCE replaces the client secret for public applications.
```

The reader has to take the sentence on trust, or read the 300 lines of the guide again.

**After.**

```markdown
PKCE replaces the client secret for public applications. ^[oauth-howto.md:42-58]
```

The reader opens `oauth-howto.md`, goes to lines 42 to 58, and checks in a few seconds.

## Advantages

- A claim becomes quick to check, without reading the whole source again.
- The difference between "it is written there" and "it is an interpretation" becomes visible.
- When in doubt, the rule asks for the most cautious form: cite the file alone rather than invent numbers.

## Drawbacks

- The markers make the text a little heavier.
- They require careful work at the time of writing.
- If the source is modified later, the line numbers may point to another passage.

## Limits

- A marker says **where to look**, not that the passage really says what the page claims. Nobody checks this point for you.
- The numbers refer to the copy of the source stored in the vault. If that copy is a summary and not the original, the lines of the original do not match.
- The convention does not flag the paragraphs that **should** carry a marker and have none.

## What the router really checks

No check is automatic: nothing is triggered when a page is written.

A check exists **on request**. The command `/obsidian-router:wiki-lint` (a "lint" is an overall check of the wiki) contains a step, named *Check H*, which reads the markers again. It reports a source file that cannot be found, a range written backwards (`8-3`), a line zero, or a range that goes past the length of the source. These are warnings, never blocks.

This step is a procedure that Claude follows when you run the lint; it is not a program of the router. It checks the **form** of the marker, not the meaning of the cited passage.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **Conventions** button, **Citing the source passages**.

**From the vault panel**: **Configuration** tab, section **Conventions**. Tick `claim-citations` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install claim-citations` or `/obsidian-router:conventions remove claim-citations`.

Removing the convention does not delete the markers already written in your pages.

See also: [the list of conventions](README.en.md).

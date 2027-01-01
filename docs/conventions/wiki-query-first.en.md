# Searching before answering (`wiki-query-first`) — searching the wiki before answering

🇫🇷 [Lire cette page en français](wiki-query-first.md)

> With this convention, when you ask a substantive question, Claude starts by looking at what the wiki already holds, then answers by citing the notes it found.

## What the convention does, and when it applies

A vault (your folder of Obsidian notes) often already holds the answer: a decision made three months ago, a written procedure, meeting minutes. Without an instruction, Claude answers from general memory, and can contradict what you had decided.

The convention applies in a session opened in a vault, or in a project bound to a vault. For any **substantive question**, Claude must, before answering:

1. read the **catalog** of the vault, the page that lists what exists;
2. open the pages that seem useful;
3. if needed, run a **search by meaning**, which finds notes close to the subject even without the same words;
4. cite in its answer the notes it relies on, with a link.

It does not apply to short replies ("yes", "thank you", "continue"), to commands that start with `/`, or when you say "answer without searching the vault".

## A concrete example

**Before.** You ask: "why did we choose SQLite?". Claude answers with the general advantages of SQLite. That is not the reason you had settled on.

**After.** Claude reads the catalog, opens the decision page "Database: SQLite", and answers: "According to this note, PostgreSQL was ruled out because the application runs without a server", with the link to the note.

## Advantages

- Answers rest on your decisions, not on generalities.
- Work already done is not redone.
- The links let you verify the source in one click.

## Drawbacks

- Each substantive question costs a few more reads, so a little time.
- The section is the longest of the fourteen: it takes up room in what Claude reads at each session.
- If the vault catalog is not up to date, Claude may wrongly conclude that a note does not exist.

## Limits

- What counts as a "substantive question" is a judgment made by Claude.
- The catalog is a map, not always a complete list; a page can exist without appearing in it.
- Finding a note does not guarantee reading it well, or that it is still current.

## What the router really checks

An automation exists, and it is **opt-in, turned off by default**. It is a **hook**: a small program that Claude Code runs by itself at precise moments, and that you turn on project by project in the vault panel.

This hook, `wiki-query-first-nudge`, adds a **reminder** to each of your messages: "search the wiki before answering", with the name of the vault concerned. It stays silent on messages of fewer than twenty characters, on commands that start with `/`, and on replies such as "yes" or "thank you".

It is a reminder, **not a check**: the hook does not look at whether Claude really searched, and it holds back no answer.

The router does, however, apply a real rule on a neighboring point: in a project bound to a vault, a search across **all** vaults at once is refused until you have allowed it.

If the hook is not turned on, the rule rests entirely on Claude, which follows the instruction.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **⚙ Conventions** button, **Searching before answering**.

**From the vault panel**: **Configuration** tab, **Conventions** section. Tick `wiki-query-first` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install wiki-query-first` or `/obsidian-router:conventions remove wiki-query-first`.

The hook is set separately, in the **This workspace’s hooks** section of the same tab.

See also: [the list of conventions](README.en.md).

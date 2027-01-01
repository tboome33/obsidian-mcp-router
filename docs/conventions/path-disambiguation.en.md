# Paths kept apart (`path-disambiguation`) — not confusing the project folder and the vault folder

🇫🇷 [Lire cette page en français](path-disambiguation.md)

> With this convention, before writing the location of a file, Claude first asks itself whether this file belongs to the project or to the vault, and prefers to give a link rather than a guessed location.

## What the convention does, and when it applies

It often happens that a project and its vault (the associated folder of Obsidian notes) have **the same name**, in two different places on the disk. The trap: Claude takes the project folder and sticks onto it a subfolder that exists only in the vault. The result looks like a valid location, but leads nowhere.

The convention applies when the session works in a project **bound** to a vault. It asks Claude, before writing a full location:

1. to decide who the file belongs to: the vault, or the project;
2. to start from the right root, the one the router gives for the vault;
3. when in doubt, to write no location at all, and to give instead a **wikilink** (the Obsidian link, between double square brackets) or a clickable link that opens the note.

## A concrete example

The project is in `D:\Code\Atelier`, the vault in `D:\Notes\Atelier`.

**Before.** Claude writes: "the note is in `D:\Code\Atelier\wiki\Stack\serveur.md`". This file does not exist: the `wiki` folder is only in the vault.

**After.** Claude writes: "the note is here: [[serveur]]", or gives the clickable link returned by the router. If the location is really needed, it starts from the root of the vault: `D:\Notes\Atelier\wiki\Stack\serveur.md`.

## Advantages

- Fewer broken links in answers.
- A wikilink keeps working when the note is moved or renamed.
- The rule fits in three simple questions.

## Drawbacks

- A link sometimes replaces the exact location you would have wanted to copy.
- One more check before each mention of a file.

## Limits

- If two notes in the vault have the same name, a wikilink does not say which one is meant. The convention does not settle this case.
- The router cannot always provide a clickable link; sometimes it returns none.
- The convention is of no use when the session is opened directly in the vault: there is then only one root.

## What the router really checks

The router does not stop Claude from writing a wrong location. Two automations help, and **both are opt-in, turned off by default**. They are **hooks**: small programs that Claude Code runs by itself at precise moments, and that you turn on project by project in the vault panel.

- `wiki-query-first-nudge` adds to each message, in a project bound to a vault, a reminder that contains the **two real roots** (that of the project and that of the vault) and the "wrong / right" example. It is a reminder, not a check: it does not read the answer again. It stays silent on very short messages, on commands that start with `/` and on replies such as "yes" or "thank you".
- `vault-link-linter` reads the answer again at the end and refuses it if it contains certain links to the vault that are not clickable.

If neither of the two is turned on, the rule rests entirely on Claude, which follows the instruction.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **⚙ Conventions** button, **Paths kept apart**.

**From the vault panel**: **Configuration** tab, **Conventions** section. Tick `path-disambiguation` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install path-disambiguation` or `/obsidian-router:conventions remove path-disambiguation`.

Hooks are set separately, in the **This workspace’s hooks** section of the same tab.

See also: [the list of conventions](README.en.md).

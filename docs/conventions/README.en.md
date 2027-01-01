# The router conventions

🇫🇷 [Lire cette page en français](README.md)

> This page lists the router conventions: fourteen that you choose for each vault, and one, coming soon, that will always hold. Each has one line and a link to its detailed sheet.

## What is a convention?

A **vault** is a folder of notes opened in Obsidian. Each vault can hold a **conventions file**, named `CLAUDE.md`, which Claude reads at the start of each session. A **convention** is a section of that file: a paragraph of instructions that tells Claude how to write, file or check the notes of this vault.

So installing a convention means adding its section to the file. Removing it means taking that section out. No note in the vault is touched. A removal also leaves one file in the vault: the backup copy of the conventions file, described further down.

**A convention is an instruction, not a lock.** Claude follows it because it reads it, the way a person follows a house rule. For some conventions, the router adds a real check: a warning at the time of writing, an automatic reminder, or a verification on request. For others, there is no check at all. Each sheet says which of the two cases applies, in the section "What the router really checks".

## The conventions, one per line

All of them are a choice, except one, coming soon: "Summary at the top of the page" will hold in every vault, with nothing to install. Version 0.141.1 and earlier do not have it.

| Convention | What it does, in one line |
|---|---|
| [Enriching the wiki](auto-enrichment.en.md) (`auto-enrichment`) | Claude offers to record in the wiki what is worth keeping from a conversation, according to the chosen mode. |
| [Citing the source passages](claim-citations.en.md) (`claim-citations`) | A claim taken from a long source gives the lines of the source that back it up. |
| [Checking the vault at startup](default-vault-health-check.en.md) (`default-vault-health-check`) | At the start of a session, Claude checks that the vault responds; if not, it says so, with a link to open it. |
| [Page descriptions](description-frontmatter.en.md) (`description-frontmatter`) | Each page carries a "description" sentence that says what you learn from it. |
| [Family notes](family-routing.en.md) (`family-routing`) | For a vault shared by a family: each note goes into the folder of the person it concerns, and nothing sensitive is written without a yes. |
| [Heading hierarchy](heading-hierarchy.en.md) (`heading-hierarchy`) | Each page has a single main title, then sections and subsections in order. |
| [Languages of the vault](languages.en.md) (`languages`) | Declares the languages of the vault; the first one is the main language of the pages. |
| [Short journal](log-discipline.en.md) (`log-discipline`) | The journal stays an index of one line per step; the detail goes into one file per session. |
| [Summary at the top of the page](page-summary.en.md) (`page-summary`) | **Coming soon, always on.** Each page opens with a short summary, for people and for agents alike. |
| [Paths kept apart](path-disambiguation.en.md) (`path-disambiguation`) | Prevents mixing up the project path and the vault path when the two folders have the same name. |
| [Status of the prompts](prompt-status.en.md) (`prompt-status`) | A page of type "prompt" (a work order) carries a status that says where its execution stands. |
| [Following the roadmaps](roadmap-discipline.en.md) (`roadmap-discipline`) | The roadmaps of the vault have a fixed shape, and their checkboxes are ticked as soon as the work is delivered. |
| [Origin of the content](source-type.en.md) (`source-type`) | Each page says where its content comes from: quoted from a source, inferred from it, or written by Claude. |
| [Period of validity](temporal-validity.en.md) (`temporal-validity`) | A page can say from when to when it applies (a rate, a rule, a contract). |
| [Searching before answering](wiki-query-first.en.md) (`wiki-query-first`) | Claude searches the wiki before answering a substantial question. |

## How each sheet is built

All the sheets follow the same plan, so that you find the same information in the same place:

1. what the convention does, and when it applies;
2. a concrete example, before and after;
3. its advantages;
4. its drawbacks;
5. its limits;
6. what the router really checks;
7. how to install or remove it.

## Install or remove a convention

There are two ways to do it, and they give the same result. A third one comes with the new panel.

**From "Memory".** This is the new panel, not in version 0.141.1 or earlier. There, the **Conventions** button of a vault shows one card per convention, with a help text, and a switch for those that are a choice. If you do not have it yet, use one of the two ways below.

**From the vault panel.** Open the **Configuration** tab, section **Conventions**. Each convention has a checkbox: tick it to install, untick it to remove. Nothing is written until you have clicked **Save**; **Cancel** discards your changes.

**From the conversation.** Type `/obsidian-router:conventions install <name>` to install, or `/obsidian-router:conventions remove <name>` to remove. In this case, Claude first shows you the exact text that is about to be added or removed.

One special case: the `languages` convention needs a value (the list of the vault languages). The **Configuration** tab does not ask for it, so in an existing vault it is installed from the conversation. The form that creates a vault, however, does ask for this value. Once installed, you can remove it from the **Configuration** tab, like the others.

### What happens during a removal

Both ways go through the same router tool, which does things in this order:

1. It reads the conventions file and finds the section to remove. If the section is there twice, or if the place where it ends is not certain, it refuses and writes nothing (see further down).
2. It works out the file without the section and checks, still without writing anything, that only this section disappears.
3. It writes a **backup copy** of the whole file, next to it, then reads it back to check that it is identical. Its name looks like `CLAUDE.md.bak-conventions-2026-12-16-143005-3f9a1c0e`: the date, the time, then eight characters drawn at random. Two removals made in the same second therefore have very little chance of aiming at the same name; this is not an absolute guarantee. If the name is already taken, the router does not overwrite it: it draws another one. This copy is never deleted automatically.
4. It writes the file without the section, on one condition: that the file has not changed since step 1.
5. It reads the file back and confirms that the section is gone.

**If the backup copy cannot be confirmed, the conventions file is not modified.** An incomplete or unverified copy may however remain in the vault: the error message says whether that is the case, and under what name.

**A removal needs the router's Obsidian plugin** (`obsidian-mcp-router-bridge`, version 0.7.0 or later), enabled in the vault. It is the one that does step 4 in a single move, inside Obsidian: "write only if the file is still the one I read". Without it, the router would have to read again and then write in two steps, and a change arriving between the two would be overwritten: so it refuses the removal. The file is then not modified, and the backup copy remains. Installation does not require this plugin.

This protection has a limit: it holds between the router's own writes. If you are typing in that same file in Obsidian at the very moment of the removal, what you type can still be lost. The backup copy contains the file as the router read it, not what you typed afterwards.

**If the router says that the end of the section is "in doubt".** This happens when the section contains a code block whose opening or closing line is shifted by spaces. The router then reads the file in two ways, and the two readings do not put the end of the section in the same place. It refuses to cut rather than take away the next section or leave a piece of the convention. The message names the lines concerned. Put the closing line of the block back at the start of its line, or remove the section by hand in Obsidian.

**Be careful if you have edited a section by hand.** Removing a convention takes out its whole section, including what you added to it. That is what the backup copy is for: it contains the file as it was just before.

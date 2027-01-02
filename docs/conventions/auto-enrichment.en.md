# Enriching the wiki (`auto-enrichment`) — offering to record what is worth keeping

🇫🇷 [Lire cette page en français](auto-enrichment.md)

> With this convention, Claude spots during the conversation what deserves to be kept (a decision, a preference, a result) and offers to record it in the wiki, or records it itself, according to the mode you have chosen.

## What the convention does, and when it applies

Without an instruction, Claude only writes in the vault (your folder of Obsidian notes) if you ask it to. This convention asks it to pay attention at three moments: when you approve something ("yes, let's go with that"), when an action succeeds (a test passes, a file is created), and when the conversation changes subject.

What it does at those moments depends on the **mode**, a setting with four values:

- **With confirmation** (`ClaudeAsk`): Claude offers, you always confirm. This is the cautious mode.
- **Hybrid** (`Hybrid`): Claude records low-stakes items on its own, and asks for the rest.
- **Automatic write** (`FullAuto`): Claude records almost everything on its own, with a few safeguards. This mode is set for the whole computer; the panel does not offer it.
- **Off** (`off`): no offers; only your explicit requests count.

These are the names of the new panel. In the vault panel, the former one, "With confirmation" is shown as **Ask**, and automatic write only appears under its name `FullAuto`.

The convention applies only if the session is bound to this vault, and as long as you have not said "no notes this time".

### Not to be confused with the vault's write right

The new panel shows two settings that use almost the same words. They answer two different questions:

| | The vault's right | "Enriching the wiki" |
|---|---|---|
| The question | **May** the assistant write in this vault? | Does the assistant **think by itself** of noting what matters? |
| Where to set it | The right's icon, on the vault's tile | The convention in **Conventions**, its mode in the **Settings** (the gear), **This workspace** tab |
| What it covers | Everything it writes, even at your request | Only what it offers by itself |

**The right always comes first.** It is the vault's door: closed, nothing goes in. The convention says whether the assistant thinks of bringing something.

- **Read-only** vault, convention on: nothing is written.
- **Write on request** right, **automatic write** mode: the assistant thinks of noting by itself, but asks for your yes before writing.
- **Automatic write** right, **write on request** mode: it could write alone, but first offers what it spotted by itself.
- **Automatic write** right, convention off: it writes when you ask, and offers nothing.

The panel does not offer the **automatic write** mode: ask for it in the chat, it holds for that session.

## A concrete example

**Before.** You decide with Claude to keep SQLite rather than PostgreSQL. The conversation goes on, the session closes. A month later, nobody can find why this choice was made.

**After, in `Hybrid` mode.** When you say "OK, we keep SQLite", Claude quietly notes the item at the end of its answer. When the subject changes, it shows you a short summary: the fact "the build passes" is recorded on its own, the decision "SQLite rather than PostgreSQL" waits for your approval.

## Advantages

- Decisions are noted at the time they are made, not rebuilt from memory later.
- You choose the level of autonomy, and you can change it during the session.
- The `off` mode stops everything with one word, without removing the convention.

## Drawbacks

- The offers sometimes interrupt the flow of work.
- In `FullAuto` mode, the wiki can fill up with notes of little value.
- The section is long: it takes up room in what Claude reads at each session.

## Limits

- What Claude judges "worth keeping" or "sensitive" is a judgment, not a calculation. Two sessions can decide differently.
- The safeguards described in the convention (do not offer too often, limit the number of recordings) are instructions: nothing counts them in Claude's place.

## What the router really checks

The router does only one thing: it **remembers the mode** and passes it on to Claude. It also refuses to let a project file turn on `FullAuto` by itself, because a file can arrive with a repository copied from elsewhere.

Everything else relies on Claude. The router does not filter what is recorded, does not check that Claude asked for your approval, and does not limit the number of notes. The code says so itself: the change of behavior happens in Claude's reasoning, the router only keeps track of the mode and exposes it.

## Install or remove

**From "Memory"** (the new panel, since version 0.142.0): the vault's **Conventions** button, **Enriching the wiki**.

**From the vault panel**: **Configuration** tab, section **Conventions**. Tick `auto-enrichment` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install auto-enrichment` or `/obsidian-router:conventions remove auto-enrichment`.

To change only the mode, without touching the convention: `/obsidian-router:auto-mode <mode>`.

See also: [the list of conventions](README.en.md).

# Checking the vault at the start (`default-vault-health-check`) — checking that the vault responds before writing to it

🇫🇷 [Lire cette page en français](default-vault-health-check.md)

> With this convention, Claude checks at the start of the session that the default vault is open and reachable; if it is not, it tells you plainly and gives you a link to open it.

## What the convention does, and when it applies

The router talks to a vault (your folder of notes) through Obsidian: if Obsidian is closed, the vault does not respond. Without this convention, you find out at the worst moment: you ask for a note, and you get a network error that makes no sense.

This convention asks Claude to put the question to the router **before** the first read or write: "does the default vault respond?". The **default vault** is the one the session uses when you do not name any.

- If it responds, Claude says nothing and carries on.
- If it does not respond, Claude explains the situation in plain language, offers a link that opens Obsidian on this vault, and waits.

The convention also asks, when a call to the router fails during the session, **not to work around** the problem by modifying the vault files directly on disk.

## A concrete example

**Before.** You write "create a note about the meeting". Claude tries to write, and the answer is: `ECONNREFUSED 127.0.0.1:27124`.

**After.** Right at the start of the session, Claude writes: "The Robert vault is not reachable. Obsidian is probably closed. Click here to open it, or tell me to use another vault." You open Obsidian, and the work resumes.

## Advantages

- The problem is announced early, in clear words and with something to do.
- Claude does not attempt a write that is bound to fail.
- The vault files are not modified outside Obsidian, which avoids damaged notes.

## Drawbacks

- One more check at each session start.
- A warning message can interrupt work that did not need the vault.
- The section is long for Claude to read.

## Limits

- The convention looks at the **default** vault. If you work on another vault, which you named yourself, its own state is not covered by this check.
- "Does not respond" has several possible causes: Obsidian closed, plugin disabled, access key refused. The "open Obsidian" link only fixes the first one.
- The check is made once. If Obsidian closes afterwards, the warning does not come back by itself.

## What the router really checks

The router **provides the information**: when Claude asks it for the list of vaults, the answer says whether the default vault responds, and gives the link to open it.

The router **does not force** Claude to ask the question, or to warn you. None of its automatic mechanisms is triggered before a tool call, so nothing can hold back a write as long as the check has not happened. If the vault is closed, the write simply fails, with the original network error.

Warning early and plainly therefore relies entirely on Claude, which follows the instruction.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **⚙ Conventions** button, **Checking the vault at the start**.

**From the vault panel**: **Configuration** tab, section **Conventions**. Tick `default-vault-health-check` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install default-vault-health-check` or `/obsidian-router:conventions remove default-vault-health-check`.

See also: [the list of conventions](README.en.md).

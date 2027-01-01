# Status of the prompts (`prompt-status`) — saying where a work order stands

🇫🇷 [Lire cette page en français](prompt-status.md)

> With this convention, a page of type "prompt" carries a status that says whether the work order is being written, ready, being executed, executed or abandoned.

## What the convention does, and when it applies

In a vault, a **page of type prompt** is a **work order**: a complete text, written to be pasted into a new Claude session that will execute it. It is not a proposal to accept or refuse.

The convention asks each of these pages to carry, in its header (the **frontmatter**, the block of settings placed at the top of the file), a `status` field with one of these five values:

| Value | What it means | What to do |
|---|---|---|
| `draft` | The order is still being written. | Do not execute it. |
| `ready` | The order is finished and can be launched. | It is the only state that invites you to execute it. |
| `in-progress` | A session is executing it right now. | Do not launch a second one. |
| `executed` | It has been executed and delivered. | Read it for the history, do not launch it again. |
| `abandoned` | It will not be executed. | Read it to understand why. |

The status describes **the execution**, not the writing. An executed or abandoned page is kept, with a short note that says what happened.

The convention applies only to pages of type prompt.

## A concrete example

**Before.** A page "Migrate the notes to the new format" without a status. Three weeks later, a new session finds it, believes it is still to be done, and launches again a migration that was already delivered.

**After.** The page carries `status: executed`, and a note at the top: "Executed on 2 December, see the session report". The new session reads the result instead of redoing the work.

## Advantages

- Work already delivered is not redone by mistake.
- Two sessions avoid launching the same order at the same time.
- The history is kept: you know what was done, and why something was abandoned.

## Drawbacks

- The status has to be updated at three moments: before starting, at the end, and in case of abandonment. One omission is enough to make it wrong.
- Closed pages stay in the wiki and in search results.

## Limits

- **A status is not a lock.** If two sessions read `ready` at the same instant, nothing stops them from both starting.
- The convention does not say what to do with a session interrupted in the middle of the work, which leaves the page as `in-progress`.
- The status says that the order was executed, not that the result is good.

## What the router really checks

A check exists **on request** only. The `/obsidian-router:wiki-lint` command (an overall check of the wiki) contains a step, named *Check P*, which reports a page of type prompt without a status, or with a value outside the five. When the value is a known old spelling, it proposes the replacement. These are warnings.

This check verifies the **value**, nothing else. It verifies neither the move from one status to another, nor that an order marked "executed" was really delivered, nor the presence of the result note.

**Nothing is checked at the time of writing**, and nothing stops a session from executing a page that is not `ready`. Reading the status before acting, and updating it, rests on Claude, which follows the instruction.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **Conventions** button, **Status of the prompts**.

**From the vault panel**: **Configuration** tab, **Conventions** section. Tick `prompt-status` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install prompt-status` or `/obsidian-router:conventions remove prompt-status`.

See also: [the list of conventions](README.en.md).

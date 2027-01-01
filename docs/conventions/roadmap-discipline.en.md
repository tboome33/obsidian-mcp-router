# Roadmaps kept up to date (`roadmap-discipline`) — roadmaps filed in the vault and kept up to date

🇫🇷 [Lire cette page en français](roadmap-discipline.md)

> With this convention, a roadmap asked of Claude is created in the vault with a fixed shape, and its boxes are ticked as soon as the matching work is delivered.

## What the convention does, and when it applies

A **roadmap** is a plan divided into phases, where each task is a checkbox. The usual problem: the work moves forward, but nobody ticks the boxes, and the roadmap ends up lying about the state of the project.

The convention covers three moments.

**When you ask for a roadmap.** Claude creates it **in the vault** (your folder of notes), never only in the conversation. It has a title, a legend, phases, checkboxes, and a final section that says where to start.

**When a piece of work is delivered.** Claude ticks the box, adds a short note (date, version), updates the date of the page and the "what to continue with" section.

**Before announcing "the phase is finished".** Claude reads the roadmap again to check that all the boxes of the phase are indeed ticked.

A readability rule is added: **never strike through** the text of a delivered task. The ticked box is enough, and the text stays readable.

## A concrete example

**Before.** The import is delivered on Tuesday. The roadmap still says:

```markdown
- [ ] File import
- [ ] File export
```

**After.**

```markdown
- [x] File import
  *Delivered on 2026-12-16, version 1.4.0.*
- [ ] File export
```

The phase is not marked "delivered", since the export is still to be done.

## Advantages

- The roadmap tells the real state of the project, for you as for the next session.
- All the roadmaps of the vault have the same shape.
- The history stays readable, with no struck-through text.

## Drawbacks

- Each delivery asks for several small updates: the box, the note, the date, what comes next.
- The imposed shape is heavy for a small plan of three lines.

## Limits

- **A ticked box is not proof of delivery.** It is a statement: it is worth what the attention of the person who ticks it is worth.
- The template asks for journal updates in two languages, French and English, without taking into account the languages declared by the [`languages`](languages.en.md) convention.
- The convention does not say precisely which vault to choose when several are possible; when in doubt, Claude must ask you.

## What the router really checks

**Nothing.** No automation of the router reviews a roadmap in the vault, compares its boxes with the work actually done, or holds back the "phase finished" announcement while boxes remain empty.

The router only provides the tools to read and change the page. Creating the roadmap in the right place, ticking the boxes and reading again before announcing the end of a phase rest entirely on Claude, which follows the instruction.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **⚙ Conventions** button, **Roadmaps kept up to date**.

**From the vault panel**: **Configuration** tab, **Conventions** section. Tick `roadmap-discipline` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install roadmap-discipline` or `/obsidian-router:conventions remove roadmap-discipline`.

Removing the convention does not change the roadmaps already written.

See also: [the list of conventions](README.en.md).

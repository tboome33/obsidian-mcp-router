# Period of validity (`temporal-validity`) — saying from when to when a page applies

🇫🇷 [Lire cette page en français](temporal-validity.md)

> With this convention, a page can declare the first and last day on which what it describes applies, so that an out-of-date rule is not taken for a rule in force.

## What the convention does, and when it applies

Some knowledge is only true for a time: a VAT rate, a price, a contract clause. Without any indication, a page that describes last year's price looks exactly like the one that describes the current price.

The convention adds two **optional** fields in the header of the page (the **frontmatter**, the block of settings placed at the top of the file):

```yaml
valid_from: 2026-01-01      # first day on which the page applies, included
valid_through: 2026-12-31   # last day on which it applies, included
```

The rules are simple: the two fields are independent (you may set just one of them, or both); both days are **included**; the date is written year-month-day, and the day must exist.

On a given date, a page that declares a period is in one of these four states: **not yet in force**, **in force**, **no longer in force**, or **unreadable** (the date is badly written). A page without a period has no state.

Nothing is ever hidden because of its state: a repealed rule remains useful knowledge. And a period is set **only if the source itself gives the dates**: none must be invented.

## A concrete example

**Before.** Two pages "Subscription price", one from 2025, the other from 2026. A search returns both, with no distinction.

**After.** The 2025 page carries `valid_through: 2025-12-31`. On 31 December 2025, it is still "in force". On 1 January 2026, it becomes "no longer in force": it can still be found, but it is announced as historical.

## Advantages

- An old rule can still be consulted without passing for current.
- A badly written date is reported, instead of silently making the page permanent.
- The convention is optional page by page: it costs nothing where it is not used.

## Drawbacks

- You have to remember to set the dates when writing the page.
- A page can declare only **one** period; a rule that applies over two separate periods cannot be expressed.

## Limits

- No check can report a page that **should** carry a period and has none: nothing knows that a page is regulatory.
- The check verifies that the dates are readable and consistent, not that they are **right** with respect to the source.
- "Today" is counted in universal time (UTC), which can shift the change of state by a few hours compared with your time zone.
- Only search by meaning annotates the state of pages. Plain text search does not.

## What the router really checks

Here, the router does real work, by program.

- **In search by meaning.** Each result that declares a period comes with its state. Results are only filtered by state if the request says so.
- **On request.** The `/obsidian-router:wiki-lint` command (an overall check of the wiki) contains a step, named *Check R*, which relies on a program of the router. It reports a period written backwards, an unreadable date, a page not yet in force and a page that is no longer in force. It fixes nothing by itself.

On the other hand, **the router checks nothing at the time the page is written**, and it cannot verify that a date really comes from the source. Setting a period when it is needed, and only when the source gives it, rests on Claude, which follows the instruction.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **Conventions** button, **Period of validity**.

**From the vault panel**: **Configuration** tab, **Conventions** section. Tick `temporal-validity` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install temporal-validity` or `/obsidian-router:conventions remove temporal-validity`.

Removing the convention does not remove the dates already written, and search keeps reading them.

See also: [the list of conventions](README.en.md).

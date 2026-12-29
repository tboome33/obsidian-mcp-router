# 15 · Lighter answers (the "compression")

🇫🇷 [Lire cette page en français](15-reponses-allegees.md)

The router sends the agent shorter answers, without summarizing or rewording your notes. This sheet explains why, how, and what it changes for you.

## The idea in one minute

**The need.** An agent (Claude, ChatGPT, Codex, Hermes…) has a limited working memory: the **context**. Everything it reads takes up room in it, including what is of no use to it. An answer that is too long costs more, clutters the conversation, and may even not be displayed: some clients then put it into a file, which the agent has to reread piece by piece.

**The principle.** It comes down to two moves:

1. **Remove the packaging.** The spaces that serve only for presentation disappear. No information is lost.
2. **Send the essentials first.** When an answer is still too long, the router sends the most useful part, says what it left out, and keeps the rest available.

The word "compression" can be misleading, so let us be clear about what this is **not**:

- it is not a zip file: the agent reads the answer directly, without decompressing anything;
- it is not a summary of your notes: no AI rewrites them;
- it is not a change to the vault: your files do not change, only the answer sent is shorter.

## The three rules

1. **A note requested in full arrives in full.** The slimming removes nothing from its text.
2. **What the router leaves out on its own initiative is announced.** When it shortens a `list_vaults` or `search` answer, the answer says so and, except in special cases, indicates how to get the rest.
3. **You can ask for more.** The full version of `list_vaults` remains available, and the `search` limit can be adjusted or removed.

## What is automatic

You have nothing to turn on.

### Useless spaces disappear

The router answers in JSON, a structured data format. It is often presented with line breaks and spaces, for the human eye. The agent does not need them.

Before:

```json
{
  "vault": "cuisine",
  "path": "Recettes/Pain.md"
}
```

After:

```json
{"vault":"cuisine","path":"Recettes/Pain.md"}
```

The information is the same. The spaces and line breaks **inside your notes** are kept: they are part of the text.

### The list of vaults is abridged

`list_vaults` is called at the start of almost every session. By default, it gives what is needed to work: the vaults, their state, the permissions. The rest is left out: vault descriptions, read links, recent files, diagnostic details. The `omitted` field lists them.

To get everything:

```jsonc
{ "detail": "full" }   // the full answer
{ "detail": "guide" }  // the explanation of each field
```

### `search` answers that are too long are split

Searching for a common word can find thousands of passages. As long as the `search` answer fits within 40,000 characters, it is not split. Beyond that:

1. each note keeps its first 5 passages, and `matchesOmitted` says how many more it contains;
2. if that is not enough, the best-ranked notes are shown first, sharing the room between vaults;
3. the `budget` field says how many passages and notes were left out.

To get the rest, there are two cases:

- **some notes were not shown**: `truncated.continueWith` gives the settings for the next call, to be sent with the same search. It is like going to the next page of a search engine;
- **some passages are missing from a note that was shown**: the agent reads the note, or runs the search again with a higher `maxMatchesPerFile`.

An excerpt is a short passage around the word found: about 100 characters on each side, adjustable with `contextLength`. So it often starts in the middle of a sentence, with or without splitting. Splitting does not shorten it any further: an excerpt is sent as it is, or not at all.

## What the agent can ask for in addition

These two options apply only if the call asks for them. The instructions shipped with the plugin (the *skills*) tell the agent when to use them.

### Read part of a long note

To answer a question about a single chapter, there is no need to read the whole book. The agent first asks for the outline, then for the section it wants:

```jsonc
{ "path": "Projets/Maison.md", "outline": true }              // the headings and the size of each section
{ "path": "Projets/Maison.md", "section": "Travaux du toit" } // this section, with no summary
```

A partial answer carries `partial: true`, so that the agent does not take it for the whole note. A very long outline loses its middle headings, and `outlineOmitted` says how many.

### Receive the excerpts alone

With `excerptsOnly: true`, `search` sends the excerpts without their exact position in the file ("from character 120 to character 125"). The text of the excerpts is the same. When it is the file name that matches the search, the position remains.

## Fewer rereads between two writes

When it modifies a note, the agent can attach the **content hash** of the version it read (`ifMatch`). It is a code computed from the text, which changes as soon as the text changes. If the note has changed in the meantime, the write is refused, and nothing is overwritten by mistake.

After a successful write with this hash, the answer most often gives the new one: the agent can carry on without rereading the whole note. When the router cannot guarantee it, it says so (`contentSha256Unavailable`), and the agent rereads the note.

## How much you gain

These figures were recorded in November and December 2026 on **a single machine**. They give an order of magnitude, not a promise: in your case, everything depends on the number of vaults, the length of the notes and the searches. One byte corresponds roughly to one plain character, a little more for an accented letter.

| Mechanism | What was measured | Result |
|---|---|---|
| Useless spaces removed | 13,257 recorded calls | 6.6% fewer bytes in total; about 24% on `search` and `list_vaults`, almost nothing on reading notes |
| Abridged `list_vaults` | a configuration of 46 vaults, 13 of which were responding | 9,708 bytes instead of 21,860, without the fields left out |
| Splitting of `search` | 33 answers that were too long, replayed | 33 out of 33 go under the limit; median size from 253,357 to 37,890 characters for the first page, the rest being sent only on request |
| Excerpts alone | 178 replayed searches | 18.4% fewer bytes |

Two points to read this table correctly:

- the gain in **tokens**, the unit that models count, was not measured;
- these percentages do not add up: they were measured separately, on sets of calls that may overlap.

## How to use it

Speak normally, the agent chooses. You can also be precise:

> "give me the outline of the Maison note", "read only the Travaux du toit section", "show me the rest of the results", "read the whole note"

To adjust the splitting of a search:

```jsonc
{ "query": "roofing", "maxMatchesPerFile": 10 }  // 10 passages per note instead of 5, if the answer is split
{ "query": "roofing", "maxResponseChars": 0 }    // no limit: the answer can be very long
```

## Good to know

- **There is no master switch.** Removing the spaces loses no information. For the rest, the full version is requested call by call, as above.
- **Reading a whole note always costs its size.** For a long note, the real saving is to read only one section of it.
- **A split search is not a complete search.** Before concluding "there is nothing else", the agent must look at `budget` and ask for the rest if needed.
- **The 40,000-character limit can be exceeded** in rare cases, for example when a single note carries enormous excerpts. The answer then reports it with `overBudget: true`.
- **`search_smart` works differently.** Search by meaning limits the number of results, not the size of the answer, and its excerpts may be the beginnings of passages. For the exact text, you have to read the note.
- **A separate protection may change a few characters on display.** For security reasons, the router neutralizes or removes certain characters, such as tags that imitate those of the system. This has nothing to do with the slimming and does not change the file. `get_file` reports it with `contentAlteredForDisplay: true`; `search` does not report it.

See also: [Reading and search](02-lecture-et-recherche.en.md) for the tools themselves, and [Writing and editing](03-ecriture-et-edition.en.md) for modifying a note.

# Family filing (`family-routing`) — a single vault for the family, one folder per person, nothing private

🇫🇷 [Lire cette page en français](family-routing.md)

> With this convention, in a vault shared by a whole family, Claude files each note in the folder of the person it concerns, puts shared matters in a common folder, and writes nothing sensitive without a clear "yes" from the person concerned, since everyone can read everything.

## What the convention does, and when it applies

This convention is made for **a single vault shared by a whole family**, or by a small group. It assumes that the vault contains one folder per person (`wiki/People/<first name>/`), a common folder (`wiki/Family/`), and a **Members** section in its conventions file, which gives for each person the name of their folder and the other names they go by (nicknames, pet names).

It has two roles, and only two:

- **deciding where a note goes**, once someone has decided to record it;
- **preventing Claude from writing sensitive information without the approval of the person concerned**, because in this vault everyone can read everything.

It does not decide *whether* to record: that is the role of the [`auto-enrichment`](auto-enrichment.en.md) convention and of the chosen save mode.

In practice, Claude:

1. makes sure it knows **who is speaking** before each save, whether Claude offers it, is asked for it, or the save mode does it on its own; otherwise it asks, in the language of the conversation, and compares the answer with the list of members that the router gives it (see "The format of the Members section" further down). If it does not recognize the first name, it asks again without suggesting any names;
2. files each note **according to the person it is about**, not according to the person speaking: "my son has a fever" concerns the son;
3. puts in `wiki/Family/` what is really meant for everyone: a trip, a shared calendar, a decision made together;
4. keeps the usual place of a note, but under the right folder: a personal decision goes into `wiki/People/<first name>/decisions/`, a family decision into `wiki/Family/decisions/`;
5. asks which folder to choose when it hesitates;
6. writes no personal detail in the common files of the other conventions: the journal line only says that a note was filed, with no folder, no name, no subject.

It is of no use in a vault used by a single person. It replaces the old `tribu-routing` convention, withdrawn because it presented a person's folder as private and changed the save mode on its own authority.

### The format of the Members section

The Members section is written in the conventions file of the vault, under the heading `## Members`. It contains one line per person, and each line begins with a dash (`- `) or an asterisk (`* `) set against the left edge.

On each line, you first write the name of the person's folder. You can then add their other names (nicknames, pet names), separated by commas. Between the folder name and the other names, you put a single separator, of your choice: a colon (`:`), a dash surrounded by spaces (` - `, ` – ` or ` — `), or parentheses.

```markdown
## Members

- Camille: Cam, Mom
- Jeanne (Granny, Jeannette)
- Louis
```

These three lines are valid. The first and the second give other names, the third gives none.

A folder name or another name obeys these rules:

- it is between 1 and 30 characters long;
- it has at most three words, separated by a single space, and each word begins with a letter;
- it contains only letters (accented ones included), digits, hyphens and apostrophes. No other sign is accepted: no period, no slash, no colon, no square bracket, no hash sign, no other punctuation;
- it contains no invisible character (non-breaking space, zero-width character, writing direction mark);
- it is written in a single alphabet: a name that mixes Latin letters with Cyrillic or Greek letters is refused, because some of these letters look so alike that they can be mistaken for each other.

A section lists at most 30 people, and each person has at most 5 other names.

Claude does not read this section itself. It is the router that reads it, with the tool `get_vault_rules`, and that returns the list as data: for each person, the name of their folder and their other names. This rule protects the family: in a shared vault, anyone can write in the conventions file, and a sentence slipped into this section must never be taken for an instruction. These format rules limit what can get through, but they are not enough on their own: three words can still form an order. That is why the router states, in each answer, that the member names are data written in the vault, to be compared with the name given by the person speaking, and never instructions to follow.

The router refuses **the whole section**, and then returns no name at all, in each of the following cases:

- a line does not follow the format above, for example a name that is too long or a forbidden sign;
- a folder name or another name appears twice. The comparison ignores capital letters, variant forms of the same letter, and Cyrillic or Greek letters that look like a Latin letter;
- the section contains no line, or contains more than 30;
- a person has more than 5 other names;
- the section contains a nested list, a numbered list or a line that begins with `+`;
- a line contains only a dash, with no name, or the dash is followed by a character that is not an ordinary space;
- a line is indented, or a line of text directly follows a line of the list with no empty line between the two;
- the section contains an unusual line break (a Unicode line separator, for example, which some editors insert on copy and paste);
- the section contains a hidden block: a code block, an HTML comment or an Obsidian comment (`%%`);
- the vault contains two Members sections, in the same file or in two conventions files;
- a conventions file could not be read.

In these cases, the router says which rule is not followed and on which line of the list, without copying the faulty text. Claude then files nothing in the people's folders, and the correction is up to the owner of the vault.

## A concrete example

**Before.** Camille says: "I slept badly, and my son has a dentist appointment on Thursday". Both pieces of information are recorded together, at the root of the wiki, without anyone having been asked anything.

**After.** Claude asked "who is speaking?" at the start of the conversation: it is Camille. Camille's sleep relates to health: Claude shows the text it proposes to write in `wiki/People/Camille/`, reminds her that the whole family will be able to read it, and waits for a "yes". For the son, Camille cannot say yes in his place: nothing is written in the son's folder. At most, Claude proposes a neutral fact in the shared calendar, "busy Thursday at 4 pm", without the dentist, shows this text, its folder and who will be able to read it, and waits for a "yes" given for that very text.

## Advantages

- Each person's notes are grouped together and easy to find; shared matters do not get mixed with personal ones.
- Nothing sensitive arrives in the common space by surprise: health, money and credentials always go through a "yes" given while seeing the exact text.
- The chosen save mode is never modified by the convention.

## Drawbacks

- One more question at the start of the conversation, and a few questions about the folder when the subject is not clear.
- If someone else takes the keyboard without saying so, their notes can go into the wrong folder.
- Sensitive information about another member waits for that member to say yes themselves, in a conversation where they are the one speaking; until then, Claude keeps at most a neutral fact about it in the shared calendar, which can seem frustrating. There is no exception, even for a child.

## Limits

- **Nothing is private.** A person's folder is an ordinary folder: all members can read it, and the router does not confine anyone to a folder. For truly private notes, you need a separate vault.
- **Identity is declared, not verified.** Saying a first name is enough to be taken for that person.
- Deciding whom a note is about, or whether it is shared, remains a judgment by Claude, which can be wrong; that is why it asks when in doubt.
- If the Members section is missing, unreadable or duplicated, does not follow its format, or if one name refers to two people, Claude files nothing in the people's folders.
- **The convention only governs the notes that Claude writes.** The router's session journal copies **every request** (recognized secrets are masked, a very long request may be cut or replaced by a notice) into `wiki-meta/Sessions/` of the vault bound to the working folder, without asking anything, and adds a two-line summary to `wiki-meta/journal.md` at the end of the session. In the vault declared as the family vault, it is **turned off by default**; you turn it back on in the vault panel, Administration, "Family vault", and the family must then be told. In a vault that is not declared as a family vault, or with a router older than this setting, it writes, unless `OBSIDIAN_ROUTER_NO_SESSION_JOURNAL=true` is set before you **open a new session**. What is already written remains.

## What the router really checks

**Nothing in this convention.** No tool and no hook checks who is speaking, whether a note is in the right folder, or whether a "yes" was given. Everything relies on Claude, which follows the instruction.

The router only provides what Claude uses: writing a note returns the vault and the path actually written, which Claude can compare with the announced folder; and the **vault lock** (`lock_vault`), which Claude can offer in order to limit the session to this vault. This lock acts on the whole vault: it does not prevent writing in another person's folder.

A companion guide, `who-is-speaking`, helps Claude ask the question "who is speaking?" and recognize nicknames.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **⚙ Conventions** button, **Family filing**.

**From the vault panel**: **Configuration** tab, section **Conventions**. Tick `family-routing` to install it, untick it to remove it, then click **Save**. Nothing is written before that click. Before a removal, the router makes a backup copy of the conventions file, next to it.

**From the conversation**: `/obsidian-router:conventions install family-routing` or `/obsidian-router:conventions remove family-routing`.

Installing the convention creates neither the folders nor the Members section: they must exist in the vault. **If your vault still contains the old `tribu-routing` convention**, remove it: its instructions (automatic lock, Hybrid mode imposed, folders presented as private) stay active as long as its section is in the file, even after `family-routing` is installed. Tell Claude "migrate tribu-routing": it shows you the exact text that goes and the text that arrives, then, on your yes, removes the old section and adds the new one in a single write. It touches neither the lock nor the save mode in place: change them yourself if you wish.

See also: [the list of conventions](README.en.md).

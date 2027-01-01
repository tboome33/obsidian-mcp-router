# Languages of the vault (`languages`) — declaring the languages of the vault

🇫🇷 [Lire cette page en français](languages.md)

> With this convention, the vault declares an ordered list of languages; pages are written in those languages, whatever the language of the conversation.

## What the convention does, and when it applies

Without this convention, nothing says which language to write a page in: the language of the conversation decides, by chance. This convention makes the vault (your folder of notes) carry a line such as "Languages of this vault: fr, en". Languages are noted by their two-letter code.

- **A single language**: all pages are written in that language, even if you ask your question in another one.
- **Several languages**: each content page holds one complete section per language, in the order of the list.

The **first** language of the list is the main language: it is used for what exists only once on the page, that is, the title and the description sentence.

This is the only convention that carries a **value specific to each vault**. Two vaults with different lists are both compliant.

## A concrete example

**Before.** In a vault kept in French, you ask a question in English. Claude files its answer in English. The wiki becomes a mix of the two languages.

**After, with "fr".** The same question in English produces a page in French. Code, tool names and quotations keep their original form.

**After, with "fr, en".** The page holds a complete "Version française" section, then a complete "English version" section, in that order.

## Advantages

- The language of a page is predictable: it no longer depends on the conversation.
- A reader of one language never needs to go and read the other section.
- The rule works for any list of languages, not only for the French-English pair.

## Drawbacks

- With several languages, each page has to be written and kept up to date as many times as there are languages.
- Pages are longer.
- A translation can drift from the original without anyone seeing it.

## Limits

- The check looks at whether each language section **exists** and whether the order is right. It does not verify that the sections are complete, or that the translation is faithful.
- Only seven languages can be recognized by the check: French, English, Spanish, German, Italian, Portuguese and Dutch. Another language is reported as "not verifiable", never as present.
- Pages of fewer than about 500 words are not checked for sections.
- Not all writes are checked: an addition at the end of a page is not, and a call that writes more than ten pages is only checked on the first ten (details below).
- The navigation files of the vault and the conventions file are excluded from the check.
- Language sections are H2 headings, which overlaps with the [`heading-hierarchy`](heading-hierarchy.en.md) convention.

## What the router really checks

This is the most thoroughly checked convention.

- **On installation.** The router reads the conventions file again after writing it, and confirms that the recorded value is indeed the one asked for. This read-back covers the conventions file, not the pages of the vault.
- **When Claude writes a page**, in a vault that declares its languages. The router reports, in its response: a language code that is not in the vault's list, a missing language section, or sections in the wrong order.

This check on writing does not cover everything. Here is what it really looks at:

- **Creating or replacing a single page** (`write_file` tool). The router checks the text Claude sent to it. It does not read the vault again.
- **Changing a passage or the header fields** (`patch_file`, `set_frontmatter`, `merge_frontmatter` tools). The router reads the page again in the vault, then checks it.
- **Bundled write** (`write_bundle` tool). The router reads again in the vault each page that the call touched and that still exists at the end, even those the call has just created.
- **Addition at the end of a page** (`append_to_file` tool). **Not checked.**
- **Ten pages per call.** When a single call writes more than ten pages, only the first ten are checked. The response names the others.
- **Five seconds in all.** The router gives itself five seconds for the whole check of one call. Past that delay, the pages already checked keep their result; those that could not be read again are named in the response as "not checked".
- **What the page announces comes first.** A page can say itself which languages it holds (`language:` field). If it announces only some of them, the router expects only the sections for those. So a page that announces only `fr` in an `fr, en` vault does not get a "missing English section" warning.
- **When the value is read.** The router reads the languages of the vault at the first write of the session, then keeps that value. After installing, changing or removing the convention, the check only follows the new value in the next session.

These reports are **warnings, never refusals**: the page is written, and it is up to Claude to fix it. If the vault has two competing conventions files, or an unreadable value, the router checks nothing rather than guess.

## Install or remove

**From "Memory"** (the new panel, not in version 0.141.1 or earlier): the vault's **Conventions** button, **Languages of the vault** (to remove it; installing it asks for the languages, see below).

**Installing in an existing vault: from the conversation.** This convention needs a value, and the **Configuration** tab of the panel does not ask for it. Type `/obsidian-router:conventions install languages`: Claude asks you for the list of languages, then installs it. In the **Configuration** tab, as long as it is absent, its checkbox cannot be ticked and a line points you to this command.

**Installing when a vault is created: from the panel.** The vault creation form is another screen of the panel: that one asks for the languages ("Vault languages" field), and installs the convention with the vault.

**Removing: from the panel or the conversation.** In the **Configuration** tab, **Conventions** section, untick `languages` then click **Save**. Or type `/obsidian-router:conventions remove languages`. Before the removal, the router makes a backup copy of the conventions file, next to it; the conditions of a removal are described in [the overview page](README.en.md#install-or-remove-a-convention).

This convention replaces the old `bilingual` convention. To move from one to the other: `/obsidian-router:conventions migrate-bilingual`.

See also: [the list of conventions](README.en.md).

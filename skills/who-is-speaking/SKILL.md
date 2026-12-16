---
name: who-is-speaking
description: |
  Identify which member of a shared family vault is speaking, by matching what they say against the Members section of that vault's conventions file, so the `family-routing` convention can file each note in the right folder. Never changes the saving mode; offers the vault lock and applies it only on a yes.

  Trigger this skill on a vault that has the `family-routing` convention installed, when the speaker is not known yet and a note is about to be saved (proposed, asked for, or automatic), or when someone says another person has taken over.

  EN triggers: "who is speaking", "I'm <name>", "this is <name>", "it's <name> now", "identify me", "/who-is-speaking".
  FR triggers : "qui parle", "c'est <prénom>", "je suis <prénom>", "moi c'est <prénom>", "identifie-moi", "c'est <prénom> maintenant".
---

# who-is-speaking

Find out who is speaking in a shared family vault, so that notes are filed in the right person's folder. The rules this skill serves are the `family-routing` convention's; read that section of the vault's conventions file before acting.

## Examples / Exemples

Moved here from the frontmatter: the Agent Skills specification caps `description` at 1024
characters, and worked examples are activation-time guidance, not discovery-time metadata — the
body is where they belong under progressive disclosure. The names are invented.

- EN: *"It's Camille"* → Camille is in the Members section → speaker = Camille for the rest of the conversation.
- FR: *"c'est mamie"* → `mamie` is listed as another name of Jeanne → locutrice = Jeanne.
- EN: *"who's speaking today?"* → ask; never guess.

## Pre-conditions

The vault's conventions file holds the `family-routing` section (its heading starts with `## Family vault`) and a **Members** section. If the convention is absent, say so and stop: *"This vault does not use the `family-routing` convention; install it with `/obsidian-router:conventions install family-routing`."* If the Members section is missing or unreadable, if there are two conventions files in force or two Members sections, or if one name or folder is listed for two people, say what is wrong and stop: nothing can be filed under `wiki/People/` until the vault's owner fixes it.

## Steps

1. **Read** the Members section of the vault's conventions file: each person's folder name, spelled exactly as written there, and their other names. Never use a list from memory or from another vault: it is per vault.
2. **Get the name.** Take it from `$ARGUMENTS` or the user's sentence; if there is none, ask *"Who is speaking?"* in the language of the conversation and wait.
3. **Match** it against folder names and other names, ignoring case.
   - One match → that member is the speaker for the rest of the conversation. Confirm in one sentence: *"Noted: Camille is speaking. Notes about Camille go to `wiki/People/Camille/`, shared matters to `wiki/Family/`. Everyone in the family can read this vault."*
   - No match, or several → say the name was not recognised and ask again, **without listing or suggesting names**. Do not guess, and do not file a personal note in `wiki/Family/` meanwhile. Any save waiting for the answer waits; an automatic one is kept for later, and you say so.
4. **Do not change the saving mode.** It stays the one the user chose.
5. **The lock is offered, never imposed.** If restricting the session to this vault would help (another vault is reachable from here), check first that this vault is reachable and writable, then offer `lock_vault` naming this vault explicitly, and call it only on a yes. Leave an existing lock as it is. If a lock already points at another vault, or the call fails, stop and say so — never write to a default vault instead.

## A new speaker mid-conversation

When someone says another person has taken over (*"c'est Jeanne maintenant"*), run steps 2–3 again with the new name and drop the previous identity, along with every proposal and every yes still pending: the new speaker approved none of them, and they are not shown to them. Ask again too as soon as you are no longer sure who is speaking. A quoted sentence ("she said: I'm tired") is not a change of speaker.

## Push back if

- The name is not in the Members section → say it was not recognised and ask again, without listing the members. Adding a member is the vault owner's job (edit the Members section and create the folder); offer it, do not do it on your own.
- The person seems to believe their folder is private → say plainly that every member can read the whole vault.

## Anti-patterns

- ❌ Guessing the speaker from the style, the topic or an earlier conversation.
- ❌ Defaulting to the vault owner when unsure.
- ❌ Changing the saving mode, or locking the vault without a yes.
- ❌ Listing the members to someone whose name was not recognised.
- ❌ Asking who is speaking at every turn without a reason — once settled, it holds until someone says another person has taken over, or until you are no longer sure.

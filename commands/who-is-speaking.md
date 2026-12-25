---
description: Identify which member of a shared family vault is speaking (vault with the `family-routing` convention), matching the name against the vault's members as the router's `get_vault_rules` tool returns them, so notes are filed in the right person's folder. Never changes the saving mode; offers the vault lock only on a yes. (Skill `who-is-speaking` handles natural-language triggers.)
---

Invoke the `who-is-speaking` skill.

ARGUMENTS: $ARGUMENTS

Optional: the speaker's name or one of their other names as listed in the vault's Members section — passed via `$ARGUMENTS` above. If omitted, the skill asks who is speaking; it never guesses.

The skill handles:
- Getting the members from `get_vault_rules` → `members.entries` (per vault — never hard-coded, and never by opening the conventions file)
- Case-insensitive matching against folder names and other names
- Asking again when there is no match or several, without filing a personal note meanwhile
- Re-identification mid-conversation ("c'est <autre> maintenant" / "it's <other> now")
- Offering the vault lock (`lock_vault`) and applying it only on a yes; the saving mode is never changed
- Push-back when the vault does not have the `family-routing` convention, or when its members are not readable (`members.readable: false`)

Pairs with the `family-routing` convention: `/obsidian-router:conventions install family-routing`, then the vault's owner writes the Members section in the vault's conventions file — one line per person, `- <folder>: <other name>, <other name>`.

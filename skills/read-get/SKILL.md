---
name: read-get
description: |
  Read a file from a vault (markdown + frontmatter): the whole note, its outline, or one section.

  EN triggers: "show me X", "open the file X", "read X", "what's in X.md", "fetch X".
  FR triggers : "montre-moi X", "ouvre le fichier X", "lis X", "qu'est-ce qu'il y a dans X.md", "récupère X".

  Example / Exemple:
    EN: "show me Sessions/2026-05-03.md"
    FR: "ouvre Sessions/2026-05-03.md"
---

# read-get

Call the obsidian-router `get_file` MCP tool with arguments parsed from $ARGUMENTS.

## Arguments

**Required**:
- `path` — file path relative to vault root (e.g. `Sessions/2026-05-02.md`).

**Optional**:
- `vault` — vault name. If omitted, the router uses its default vault.
- `outline` — `true` returns the note's headings and the size of each section, without the text.
- `section` — a heading: returns that section only, subsections included, not summarised. `contentAlteredForDisplay` (below) says whether what you received is its exact text.
- `sectionDelimiter` — replaces `::` in heading paths, for headings that contain it.

## Long notes: outline first, then the section

When you need one part of a note that may be long (roadmap, journal, reference page), do not read it whole:

1. `get_file` with `outline: true` → pick the heading.
2. `get_file` with `section: "<heading>"`. When the entry has a `section` field (a heading that appears several times), pass that value instead of the heading; do not build a path yourself. If the outline carries `sectionDelimiter`, pass it again with every section you read from it. One marked `notAddressable` can only be read with the whole note, or, for `delimiter-in-heading`, with another `sectionDelimiter`.

Read the whole note when the user asks to see it, when you need all of it, or when you are about to rewrite it. An outline cut in the middle says so in `outlineOmitted`; a heading left out can still be read by name if it appears once and holds no `::`. If the section comes back with another `noteContentSha256` than the outline, the note changed in between: ask for the outline again before you act on it. Text placed before the first heading is in no section.

A partial answer carries `partial: true` and `noteContentSha256` instead of `contentSha256`. It is the hash of the whole note: pass it as `ifMatch` to `patch_file` (with the returned `section.target` — when `section.targetUnavailable` is there instead, no path is safe for `patch_file` with this delimiter; pass `section.targetDelimiter` too when it is there), `append_to_file` or a frontmatter write. **Never pass it to `write_file` with a section as the content**: that replaces the whole note with the section. To append to a long journal, the outline alone gives you the hash you need.

`patch_file` with `replace` keeps the heading line and replaces everything under it, subsections included: send the new text without the heading line. **If `contentAlteredForDisplay` is `true` or absent, do not send the section back**, even edited: the text you received is not the note's text, and the replacement would write the altered form. Use `append` or `prepend`, target a clean subsection, or stop and tell the user.

## Argument parsing from $ARGUMENTS

- bare path → `path`
- `<vault>/<path>` if first segment matches a known vault name → split into `vault` + `path`
- `vault=X path=Y` (key=value)
- if user just says "the daily note" or similar without a clear path, ask for the path

If `path` is missing, refuse to call the tool and ask the user for it.

## Output format

After a full read, render the markdown content. If the file has frontmatter, format it as a YAML code block at the top followed by the body. Don't truncate unless the file is huge (>2000 lines), in which case show the first 200 lines and offer to fetch more on request.

## contentSha256 (for conditional writes)

The result also carries `contentSha256` — a fingerprint of the file's current content. If you intend to modify the file after reading it, keep this value: pass it back as `ifMatch` on the subsequent `write_file` / `patch_file` / `merge_frontmatter` / `move_file` / `delete_file` so the change is refused if, when the router compares, the file's text no longer has that hash. This is how you avoid overwriting a concurrent edit the router can see at that moment; a change that lands after the comparison is not caught (the write result's `mode` says whether compare and write were one step). The hash is computed on the decoded text, with one leading byte-order mark ignored — not on the raw bytes. Don't surface the hash to the user unless asked — it's plumbing.

One read is enough for a series of edits to the same note: `write_file`, and `patch_file` / `append_to_file` / `set_frontmatter` / `merge_frontmatter` when called with `ifMatch`, return the note's new `contentSha256` — pass it as the next `ifMatch`. Read again only when the result says `contentSha256Unavailable`, or after a 409.

## contentAlteredForDisplay (read it before rebuilding a file)

A text read carries `contentAlteredForDisplay`, a boolean. The router escapes some sequences in the text it shows you — a tag-like token such as `<system>` comes back as `&lt;system>`, control characters are dropped — while `contentSha256` stays the hash of the text **before** that escaping. The flag compares those two texts: the one the router decoded from the vault, and the one you received.

- `false` → the content you received is the text the router decoded, character for character.
- **absent** → unknown. Treat it as `true`.
- `true` → it is not. Reading and quoting it is fine. **Do not rebuild the whole file from it and write it back** (`write_file`, or a `write` step in a bundle): the hash would still match and the write would change the user's text. The same holds for one section read with `section`, where the flag describes that section. Use a targeted edit that does not resend the altered text (`patch_file`, `append_to_file`, `merge_frontmatter`), or stop and tell the user.

You cannot work this out from the text itself: a file where the author really typed `&lt;div>` is unaltered, and a dropped character leaves no trace.

**What `false` does not promise.** The flag starts from the decoded text, not from the bytes on disk. A byte-order mark at the very start of the file, and bytes that were not valid UTF-8, are lost when the file is decoded — before the comparison, and before the hash, which ignores a leading byte-order mark too. So a byte-order mark never sets the flag by itself: a file that starts with one and holds nothing the router escapes reads `false`, its hash matches, and a whole-file rewrite still removes the mark. Nothing in the result reports that today.

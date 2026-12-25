/**
 * What a surgical write left on disk, and when its fingerprint may be handed
 * back to the caller.
 *
 * `write_file` returns the `contentSha256` of the text it wrote, so the caller
 * can chain a second `ifMatch` write without reading the note again. The four
 * surgical writes (patch, append, set/merge frontmatter) returned none, and the
 * caller had to re-read a whole note to learn one hash.
 *
 * THE RULE. An `ifMatch` says "my change is based on this text". A hash
 * returned here will be replayed as one, so it may only name the text the
 * caller's own `ifMatch` named, plus their own change, and nothing else. (It is
 * the same kind of token `get_file` returns: over the decoded text, a leading
 * BOM ignored, and silent about `contentAlteredForDisplay`.) Hashing whatever a read-back finds would vouch for a third party's edit
 * that landed around the write — the exact clobber `ifMatch` exists to prevent.
 * So:
 *   - no `ifMatch` on the write → no hash (nothing says what it is based on);
 *   - the text cannot be shown to be "that text + own change" → no hash, and
 *     `contentSha256Unavailable` names why. It says nothing about the write.
 *
 * A third party writing AFTER the write needs no handling: the returned hash no
 * longer matches the note, and the next `ifMatch` is refused.
 *
 * Pure — no I/O.
 */
import { contentSha256 } from './content-hash.mjs';

/** Why a guarded write that succeeded returned no hash. */
export const NO_HASH = Object.freeze({
  /** The plugin edits block targets itself; the result is not checked here. */
  BLOCK_TARGET: 'block-target',
  /** A frontmatter append/prepend merges into a value the plugin read itself. */
  FRONTMATTER_MERGE: 'frontmatter-append-or-prepend',
  /** The note differs from "what you read + your change". */
  OTHER_CHANGES: 'other-changes-in-note',
  /** The write landed, the read that checks it did not. */
  READ_BACK_FAILED: 'read-back-failed',
  /** merge_frontmatter: at least one key failed — see its per-key results. */
  KEY_FAILED: 'key-failed',
});

/**
 * The result fields for a guarded write: the hash, or the reason there is none.
 *
 * @param {string|null} text  the note's text, when it is known to be the caller's
 * @param {string} [reason]   one of NO_HASH, when it is not
 */
export function hashFields(text, reason) {
  return typeof text === 'string'
    ? { contentSha256: contentSha256(text) }
    : { contentSha256Unavailable: reason };
}

/**
 * The text Local REST API leaves after `POST /vault/<path>` on an existing
 * file: it adds a line break when the note does not end with one, then the
 * content verbatim (read in the bundles of 4.0.2, 5.1.0, 5.4.0 and 5.6.0). The
 * caller compares it with a read-back, so a version that did otherwise costs a
 * missing hash, never a wrong one.
 */
export function appendPostImage(before, content) {
  return `${before}${before.endsWith('\n') ? '' : '\n'}${content}`;
}

/** Split a note into fences, frontmatter lines and the rest. `null`: unclosed block. */
function splitFrontmatter(text) {
  const raw = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = raw.split(/(?<=\n)/);
  if (!/^---[ \t]*\r?\n$/.test(lines[0] ?? '')) return { fences: null, front: [], body: raw };
  const end = lines.findIndex((l, i) => i > 0 && /^---[ \t]*(?:\r?\n)?$/.test(l));
  if (end === -1) return null;
  return { fences: lines[0] + lines[end], front: lines.slice(1, end), body: lines.slice(end + 1).join('') };
}

/**
 * Cut one top-level key's entry out of the frontmatter lines: its `key:` line
 * plus the lines that continue it (indented, blank, or a list item written at
 * the margin). Spaces are YAML's own, space and tab: `\s` would also take a
 * no-break space, which is an ordinary character of a property name.
 */
function cutEntry(front, key) {
  const at = front.findIndex((l) => l.startsWith(`${key}:`) && /^[ \t\r\n]/.test(l.slice(key.length + 1)));
  if (at === -1) return { before: front.join(''), entry: null, after: '' };
  let end = at + 1;
  while (end < front.length && /^(?:[ \t]|\r?\n$|-[ \t\r\n])/.test(front[end])) end += 1;
  return { before: front.slice(0, at).join(''), entry: front.slice(at, end), after: front.slice(end).join('') };
}

/** Property names that are written one way only: no quoting, no YAML sign. */
const PLAIN_KEY = /^[\p{L}_][\p{L}\p{N}_-]*$/u;

/**
 * Is `after` the text `before` with nothing changed but the value of `key`?
 *
 * `after` is the body Local REST API returns from a frontmatter PATCH: the exact
 * text it wrote (same four bundles). It rebuilds the WHOLE frontmatter block
 * from parsed YAML, so a note whose other properties were laid out differently
 * (quotes, inline lists, comments) comes back with other lines changed. That is
 * indistinguishable here from someone else's edit, so the answer is `false`.
 * Once rewritten the layout is stable and the next write passes.
 *
 * There is no YAML parser here, so this answers `true` only for shapes that need
 * none: a plain property name, spelled the same on both sides, in the same place
 * (a new one comes last, where the plugin adds it), with every character outside
 * that property's entry equal, fences included. A bare carriage return is a YAML line break
 * that a split on `\n` would miss; a comment or a blank line inside either entry
 * may not be part of the value. All three answer `false`: a missing hash costs one
 * read, a wrong one costs someone's edit.
 *
 * Only meaningful for `replace`: the key's value is then the caller's own. That
 * the plugin stored the value it was sent is taken from its 200, exactly as
 * `write_file` takes a PUT's.
 */
export function onlyKeyChanged(before, after, key) {
  if (typeof before !== 'string' || typeof after !== 'string' || !PLAIN_KEY.test(key)) return false;
  const a = splitFrontmatter(before);
  const b = splitFrontmatter(after);
  if (!a || !b || !b.fences || a.body !== b.body) return false;
  if (a.fences !== null && a.fences !== b.fences) return false;
  if (/\r(?!\n)/.test(a.front.join('') + b.front.join(''))) return false;
  const old = cutEntry(a.front, key);
  const now = cutEntry(b.front, key);
  if (now.entry === null) return false;
  if ([...(old.entry ?? []), ...now.entry].some((l) => /(?:^|\s)#/.test(l) || l.trim() === '')) return false;
  return old.before === now.before && old.after === now.after;
}

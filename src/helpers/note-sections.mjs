/**
 * Reading a part of a note: its outline, or one section at its exact text.
 *
 * THE RULE. What is returned for a section is a contiguous slice of the note,
 * character for character, and it is the slice `patch_file` addresses with the
 * same heading path: heading line, then everything down to the next heading of
 * the same or a shallower level. The heading rules are therefore not written
 * here but imported from the patch engine. A second parser that disagreed with
 * it on one fence would show an agent one text and let it replace another.
 * That includes the engine's limit: a setext title is not a boundary.
 *
 * NEVER THE WRONG SECTION. A path that names several sections is refused with
 * their addresses. `patch_file` edits the first of two identical paths; a read
 * that silently picked one could show the other's text under the same name.
 *
 * EVERY ADDRESS HANDED OUT IS CHECKED FIRST. An address is a string: it is
 * joined, sanitised on the way out, sent back, then split. `A:` + `::` + `D`
 * comes back as `A`, `:D`, which may be another section of the same note. So
 * `addressOf` only returns a string that leads back to its own section, and the
 * reader is never asked to build one from the headings it sees.
 *
 * Pure — no I/O.
 */
import { parseHeadings, sectionEnd, splitLinesKeepEol } from './heading-patch.mjs';
import { isSanitizerClean, safeForMessage, wireTextOf } from './sanitize.mjs';

/** Characters of outline entries sent at most; past it the middle is left out. */
export const OUTLINE_MAX_CHARS = 20_000;
export const DEFAULT_SECTION_DELIMITER = '::';

/** Why a heading (or its full path) cannot be used as a `section` / `target`. */
export const NOT_ADDRESSABLE = Object.freeze({
  EMPTY: 'empty-heading',
  DELIMITER: 'delimiter-in-heading',
  /** The router changes this text on the way out: what you see is not the heading. */
  ALTERED: 'altered-for-display',
  /** Two sections have this very path. */
  DUPLICATE: 'duplicate-path',
});

export class SectionReadError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'SectionReadError';
    this.code = code;
    this.kind = 'validation'; // the request must change: see error-classify.mjs
  }
}

const splitPath = (value, delimiter) => value.split(delimiter).map((s) => s.trim());
const samePath = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);

/** Null when `path`, joined, comes back as the same path once shown, sent and split. */
function addressProblem(path, delimiter) {
  if (path.some((t) => t === '')) return NOT_ADDRESSABLE.EMPTY;
  const joined = path.join(delimiter);
  if (!samePath(splitPath(joined, delimiter), path)) return NOT_ADDRESSABLE.DELIMITER;
  return isSanitizerClean(joined) ? null : NOT_ADDRESSABLE.ALTERED;
}

/** Headings of a note, each with the bounds of its section, in characters. */
function sectionsOf(text) {
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = splitLinesKeepEol(body);
  const offsets = [0];
  for (const line of lines) offsets.push(offsets[offsets.length - 1] + line.length);
  const headings = parseHeadings(lines);
  // Paths are counted under short ids, not under their text: a long parent
  // title shared by thousands of headings must not be copied for each of them.
  const ids = new Map();
  const idOf = (t) => ids.get(t) ?? ids.set(t, ids.size).get(t);
  const full = new Map();
  const tails = new Map();
  const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  const sections = headings.map((h, i) => {
    const path = h.path.map(idOf);
    const keys = path.map((_, k) => path.slice(-(k + 1)).join('/'));
    count(full, keys[keys.length - 1]);
    for (const key of keys) count(tails, key);
    return { ...h, keys, start: offsets[h.line], end: offsets[sectionEnd(headings, i, lines.length)] };
  });
  return { body, sections, ids, full, tails };
}

/**
 * The shortest string that `find` resolves to this very section, or why there
 * is none. Same rule as `find`: a full path first, then an unambiguous end.
 */
function addressOf(section, { full, tails }, delimiter) {
  const { path, keys } = section;
  for (let k = 1; k <= path.length; k++) {
    const key = keys[k - 1];
    const isFull = k === path.length;
    const unique = full.has(key) ? isFull && full.get(key) === 1 : tails.get(key) === 1;
    if (!unique) continue;
    const tail = path.slice(-k);
    // A longer path contains this one: it would have the same problem.
    const reason = addressProblem(tail, delimiter);
    return reason ? { reason } : { address: tail.join(delimiter) };
  }
  return { reason: NOT_ADDRESSABLE.DUPLICATE };
}

function find(note, wanted, delimiter) {
  const { sections, ids, full, tails } = note;
  if (typeof wanted !== 'string' || wanted.trim() === '') {
    throw new SectionReadError('Invalid section: expected the heading of a section, as a non-empty string.', 'invalid-section');
  }
  const segments = splitPath(wanted, delimiter);
  if (segments.includes('')) { // patch_file refuses these too
    throw new SectionReadError(
      `invalid-section: empty heading in the path "${safeForMessage(wanted, 200)}" (delimiter "${safeForMessage(delimiter, 40)}").`,
      'invalid-section',
    );
  }
  // The full path wins over a shortened one: it is the address patch_file uses.
  const key = segments.map((t) => ids.get(t)).join('/');
  const known = segments.every((t) => ids.has(t));
  const matches = (map) => known && map.has(key);
  const found = matches(full)
    ? sections.filter((s) => s.keys[s.keys.length - 1] === key)
    : matches(tails) ? sections.filter((s) => s.keys[segments.length - 1] === key) : [];
  if (found.length === 1) return found[0];

  // Heading text and the caller's own argument both reach an error message,
  // which no other step sanitises — see heading-patch.mjs. Quoted as JSON, so
  // that a quote inside a heading cannot pass for the end of an address.
  const shown = JSON.stringify(safeForMessage(wanted, 200));
  if (found.length > 1) {
    const list = found.slice(0, 8).map((s) => {
      const { address } = addressOf(s, note, delimiter);
      if (!address) return `line ${s.line + 1} (no address)`;
      const quoted = JSON.stringify(address);
      // Whole or not at all: the message itself is cut at 2,000 characters.
      return quoted.length <= 120 && safeForMessage(address, 120) === address
        ? `${quoted} (line ${s.line + 1})`
        : `line ${s.line + 1} (address in the outline)`;
    });
    if (found.length > 8) list.push(`and ${found.length - 8} more`);
    throw new SectionReadError(
      `ambiguous-section: ${shown} names ${found.length} sections: ${list.join(', ')}. `
        + 'Pass one of these addresses, or the section field an entry has in get_file with outline: true. '
        + 'If there is none, read the whole note.',
      'ambiguous-section',
    );
  }
  throw new SectionReadError(
    `section-not-found: no section ${shown} in this note. `
      + (sections.length
        ? 'Call get_file with outline: true to list its headings.'
        : 'It has no heading: read the whole note.'),
    'section-not-found',
  );
}

function describe(section, delimiter, fileChars) {
  const problem = addressProblem(section.path, delimiter);
  return {
    // The full path is what patch_file expects. When it cannot be replayed,
    // it is withheld rather than sent in a form that names something else.
    ...(problem ? { targetUnavailable: problem } : { target: section.path.join(delimiter) }),
    // Under another delimiter the same string can name another section.
    ...(!problem && delimiter !== DEFAULT_SECTION_DELIMITER && { targetDelimiter: delimiter }),
    level: section.level,
    chars: section.end - section.start,
    fileChars,
  };
}

/**
 * One section: the slice of the note, as it is.
 *
 * @param {string} text the note
 * @param {string} wanted full heading path, or its last headings if unambiguous
 * @returns {{ section: object, content: string }}
 */
export function readSection(text, wanted, delimiter = DEFAULT_SECTION_DELIMITER) {
  const note = sectionsOf(text);
  const found = find(note, wanted, delimiter);
  return {
    section: describe(found, delimiter, text.length),
    content: note.body.slice(found.start, found.end),
  };
}

/**
 * The headings of a note (or of one of its sections), with the size of each
 * section and no text. An entry is read with its `heading`; when that is not
 * enough it carries `section`, the address to use instead, or `notAddressable`.
 *
 * @param {string} text the note
 * @param {string} [within] a section, addressed as in readSection
 */
export function readOutline(text, within, delimiter = DEFAULT_SECTION_DELIMITER) {
  const note = sectionsOf(text);
  const root = within === undefined ? null : find(note, within, delimiter);
  const listed = root
    ? note.sections.filter((s) => s.start >= root.start && s.start < root.end)
    : note.sections;
  const entryOf = (s) => {
    const { address, reason } = addressOf(s, note, delimiter);
    return {
      heading: s.text,
      level: s.level,
      chars: s.end - s.start,
      ...(reason ? { notAddressable: reason } : address !== s.text && { section: address }),
    };
  };
  const { kept, omitted } = keepEnds(listed, entryOf, OUTLINE_MAX_CHARS);
  return {
    ...(root && { section: describe(root, delimiter, text.length) }),
    outline: kept,
    // The addresses above only hold under this delimiter.
    ...(delimiter !== DEFAULT_SECTION_DELIMITER && { sectionDelimiter: delimiter }),
    // A journal can hold a thousand entries. The cut is in the middle: a note
    // that grows has its newest entries at one of the two ends.
    ...(omitted && { outlineOmitted: omitted }),
    ...(!root && { fileChars: text.length }),
  };
}

/**
 * The first and last entries that fit in `max` characters, as sent.
 * Entries are built as they are kept, so the work is bounded by `max` too.
 */
function keepEnds(items, entryOf, max) {
  const take = (list, budget) => {
    const out = [];
    let used = 1; // the brackets, less the comma the last entry does not have
    for (const item of list) {
      const entry = entryOf(item);
      used += wireTextOf(entry).length + 1;
      if (used > budget) break;
      out.push(entry);
    }
    return out;
  };
  const all = take(items, max);
  if (all.length === items.length) return { kept: all, omitted: null };
  const head = take(items, max / 2);
  const tail = take([...items].reverse(), max / 2).reverse();
  return {
    kept: [...head, ...tail],
    omitted: { headings: items.length - head.length - tail.length, afterEntry: head.length },
  };
}

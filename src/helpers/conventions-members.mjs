/**
 * conventions-members — the Members section of a vault's conventions file,
 * read as TYPED DATA and never as prose.
 *
 * WHY A PARSER, AND WHY A STRICT ONE. The `family-routing` convention files a
 * note under `wiki/People/<member>/` after matching what a speaker says
 * against the Members section. Until this module, an agent learned the
 * members by reading the section itself — the one part of a conventions file
 * that is written in the vault by whoever can write there, and that the
 * router's library cannot supply. A line of that section is therefore the
 * place where a sentence addressed to the agent could be planted and read as
 * a rule.
 *
 * So the section is not handed over. It is parsed into folder names and other
 * names, each held to a small alphabet in which an instruction cannot be
 * written (no punctuation beyond `-`, `'`, `.`, forty characters at most),
 * and the WHOLE section is refused when any one item does not fit: a list
 * that is half understood would file a person's notes under a name nobody
 * chose, and nothing would say so.
 *
 * WHAT A REFUSAL NEVER CARRIES. `problem` names the rule that failed and the
 * position of the item — never the item's text. The text that failed the
 * grammar is exactly the text this module exists to keep away from a session.
 *
 * PURE: a string in, entries or a problem out. Names are personal data: this
 * module logs nothing, and its caller returns them from one tool only.
 */
import { classifyLines, scanHeadings, normaliseHeadingText } from './markdown-headings.mjs';

/**
 * The heading of the section, as the discovery module names it
 * (`MEMBERS_HEADING` in `conventions-discovery.mjs`). Re-stated here, and
 * pinned against that export by a test, so that this parser depends on
 * nothing of the discovery module's result shape.
 */
export const MEMBERS_SECTION_HEADING = 'Members';

/**
 * The text of a document's Members section: from its level-2 heading to the
 * next heading of level 1 or 2.
 *
 * @param {string} content a whole conventions document
 * @returns {{count: number, text: string|null}} `text` only when `count` is
 *   exactly 1 — with none there is nothing to read, and with two there is no
 *   single list of people (the convention refuses that state itself).
 *
 * EVERY heading that reads `Members` is counted, one inside an Obsidian
 * comment included: the heading scanner does not know `%%`, and a hidden
 * second section is a reason to stop, not a section to ignore.
 */
export function findMembersSection(content) {
  const text = typeof content === 'string' ? content : '';
  const headings = scanHeadings(text);
  const found = headings.filter((h) => h.level === 2 && normaliseHeadingText(h.text) === MEMBERS_SECTION_HEADING);
  if (found.length !== 1) return { count: found.length, text: null };
  const next = headings.find((n) => n.start > found[0].start && n.level <= 2);
  return { count: 1, text: text.slice(found[0].start, next ? next.start : text.length) };
}

/** The longest folder name or other name, in characters (code points). */
export const MEMBER_NAME_MAX = 40;

/**
 * What a folder name or another name may be made of: Unicode letters and
 * digits, the space, and `-`, `'`, `’`, `.`. Built from code points for the
 * typographic apostrophe: an escape typed in a source file has been turned
 * into raw bytes by this project's editing tools before.
 */
const APOSTROPHE = String.fromCharCode(0x2019);
const NAME_ALPHABET = new RegExp(`^[\\p{L}\\p{N} \\-'${APOSTROPHE}.]+$`, 'u');

/**
 * Characters a name never holds. Every one of them is already outside the
 * alphabet above; they are tested by name all the same, so that widening the
 * alphabet one day cannot let a path separator, a markup opener or a second
 * `:` through without this list being edited too.
 */
const FORBIDDEN = /[/\\`<>[\]{}#:\r\n]/;

/** At least one letter or digit: `..` is in the alphabet and is not a folder. */
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** A top-level list item: `- ` or `* ` at column 0. */
const TOP_LEVEL_ITEM = /^[-*][ \t]+(.*)$/;

/**
 * A list item this grammar does not read: nested (indented), opened by `+`,
 * or numbered. Refused rather than skipped — a nested `- mamie` under a
 * member is somebody's other name, and dropping it in silence would leave
 * that person unrecognised with nothing saying why.
 */
const OTHER_LIST_ITEM = /^(?:[ \t]+[-*+]|\+|[ \t]*\d+[.)])[ \t]/;

/**
 * A line that opens (or is) raw HTML: up to three spaces, then `<` and a tag
 * name, a closing slash, `!` or `?`. Markdown stops reading list items inside
 * an HTML block, so what follows one is not reliably a member line.
 */
const HTML_BLOCK_LINE = /^ {0,3}<[A-Za-z/!?]/;

/** The separators between a folder name and its other names, spaced ones first. */
const SPACED_SEPARATORS = [
  ` ${String.fromCharCode(0x2014)} `, // em dash
  ` ${String.fromCharCode(0x2013)} `, // en dash
  ' - ',
];

/** Is `value`, already trimmed, a folder name or another name? */
export function isMemberName(value) {
  if (typeof value !== 'string' || value === '') return false;
  if ([...value].length > MEMBER_NAME_MAX) return false;
  if (FORBIDDEN.test(value)) return false;
  return NAME_ALPHABET.test(value) && HAS_LETTER_OR_DIGIT.test(value);
}

/** Two names are the same when they differ only by case or by Unicode composition. */
function foldName(value) {
  return value.normalize('NFC').toLowerCase();
}

/**
 * One item's text, split into the folder and the raw list of other names.
 * The EARLIEST separator wins, whichever it is: `Jean-Paul (JP)` is cut at
 * the parenthesis, and a hyphen without spaces around it is part of a name.
 *
 * @returns {{folder: string, names: string|null, unclosed?: true}}
 */
function splitItem(text) {
  const cuts = [];
  const colon = text.indexOf(':');
  if (colon !== -1) cuts.push({ at: colon, width: 1, kind: 'plain' });
  for (const sep of SPACED_SEPARATORS) {
    const at = text.indexOf(sep);
    if (at !== -1) cuts.push({ at, width: sep.length, kind: 'plain' });
  }
  const paren = text.indexOf('(');
  if (paren !== -1) cuts.push({ at: paren, width: 1, kind: 'paren' });
  if (cuts.length === 0) return { folder: text.trim(), names: null };

  cuts.sort((a, b) => a.at - b.at);
  const cut = cuts[0];
  const folder = text.slice(0, cut.at).trim();
  const rest = text.slice(cut.at + cut.width);
  if (cut.kind !== 'paren') return { folder, names: rest };
  // `(` … `)`: the list is what the parentheses hold, and nothing follows.
  const trimmed = rest.replace(/[ \t]+$/, '');
  if (!trimmed.endsWith(')')) return { folder, names: null, unclosed: true };
  return { folder, names: trimmed.slice(0, -1) };
}

const unreadable = (problem) => ({ readable: false, problem });

/**
 * Parse ONE Members section.
 *
 * @param {string} sectionText the section, its `## Members` heading line
 *   included or not — a heading is not a list item and is skipped either way
 * @returns {{readable: true, entries: Array<{folder: string, aliases: string[]}>, problem: null}
 *   | {readable: false, problem: string}}
 *
 * THE GRAMMAR, per top-level list item (`- ` or `* ` at column 0, outside
 * code fences and HTML comments): `<folder>`, optionally followed by ONE
 * separator among `:`, ` — `, ` – `, ` - `, `(` … `)` and a comma-separated
 * list of other names.
 *
 * REFUSED, each for the whole section:
 *   - no item at all;
 *   - a folder name or another name outside the alphabet (see `isMemberName`),
 *     an empty one included — `Camille:` and a trailing comma are not lists;
 *   - a folder name or another name listed twice, ignoring case: a name that
 *     points at two people is the case the convention itself refuses;
 *   - a list item of another shape (nested, `+`, numbered);
 *   - a hidden block anywhere in the section — a code fence, an HTML comment
 *     or block, an Obsidian `%%` comment: whether a line inside one is a
 *     member is a question for the vault's owner, not for a parser.
 */
export function parseMembersSection(sectionText) {
  if (typeof sectionText !== 'string') return unreadable('the Members section is not text');

  const items = [];
  for (const { line, kind } of classifyLines(sectionText)) {
    // A HIDDEN BLOCK REFUSES THE SECTION, it is not skipped. A fenced block,
    // an HTML comment or block, an Obsidian `%%` comment: each hides lines
    // from a reader, and a member listed inside one is either an example or a
    // person somebody switched off. Skipping it would answer that question
    // for the vault's owner — and a list read around a hidden block is a list
    // nobody can check against what they see in Obsidian.
    if (kind !== 'prose') {
      return unreadable('the Members section holds a hidden block (code fence, HTML comment or frontmatter): which lines are in force cannot be told');
    }
    if (line.includes('%%')) {
      return unreadable('the Members section holds an Obsidian %% comment: which lines are in force cannot be told');
    }
    if (HTML_BLOCK_LINE.test(line)) {
      return unreadable('the Members section holds an HTML block: which lines are in force cannot be told');
    }
    const item = TOP_LEVEL_ITEM.exec(line);
    if (item) {
      items.push(item[1]);
    } else if (OTHER_LIST_ITEM.test(line)) {
      return unreadable('the Members section holds a list item that is not a top-level "- " or "* " item (nested, "+" or numbered): other names go on the member\'s own line');
    }
  }
  if (items.length === 0) return unreadable('the Members section lists no member');

  const entries = [];
  const seen = new Set();
  const claim = (name) => {
    const key = foldName(name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  for (let i = 0; i < items.length; i += 1) {
    const where = `item ${i + 1} of ${items.length}`;
    const { folder, names, unclosed } = splitItem(items[i]);
    if (unclosed) return unreadable(`${where}: the parenthesis holding the other names is not closed at the end of the line`);
    if (!isMemberName(folder)) {
      return unreadable(`${where}: the folder name is not valid (1 to ${MEMBER_NAME_MAX} letters, digits, spaces, hyphens, apostrophes or dots)`);
    }
    if (!claim(folder)) return unreadable(`${where}: its folder name is already listed in this section (case ignored)`);
    const aliases = [];
    if (names !== null) {
      const parts = names.split(',').map((n) => n.trim());
      for (let j = 0; j < parts.length; j += 1) {
        if (!isMemberName(parts[j])) {
          return unreadable(`${where}: other name ${j + 1} of ${parts.length} is not valid (1 to ${MEMBER_NAME_MAX} letters, digits, spaces, hyphens, apostrophes or dots)`);
        }
        if (!claim(parts[j])) return unreadable(`${where}: other name ${j + 1} of ${parts.length} is already listed in this section (case ignored)`);
        aliases.push(parts[j]);
      }
    }
    entries.push({ folder, aliases });
  }
  return { readable: true, entries, problem: null };
}

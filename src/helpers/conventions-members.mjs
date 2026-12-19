/**
 * conventions-members — the Members section of a vault's conventions file,
 * read as TYPED DATA and never as prose.
 *
 * WHY A PARSER, AND WHY A STRICT ONE. The `family-routing` convention files a
 * note under `wiki/People/<member>/` after matching what a speaker says
 * against the vault's members. Until this module, an agent learned the
 * members by reading the Members section itself — the one part of a conventions file
 * that is written in the vault by whoever can write there, and that the
 * router's library cannot supply. A line of that section is therefore the
 * place where a sentence addressed to the agent could be planted and read as
 * a rule.
 *
 * So the section is not handed over. It is parsed into folder names and other
 * names, and the WHOLE section is refused when any one line of it is not
 * fully understood: a list that is half read would file a person's notes
 * under a name nobody chose, and nothing would say so.
 *
 * NAMES ARE UNTRUSTED DATA, AND STAY SO. The grammar below is narrow — thirty
 * characters, three words, one script, no punctuation beyond a hyphen and an
 * apostrophe, nothing invisible — and it still cannot tell a name from three
 * words somebody meant as an order: any alphabet that can spell `Marie Claire`
 * can spell a short imperative. An earlier version of this comment claimed
 * that an instruction could not be written in the alphabet; a review showed a
 * whole sentence passing. What the grammar does is bound what gets through
 * (short, visible, pathless, one per person); what keeps it from being
 * followed is that the caller hands the names over AS DATA TO MATCH AGAINST
 * and says so in the result itself (`RULES_PROVENANCE` in `vault-rules.mjs`).
 *
 * WHAT A REFUSAL NEVER CARRIES. `problem` names the rule that failed and the
 * position of the item — never the item's text. The text that failed the
 * grammar is exactly the text this module exists to keep away from a session.
 *
 * SPECIAL CHARACTERS ARE BUILT FROM CODE POINTS in this file, never typed: an
 * escape typed in a source file has been turned into raw bytes by this
 * project's editing tools before, and an invisible character in a source file
 * is a rule nobody can review.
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

/** The longest folder name or other name, in code points, after NFKC. */
export const MEMBER_NAME_MAX = 30;
/** The most words a name holds. */
export const MEMBER_NAME_MAX_WORDS = 3;
/** The most members a section lists. */
export const MEMBERS_MAX = 30;
/** The most other names one member carries. */
export const MEMBER_ALIASES_MAX = 5;

const APOSTROPHE = String.fromCharCode(0x2019);

/**
 * What a name may be made of: Unicode letters, combining marks, the ASCII
 * digits, the plain space, and `-`, `'`, the typographic apostrophe. No dot
 * (`..` is a path), no other punctuation, no symbol.
 */
const NAME_ALPHABET = new RegExp(`^[\\p{L}\\p{M}0-9 \\-'${APOSTROPHE}]+$`, 'u');

/**
 * Characters nobody sees, or that change how the others are shown: format
 * characters (zero-width, bidi controls, soft hyphen), control characters,
 * and everything Unicode marks "default ignorable" — which is where the
 * Hangul fillers sit, LETTERS by category and blank on screen.
 */
const INVISIBLE = /[\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}]/u;

const STARTS_WITH_LETTER = /^\p{L}/u;
const LETTER = /\p{L}/u;
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const GREEK = /\p{Script=Greek}/u;

/** How many of Latin / Cyrillic / Greek / anything-else the letters of `value` belong to. */
function scriptClassCount(value) {
  const classes = new Set();
  for (const ch of value) {
    if (!LETTER.test(ch)) continue;
    if (LATIN.test(ch)) classes.add('latin');
    else if (CYRILLIC.test(ch)) classes.add('cyrillic');
    else if (GREEK.test(ch)) classes.add('greek');
    else classes.add('other');
  }
  return classes.size;
}

/**
 * The form a name is SERVED in — its NFKC normalisation — or null when the
 * value is not a name.
 *
 * A NAME, after NFKC: 1 to 30 code points; at most three words separated by
 * ONE plain space; each word starts with a letter; letters, combining marks,
 * ASCII digits, `-`, `'` and the typographic apostrophe only; nothing
 * invisible; letters of ONE script class (Latin, Cyrillic, Greek, or the
 * rest taken together — a Japanese name mixes three scripts and is one name).
 *
 * The alphabet and the invisibility test are applied to the value AS TYPED
 * too: NFKC turns a no-break space into a space and a fullwidth digit into a
 * digit, and a name must not become valid by being normalised.
 *
 * @param {string} value already trimmed by the caller; a leading or trailing
 *   space is refused here, not removed
 * @returns {string|null}
 */
export function normaliseMemberName(value) {
  if (typeof value !== 'string' || value === '') return null;
  if (INVISIBLE.test(value) || !NAME_ALPHABET.test(value)) return null;
  const name = value.normalize('NFKC');
  if (INVISIBLE.test(name) || !NAME_ALPHABET.test(name)) return null;
  const length = [...name].length;
  if (length < 1 || length > MEMBER_NAME_MAX) return null;
  const words = name.split(' ');
  if (words.length > MEMBER_NAME_MAX_WORDS) return null;
  // An empty word is a leading, trailing or doubled space.
  if (!words.every((word) => STARTS_WITH_LETTER.test(word))) return null;
  if (scriptClassCount(name) !== 1) return null;
  return name;
}

/** Is `value`, already trimmed, a folder name or another name? */
export function isMemberName(value) {
  return normaliseMemberName(value) !== null;
}

/**
 * Cyrillic and Greek letters that are drawn like a Latin letter, each with
 * that Latin letter — lowercase, because the fold lowercases first. A SMALL
 * table, on purpose: the letters a Latin-alphabet name is made of. It is not
 * Unicode's confusables data, and a look-alike outside it is not caught.
 */
const LOOKALIKES = new Map([
  // Cyrillic
  [0x0430, 'a'], [0x0435, 'e'], [0x043E, 'o'], [0x0440, 'p'], [0x0441, 'c'],
  [0x0445, 'x'], [0x0443, 'y'], [0x0456, 'i'], [0x0458, 'j'], [0x0455, 's'],
  [0x043A, 'k'], [0x043C, 'm'], [0x0442, 't'], [0x0432, 'b'], [0x043D, 'h'],
  // Greek — the lowercase of the capitals that are drawn like Latin capitals
  [0x03B1, 'a'], [0x03B2, 'b'], [0x03B5, 'e'], [0x03B6, 'z'], [0x03B7, 'h'],
  [0x03B9, 'i'], [0x03BA, 'k'], [0x03BC, 'm'], [0x03BD, 'n'], [0x03BF, 'o'],
  [0x03C1, 'p'], [0x03C4, 't'], [0x03C5, 'y'], [0x03C7, 'x'],
].map(([point, latin]) => [String.fromCodePoint(point), latin]));

/**
 * The key two names are compared by: NFKC, lowercase, then each Cyrillic or
 * Greek look-alike replaced by its Latin letter. Two names with the same key
 * are ONE name for the duplicate check — which refuses the section, since a
 * name that points at two people is the case the convention itself refuses.
 *
 * The key is never served and never a folder: it only answers "the same?".
 */
export function foldMemberName(value) {
  let key = '';
  for (const ch of String(value).normalize('NFKC').toLowerCase()) key += LOOKALIKES.get(ch) ?? ch;
  return key;
}

/**
 * Line terminators other than LF (and the CR of a CRLF). A regular
 * expression's `.` and a split on `\n` do not agree with a renderer about
 * them: U+2028 put a second "line" inside one item, and the item vanished.
 * Any of them, anywhere in the section, refuses it.
 */
const EXOTIC_TERMINATORS = new Set([0x2028, 0x2029, 0x0085, 0x000B, 0x000C]);
function hasExoticLineTerminator(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (EXOTIC_TERMINATORS.has(code)) return true;
    if (code === 0x000D && text.charCodeAt(i + 1) !== 0x000A) return true; // a CR that is not part of CRLF
  }
  return false;
}

/**
 * A LIST MARKER, RECOGNISED WITHOUT LOOKING AT WHAT FOLLOWS IT. Any leading
 * white space (Unicode's, not only the space), then `-`, `*`, `+` or a
 * number with `.` or `)`, then the end of the line or something that is
 * white space or invisible. Whether the item is one this grammar READS is
 * decided afterwards — so that a marker with a no-break space, a zero-width
 * character or nothing at all after it is a malformed item, refused, and
 * never a line that silently was not an item.
 */
const LIST_MARKER = /^(\s*)([-*+]|\d{1,9}[.)])(?=$|[\s\p{Cf}\p{Default_Ignorable_Code_Point}])/u;

/**
 * A line that opens (or is) raw HTML: up to three spaces, then `<` and a tag
 * name, a closing slash, `!` or `?`. Markdown stops reading list items inside
 * an HTML block, so what follows one is not reliably a member line.
 */
const HTML_BLOCK_LINE = /^ {0,3}<[A-Za-z/!?]/;

/** An ATX heading line: it ends a list, it does not continue an item. */
const HEADING_LINE = /^#{1,6}(?:[ \t]|$)/;

/** The separators between a folder name and its other names, spaced ones first. */
const SPACED_SEPARATORS = [
  ` ${String.fromCharCode(0x2014)} `, // em dash
  ` ${String.fromCharCode(0x2013)} `, // en dash
  ' - ',
];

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
  if (cuts.length === 0) return { folder: trimPlain(text), names: null };

  cuts.sort((a, b) => a.at - b.at);
  const cut = cuts[0];
  const folder = trimPlain(text.slice(0, cut.at));
  const rest = text.slice(cut.at + cut.width);
  if (cut.kind !== 'paren') return { folder, names: rest };
  // `(` … `)`: the list is what the parentheses hold, and nothing follows.
  const trimmed = rest.replace(/[ \t]+$/, '');
  if (!trimmed.endsWith(')')) return { folder, names: null, unclosed: true };
  return { folder, names: trimmed.slice(0, -1) };
}

/**
 * Plain spaces and tabs only. `String.prototype.trim` also removes a no-break
 * space, a BOM and the Unicode line separators — which would turn a name with
 * an invisible edge into a valid one.
 */
function trimPlain(value) {
  return value.replace(/^[ \t]+|[ \t]+$/g, '');
}

const unreadable = (problem) => ({ readable: false, problem });

const NAME_RULE = `1 to ${MEMBER_NAME_MAX} characters, at most ${MEMBER_NAME_MAX_WORDS} words each starting with a letter, one alphabet, only letters, digits, single spaces, hyphens and apostrophes`;

/**
 * Parse ONE Members section.
 *
 * @param {string} sectionText the section, its `## Members` heading line
 *   included or not — a heading is not a list item and is skipped either way
 * @returns {{readable: true, entries: Array<{folder: string, aliases: string[]}>, problem: null}
 *   | {readable: false, problem: string}} names are served in NFKC form
 *
 * THE GRAMMAR, per top-level list item (`- ` or `* ` at column 0): `<folder>`,
 * optionally followed by ONE separator among `:`, ` — `, ` – `, ` - `,
 * `(` … `)` and a comma-separated list of other names.
 *
 * NO ITEM IS EVER SKIPPED. Every line is either blank, an item this grammar
 * reads in full, a line of prose separated from the items by a blank line, or
 * a reason to refuse the whole section.
 *
 * REFUSED, each for the whole section:
 *   - a line terminator other than LF / CRLF anywhere in it;
 *   - a hidden block — a code fence, an HTML comment or block, an Obsidian
 *     `%%` comment: whether a line inside one is a member is a question for
 *     the vault's owner, not for a parser;
 *   - a list marker with nothing after it, or followed by anything other than
 *     plain spaces or tabs;
 *   - a list item of another shape (nested, `+`, numbered);
 *   - an indented line, or a line right under an item: Markdown reads both as
 *     more of that item, and this grammar reads one line per person;
 *   - no item at all, or more than 30;
 *   - a folder name or another name that is not a name (`normaliseMemberName`),
 *     an empty one included — `Camille:` and a trailing comma are not lists;
 *   - more than 5 other names on one item;
 *   - a folder name or another name listed twice, compared by `foldMemberName`.
 */
export function parseMembersSection(sectionText) {
  if (typeof sectionText !== 'string') return unreadable('the Members section is not text');
  // BEFORE ANYTHING ELSE: every later step reads the section line by line,
  // and is only as good as the agreement on what a line is.
  if (hasExoticLineTerminator(sectionText)) {
    return unreadable('the Members section holds a line terminator other than a plain line feed (a Unicode line or paragraph separator, a vertical tab, a form feed, a lone carriage return): where its lines end cannot be told');
  }

  const items = [];
  let underAnItem = false;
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
    if (/^[ \t]*$/.test(line)) { underAnItem = false; continue; }

    const marker = LIST_MARKER.exec(line);
    if (marker) {
      const rest = line.slice(marker[0].length);
      if (rest.trim() === '') {
        return unreadable('the Members section holds a list marker with nothing after it: an empty item is not skipped');
      }
      if (marker[1] !== '' || (marker[2] !== '-' && marker[2] !== '*')) {
        return unreadable('the Members section holds a list item that is not a top-level "- " or "* " item (nested, "+" or numbered): other names go on the member\'s own line');
      }
      const gap = /^[ \t]+/.exec(rest);
      if (!gap) {
        return unreadable('the Members section holds a malformed list item (its marker is followed by a character that is not a plain space): it is not skipped');
      }
      items.push(rest.slice(gap[0].length).replace(/[ \t]+$/, ''));
      underAnItem = true;
      continue;
    }
    if (/^\s/u.test(line)) {
      return unreadable('the Members section holds an indented line: Markdown reads it as part of a list item, and this list is one line per person');
    }
    if (HEADING_LINE.test(line)) { underAnItem = false; continue; }
    if (underAnItem) {
      return unreadable('the Members section holds a line that continues the item above it: one line per person, and a blank line before any other text');
    }
  }
  if (items.length === 0) return unreadable('the Members section lists no member');
  if (items.length > MEMBERS_MAX) return unreadable(`the Members section lists more than ${MEMBERS_MAX} members`);

  const entries = [];
  const seen = new Set();
  const claim = (name) => {
    const key = foldMemberName(name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  for (let i = 0; i < items.length; i += 1) {
    const where = `item ${i + 1} of ${items.length}`;
    const { folder: rawFolder, names, unclosed } = splitItem(items[i]);
    if (unclosed) return unreadable(`${where}: the parenthesis holding the other names is not closed at the end of the line`);
    const folder = normaliseMemberName(rawFolder);
    if (folder === null) return unreadable(`${where}: the folder name is not valid (${NAME_RULE})`);
    if (!claim(folder)) return unreadable(`${where}: its folder name is already listed in this section (case and look-alike letters ignored)`);
    const aliases = [];
    if (names !== null) {
      const parts = names.split(',').map(trimPlain);
      if (parts.length > MEMBER_ALIASES_MAX) return unreadable(`${where}: more than ${MEMBER_ALIASES_MAX} other names`);
      for (let j = 0; j < parts.length; j += 1) {
        const alias = normaliseMemberName(parts[j]);
        if (alias === null) return unreadable(`${where}: other name ${j + 1} of ${parts.length} is not valid (${NAME_RULE})`);
        if (!claim(alias)) return unreadable(`${where}: other name ${j + 1} of ${parts.length} is already listed in this section (case and look-alike letters ignored)`);
        aliases.push(alias);
      }
    }
    entries.push({ folder, aliases });
  }
  return { readable: true, entries, problem: null };
}

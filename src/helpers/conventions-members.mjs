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
 * A STRICT PROFILE, NOT MARKDOWN. Under its heading, the section holds blank
 * lines and member lines, and nothing else: `- ` or `* ` at column 0, one
 * space or one tab, then the name. The two earlier versions tried to follow
 * Markdown — which lines are prose, which continue an item, which are hidden —
 * and each review found another construct read differently by a renderer
 * (a quoted list, an indented code item, a setext underline, a `$$` block).
 * A parser that accepts one shape and refuses every other line has no such
 * list to keep up with.
 *
 * LINEAR TIME, BY CONSTRUCTION. The section is refused on its SIZE before any
 * of it is read (8,000 characters, 200 per line), and what reads it is index
 * loops, not patterns: an unanchored `[ \t]+$` took 875 ms on one line of
 * 40,000 spaces, and four times that on twice as many. The few regular
 * expressions left test ONE character, or a string already bounded.
 *
 * NAMES ARE UNTRUSTED DATA, AND STAY SO. The grammar below is narrow — thirty
 * characters, three words, one script, no punctuation beyond a hyphen and an
 * apostrophe, nothing invisible — and it still cannot tell a name from three
 * words somebody meant as an order: any alphabet that can spell `Marie Claire`
 * can spell a short imperative. What the grammar does is bound what gets
 * through (short, visible, pathless, one per person); what keeps it from
 * being followed is that the caller hands the names over AS DATA TO MATCH
 * AGAINST and says so in the result itself (`RULES_PROVENANCE` in
 * `vault-rules.mjs`).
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
import { scanHeadings, normaliseHeadingText } from './markdown-headings.mjs';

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

/** The longest Members section this parser reads, in UTF-16 units. */
export const MEMBERS_SECTION_MAX_CHARS = 8000;
/** The longest line of it. */
export const MEMBERS_LINE_MAX_CHARS = 200;
/** The longest folder name or other name, in code points, after normalisation. */
export const MEMBER_NAME_MAX = 30;
/** The most words a name holds. */
export const MEMBER_NAME_MAX_WORDS = 3;
/** The most members a section lists. */
export const MEMBERS_MAX = 30;
/** The most other names one member carries. */
export const MEMBER_ALIASES_MAX = 5;
/** The most combining marks in a row. */
export const MEMBER_NAME_MAX_MARK_RUN = 2;

const SPACE = 0x20;
const TAB = 0x09;
const isPlainBlank = (code) => code === SPACE || code === TAB;

/**
 * `value` without its leading and trailing plain spaces and tabs — by index,
 * in one pass from each end.
 *
 * NOT `String.prototype.trim`, which also removes a no-break space, a BOM and
 * the Unicode line separators and would turn a name with an invisible edge
 * into a valid one. And NOT a regular expression: `/[ \t]+$/` restarts at
 * every space of a run that does not reach the end of the string, which is
 * the quadratic time a review measured.
 */
export function trimPlain(value) {
  let start = 0;
  let end = value.length;
  while (start < end && isPlainBlank(value.charCodeAt(start))) start += 1;
  while (end > start && isPlainBlank(value.charCodeAt(end - 1))) end -= 1;
  return value.slice(start, end);
}

/** Is the line empty, or made of plain spaces and tabs only? By index. */
function isBlankLine(line) {
  for (let i = 0; i < line.length; i += 1) {
    if (!isPlainBlank(line.charCodeAt(i))) return false;
  }
  return true;
}

const APOSTROPHE = String.fromCharCode(0x2019);

/**
 * What a name may be made of: Unicode letters, combining marks, the ASCII
 * digits, the plain space, and `-`, `'`, the typographic apostrophe. No dot
 * (`..` is a path), no other punctuation, no symbol. Applied to strings of
 * bounded length only (see `NAME_RAW_MAX`); the class has no alternative to
 * backtrack into.
 */
const NAME_ALPHABET = new RegExp(`^[\\p{L}\\p{M}0-9 \\-'${APOSTROPHE}]+$`, 'u');

/**
 * Characters nobody sees, or that change how the others are shown: format
 * characters (zero-width, bidi controls, soft hyphen), control characters,
 * and everything Unicode marks "default ignorable" — which is where the
 * Hangul fillers sit, LETTERS by category and blank on screen.
 */
const INVISIBLE = /[\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}]/u;

/** A name as typed is never longer than this; longer is refused unread. */
const NAME_RAW_MAX = MEMBERS_LINE_MAX_CHARS;

const LETTER = /^\p{L}$/u;
const MARK = /^\p{M}$/u;
const WHITESPACE = /^\s$/u;

/**
 * The scripts a name may be written in. AN EXPLICIT LIST: a letter of a
 * script that is not here refuses the name. The first version sorted letters
 * into Latin, Cyrillic, Greek and "the rest", and "the rest" let a Hebrew
 * letter sit beside an Arabic one as if they were one alphabet.
 */
const SCRIPTS = Object.freeze([
  'Latin', 'Greek', 'Cyrillic', 'Hebrew', 'Arabic', 'Devanagari', 'Han', 'Hiragana', 'Katakana',
  'Hangul', 'Thai', 'Armenian', 'Georgian',
].map((name) => ({ name, pattern: new RegExp(`^\\p{Script=${name}}$`, 'u') })));

/** The one legitimate mix: a Japanese name is written in up to three scripts. */
const JAPANESE = new Set(['Han', 'Hiragana', 'Katakana']);

/** The listed script of one character, or null (Common, Inherited, unlisted). */
function scriptOf(ch) {
  for (const script of SCRIPTS) {
    if (script.pattern.test(ch)) return script.name;
  }
  return null;
}

/**
 * Do the letters and marks of `name` belong together?
 *
 *   - every LETTER is of a listed script;
 *   - all letters are of ONE script, or of the Japanese three;
 *   - every combining MARK left after NFC is of a script the letters use —
 *     which refuses `Script=Inherited` overlays (U+0338 struck through a
 *     letter 29 times) and a Devanagari vowel sign on a Latin letter;
 *   - at most two marks in a row;
 *   - a mark follows a LETTER or another mark — never a hyphen, an
 *     apostrophe, a digit or a space (third review: a Hebrew letter, a hyphen
 *     and two Hebrew marks on the hyphen was accepted).
 */
function scriptsHold(name) {
  const letterScripts = new Set();
  const marks = [];
  let run = 0;
  let afterLetter = false;
  for (const ch of name) {
    if (MARK.test(ch)) {
      if (!afterLetter) return false;
      run += 1;
      if (run > MEMBER_NAME_MAX_MARK_RUN) return false;
      marks.push(ch);
      continue;
    }
    run = 0;
    afterLetter = LETTER.test(ch);
    if (!afterLetter) continue;
    const script = scriptOf(ch);
    if (script === null) return false;
    letterScripts.add(script);
  }
  if (letterScripts.size === 0) return false;
  if (letterScripts.size > 1 && ![...letterScripts].every((s) => JAPANESE.has(s))) return false;
  for (const mark of marks) {
    const script = scriptOf(mark);
    if (script === null || !letterScripts.has(script)) return false;
  }
  return true;
}

/**
 * The form a name is SERVED in — NFKC, then NFC — or null when the value is
 * not a name.
 *
 * A NAME, once normalised: 1 to 30 code points; at most three words separated
 * by ONE plain space; each word starts with a letter; letters, combining
 * marks, ASCII digits, `-`, `'` and the typographic apostrophe only; nothing
 * invisible; scripts and marks as `scriptsHold` requires.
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
  if (typeof value !== 'string' || value === '' || value.length > NAME_RAW_MAX) return null;
  if (INVISIBLE.test(value) || !NAME_ALPHABET.test(value)) return null;
  const name = value.normalize('NFKC').normalize('NFC');
  if (INVISIBLE.test(name) || !NAME_ALPHABET.test(name)) return null;
  const length = [...name].length;
  if (length < 1 || length > MEMBER_NAME_MAX) return null;
  const words = name.split(' ');
  if (words.length > MEMBER_NAME_MAX_WORDS) return null;
  // An empty word is a leading, trailing or doubled space.
  for (const word of words) {
    const first = word === '' ? '' : String.fromCodePoint(word.codePointAt(0));
    if (!LETTER.test(first)) return null;
  }
  if (!scriptsHold(name)) return null;
  return name;
}

/** Is `value`, already trimmed, a folder name or another name? */
export function isMemberName(value) {
  return normaliseMemberName(value) !== null;
}

/**
 * Names Windows keeps for devices, whatever their case and whatever follows a
 * dot: a folder called `CON` cannot be created there, and on a vault synced
 * to a Windows machine it is a folder that half the family cannot open.
 */
const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
]);

/**
 * May `name` — a NORMALISED member name — be a FOLDER? Other names are only
 * compared with what a speaker says; a folder name becomes a path segment.
 * Refused: a Windows device name, and a name ending with a dot or a space
 * (Windows drops both, so two names would be one folder). The grammar above
 * already has no dot and no trailing space; this check does not rely on it.
 */
export function isFolderName(name) {
  if (typeof name !== 'string' || name === '') return false;
  if (WINDOWS_RESERVED.has(name.toUpperCase())) return false;
  const last = name[name.length - 1];
  return last !== '.' && last !== ' ';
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

/** Both sharp s: U+00DF and the capital U+1E9E. */
const SHARP_S = new RegExp(`[${String.fromCodePoint(0x00DF)}${String.fromCodePoint(0x1E9E)}]`, 'gu');
const FINAL_SIGMA = String.fromCodePoint(0x03C2);
const SIGMA = String.fromCodePoint(0x03C3);

/**
 * The key two names are compared by: NFKC; upper case then lower case (a
 * plain lower-casing leaves `ß` and `SS` apart); the final sigma made an
 * ordinary one (lower-casing writes the SAME capital sigma in two ways,
 * depending on where it stands — which let a name and its own capitals sit
 * side by side); then each Cyrillic or Greek look-alike replaced by its
 * Latin letter. Two names with the same key are ONE name for the duplicate
 * check — which refuses the section, since a name that points at two people
 * is the case the convention itself refuses.
 *
 * The key is never served and never a folder: it only answers "the same?".
 *
 * MEASURED: after the upper-then-lower round trip, which sigma lower-casing
 * writes depends on its position alone, so two case-variants already agree
 * and the explicit sigma step changes no verdict on any input tried — a
 * mutation removing it alone survives the suite, while removing the round
 * trip is caught (by the sharp s) and removing both is caught (by the Greek
 * pair). It stays, as decided: it is what keeps the key right if the round
 * trip is ever replaced by a plain lower-casing.
 */
export function foldMemberName(value) {
  let key = '';
  // The sharp s, small (U+00DF) and CAPITAL (U+1E9E), is `ss` BEFORE the case
  // round trip: the small one upper-cases to `SS`, the capital one is already
  // upper case and lower-cases back to the small one — so `Straße` and
  // `STRAẞE` kept two keys, `strasse` and `straße` (third review).
  const sharpless = String(value).normalize('NFKC').replace(SHARP_S, 'ss');
  for (const ch of sharpless.toUpperCase().toLowerCase()) {
    const plain = ch === FINAL_SIGMA ? SIGMA : ch;
    key += LOOKALIKES.get(plain) ?? plain;
  }
  return key;
}

/** Line terminators other than LF (and the CR of a CRLF). */
const EXOTIC_TERMINATORS = new Set([0x2028, 0x2029, 0x0085, 0x000B, 0x000C]);

/**
 * The section cut into lines, or the reason it cannot be — in ONE pass over
 * its characters, and before anything else reads it.
 *
 * Refused here: a line terminator other than LF / CRLF (a pattern's `.` and
 * a renderer do not agree about U+2028; an item vanished that way), and a
 * line longer than the limit.
 *
 * @returns {{lines: string[]}|{problem: string}}
 */
function splitLines(text) {
  const lines = [];
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    const code = i < text.length ? text.charCodeAt(i) : 0x000A;
    if (EXOTIC_TERMINATORS.has(code) || (code === 0x000D && text.charCodeAt(i + 1) !== 0x000A)) {
      return { problem: 'the Members section holds a line terminator other than a plain line feed (a Unicode line or paragraph separator, a vertical tab, a form feed, a lone carriage return): where its lines end cannot be told' };
    }
    if (code !== 0x000A) {
      if (i - start >= MEMBERS_LINE_MAX_CHARS && code !== 0x000D) {
        return { problem: `the Members section holds a line longer than ${MEMBERS_LINE_MAX_CHARS} characters` };
      }
      continue;
    }
    const end = i > start && text.charCodeAt(i - 1) === 0x000D ? i - 1 : i;
    lines.push(text.slice(start, end));
    start = i + 1;
  }
  return { lines };
}

/** Is `line` the section's own `## Members` heading? The line is bounded. */
function isMembersHeadingLine(line) {
  if (!line.startsWith('## ') && !line.startsWith('##\t')) return false;
  const headings = scanHeadings(line);
  return headings.length === 1 && headings[0].level === 2
    && normaliseHeadingText(headings[0].text) === MEMBERS_SECTION_HEADING;
}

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
 * `indexOf` and `slice` only.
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
  const trimmed = trimPlain(rest);
  if (!trimmed.endsWith(')')) return { folder, names: null, unclosed: true };
  return { folder, names: trimmed.slice(0, -1) };
}

const unreadable = (problem) => ({ readable: false, problem });

const NAME_RULE = `1 to ${MEMBER_NAME_MAX} characters, at most ${MEMBER_NAME_MAX_WORDS} words each starting with a letter, one alphabet, only letters, digits, single spaces, hyphens and apostrophes`;
const LINE_RULE = 'under its heading, every line that is not blank must be a member line: "- " or "* " at the very start of the line, then the name';

/**
 * Parse ONE Members section.
 *
 * @param {string} sectionText the section, its `## Members` heading line
 *   included or not
 * @returns {{readable: true, entries: Array<{folder: string, aliases: string[]}>, problem: null}
 *   | {readable: false, problem: string}} names are served in NFKC + NFC form
 *
 * THE PROFILE. The first non-blank line may be the `## Members` heading.
 * Every other line is blank (empty, or plain spaces and tabs) or a MEMBER
 * LINE: `-` or `*` at column 0, exactly one space or one tab, then
 * `<folder>`, optionally followed by ONE separator among `:`, ` — `, ` – `,
 * ` - `, `(` … `)` and a comma-separated list of other names.
 *
 * REFUSED, each for the whole section:
 *   - more than 8,000 characters, or a line of more than 200 — before
 *     anything is read;
 *   - a line terminator other than LF / CRLF anywhere in it;
 *   - ANY other non-blank line: prose, a sub-heading, a block quote, an
 *     indented line, a nested or numbered or `+` item, a marker with nothing
 *     or with a second space after it, `-` glued to its text, a setext
 *     underline, a code fence, an HTML or Obsidian comment, a `$$` block;
 *   - no item at all, or more than 30;
 *   - a folder name or another name that is not a name (`normaliseMemberName`),
 *     an empty one included — `Camille:` and a trailing comma are not lists;
 *   - a folder name that cannot be a folder (`isFolderName`);
 *   - more than 5 other names on one item;
 *   - a folder name or another name listed twice, compared by `foldMemberName`.
 */
export function parseMembersSection(sectionText) {
  if (typeof sectionText !== 'string') return unreadable('the Members section is not text');
  // SIZE FIRST, then lines — before any pattern sees a character of it.
  if (sectionText.length > MEMBERS_SECTION_MAX_CHARS) {
    return unreadable(`the Members section is longer than ${MEMBERS_SECTION_MAX_CHARS} characters`);
  }
  const split = splitLines(sectionText);
  if (split.problem) return unreadable(split.problem);

  const items = [];
  let headingAllowed = true;
  for (const line of split.lines) {
    if (isBlankLine(line)) continue;
    if (headingAllowed) {
      headingAllowed = false;
      if (isMembersHeadingLine(line)) continue;
    }
    const marker = line.charCodeAt(0);
    const isItem = (marker === 0x2D || marker === 0x2A) // `-` or `*`
      && isPlainBlank(line.charCodeAt(1))
      && line.length > 2
      && !WHITESPACE.test(String.fromCodePoint(line.codePointAt(2)));
    if (!isItem) {
      return unreadable(`the Members section holds a line that is not a member line — ${LINE_RULE}, with exactly one space after the marker`);
    }
    items.push(trimPlain(line.slice(2)));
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
    if (!isFolderName(folder)) return unreadable(`${where}: the folder name cannot be a folder (a name Windows reserves for a device, or one ending with a dot or a space)`);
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

/**
 * conventions-discovery — ONE description of where a vault's conventions live,
 * and ONE deterministic plan for bringing them into a single file.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 * A vault's conventions file is found today BY NAME, at the three places of
 * `CLAUDE_MD_CANDIDATES`, by several code paths that do not behave alike: the
 * audit refuses two files, the installer picks, the docs sync counts. The
 * owner decided (2026-12-19) that the file becomes `wiki-meta/conventions.md`,
 * that a file is recognised by its STRUCTURE and not by its name, that a
 * `CLAUDE.md` which is not ours is never touched, and that two files of ours
 * are MERGED — the union of what each enables.
 *
 * This module is the single reader those later phases will share. It writes
 * nothing, moves nothing and rewires nothing: it describes, and it plans.
 *
 * ---------------------------------------------------------------------------
 * THE WAYS A READER LIKE THIS LOSES OR INVENTS SOMEBODY'S RULES, AND THE REFUSALS
 * ---------------------------------------------------------------------------
 *   1. "COULD NOT READ" TAKEN FOR "NOT THERE". A 500, a permission error or a
 *      path nobody probed is not an absent file. So an observation has FIVE
 *      states, only one of which is a confirmed absence, and a vault with
 *      anything else on a source path is `complete: false` — its plan is
 *      returned, and is not feasible. Two observations of one path that
 *      disagree are no observation at all (`UNKNOWN`), in whatever order
 *      they arrive.
 *   2. A LINE THAT MAY NOT BE WHAT IT LOOKS LIKE. A convention heading inside
 *      a code block, an HTML block, an Obsidian comment or a frontmatter that
 *      never closes is an example or a switched-off rule — and so is a
 *      Members section, a member, a declared language, or the heading that
 *      would end a section. ONE pass decides what is visible
 *      (`scanStructuralVisibility`) and every reader below asks it: what is
 *      not visible establishes no ownership, supplies no value and ends no
 *      section, and where the doubt touches a rule the merge is blocked until
 *      a human settles it.
 *   3. A FILE CLAIMED BECAUSE OF ITS NAME — OR OF A HEADER NOBODY CHECKED.
 *      `CLAUDE.md` at a vault root is the file Claude Code auto-loads for
 *      anybody; most of them are not ours. A document is ours when it carries
 *      our header, read by a grammar that accepts what this code writes and
 *      little else, or one of our headings where a reader certainly sees it.
 *      A header that CLAIMS to be ours and does not hold is neither.
 *   4. SOMEBODY'S WORDS IN A LOG. A description and a plan are read by tools,
 *      written to reports and kept. They carry paths, catalogue ids, line
 *      numbers, digests and codes of closed lists — and no heading, key,
 *      value or sentence that a vault's author wrote.
 *   5. A DIGEST THAT IDENTIFIES LESS THAN THE PLAN. A later phase will act on
 *      a plan the owner agreed to, named by its digest. The digest is over
 *      everything the plan decides and everything it decided FROM, under a
 *      versioned format (`computePlanDigest`).
 *
 * PURE: strings in, plans out. No filesystem, no network — the observations
 * come from `conventions-observe.mjs`, the catalogue from the caller. The one
 * built-in used is `node:crypto`, for digests.
 */
import crypto from 'node:crypto';

import { CLAUDE_MD_CANDIDATES } from './claude-md-conventions.mjs';
import { scanHeadings, classifyLines, normaliseHeadingText } from './markdown-headings.mjs';
import {
  BILINGUAL_EQUIVALENT, LANGUAGES_CONVENTION_ID, LANGUAGES_HEADING, RETIRED_BILINGUAL_ID,
  hasUnfilledPlaceholder, maskLanguagesValue, readVaultLanguages,
} from './convention-languages.mjs';
import { isBackupName } from './root-docs-filter.mjs';

const sha256 = (text) => crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');

// ---------------------------------------------------------------------------
// 1a. Path lists — four exports, never mixed
// ---------------------------------------------------------------------------

/** Where the conventions file lives from now on. */
export const CANONICAL_CONVENTIONS_PATH = 'wiki-meta/conventions.md';

/**
 * Where it lived before. IMPORTED, not re-typed: a second spelling of the
 * same three paths is how `scripts/setup-vault.mjs` came to need a test that
 * fails when the two definitions disagree.
 */
export const LEGACY_CONVENTIONS_PATHS = Object.freeze([...CLAUDE_MD_CANDIDATES]);

/**
 * Every path a conventions source may sit at, in the order a merge reads
 * them: the canonical file first, so that its values come first when two
 * files declare the same thing differently.
 */
export const SOURCE_PRECEDENCE = Object.freeze([CANONICAL_CONVENTIONS_PATH, ...LEGACY_CONVENTIONS_PATHS]);

/**
 * The directories a conventions source sits in — `.` is the vault's root.
 * Derived from the list above. They are the ONLY keys a description counts
 * backups under: constants of this file, never a directory name read from a
 * vault.
 */
export const BACKUP_DIRECTORIES = Object.freeze([...new Set(
  SOURCE_PRECEDENCE.map((p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.')),
)]);

const hostEntry = (path, kind, hosts) => Object.freeze({ path, kind, hosts: Object.freeze(hosts) });

/**
 * Files and directories that at least one agent host loads BY ITSELF when it
 * is started in a vault. This list answers a different question from the
 * three above — "what will a host read here without being asked", not "where
 * are our conventions" — and it is kept apart so that no reader ever treats a
 * host file as a conventions source because its name is on a list.
 *
 * `.clinerules` is on it twice on purpose: Cline reads it as a file or as a
 * directory of rule files.
 *
 * The `hosts` names are those of the phase's specification, not a measurement
 * made here: they say which host a path is attributed to, for a report.
 * Per-host provenance that was checked lives in `contracts/agent-host-targets.json`.
 */
export const HOST_INSTRUCTION_PATHS = Object.freeze([
  hostEntry('CLAUDE.md', 'file', ['claude-code']),
  hostEntry('CLAUDE.local.md', 'file', ['claude-code']),
  hostEntry('.claude/CLAUDE.md', 'file', ['claude-code']),
  hostEntry('AGENTS.md', 'file', ['codex', 'gemini', 'cursor', 'windsurf']),
  hostEntry('AGENTS.override.md', 'file', ['codex']),
  hostEntry('AGENTS.local.md', 'file', ['codex']),
  hostEntry('AGENT.md', 'file', ['amp']),
  hostEntry('GEMINI.md', 'file', ['gemini']),
  hostEntry('.cursorrules', 'file', ['cursor']),
  hostEntry('.windsurfrules', 'file', ['windsurf']),
  hostEntry('.clinerules', 'file', ['cline']),
  hostEntry('.roorules', 'file', ['roo']),
  hostEntry('.rules', 'file', ['zed']),
  hostEntry('.github/copilot-instructions.md', 'file', ['copilot']),
  hostEntry('.devin/global_rules.md', 'file', ['devin']),
  hostEntry('.windsurf/global_rules.md', 'file', ['windsurf']),
  hostEntry('.claude/rules', 'directory', ['claude-code']),
  hostEntry('.cursor/rules', 'directory', ['cursor']),
  hostEntry('.windsurf/rules', 'directory', ['windsurf']),
  hostEntry('.devin/rules', 'directory', ['devin']),
  hostEntry('.clinerules', 'directory', ['cline']),
  hostEntry('.cline/rules', 'directory', ['cline']),
  hostEntry('.roo/rules', 'directory', ['roo']),
  hostEntry('.continue/rules', 'directory', ['continue']),
  hostEntry('.github/instructions', 'directory', ['copilot']),
]);

// ---------------------------------------------------------------------------
// 1b. Observation states
// ---------------------------------------------------------------------------

/**
 * What a caller learned about one path.
 *
 * ABSENT IS A CONFIRMATION — a structured 404, no directory entry — and never
 * "the read failed". The three states below it exist so that a failed read
 * has somewhere to go that is not ABSENT:
 *
 *   INACCESSIBLE  the path was asked for and the answer was an error, or a
 *                 refusal (a link on the way, something that is not a file)
 *   MALFORMED     an answer came back and it is not text
 *   UNKNOWN       the path was not asked for at all — or was observed twice,
 *                 with two answers
 */
export const OBSERVATION = Object.freeze({
  PRESENT: 'present',
  ABSENT: 'absent',
  INACCESSIBLE: 'inaccessible',
  MALFORMED: 'malformed',
  UNKNOWN: 'unknown',
});

const OBSERVATION_STATES = new Set(Object.values(OBSERVATION));

// ---------------------------------------------------------------------------
// 1c. One document
// ---------------------------------------------------------------------------

/** The `type` a managed conventions file declares in its header. */
export const CONVENTIONS_FILE_TYPE = 'vault-conventions';

/** The header schema this code reads. An integer: `"1"` is not it. */
export const CONVENTIONS_SCHEMA = 1;

/**
 * Retired conventions and the current one each of them now means.
 *
 * A retired convention found in a file still ENABLES something: a vault that
 * carries `bilingual` has languages, and dropping the mapping would merge it
 * into a file that declares none. A retired id that is NOT here enables
 * nothing and blocks the merge (`retired-unmapped`) — guessing a successor
 * for it would be inventing a rule.
 */
export const RETIRED_ID_MAP = Object.freeze({
  [RETIRED_BILINGUAL_ID]: LANGUAGES_CONVENTION_ID,
  'tribu-routing': 'family-routing',
});

/** The typed section the `family-routing` convention reads its members from. */
export const MEMBERS_HEADING = 'Members';

/** The id of the convention that needs a Members section. */
const FAMILY_ROUTING_ID = 'family-routing';

/** Every `code` a header problem can carry. A problem is `{ code, line }` and nothing of the header's text. */
export const HEADER_PROBLEMS = Object.freeze([
  'unclosed',        // the block opens and never closes
  'not-key-value',   // a line of the block is not `key: value` as the grammar has it
  'duplicate-key',   // a key is declared a second time (the line is the second one)
  'type-not-exact',  // the claim is there, but not as the line `type: vault-conventions`
  'schema-missing',  // no `schema` key
  'schema-not-1',    // a `schema` that is not the integer 1
]);

/** Every `code` a doubt can carry. A doubt is `{ line, code }` and nothing of the line's text. */
export const DOUBT_CODES = Object.freeze([
  'heading-ambiguous',   // nobody can vouch for whether the heading is seen
  'boundary-ambiguous',  // a line inside the section may be the heading that ends it
  'value-ambiguous',     // a line that may be the section's languages value
  'item-ambiguous',      // a line that may be a member
]);

/**
 * The header a managed conventions file starts with — the one text later
 * phases write, and the one `classifyConventionsDocument` recognises. It ends
 * with a blank line so that a body can be appended as it is.
 */
export function renderConventionsHeader() {
  return `---\ntype: ${CONVENTIONS_FILE_TYPE}\nschema: ${CONVENTIONS_SCHEMA}\n---\n\n`;
}

/** The catalogue as a clean list, from the array or from the loader's result. */
function catalogueEntries(catalogue) {
  const list = Array.isArray(catalogue)
    ? catalogue
    : (Array.isArray(catalogue?.catalogue) ? catalogue.catalogue : []);
  return list.filter((e) => e && typeof e.id === 'string' && typeof e.heading === 'string' && e.heading.trim() !== '');
}

/** A heading as the catalogue compares it: no leading hashes, trimmed. */
function identityOf(heading) {
  return normaliseHeadingText(String(heading ?? '').replace(/^\s*#{1,6}[ \t]+/, ''));
}

/**
 * Text as two copies of the same section compare: one line-ending style, no
 * trailing whitespace on a line, none at the end. Nothing else is folded —
 * a changed word is a customised body, and must read as one.
 */
function comparable(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n')
    .replace(/\s+$/, '');
}

/** One leading BOM off a text. The adapters remove it; a caller of the pure functions may not have. */
function withoutBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// --- the header -------------------------------------------------------------

/**
 * Is this line blank AS MARKDOWN HAS IT: nothing, or spaces and tabs. Never
 * `trim()`, which also eats U+00A0 and a dozen other characters — a line
 * holding a no-break space is not blank to a renderer, and treating it as one
 * ended an HTML block early and showed this code a heading nobody sees.
 */
const isBlank = (line) => /^[ \t]*$/.test(line);

/**
 * A plain scalar: it STARTS with a letter or a digit, then letters, digits,
 * `.`, `-`, `_`, and spaces that are not at the end. The first character is
 * what keeps YAML's indicators out: `- item` is a sequence, not a word.
 */
const PLAIN = '[A-Za-z0-9](?:[A-Za-z0-9._ -]*[A-Za-z0-9._-])?';

/**
 * THE GRAMMAR OF ONE HEADER LINE — everything else is refused.
 *
 *   key     `[a-z][a-z0-9_-]*`, from column 0
 *   `: `    exactly one colon and exactly one space
 *   value   a plain scalar, or the same in matching single or double quotes
 *
 * So there is no flow collection (`[`, `{`), no block scalar (`|`, `>`), no
 * inline `#` comment, no anchor, no tag, no empty value, no continuation
 * line, no trailing space — none of the characters they need is in a value.
 * The previous version accepted ANY characters after a colon, so
 * `type:vault-conventions` and an unterminated `extra: [` were both a valid
 * header of ours. What this code writes (`renderConventionsHeader`) passes;
 * so does a flat key somebody adds by hand; a YAML document does not, and is
 * not meant to.
 */
const HEADER_LINE = new RegExp(`^([a-z][a-z0-9_-]*): (?:(${PLAIN})|"(${PLAIN})"|'(${PLAIN})')$`);

/**
 * THE CLAIM, READ LOOSELY ON PURPOSE. Whether a block says it is ours is
 * asked with a wide net, and whether it IS ours with the narrow grammar
 * above. The two are different questions: a block that claims and fails the
 * grammar is `invalid-header`, and must never be read as a stranger's
 * frontmatter and then become a `legacy-candidate` because of a heading below
 * it (the fallback two adversarial reviews reproduced).
 *
 * THE NET: a key spelled `type` — bare, quoted, in a flow mapping, as a
 * complex key (`? type`), in any case — whose VALUE REGION holds our type's
 * name. The value region is the rest of the key's line and every line after
 * it that does not start a new key: so a value on a continuation line, a
 * folded (`>`) or literal (`|`) block, an anchor or a tag in front of it, a
 * flow mapping broken over lines are all inside. It errs toward "claims": a
 * frontmatter that only looks like a claim is `invalid-header` and waits for
 * a human, which costs a question; the other error merges somebody's file.
 *
 * NOT CAUGHT, said so: a name written with escapes inside double quotes
 * (`"vault\u002dconventions"`), or produced by a YAML alias or merge key.
 */
const TYPE_KEY = /(?:^|[\s{,[?"'])type["']?[ \t]*:(.*)$/i;
const COMPLEX_TYPE_KEY = /^\s*\?\s*["']?type["']?\s*$/i;
/**
 * A line that starts a new key of the block, at column 0: a word, bare or
 * quoted, then a colon. Narrow on purpose — a line this does not recognise
 * stays in the value region above it, which is the side that claims.
 */
const NEW_KEY_LINE = /^["']?[A-Za-z0-9_][A-Za-z0-9_ .-]*["']?[ \t]*:(?:\s|$)/;

function blockClaims(lines) {
  for (let i = 0; i < lines.length; i += 1) {
    const key = TYPE_KEY.exec(lines[i]);
    if (!key && !COMPLEX_TYPE_KEY.test(lines[i])) continue;
    let region = key ? key[1] : '';
    for (let j = i + 1; j < lines.length && !NEW_KEY_LINE.test(lines[j]); j += 1) region += `\n${lines[j]}`;
    if (region.toLowerCase().includes(CONVENTIONS_FILE_TYPE)) return true;
  }
  return false;
}

/**
 * Read the document's header.
 *
 * It consults two keys only: `type` and `schema`. A header is not a place
 * this code takes paths, permissions or instructions from — whatever else a
 * file writes there is ignored, so that a file cannot widen what the router
 * does by declaring it.
 *
 * `present` means "this document CLAIMS to be a managed conventions file".
 * Only a claiming header is judged. A frontmatter that says anything else is
 * somebody's own — a note's tags, a nested list — and holding it to the flat
 * grammar would call every ordinary Obsidian page a damaged conventions file.
 *
 * For a block that never closes, the claim is looked for in the lines right
 * under the opener, up to the first blank line: a document that begins with a
 * thematic break and mentions the type somewhere in its prose is not a header.
 *
 * `problems` are `{ code, line }` with a code of `HEADER_PROBLEMS`. They never
 * quote a key or a value: both are the file's author's words.
 *
 * @returns {{present: boolean, schema: number|null, problems: Array<{code: string, line: number|null}>}}
 */
function readHeader(text) {
  const none = { present: false, schema: null, problems: [] };
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (!/^---[ \t]*$/.test(lines[0])) return none;
  let close = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---[ \t]*$/.test(lines[i])) { close = i; break; }
  }

  if (close === -1) {
    const blank = lines.findIndex((l, i) => i >= 1 && isBlank(l));
    const run = lines.slice(1, blank === -1 ? lines.length : blank).slice(0, 64);
    return blockClaims(run) ? { present: true, schema: null, problems: [{ code: 'unclosed', line: 1 }] } : none;
  }
  if (!blockClaims(lines.slice(1, close))) return none;

  const problems = [];
  const entries = [];
  for (let i = 1; i < close; i += 1) {
    const m = HEADER_LINE.exec(lines[i]);
    if (!m) {
      problems.push({ code: 'not-key-value', line: i + 1 });
      continue;
    }
    const quoted = m[2] === undefined;
    entries.push({ key: m[1], value: m[2] ?? m[3] ?? m[4], quoted, line: i + 1 });
  }
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.key)) problems.push({ code: 'duplicate-key', line: e.line });
    seen.add(e.key);
  }
  if (!entries.some((e) => e.key === 'type' && e.value === CONVENTIONS_FILE_TYPE)) {
    problems.push({ code: 'type-not-exact', line: null });
  }
  const declared = entries.find((e) => e.key === 'schema');
  let schema = null;
  if (!declared) {
    problems.push({ code: 'schema-missing', line: null });
  } else {
    if (!declared.quoted && /^-?\d+$/.test(declared.value)) schema = Number(declared.value);
    // The integer 1, written `1`: not `"1"`, not `1.0`, not `+1`, not `01`.
    if (declared.quoted || declared.value !== String(CONVENTIONS_SCHEMA)) problems.push({ code: 'schema-not-1', line: declared.line });
  }
  problems.sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity));
  return { present: true, schema, problems };
}

// --- structural visibility ----------------------------------------------------

/** The lines of `text`: 1-based number, offsets (`end` is past the terminator), and the text without `\r`. */
function splitLines(text) {
  const lines = [];
  let offset = 0;
  let no = 0;
  for (;;) {
    const nl = text.indexOf('\n', offset);
    const lineEnd = nl === -1 ? text.length : nl;
    const raw = text.slice(offset, lineEnd);
    no += 1;
    lines.push({ line: no, start: offset, end: nl === -1 ? text.length : nl + 1, text: raw.endsWith('\r') ? raw.slice(0, -1) : raw });
    if (nl === -1) break;
    offset = nl + 1;
  }
  return lines;
}

/** Columns of leading whitespace, a tab going to the next multiple of four. */
function indentWidth(line) {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}

/** A fence marker as CommonMark has it at the top level: up to three spaces, then the run. */
const FENCE_TOP = /^( {0,3})(`{3,}|~{3,})(.*)$/;
/** The same run behind anything a container may put in front: deeper indentation, `>`, a list marker. */
const FENCE_ANYWHERE = /^((?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))*[ \t]*)(`{3,}|~{3,})(.*)$/;

/** A backtick fence's info string may hold no backtick: such a line is inline code. */
const opensFence = (run, rest) => !(run[0] === '`' && rest.includes('`'));

/**
 * HTML BLOCKS, BY A SUPERSET RULE — not by CommonMark's tag grammar.
 *
 * The second version implemented that grammar (seven start conditions, a tag
 * expression) and a review walked through its gap in one line: `<span
 * title="a > b">` is a complete tag to CommonMark and was not one to the
 * expression, so the block it opens showed its headings here. A grammar that
 * must agree with a renderer character for character is a grammar to lose an
 * argument with. So: ANY line whose first character, after at most three
 * spaces, is `<` MAY open a hidden region.
 *
 *   `<pre` `<script` `<style` `<textarea`, `<!--`, `<?`, `<![CDATA[`, `<!X`
 *       hidden to the line holding the matching end marker — or to the end of
 *       the file when there is none
 *   anything else
 *       hidden to the next blank line
 *
 * WHAT IS CERTAIN AND WHAT IS NOT. Where the line is one of CommonMark's
 * start conditions that can interrupt a paragraph, spelled exactly (the five
 * first, and a block-level tag name), the region is hidden for certain.
 * Everywhere else — a tag this file does not know, a broken tag, a `<` that
 * starts a sentence — the line is read BOTH ways, as the start of a region
 * and as prose, and what follows is in doubt until the region would end.
 */
const HTML_BLOCK_TAGS = 'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';
/** Tested on the line from its `<`. `open` is the superset, `exact` the spelling that is certain. */
const HTML_TO_MARKER = [
  { end: 'raw', open: /^<(?:pre|script|style|textarea)/i, exact: /^<(?:pre|script|style|textarea)(?:[ \t>]|$)/i, skip: 1 },
  { end: 'comment', open: /^<!--/, exact: /^<!--/, skip: 4 },
  { end: 'instruction', open: /^<\?/, exact: /^<\?/, skip: 2 },
  { end: 'cdata', open: /^<!\[CDATA\[/, exact: /^<!\[CDATA\[/, skip: 9 },
  { end: 'declaration', open: /^<![A-Za-z]/, exact: /^<![A-Za-z]/, skip: 2 },
];
const HTML_BLOCK_TAG_EXACT = new RegExp(`^</?(?:${HTML_BLOCK_TAGS})(?:[ \\t>]|/>|$)`, 'i');
const HTML_ENDS = {
  raw: (s) => /<\/(?:pre|script|style|textarea)>/i.test(s),
  comment: (s) => s.includes('-->'),
  instruction: (s) => s.includes('?>'),
  cdata: (s) => s.includes(']]>'),
  declaration: (s) => s.includes('>'),
};

/**
 * THE STATES A READER CAN BE IN. Each carries `cont`: MAY A CONTAINER BE OPEN
 * — a list item or a block quote. It is what decides whether an indented
 * fence is "a fence at the top level" (one reading, certain) or "perhaps a
 * fence inside a list item, which the item's end closes" (two readings).
 */
const closed = (cont) => ({ t: 'closed', cont });
const stateKey = (s) => [s.t, s.cont, s.ch ?? '', s.len ?? '', s.end ?? '', s.col ?? '', s.container ?? ''].join('|');
const countObsidianMarks = (line) => line.split('%%').length - 1;
const countMathMarks = (line) => line.split('$$').length - 1;

/** A line that opens a container: a block quote mark or a list marker, at any depth. */
const CONTAINER_MARK = /^[ \t]*(?:>|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$))/;
const ATX_AT_COLUMN_0 = /^#{1,6}(?:[ \t]|$)/;

/**
 * May a container be open AFTER this line, for a reader in no block?
 *
 * It errs toward yes. It answers no in the two cases CommonMark leaves no
 * room in: a heading at column 0 (never a lazy continuation: it ends every
 * list and quote), and a line at column 0 that follows a blank line and opens
 * no container itself (after a blank line there is no paragraph left to
 * continue lazily).
 */
function containerAfter(cont, line, previousBlank) {
  if (CONTAINER_MARK.test(line)) return true;
  if (isBlank(line)) return cont;
  if (ATX_AT_COLUMN_0.test(line)) return false;
  if (previousBlank && !/^[ \t]/.test(line)) return false;
  return cont;
}

/** What a line with no block opener on it does to a reader that is in no block. */
function proseFromClosed(line, cont) {
  const marks = countObsidianMarks(line);
  // A line holding `%%` is hidden as a whole — the rule the `languages` value
  // reader already applies. An indented line is code, or the continuation of
  // a paragraph: in neither case a heading, a value or a member at column 0.
  // Neither is CERTAIN (a renderer that is not Obsidian shows `%%`).
  const hidden = marks > 0 || /^(?: {4,}| {0,3}\t)/.test(line);
  const obsidian = { t: 'obsidian', cont };
  let next = [closed(cont)];
  if (marks % 2 === 1) {
    // Inside inline code or after a backslash the marker opens nothing.
    next = /[`\\]/.test(line) ? [obsidian, closed(cont)] : [obsidian];
  }
  // An HTML comment opened in the middle of a line and not closed on it: a
  // comment if the paragraph runs on, plain text if it does not.
  const opener = line.lastIndexOf('<!--');
  if (opener !== -1 && line.indexOf('-->', opener + 4) === -1) {
    next = [...next, { t: 'html', end: 'comment', col: 0, container: false, cont }];
  }
  // `$$` opens a block of mathematics in Obsidian, whose lines are not
  // Markdown — and is also what two dollar signs in a sentence look like.
  // Never certain, so always both.
  if (countMathMarks(line) % 2 === 1) next = [...next, { t: 'math', cont }];
  return next.map((state) => ({ next: state, hidden, certain: false }));
}

/** Every reading of `line` by a reader that is in no block. */
function fromClosed(line, was, previousBlank) {
  if (isBlank(line)) return [{ next: closed(was), hidden: false, certain: false }];
  const cont = containerAfter(was, line, previousBlank);

  const top = FENCE_TOP.exec(line);
  if (top && opensFence(top[2], top[3])) {
    const col = top[1].length;
    // At column 0 a fence is a fence, and it ends any list before it. Indented,
    // it is one for certain only when no list item or quote can be open: else
    // it may sit in an item, whose end closes it whatever the document does
    // about a closing marker.
    const fence = { t: 'fence', ch: top[2][0], len: top[2].length, col, container: false, cont: col === 0 ? false : was };
    const out = [{ next: fence, hidden: true, certain: true }];
    if (col > 0 && was) out.push({ next: { ...fence, container: true }, hidden: true, certain: true });
    return out;
  }
  const deep = top ? null : FENCE_ANYWHERE.exec(line);
  if (deep && deep[1] !== '' && opensFence(deep[2], deep[3]) && cont) {
    // Deeper than three spaces, or behind `>` or a list marker: a fence only
    // if a container is open there. Both are followed. (With no container
    // possible, four spaces of indentation are indented code: prose below.)
    const fence = { t: 'fence', ch: deep[2][0], len: deep[2].length, col: Math.max(1, indentWidth(deep[1].replace(/[^ \t]/g, ' '))), container: true, cont };
    return [...proseFromClosed(line, cont), { next: fence, hidden: true, certain: true }];
  }

  const html = /^( {0,3})</.exec(line);
  if (html) {
    const col = html[1].length;
    const rest = line.slice(col);
    const out = [];
    let certain = false;
    const region = (end, sure) => {
      const block = { t: 'html', end, col, container: false, cont };
      out.push({ next: block, hidden: true, certain: sure });
      if (col > 0 && was) out.push({ next: { ...block, container: true }, hidden: true, certain: sure });
    };
    const marker = HTML_TO_MARKER.find((m) => m.open.test(rest));
    if (marker) {
      certain = marker.exact.test(rest);
      if (HTML_ENDS[marker.end](rest.slice(marker.skip))) out.push({ next: closed(cont), hidden: true, certain });
      else region(marker.end, certain);
    }
    if (!certain) {
      const sure = !marker && HTML_BLOCK_TAG_EXACT.test(rest);
      region('blank', sure);
      certain = sure;
    }
    // Whether Obsidian opens a `%%` comment on a line that also opens an HTML
    // block is not something to bet on: that reading is kept beside the other.
    if (countObsidianMarks(line) % 2 === 1) out.push({ next: { t: 'obsidian', cont }, hidden: true, certain: false });
    return certain ? out : [...out, ...proseFromClosed(line, cont)];
  }

  return proseFromClosed(line, cont);
}

/** Every reading of `line` by a reader in `state`: where it goes, whether the line is hidden from it, and for certain or not. */
function readings(state, line, previousBlank) {
  if (state.t === 'closed') return fromClosed(line, state.cont, previousBlank);
  if (state.t === 'obsidian') {
    if (countObsidianMarks(line) % 2 === 0) return [{ next: state, hidden: true, certain: false }];
    return (/[`\\]/.test(line) ? [closed(state.cont), state] : [closed(state.cont)]).map((next) => ({ next, hidden: true, certain: false }));
  }
  if (state.t === 'math') {
    return [{ next: countMathMarks(line) % 2 === 1 ? closed(state.cont) : state, hidden: true, certain: false }];
  }
  const blank = isBlank(line);
  // A block opened inside a container ends with it: a line that is not blank
  // and sits left of the opener is outside, and is read as such.
  if (state.container && !blank && indentWidth(line) < state.col) return fromClosed(line, state.cont, previousBlank);
  if (state.t === 'fence') {
    const m = (state.container ? FENCE_ANYWHERE : FENCE_TOP).exec(line);
    const run = m ? m[2] : '';
    const closes = m !== null && run[0] === state.ch && run.length >= state.len && isBlank(m[3]);
    return [{ next: closes ? closed(state.cont) : state, hidden: true, certain: true }];
  }
  const ended = state.end === 'blank' ? blank : HTML_ENDS[state.end](line);
  return [{ next: ended ? closed(state.cont) : state, hidden: true, certain: true }];
}

/**
 * A state the end of the file may find a reader in without anything being
 * left open: no block, or an HTML block of the kind a blank line ends — the
 * end of the file ends it just as well. A fence, a `<pre>`, a comment still
 * open there were never closed.
 */
const endsWithTheFile = (s) => s.t === 'closed' || (s.t === 'html' && s.end === 'blank');

/** More simultaneous readings than this and the pass stops arguing: the rest is doubtful. */
const MAX_READINGS = 48;

/**
 * THE ONE VISIBILITY PASS: for every line, is it where a reader sees it?
 *
 * ---------------------------------------------------------------------------
 * WHY A SET OF READINGS AND NOT A PARSER
 * ---------------------------------------------------------------------------
 * The first version asked the repository's heading scanner (code fences and
 * HTML comments at column 0), plus a second reading for fences indented by up
 * to three spaces. A review then showed a `<pre>` block, a `%%` comment and a
 * fence in a list item each supplying a heading, a Members section or a
 * language that no reader of the vault sees.
 *
 * Adding one more rule per construct does not close this, and the reason is
 * worth keeping: a fence marker is a TOGGLE. A reader that opens a fence
 * where there is none takes the next real opener for a closer, and from then
 * on reads the hidden lines as visible — it fails in the unsafe direction.
 * Whether an indented marker opens a fence depends on containers (a list
 * item, a block quote) this code does not parse, so any single reading can
 * be steered wrong.
 *
 * So the pass follows EVERY reading at once. At a line that can be read two
 * ways — an indented fence that a list item's end may have closed, a marker
 * behind `>` or a bullet, a `<` that may open an HTML block, `%%` beside a
 * backtick, a comment opened mid-line — both are kept.
 *
 * ---------------------------------------------------------------------------
 * THE THREE ANSWERS, AND WHAT EACH IS WORTH (the governing rule)
 * ---------------------------------------------------------------------------
 *   visible    no reading hides the line, AND the repository's own heading
 *              scanner (`classifyLines`) reads it as prose
 *   hidden     EVERY reading hides it, each for certain: a fence at column 0;
 *              an indented fence closed at the top level; a fence in a list
 *              item, while it lasts; an HTML block spelled as CommonMark has
 *              it; a closed frontmatter
 *   ambiguous  anything else
 *
 * CERTAINLY HIDDEN TEXT HAS NO EFFECT: it enables nothing, supplies no value,
 * ends no section — and blocks nothing. An example in a code block is an
 * example. GENUINELY AMBIGUOUS TEXT BLOCKS, where it touches a rule. (The
 * previous version blocked on both, and a document that merely QUOTES a
 * convention heading in a fenced example could not be merged at all.)
 *
 * The scanner keeps a veto on "visible" because other tools of this
 * repository cut sections with it: a line it would not read as prose, and
 * this pass would, is a line nobody can vouch for.
 *
 * NEVER CERTAIN, whatever the readings say: an Obsidian `%%` comment and a
 * `$$` block (another renderer shows them), indented code (it may be the
 * continuation of a paragraph), anything the superset HTML rule catches
 * beyond CommonMark's exact spellings, and ANY construct still open at the
 * end of the file — a fence nobody closed hides the rest of the document for
 * a renderer, and is far more often a typing mistake than an intention. An
 * opening `---` that never closes makes EVERY line ambiguous.
 *
 * @param {string} content the document (a leading BOM is ignored)
 * @returns {Array<{line: number, start: number, end: number, status: 'visible'|'hidden'|'ambiguous'}>}
 *   one entry per line; offsets are into the text WITHOUT its BOM. No text is
 *   returned.
 */
export function scanStructuralVisibility(content) {
  return visibilityOf(withoutBom(typeof content === 'string' ? content : ''))
    .map(({ line, start, end, status }) => ({ line, start, end, status }));
}

function visibilityOf(text) {
  const lines = splitLines(text);
  const shared = new Map();
  for (const l of classifyLines(text)) shared.set(l.lineNo, l.kind);

  let first = 0;
  if (/^---[ \t]*$/.test(lines[0].text)) {
    const close = lines.findIndex((l, i) => i >= 1 && /^---[ \t]*$/.test(l.text));
    if (close === -1) {
      for (const l of lines) l.status = 'ambiguous';
      return lines;
    }
    for (let i = 0; i <= close; i += 1) lines[i].status = shared.get(lines[i].line) === 'frontmatter' ? 'hidden' : 'ambiguous';
    first = close + 1;
  }

  const start = closed(false);
  let states = new Map([[stateKey(start), start]]);
  // The last line after which every reading was in no block: what is hidden
  // after it, by a construct that never closes, is not hidden for certain.
  let settled = first - 1;
  for (let i = first; i < lines.length; i += 1) {
    const l = lines[i];
    if (states.size > MAX_READINGS) {
      l.status = 'ambiguous';
      continue;
    }
    const previousBlank = i === first || isBlank(lines[i - 1].text);
    const next = new Map();
    let hiddenBy = 0;
    let certain = true;
    let total = 0;
    for (const state of states.values()) {
      for (const reading of readings(state, l.text, previousBlank)) {
        total += 1;
        if (reading.hidden) hiddenBy += 1;
        if (!reading.certain) certain = false;
        next.set(stateKey(reading.next), reading.next);
      }
    }
    if (hiddenBy === 0) l.status = shared.get(l.line) === 'prose' ? 'visible' : 'ambiguous';
    else l.status = hiddenBy === total && certain ? 'hidden' : 'ambiguous';
    states = next;
    if ([...states.values()].every(endsWithTheFile)) settled = i;
  }
  for (let i = settled + 1; i < lines.length; i += 1) {
    if (lines[i].status === 'hidden') lines[i].status = 'ambiguous';
  }
  return lines;
}

/** The ATX heading a single line is, by the shared scanner's own rules, or null. */
function atxOf(lineText) {
  const [heading] = scanHeadings(lineText);
  return heading && heading.style === 'atx' ? heading : null;
}

/** A setext underline, as the shared scanner has it. */
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;

/** May this line be a heading that ends a level-2 section? `previous` is the line above it. */
function mayEndSection(l, previous) {
  const atx = atxOf(l.text);
  if (atx && atx.level <= 2) return true;
  return SETEXT_UNDERLINE.test(l.text) && previous !== undefined && !isBlank(previous.text);
}

/** Is this line, alone under a languages heading, read as that section's value line? */
function mayBeLanguagesValue(lineText) {
  return readVaultLanguages(`## ${LANGUAGES_HEADING}\n${lineText}`).problem !== 'missing-value';
}

/** A top-level list item: `- ` or `* ` at column 0. */
const TOP_LEVEL_ITEM = /^[-*][ \t]/;

/**
 * Describe ONE document: is it ours, what does it enable, what else is in it.
 *
 * @param {string} content the document's text. A leading BOM is ignored; the
 *   lines and offsets returned are those of the text without it.
 * @param {Array<{id: string, heading: string, retired?: boolean}>|{catalogue: Array}} catalogue
 *   the convention library, as `loadConventionCatalogue()` returns it
 * @param {{snippets?: Record<string, string>, scaffolds?: Array<{name: string, text: string}>}} [options]
 *   `snippets` — the library's section texts by id, to tell a customised body
 *   from the library's; `scaffolds` — the router's own shipped templates, to
 *   tell an untouched one from somebody's file
 *
 * WHAT `kind` MEANS, AND WHY THE ORDER OF THE TESTS IS THE RULE:
 *
 *   managed           it starts with our header, and the header holds
 *   invalid-header    it starts with a header that CLAIMS to be ours and does
 *                     not hold (see `readHeader`). Tested BEFORE the headings:
 *                     a failed claim never becomes a legacy-candidate
 *   legacy-candidate  no claim, and at least one convention heading that is
 *                     certainly a heading
 *   scaffold          no convention at all, and the text IS one of the
 *                     router's shipped templates. An EDITED scaffold is
 *                     `foreign`: once somebody has written in it, it is theirs
 *   foreign           everything else, the empty document included — a file
 *                     with nothing of ours in it is not ours to claim
 *
 * ONE VISIBILITY PASS FEEDS EVERYTHING (`scanStructuralVisibility`):
 *
 *   - a catalogue heading on a VISIBLE line is an occurrence, and its section
 *     runs to the next VISIBLE heading of its level or higher;
 *   - a catalogue heading on an AMBIGUOUS line is an occurrence too —
 *     REPORTED, `uncertain`, enabling nothing, making no candidate, and
 *     blocking the merge;
 *   - an ambiguous line inside a section that may be the heading ending it
 *     (or, in the languages section, its value) makes THAT section uncertain;
 *   - a line that is CERTAINLY hidden — a catalogue heading quoted in a
 *     fenced example included — has no effect at all: it is not an
 *     occurrence, supplies nothing, ends nothing and casts no doubt.
 *
 * The same holds for the typed Members section and its items.
 *
 * NOTHING HERE CARRIES THE DOCUMENT'S PROSE. An occurrence's `heading` is the
 * CATALOGUE's heading it matched; everything else is ids, line numbers,
 * offsets, counts, digests and codes of closed lists. An unknown section is a
 * level, a line and the digest of its heading — the heading is its author's.
 */
export function classifyConventionsDocument(content, catalogue, options = {}) {
  const text = withoutBom(typeof content === 'string' ? content : '');
  const entries = catalogueEntries(catalogue);
  const snippets = options?.snippets && typeof options.snippets === 'object' ? options.snippets : {};
  const scaffolds = Array.isArray(options?.scaffolds) ? options.scaffolds : [];

  const header = readHeader(text);
  const lines = visibilityOf(text);
  // The document as a reader certainly sees it: every line that is not
  // visible is blanked, in place, so that offsets and line numbers are those
  // of `text`. The shared scanner then finds the headings among what is left.
  const masked = lines
    .map((l) => (l.status === 'visible' ? text.slice(l.start, l.end) : text.slice(l.start, l.end).replace(/[^\r\n]/g, ' ')))
    .join('');
  const visibleHeadings = scanHeadings(masked);
  // CERTAINLY HIDDEN LINES ARE NOT LOOKED AT AGAIN: they have no effect. Only
  // the lines nobody can vouch for are asked what they might be.
  const doubtful = lines.filter((l) => l.status === 'ambiguous');
  /** Where the level-2 section starting at `start` ends: the next visible heading that can end it. */
  const sectionEnd = (start) => visibleHeadings.find((h) => h.start > start && h.level <= 2)?.start ?? text.length;
  /** The ambiguous lines strictly inside a section. */
  const ambiguousInside = (start, end) => lines.filter((l) => l.status === 'ambiguous' && l.start > start && l.start < end);
  const isConventionShape = (h) => h !== null && h.style === 'atx' && h.indent === 0 && h.level === 2;

  // --- occurrences of catalogue headings, in document order -----------------
  // Two catalogue entries with one heading would report the same lines twice,
  // under two ids. The first — the offered one, the loader lists those first —
  // is the one a heading denotes.
  const byIdentity = new Map();
  for (const entry of entries) {
    const identity = identityOf(entry.heading);
    if (!byIdentity.has(identity)) byIdentity.set(identity, entry);
  }

  const found = [];
  for (const h of visibleHeadings) {
    const entry = isConventionShape(h) ? byIdentity.get(normaliseHeadingText(h.text)) : undefined;
    if (entry) found.push({ entry, line: h.line, start: h.start, end: sectionEnd(h.start), status: 'visible' });
  }
  for (const l of doubtful) {
    const h = atxOf(l.text);
    const entry = isConventionShape(h) ? byIdentity.get(normaliseHeadingText(h.text)) : undefined;
    if (entry) found.push({ entry, line: l.line, start: l.start, end: l.end, status: l.status });
  }
  found.sort((a, b) => a.start - b.start);

  const totals = new Map();
  for (const f of found) totals.set(f.entry.id, (totals.get(f.entry.id) ?? 0) + 1);
  const ordinal = new Map();
  const occurrences = found.map((f) => {
    const { entry } = f;
    const retired = entry.retired === true;
    const effectiveId = retired
      ? (Object.hasOwn(RETIRED_ID_MAP, entry.id) ? RETIRED_ID_MAP[entry.id] : null)
      : entry.id;
    const nth = (ordinal.get(entry.id) ?? 0) + 1;
    ordinal.set(entry.id, nth);

    const doubts = [];
    let bodyMatchesLibrary = null;
    let sectionSha256 = null;
    if (f.status !== 'visible') {
      doubts.push({ line: f.line, code: 'heading-ambiguous' });
    } else {
      const isLanguages = !retired && entry.id === LANGUAGES_CONVENTION_ID;
      for (const l of ambiguousInside(f.start, f.end)) {
        if (mayEndSection(l, lines[l.line - 2])) doubts.push({ line: l.line, code: 'boundary-ambiguous' });
        else if (isLanguages && mayBeLanguagesValue(l.text)) doubts.push({ line: l.line, code: 'value-ambiguous' });
      }
      const mine = text.slice(f.start, f.end);
      // The section is identified by its digest. Its text stays in the vault.
      sectionSha256 = sha256(mine);
      if (!retired && typeof snippets[entry.id] === 'string') {
        const theirs = snippets[entry.id];
        // The declared languages differ from one vault to the next on purpose:
        // the rule is compared, not the value (see `maskLanguagesValue`).
        const maskValue = entry.id === LANGUAGES_CONVENTION_ID;
        bodyMatchesLibrary = comparable(maskValue ? maskLanguagesValue(mine) : mine)
          === comparable(maskValue ? maskLanguagesValue(theirs) : theirs);
      }
    }
    return {
      id: entry.id,
      effectiveId,
      retired,
      // The CATALOGUE's heading, which this line equals — not a copy of the line.
      heading: identityOf(entry.heading),
      line: f.line,
      start: f.start,
      end: f.end,
      occurrence: nth,
      of: totals.get(entry.id),
      bodyMatchesLibrary,
      sectionSha256,
      doubts,
      uncertain: doubts.length > 0,
    };
  });

  const certain = occurrences.filter((o) => !o.uncertain);

  // --- what the certain occurrences enable ----------------------------------
  const enabled = new Set();
  const retiredUnmapped = [];
  for (const o of certain) {
    if (o.effectiveId !== null) enabled.add(o.effectiveId);
    else if (!retiredUnmapped.includes(o.id)) retiredUnmapped.push(o.id);
  }
  const enabledIds = inCatalogueOrder([...enabled], entries);

  // --- the languages each certain occurrence declares -----------------------
  const languages = [];
  for (const o of certain) {
    if (o.retired && o.id === RETIRED_BILINGUAL_ID) {
      languages.push({ source: 'bilingual', line: o.line, value: [...BILINGUAL_EQUIVALENT], problem: null });
    } else if (!o.retired && o.id === LANGUAGES_CONVENTION_ID) {
      // THAT section only, and only what is VISIBLE in it: the reader is
      // handed the masked text, so a value line inside any hidden block is
      // not there for it to find. (Read on the whole document, two languages
      // sections answer `duplicate-section` and neither value is seen —
      // while a merge needs each of them.)
      const section = masked.slice(o.start, o.end);
      const read = readVaultLanguages(section);
      let problem = read.problem;
      if (!read.installed) problem = 'missing-value';
      else if (hasUnfilledPlaceholder(section)) problem = 'unfilled-placeholder';
      languages.push({
        source: 'languages',
        line: o.line,
        // The value as PARSED — ISO 639-1 codes from a closed list — or null.
        // What the file actually wrote there is not returned.
        value: (problem ?? null) === null && Array.isArray(read.languages) ? [...read.languages] : null,
        problem: problem ?? null,
      });
    }
  }

  // --- level-2 sections that are not conventions ----------------------------
  const occurrenceStarts = new Set(found.filter((f) => f.status === 'visible').map((f) => f.start));
  const isMembersHeading = (h) => isConventionShape(h) && normaliseHeadingText(h.text) === MEMBERS_HEADING;
  const memberSections = [];
  const memberDoubts = [];
  const unknownSections = [];
  for (const h of visibleHeadings) {
    if (h.level !== 2 || occurrenceStarts.has(h.start)) continue;
    if (isMembersHeading(h)) {
      memberSections.push({ line: h.line, start: h.start, end: sectionEnd(h.start) });
    } else {
      // A line and a level. NOT a digest of the heading: a heading is often a
      // first name, and the sha256 of a first name is a first name to anybody
      // holding a list of them.
      unknownSections.push({ line: h.line, level: h.level });
    }
  }
  // A Members heading nobody can vouch for is not a section — and is not
  // nothing either: a merge must not pick its members somewhere else while
  // this one may be the real list.
  for (const l of doubtful) {
    if (isMembersHeading(atxOf(l.text))) memberDoubts.push({ line: l.line, code: 'heading-ambiguous' });
  }
  for (const s of memberSections) {
    for (const l of ambiguousInside(s.start, s.end)) {
      if (mayEndSection(l, lines[l.line - 2])) memberDoubts.push({ line: l.line, code: 'boundary-ambiguous' });
      else if (TOP_LEVEL_ITEM.test(l.text)) memberDoubts.push({ line: l.line, code: 'item-ambiguous' });
    }
  }
  memberDoubts.sort((a, b) => a.line - b.line);
  let membersProblem = null;
  if (memberSections.length > 1) membersProblem = 'duplicate';
  else if (memberDoubts.length > 0) membersProblem = 'uncertain';
  const membersPresent = memberSections.length === 1 && membersProblem === null;
  const members = {
    present: membersPresent,
    // Top-level items on VISIBLE lines of the section. A count: a member's
    // name is personal data, and a classification ends up in plans and logs.
    count: membersPresent
      ? lines.filter((l) => l.status === 'visible' && l.start > memberSections[0].start && l.start < memberSections[0].end && TOP_LEVEL_ITEM.test(l.text)).length
      : null,
    sections: memberSections,
    problem: membersProblem,
    doubts: memberDoubts,
  };

  // --- the kind -------------------------------------------------------------
  let kind;
  if (header.present) {
    kind = header.problems.length === 0 ? 'managed' : 'invalid-header';
  } else if (certain.length > 0) {
    kind = 'legacy-candidate';
  } else if (occurrences.length === 0 && scaffolds.some((s) => typeof s?.text === 'string' && comparable(withoutBom(s.text)) === comparable(text))) {
    kind = 'scaffold';
  } else {
    kind = 'foreign';
  }

  return {
    kind,
    header,
    occurrences,
    enabledIds,
    languages,
    typedConfig: { members },
    unknownSections,
    retiredUnmapped,
  };
}

/** `ids` in the order the catalogue offers them; an id it does not offer goes last, as met. */
function inCatalogueOrder(ids, entries) {
  const order = entries.filter((e) => e.retired !== true).map((e) => e.id);
  const have = new Set(ids);
  return [...order.filter((id) => have.has(id)), ...ids.filter((id) => !order.includes(id))];
}

// ---------------------------------------------------------------------------
// 1d. One vault
// ---------------------------------------------------------------------------

const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * A digest as it travels in a description: the three fields, each held to
 * what it may be, or null. A digest that is not a sha256 in hex, or does not
 * say what it is a digest OF, identifies nothing — and a description must not
 * carry whatever string an observation put there.
 */
function cleanDigest(digest) {
  if (!digest || typeof digest !== 'object') return null;
  if (digest.algorithm !== 'sha256' || (digest.domain !== 'bytes' && digest.domain !== 'text')) return null;
  if (typeof digest.value !== 'string' || !SHA256_HEX.test(digest.value)) return null;
  return { algorithm: 'sha256', domain: digest.domain, value: digest.value };
}

/**
 * The state an observation really supports. Anything that is not a known
 * state, and a PRESENT observation that carries no text, is downgraded —
 * never upgraded: an observation this code cannot read must not end up as a
 * confirmed absence or as an empty file.
 */
function stateOf(observation) {
  if (!observation || !OBSERVATION_STATES.has(observation.state)) return OBSERVATION.UNKNOWN;
  if (observation.state === OBSERVATION.PRESENT && typeof observation.content !== 'string') return OBSERVATION.MALFORMED;
  return observation.state;
}

/** `value` with every object's keys sorted, so that one content has one JSON. */
function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalJson(value[key]);
    return out;
  }
  return value === undefined ? null : value;
}

/**
 * A path as two spellings of one directory entry compare: one separator, one
 * Unicode form, ONE CASE. Always folded: the vaults this serves sit on
 * Windows volumes and SMB shares, where `CLAUDE.md` and `claude.md` are one
 * file. On a store that does tell them apart, folding can only turn two
 * agreeing observations of two files into a conflict — which costs a second
 * look, and never a wrong answer.
 */
const foldPath = (p) => p.replace(/\\/g, '/').normalize('NFC').toLowerCase();

/**
 * ONE verdict per directory entry, from EVERYTHING that was observed of it.
 *
 * The first version kept the FIRST observation of a path and dropped the
 * rest: four ABSENT then one UNKNOWN for the canonical path described a
 * complete vault, and the same five in the other order an incomplete one.
 * The second compared the observations of one path — inside one list, and by
 * exact spelling. A review then handed in every source path ABSENT and, on
 * the other list, `CLAUDE.md` PRESENT: the source list won, in silence, and
 * the vault was complete, empty and mergeable.
 *
 * So the two lists are reconciled TOGETHER, by folded path:
 *
 *   agreement     every observation of the entry gives the same state, and
 *                 the source observations (those that carry a content) the
 *                 same content and digest: they are one observation
 *   anything else NOBODY is believed: the entry is UNKNOWN. Not the worse
 *                 answer, not the first, not the list that looked harder — a
 *                 caller that reports a file both present and absent has not
 *                 observed it.
 *
 * A directory entry (`.clinerules` as a directory of rules) is another
 * question than the file of the same name, and has its own key.
 *
 * The outcome does not depend on the order, nor on which list said what.
 *
 * @returns {Map<string, {conflict: boolean, state: string|null, source: object|null}>}
 *   by key (`file` or `directory`, a tab, the folded path). `source` is the
 *   observation of the source list, when there is one and nothing conflicts.
 */
function reconcileObservations(observations, hostObservations) {
  const entries = new Map();
  const add = (o, channel) => {
    if (!o || typeof o.path !== 'string') return;
    const key = `${channel === 'host' && o.kind === 'directory' ? 'directory' : 'file'}\t${foldPath(o.path)}`;
    let entry = entries.get(key);
    if (!entry) {
      entry = { states: new Set(), fingerprints: new Set(), unreadable: false, source: null };
      entries.set(key, entry);
    }
    entry.states.add(OBSERVATION_STATES.has(o.state) ? o.state : OBSERVATION.UNKNOWN);
    if (channel !== 'source') return;
    try {
      entry.fingerprints.add(JSON.stringify(canonicalJson({
        state: o.state ?? null,
        content: typeof o.content === 'string' ? o.content : null,
        digest: o.digest ?? null,
      })));
    } catch {
      entry.unreadable = true;
    }
    entry.source ??= o;
  };
  for (const o of Array.isArray(observations) ? observations : []) add(o, 'source');
  for (const o of Array.isArray(hostObservations) ? hostObservations : []) add(o, 'host');

  const out = new Map();
  for (const [key, entry] of entries) {
    const conflict = entry.unreadable || entry.states.size > 1 || entry.fingerprints.size > 1;
    out.set(key, {
      conflict,
      state: conflict ? OBSERVATION.UNKNOWN : [...entry.states][0],
      source: conflict ? null : entry.source,
    });
  }
  return out;
}

/** The kinds a merge reads from. */
const MERGEABLE_KINDS = new Set(['managed', 'legacy-candidate']);

/**
 * Describe ONE vault from what was observed of it.
 *
 * @param {object} input
 * @param {Array<{path: string, state: string, content?: string, digest?: object, error?: object}>} input.observations
 *   one per path of `SOURCE_PRECEDENCE`. A path with no observation is
 *   UNKNOWN — "nobody looked" — and never ABSENT. A path observed twice with
 *   two answers is UNKNOWN as well — whichever list each answer came on, and
 *   whatever the case of its spelling (see `reconcileObservations`).
 * @param {Array<{path: string, kind?: 'file'|'directory', state: string}>} [input.hostObservations]
 *   what was observed of `HOST_INSTRUCTION_PATHS`. `kind` tells the two
 *   `.clinerules` entries apart; without it an observation is a file's. An
 *   observation here that contradicts one of `observations` makes that
 *   SOURCE unknown, and the vault incomplete.
 * @param {Array<{path: string}>} [input.backups] backup files seen beside the
 *   sources. COUNTED, never read as a source: a backup is the history of a
 *   file, and reading one as the vault's rules is the 2026-09-26
 *   misdiagnosis. The description gives a count per directory of
 *   `BACKUP_DIRECTORIES` and nothing else; a file whose name is not a
 *   backup's, or that sits in any other directory, is not counted.
 * @param {Array|{catalogue: Array}} input.catalogue
 * @param {Record<string, string>} [input.snippets]
 * @param {Array<{name: string, text: string}>} [input.scaffolds]
 *
 * `status`, FIRST MATCH WINS:
 *
 *   incomplete          a source path is neither PRESENT nor ABSENT. Nothing
 *                       else can be said about a vault half seen.
 *   canonical-occupied  the canonical path holds a file that is not a
 *                       conventions file of ours (foreign, a header that does
 *                       not hold, or an untouched scaffold). Later phases
 *                       must refuse to write there.
 *   mixed               a managed canonical file AND another source still to
 *                       be merged into it
 *   canonical           a managed canonical file, alone
 *   legacy-multiple     no managed canonical file, two or more sources
 *   legacy-single       no managed canonical file, one source
 *   none                no source at all
 *
 * The description carries no document text and no error text: a source is its
 * path, its state, its digest and its classification (see
 * `classifyConventionsDocument`). `library.snippetDigests` identifies the
 * library texts the classification compared against — the repository's own,
 * not the vault's — so that a plan can say which library it was made with.
 */
export function describeVaultConventions({
  observations, hostObservations, backups, catalogue, snippets, scaffolds,
} = {}) {
  const hostSupplied = Array.isArray(hostObservations);
  const reconciled = reconcileObservations(observations, hostSupplied ? hostObservations : []);

  const sources = SOURCE_PRECEDENCE.map((path) => {
    const entry = reconciled.get(`file\t${foldPath(path)}`);
    // Contradicted evidence is no evidence; and an entry only the host list
    // observed was probed, not read: as a SOURCE nobody looked at it.
    const observation = entry?.source ?? undefined;
    const state = stateOf(observation);
    return {
      path,
      role: path === CANONICAL_CONVENTIONS_PATH ? 'canonical' : 'legacy',
      state,
      digest: cleanDigest(observation?.digest),
      classification: state === OBSERVATION.PRESENT
        ? classifyConventionsDocument(observation.content, catalogue, { snippets, scaffolds })
        : null,
    };
  });

  const complete = sources.every((s) => s.state === OBSERVATION.PRESENT || s.state === OBSERVATION.ABSENT);
  const ofKind = (kind) => sources.filter((s) => s.classification?.kind === kind).map((s) => s.path);
  const managed = ofKind('managed');
  const candidates = ofKind('legacy-candidate');
  const scaffoldPaths = ofKind('scaffold');
  const foreign = ofKind('foreign');
  const invalid = ofKind('invalid-header');

  const canonical = sources[0];
  const canonicalKind = canonical.classification?.kind ?? null;
  const canonicalManaged = canonicalKind === 'managed';
  const others = sources.filter((s) => s !== canonical && MERGEABLE_KINDS.has(s.classification?.kind));
  // A file of ours WITHOUT its header sitting at the canonical path is a
  // source like any other: it is read, and a later phase gives it its header.
  const mergeable = sources.filter((s) => MERGEABLE_KINDS.has(s.classification?.kind));

  let status;
  if (!complete) status = 'incomplete';
  else if (canonical.state === OBSERVATION.PRESENT && !MERGEABLE_KINDS.has(canonicalKind)) status = 'canonical-occupied';
  else if (canonicalManaged) status = others.length > 0 ? 'mixed' : 'canonical';
  else if (mergeable.length > 1) status = 'legacy-multiple';
  else if (mergeable.length === 1) status = 'legacy-single';
  else status = 'none';

  // --- what agent hosts load by themselves ----------------------------------
  const sourceByPath = new Map(sources.map((s) => [s.path, s]));
  const ROUTER_KINDS = new Set(['managed', 'legacy-candidate', 'scaffold']);
  const hostInstructionFiles = HOST_INSTRUCTION_PATHS.map((entry) => {
    const observed = reconciled.get(`${entry.kind}\t${foldPath(entry.path)}`);
    const source = entry.kind === 'file' ? sourceByPath.get(entry.path) : undefined;
    let state = observed ? observed.state : OBSERVATION.UNKNOWN;
    // A host file that is also a source path was observed as a source: where
    // the two lists agree, the source's state is the one that was checked
    // against a content (a PRESENT without text is MALFORMED there).
    if (source && observed && !observed.conflict && source.state !== OBSERVATION.UNKNOWN) state = source.state;
    return {
      path: entry.path,
      kind: entry.kind,
      state,
      hosts: [...entry.hosts],
      // Ours only when the STRUCTURE says so. A `CLAUDE.md` that is foreign is
      // on this list with `false`: a host loads it, and the router leaves it.
      managedByRouter: Boolean(source && ROUTER_KINDS.has(source.classification?.kind)),
    };
  });

  const hiddenUnknown = hostInstructionFiles
    .filter((h) => h.path.startsWith('.') && h.state === OBSERVATION.UNKNOWN);
  const hiddenPathsObserved = hostSupplied && hiddenUnknown.length === 0;
  let note = null;
  if (!hostSupplied) {
    note = 'No host-instruction path was observed, so whether this vault holds hidden agent rule files is unknown, not "none".';
  } else if (hiddenUnknown.length > 0) {
    note = `${hiddenUnknown.length}/${hostInstructionFiles.filter((h) => h.path.startsWith('.')).length} hidden host-instruction paths were not observed, so whether this vault holds them is unknown, not "none".`;
  }

  // The library texts, by digest — of the EXACT text handed in, the one a
  // writer will put in a file. Not of the text as two copies are compared for
  // drift (`comparable`): that drops trailing spaces, and two trailing spaces
  // are a line break in Markdown. Two libraries that render differently must
  // not share an identity. Keyed by catalogue id only: a key the catalogue
  // does not know is nobody's snippet.
  const snippetDigests = {};
  if (snippets && typeof snippets === 'object') {
    for (const entry of catalogueEntries(catalogue)) {
      if (entry.retired !== true && typeof snippets[entry.id] === 'string') snippetDigests[entry.id] = sha256(snippets[entry.id]);
    }
  }

  // Backups: HOW MANY, beside which source. Not their paths — a backup's name
  // and the folder it was found in are whatever somebody typed. One is
  // counted when it sits in a source's directory AND is named after a source
  // of that directory (`CLAUDE.md.bak-…`): the backup of any other file is
  // not a conventions backup.
  const backupCounts = Object.fromEntries(BACKUP_DIRECTORIES.map((dir) => [dir, 0]));
  for (const b of Array.isArray(backups) ? backups : []) {
    if (!b || typeof b.path !== 'string') continue;
    const segments = b.path.replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.');
    const name = segments.pop();
    if (typeof name !== 'string' || !isBackupName(name)) continue;
    const beside = SOURCE_PRECEDENCE.find((source) => {
      const cut = source.lastIndexOf('/');
      const dir = cut === -1 ? '' : source.slice(0, cut);
      return foldPath(dir) === foldPath(segments.join('/')) && foldPath(name).startsWith(`${foldPath(source.slice(cut + 1))}.`);
    });
    if (beside !== undefined) backupCounts[beside.includes('/') ? beside.slice(0, beside.lastIndexOf('/')) : '.'] += 1;
  }

  return {
    complete,
    sources,
    managed,
    candidates,
    scaffolds: scaffoldPaths,
    foreign,
    invalid,
    hostInstructionFiles,
    status,
    coverage: { hiddenPathsObserved, note },
    library: { snippetDigests },
    backups: backupCounts,
  };
}

// ---------------------------------------------------------------------------
// 1e. The merge plan
// ---------------------------------------------------------------------------

/** Every reason a plan is not feasible. A plan is returned either way. */
export const MERGE_BLOCKERS = Object.freeze([
  'incomplete-observation',
  'canonical-occupied',
  'invalid-header',
  'missing-digest',
  'uncertain-occurrence',
  'retired-unmapped',
  'members-duplicate',
  'members-conflict',
  'members-uncertain',
]);

/**
 * The format of `planDigest`. Part of what is hashed: a digest of one format
 * is never one of another. `v3` because the library texts are now identified
 * by the digest of their exact text (`v2` hashed them with their trailing
 * spaces removed): the same plan does not hash to what it did.
 */
export const PLAN_DIGEST_VERSION = 'v3';

/**
 * Refuse anything that is not PLAIN JSON: null, a boolean, a string, a finite
 * number, an array of those, an object literal of those.
 *
 * `JSON.stringify` does not refuse the rest — it REWRITES it, quietly: a Map
 * and a Set become `{}` whatever they hold, `undefined` vanishes from an
 * object and becomes `null` in an array, `NaN` becomes `null`, a Date becomes
 * a string. Each of those is two different plans with one digest. A digest
 * that identifies a plan has to be computed from a value that has exactly one
 * JSON, or not at all.
 *
 * The errors name the KIND of what was refused and never its content.
 */
function assertPlainJson(value, depth = 0) {
  if (depth > 32) throw new TypeError('computePlanDigest: the plan is nested too deeply to be plain JSON');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('computePlanDigest: the plan holds a number that is not finite');
    return;
  }
  if (typeof value !== 'object') throw new TypeError(`computePlanDigest: the plan holds a value of type ${typeof value}`);
  if (Array.isArray(value)) {
    // By index, not `for…of` over entries only: a hole is an `undefined`.
    for (let i = 0; i < value.length; i += 1) assertPlainJson(value[i], depth + 1);
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError('computePlanDigest: the plan holds an object that is not a plain object');
  if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError('computePlanDigest: the plan holds a symbol key');
  for (const key of Object.keys(value)) assertPlainJson(value[key], depth + 1);
}

/** A field of the plan that must be a list — an absent or mistyped one is not an empty one. */
function listField(plan, name) {
  if (!Array.isArray(plan[name])) throw new TypeError(`computePlanDigest: the plan's ${name} is not a list`);
  return plan[name];
}
function objectField(plan, name) {
  if (plan[name] === null || typeof plan[name] !== 'object' || Array.isArray(plan[name])) {
    throw new TypeError(`computePlanDigest: the plan's ${name} is not an object`);
  }
  return plan[name];
}

/**
 * The digest that IDENTIFIES a plan — recomputable from the plan alone, so
 * that a later phase can check, before it acts, that the plan it holds is the
 * plan that was agreed.
 *
 * WHAT IS HASHED, and each is there because leaving it out let two different
 * plans share a digest (an adversarial review produced three):
 *
 *   catalogueVersion   which library
 *   observed           EVERY source path with its state, kind and digest — an
 *                      absent file, an unread one and somebody else's file at
 *                      the canonical path are three situations
 *   enabledIds         the union
 *   languages          the value, whether it is unresolved, each contribution
 *   members            where they are read from, how many, what is wrong
 *   archive            what would be preserved
 *   untouched          what is left alone, and why
 *   blockers           why it may not run
 *   divergentBodies    which sections differ from the library, by digest
 *   librarySnippets    the library texts of the enabled ids, by the digest of
 *                      their EXACT text
 *
 *   feasible, sources  what a later phase reads first: whether it may run, and
 *                      the files it would merge. Both follow from the above;
 *                      they are hashed so that neither can be edited alone
 *
 * NOT hashed: `report` (prose for a human, derived from the above) and the
 * line number of a divergent body (its digest says more).
 *
 * The hashed text is the version, a colon, and the canonical JSON (keys
 * sorted) of those fields.
 *
 * THE INPUT IS VALIDATED, not coerced: the whole plan must be plain JSON
 * (`assertPlainJson`), and each hashed field must be there with its type. A
 * plan that has been through `JSON.parse(JSON.stringify(plan))` is accepted
 * and hashes to the same digest.
 *
 * @param {ReturnType<typeof planConventionsMerge>} plan
 * @returns {string} sha256, hex
 * @throws {TypeError} when the plan is not plain JSON or lacks a hashed field
 */
export function computePlanDigest(plan) {
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) throw new TypeError('computePlanDigest: the plan is not an object');
  assertPlainJson(plan);
  const p = plan;
  const languages = objectField(p, 'languages');
  const members = objectField(p, 'members');
  const payload = canonicalJson({
    catalogueVersion: p.catalogueVersion ?? null,
    feasible: p.feasible === true,
    sources: listField(p, 'sources').map((s) => ({ path: s?.path ?? null, digest: s?.digest ?? null })),
    observed: listField(p, 'observed').map((o) => ({
      path: o?.path ?? null, state: o?.state ?? null, kind: o?.kind ?? null, digest: o?.digest ?? null,
    })),
    enabledIds: listField(p, 'enabledIds'),
    languages: {
      value: languages.value ?? null,
      unresolved: languages.unresolved === true,
      contributions: listField(languages, 'contributions'),
    },
    members: { from: members.from ?? null, count: members.count ?? null, problem: members.problem ?? null },
    archive: listField(p, 'archive'),
    untouched: listField(p, 'untouched'),
    blockers: listField(p, 'blockers'),
    divergentBodies: listField(p, 'divergentBodies').map((d) => ({
      id: d?.id ?? null, path: d?.path ?? null, sectionSha256: d?.sectionSha256 ?? null,
    })),
    librarySnippets: listField(p, 'librarySnippets'),
  });
  return sha256(`${PLAN_DIGEST_VERSION}:${JSON.stringify(payload)}`);
}

const listOf = (value) => (Array.isArray(value) ? value : []);

const copyDigest = (digest) => (digest ? { ...digest } : null);

/**
 * Plan the merge of a vault's conventions sources into one file. NOTHING IS
 * DONE: the plan says what a merge would read, enable, keep and leave alone,
 * and whether it may run at all.
 *
 * @param {ReturnType<typeof describeVaultConventions>} description
 * @param {{catalogue: Array|{catalogue: Array}, catalogueVersion: string}} context
 *   `catalogueVersion` is echoed and hashed: a plan made against one library
 *   is not the plan for another.
 *
 * THE RULES (owner decision D3, then two reviews):
 *
 *   UNION. Every certain occurrence of every managed or candidate source
 *   enables its id; a duplicate counts once; a convention absent from one
 *   file is not switched off by that absence. A file that is foreign, an
 *   untouched scaffold or a header that does not hold contributes NOTHING and
 *   is listed in `untouched`.
 *
 *   LANGUAGES ARE AN ORDERED UNION. Sources in `SOURCE_PRECEDENCE` order,
 *   occurrences in document order, each declared value in its own order, the
 *   first appearance of a code winning. The retired `bilingual` contributes
 *   `fr, en` AFTER every declared value, wherever it sits: it is what an old
 *   switch used to mean, and a vault whose owner later wrote `en` must not
 *   become French-first because the old switch is read first. With the
 *   convention enabled and no usable value anywhere, the value is `null` and
 *   `unresolved` — never an invented `fr`. That does not block: the id stays
 *   enabled and the gap is flagged for the owner.
 *
 *   MEMBERS COME FROM ONE PLACE. The first source, in precedence order, that
 *   holds exactly one Members section nobody doubts. Two sources each holding
 *   one is a conflict and blocks: two lists of people are not merged by a
 *   script. A Members section that may be hidden, or that holds a line that
 *   may be a hidden member, blocks too (`members-uncertain`) — it is not
 *   skipped in favour of another file's list.
 *
 *   DOUBT BLOCKS. An uncertain occurrence in ANY present source — a foreign
 *   one included, since only uncertain occurrences are what made it foreign —
 *   leaves the plan not feasible until a human says which reading is right.
 *
 *   A SOURCE IS NAMED BY ITS DIGEST. One that would be merged and carries no
 *   valid digest cannot be identified later: `missing-digest`.
 *
 * `report` is for a human and quotes no vault text: paths, ids, line numbers
 * and counts only. `planDigest` identifies the plan (`computePlanDigest`).
 */
export function planConventionsMerge(description, { catalogue, catalogueVersion } = {}) {
  const entries = catalogueEntries(catalogue);
  const all = Array.isArray(description?.sources) ? description.sources : [];
  const present = all.filter((s) => s.state === OBSERVATION.PRESENT && s.classification);
  const merging = present.filter((s) => MERGEABLE_KINDS.has(s.classification.kind));
  const blockers = new Set();
  const report = [];

  if (description?.complete !== true) {
    blockers.add('incomplete-observation');
    const unseen = all.filter((s) => s.state !== OBSERVATION.PRESENT && s.state !== OBSERVATION.ABSENT);
    report.push(unseen.length > 0
      ? `Not every source path could be observed (${unseen.map((s) => `${s.path}: ${s.state}`).join(', ')}): a file that could not be read is not an absent file.`
      : 'The description is not complete: no plan can be trusted.');
  }

  const canonical = all.find((s) => s.path === CANONICAL_CONVENTIONS_PATH);
  if (canonical?.state === OBSERVATION.PRESENT && !MERGEABLE_KINDS.has(canonical.classification?.kind)) {
    blockers.add('canonical-occupied');
    report.push(`${CANONICAL_CONVENTIONS_PATH} exists and is not a conventions file of the router (${canonical.classification?.kind ?? 'unreadable'}): it is never overwritten.`);
  }

  // --- what is left alone ---------------------------------------------------
  const untouched = present
    .filter((s) => !MERGEABLE_KINDS.has(s.classification.kind))
    .map((s) => ({ path: s.path, reason: s.classification.kind }));
  for (const u of untouched) {
    if (u.reason === 'invalid-header') {
      // It says it is ours and cannot be read as ours. Merging without it
      // would drop whatever it enables, in silence.
      blockers.add('invalid-header');
      report.push(`${u.path} starts with a conventions header that does not hold: it is left untouched, and must be repaired or set aside before a merge.`);
    } else {
      report.push(`${u.path} is left untouched (${u.reason}).`);
    }
  }

  // --- doubt, in any present source ----------------------------------------
  for (const s of present) {
    const uncertain = s.classification.occurrences.filter((o) => o.uncertain);
    if (uncertain.length === 0) continue;
    blockers.add('uncertain-occurrence');
    report.push(`${s.path}: ${uncertain.length} convention section(s) cannot be vouched for (line ${uncertain.map((o) => o.line).join(', ')}) — the heading, or a line that may end the section or give its value, sits in or near a code block, an HTML block, a comment or an unclosed frontmatter.`);
  }

  // --- the union ------------------------------------------------------------
  const enabled = [];
  const divergentBodies = [];
  for (const s of merging) {
    for (const id of s.classification.enabledIds) if (!enabled.includes(id)) enabled.push(id);
    if (s.classification.retiredUnmapped.length > 0) {
      blockers.add('retired-unmapped');
      report.push(`${s.path} carries retired convention(s) with no successor on record (${s.classification.retiredUnmapped.join(', ')}).`);
    }
    for (const o of s.classification.occurrences) {
      if (!o.uncertain && o.bodyMatchesLibrary === false) {
        divergentBodies.push({ id: o.id, path: s.path, line: o.line, sectionSha256: o.sectionSha256 ?? null });
      }
    }
  }
  const enabledIds = inCatalogueOrder(enabled, entries);

  // --- languages ------------------------------------------------------------
  const contributions = [];
  const explicit = [];
  const fallback = [];
  for (const s of merging) {
    for (const l of s.classification.languages) {
      contributions.push({ path: s.path, line: l.line, source: l.source, value: l.value ? [...l.value] : null, problem: l.problem ?? null });
      if (!Array.isArray(l.value)) continue;
      const into = l.source === 'bilingual' ? fallback : explicit;
      for (const code of l.value) into.push(code);
    }
  }
  const languagesEnabled = enabledIds.includes(LANGUAGES_CONVENTION_ID);
  const ordered = [...new Set([...explicit, ...fallback])];
  const languages = {
    value: languagesEnabled && ordered.length > 0 ? ordered : null,
    unresolved: languagesEnabled && ordered.length === 0,
    contributions,
  };
  if (languages.unresolved) {
    report.push('The languages convention is enabled and no source declares a readable value: the value is left unresolved, for the owner to give.');
  }

  // --- members --------------------------------------------------------------
  const membersOf = (s) => s.classification.typedConfig.members;
  const withMembers = merging.filter((s) => membersOf(s).present);
  const duplicated = merging.filter((s) => membersOf(s).problem === 'duplicate');
  const doubted = merging.filter((s) => membersOf(s).problem === 'uncertain');
  const members = {
    from: withMembers[0]?.path ?? null,
    count: withMembers.length > 0 ? membersOf(withMembers[0]).count : null,
    problem: null,
  };
  if (doubted.length > 0) {
    blockers.add('members-uncertain');
    members.problem = 'uncertain';
    report.push(`${doubted.map((s) => `${s.path} (line ${listOf(membersOf(s).doubts).map((d) => d.line).join(', ')})`).join('; ')}: a Members section, or a line of one, may be hidden — it is neither read nor skipped.`);
  }
  if (duplicated.length > 0) {
    blockers.add('members-duplicate');
    members.problem = 'duplicate';
    report.push(`${duplicated.map((s) => s.path).join(', ')}: more than one Members section in the same file.`);
  }
  if (withMembers.length > 1) {
    blockers.add('members-conflict');
    members.problem = 'conflict';
    report.push(`${withMembers.map((s) => s.path).join(', ')} each hold a Members section: two lists of people are not merged automatically.`);
  }
  if (members.problem === null && withMembers.length === 0 && enabledIds.includes(FAMILY_ROUTING_ID)) {
    members.problem = 'missing';
    report.push(`${FAMILY_ROUTING_ID} is enabled and no source holds a Members section.`);
  }

  // --- what the plan reads, and what it must preserve -----------------------
  const sources = merging.map((s) => ({ path: s.path, digest: copyDigest(s.digest) }));
  const undigested = sources.filter((s) => s.digest === null);
  if (undigested.length > 0) {
    blockers.add('missing-digest');
    report.push(`${undigested.map((s) => s.path).join(', ')}: no valid sha256 digest came with the observation, so the file a merge would read cannot be identified later.`);
  }
  // A managed canonical file that is the only source is already the result:
  // nothing would be rewritten, so nothing needs preserving.
  const nothingToMerge = merging.length === 0
    || (merging.length === 1 && merging[0].path === CANONICAL_CONVENTIONS_PATH && merging[0].classification.kind === 'managed');
  const archive = nothingToMerge ? [] : sources.map((s) => ({ path: s.path, digest: copyDigest(s.digest) }));
  const observed = all.map((s) => ({
    path: s.path, state: s.state, kind: s.classification?.kind ?? null, digest: copyDigest(s.digest),
  }));
  const snippetDigests = description?.library?.snippetDigests ?? {};
  const librarySnippets = enabledIds.map((id) => ({
    id,
    sha256: typeof snippetDigests[id] === 'string' && SHA256_HEX.test(snippetDigests[id]) ? snippetDigests[id] : null,
  }));

  report.unshift(merging.length === 0
    ? 'No conventions source to merge.'
    : `${merging.length} source(s) to read (${sources.map((s) => s.path).join(', ')}); ${enabledIds.length} convention(s) enabled by their union.`);
  if (divergentBodies.length > 0) {
    report.push(`${divergentBodies.length} section(s) differ from the library's text and are kept as written (${divergentBodies.map((d) => `${d.id} in ${d.path}`).join(', ')}).`);
  }

  const blockerList = MERGE_BLOCKERS.filter((b) => blockers.has(b));
  const plan = {
    feasible: blockerList.length === 0,
    blockers: blockerList,
    catalogueVersion: catalogueVersion ?? null,
    observed,
    sources,
    enabledIds,
    languages,
    members,
    divergentBodies,
    archive,
    untouched,
    librarySnippets,
    report,
    planDigestVersion: PLAN_DIGEST_VERSION,
  };
  plan.planDigest = computePlanDigest(plan);
  return plan;
}

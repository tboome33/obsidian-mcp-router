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
 * THE THREE WAYS A READER LIKE THIS LOSES SOMEBODY'S RULES, AND THE REFUSALS
 * ---------------------------------------------------------------------------
 *   1. "COULD NOT READ" TAKEN FOR "NOT THERE". A 500, a permission error or a
 *      path nobody probed is not an absent file. A plan built on it merges one
 *      file and forgets the other, which then reads as "the vault lost four
 *      conventions". So an observation has FIVE states, only one of which is a
 *      confirmed absence, and a vault with anything else on a source path is
 *      `complete: false` — its plan is returned, and is not feasible.
 *   2. A HEADING THAT MAY NOT BE ONE. A convention heading shown inside a code
 *      block that an indented fence opens, or inside an Obsidian comment, is
 *      an example or a switched-off rule. Reading it as installed turns a
 *      vault's documentation into a rule it never chose; ignoring it in
 *      silence drops a rule when the "example" was real. Such an occurrence is
 *      `uncertain`: reported, enabling nothing, and blocking the merge until a
 *      human settles which reading is right.
 *   3. A FILE CLAIMED BECAUSE OF ITS NAME. `CLAUDE.md` at a vault root is the
 *      file Claude Code auto-loads for anybody; most of them are not ours. A
 *      document is ours when it carries our header or one of our headings —
 *      otherwise it is `foreign`, listed, and contributes nothing.
 *
 * PURE: strings in, plans out. No filesystem, no network — the observations
 * come from `conventions-observe.mjs`, the catalogue from the caller. The one
 * built-in used is `node:crypto`, for the plan's digest.
 */
import crypto from 'node:crypto';

import {
  CLAUDE_MD_CANDIDATES, findConventionSection, sectionBoundaryDoubts,
} from './claude-md-conventions.mjs';
import { scanHeadings, classifyLines, normaliseHeadingText } from './markdown-headings.mjs';
import {
  BILINGUAL_EQUIVALENT, LANGUAGES_CONVENTION_ID, RETIRED_BILINGUAL_ID,
  hasUnfilledPlaceholder, maskLanguagesValue, readVaultLanguages,
} from './convention-languages.mjs';
import { isBackupName } from './root-docs-filter.mjs';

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
 * ABSENT IS A CONFIRMATION — a 404, an ENOENT — and never "the read failed".
 * The three states below it exist so that a failed read has somewhere to go
 * that is not ABSENT:
 *
 *   INACCESSIBLE  the path was asked for and the answer was an error
 *   MALFORMED     an answer came back and it is not text
 *   UNKNOWN       the path was not asked for at all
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

const KEY_VALUE = /^([A-Za-z_][A-Za-z0-9_-]*):[ \t]*(.*?)[ \t]*$/;

/** A scalar with one pair of matching quotes removed — YAML reads both as the same string. */
function unquoted(value) {
  const m = /^(["'])(.*)\1$/.exec(value);
  return m ? m[2] : value;
}

/**
 * Read the document's header — a small STRICT parser, on purpose.
 *
 * It accepts flat `key: value` scalars, blank lines and `#` comment lines, and
 * nothing else, and it consults two keys only: `type` and `schema`. A header
 * is not a place this code takes paths, permissions or instructions from —
 * whatever else a file writes there is ignored, so that a file cannot widen
 * what the router does by declaring it.
 *
 * `present` means "this document CLAIMS to be a managed conventions file": it
 * opens a frontmatter block and that block says `type: vault-conventions`.
 * Only a claiming header is judged. A frontmatter that says anything else is
 * somebody's own — a note's tags, a nested list — and holding it to the flat
 * grammar would call every ordinary Obsidian page a damaged conventions file.
 *
 * A CLAIM THAT DOES NOT HOLD IS NOT A NON-CLAIM. A header that says
 * `vault-conventions` and then repeats a key, lacks `schema`, declares another
 * schema, or never closes, is `invalid-header` — neither managed (its content
 * cannot be trusted to be what this code wrote) nor foreign (it is plainly
 * meant to be ours, and treating it as a stranger would merge the vault
 * without it).
 *
 * For a block that never closes, the claim is looked for only in the run of
 * header-shaped lines right under the opener: a document that begins with a
 * thematic break and mentions the type somewhere in its prose is not a header.
 *
 * @returns {{present: boolean, schema: number|null, problems: string[]}}
 */
function readHeader(content) {
  const none = { present: false, schema: null, problems: [] };
  if (!/^---[ \t]*(\r?\n|$)/.test(content)) return none;
  const lines = content.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  let close = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---[ \t]*$/.test(lines[i])) { close = i; break; }
  }

  const entries = [];
  const unsupported = [];
  const limit = close === -1 ? lines.length : close;
  for (let i = 1; i < limit; i += 1) {
    const line = lines[i];
    if (line.trim() === '' || /^#/.test(line)) continue;
    const m = KEY_VALUE.exec(line);
    if (m) {
      entries.push({ key: m[1], value: m[2], line: i + 1 });
    } else if (close === -1) {
      break;
    } else {
      unsupported.push(i + 1);
    }
  }

  const claims = entries.some((e) => e.key === 'type' && unquoted(e.value) === CONVENTIONS_FILE_TYPE);
  if (!claims) return none;

  const schemas = entries.filter((e) => e.key === 'schema');
  const schema = schemas.length > 0 && /^-?\d+$/.test(schemas[0].value) ? Number(schemas[0].value) : null;
  if (close === -1) return { present: true, schema, problems: ['the header block is never closed'] };

  const problems = [];
  for (const n of unsupported) problems.push(`line ${n} of the header is not a flat "key: value" scalar`);
  const seen = new Set();
  const duplicated = new Set();
  for (const e of entries) {
    if (seen.has(e.key)) duplicated.add(e.key);
    seen.add(e.key);
  }
  for (const key of duplicated) problems.push(`the header declares the key "${key}" more than once`);
  if (schemas.length === 0) {
    problems.push('the header declares no schema');
  } else if (schemas[0].value !== String(CONVENTIONS_SCHEMA)) {
    problems.push(`the header's schema is not the integer ${CONVENTIONS_SCHEMA}`);
  }
  return { present: true, schema, problems };
}

/**
 * The 1-based lines of `content` that Obsidian hides inside a `%% … %%`
 * comment.
 *
 * The shared scanner does not know `%%` — a heading inside one is still a
 * heading for it, a limit left as it is because changing it would change
 * heading detection for every other reader. So the rule is applied here, and
 * it is the SAME rule the `languages` value reader applies (see `valueLines`
 * in `convention-languages.mjs`): prose lines only, a line holding `%%` is
 * hidden, and an odd number of `%%` on a line opens or closes a comment. Two
 * rules for one syntax is how that reader came to disagree with the scanner.
 */
function obsidianCommentLines(content) {
  const hidden = new Set();
  let inComment = false;
  for (const { line, lineNo, kind } of classifyLines(content)) {
    if (kind !== 'prose') continue;
    const marks = line.split('%%').length - 1;
    if (inComment || marks > 0) hidden.add(lineNo);
    if (marks % 2 === 1) inComment = !inComment;
  }
  return hidden;
}

/** Top-level list items (`- ` / `* ` at column 0) of a section, outside fences and comments. */
function countTopLevelItems(sectionText) {
  let count = 0;
  for (const { line, kind } of classifyLines(sectionText)) {
    if (kind === 'prose' && /^[-*][ \t]/.test(line)) count += 1;
  }
  return count;
}

/**
 * Describe ONE document: is it ours, what does it enable, what else is in it.
 *
 * @param {string} content the document's text (a leading BOM already removed
 *   by whoever read it — see `conventions-observe.mjs`)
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
 *   invalid-header    it starts with a header that claims to be ours and does
 *                     not hold (see `readHeader`)
 *   legacy-candidate  no header, and at least one convention heading that is
 *                     certainly a heading
 *   scaffold          no convention at all, and the text IS one of the
 *                     router's shipped templates. An EDITED scaffold is
 *                     `foreign`: once somebody has written in it, it is theirs
 *   foreign           everything else, the empty document included — a file
 *                     with nothing of ours in it is not ours to claim
 *
 * AN UNCERTAIN OCCURRENCE NEVER MAKES A CANDIDATE AND NEVER ENABLES AN ID. It
 * is uncertain when the two fence readings of `sectionBoundaryDoubts` disagree
 * about its section, or when its heading line sits inside an Obsidian comment.
 * It is still listed, with its doubts, because the caller must be able to show
 * the owner the lines — a doubt that is dropped is a rule that silently
 * changed state.
 *
 * NOTHING HERE CARRIES THE DOCUMENT'S PROSE. Occurrences and sections are
 * headings, lines and offsets; the Members section is a count. A member's
 * name is personal data, and a classification ends up in plans, reports and
 * logs.
 */
export function classifyConventionsDocument(content, catalogue, options = {}) {
  const text = typeof content === 'string' ? content : '';
  const entries = catalogueEntries(catalogue);
  const snippets = options?.snippets && typeof options.snippets === 'object' ? options.snippets : {};
  const scaffolds = Array.isArray(options?.scaffolds) ? options.scaffolds : [];

  const header = readHeader(text);
  const hidden = obsidianCommentLines(text);

  // --- occurrences of catalogue headings, in document order -----------------
  const occurrences = [];
  const identities = new Set();
  for (const entry of entries) {
    // Two catalogue entries with one heading would report the same lines
    // twice, under two ids. The first — the offered one, the loader lists
    // those first — is the one a heading denotes.
    const identity = identityOf(entry.heading);
    if (identities.has(identity)) continue;
    identities.add(identity);

    const found = findConventionSection(text, entry.heading);
    if (!found.found) continue;
    const retired = entry.retired === true;
    const effectiveId = retired
      ? (Object.hasOwn(RETIRED_ID_MAP, entry.id) ? RETIRED_ID_MAP[entry.id] : null)
      : entry.id;
    found.ranges.forEach((range, index) => {
      const doubts = sectionBoundaryDoubts(text, range.start, range.end);
      if (hidden.has(range.line)) {
        doubts.push({ line: range.line, text: '', why: 'inside an Obsidian %% comment' });
      }
      let bodyMatchesLibrary = null;
      if (!retired && typeof snippets[entry.id] === 'string') {
        const mine = text.slice(range.start, range.end);
        const theirs = snippets[entry.id];
        // The declared languages differ from one vault to the next on purpose:
        // the rule is compared, not the value (see `maskLanguagesValue`).
        const masked = entry.id === LANGUAGES_CONVENTION_ID;
        bodyMatchesLibrary = comparable(masked ? maskLanguagesValue(mine) : mine)
          === comparable(masked ? maskLanguagesValue(theirs) : theirs);
      }
      occurrences.push({
        id: entry.id,
        effectiveId,
        retired,
        heading: identity,
        line: range.line,
        start: range.start,
        end: range.end,
        occurrence: index + 1,
        of: found.ranges.length,
        bodyMatchesLibrary,
        // The doubt's own `text` is a line of the vault: the line number says
        // where to look, and the text stays out of anything that is logged.
        doubts: doubts.map((d) => ({ line: d.line, why: d.why })),
        uncertain: doubts.length > 0,
      });
    });
  }
  occurrences.sort((a, b) => a.start - b.start);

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
      languages.push({ source: 'bilingual', line: o.line, raw: null, value: [...BILINGUAL_EQUIVALENT], problem: null });
    } else if (!o.retired && o.id === LANGUAGES_CONVENTION_ID) {
      // THAT section only. Read on the whole document, two languages sections
      // answer `duplicate-section` and neither value is seen — while a merge
      // needs each of them.
      const section = text.slice(o.start, o.end);
      const read = readVaultLanguages(section);
      let problem = read.problem;
      if (!read.installed) problem = 'missing-value';
      else if (hasUnfilledPlaceholder(section)) problem = 'unfilled-placeholder';
      languages.push({
        source: 'languages',
        line: o.line,
        raw: read.raw ?? null,
        value: problem === null && Array.isArray(read.languages) ? [...read.languages] : null,
        problem,
      });
    }
  }

  // --- level-2 sections that are not conventions ----------------------------
  const headings = scanHeadings(text);
  const occurrenceStarts = new Set(occurrences.map((o) => o.start));
  const memberSections = [];
  const unknownSections = [];
  for (const h of headings) {
    if (h.level !== 2 || occurrenceStarts.has(h.start)) continue;
    const next = headings.find((n) => n.start > h.start && n.level <= 2);
    const range = { line: h.line, start: h.start, end: next ? next.start : text.length };
    // A Members heading inside an Obsidian comment is a switched-off section:
    // it must not be the one a merge reads its members from.
    if (normaliseHeadingText(h.text) === MEMBERS_HEADING && !hidden.has(h.line)) {
      memberSections.push(range);
    } else {
      unknownSections.push({ heading: h.text, level: h.level, ...range });
    }
  }
  const membersPresent = memberSections.length === 1;
  const members = {
    present: membersPresent,
    count: membersPresent ? countTopLevelItems(text.slice(memberSections[0].start, memberSections[0].end)) : null,
    sections: memberSections,
    problem: memberSections.length > 1 ? 'duplicate' : null,
  };

  // --- the kind -------------------------------------------------------------
  let kind;
  if (header.present) {
    kind = header.problems.length === 0 ? 'managed' : 'invalid-header';
  } else if (certain.length > 0) {
    kind = 'legacy-candidate';
  } else if (occurrences.length === 0 && scaffolds.some((s) => typeof s?.text === 'string' && comparable(s.text) === comparable(text))) {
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

/** A digest as it travels in a description: the three fields, or null. */
function cleanDigest(digest) {
  if (!digest || typeof digest.value !== 'string') return null;
  return { algorithm: digest.algorithm ?? 'sha256', domain: digest.domain ?? null, value: digest.value };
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

/** The kinds a merge reads from. */
const MERGEABLE_KINDS = new Set(['managed', 'legacy-candidate']);

/**
 * Describe ONE vault from what was observed of it.
 *
 * @param {object} input
 * @param {Array<{path: string, state: string, content?: string, digest?: object, error?: string}>} input.observations
 *   one per path of `SOURCE_PRECEDENCE`. A path with no observation is
 *   UNKNOWN — "nobody looked" — and never ABSENT.
 * @param {Array<{path: string, kind?: 'file'|'directory', state: string}>} [input.hostObservations]
 *   what was observed of `HOST_INSTRUCTION_PATHS`. `kind` tells the two
 *   `.clinerules` entries apart; without it an observation is a file's.
 * @param {Array<{path: string, digest?: object}>} [input.backups] backup files
 *   seen beside the sources. Listed, never read as a source: a backup is the
 *   history of a file, and reading one as the vault's rules is the 2026-09-26
 *   misdiagnosis. Anything whose name is not a backup's is dropped from the
 *   list rather than trusted.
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
 * The description carries no document text: `sources[].classification` is
 * headings, lines and offsets (see `classifyConventionsDocument`).
 */
export function describeVaultConventions({
  observations, hostObservations, backups, catalogue, snippets, scaffolds,
} = {}) {
  const byPath = new Map();
  for (const o of Array.isArray(observations) ? observations : []) {
    if (o && typeof o.path === 'string' && !byPath.has(o.path)) byPath.set(o.path, o);
  }

  const sources = SOURCE_PRECEDENCE.map((path) => {
    const observation = byPath.get(path);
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
  const hostSupplied = Array.isArray(hostObservations);
  const hostByKey = new Map();
  for (const o of hostSupplied ? hostObservations : []) {
    if (!o || typeof o.path !== 'string') continue;
    const key = `${o.kind === 'directory' ? 'directory' : 'file'}\t${o.path}`;
    if (!hostByKey.has(key)) hostByKey.set(key, o);
  }
  const sourceByPath = new Map(sources.map((s) => [s.path, s]));
  const ROUTER_KINDS = new Set(['managed', 'legacy-candidate', 'scaffold']);
  const hostInstructionFiles = HOST_INSTRUCTION_PATHS.map((entry) => {
    const observed = hostByKey.get(`${entry.kind}\t${entry.path}`);
    const source = entry.kind === 'file' ? sourceByPath.get(entry.path) : undefined;
    let state = OBSERVATION.UNKNOWN;
    if (observed && OBSERVATION_STATES.has(observed.state)) state = observed.state;
    // A host file that is also a source path was observed as a source: that
    // observation is the better one (it was read, not merely probed).
    if (source && source.state !== OBSERVATION.UNKNOWN) state = source.state;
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
    backups: (Array.isArray(backups) ? backups : [])
      .filter((b) => b && typeof b.path === 'string' && isBackupName(b.path.split(/[\\/]/).pop()))
      .map((b) => ({ path: b.path, digest: cleanDigest(b.digest) })),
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
  'uncertain-occurrence',
  'retired-unmapped',
  'members-duplicate',
  'members-conflict',
]);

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
 * Plan the merge of a vault's conventions sources into one file. NOTHING IS
 * DONE: the plan says what a merge would read, enable, keep and leave alone,
 * and whether it may run at all.
 *
 * @param {ReturnType<typeof describeVaultConventions>} description
 * @param {{catalogue: Array|{catalogue: Array}, catalogueVersion: string}} context
 *   `catalogueVersion` is echoed and hashed: a plan made against one library
 *   is not the plan for another.
 *
 * THE RULES (owner decision D3, then review):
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
 *   holds exactly one Members section. Two sources each holding one is a
 *   conflict and blocks: two lists of people are not merged by a script.
 *
 *   DOUBT BLOCKS. An uncertain occurrence in ANY present source — a foreign
 *   one included, since only uncertain occurrences are what made it foreign —
 *   leaves the plan not feasible until a human says which reading is right.
 *
 * `report` is for a human and quotes no vault text: paths, ids, line numbers
 * and counts only.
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
    report.push(`${s.path}: ${uncertain.length} convention heading(s) may not be headings (line ${uncertain.map((o) => o.line).join(', ')}) — an indented code fence or an Obsidian comment around them.`);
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
      if (!o.uncertain && o.bodyMatchesLibrary === false) divergentBodies.push({ id: o.id, path: s.path, line: o.line });
    }
  }
  const enabledIds = inCatalogueOrder(enabled, entries);

  // --- languages ------------------------------------------------------------
  const contributions = [];
  const explicit = [];
  const fallback = [];
  for (const s of merging) {
    for (const l of s.classification.languages) {
      contributions.push({ path: s.path, line: l.line, source: l.source, value: l.value ? [...l.value] : null, problem: l.problem });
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
  const withMembers = merging.filter((s) => s.classification.typedConfig.members.present);
  const duplicated = merging.filter((s) => s.classification.typedConfig.members.problem === 'duplicate');
  const members = { from: withMembers[0]?.path ?? null, problem: null };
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
  const sources = merging.map((s) => ({ path: s.path, digest: s.digest }));
  // A managed canonical file that is the only source is already the result:
  // nothing would be rewritten, so nothing needs preserving.
  const nothingToMerge = merging.length === 0
    || (merging.length === 1 && merging[0].path === CANONICAL_CONVENTIONS_PATH && merging[0].classification.kind === 'managed');
  const archive = nothingToMerge ? [] : sources.map((s) => ({ ...s }));

  report.unshift(merging.length === 0
    ? 'No conventions source to merge.'
    : `${merging.length} source(s) to read (${sources.map((s) => s.path).join(', ')}); ${enabledIds.length} convention(s) enabled by their union.`);
  if (divergentBodies.length > 0) {
    report.push(`${divergentBodies.length} section(s) differ from the library's text and are kept as written (${divergentBodies.map((d) => `${d.id} in ${d.path}`).join(', ')}).`);
  }

  const planDigest = crypto.createHash('sha256').update(JSON.stringify(canonicalJson({
    catalogueVersion: catalogueVersion ?? null,
    sources,
    enabledIds,
    languages: languages.value,
    membersFrom: members.from,
  })), 'utf8').digest('hex');

  const blockerList = MERGE_BLOCKERS.filter((b) => blockers.has(b));
  return {
    feasible: blockerList.length === 0,
    blockers: blockerList,
    catalogueVersion: catalogueVersion ?? null,
    sources,
    enabledIds,
    languages,
    members,
    divergentBodies,
    archive,
    untouched,
    report,
    planDigest,
  };
}

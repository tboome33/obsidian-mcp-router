/**
 * conventions-discovery — one description of a vault's conventions sources,
 * one merge plan (phase 0B of the `conventions.md` roadmap, then its repair
 * after an adversarial review returned NO-GO).
 *
 * One `test()` per rule the module claims, with the RULE in the title, so
 * that a mutation of one rule has a declared witness. The tests titled
 * `F<n>` are the regression tests of the review's findings: each was written
 * from the review's own input, and seen red, before its repair.
 *
 * Fixtures are synthetic strings built here; every convention heading comes
 * from the REAL catalogue (`loadConventionCatalogue()`), so a snippet renamed
 * in the library fails these tests instead of leaving them green on a heading
 * nobody installs.
 *
 * Nothing here touches a vault or writes a file: the module is pure, and the
 * only reads are of the repository's own snippets and templates.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CANONICAL_CONVENTIONS_PATH,
  LEGACY_CONVENTIONS_PATHS,
  SOURCE_PRECEDENCE,
  BACKUP_DIRECTORIES,
  HOST_INSTRUCTION_PATHS,
  OBSERVATION,
  CONVENTIONS_FILE_TYPE,
  CONVENTIONS_SCHEMA,
  RETIRED_ID_MAP,
  MERGE_BLOCKERS,
  HEADER_PROBLEMS,
  DOUBT_CODES,
  PROFILE_FEATURES,
  MAX_DOCUMENT_CHARS,
  MAX_HEADINGS,
  PLAN_DIGEST_VERSION,
  ANGLE_PLACEHOLDERS,
  renderConventionsHeader,
  scanStructuralVisibility,
  classifyConventionsDocument,
  describeVaultConventions,
  planConventionsMerge,
  computePlanDigest,
} from '../src/helpers/conventions-discovery.mjs';
import { CLAUDE_MD_CANDIDATES } from '../src/helpers/claude-md-conventions.mjs';
import { contentSha256 } from '../src/helpers/content-hash.mjs';
import { loadConventionCatalogue, SNIPPETS_DIR, RETIRED_DIR } from '../src/helpers/convention-catalogue.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { catalogue, errors: catalogueErrors } = loadConventionCatalogue();
const CATALOGUE_VERSION = 'test-catalogue-1';

/** The real heading of a catalogue id — throws when the library renamed or dropped it. */
function headingOf(id) {
  const entry = catalogue.find((e) => e.id === id);
  assert.ok(entry, `the catalogue has no convention "${id}" — the library changed under this test`);
  return entry.heading;
}

/** A section under a real catalogue heading, with a body that is NOT the library's. */
const section = (id, body = 'A body written by hand.') => `## ${headingOf(id)}\n\n${body}\n\n`;
const languagesSection = (value) => `## ${headingOf('languages')}\n\n**Languages of this vault: ${value}**\n\n`;
const bilingualSection = () => section('bilingual');
const membersSection = (items) => `## Members\n\n${items.map((i) => `- ${i}`).join('\n')}\n\n`;

const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
/** A PRESENT file as the REST observer hands it on: its text digest is the router's `contentSha256` (one leading BOM ignored). */
const present = (p, content) => ({
  path: p, state: OBSERVATION.PRESENT, content, digest: { algorithm: 'sha256', domain: 'text', value: contentSha256(content) },
});

/** One observation per source path: a string is a PRESENT file, an object is used as given, the rest is ABSENT. */
function observe(files = {}) {
  return SOURCE_PRECEDENCE.map((p) => {
    if (!(p in files)) return { path: p, state: OBSERVATION.ABSENT };
    return typeof files[p] === 'string' ? present(p, files[p]) : { path: p, ...files[p] };
  });
}

/**
 * The library's own section texts, by id, read from the directory. Handed to
 * every description below unless a test says otherwise: a plan that enables a
 * convention whose library text it was not given is blocked
 * (`missing-library-snippet`), and that is one test's subject, not all of them.
 */
const LIBRARY = Object.freeze(Object.fromEntries(fs.readdirSync(SNIPPETS_DIR).filter((f) => f.endsWith('.md')).sort()
  .map((f) => [f.replace(/\.md$/, ''), fs.readFileSync(path.join(SNIPPETS_DIR, f), 'utf8')])));

/**
 * A shipped text as the repository holds it — LF, whatever the checkout did
 * (CI on PR 113: on a CRLF checkout three tests below built `\r\r\n` and
 * `\r  \n` by LF-string replacement). A test that needs CRLF builds it.
 */
const readShippedLf = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

const describe = (files, extra = {}) => describeVaultConventions({ observations: observe(files), catalogue, snippets: LIBRARY, ...extra });
const plan = (description) => planConventionsMerge(description, { catalogue, catalogueVersion: CATALOGUE_VERSION });
const classify = (content, options) => classifyConventionsDocument(content, catalogue, options);

const ROOT = 'CLAUDE.md';
const WIKI_META = 'wiki-meta/CLAUDE.md';
const DOCS = 'Documentation/CLAUDE.md';
const FOREIGN_TEXT = '# My project\n\nBuild with make. Never push on Friday.\n\n## Commands\n\n- make test\n';
const BOM = String.fromCharCode(0xfeff);
const HEX64 = /^[0-9a-f]{64}$/;

/** Every string leaf of a value — to hold "fixed codes only" against a closed list. */
function isDeeplyFrozen(value) {
  if (value === null || typeof value !== 'object') return true;
  return Object.isFrozen(value) && Object.values(value).every(isDeeplyFrozen);
}

test('fixture — the real catalogue loads, with the conventions these tests name', () => {
  assert.deepEqual(catalogueErrors, []);
  for (const id of ['languages', 'source-type', 'heading-hierarchy', 'family-routing', 'wiki-query-first']) {
    assert.equal(catalogue.find((e) => e.id === id)?.retired, undefined, `${id} is offered`);
  }
  for (const id of ['bilingual', 'tribu-routing']) {
    assert.equal(catalogue.find((e) => e.id === id)?.retired, true, `${id} is retired`);
  }
});

test('rule 1 — a managed header is recognised; a duplicate key, a wrong or missing schema, an unclosed block are invalid-header', () => {
  const body = section('source-type');
  const managed = classify(renderConventionsHeader() + body);
  assert.equal(managed.kind, 'managed');
  assert.deepEqual(managed.header, { present: true, schema: CONVENTIONS_SCHEMA, problems: [] });
  assert.deepEqual(managed.enabledIds, ['source-type']);
  assert.equal(renderConventionsHeader(), `---\ntype: ${CONVENTIONS_FILE_TYPE}\nschema: 1\n---\n\n`);

  // An empty body is still a managed file: the header is what makes it ours.
  assert.equal(classify(renderConventionsHeader()).kind, 'managed');
  // CRLF line endings do not unmake a header.
  assert.equal(classify(renderConventionsHeader().replace(/\n/g, '\r\n') + body).kind, 'managed');
  // Other flat keys are tolerated and ignored.
  assert.equal(classify(`---\ntype: vault-conventions\nschema: 1\nupdated: 2026-12-19\n---\n\n${body}`).kind, 'managed');
  // A value in matching quotes is the same scalar.
  assert.equal(classify(`---\ntype: "vault-conventions"\nschema: 1\nnote: 'kept by hand'\n---\n\n${body}`).kind, 'managed');

  const invalid = {
    'duplicate key': `---\ntype: vault-conventions\nschema: 1\nschema: 1\n---\n\n${body}`,
    'duplicate type': `---\ntype: note\ntype: vault-conventions\nschema: 1\n---\n\n${body}`,
    'wrong schema': `---\ntype: vault-conventions\nschema: 2\n---\n\n${body}`,
    'schema as a string': `---\ntype: vault-conventions\nschema: "1"\n---\n\n${body}`,
    'missing schema': `---\ntype: vault-conventions\n---\n\n${body}`,
    'unclosed block': `---\ntype: vault-conventions\nschema: 1\n\n${body}`,
    'nested value': `---\ntype: vault-conventions\nschema: 1\npaths:\n  - CLAUDE.md\n---\n\n${body}`,
  };
  for (const [name, text] of Object.entries(invalid)) {
    const c = classify(text);
    assert.equal(c.kind, 'invalid-header', name);
    assert.equal(c.header.present, true, name);
    assert.ok(c.header.problems.length > 0, `${name}: a problem is named`);
  }

  // A LEGACY CANDIDATE HAS NO FRONTMATTER AT ALL. Somebody's own frontmatter
  // above a convention heading is not set aside to let the heading decide: the
  // file is held to the header grammar, and fails it.
  const note = classify(`---\ntype: note\ntags:\n  - a\n  - a\n---\n\n${body}`);
  assert.equal(note.kind, 'invalid-header');
  assert.equal(note.header.present, true);
  assert.ok(note.header.problems.some((p) => p.code === 'type-not-exact'));
  // The same frontmatter above a body with NO convention is somebody's note,
  // and no problem of its header is reported.
  const plainNote = classify(`---\ntype: note\ntags:\n  - a\n  - a\n---\n\n${FOREIGN_TEXT}`);
  assert.equal(plainNote.kind, 'foreign');
  assert.deepEqual(plainNote.header, { present: false, schema: null, problems: [] });
  // Positive control: the body alone IS a candidate — the frontmatter is what changed it.
  assert.equal(classify(body).kind, 'legacy-candidate');
});

test('F4 — the header grammar is strict: a claim that breaks it is invalid-header, and never falls back to legacy-candidate', () => {
  const body = section('source-type');
  const wrap = (lines) => `---\n${lines.join('\n')}\n---\n\n${body}`;
  // Each of these CLAIMS the type and must not be `managed`. The body holds a
  // certain catalogue heading on purpose: with no header these documents would
  // be legacy-candidates, which is the fallback the review reproduced.
  const broken = {
    'no space after the colon (review input 1)': ['type:vault-conventions', 'schema:1'],
    'an unterminated flow collection (review input 2)': ['type: vault-conventions', 'schema: 1', 'extra: ['],
    'an inline comment and another schema (review input 3)': ['type: vault-conventions # test', 'schema: 2'],
    'an inline comment alone': ['type: vault-conventions # ours', 'schema: 1'],
    'two spaces after the colon': ['type:  vault-conventions', 'schema: 1'],
    'a space before the colon': ['type : vault-conventions', 'schema: 1'],
    'an upper-case key': ['Type: vault-conventions', 'schema: 1'],
    'a quoted key': ['"type": vault-conventions', 'schema: 1'],
    'a flow mapping': ['{type: vault-conventions, schema: 1}'],
    'a flow sequence as a value': ['type: vault-conventions', 'schema: 1', 'tags: [a, b]'],
    'a block scalar': ['type: vault-conventions', 'schema: 1', 'note: |', '  text'],
    'a folded type': ['type: >', '  vault-conventions', 'schema: 1'],
    'an empty value': ['type: vault-conventions', 'schema: 1', 'note:'],
    'a blank line inside the block': ['type: vault-conventions', '', 'schema: 1'],
    'a comment line inside the block': ['type: vault-conventions', '# ours', 'schema: 1'],
    'quotes that do not match': ['type: "vault-conventions\'', 'schema: 1'],
    'a colon inside a value': ['type: vault-conventions', 'schema: 1', 'note: a: b'],
    'a schema with a sign': ['type: vault-conventions', 'schema: +1'],
    'a schema written 1.0': ['type: vault-conventions', 'schema: 1.0'],
    'an anchor': ['type: &t vault-conventions', 'schema: 1'],
    // --- the second review -------------------------------------------------
    'a value on a continuation line (review 2, input 1)': ['type:', '  vault-conventions', 'schema: 2'],
    'the same, with the right schema': ['type:', '  vault-conventions', 'schema: 1'],
    'a sequence indicator as a value (review 2, input 2)': ['type: vault-conventions', 'schema: 1', 'extra: - item'],
    'a literal block type': ['type: |', '  vault-conventions', 'schema: 1'],
    'a folded type after a blank line': ['type: >-', '', '  vault-conventions', 'schema: 1'],
    'a complex key': ['? type', ': vault-conventions', 'schema: 1'],
    'a flow mapping over two lines': ['{type:', 'vault-conventions, schema: 1}'],
    'a quoted key in a flow mapping': ['{"type": "vault-conventions"}'],
    'a tag in front of the value': ['type: !!str vault-conventions', 'schema: 1'],
    'the name in upper case': ['type: Vault-Conventions', 'schema: 1'],
    'a single-quoted key': ["'type': vault-conventions", 'schema: 1'],
    // --- the third review --------------------------------------------------
    'a commented complex key (review 3, input 1)': ['? type # role', ': vault-conventions', 'schema: 2'],
    'an escaped scalar (review 3, input 2)': ['type: "vault\\u002dconventions"', 'schema: 2'],
    'an escape inside each word': ['type: "v\\u0061ult-conv\\u0065ntions"', 'schema: 1'],
    'an alias to an anchored value': ['x: &t vault-conventions', 'type: *t', 'schema: 1'],
    'a merge key': ['base: &b {type: vault-conventions}', '<<: *b', 'schema: 1'],
    // --- and no claim at all: with a frontmatter there is NO fallback --------
    'a frontmatter that never mentions the type': ['title: My notes', 'tags: [a, b]'],
    'the type under another key': ['kind: note', 'about: vault-conventions'],
    'another type, and the name elsewhere': ['type: note', 'about: vault-conventions'],
    'a key that only ends in type': ['subtype: vault-conventions'],
    'an empty frontmatter': [],
  };
  // A plain value starts with a letter or a digit: each YAML indicator in
  // first position is refused, on a header that is otherwise ours.
  for (const first of ['-', '- ', '?', ':', '[', '{', '&', '*', '!', '|', '>', "'", '"', '%', '@', String.fromCharCode(96), '.', '_', '#', ',']) {
    broken[`a value starting with ${JSON.stringify(first)}`] = ['type: vault-conventions', 'schema: 1', `note: ${first}x`];
  }
  const codes = new Set(HEADER_PROBLEMS);
  for (const [name, lines] of Object.entries(broken)) {
    const c = classify(wrap(lines));
    assert.equal(c.header.present, true, `${name}: the file is held to the header grammar`);
    assert.equal(c.kind, 'invalid-header', name);
    assert.notEqual(c.kind, 'legacy-candidate', name);
    assert.equal(c.profile.inProfile, true, `${name}: refused for its header, not for its body`);
    // The same frontmatter with NO convention under it: `invalid-header` when
    // the block mentions our type in any form, somebody's note otherwise —
    // and a candidate in neither case.
    const bare = classify(`---\n${lines.join('\n')}\n---\n\n${FOREIGN_TEXT}`);
    const mentions = /vault/i.test(lines.join('').replace(/[^a-z]/gi, '')) && /conventions/i.test(lines.join('').replace(/[^a-z]/gi, ''));
    assert.equal(bare.kind, mentions ? 'invalid-header' : 'foreign', `${name}: with no convention under it`);
    assert.ok(c.header.problems.length > 0, name);
    for (const p of c.header.problems) {
      assert.deepEqual(Object.keys(p).sort(), ['code', 'line'], `${name}: a problem is a code and a line`);
      assert.ok(codes.has(p.code), `${name}: "${p.code}" is on the closed list`);
      assert.ok(p.line === null || Number.isInteger(p.line), name);
    }
    // And the plan refuses it instead of merging without it.
    const merged = plan(describe({ [ROOT]: section('heading-hierarchy'), [DOCS]: wrap(lines) }));
    assert.ok(merged.blockers.includes('invalid-header'), name);
    assert.deepEqual(merged.enabledIds, ['heading-hierarchy'], `${name}: it contributes nothing`);
  }

  // A problem names its line.
  assert.deepEqual(classify(wrap(['type: vault-conventions', 'schema: 1', 'extra: ['])).header.problems, [{ code: 'not-key-value', line: 4 }]);
  assert.deepEqual(classify(wrap(['type: vault-conventions', 'schema: 1', 'schema: 1'])).header.problems, [{ code: 'duplicate-key', line: 4 }]);
  assert.deepEqual(classify(wrap(['type: vault-conventions', 'schema: 7'])).header.problems, [{ code: 'schema-not-1', line: 3 }]);
  assert.deepEqual(classify(wrap(['type: vault-conventions'])).header.problems, [{ code: 'schema-missing', line: null }]);
  assert.ok(isDeeplyFrozen(HEADER_PROBLEMS));

  // Positive control: the canonical header, same body, IS managed — the
  // refusals above come from the grammar, not from the fixture.
  assert.equal(classify(wrap(['type: vault-conventions', 'schema: 1'])).kind, 'managed');
  // The fixtures above reach BOTH branches of the "no convention under it"
  // assertion (else it proves one label only).
  const mentioning = Object.values(broken).filter((lines) => /vault/i.test(lines.join('').replace(/[^a-z]/gi, ''))).length;
  assert.ok(mentioning > 0 && mentioning < Object.keys(broken).length, `${mentioning}/${Object.keys(broken).length} fixtures mention the type`);
  // The body-out-of-profile problem: a header that holds, above a body this
  // code does not read, is not `managed` — and says where.
  const refusedBody = classify(`${renderConventionsHeader()}${body}%% note %%\n`);
  assert.equal(refusedBody.kind, 'invalid-header');
  assert.deepEqual(refusedBody.header.problems, [{ code: 'body-out-of-profile', line: refusedBody.profile.line }]);
  assert.deepEqual(refusedBody.profile, { inProfile: false, feature: 'obsidian-comment', line: 10 });
  // An unclosed block above a convention heading: held, and `unclosed`.
  const unclosed = classify(`---\ntags: a\n\n${body}`);
  assert.equal(unclosed.kind, 'invalid-header');
  assert.deepEqual(unclosed.header.problems, [{ code: 'unclosed', line: 1 }]);
  assert.equal(classify(`---\ntags: a\n\n${FOREIGN_TEXT}`).kind, 'foreign');
});

test('rule 2 — a headerless file with one catalogue heading is a legacy-candidate; with none it is foreign', () => {
  const one = classify(`# Vault rules\n\n${section('wiki-query-first')}`);
  assert.equal(one.kind, 'legacy-candidate');
  assert.deepEqual(one.enabledIds, ['wiki-query-first']);
  assert.equal(one.occurrences.length, 1);
  assert.deepEqual(
    { id: one.occurrences[0].id, line: one.occurrences[0].line, occurrence: one.occurrences[0].occurrence, of: one.occurrences[0].of, uncertain: one.occurrences[0].uncertain },
    { id: 'wiki-query-first', line: 3, occurrence: 1, of: 1, uncertain: false },
  );

  const none = classify(FOREIGN_TEXT);
  assert.equal(none.kind, 'foreign');
  assert.deepEqual(none.occurrences, []);
  assert.deepEqual(none.enabledIds, []);
  // An unknown section is a level and a line. Not its heading, which is
  // somebody's text — and not a digest of it either: the sha256 of a first
  // name confirms the first name to anybody who has a list of them.
  assert.deepEqual(none.unknownSections, [{ line: 5, level: 2 }]);
  assert.equal(JSON.stringify(none).includes(sha('Commands')), false);

  // A heading that only RESEMBLES a catalogue heading is not one.
  assert.equal(classify(`## ${headingOf('wiki-query-first')} — my notes\n\nText.\n`).kind, 'foreign');
  // The same heading at level 1 or 3 is not the convention either.
  assert.equal(classify(`# ${headingOf('wiki-query-first')}\n\nText.\n`).kind, 'foreign');
  assert.equal(classify(`### ${headingOf('wiki-query-first')}\n\nText.\n`).kind, 'foreign');
  // A heading QUOTED in a column-0 fence is certainly hidden, and certainly
  // hidden text has no effect: not a candidate, not an occurrence — and not a
  // blocker either. A document that shows a convention heading in an example
  // is an ordinary foreign document.
  const fencedText = `Intro\n\n\`\`\`markdown\n${section('wiki-query-first')}\`\`\`\n`;
  const fenced = classify(fencedText);
  assert.equal(fenced.kind, 'foreign');
  assert.deepEqual(fenced.enabledIds, []);
  assert.deepEqual(fenced.occurrences, []);
  const besideFenced = plan(describe({ [ROOT]: section('source-type'), [DOCS]: fencedText }));
  assert.deepEqual([besideFenced.feasible, besideFenced.blockers], [true, []]);

  for (const empty of ['', '   \n\n\t\n']) {
    const c = classify(empty);
    assert.equal(c.kind, 'foreign');
    assert.deepEqual(c.occurrences, []);
  }
});

test('profile — OUT: each feature refuses the WHOLE document: nothing enabled, nothing supplied, every convention or Members heading reported and blocking', () => {
  const lang = `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
  const members = '## Members\n- Jane\n';
  const rules = lang + members;
  const NBSP = String.fromCharCode(0xa0);
  const F = '```';
  // [the feature expected, the line it is reported on, the document]. Every
  // document holds the SAME visible-looking rules: what differs is the one
  // construct this code does not read.
  const refused = {
    // --- line terminators -------------------------------------------------
    'a lone CR before <pre> (review 3, finding 1, variant)': ['line-terminator', 1, `intro\r<pre>\n${rules}</pre>\n`],
    'a lone CR in the middle of the rules': ['line-terminator', 3, `${lang}x\ry\n${members}`],
    'U+2028': ['line-terminator', 1, `a\u2028b\n${rules}`],
    'U+2029': ['line-terminator', 1, `a\u2029b\n${rules}`],
    'U+0085': ['line-terminator', 1, `a\u0085b\n${rules}`],
    'a vertical tab': ['line-terminator', 1, `a\vb\n${rules}`],
    'a form feed': ['line-terminator', 5, `${rules}a\fb\n`],
    'a CR CR LF line ending': ['line-terminator', 1, `a\r\r\n${rules}`],
    // --- frontmatter ------------------------------------------------------
    'a first line of --- and trailing spaces': ['frontmatter-malformed', 1, `---  \ntags: a\n---\n${rules}`],
    'a first line of --- and a tab': ['frontmatter-malformed', 1, `---\t\n${rules}`],
    // --- fences -----------------------------------------------------------
    'a column-0 fence nobody closed': ['fence-unclosed', 1, `${F}\n${rules}`],
    'a column-0 tilde fence closed by backticks only': ['fence-unclosed', 1, `~~~\n${rules}${F}\n`],
    'a column-0 fence closed by a shorter run only': ['fence-unclosed', 1, `${F}${F}\n${rules}${F}\n`],
    'a backtick run whose info string holds a backtick': ['fence-malformed', 1, `${F}js${F} text\n${rules}`],
    'a fence opened in a list item, rules at column 0': ['fence-indented', 3, `- item\n  ${F}\n${rules}  ${F}\n`],
    'a fence behind a tab': ['fence-indented', 1, `\t${F}\n${rules}\t${F}\n`],
    'a fence behind a space and a tab': ['fence-indented', 1, ` \t${F}\n${rules} \t${F}\n`],
    'a fence behind four spaces': ['fence-indented', 1, `    ${F}\n${rules}    ${F}\n`],
    'a fence on a list marker line': ['fence-indented', 1, `- ${F}\n${rules}  ${F}\n`],
    'a fence on an ordered list marker line': ['fence-indented', 1, `1. ~~~\n${rules}   ~~~\n`],
    'a fence behind a block-quote marker': ['fence-indented', 1, `> ${F}\n${rules}> ${F}\n`],
    'a fence behind a quote in a list': ['fence-indented', 1, `- > ${F}\n${rules}`],
    'an indented closer inside a column-0 fence': ['fence-indented', 3, `${F}\nx\n ${F}\n${rules}${F}\n`],
    // --- HTML -------------------------------------------------------------
    'pre (review 1)': ['html', 1, `<pre>\n${rules}</pre>\n`],
    'a span with > in an attribute (review 2)': ['html', 1, `<span title="a > b">\n${rules}\n</span>\n`],
    'a div, then a no-break-space line (review 2)': ['html', 1, `<div>\n${NBSP}\n${rules}\n</div>\n`],
    'an HTML comment': ['html', 1, `<!--\n${rules}-->\n`],
    'an indented pre': ['html', 2, `intro\n   <pre>\n${rules}   </pre>\n`],
    'a tag nobody knows': ['html', 1, `<x-note>\n${rules}`],
    'a closing tag alone': ['html', 5, `${rules}</div>\n`],
    // `<https://example.org>` itself is ADMITTED since the PR 113 review
    // (`withoutAutolinks`, tested in vault-rules); its look-alikes are not.
    'an autolink-looking token of another scheme at the start of a line': ['html', 1, `<javascript:alert(1)>\n${rules}`],
    'an autolink followed by a tag': ['html', 1, `<https://example.org><div>\n${rules}`],
    'a < that opens nothing': ['html', 1, `<3 this\n${rules}`],
    // --- Obsidian ---------------------------------------------------------
    'an Obsidian comment around the rules': ['obsidian-comment', 1, `%%\n${rules}%%\n`],
    'a footnote definition above the rules (review 5, finding 1)': ['footnote', 1, `[^x]: example\n${rules}`],
    'a footnote reference in a line': ['footnote', 5, `${rules}see[^1] here\n`],
    '%% in indented code, then <pre> (review 3, finding 1)': ['obsidian-comment', 1, `    %%\n\n<pre>\n%%\n${rules}</pre>\n`],
    'an inline %% comment': ['obsidian-comment', 5, `${rules}a %%x%% b\n`],
    '%% inside inline code': ['obsidian-comment', 1, `Write \`%%\` to comment.\n${rules}`],
    'a math block': ['math-block', 1, `$$\n${rules}$$\n`],
    '$$ in prose': ['math-block', 5, `${rules}It costs $$ to run.\n`],
    // --- indented lines that read as a rule ---------------------------------
    'a heading behind four spaces': ['indented-rule-line', 1, `    ## Other\n${rules}`],
    'a heading behind a tab': ['indented-rule-line', 5, `${rules}\t# Other\n`],
    'a languages value behind four spaces': ['indented-rule-line', 2, `## ${headingOf('languages')}\n    **Languages of this vault: en**\n${members}`],
    // --- round 4 ------------------------------------------------------------
    'a BOM in front, handed to the classifier': ['bom-residual', 1, `${BOM}${rules}`],
    'a BOM in the middle of a line': ['bom-residual', 5, `${rules}a${BOM}b\n`],
    'a lone CR that ends the text': ['line-terminator', 5, `${rules}x\r`],
    'an HTML comment opened inside a line': ['html-comment', 5, `${rules}see <!-- this\n`],
    'an HTML comment closed inside a line': ['html-comment', 1, `x -->\n${rules}`],
    'inline code left open': ['inline-code-unclosed', 1, `Example \`\n\n${rules}`],
    'a setext underline': ['setext', 2, `Title\n---\n\n${rules}`],
    'a declaration glued to prose': ['declaration-not-standalone', 3, `## ${headingOf('languages')}\nnote\n**Languages of this vault: en**\n\n${members}`],
    // --- release review: bounds on what is read -------------------------------
    // `rules` holds two heading lines (1 and 3), so the first line past the
    // bound is heading number MAX_HEADINGS + 1, on line MAX_HEADINGS + 3. The
    // size bound has its own test: such a document is not searched at all.
    'more heading lines than the bound': ['too-many-headings', MAX_HEADINGS + 3, `${rules}${'### x\n'.repeat(MAX_HEADINGS)}`, { limit: MAX_HEADINGS, measured: MAX_HEADINGS + 2 }],
  };
  const canonical = renderConventionsHeader() + section('source-type');
  const reached = new Set(['document-too-large']);
  for (const [name, [feature, line, text, extra]] of Object.entries(refused)) {
    const c = classify(text, { snippets: LIBRARY });
    assert.deepEqual(c.profile, { inProfile: false, feature, line, ...(extra ?? {}) }, name);
    reached.add(feature);
    assert.equal(c.kind, 'foreign', name);
    assert.deepEqual(c.enabledIds, [], name);
    assert.deepEqual(c.languages, [], `${name}: no language is supplied`);
    assert.deepEqual(c.unknownSections, [], name);
    assert.deepEqual(c.occurrences.map((o) => [o.id, o.uncertain, o.doubts.map((d) => d.code), o.sectionSha256, o.bodyMatchesLibrary]),
      [['languages', true, ['out-of-profile'], null, null]], `${name}: the heading is reported, and uncertain`);
    assert.deepEqual(Object.keys(c.occurrences[0].doubts[0]).sort(), ['code', 'line'], name);
    const m = c.typedConfig.members;
    assert.deepEqual([m.present, m.count, m.sections, m.problem, m.doubts.map((d) => d.code)], [false, null, [], 'uncertain', ['out-of-profile']], name);
    assert.ok(scanStructuralVisibility(text).every((l) => l.status === 'ambiguous'), `${name}: no line is vouched for`);

    // Beside a managed canonical file: the refused file contributes nothing,
    // is not archived — and blocks, because it holds headings of ours.
    const d = describe({ [CANONICAL_CONVENTIONS_PATH]: canonical, [ROOT]: text });
    assert.deepEqual(d.foreign, [ROOT], name);
    assert.equal(d.hostInstructionFiles.find((h) => h.path === ROOT).managedByRouter, false, name);
    const merged = plan(d);
    assert.deepEqual(merged.untouched, [{ path: ROOT, reason: 'foreign' }], name);
    assert.deepEqual(merged.archive, [], name);
    assert.deepEqual(merged.enabledIds, ['source-type'], name);
    assert.deepEqual([merged.languages.value, merged.members.from, merged.members.count], [null, null, null], name);
    assert.deepEqual(merged.blockers, ['uncertain-occurrence', 'members-uncertain'], name);
    assert.equal(merged.feasible, false, name);
    // Alone in the vault: the same, and nothing is enabled at all.
    const alone = plan(describe({ [ROOT]: text }));
    assert.deepEqual([alone.enabledIds, alone.sources, alone.feasible], [[], [], false], name);

    // Under our own header the file is not `managed` either. (Not asked of a
    // feature of the FIRST line: behind a header it is no longer the first.)
    if (feature === 'frontmatter-malformed') continue;
    const headed = classify(renderConventionsHeader() + text);
    assert.equal(headed.kind, 'invalid-header', name);
    assert.deepEqual(headed.header.problems.map((p) => p.code), ['body-out-of-profile'], name);
    assert.deepEqual([headed.enabledIds, headed.languages, headed.typedConfig.members.count], [[], [], null], name);
  }
  // Every feature of the closed list is reached by a document above, and no
  // other code exists.
  assert.deepEqual([...reached].sort(), [...PROFILE_FEATURES].sort());
  assert.ok(isDeeplyFrozen(PROFILE_FEATURES));
  assert.deepEqual([...DOUBT_CODES], ['out-of-profile', 'members-layout', 'members-not-an-item', 'members-unreadable']);
  assert.ok(isDeeplyFrozen(DOUBT_CODES));

  // POSITIVE CONTROL: the rules alone are read — a candidate, its language,
  // its member. What the documents above hold is really there.
  const bare = classify(rules);
  assert.deepEqual([bare.kind, bare.profile, bare.languages.map((l) => l.value), bare.typedConfig.members.count],
    ['legacy-candidate', { inProfile: true, feature: null, line: null }, [['en']], 1]);
  assert.deepEqual(plan(describe({ [ROOT]: rules })).blockers, []);

  // THE WIDE NET of a refused document: a heading behind a container prefix,
  // at another level, or behind a lone CR on the same line is reported too.
  const netted = classify(`%%\n> ## ${headingOf('source-type')}\n- ### ${headingOf('heading-hierarchy')}\n1. ## Members\nintro\r## ${headingOf('languages')}\r## Members\n`);
  assert.deepEqual(netted.occurrences.map((o) => [o.id, o.line, o.uncertain]), [['source-type', 2, true], ['heading-hierarchy', 3, true], ['languages', 5, true]]);
  assert.deepEqual(netted.typedConfig.members.doubts, [{ line: 4, code: 'out-of-profile' }, { line: 5, code: 'out-of-profile' }]);

  // A refused document that holds NO heading of ours is somebody's file, and
  // blocks nothing: the blocker is about our headings, not about the feature.
  const stranger = `%%\nprivate\n%%\n\n<div>x</div>\n\n## Notes\n`;
  assert.deepEqual([classify(stranger).kind, classify(stranger).occurrences, classify(stranger).profile.inProfile], ['foreign', [], false]);
  const besideStranger = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: canonical, [ROOT]: stranger }));
  assert.deepEqual([besideStranger.blockers, besideStranger.feasible], [[], true]);
  // One Members heading is enough to block; so is one convention heading.
  assert.deepEqual(plan(describe({ [CANONICAL_CONVENTIONS_PATH]: canonical, [ROOT]: `%%\n## Members\n` })).blockers, ['uncertain-occurrence', 'members-uncertain']);
  assert.deepEqual(plan(describe({ [CANONICAL_CONVENTIONS_PATH]: canonical, [ROOT]: `%%\n${lang}` })).blockers, ['uncertain-occurrence']);
});

test('second release review: a document past the size bound is refused BEFORE it is split — numbers in the profile, and it blocks, alone or beside a canonical file', () => {
  const lang = `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
  const rules = `${lang}## Members\n- Jane\n`;
  const text = `${rules}${'x'.repeat(MAX_DOCUMENT_CHARS)}\n`;
  const counters = {};
  const c = classify(text, { snippets: LIBRARY, counters });
  assert.equal(counters.linesSplit, undefined, 'no line of it was split');
  assert.deepEqual(c.profile, { inProfile: false, feature: 'document-too-large', line: 1, limit: MAX_DOCUMENT_CHARS, measured: text.length });
  assert.deepEqual([c.kind, c.enabledIds, c.languages, c.occurrences, c.unknownSections], ['foreign', [], [], [], []]);
  assert.deepEqual(c.typedConfig.members, { present: false, count: null, sections: [], problem: 'uncertain', doubts: [{ line: 1, code: 'out-of-profile' }] });
  // It blocks: unread is never "holds nothing".
  const canonical = renderConventionsHeader() + section('source-type');
  const beside = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: canonical, [ROOT]: text }));
  assert.deepEqual([beside.blockers, beside.feasible, beside.enabledIds], [['uncertain-occurrence', 'members-uncertain'], false, ['source-type']]);
  assert.ok(beside.report.some((r) => r.includes(`${text.length} characters, limit ${MAX_DOCUMENT_CHARS}`)), 'the report states the numbers');
  assert.equal(beside.report.some((r) => r.includes('xxxx')), false);
  const alone = plan(describe({ [ROOT]: text }));
  assert.deepEqual([alone.enabledIds, alone.feasible], [[], false]);
  // Positive control: one character under the bound is read (and refused
  // for nothing — the rules are found).
  const under = `${rules}${'x'.repeat(MAX_DOCUMENT_CHARS - rules.length - 1)}\n`;
  assert.equal(under.length, MAX_DOCUMENT_CHARS);
  const underCounters = {};
  const u = classify(under, { counters: underCounters });
  assert.deepEqual([u.profile.inProfile, u.kind], [true, 'legacy-candidate']);
  // Four rule lines, the long line, and the empty line after the last LF.
  assert.equal(underCounters.linesSplit, 6, 'positive control: the counter sees a split');
  // And a document of many lines past the bound: still no split.
  const lines = {};
  classify('y\n'.repeat(MAX_DOCUMENT_CHARS), { counters: lines });
  assert.equal(lines.linesSplit, undefined);
});

test('profile — IN: a column-0 fence and a closed frontmatter hide for certain, and what they hide has no effect', () => {
  const lang = `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
  const members = '## Members\n- Jane\n';
  const rules = lang + members;
  const F = '```';
  const states = (text) => scanStructuralVisibility(text).map((l) => l.status);
  assert.deepEqual(states(`a\n${F}\nb\n${F}\nc`), ['visible', 'hidden', 'hidden', 'hidden', 'visible']);
  assert.deepEqual(states('---\nk: v\n---\nc'), ['hidden', 'hidden', 'hidden', 'visible']);
  // An unclosed `---` is a first line like another: nothing is hidden by it.
  assert.deepEqual(states('---\nk: v\n\nc'), ['visible', 'visible', 'visible', 'visible']);
  // An indented line that is no rule is ordinary text.
  assert.deepEqual(states('a\n\n    code\n\nc'), ['visible', 'visible', 'visible', 'visible', 'visible']);
  // A BOM handed to the classifier is a character, and out of profile (R4-1).
  assert.equal(scanStructuralVisibility(`${BOM}a`)[0].status, 'ambiguous');
  assert.deepEqual(scanStructuralVisibility('a\nb').map((l) => [l.line, l.start, l.end]), [[1, 0, 2], [2, 2, 3]]);
  assert.deepEqual(Object.keys(scanStructuralVisibility('a')[0]).sort(), ['end', 'line', 'start', 'status'], 'no text is returned');

  // Rules QUOTED in a fence are an example: not an occurrence, not a member,
  // not a value — and not a blocker.
  const examples = {
    'a backtick fence': `${F}\n${rules}${F}\n`,
    'a fence with an info string': `${F}markdown\n${rules}${F}\n`,
    'a tilde fence': `~~~\n${rules}~~~\n`,
    'a longer closer': `${F}\n${rules}${F}${F}\n`,
    'a closer with trailing spaces': `${F}\n${rules}${F}  \t\n`,
    'a tilde fence holding backtick runs': `~~~\n${F}\n${rules}${F}\n~~~\n`,
    'a four-backtick fence holding a three-backtick one': `${F}\`\n${F}\n${rules}${F}\n${F}\`\n`,
    'a fence holding everything this code refuses': `${F}\n<pre>\n%%\n$$\n ~~~\n    ## X\n    **Languages of this vault: de**\n${rules}${F}\n`,
    'a CRLF document': `${F}\r\n${rules.replace(/\n/g, '\r\n')}${F}\r\n`,
  };
  const canonical = renderConventionsHeader() + section('source-type');
  for (const [name, text] of Object.entries(examples)) {
    const c = classify(text);
    assert.equal(c.profile.inProfile, true, name);
    assert.deepEqual([c.kind, c.occurrences, c.enabledIds, c.languages, c.unknownSections], ['foreign', [], [], [], []], name);
    assert.deepEqual(c.typedConfig.members, { present: false, count: null, sections: [], problem: null, doubts: [] }, name);
    const merged = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: canonical, [ROOT]: text }));
    assert.deepEqual([merged.blockers, merged.feasible, merged.archive], [[], true, []], name);
    // Under a header the example stays an example: managed, nothing enabled.
    const headed = classify(renderConventionsHeader() + section('family-routing') + text);
    assert.deepEqual([headed.kind, headed.enabledIds, headed.typedConfig.members.present], ['managed', ['family-routing'], false], name);
    assert.deepEqual(plan(describe({ [CANONICAL_CONVENTIONS_PATH]: renderConventionsHeader() + section('family-routing') + text })).members,
      { from: null, count: null, problem: 'missing' }, name);
  }

  // Recognition RESUMES after a fence, and a hidden heading ends no section.
  const L = `## ${headingOf('languages')}\n\n`;
  const value = '**Languages of this vault: en**\n';
  const kept = classify(`${L}${F}\n## Other\n${F}\n\n${value}\n${section('source-type')}`);
  assert.deepEqual(kept.languages.map((l) => [l.value, l.problem]), [[['en'], null]]);
  assert.deepEqual(kept.occurrences.map((o) => [o.id, o.uncertain]), [['languages', false], ['source-type', false]]);
  assert.equal(kept.occurrences[0].end, kept.occurrences[1].start, 'the section runs to the next VISIBLE heading');
  assert.deepEqual(kept.unknownSections, [], 'a hidden heading is not a section');
  // A value line inside a fence is not the section's value.
  const fencedValue = classify(`${L}${F}\n${value}${F}\n`);
  assert.deepEqual(fencedValue.languages.map((l) => [l.value, l.problem]), [[null, 'missing-value']]);
  assert.deepEqual(plan(describe({ [ROOT]: `${L}${F}\n${value}${F}\n` })).blockers, []);
  // R3 — THE MASK IS NOT DEAD CODE (the witness for mutation M6b). A `%%` in
  // a fenced example is hidden. Read from the RAW section it opens a comment
  // in the languages reader's own bookkeeping and the real declaration below
  // is swallowed; read from the masked section, the declaration is found.
  const afterExample = classify(`## ${headingOf('languages')}\n${F}\n%%\n${F}\n\n${value}`);
  assert.deepEqual(afterExample.languages.map((l) => [l.value, l.problem]), [[['en'], null]]);
  // A member quoted in a fence is not counted; one behind indentation is not
  // a top-level item.
  const managed = renderConventionsHeader() + section('family-routing');
  const counted = classify(`${managed}## Members\n\n- Ada\n- Bob\n\n${F}\n- Jane\n${F}\n`);
  assert.deepEqual([counted.typedConfig.members.present, counted.typedConfig.members.count, counted.typedConfig.members.problem], [true, 2, null]);
  // An indented `## Members` (1–3 spaces) is a heading, and not the typed section.
  assert.equal(classify(`${managed}  ## Members\n\n- Ada\n`).typedConfig.members.present, false);
  // (A BOM handed to the classifier, and a lone CR at the end of the text, are
  // out of profile since round 4: R4-1 and R4-7.)
});

test('profile — the blockquote fence (real-vault probe): a callout holding a fenced example is read; every other quoted fence stays out', () => {
  const F = '```';
  const lang = `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
  const out = (line) => ({ inProfile: false, feature: 'fence-indented', line });
  const IN = { inProfile: true, feature: null, line: null };
  // The exact shape found in two real vaults, then a catalogue heading.
  const callout = `> [!important] Frontmatter\n> Every page starts with:\n>\n> ${F}yaml\n> key: "value"\n> ${F}\n>\n> Then the body.\n\n`;
  const c = classify(`${callout}${section('source-type')}`, { snippets: LIBRARY });
  assert.deepEqual(c.profile, IN);
  assert.deepEqual([c.kind, c.enabledIds], ['legacy-candidate', ['source-type']]);
  assert.deepEqual(scanStructuralVisibility(callout).map((l) => l.status).slice(0, 8),
    ['visible', 'visible', 'visible', 'hidden', 'hidden', 'hidden', 'visible', 'visible'], 'opener to closer hidden, nothing else');
  // `>` without a space, and tildes: the same form.
  assert.deepEqual(classify(`>~~~~\n>x\n>~~~~~\n\n${section('source-type')}`).profile, IN);

  // OUT: no closer before a line that does not start with `>` (here a heading).
  assert.deepEqual(classify(`> ${F}\n> a\n${section('source-type')}> ${F}\n`).profile, out(1));
  // OUT: the blockquote ends (a non-`>` line), then a `>` closer.
  assert.deepEqual(classify(`> ${F}\nplain\n> ${F}\n\n${section('source-type')}`).profile, out(1));
  // OUT: nested, a list marker after `>`, two spaces after `>`.
  assert.deepEqual(classify(`> > ${F}\n> > x\n> > ${F}\n\n${section('source-type')}`).profile, out(1));
  assert.deepEqual(classify(`> - ${F}\n>   x\n>   ${F}\n\n${section('source-type')}`).profile, out(1));
  assert.deepEqual(classify(`>  ${F}\n>  x\n>  ${F}\n\n${section('source-type')}`).profile, out(1));
  // OUT: a closer of the other marker is no closer.
  assert.deepEqual(classify(`> ${F}\n> x\n> ~~~\n\n${section('source-type')}`).profile, out(1));
  // OUT: a same-marker run behind another `>` prefix (a closer in one reading).
  assert.deepEqual(classify(`> ${F}\n> x\n>  ${F}\n> ${F}\n\n${section('source-type')}`).profile, out(3));
  // OUT: a backtick in a backtick opener's info string.
  assert.deepEqual(classify(`> ${F}a\`b\n> ${F}\n\n${section('source-type')}`).profile, out(1));

  // A heading-looking line inside the quote — in the fence or beside it —
  // enables nothing.
  for (const quoted of [`> ${F}\n> ${lang.split('\n')[0]}\n> ${F}\n`, `> ${lang.split('\n')[0]}\n> some words\n`]) {
    const q = classify(`${quoted}\n${section('source-type')}`, { snippets: LIBRARY });
    assert.deepEqual([q.profile.inProfile, q.enabledIds, q.languages], [true, ['source-type'], []], quoted);
  }
});

test('release review 3: opener scanning is linear — a long marker run then a backtick is scanned once; repeated aligned fences test each earlier line once', () => {
  const work = (n, prefix) => {
    const counters = {};
    const c = classify(`${prefix}${'~'.repeat(n)}\`\n\n${section('source-type')}`, { counters });
    assert.deepEqual([c.profile.inProfile, c.profile.feature], [false, 'fence-indented'], `${prefix === '\t' ? 'tab' : 'quote'} ${n}: still refused`);
    return counters.markerChars;
  };
  for (const prefix of ['\t', '>', '> ']) {
    const [a, b, c] = [5000, 10000, 20000].map((n) => work(n, prefix));
    assert.equal(a, 5000, 'the run is scanned exactly once');
    assert.deepEqual([b / a, c / b], [2, 2], `doubling the run doubles the scan (${a}, ${b}, ${c})`);
  }
  // The space-aligned fence's container check: K fences and NO line that may
  // open a container — the worst case, where a rescan reads every line before
  // each opener.
  const fences = (k) => {
    const counters = {};
    const text = `intro\n\n${'   ~~~\n   x\n   ~~~\n'.repeat(k)}\n${section('source-type')}`;
    assert.equal(classify(text, { counters }).profile.inProfile, true, 'fixture: in profile');
    return counters.containerProbes;
  };
  const [p1, p2] = [200, 400].map(fences);
  assert.ok(p2 / p1 <= 2.05, `doubling the fences doubled the probes at most (${p1} → ${p2})`);
  assert.ok(p2 <= 3 * 400 + 2, `each line before an opener tested once (${p2})`);
});

test('profile — the tab-aligned fence (real-vault probe): the shipped list-item example with its indent turned into one tab is read; every other tab form stays out', () => {
  const F = '```';
  const lang = `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
  const out = (line) => ({ inProfile: false, feature: 'fence-indented', line });
  const IN = { inProfile: true, feature: null, line: null };
  // The shipped snippet, as an editor rewrote it: every 3-space indent of its
  // fenced example becomes one tab.
  const shipped = LIBRARY['default-vault-health-check'];
  const tabbed = shipped.split('\n').map((l) => l.replace(/^ {3}/, '\t')).join('\n');
  assert.notEqual(tabbed, shipped, 'fixture: the snippet still holds 3-space lines');
  assert.ok(tabbed.split('\n').some((l) => /^\t(?:`{3,}|~{3,})/.test(l)), 'fixture: a tab-aligned opener');
  const c = classify(`${tabbed}\n${section('source-type')}`, { snippets: LIBRARY });
  assert.deepEqual(c.profile, IN);
  assert.deepEqual(c.enabledIds, ['default-vault-health-check', 'source-type'], 'both sections read, the one after the block included');
  // The same shape, plainly: an item, the block, tab text and column-0 text after it.
  const shape = `1. Run the check:\n\t${F}bash\n\tnode check.mjs\n\n\tmore\n\t${F}\n\tafterwards\nback at column 0\n\n`;
  assert.deepEqual(classify(`${shape}${section('source-type')}`).profile, IN);
  assert.deepEqual(scanStructuralVisibility(shape).map((l) => l.status).slice(0, 8),
    ['visible', 'hidden', 'hidden', 'hidden', 'hidden', 'hidden', 'visible', 'visible'], 'opener to closer hidden, nothing else');

  // OUT, at the opener: a column-0 non-blank line before the closer.
  assert.deepEqual(classify(`1. a\n\t${F}\n\tx\n${section('source-type')}\t${F}\n`).profile, out(2));
  // OUT: mixed space and tab, two tabs, a closer of the other marker.
  assert.deepEqual(classify(`1. a\n \t${F}\n \tx\n \t${F}\n\n${section('source-type')}`).profile, out(2));
  assert.deepEqual(classify(`1. a\n\t\t${F}\n\t\tx\n\t\t${F}\n\n${section('source-type')}`).profile, out(2));
  assert.equal(classify(`1. a\n\t${F}\n\tx\n\t~~~\n\n${section('source-type')}`).profile.inProfile, false, 'the other marker closes nothing');
  // OUT: a same-marker run behind another indent inside the region.
  assert.equal(classify(`1. a\n\t${F}\n\tx\n\t  ${F}\n\t${F}\n\n${section('source-type')}`).profile.inProfile, false);

  // A tab-indented heading-looking line inside the region enables nothing.
  const inside = classify(`1. a\n\t${F}\n\t${lang.split('\n')[0]}\n\t**Languages of this vault: en**\n\t${F}\n\n${section('source-type')}`, { snippets: LIBRARY });
  assert.deepEqual([inside.profile.inProfile, inside.enabledIds, inside.languages], [true, ['source-type'], []]);
});

test('profile — the aligned indented fence: read only when it is hidden under every reading', () => {
  const lang = `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
  const F = '```';
  const profile = (text) => classify(text).profile;
  const IN = { inProfile: true, feature: null, line: null };
  const out = (line) => ({ inProfile: false, feature: 'fence-indented', line });
  const states = (text) => scanStructuralVisibility(text).map((l) => l.status);

  // THE REASON THE RULE EXISTS: the library's own snippet holds a code block
  // in a numbered item, behind three spaces. It is in profile, and certain.
  const shipped = LIBRARY['default-vault-health-check'];
  const fenceLines = shipped.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /^ {1,3}(?:`{3,}|~{3,})/.test(l)).map(([n]) => n);
  assert.equal(fenceLines.length, 2, 'the shipped snippet still holds its indented fence (else this test proves nothing)');
  const c = classify(shipped, { snippets: LIBRARY });
  assert.deepEqual(c.profile, IN);
  assert.deepEqual(c.occurrences.map((o) => [o.id, o.uncertain, o.bodyMatchesLibrary]), [['default-vault-health-check', false, true]]);
  const shippedStates = states(shipped);
  assert.ok(shippedStates.slice(fenceLines[0] - 1, fenceLines[1]).every((s) => s === 'hidden'));
  assert.equal(shippedStates.filter((s) => s === 'hidden').length, fenceLines[1] - fenceLines[0] + 1, 'and nothing else is hidden');

  // Hidden whether it sits in the list item or at the top level.
  assert.deepEqual(states('1. a\n   ~~~\n   b\n   ~~~\nc'), ['visible', 'hidden', 'hidden', 'hidden', 'visible']);
  assert.deepEqual(states(` ${F}js\n b\n\n   deeper\n ${F}\nc`), ['hidden', 'hidden', 'hidden', 'hidden', 'hidden', 'visible']);

  // (b) A CATALOGUE HEADING AT COLUMN 0 BETWEEN THE TWO MARKERS: in a list
  // item it ends the item and the fence, and is a visible heading; at the top
  // level it is inside the fence. Two readings: the document is refused.
  assert.deepEqual(profile(`1. item\n   ${F}\n${lang}   ${F}\n`), out(3));
  assert.deepEqual(profile(`- item\n\n  ~~~\n${lang}  ~~~\n`), out(4));
  // A footnote definition is a container too — and, since round 5, out of
  // profile by itself, on its own line.
  assert.deepEqual(profile(`[^1]: note\n\n  ~~~\n${lang}  ~~~\n`), { inProfile: false, feature: 'footnote', line: 1 }, 'a footnote definition');
  // A list item ANYWHERE before the opener asks (b) — even one quoted in a
  // fence of its own: the test is on the line, not on what it means.
  assert.deepEqual(profile(`${F}\n- item\n${F}\n  ~~~\n${lang}  ~~~\n`), out(5));
  // With NO line before the opener that may open a container, the opener is
  // at the top level in every reading, and the heading is inside the fence:
  // hidden, no effect, no blocker.
  const topLevel = classify(`intro\n\n  ~~~\n${lang}  ~~~\n`);
  assert.deepEqual([topLevel.profile, topLevel.kind, topLevel.occurrences, topLevel.enabledIds], [IN, 'foreign', [], []]);
  assert.deepEqual(plan(describe({ [ROOT]: section('source-type'), [DOCS]: `intro\n\n  ~~~\n${lang}  ~~~\n` })).blockers, []);
  // …and a bare run at another indentation is still a closer at the top level only.
  assert.deepEqual(profile(`  ~~~\n${lang}~~~\n  ~~~\n`), out(4));
  const dedent = classify(`1. item\n   ${F}\n${lang}   ${F}\n`);
  assert.deepEqual([dedent.kind, dedent.enabledIds, dedent.languages, dedent.occurrences.map((o) => o.uncertain)], ['foreign', [], [], [true]]);
  assert.deepEqual(plan(describe({ [ROOT]: `1. item\n   ${F}\n${lang}   ${F}\n` })).blockers, ['uncertain-occurrence']);
  // …also when the less indented line is only one space short, or holds no rule at all.
  assert.deepEqual(profile(`1. a\n   ${F}\n  text\n   ${F}\n${lang}`), out(3));
  assert.deepEqual(profile(`- a\n  ${F}\n\ttext\n  ${F}\n${lang}`), out(3));

  // A CATALOGUE HEADING INDENTED AT LEAST AS MUCH AS THE FENCE, INSIDE IT:
  // hidden under every reading — no occurrence, no effect, no blocker.
  for (const inner of [`   ## ${headingOf('languages')}\n   **Languages of this vault: en**\n   ## Members\n   - Jane\n`,
    `      ## ${headingOf('languages')}\n\n   ## Members\n`]) {
    const text = `1. item\n   ${F}\n${inner}   ${F}\n`;
    const hidden = classify(text);
    assert.deepEqual(hidden.profile, IN);
    assert.deepEqual([hidden.kind, hidden.occurrences, hidden.enabledIds, hidden.languages, hidden.typedConfig.members.present], ['foreign', [], [], [], false]);
    assert.deepEqual(plan(describe({ [ROOT]: section('source-type'), [DOCS]: text })).blockers, []);
  }

  // (a) THE CLOSER HAS EXACTLY THE OPENER'S INDENTATION.
  assert.deepEqual(profile(`   ${F}\n   x\n  ${F}\n${lang}`), out(3), 'a closer one space short: a closer at the top level only');
  assert.deepEqual(profile(`- a\n   ${F}\n   x\n  ${F}\n${lang}`), out(4), 'the same in a list: the dedent rule refuses it');
  assert.deepEqual(profile(` ${F}\n x\n  ${F}\n${lang} ${F}\n`), out(3), 'a bare run one space deeper: a closer at the top level only');
  assert.deepEqual(profile(`   ${F}\n   x\n     ${F}\n${lang}`), out(3), 'a bare run two spaces deeper: a closer inside a list item only');
  assert.deepEqual(profile(`  ${F}\n  x\n${F}\n${lang}`), out(3), 'a closer at column 0');
  assert.deepEqual(profile(`  ${F}\n  x\n`), out(1), 'never closed');
  assert.deepEqual(profile(`  ${F}\n  x\n  ~~~\n`), out(1), 'another marker character does not close it');
  assert.deepEqual(profile(`  ${F}\`\n  x\n  ${F}\n`), out(1), 'a shorter run does not close it');
  assert.deepEqual(profile(`  ${F}js${F}\n  x\n  ${F}\n`), out(1), 'an info string holding a backtick: not an opener');
  // Positive controls: a longer closer, trailing blanks after it, another
  // marker or a longer-indented run INSIDE are all fine.
  assert.deepEqual(profile(`  ${F}\n  x\n  ${F}${F}  \n${lang}`), IN);
  assert.deepEqual(profile(`  ~~~\n  ${F}\n  x\n  ${F}\n  ~~~\n${lang}`), IN);
  assert.deepEqual(profile(`  ${F}\n  x\n  ${F} not bare\n  ${F}\n${lang}`), IN);

  // THE OPENER IS ONE TO THREE SPACES — or exactly one tab (real-vault probe:
  // its own test). A space and a tab, four spaces, a container marker: refused.
  assert.deepEqual(profile(`\t${F}\n\tx\n\t${F}\n${lang}`), IN);
  assert.deepEqual(profile(` \t${F}\n \tx\n \t${F}\n${lang}`), out(1));
  assert.deepEqual(profile(`    ${F}\n    x\n    ${F}\n${lang}`), out(1));
  assert.deepEqual(profile(`- ${F}\n  x\n  ${F}\n${lang}`), out(1));
  // (The blockquote fence, closed inside its quote, is read since the
  // real-vault probe: its own test. Opened in a quote and closed outside it,
  // it is not.)
  assert.deepEqual(profile(`> ${F}\n> x\n> ${F}\n${lang}`), IN);
  assert.deepEqual(profile(`> ${F}\nx\n> ${F}\n${lang}`), out(1));

  // THE SECOND REVIEW'S OVER-BLOCKING INPUT. With its body indented like the
  // fence, the document is read, and the real section after it counts.
  const resumed = classify(`  ~~~\n  example\n  ~~~\n${lang}`);
  assert.deepEqual([resumed.kind, resumed.profile, resumed.languages.map((l) => l.value), resumed.occurrences.map((o) => [o.id, o.uncertain])],
    ['legacy-candidate', IN, [['en']], [['languages', false]]]);
  assert.deepEqual(plan(describe({ [ROOT]: `  ~~~\n  example\n  ~~~\n${lang}` })).blockers, []);
  // AS THE REVIEW WROTE IT — body at column 0 — with no list before it: one
  // reading, the fence holds `example`, and the real section after it counts.
  const asWritten = `  ~~~\nexample\n  ~~~\n${lang}`;
  const reviewInput = classify(asWritten);
  assert.deepEqual([reviewInput.kind, reviewInput.profile, reviewInput.languages.map((l) => l.value), reviewInput.enabledIds],
    ['legacy-candidate', IN, [['en']], ['languages']]);
  assert.deepEqual(plan(describe({ [ROOT]: asWritten })).blockers, []);
  // The same after a list item: under it `example` would end the item and the
  // fence — two readings, refused.
  assert.deepEqual(profile(`- item\n\n${asWritten}`), out(4));
});

test('G — an enabled convention whose library text was not handed in blocks the plan', () => {
  const files = { [ROOT]: section('source-type') + section('heading-hierarchy') };
  const without = plan(describeVaultConventions({ observations: observe(files), catalogue }));
  assert.deepEqual([...without.enabledIds].sort(), ['heading-hierarchy', 'source-type']);
  assert.deepEqual(without.librarySnippets.map((s) => s.sha256), [null, null]);
  assert.deepEqual(without.blockers, ['missing-library-snippet']);
  assert.equal(without.feasible, false);
  assert.ok(MERGE_BLOCKERS.includes('missing-library-snippet'));
  // One of the two is not enough.
  const half = plan(describeVaultConventions({ observations: observe(files), catalogue, snippets: { 'source-type': LIBRARY['source-type'] } }));
  assert.deepEqual(half.blockers, ['missing-library-snippet']);
  assert.ok(half.report.some((line) => line.includes('1/2') && line.includes('heading-hierarchy')), 'the report counts, with its denominator, and names the id');
  // A snippet under a key the catalogue does not know identifies nothing.
  assert.deepEqual(plan(describeVaultConventions({ observations: observe(files), catalogue, snippets: { nobody: 'x' } })).blockers, ['missing-library-snippet']);
  // Positive controls: with the library the plan is feasible; with nothing
  // enabled there is nothing to identify.
  const withLibrary = plan(describe(files));
  assert.deepEqual([withLibrary.blockers, withLibrary.feasible], [[], true]);
  assert.deepEqual(withLibrary.librarySnippets, withLibrary.enabledIds.map((id) => ({ id, sha256: sha(LIBRARY[id]) })));
  assert.equal(withLibrary.librarySnippets.length, 2);
  assert.deepEqual(plan(describeVaultConventions({ observations: observe({}), catalogue })).blockers, []);
  // A retired id is identified by the text of what it now MEANS.
  const retired = plan(describeVaultConventions({ observations: observe({ [ROOT]: bilingualSection() }), catalogue, snippets: { languages: LIBRARY.languages } }));
  assert.deepEqual([retired.enabledIds, retired.blockers], [['languages'], []]);
});

test('rule 4 — a customised body under an exact heading is recognised, with bodyMatchesLibrary false', () => {
  const snippets = {
    'heading-hierarchy': readShippedLf(path.join(SNIPPETS_DIR, 'heading-hierarchy.md')),
    languages: readShippedLf(path.join(SNIPPETS_DIR, 'languages.md')),
  };

  const text = section('heading-hierarchy', 'My own rule.');
  const custom = classify(text, { snippets });
  assert.equal(custom.kind, 'legacy-candidate');
  assert.deepEqual(custom.enabledIds, ['heading-hierarchy']);
  assert.equal(custom.occurrences[0].bodyMatchesLibrary, false);
  assert.equal(custom.occurrences[0].sectionSha256, sha(text), 'the section is identified by its digest, not quoted');

  // The library's own text matches, whatever the line endings and the
  // trailing whitespace (positive control: `false` above is not the default).
  const verbatim = classify(`${snippets['heading-hierarchy'].replace(/\n/g, '\r\n')}\r\n\r\n`, { snippets });
  assert.equal(verbatim.occurrences[0].bodyMatchesLibrary, true);
  // And the other way round: the LIBRARY in CRLF (a Windows checkout of the
  // plugin with autocrlf), the vault's file in LF.
  const crlfLibrary = Object.fromEntries(Object.entries(snippets).map(([id, t]) => [id, t.replace(/\n/g, '\r\n')]));
  assert.equal(classify(snippets['heading-hierarchy'], { snippets: crlfLibrary }).occurrences[0].bodyMatchesLibrary, true);

  // No snippet supplied for the id, or a retired id: not comparable, so null.
  assert.equal(classify(section('heading-hierarchy')).occurrences[0].bodyMatchesLibrary, null);
  assert.equal(classify(section('source-type'), { snippets }).occurrences[0].bodyMatchesLibrary, null);
  assert.equal(classify(bilingualSection(), { snippets: { ...snippets, bilingual: 'x' } }).occurrences[0].bodyMatchesLibrary, null);

  // languages: the declared VALUE is not a difference, an edited rule is.
  const filled = snippets.languages.replace('<languages>', 'de, en');
  assert.notEqual(filled, snippets.languages, 'the snippet holds the placeholder');
  assert.equal(classify(filled, { snippets }).occurrences[0].bodyMatchesLibrary, true);
  assert.equal(classify(`${filled}\nAn added sentence.\n`, { snippets }).occurrences[0].bodyMatchesLibrary, false);

  const merged = plan(describeVaultConventions({
    observations: observe({ [ROOT]: text + filled }), catalogue, snippets,
  }));
  assert.deepEqual(merged.divergentBodies, [{ id: 'heading-hierarchy', path: ROOT, line: 1, sectionSha256: sha(text) }]);
});

test('rule 5 — retired bilingual means languages, tribu-routing means family-routing; an unmapped retired id enables nothing', () => {
  assert.deepEqual({ ...RETIRED_ID_MAP }, { bilingual: 'languages', 'tribu-routing': 'family-routing' });
  assert.ok(Object.isFrozen(RETIRED_ID_MAP));

  const bilingual = classify(bilingualSection());
  assert.equal(bilingual.kind, 'legacy-candidate');
  assert.deepEqual(
    [bilingual.occurrences[0].id, bilingual.occurrences[0].retired, bilingual.occurrences[0].effectiveId],
    ['bilingual', true, 'languages'],
  );
  assert.deepEqual(bilingual.enabledIds, ['languages']);
  assert.deepEqual(bilingual.languages, [{ source: 'bilingual', line: 1, value: ['fr', 'en'], problem: null }]);

  const tribu = classify(section('tribu-routing'));
  assert.equal(tribu.occurrences[0].effectiveId, 'family-routing');
  assert.deepEqual(tribu.enabledIds, ['family-routing']);
  assert.deepEqual(tribu.retiredUnmapped, []);

  const withFake = [...catalogue, { id: 'fake-retired', heading: 'A convention retired with no successor', retired: true }];
  const text = '## A convention retired with no successor\n\nOld rule.\n';
  const fake = classifyConventionsDocument(text, withFake);
  assert.equal(fake.occurrences[0].id, 'fake-retired');
  assert.equal(fake.occurrences[0].effectiveId, null);
  assert.deepEqual(fake.retiredUnmapped, ['fake-retired']);
  assert.deepEqual(fake.enabledIds, []);

  const merged = planConventionsMerge(
    describeVaultConventions({ observations: observe({ [ROOT]: text + section('source-type') }), catalogue: withFake, snippets: LIBRARY }),
    { catalogue: withFake, catalogueVersion: CATALOGUE_VERSION },
  );
  assert.deepEqual(merged.enabledIds, ['source-type']);
  assert.deepEqual(merged.blockers, ['retired-unmapped']);
  assert.equal(merged.feasible, false);
});

test('rule 6 — Members: one section is present with its count, two are a duplicate, and no name leaves the module', () => {
  const names = ['Zephyrine Quillfeather', 'Bartholomew Oakenshield', 'Ottoline Marchbanks'];
  // One block of items (round 4: a second block makes the section uncertain).
  // And a list the Members grammar accepts (round 5): no nested line.
  const one = `${section('family-routing')}## Members\n\n- ${names[0]} — Zeph\n* ${names[1]}\n- ${names[2]}\n\n\`\`\`\n- an example, not a member\n\`\`\`\n\n## Other\n\n- not a member either\n`;
  const single = classify(one);
  assert.equal(single.typedConfig.members.present, true);
  assert.equal(single.typedConfig.members.count, 3);
  assert.equal(single.typedConfig.members.problem, null);
  assert.equal(single.typedConfig.members.sections.length, 1);
  assert.deepEqual(single.unknownSections.map((s) => Object.keys(s).sort()), [['level', 'line']]);
  assert.equal(JSON.stringify(single).includes(sha('Other')), false, 'no digest of an unknown heading either');

  const two = `${one}\n## Members\n\n- ${names[0]}\n`;
  const doubled = classify(two);
  assert.equal(doubled.typedConfig.members.present, false);
  assert.equal(doubled.typedConfig.members.count, null);
  assert.equal(doubled.typedConfig.members.problem, 'duplicate');
  assert.equal(doubled.typedConfig.members.sections.length, 2);

  const description = describe({ [ROOT]: one, [WIKI_META]: two });
  const merged = plan(description);
  assert.deepEqual(merged.blockers, ['members-duplicate']);
  assert.equal(merged.members.from, ROOT);
  assert.equal(merged.members.count, 3);
  for (const [what, value] of Object.entries({ classification: single, doubled, description, plan: merged })) {
    const json = JSON.stringify(value);
    for (const name of names) {
      assert.equal(json.includes(name), false, `${what} must not carry the member name "${name}"`);
      assert.equal(json.includes(name.split(' ')[0]), false, `${what} must not carry "${name.split(' ')[0]}"`);
    }
  }
  // Positive control: the search above can find a name when one is there.
  assert.equal(JSON.stringify({ leaked: one }).includes(names[0]), true);

  // Asked LAST, on purpose: the exact shape also fails when a field is added,
  // and the name search above must be what catches a field that carries names.
  const none = classify(section('family-routing'));
  assert.deepEqual(none.typedConfig.members, { present: false, count: null, sections: [], problem: null, doubts: [] });
});

test('rule 7 — describe: every status, incomplete winning as soon as one source is not PRESENT or ABSENT', () => {
  const managed = renderConventionsHeader() + section('source-type');
  const legacy = section('heading-hierarchy');
  const statusOf = (files) => describe(files).status;

  assert.equal(statusOf({}), 'none');
  assert.equal(statusOf({ [ROOT]: FOREIGN_TEXT }), 'none');
  assert.equal(statusOf({ [CANONICAL_CONVENTIONS_PATH]: managed }), 'canonical');
  assert.equal(statusOf({ [ROOT]: legacy }), 'legacy-single');
  assert.equal(statusOf({ [DOCS]: legacy }), 'legacy-single');
  assert.equal(statusOf({ [ROOT]: legacy, [DOCS]: legacy }), 'legacy-multiple');
  assert.equal(statusOf({ [CANONICAL_CONVENTIONS_PATH]: managed, [WIKI_META]: legacy }), 'mixed');
  assert.equal(statusOf({ [CANONICAL_CONVENTIONS_PATH]: FOREIGN_TEXT, [ROOT]: legacy }), 'canonical-occupied');
  assert.equal(statusOf({ [CANONICAL_CONVENTIONS_PATH]: '---\ntype: vault-conventions\nschema: 7\n---\n' }), 'canonical-occupied');
  // A headerless file of ours at the canonical path is a source, not an occupant.
  assert.equal(statusOf({ [CANONICAL_CONVENTIONS_PATH]: legacy }), 'legacy-single');

  const complete = describe({ [ROOT]: legacy });
  assert.equal(complete.complete, true);
  assert.deepEqual(complete.candidates, [ROOT]);
  assert.deepEqual(complete.sources.map((s) => [s.path, s.role, s.state]), [
    [CANONICAL_CONVENTIONS_PATH, 'canonical', 'absent'],
    [ROOT, 'legacy', 'present'],
    [WIKI_META, 'legacy', 'absent'],
    [DOCS, 'legacy', 'absent'],
  ]);

  // Every state that is not a confirmed presence or absence, on a source
  // path, makes the vault incomplete — even when the rest would say `mixed`.
  for (const state of [OBSERVATION.INACCESSIBLE, OBSERVATION.MALFORMED, OBSERVATION.UNKNOWN, 'no-such-state']) {
    const d = describe({ [CANONICAL_CONVENTIONS_PATH]: managed, [WIKI_META]: legacy, [DOCS]: { state, error: { code: 'io-error' } } });
    assert.equal(d.complete, false, state);
    assert.equal(d.status, 'incomplete', state);
    assert.notEqual(d.sources.find((s) => s.path === DOCS).state, OBSERVATION.ABSENT, state);
  }
  // A path nobody observed is UNKNOWN, never ABSENT.
  const partial = describeVaultConventions({ observations: [present(ROOT, legacy)], catalogue });
  assert.equal(partial.status, 'incomplete');
  assert.equal(partial.sources.find((s) => s.path === DOCS).state, OBSERVATION.UNKNOWN);
  // A PRESENT observation with no text is not an empty file.
  const textless = describe({ [ROOT]: { state: OBSERVATION.PRESENT } });
  assert.equal(textless.sources.find((s) => s.path === ROOT).state, OBSERVATION.MALFORMED);
  assert.equal(textless.status, 'incomplete');
});

test('F8 — two observations of one path: identical ones are one, conflicting ones make the path UNKNOWN, in either order', () => {
  const legacy = section('heading-hierarchy');
  const base = observe({ [ROOT]: legacy });
  const canonicalUnknown = { path: CANONICAL_CONVENTIONS_PATH, state: OBSERVATION.UNKNOWN };

  // The review input: every source ABSENT, then an UNKNOWN for the canonical
  // path appended — and the same pair the other way round.
  const allAbsent = observe({});
  for (const [name, observations] of Object.entries({
    'absent first': [...allAbsent, canonicalUnknown],
    'unknown first': [canonicalUnknown, ...allAbsent],
  })) {
    const d = describeVaultConventions({ observations, catalogue });
    assert.equal(d.sources[0].state, OBSERVATION.UNKNOWN, name);
    assert.equal(d.complete, false, name);
    assert.equal(d.status, 'incomplete', name);
    const merged = plan(d);
    assert.equal(merged.feasible, false, name);
    assert.deepEqual(merged.blockers, ['incomplete-observation'], name);
  }

  // PRESENT against ABSENT, and two different contents: the same refusal,
  // and no content of either is classified.
  const conflicts = {
    'present then absent': [...base, { path: ROOT, state: OBSERVATION.ABSENT }],
    'absent then present': [{ path: ROOT, state: OBSERVATION.ABSENT }, ...base],
    'two contents': [...base, present(ROOT, section('source-type'))],
    'two contents, reversed': [present(ROOT, section('source-type')), ...base],
    'same content, two digests': [...base, { ...present(ROOT, legacy), digest: { algorithm: 'sha256', domain: 'text', value: sha('other') } }],
  };
  for (const [name, observations] of Object.entries(conflicts)) {
    const d = describeVaultConventions({ observations, catalogue });
    const root = d.sources.find((s) => s.path === ROOT);
    assert.deepEqual([root.state, root.classification, root.digest], [OBSERVATION.UNKNOWN, null, null], name);
    assert.equal(d.status, 'incomplete', name);
    assert.deepEqual(d.candidates, [], name);
  }

  // Identical duplicates are one observation (positive control: a duplicate
  // is not a conflict by itself).
  const twice = describeVaultConventions({ observations: [...base, ...base], catalogue });
  assert.equal(twice.complete, true);
  assert.equal(twice.status, 'legacy-single');
  assert.deepEqual(twice, describeVaultConventions({ observations: base, catalogue }));

  // Host observations follow the same rule.
  const host = (state) => ({ path: '.cursor/rules', kind: 'directory', state });
  for (const pair of [[host('absent'), host('present')], [host('present'), host('absent')]]) {
    const d = describeVaultConventions({ observations: base, hostObservations: pair, catalogue });
    assert.equal(d.hostInstructionFiles.find((h) => h.path === '.cursor/rules').state, OBSERVATION.UNKNOWN);
  }
});

test('F8b — evidence is reconciled ACROSS the two lists and across the case of a path: any disagreement is UNKNOWN, and the vault incomplete', () => {
  const allAbsent = observe({});
  const hostFile = (p, state) => ({ path: p, kind: 'file', state });

  // The review input: every source ABSENT, and the host list says CLAUDE.md
  // is there. Neither list wins.
  const crossed = describeVaultConventions({ observations: allAbsent, hostObservations: [hostFile(ROOT, OBSERVATION.PRESENT)], catalogue });
  assert.equal(crossed.sources.find((s) => s.path === ROOT).state, OBSERVATION.UNKNOWN);
  assert.equal(crossed.hostInstructionFiles.find((h) => h.path === ROOT && h.kind === 'file').state, OBSERVATION.UNKNOWN);
  assert.deepEqual([crossed.complete, crossed.status], [false, 'incomplete']);
  assert.deepEqual(plan(crossed).blockers, ['incomplete-observation']);
  assert.equal(plan(crossed).feasible, false);

  // The other way round: a source PRESENT (and of ours), the host list ABSENT.
  const reversed = describeVaultConventions({
    observations: observe({ [ROOT]: section('source-type') }), hostObservations: [hostFile(ROOT, OBSERVATION.ABSENT)], catalogue,
  });
  assert.deepEqual([reversed.sources.find((s) => s.path === ROOT).state, reversed.complete], [OBSERVATION.UNKNOWN, false]);
  assert.deepEqual(reversed.candidates, [], 'a contradicted content is not classified');

  // Every state a host observation can give against an ABSENT source.
  for (const state of [OBSERVATION.PRESENT, OBSERVATION.INACCESSIBLE, OBSERVATION.MALFORMED, OBSERVATION.UNKNOWN, 'no-such-state']) {
    const d = describeVaultConventions({ observations: allAbsent, hostObservations: [hostFile(ROOT, state)], catalogue });
    assert.equal(d.complete, false, state);
  }

  // The review's second input: `CLAUDE.md` absent, `claude.md` unknown — one
  // entry on the volumes these vaults sit on. In both orders, on either list.
  const lower = { path: 'claude.md', state: OBSERVATION.UNKNOWN };
  for (const [name, input] of Object.entries({
    'source list, absent first': { observations: [...allAbsent, lower] },
    'source list, unknown first': { observations: [lower, ...allAbsent] },
    'host list': { observations: allAbsent, hostObservations: [{ ...lower, kind: 'file' }] },
    'a present file under another case': { observations: [...allAbsent, present('Claude.MD', section('source-type'))] },
    'backslashes and another case': { observations: [...allAbsent, { path: 'WIKI-META\\claude.md', state: OBSERVATION.PRESENT, content: 'x' }] },
  })) {
    const d = describeVaultConventions({ ...input, catalogue });
    assert.equal(d.complete, false, name);
    assert.equal(d.status, 'incomplete', name);
    assert.equal(plan(d).feasible, false, name);
  }

  // Positive controls. Two lists that AGREE are one observation — the vault
  // is complete, and the source keeps its content and its classification.
  const agreed = describeVaultConventions({
    observations: observe({ [ROOT]: section('source-type') }),
    hostObservations: [hostFile(ROOT, OBSERVATION.PRESENT), hostFile('AGENTS.md', OBSERVATION.ABSENT)],
    catalogue,
  });
  assert.deepEqual([agreed.complete, agreed.status, agreed.candidates], [true, 'legacy-single', [ROOT]]);
  assert.equal(agreed.hostInstructionFiles.find((h) => h.path === ROOT).state, OBSERVATION.PRESENT);
  // D (the third review, finding 4) — TWO PRESENT OBSERVATIONS OF ONE FILE,
  // ONE ON EACH LIST, THAT DO NOT SHOW THE SAME FILE. Both say "present"; the
  // contents, or the digests of one domain, differ. Which was read?
  const text = section('source-type');
  const other = section('heading-hierarchy');
  const digest = (domain, of) => ({ algorithm: 'sha256', domain, value: sha(of) });
  const hostPresent = (extra) => [{ path: ROOT, kind: 'file', state: OBSERVATION.PRESENT, ...extra }];
  const crossPresent = (source, host) => describeVaultConventions({
    observations: [...allAbsent.filter((o) => o.path !== ROOT), { path: ROOT, state: OBSERVATION.PRESENT, ...source }],
    hostObservations: hostPresent(host), catalogue, snippets: LIBRARY,
  });
  const conflicts = {
    'another content (the review input)': [{ content: text, digest: digest('text', text) }, { content: other }],
    'another digest of the same domain (the review input)': [{ content: text, digest: digest('text', text) }, { digest: digest('text', other) }],
    'another bytes digest': [{ content: text, digest: digest('bytes', text) }, { digest: digest('bytes', other) }],
    'the same content, another digest': [{ content: text, digest: digest('text', text) }, { content: text, digest: digest('text', other) }],
    // Fourth adoption review: a digest that is not one is no longer dropped in
    // silence — the host observation that carries it is MALFORMED, and so
    // contradicts the PRESENT source.
    'a digest that is not one': [{ content: text, digest: digest('text', text) }, { digest: { algorithm: 'sha256', domain: 'text', value: 'nope' } }],
    // Fifth adoption review: a digest of the OTHER domain is verified too —
    // against the content the entry holds. A bytes digest of another file
    // beside the source's text is two files.
    'a digest of another domain, of another file': [{ content: text, digest: digest('text', text) }, { digest: digest('bytes', other) }],
    'the same content, a bytes digest of another file (Codex)': [{ content: text, digest: digest('text', text) }, { content: text, digest: digest('bytes', other) }],
  };
  for (const [name, [source, host]] of Object.entries(conflicts)) {
    const d = crossPresent(source, host);
    assert.equal(d.sources.find((s) => s.path === ROOT).state, OBSERVATION.UNKNOWN, name);
    assert.equal(d.hostInstructionFiles.find((h) => h.path === ROOT && h.kind === 'file').state, OBSERVATION.UNKNOWN, name);
    assert.deepEqual([d.complete, d.status, d.candidates], [false, 'incomplete', []], name);
    assert.deepEqual(plan(d).blockers, ['incomplete-observation'], name);
  }
  // Compatible evidence is one observation: presence alone, the same content,
  // the same digest, or digests of two DOMAINS — each holding for the content
  // in its own domain (bytes and text values are never compared to each other).
  const compatible = {
    'presence only': [{ content: text, digest: digest('text', text) }, {}],
    'the same content': [{ content: text, digest: digest('text', text) }, { content: text }],
    'the same digest': [{ content: text, digest: digest('text', text) }, { digest: digest('text', text) }],
    'a digest of another domain, of the same text': [{ content: text, digest: digest('text', text) }, { digest: digest('bytes', text) }],
    'the same content with its bytes digest': [{ content: text, digest: digest('text', text) }, { content: text, digest: digest('bytes', text) }],
  };
  for (const [name, [source, host]] of Object.entries(compatible)) {
    const d = crossPresent(source, host);
    assert.deepEqual([d.complete, d.status, d.candidates], [true, 'legacy-single', [ROOT]], name);
    assert.deepEqual(plan(d).blockers, [], name);
  }

  // A path spelled in another case, alone, IS that path's observation.
  const folded = describeVaultConventions({
    observations: [...allAbsent.filter((o) => o.path !== ROOT), present('claude.md', section('source-type'))], catalogue,
  });
  assert.deepEqual([folded.complete, folded.candidates], [true, [ROOT]]);
  // `.clinerules` as a directory and as a file are two questions: a file
  // there and no directory of rules is not a contradiction.
  const cline = describeVaultConventions({
    observations: allAbsent,
    hostObservations: [{ path: '.clinerules', kind: 'file', state: OBSERVATION.PRESENT }, { path: '.clinerules', kind: 'directory', state: OBSERVATION.ABSENT }],
    catalogue,
  });
  assert.deepEqual(cline.hostInstructionFiles.filter((h) => h.path === '.clinerules').map((h) => [h.kind, h.state]), [['file', 'present'], ['directory', 'absent']]);
  // A host observation of a source path that nobody READ does not make the
  // source observed.
  const probedOnly = describeVaultConventions({ observations: [], hostObservations: [hostFile(ROOT, OBSERVATION.ABSENT)], catalogue });
  assert.equal(probedOnly.sources.find((s) => s.path === ROOT).state, OBSERVATION.UNKNOWN);
});

test('rule 8 — describe: a foreign root CLAUDE.md beside a managed canonical file is foreign, not managed by the router, and contributes nothing', () => {
  const managed = renderConventionsHeader() + section('family-routing');
  // The foreign file even holds a Members section: it must not be read from.
  const foreignWithMembers = `${FOREIGN_TEXT}\n## Members\n\n- Somebody Else\n`;
  // The host list agrees with the source list about the one path both hold.
  const hostObservations = HOST_INSTRUCTION_PATHS.map((h) => ({
    path: h.path, kind: h.kind, state: h.kind === 'file' && h.path === ROOT ? OBSERVATION.PRESENT : OBSERVATION.ABSENT,
  }));
  const d = describe({ [CANONICAL_CONVENTIONS_PATH]: managed, [ROOT]: foreignWithMembers }, { hostObservations });

  assert.equal(d.status, 'canonical');
  assert.deepEqual(d.managed, [CANONICAL_CONVENTIONS_PATH]);
  assert.deepEqual(d.foreign, [ROOT]);
  assert.deepEqual(d.candidates, []);
  const host = d.hostInstructionFiles.find((h) => h.path === ROOT);
  assert.deepEqual(host, { path: ROOT, kind: 'file', state: 'present', hosts: ['claude-code'], managedByRouter: false });
  assert.equal(d.hostInstructionFiles.length, HOST_INSTRUCTION_PATHS.length);
  assert.deepEqual(d.coverage, { hiddenPathsObserved: true, note: null });

  const merged = plan(d);
  assert.equal(merged.feasible, true);
  assert.deepEqual(merged.sources.map((s) => s.path), [CANONICAL_CONVENTIONS_PATH]);
  assert.deepEqual(merged.enabledIds, ['family-routing']);
  assert.deepEqual(merged.untouched, [{ path: ROOT, reason: 'foreign' }]);
  assert.deepEqual(merged.members, { from: null, count: null, problem: 'missing' });
  assert.deepEqual(merged.archive, [], 'a managed canonical file alone is already the result');

  // Positive control: the same path IS managed by the router when its
  // structure says so.
  const ours = describe({ [ROOT]: section('source-type') });
  assert.equal(ours.hostInstructionFiles.find((h) => h.path === ROOT).managedByRouter, true);

  // Hidden paths nobody observed are said to be unknown.
  const blind = describe({ [ROOT]: section('source-type') });
  assert.equal(blind.coverage.hiddenPathsObserved, false);
  assert.equal(typeof blind.coverage.note, 'string');
  const half = describe({ [ROOT]: section('source-type') }, {
    hostObservations: hostObservations.map((o) => (o.path === '.cursor/rules' ? { ...o, state: OBSERVATION.UNKNOWN } : o)),
  });
  assert.equal(half.coverage.hiddenPathsObserved, false);
  assert.equal(half.hostInstructionFiles.find((h) => h.path === '.cursor/rules').state, OBSERVATION.UNKNOWN);
});

test('rule 8b — describe: an untouched shipped scaffold is a scaffold, an edited one is foreign', () => {
  const scaffolds = ['templates/wiki/CLAUDE.md', 'templates/reference-vault-skeleton/CLAUDE.md']
    .map((name) => ({ name, text: readShippedLf(path.join(REPO, name)) }));
  for (const s of scaffolds) {
    assert.equal(classify(s.text, { scaffolds }).kind, 'scaffold', s.name);
    assert.equal(classify(`${s.text.replace(/\n/g, '\r\n')}\r\n`, { scaffolds }).kind, 'scaffold', `${s.name} with CRLF`);
    assert.equal(classify(`${s.text}\nOne line of mine.\n`, { scaffolds }).kind, 'foreign', `${s.name} edited`);
    assert.equal(classify(s.text).kind, 'foreign', `${s.name} with no fingerprint supplied`);
  }
  const d = describe({ [ROOT]: scaffolds[0].text, [DOCS]: section('source-type') }, { scaffolds });
  assert.deepEqual(d.scaffolds, [ROOT]);
  assert.equal(d.status, 'legacy-single');
  assert.equal(d.hostInstructionFiles.find((h) => h.path === ROOT).managedByRouter, true);
  assert.deepEqual(plan(d).untouched, [{ path: ROOT, reason: 'scaffold' }]);
  // At the canonical path a scaffold is still a file the merge must not overwrite.
  const occupied = describe({ [CANONICAL_CONVENTIONS_PATH]: scaffolds[0].text, [ROOT]: section('source-type') }, { scaffolds });
  assert.equal(occupied.status, 'canonical-occupied');
  assert.deepEqual(plan(occupied).blockers, ['canonical-occupied']);
  // A text OUT OF PROFILE is never the router's, even one handed in as a
  // scaffold fingerprint: foreign, and not managed by the router.
  const odd = [{ name: 'odd', text: '# Rules\n\n<div>x</div>\n' }];
  assert.deepEqual([classify(odd[0].text, { scaffolds: odd }).kind, classify(odd[0].text, { scaffolds: odd }).profile.inProfile], ['foreign', false]);
});

test('rule 9 — merge: the union of two candidates, a duplicate id counted once, in catalogue order', () => {
  const a = section('wiki-query-first') + section('source-type');
  const b = section('source-type') + section('heading-hierarchy') + section('source-type');
  const d = describe({ [ROOT]: a, [DOCS]: b });
  assert.equal(d.status, 'legacy-multiple');
  const merged = plan(d);

  const expected = catalogue.filter((e) => ['wiki-query-first', 'source-type', 'heading-hierarchy'].includes(e.id)).map((e) => e.id);
  assert.equal(expected.length, 3);
  assert.deepEqual(merged.enabledIds, expected);
  assert.equal(merged.feasible, true);
  assert.deepEqual(merged.blockers, []);
  assert.deepEqual(merged.sources, [
    { path: ROOT, digest: { algorithm: 'sha256', domain: 'text', value: sha(a) } },
    { path: DOCS, digest: { algorithm: 'sha256', domain: 'text', value: sha(b) } },
  ]);
  assert.deepEqual(merged.archive, merged.sources);
  assert.deepEqual(merged.untouched, []);
  assert.equal(merged.catalogueVersion, CATALOGUE_VERSION);
  assert.ok(merged.report.length > 0);
  // A convention absent from one file is not disabled by that absence.
  assert.ok(merged.enabledIds.includes('wiki-query-first'));
  // The duplicated section is reported as two occurrences of one id.
  const dup = d.sources.find((s) => s.path === DOCS).classification.occurrences.filter((o) => o.id === 'source-type');
  assert.deepEqual(dup.map((o) => [o.occurrence, o.of]), [[1, 2], [2, 2]]);
});

test('rule 10 — merge languages: an ordered union, bilingual only as a fallback, never an invented value', () => {
  const L = languagesSection;
  const B = bilingualSection();
  const invalid = L('français');
  const rows = [
    ['[fr] + [fr,en]', L('fr'), L('fr, en'), ['fr', 'en'], false],
    ['[fr,en] + [en,fr]', L('fr, en'), L('en, fr'), ['fr', 'en'], false],
    ['[en] + [fr,de]', L('en'), L('fr, de'), ['en', 'fr', 'de'], false],
    ['[en] + bilingual', L('en'), B, ['en', 'fr'], false],
    ['bilingual + [en] (the fallback stays last even when read first)', B, L('en'), ['en', 'fr'], false],
    ['none + bilingual', section('source-type'), B, ['fr', 'en'], false],
    ['invalid + [de,en]', invalid, L('de, en'), ['de', 'en'], false],
    ['invalid + invalid', invalid, L('xx'), null, true],
    ['placeholder + missing value', L('<languages>'), section('languages', 'No value line.'), null, true],
  ];
  for (const [name, first, second, value, unresolved] of rows) {
    const merged = plan(describe({ [ROOT]: first, [WIKI_META]: second }));
    assert.deepEqual(merged.languages.value, value, name);
    assert.equal(merged.languages.unresolved, unresolved, name);
    assert.ok(merged.enabledIds.includes('languages'), `${name}: languages stays enabled`);
    assert.equal(merged.feasible, true, `${name}: an unresolved value is flagged, not a blocker`);
  }

  // Inside ONE document too: bilingual written above languages is still the fallback.
  const sameFile = plan(describe({ [ROOT]: B + L('en') }));
  assert.deepEqual(sameFile.languages.value, ['en', 'fr']);

  // The canonical file is read first: its order wins.
  const precedence = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: renderConventionsHeader() + L('de'), [ROOT]: L('fr') }));
  assert.deepEqual(precedence.languages.value, ['de', 'fr']);

  // Each problem keeps its own name, and a raw value stays out of the plan.
  const problems = plan(describe({ [ROOT]: invalid, [WIKI_META]: L('<languages>'), [DOCS]: section('languages', 'No value line.') }));
  assert.deepEqual(problems.languages.contributions.map((c) => [c.path, c.source, c.value, c.problem]), [
    [ROOT, 'languages', null, 'invalid-value'],
    [WIKI_META, 'languages', null, 'unfilled-placeholder'],
    [DOCS, 'languages', null, 'missing-value'],
  ]);
  assert.equal(JSON.stringify(problems).includes('français'), false);
  // Two value lines in one section: no single value, said as such.
  assert.deepEqual(
    classify(`${L('fr')}**Languages of this vault: en**\n`).languages.map((l) => [l.value, l.problem]),
    [[null, 'ambiguous-value']],
  );
  // The classification of one section is the entry and nothing else.
  assert.deepEqual(classify(invalid).languages, [{ source: 'languages', line: 1, value: null, problem: 'invalid-value' }]);

  // Without the convention there is no value and nothing unresolved.
  const off = plan(describe({ [ROOT]: section('source-type') }));
  assert.deepEqual([off.languages.value, off.languages.unresolved], [null, false]);
});

test('rule 11 — merge: Members missing with family-routing enabled is reported; two sources each with one is a blocking conflict', () => {
  const routing = section('family-routing');
  const missing = plan(describe({ [ROOT]: routing }));
  assert.deepEqual(missing.members, { from: null, count: null, problem: 'missing' });
  assert.equal(missing.feasible, true, 'missing members are reported, not a blocker');

  const notNeeded = plan(describe({ [ROOT]: section('source-type') }));
  assert.deepEqual(notNeeded.members, { from: null, count: null, problem: null });

  const one = plan(describe({ [ROOT]: routing, [DOCS]: routing + membersSection(['A', 'B']) }));
  assert.deepEqual(one.members, { from: DOCS, count: 2, problem: null });
  assert.equal(one.feasible, true);

  // The retired tribu-routing asks for Members as well, through its mapping.
  assert.equal(plan(describe({ [ROOT]: section('tribu-routing') })).members.problem, 'missing');

  const conflict = plan(describe({
    [WIKI_META]: routing + membersSection(['A']),
    [DOCS]: section('source-type') + membersSection(['B']),
  }));
  assert.equal(conflict.members.problem, 'conflict');
  assert.equal(conflict.members.from, WIKI_META, 'the first source in precedence order');
  assert.deepEqual(conflict.blockers, ['members-conflict']);
  assert.equal(conflict.feasible, false);
});

test('rule 12 — merge: an incomplete observation or an occupied canonical path makes the plan not feasible, and it is still returned', () => {
  const legacy = section('source-type');
  const incomplete = plan(describe({ [ROOT]: legacy, [DOCS]: { state: OBSERVATION.INACCESSIBLE, error: { code: 'io-error' } } }));
  assert.equal(incomplete.feasible, false);
  assert.deepEqual(incomplete.blockers, ['incomplete-observation']);
  assert.deepEqual(incomplete.enabledIds, ['source-type'], 'what was seen is still planned');
  assert.equal(typeof incomplete.planDigest, 'string');

  const occupied = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: FOREIGN_TEXT, [ROOT]: legacy }));
  assert.equal(occupied.feasible, false);
  assert.deepEqual(occupied.blockers, ['canonical-occupied']);
  assert.deepEqual(occupied.untouched, [{ path: CANONICAL_CONVENTIONS_PATH, reason: 'foreign' }]);
  assert.deepEqual(occupied.sources.map((s) => s.path), [ROOT]);

  const broken = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: '---\ntype: vault-conventions\n---\n', [ROOT]: legacy }));
  assert.deepEqual(broken.blockers, ['canonical-occupied', 'invalid-header']);
  assert.deepEqual(broken.untouched, [{ path: CANONICAL_CONVENTIONS_PATH, reason: 'invalid-header' }]);

  // A header that does not hold blocks at a legacy path as well: the file
  // says it is ours, and merging without it would drop what it enables.
  const legacyBroken = plan(describe({ [ROOT]: legacy, [DOCS]: `---\ntype: vault-conventions\nschema: 3\n---\n\n${section('heading-hierarchy')}` }));
  assert.deepEqual(legacyBroken.blockers, ['invalid-header']);
  assert.deepEqual(legacyBroken.enabledIds, ['source-type']);

  // No description at all is an incomplete one.
  assert.deepEqual(planConventionsMerge(undefined, { catalogue, catalogueVersion: CATALOGUE_VERSION }).blockers, ['incomplete-observation']);
  // Every blocker a plan can name is on the exported list.
  for (const b of [...incomplete.blockers, ...occupied.blockers, ...broken.blockers]) assert.ok(MERGE_BLOCKERS.includes(b), b);

  // Positive control: the same vault, fully observed and unoccupied, is feasible.
  assert.equal(plan(describe({ [ROOT]: legacy })).feasible, true);
});

test('rule 13 — planDigest is the same for the same inputs and changes with one source digest', () => {
  const files = { [ROOT]: section('source-type') + languagesSection('fr'), [DOCS]: section('heading-hierarchy') };
  const first = plan(describe(files));
  const second = plan(describe(files));
  assert.match(first.planDigest, HEX64);
  assert.equal(first.planDigest, second.planDigest);
  assert.deepEqual(first, second);

  // Only the digest moves: the same text read from disk, its file with a BOM —
  // a bytes digest that holds for the text, and is another digest.
  const withBom = crypto.createHash('sha256').update(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(files[DOCS], 'utf8')])).digest('hex');
  const observations = observe(files).map((o) => (o.path === DOCS ? { ...o, digest: { algorithm: 'sha256', domain: 'bytes', value: withBom } } : o));
  const changed = plan(describeVaultConventions({ observations, catalogue, snippets: LIBRARY }));
  assert.deepEqual(changed.enabledIds, first.enabledIds, 'only the digest moved');
  assert.notEqual(changed.planDigest, first.planDigest);
  // A digest that does NOT hold for the text it came with is not "another
  // digest": the source is MALFORMED, and nothing is planned from it.
  const lying = observe(files).map((o) => (o.path === DOCS ? { ...o, digest: { ...o.digest, value: sha('other bytes') } } : o));
  const refused = describeVaultConventions({ observations: lying, catalogue, snippets: LIBRARY });
  assert.deepEqual([refused.sources.find((s) => s.path === DOCS).state, refused.complete], [OBSERVATION.MALFORMED, false]);
  assert.ok(plan(refused).blockers.includes('incomplete-observation'));

  const otherLibrary = planConventionsMerge(describe(files), { catalogue, catalogueVersion: 'test-catalogue-2' });
  assert.notEqual(otherLibrary.planDigest, first.planDigest);
});

test('F7 — planDigest identifies the EFFECTIVE plan: the three descriptions of the review no longer collide', () => {
  const digestOf = (canonical) => {
    const d = describe(canonical === undefined ? {} : { [CANONICAL_CONVENTIONS_PATH]: canonical });
    const p = plan(d);
    return [p.planDigest, p.feasible, p.blockers];
  };
  const absent = digestOf(undefined);
  const unknown = digestOf({ state: OBSERVATION.UNKNOWN });
  const foreign = digestOf(FOREIGN_TEXT);
  assert.deepEqual(absent.slice(1), [true, []]);
  assert.deepEqual(unknown.slice(1), [false, ['incomplete-observation']]);
  assert.deepEqual(foreign.slice(1), [false, ['canonical-occupied']]);
  assert.equal(new Set([absent[0], unknown[0], foreign[0]]).size, 3, 'three plans, three digests');

  // The library changes under an unchanged source: `divergentBodies` moves,
  // and so does the digest.
  const snippet = readShippedLf(path.join(SNIPPETS_DIR, 'heading-hierarchy.md'));
  const observations = observe({ [ROOT]: snippet });
  const planWith = (text) => plan(describeVaultConventions({ observations, catalogue, snippets: { 'heading-hierarchy': text } }));
  const same = planWith(snippet);
  const edited = planWith(`${snippet}\nA sentence the library gained.\n`);
  assert.deepEqual(same.sources, edited.sources, 'the source did not move');
  assert.deepEqual(same.divergentBodies, []);
  assert.equal(edited.divergentBodies.length, 1);
  assert.notEqual(same.planDigest, edited.planDigest);
  // The library's own digest is an ingredient by itself, and it is the digest
  // of the EXACT text a writer will consume. A snippet edited in a way that
  // still COMPARES equal for drift (two trailing spaces — a hard line break
  // in Markdown) is not drift in the vault's file, and IS another library.
  const hardBreaks = planWith(snippet.replace(/\n/g, '  \n'));
  assert.deepEqual(hardBreaks.divergentBodies, [], 'trailing spaces are not drift');
  assert.notEqual(hardBreaks.planDigest, same.planDigest, 'and they are another library text');
  assert.notEqual(plan(describeVaultConventions({ observations, catalogue })).planDigest, same.planDigest);
  assert.deepEqual(same.librarySnippets, [{ id: 'heading-hierarchy', sha256: sha(snippet) }]);
  assert.notEqual(planWith(`${snippet}\n`).librarySnippets[0].sha256, sha(snippet), 'a final newline is part of the text');

  // The second review's input: a retired `bilingual` source enables
  // `languages`, whose section a writer will take from the library — and only
  // the library text differs, by a hard line break.
  const retiredOnly = observe({ [ROOT]: bilingualSection() });
  const withLibrary = (text) => plan(describeVaultConventions({ observations: retiredOnly, catalogue, snippets: { languages: text } }));
  const soft = withLibrary('a\nb');
  const hard = withLibrary('a  \nb');
  assert.deepEqual([soft.enabledIds, soft.feasible, hard.feasible], [['languages'], true, true]);
  assert.deepEqual([soft.divergentBodies, hard.divergentBodies], [[], []]);
  assert.deepEqual(soft.librarySnippets, [{ id: 'languages', sha256: sha('a\nb') }]);
  assert.deepEqual(hard.librarySnippets, [{ id: 'languages', sha256: sha('a  \nb') }]);
  assert.notEqual(soft.planDigest, hard.planDigest);
  // CRLF against LF, a trailing blank line, a BOM: each is another text.
  const variants = ['a\nb', 'a\r\nb', 'a\nb\n', 'a\nb\n\n', 'a \nb', `${BOM}a\nb`].map((t) => withLibrary(t).planDigest);
  assert.equal(new Set(variants).size, variants.length);

  // A source that would be merged and carries no digest cannot be identified:
  // the plan says so and is not feasible.
  for (const digest of [undefined, null]) {
    const d = describeVaultConventions({
      observations: observe({ [ROOT]: { state: OBSERVATION.PRESENT, content: section('source-type'), digest } }), catalogue, snippets: LIBRARY,
    });
    const p = plan(d);
    assert.deepEqual(p.blockers, ['missing-digest'], JSON.stringify(digest));
    assert.equal(p.feasible, false);
    assert.deepEqual(p.sources, [{ path: ROOT, digest: null }]);
  }
  // Something where a digest goes that is NOT one is no longer read as "no
  // digest" (fourth adoption review): the observation contradicts itself, the
  // source is MALFORMED and the vault incomplete — blocked all the same, and
  // never merged.
  for (const digest of [{}, { algorithm: 'sha256', domain: 'text', value: 'not-a-digest' }, { algorithm: 'md5', domain: 'text', value: sha('x') }]) {
    const d = describeVaultConventions({
      observations: observe({ [ROOT]: { state: OBSERVATION.PRESENT, content: section('source-type'), digest } }), catalogue, snippets: LIBRARY,
    });
    assert.equal(d.sources.find((s) => s.path === ROOT).state, OBSERVATION.MALFORMED, JSON.stringify(digest));
    const p = plan(d);
    assert.deepEqual(p.blockers, ['incomplete-observation'], JSON.stringify(digest));
    assert.equal(p.feasible, false);
    assert.deepEqual(p.sources, []);
  }
  // A FOREIGN file without a digest blocks nothing: it is not merged.
  const foreignNoDigest = plan(describeVaultConventions({
    observations: observe({ [ROOT]: section('source-type'), [DOCS]: { state: OBSERVATION.PRESENT, content: FOREIGN_TEXT } }), catalogue, snippets: LIBRARY,
  }));
  assert.deepEqual(foreignNoDigest.blockers, []);
  assert.ok(MERGE_BLOCKERS.includes('missing-digest'));
});

test('F7 — planDigest: one independent sensitivity assertion per ingredient, and the format is versioned', () => {
  const snippets = { ...LIBRARY };
  const base = plan(describeVaultConventions({
    observations: observe({
      [ROOT]: section('heading-hierarchy', 'My own rule.') + languagesSection('fr') + section('family-routing') + membersSection(['A', 'B']),
      [WIKI_META]: FOREIGN_TEXT,
      [DOCS]: section('source-type'),
    }),
    catalogue,
    snippets,
  }));
  // The base holds something in every ingredient, so that each mutation
  // below changes a value that exists.
  assert.equal(base.feasible, true);
  assert.equal(base.observed.length, SOURCE_PRECEDENCE.length);
  assert.deepEqual(base.observed.map((o) => [o.path, o.state, o.kind]), [
    [CANONICAL_CONVENTIONS_PATH, 'absent', null],
    [ROOT, 'present', 'legacy-candidate'],
    [WIKI_META, 'present', 'foreign'],
    [DOCS, 'present', 'legacy-candidate'],
  ]);
  assert.ok(base.observed.every((o) => o.state !== 'present' || HEX64.test(o.digest.value)));
  // Every fixture body differs from the library's (the plan needs the whole
  // library: an enabled id without its text is a blocker).
  assert.ok(base.divergentBodies.length === base.enabledIds.length && base.enabledIds.length === 4 && base.untouched.length === 1 && base.archive.length === 2);
  assert.ok(base.librarySnippets.every((s) => HEX64.test(s.sha256)));
  assert.deepEqual(base.members, { from: ROOT, count: 2, problem: null });
  assert.equal(base.planDigestVersion, PLAN_DIGEST_VERSION);
  assert.equal(PLAN_DIGEST_VERSION, 'v3');

  // The digest can be recomputed from the plan alone — which is how a later
  // phase checks, before it writes, that the plan it holds is the one agreed.
  assert.equal(computePlanDigest(base), base.planDigest);
  assert.equal(computePlanDigest(structuredClone(base)), base.planDigest);

  const ingredients = {
    'catalogueVersion': (p) => { p.catalogueVersion = 'another'; },
    'feasible': (p) => { p.feasible = false; },
    'a merged source dropped': (p) => { p.sources.pop(); },
    'a merged source digest': (p) => { p.sources[0].digest.value = sha('swapped source'); },
    'a source path': (p) => { p.observed[1].path = 'elsewhere.md'; },
    'a source state': (p) => { p.observed[0].state = OBSERVATION.UNKNOWN; },
    'a source kind': (p) => { p.observed[2].kind = 'scaffold'; },
    'a source digest value': (p) => { p.observed[1].digest.value = sha('other bytes'); },
    'a source digest domain': (p) => { p.observed[1].digest.domain = 'bytes'; },
    'a source dropped': (p) => { p.observed.pop(); },
    'enabled ids': (p) => { p.enabledIds.pop(); },
    'enabled ids order': (p) => { p.enabledIds.reverse(); },
    'languages value': (p) => { p.languages.value = ['en']; },
    'languages unresolved': (p) => { p.languages.unresolved = true; },
    'languages contributions': (p) => { p.languages.contributions[0].problem = 'invalid-value'; },
    'members from': (p) => { p.members.from = DOCS; },
    'members count': (p) => { p.members.count = 3; },
    'members problem': (p) => { p.members.problem = 'conflict'; },
    'archive': (p) => { p.archive.pop(); },
    'archive digest': (p) => { p.archive[0].digest.value = sha('swapped'); },
    'untouched': (p) => { p.untouched.pop(); },
    'untouched reason': (p) => { p.untouched[0].reason = 'scaffold'; },
    'blockers': (p) => { p.blockers.push('members-conflict'); },
    'divergent body id': (p) => { p.divergentBodies[0].id = 'source-type'; },
    'divergent body path': (p) => { p.divergentBodies[0].path = DOCS; },
    'divergent body section digest': (p) => { p.divergentBodies[0].sectionSha256 = sha('rewritten'); },
    'divergent bodies dropped': (p) => { p.divergentBodies.pop(); },
    'library snippet digest': (p) => { p.librarySnippets.find((s) => s.sha256 !== null).sha256 = sha('library moved'); },
    'library snippet dropped': (p) => { p.librarySnippets.pop(); },
  };
  const seen = new Map([[base.planDigest, 'the base']]);
  for (const [name, mutate] of Object.entries(ingredients)) {
    const copy = structuredClone(base);
    mutate(copy);
    const digest = computePlanDigest(copy);
    assert.match(digest, HEX64, name);
    assert.notEqual(digest, base.planDigest, `changing only ${name} must change the digest`);
    assert.equal(seen.has(digest), false, `${name} collides with ${seen.get(digest)}`);
    seen.set(digest, name);
  }
  // What is NOT an ingredient, said as such: the human report, and the digest
  // field itself.
  const cosmetic = structuredClone(base);
  cosmetic.report.push('another line');
  cosmetic.planDigest = 'x';
  assert.equal(computePlanDigest(cosmetic), base.planDigest);

  // THE FORMAT, PINNED. The emptiest plan there is, hashed here by hand: the
  // version prefix, then the canonical JSON, keys sorted. A change to what is
  // hashed, to the order, or to the prefix fails this line — and has to come
  // with a new PLAN_DIGEST_VERSION.
  const empty = planConventionsMerge(undefined, { catalogue, catalogueVersion: CATALOGUE_VERSION });
  const emptyPayload = '{"archive":[],"blockers":["incomplete-observation"],"catalogueVersion":"test-catalogue-1",'
    + '"divergentBodies":[],"enabledIds":[],"feasible":false,'
    + '"languages":{"contributions":[],"unresolved":false,"value":null},"librarySnippets":[],'
    + '"members":{"count":null,"from":null,"problem":null},"observed":[],"sources":[],"untouched":[]}';
  assert.equal(empty.planDigest, sha(`v3:${emptyPayload}`));
  assert.notEqual(empty.planDigest, sha(emptyPayload), 'the version is part of what is hashed');
  assert.notEqual(empty.planDigest, sha(`v2:${emptyPayload}`), 'a v2 digest is never a v3 one');

  // Versioned: the digest is not the bare hash of the same payload under the
  // first format — a v1 digest can never be replayed as a later one.
  const v1 = crypto.createHash('sha256').update(JSON.stringify({
    catalogueVersion: base.catalogueVersion,
    enabledIds: base.enabledIds,
    languages: base.languages.value,
    membersFrom: base.members.from,
    sources: base.sources,
  }), 'utf8').digest('hex');
  assert.notEqual(base.planDigest, v1);
});

test('F7b — computePlanDigest validates its input: plain JSON only, every hashed field there with its type', () => {
  const base = plan(describe({ [ROOT]: section('source-type') + languagesSection('fr'), [DOCS]: FOREIGN_TEXT }));
  const digest = computePlanDigest(base);
  assert.equal(digest, base.planDigest);
  // A plan that went through JSON is the same plan; so is one whose keys
  // come in another order.
  assert.equal(computePlanDigest(JSON.parse(JSON.stringify(base))), digest);
  assert.equal(computePlanDigest(Object.fromEntries(Object.entries(base).reverse())), digest);

  // Each of these has no JSON of its own: `JSON.stringify` would rewrite it
  // in silence, and two different plans would share a digest. The review's
  // probes are the Map, the Set and the `undefined` property.
  const refused = {
    'a property that is undefined (review probe)': (p) => { p.extra = undefined; },
    'a Map (review probe)': (p) => { p.archive = new Map([[1, 2]]); },
    'a Set (review probe)': (p) => { p.enabledIds = new Set(['source-type']); },
    'a Map nested in a list': (p) => { p.untouched.push(new Map()); },
    'a function': (p) => { p.report.push(() => 'x'); },
    'NaN': (p) => { p.members.count = Number.NaN; },
    'Infinity': (p) => { p.members.count = Number.POSITIVE_INFINITY; },
    'a Date': (p) => { p.catalogueVersion = new Date(0); },
    'a class instance': (p) => { p.languages = new (class Languages { value = null; unresolved = false; contributions = []; })(); },
    'a bigint': (p) => { p.members.count = 2n; },
    'a symbol': (p) => { p.catalogueVersion = Symbol('v'); },
    'a symbol key': (p) => { p[Symbol('k')] = 1; },
    'a hole in a list': (p) => { p.blockers = [, 'x']; }, // eslint-disable-line no-sparse-arrays
    'an undefined in a list': (p) => { p.enabledIds = ['source-type', undefined]; },
    'a hashed list that is missing': (p) => { delete p.archive; },
    'a hashed list that is a string': (p) => { p.blockers = 'none'; },
    'a hashed list that is null': (p) => { p.untouched = null; },
    'languages that is a list': (p) => { p.languages = []; },
    'members that is missing': (p) => { delete p.members; },
    'contributions that is missing': (p) => { delete p.languages.contributions; },
  };
  for (const [name, corrupt] of Object.entries(refused)) {
    // A shallow-per-level copy: structuredClone would refuse a function itself.
    const copy = JSON.parse(JSON.stringify(base));
    corrupt(copy);
    assert.throws(() => computePlanDigest(copy), TypeError, name);
  }
  for (const notAPlan of [undefined, null, 'plan', 7, [], () => ({})]) {
    assert.throws(() => computePlanDigest(notAPlan), TypeError, String(notAPlan));
  }
  // The review's collision, stated: two different Maps no longer hash alike —
  // neither hashes at all.
  for (const m of [new Map([[1, 2]]), new Map([[3, 4]])]) assert.throws(() => computePlanDigest({ ...base, archive: m }), TypeError);
  // The error names a kind, never a value of the plan.
  try {
    computePlanDigest({ ...base, catalogueVersion: new Date(0), secret: 'Zephyrine' });
    assert.fail('expected a TypeError');
  } catch (err) {
    assert.ok(err instanceof TypeError);
    assert.equal(err.message.includes('Zephyrine'), false);
  }
  // Positive control: what `planConventionsMerge` returns is always accepted,
  // also for the emptiest and for a blocked plan.
  for (const p of [planConventionsMerge(undefined, { catalogue }), plan(describe({ [CANONICAL_CONVENTIONS_PATH]: FOREIGN_TEXT }))]) {
    assert.equal(computePlanDigest(p), p.planDigest);
  }
});

test('rule 14 — the four path lists are separate, every required host entry is there by name, and the lists are deeply frozen', () => {
  assert.deepEqual([...LEGACY_CONVENTIONS_PATHS], [...CLAUDE_MD_CANDIDATES]);
  assert.equal(CANONICAL_CONVENTIONS_PATH, 'wiki-meta/conventions.md');
  assert.equal(LEGACY_CONVENTIONS_PATHS.includes(CANONICAL_CONVENTIONS_PATH), false);
  assert.deepEqual([...SOURCE_PRECEDENCE], [CANONICAL_CONVENTIONS_PATH, ...CLAUDE_MD_CANDIDATES]);
  for (const [name, list] of Object.entries({
    LEGACY_CONVENTIONS_PATHS, SOURCE_PRECEDENCE, BACKUP_DIRECTORIES, HOST_INSTRUCTION_PATHS, OBSERVATION, RETIRED_ID_MAP, MERGE_BLOCKERS, HEADER_PROBLEMS, DOUBT_CODES,
  })) {
    assert.ok(isDeeplyFrozen(list), `${name} is frozen all the way down`);
  }
  for (const h of HOST_INSTRUCTION_PATHS) {
    assert.ok(Object.isFrozen(h) && Object.isFrozen(h.hosts), h.path);
    assert.throws(() => { h.hosts.push('x'); }, TypeError, h.path);
    assert.throws(() => { 'use strict'; h.path = 'x'; }, TypeError, h.path);
  }
  assert.throws(() => { HOST_INSTRUCTION_PATHS.push({}); }, TypeError);

  // The whole inventory, by name: an entry removed or renamed is a host file
  // the description stops listing, in silence.
  const REQUIRED_FILES = [
    'CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md', 'AGENTS.override.md', 'AGENTS.local.md',
    'AGENT.md', 'GEMINI.md', '.cursorrules', '.windsurfrules', '.clinerules', '.roorules', '.rules',
    '.github/copilot-instructions.md', '.devin/global_rules.md', '.windsurf/global_rules.md',
  ];
  const REQUIRED_DIRECTORIES = [
    '.claude/rules', '.cursor/rules', '.windsurf/rules', '.devin/rules', '.clinerules', '.cline/rules',
    '.roo/rules', '.continue/rules', '.github/instructions',
  ];
  const files = HOST_INSTRUCTION_PATHS.filter((h) => h.kind === 'file').map((h) => h.path);
  const directories = HOST_INSTRUCTION_PATHS.filter((h) => h.kind === 'directory').map((h) => h.path);
  assert.equal(files.length + directories.length, HOST_INSTRUCTION_PATHS.length);
  for (const p of REQUIRED_FILES) assert.ok(files.includes(p), `the host file ${p} is listed`);
  for (const p of REQUIRED_DIRECTORIES) assert.ok(directories.includes(p), `the host directory ${p} is listed`);
  assert.deepEqual([...files].sort(), [...REQUIRED_FILES].sort(), 'no file entry beyond the required ones, none twice');
  assert.deepEqual([...directories].sort(), [...REQUIRED_DIRECTORIES].sort(), 'no directory entry beyond the required ones, none twice');
  // `.clinerules` is legitimately both.
  assert.ok(files.includes('.clinerules') && directories.includes('.clinerules'));
  // The canonical conventions file is not something a host loads by itself.
  assert.equal(files.includes(CANONICAL_CONVENTIONS_PATH), false);
  for (const h of HOST_INSTRUCTION_PATHS) assert.ok(Array.isArray(h.hosts) && h.hosts.length > 0, h.path);
  assert.deepEqual(Object.values(OBSERVATION).sort(), ['absent', 'inaccessible', 'malformed', 'present', 'unknown']);
  // And each one reaches a description.
  const listed = describe({}).hostInstructionFiles.map((h) => `${h.kind}:${h.path}`);
  for (const p of REQUIRED_FILES) assert.ok(listed.includes(`file:${p}`), p);
  for (const p of REQUIRED_DIRECTORIES) assert.ok(listed.includes(`directory:${p}`), p);
});

test('corpus — every shipped snippet is recognised in one file, certain, and equal to the library', () => {
  const read = (dir, id) => fs.readFileSync(path.join(dir, `${id}.md`), 'utf8');
  const offered = catalogue.filter((e) => !e.retired);
  const retired = catalogue.filter((e) => e.retired);
  const snippets = Object.fromEntries(offered.map((e) => [e.id, read(SNIPPETS_DIR, e.id)]));
  const document = [
    ...offered.map((e) => snippets[e.id]),
    ...retired.map((e) => read(RETIRED_DIR, e.id)),
  ].join('\n');

  for (const [name, text] of Object.entries({ headerless: document, managed: renderConventionsHeader() + document })) {
    const c = classify(text, { snippets });
    assert.equal(c.kind, name === 'managed' ? 'managed' : 'legacy-candidate', name);
    assert.deepEqual(c.occurrences.map((o) => o.id), catalogue.map((e) => e.id), `${name}: one occurrence per catalogue entry, in document order`);
    assert.deepEqual(c.occurrences.filter((o) => o.uncertain).map((o) => o.id), [], `${name}: no shipped snippet is uncertain`);
    assert.deepEqual(c.occurrences.filter((o) => !o.retired && o.bodyMatchesLibrary !== true).map((o) => o.id), [], name);
    assert.deepEqual(c.enabledIds, offered.map((e) => e.id), name);
    assert.deepEqual(c.retiredUnmapped, [], `${name}: every retired convention of the library has a successor on record`);
    // The snippet carries the placeholder, not a value: said, not read as a language.
    assert.deepEqual(c.languages.map((l) => [l.source, l.value, l.problem]), [
      ['languages', null, 'unfilled-placeholder'],
      ['bilingual', ['fr', 'en'], null],
    ], name);
    assert.deepEqual(c.typedConfig.members.doubts, [], `${name}: the library casts no doubt on Members`);
  }
  // The library as a vault would hold it plans without a blocker.
  const merged = plan(describeVaultConventions({ observations: observe({ [ROOT]: document }), catalogue, snippets }));
  assert.deepEqual(merged.blockers, []);
});

test('R2 — over-blocking control: every ACTIVE snippet shipped in skills/conventions/snippets, under the managed header, is certain and blocks nothing', () => {
  // Read from the directory, not from the catalogue: a snippet file the
  // loader would skip is still measured here.
  const files = fs.readdirSync(SNIPPETS_DIR).filter((f) => f.endsWith('.md')).sort();
  const offered = catalogue.filter((e) => !e.retired);
  assert.ok(files.length > 0, 'the snippets directory holds snippets');
  assert.deepEqual(files.map((f) => f.replace(/\.md$/, '')).sort(), offered.map((e) => e.id).sort(), 'one file per offered convention, and no other');
  const snippets = Object.fromEntries(files.map((f) => [f.replace(/\.md$/, ''), fs.readFileSync(path.join(SNIPPETS_DIR, f), 'utf8')]));
  const total = files.length;

  const verbatim = renderConventionsHeader() + offered.map((e) => snippets[e.id]).join('\n');
  const filled = verbatim.replace('<languages>', 'fr');
  assert.notEqual(filled, verbatim, 'the languages snippet holds the placeholder this test fills');

  for (const [name, text, languages] of [
    ['verbatim', verbatim, [[null, 'unfilled-placeholder']]],
    ['languages filled with fr', filled, [[['fr'], null]]],
  ]) {
    const c = classify(text, { snippets });
    assert.equal(c.kind, 'managed', name);
    const certain = c.occurrences.filter((o) => !o.uncertain).map((o) => o.id);
    assert.equal(certain.length, total, `${name}: ${certain.length}/${total} snippets certain`);
    assert.deepEqual(certain, offered.map((e) => e.id), name);
    assert.equal(c.occurrences.length, total, `${name}: no occurrence beyond the ${total} snippets (an example quoted in a fence is not one)`);
    assert.deepEqual(c.occurrences.flatMap((o) => o.doubts), [], `${name}: zero doubts`);
    assert.deepEqual(c.typedConfig.members.doubts, [], name);
    assert.deepEqual(c.enabledIds, offered.map((e) => e.id), name);
    assert.deepEqual(c.languages.map((l) => [l.value, l.problem]), languages, name);
    assert.deepEqual(c.occurrences.filter((o) => o.bodyMatchesLibrary !== true).map((o) => o.id), [], name);
    // No line of the library is in doubt at all — not only the headings.
    const statuses = scanStructuralVisibility(text).map((l) => l.status);
    assert.equal(statuses.filter((s) => s === 'ambiguous').length, 0, `${name}: no ambiguous line`);
    assert.ok(statuses.includes('hidden'), `${name}: the fenced examples are seen as hidden (the count above is not trivially zero)`);

    const merged = plan(describeVaultConventions({ observations: observe({ [CANONICAL_CONVENTIONS_PATH]: text }), catalogue, snippets }));
    assert.deepEqual(merged.blockers, [], name);
    assert.equal(merged.feasible, true, name);
    assert.equal(merged.librarySnippets.filter((s) => s.sha256 !== null).length, total, name);
    assert.deepEqual(c.profile, { inProfile: true, feature: null, line: null }, name);
  }

  // EVERY SHIPPED TEXT IS IN PROFILE, ONE BY ONE — so that a refusal names
  // its file. Active snippets, retired ones, and the CLAUDE.md templates a
  // setup copies into a vault. A text out of profile here is a fleet refused.
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const retiredFiles = fs.readdirSync(RETIRED_DIR).filter((f) => f.endsWith('.md')).sort();
  const templates = ['templates/reference-vault-skeleton/CLAUDE.md', 'templates/wiki/CLAUDE.md'];
  const shipped = [
    ...files.map((f) => [`snippet ${f}`, path.join(SNIPPETS_DIR, f)]),
    ...retiredFiles.map((f) => [`retired ${f}`, path.join(RETIRED_DIR, f)]),
    ...templates.map((t) => [`template ${t}`, path.join(repo, t)]),
  ];
  assert.equal(retiredFiles.length, catalogue.filter((e) => e.retired).length);
  const refused = shipped.map(([name, file]) => [name, classify(fs.readFileSync(file, 'utf8'), { snippets }).profile])
    .filter(([, profile]) => !profile.inProfile).map(([name, profile]) => `${name}: ${profile.feature} at line ${profile.line}`);
  assert.deepEqual(refused, [], `${shipped.length - refused.length}/${shipped.length} shipped texts in profile`);
  for (const [name, file] of shipped.slice(0, files.length + retiredFiles.length)) {
    const c = classify(fs.readFileSync(file, 'utf8'), { snippets });
    assert.deepEqual(c.occurrences.map((o) => [o.uncertain, o.doubts]), [[false, []]], `${name}: one occurrence, certain`);
  }
  // The control can fail: one refused line in one snippet is seen, and named.
  const spoiled = classify(`${snippets['source-type']}\n<br>\n`, { snippets });
  assert.deepEqual([spoiled.profile.inProfile, spoiled.profile.feature, spoiled.occurrences.map((o) => o.uncertain)], [false, 'html', [true]]);
});

test('privacy — backups are COUNTED per known directory, never listed, never read as a source, and no source carries its content', () => {
  const files = { [ROOT]: section('source-type'), [DOCS]: FOREIGN_TEXT };
  assert.deepEqual([...BACKUP_DIRECTORIES], ['wiki-meta', '.', 'Documentation']);
  assert.deepEqual(describe(files).backups, { 'wiki-meta': 0, '.': 0, Documentation: 0 });
  const d = describe(files, { backups: [
    { path: 'CLAUDE.md.bak-2026-09-11', digest: { algorithm: 'sha256', domain: 'bytes', value: sha('old') } },
    { path: './CLAUDE.md.bak-2026-09-12' },
    { path: 'Documentation/CLAUDE.md.bak-2026-09-11' },
    { path: 'documentation\\CLAUDE.md.bak-2026-09-12' },
    { path: 'Documentation/notes.md' },
    // The review's two inputs: a backup under a folder somebody named, and a
    // file whose own name is somebody's. Neither is counted; neither is echoed.
    { path: 'Jane/CLAUDE.md.bak-2026-09-11' },
    { path: 'Jane.md.bak-2026-09-11' },
    { path: 42 },
    null,
  ] });
  for (const s of d.sources) assert.equal('content' in s, false);
  // The first entry carries a digest with no content to verify it against:
  // since the fifth adoption review that item is MALFORMED, and not counted.
  assert.deepEqual(d.backups, { 'wiki-meta': 0, '.': 1, Documentation: 2 });
  assert.equal(JSON.stringify(d).includes('Jane'), false);
  assert.equal(JSON.stringify(d).includes('.bak'), false, 'no backup name reaches the description');
  assert.equal(JSON.stringify(d).includes(sha('old')), false);
  assert.equal(JSON.stringify(plan(d)).includes('.bak'), false);
  // The marker sweep of every vault-controlled position lives beside the
  // adapters, in conventions-observe.test.mjs, where a REST error can be
  // planted too.
});

// ---------------------------------------------------------------------------
// Round 4 — the fourth review's findings, each from its own input
// ---------------------------------------------------------------------------

const R4_LANG = () => `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
const R4_VALUE = '**Languages of this vault: en**';
const outOf = (feature, line) => ({ inProfile: false, feature, line });
const IN_PROFILE = Object.freeze({ inProfile: true, feature: null, line: null });
/** What a classification lets through: ownership, ids, languages, members. */
const yields = (c) => [c.kind, c.enabledIds, c.languages.map((l) => l.value), c.typedConfig.members.count];

test('R4-1 — the BOM is removed once, at the edge: any U+FEFF handed to the classifier is out of profile (bom-residual)', () => {
  const review = `~~~\nexample\n~~~\n${R4_LANG()}## Members\n- Jane\n`;
  // Positive control: without a BOM the review document IS read.
  assert.deepEqual(yields(classify(review)), ['legacy-candidate', ['languages'], [['en']], 1]);
  for (const [name, text, line] of [
    ['one BOM', BOM + review, 1],
    ['two BOMs (what an adapter leaves of three)', BOM + BOM + review, 1],
    ['a BOM in the middle of a line', `${R4_LANG()}x${BOM}y\n`, 3],
    ['a BOM before our header', BOM + renderConventionsHeader() + R4_LANG(), 1],
    ['a BOM before our header, twice', BOM + BOM + renderConventionsHeader() + R4_LANG(), 1],
    ['a fence behind a BOM', `${BOM}\`\`\`\n${R4_LANG()}\`\`\`\n`, 1],
  ]) {
    const c = classify(text, { snippets: LIBRARY });
    assert.deepEqual(c.profile, outOf('bom-residual', line), name);
    assert.ok(!['managed', 'legacy-candidate'].includes(c.kind), `${name}: ${c.kind}`);
    assert.deepEqual([c.enabledIds, c.languages, c.typedConfig.members.count], [[], [], null], name);
    const p = plan(describe({ [ROOT]: text }));
    assert.deepEqual([p.feasible, p.enabledIds, p.languages.value, p.members.from], [false, [], null, null], name);
  }
  // Offsets are those of the text handed in: the BOM is a character of line 1.
  assert.deepEqual(scanStructuralVisibility(`${BOM}a\nb`).map((l) => [l.line, l.start, l.end, l.status]),
    [[1, 0, 3, 'ambiguous'], [2, 3, 4, 'ambiguous']]);
  assert.ok(PROFILE_FEATURES.includes('bom-residual'));
});

test('R4-2 — a typed declaration stands alone: a languages value line and a Members list are read only as a block of their own', () => {
  const H = `## ${headingOf('languages')}`;
  const V = R4_VALUE;
  const refused = {
    'an HTML comment opened on the line before (review input 1)': [`${H}\nExample <!--\n${V}\nend -->\n`, outOf('html-comment', 2)],
    'inline code left open on the line before (review input 2)': [`${H}\nExample \`\n${V}\nend\`\n`, outOf('inline-code-unclosed', 2)],
    // Since round 6 the `<span` on line 2 is refused first, as mid-line HTML.
    'an attribute left open on the line before (review input 3)': [`${H}\nExample <span title="\n${V}\nend">\n`, outOf('html', 2)],
    'an attribute left open, unknown name (round 6: a tag cut at the line end)': [`${H}\nExample <x title\n${V}\nend">\n`, outOf('html', 2)],
    'a paragraph line glued above the value': [`${H}\nExample text\n${V}\nend\n`, outOf('declaration-not-standalone', 3)],
    'a link title left open on the line before (review input 4)': [`${H}\n[x]: /example "\n${V}\nend"\n`, outOf('declaration-not-standalone', 3)],
    'prose glued after the value': [`${H}\n\n${V}\nmore words\n`, outOf('declaration-not-standalone', 3)],
    'prose glued before the value': [`${H}\n\nwords\n${V}\n\n`, outOf('declaration-not-standalone', 4)],
    'a value line glued to prose outside any languages section': [`# Notes\nwords\n${V}\n`, outOf('declaration-not-standalone', 3)],
    'a comment closed alone on a line': [`${H}\n\n${V}\n\n-->\n`, outOf('html-comment', 5)],
    'a one-line inline comment': [`${H}\n\n${V}\n\nsee <!-- x --> here\n`, outOf('html-comment', 5)],
    'three backtick runs on one line': [`${H}\n\n${V}\n\n\`a\` \`b\n`, outOf('inline-code-unclosed', 5)],
  };
  for (const [name, [text, profile]] of Object.entries(refused)) {
    const c = classify(text, { snippets: LIBRARY });
    assert.deepEqual(c.profile, profile, name);
    assert.deepEqual([c.kind, c.enabledIds, c.languages], ['foreign', [], []], name);
  }
  // Positive controls: a value right under its heading, after a blank line,
  // followed by a blank line, the next heading or the end of the file — and
  // inline code that closes on its line.
  for (const [name, text] of Object.entries({
    'under the heading, then the end of the file': `${H}\n${V}`,
    'under the heading, then a blank line': `${H}\n${V}\n\nText with \`code\` and \`\`more\`\`.\n`,
    'after a blank line, then the next heading': `${H}\n\n${V}\n## Other\n`,
    'CRLF': `${H}\r\n\r\n${V}\r\n\r\n`,
  })) {
    const c = classify(text);
    assert.deepEqual([c.profile, c.languages.map((l) => l.value)], [IN_PROFILE, [['en']]], name);
  }

  // MEMBERS: one contiguous block of top-level items, after the heading or a
  // blank line, ended by a blank line or the end of the section. Anything
  // else that looks like an item makes the section uncertain — and blocks.
  const head = renderConventionsHeader() + section('family-routing');
  const membersOf = (body) => classify(`${head}## Members\n${body}`).typedConfig.members;
  const uncertain = {
    'prose between the heading and the list': 'intro\n- Jane\n',
    'two blocks': '\n- Ada\n\n- Bob\n',
    'a block with a line glued to it': '\n- Ada\nJane\n',
    'an item behind one space': '\n - Ada\n',
    'an item with a plus': '\n+ Ada\n',
    'an ordered item': '\n1. Ada\n',
    // Round 6: the review's `<span title="` line is now mid-line HTML (see
    // R6-1); a paragraph line glued above keeps the case this table is about.
    'an item glued under a paragraph line (review input 3, as Members)': 'Example text\n- Jane\nend\n',
  };
  for (const [name, body] of Object.entries(uncertain)) {
    const text = `${head}## Members\n${body}`;
    const c = classify(text);
    assert.deepEqual(c.profile, IN_PROFILE, name);
    const m = c.typedConfig.members;
    assert.deepEqual([m.present, m.count, m.problem], [false, null, 'uncertain'], name);
    assert.ok(m.doubts.length > 0 && m.doubts.every((d) => DOUBT_CODES.includes(d.code) && d.code !== 'out-of-profile'), name);
    const p = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: text }));
    assert.deepEqual([p.feasible, p.members.from, p.members.count], [false, null, null], name);
    assert.ok(p.blockers.includes('members-uncertain'), name);
    // The document IS read: its doubt is of the Members list, not of its profile.
    assert.equal(p.blockers.includes('uncertain-occurrence'), false, name);
  }
  const counted = (body) => { const m = membersOf(body); return [m.present, m.count, m.problem]; };
  assert.deepEqual(counted('- Ada\n- Bob\n'), [true, 2, null], 'right under the heading');
  // Indented continuations pass this reader's layout rule — and the Members
  // grammar refuses them (round 5): uncertain.
  assert.deepEqual(counted('\n- Ada\n- Bob\n    - nested\n  continued\n\n'), [false, null, 'uncertain'], 'with indented continuations');
  assert.deepEqual(counted('\n- Ada\n\n## Next\n'), [true, 1, null], 'ended by the next section');
  assert.deepEqual(plan(describe({ [CANONICAL_CONVENTIONS_PATH]: `${head}## Members\n\n- Ada\n` })).blockers, []);
});

test('R4-4 — a setext underline under a paragraph line is out of profile', () => {
  const H = `## ${headingOf('languages')}`;
  const membersReview = `${renderConventionsHeader()}${section('family-routing')}## Members\nPersonal notes\n    continued title\n---\n- Jane\n`;
  for (const [name, text, line] of [
    ['the review input (languages)', `${H}\nPersonal notes\n    continued title\n---\n${R4_VALUE}\n`, 4],
    ['the review input (Members)', membersReview, membersReview.split('\n').lastIndexOf('---') + 1],
    ['an = underline', `Title\n===\n\n${H}\n\n${R4_VALUE}\n`, 2],
    ['a single dash', `${H}\n\nwords\n-\n`, 4],
    ['behind three spaces, with trailing blanks', `words\n   ---  \n${H}\n`, 2],
    ['right under an ATX heading (the rule is literal)', `${H}\n---\n`, 2],
  ]) {
    const c = classify(text);
    assert.deepEqual(c.profile, outOf('setext', line), name);
    assert.deepEqual([c.enabledIds, c.languages, c.typedConfig.members.count], [[], [], null], name);
  }
  // Positive controls: a thematic break after a blank line, and our header's
  // own delimiters, are fine.
  assert.deepEqual(classify(`${H}\n\n${R4_VALUE}\n\n---\n\nmore\n`).profile, IN_PROFILE);
  assert.deepEqual(classify(renderConventionsHeader() + R4_LANG()).profile, IN_PROFILE);
  assert.deepEqual(classify(`---\ntitle: x\n---\n${R4_LANG()}`).profile, IN_PROFILE);
  assert.ok(PROFILE_FEATURES.includes('setext'));
});

test('R4-5 — a thematic break is not a member, and an item needs a letter or a digit', () => {
  const head = renderConventionsHeader() + section('family-routing');
  for (const [name, body] of Object.entries({
    'the review input': '- - -\n* * *\n',
    'three stars': '\n***\n',
    'underscores after an item': '\n- Ada\n___\n',
    'a spaced dash rule after an item': '\n- Ada\n- - -\n',
    'an item of punctuation only': '\n- !!\n',
  })) {
    const text = `${head}## Members\n${body}`;
    const m = classify(text).typedConfig.members;
    assert.deepEqual([m.present, m.count, m.problem], [false, null, 'uncertain'], name);
    assert.ok(plan(describe({ [CANONICAL_CONVENTIONS_PATH]: text })).blockers.includes('members-uncertain'), name);
  }
  // Positive control: letters in any script are content.
  const m = classify(`${head}## Members\n\n- Zoé\n- Мария\n`).typedConfig.members;
  assert.deepEqual([m.present, m.count, m.problem], [true, 2, null]);
});

test('R4-6 — a canonical parent that is not a directory blocks the plan (canonical-parent-unusable)', () => {
  const unusable = describe({
    [CANONICAL_CONVENTIONS_PATH]: { state: OBSERVATION.INACCESSIBLE, error: { code: 'parent-not-directory' } },
    [ROOT]: section('source-type'),
  });
  assert.equal(unusable.sources[0].errorCode, 'parent-not-directory');
  assert.deepEqual(plan(unusable).blockers, ['incomplete-observation', 'canonical-parent-unusable']);
  assert.ok(MERGE_BLOCKERS.includes('canonical-parent-unusable'));
  // Another code is not that blocker; a code off the closed list is not carried.
  assert.deepEqual(plan(describe({ [CANONICAL_CONVENTIONS_PATH]: { state: OBSERVATION.INACCESSIBLE, error: { code: 'io-error' } } })).blockers, ['incomplete-observation']);
  assert.equal(describe({ [CANONICAL_CONVENTIONS_PATH]: { state: OBSERVATION.INACCESSIBLE, error: { code: 'Jane Doe' } } }).sources[0].errorCode, null);
  // The same code on a LEGACY path is an inaccessible source, not that blocker.
  assert.deepEqual(plan(describe({ [DOCS]: { state: OBSERVATION.INACCESSIBLE, error: { code: 'parent-not-directory' } } })).blockers, ['incomplete-observation']);
  // A source that was read carries no error code.
  assert.equal(describe({ [ROOT]: section('source-type') }).sources[1].errorCode, null);
});

test('R4-7 — a CR is a line ending only before an LF: a lone CR at the end of the text is out of profile', () => {
  assert.deepEqual(classify(`${R4_LANG()}x\r`).profile, outOf('line-terminator', 3));
  assert.deepEqual(classify(`${R4_LANG()}\r`).profile, outOf('line-terminator', 3));
  assert.deepEqual(yields(classify(`${R4_LANG()}x\r`)), ['foreign', [], [], null]);
  // Positive control: the same CR before an LF is half of a line ending.
  assert.deepEqual(yields(classify(`${R4_LANG()}\nx\r\n`)), ['legacy-candidate', ['languages'], [['en']], null]);
  assert.deepEqual(scanStructuralVisibility('a\r\nb').map((l) => [l.start, l.end]), [[0, 3], [3, 4]]);
});

// ---------------------------------------------------------------------------
// Round 5 — the fifth review's findings, each from its own input
// ---------------------------------------------------------------------------

test('R5-1 — a footnote anywhere is out of profile: its definition hides the rules after it', () => {
  const review = `[^x]: example\n${R4_LANG()}## Members\n- Jane\n`;
  const c = classify(review, { snippets: LIBRARY });
  assert.deepEqual(c.profile, outOf('footnote', 1));
  assert.deepEqual(yields(c), ['foreign', [], [], null]);
  const p = plan(describe({ [ROOT]: review }));
  assert.deepEqual([p.feasible, p.enabledIds, p.archive], [false, [], []]);
  for (const [text, line] of [[`${R4_LANG()}\nA note.[^1]\n`, 4], [`${R4_LANG()}\n  [^a]: indented\n`, 4]]) {
    assert.deepEqual(classify(text).profile, outOf('footnote', line), text);
  }
  // Positive control: a plain link is no footnote.
  assert.deepEqual(classify(`${R4_LANG()}\nSee [the page](x.md) and [x] here.\n`).profile, IN_PROFILE);
  assert.ok(PROFILE_FEATURES.includes('footnote'));
});

test('R5-7 — the legacy scaffold frontmatter (type: wiki-claude) is the ONE block a legacy candidate may carry', () => {
  const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
  const skeleton = read('templates/reference-vault-skeleton/CLAUDE.md');
  const kiviri = read('tests/fixtures/kiviri-os-documentation/CLAUDE.md');
  const scaffolds = ['templates/wiki/CLAUDE.md', 'templates/reference-vault-skeleton/CLAUDE.md'].map((name) => ({ name, text: read(name) }));
  const kindOf = (text) => {
    const c = classify(text, { snippets: LIBRARY, scaffolds });
    const p = plan(describe({ [ROOT]: text }, { scaffolds }));
    return [c.kind, c.profile.inProfile, c.header.present, p.blockers];
  };
  // The fleet's shape: the template's block, untouched, and the template's
  // block with library sections under it (the kiviri fixture).
  assert.deepEqual(kindOf(skeleton), ['scaffold', true, false, []], 'the shipped skeleton');
  assert.deepEqual(kindOf(kiviri), ['legacy-candidate', true, false, []], 'the kiviri fixture');
  assert.ok(classify(kiviri, { snippets: LIBRARY }).enabledIds.length > 0, 'the fixture enables its rules');
  // The template's block above our rules: a candidate, the block hidden.
  const block = '---\ntype: wiki-claude\nmode: personal\ncreated: 2026-05-17\nupdated: 2026-05-17\n---\n';
  assert.deepEqual(yields(classify(`${block}${R4_LANG()}`)), ['legacy-candidate', ['languages'], [['en']], null]);
  assert.deepEqual(yields(classify(`${block.replace('mode: personal', 'languages: fr')}${R4_LANG()}`)), ['legacy-candidate', ['languages'], [['en']], null], 'a key in the block is no declaration');

  // NOT ADMITTED — any other block keeps the rule: never a candidate.
  for (const [name, fm] of Object.entries({
    'a list': '---\ntype: wiki-claude\ntags:\n  - a\n---\n',
    'a comment': '---\ntype: wiki-claude\n# note\n---\n',
    'a nested key': '---\ntype: wiki-claude\nmeta:\n  owner: x\n---\n',
    'a duplicate key': '---\ntype: wiki-claude\nmode: a\nmode: b\n---\n',
    'type written twice': '---\ntype: wiki-claude\ntype: wiki-claude\n---\n',
    'a quoted type': '---\ntype: "wiki-claude"\n---\n',
    'another type': '---\ntype: wiki-claudes\n---\n',
    'no type': '---\nmode: personal\n---\n',
    'an inline comment': '---\ntype: wiki-claude # x\n---\n',
  })) {
    const c = classify(`${fm}${R4_LANG()}`);
    assert.notEqual(c.kind, 'legacy-candidate', name);
    assert.ok(['invalid-header', 'foreign'].includes(c.kind), name);
    const p = plan(describe({ [ROOT]: `${fm}${R4_LANG()}` }));
    assert.deepEqual([p.feasible, p.enabledIds], [false, []], name);
  }
  // Release review: the template's block with a quoted value is refused by
  // its own code, on the line of the value — not `type-not-exact` and
  // `schema-missing`, as if it tried to be our header.
  for (const [fm, line] of [
    ['---\ntype: wiki-claude\nmode: "personal"\ncreated: 2026-05-17\n---\n', 3],
    ['---\ntype: "wiki-claude"\nmode: personal\n---\n', 2],
  ]) {
    const c = classify(`${fm}${R4_LANG()}`);
    assert.equal(c.kind, 'invalid-header', fm);
    assert.deepEqual(c.header.problems, [{ code: 'legacy-scalar-quoted', line }], fm);
    const p = plan(describe({ [ROOT]: `${fm}${R4_LANG()}` }));
    assert.deepEqual([p.feasible, p.enabledIds], [false, []], fm);
  }
  // Positive control: the same block unquoted is the template's, and reads.
  assert.equal(classify(`---\ntype: wiki-claude\nmode: personal\ncreated: 2026-05-17\n---\n${R4_LANG()}`).kind, 'legacy-candidate');
  // Another quoted block that is not the template's keeps the header codes.
  assert.ok(classify(`---\ntype: "other"\n---\n${R4_LANG()}`).header.problems.every((p) => p.code !== 'legacy-scalar-quoted'));
  // A managed-looking block that is the template's type is still not ours.
  for (const fm of ['---\ntype: wiki-claude\nschema: 1\n---\n', `${renderConventionsHeader().replace(`type: ${CONVENTIONS_FILE_TYPE}`, 'type: wiki-claude')}`]) {
    const c = classify(`${fm}${R4_LANG()}`);
    assert.deepEqual([c.kind, c.header.present], ['legacy-candidate', false], fm);
  }
  // Positive control: our own header is still managed, and an unclosed
  // template block is still refused.
  assert.equal(classify(`${renderConventionsHeader()}${R4_LANG()}`).kind, 'managed');
  assert.notEqual(classify(`---\ntype: wiki-claude\n${R4_LANG()}`).kind, 'legacy-candidate');
});

test('R6-1 — mid-line HTML is out of profile; a placeholder in angle brackets is text', () => {
  const rules = `${R4_LANG()}## Members\n- Jane\n`;
  // The review input: a container opened mid-line around the rules.
  const review = `prefix <div hidden>\n${rules}\nend </div>\n`;
  assert.deepEqual(classify(review, { snippets: LIBRARY }).profile, outOf('html', 1));
  assert.deepEqual(yields(classify(review)), ['foreign', [], [], null]);
  for (const [name, line] of Object.entries({
    'an unknown element, hidden': 'a <x hidden> b',
    'inert, upper case': 'a <x INERT> b',
    'hidden, self-closing': 'a <x hidden/> b',
    'an attribute': 'a <x style="display:none"> b',
    'a closing tag': 'a </x> b',
    'a custom element': 'a <my-el> b',
    'a known element': 'a <SPAN> b',
    'a known element, no attribute': 'a <details> b',
    'a declaration': 'a <!DOCTYPE html> b',
    'a processing instruction': 'a <?php ?> b',
    'a tag beside inline code': 'a `x` <b>bold</b>',
  })) {
    assert.deepEqual(classify(`${rules}\n${line}\n`).profile, outOf('html', 6), name);
  }
  // In profile: placeholders, a comparison, a tag INSIDE inline code.
  for (const [name, line] of Object.entries({
    'the auto-enrichment placeholder': '("track this in <vault>", "file it")',
    'the languages placeholder': 'Write <languages> here.',
    'the tribu-routing heading placeholder': 'route saves to wiki/People/<member>/',
    'a placeholder of two words': '*"c\'est <autre membre> qui parle"*',
    'a comparison': 'if a < b and c <= d',
    'a tag inside inline code': 'use `<div hidden>` with care, or ``<span a="1">``',
    'an arrow': 'a <- b',
  })) {
    assert.deepEqual(classify(`${rules}\n${line}\n`).profile, IN_PROFILE, name);
  }
  // A tag that runs on into the next line: refused on its first line.
  for (const [name, text] of Object.entries({
    'hidden on the next line': `${rules}\na <x\nhidden> b\n`,
    'an attribute spanning lines': `${rules}\na <x title="\nmore"> b\n`,
    'a tag cut at the end of the line': `${rules}\na <b\n`,
  })) {
    assert.deepEqual(classify(text).profile, outOf('html', 6), name);
  }
  for (const line of ['a < b', 'x <- y', 'a <3 b', 'use `<x` here']) {
    assert.deepEqual(classify(`${rules}\n${line}\n`).profile, IN_PROFILE, line);
  }
  // The four shipped lines, as they are in the library.
  const shipped = { 'snippets/auto-enrichment.md': 20, 'snippets/languages.md': 3, 'retired/tribu-routing.md': 1, 'retired/tribu-routing.md#34': 34 };
  for (const [where, n] of Object.entries(shipped)) {
    const file = path.join(REPO, 'skills/conventions', where.split('#')[0]);
    const line = fs.readFileSync(file, 'utf8').split('\n')[n - 1];
    assert.ok(line.includes('<'), `${where}:${n} still holds its placeholder`);
    assert.deepEqual(classify(`${rules}\n${line}\n`).profile.inProfile, true, `${where}:${n}`);
  }
});

test('R6-2 — mid-line HTML by ALLOWLIST: only the shipped placeholders; escaped backticks open no code span', () => {
  const rules = `${R4_LANG()}## Members\n- Jane\n`;
  // The review's inputs: elements the old list missed, which swallow the
  // heading after them in a browser.
  for (const tag of ['<noframes>', '<noembed>', '<xmp>', '<plaintext>', '<x>', '<Vault>', '<vault >', '<vault/>', '</vault>', '<vault x>']) {
    const text = `prefix ${tag}\n${rules}`;
    assert.deepEqual(classify(text).profile, outOf('html', 1), tag);
    assert.deepEqual(yields(classify(text)), ['foreign', [], [], null], tag);
  }
  // An escaped backtick opens no span: the review's `\`<template>``.
  const escaped = `prefix ${'\\'}\`<template>\`\n${rules}`;
  assert.deepEqual(classify(escaped).profile, outOf('inline-code-unclosed', 1));
  assert.deepEqual(classify(`prefix ${'\\'}\`<x>${'\\'}\`\n${rules}`).profile, outOf('html', 1), 'both escaped: the tag is text outside code');
  // ... and a backslash INSIDE a span is a character (the shipped path-disambiguation line).
  assert.deepEqual(classify(`${rules}\nMixing \`/\` and \`${'\\'}\` in one path\n`).profile, IN_PROFILE);
  assert.deepEqual(classify(`${rules}\na \`\` \` \`\` b\n`).profile, IN_PROFILE, 'a backtick inside a double-backtick span');
  assert.deepEqual(classify(`${rules}\na \` \`\` b\n`).profile, outOf('inline-code-unclosed', 6), 'two runs of different lengths pair with nothing');
  // In profile: each placeholder, exactly; and a `<` that starts no tag.
  for (const p of ANGLE_PLACEHOLDERS) assert.deepEqual(classify(`${rules}\nsay ${p} here\n`).profile, IN_PROFILE, p);
  for (const line of ['a < b', 'x <- y', 'a <3 b', 'use `<div hidden>` here']) assert.deepEqual(classify(`${rules}\n${line}\n`).profile, IN_PROFILE, line);
  assert.deepEqual([...ANGLE_PLACEHOLDERS], ['<vault>', '<languages>', '<member>', '<autre membre>']);
  assert.ok(Object.isFrozen(ANGLE_PLACEHOLDERS));

  // THE ALLOWLIST IS MEASURED: every tag-like token of every shipped text,
  // outside fences and inline code, is on it — and each entry is used.
  const files = [
    ...fs.readdirSync(SNIPPETS_DIR).filter((f) => f.endsWith('.md')).map((f) => path.join(SNIPPETS_DIR, f)),
    ...fs.readdirSync(RETIRED_DIR).filter((f) => f.endsWith('.md')).map((f) => path.join(RETIRED_DIR, f)),
    path.join(REPO, 'templates/reference-vault-skeleton/CLAUDE.md'), path.join(REPO, 'templates/wiki/CLAUDE.md'),
  ];
  const used = new Set();
  let scanned = 0;
  for (const file of files) {
    let fenced = false;
    for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
      const line = raw.replace(/\r$/, '');
      if (/^(`{3,}|~{3,})/.test(line)) { fenced = !fenced; continue; }
      if (fenced) continue;
      scanned += 1;
      const outside = line.replace(/(`+)(?:(?!\1)[\s\S])*?\1/g, '');
      for (const m of outside.matchAll(/<[A-Za-z/!?][^>]*>?/g)) {
        assert.ok(ANGLE_PLACEHOLDERS.includes(m[0]), `${path.basename(file)}: "${m[0]}" is not on ANGLE_PLACEHOLDERS`);
        used.add(m[0]);
      }
    }
  }
  assert.ok(scanned > 100, `the scan read ${scanned} lines`);
  assert.deepEqual([...used].sort(), [...ANGLE_PLACEHOLDERS].sort(), 'every placeholder on the list is one a shipped text uses');
});

test('R6-5 — the legacy scaffold frontmatter: EVERY value an unquoted plain scalar', () => {
  for (const fm of ['---\ntype: wiki-claude\nother: "quoted"\n---\n', "---\ntype: wiki-claude\ncreated: '2026-05-17'\n---\n"]) {
    const c = classify(`${fm}${R4_LANG()}`);
    assert.ok(['invalid-header', 'foreign'].includes(c.kind), fm);
    assert.equal(plan(describe({ [ROOT]: `${fm}${R4_LANG()}` })).feasible, false, fm);
  }
  // Positive control: the same block unquoted is admitted.
  assert.equal(classify(`---\ntype: wiki-claude\nother: quoted\ncreated: 2026-05-17\n---\n${R4_LANG()}`).kind, 'legacy-candidate');
});

test('R5-6 — a Members section counts only what the Members grammar reads (parseMembersSection)', () => {
  const head = renderConventionsHeader() + section('family-routing');
  // The review input: a reference definition, which renders as an empty item.
  const review = `## ${headingOf('languages')}\n\n## Members\n- [Jane]: /x\n`;
  for (const [name, text] of Object.entries({
    'the review input': review,
    'a reference definition under our header': `${head}## Members\n- [Jane]: /x\n`,
    'a name that is not a name': `${head}## Members\n- Jane!\n`,
    'a duplicated member': `${head}## Members\n- Jane\n- jane\n`,
    'an empty section': `${head}## Members\n\n`,
  })) {
    const m = classify(text).typedConfig.members;
    assert.deepEqual([m.present, m.count, m.problem], [false, null, 'uncertain'], name);
    assert.ok(m.doubts.some((d) => d.code === 'members-unreadable'), name);
    const p = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: text }));
    assert.deepEqual([p.feasible, p.members.from, p.members.count], [false, null, null], name);
    assert.ok(p.blockers.includes('members-uncertain') && !p.blockers.includes('uncertain-occurrence'), name);
    assert.equal(JSON.stringify([classify(text), p]).includes('Jane'), false, `${name}: no name leaves the module`);
  }
  // Positive control: a list the grammar reads is counted, aliases and a
  // hidden example in the section changing nothing.
  const m = classify(`${head}## Members\n\n- Jane (JJ, Janou)\n* Paul\n\n\`\`\`\n- Not Counted\n\`\`\`\n`).typedConfig.members;
  assert.deepEqual([m.present, m.count, m.problem, m.doubts], [true, 2, null, []]);
});

test('release review: section ends cost LINEAR work — counted boundary probes, doubling the headings doubles them', () => {
  // The reviewer's input: repeated Members headings, under the bound.
  const probes = (n) => {
    const counters = {};
    const c = classify(`${'## Members\n- Jane\n'.repeat(n)}`, { counters });
    assert.equal(c.profile.inProfile, true, `fixture: ${n} headings are read`);
    assert.equal(c.typedConfig.members.problem, 'duplicate', 'fixture: every section was found');
    return counters.sectionEndProbes;
  };
  const small = probes(400);
  const large = probes(800);
  // One probe per heading: 400 and 800. The quadratic search made ~80,000
  // and ~320,000 — a ratio of 4 and an absolute count 200 times this bound.
  assert.ok(small <= 2 * 400 && large <= 2 * 800, `probes: ${small}, ${large}`);
  assert.ok(large / small < 2.5, `doubling the input multiplied the work by ${large / small}`);
  assert.ok(small > 0, 'the counter counts');
});

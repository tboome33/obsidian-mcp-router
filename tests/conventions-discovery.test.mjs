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
  HOST_INSTRUCTION_PATHS,
  OBSERVATION,
  CONVENTIONS_FILE_TYPE,
  CONVENTIONS_SCHEMA,
  RETIRED_ID_MAP,
  MERGE_BLOCKERS,
  HEADER_PROBLEMS,
  DOUBT_CODES,
  PLAN_DIGEST_VERSION,
  renderConventionsHeader,
  scanStructuralVisibility,
  classifyConventionsDocument,
  describeVaultConventions,
  planConventionsMerge,
  computePlanDigest,
} from '../src/helpers/conventions-discovery.mjs';
import { CLAUDE_MD_CANDIDATES } from '../src/helpers/claude-md-conventions.mjs';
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
const present = (p, content) => ({
  path: p, state: OBSERVATION.PRESENT, content, digest: { algorithm: 'sha256', domain: 'text', value: sha(content) },
});

/** One observation per source path: a string is a PRESENT file, an object is used as given, the rest is ABSENT. */
function observe(files = {}) {
  return SOURCE_PRECEDENCE.map((p) => {
    if (!(p in files)) return { path: p, state: OBSERVATION.ABSENT };
    return typeof files[p] === 'string' ? present(p, files[p]) : { path: p, ...files[p] };
  });
}

const describe = (files, extra = {}) => describeVaultConventions({ observations: observe(files), catalogue, ...extra });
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

  // A frontmatter that does not claim the type is somebody's own, however it
  // is written: it is never judged as a damaged header of ours.
  const note = classify(`---\ntype: note\ntags:\n  - a\n  - a\n---\n\n${body}`);
  assert.equal(note.header.present, false);
  assert.equal(note.kind, 'legacy-candidate');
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
  };
  const codes = new Set(HEADER_PROBLEMS);
  for (const [name, lines] of Object.entries(broken)) {
    const c = classify(wrap(lines));
    assert.equal(c.header.present, true, `${name}: the claim is seen`);
    assert.equal(c.kind, 'invalid-header', name);
    assert.notEqual(c.kind, 'legacy-candidate', name);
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
  // A block that mentions the type under another key does not claim it.
  const other = classify(wrap(['kind: note', 'about: vault-conventions']));
  assert.equal(other.header.present, false);
  assert.equal(other.kind, 'legacy-candidate');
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
  // An unknown section is a level, a line and a digest of its heading — the
  // heading itself is somebody's text and stays in the vault.
  assert.deepEqual(none.unknownSections, [{ line: 5, level: 2, headingSha256: sha('Commands') }]);

  // A heading that only RESEMBLES a catalogue heading is not one.
  assert.equal(classify(`## ${headingOf('wiki-query-first')} — my notes\n\nText.\n`).kind, 'foreign');
  // The same heading at level 1 or 3 is not the convention either.
  assert.equal(classify(`# ${headingOf('wiki-query-first')}\n\nText.\n`).kind, 'foreign');
  assert.equal(classify(`### ${headingOf('wiki-query-first')}\n\nText.\n`).kind, 'foreign');
  // A heading inside a column-0 fence establishes nothing: the file is not a
  // candidate. It is REPORTED, as an occurrence nobody can vouch for.
  const fenced = classify(`Intro\n\n\`\`\`markdown\n${section('wiki-query-first')}\`\`\`\n`);
  assert.equal(fenced.kind, 'foreign');
  assert.deepEqual(fenced.enabledIds, []);
  assert.deepEqual(fenced.occurrences.map((o) => [o.id, o.line, o.uncertain]), [['wiki-query-first', 4, true]]);

  for (const empty of ['', '   \n\n\t\n']) {
    const c = classify(empty);
    assert.equal(c.kind, 'foreign');
    assert.deepEqual(c.occurrences, []);
  }
});

test('rule 3 — a heading inside a %% comment or an indented ~~~ fence is an uncertain occurrence: no candidate, no id enabled', () => {
  const cases = {
    'obsidian comment': `Intro\n\n%%\n${section('source-type')}%%\n\nAfter.\n`,
    'indented fence': `Intro\n\n ~~~markdown\n${section('source-type')} ~~~\n\nAfter.\n`,
  };
  const codes = new Set(DOUBT_CODES);
  for (const [name, text] of Object.entries(cases)) {
    const c = classify(text);
    assert.equal(c.occurrences.length, 1, `${name}: the occurrence is reported`);
    assert.equal(c.occurrences[0].id, 'source-type', name);
    assert.equal(c.occurrences[0].uncertain, true, name);
    assert.ok(c.occurrences[0].doubts.length > 0, `${name}: the doubt is shown`);
    for (const d of c.occurrences[0].doubts) {
      assert.deepEqual(Object.keys(d).sort(), ['code', 'line'], name);
      assert.ok(codes.has(d.code), `${name}: "${d.code}" is on the closed list`);
    }
    assert.notEqual(c.kind, 'legacy-candidate', name);
    assert.equal(c.kind, 'foreign', name);
    assert.deepEqual(c.enabledIds, [], name);
  }

  // The same section outside the comment is certain: the uncertainty comes
  // from the wrapper, not from the section (positive control).
  const plain = classify(`Intro\n\n${section('source-type')}`);
  assert.equal(plain.occurrences[0].uncertain, false);
  assert.deepEqual(plain.occurrences[0].doubts, []);

  // A certain occurrence beside an uncertain one: the file is a candidate,
  // and only the certain one is enabled.
  const mixed = classify(`%%\n${section('source-type')}%%\n\n${section('heading-hierarchy')}`);
  assert.equal(mixed.kind, 'legacy-candidate');
  assert.deepEqual(mixed.enabledIds, ['heading-hierarchy']);
  assert.deepEqual(mixed.occurrences.map((o) => [o.id, o.uncertain]), [['source-type', true], ['heading-hierarchy', false]]);

  // An uncertain languages section declares nothing.
  assert.deepEqual(classify(`%%\n${languagesSection('de')}%%\n`).languages, []);
});

test('rule 3b — an uncertain occurrence blocks the merge, in a candidate and in a file it left foreign', () => {
  const uncertainOnly = `%%\n${section('source-type')}%%\n\n`;
  const inCandidate = plan(describe({ [ROOT]: `${uncertainOnly}${section('heading-hierarchy')}` }));
  assert.equal(inCandidate.feasible, false);
  assert.deepEqual(inCandidate.blockers, ['uncertain-occurrence']);
  assert.deepEqual(inCandidate.enabledIds, ['heading-hierarchy']);

  const inForeign = plan(describe({ [ROOT]: section('heading-hierarchy'), [DOCS]: uncertainOnly }));
  assert.deepEqual(inForeign.untouched, [{ path: DOCS, reason: 'foreign' }]);
  assert.equal(inForeign.feasible, false);
  assert.deepEqual(inForeign.blockers, ['uncertain-occurrence']);
});

test('F3 — a catalogue heading inside an HTML block, an unclosed frontmatter or behind a BOM establishes no ownership, and blocks', () => {
  const lang = `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
  const hidden = {
    'pre (the review input)': `<pre>\n${lang}</pre>\n`,
    'script': `<script>\n${lang}</script>\n`,
    'style': `<style>\n${lang}</style>\n`,
    'textarea': `<textarea>\n${lang}</textarea>\n`,
    'an indented pre': `  <pre>\n${lang}  </pre>\n`,
    'a multi-line HTML comment': `<!--\n${lang}-->\n`,
    'an HTML comment opened after text': `Some text <!--\n${lang}-->\n`,
    'details, until a blank line': `<details>\n${lang}`,
    'div, until a blank line': `<div class="x">\n${lang}`,
    'a closing tag alone on its line': `</div>\n${lang}`,
    'a processing instruction': `<?php\n${lang}?>\n`,
    'CDATA': `<![CDATA[\n${lang}]]>\n`,
    'an unclosed frontmatter that claims nothing': `---\ntags: a\n\n${lang}`,
    'a fence behind a BOM, handed to the classifier as it is': `${BOM}\`\`\`\n${lang}\`\`\`\n`,
    'a tilde fence': `~~~\n${lang}~~~\n`,
    'a fence opened in a list item': `- item\n  \`\`\`\n${lang}  \`\`\`\n`,
    'an unclosed column-0 fence under a block-quote fence': `> \`\`\`\n> text\n\`\`\`\n${lang}`,
  };
  for (const [name, text] of Object.entries(hidden)) {
    const c = classify(text);
    assert.notEqual(c.kind, 'legacy-candidate', name);
    assert.equal(c.kind, 'foreign', name);
    assert.deepEqual(c.enabledIds, [], name);
    assert.deepEqual(c.languages, [], `${name}: a hidden section declares no language`);
    assert.deepEqual(c.occurrences.map((o) => [o.id, o.uncertain]), [['languages', true]], `${name}: reported, and uncertain`);

    const d = describe({ [CANONICAL_CONVENTIONS_PATH]: renderConventionsHeader() + section('source-type'), [ROOT]: text });
    assert.deepEqual(d.foreign, [ROOT], name);
    assert.equal(d.hostInstructionFiles.find((h) => h.path === ROOT).managedByRouter, false, name);
    const merged = plan(d);
    assert.deepEqual(merged.untouched, [{ path: ROOT, reason: 'foreign' }], name);
    assert.deepEqual(merged.archive, [], `${name}: a foreign file is never archived`);
    assert.deepEqual(merged.enabledIds, ['source-type'], name);
    assert.equal(merged.languages.value, null, name);
    assert.deepEqual(merged.blockers, ['uncertain-occurrence'], name);
    assert.equal(merged.feasible, false, name);
  }

  // An HTML block of the `details` / `div` kind ends at a blank line: what
  // follows the blank line is visible again (positive control — the rule
  // hides the block, not the rest of the document).
  const after = classify(`<details>\nsummary\n\n${lang}`);
  assert.equal(after.kind, 'legacy-candidate');
  assert.deepEqual(after.languages.map((l) => l.value), [['en']]);
  // And a BOM in front of an ordinary candidate does not unmake it, nor a
  // BOM in front of our own header.
  assert.equal(classify(BOM + lang).kind, 'legacy-candidate');
  assert.equal(classify(BOM + renderConventionsHeader() + lang).kind, 'managed');
  assert.equal(classify(BOM + lang).occurrences[0].line, 1);
});

test('F3/F6 — one visibility pass: what a line is, by the readings that could hide it', () => {
  const states = (text) => scanStructuralVisibility(text).map((l) => l.status);
  // A fence at column 0: every reading agrees, the body is plainly hidden.
  assert.deepEqual(states('a\n```\nb\n```\nc'), ['visible', 'hidden', 'hidden', 'hidden', 'visible']);
  // A closed frontmatter is hidden; an unclosed one makes everything doubtful.
  assert.deepEqual(states('---\nk: v\n---\nc'), ['hidden', 'hidden', 'hidden', 'visible']);
  assert.deepEqual(states('---\nk: v\n\nc'), ['ambiguous', 'ambiguous', 'ambiguous', 'ambiguous']);
  // An indented fence: CommonMark hides its body, the repository's own
  // heading scanner does not — the two disagree, so the body is doubtful.
  assert.deepEqual(states('1. a\n   ~~~\n   b\n   ~~~\nc'), ['visible', 'ambiguous', 'ambiguous', 'ambiguous', 'visible']);
  // The same fence with a body at column 0 cannot be told from a fence that a
  // list item's end closed: what follows it stays doubtful.
  assert.deepEqual(states('a\n ~~~\nb\n ~~~\nc'), ['visible', 'ambiguous', 'ambiguous', 'ambiguous', 'ambiguous']);
  // An Obsidian comment, block and inline.
  assert.deepEqual(states('a\n%%\nb\n%%\nc'), ['visible', 'ambiguous', 'ambiguous', 'ambiguous', 'visible']);
  assert.deepEqual(states('a %%x%% b\nc'), ['ambiguous', 'visible']);
  // An indented code line.
  assert.deepEqual(states('a\n\n    code\n\nc'), ['visible', 'visible', 'ambiguous', 'visible', 'visible']);
  // A fence marker that may or may not be one poisons what follows it: a
  // fence opened inside a list item is closed by the item's end, so the same
  // marker, met again, may be an opener. Nothing after it is vouched for.
  const inverted = states('1. a\n   ```\npara\n   ```\ntext\n## Members\n- Jane');
  assert.deepEqual(inverted.slice(4), ['ambiguous', 'ambiguous', 'ambiguous']);
  assert.equal(scanStructuralVisibility(`${BOM}a`)[0].status, 'visible');
  assert.deepEqual(scanStructuralVisibility('a\nb').map((l) => [l.line, l.start, l.end]), [[1, 0, 2], [2, 2, 3]]);
});

test('F6 — hidden examples supply no configuration: Members, member items and the languages value', () => {
  const managed = renderConventionsHeader() + section('family-routing');

  // --- Members ---------------------------------------------------------------
  const hiddenMembers = {
    'an indented ~~~ fence (the review input)': '  ~~~\n## Members\n- Jane\n  ~~~\n',
    'an Obsidian comment': '%%\n## Members\n- Jane\n%%\n',
    'a pre block': '<pre>\n## Members\n- Jane\n</pre>\n',
    'a fence in a list item': '- item\n  ```\n## Members\n- Jane\n  ```\n',
    'a list fence closed by the list, then reopened (inversion 1)': '1. a\n   ```\n## X\n ```\n## Members\n- Jane\n ```\n',
    'the same, with a dedent between (inversion 2)': '1. a\n   ```\npara\n   ```\ntext\n## Members\n- Jane\n',
    'an HTML block in a list, a fence, the closing tag inside it (inversion 3)': '1. a\n   <pre>\npara\n ```\n</pre>\n## Members\n- Jane\n ```\n',
    'a fence marker inside an HTML block (inversion 4)': '<div>\n```\n\n## X\n```\n## Members\n- Jane\n```\n',
    'a column-0 fence': '```\n## Members\n- Jane\n```\n',
    'an Obsidian math block': '$$\n## Members\n- Jane\n$$\n',
    'an Obsidian comment opened on an HTML line': '<div>%%\n\n## Members\n- Jane\n%%\n',
  };
  for (const [name, tail] of Object.entries(hiddenMembers)) {
    const c = classify(managed + tail);
    assert.equal(c.kind, 'managed', name);
    assert.equal(c.typedConfig.members.present, false, `${name}: a hidden Members section is not one`);
    assert.equal(c.typedConfig.members.count, null, name);
    assert.equal(c.typedConfig.members.problem, 'uncertain', name);
    assert.ok(c.typedConfig.members.doubts.length > 0, name);
    const merged = plan(describe({ [CANONICAL_CONVENTIONS_PATH]: managed + tail }));
    assert.equal(merged.members.from, null, `${name}: it is not where members are read from`);
    assert.equal(merged.members.count, null, name);
    assert.ok(merged.blockers.includes('members-uncertain'), name);
    assert.equal(merged.feasible, false, name);
  }

  // A member item inside a comment is not counted, and the doubt blocks.
  const commented = classify(`${managed}## Members\n\n- Ada\n%%\n- Jane\n%%\n- Bob\n`);
  assert.equal(commented.typedConfig.members.problem, 'uncertain');
  assert.equal(commented.typedConfig.members.present, false);
  assert.ok(plan(describe({ [ROOT]: `${managed}## Members\n\n- Ada\n%%\n- Jane\n%%\n- Bob\n` })).blockers.includes('members-uncertain'));
  // An item inside a plain column-0 fence is an example every reading agrees
  // on: not counted, and no doubt.
  const example = classify(`${managed}## Members\n\n- Ada\n\n\`\`\`\n- Jane\n\`\`\`\n\n- Bob\n`);
  assert.deepEqual(
    [example.typedConfig.members.present, example.typedConfig.members.count, example.typedConfig.members.problem],
    [true, 2, null],
  );
  // An indented `## Members` is not the typed section.
  assert.equal(classify(`${managed}  ## Members\n\n- Ada\n`).typedConfig.members.present, false);

  // --- the languages value ---------------------------------------------------
  const L = `## ${headingOf('languages')}\n\n`;
  const value = '**Languages of this vault: en**\n';
  const hiddenValues = {
    'an indented fence under a real heading (the review input)': `${L} \`\`\`\n${value} \`\`\`\n`,
    'an Obsidian comment': `${L}%%\n${value}%%\n`,
    'a pre block': `${L}<pre>\n${value}</pre>\n`,
    'a div block': `${L}<div>\n${value}</div>\n`,
  };
  for (const [name, text] of Object.entries(hiddenValues)) {
    const c = classify(text);
    assert.deepEqual(c.languages, [], `${name}: no value is read`);
    assert.equal(c.occurrences[0].uncertain, true, name);
    const merged = plan(describe({ [ROOT]: text }));
    assert.equal(merged.languages.value, null, name);
    assert.deepEqual(merged.blockers, ['uncertain-occurrence'], name);
  }
  // In a plain column-0 fence, or indented as code, the line is an example
  // for every reading: it supplies nothing, and nothing is in doubt.
  for (const [name, text] of Object.entries({
    'a column-0 fence': `${L}\`\`\`\n${value}\`\`\`\n`,
    'an indented code line': `${L}    ${value}`,
  })) {
    const c = classify(text);
    assert.deepEqual(c.languages.map((l) => [l.value, l.problem]), [[null, 'missing-value']], name);
    assert.equal(c.occurrences[0].uncertain, false, name);
  }

  // --- section boundaries ----------------------------------------------------
  // A level-2 heading inside a comment does not end the Languages section:
  // the value written after the comment is still inside it — and because the
  // repository's own scanner would end the section there, the section is in
  // doubt rather than silently shortened.
  const cut = classify(`${L}%%\n## Other\n%%\n${value}\n${section('source-type')}`);
  const langOccurrence = cut.occurrences.find((o) => o.id === 'languages');
  const next = cut.occurrences.find((o) => o.id === 'source-type');
  assert.equal(langOccurrence.end, next.start, 'the section runs to the next VISIBLE heading');
  assert.equal(langOccurrence.uncertain, true);
  assert.deepEqual(langOccurrence.doubts, [{ line: 4, code: 'boundary-ambiguous' }]);
  assert.equal(next.uncertain, false);
  // The same heading inside a plain column-0 fence is hidden for everybody:
  // the section runs past it, the value is read, and nothing is in doubt.
  const kept = classify(`${L}\`\`\`\n## Other\n\`\`\`\n${value}\n${section('source-type')}`);
  assert.deepEqual(kept.languages.map((l) => [l.value, l.problem]), [[['en'], null]]);
  assert.equal(kept.occurrences[0].uncertain, false);
  assert.deepEqual(kept.unknownSections, [], 'a hidden heading is not a section');
  // A certain section followed by a commented-out one is itself in doubt: its
  // end depends on whether the comment is read.
  const before = classify(`${section('heading-hierarchy')}%%\n${section('source-type')}%%\n`);
  assert.deepEqual(before.occurrences.map((o) => [o.id, o.uncertain]), [['heading-hierarchy', true], ['source-type', true]]);
  assert.ok(isDeeplyFrozen(DOUBT_CODES));
});

test('rule 4 — a customised body under an exact heading is recognised, with bodyMatchesLibrary false', () => {
  const snippets = {
    'heading-hierarchy': fs.readFileSync(path.join(SNIPPETS_DIR, 'heading-hierarchy.md'), 'utf8'),
    languages: fs.readFileSync(path.join(SNIPPETS_DIR, 'languages.md'), 'utf8'),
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
    describeVaultConventions({ observations: observe({ [ROOT]: text + section('source-type') }), catalogue: withFake }),
    { catalogue: withFake, catalogueVersion: CATALOGUE_VERSION },
  );
  assert.deepEqual(merged.enabledIds, ['source-type']);
  assert.deepEqual(merged.blockers, ['retired-unmapped']);
  assert.equal(merged.feasible, false);
});

test('rule 6 — Members: one section is present with its count, two are a duplicate, and no name leaves the module', () => {
  const names = ['Zephyrine Quillfeather', 'Bartholomew Oakenshield', 'Ottoline Marchbanks'];
  const one = `${section('family-routing')}## Members\n\n- ${names[0]} — also "Zeph"\n* ${names[1]}\n  - a nested line, not a member\n\n\`\`\`\n- an example, not a member\n\`\`\`\n\n- ${names[2]}\n\n## Other\n\n- not a member either\n`;
  const single = classify(one);
  assert.equal(single.typedConfig.members.present, true);
  assert.equal(single.typedConfig.members.count, 3);
  assert.equal(single.typedConfig.members.problem, null);
  assert.equal(single.typedConfig.members.sections.length, 1);
  assert.deepEqual(single.unknownSections.map((s) => s.headingSha256), [sha('Other')]);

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

test('rule 8 — describe: a foreign root CLAUDE.md beside a managed canonical file is foreign, not managed by the router, and contributes nothing', () => {
  const managed = renderConventionsHeader() + section('family-routing');
  // The foreign file even holds a Members section: it must not be read from.
  const foreignWithMembers = `${FOREIGN_TEXT}\n## Members\n\n- Somebody Else\n`;
  const hostObservations = HOST_INSTRUCTION_PATHS.map((h) => ({ path: h.path, kind: h.kind, state: OBSERVATION.ABSENT }));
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
    .map((name) => ({ name, text: fs.readFileSync(path.join(REPO, name), 'utf8') }));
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

  const observations = observe(files).map((o) => (o.path === DOCS ? { ...o, digest: { ...o.digest, value: sha('other bytes') } } : o));
  const changed = plan(describeVaultConventions({ observations, catalogue }));
  assert.deepEqual(changed.enabledIds, first.enabledIds, 'only the digest moved');
  assert.notEqual(changed.planDigest, first.planDigest);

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
  const snippet = fs.readFileSync(path.join(SNIPPETS_DIR, 'heading-hierarchy.md'), 'utf8');
  const observations = observe({ [ROOT]: snippet });
  const planWith = (text) => plan(describeVaultConventions({ observations, catalogue, snippets: { 'heading-hierarchy': text } }));
  const same = planWith(snippet);
  const edited = planWith(`${snippet}\nA sentence the library gained.\n`);
  assert.deepEqual(same.sources, edited.sources, 'the source did not move');
  assert.deepEqual(same.divergentBodies, []);
  assert.equal(edited.divergentBodies.length, 1);
  assert.notEqual(same.planDigest, edited.planDigest);
  // The library's own digest is an ingredient by itself: a snippet edited in
  // a way that still compares equal (trailing spaces) keeps the same plan
  // digest, and one supplied or not supplied does not.
  assert.equal(planWith(`${snippet.replace(/\n/g, '  \n')}`).planDigest, same.planDigest);
  assert.notEqual(plan(describeVaultConventions({ observations, catalogue })).planDigest, same.planDigest);
  assert.deepEqual(same.librarySnippets, [{ id: 'heading-hierarchy', sha256: same.librarySnippets[0].sha256 }]);
  assert.match(same.librarySnippets[0].sha256, HEX64);

  // A source that would be merged and carries no digest cannot be identified:
  // the plan says so and is not feasible.
  for (const digest of [undefined, null, {}, { algorithm: 'sha256', domain: 'text', value: 'not-a-digest' }, { algorithm: 'md5', domain: 'text', value: sha('x') }]) {
    const d = describeVaultConventions({
      observations: observe({ [ROOT]: { state: OBSERVATION.PRESENT, content: section('source-type'), digest } }), catalogue,
    });
    const p = plan(d);
    assert.deepEqual(p.blockers, ['missing-digest'], JSON.stringify(digest));
    assert.equal(p.feasible, false);
    assert.deepEqual(p.sources, [{ path: ROOT, digest: null }]);
  }
  // A FOREIGN file without a digest blocks nothing: it is not merged.
  const foreignNoDigest = plan(describeVaultConventions({
    observations: observe({ [ROOT]: section('source-type'), [DOCS]: { state: OBSERVATION.PRESENT, content: FOREIGN_TEXT } }), catalogue,
  }));
  assert.deepEqual(foreignNoDigest.blockers, []);
  assert.ok(MERGE_BLOCKERS.includes('missing-digest'));
});

test('F7 — planDigest: one independent sensitivity assertion per ingredient, and the format is versioned', () => {
  const snippets = { 'heading-hierarchy': fs.readFileSync(path.join(SNIPPETS_DIR, 'heading-hierarchy.md'), 'utf8') };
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
  assert.ok(base.divergentBodies.length === 1 && base.untouched.length === 1 && base.archive.length === 2);
  assert.deepEqual(base.members, { from: ROOT, count: 2, problem: null });
  assert.equal(base.planDigestVersion, PLAN_DIGEST_VERSION);
  assert.equal(PLAN_DIGEST_VERSION, 'v2');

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
  assert.equal(empty.planDigest, sha(`v2:${emptyPayload}`));
  assert.notEqual(empty.planDigest, sha(emptyPayload), 'the version is part of what is hashed');

  // Versioned: the digest is not the bare hash of the same payload under the
  // previous format — a v1 digest can never be replayed as a v2 one.
  const v1 = crypto.createHash('sha256').update(JSON.stringify({
    catalogueVersion: base.catalogueVersion,
    enabledIds: base.enabledIds,
    languages: base.languages.value,
    membersFrom: base.members.from,
    sources: base.sources,
  }), 'utf8').digest('hex');
  assert.notEqual(base.planDigest, v1);
});

test('rule 14 — the four path lists are separate, every required host entry is there by name, and the lists are deeply frozen', () => {
  assert.deepEqual([...LEGACY_CONVENTIONS_PATHS], [...CLAUDE_MD_CANDIDATES]);
  assert.equal(CANONICAL_CONVENTIONS_PATH, 'wiki-meta/conventions.md');
  assert.equal(LEGACY_CONVENTIONS_PATHS.includes(CANONICAL_CONVENTIONS_PATH), false);
  assert.deepEqual([...SOURCE_PRECEDENCE], [CANONICAL_CONVENTIONS_PATH, ...CLAUDE_MD_CANDIDATES]);
  for (const [name, list] of Object.entries({
    LEGACY_CONVENTIONS_PATHS, SOURCE_PRECEDENCE, HOST_INSTRUCTION_PATHS, OBSERVATION, RETIRED_ID_MAP, MERGE_BLOCKERS, HEADER_PROBLEMS, DOUBT_CODES,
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

test('privacy — backups are listed apart by name, never read as a source, and no source carries its content', () => {
  const files = { [ROOT]: section('source-type'), [DOCS]: FOREIGN_TEXT };
  const d = describe(files, { backups: [
    { path: 'CLAUDE.md.bak-2026-09-11', digest: { algorithm: 'sha256', domain: 'bytes', value: sha('old') } },
    { path: 'Documentation/notes.md' },
  ] });
  for (const s of d.sources) assert.equal('content' in s, false);
  assert.deepEqual(d.backups.map((b) => b.path), ['CLAUDE.md.bak-2026-09-11']);
  assert.equal(d.sources.some((s) => s.path.includes('.bak')), false);
  // The marker sweep of every vault-controlled position lives beside the
  // adapters, in conventions-observe.test.mjs, where a REST error can be
  // planted too.
});

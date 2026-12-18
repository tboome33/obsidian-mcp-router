/**
 * conventions-discovery — one description of a vault's conventions sources,
 * one merge plan (phase 0B of the `conventions.md` roadmap).
 *
 * One `test()` per rule the module claims, with the RULE in the title, so
 * that a mutation of one rule has a declared witness. Fixtures are synthetic
 * strings built here; every convention heading comes from the REAL catalogue
 * (`loadConventionCatalogue()`), so a snippet renamed in the library fails
 * these tests instead of leaving them green on a heading nobody installs.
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
  renderConventionsHeader,
  classifyConventionsDocument,
  describeVaultConventions,
  planConventionsMerge,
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
  assert.deepEqual(none.unknownSections.map((s) => [s.heading, s.level, s.line]), [['Commands', 2, 5]]);

  // A heading that only RESEMBLES a catalogue heading is not one.
  assert.equal(classify(`## ${headingOf('wiki-query-first')} — my notes\n\nText.\n`).kind, 'foreign');
  // The same heading at level 1 or 3 is not the convention either.
  assert.equal(classify(`# ${headingOf('wiki-query-first')}\n\nText.\n`).kind, 'foreign');
  assert.equal(classify(`### ${headingOf('wiki-query-first')}\n\nText.\n`).kind, 'foreign');
  // A heading inside a column-0 fence is an example, not an occurrence at all.
  assert.deepEqual(classify(`Intro\n\n\`\`\`markdown\n${section('wiki-query-first')}\`\`\`\n`).occurrences, []);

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
  for (const [name, text] of Object.entries(cases)) {
    const c = classify(text);
    assert.equal(c.occurrences.length, 1, `${name}: the occurrence is reported`);
    assert.equal(c.occurrences[0].id, 'source-type', name);
    assert.equal(c.occurrences[0].uncertain, true, name);
    assert.ok(c.occurrences[0].doubts.length > 0, `${name}: the doubt is shown`);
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
  const mixed = classify(`${section('heading-hierarchy')}%%\n${section('source-type')}%%\n`);
  assert.equal(mixed.kind, 'legacy-candidate');
  assert.deepEqual(mixed.enabledIds, ['heading-hierarchy']);

  // An uncertain languages section declares nothing.
  assert.deepEqual(classify(`%%\n${languagesSection('de')}%%\n`).languages, []);
});

test('rule 3b — an uncertain occurrence blocks the merge, in a candidate and in a file it left foreign', () => {
  const uncertainOnly = `%%\n${section('source-type')}%%\n`;
  const inCandidate = plan(describe({ [ROOT]: `${section('heading-hierarchy')}${uncertainOnly}` }));
  assert.equal(inCandidate.feasible, false);
  assert.deepEqual(inCandidate.blockers, ['uncertain-occurrence']);
  assert.deepEqual(inCandidate.enabledIds, ['heading-hierarchy']);

  const inForeign = plan(describe({ [ROOT]: section('heading-hierarchy'), [DOCS]: uncertainOnly }));
  assert.deepEqual(inForeign.untouched, [{ path: DOCS, reason: 'foreign' }]);
  assert.equal(inForeign.feasible, false);
  assert.deepEqual(inForeign.blockers, ['uncertain-occurrence']);
});

test('rule 4 — a customised body under an exact heading is recognised, with bodyMatchesLibrary false', () => {
  const snippets = {
    'heading-hierarchy': fs.readFileSync(path.join(SNIPPETS_DIR, 'heading-hierarchy.md'), 'utf8'),
    languages: fs.readFileSync(path.join(SNIPPETS_DIR, 'languages.md'), 'utf8'),
  };

  const custom = classify(section('heading-hierarchy', 'My own rule.'), { snippets });
  assert.equal(custom.kind, 'legacy-candidate');
  assert.deepEqual(custom.enabledIds, ['heading-hierarchy']);
  assert.equal(custom.occurrences[0].bodyMatchesLibrary, false);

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
    observations: observe({ [ROOT]: section('heading-hierarchy', 'My own rule.') + filled }), catalogue, snippets,
  }));
  assert.deepEqual(merged.divergentBodies, [{ id: 'heading-hierarchy', path: ROOT, line: 1 }]);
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
  assert.deepEqual(bilingual.languages, [{ source: 'bilingual', line: 1, raw: null, value: ['fr', 'en'], problem: null }]);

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
  assert.deepEqual(single.unknownSections.map((s) => s.heading), ['Other']);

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
  assert.deepEqual(none.typedConfig.members, { present: false, count: null, sections: [], problem: null });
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
    const d = describe({ [CANONICAL_CONVENTIONS_PATH]: managed, [WIKI_META]: legacy, [DOCS]: { state, error: 'EACCES' } });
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
  assert.deepEqual(merged.members, { from: null, problem: 'missing' });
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

  // Without the convention there is no value and nothing unresolved.
  const off = plan(describe({ [ROOT]: section('source-type') }));
  assert.deepEqual([off.languages.value, off.languages.unresolved], [null, false]);
});

test('rule 11 — merge: Members missing with family-routing enabled is reported; two sources each with one is a blocking conflict', () => {
  const routing = section('family-routing');
  const missing = plan(describe({ [ROOT]: routing }));
  assert.deepEqual(missing.members, { from: null, problem: 'missing' });
  assert.equal(missing.feasible, true, 'missing members are reported, not a blocker');

  const notNeeded = plan(describe({ [ROOT]: section('source-type') }));
  assert.deepEqual(notNeeded.members, { from: null, problem: null });

  const one = plan(describe({ [ROOT]: routing, [DOCS]: routing + membersSection(['A', 'B']) }));
  assert.deepEqual(one.members, { from: DOCS, problem: null });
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
  const incomplete = plan(describe({ [ROOT]: legacy, [DOCS]: { state: OBSERVATION.INACCESSIBLE, error: 'EACCES' } }));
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
  assert.match(first.planDigest, /^[0-9a-f]{64}$/);
  assert.equal(first.planDigest, second.planDigest);
  assert.deepEqual(first, second);

  const observations = observe(files).map((o) => (o.path === DOCS ? { ...o, digest: { ...o.digest, value: sha('other bytes') } } : o));
  const changed = plan(describeVaultConventions({ observations, catalogue }));
  assert.deepEqual(changed.enabledIds, first.enabledIds, 'only the digest moved');
  assert.notEqual(changed.planDigest, first.planDigest);

  const otherLibrary = planConventionsMerge(describe(files), { catalogue, catalogueVersion: 'test-catalogue-2' });
  assert.notEqual(otherLibrary.planDigest, first.planDigest);
});

test('rule 14 — the four path lists are separate: legacy is CLAUDE_MD_CANDIDATES, canonical is not legacy, host paths hold CLAUDE.md and AGENTS.md', () => {
  assert.deepEqual([...LEGACY_CONVENTIONS_PATHS], [...CLAUDE_MD_CANDIDATES]);
  assert.equal(CANONICAL_CONVENTIONS_PATH, 'wiki-meta/conventions.md');
  assert.equal(LEGACY_CONVENTIONS_PATHS.includes(CANONICAL_CONVENTIONS_PATH), false);
  assert.deepEqual([...SOURCE_PRECEDENCE], [CANONICAL_CONVENTIONS_PATH, ...CLAUDE_MD_CANDIDATES]);
  for (const list of [LEGACY_CONVENTIONS_PATHS, SOURCE_PRECEDENCE, HOST_INSTRUCTION_PATHS, HOST_INSTRUCTION_PATHS[0], HOST_INSTRUCTION_PATHS[0].hosts, OBSERVATION]) {
    assert.ok(Object.isFrozen(list));
  }

  const files = HOST_INSTRUCTION_PATHS.filter((h) => h.kind === 'file').map((h) => h.path);
  const directories = HOST_INSTRUCTION_PATHS.filter((h) => h.kind === 'directory').map((h) => h.path);
  assert.equal(files.length + directories.length, HOST_INSTRUCTION_PATHS.length);
  for (const p of ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.cursorrules', '.github/copilot-instructions.md']) assert.ok(files.includes(p), p);
  for (const p of ['.claude/rules', '.cursor/rules', '.github/instructions']) assert.ok(directories.includes(p), p);
  // `.clinerules` is legitimately both.
  assert.ok(files.includes('.clinerules') && directories.includes('.clinerules'));
  // The canonical conventions file is not something a host loads by itself.
  assert.equal(files.includes(CANONICAL_CONVENTIONS_PATH), false);
  for (const h of HOST_INSTRUCTION_PATHS) assert.ok(Array.isArray(h.hosts) && h.hosts.length > 0, h.path);
  assert.deepEqual(Object.values(OBSERVATION).sort(), ['absent', 'inaccessible', 'malformed', 'present', 'unknown']);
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

  const c = classify(document, { snippets });
  assert.equal(c.kind, 'legacy-candidate');
  assert.deepEqual(c.occurrences.map((o) => o.id), catalogue.map((e) => e.id), 'one occurrence per catalogue entry, in document order');
  assert.deepEqual(c.occurrences.filter((o) => o.uncertain).map((o) => o.id), [], 'no shipped snippet is uncertain');
  assert.deepEqual(c.occurrences.filter((o) => !o.retired && o.bodyMatchesLibrary !== true).map((o) => o.id), []);
  assert.deepEqual(c.enabledIds, offered.map((e) => e.id));
  assert.deepEqual(c.retiredUnmapped, [], 'every retired convention of the library has a successor on record');
  // The snippet carries the placeholder, not a value: said, not read as a language.
  assert.deepEqual(c.languages.map((l) => [l.source, l.value, l.problem]), [
    ['languages', null, 'unfilled-placeholder'],
    ['bilingual', ['fr', 'en'], null],
  ]);
});

test('privacy — a description and a plan carry headings, lines and digests, never the text of a document', () => {
  const marker = 'A-SENTENCE-ONLY-THIS-VAULT-CONTAINS';
  const files = { [ROOT]: section('source-type', marker), [DOCS]: `${FOREIGN_TEXT}\n${marker}\n` };
  const d = describe(files, { backups: [
    { path: 'CLAUDE.md.bak-2026-09-11', digest: { algorithm: 'sha256', domain: 'bytes', value: sha('old') } },
    { path: 'Documentation/notes.md' },
  ] });
  assert.equal(JSON.stringify(d).includes(marker), false);
  assert.equal(JSON.stringify(plan(d)).includes(marker), false);
  for (const s of d.sources) assert.equal('content' in s, false);
  // Backups are listed apart, by name only, and never become a source.
  assert.deepEqual(d.backups.map((b) => b.path), ['CLAUDE.md.bak-2026-09-11']);
  assert.equal(d.sources.some((s) => s.path.includes('.bak')), false);
});

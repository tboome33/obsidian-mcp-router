/**
 * The text history (`contracts/conventions-text-history.json`) and how the
 * adoption policy uses it: an OLDER library text the router shipped is
 * recognised under its ORIGINAL id; migrating it to today's text is
 * automatic only when the history says so (`equivalent`, or the
 * owner-endorsed `bilingual`), and everything else still waits.
 *
 * Tests that need the repository's release history (git blobs at the pinned
 * tags) SKIP WITH THEIR REASON when it is not here — a shallow CI checkout,
 * no git: unavailable is not green.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  CANONICAL_CONVENTIONS_PATH, COMPARABLE_FORM_REVISION, OBSERVATION, RETIRED_ID_MAP, SOURCE_PRECEDENCE,
  classifyConventionsDocument, comparableSectionDigest, describeVaultConventions, planConventionsMerge,
} from '../src/helpers/conventions-discovery.mjs';
import {
  BILINGUAL_MIGRATION_AUTOMATIC, TEXT_HISTORY_PATH, TEXT_HISTORY_SHA256, TEXT_TRANSITIONS, evaluateAdoption, textHistoryDigest,
} from '../src/helpers/conventions-adoption.mjs';
import { loadConventionCatalogue, RETIRED_DIR, SNIPPETS_DIR } from '../src/helpers/convention-catalogue.mjs';
import {
  HISTORY_PATH, HistoryBuildError, LIBRARY_DIRS, buildConventionsTextHistory, pinVerdict, verifyLibraryText,
} from '../scripts/build-conventions-text-history.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { catalogue } = loadConventionCatalogue();
const CATALOGUE_VERSION = 'test-catalogue-1';
const readDir = (dir) => Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()
  .map((f) => [f.slice(0, -3), fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n')]));
const SNIPPETS = Object.freeze(readDir(SNIPPETS_DIR));
const RETIRED = Object.freeze(readDir(RETIRED_DIR));
const HISTORY_BYTES = fs.readFileSync(path.join(REPO, HISTORY_PATH), 'utf8');
const HISTORY = JSON.parse(HISTORY_BYTES);
const clone = (v) => JSON.parse(JSON.stringify(v));
const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const ROOT = 'CLAUDE.md';
const DOCS = 'Documentation/CLAUDE.md';
const headingOf = (id) => catalogue.find((e) => e.id === id).heading;

function observe(files) {
  return SOURCE_PRECEDENCE.map((p) => {
    if (!(p in files)) return { path: p, state: OBSERVATION.ABSENT };
    const f = files[p];
    if (typeof f !== 'string') return { path: p, ...f };
    return { path: p, state: OBSERVATION.PRESENT, content: f, digest: { algorithm: 'sha256', domain: 'text', value: sha(f) } };
  });
}
const describe = (files) => describeVaultConventions({ observations: observe(files), catalogue, snippets: SNIPPETS, scaffolds: [] });
const evaluate = (description, extra = {}) => evaluateAdoption(description, { catalogue, catalogueVersion: CATALOGUE_VERSION, snippets: SNIPPETS, ...extra });
/** A section followed by one blank line. */
const asSection = (text) => `${text.replace(/\n*$/, '')}\n\n`;
const libSection = (id) => asSection(SNIPPETS[id]);
/** Two current, powerless library sections that are not under test: the structural fingerprint is met. */
const PAIR = `${libSection('claim-citations')}${libSection('temporal-validity')}`;
const doc = (...sections) => `# Rules\n\n${sections.join('')}`;
const languagesSection = (value) => asSection(SNIPPETS.languages.replace('<languages>', value));
/** A section of `id` written by hand (a heading the catalogue knows, a body it does not). */
const handSection = (id, body = 'Ask the owner before anything. A body written by hand.') => `## ${headingOf(id)}\n\n${body}\n\n`;

// ---------------------------------------------------------------------------
// A private copy of the code, with an edited history
// ---------------------------------------------------------------------------

/** The pin of the shipped history, as the adoption module declares it (one line). */
const PIN_SITE = /export const TEXT_HISTORY_SHA256 = '([0-9a-f]{64})';/;
const COPIES = [];
// Best effort: Windows may hold a just-imported module file for a moment; what remains is under the temp root.
after(() => { for (const dir of COPIES) try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left in the temp root */ } });

/**
 * The adoption and discovery modules of a PRIVATE copy of `src/` under a
 * temporary directory, with `contracts/conventions-text-history.json`
 * replaced by the shipped history after `edit`. `repin` (the default) writes
 * the edited file's digest into the copy's pin, as a reviewed regeneration
 * would; `repin: false` leaves the shipped pin — a file edited behind the
 * code's back. `bytes` replaces the file's bytes outright.
 */
async function privateCopy(edit = () => {}, { repin = true, bytes, adoptionSource } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'text-history-copy-'));
  COPIES.push(dir);
  fs.cpSync(path.join(REPO, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'contracts'));
  const h = clone(HISTORY);
  edit(h);
  const text = bytes ?? `${JSON.stringify(h, null, 2)}\n`;
  fs.writeFileSync(path.join(dir, HISTORY_PATH), text);
  const adoptionFile = path.join(dir, 'src', 'helpers', 'conventions-adoption.mjs');
  let source = adoptionSource ?? fs.readFileSync(adoptionFile, 'utf8');
  if (repin && PIN_SITE.test(source)) source = source.replace(PIN_SITE, () => `export const TEXT_HISTORY_SHA256 = '${sha(text.replace(/\r\n/g, '\n'))}';`);
  fs.writeFileSync(adoptionFile, source);
  const adp = await import(pathToFileURL(adoptionFile).href);
  const disc = await import(pathToFileURL(path.join(dir, 'src', 'helpers', 'conventions-discovery.mjs')).href);
  const describeIn = (files) => disc.describeVaultConventions({ observations: observe(files), catalogue, snippets: SNIPPETS, scaffolds: [] });
  const ctx = { catalogue, catalogueVersion: CATALOGUE_VERSION, snippets: SNIPPETS };
  return {
    adp, disc, describe: describeIn,
    evaluate: (files, extra = {}) => adp.evaluateAdoption(describeIn(files), { ...ctx, ...extra }),
    evaluateDescription: (d, extra = {}) => adp.evaluateAdoption(d, { ...ctx, ...extra }),
    select: (files, history) => adp.selectConventionsSource(describeIn(files), history, ctx),
  };
}
const currentDigestOf = (id) => HISTORY.conventions[id].find((e) => e.transition === 'current').comparableSha256;

test('Codex P1 (review of the history) — a REVOKED text is closed on every path: today\'s text too, not only an older one', async () => {
  const copy = await privateCopy((h) => { h.revoked.push({ id: 'source-type', comparableSha256: currentDigestOf('source-type'), reason: 'withdrawn: a test' }); });
  const v = copy.evaluate({ [ROOT]: doc(libSection('source-type'), PAIR) });
  assert.deepEqual([v.state, v.plan, v.reasons], ['not-eligible', null, ['revoked-convention-text']]);
  assert.ok(v.historicalRevisions.some((r) => r.id === 'source-type' && r.transition === 'revoked'), 'reported as a revoked revision');
  // An endorsed one too: the retired bilingual text, revoked.
  const bilingual = verifyLibraryText('bilingual', RETIRED.bilingual, catalogue, SNIPPETS).digest;
  const b = await privateCopy((h) => { h.revoked.push({ id: 'bilingual', comparableSha256: bilingual, reason: 'withdrawn: a test' }); });
  assert.deepEqual(b.evaluate({ [ROOT]: doc(asSection(RETIRED.bilingual), PAIR) }).reasons, ['revoked-convention-text']);
  // Positive control: the same copy machinery, nothing revoked — adoptable.
  assert.equal((await privateCopy()).evaluate({ [ROOT]: doc(libSection('source-type'), PAIR) }).state, 'adoptable');
});

test('Codex P1 variant (second review) — a migration INTO a revoked current text is closed: the file written would be the withdrawn text', async () => {
  // The equivalent path: an older text, proven, whose CURRENT successor text is revoked.
  const older = handSection('source-type', 'An older wording, reviewed as equivalent.');
  const listOlder = (h) => { h.conventions['source-type'].push({ comparableSha256: digestOfSection('source-type', older), first: 'v0.1.0', last: 'v0.1.0', current: false, transition: 'equivalent', note: 'Reviewed 2026-12-19: a test' }); };
  const revokeCurrent = (id) => (h) => { h.revoked.push({ id, comparableSha256: currentDigestOf(id), reason: 'withdrawn: a test' }); };
  const control = await privateCopy(listOlder);
  assert.equal(control.evaluate({ [ROOT]: doc(older, PAIR) }).state, 'adoptable', 'positive control: nothing revoked, the older text migrates');
  const withdrawn = await privateCopy((h) => { listOlder(h); revokeCurrent('source-type')(h); });
  const v = withdrawn.evaluate({ [ROOT]: doc(older, PAIR) });
  assert.deepEqual([v.state, v.plan, v.reasons], ['not-eligible', null, ['revoked-convention-text']]);
  const current = HISTORY.conventions['source-type'].find((e) => e.transition === 'current');
  assert.ok(v.historicalRevisions.some((r) => r.id === 'source-type' && r.first === current.first && r.last === current.last && r.transition === 'revoked'), JSON.stringify(v.historicalRevisions));
  assert.equal(JSON.stringify(v).includes(currentDigestOf('source-type')), false, 'ids and tags only');
  // A vault that does not hold that id is not closed by it.
  assert.equal(withdrawn.evaluate({ [ROOT]: doc(PAIR, libSection('heading-hierarchy')) }).state, 'adoptable', 'another id\'s revocation closes nothing here');
  // The bilingual path: a pristine bilingual section migrates INTO languages — whose current text is revoked.
  const bControl = await privateCopy();
  assert.equal(bControl.evaluate({ [ROOT]: doc(asSection(RETIRED.bilingual), PAIR) }).state, BILINGUAL_MIGRATION_AUTOMATIC ? 'adoptable' : 'not-eligible', 'positive control');
  const bWithdrawn = await privateCopy(revokeCurrent('languages'));
  const b = bWithdrawn.evaluate({ [ROOT]: doc(asSection(RETIRED.bilingual), PAIR) });
  assert.deepEqual([b.state, b.plan, b.reasons], ['not-eligible', null, ['revoked-convention-text']]);
  // And a vault that declares languages itself, with today's (revoked) text: closed the same way.
  assert.deepEqual(bWithdrawn.evaluate({ [ROOT]: doc(languagesSection('fr'), PAIR) }).reasons, ['revoked-convention-text']);
});

test('Codex P1 variant (second review) — an ESTABLISHED canonical file holding a revoked text is not served: established-unverified, selection closed', async () => {
  const files = { [ROOT]: doc(libSection('source-type'), PAIR) };
  const before = await privateCopy();
  const adopted = before.evaluate(files);
  assert.equal(adopted.state, 'adoptable');
  const history = { canonicalEstablished: true, record: adopted.plan.record };
  const after = { [CANONICAL_CONVENTIONS_PATH]: adopted.plan.output.text, [ROOT]: files[ROOT] };
  // Positive control: the same file, nothing revoked — established and served.
  assert.equal(before.evaluate(after, { history }).state, 'established');
  assert.equal(before.select(after, history).mode, 'canonical');
  // Today's source-type text withdrawn: the served file would carry it.
  const withdrawn = await privateCopy((h) => { h.revoked.push({ id: 'source-type', comparableSha256: currentDigestOf('source-type'), reason: 'withdrawn: a test' }); });
  const v = withdrawn.evaluate(after, { history });
  assert.equal(v.state, 'established-unverified');
  assert.ok(v.reasons.includes('revoked-convention-text'), v.reasons.join(', '));
  assert.equal(v.plan, null);
  const s = withdrawn.select(after, history);
  assert.deepEqual([s.mode, s.sources, s.standing], ['closed', [], 'established-unverified']);
  // Another id revoked: this file is still served (the record is stale, never un-established).
  const other = await privateCopy((h) => { h.revoked.push({ id: 'heading-hierarchy', comparableSha256: currentDigestOf('heading-hierarchy'), reason: 'withdrawn: a test' }); });
  assert.equal(other.evaluate(after, { history }).state, 'established');
});

test('Codex P1 (review of the history) — the history is PINNED in code: a file edited behind the code\'s back makes NOTHING adoptable', async () => {
  const edited = handSection('source-type', 'Edited by hand, and slipped into the history as equivalent.');
  const smuggle = (h) => { h.conventions['source-type'].push({ comparableSha256: digestOfSection('source-type', edited), first: 'v0.1.0', last: 'v0.1.0', current: false, transition: 'equivalent', note: 'Reviewed 2026-12-19: a lie' }); };
  const tampered = await privateCopy(smuggle, { repin: false });
  const v = tampered.evaluate({ [ROOT]: doc(edited, PAIR) });
  assert.deepEqual([v.state, v.plan], ['not-eligible', null], v.reasons.join(', '));
  assert.deepEqual(v.reasons, ['text-history-unverified']);
  // Fail closed: not even a vault holding only today's texts is adoptable, and the selection closes.
  const pristine = tampered.evaluate({ [ROOT]: doc(libSection('source-type'), PAIR) });
  assert.deepEqual([pristine.state, pristine.reasons], ['not-eligible', ['text-history-unverified']]);
  assert.deepEqual([tampered.select({ [ROOT]: doc(libSection('source-type'), PAIR) }).mode, tampered.select({ [ROOT]: doc(libSection('source-type'), PAIR) }).standing], ['closed', 'text-history-unverified']);
  // Missing, not JSON, a BOM: the same closed reason.
  for (const [label, bytes] of [['not JSON', '{'], ['a BOM', `\uFEFF${HISTORY_BYTES}`], ['empty', '']]) {
    const c = await privateCopy(undefined, { repin: false, bytes });
    assert.deepEqual(c.evaluate({ [ROOT]: doc(libSection('source-type'), PAIR) }).reasons, ['text-history-unverified'], label);
  }
  // Positive control: the same edit, REVIEWED (the pin moved with the file) — the smuggled text is now proven.
  const reviewed = await privateCopy(smuggle);
  assert.equal(reviewed.evaluate({ [ROOT]: doc(edited, PAIR) }).state, 'adoptable');
});

/** The history with `edit` applied to a deep copy — the generator's `existing` input. */
const withHistory = (edit) => { const h = clone(HISTORY); edit(h); return h; };
const digestOfSection = (id, sectionText) => comparableSectionDigest(id, sectionText.replace(/\n+$/, '\n'));

// ---------------------------------------------------------------------------
// Git, when it is here
// ---------------------------------------------------------------------------

const GIT_ENV = { ...process.env, GIT_TRACE2: '0', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
const git = (args) => execFileSync('git', args, { cwd: REPO, env: GIT_ENV, encoding: 'buffer', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

let released;
/**
 * Every text at every pinned release, by `${id}\t${digest}` → text; or
 * `{skip}` with the reason the release history is not available here.
 */
function releasedTexts() {
  if (released) return released;
  let shallow;
  try { shallow = git(['rev-parse', '--is-shallow-repository']).toString('utf8').trim(); } catch (err) {
    released = { skip: `git is not usable here (${err.code ?? String(err.message).split('\n')[0]}): the release history cannot be read` };
    return released;
  }
  if (shallow !== 'false') { released = { skip: 'this checkout is shallow (as CI checkouts are): the release history is not here' }; return released; }
  const texts = new Map();
  const blobs = new Map();
  for (const { tag, commit } of HISTORY.releases) {
    let at;
    try { at = git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]).toString('utf8').trim(); } catch {
      released = { skip: `pinned release ${tag} is not in this repository (tags not fetched)` };
      return released;
    }
    assert.equal(at, commit, `pinned release ${tag} moved`);
    const listing = git(['ls-tree', '-r', '-z', commit, '--', ...LIBRARY_DIRS]).toString('utf8');
    for (const record of listing.split('\0').filter(Boolean)) {
      const tab = record.indexOf('\t');
      const [, type, blob] = record.slice(0, tab).split(' ');
      const file = record.slice(tab + 1);
      if (type !== 'blob' || !file.endsWith('.md')) continue;
      const id = path.posix.basename(file, '.md');
      if (!blobs.has(blob)) blobs.set(blob, git(['cat-file', 'blob', blob]).toString('utf8'));
      const text = blobs.get(blob);
      const v = verifyLibraryText(id, text, catalogue, SNIPPETS);
      if (v.digest) texts.set(`${id}\t${v.digest}`, { id, text, blob });
    }
  }
  released = { texts, blobs };
  return released;
}

/** The entries of the shipped history that are NOT a current offered text. */
const historicalEntries = () => Object.entries(HISTORY.conventions)
  .flatMap(([id, list]) => list.filter((e) => e.transition !== 'current').map((e) => ({ id, ...e })));

/** What a section of `id` with transition `transition` must give, beside two current sections. */
function expectedFor(id, transition) {
  const retired = Object.hasOwn(RETIRED_ID_MAP, id);
  if (transition === 'equivalent') return { state: 'adoptable' };
  if (transition === 'owner-endorsed' && id === 'bilingual' && BILINGUAL_MIGRATION_AUTOMATIC) return { state: 'adoptable' };
  return { state: 'not-eligible', reasons: ['owner-confirmation-required', retired ? 'retired-convention-text' : 'historical-convention-text'] };
}

// ---------------------------------------------------------------------------
// The shipped file
// ---------------------------------------------------------------------------

test('the shipped history — its form, its revision, its successors; every current text listed as current; no text in it', () => {
  assert.equal(TEXT_HISTORY_PATH, path.join(REPO, HISTORY_PATH), 'the evaluator reads the shipped file');
  assert.equal(HISTORY.format, 1);
  assert.equal(HISTORY.normalisation, COMPARABLE_FORM_REVISION);
  assert.deepEqual(HISTORY.successors, { ...RETIRED_ID_MAP });
  assert.deepEqual(HISTORY.revoked, [], 'nothing is revoked today');
  assert.deepEqual(HISTORY.excluded, [], 'no released text was left out (measured at generation)');
  const tags = HISTORY.releases.map((r) => r.tag);
  assert.equal(new Set(tags).size, tags.length);
  assert.ok(HISTORY.releases.every((r) => /^v\d+\.\d+\.\d+$/.test(r.tag) && /^[0-9a-f]{40}$/.test(r.commit)), 'each release pinned to a commit');
  for (const [id, list] of Object.entries(HISTORY.conventions)) {
    assert.ok(catalogue.some((e) => e.id === id), `${id}: an id of the catalogue`);
    for (const e of list) {
      assert.match(e.comparableSha256, /^[0-9a-f]{64}$/);
      assert.ok(TEXT_TRANSITIONS.includes(e.transition), `${id}: ${e.transition}`);
      if (e.transition === 'owner-endorsed') assert.ok(id === 'bilingual' && /Roland, 2026-12-19/.test(e.note), `${id}: only bilingual is owner-endorsed, with the decision`);
      if (e.transition === 'equivalent') assert.match(e.note, /^Reviewed 2026-12-19: /, `${id}: an equivalence carries its review`);
    }
  }
  // Every current OFFERED text: listed, current, `current`.
  for (const id of Object.keys(SNIPPETS)) {
    const digest = verifyLibraryText(id, SNIPPETS[id], catalogue, SNIPPETS).digest;
    const e = (HISTORY.conventions[id] ?? []).find((x) => x.comparableSha256 === digest);
    assert.deepEqual([e?.current, e?.transition], [true, 'current'], `${id}: the current text`);
  }
  // Every current RETIRED text: listed, current, never `current` (it is not today's text of anything).
  for (const id of Object.keys(RETIRED)) {
    const digest = verifyLibraryText(id, RETIRED[id], catalogue, SNIPPETS).digest;
    const e = (HISTORY.conventions[id] ?? []).find((x) => x.comparableSha256 === digest);
    assert.ok(e && e.current === true && e.transition !== 'current', `${id}: the retired text`);
  }
  // No library text in the file: no line of any snippet longer than 40 characters appears in it.
  for (const text of [...Object.values(SNIPPETS), ...Object.values(RETIRED)]) {
    for (const line of text.split('\n').filter((l) => l.length > 40)) assert.equal(HISTORY_BYTES.includes(line), false);
  }
});

test('Dot B(iv) — no library text ends a line in whitespace: the comparable form folds nothing the library wrote (current texts, and released ones when git is here)', (t) => {
  const offending = (text) => text.split(/\r?\n/).filter((l) => /[ \t]+$/.test(l)).length;
  const current = [...Object.values(SNIPPETS), ...Object.values(RETIRED)];
  assert.equal(current.filter((x) => offending(x) > 0).length, 0, `0/${current.length} current texts`);
  // Positive control: the check sees a hard break, and the generator refuses it.
  assert.equal(offending('a line  \nnext'), 1);
  assert.throws(() => verifyLibraryText('source-type', `${SNIPPETS['source-type']}trailing  \n`, catalogue, SNIPPETS), HistoryBuildError);
  const r = releasedTexts();
  if (r.skip) { t.skip(`released texts not checked: ${r.skip}`); return; }
  const blobs = [...r.blobs.values()];
  assert.equal(blobs.filter((x) => offending(x) > 0).length, 0, `0/${blobs.length} released texts`);
});

// ---------------------------------------------------------------------------
// Reproducibility
// ---------------------------------------------------------------------------

test('regeneration — byte-identical from the git blobs of the pinned releases (skips, with its reason, without the release history)', (t) => {
  const r = releasedTexts();
  if (r.skip) { t.skip(r.skip); return; }
  const { text, report } = buildConventionsTextHistory({ repo: REPO, existing: clone(HISTORY) });
  assert.equal(text, HISTORY_BYTES, 'regenerating gives the committed file, byte for byte');
  assert.equal(report.releasesPinned, HISTORY.releases.length);
  assert.equal(report.excluded, 0);
  // A release not enrolled is not read: regenerating after a future tag, without --enrol, changes nothing.
  const fewer = clone(HISTORY);
  const dropped = fewer.releases.pop();
  const partial = buildConventionsTextHistory({ repo: REPO, existing: fewer });
  assert.ok(partial.report.unpinnedTags.includes(dropped.tag), 'an unpinned tag is reported, not read');
  assert.equal(partial.history.releases.some((x) => x.tag === dropped.tag), false);
});

test('regeneration — a moved or missing pinned tag, a dropped revocation, a missing normalisation fail LOUDLY, never a partial file', (t) => {
  const r = releasedTexts();
  if (r.skip) { t.skip(r.skip); return; }
  const moved = withHistory((h) => { h.releases[0].commit = '0'.repeat(40); });
  assert.throws(() => buildConventionsTextHistory({ repo: REPO, existing: moved }), (e) => e instanceof HistoryBuildError && /MOVED/.test(e.message));
  const missing = withHistory((h) => { h.releases.push({ tag: 'v999.999.999', commit: '1'.repeat(40) }); });
  assert.throws(() => buildConventionsTextHistory({ repo: REPO, existing: missing }), (e) => e instanceof HistoryBuildError && /missing/.test(e.message));
  const revoked = withHistory((h) => { h.revoked.push({ id: 'source-type', comparableSha256: 'f'.repeat(64), reason: 'test' }); });
  assert.throws(() => buildConventionsTextHistory({ repo: REPO, existing: revoked }), (e) => e instanceof HistoryBuildError && /never dropped/.test(e.message));
  const unpinned = withHistory((h) => { h.releases = []; });
  assert.throws(() => buildConventionsTextHistory({ repo: REPO, existing: unpinned }), (e) => e instanceof HistoryBuildError && /--enrol/.test(e.message));
});

test('builder — a text is verified under EACH id it is read under: one blob under two ids is listed for the one it belongs to (Codex, review of the history)', (t) => {
  let version;
  try { version = execFileSync('git', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch { t.skip('git is not installed here'); return; }
  assert.match(version, /git version/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'text-history-twoids-'));
  try {
    const home = path.join(dir, 'home');
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(home);
    fs.mkdirSync(path.join(repo, 'skills', 'conventions', 'snippets'), { recursive: true });
    const env = {
      PATH: process.env.PATH, Path: process.env.Path, SystemRoot: process.env.SystemRoot,
      HOME: home, USERPROFILE: home, HOMEDRIVE: '', HOMEPATH: home,
      GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TRACE2: '0',
    };
    const run = (args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    // The SAME bytes under two names: the claim-citations file sorts first.
    for (const name of ['claim-citations', 'source-type']) fs.writeFileSync(path.join(repo, 'skills', 'conventions', 'snippets', `${name}.md`), SNIPPETS['source-type']);
    run(['init', '-q']);
    run(['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'add', '.']);
    run(['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'fixture']);
    run(['tag', 'v0.0.1']);
    const commit = run(['rev-parse', 'HEAD']).trim();
    const blobs = run(['ls-tree', '-r', 'HEAD']).trim().split('\n').map((l) => l.split(/\s+/)[2]);
    assert.equal(new Set(blobs).size, 1, 'positive control: one blob, two names');
    const { history } = buildConventionsTextHistory({ repo, existing: { releases: [{ tag: 'v0.0.1', commit }], conventions: {}, revoked: [] } });
    const digest = verifyLibraryText('source-type', SNIPPETS['source-type'], catalogue, SNIPPETS).digest;
    const entry = history.conventions['source-type'].find((e) => e.comparableSha256 === digest);
    assert.equal(entry?.first, 'v0.0.1', 'the release that shipped it under source-type is recorded');
    assert.ok(history.excluded.some((e) => e.id === 'claim-citations' && e.first === 'v0.0.1'), 'under claim-citations the same bytes are not that convention');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('the shipped bundle works without git: the evaluator reads the JSON, and no adoption or discovery code can spawn a process', () => {
  for (const rel of ['src/helpers/conventions-adoption.mjs', 'src/helpers/conventions-discovery.mjs']) {
    const source = fs.readFileSync(path.join(REPO, rel), 'utf8');
    assert.equal(/child_process|\bspawn\(|\bexecFile/.test(source), false, rel);
  }
  // In a child process whose PATH holds no git at all.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'text-history-nogit-'));
  try {
    const script = path.join(dir, 'probe.mjs');
    const helpers = pathToFileURL(path.join(REPO, 'src', 'helpers')).href;
    fs.writeFileSync(script, [
      `import { describeVaultConventions, OBSERVATION, SOURCE_PRECEDENCE } from '${helpers}/conventions-discovery.mjs';`,
      `import { evaluateAdoption } from '${helpers}/conventions-adoption.mjs';`,
      `import { loadConventionCatalogue } from '${helpers}/convention-catalogue.mjs';`,
      'import crypto from \'node:crypto\';',
      'import fs from \'node:fs\';',
      'const input = JSON.parse(fs.readFileSync(process.argv[2], \'utf8\'));',
      'const { catalogue } = loadConventionCatalogue();',
      'const value = crypto.createHash(\'sha256\').update(input.text, \'utf8\').digest(\'hex\');',
      'const observations = SOURCE_PRECEDENCE.map((p) => (p === \'CLAUDE.md\' ? { path: p, state: OBSERVATION.PRESENT, content: input.text, digest: { algorithm: \'sha256\', domain: \'text\', value } } : { path: p, state: OBSERVATION.ABSENT }));',
      'const d = describeVaultConventions({ observations, catalogue, snippets: input.snippets, scaffolds: [] });',
      'console.log(evaluateAdoption(d, { catalogue, catalogueVersion: \'x\', snippets: input.snippets }).state);',
    ].join('\n'));
    const text = doc(asSection(RETIRED.bilingual), PAIR);
    const inputFile = path.join(dir, 'input.json');
    fs.writeFileSync(inputFile, JSON.stringify({ text, snippets: SNIPPETS }));
    const out = execFileSync(process.execPath, [script, inputFile], { env: { ...process.env, PATH: dir, Path: dir }, encoding: 'utf8' });
    assert.equal(out.trim(), 'adoptable', 'a pristine bilingual section is proven by the shipped JSON alone');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Historical coverage, through the real released texts
// ---------------------------------------------------------------------------

test('historical coverage — every released text is recognised under its own id and given its transition; one substantive edit, insertion or deletion is not', (t) => {
  const r = releasedTexts();
  if (r.skip) { t.skip(r.skip); return; }
  const entries = historicalEntries();
  let covered = 0;
  for (const e of entries) {
    const found = r.texts.get(`${e.id}\t${e.comparableSha256}`);
    assert.ok(found, `${e.id} ${e.first}..${e.last}: its text is at a pinned release`);
    const want = expectedFor(e.id, e.transition);
    const v = evaluate(describe({ [ROOT]: doc(asSection(found.text), PAIR) }));
    assert.equal(v.state, want.state, `${e.id} ${e.first}..${e.last} (${e.transition}): ${v.reasons.join(', ')}`);
    if (want.reasons) assert.deepEqual(v.reasons, want.reasons, `${e.id} ${e.first}..${e.last}`);
    assert.ok(v.historicalRevisions.some((h) => h.id === e.id && h.first === e.first && h.last === e.last && h.transition === e.transition), `${e.id}: reported, ids and tags only`);
    // Line endings and trailing whitespace are not edits.
    for (const variant of [doc(asSection(found.text), PAIR).replace(/\n/g, '\r\n'), doc(asSection(found.text.replace(/\n/g, '  \n')), PAIR)]) {
      assert.equal(evaluate(describe({ [ROOT]: variant })).state, want.state, `${e.id}: a whitespace variant`);
    }
    // One substantive change of any kind: never proven.
    const lines = found.text.split('\n');
    const m = lines.findIndex((l, i) => i > 2 && l.trim().length > 20 && !l.startsWith('#'));
    assert.ok(m > 0, `${e.id}: a body line to edit`);
    for (const [label, edited] of [
      ['an edit', [...lines.slice(0, m), `${lines[m]} Ask the owner first.`, ...lines.slice(m + 1)]],
      ['an insertion', [...lines.slice(0, m), 'Never translate without permission.', ...lines.slice(m)]],
      ['a deletion', [...lines.slice(0, m), ...lines.slice(m + 1)]],
    ]) {
      const w = evaluate(describe({ [ROOT]: doc(asSection(edited.join('\n')), PAIR) }));
      assert.equal(w.state, 'not-eligible', `${e.id}, ${label}`);
      assert.ok(w.divergentIds.includes(e.id), `${e.id}, ${label}: ${w.reasons.join(', ')}`);
      assert.equal(w.historicalRevisions.some((h) => h.id === e.id), false, `${e.id}, ${label}: not recognised as a released text`);
    }
    covered += 1;
  }
  assert.equal(covered, entries.length, `${covered}/${entries.length} released revisions covered`);
});

test('identity isolation — an unreleased-only text is not listed and waits (from the repository history)', (t) => {
  const r = releasedTexts();
  if (r.skip) { t.skip(r.skip); return; }
  const raw = git(['log', '--format=', '--raw', '--no-abbrev', 'HEAD', '--', ...LIBRARY_DIRS]).toString('utf8');
  const released = new Set(r.blobs.keys());
  const current = new Set(Object.entries(HISTORY.conventions).flatMap(([id, l]) => l.filter((e) => e.current).map((e) => `${id}\t${e.comparableSha256}`)));
  const candidates = new Map();
  for (const line of raw.split('\n')) {
    const m = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]{40}) [AM]\t(.+\.md)$/.exec(line);
    if (m && !released.has(m[1])) candidates.set(m[1], path.posix.basename(m[2], '.md'));
  }
  let checked = 0;
  for (const [blob, id] of candidates) {
    const text = git(['cat-file', 'blob', blob]).toString('utf8');
    const v = verifyLibraryText(id, text, catalogue, SNIPPETS);
    if (!v.digest || current.has(`${id}\t${v.digest}`)) continue;
    assert.equal((HISTORY.conventions[id] ?? []).some((e) => e.comparableSha256 === v.digest), false, `${id} ${blob}: never released, never listed`);
    const w = evaluate(describe({ [ROOT]: doc(asSection(text), PAIR) }));
    assert.equal(w.state, 'not-eligible', `${id} ${blob}`);
    assert.ok(w.divergentIds.includes(id), `${id} ${blob}: ${w.reasons.join(', ')}`);
    checked += 1;
  }
  if (checked === 0) { t.skip('no unreleased-only library text in this history'); return; }
  assert.ok(checked > 0, `${checked}/${candidates.size} unreleased-only texts checked`);
});

// ---------------------------------------------------------------------------
// Identity isolation and revocation, on private copies with an edited (re-pinned) history
// ---------------------------------------------------------------------------

/** A source-type section that is NOT the library's, and its digest. */
const OLD_SOURCE_TYPE = handSection('source-type', 'An older wording of the provenance rule, as some release could have shipped it.');
const OLD_DIGEST = digestOfSection('source-type', OLD_SOURCE_TYPE);
const listUnder = (id, transition, digest = OLD_DIGEST) => (h) => { (h.conventions[id] ??= []).push({ comparableSha256: digest, first: 'v0.1.0', last: 'v0.1.0', current: false, transition, note: 'test' }); };

test('identity isolation — a digest proves a section only under its OWN original id: never another id, never a successor, never a pool', async () => {
  const files = { [ROOT]: doc(OLD_SOURCE_TYPE, PAIR) };
  assert.equal(evaluate(describe(files)).state, 'not-eligible', 'not listed: waits');
  // Positive control: listed under its own id as equivalent, it is proven.
  const own = (await privateCopy(listUnder('source-type', 'equivalent'))).evaluate(files);
  assert.equal(own.state, 'adoptable', own.reasons.join(', '));
  assert.deepEqual(own.historicalRevisions, [{ id: 'source-type', first: 'v0.1.0', last: 'v0.1.0', transition: 'equivalent' }]);
  // The same digest under ANOTHER id, or under EVERY other id: nothing.
  const elsewhere = await privateCopy((h) => { for (const id of Object.keys(h.conventions)) if (id !== 'source-type') listUnder(id, 'equivalent')(h); });
  const w = elsewhere.evaluate(files);
  assert.deepEqual([w.state, w.reasons], ['not-eligible', ['owner-confirmation-required', 'divergent-convention-text']]);
  // A retired section's digest listed under its SUCCESSOR: nothing.
  const bilingual = handSection('bilingual', 'An edited bilingual rule.');
  const bFiles = { [ROOT]: doc(bilingual, PAIR) };
  const bDigest = digestOfSection('bilingual', bilingual);
  const underSuccessor = (await privateCopy(listUnder('languages', 'equivalent', bDigest))).evaluate(bFiles);
  assert.ok(underSuccessor.reasons.includes('retired-convention-text'), underSuccessor.reasons.join(', '));
  assert.equal((await privateCopy(listUnder('bilingual', 'owner-endorsed', bDigest))).evaluate(bFiles).state, 'adoptable', 'positive control: under its own id');
  // A caller cannot hand a history in: an option named so is not read.
  const ignored = evaluate(describe(files), { textHistory: clone(HISTORY) });
  assert.deepEqual([ignored.state, ignored.reasons], ['not-eligible', ['owner-confirmation-required', 'divergent-convention-text']]);
});

test('revocation — a withdrawn text is recognised, reported, and never migrated: not even on confirmation', async () => {
  const files = { [ROOT]: doc(OLD_SOURCE_TYPE, PAIR) };
  const revoked = await privateCopy((h) => { listUnder('source-type', 'equivalent')(h); h.revoked.push({ id: 'source-type', comparableSha256: OLD_DIGEST, reason: 'withdrawn: a test' }); });
  const v = revoked.evaluate(files);
  assert.deepEqual([v.state, v.plan], ['not-eligible', null]);
  assert.deepEqual(v.reasons, ['revoked-convention-text']);
  assert.deepEqual(v.historicalRevisions, [{ id: 'source-type', first: 'v0.1.0', last: 'v0.1.0', transition: 'revoked' }]);
  // Revoked beside a confirmation reason: the revocation closes, nothing is asked.
  assert.deepEqual(revoked.evaluate({ [ROOT]: doc(OLD_SOURCE_TYPE) }).reasons, ['revoked-convention-text']);
  // A revocation of a text the history does not list: not a history of this form — nothing adoptable.
  const dangling = await privateCopy((h) => { h.revoked.push({ id: 'source-type', comparableSha256: OLD_DIGEST, reason: 'x' }); });
  assert.deepEqual(dangling.evaluate(files).reasons, ['text-history-unverified']);
});

test('the history is held to its shape, even when pinned: another normalisation, successors, transition, a duplicate digest — nothing adoptable, selection closed', async () => {
  const files = { [ROOT]: doc(libSection('source-type'), PAIR) };
  assert.equal((await privateCopy()).evaluate(files).state, 'adoptable', 'positive control: a repinned, unedited copy');
  for (const [label, edit] of Object.entries({
    'another comparable form': (h) => { h.normalisation = 'comparable-v0'; },
    'a successor changed': (h) => { h.successors.bilingual = 'source-type'; },
    'a successor dropped': (h) => { delete h.successors['tribu-routing']; },
    'an unknown transition': (h) => { h.conventions['source-type'][0].transition = 'trusted'; },
    'a digest twice': (h) => { h.conventions['source-type'].push({ ...h.conventions['source-type'][0] }); },
    'another format': (h) => { h.format = 2; },
  })) {
    const copy = await privateCopy(edit);
    const v = copy.evaluate(files);
    assert.deepEqual([v.state, v.reasons, v.catalogueVersion], ['not-eligible', ['text-history-unverified'], CATALOGUE_VERSION], label);
    assert.deepEqual([copy.select(files).mode, copy.select(files).standing], ['closed', 'text-history-unverified'], label);
  }
});

// ---------------------------------------------------------------------------
// Normalisation and structure
// ---------------------------------------------------------------------------

test('normalisation — a valid languages value is masked, a malformed one is not; a fenced, renamed or extended section is not the released text', async () => {
  // An OLDER languages text (current wording plus one sentence), listed equivalent under its own id.
  const older = (value) => asSection(SNIPPETS.languages.replace('<languages>', value).replace(/\n*$/, '\n\nAn older closing sentence.\n'));
  const listed = await privateCopy(listUnder('languages', 'equivalent', digestOfSection('languages', older('fr'))));
  for (const value of ['fr', 'en, fr', 'de']) {
    const v = listed.evaluate({ [ROOT]: doc(older(value), PAIR) });
    assert.equal(v.state, 'adoptable', `languages ${value}: ${v.reasons.join(', ')}`);
    assert.deepEqual(v.plan.languages.value, value.split(', '));
  }
  const malformed = listed.evaluate({ [ROOT]: doc(older('fr,, !!'), PAIR) });
  assert.equal(malformed.state, 'not-eligible', malformed.reasons.join(', '));
  // Structure: the released text of source-type, listed equivalent.
  const proven = await privateCopy(listUnder('source-type', 'equivalent'));
  assert.equal(proven.evaluate({ [ROOT]: doc(OLD_SOURCE_TYPE, PAIR) }).state, 'adoptable', 'positive control');
  const fenced = classifyConventionsDocument(doc('```\n', OLD_SOURCE_TYPE, '```\n\n', PAIR), catalogue, { snippets: SNIPPETS });
  assert.equal(fenced.occurrences.some((o) => o.id === 'source-type'), false, 'a fenced heading is no section');
  const renamed = OLD_SOURCE_TYPE.replace(headingOf('source-type'), `${headingOf('source-type')} (ours)`);
  assert.equal(classifyConventionsDocument(doc(renamed, PAIR), catalogue, { snippets: SNIPPETS }).occurrences.some((o) => o.id === 'source-type'), false, 'a changed heading is no section of that id');
  const extended = proven.evaluate({ [ROOT]: doc(`${OLD_SOURCE_TYPE}One more paragraph inside the same section.\n\n`, PAIR) });
  assert.ok(extended.divergentIds.includes('source-type'), `a section running past the released text: ${extended.reasons.join(', ')}`);
  const cut = proven.evaluate({ [ROOT]: doc(`${OLD_SOURCE_TYPE}### A sub-heading\n\nInside the section.\n\n`, PAIR) });
  assert.ok(cut.divergentIds.includes('source-type'), 'a sub-heading moves no boundary: the section is longer');
});

// ---------------------------------------------------------------------------
// Authority
// ---------------------------------------------------------------------------

test('authority — an older text adopts as EXACTLY the file a current vault gets: the old wording is never written', async () => {
  const proven = await privateCopy(listUnder('source-type', 'equivalent'));
  const old = proven.evaluate({ [ROOT]: doc(OLD_SOURCE_TYPE, PAIR) });
  const now = proven.evaluate({ [ROOT]: doc(libSection('source-type'), PAIR) });
  assert.deepEqual([old.state, now.state], ['adoptable', 'adoptable']);
  assert.equal(old.plan.output.text, now.plan.output.text, 'the same generated file');
  assert.equal(old.plan.output.text.includes('An older wording'), false);
  assert.deepEqual(old.plan.diagnostics.divergent.map((x) => x.id), ['source-type'], 'the older section is still said');
});

test('authority — power, fingerprint, duplicates and ambiguity survive: tribu-routing never activates family-routing; bilingual beside a Languages declaration is never automatic', async () => {
  // tribu-routing, pristine (the retired text): recognised, waits for the owner.
  const tribu = evaluate(describe({ [ROOT]: doc(asSection(RETIRED['tribu-routing']), PAIR) }));
  assert.deepEqual([tribu.state, tribu.reasons], ['not-eligible', ['owner-confirmation-required', 'retired-convention-text']]);
  assert.deepEqual(tribu.retiredIds, [{ id: 'tribu-routing', mapsTo: 'family-routing' }]);
  // Even a history that said `equivalent`: family-routing is declared, never approved.
  const tribuDigest = verifyLibraryText('tribu-routing', RETIRED['tribu-routing'], catalogue, SNIPPETS).digest;
  const forced = await privateCopy((h) => { h.conventions['tribu-routing'].find((e) => e.comparableSha256 === tribuDigest).transition = 'equivalent'; });
  const t2 = forced.evaluate({ [ROOT]: doc(asSection(RETIRED['tribu-routing']), PAIR) });
  if (t2.plan) {
    assert.equal(t2.plan.active.includes('family-routing'), false);
    assert.ok(t2.plan.declaredNotApproved.includes('family-routing'));
  } else {
    assert.equal(t2.state, 'not-eligible', t2.reasons.join(', '));
  }
  // bilingual, pristine: automatic (the owner's decision), languages fr, en.
  const bilingual = asSection(RETIRED.bilingual);
  const b = evaluate(describe({ [ROOT]: doc(bilingual, PAIR) }));
  assert.equal(b.state, BILINGUAL_MIGRATION_AUTOMATIC ? 'adoptable' : 'not-eligible', b.reasons.join(', '));
  if (b.plan) {
    assert.ok(b.plan.active.includes('languages'));
    assert.deepEqual(b.plan.languages.value, ['fr', 'en']);
  }
  // Fail closed beside any other Languages declaration — another value, the same one, or two.
  for (const [label, extra] of [['es', languagesSection('es')], ['fr, en', languagesSection('fr, en')], ['two', `${languagesSection('fr')}${languagesSection('en')}`]]) {
    const v = evaluate(describe({ [ROOT]: doc(bilingual, extra, PAIR) }));
    assert.deepEqual([v.state, v.plan], ['not-eligible', null], `bilingual beside Languages ${label}: ${v.reasons.join(', ')}`);
  }
  // Edited bilingual: waits.
  assert.ok(evaluate(describe({ [ROOT]: doc(handSection('bilingual'), PAIR) })).reasons.includes('retired-convention-text'));
  // The fingerprint: a released text alone is ONE convention — the owner's call.
  const eq = await privateCopy(listUnder('source-type', 'equivalent'));
  assert.deepEqual(eq.evaluate({ [ROOT]: doc(OLD_SOURCE_TYPE) }).reasons, ['owner-confirmation-required']);
  // Duplicate declarations: the history changes nothing the merge planner
  // decides. An identical repeat was adoptable before the history existed
  // (measured on 9bebea3, today's text twice): an older text twice behaves as
  // today's text twice — no more, no less.
  const twiceOld = eq.evaluate({ [ROOT]: doc(OLD_SOURCE_TYPE, OLD_SOURCE_TYPE, PAIR) });
  const twiceNow = eq.evaluate({ [ROOT]: doc(libSection('source-type'), libSection('source-type'), PAIR) });
  assert.deepEqual([twiceOld.state, twiceOld.reasons], [twiceNow.state, twiceNow.reasons], 'an older text twice = today\'s text twice');
  assert.equal(twiceOld.plan?.output.text, twiceNow.plan?.output.text);
  // THE MIXED DUPLICATE — ACCEPTED (Codex, review of the history): an older
  // `equivalent` text and today's text under ONE id adopt, because EACH
  // occurrence is proven on its own and the configuration they enable is the
  // same; today's text is written once, the older body still said.
  const mixed = eq.evaluate({ [ROOT]: doc(OLD_SOURCE_TYPE, libSection('source-type'), PAIR) });
  const mixedNoHistory = evaluate(describe({ [ROOT]: doc(handSection('source-type', 'Another body.'), libSection('source-type'), PAIR) }));
  assert.deepEqual(mixed.blockers.map((b) => b.code ?? b), mixedNoHistory.blockers.map((b) => b.code ?? b), 'the same blockers as two bodies without history');
  assert.equal(mixed.state, 'adoptable', mixed.reasons.join(', '));
  assert.deepEqual(mixed.plan.active, twiceNow.plan.active, 'the same configuration');
  assert.equal(mixed.plan.output.text, twiceNow.plan.output.text, 'today\'s text, once');
  assert.equal(mixed.plan.output.text.split(`## ${headingOf('source-type')}`).length - 1, 1, 'one source-type section in the file');
  assert.ok(mixed.plan.diagnostics.divergent.some((x) => x.id === 'source-type'), 'the older body is still said');
  // One of the two NOT proven (edited, or an older text needing the owner): waits.
  assert.equal(mixedNoHistory.state, 'not-eligible', 'positive control: an unproven second body waits');
  const halfProven = (await privateCopy(listUnder('source-type', 'owner-confirmation'))).evaluate({ [ROOT]: doc(OLD_SOURCE_TYPE, libSection('source-type'), PAIR) });
  assert.deepEqual([halfProven.state, halfProven.reasons], ['not-eligible', ['owner-confirmation-required', 'historical-convention-text']]);
});

test('BILINGUAL_MIGRATION_AUTOMATIC — both positions, on a private copy of the code: ON adopts a pristine bilingual, OFF makes it wait', async () => {
  const site = 'export const BILINGUAL_MIGRATION_AUTOMATIC = true;';
  const source = fs.readFileSync(path.join(REPO, 'src', 'helpers', 'conventions-adoption.mjs'), 'utf8');
  assert.equal(source.split(site).length - 1, 1, 'the owner\'s switch is ONE line, ON');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bilingual-switch-'));
  try {
    fs.cpSync(path.join(REPO, 'src'), path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'contracts'));
    fs.copyFileSync(path.join(REPO, HISTORY_PATH), path.join(dir, HISTORY_PATH));
    const copy = path.join(dir, 'src', 'helpers', 'conventions-adoption.mjs');
    fs.writeFileSync(copy, source.replace(site, site.replace('true', 'false')));
    const off = await import(pathToFileURL(copy).href);
    const offDisc = await import(pathToFileURL(path.join(dir, 'src', 'helpers', 'conventions-discovery.mjs')).href);
    assert.equal(off.BILINGUAL_MIGRATION_AUTOMATIC, false);
    const text = doc(asSection(RETIRED.bilingual), PAIR);
    const dOff = offDisc.describeVaultConventions({ observations: observe({ [ROOT]: text }), catalogue, snippets: SNIPPETS, scaffolds: [] });
    const vOff = off.evaluateAdoption(dOff, { catalogue, catalogueVersion: CATALOGUE_VERSION, snippets: SNIPPETS });
    assert.deepEqual([vOff.state, vOff.reasons, vOff.retiredIds], ['not-eligible', ['owner-confirmation-required', 'retired-convention-text'], [{ id: 'bilingual', mapsTo: 'languages' }]]);
    const vOn = evaluate(describe({ [ROOT]: text }));
    assert.equal(vOn.state, 'adoptable', vOn.reasons.join(', '));
    // The switch is bound into the record: a record made under one position is
    // stale under the other — on a vault adoptable under BOTH, so the check runs.
    const both = doc(libSection('source-type'), PAIR);
    const recordOn = evaluate(describe({ [ROOT]: both })).plan.record;
    const dBoth = offDisc.describeVaultConventions({ observations: observe({ [ROOT]: both }), catalogue, snippets: SNIPPETS, scaffolds: [] });
    const ctxOff = { catalogue, catalogueVersion: CATALOGUE_VERSION, snippets: SNIPPETS };
    const fresh = off.evaluateAdoption(dBoth, { ...ctxOff, history: { canonicalEstablished: false, record: off.evaluateAdoption(dBoth, ctxOff).plan.record } });
    assert.equal(fresh.recordCheck.valid, true, 'positive control: the same position');
    const stale = off.evaluateAdoption(dBoth, { ...ctxOff, history: { canonicalEstablished: false, record: recordOn } });
    assert.deepEqual([stale.state, stale.recordCheck.valid, stale.recordCheck.invalidatedBy], ['adoptable', false, ['catalogue-version']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Evidence integrity
// ---------------------------------------------------------------------------

test('evidence integrity — the proof is private evidence: a copy of a description proves nothing, the public output carries no comparable digest, and a history change makes a record stale', async () => {
  const proven = await privateCopy(listUnder('source-type', 'equivalent'));
  const files = { [ROOT]: doc(OLD_SOURCE_TYPE, PAIR) };
  const d = proven.describe(files);
  assert.equal(JSON.stringify(d).includes(OLD_DIGEST), false, 'no comparable digest in the description');
  assert.equal(JSON.stringify(proven.disc.planConventionsMerge(d, { catalogue, catalogueVersion: CATALOGUE_VERSION })).includes(OLD_DIGEST), false, 'nor in the merge plan');
  for (const forged of [clone(d), structuredClone(d), { ...d }]) {
    assert.deepEqual(proven.evaluateDescription(forged).reasons, ['description-unverified']);
  }
  const v = proven.evaluateDescription(d);
  assert.equal(v.state, 'adoptable');
  // The record binds the PINNED digest of the history the copy was given, and the switch.
  const pinned = PIN_SITE.exec(fs.readFileSync(path.join(REPO, 'src', 'helpers', 'conventions-adoption.mjs'), 'utf8'))[1];
  assert.match(v.plan.record.catalogueVersion, /^test-catalogue-1\|text-history:[0-9a-f]{64}\|bilingual-automatic:(true|false)$/);
  assert.notEqual(v.plan.record.catalogueVersion.split('|')[1], `text-history:${pinned}`, 'the copy\'s history, not the shipped one');
  const shipped = evaluate(describe({ [ROOT]: doc(libSection('source-type'), PAIR) }));
  assert.equal(shipped.plan.record.catalogueVersion, `${CATALOGUE_VERSION}|text-history:${pinned}|bilingual-automatic:${BILINGUAL_MIGRATION_AUTOMATIC}`);
  const again = proven.evaluateDescription(d, { history: { canonicalEstablished: false, record: v.plan.record } });
  assert.equal(again.recordCheck.valid, true, 'positive control: the same history');
  // Another reviewed history — one more transition changed — makes the record stale.
  const other = await privateCopy((h) => { listUnder('source-type', 'equivalent')(h); h.conventions['heading-hierarchy'][0].transition = 'equivalent'; });
  const changed = other.evaluate(files, { history: { canonicalEstablished: false, record: v.plan.record } });
  assert.deepEqual([changed.recordCheck.valid, changed.recordCheck.invalidatedBy], [false, ['catalogue-version']]);
  // Even a note changed: the pin covers the whole file.
  const noted = await privateCopy((h) => { listUnder('source-type', 'equivalent')(h); h.conventions['source-type'][0].note = `${h.conventions['source-type'][0].note} (reworded)`; });
  assert.equal(noted.evaluate(files, { history: { canonicalEstablished: false, record: v.plan.record } }).recordCheck.valid, false);
});

test('the pin — TEXT_HISTORY_SHA256 names the shipped file\'s LF bytes; a CRLF checkout reads the same; the generator sees a disagreement', async () => {
  const pinned = PIN_SITE.exec(fs.readFileSync(path.join(REPO, 'src', 'helpers', 'conventions-adoption.mjs'), 'utf8'));
  assert.ok(pinned, 'the pin is ONE literal line');
  assert.equal(TEXT_HISTORY_SHA256, pinned[1]);
  assert.equal(textHistoryDigest(HISTORY_BYTES), TEXT_HISTORY_SHA256, 'the pin names the shipped file');
  assert.equal(textHistoryDigest(HISTORY_BYTES.replace(/\n/g, '\r\n')), TEXT_HISTORY_SHA256, 'CRLF folds to the same digest');
  assert.notEqual(textHistoryDigest(`${HISTORY_BYTES} `), TEXT_HISTORY_SHA256);
  const crlf = await privateCopy(undefined, { repin: false, bytes: HISTORY_BYTES.replace(/\n/g, '\r\n') });
  assert.equal(crlf.evaluate({ [ROOT]: doc(libSection('source-type'), PAIR) }).state, 'adoptable', 'a CRLF checkout of the shipped file is the shipped file');
  // The generator's own check: agreeing, then not.
  assert.deepEqual(pinVerdict(HISTORY_BYTES), { ok: true, digest: TEXT_HISTORY_SHA256 });
  const edited = `${HISTORY_BYTES.slice(0, -1)} \n`;
  const off = pinVerdict(edited);
  assert.equal(off.ok, false);
  assert.ok(off.message.includes(textHistoryDigest(edited)), 'it prints the value to review');
});

// ---------------------------------------------------------------------------
// The fleet
// ---------------------------------------------------------------------------

test('fleet — all 20 sections of the 4 fixtures accounted for, one by one; the shapes and their reasons', () => {
  const fx = 'tests/fixtures/kiviri-os-documentation';
  const names = fs.readdirSync(path.join(REPO, fx)).filter((f) => f.startsWith('CLAUDE.md')).sort();
  // THE FIXTURE IS AN ANONYMISED COPY: a first name, a private path and an
  // address were replaced in it. Measured 2026-12-19: 16 of its 20 sections
  // differ from their nearest released text by that scrubbing ALONE (2 to 16
  // changed words each, all of them the scrubbed values); heading-hierarchy in
  // the decision backup is a real edit (28 changed words); 3 are released
  // texts. A vault file as the router wrote it is what these 16 stand for —
  // which the fixture, by construction, cannot show.
  const scrubbed = 'not-listed:anonymised';
  const four = { 'default-vault-health-check': scrubbed, 'roadmap-discipline': scrubbed, 'wiki-query-first': scrubbed, 'path-disambiguation': scrubbed };
  const expected = {
    'CLAUDE.md': [four, 'not-eligible'],
    'CLAUDE.md.bak-decision-conventions-2026-09-11-160724': [{
      'heading-hierarchy': 'not-listed:edited',
      'source-type': 'listed:equivalent',
      'auto-enrichment': 'listed:owner-confirmation',
      bilingual: 'listed:owner-endorsed',
      ...four,
    }, 'not-eligible'],
    'CLAUDE.md.bak-default-vault-health-check-2026-09-11-1700': [four, 'not-eligible'],
    'CLAUDE.md.bak-wiki-query-first-2026-09-11-1730': [four, 'not-eligible'],
  };
  assert.deepEqual(names, Object.keys(expected).sort());
  let sections = 0;
  let adoptable = 0;
  for (const name of names) {
    const text = fs.readFileSync(path.join(REPO, fx, name), 'utf8').replace(/\r\n/g, '\n');
    const c = classifyConventionsDocument(text, catalogue, { snippets: SNIPPETS });
    const [want, state] = expected[name];
    const got = {};
    for (const o of c.occurrences) {
      const digest = comparableSectionDigest(o.id, text.slice(o.start, o.end));
      const e = (HISTORY.conventions[o.id] ?? []).find((x) => x.comparableSha256 === digest);
      assert.equal(o.bodyMatchesLibrary === true, false, `${name} ${o.id}: no section is today's text`);
      // An unlisted section takes its expected reason only when one is EXPECTED unlisted: never a fallback for a listed one.
      got[o.id] = e ? `listed:${e.transition}` : (String(want[o.id]).startsWith('not-listed') ? want[o.id] : 'not-listed');
      sections += 1;
    }
    assert.deepEqual(got, want, name);
    const v = evaluate(describe({ [DOCS]: text }));
    assert.equal(v.state, state, `${name}: ${v.reasons.join(', ')}`);
    if (v.state === 'adoptable') adoptable += 1;
  }
  assert.equal(sections, 20, `${sections}/20 sections accounted for`);
  assert.equal(adoptable, 0, `${adoptable}/4 shapes adoptable`);
});

// ---------------------------------------------------------------------------
// Compatibility
// ---------------------------------------------------------------------------

test('compatibility — public discovery and merge-plan output are byte-identical to v0.133.0 on the same inputs (skips without the release history)', async (t) => {
  const r = releasedTexts();
  if (r.skip) { t.skip(r.skip); return; }
  let listing;
  try { listing = git(['ls-tree', '-r', '-z', '--name-only', 'refs/tags/v0.133.0', '--', 'src']).toString('utf8'); } catch {
    t.skip('v0.133.0 is not in this repository'); return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-v0133-'));
  try {
    for (const file of listing.split('\0').filter((f) => f.endsWith('.mjs') || f.endsWith('.json'))) {
      fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), git(['show', `refs/tags/v0.133.0:${file}`]));
    }
    const old = await import(pathToFileURL(path.join(dir, 'src', 'helpers', 'conventions-discovery.mjs')).href);
    const fx = 'tests/fixtures/kiviri-os-documentation';
    const inputs = {
      'a pristine file': { [ROOT]: doc(libSection('source-type'), PAIR) },
      'an edited file': { [ROOT]: doc(OLD_SOURCE_TYPE, PAIR) },
      'bilingual': { [ROOT]: doc(asSection(RETIRED.bilingual), PAIR) },
      'tribu-routing': { [ROOT]: doc(asSection(RETIRED['tribu-routing']), PAIR) },
      'CRLF': { [ROOT]: doc(libSection('source-type'), PAIR).replace(/\n/g, '\r\n') },
      'two sources': { [ROOT]: doc(PAIR), [DOCS]: doc(libSection('source-type'), PAIR) },
      'canonical': { [CANONICAL_CONVENTIONS_PATH]: doc(PAIR) },
      ...Object.fromEntries(fs.readdirSync(path.join(REPO, fx)).filter((f) => f.startsWith('CLAUDE.md'))
        .map((f) => [f, { [DOCS]: fs.readFileSync(path.join(REPO, fx, f), 'utf8').replace(/\r\n/g, '\n') }])),
    };
    let same = 0;
    for (const [label, files] of Object.entries(inputs)) {
      const input = { observations: observe(files), catalogue, snippets: SNIPPETS, scaffolds: [] };
      const now = describeVaultConventions(input);
      const then = old.describeVaultConventions(input);
      assert.equal(JSON.stringify(now), JSON.stringify(then), `${label}: the description`);
      const opts = { catalogue, catalogueVersion: CATALOGUE_VERSION };
      assert.equal(JSON.stringify(planConventionsMerge(now, opts)), JSON.stringify(old.planConventionsMerge(then, opts)), `${label}: the merge plan`);
      same += 1;
    }
    assert.equal(same, Object.keys(inputs).length, `${same}/${Object.keys(inputs).length} inputs identical`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

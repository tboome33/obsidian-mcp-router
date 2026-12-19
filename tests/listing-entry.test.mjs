/**
 * The ONE validator of directory-listing names (second release review): the
 * rules, and the same verdict from every reader that uses it — the observer
 * (so `get_vault_rules` and the brief) and the audit.
 *
 * Nothing here touches a vault, a disk or the network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ENTRY_MAX_LENGTH, LISTING_MAX_ENTRIES, LISTING_REFUSALS, immediateChildEntry, validateListing,
  WATCHED_NAMES, WATCHED_PREFIXES, MAX_DECODE_ROUNDS,
} from '../src/helpers/listing-entry.mjs';
import { getVaultRulesTool } from '../src/tools/vault-rules.mjs';
import { loadConventionSnippets } from '../src/tools/install-conventions.mjs';
import { observeOverRest } from '../src/helpers/conventions-observe.mjs';
import { readVaultConventionsOverRest } from '../src/tools/vault-conventions.mjs';

const C = (n) => String.fromCharCode(n);

/** Every name the reviewer's probes used, and the rest of the rule. */
const REJECTED = {
  'a slash inside': 'a/b',
  'two trailing slashes': 'a//',
  'a backslash': 'a\\b',
  // `%` only when percent-decoding gives another reading (coordinator's decision).
  'an encoded dot making CLAUDE.md': 'CLAUDE%2Emd',
  'an encoded slash': 'wiki-meta%2Fconventions.md',
  'an encoded dot-dot': '%2e%2e',
  'an encoded name, other case': 'claude%2EMD',
  'an encoded backup prefix': 'CLAUDE.md%2Ebak-x',
  'an encoded conventions backup': 'conventions%2Emd.bak-2026',
  'an encoded folder name': 'Wiki%2Dmeta',
  'a double encoding': 'CLAUDE%252Emd',
  'an encoded NUL': 'a%00b',
  'a decoding that is not UTF-8': 'a%FFb',
  'an encoded trailing space': 'notes%20',
  NUL: `CLAUDE.md${C(0)}`,
  'a C0 control': `a${C(0x1f)}b`,
  DEL: `a${C(0x7f)}b`,
  'a C1 control': `a${C(0x85)}b`,
  'U+2028': `a${C(0x2028)}b`,
  'U+2029': `a${C(0x2029)}b`,
  'fullwidth solidus': `a${C(0xff0f)}b`,
  'fullwidth reverse solidus': `a${C(0xff3c)}b`,
  'division slash': `a${C(0x2215)}b`,
  'fraction slash': `a${C(0x2044)}b`,
  dot: '.',
  'dot dot': '..',
  'a trailing dot': 'CLAUDE.md.',
  'a trailing space': 'CLAUDE.md ',
  empty: '',
  'a lone slash': '/',
  'too long': 'x'.repeat(ENTRY_MAX_LENGTH + 1),
  'the reviewer\'s 50,000-character backup name': `CLAUDE.md.bak-${'x'.repeat(50000)}`,
};

test('immediateChildEntry: one rule per refusal, and the plain names pass', () => {
  for (const [label, raw] of Object.entries(REJECTED)) assert.equal(immediateChildEntry(raw), null, label);
  for (const raw of [42, null, undefined, {}, ['a']]) assert.equal(immediateChildEntry(raw), null, String(raw));
  // Positive controls.
  assert.deepEqual(immediateChildEntry('CLAUDE.md'), { name: 'CLAUDE.md', dir: false });
  assert.deepEqual(immediateChildEntry('wiki-meta/'), { name: 'wiki-meta', dir: true });
  assert.deepEqual(immediateChildEntry('.obsidian/'), { name: '.obsidian', dir: true });
  assert.deepEqual(immediateChildEntry('Café — notes.md'), { name: 'Café — notes.md', dir: false });
  assert.deepEqual(immediateChildEntry('x'.repeat(ENTRY_MAX_LENGTH)), { name: 'x'.repeat(ENTRY_MAX_LENGTH), dir: false });
});

/** Names holding `%` that are names: no `%XX`, or a decoding that is plain and unwatched. */
const PERCENT_NAMES = ['100% done.md', '50%.md', '%', 'a%zzb.md', 'caf%C3%A9.md', 'report%20final.md', 'Notes%2Dold'];

test('`%` is an ordinary character unless decoding it gives another reading — rule (a) the decoded name fails the rules, rule (b) it is a watched name', () => {
  for (const raw of PERCENT_NAMES) assert.deepEqual(immediateChildEntry(raw), { name: raw, dir: false }, raw);
  // Rule (a) alone: decodes to something no rule accepts.
  for (const raw of ['wiki-meta%2Fconventions.md', '%2e%2e', 'a%00b', 'notes%20', 'a%5Cb']) assert.equal(immediateChildEntry(raw), null, raw);
  // Rule (b) alone: decodes to a plain name the run watches.
  for (const raw of ['CLAUDE%2Emd', 'claude%2EMD', 'CLAUDE.md%2Ebak-x', 'Wiki%2Dmeta', 'Documentatio%6E']) assert.equal(immediateChildEntry(raw), null, raw);
  // The watched list is built from SOURCE_PRECEDENCE, folded.
  assert.deepEqual([...WATCHED_NAMES].sort(), ['claude.md', 'conventions.md', 'documentation', 'wiki-meta']);
  assert.deepEqual([...WATCHED_PREFIXES].sort(), ['claude.md.bak-', 'conventions.md.bak-']);
});

test('release review 3: percent decoding is bounded — at most MAX_DECODE_ROUNDS rounds, linear in the listing\'s characters; a lone surrogate is refused', () => {
  assert.equal(MAX_DECODE_ROUNDS, 2);
  // Two rounds still judge a double encoding; a third level is refused unread.
  assert.equal(immediateChildEntry('CLAUDE%252Emd'), null, 'two rounds: decoded, judged');
  assert.equal(immediateChildEntry('notes%25252Ex.md'), null, 'still a %XX pair after two rounds: ambiguous');
  assert.deepEqual(immediateChildEntry('a%2525b.md'), { name: 'a%2525b.md', dir: false }, 'two rounds leave `a%b.md`: no pair, a name');
  // The reviewer's shape: 2,000 distinct names, each as deeply encoded as the
  // length allows. Counted work, not a clock.
  const deep = (i) => {
    let s = `n${i}%2E`;
    while (s.replace('%', '%25').length <= 250) s = s.replace('%', '%25');
    return s;
  };
  const deepCounters = {};
  const names = Array.from({ length: LISTING_MAX_ENTRIES }, (_, i) => deep(i));
  assert.ok(names.every((n) => (n.match(/25/g) ?? []).length > 70), 'fixture: deeply nested');
  const judged = validateListing(names, { counters: deepCounters });
  assert.equal(judged.code, 'entry-rejected');
  assert.equal(judged.rejected.length, LISTING_MAX_ENTRIES);
  const totalChars = names.reduce((n, s) => n + s.length, 0);
  assert.ok(deepCounters.decodeRounds <= MAX_DECODE_ROUNDS * names.length, `rounds ${deepCounters.decodeRounds}`);
  assert.ok(deepCounters.decodedChars <= MAX_DECODE_ROUNDS * totalChars, `decoded ${deepCounters.decodedChars} of ${totalChars}`);
  // Doubling the listing doubles the work, never more.
  const half = {};
  validateListing(names.slice(0, LISTING_MAX_ENTRIES / 2), { counters: half });
  assert.equal(deepCounters.decodeRounds, 2 * half.decodeRounds);
  // A lone surrogate, high or low; a pair is fine.
  for (const raw of [`a${String.fromCharCode(0xd800)}b`, `a${String.fromCharCode(0xdc00)}`, `${String.fromCharCode(0xdbff)}`]) assert.equal(immediateChildEntry(raw), null, 'lone surrogate');
  assert.deepEqual(immediateChildEntry('note-\u{1F600}.md'), { name: 'note-\u{1F600}.md', dir: false }, 'a surrogate pair is a character');
});

test('validateListing: a rejected entry, a duplicate, too many entries or a non-list is a refusal by a closed code — the passing entries are kept apart', () => {
  assert.deepEqual(validateListing(['CLAUDE.md', 'wiki-meta/']), {
    ok: true, entries: [{ raw: 'CLAUDE.md', name: 'CLAUDE.md', dir: false }, { raw: 'wiki-meta/', name: 'wiki-meta', dir: true }],
  });
  const rejected = validateListing(['CLAUDE.md', `x${C(0)}`]);
  assert.deepEqual([rejected.ok, rejected.code, rejected.entries.map((e) => e.raw), rejected.rejected.length], [false, 'entry-rejected', ['CLAUDE.md'], 1]);
  const dup = validateListing(['a.md', 'a.md']);
  assert.deepEqual([dup.ok, dup.code, dup.entries.length], [false, 'duplicate-entry', 1]);
  assert.equal(validateListing({ files: [] }).code, 'not-a-list');
  assert.equal(validateListing(Array.from({ length: LISTING_MAX_ENTRIES + 1 }, (_, i) => `n${i}`)).code, 'too-many-entries');
  assert.equal(validateListing(Array.from({ length: LISTING_MAX_ENTRIES }, (_, i) => `n${i}`)).ok, true, 'positive control: at the bound');
  assert.deepEqual([...LISTING_REFUSALS].sort(), ['duplicate-entry', 'entry-rejected', 'not-a-list', 'too-many-entries']);
});

// --- one verdict from every reader -------------------------------------------

const authoritative = (content) => ({ content, status: 200, redirected: false, contentRange: null, finalUrlMatches: true });
const notFound = () => Object.assign(new Error('404'), { status: 404, kind: 'not_found', code: undefined });

/** A vault holding NO conventions file, whose root listing is `root`. */
function emptyVault(root) {
  const requests = [];
  return {
    requests,
    observer: {
      getFile: async (rel) => { requests.push(rel); throw notFound(); },
      listFiles: async (dir) => { requests.push(`list:${dir}`); if (dir === '') return root; throw notFound(); },
    },
    audit: {
      getFileContentStrict: async (_v, rel) => { requests.push(rel); throw notFound(); },
      listFilesIn: async (_v, dir) => { requests.push(`list:${dir}`); if (dir === '') return { files: root }; throw notFound(); },
    },
  };
}

test('ONE verdict: a listing with a rejected entry establishes no absence — in the observer and in the audit alike', async () => {
  for (const [label, raw] of Object.entries(REJECTED)) {
    const v = emptyVault(['notes.md', raw]);
    const obs = await observeOverRest(v.observer, { paths: ['CLAUDE.md'] });
    assert.equal(obs[0].state, 'inaccessible', `${label}: the observer confirms nothing`);
    const a = await readVaultConventionsOverRest({ name: 'v' }, v.audit);
    assert.ok(a.unreadableLocations.some((u) => u.path === '/' && u.code === 'listing-rejected'), `${label}: the audit sees no folder: ${JSON.stringify(a.unreadableLocations)}`);
    // (Names of one or two characters — `/`, `.` — are in any result's paths.)
    if (raw.length > 2) assert.equal(JSON.stringify(a).includes(raw), false, `${label}: never echoed`);
  }
  // Positive control: the same vault with plain names — absent, and complete.
  const v = emptyVault(['notes.md', 'wiki/']);
  assert.equal((await observeOverRest(v.observer, { paths: ['CLAUDE.md'] }))[0].state, 'absent');
  assert.deepEqual((await readVaultConventionsOverRest({ name: 'v' }, v.audit)).unreadableLocations, []);
});

test('ONE verdict: a candidate listed in another case, or in two spellings — the observer withholds, and the audit says case-collision', async () => {
  for (const root of [['claude.md'], ['CLAUDE.md', 'claude.md'], ['Claude.MD']]) {
    const files = Object.fromEntries(root.map((n) => [n, '# x\n']));
    const observer = {
      getFile: async (rel) => { if (rel in files) return authoritative(files[rel]); throw notFound(); },
      listFiles: async (dir) => { if (dir === '') return root; throw notFound(); },
    };
    const obs = await observeOverRest(observer, { paths: ['CLAUDE.md'] });
    assert.equal(obs[0].state, 'inaccessible', `${root}: the observer`);
    const audit = {
      getFileContentStrict: async (_v, rel) => { if (rel in files) return authoritative(files[rel]); throw notFound(); },
      listFilesIn: async (_v, dir) => { if (dir === '') return { files: root }; throw notFound(); },
    };
    const a = await readVaultConventionsOverRest({ name: 'v' }, audit);
    assert.deepEqual(a.unreadableLocations, [{ path: 'CLAUDE.md', code: 'case-collision' }], String(root));
    assert.deepEqual(a.candidates, []);
  }
});

test('through get_vault_rules: "100% done.md" and "50%.md" keep the listing authoritative (complete: true); an ambiguous encoded name withholds', async () => {
  const LIB = Object.fromEntries(loadConventionSnippets().map((s) => [s.id, s.text]));
  const rulesWith = async (root) => {
    const files = { 'CLAUDE.md': LIB['source-type'] };
    const deps = {
      getFileContentStrict: async (_v, p) => { if (p in files) return authoritative(files[p]); throw notFound(); },
      listFilesIn: async (_v, dir) => { if (dir === '') return { files: root }; throw notFound(); },
    };
    return getVaultRulesTool({ resolveVault: () => ({ name: 'v' }) }, { vault: 'v' }, deps);
  };
  const plain = await rulesWith(['CLAUDE.md', '100% done.md', '50%.md', 'notes/']);
  assert.equal(plain.complete, true, plain.warnings.join('\n'));
  assert.deepEqual(plain.enabled.map((e) => e.id), ['source-type']);
  for (const ambiguous of ['CLAUDE%2Emd', 'wiki-meta%2Fconventions.md', '%2e%2e', 'claude%2EMD', 'CLAUDE.md%2Ebak-x']) {
    const r = await rulesWith(['CLAUDE.md', ambiguous]);
    assert.equal(r.complete, false, ambiguous);
    assert.deepEqual(r.enabled, [], `${ambiguous}: withheld`);
  }
});

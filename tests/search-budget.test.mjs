/**
 * Phase 3 of the RTK borrowings — a size budget for plain-search responses.
 *
 * The incident shape is measured, not invented: one search of ONE vault
 * matched 8 notes and returned 16 439 match positions (1 197 876 bytes),
 * because the REST search returns every occurrence of every query word. The
 * fixtures below reproduce that shape: few files, very many positions.
 *
 * Sizes on the wire are measured through the router's own `wrapResult`, with
 * click-to-open links ACTIVE (a declared `insecurePort`): Codex's first review
 * showed an estimate of 39 325 characters serialising to 61 551 once links
 * were added, and a suite whose vaults had no links could not see it.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  cutToBudget,
  describeBudget,
  searchBudgetRefusal,
  resolveBudgetOptions,
  fileCost,
  canonicalText,
  CANONICAL_MAX_DEPTH,
  pagingOrder,
  DEFAULT_MAX_RESPONSE_CHARS,
  DEFAULT_MAX_MATCHES_PER_FILE,
  OVER_REASONS,
} from '../src/helpers/search-budget.mjs';
import { search, searchArgsRefusal } from '../src/tools/search.mjs';
import { wireTextOf } from '../src/helpers/sanitize.mjs';

// RTK phase 1: `fileCost` is what one more entry adds to a compact JSON list
// (its text and one comma) — the cost the packer charges callers that do not
// measure. Checked as that growth, not as a formula.
test('fileCost is the growth of a compact JSON list by one more entry', () => {
  const head = { filename: 'h.md', matches: [{ context: 'x' }] };
  for (const entry of [
    { filename: 'a.md', matches: [{ context: 'line one\nline two', match: { start: 0, end: 2 } }] },
    { filename: 'b "q".md', matches: [] },
    { filename: 'c.md', score: -1, matches: [{ context: { path: 'wiki/x.md' } }, { context: '' }] },
  ]) {
    const growth = JSON.stringify([head, entry]).length - JSON.stringify([head]).length;
    assert.equal(fileCost(entry), growth, entry.filename);
  }
});
import { collectClickToOpenLinks } from '../src/helpers/click-to-open-walker.mjs';
import { _internals } from '../src/index.mjs';

const CTX = 'x'.repeat(100);
const MAX = DEFAULT_MAX_RESPONSE_CHARS;

function file(name, positions, { ctx = CTX } = {}) {
  return {
    filename: name,
    score: -1,
    matches: Array.from({ length: positions }, (_, i) => ({ match: { start: i, end: i + 2, source: 'content' }, context: `${i}:${ctx}` })),
  };
}

const onWire = async (result) => (await _internals.wrapResult(Promise.resolve(result))).content[0].text;
const cut = (entries, o = {}) => cutToBudget(entries, { target: MAX, maxMatchesPerFile: DEFAULT_MAX_MATCHES_PER_FILE, ...o });

describe('cutToBudget — the incident shape', () => {
  const big = Array.from({ length: 8 }, (_, i) => file(`n${i}.md`, [10192, 1083, 2000, 900, 1200, 600, 300, 164][i]));
  const entries = [{ vault: 'a', matches: big }];
  const positions = big.reduce((s, f) => s + f.matches.length, 0);

  test('positive control: uncut, the fixture is far over the budget', () => {
    assert.equal(positions, 16439);
    assert.ok(JSON.stringify(entries, null, 2).length > 10 * MAX);
  });

  test('every file is still shown, each with its first positions, unchanged', () => {
    const r = cut(entries);
    const [e] = r.entries;
    assert.equal(e.matches.length, 8, 'the 8 matching files are all named');
    e.matches.forEach((f, i) => {
      assert.equal(f.matches.length, DEFAULT_MAX_MATCHES_PER_FILE);
      assert.equal(f.matchesOmitted, big[i].matches.length - DEFAULT_MAX_MATCHES_PER_FILE);
      // The kept positions are the REST objects themselves, unshortened.
      assert.deepEqual(f.matches, big[i].matches.slice(0, DEFAULT_MAX_MATCHES_PER_FILE));
    });
    assert.equal(r.counts.matchPositionsOmitted, positions - 8 * DEFAULT_MAX_MATCHES_PER_FILE);
    assert.equal(r.counts.filesNotShown, 0);
  });

  test('the input is not mutated', () => {
    cut(entries);
    assert.equal(big[0].matches.length, 10192);
    assert.equal(Object.hasOwn(big[0], 'matchesOmitted'), false);
  });

  test('maxMatchesPerFile 0 keeps every position: files are cut instead', () => {
    // A copy taken BEFORE the cut: comparing with `big` itself let a cut that
    // shortened the input array in place pass (Fable, phase-1 review).
    const before = structuredClone(big);
    const r = cut(entries, { maxMatchesPerFile: 0 });
    assert.ok(r.shown[0] >= 1 && r.shown[0] < 8);
    for (const f of r.entries[0].matches) assert.equal(Object.hasOwn(f, 'matchesOmitted'), false);
    // Every position of every shown file, not merely no `matchesOmitted`
    // (dropping the last one passed the line above — Codex, phase-1 review).
    r.entries[0].matches.forEach((f, i) => assert.deepEqual(f.matches, before[i].matches, f.filename));
    assert.deepEqual(big, before, 'the input is not changed (positions, score, every field)');
  });
});

describe('cutToBudget — files, shared across vaults', () => {
  const many = (prefix, n, ctx = 'y'.repeat(1500)) => Array.from({ length: n }, (_, i) => file(`${prefix}${String(i).padStart(3, '0')}.md`, 3, { ctx }));

  test('two vaults share the budget rank by rank instead of the first taking it all', () => {
    const r = cut([{ vault: 'a', matches: many('a', 60) }, { vault: 'b', matches: many('b', 60) }]);
    assert.ok(r.shown[0] > 0 && r.shown[1] > 0);
    assert.ok(Math.abs(r.shown[0] - r.shown[1]) <= 1, `${r.shown}`);
    assert.equal(r.counts.filesShown + r.counts.filesNotShown, 120);
  });

  test('a vault stops at its first file that does not fit: what it shows is a contiguous run', () => {
    // Two vaults, so the loop keeps going after vault a meets its misfit: with
    // one vault the loop ends at the first rank nobody fills, and a missing
    // stop would be invisible (mutation M11 survived that fixture).
    const small = (n) => file(n, 1);
    const huge = file('huge.md', 1, { ctx: 'z'.repeat(5000) });
    const target = fileCost(small('a0.md')) * 4; // room for four small files, never the huge one
    const r = cutToBudget([
      { vault: 'a', matches: [small('a0.md'), huge, small('a2.md'), small('a3.md')] },
      { vault: 'b', matches: ['b0.md', 'b1.md', 'b2.md', 'b3.md', 'b4.md'].map(small) },
    ], { target, maxMatchesPerFile: 5 });
    assert.deepEqual(r.entries[0].matches.map((f) => f.filename), ['a0.md'], 'a2 must not be shown past the unshown huge file');
    assert.deepEqual(r.entries[1].matches.map((f) => f.filename), ['b0.md', 'b1.md', 'b2.md']);
  });

  test('a vault with few results leaves its share to the others', () => {
    const r = cut([{ vault: 'a', matches: many('a', 2) }, { vault: 'b', matches: many('b', 60) }]);
    assert.equal(r.shown[0], 2);
    assert.ok(r.shown[1] > 2);
  });

  test('errors are never budgeted and never dropped', () => {
    const err = { vault: 'down', error: 'connect ECONNREFUSED' };
    const r = cut([{ vault: 'a', matches: many('a', 60) }, err]);
    assert.equal(r.entries[1], err);
  });

  test('the first file is admitted even when alone it exceeds the target', () => {
    const r = cut([{ vault: 'a', matches: [file('huge.md', 2, { ctx: 'z'.repeat(50_000) }), file('b.md', 1)] }]);
    assert.deepEqual(r.entries[0].matches.map((f) => f.filename), ['huge.md']);
  });

  test('matchPositionsOmitted counts the shown files only', () => {
    const r = cut([{ vault: 'a', matches: [file('a.md', 9, { ctx: 'y'.repeat(30_000) }), file('b.md', 9, { ctx: 'y'.repeat(30_000) })] }], { maxMatchesPerFile: 1 });
    assert.equal(r.shown[0], 1);
    assert.equal(r.counts.matchPositionsOmitted, 8);
  });
});

describe('describeBudget — the note claims only what happened', () => {
  const base = { maxResponseChars: 100, maxMatchesPerFile: 5, multiVault: false };
  test('over the budget: says so, and claims no omission that did not happen', () => {
    const b = describeBudget({ ...base, responseChars: 500, counts: { filesShown: 1, filesNotShown: 0, matchPositionsOmitted: 0, cutVaults: [] } });
    assert.equal(b.overBudget, true);
    assert.match(b.note, /OVER the 100 budget/);
    assert.doesNotMatch(b.note, /were not shown|were left out|cut to stay under/);
  });
  test('under the budget: no overBudget flag', () => {
    const b = describeBudget({ ...base, responseChars: 90, counts: { filesShown: 1, filesNotShown: 3, matchPositionsOmitted: 0, cutVaults: ['a'] } });
    assert.equal(Object.hasOwn(b, 'overBudget'), false);
    assert.match(b.note, /3 matching file\(s\) were not shown/);
  });
});

describe('argument refusals', () => {
  test('defaults', () => {
    assert.deepEqual(resolveBudgetOptions({}), { maxResponseChars: 40_000, maxMatchesPerFile: 5, fileOffset: 0 });
  });
  for (const bad of [-1, 1.5, '10', null, NaN, true]) {
    test(`refuses ${typeof bad === 'number' && Number.isNaN(bad) ? 'NaN' : JSON.stringify(bad)}`, () => {
      for (const k of ['maxResponseChars', 'maxMatchesPerFile', 'fileOffset']) {
        const err = searchArgsRefusal({ vault: 'a', query: 'q', [k]: bad });
        assert.ok(err, k);
        assert.equal(err.code, 'ERR_SEARCH_BAD_ARGUMENT');
      }
    });
  }
  test('fileOffset with a selector is refused; with a name it is not', () => {
    assert.match(searchArgsRefusal({ vault: '@bound', fileOffset: 2 }).message, /applies to one vault/);
    assert.match(searchArgsRefusal({ vault: '*', fileOffset: 2 }).message, /applies to one vault/);
    assert.equal(searchArgsRefusal({ vault: 'a', query: 'q', fileOffset: 2 }), null);
  });
  test('an empty query is refused by the same early check (no vault contacted for it either)', () => {
    for (const query of ['', undefined]) {
      const err = searchArgsRefusal({ vault: 'a', query });
      assert.match(err.message, /Missing required argument: query/);
      assert.equal(err.code, 'ERR_SEARCH_BAD_ARGUMENT');
    }
    assert.equal(searchBudgetRefusal({ vault: '@bound', fileOffset: 0 }, () => true)?.code, 'ERR_SEARCH_BAD_ARGUMENT', 'review 8: present, zero included');
  });
});

// ---------------------------------------------------------------------------
// Through the tool, against fake REST vaults, links active
// ---------------------------------------------------------------------------

const servers = [];
after(() => Promise.all(servers.map((s) => new Promise((r) => s.close(r)))));

async function fakeVault(name, answer, { links = true, port = 27999 } = {}) {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url.startsWith('/search/simple')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(answer));
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return { name, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true, ...(links ? { insecurePort: port } : {}) };
}

/** A vault answering a raw body — for JSON too deep for JSON.stringify to write. */
async function rawVault(name, body, { port } = {}) {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(body); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return { name, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true, ...(port ? { insecurePort: port } : {}) };
}

async function closedVault(name) {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return { name, baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', timeoutMs: 3000, remote: true, insecurePort: 27999 };
}

function registryOf(vaults, binding = null) {
  return {
    vaults,
    workspaceBinding: binding,
    resolveVault(n) {
      // An omitted or empty name resolves to the default, as in the registry.
      const v = n === undefined || n === '' ? vaults[0] : vaults.find((x) => x.name === n);
      if (!v) throw new Error(`unknown vault ${n}`);
      return v;
    },
  };
}

describe('search tool — below the budget nothing changes', () => {
  test('one vault: the legacy response, links included, key for key', async () => {
    const answer = [file('a.md', 2), file('b.md', 1)];
    const v = await fakeVault('a', answer);
    const r = await search(registryOf([v]), { vault: 'a', query: 'q' });
    const legacy = { vault: 'a', query: 'q', contextLength: 100, matches: answer, ...collectClickToOpenLinks(v, answer) };
    assert.ok(legacy.clickToOpenLinks, 'positive control: links are active in this fixture');
    assert.equal(await onWire(r), await onWire(legacy));
  });

  test('"@bound": the legacy entries, links included, and no budget field', async () => {
    // Two ports: a link depends on its vault only through the port, so with
    // one port for both the links could be built with the wrong vault
    // unseen (Fable, phase-1 review).
    const vaults = [await fakeVault('p', [file('p.md', 2)], { port: 27999 }), await fakeVault('s', [file('s.md', 2)], { port: 27998 })];
    const r = await search(registryOf(vaults, { vault: 'p', also: ['s'] }), { vault: '@bound', query: 'q' });
    assert.equal(Object.hasOwn(r, 'budget'), false);
    // Both vaults, in order: dropping one passed the per-entry checks below
    // (Codex, phase-1 review 7).
    assert.deepEqual(r.perVault.map((e) => e.vault), ['p', 's']);
    for (const e of r.perVault) assert.deepEqual(Object.keys(e), ['vault', 'matches', 'clickToOpenLinks']);
    // The links themselves, not only their key (an empty map passed the line
    // above — Codex, phase-1 review).
    const byName = Object.fromEntries(vaults.map((v) => [v.name, v]));
    for (const e of r.perVault) {
      const expected = collectClickToOpenLinks(byName[e.vault], e.matches).clickToOpenLinks;
      assert.ok(Object.keys(expected).length >= 1, 'positive control: this vault has a link');
      assert.deepEqual(e.clickToOpenLinks, expected, e.vault);
    }
    assert.match(r.perVault.find((e) => e.vault === 's').clickToOpenLinks['s.md'], /:27998\//, 'positive control: the second vault has its own port');
  });

  test('a link that cannot be built fails ITS vault only, as before the budget', async () => {
    // A lone surrogate makes encodeURIComponent throw "URI malformed".
    const vaults = [await fakeVault('p', [file('ok.md', 1)]), await fakeVault('s', [file('bad\uD800.md', 1)])];
    const r = await search(registryOf(vaults, { vault: 'p', also: ['s'] }), { vault: '@bound', query: 'q' });
    const byName = Object.fromEntries(r.perVault.map((e) => [e.vault, e]));
    assert.equal(byName.p.matches.length, 1);
    assert.match(byName.s.error, /URI malformed/);
    assert.ok(r.unanswered.some((u) => u.vault === 's'));
  });
});

describe('search tool — above the budget, measured on the wire', () => {
  test('Codex\'s case: 120 long non-Latin paths with links stay under the budget on the wire', async () => {
    const longName = (i) => `wiki/${'日本語のノート'.repeat(9)}/${String(i).padStart(3, '0')}.md`;
    const answer = Array.from({ length: 120 }, (_, i) => file(longName(i), 1));
    const v = await fakeVault('a', answer);
    const r = await search(registryOf([v]), { vault: 'a', query: 'q' });
    const text = await onWire(r);
    assert.ok(text.length <= MAX, `${text.length} > ${MAX}`);
    assert.ok(r.truncated && r.budget.filesNotShown > 0);
    assert.equal(r.budget.responseChars, text.length);
    // Links only for what is shown.
    assert.deepEqual(Object.keys(r.clickToOpenLinks).sort(), r.matches.map((f) => f.filename).sort());
  });

  test('pages: continueWith (plus the query) fetches every file once, in order, each page under the budget, options carried', async () => {
    // At least three pages: with two, a continuation that forgets its own
    // offset still lands right (mutation M3 survived a two-page fixture).
    const answer = Array.from({ length: 120 }, (_, i) => file(`n${String(i).padStart(3, '0')}.md`, 300, { ctx: 'v'.repeat(400) }));
    const reg = registryOf([await fakeVault('a', answer)]);
    const seen = [];
    let args = { vault: 'a', query: 'q', maxMatchesPerFile: 2 };
    let pages = 1;
    for (; ; pages += 1) {
      assert.ok(pages < 50, 'no progress');
      const r = await search(reg, args);
      assert.ok((await onWire(r)).length <= MAX);
      for (const f of r.matches) assert.ok(f.matches.length <= 2, 'maxMatchesPerFile was not carried to this page');
      seen.push(...r.matches.map((f) => f.filename));
      if (!r.truncated) break;
      const next = r.truncated.continueWith;
      assert.equal(Object.hasOwn(next, 'query'), false, 'the query is never echoed into a replayable argument');
      assert.equal(next.maxMatchesPerFile, 2);
      args = { ...next, query: 'q' };
    }
    assert.ok(pages >= 3, `only ${pages} page(s): the fixture does not exercise a continued offset`);
    assert.deepEqual(seen, answer.map((f) => f.filename));
  });

  test('"@bound": one budget for both vaults, a dead vault still reported, the whole under the budget', async () => {
    const big = (p) => Array.from({ length: 40 }, (_, i) => file(`${p}${i}.md`, 50, { ctx: 'u'.repeat(800) }));
    const vaults = [await fakeVault('p', big('p')), await fakeVault('s', big('s')), await closedVault('dead')];
    const r = await search(registryOf(vaults, { vault: 'p', also: ['s', 'dead'] }), { vault: '@bound', query: 'q' });
    const byName = Object.fromEntries(r.perVault.map((e) => [e.vault, e]));
    assert.ok(byName.p.matches.length > 0 && byName.s.matches.length > 0);
    assert.equal(byName.p.truncated.continueWith.vault, 'p');
    assert.equal(byName.s.truncated.continueWith.vault, 's');
    assert.equal(typeof byName.dead.error, 'string');
    assert.ok(r.unanswered.some((u) => u.vault === 'dead'), 'the gap is still reported');
    assert.ok((await onWire(r)).length <= MAX);
  });

  test('two vaults of one name: the second is never offered a call that would reach the first', async () => {
    const files = (p) => Array.from({ length: 60 }, (_, i) => file(`${p}${i}.md`, 3, { ctx: 'y'.repeat(1500) }));
    const vaults = [await fakeVault('d', files('a')), await fakeVault('d', files('b'))];
    const r = await search(registryOf(vaults), { vault: '*', query: 'q' });
    const [first, second] = r.perVault;
    assert.equal(first.truncated.continueWith.vault, 'd');
    assert.equal(second.truncated.continueWith, null);
    assert.match(second.truncated.continueNote, /same name/);
  });

  test('a first file alone over the budget is shown whole, and the response says it is OVER', async () => {
    const v = await fakeVault('a', [file('huge.md', 1, { ctx: 'z'.repeat(60_000) })]);
    const r = await search(registryOf([v]), { vault: 'a', query: 'q' });
    assert.equal(r.matches.length, 1);
    assert.equal(r.matches[0].matches[0].context.length, 60_002, 'never sliced');
    assert.equal(r.budget.overBudget, true);
    assert.equal(r.budget.filesNotShown, 0);
    assert.doesNotMatch(r.budget.note, /were not shown/);
  });

  test('maxResponseChars 0: no budget, whatever the size', async () => {
    const answer = [file('a.md', 3000)];
    const r = await search(registryOf([await fakeVault('a', answer)]), { vault: 'a', query: 'q', maxResponseChars: 0 });
    assert.equal(r.matches[0].matches.length, 3000);
    assert.equal(Object.hasOwn(r, 'budget'), false);
  });

  test('refusals reach no vault: fileOffset on "@bound", a malformed number', async () => {
    // An OPEN vault that counts its calls: with a closed one a refusal sent
    // after contacting the vault still matched (Codex, phase-1 review 7).
    let calls = 0;
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => { calls += 1; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('[]'); });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    const p = { name: 'p', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true };
    const reg = registryOf([p], { vault: 'p', also: [] });
    await assert.rejects(() => search(reg, { vault: '@bound', query: 'q', fileOffset: 3 }), /fileOffset applies to one vault/);
    await assert.rejects(() => search(reg, { vault: 'p', query: 'q', maxResponseChars: -5 }), /whole number/);
    assert.equal(calls, 0, 'no vault was contacted');
    await search(reg, { vault: 'p', query: 'q' });
    assert.equal(calls, 1, 'positive control: this vault counts the calls it gets');
  });
});

describe('search tool — Codex review 2, each finding reproduced', () => {
  const bigFiles = (p, n = 60) => Array.from({ length: n }, (_, i) => file(`${p}${i}.md`, 3, { ctx: 'y'.repeat(1500) }));

  test('a name the sanitiser alters is never offered as a next-page argument', async () => {
    const v = await fakeVault('<env>', bigFiles('a'));
    const r = await search(registryOf([v]), { vault: '<env>', query: 'q' });
    assert.equal(r.truncated.continueWith, null);
    assert.match(r.truncated.continueNote, /sanitiser/);
  });

  test('a vault registered under a reserved selector name is never offered as a next-page argument', async () => {
    const vaults = [await fakeVault('@bound', bigFiles('a')), await fakeVault('b', bigFiles('b'))];
    const r = await search(registryOf(vaults), { vault: '*', query: 'q' });
    const byName = Object.fromEntries(r.perVault.map((e) => [e.vault, e]));
    assert.equal(byName['@bound'].truncated.continueWith, null);
    assert.match(byName['@bound'].truncated.continueNote, /reserved name/);
    assert.equal(byName.b.truncated.continueWith.vault, 'b', 'positive control: an ordinary name round-trips');
  });

  test('the budget measures the SANITISED text: neutralised tags cannot push the sent text over', async () => {
    const answer = Array.from({ length: 30 }, (_, i) => file(`t${i}.md`, 1, { ctx: '<system-reminder'.repeat(100) }));
    const r = await search(registryOf([await fakeVault('a', answer)]), { vault: 'a', query: 'q' });
    const text = await onWire(r);
    assert.ok(text.length <= MAX, `${text.length}`);
    assert.equal(r.budget.responseChars, text.length, 'responseChars is the size actually sent');
  });

  test('U+2028 separators (turned into escaped newlines) cannot push the sent text over', async () => {
    const answer = Array.from({ length: 30 }, (_, i) => file(`u${i}.md`, 1, { ctx: ' '.repeat(1500) }));
    const r = await search(registryOf([await fakeVault('a', answer)]), { vault: 'a', query: 'q' });
    assert.ok((await onWire(r)).length <= MAX);
  });

  test('a response that fits once sanitised is not cut (control bytes the sanitiser strips)', async () => {
    const answer = [file('a.md', 1, { ctx: '\u0001'.repeat(45_000) }), file('b.md', 1)];
    const r = await search(registryOf([await fakeVault('a', answer)]), { vault: 'a', query: 'q' });
    assert.equal(Object.hasOwn(r, 'budget'), false);
    assert.equal(r.matches.length, 2);
  });

  test('no plateau: 16 long-named files and a huge 17th still end under the budget', async () => {
    const answer = [
      ...Array.from({ length: 16 }, (_, i) => file(`x${i}${'日'.repeat(210)}.md`, 1)),
      // Named to sort LAST: every file here has the same score, and a cut
      // answer is paged by score then name (review 6) — as `huge.md` it would
      // be paged first and, a vault showing a contiguous run, block the rest.
      file('zz-huge.md', 1, { ctx: 'h'.repeat(50_001) }),
    ];
    const reg = registryOf([await fakeVault('a', answer)]);
    const r = await search(reg, { vault: 'a', query: 'q' });
    const text = await onWire(r);
    assert.ok(text.length <= MAX, `${text.length}`);
    // Optimal, not merely under: a budget raised by one file's weight
    // (each long-named file weighs ~2 700 characters here) shows one more.
    const roomier = await search(reg, { vault: 'a', query: 'q', maxResponseChars: MAX + 3000 });
    assert.equal(roomier.matches.length, r.matches.length + 1, `${r.matches.length} then ${roomier.matches.length}`);
    assert.ok(r.matches.length >= 14, `${r.matches.length} files`);
  });

  test('files are never dropped while their first positions all fit (no links)', async () => {
    // 130 files capped to one position fit (17 361 characters in compact
    // JSON, RTK phase 1); the old flat
    // 250-character link allowance estimated them at ~75 550 (Codex, running
    // that cost function) and dropped files.
    const answer = Array.from({ length: 130 }, (_, i) => file(`f${i}.md`, 8, { ctx: 's' }));
    const r = await search(registryOf([await fakeVault('a', answer, { links: false })]), { vault: 'a', query: 'q', maxMatchesPerFile: 1 });
    assert.equal(r.matches.length, 130);
    assert.equal(r.budget.filesNotShown, 0);
    assert.ok((await onWire(r)).length <= MAX);
  });

  test('every file is shown when all of them fit once capped, even within a few files of the budget', async () => {
    // The measured "all files, first positions" stage sends this page at once.
    // It is an optimisation, not the only way there (mutation N5, declared to
    // survive): without it the packer admits 297 files and the refill adds the
    // last three (Codex, phase-1 review). The test checks the page, not the path.
    const answer = Array.from({ length: 300 }, (_, i) => file(`p${String(i).padStart(3, '0')}.md`, 6, { ctx: 'k'.repeat(4) }));
    const reg = registryOf([await fakeVault('a', answer, { links: false })]);
    // The size of the whole capped page: a budget just under the uncut answer
    // is met by capping the positions alone, and that page states its size.
    const uncut = (await onWire(await search(reg, { vault: 'a', query: 'q', maxResponseChars: 0 }))).length;
    const capped = await search(reg, { vault: 'a', query: 'q', maxMatchesPerFile: 1, maxResponseChars: uncut - 1 });
    assert.equal(capped.matches.length, 300, 'positive control: capping the positions is enough under this budget');
    const needed = capped.budget.responseChars;
    // Now a budget only a few characters above that page.
    const r = await search(reg, { vault: 'a', query: 'q', maxMatchesPerFile: 1, maxResponseChars: needed + 5 });
    assert.equal(r.matches.length, 300, `${r.matches.length}/300 at a budget of ${needed + 5}`);
  });

  test('a file before the offset cannot fail the page (links built after the offset)', async () => {
    const v = await fakeVault('a', [file('bad\uD800.md', 1), file('ok.md', 1)]);
    const r = await search(registryOf([v]), { vault: 'a', query: 'q', fileOffset: 1, maxResponseChars: 0 });
    assert.deepEqual(r.matches.map((f) => f.filename), ['ok.md']);
  });

  test('review 3: a file that finishes a vault (its truncated block vanishing) does not cost the top result of another', async () => {
    // Codex's case: adding b0 removes vault b's `truncated` block, larger than
    // b0 itself — a page size that does not grow with every file.
    // a0 sized so that the page of a0 + b0 fits at the default budget
    // (measured in compact JSON, RTK phase 1: 39 983 characters) while a0
    // alone does not (40 006 — Codex): without the refill, a0 is not shown
    // (mutation R1). At the indented era's 37 800 the packer admitted it at
    // once, and at 39 000 a0 alone still fitted (Codex, phase-1 review).
    const a = [file('a0.md', 1, { ctx: 'h'.repeat(39_015) }), ...[1, 2, 3, 4].map((k) => file(`a${k}.md`, 1, { ctx: '' })), file('a5.md', 1, { ctx: 'h'.repeat(5000) })];
    const vaults = [await fakeVault('a', a, { links: false }), await fakeVault('b', [file('b0.md', 1, { ctx: '' })], { links: false })];
    const r = await search(registryOf(vaults), { vault: '*', query: 'q' });
    const text = await onWire(r);
    assert.ok(text.length <= MAX, `${text.length}`);
    const shown = r.perVault.flatMap((e) => e.matches.map((f) => f.filename));
    assert.ok(shown.includes('a0.md') && shown.includes('b0.md'), `shown: ${shown.join(', ')}`);
  });

  test('review 3: a large file in one vault does not evict the small files of the others', async () => {
    const small = (p) => Array.from({ length: 10 }, (_, i) => file(`${p}${i}.md`, 1, { ctx: '' }));
    const vaults = [
      await fakeVault('a', small('a'), { links: false }),
      await fakeVault('b', [file('big.md', 1, { ctx: 'g'.repeat(10_000) })], { links: false }),
      await fakeVault('c', small('c'), { links: false }),
    ];
    const r = await search(registryOf(vaults), { vault: '*', query: 'q', maxResponseChars: 2405 });
    const [ea, eb, ec] = r.perVault;
    assert.ok((await onWire(r)).length <= 2405);
    assert.equal(eb.matches.length, 0);
    // Measured on this fixture in compact JSON (RTK phase 1): a:6 + c:6 =
    // 2 405 characters, one more small file = 2 513 (the indented era's 4 000
    // now holds all twenty). The version under review showed [1, 0, 0]; a
    // misfit that stops every vault shows [10, 0, 3]; no refill, [4, 0, 4].
    assert.ok(ea.matches.length + ec.matches.length >= 12, `a=${ea.matches.length} c=${ec.matches.length}`);
    assert.ok(Math.abs(ea.matches.length - ec.matches.length) <= 1);
  });

  test('review 3: a single-vault answer that is not a list says when it is over, measured', async () => {
    const v = await fakeVault('a', { error: 'x'.repeat(2500) });
    const r = await search(registryOf([v]), { vault: 'a', query: 'q', maxResponseChars: 1000 });
    assert.equal(r.matches.error.length, 2500, 'never cut');
    assert.equal(r.budget.overBudget, true);
    assert.equal(r.budget.overBudgetReason, 'envelope');
    assert.equal(r.budget.responseChars, (await onWire(r)).length);
    // No file is shown in an answer that is not a list (counts saying one
    // passed the lines above — Fable, phase-1 review).
    assert.equal(r.budget.filesShown, 0);
    assert.equal(r.budget.filesNotShown, 0);
    // Nor a position left out, and the note states the size actually sent
    // (one omitted position, or the size plus one, passed — Codex, phase-1
    // review 7).
    assert.equal(r.budget.matchPositionsOmitted, 0);
    assert.match(r.budget.note, new RegExp(`^This response is ${r.budget.responseChars} characters, OVER the 1000 budget`));
  });

  test('review 3: with no vault named (or an empty name) the next page names the vault actually searched', async () => {
    const files = Array.from({ length: 60 }, (_, i) => file(`n${i}.md`, 3, { ctx: 'y'.repeat(1500) }));
    const reg = registryOf([await fakeVault('a', files), await fakeVault('b', files)]);
    for (const args of [{ query: 'q' }, { vault: '', query: 'q' }]) {
      const r = await search(reg, args);
      assert.equal(r.truncated.continueWith.vault, 'a', JSON.stringify(args));
    }
  });

  test('review 3: an envelope too large is named as the cause even when one file is shown', async () => {
    const v = await fakeVault('a', [file('ok.md', 1, { ctx: '' })]);
    const r = await search(registryOf([v]), { vault: 'a', query: 'q'.repeat(1400), maxResponseChars: 1000 });
    assert.equal(r.budget.overBudget, true);
    assert.equal(r.budget.overBudgetReason, 'envelope');
  });

  // --- review 4: Codex's own file shape, so the sizes are his ---
  const mini = (name, ctx = '') => ({ filename: name, matches: [{ context: ctx }] });
  const fanOut = async (spec, args) => {
    const vaults = [];
    for (const [name, files, o] of spec) vaults.push(await fakeVault(name, files, o ?? { links: false }));
    return search(registryOf(vaults), { vault: '*', query: 'q', ...args });
  };
  const perVaultCounts = (r) => r.perVault.map((e) => e.matches.length);

  test('review 4: finishing a vault (its truncated block removed) is counted — no overshoot when a page fits', async () => {
    // Compact JSON (RTK phase 1): 860 is the first budget showing both files
    // (page of 860 characters); at the former 1 400 the packer admitted both
    // at once, and the test passed with the refill disabled (Fable, phase-1
    // review). Here, without the refill, only c is shown (mutation R1).
    // The page, not the estimate: removing the refund that estimate counts
    // (mutation S1) leaves this test green, because the measured refill
    // reaches the same page (no budget from 500 to 2 500 separates them on
    // this shape — swept). S1 is caught by the lone growing vault test.
    const r = await fanOut([['v0', [mini('a'), mini('b', 'x'.repeat(5000))]], ['v1', [mini('c')]]], { maxResponseChars: 860 });
    assert.ok((await onWire(r)).length <= 860, `${(await onWire(r)).length}`);
    assert.deepEqual(perVaultCounts(r), [1, 1]);
  });

  test('review 4: at the default budget, a second vault\'s file that fits is sent rather than an oversized first', async () => {
    // Compact JSON (RTK phase 1): with 38 375 the page was 39 175 and the
    // packer found it as well as the one-vault pages did; with 39 150 it is
    // 39 950, and without the one-vault pages (mutation S6) no page fits
    // (Fable, phase-1 review).
    const r = await fanOut([['v0', [mini('x', 'x'.repeat(45_000))]], ['v1', [mini('y', 'y'.repeat(39_150))]]], {});
    assert.ok((await onWire(r)).length <= MAX, `${(await onWire(r)).length}`);
    assert.deepEqual(perVaultCounts(r), [0, 1]);
    assert.equal(Object.hasOwn(r.budget, 'overBudget'), false);
  });

  test('review 4: the overshoot wording never causes the overshoot', async () => {
    // Compact JSON (RTK phase 1): the page sent is 817 characters; the same
    // page under the overshoot wording would be 892 (Fable). At 875 only the first
    // fits: deciding with the overshoot wording sends a 1 040-character page
    // declared over (mutation S5; at the former 1 175 both fitted — Codex,
    // phase-1 review).
    const r = await fanOut([['v0', [mini('a')]], ['v1', [mini('b', 'x'.repeat(6000)), mini('c')]]], { maxResponseChars: 875 });
    assert.ok((await onWire(r)).length <= 875, `${(await onWire(r)).length}`);
    assert.equal(Object.hasOwn(r.budget, 'overBudget'), false);
  });

  test('review 4: a link path shared by many files is counted once — every file shown when all fit', async () => {
    // A shared path of 500 's' (508 characters with `wiki/` and `.md`):
    // charging it once per file (mutation S3) then shows 23 of the 24 files.
    // With 175 's' the lone-vault batches made up for it (10 → 16 → 20 → 22
    // → 24) and all 24 were shown (Codex, phase-1 review).
    const shared = `wiki/${'s'.repeat(500)}.md`;
    const files = Array.from({ length: 24 }, (_, i) => ({
      filename: `f${i}.md`,
      matches: [{ context: { path: shared } }, { context: 'x'.repeat(450) }],
    }));
    const v = await fakeVault('a', files);
    const reg = registryOf([v]);
    const big = await search(reg, { vault: 'a', query: 'q', maxMatchesPerFile: 1, maxResponseChars: 1_000_000 });
    assert.ok(big.clickToOpenLinks && Object.hasOwn(big.clickToOpenLinks, shared), 'positive control: the shared path is linked');
    const uncut = (await onWire(await search(reg, { vault: 'a', query: 'q', maxResponseChars: 0 }))).length;
    const capped = await search(reg, { vault: 'a', query: 'q', maxMatchesPerFile: 1, maxResponseChars: uncut - 1 });
    const r = await search(reg, { vault: 'a', query: 'q', maxMatchesPerFile: 1, maxResponseChars: capped.budget.responseChars + 5 });
    assert.equal(r.matches.length, 24);
  });

  test('review 4: the refill finishes a vault in one step when one more file alone does not fit', async () => {
    // Compact JSON (RTK phase 1). Two vaults still grow (v0 and w0), so the
    // batches reserved for a lone growing vault do not apply: with one vault
    // left growing the refill went 1 → 2 → 10 by a batch, never by the step
    // this test names (Codex, phase-1 review). Here, with w0's first file:
    // six files of v0 make 1 729, a seventh would make 1 774, all ten make
    // 1 755 (finishing removes v0's truncated block). Without the finishing
    // step, six are shown (mutation S4); without the refill, five.
    const r = await fanOut([
      ['v0', Array.from({ length: 10 }, (_, i) => mini(`a${i}`))],
      ['w0', [mini('b0', 'b'.repeat(300)), mini('b1', 'b'.repeat(300))]],
      ['v1', [mini('big', 'g'.repeat(10_000))]],
    ], { maxResponseChars: 1755 });
    assert.ok((await onWire(r)).length <= 1755);
    assert.deepEqual(perVaultCounts(r), [10, 1, 0]);
  });

  test('review 4: the refill reaches every vault, not the first forty', async () => {
    // Compact JSON (RTK phase 1): with empty files at the indented era's
    // 20 600, the packer admitted all 49 at once; the refill ran once, on the
    // heavy vault, and added nothing (Codex, phase-1 review). With 150-character files
    // it must: 11 727 is the first budget showing all 49; without the refill,
    // one file is shown.
    const spec = Array.from({ length: 49 }, (_, i) => [`s${String(i).padStart(2, '0')}`, [mini(`f${i}`, 'f'.repeat(150))]]);
    spec.push(['heavy', [mini('h', 'h'.repeat(35_000))]]);
    const r = await fanOut(spec, { maxResponseChars: 11_727 });
    assert.ok((await onWire(r)).length <= 11_727);
    assert.equal(perVaultCounts(r).slice(0, 49).reduce((s, n) => s + n, 0), 49);
  });

  test('review 4: the cause of an overshoot is measured on the page actually sent', async () => {
    const v = await fakeVault('a', [mini('a', 'a'.repeat(2000))], { links: false });
    const r = await search(registryOf([v]), { vault: 'a', query: 'q', maxResponseChars: 800 });
    assert.equal(r.budget.overBudget, true);
    assert.equal(r.budget.overBudgetReason, 'first-file');
  });

  // --- review 5 ---
  test('review 5: first files that fit only TOGETHER are found (each alone is over)', async () => {
    // Compact JSON (RTK phase 1): the page of both is 884, and no
    // page is found at any smaller budget (at 1 400 one file alone fitted —
    // Codex, phase-1 review).
    const r = await fanOut([['a', [mini('a')]], ['b', [mini('b')]], ['c', [mini('c', 'x'.repeat(6000))]]], { maxResponseChars: 884 });
    assert.ok((await onWire(r)).length <= 884, `${(await onWire(r)).length}`);
    assert.deepEqual(perVaultCounts(r), [1, 1, 0]);
    assert.equal(Object.hasOwn(r.budget, 'overBudget'), false);
  });

  test('review 5: the same at the default budget, a vault\'s large error kept', async () => {
    const r = await fanOut([
      ['a', [mini('a')]], ['b', [mini('b')]], ['c', [mini('c', 'x'.repeat(6000))]],
      // Compact JSON (RTK phase 1): with 38 550 one file alone fitted (Codex,
      // phase-1 review). With 39 050 the page of both is 39 956 at the
      // default budget, and either file alone makes 40 043 (Codex).
      ['err', { error: 'x'.repeat(39_050) }],
    ], {});
    const text = await onWire(r);
    assert.ok(text.length <= MAX, `${text.length}`);
    assert.deepEqual(perVaultCounts(r).slice(0, 3), [1, 1, 0]);
    assert.equal(r.perVault[3].matches.error.length, 39_050, 'the error is never cut');
  });

  test('review 5: empty vaults are never counted as cut — a fitting single file is not ruled out', async () => {
    const spec = [['h', [mini('h', 'x'.repeat(6000))]], ['s', [mini('s')]]];
    for (let k = 0; k < 12; k += 1) spec.push([`e${k}`, []]);
    const r = await fanOut(spec, { maxResponseChars: 2000 });
    assert.ok((await onWire(r)).length <= 2000, `${(await onWire(r)).length}`);
    assert.equal(r.perVault[1].matches.length, 1);
    // The note names the one cut vault, not the twelve empty ones (counting
    // them said "in 13 vault(s)" with the test above green — Codex, phase-1
    // review).
    assert.match(r.budget.note, /\(in 1 vault\(s\)\)/);
    // And the budget it was cut to (the budget plus one passed — Fable,
    // phase-1 review 8).
    assert.match(r.budget.note, /^This response was cut to stay under 2000 characters,/);
  });

  test('review 5: the refill offers each vault one file before finishing another', async () => {
    // Compact JSON (RTK phase 1): with empty contexts vault a's four files
    // always fit together, and the order of the refill no longer shows. With
    // 50-character contexts, at 1 213, the refill shows a:2 + b:1; finishing
    // a first shows a:4 + b:0 (found by sweeping shapes against that mutant).
    const r = await fanOut([
      ['a', ['a0', 'a1', 'a2', 'a3'].map((n) => mini(n, 'p'.repeat(50)))],
      ['b', [mini('b0', 'q'.repeat(50)), mini('b1', 'x'.repeat(6000))]],
    ], { maxResponseChars: 1213 });
    assert.ok((await onWire(r)).length <= 1213);
    const [na, nb] = perVaultCounts(r);
    assert.ok(nb >= 1 && na >= 2, `a=${na} b=${nb}`);
  });

  test('review 5: a lone growing vault is filled in batches, past the thirty-two-file step and the round cap', async () => {
    // Compact JSON (RTK phase 1): with 33 files the refill went 2 → 3 → 33 and
    // never needed the 32-file step (Codex, phase-1 review). 200 files at
    // 16 145, the first budget showing them all: the jump to 200 fits because
    // finishing removes the vault's continuation block; with the whole-vault
    // step capped at 32 files, the refill stops at 66 (58 → 59 → 66, the last
    // a seven-file batch — Codex), where the next file no longer fits.
    const r1 = await fanOut([
      ['one', [mini('o')]],
      ['b'.repeat(6000), Array.from({ length: 200 }, (_, i) => mini(`f${i}`))],
      ['big', [mini('g', 'g'.repeat(20_000))]],
    ], { maxResponseChars: 16_145 });
    assert.ok((await onWire(r1)).length <= 16_145);
    assert.equal(perVaultCounts(r1)[1], 200);
    // The lone-vault batches themselves (shape from Codex, phase-1 review):
    // 110 one-file vaults and one vault of 1 200 files, at 24 000. With the
    // batches 321 of its files are shown; without them, 149 (measured).
    const grow = [...Array.from({ length: 110 }, (_, i) => [`v${i}`, [mini('a')]]), ['grow', Array.from({ length: 1200 }, (_, i) => mini(`f${i}`))]];
    const rg = await fanOut(grow, { maxResponseChars: 24_000 });
    assert.ok((await onWire(rg)).length <= 24_000);
    assert.ok(perVaultCounts(rg)[110] >= 300, `${perVaultCounts(rg)[110]} files of the growing vault`);
    // Many small files in one vault: the page is filled to the budget.
    // 4 000 files: in compact JSON (RTK phase 1) each weighs ~48 characters,
    // so the 1 500 of the indented era no longer reach the budget.
    const many = Array.from({ length: 4000 }, (_, i) => mini(`m${i}`));
    const ra = await fanOut([['m', many], ['x', [mini('x', 'x'.repeat(50_000))]]], { maxResponseChars: 150_000 });
    const rb = await fanOut([['m', many], ['x', [mini('x', 'x'.repeat(50_000))]]], { maxResponseChars: 150_400 });
    const sentA = (await onWire(ra)).length;
    assert.ok(sentA <= 150_000);
    // Filled to within a few files (~48 characters each here) of the budget.
    assert.ok(sentA >= 150_000 - 1000, `${sentA}: the fill stopped early`);
    assert.ok(perVaultCounts(rb)[0] > perVaultCounts(ra)[0], 'a little more room shows more files: the fill is not stopped early');
  });

  test('review 5: the note never points at a next call the entry refuses', async () => {
    const v = await fakeVault('<env>', Array.from({ length: 60 }, (_, i) => file(`n${i}.md`, 3, { ctx: 'y'.repeat(1500) })));
    const r = await search(registryOf([v]), { vault: '<env>', query: 'q' });
    assert.equal(r.truncated.continueWith, null);
    assert.doesNotMatch(r.budget.note, /To get them, call search/);
    assert.match(r.budget.note, /cannot be named/);
  });

  // --- review 6 ---
  test('review 6: 2 000 small vaults that fit together are found at a tight budget (no false "hopeless")', async () => {
    // Codex's case needed ~1 100 vaults on the indented wire: a per-vault
    // error in the old lower bound only exceeded its 2 000-character slack at
    // that scale. In compact JSON (RTK phase 1) each vault's error is smaller:
    // at 1 100 the old bound (80 359) stays under the budget (81 079) and
    // never fires, so the test passed with the old "hopeless" shortcut back;
    // at 2 000 it fires, and that mutant shows one file in 424 659 characters
    // instead of all 2 000 (mutation HB; Codex, phase-1 review). 25 local
    // servers answer for the vaults, each vault routed by a path prefix in
    // its baseUrl: 2 000 simultaneous connections to ONE local
    // server overflow its accept queue on Windows (ECONNREFUSED — the test's
    // limit, not the router's). Each run leaves 2 000 to 3 200 loopback ports in
    // TIME_WAIT for about two minutes (Fable ~3 200, Codex 2 022, phase-1
    // reviews 6 and 7): runs of this
    // file back to back can fail with EADDRINUSE or "the harness itself
    // failed" — a red that says nothing about the code; wait and re-run.
    const N = 2000;
    const SERVERS = 25;
    const bases = [];
    for (let s = 0; s < SERVERS; s += 1) {
      const server = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => {
          const big = req.url.startsWith('/big/');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(big ? [mini('x', 'x'.repeat(800_000))] : [mini('a')]));
        });
      });
      // Kept-alive connections must outlive a slow first call, or the second
      // call reuses sockets the server already closed (ECONNRESET).
      server.keepAliveTimeout = 120_000;
      await new Promise((r) => server.listen({ port: 0, host: '127.0.0.1', backlog: 1024 }, r));
      servers.push(server);
      bases.push(`http://127.0.0.1:${server.address().port}`);
    }
    const vaults = Array.from({ length: N }, (_, i) => ({ name: `s${i}`, baseUrl: `${bases[i % SERVERS]}/s${i}`, apiKey: 'k', timeoutMs: 30_000, remote: true }));
    vaults.push({ name: 'big', baseUrl: `${bases[0]}/big`, apiKey: 'k', timeoutMs: 30_000, remote: true });
    const reg = registryOf(vaults);
    const loose = await search(reg, { vault: '*', query: 'q', maxMatchesPerFile: 1, maxResponseChars: 300_000 });
    const errors = loose.perVault.filter((e) => !Array.isArray(e.matches));
    assert.equal(errors.length, 0, `the harness itself failed: ${errors.length} vault(s) did not answer (${errors[0]?.error})`);
    assert.equal(perVaultCounts(loose).slice(0, N).reduce((s, n) => s + n, 0), N, 'positive control: all small vaults fit at a loose budget');
    const budget = loose.budget.responseChars + 5;
    const tight = await search(reg, { vault: '*', query: 'q', maxMatchesPerFile: 1, maxResponseChars: budget });
    const tightErrors = tight.perVault.filter((e) => !Array.isArray(e.matches));
    assert.equal(tightErrors.length, 0, `the harness itself failed: ${tightErrors.length} vault(s) did not answer (${tightErrors[0]?.error})`);
    assert.ok((await onWire(tight)).length <= budget, `${(await onWire(tight)).length} > ${budget}`);
    assert.equal(perVaultCounts(tight).slice(0, N).reduce((s, n) => s + n, 0), N);
  });

  test('review 6: two moves that fit only together, the first paying a shared note', async () => {
    const twoPositions = (n) => ({ filename: n, matches: [{ context: '' }, { context: 'y'.repeat(3000) }] });
    const r = await fanOut([['v0', [twoPositions('s')]], ['v1', [twoPositions('s')]], ['heavy', [mini('big', 'g'.repeat(12_000))]]],
      // Compact JSON (RTK phase 1): both moves make 1 131, and no
      // page is found at any smaller budget (at 1 660 one move alone fitted —
      // Codex, phase-1 review).
      { maxMatchesPerFile: 1, maxResponseChars: 1131 });
    assert.ok((await onWire(r)).length <= 1131, `${(await onWire(r)).length}`);
    assert.deepEqual(perVaultCounts(r), [1, 1, 0]);
  });

  test('review 6: the cause of an overshoot is measured with the wording actually sent', async () => {
    const v = await fakeVault('a', [mini('a', 'a'.repeat(2000))], { links: false });
    const r = await search(registryOf([v]), { vault: 'a', query: 'q', maxMatchesPerFile: 1, maxResponseChars: 500 });
    assert.equal(r.budget.overBudget, true);
    assert.equal(r.budget.overBudgetReason, 'envelope');
  });

  test('review 6: a next page names the same files when the vault returns its ties in another order', async () => {
    const files = ['a', 'b', 'c'].map((n) => ({ filename: n, score: -1, matches: [{ context: 'z'.repeat(1000) }] }));
    let calls = 0;
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        calls += 1;
        // Neither order is the router's paging order (a, b, c): the first
        // call must be re-ordered too, or a cut page left in the vault's order
        // would go unnoticed (mutation U5 survived an already-sorted answer).
        const order = calls === 1 ? [files[2], files[0], files[1]] : [files[1], files[2], files[0]];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(order));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    const v = { name: 'a', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true };
    const reg = registryOf([v]);
    const seen = [];
    let args = { vault: 'a', query: 'q', maxResponseChars: 2400 };
    for (let page = 0; page < 10; page += 1) {
      const r = await search(reg, args);
      seen.push(...r.matches.map((f) => f.filename));
      if (!r.truncated) break;
      args = { ...r.truncated.continueWith, query: 'q' };
    }
    assert.ok(calls >= 2, 'positive control: the vault was asked again, in its other order');
    assert.deepEqual(seen.slice().sort(), ['a', 'b', 'c'], `pages gave ${seen.join(',')}`);
  });

  test('review 6: query and contextLength types are refused before any contact', () => {
    assert.equal(searchArgsRefusal({ vault: 'a', query: 37 }).code, 'ERR_SEARCH_BAD_ARGUMENT');
    assert.equal(searchArgsRefusal({ vault: 'a', query: 'q', contextLength: 'twenty' }).code, 'ERR_SEARCH_BAD_ARGUMENT');
    assert.equal(searchArgsRefusal({ vault: 'a', query: 'q', contextLength: -1 }).code, 'ERR_SEARCH_BAD_ARGUMENT');
    assert.equal(searchArgsRefusal({ vault: 'a', query: 'q', contextLength: 0 }), null, 'positive control: 0 is a valid context length');
  });

  test('review 6: with a mix of nameable and stuck vaults, the note points only at the nameable ones', async () => {
    const files = (p) => Array.from({ length: 40 }, (_, i) => file(`${p}${i}.md`, 3, { ctx: 'y'.repeat(1500) }));
    const r = await fanOut([['<env>', files('e')], ['b', files('b')]], {});
    assert.equal(r.perVault[0].truncated.continueWith, null);
    assert.ok(r.perVault[1].truncated.continueWith);
    assert.match(r.budget.note, /whose continueWith is not null/);
  });

  test('review 6: when no page fits, the smallest page measured is sent, not a blind one-file page', async () => {
    // Forty one-file vaults: cutting any of them costs more (its truncated
    // block) than showing its file, so the smallest page shows all forty.
    const spec = Array.from({ length: 40 }, (_, i) => [`v${String(i).padStart(2, '0')}`, [mini('a', 'c'.repeat(40))]]);
    spec.push(['big', [mini('x', 'x'.repeat(100_000))]]);
    const loose = await fanOut(spec, { maxResponseChars: 60_000 });
    assert.equal(loose.budget.filesShown, 40, 'positive control: at a loose budget every small vault is shown');
    const budget = loose.budget.responseChars - 50;
    const r = await fanOut(spec, { maxResponseChars: budget });
    assert.equal(r.budget.overBudget, true);
    assert.equal(r.budget.overBudgetReason, 'files');
    assert.equal(r.budget.filesShown, 40, 'the smallest page measured, not the first file alone');
    assert.ok((await onWire(r)).length < budget + 2000, `${(await onWire(r)).length}`);
  });

  // --- review 7 (Codex's shapes and figures) ---
  /** A vault server that counts its calls and answers `answerFor(call)`. */
  const countingVault = async (name, answerFor) => {
    const state = { calls: 0 };
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        state.calls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(answerFor(state.calls)));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    return { vault: { name, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true }, state };
  };

  test('review 7: 5a counts the exact saving of finishing a vault, one character each', async () => {
    // Compact JSON (RTK phase 1): with 111-character files, finishing each
    // small vault saves one character, and the page showing all three is
    // 1 296; below it no page fits.
    const spec = (c) => [...['v0', 'v1', 'v2'].map((n) => [n, [mini('a', 'c'.repeat(c))]]), ['hh', [mini('z', 'z'.repeat(9999))]]];
    const r = await fanOut(spec(111), { maxResponseChars: 1296 });
    assert.ok((await onWire(r)).length <= 1296, `${(await onWire(r)).length}`);
    assert.deepEqual(perVaultCounts(r), [1, 1, 1, 0]);
    // A saving of exactly zero (112-character files) is batched too. The page
    // of the three is 1 299; at 1 298 none fits, and the smallest page
    // measured — the batch, 1 490 as sent — goes, not the first file alone
    // (1 521). Batching on `restCost` (the comma it counts makes zero look
    // like one) never measures the batch.
    const zero = await fanOut(spec(112), { maxResponseChars: 1298 });
    assert.equal(zero.budget.overBudget, true, 'positive control: no page fits');
    assert.deepEqual(perVaultCounts(zero), [1, 1, 1, 0], `${(await onWire(zero)).length}`);
    assert.equal((await onWire(zero)).length, 1490);
  });

  test('review 7: when the 5a page is over, the same without the vaults that lose positions is tried', async () => {
    const twoPositions = { filename: 'a', matches: [{ context: '' }, { context: 'y'.repeat(3000) }] };
    const r = await fanOut([['v0', [mini('a')]], ['v1', [mini('a')]], ['v2', [twoPositions]], ['hh', [mini('z', 'z'.repeat(9999))]]],
      { maxMatchesPerFile: 1, maxResponseChars: 1119 });
    // Compact JSON (RTK phase 1): the 5a page (all three small vaults) is
    // 1 177 characters, the page without v2 exactly 1 119.
    assert.ok((await onWire(r)).length <= 1119, `${(await onWire(r)).length}`);
    assert.deepEqual(perVaultCounts(r), [1, 1, 0, 0]);
  });

  test('review 7: a first file that fits is found whatever the registry order (cheapest first)', async () => {
    // 260 one-file vaults; only the LAST one's file is small. In registry
    // order, the 150-measure cap stops the search before it. With the others
    // at 2 000 characters the cheapest-first sort could be removed with this
    // test green (two candidates measured); at 301 — one character above the
    // last — the search without the sort measures 149 candidates, misses the
    // last file and sends 49 818 characters over the budget (mutation V3;
    // Codex, phase-1 review).
    const N = 260;
    const SERVERS = 10;
    const bases = [];
    for (let s = 0; s < SERVERS; s += 1) {
      const server = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => {
          const last = req.url.startsWith(`/v${N - 1}/`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify([mini('f', 'c'.repeat(last ? 300 : 301))]));
        });
      });
      server.keepAliveTimeout = 120_000;
      await new Promise((r) => server.listen({ port: 0, host: '127.0.0.1', backlog: 1024 }, r));
      servers.push(server);
      bases.push(`http://127.0.0.1:${server.address().port}`);
    }
    const vaults = Array.from({ length: N }, (_, i) => ({ name: `v${String(i).padStart(3, '0')}`, baseUrl: `${bases[i % SERVERS]}/v${i}`, apiKey: 'k', timeoutMs: 30_000, remote: true }));
    // Compact JSON (RTK phase 1): 49 641 is the first budget where a page fits
    // (the small last file alone); at the indented era's 85 577, twenty files fit.
    const r = await search(registryOf(vaults), { vault: '*', query: 'q', maxResponseChars: 49_641 });
    const errors = r.perVault.filter((e) => !Array.isArray(e.matches));
    assert.equal(errors.length, 0, `the harness itself failed: ${errors[0]?.error}`);
    assert.ok((await onWire(r)).length <= 49_641, `${(await onWire(r)).length}`);
    assert.equal(perVaultCounts(r)[N - 1], 1, 'the small last file is the one shown');
  });

  test('review 7: the overshoot cause holds under the wording actually sent', async () => {
    const spec = Array.from({ length: 8 }, (_, i) => [`v${i}`, [mini('a', 'c'.repeat(40))]]);
    spec.push(['big', [mini('x', 'x'.repeat(10_000))]]);
    // Compact JSON (RTK phase 1): from 1 039 to 1 166 the envelope is the cause
    // as sent, and with the envelope wording shortened to "what is not a file
    // alone exceeds it." (mutation V4) the files would be claimed instead.
    const r = await fanOut(spec, { maxResponseChars: 1100 });
    assert.equal(r.budget.overBudget, true, 'positive control: no page fits here');
    // The same response, its files removed, its wording kept.
    const bare = { ...r, perVault: r.perVault.map((e) => (Array.isArray(e.matches) ? { ...e, matches: [] } : e)) };
    const bareLen = (await onWire(bare)).length;
    if (r.budget.overBudgetReason === 'envelope') assert.ok(bareLen > 1100, `envelope claimed, bare page ${bareLen}`);
    else assert.ok(bareLen <= 1100, `${r.budget.overBudgetReason} claimed, bare page ${bareLen} already over`);
  });

  test('review 7: the envelope wording is the longest overshoot wording, as sent', async () => {
    const len = async (s) => (await onWire({ n: s })).length;
    const env = await len(OVER_REASONS.envelope);
    for (const k of ['first-file', 'files', 'not-converged']) assert.ok(env > await len(OVER_REASONS[k]), k);
  });

  test('review 7: arguments outside the schema are refused before any contact', async () => {
    const { vault, state } = await countingVault('a', () => [mini('a')]);
    const reg = registryOf([vault]);
    const cases = [{ vault: false }, { vault: null }, { vault: 3 }, { confirmAllVaults: 'false' }, { extra: 1 }];
    for (const c of cases) {
      const args = { vault: 'a', query: 'q', ...c };
      assert.equal(searchArgsRefusal(args)?.code, 'ERR_SEARCH_BAD_ARGUMENT', JSON.stringify(c));
      await assert.rejects(search(reg, args), { code: 'ERR_SEARCH_BAD_ARGUMENT' });
    }
    assert.equal(state.calls, 0, 'no refused call reached the vault');
    await search(reg, { vault: '', query: 'q', confirmAllVaults: false });
    assert.equal(state.calls, 1, 'positive control: an empty name (the default vault) and a boolean flag pass');
  });

  test('review 7: a continuation at fileOffset 0 follows the announced paging order', async () => {
    const a = await countingVault('a', () => [mini('b', 'b'.repeat(600)), mini('a', 'a'.repeat(600))]);
    const b = await countingVault('b', () => [mini('z', 'z'.repeat(2800)), mini('a', 'a')]);
    const reg = registryOf([a.vault, b.vault]);
    // Compact JSON (RTK phase 1): with 900-character files no budget both hides
    // vault a on the first page and fits its two files on the next; with 600,
    // every budget from 1 350 to 1 610 does.
    const first = await search(reg, { vault: '*', query: 'q', maxResponseChars: 1500 });
    const entryA = first.perVault.find((e) => e.vault === 'a');
    assert.equal(entryA.matches.length, 0, 'positive control: the first page shows none of vault a');
    assert.equal(entryA.truncated.continueWith.fileOffset, 0);
    const next = await search(reg, { ...entryA.truncated.continueWith, query: 'q' });
    assert.deepEqual(next.matches.map((f) => f.filename), ['a', 'b']);
  });

  test('review 7: two entries with the same score and name are paged once each', async () => {
    const same = (c) => ({ filename: 'same', score: 1, matches: [{ context: c + 'x'.repeat(1100) }] });
    const { vault, state } = await countingVault('a', (n) => (n === 1 ? [same('A'), same('B')] : [same('B'), same('A')]));
    const reg = registryOf([vault]);
    const seen = [];
    let args = { vault: 'a', query: 'q', maxResponseChars: 2180 };
    for (let page = 0; page < 5; page += 1) {
      const r = await search(reg, args);
      seen.push(...r.matches.map((f) => f.matches[0].context[0]));
      if (!r.truncated) break;
      args = { ...r.truncated.continueWith, query: 'q' };
    }
    assert.ok(state.calls >= 2, 'positive control: the vault answered again, in its other order');
    assert.deepEqual(seen.slice().sort(), ['A', 'B'], `pages gave ${seen.join(',')}`);
  });

  test('two entries that differ only deep inside are still told apart (paged once each)', async () => {
    // Codex, phase-1 review 7: the canonical text stopped at depth 64 with a
    // fixed marker, so two entries differing only at the leaf of 70 nested
    // objects had the same text, and a vault that swapped them between calls
    // showed A twice and B never (on main too).
    const nest = (depth, leaf) => { let v = leaf; for (let i = 0; i < depth; i += 1) v = { k: v }; return v; };
    const same = (c) => ({ filename: 'same', score: 1, matches: [{ context: 'x'.repeat(1500), deep: nest(70, c) }] });
    const { vault, state } = await countingVault('a', (n) => (n === 1 ? [same('A'), same('B')] : [same('B'), same('A')]));
    const reg = registryOf([vault]);
    const seen = [];
    let args = { vault: 'a', query: 'q', maxResponseChars: 3400 };
    const leafOf = (f) => { let v = f.matches[0].deep; while (v && typeof v === 'object') v = v.k; return v; };
    for (let page = 0; page < 5; page += 1) {
      const r = await search(reg, args);
      seen.push(...r.matches.map(leafOf));
      if (!r.truncated) break;
      args = { ...r.truncated.continueWith, query: 'q' };
    }
    assert.ok(state.calls >= 2, 'positive control: the vault answered again, in its other order');
    assert.deepEqual(seen.slice().sort(), ['A', 'B'], `pages gave ${seen.join(',')}`);
  });

  test('two entries that differ only by a number, a boolean or a key name are told apart', async () => {
    // Fable, phase-1 review 8: the tie-break was pinned for strings only — a
    // canonical text writing every number as 0, every boolean alike, or
    // dropping key names passed, and such a pair paged A twice.
    const pairs = [
      ['number', (t) => ({ match: { start: t === 'A' ? 1 : 2 } }), (p) => (p.match.start === 1 ? 'A' : 'B')],
      ['boolean', (t) => ({ flag: t === 'A' }), (p) => (p.flag ? 'A' : 'B')],
      ['key name', (t) => (t === 'A' ? { a: 1 } : { b: 1 }), (p) => (Object.hasOwn(p, 'a') ? 'A' : 'B')],
      // Codex, phase-1 review 9: sorting array elements passed.
      ['array order', (t) => ({ arr: t === 'A' ? [1, 2] : [2, 1] }), (p) => (p.arr[0] === 1 ? 'A' : 'B')],
    ];
    for (const [label, extra, tagOf] of pairs) {
      const same = (t) => ({ filename: 'same', score: 1, matches: [{ context: 'x'.repeat(1100), ...extra(t) }] });
      const { vault, state } = await countingVault('a', (n) => (n === 1 ? [same('A'), same('B')] : [same('B'), same('A')]));
      const reg = registryOf([vault]);
      const seen = [];
      let args = { vault: 'a', query: 'q', maxResponseChars: 2180 };
      for (let page = 0; page < 5; page += 1) {
        const r = await search(reg, args);
        seen.push(...r.matches.map((f) => tagOf(f.matches[0])));
        if (!r.truncated) break;
        args = { ...r.truncated.continueWith, query: 'q' };
      }
      assert.ok(state.calls >= 2, `${label}: positive control: the vault answered again, in its other order`);
      assert.deepEqual(seen.slice().sort(), ['A', 'B'], `${label}: pages gave ${seen.join(',')}`);
    }
  });

  test('the size a page states is the size sent, across 1 000 and 10 000 characters', async () => {
    // Fable, phase-1 review 8: settling the stated size in 3 passes instead
    // of 5 said 1 000 for a 1 002-character page with the suite green. The
    // vault answers one file whose context is as long as the contextLength
    // asked, so one server sweeps the page size across each digit boundary.
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const n = Number(new URL(req.url, 'http://x').searchParams.get('contextLength'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ filename: 'one.md', score: -1, matches: [{ context: 'c'.repeat(n) }] }]));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    const reg = registryOf([{ name: 'a', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true }]);
    const crossed = new Set();
    for (const [from, to] of [[300, 420], [9_300, 9_420]]) {
      for (let n = from; n <= to; n += 1) {
        const r = await search(reg, { vault: 'a', query: 'q', contextLength: n, maxResponseChars: 300 });
        const sent = (await onWire(r)).length;
        assert.equal(r.budget.overBudget, true, `${n}: positive control: over`);
        assert.equal(r.budget.responseChars, sent, `context ${n}`);
        assert.match(r.budget.note, new RegExp(`^This response is ${sent} characters`), `context ${n}`);
        crossed.add(String(sent).length);
      }
    }
    assert.ok(crossed.has(3) && crossed.has(4) && crossed.has(5), `positive control: pages of 3, 4 and 5 digits (${[...crossed]})`);
  });

  test('canonicalText: any depth written in full, cycles told apart, never throws', () => {
    // Fable, phase-1 review 8: the branches of the depth-cap fix had no test.
    // Codex, phase-1 review 9: its stack-overflow fallback confused two deep
    // values again; the walk is now iterative.
    const a = { x: 1 };
    a.self = a;
    assert.equal(canonicalText(a), '{"self":~cycle1,"x":1}');
    const toSelf = { a: {} };
    toSelf.a.z = toSelf.a;
    const toParent = { a: {} };
    toParent.a.z = toParent;
    assert.notEqual(canonicalText(toSelf), canonicalText(toParent), 'two different cycles, two texts');
    const shared = { q: 1 };
    assert.equal(canonicalText({ a: shared, b: shared }), '{"a":{"q":1},"b":{"q":1}}');
    const nest = (leaf) => { let v = leaf; for (let i = 0; i < 100_000; i += 1) v = { k: v }; return v; };
    assert.notEqual(canonicalText(nest('A')), canonicalText(nest('B')), '100 000 levels, told apart at the leaf');
    assert.equal(canonicalText({ b: [1, 2, { c: null }], a: 's' }), JSON.stringify({ a: 's', b: [1, 2, { c: null }] }));
    const getter = Object.defineProperty({}, 'g', { enumerable: true, get() { throw new Error('boom'); } });
    assert.equal(canonicalText(getter), '~unreadable');
    assert.notEqual(canonicalText({ n: 1 }), canonicalText({ n: 2 }));
    assert.notEqual(canonicalText({ b: true }), canonicalText({ b: false }));
    assert.notEqual(canonicalText({ a: 1 }), canonicalText({ b: 1 }));
    assert.notEqual(canonicalText([1, 2]), canonicalText([2, 1]));
  });

  test('a position too deep for the stack, left out of the page, still tells two entries apart', async () => {
    // Codex, phase-1 review 9: two files of the same name and score, a first
    // position starting with A or B and a second one 12 000 objects deep;
    // with maxMatchesPerFile 1 the deep one is left out of the page, but the
    // recursive canonical text overflowed on it and gave both files one key —
    // pages A then A (main: A then B).
    const nest = () => { let v = 1; for (let i = 0; i < 12_000; i += 1) v = { k: v }; return v; };
    const same = (t) => ({ filename: 'same', score: 1, matches: [{ context: `${t}${'x'.repeat(1100)}` }, { context: 'd', deep: nest() }] });
    const A = same('A');
    const B = same('B');
    // The fake vault cannot JSON.stringify 12 000 levels either: its answer
    // is written by hand.
    const text = (files) => `[${files.map((f) => `{"filename":"same","score":1,"matches":[{"context":${JSON.stringify(f.matches[0].context)}},{"context":"d","deep":${'{"k":'.repeat(12_000)}1${'}'.repeat(12_000)}}]}`).join(',')}]`;
    let calls = 0;
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => { calls += 1; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(text(calls === 1 ? [A, B] : [B, A])); });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    const reg = registryOf([{ name: 'a', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true }]);
    const seen = [];
    let args = { vault: 'a', query: 'q', maxMatchesPerFile: 1, maxResponseChars: 2800 };
    for (let page = 0; page < 5; page += 1) {
      const r = await search(reg, args);
      seen.push(...r.matches.map((f) => f.matches[0].context[0]));
      if (!r.truncated) break;
      args = { ...r.truncated.continueWith, query: 'q' };
    }
    assert.ok(calls >= 2, 'positive control: the vault answered again, in its other order');
    assert.deepEqual(seen.slice().sort(), ['A', 'B'], `pages gave ${seen.join(',')}`);
  });

  test('a page that cannot be measured is refused with its reason, never sent with an infinite size', async () => {
    // Codex, phase-1 review 9: a non-list answer that failed to serialise
    // where it was measured went out as "Infinity characters, OVER" with
    // responseChars null, while the wrapper sent it whole.
    const deep = `{"error":${'{"k":'.repeat(200_000)}1${'}'.repeat(200_000)}}`;
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(deep); });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    const reg = registryOf([{ name: 'a', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true }]);
    await assert.rejects(() => search(reg, { vault: 'a', query: 'q', maxResponseChars: 100_000 }), /nested too deeply to be measured/);
    // Fable, phase-1 review 10: the refusal advised maxResponseChars: 0, which
    // failed at the wire in 16 of 17 sampled depths. Codex, phase-1 control
    // review: this answer is not a list of files, so no offset can split it —
    // the advice is to narrow the query, and a given offset is reported as the
    // one REQUESTED, not as where a page starts.
    await assert.rejects(() => search(reg, { vault: 'a', query: 'q', maxResponseChars: 100_000, fileOffset: 2 }), (err) => {
      assert.equal(err.code, 'ERR_SEARCH_UNMEASURABLE');
      assert.equal(err.fileOffset, undefined);
      assert.equal(err.requestedFileOffset, 2);
      assert.match(err.message, /not a list of files, which no fileOffset can split.*Narrow the query/s);
      assert.doesNotMatch(err.message, /maxResponseChars: 0|raise fileOffset/i);
      return true;
    });
  });

  test('a page of files that cannot be measured names its start, and the next offset reaches the file after (control review)', async () => {
    // Codex, phase-1 control review: the paging advice is tested on a ranked
    // list, where an offset CAN skip the deep file — and the offset reported
    // is the one this call validated, not the caller's object read again
    // after the vault answered (mutating it while pending said 42).
    const deepValue = `${'{"k":'.repeat(200_000)}1${'}'.repeat(200_000)}`;
    const body = `[{"filename":"a.md","score":3,"matches":[{"match":{"start":0,"end":1},"context":"a"}]},`
      + `{"filename":"deep.md","score":2,"matches":[{"match":{"start":0,"end":1},"context":"d"}],"deep":${deepValue}},`
      + '{"filename":"after.md","score":1,"matches":[{"match":{"start":0,"end":1},"context":"z"}]}]';
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(body); });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    const reg = registryOf([{ name: 'a', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true }]);
    const args = { vault: 'a', query: 'q', maxResponseChars: 100_000, fileOffset: 1 };
    const pending = search(reg, args);
    args.fileOffset = 42;
    await assert.rejects(pending, (err) => {
      assert.equal(err.code, 'ERR_SEARCH_UNMEASURABLE');
      assert.equal(err.fileOffset, 1);
      assert.match(err.message, /starts at fileOffset 1 of this vault's paging order.*Raise fileOffset past the file/s);
      return true;
    });
    const next = await search(reg, { vault: 'a', query: 'q', maxResponseChars: 100_000, fileOffset: 2 });
    assert.deepEqual(next.matches.map((f) => f.filename), ['after.md']);
  });

  test('ties too deep to order block only the pages that reach them, and the refusal names the offset past them', () => {
    // Codex, phase-1 control review: offset 2, past two deep ties, still
    // failed because the whole list was ordered before the slice.
    const nest = (n, leaf) => { let v = leaf; for (let i = 0; i < n; i += 1) v = [v]; return v; };
    const tie = (leaf) => ({ filename: 't.md', score: 2, deep: nest(CANONICAL_MAX_DEPTH + 1, leaf) });
    const after = { filename: 'after.md', score: 1 };
    const list = [tie(1), tie(2), after];
    assert.deepEqual(pagingOrder(list, 2).slice(2), [after], 'a group wholly before the offset is never ordered');
    assert.throws(() => pagingOrder(list, 1), (err) => {
      assert.equal(err.code, 'ERR_SEARCH_UNMEASURABLE');
      assert.equal(err.fileOffset, 0);
      assert.equal(err.nextFileOffset, 2);
      assert.match(err.message, /results 0 to 1 .* fileOffset 2 to skip them/s);
      return true;
    });
    // A file name too deep to write is not a refusal by itself: it ranks after
    // every other name, and only a tie among such entries needs ordering.
    const deepName = { filename: nest(CANONICAL_MAX_DEPTH + 1, 'n'), score: 1 };
    const plain = { filename: 'x.md', score: 1 };
    assert.deepEqual(pagingOrder([deepName, plain]), [plain, deepName]);
  });

  test('ties too deep to order: the files before them are paged, the ties refused with the offset past them, a fan-out keeps its other vaults (control review 2)', async () => {
    // Fable, phase-1 control review 2: refusing as soon as a page could reach
    // the group made top1-top3 unreachable from every offset, and a fan-out
    // lost the healthy vault. The vault is now cut at the group.
    const deep = (leaf) => `${'['.repeat(CANONICAL_MAX_DEPTH + 1)}${leaf}${']'.repeat(CANONICAL_MAX_DEPTH + 1)}`;
    const f = (name, score, extra = '') => `{"filename":"${name}","score":${score},"matches":[{"match":{"start":0,"end":1},"context":"${name}"}]${extra}}`;
    const body = `[${f('top1.md', 9)},${f('top2.md', 8)},${f('top3.md', 7)},${f('t.md', 2, `,"deep":${deep(1)}`)},${f('t.md', 2, `,"deep":${deep(2)}`)},${f('after.md', 1)}]`;
    const a = await rawVault('a', body);
    const reg = registryOf([a]);
    const names = (r) => r.matches.map((x) => x.filename);
    const first = await search(reg, { vault: 'a', query: 'q' });
    assert.deepEqual(names(first), ['top1.md', 'top2.md', 'top3.md']);
    assert.equal(first.truncated.continueWith.fileOffset, 3);
    assert.equal(first.truncated.filesNotShown, 3);
    assert.equal(first.budget.filesNotShown, 3, 'the budget counts the held-back files too');
    const from1 = await search(reg, { vault: 'a', query: 'q', fileOffset: 1 });
    assert.deepEqual(names(from1), ['top2.md', 'top3.md']);
    assert.equal(from1.truncated.continueWith.fileOffset, 3);
    await assert.rejects(search(reg, { vault: 'a', query: 'q', fileOffset: 3 }), (err) => {
      assert.equal(err.code, 'ERR_SEARCH_UNMEASURABLE');
      assert.equal(err.fileOffset, 3);
      assert.equal(err.nextFileOffset, 5);
      return true;
    });
    assert.deepEqual(names(await search(reg, { vault: 'a', query: 'q', fileOffset: 5 })), ['after.md']);
    const unbudgeted = await search(reg, { vault: 'a', query: 'q', fileOffset: 0, maxResponseChars: 0 });
    assert.deepEqual(names(unbudgeted), ['top1.md', 'top2.md', 'top3.md'], 'no budget: the barrier still stops the page');
    assert.equal(unbudgeted.truncated.continueWith.fileOffset, 3);
    const p = await fakeVault('p', [file('p1.md', 2)], { links: false });
    const fan = await search(registryOf([p, a], { vault: 'p', also: ['a'] }), { vault: '@bound', query: 'q' });
    assert.deepEqual(fan.perVault.find((e) => e.vault === 'p').matches.map((x) => x.filename), ['p1.md'], 'the healthy vault is kept');
    const ea = fan.perVault.find((e) => e.vault === 'a');
    assert.ok(ea.matches.length <= 3);
    assert.equal(ea.truncated.continueWith.fileOffset, ea.matches.length);
    assert.equal(ea.truncated.filesNotShown, 6 - ea.matches.length);
    assert.equal(fan.budget.filesNotShown, 6 - ea.matches.length);
  });

  test('a barrier is found before anything reads the answer: no budget, links, a full prefix, a complete order (control review 3)', async () => {
    const deep = (leaf) => `${'['.repeat(CANONICAL_MAX_DEPTH + 1)}${leaf}${']'.repeat(CANONICAL_MAX_DEPTH + 1)}`;
    const f = (name, score, extra = '', positions = 1) => `{"filename":${JSON.stringify(name)},"score":${score},"matches":[${Array.from({ length: positions }, (_, k) => `{"match":{"start":${k},"end":${k + 1}},"context":"c${k}"}`).join(',')}]${extra}}`;
    const ties = `${f('t.md', 2, `,"deep":${deep(1)}`)},${f('t.md', 2, `,"deep":${deep(2)}`)}`;
    const names = (r) => r.matches.map((x) => x.filename);
    // A — Codex: an unbudgeted first page sent the deep group and failed at the wire.
    const a = await rawVault('a', `[${f('top.md', 5)},${ties},${f('tail.md', 1)}]`);
    const nob = await search(registryOf([a]), { vault: 'a', query: 'q', maxResponseChars: 0 });
    assert.deepEqual(names(nob), ['top.md']);
    assert.equal(nob.truncated.continueWith.fileOffset, 1);
    assert.doesNotThrow(() => wireTextOf(nob), 'it can be sent');
    const p = await fakeVault('p', [file('p1.md', 2)], { links: false });
    for (const selector of ['@bound', '*']) {
      const fan = await search(registryOf([p, a], { vault: 'p', also: ['a'] }), { vault: selector, query: 'q', maxResponseChars: 0, ...(selector === '*' ? { confirmAllVaults: true } : {}) });
      const ea = fan.perVault.find((e) => e.vault === 'a');
      assert.deepEqual(names(ea), ['top.md'], selector);
      assert.equal(ea.truncated.continueWith.fileOffset, 1, selector);
      assert.deepEqual(names(fan.perVault.find((e) => e.vault === 'p')), ['p1.md'], selector);
      assert.doesNotThrow(() => wireTextOf(fan), selector);
    }
    // B — Codex: a held-back file whose name cannot be linked failed the whole first page.
    const b = await rawVault('b', `[${f('top.md', 5)},${ties},${f('tail\ud800.md', 1)}]`, { port: 27999 });
    const linked = await search(registryOf([b]), { vault: 'b', query: 'q' });
    assert.deepEqual(names(linked), ['top.md']);
    assert.deepEqual(Object.keys(linked.clickToOpenLinks), ['top.md'], 'only offered files are linked');
    // C — Codex: with files held back, capping positions made a page that fits uncapped go over.
    const c = await rawVault('c', `[${f('top.md', 5, '', 6)},${ties},${f('tail.md', 1)}]`);
    let budget = 100_000;
    let r;
    for (let k = 0; k < 4; k += 1) {
      r = await search(registryOf([c]), { vault: 'c', query: 'q', fileOffset: 0, maxResponseChars: budget });
      if (r.budget.responseChars === budget) break;
      budget = r.budget.responseChars;
    }
    assert.equal(r.matches[0].matches.length, 6, 'every position kept: the uncapped page fits');
    assert.ok(r.budget.responseChars <= budget);
    assert.equal(wireTextOf(r).length, r.budget.responseChars);
    // D — Codex: a vault cut at barrier 0 (no file offered) was left out of the
    // cut-vault count of the single-vault candidates, whose estimate then
    // discarded the page that fits — in one registry order of two.
    const x = await rawVault('@bound', `[${ties}]`);
    const y = await rawVault('*', `[{"filename":"j","score":1,"memo":"${'x'.repeat(450)}"}]`);
    const z = await rawVault('i', `[{"filename":"i","score":1,"memo":"${'x'.repeat(325)}"}]`);
    for (const order of [[x, y, z], [x, z, y]]) {
      const fan = await search(registryOf(order), { vault: '*', query: 'q', maxResponseChars: 1575 });
      assert.ok(fan.budget.responseChars <= 1575, `${order.map((v) => v.name)}: ${fan.budget.responseChars}`);
      assert.equal(wireTextOf(fan).length, fan.budget.responseChars);
    }
    // E — Codex: pagingOrder returned an order stable only up to a barrier.
    const one = (tag) => ({ filename: 's.md', score: 1, tag });
    const nest = (n, leaf) => { let v = leaf; for (let i = 0; i < n; i += 1) v = [v]; return v; };
    const deepTie = (leaf) => ({ filename: 't.md', score: 2, deep: nest(CANONICAL_MAX_DEPTH + 1, leaf) });
    assert.throws(() => pagingOrder([{ filename: 'top.md', score: 5 }, deepTie(1), deepTie(2), one('B'), one('A')]), (err) => err.code === 'ERR_SEARCH_UNMEASURABLE' && err.nextFileOffset === 3);
  });

  test('a vault with files held back is never shown as finished, even when another vault is the one cut (control review 3)', async () => {
    // Bench, after control review 3: step 1b (the uncapped prefix) shielded
    // the cut path, and dropping `!held[i]` from the finished test there
    // went unseen. Here the prefix does not fit, so the cut path runs, shows
    // every file vault a offers, and cuts vault b.
    const deep = (leaf) => `${'['.repeat(CANONICAL_MAX_DEPTH + 1)}${leaf}${']'.repeat(CANONICAL_MAX_DEPTH + 1)}`;
    const f = (name, score, extra = '') => `{"filename":${JSON.stringify(name)},"score":${score},"matches":[{"match":{"start":0,"end":1},"context":"c"}]${extra}}`;
    const a = await rawVault('a', `[${f('top.md', 5)},${f('t.md', 2, `,"deep":${deep(1)}`)},${f('t.md', 2, `,"deep":${deep(2)}`)},${f('tail.md', 1)}]`);
    const b = await fakeVault('b', [file('b1.md', 2), file('b2.md', 2), file('b3.md', 2), file('b4.md', 2)], { links: false });
    const reg = registryOf([a, b]);
    const whole = await search(reg, { vault: '*', query: 'q', maxResponseChars: 0 });
    const full = wireTextOf(whole).length;
    let seen = 0;
    for (let budget = full - 1; budget > 300; budget -= 40) {
      const r = await search(reg, { vault: '*', query: 'q', maxResponseChars: budget });
      const ea = r.perVault.find((e) => e.vault === 'a');
      const eb = r.perVault.find((e) => e.vault === 'b');
      if (ea.matches.length !== 1 || !eb.truncated) continue;
      seen += 1;
      assert.ok(ea.truncated, `budget ${budget}: vault a still holds files back`);
      assert.equal(ea.truncated.continueWith.fileOffset, 1, `budget ${budget}`);
      assert.equal(ea.truncated.filesNotShown, 3, `budget ${budget}`);
    }
    assert.ok(seen > 0, 'positive control: some budget shows all of a and cuts b');
  });

  test('a vault whose links fail is an error entry even with files held back; a plain tie stays reachable (control review 4)', async () => {
    const deep = (leaf) => `${'['.repeat(CANONICAL_MAX_DEPTH + 1)}${leaf}${']'.repeat(CANONICAL_MAX_DEPTH + 1)}`;
    const f = (name, score, extra = '') => `{"filename":${JSON.stringify(name)},"score":${score},"matches":[{"match":{"start":0,"end":1},"context":"c"}]${extra}}`;
    const names = (r) => r.matches.map((x) => x.filename);
    // A — Fable: held files were counted before the links were built, so a
    // vault whose links threw became a "cut" error entry and the call failed.
    const p = await fakeVault('p', [file('p1.md', 2)], { links: false });
    const b = await rawVault('b', `[${f('top\ud800.md', 5)},${f('t.md', 2, `,"deep":${deep(1)}`)},${f('t.md', 2, `,"deep":${deep(2)}`)},${f('tail.md', 1)}]`, { port: 27999 });
    const reg = registryOf([p, b], { vault: 'p', also: ['b'] });
    for (const selector of ['@bound', '*']) {
      for (const budget of [0, 600, undefined]) {
        const args = { vault: selector, query: 'q', ...(budget === undefined ? {} : { maxResponseChars: budget }), ...(selector === '*' ? { confirmAllVaults: true } : {}) };
        const r = await search(reg, args);
        const label = `${selector} ${budget}`;
        assert.deepEqual(names(r.perVault.find((e) => e.vault === 'p')), ['p1.md'], label);
        assert.equal(typeof r.perVault.find((e) => e.vault === 'b').error, 'string', label);
        assert.equal(r.budget?.filesNotShown ?? 0, 0, `${label}: nothing is said to be cut`);
      }
    }
    // B — Fable: a plain file tied on score and name with two deep ones was
    // swallowed into the refused group and never shown.
    const c = await rawVault('c', `[${f('top.md', 5)},${f('a.md', 2, `,"deep":${deep(1)}`)},${f('a.md', 2, ',"tag":"plain"')},${f('a.md', 2, `,"deep":${deep(2)}`)},${f('tail.md', 1)}]`);
    const one = registryOf([c]);
    const first = await search(one, { vault: 'c', query: 'q' });
    assert.deepEqual(names(first), ['top.md', 'a.md']);
    assert.equal(first.matches[1].tag, 'plain');
    assert.equal(first.truncated.continueWith.fileOffset, 2);
    await assert.rejects(search(one, { vault: 'c', query: 'q', fileOffset: 2 }), (err) => {
      assert.equal(err.fileOffset, 2);
      assert.equal(err.nextFileOffset, 4);
      assert.match(err.message, /results 2 to 3 .* each nested more than 1000000 levels deep/);
      return true;
    });
    assert.deepEqual(names(await search(one, { vault: 'c', query: 'q', fileOffset: 4 })), ['tail.md']);
    // One deep member alone in its tie has a stable place (last): no barrier,
    // so it is treated exactly as a deep value with a score of its own.
    const d = await rawVault('d', `[${f('a.md', 2, `,"deep":${deep(1)}`)},${f('a.md', 2, ',"tag":"plain"')}]`);
    const u = await rawVault('d', `[${f('a.md', 1, `,"deep":${deep(1)}`)},${f('a.md', 2, ',"tag":"plain"')}]`);
    const outcome = async (v) => search(registryOf([v]), { vault: 'd', query: 'q', maxResponseChars: 0 }).then(
      (r) => ({ ok: names(r) }), (err) => ({ code: err.code, fileOffset: err.fileOffset, nextFileOffset: err.nextFileOffset }));
    const tied = await outcome(d);
    assert.notEqual(tied.nextFileOffset, 2, 'not refused as a tied group');
    assert.deepEqual(tied, await outcome(u));
  });

  test('a value deeper than the tie-break walks is refused with a code, never a shared marker', () => {
    // Fable, phase-1 review 10: the walk's memory grew with depth, and 26
    // million levels of valid JSON aborted the process (heap exhausted, no
    // catch sees it). Past CANONICAL_MAX_DEPTH the walk stops and refuses.
    // Codex, phase-1 control review: the boundary is pinned exactly — a value
    // exactly CANONICAL_MAX_DEPTH deep is written in full.
    const nest = (n, leaf) => { let v = leaf; for (let i = 0; i < n; i += 1) v = [v]; return v; };
    assert.equal(canonicalText(nest(CANONICAL_MAX_DEPTH, 1)), `${'['.repeat(CANONICAL_MAX_DEPTH)}1${']'.repeat(CANONICAL_MAX_DEPTH)}`, 'at the limit, written in full');
    assert.throws(() => canonicalText(nest(CANONICAL_MAX_DEPTH + 1, 1)), (err) => {
      assert.equal(err.code, 'ERR_SEARCH_UNMEASURABLE');
      assert.match(err.message, /more than 1000000 levels deep/);
      return true;
    });
    // A getter throwing an error coded like ours is still only unreadable.
    const forged = Object.defineProperty({}, 'g', { enumerable: true, get() { const e = new Error('x'); e.code = 'ERR_SEARCH_UNMEASURABLE'; throw e; } });
    assert.equal(canonicalText(forged), '~unreadable');
  });

  test('review 7: the fallback is compared as sent (one file at 1 582 beats another at 1 599)', async () => {
    const spec = [['v0', [mini('a', 'c'.repeat(95))]], ['v1', [mini('a', 'c'.repeat(109))]],
      ['w0', [mini('a', 'c'.repeat(121))]], ['w1', [mini('a', 'c'.repeat(121))]], ['hh', [mini('z', 'z'.repeat(9999))]]];
    // Compact JSON (RTK phase 1): the first page that fits is 1 462 characters.
    const r = await fanOut(spec, { maxResponseChars: 1462 });
    assert.ok((await onWire(r)).length <= 1462, `${(await onWire(r)).length}`);
    // Below 1 462 no page fits, and the fallback chooses between the first
    // file alone and the smallest page measured. Each response sent must be
    // no larger than the one-file page AS IT WOULD BE SENT, rebuilt here from
    // the response itself (Codex's method).
    let compared = 0;
    for (let budget = 1387; budget < 1462; budget += 1) {
      const over = await fanOut(spec, { maxResponseChars: budget });
      if (!over.budget.overBudget || over.budget.filesShown < 2) continue;
      compared += 1;
      const names = over.perVault.map((e) => e.vault);
      const perVault = over.perVault.map((e, i) => (i === 0
        ? { vault: e.vault, matches: [spec[0][1][0]], truncated: undefined }
        : { vault: e.vault, matches: [], truncated: { filesShown: 0, filesNotShown: 1, firstFileShown: 0, continueWith: { vault: e.vault, contextLength: 100, fileOffset: 0, maxResponseChars: budget } } }))
        .map((e) => (e.truncated ? e : { vault: e.vault, matches: e.matches }));
      const counts = { filesShown: 1, filesNotShown: 4, matchPositionsOmitted: 0, cutVaults: names.slice(1) };
      const asSent = async (entries, overReason) => {
        let l = 0;
        for (let pass = 0; pass < 6; pass += 1) {
          const page = { ...over, perVault: entries, budget: describeBudget({ maxResponseChars: budget, maxMatchesPerFile: 5, counts, responseChars: l, multiVault: true, overReason, over: true, stuckVaults: 0 }) };
          const m = (await onWire(page)).length;
          if (m === l) break;
          l = m;
        }
        return l;
      };
      // Its cause as the router states it: the envelope when the page without
      // its file is over under that wording, the file otherwise.
      const bareLen = await asSent(perVault.map((e) => ({ ...e, matches: [] })), 'envelope');
      const len = await asSent(perVault, bareLen > budget ? 'envelope' : 'first-file');
      const sent = (await onWire(over)).length;
      assert.ok(sent <= len, `budget ${budget}: sent ${sent} (${over.budget.filesShown} files) where the one-file page is ${len}`);
    }
    assert.ok(compared > 0, 'positive control: some budget reached a multi-file fallback');
    // And the other way round: the smallest page measured shows v1's file
    // (1 599 as sent, under the envelope wording), and the first file alone is
    // SMALLER as sent (1 582, under the first-file wording). Found by sweeping
    // random shapes against the mutant that skips the comparison: in compact
    // JSON (RTK phase 1) the indented era's shape (115/113 characters) no
    // longer separates the two, nor does any with these vault and file names
    // and contexts of 100 to 125 characters (longer file names can — Codex,
    // phase-1 review).
    const turn = await fanOut([['w0nnnnnnnnnnn', [mini('a', 'c'.repeat(392))]], ['v1', [mini('a', 'c'.repeat(351))]], ['hh', [mini('z', 'z'.repeat(9999))]]],
      { maxResponseChars: 1194 });
    assert.equal(turn.budget.overBudget, true, 'positive control: no page fits');
    assert.deepEqual(perVaultCounts(turn), [1, 0, 0], `${(await onWire(turn)).length} characters`);
    assert.equal((await onWire(turn)).length, 1582);
  });

  // --- review 8 (Codex's shapes and figures) ---
  /** N vaults without links, `answerFor(i)` each, spread over ten local servers. */
  const manyVaults = async (N, answerFor) => {
    const bases = [];
    for (let s = 0; s < 10; s += 1) {
      const server = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => {
          const i = Number(/^\/v(\d+)\//.exec(req.url)?.[1]);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(answerFor(i)));
        });
      });
      server.keepAliveTimeout = 120_000;
      await new Promise((r) => server.listen({ port: 0, host: '127.0.0.1', backlog: 1024 }, r));
      servers.push(server);
      bases.push(`http://127.0.0.1:${server.address().port}`);
    }
    return Array.from({ length: N }, (_, i) => ({ name: `v${String(i).padStart(3, '0')}`, baseUrl: `${bases[i % 10]}/v${i}`, apiKey: 'k', timeoutMs: 30_000, remote: true }));
  };

  test('review 8: a tie is paged in the same order whatever order the vault serialises its keys in', async () => {
    const same = (c) => ({ filename: 'same', score: 1, matches: [{ context: c + 'x'.repeat(1100) }] });
    // Same values on every call; the second call writes A's keys in another order.
    const reordered = (f) => ({ score: f.score, matches: f.matches, filename: f.filename });
    const { vault, state } = await countingVault('a', (n) => (n === 1 ? [same('A'), same('B')] : [same('B'), reordered(same('A'))]));
    const reg = registryOf([vault]);
    const seen = [];
    let args = { vault: 'a', query: 'q', maxResponseChars: 2180 };
    for (let page = 0; page < 5; page += 1) {
      const r = await search(reg, args);
      seen.push(...r.matches.map((f) => f.matches[0].context[0]));
      if (!r.truncated) break;
      args = { ...r.truncated.continueWith, query: 'q' };
    }
    assert.ok(state.calls >= 2, 'positive control: the vault answered again');
    assert.deepEqual(seen.slice().sort(), ['A', 'B'], `pages gave ${seen.join(',')}`);
  });

  test('review 8: a one-file page that fits is found when the cheapest FILE is not the cheapest PAGE', async () => {
    // 151 first files cheaper as files but each adding the "positions left
    // out" sentence; the last one is larger as a file and loses no position.
    const N = 152;
    const vaults = await manyVaults(N, (i) => [i < N - 1
      ? { filename: 'f', matches: [{ context: 'c'.repeat(400) }, { context: 'c'.repeat(1000) }] }
      : { filename: 'f', matches: [{ context: 'c'.repeat(450) }] }]);
    // Compact JSON (RTK phase 1): that page is exactly 32 809 characters, and
    // at 32 808 no page fits.
    const r = await search(registryOf(vaults), { vault: '*', query: 'q', maxMatchesPerFile: 1, maxResponseChars: 32_809 });
    assert.equal(r.perVault.filter((e) => !Array.isArray(e.matches)).length, 0, 'the harness itself failed');
    assert.ok((await onWire(r)).length <= 32_809, `${(await onWire(r)).length}`);
    assert.equal(perVaultCounts(r)[N - 1], 1);
  });

  test('review 8: one vault shown whole is tried when that page is the one that fits', async () => {
    // Compact JSON (RTK phase 1): two 10-character files are found by the
    // other steps. A first file with five positions and a small second one
    // are not: at 1 113, the first budget where that page fits, only the
    // whole-vault candidate finds it (found by sweeping random shapes).
    const first = { filename: 'a', matches: Array.from({ length: 5 }, () => ({ context: 'c'.repeat(37) })) };
    const r = await fanOut([['aa', [first, mini('b', 'c'.repeat(3))]], ['zz', [mini('z', 'z'.repeat(9999))]]],
      { maxResponseChars: 1113 });
    assert.ok((await onWire(r)).length <= 1113, `${(await onWire(r)).length}`);
    assert.deepEqual(perVaultCounts(r), [2, 0]);
  });

  test('review 8: arguments a JavaScript caller can hide are refused before any contact', async () => {
    const { vault, state } = await countingVault('a', () => [mini('a')]);
    const reg = registryOf([vault]);
    const hidden = Object.defineProperty({ vault: 'a', query: 'q' }, 'extra', { value: 1, enumerable: false });
    const cases = {
      'inherited query': Object.assign(Object.create({ query: 'q' }), { vault: 'a' }),
      'inherited unknown key': Object.assign(Object.create({ extra: 1 }), { vault: 'a', query: 'q' }),
      'symbol key': { vault: 'a', query: 'q', [Symbol('s')]: 1 },
      'non-enumerable key': hidden,
      'fileOffset 0 on "*"': { vault: '*', query: 'q', fileOffset: 0 },
    };
    for (const [label, args] of Object.entries(cases)) {
      assert.equal(searchArgsRefusal(args)?.code, 'ERR_SEARCH_BAD_ARGUMENT', label);
      await assert.rejects(search(reg, args), { code: 'ERR_SEARCH_BAD_ARGUMENT' }, label);
    }
    assert.equal(state.calls, 0, 'no refused call reached the vault');
    await search(reg, Object.assign(Object.create(null), { vault: 'a', query: 'q' }));
    assert.equal(state.calls, 1, 'positive control: a plain object with no prototype passes');
  });

  test('review 8: a file name that is not a string cannot fail the other vaults', async () => {
    const odd = [{ filename: { toString: 'nom' }, score: 1, matches: [{ context: 'x' }] }, { filename: 'b', score: 1, matches: [{ context: 'y' }] }];
    const r = await fanOut([['ok', [mini('a')]], ['odd', odd]], { maxResponseChars: 100 });
    assert.equal(r.perVault.length, 2);
    // Control review 3 moved the paging order into the per-vault call, where
    // a throw becomes that vault's error: the odd vault must answer, not fail.
    const oddEntry = r.perVault.find((e) => e.vault === 'odd');
    assert.equal(oddEntry.error, undefined, 'the odd vault answered');
    assert.ok(Array.isArray(oddEntry.matches));
    assert.equal(r.budget.overBudget, true, 'positive control: the cut ran');
  });

  test('review 8: contextLength is declared >= 0 in the published schema, as the guard enforces', () => {
    const tool = _internals.TOOLS?.find?.((t) => t.name === 'search');
    assert.ok(tool, 'the search tool definition is reachable');
    assert.equal(tool.inputSchema.properties.contextLength.minimum, 0);
  });

  test('an envelope too large with no file is said to be the envelope, never a "first file"', async () => {
    const v = await fakeVault('a', []);
    const r = await search(registryOf([v]), { vault: 'a', query: 'q'.repeat(1400), maxResponseChars: 1000 });
    assert.equal(r.budget.overBudget, true);
    assert.equal(r.budget.overBudgetReason, 'envelope');
    assert.equal(r.budget.filesShown, 0);
    assert.doesNotMatch(r.budget.note, /first matching file/);
  });
});

// Phase-1 review 6 (Fable): checks that read a key, a size or one fixture
// order let value mutations through — 27 of them passed the suite. These
// compare the values themselves. Tests drafted by Fable, run here against
// each mutant they name.
describe('search tool — the values a page states, not only its keys (phase-1 review 6)', () => {
  const scored = (name, score, ctx = 'c'.repeat(600)) => ({ filename: name, score, matches: [{ context: ctx }, { context: ctx }, { context: ctx }] });

  test('a cut answer is paged best score first, a score that is not a number last', async () => {
    const answer = [scored('low.md', -9), scored('none.md', null), scored('top.md', -1), scored('mid.md', -4)];
    const reg = registryOf([await fakeVault('a', answer)]);
    const names = [];
    let args = { vault: 'a', query: 'q', maxResponseChars: 2600 };
    for (let page = 0; page < 8; page += 1) {
      const r = await search(reg, args);
      names.push(...r.matches.map((f) => f.filename));
      if (!r.truncated) break;
      args = { ...r.truncated.continueWith, query: 'q' };
    }
    assert.deepEqual(names, ['top.md', 'mid.md', 'low.md', 'none.md']);
  });

  test('a name that is not a string is paged after every string name', async () => {
    // The number 0 as a name: its canonical text "0" sorts BEFORE both string
    // names, so only the type rule puts it last (an object name, whose text
    // starts with "{", sorted last without the rule — Codex, phase-1 review 7).
    const odd = { filename: 0, score: 1, matches: [{ context: 'c'.repeat(900) }] };
    const reg = registryOf([await fakeVault('a', [odd, scored('zz.md', 1), scored('aa.md', 1)])]);
    const names = [];
    let args = { vault: 'a', query: 'q', maxResponseChars: 2600 };
    for (let page = 0; page < 8; page += 1) {
      const r = await search(reg, args);
      if (page === 0) assert.ok(r.truncated, 'positive control: the answer is cut');
      names.push(...r.matches.map((f) => f.filename));
      if (!r.truncated) break;
      args = { ...r.truncated.continueWith, query: 'q' };
    }
    assert.deepEqual(names, ['aa.md', 'zz.md', 0]);
  });

  test('a fan-out\'s next page carries the caller\'s options and the counts of its cut vault', async () => {
    // Codex, phase-1 review 7: the continuation test above uses one vault;
    // the fan-out builds its own block, and wrong values there passed.
    const files = (p) => Array.from({ length: 12 }, (_, i) => scored(`${p}${String(i).padStart(2, '0')}.md`, -1));
    const reg = registryOf([await fakeVault('p', files('p')), await fakeVault('s', files('s'))]);
    const r = await search(reg, { vault: '*', query: 'q', contextLength: 37, maxMatchesPerFile: 2, maxResponseChars: 9000 });
    const e = r.perVault.find((x) => x.vault === 'p');
    assert.ok(e.truncated && e.matches.length >= 2, `positive control: p is cut after several files (${e.matches.length})`);
    const shown = e.matches.length;
    assert.deepEqual(e.truncated.continueWith, { vault: 'p', contextLength: 37, fileOffset: shown, maxMatchesPerFile: 2, maxResponseChars: 9000 });
    assert.equal(e.truncated.firstFileShown, 0);
    assert.equal(e.truncated.filesShown, shown);
    assert.equal(e.truncated.filesNotShown, 12 - shown);
    const next = await search(reg, { ...e.truncated.continueWith, query: 'q' });
    assert.equal(next.matches[0].filename, `p${String(shown).padStart(2, '0')}.md`);
    assert.equal(next.truncated?.firstFileShown ?? shown, shown);
  });

  test('the query and contextLength echoed are the ones sent to the vault', async () => {
    // Codex, phase-1 review 7: an echo could say "needle" and 37 while the
    // request carried "q" and 100.
    const seen = [];
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        seen.push(new URL(req.url, 'http://x').searchParams);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([scored('a.md', -1)]));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    const v = { name: 'a', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true };
    for (const vault of ['a', '*']) {
      seen.length = 0;
      const r = await search(registryOf([v]), { vault, query: 'needle', contextLength: 37 });
      assert.equal(seen.length, 1, vault);
      assert.equal(seen[0].get('query'), 'needle', vault);
      assert.equal(seen[0].get('contextLength'), '37', vault);
      assert.equal(r.query, 'needle', vault);
      assert.equal(r.contextLength, 37, vault);
    }
  });

  test('maxMatchesPerFile 0 through the tool keeps every position of a shown file', async () => {
    // Codex, phase-1 review 7: the tool could read 0 as "unset" (5) with the
    // packer's own test green.
    const ten = { filename: 'ten.md', score: -1, matches: Array.from({ length: 10 }, (_, i) => ({ context: `${i}`.repeat(50) })) };
    const answer = [ten, ...Array.from({ length: 6 }, (_, i) => scored(`o${i}.md`, -2))];
    const r = await search(registryOf([await fakeVault('a', answer)]), { vault: 'a', query: 'q', maxMatchesPerFile: 0, maxResponseChars: 3000 });
    assert.ok(r.truncated, 'positive control: the answer is cut');
    assert.equal(r.matches[0].filename, 'ten.md');
    assert.equal(r.matches[0].matches.length, 10);
    // In their order (reversed positions passed the count — Codex, phase-1
    // review 9).
    assert.deepEqual(r.matches[0].matches, ten.matches);
    assert.equal(Object.hasOwn(r.matches[0], 'matchesOmitted'), false);
  });

  test('the cause of an overshoot is measured without the files AND their links', async () => {
    // Codex, phase-1 review 7: measuring the bare page with the files' links
    // still in it blamed the envelope although, without files and links, it
    // fits; the cause is the one file shown.
    const long = `${'p'.repeat(300)}.md`;
    const r = await search(registryOf([await fakeVault('a', [{ filename: long, score: -1, matches: [{ context: 'a'.repeat(2000) }] }])]), { vault: 'a', query: 'q', maxResponseChars: 1000 });
    assert.ok(r.clickToOpenLinks && Object.hasOwn(r.clickToOpenLinks, long), 'positive control: the file is linked');
    assert.equal(r.budget.overBudget, true);
    assert.equal(r.budget.overBudgetReason, 'first-file');
  });

  test('an answer that fits keeps the vault\'s own order (one vault and fan-out)', async () => {
    const answer = [scored('z.md', -5, 'c'), scored('a.md', -1, 'c'), scored('m.md', -3, 'c')];
    const vaults = [await fakeVault('p', answer), await fakeVault('s', answer)];
    const one = await search(registryOf(vaults), { vault: 'p', query: 'q' });
    assert.equal(Object.hasOwn(one, 'budget'), false, 'positive control: not cut');
    assert.deepEqual(one.matches.map((f) => f.filename), ['z.md', 'a.md', 'm.md']);
    const all = await search(registryOf(vaults, { vault: 'p', also: ['s'] }), { vault: '@bound', query: 'q' });
    for (const e of all.perVault) assert.deepEqual(e.matches.map((f) => f.filename), ['z.md', 'a.md', 'm.md'], e.vault);
  });

  test('the next page carries contextLength and the budget, and says where it starts', async () => {
    const answer = Array.from({ length: 9 }, (_, i) => scored(`n${i}.md`, -1));
    const reg = registryOf([await fakeVault('a', answer)]);
    const first = await search(reg, { vault: 'a', query: 'q', contextLength: 37, maxResponseChars: 6321 });
    assert.ok(first.truncated && first.matches.length >= 2, 'positive control: cut, several files on the first page (a fileOffset of 1 would then be wrong)');
    assert.equal(first.truncated.firstFileShown, 0);
    const next = first.truncated.continueWith;
    assert.deepEqual(next, { vault: 'a', contextLength: 37, fileOffset: first.matches.length, maxResponseChars: 6321 });
    const second = await search(reg, { ...next, query: 'q' });
    assert.ok(second.truncated, 'positive control: a third page exists');
    assert.equal(second.fileOffset, first.matches.length);
    assert.equal(second.truncated.firstFileShown, first.matches.length);
    assert.equal(second.truncated.filesShown, second.matches.length);
    assert.equal(second.truncated.filesNotShown, 9 - first.matches.length - second.matches.length);
    assert.equal(second.budget.filesShown, second.matches.length);
    assert.equal(second.budget.filesNotShown, second.truncated.filesNotShown);
    assert.match(second.budget.note, new RegExp(` ${second.truncated.filesNotShown} matching file\\(s\\) were not shown`));
    // One vault: the note names no vault count (the fan-out wording passed —
    // Fable, phase-1 review 8).
    assert.doesNotMatch(second.budget.note, /\(in \d+ vault/);
  });

  test('the budget field states the positions left out and the knobs applied', async () => {
    const answer = Array.from({ length: 4 }, (_, i) => ({ filename: `n${i}.md`, score: -1, matches: Array.from({ length: 7 + i }, () => ({ context: 'c'.repeat(300) })) }));
    const reg = registryOf([await fakeVault('a', answer)]);
    const r = await search(reg, { vault: 'a', query: 'q', maxMatchesPerFile: 2, maxResponseChars: 4000 });
    const omitted = r.matches.reduce((s, f) => s + f.matchesOmitted, 0);
    assert.ok(omitted > 0 && r.matches.length >= 2, 'positive control: positions were left out of several files');
    assert.equal(r.budget.matchPositionsOmitted, omitted);
    assert.match(r.budget.note, new RegExp(`^.*? ${omitted} match position\\(s\\) were left out: each file shows at most its first 2 `));
    assert.equal(r.budget.maxResponseChars, 4000);
    assert.equal(r.budget.maxMatchesPerFile, 2);
  });

  test('the note counts the cut vaults that cannot be named, not every cut vault', async () => {
    const files = (p) => Array.from({ length: 40 }, (_, i) => scored(`${p}${i}.md`, -1, 'y'.repeat(1500)));
    const vaults = [await fakeVault('<env>', files('e')), await fakeVault('b', files('b')), await fakeVault('c', files('c'))];
    const r = await search(registryOf(vaults), { vault: '*', query: 'q' });
    assert.equal(r.perVault.filter((e) => e.truncated).length, 3, 'positive control: three cut vaults');
    assert.match(r.budget.note, / 1 cut vault\(s\) cannot be named/);
  });

  test('a budget of exactly the size sent changes nothing; one less is said', async () => {
    const list = registryOf([await fakeVault('a', [scored('a.md', -1), scored('b.md', -1)])]);
    const nonList = registryOf([await fakeVault('a', { error: 'x'.repeat(500) })]);
    for (const reg of [list, nonList]) {
      const uncut = await search(reg, { vault: 'a', query: 'q', maxResponseChars: 0 });
      const size = (await onWire(uncut)).length;
      const exact = await search(reg, { vault: 'a', query: 'q', maxResponseChars: size });
      assert.equal(Object.hasOwn(exact, 'budget'), false, 'exactly at the budget: sent as is');
      // As is means every result (dropping one passed the line above —
      // Codex, phase-1 review 7).
      // The whole response, links included (dropping the links of an answer
      // that fits exactly passed a comparison of its results — Codex,
      // phase-1 review 9).
      assert.deepEqual(exact, uncut);
      const under = await search(reg, { vault: 'a', query: 'q', maxResponseChars: size - 1 });
      assert.ok(under.budget, 'one character over the budget: the response says what happened');
      const sent = (await onWire(under)).length;
      assert.equal(under.budget.responseChars, sent);
      assert.equal(under.budget.overBudget === true, sent > size - 1);
    }
  });
});

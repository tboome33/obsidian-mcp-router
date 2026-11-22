/**
 * Phase 3 of the RTK borrowings — a size budget for plain-search responses.
 *
 * The incident shape is measured, not invented: one search of ONE vault
 * matched 8 notes and returned 16 439 match positions (1 197 876 bytes),
 * because the REST search returns every occurrence of every query word. The
 * fixtures below reproduce that shape: few files, very many positions.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  applySearchBudget,
  resolveBudgetOptions,
  fileCost,
  DEFAULT_MAX_RESPONSE_CHARS,
  DEFAULT_MAX_MATCHES_PER_FILE,
} from '../src/helpers/search-budget.mjs';
import { search } from '../src/tools/search.mjs';

const CTX = 'x'.repeat(100);

function file(name, positions, { ctx = CTX } = {}) {
  return {
    filename: name,
    score: -1,
    matches: Array.from({ length: positions }, (_, i) => ({ match: { start: i, end: i + 2, source: 'content' }, context: `${i}:${ctx}` })),
  };
}

const continueArgs = (entry, nextOffset) => ({ vault: entry.vault, query: 'q', fileOffset: nextOffset });
const opts = (o = {}) => ({ ...resolveBudgetOptions(o), continueArgs });
const wire = (x) => JSON.stringify(x, null, 2);

describe('applySearchBudget — below the budget nothing changes', () => {
  test('a small answer is returned as the very same array, with no budget', () => {
    const entries = [{ vault: 'a', matches: [file('a.md', 3)] }];
    const r = applySearchBudget(entries, opts());
    assert.equal(r.entries, entries);
    assert.equal(r.budget, null);
  });

  test('maxResponseChars 0 disables the budget, even on the incident shape', () => {
    const entries = [{ vault: 'a', matches: [file('a.md', 5000)] }];
    const r = applySearchBudget(entries, opts({ maxResponseChars: 0 }));
    assert.equal(r.entries, entries);
    assert.equal(r.budget, null);
  });
});

describe('applySearchBudget — the incident shape', () => {
  const big = Array.from({ length: 8 }, (_, i) => file(`n${i}.md`, [10192, 1083, 2000, 900, 1200, 600, 300, 164][i]));
  const entries = [{ vault: 'a', matches: big }];
  const positions = big.reduce((s, f) => s + f.matches.length, 0);

  test('positive control: uncut, the fixture is far over the budget', () => {
    assert.equal(positions, 16439);
    assert.ok(wire(entries).length > 10 * DEFAULT_MAX_RESPONSE_CHARS);
  });

  test('cut: every file is still shown, each with its first positions, and the answer fits', () => {
    const r = applySearchBudget(entries, opts());
    const [cut] = r.entries;
    assert.equal(cut.matches.length, 8, 'the 8 matching files are all named');
    assert.equal(cut.truncated, undefined);
    cut.matches.forEach((f, i) => {
      assert.equal(f.matches.length, DEFAULT_MAX_MATCHES_PER_FILE);
      assert.equal(f.matchesOmitted, big[i].matches.length - DEFAULT_MAX_MATCHES_PER_FILE);
      // The kept positions are the note's own text, unshortened.
      assert.deepEqual(f.matches, big[i].matches.slice(0, DEFAULT_MAX_MATCHES_PER_FILE));
    });
    assert.equal(r.budget.matchPositionsOmitted, positions - 8 * DEFAULT_MAX_MATCHES_PER_FILE);
    assert.equal(r.budget.filesNotShown, 0);
    assert.ok(wire(r).length < DEFAULT_MAX_RESPONSE_CHARS, `${wire(r).length}`);
  });

  test('the input is not mutated', () => {
    applySearchBudget(entries, opts());
    assert.equal(big[0].matches.length, 10192);
    assert.equal(Object.hasOwn(big[0], 'matchesOmitted'), false);
  });

  test('maxMatchesPerFile 0 keeps every position: the budget then cuts files instead', () => {
    const r = applySearchBudget(entries, opts({ maxMatchesPerFile: 0 }));
    const [cut] = r.entries;
    assert.ok(cut.matches.length >= 1 && cut.matches.length < 8);
    for (const f of cut.matches) assert.equal(Object.hasOwn(f, 'matchesOmitted'), false);
    assert.equal(cut.truncated.continueWith.fileOffset, cut.matches.length);
  });
});

describe('applySearchBudget — files, shared across vaults', () => {
  const many = (prefix, n) => Array.from({ length: n }, (_, i) => file(`${prefix}${String(i).padStart(3, '0')}.md`, 3, { ctx: 'y'.repeat(1500) }));

  test('two vaults share the budget rank by rank instead of the first taking it all', () => {
    const entries = [{ vault: 'a', matches: many('a', 60) }, { vault: 'b', matches: many('b', 60) }];
    const r = applySearchBudget(entries, opts());
    const [a, b] = r.entries;
    assert.ok(a.matches.length > 0 && b.matches.length > 0);
    assert.ok(Math.abs(a.matches.length - b.matches.length) <= 1, `${a.matches.length} vs ${b.matches.length}`);
    assert.ok(a.truncated && b.truncated);
    assert.equal(r.budget.filesShown + r.budget.filesNotShown, 120);
    assert.ok(wire(r).length <= DEFAULT_MAX_RESPONSE_CHARS, `${wire(r).length}`);
  });

  test('a vault with few results leaves its share to the others', () => {
    const entries = [{ vault: 'a', matches: many('a', 2) }, { vault: 'b', matches: many('b', 60) }];
    const r = applySearchBudget(entries, opts());
    assert.equal(r.entries[0].matches.length, 2);
    assert.equal(r.entries[0].truncated, undefined);
    assert.ok(r.entries[1].matches.length > r.entries[0].matches.length);
  });

  test('errors are never budgeted and never dropped', () => {
    const err = { vault: 'down', error: 'connect ECONNREFUSED' };
    const entries = [{ vault: 'a', matches: many('a', 60) }, err];
    const r = applySearchBudget(entries, opts());
    assert.equal(r.entries[1], err);
  });

  test('the first file is admitted even when alone it exceeds the budget', () => {
    const entries = [{ vault: 'a', matches: [file('huge.md', 2, { ctx: 'z'.repeat(50_000) }), file('b.md', 1)] }];
    const r = applySearchBudget(entries, opts());
    assert.equal(r.entries[0].matches.length, 1);
    assert.equal(r.entries[0].matches[0].filename, 'huge.md');
    assert.equal(r.entries[0].truncated.continueWith.fileOffset, 1);
  });

  test('matchPositionsOmitted counts the shown files only', () => {
    const entries = [{ vault: 'a', matches: [file('a.md', 9, { ctx: 'y'.repeat(30_000) }), file('b.md', 9, { ctx: 'y'.repeat(30_000) })] }];
    const r = applySearchBudget(entries, opts({ maxMatchesPerFile: 1 }));
    assert.equal(r.entries[0].matches.length, 1);
    assert.equal(r.budget.matchPositionsOmitted, 8);
  });
});

describe('applySearchBudget — the rest is fetched page by page, without gap or repeat', () => {
  test('following continueWith until no truncation yields every file exactly once, in order', () => {
    const files = Array.from({ length: 97 }, (_, i) => file(`f${String(i).padStart(3, '0')}.md`, 4, { ctx: 'w'.repeat(900) }));
    const seen = [];
    let offset = 0;
    let pages = 0;
    for (;;) {
      pages += 1;
      assert.ok(pages < 100, 'no progress');
      const r = applySearchBudget([{ vault: 'a', matches: files }], opts({ fileOffset: offset }));
      const [cut] = r.entries;
      seen.push(...cut.matches.map((f) => f.filename));
      if (!cut.truncated) break;
      assert.equal(cut.truncated.firstFileShown, offset);
      offset = cut.truncated.continueWith.fileOffset;
    }
    assert.ok(pages > 1, 'the fixture must need several pages');
    assert.deepEqual(seen, files.map((f) => f.filename));
  });
});

describe('resolveBudgetOptions', () => {
  test('defaults', () => {
    assert.deepEqual(resolveBudgetOptions({}), { maxResponseChars: 40_000, maxMatchesPerFile: 5, fileOffset: 0 });
  });
  for (const bad of [-1, 1.5, '10', null, NaN, true]) {
    test(`refuses ${typeof bad === 'number' && Number.isNaN(bad) ? 'NaN' : JSON.stringify(bad)}`, () => {
      assert.throws(() => resolveBudgetOptions({ maxResponseChars: bad }), /whole number/);
      assert.throws(() => resolveBudgetOptions({ fileOffset: bad }), /whole number/);
    });
  }
  test('fileCost grows with the text', () => {
    assert.ok(fileCost(file('a.md', 2)) < fileCost(file('a.md', 20)));
  });
});

// ---------------------------------------------------------------------------
// Through the tool, against fake REST vaults
// ---------------------------------------------------------------------------

const servers = [];
after(() => Promise.all(servers.map((s) => new Promise((r) => s.close(r)))));

async function fakeVault(name, answer) {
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
  return { name, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true };
}

async function closedVault(name) {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return { name, baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', timeoutMs: 3000, remote: true };
}

function registryOf(vaults, binding = null) {
  return {
    vaults,
    workspaceBinding: binding,
    resolveVault(n) {
      const v = n === undefined ? vaults[0] : vaults.find((x) => x.name === n);
      if (!v) throw new Error(`unknown vault ${n}`);
      return v;
    },
  };
}

describe('search tool — the budget on the wire', () => {
  test('a small answer keeps its legacy shape, key for key', async () => {
    const answer = [file('a.md', 2)];
    const reg = registryOf([await fakeVault('a', answer)]);
    const r = await search(reg, { vault: 'a', query: 'q' });
    assert.deepEqual(Object.keys(r).filter((k) => k !== 'clickToOpenLinks'), ['vault', 'query', 'contextLength', 'matches']);
    assert.deepEqual(r.matches, answer);
  });

  test('the incident shape fits, and continueWith fetches every file through the real tool', async () => {
    const answer = Array.from({ length: 40 }, (_, i) => file(`n${String(i).padStart(2, '0')}.md`, 300, { ctx: 'v'.repeat(400) }));
    const reg = registryOf([await fakeVault('a', answer)]);
    const seen = [];
    let args = { vault: 'a', query: 'q' };
    for (let pages = 1; ; pages += 1) {
      assert.ok(pages < 50);
      const r = await search(reg, args);
      assert.ok(wire(r).length <= DEFAULT_MAX_RESPONSE_CHARS + 2000, `${wire(r).length}`);
      seen.push(...r.matches.map((f) => f.filename));
      if (!r.truncated) break;
      assert.ok(r.budget && /continueWith/.test(r.budget.note));
      args = r.truncated.continueWith;
      assert.equal(args.vault, 'a');
      assert.equal(args.query, 'q');
    }
    assert.deepEqual(seen, answer.map((f) => f.filename));
  });

  test('"@bound": one budget for both vaults, a dead vault still reported', async () => {
    const big = (p) => Array.from({ length: 40 }, (_, i) => file(`${p}${i}.md`, 50, { ctx: 'u'.repeat(800) }));
    const vaults = [await fakeVault('p', big('p')), await fakeVault('s', big('s')), await closedVault('dead')];
    const reg = registryOf(vaults, { vault: 'p', also: ['s', 'dead'] });
    const r = await search(reg, { vault: '@bound', query: 'q' });
    const byName = Object.fromEntries(r.perVault.map((e) => [e.vault, e]));
    assert.ok(byName.p.matches.length > 0 && byName.s.matches.length > 0);
    assert.equal(byName.p.truncated.continueWith.vault, 'p');
    assert.equal(byName.s.truncated.continueWith.vault, 's');
    assert.equal(typeof byName.dead.error, 'string');
    assert.ok(r.unanswered.some((u) => u.vault === 'dead'), 'the gap is still reported');
    assert.ok(r.budget.filesNotShown > 0);
    assert.ok(wire(r).length <= DEFAULT_MAX_RESPONSE_CHARS + 4000, `${wire(r).length}`);
  });

  test('fileOffset across several vaults is refused before any vault is asked', async () => {
    const reg = registryOf([await closedVault('p')], { vault: 'p', also: [] });
    await assert.rejects(() => search(reg, { vault: '@bound', query: 'q', fileOffset: 3 }), /fileOffset applies to one vault/);
  });

  test('a malformed budget is refused, never read as "no limit"', async () => {
    const reg = registryOf([await closedVault('p')]);
    await assert.rejects(() => search(reg, { vault: 'p', query: 'q', maxResponseChars: -5 }), /whole number/);
  });
});

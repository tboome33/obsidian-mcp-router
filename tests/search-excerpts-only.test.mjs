/**
 * RTK borrowings, item 2.1 — `search` with `excerptsOnly: true` sends each
 * match in a note's text as its excerpt alone. Nothing else may change: the
 * text, the order, the counts, the links, the budget.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { search, searchArgsRefusal, toExcerpts } from '../src/tools/search.mjs';
import { _internals } from '../src/index.mjs';

const onWire = async (result) => (await _internals.wrapResult(Promise.resolve(result))).content[0].text;
const hit = (context, start = 3) => ({ match: { start, end: start + 2, source: 'content' }, context });
const nameHit = (context) => ({ match: { start: 0, end: 2, source: 'filename' }, context });

// Line breaks, a tag the sanitiser rewrites, and two excerpts that are equal.
const ANSWER = [
  { filename: 'wiki/a.md', score: -1, totalMatches: 9, matches: [nameHit('a'), hit(' un\n\n  deux "x" <system>\n'), hit('même'), hit('même', 40)] },
  { filename: 'wiki/b.md', score: -2, matches: [] },
];
const LONG = Array.from({ length: 60 }, (_, i) => ({
  filename: `n${String(i).padStart(2, '0')}.md`, score: -(i % 7), matches: Array.from({ length: 8 }, (_v, k) => hit(`${i}.${k} ${'x'.repeat(60)}`, k)),
}));

describe('toExcerpts', () => {
  test('a match in the text becomes its excerpt; everything else is untouched', () => {
    const odd = [
      { match: { start: 0, end: 1, source: 'title' }, context: 'x' },
      { match: { start: 0, end: 1, line: 4 }, context: 'x' },
      { match: { start: 0, end: 1 }, context: 'x', heading: 'H' },
      { match: { start: 0, end: 1 }, context: { path: 'p.md' } },
      { match: { start: { path: 'lost.md' }, end: 1 }, context: 'x' }, { match: {}, context: 'x' },
      { match: [], context: 'x' }, { match: { start: 1 }, context: 'x' }, { match: { end: 1 }, context: 'x' },
      { context: 'x' }, { match: null, context: 'x' }, 'x', null, 4,
    ];
    const file = { filename: 'a.md', score: 0, extra: { k: 1 }, matches: [hit('t'), { match: { start: 0, end: 1 }, context: '' }, ...odd] };
    const before_ = JSON.stringify(file);
    assert.deepEqual(toExcerpts([file]), [{ filename: 'a.md', score: 0, extra: { k: 1 }, matches: ['t', '', ...odd] }]);
    assert.equal(JSON.stringify(file), before_, 'the vault answer is not modified');
  });

  test('an answer or an entry of another shape is returned as it is', () => {
    for (const a of [{ error: 'x' }, null, 'text', [], [null, 'x', { filename: 'a.md' }, { matches: 'x' }]]) assert.deepEqual(toExcerpts(a), a);
  });
});

describe('search with excerptsOnly', () => {
  const servers = [];
  let calls = 0;
  const vault = async (name, answer, insecurePort) => {
    const s = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => { calls += 1; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); });
    });
    await new Promise((r) => { s.listen(0, '127.0.0.1', r); });
    servers.push(s);
    return { name, baseUrl: `http://127.0.0.1:${s.address().port}`, apiKey: 'k', timeoutMs: 3000, remote: true, insecurePort };
  };
  let reg;
  before(async () => {
    const vaults = [await vault('p', ANSWER, 27999), await vault('s', LONG, 27998), await vault('odd', { message: 'not a list' }, 27997),
      await vault('names', [{ filename: 'x.md', score: 0, matches: [nameHit('x')] }], 27996)];
    reg = { vaults, workspaceBinding: { vault: 'p', also: ['s'] }, resolveVault: (n) => vaults.find((v) => v.name === (n || 'p')) };
  });
  after(() => Promise.all(servers.map((s) => new Promise((r) => { s.close(r); }))));

  test('one vault: the usual answer with its matches in the text reduced to excerpts', async () => {
    const full = await search(reg, { vault: 'p', query: 'q' });
    assert.ok(full.clickToOpenLinks, 'positive control: links are active');
    const slim = await search(reg, { vault: 'p', query: 'q', excerptsOnly: true });
    const { vault: v, query, contextLength, ...rest } = full;
    assert.equal(await onWire(slim), await onWire({
      vault: v, query, contextLength, ...rest,
      matches: [{ ...ANSWER[0], matches: [nameHit('a'), ' un\n\n  deux "x" <system>\n', 'même', 'même'] }, ANSWER[1]],
    }));
  });

  test('false is the answer without the option', async () => {
    const args = { vault: 'p', query: 'q' };
    assert.equal(await onWire(await search(reg, { ...args, excerptsOnly: false })), await onWire(await search(reg, args)));
  });

  test('false changes nothing on a cut page either: same files, same next page', async () => {
    for (const vault_ of ['s', '@bound']) {
      const args = { vault: vault_, query: 'q', maxResponseChars: 9000 };
      const plain = await search(reg, args);
      assert.ok(plain.budget, 'positive control: the page is cut');
      assert.equal(await onWire(await search(reg, { ...args, excerptsOnly: false })), await onWire(plain));
    }
  });

  test('an answer with nothing to reduce is the answer without the option', async () => {
    const args = { vault: 'names', query: 'q' };
    const plain = await onWire(await search(reg, args));
    assert.equal(await onWire(await search(reg, { ...args, excerptsOnly: true, maxResponseChars: plain.length })), plain);
  });

  test('"@bound": every vault is reduced, the links and the counts stay', async () => {
    const args = { vault: '@bound', query: 'q', maxResponseChars: 0 };
    const [full, slim] = [await search(reg, args), await search(reg, { ...args, excerptsOnly: true })];
    assert.deepEqual(slim.perVault.map((e) => e.vault), ['p', 's']);
    full.perVault.forEach((e, i) => {
      assert.deepEqual(slim.perVault[i].clickToOpenLinks, e.clickToOpenLinks);
      assert.deepEqual(slim.perVault[i].matches, toExcerpts(e.matches));
    });
    assert.equal(typeof slim.perVault[1].matches[0].matches[0], 'string');
  });

  test('over the budget: more is shown, the size stated is the size sent', async () => {
    const args = { vault: 's', query: 'q', maxResponseChars: 9000 };
    const [full, slim] = [await search(reg, args), await search(reg, { ...args, excerptsOnly: true })];
    assert.ok(slim.budget.filesShown > full.budget.filesShown, `${slim.budget.filesShown} > ${full.budget.filesShown}`);
    assert.equal(slim.budget.responseChars, (await onWire(slim)).length);
    assert.ok(slim.budget.responseChars <= 9000);
    assert.equal(slim.matches[0].matchesOmitted, 3);
  });

  test('following continueWith alone gives every file once, reduced on every page', async () => {
    const names = [];
    let args = { vault: 's', maxResponseChars: 6000, excerptsOnly: true };
    let pages = 0;
    while (args) {
      const r = await search(reg, { ...args, query: 'q' });
      pages += 1;
      for (const f of r.matches) { names.push(f.filename); assert.ok(f.matches.every((m) => typeof m === 'string')); }
      args = r.truncated?.continueWith;
      assert.ok(pages < 30);
    }
    assert.ok(pages > 1, 'positive control: the answer takes several pages');
    assert.deepEqual([...names].sort(), LONG.map((f) => f.filename));
    const multi = await search(reg, { vault: '@bound', query: 'q', maxResponseChars: 6000, excerptsOnly: true });
    assert.equal(multi.perVault[1].truncated.continueWith.excerptsOnly, true);
  });

  test('an answer that is not a list is sent as it came', async () => {
    const args = { vault: 'odd', query: 'q' };
    assert.equal(await onWire(await search(reg, { ...args, excerptsOnly: true })), await onWire(await search(reg, args)));
  });

  test('anything but true or false is refused before a vault is contacted', async () => {
    const from = calls;
    for (const bad of ['true', 1, null, {}]) {
      assert.match(searchArgsRefusal({ query: 'q', excerptsOnly: bad }).message, /excerptsOnly must be true or false/);
      await assert.rejects(() => search(reg, { vault: 'p', query: 'q', excerptsOnly: bad }), /excerptsOnly/);
    }
    assert.equal(calls, from);
    await search(reg, { vault: 'p', query: 'q' });
    assert.equal(calls, from + 1, 'positive control: calls are counted');
  });

  test('the published schema offers it', () => {
    const tool = _internals.TOOLS?.find((t) => t.name === 'search');
    assert.equal(tool.inputSchema.properties.excerptsOnly.type, 'boolean');
  });
});

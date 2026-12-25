/**
 * Phase 0 of the RTK borrowing roadmap: measuring the router's responses per
 * tool from Claude Code transcripts. Two layers are tested:
 *
 *   - the pure helper `src/helpers/tool-response-stats.mjs` — matching, the
 *     "too large to show" stand-in, de-duplication, the compact-JSON figure;
 *   - the CLI `scripts/measure-tool-responses.mjs`, driven end to end on a
 *     transcript store built in a temporary directory, including the property
 *     the whole thing rests on: it prints NO content.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  routerToolName, parseDiverted, resultText, measureText, collectFromLines, newState, summarize,
  savedResultText, selectCalls,
} from '../src/helpers/tool-response-stats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, '..', 'scripts', 'measure-tool-responses.mjs');

// One transcript line for a tool call, and one for its result, in the shape
// Claude Code writes them.
const useLine = (id, name, timestamp) => JSON.stringify({
  type: 'assistant',
  timestamp,
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] },
});
const resultLine = (id, content, extra = {}) => JSON.stringify({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] },
});

describe('routerToolName', () => {
  test('recognises the plugin name and the hand-declared server name', () => {
    assert.equal(routerToolName('mcp__plugin_obsidian-router_router__search'), 'search');
    assert.equal(routerToolName('mcp__obsidian-router__get_file'), 'get_file');
  });

  test('refuses every other tool', () => {
    for (const name of ['Read', 'mcp__other__search', 'mcp__plugin_other_router__search', '', null, undefined]) {
      assert.equal(routerToolName(name), null, String(name));
    }
  });
});

describe('parseDiverted', () => {
  test('reads the original size whatever the digit grouping, and the saved path', () => {
    for (const grouped of ['72655', '72 655', '72 655', '72 655', '72,655', '72’655', "72'655"]) {
      const text = `Error: result (${grouped} characters across 1 886 lines) exceeds maximum allowed tokens. `
        + 'Output has been saved to /tmp/x/tool-results/mcp-plugin_obsidian-router_router-search-1-a.txt.\nFormat: Plain text';
      const d = parseDiverted(text);
      assert.ok(d, grouped);
      assert.equal(d.originalChars, 72655, grouped);
      assert.equal(d.savedPath, '/tmp/x/tool-results/mcp-plugin_obsidian-router_router-search-1-a.txt');
    }
  });

  test('reads the form without a line count', () => {
    assert.deepEqual(
      parseDiverted('Error: result (115 252 characters) exceeds maximum allowed tokens. Output has been saved to /tmp/r/a.txt.\nFormat: x'),
      { originalChars: 115252, savedPath: '/tmp/r/a.txt' },
    );
  });

  test('reads the <persisted-output> form, whose path may hold spaces and end in .json', () => {
    for (const p of ['/tmp/a b/tool-results/r.txt', 'C:\\Users\\x\\tool-results\\toolu_1.json']) {
      const text = `<persisted-output>\nOutput too large (50.3KB). Full output saved to: ${p}\n\nPreview (first 2KB):\n{"a":1\n...\n</persisted-output>`;
      assert.deepEqual(parseDiverted(text), { originalChars: null, savedPath: p });
    }
    assert.equal(parseDiverted('{"t":"<persisted-output>\\nOutput too large (5KB). Full output saved to: /x.txt"}'), null);
  });

  test('the error form gives its whole path, whatever the folders are called', () => {
    for (const p of ['/tmp/v1.txt.d/a.json', '/tmp/abc.json files/a.txt']) {
      const d = parseDiverted(`Error: result (9 characters across 1 line) exceeds maximum allowed tokens. Output has been saved to ${p}.\nFormat: x`);
      assert.equal(d.savedPath, p);
    }
  });

  test('a normal result, or an error that merely mentions the phrase later, is not a diversion', () => {
    assert.equal(parseDiverted('{"ok":true}'), null);
    assert.equal(parseDiverted('Error: result (... characters) exceeds maximum allowed tokens.'), null);
    for (const size of ['', '...KB', ',B', '1..2MB']) {
      assert.equal(parseDiverted(`<persisted-output>\nOutput too large (${size}). Full output saved to: /r/a.txt`), null, size);
    }
    assert.equal(parseDiverted('note: result (5 characters across 1 lines) exceeds maximum allowed tokens'), null);
  });
});

describe('savedResultText', () => {
  const inner = '{"a":"é \\"x\\""}';
  const wrapped = JSON.stringify([{ type: 'text', text: inner }], null, 2);
  test('takes the result out of the client\'s blocks, in a .json file only', () => {
    assert.equal(savedResultText(wrapped, '/r/a.json'), inner);
    assert.equal(savedResultText(wrapped, '/r/a.txt'), wrapped);
  });
  test('leaves a result that is not a list of blocks as it is', () => {
    for (const t of [inner, '[]', '[1]', '[{"type":"x"}]', '[{"text":"x"}]', 'not json',
      '[{"type":"text"}]', '[{"type":"note","text":"body"}]', '[{"type":"text","text":"a"},{"type":"note","text":"b"}]']) assert.equal(savedResultText(t, '/r/a.json'), t);
  });
});

describe('selectCalls', () => {
  const T = (d) => `2026-12-${d}T00:00:00.000Z`;
  const NAME = 'mcp__obsidian-router__search';
  const build = () => collectFromLines([
    useLine('old', NAME, T('01')), resultLine('old', 'a'),
    useLine('edge', NAME, T('10')), resultLine('edge', 'b'),
    useLine('new', NAME, T('11')), resultLine('new', 'c'),
    useLine('oldwait', NAME, T('01')), useLine('newwait', NAME, T('12')),
    useLine('nodate', NAME), resultLine('nodate', 'd'),
    // Repeated without a date first, then dated, after its result was counted.
    useLine('late', NAME).replace('"assistant"', '"api-request-blob"'), resultLine('late', 'e'), useLine('late', NAME, T('13')), useLine('late', NAME),
  ], newState());

  test('sorts by the date of the call, the first instant included', () => {
    const r = selectCalls(build(), Date.parse(T('10')));
    assert.deepEqual(r.records.map((x) => x.id), ['edge', 'new', 'late']);
    assert.equal(r.unanswered, 1);
    assert.equal(r.undated, 1);
  });
  test('without a date asked for, keeps everything and leaves nothing out', () => {
    const r = selectCalls(build(), null);
    assert.equal(r.records.length, 5);
    assert.equal(r.unanswered, 2);
    assert.equal(r.undated, 0);
  });
});

describe('resultText and measureText', () => {
  test('joins text blocks and counts the other blocks apart', () => {
    assert.deepEqual(resultText('abc'), { text: 'abc', otherBlocks: 0 });
    assert.deepEqual(
      resultText([{ type: 'text', text: 'a' }, { type: 'image', data: 'xx' }, { type: 'text', text: 'b' }]),
      { text: 'ab', otherBlocks: 1 },
    );
    assert.deepEqual(resultText(undefined), { text: '', otherBlocks: 0 });
  });

  test('counts UTF-8 bytes, not characters', () => {
    assert.equal(measureText('é').bytes, 2);
    assert.equal(measureText('🇫🇷').bytes, 8);
  });

  test('gives the compact size of an indented JSON object and recognises the router\'s rendering', () => {
    const value = { vault: 'v', matches: [{ filename: 'a.md', context: 'ligne 1\r\nligne "2"\\' }] };
    const pretty = JSON.stringify(value, null, 2);
    const m = measureText(pretty);
    assert.equal(m.bytes, Buffer.byteLength(pretty));
    assert.equal(m.compactBytes, Buffer.byteLength(JSON.stringify(value)));
    assert.ok(m.compactBytes < m.bytes, 'indentation must be the difference');
    assert.equal(m.pretty, true);
    assert.equal(measureText(JSON.stringify(value)).pretty, false, 'compact text is not the 2-space rendering');
    for (const empty of ['{}', '[]']) assert.equal(measureText(empty).pretty, false, 'nothing is indented');
  });

  test('plain text and JSON scalars have nothing to compact', () => {
    assert.equal(measureText('Error: nope').compactBytes, null);
    assert.equal(measureText('42').compactBytes, null);
    assert.equal(measureText('"str"').compactBytes, null);
    const deep = '['.repeat(15000) + ']'.repeat(15000);
    assert.equal(measureText(deep).bytes, 30000, 'JSON too deep to write back is still weighed');
  });
});

describe('collectFromLines', () => {
  test('keeps only the router\'s calls, pairs them with their results, counts each id once', () => {
    const state = newState();
    const lines = [
      useLine('t1', 'mcp__plugin_obsidian-router_router__search'),
      useLine('t2', 'Read'),
      'not json but mentions "tool_use"',
      resultLine('t1', JSON.stringify({ a: 1 }, null, 2)),
      resultLine('t2', 'file body'),
      useLine('t3', 'mcp__obsidian-router__get_file'),
      resultLine('t3', [{ type: 'text', text: 'boom' }], { is_error: true }),
    ];
    collectFromLines(lines, state);
    // A resumed session copies earlier lines into its file: the copy must not count.
    collectFromLines([lines[0], lines[3]], state);
    assert.equal(state.records.length, 2);
    assert.deepEqual(state.records.map((r) => r.tool), ['search', 'get_file']);
    assert.equal(state.records[1].isError, true);
    assert.equal(state.unparsable, 1);
    assert.equal(state.pending.size, 0);
  });

  test('a result written before its call is counted, in the same file or in another', () => {
    const state = newState();
    collectFromLines([resultLine('r1', 'abc'), resultLine('r2', 'other tool'), useLine('r1', 'mcp__obsidian-router__search')], state);
    assert.deepEqual(state.records.map((r) => [r.id, r.bytes]), [['r1', 3]]);
    collectFromLines([useLine('r2', 'Read'), resultLine('r2', 'other tool'), resultLine('r1', 'abc'), useLine('r1', 'mcp__obsidian-router__search')], state);
    assert.deepEqual(state.records.map((r) => [r.id, r.bytes]), [['r1', 3]]);
    assert.equal(state.pending.size, 0);
    assert.equal(state.early.size, 0);
  });

  test('a call block without a name does not hide the real one', () => {
    for (const name of [undefined, '', ' ']) {
      const [result, nameless, real] = [resultLine('x', 'abc'), useLine('x', name), useLine('x', 'mcp__obsidian-router__search')];
      for (const order of [[result, nameless, real], [nameless, real, result], [real, nameless, result]]) {
        const state = newState();
        for (const line of order) collectFromLines([line], state);
        assert.equal(state.records.length, 1, JSON.stringify(name));
        assert.equal(state.pending.size, 0);
      }
    }
  });

  test('a call whose result never arrived stays pending instead of being counted as empty', () => {
    const state = newState();
    collectFromLines([useLine('t9', 'mcp__obsidian-router__search')], state);
    assert.equal(state.records.length, 0);
    assert.equal(state.pending.size, 1);
  });
});

describe('summarize', () => {
  test('per-tool totals, median, p95 and max, heaviest tool first', () => {
    const rec = (tool, bytes, extra = {}) => ({ tool, bytes, compactBytes: null, pretty: false, isError: false, diverted: null, ...extra });
    const rows = summarize([
      rec('a', 10), rec('a', 20), rec('a', 30), rec('a', 40),
      rec('b', 500, { compactBytes: 300, pretty: true }),
      rec('b', 100, { diverted: { originalChars: 9 }, fullBytes: 900, fullCompactBytes: 600 }),
    ]);
    assert.deepEqual(rows.map((r) => r.tool), ['b', 'a']);
    const a = rows[1];
    assert.equal(a.calls, 4);
    assert.equal(a.bytes, 100);
    assert.equal(a.median, 20);
    assert.equal(a.p95, 40);
    assert.equal(a.max, 40);
    const b = rows[0];
    assert.equal(b.jsonCalls, 1);
    assert.equal(b.prettyCalls, 1);
    assert.equal(b.compactBytes, 300);
    assert.equal(b.diverted, 1);
    assert.equal(b.divertedRecovered, 1);
    assert.equal(b.divertedFullBytes, 900);
    assert.equal(b.divertedFullCompactBytes, 600);
  });
});

describe('measure-tool-responses CLI', () => {
  // A transcript store in a temporary directory, with a HOME that points there
  // too, so nothing on the real machine is read.
  function buildStore() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omr-measure-'));
    const projects = path.join(tmp, '.claude', 'projects');
    const proj = path.join(projects, 'proj-alpha');
    const saved = path.join(proj, 'sess', 'tool-results', 'mcp-plugin_obsidian-router_router-search-1-a.txt');
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    const secret = 'CONTENU-PRIVE-DU-VAULT';
    const big = JSON.stringify({ matches: [{ context: `${secret} `.repeat(50) }] }, null, 2);
    fs.writeFileSync(saved, big);
    const diverted = `Error: result (${big.length} characters across 9 lines) exceeds maximum allowed tokens. Output has been saved to ${saved}.`;
    const lines = [
      useLine('u1', 'mcp__plugin_obsidian-router_router__search'),
      resultLine('u1', JSON.stringify({ hit: secret }, null, 2)),
      useLine('u2', 'mcp__plugin_obsidian-router_router__search'),
      resultLine('u2', diverted),
      useLine('u3', 'mcp__plugin_obsidian-router_router__get_file'),
      resultLine('u3', [{ type: 'text', text: secret }]),
    ];
    fs.writeFileSync(path.join(proj, 'sess.jsonl'), `${lines.join('\n')}\n`);
    // A second project, a sub-agent transcript, holding a COPY of u1 and a new call.
    const sub = path.join(projects, 'proj-beta', 'sess2', 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'agent.jsonl'), [
      lines[0], lines[1],
      useLine('v1', 'mcp__obsidian-router__list_vaults'),
      resultLine('v1', JSON.stringify({ vaults: [] }, null, 2)),
    ].join('\n'));
    return { tmp, projects, secret, big };
  }

  function run(args, tmp) {
    const env = { ...process.env, HOME: tmp, USERPROFILE: tmp, HOMEDRIVE: '', HOMEPATH: tmp };
    return spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
  }

  test('measures every router call once, recovers the diverted one, prints no content', () => {
    const { tmp, projects, secret, big } = buildStore();
    try {
      const res = run(['--projects', projects, '--json'], tmp);
      assert.equal(res.status, 0, res.stderr);
      assert.ok(!res.stdout.includes(secret), 'the report must not quote a response');
      const report = JSON.parse(res.stdout);
      assert.equal(report.transcriptsRead, 2);
      assert.equal(report.totals.calls, 4, 'u1 is in two files and counts once');
      assert.equal(report.totals.diverted, 1);
      assert.equal(report.totals.divertedRecovered, 1);
      assert.equal(report.totals.divertedFullBytes, Buffer.byteLength(big));
      const tools = Object.fromEntries(report.tools.map((r) => [r.tool, r]));
      assert.equal(tools.search.calls, 2);
      assert.equal(tools.get_file.calls, 1);
      assert.equal(tools.list_vaults.calls, 1);
      // Shown JSON: u1 and v1. The diverted stand-in and the get_file text are plain text;
      // the diverted result's own JSON is counted apart, from the saved file.
      assert.equal(report.totals.jsonCalls, 2);
      assert.equal(report.totals.prettyCalls, 2);
      assert.equal(report.totals.divertedFullJsonBytes, Buffer.byteLength(big));
      assert.equal(report.totals.divertedFullCompactBytes, Buffer.byteLength(JSON.stringify(JSON.parse(big))));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('the table form prints no content either', () => {
    const { tmp, projects, secret } = buildStore();
    try {
      const res = run(['--projects', projects], tmp);
      assert.equal(res.status, 0, res.stderr);
      assert.ok(!res.stdout.includes(secret));
      assert.match(res.stdout, /Calls measured: 4\b/);
      assert.match(res.stdout, /Too large to show \(diverted to a file\): 1\/4, recovered 1\/1/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('--project narrows to one project directory', () => {
    const { tmp, projects } = buildStore();
    try {
      const res = run(['--projects', projects, '--project', 'beta', '--json'], tmp);
      assert.equal(res.status, 0, res.stderr);
      const report = JSON.parse(res.stdout);
      assert.equal(report.transcriptsRead, 1);
      assert.equal(report.totals.calls, 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('--since keeps the calls of a resumed session by their own date, and recovers what was set aside', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omr-measure-'));
    try {
      const projects = path.join(tmp, 'projects');
      const dir = path.join(projects, 'p');
      fs.mkdirSync(dir, { recursive: true });
      const inner = JSON.stringify({ body: 'é'.repeat(50) });
      const saved = path.join(dir, 'toolu_1.json');
      fs.writeFileSync(saved, JSON.stringify([{ type: 'text', text: inner }]));
      const NAME = 'mcp__obsidian-router__get_file';
      const notice = `<persisted-output>\nOutput too large (0.1KB). Full output saved to: ${saved}\n\nPreview (first 2KB):\nx\n</persisted-output>`;
      fs.writeFileSync(path.join(dir, 's.jsonl'), [
        useLine('a', NAME, '2026-12-01T10:00:00.000Z'), resultLine('a', 'old'),
        useLine('b', NAME, '2026-12-20T00:00:00.000Z'), resultLine('b', notice),
        useLine('c', NAME), resultLine('c', 'undated'),
      ].join('\n'));
      // Every file is read, whatever its own date: a restored file keeps an old one.
      const old = path.join(dir, 'old.jsonl');
      fs.writeFileSync(old, [useLine('d', NAME, '2026-12-21T10:00:00.000Z'), resultLine('d', 'abc')].join('\n'));
      fs.utimesSync(old, new Date('2026-12-02'), new Date('2026-12-02'));
      const res = run(['--projects', projects, '--since', '2026-12-20', '--json'], tmp);
      assert.equal(res.status, 0, res.stderr);
      const { totals, transcriptsRead } = JSON.parse(res.stdout);
      assert.equal(transcriptsRead, 2);
      assert.equal(totals.calls, 2);
      assert.equal(totals.undated, 1);
      assert.equal(totals.diverted, 1);
      assert.equal(totals.divertedRecovered, 1);
      assert.equal(totals.divertedFullBytes, Buffer.byteLength(inner), 'the client\'s envelope must not count');
      const table = run(['--projects', projects, '--since', '2026-12-20'], tmp).stdout;
      assert.match(table, /calls made since 2026-12-20 \(UTC\)/);
      assert.match(table, /Calls without a date, left out: 1\b/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('a missing store is reported as unmeasured, not as zero calls', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omr-measure-'));
    try {
      const res = run(['--projects', path.join(tmp, 'nope')], tmp);
      assert.equal(res.status, 3);
      assert.match(res.stderr, /nothing measured/);
      assert.equal(res.stdout, '');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('bad arguments are refused', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omr-measure-'));
    try {
      for (const d of ['yesterday', '2026-02-31', '2026-13-01']) assert.equal(run(['--since', d], tmp).status, 2, d);
      assert.equal(run(['--bogus'], tmp).status, 2);
      // With a store: without one the script stops before it reads --match.
      const match = (re) => run(['--projects', tmp, '--match', re], tmp);
      assert.match(match('(').stderr, /not a valid regex/);
      assert.equal(match('(').status, 2);
      assert.match(match('search$').stderr, /needs a group/);
      assert.equal(match('search$').status, 2);
      assert.equal(match('').status, 2, 'an empty pattern is not the default one');
      assert.equal(match('^mcp__x__(.+)$').status, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

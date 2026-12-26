import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hosts,
  collect,
  parseContract,
  review,
  renderGaps,
  validate,
  repositoryIssues,
  contractPath,
  serialize,
} from '../src/helpers/host-capabilities.mjs';
import { run } from '../scripts/host-capabilities.mjs';
import { _internals } from '../src/index.mjs';

const index =
  "import { use as action } from './tools/use.mjs';\nconst TOOL_HANDLERS = {\n use: (r,a)=>action(r,a),\n};";
const panel = [
  'function tap($: EngineInterface, n: number) {',
  '  return n',
  '}',
  'function other($: EngineInterface) {',
  '  return 3',
  '}',
  'function act($: EngineInterface, a: unknown) {',
  '  return a',
  '}',
  'export const register = () => {',
  '  tap($, 1)',
  '  act($, {tool: "use", args: {}})',
  '  // other($); $.mcp.call(1)',
  '  const text = "other($); $.fs.write(1)"',
  '}',
].join('\n');
const tools = [{ name: 'use', description: 'Use item', inputSchema: { type: 'object' } }];
const files = {
  'src/tools/use.mjs': 'export function use(r,a) {\n return a;\n}',
  'tests/panel.tsx':
    "import { test } from 'claude-code/testing'\ntest(\"one tap\", () => {}); // test(\"phantom\", () => {})",
  'tests/node.test.js':
    "import test from 'node:test'\n/*\nimport { test } from 'claude-code/testing'\n*/\ntest(\"one tap\", () => {})",
};
const read = (p) => {
  if (!Object.hasOwn(files, p)) throw Error('missing ' + p);
  return files[p];
};
const facts = (patch = {}) => collect({ index, panel, tools, read, ...patch });
const ev = () => ({
  kind: 'test',
  date: '2020-01-01',
  surface: 'fixture engine',
  ref: 'tests/panel.tsx::one tap',
  result: 'one operation',
});
function base() {
  let c = { schemaVersion: 1, hosts: [...hosts], capabilities: {}, screenOnly: {} };
  const f = facts();
  c = review(c, f, 'tool:use').contract;
  c.capabilities['panel:tap'] = {
    what: 'Tap',
    code: ['tap', 'act:use'],
    fingerprint: 'PENDING',
    ...Object.fromEntries(hosts.map((h) => [h, 'unverified'])),
  };
  c = review(c, f, 'panel:tap').contract;
  const r = c.capabilities['panel:tap'];
  r.claude = { state: 'done', for: r.fingerprint, evidence: ev() };
  return c;
}
const checks = (c, f = facts()) => validate(c, f, read, '2026-01-01');
test('valid isolated starting point and done/total breakdown', () => {
  const c = base();
  assert.deepEqual(checks(c), []);
  assert.match(renderGaps(c), /claude 1\/2 done \(test 1, observed 0\)/);
});
const cases = [
  [
    'added tool',
    'host-missing',
    () => {},
    {
      index: index.replace(' use:', ' added: (r,a)=>action(r,a),\n use:'),
      tools: [...tools, { name: 'added' }],
    },
  ],
  ['removed tool line', 'host-missing', (c) => delete c.capabilities['tool:use']],
  [
    'extra tool line',
    'host-gone',
    (c) => {
      c.capabilities['tool:gone'] = c.capabilities['tool:use'];
    },
  ],
  ['removed panel line', 'host-unclassified', (c) => delete c.capabilities['panel:tap']],
  ['missing host', 'host-cell', (_c, r) => delete r.codex],
  [
    'unknown state',
    'host-cell',
    (_c, r) => {
      r.codex = { state: 'guess' };
    },
  ],
  ['missing evidence', 'host-cell', (_c, r) => delete r.claude.evidence],
  ['incomplete evidence', 'host-cell', (_c, r) => delete r.claude.evidence.surface],
  [
    'future evidence',
    'host-cell',
    (_c, r) => {
      r.claude.evidence.date = '2030-01-01';
    },
  ],
  [
    'impossible date',
    'host-cell',
    (_c, r) => {
      r.claude.evidence.date = '2023-02-29';
    },
  ],
  [
    'missing file',
    'host-cell',
    (_c, r) => {
      r.claude.evidence.ref = 'absent::x';
    },
  ],
  [
    'nonexistent title in comment',
    'host-cell',
    (_c, r) => {
      r.claude.evidence.ref = 'tests/panel.tsx::phantom';
    },
  ],
  ['source drift', 'host-fingerprint', () => {}, { read: (p) => read(p) + '\n// changed' }],
  [
    'description drift',
    'host-fingerprint',
    () => {},
    { tools: [{ ...tools[0], description: 'Changed' }] },
  ],
  [
    'schema drift',
    'host-fingerprint',
    () => {},
    { tools: [{ ...tools[0], inputSchema: { type: 'number' } }] },
  ],
  [
    'handler drift',
    'host-fingerprint',
    () => {},
    { index: index.replace('action(r,a)', 'action(r,3)') },
  ],
  [
    'panel definition drift',
    'host-fingerprint',
    () => {},
    { panel: panel.replace('return n', 'return 2') },
  ],
  ['new button', 'host-fingerprint', () => {}, { panel: panel + '\ntap($, 1)' }],
  [
    'new argument',
    'host-fingerprint',
    () => {},
    { panel: panel.replace('tap($, 1)', 'tap($, (2+3))') },
  ],
  [
    'new promise',
    'host-fingerprint',
    (_c, r) => {
      r.what += ' twice';
    },
  ],
  ['new function call', 'host-unclassified', () => {}, { panel: panel + '\nother($)' }],
  ['new inline tool', 'host-unclassified', () => {}, { panel: panel + '\nact($,{tool:"new"})' }],
  [
    'inline arguments drift',
    'host-fingerprint',
    () => {},
    { panel: panel.replace('args: {}', 'args: {value:1}') },
  ],
  [
    'dynamic inline tool',
    'host-inline',
    () => {},
    { panel: panel.replace('"use", args', 'flag?"use":other, args') },
  ],
  [
    'orphan helper',
    'host-orphan',
    (_c, r) => {
      r.code = ['other'];
    },
  ],
  ['direct effect', 'host-effect', () => {}, { panel: panel + '\n$.process.run([])' }],
  [
    'stale claim',
    'host-cell',
    (_c, r) => {
      r.claude.for = 'deadbeefdeadbeef';
    },
  ],
  [
    'unsupported key',
    'host-key',
    (_c, r) => {
      r.sources = [];
    },
  ],
  [
    'screen and capability',
    'host-overlap',
    (c) => {
      c.screenOnly.tap = 'Presentation';
    },
  ],
  [
    'no drawing region',
    'host-region',
    () => {},
    { panel: panel.split('export const register')[0] },
  ],
  [
    'empty drawing region',
    'host-entries',
    () => {},
    { panel: panel.split('export const register')[0] + 'export const register = () => {}' },
  ],
];
for (const [name, code, mutate, patch] of cases)
  test(name, () => {
    const c = base();
    assert.deepEqual(checks(c), []);
    mutate(c, c.capabilities['panel:tap']);
    const issues = checks(c, facts(patch));
    assert.ok(
      issues.some((i) => i.code === code),
      JSON.stringify(issues),
    );
  });
test('duplicate keys at depth including escaped spelling', () => {
  assert.throws(() => parseContract('{"outer":{"a":1,"\\u0061":2}}'), /duplicate key: a/);
});
test('CRLF, LF and schema property order agree', () => {
  const c = base(),
    cr = (s) => s.replaceAll('\n', '\r\n');
  assert.deepEqual(
    checks(
      c,
      facts({
        index: cr(index),
        panel: cr(panel),
        read: (p) => cr(read(p)),
        tools: [{ inputSchema: tools[0].inputSchema, description: 'Use item', name: 'use' }],
      }),
    ),
    [],
  );
});
test('CLI review withdraws every claim, even a PENDING one or for unchanged code', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'router-hosts-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (p, s) => {
    const dest = path.join(root, p);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, s);
  };
  for (const [p, s] of Object.entries({
    ...files,
    'src/index.mjs': index,
    'hooks/vault-panel/register.tsx': panel,
  }))
    put(p, s);
  const c = base(),
    r = c.capabilities['panel:tap'];
  r.fingerprint = r.claude.for = 'PENDING';
  r.codex = {
    state: 'no-equivalent',
    for: '0123456789abcdef',
    reason: 'No pane',
    instead: 'Use text',
  };
  r['hermes-desktop'] = { state: 'planned', next: 'Check pane' };
  put(contractPath, serialize(c));
  const log = [];
  const runIt = (a) => run(root, tools, a, (s) => log.push(s));
  assert.equal(runIt(['--review', 'panel:tap']), 0);
  assert.match(log.at(-1), /claude: done, codex: no-equivalent/);
  const get = () =>
    parseContract(fs.readFileSync(path.join(root, contractPath), 'utf8')).capabilities['panel:tap'];
  assert.equal(get().claude, 'unverified');
  assert.equal(get().codex, 'unverified');
  assert.equal(get()['hermes-desktop'].state, 'planned');
  assert.equal(runIt([]), 0);
  assert.match(log.at(-1), /claude 0\/2 done/);
});
test('live repository has no contract drift; absence is not a skip', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  assert.deepEqual(repositoryIssues(root, _internals.TOOLS), []);
});

test('unknown drawing callback is refused', () => {
  assert.ok(
    facts({ panel: panel + '\npaintTile($)' }).issues.some((i) => i.code === 'host-unknown-call'),
  );
});
test('only approved drawing members are permitted', () => {
  for (const sample of [
    '$.sample.color()',
    '$.sample?.color()',
    '$["sample"]()',
    '$.ui.close.extra()',
  ]) {
    assert.ok(
      facts({ panel: panel + '\n' + sample }).issues.some((i) => i.code === 'host-effect'),
      sample,
    );
  }
  assert.deepEqual(
    facts({
      panel:
        panel + '\n$.env.get(); $.ui.resolve(); $.ui.close(); $.clock.after(); read($); update($)',
    }).issues,
    [],
  );
});
test('closing the panel directly is an action to classify', () => {
  const f = facts({ panel: panel + "\n<B onPress={() => void $.ui.close({ id: PANE })} />" });
  assert.ok(checks(base(), f).some((i) => i.message.startsWith('panel:ui.close ')));
});
test('engine argument comes first', () => {
  assert.ok(
    facts({ panel: panel + '\npaintTile(row, $)' }).issues.some((i) => i.code === 'host-position'),
  );
});
test('both literal tool alternatives are classified', () => {
  const result = facts({
    panel: panel + '\nact($,{tool: value === "primary" ? "lock_vault" : "unlock_vaults"})',
  });
  assert.deepEqual(result.issues, []);
  for (const key of ['act:lock_vault', 'act:unlock_vaults']) assert.ok(result.calls.has(key), key);
});
test('a test proves only the host whose engine runs it', () => {
  const refused = (c) => checks(c).some((i) => i.message.includes('does not run on this host'));
  const node = base();
  node.capabilities['panel:tap'].claude.evidence.ref = 'tests/node.test.js::one tap';
  assert.ok(refused(node));
  for (const head of [
    "import { test } from 'node:test'\nimport { test as panelTest } from 'claude-code/testing'",
    "import { type test } from 'claude-code/testing'",
    "import type { test } from 'claude-code/testing'",
    "import { expect /* test */ } from 'claude-code/testing'",
  ])
    assert.ok(
      validate(node, facts(), () => head + "\ntest('one tap', () => {})", '2026-01-01').some((i) =>
        i.message.includes('does not run on this host'),
      ),
      head,
    );
  const copied = base();
  copied.capabilities['panel:tap'].codex = copied.capabilities['panel:tap'].claude;
  assert.ok(refused(copied));
  copied.capabilities['panel:tap'].codex = {
    ...copied.capabilities['panel:tap'].claude,
    evidence: { ...ev(), kind: 'observed', ref: 'Session of 2020-01-01' },
  };
  assert.deepEqual(checks(copied), []);
  copied.capabilities['panel:tap'].codex.evidence.ref = 'tests/panel-scenarios.test.mjs';
  assert.ok(checks(copied).some((i) => i.message.includes('not an observation')));
});
test('the referenced title is declared with the engine test itself', () => {
  for (const call of ['it', 'node.test']) {
    const source = `import { test } from 'claude-code/testing'\n${call}('one tap', () => {})`;
    assert.ok(
      validate(base(), facts(), () => source, '2026-01-01').some((i) =>
        i.message.includes('exact runnable test title'),
      ),
      call,
    );
  }
});
test('a screen-only function that gains an effect is refused', () => {
  const at = (body) => {
    const source = panel
      .replace('  return 3', '  ' + body)
      .replace('  tap($, 1)', '  tap($, 1); other($)');
    const c = base();
    c.screenOnly.other = 'Shows a section.';
    return checks(c, facts({ panel: source }));
  };
  assert.deepEqual(at('await update($, section, () => read($, section))'), []);
  for (const body of ['await openUrl($, 1)', '$.store.delete(1)', 'const e = $'])
    assert.ok(at(body).some((i) => i.code === 'host-screen'), body);
});
test('an inline action is never screen-only', () => {
  const c = base();
  c.capabilities['panel:tap'].code = ['tap'];
  c.screenOnly['act:use'] = 'Just display.';
  assert.ok(checks(c).some((i) => i.code === 'host-screen'));
});
test('the local callback that prepares a call belongs to its fingerprint', () => {
  const hash = (source) => {
    const f = facts({ panel: panel.replace('  tap($, 1)', source) });
    assert.deepEqual(f.issues, []);
    return review(base(), f, 'panel:tap').contract.capabilities['panel:tap'].fingerprint;
  };
  const wrap = (names) =>
    `  const move = (n: number) => {\n    const names = ${names}\n    if (n) {\n      tap($, names)\n    }\n  }`;
  assert.notEqual(hash(wrap('picked')), hash(wrap('all')));
  for (const at of [
    (guard) => `  radios([1], "x", n => ${guard} && void tap($, n))`,
    (guard) => `  const pick = <B onPress={() =>\n    ${guard} &&\n    void tap($, 1)} />`,
    (guard) => `  const pick = (n: number) => ${guard} && void tap($, n)`,
    (guard) => `  const pick = (n: number) =>\n    ${guard} && void tap($, n)\n  const z = 1`,
    (guard) => `  const pick = (n: number) =>\n    ${guard}\n      ? void tap($, n)\n      : null`,
    (guard) => `  on('session.start', async ($, e) => {\n    if (${guard}) tap($, 1)\n  })`,
    (guard) => `  const pick = () => { if (${guard}) ready().then(() => tap($, 1)) }`,
  ])
    assert.notEqual(hash(at('ready')), hash(at('!ready')), at('ready'));
  const command = (name) =>
    `  on('command.run', { command: '${name}' }, async $ => {\n    tap($, 1)\n  })`;
  assert.notEqual(hash(command('one')), hash(command('two')));
  const beside = (other) => `  const text = () =>\n    ${other}\n  tap($, 1)\n  list(n => ${other}, tap($, 1))`;
  assert.equal(hash(beside('1')), hash(beside('2')));
  const component = (color) =>
    `  on('ui.render', { component: 'P' }, async ($, e) => {\n    const color = "${color}"\n    tap($, 1)\n  })`;
  assert.equal(hash(component('red')), hash(component('blue')));
  const jsx = (label) => `  const row = () => {\n    const x = "${label}"\n    return <B onPress={() => tap($, 1)} />\n  }`;
  assert.equal(hash(jsx('a')), hash(jsx('b')));
});
test('a dispatcher branch written for a tool belongs to its fingerprint', () => {
  const branch = (text) => facts({ index: index + '\n' + text }).toolFingerprints.get('tool:use');
  const before = branch("if (name === 'use') {\n  throw 1;\n}");
  assert.notEqual(before, branch("if (name === 'use') {\n  return {};\n}"));
  assert.notEqual(before, facts().toolFingerprints.get('tool:use'));
  const lines = (body) => branch(`if (\n  name === "use" &&\n  args\n) {\n  ${body}\n}`);
  assert.notEqual(lines('throw 1;'), lines('return {};'));
  const bare = (label) =>
    branch(`if (name === 'use') return rows.map((r) => { const x = r; return ${label}; });\nother();`);
  assert.notEqual(bare('1'), bare('2'));
  assert.equal(
    branch("if (args /* name === 'use' */) {\n  throw 1;\n}"),
    facts().toolFingerprints.get('tool:use'),
  );
  assert.equal(branch("if (name === 'gone') {\n  throw 1;\n}"), facts().toolFingerprints.get('tool:use'));
  assert.notEqual(branch("if (toolName === 'use' && args.dry) return false;"), branch("if (toolName === 'use' && args.dry) return true;"));
});

for (const [label, examples, code] of [
  ['qualified call', ['kit.sample($)'], 'position'],
  ['optional call', ['sample?.($)'], 'position'],
  ['object shorthand', ['sample({ $ })'], 'position'],
  ['alias', ['const local = $'], 'position'],
  ['destructuring', ['const { color } = $'], 'position'],
  ['named reference', ['run(other)', 'onPress={other}'], 'reference'],
  ['URL in JSX text', ['<Text>http://a.b {void sample($)}</Text>'], 'unknown-call'],
]) test(label, () => {
  for (const sample of examples) {
    const source = panel + '\n' + sample, line = source.split('\n').length;
    const issue = facts({panel: source}).issues.find(i => i.code === 'host-' + code);
    assert.ok(issue && JSON.stringify(issue).includes('register.tsx:' + line));
    assert.ok(issue.message.includes(sample));
  }
});

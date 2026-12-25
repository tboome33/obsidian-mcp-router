/**
 * tests/_run-all.mjs — the `npm test` runner reads its file list from
 * tests/test-files.txt. These tests pin the list parser (the dark-test guards
 * in security-invariants and skill-capabilities read the list through it) and
 * the reason the runner exists: the list must never go back to one command line.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { problemInReport, readTestList, TEST_LIST } from './_run-all.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('tests/_run-all.mjs', () => {
  test('readTestList keeps order and skips blank lines, comments and CR', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tests-'));
    try {
      fs.mkdirSync(path.join(dir, 'tests'));
      fs.writeFileSync(
        path.join(dir, TEST_LIST),
        '# a comment\r\ntests/b.test.mjs\r\n\r\n  tests/a.test.mjs  \n# another\n',
      );
      assert.deepEqual(readTestList(dir), ['tests/b.test.mjs', 'tests/a.test.mjs']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the real list has no duplicate entry', () => {
    const list = readTestList(REPO_ROOT);
    const seen = new Set();
    const dupes = list.filter((f) => (seen.has(f) ? true : (seen.add(f), false)));
    assert.deepEqual(dupes, [], `listed twice in ${TEST_LIST}: ${dupes.join(', ')}`);
  });

  test('npm test runs the runner, not an inline file list', () => {
    // cmd.exe caps a command line at 8191 characters; the inline list hit
    // that limit. The script must stay short whatever the number of tests.
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts.test, 'node tests/_run-all.mjs');
  });
});

describe('a suite that crashes before its tests start fails the run', () => {
  const RUNNER = new URL('./_run-all.mjs', import.meta.url).href;
  const FINE = "import { test } from 'node:test';\ntest('fine', () => {});\n";
  const CRASHED = [
    "import { describe, test } from 'node:test';",
    "describe('crashed suite', () => { throw new Error('body threw'); });",
    "describe('sound suite', () => { test('x', () => {}); });",
    '',
  ].join('\n');

  /** Run the real runner on fixture files, in a process of its own. */
  function run(files, args = []) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tests-'));
    try {
      for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
      // Inherited from the runner that runs THIS file, it makes a nested
      // `node --test` skip every file.
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const code = `import { runFiles } from ${JSON.stringify(RUNNER)};`
        + `process.exitCode = runFiles(${JSON.stringify(Object.keys(files))}, `
        + `${JSON.stringify({ args, cwd: dir })});`;
      return spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  test('sound files pass, and they did run', () => {
    const r = run({ 'a.test.mjs': FINE });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /pass 1\b/);
  });

  test('a crashed suite beside sound tests: exit 1, and the suite is named', () => {
    const r = run({ 'a.test.mjs': FINE, 'b.test.mjs': CRASHED });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /pass 2\b/);
    assert.match(r.stdout + r.stderr, /crashed suite[\s\S]*body threw/);
  });

  test('a crashed suite is caught whatever reporter the caller asks for', () => {
    for (const args of [
      ['--test-reporter=tap'],
      ['--test-reporter=tap', '--test-reporter-destination=stdout'],
    ]) {
      const crashed = run({ 'b.test.mjs': CRASHED }, args);
      assert.equal(crashed.status, 1, crashed.stdout + crashed.stderr);
      assert.match(crashed.stdout, /^TAP version/m, 'the caller keeps the reporter they asked for');
      const fine = run({ 'a.test.mjs': FINE }, args);
      assert.equal(fine.status, 0, fine.stdout + fine.stderr);
    }
  });

  test('a report that is missing or unreadable is a problem, an empty one is not', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tests-'));
    try {
      const report = path.join(dir, 'failures.json');
      assert.match(problemInReport(report) ?? '', /cannot be read/, 'missing');
      for (const text of ['', '{}', '{"failures":1}']) {
        fs.writeFileSync(report, text);
        assert.match(problemInReport(report) ?? '', /cannot be read/, JSON.stringify(text));
      }
      fs.writeFileSync(report, '{"failures":[]}');
      assert.equal(problemInReport(report), null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a failing test still fails, and a failing `todo` still does not', () => {
    const body = (options) => `import { test } from 'node:test';\ntest('t', ${options}, () => { throw new Error('no'); });\n`;
    assert.equal(run({ 'a.test.mjs': body('{}') }).status, 1);
    const todo = run({ 'a.test.mjs': body('{ todo: true }') });
    assert.equal(todo.status, 0, todo.stdout + todo.stderr);
    assert.match(todo.stdout, /todo 1\b/);
  });
});

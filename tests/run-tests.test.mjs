/**
 * tests/_run-all.mjs — the `npm test` runner reads its file list from
 * tests/test-files.txt. These tests pin the list parser (the dark-test guards
 * in security-invariants and skill-capabilities read the list through it) and
 * the reason the runner exists: the list must never go back to one command line.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readTestList, TEST_LIST } from './_run-all.mjs';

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

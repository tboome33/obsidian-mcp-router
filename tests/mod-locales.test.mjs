/**
 * v0.106.0 — the vault panel's translation files (`locales/<code>.json`).
 *
 * Every language file must hold exactly the keys of fr.json (the source), with
 * the same {variables} in each value; and the French copy compiled into the
 * module (`hooks/vault-panel/locale-fr.ts`) must be what fr.json says.
 */

import { PAGE_SUMMARY_ID } from '../src/helpers/page-summary.mjs';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderLocaleModule } from '../scripts/build-mod-locales.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'locales');
const read = (file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const vars = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('vault panel translations', () => {
  const fr = read('fr.json');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

  test('French and English are shipped', () => {
    assert.ok(files.includes('fr.json'));
    assert.ok(files.includes('en.json'));
  });

  for (const file of files) {
    test(`${file} holds exactly the keys of fr.json, each with the same {variables}`, () => {
      const other = read(file);
      assert.deepEqual(Object.keys(other).sort(), Object.keys(fr).sort());
      for (const key of Object.keys(fr)) {
        assert.equal(typeof other[key], 'string', `${file}: ${key} is a string`);
        assert.ok(other[key].length > 0, `${file}: ${key} is not empty`);
        assert.deepEqual(vars(other[key]), vars(fr[key]), `${file}: ${key} keeps the variables of fr.json`);
      }
      assert.ok(other['_meta.name'], `${file} names its language`);
    });
  }

  test('the French copy compiled into the module is what fr.json says', () => {
    // Line endings aside: a checkout may turn LF into CRLF.
    const compiled = fs.readFileSync(path.join(root, 'hooks', 'vault-panel', 'locale-fr.ts'), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(compiled, renderLocaleModule(fr), 'run `node scripts/build-mod-locales.mjs`');
  });
});

test('every convention the router ships says what it is for, in every language of the panel', () => {
  // The creation form lists the conventions one per line with what each is
  // for (`convention.<id>.what`). A convention added without that sentence
  // would show as a bare name again — the form the list was changed to leave.
  const snippets = path.join(root, 'skills', 'conventions', 'snippets');
  const ids = fs.readdirSync(snippets).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  assert.ok(ids.length > 0, 'the snippets were found');
  // In force everywhere, so in no file of the library; the panel explains it like the others.
  ids.push(PAGE_SUMMARY_ID);
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const texts = read(file);
    for (const id of ids) {
      const what = texts[`convention.${id}.what`];
      assert.equal(typeof what, 'string', `${file}: convention.${id}.what is missing`);
      assert.ok(what.length > 20, `${file}: convention.${id}.what is a sentence`);
      // Before it is turned on or off, the memory panel explains it at more length, with an example.
      const more = texts[`convention.${id}.more`];
      assert.ok(more?.length > what.length, `${file}: convention.${id}.more says more than the sentence`);
      // The panel writes the word « example » over it: the sentence does not say it again.
      assert.match(texts[`convention.${id}.example`] ?? '', /^(?!Ex[ea]mple).{20,}$/, `${file}: convention.${id}.example`);
    }
    // And none describes a convention that is not shipped.
    const described = Object.keys(texts).filter((k) => /^convention\..+\.what$/.test(k)).map((k) => k.slice('convention.'.length, -'.what'.length));
    assert.deepEqual(described.sort(), [...ids].sort(), `${file}: one sentence per shipped convention`);
  }
});

test('the panel checks a vault\'s languages with the router\'s own list of ISO 639-1 codes', async () => {
  const { isIso6391 } = await import('../src/helpers/convention-languages.mjs');
  const mod = fs.readFileSync(new URL('../hooks/vault-panel/register.tsx', import.meta.url), 'utf8');
  const block = /const ISO_639_1 = new Set\(\s*\(([\s\S]*?)\)\.split/.exec(mod);
  assert.ok(block, 'the panel carries its list');
  const panel = [...block[1].matchAll(/'([^']*)'/g)].map((m) => m[1]).join('').trim().split(/\s+/);
  const router = fs.readFileSync(new URL('../src/helpers/convention-languages.mjs', import.meta.url), 'utf8');
  const routerBlock = /const ISO_639_1_CODES = new Set\(\(([\s\S]*?)\)\.split/.exec(router);
  const routerCodes = [...routerBlock[1].matchAll(/'([^']*)'/g)].map((m) => m[1]).join('').trim().split(/\s+/);
  assert.deepEqual(panel, routerCodes);
  for (const code of panel) assert.ok(isIso6391(code), code);
});

// The mod's test runtime cannot load a .json file, so the panel tests write the English menu names
// they expect (MENU_EN). Held here to locales/en.json, entry by entry: a name changed in the
// translation turns this red until the copy in the panel tests follows.
test('the English menu names the panel tests expect are the ones locales/en.json holds', () => {
  const suite = fs.readFileSync(path.join(root, 'tests', 'vault-panel.test.tsx'), 'utf8');
  const block = /const MENU_EN = \{([\s\S]*?)\n\}/.exec(suite);
  assert.ok(block, 'MENU_EN not found in tests/vault-panel.test.tsx');
  const entries = [...block[1].matchAll(/^\s*'([^']+)':\s*'([^']*)',?\s*$/gm)].map((m) => [m[1], m[2]]);
  const lines = block[1].split('\n').filter((l) => l.trim()).length;
  assert.equal(entries.length, lines, 'every line of MENU_EN is read as an entry');
  assert.ok(entries.length >= 8, `MENU_EN holds ${entries.length} entries`);
  const en = read('en.json');
  for (const [key, value] of entries) assert.equal(value, en[key], key);
});

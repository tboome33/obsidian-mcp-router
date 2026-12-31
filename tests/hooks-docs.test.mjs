// The guide of the hooks, held to the hooks themselves and to the panel.
//
// The memory panel names each hook by what it does, and the "?" beside it opens
// that hook's section of docs/features/14-guide-des-hooks on GitHub. A hook
// without its section gives a link to the top of the page; a section that bears
// another name than the panel's leaves the reader wondering where the "?" led.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { ALWAYS_ON_HOOKS, OPT_IN_HOOKS } from '../src/helpers/workspace-hooks.mjs';

const read = (at) => fs.readFileSync(new URL(`../${at}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const HOOKS = [...ALWAYS_ON_HOOKS, ...OPT_IN_HOOKS];

for (const [language, page, said] of [
  ['fr', '14-guide-des-hooks.md', (name) => `*Dans le panneau : « ${name} ».*`],
  ['en', '14-guide-des-hooks.en.md', (name) => `*In the panel: “${name}”.*`],
]) {
  test(`${language}: every hook has its section, under the name the panel gives it, and no other`, () => {
    const texts = JSON.parse(read(`locales/${language}.json`));
    const sections = read(`docs/features/${page}`).split(/^### `/m).slice(1);
    assert.deepEqual(sections.map((one) => one.slice(0, one.indexOf('`'))).sort(), [...HOOKS].sort());
    for (const hook of HOOKS) {
      const section = sections.find((one) => one.startsWith(`${hook}\``));
      assert.equal(section.split('\n')[2], said(texts[`hook.${hook}.name`]), hook);
    }
  });

  test(`${language}: a hook is described in everyday words, never by a file or a command`, () => {
    const texts = JSON.parse(read(`locales/${language}.json`));
    for (const hook of HOOKS) assert.doesNotMatch(texts[`hook.${hook}`], /\.md|hot\.md|wiki-meta|~\/|exit|CHANGELOG/, hook);
  });
}

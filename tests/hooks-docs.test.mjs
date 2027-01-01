// The guide of the hooks, held to the hooks themselves and to the panel.
//
// The memory panel names each hook by what it does, and the "?" beside it opens
// that hook's section of docs/features/14-guide-des-hooks on GitHub. A hook
// without its section gives a link to the top of the page; a section that bears
// another name than the panel's leaves the reader wondering where the "?" led.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { memoryView } from '../src/helpers/memory-view.mjs';
import { HOOK_GUIDES } from '../src/helpers/panel-actions.mjs';
import { ALWAYS_ON_HOOKS, OPT_IN_HOOKS } from '../src/helpers/workspace-hooks.mjs';

const read = (at) => fs.readFileSync(new URL(`../${at}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const HOOKS = [...ALWAYS_ON_HOOKS, ...OPT_IN_HOOKS];

for (const [language, page, said] of [
  ['fr', '14-guide-des-hooks.md', (id) => `*Nom technique : \`${id}\`.*`],
  ['en', '14-guide-des-hooks.en.md', (id) => `*Technical name: \`${id}\`.*`],
]) {
  test(`${language}: every hook has its section, under the name the panel gives it, and no other`, () => {
    const texts = JSON.parse(read(`locales/${language}.json`));
    // The address of a section is the hook's technical name: it holds when a name of the panel changes.
    const sections = read(`docs/features/${page}`).split(/^<a id="/m).slice(1);
    assert.deepEqual(sections.map((one) => one.slice(0, one.indexOf('"'))).sort(), [...HOOKS].sort());
    for (const hook of HOOKS) {
      const section = sections.find((one) => one.startsWith(`${hook}"`));
      assert.deepEqual(section.split('\n').slice(0, 5), [`${hook}"></a>`, '', `### ${texts[`hook.${hook}.name`]}`, '', said(hook)]);
    }
  });

  test(`${language}: the "?" beside a hook opens the page of the panel's language, at the section of the same name`, () => {
    const texts = JSON.parse(read(`locales/${language}.json`));
    const t = (key, values = {}) => texts[key].replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);
    const project = { status: 'known', label: 'projet', vaults: [] };
    const controls = { status: 'allowed', hooks: { guides: HOOK_GUIDES, always: ALWAYS_ON_HOOKS, chosen: OPT_IN_HOOKS.map((name) => ({ name, isOn: false, isEverywhere: false })) } };
    const { screen } = memoryView({ project, controls }, { t, now: 0, tab: 'hooks' });
    const lines = screen.blocks.flatMap((one) => one.blocks ?? []).filter((one) => one.help);
    assert.deepEqual(lines.map((one) => one.help.do.link), HOOKS.map((hook) => `${HOOK_GUIDES}${page}#${hook}`));
    for (const [i, hook] of HOOKS.entries()) assert.ok(lines[i].label.startsWith(texts[`hook.${hook}.name`]), hook);
  });

  test(`${language}: a hook is described in everyday words, never by a file or a command`, () => {
    const texts = JSON.parse(read(`locales/${language}.json`));
    for (const hook of HOOKS) assert.doesNotMatch(texts[`hook.${hook}`], /\.md|hot\.md|wiki-meta|~\/|exit|CHANGELOG/, hook);
  });
}

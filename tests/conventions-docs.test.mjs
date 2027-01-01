// The documentation pages of the conventions, held to the catalogue.
//
// The vault panel offers, beside every convention, a "Documentation" link to
// docs/conventions/<id>.md on GitHub. A convention added without its page gives
// a link to a 404; a page left behind after a convention is retired documents
// something nobody can install. Both are found here, by comparing two
// directory listings — the snippets and the pages — in both directions.
//
// Each page exists in French (<id>.md, the address the panel opens) and in
// English (<id>.en.md); both are held to the same rules here.
//
// The pages promise ONE plan (docs/conventions/README.md says so to the
// reader), so the plan is checked too: the same seven sections, in the same
// order, on every page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SNIPPETS_DIR } from '../src/helpers/convention-catalogue.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs', 'conventions');
/** Documented ahead of the version that brings it: the page says from which one it holds. Not in the library, nor in the panel's texts yet. */
const PAGE_SUMMARY_ID = 'page-summary';
const AHEAD = { fr: 'Résumé en tête de page', en: 'Summary at the top of the page' };
/** The name each convention has in the panel: its page bears the same one, so that a reader knows where the link led. */
const nameIn = (locale) => (id) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'locales', `${locale}.json`), 'utf8'))[`convention.${id}.name`] ?? (id === PAGE_SUMMARY_ID ? AHEAD[locale] : undefined);

/** The seven sections of a page, in the order the index page announces. */
const FRENCH_PLAN = [
  'Ce que fait la convention, et quand elle s\'applique',
  'Un exemple concret',
  'Avantages',
  'Inconvénients',
  'Limites',
  'Ce que le router vérifie vraiment',
  'Installer ou retirer',
];
const ENGLISH_PLAN = [
  'What the convention does, and when it applies',
  'A concrete example',
  'Advantages',
  'Drawbacks',
  'Limits',
  'What the router really checks',
  'Install or remove',
];

const EDITIONS = [
  { ext: '.md', nameOf: nameIn('fr'), plan: FRENCH_PLAN, tableHead: '| Convention | Ce qu\'elle fait, en une ligne |' },
  { ext: '.en.md', nameOf: nameIn('en'), plan: ENGLISH_PLAN, tableHead: '| Convention | What it does, in one line |' },
];

function markdownStems(dir, ext = '.md') {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext) && (ext !== '.md' || !e.name.endsWith('.en.md')))
    .map((e) => e.name.slice(0, -ext.length))
    .sort();
}

const snippetIds = markdownStems(SNIPPETS_DIR);
/** What the router documents: the library, and the one convention in force everywhere, which is in no library file. */
const documentedIds = [...snippetIds, PAGE_SUMMARY_ID].sort();
const pageIdsIn = (ext) => markdownStems(DOCS_DIR, ext).filter((stem) => stem !== 'README');

function h2Titles(markdown) {
  const titles = [];
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('```') || line.startsWith('~~~')) { fenced = !fenced; continue; }
    if (!fenced && line.startsWith('## ')) titles.push(line.slice(3).trim());
  }
  return titles;
}

for (const { ext, nameOf, plan, tableHead } of EDITIONS) {
  const pageIds = pageIdsIn(ext);

  test(`<id>${ext}: the comparison has something to compare`, () => {
    // A listing that came back empty would make both directions pass on nothing.
    assert.ok(snippetIds.length > 0, `no snippet found in ${SNIPPETS_DIR}`);
    assert.ok(pageIds.length > 0, `no page found in ${DOCS_DIR}`);
  });

  test(`<id>${ext}: every convention snippet has its documentation page`, () => {
    const missing = documentedIds.filter((id) => !pageIds.includes(id));
    assert.deepEqual(missing, [], `no docs/conventions/<id>${ext} for: ${missing.join(', ')}`);
  });

  test(`<id>${ext}: no documentation page is left without its convention snippet`, () => {
    const orphans = pageIds.filter((id) => !documentedIds.includes(id));
    assert.deepEqual(orphans, [], `docs/conventions/ documents no snippet for: ${orphans.join(', ')}`);
  });

  test(`<id>${ext}: every page follows the one plan, in order`, () => {
    for (const id of pageIds) {
      const text = fs.readFileSync(path.join(DOCS_DIR, `${id}${ext}`), 'utf8');
      assert.ok(text.startsWith(`# ${nameOf(id)} (\`${id}\`) — `), `${id}${ext}: the title must start with the name the panel shows, then the id`);
      assert.deepEqual(h2Titles(text), plan, `${id}${ext}: sections differ from the plan`);
    }
  });

  test(`<id>${ext}: the index page links every convention once, and nothing else in its table`, () => {
    const index = fs.readFileSync(path.join(DOCS_DIR, `README${ext}`), 'utf8');
    // EVERY line of the table is read — not only the lines that already have
    // the right shape. A row of another shape (a plain name, a link elsewhere,
    // a third cell) is a failure, not a row the test does not see.
    const lines = index.split(/\r?\n/);
    const head = lines.indexOf(tableHead);
    assert.ok(head >= 0, `README${ext}: the table of conventions was not found`);
    assert.equal(lines[head + 1], '|---|---|', `README${ext}: the line under the table head is not its separator`);
    assert.equal(lines.filter((l) => l.startsWith('|---')).length, 1, `README${ext} holds more than one table`);
    const body = [];
    for (let i = head + 2; i < lines.length && lines[i].startsWith('|'); i += 1) body.push(lines[i]);
    // GFM also accepts a row WITHOUT its leading pipe (`name | text`): such a
    // line right under the rows read above would be one more row of the table
    // that the loop did not take. So the table must END there: a blank line.
    const afterTable = lines[head + 2 + body.length];
    assert.equal(afterTable, '', `README${ext}: the table of conventions is not followed by a blank line — "${afterTable}" would be one more row`);
    const tableLines = lines.filter((l) => l.trimStart().startsWith('|'));
    assert.equal(tableLines.length, body.length + 2, `README${ext}: a table line sits outside the table of conventions`);
    const ROW = /^\| \[([^\]|]+)\]\(([a-z0-9-]+)(\.[a-z.]+)\) \(`([a-z0-9-]+)`\) \| ([^|]{20,}) \|$/;
    const ids = [];
    for (const line of body) {
      const m = ROW.exec(line);
      assert.ok(m, `README${ext}: this table row is not "| [name](id.md) (\`id\`) | one sentence |": ${line}`);
      const [, name, file, linked, id] = m;
      assert.equal(file, id, `README${ext}: the link beside ${id} points at ${file}${linked}`);
      assert.equal(name, nameOf(id), `README${ext}: ${id} has not the name the panel shows`);
      assert.equal(linked, ext, `README${ext}: ${id} is linked in the other language`);
      ids.push(id);
    }
    assert.deepEqual(ids, documentedIds, 'the table of the index page and the snippets differ (one row each, in alphabetical order)');
  });
}

test('the panel test that presses every Documentation button lists the whole library', () => {
  // tests/vault-panel.test.tsx runs in the plugin test runner, apart from this
  // suite; its fixture of ids is a list written by hand. It is held here to
  // the snippet directory, so "every row" there means every convention shipped.
  const source = fs.readFileSync(path.join(REPO_ROOT, 'tests', 'vault-panel.test.tsx'), 'utf8');
  const list = /const ALL_CONVENTION_IDS = \[([^\]]*)\]/.exec(source);
  assert.ok(list, 'tests/vault-panel.test.tsx no longer declares ALL_CONVENTION_IDS');
  const ids = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(ids, snippetIds, 'ALL_CONVENTION_IDS and the snippet directory differ');
  assert.match(source, /expect\(ids\)\.toEqual\(ALL_CONVENTION_IDS\)/, 'the Documentation test no longer compares the rows drawn with ALL_CONVENTION_IDS');
});

test('the panel link and the pages agree on where a page lives', () => {
  // The panel builds its "Documentation" URL from one template; read it from
  // the source so that a move of the pages, or of the template, shows here.
  const source = fs.readFileSync(path.join(REPO_ROOT, 'hooks', 'vault-panel', 'register.tsx'), 'utf8');
  // The WHOLE template is compared, from the scheme to the extension, and
  // there must be exactly one: a second builder, or a template that only
  // contains the right folder somewhere, does not pass. (What a press on the
  // button really opens, for every row, is tests/vault-panel.test.tsx's.)
  const templates = [...source.matchAll(/`(https:\/\/[^`]*\$\{id\}[^`]*)`/g)].map((m) => m[1]);
  const folder = path.relative(REPO_ROOT, DOCS_DIR).split(path.sep).join('/');
  assert.deepEqual(
    templates,
    [`https://github.com/tboome33/obsidian-mcp-router/blob/main/${folder}/\${id}.md`],
    'register.tsx does not build the documentation URL from exactly one template of the expected shape',
  );
});

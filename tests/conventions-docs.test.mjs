// The documentation pages of the conventions, held to the catalogue.
//
// The vault panel offers, beside every convention, a "Documentation" link to
// docs/conventions/<id>.md on GitHub. A convention added without its page gives
// a link to a 404; a page left behind after a convention is retired documents
// something nobody can install. Both are found here, by comparing two
// directory listings — the snippets and the pages — in both directions.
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
const INDEX_PAGE = 'README.md';

/** The seven sections of a page, in the order the index page announces. */
const PLAN = [
  'Ce que fait la convention, et quand elle s\'applique',
  'Un exemple concret',
  'Avantages',
  'Inconvénients',
  'Limites',
  'Ce que le router vérifie vraiment',
  'Installer ou retirer',
];

function markdownStems(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => e.name.slice(0, -'.md'.length))
    .sort();
}

const snippetIds = markdownStems(SNIPPETS_DIR);
const pageIds = markdownStems(DOCS_DIR).filter((stem) => `${stem}.md` !== INDEX_PAGE);

function h2Titles(markdown) {
  const titles = [];
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('```') || line.startsWith('~~~')) { fenced = !fenced; continue; }
    if (!fenced && line.startsWith('## ')) titles.push(line.slice(3).trim());
  }
  return titles;
}

test('the comparison has something to compare', () => {
  // A listing that came back empty would make both directions pass on nothing.
  assert.ok(snippetIds.length > 0, `no snippet found in ${SNIPPETS_DIR}`);
  assert.ok(pageIds.length > 0, `no page found in ${DOCS_DIR}`);
});

test('every convention snippet has its documentation page', () => {
  const missing = snippetIds.filter((id) => !pageIds.includes(id));
  assert.deepEqual(missing, [], `no docs/conventions/<id>.md for: ${missing.join(', ')}`);
});

test('no documentation page is left without its convention snippet', () => {
  const orphans = pageIds.filter((id) => !snippetIds.includes(id));
  assert.deepEqual(orphans, [], `docs/conventions/ documents no snippet for: ${orphans.join(', ')}`);
});

test('every page follows the one plan, in order', () => {
  for (const id of pageIds) {
    const text = fs.readFileSync(path.join(DOCS_DIR, `${id}.md`), 'utf8');
    assert.ok(text.startsWith(`# ${id} — `), `${id}.md: the title must start with the convention id`);
    assert.deepEqual(h2Titles(text), PLAN, `${id}.md: sections differ from the plan`);
  }
});

test('the index page links every convention once, and nothing else in its table', () => {
  const index = fs.readFileSync(path.join(DOCS_DIR, INDEX_PAGE), 'utf8');
  const rows = [...index.matchAll(/^\| \[`([a-z0-9-]+)`\]\(([a-z0-9-]+)\.md\) \|/gm)];
  assert.deepEqual(rows.map((m) => m[1]).sort(), snippetIds, 'the table of README.md and the snippets differ');
  for (const [, label, target] of rows) {
    assert.equal(target, label, `README.md: the link named ${label} points at ${target}.md`);
  }
});

test('the panel link and the pages agree on where a page lives', () => {
  // The panel builds its "Documentation" URL from one template; read it from
  // the source so that a move of the pages, or of the template, shows here.
  const source = fs.readFileSync(path.join(REPO_ROOT, 'hooks', 'vault-panel', 'register.tsx'), 'utf8');
  const template = /blob\/main\/([A-Za-z0-9/_-]+)\/\$\{id\}\.md/.exec(source);
  assert.ok(template, 'register.tsx no longer builds a documentation URL from a convention id');
  assert.equal(template[1], path.relative(REPO_ROOT, DOCS_DIR).split(path.sep).join('/'));
});

/**
 * What the memory panel's library knows of each vault
 * (src/helpers/vault-library.mjs): its description, its use and the rights it
 * has in other projects, from the settings and the router's records alone.
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DESCRIPTION_MOST } from '../src/helpers/memory-view.mjs';
import { remoteVaultDescriptor } from '../src/registry.mjs';
import { buildVaultCatalog } from '../src/resources.mjs';
import { DESCRIPTIONS_KEY, SHOWN_KEY, descriptionOf, libraryOf, shelvedNames, withDescription } from '../src/helpers/vault-library.mjs';
import { createUseRecorder } from '../src/helpers/vault-use.mjs';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-library-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const configPath = path.join(dir, 'config.json');

const place = (name) => path.join(dir, name);
const HERE = place('projet-un');
const THERE = place('projet-deux');
const remote = (name, more = {}) => ({ name, baseUrl: `https://${name}.example.test`, apiKey: `cle-de-${name}`, ...more });
const config = (more = {}) => ({
  vaultsById: { 'a1b2c3d4-0000-4000-8000-000000000001': { path: place('atelier') } }, vaultNames: { [place('atelier')]: 'atelier' },
  remoteVaults: [remote('recettes', { description: 'Les recettes\nde la maison' }), remote('potager')], ...more,
});
const bound = (entries) => ({ workspaceBindings: Object.fromEntries(entries.map(([folder, entry]) => [canonicalWorkspaceKey(folder), entry])) });

test('a description is kept with its own vault, local or remote, and an empty one is taken away', () => {
  const cfg = config();
  assert.equal(descriptionOf(cfg, 'atelier'), null);
  assert.equal(descriptionOf(cfg, 'recettes'), 'Les recettes de la maison', 'written on two lines, shown on one');

  const local = withDescription(cfg, 'atelier', 'Les plans et les devis');
  assert.deepEqual(local[DESCRIPTIONS_KEY], { [place('atelier')]: 'Les plans et les devis' });
  assert.equal(descriptionOf(local, 'atelier'), 'Les plans et les devis');
  assert.equal(descriptionOf(withDescription(local, 'atelier', ''), 'atelier'), null);

  const far = withDescription(cfg, 'potager', 'Les semis');
  assert.deepEqual(far.remoteVaults[1], remote('potager', { [SHOWN_KEY]: 'Les semis' }));
  assert.deepEqual(far.remoteVaults[0], cfg.remoteVaults[0], 'the other entries stay as they were');
  assert.deepEqual(withDescription(far, 'potager', '').remoteVaults[1], remote('potager'));
  assert.deepEqual(cfg, config(), 'the config given is not changed');
});

test('what is not one short line, not a vault of this router, or kept in an unknown form is refused', () => {
  const cfg = config();
  for (const text of ['deux\nlignes', ' bords ', 'x'.repeat(DESCRIPTION_MOST + 1), 4, null]) assert.equal(withDescription(cfg, 'atelier', text), null, JSON.stringify(text));
  assert.ok(withDescription(cfg, 'atelier', 'x'.repeat(DESCRIPTION_MOST)));
  assert.equal(withDescription(cfg, 'inconnu', 'Un texte'), null);
  assert.equal(withDescription(config({ [DESCRIPTIONS_KEY]: ['une liste'] }), 'atelier', 'Un texte'), null);
});

test('each book has its use, its size, and the widest rights of the other projects', async () => {
  const use = createUseRecorder({ now: () => Date.parse('2026-12-31T12:00:00.000Z'), everyMs: 0 });
  use.noteRead(configPath, { type: 'remote', baseUrl: 'https://recettes.example.test' });
  await use.flush();
  const cfg = config(bound([
    [HERE, { vault: 'atelier', also: ['potager'] }],
    [THERE, { vault: 'recettes', also: ['atelier'] }],
  ]));
  const { books } = libraryOf(cfg, { configPath, workspace: HERE, names: ['atelier', 'recettes', 'potager'] });
  assert.deepEqual(books.map((b) => b.name), ['atelier', 'recettes', 'potager']);
  assert.equal(books[2].tier, null, 'only this project uses it');
  assert.notEqual(books[0].tier, null);
  assert.equal(books[1].tier, 'writable');
  assert.equal(books[1].readAt, '2026-12-31T12:00:00.000Z');
  assert.equal(books[1].usedAt, books[1].readAt);
  assert.equal(books[0].usedAt, null);
});

test('a vault that may not be named is a book and nothing more', () => {
  const { books } = libraryOf(config(), { configPath, workspace: HERE, names: ['atelier', 'recettes'], canName: (name) => name === 'atelier' });
  assert.equal(books[0].name, 'atelier');
  assert.deepEqual(Object.keys(books[1]).sort(), ['name', 'usedAt']);
  assert.equal(books[1].name, null);
  assert.ok(!JSON.stringify(books[1]).includes('recettes'));
});

test('the family vault is on no shelf where it is not activated, under any name', () => {
  const twin = { ...remote('potager'), name: 'jumeau' };
  const cfg = config({ remoteVaults: [...config().remoteVaults, twin], familyAccess: { vault: 'potager', allowWorkspaceActivation: true, activeWorkspaces: [] } });
  assert.deepEqual(shelvedNames(cfg, HERE).sort(), ['atelier', 'recettes']);
  assert.ok(shelvedNames(config(), HERE).includes('potager'), 'an ordinary vault otherwise');
});

test('nothing is said of a name that is no vault in service here', () => {
  assert.deepEqual(libraryOf({}, { configPath, workspace: HERE, names: ['inconnu'] }).books, []);
});

test('two entries of one name: the description is that of the one in service, to read and to write', () => {
  const cfg = config({ remoteVaults: [remote('recettes', { enabled: false, description: 'Ancienne adresse' }), remote('recettes', { baseUrl: 'https://neuve.example.test', description: 'La nouvelle' })] });
  assert.equal(descriptionOf(cfg, 'recettes'), 'La nouvelle');
  assert.deepEqual(withDescription(cfg, 'recettes', 'Changée').remoteVaults.map((r) => r[SHOWN_KEY]), [undefined, 'Changée']);
});

test('the text a remote vault was registered with stays: the address of its web page is read there', () => {
  const said = 'Remote (UI :3001)';
  let cfg = config({ remoteVaults: [remote('recettes', { description: said })] });
  for (const text of ['Les recettes', 'UI https://ailleurs.example.test', '']) {
    cfg = withDescription(cfg, 'recettes', text);
    assert.equal(cfg.remoteVaults[0].description, said);
    assert.equal(descriptionOf(cfg, 'recettes'), text || null);
    // The assistant is told both, apart.
    const told = remoteVaultDescriptor(cfg.remoteVaults[0]);
    assert.deepEqual([told.description, told.shownDescription], [said, text || undefined]);
    assert.equal(JSON.parse(buildVaultCatalog([told])).vaults[0].description, text || said);
  }
});

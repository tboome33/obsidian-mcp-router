/**
 * scripts/panel-settings.mjs — how the memory panel is shown for one
 * workspace, read and written by Claude's panel. The rest of the config, every
 * vault's key included, is neither changed nor quoted.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { vaultMarks } from '../src/helpers/vault-slug.mjs';
import { homeSafeEnv } from './_home-safe-spawn.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'panel-settings.mjs');
const SECRET = 'cle-inventee-a-ne-pas-montrer';
const VAULTS = ['atelier', 'recettes', 'potager'].map((name) => ({ name, path: `/vaults/${name}`, apiKey: SECRET }));

let home;
let config;
before(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-settings-')); config = path.join(home, 'config.json'); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

const write = (value) => fs.writeFileSync(config, typeof value === 'string' ? value : JSON.stringify(value));
const held = () => JSON.parse(fs.readFileSync(config, 'utf8'));
function run(...args) {
  const ran = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: homeSafeEnv(home, { OBSIDIAN_ROUTER_CONFIG: config }) });
  assert.ok(!`${ran.stdout}${ran.stderr}`.includes(SECRET), 'a key is never printed');
  return { code: ran.status, said: JSON.parse(ran.stdout) };
}
const HERE = ['--workspace', path.join(os.tmpdir(), 'projet-un')];
const THERE = ['--workspace', path.join(os.tmpdir(), 'projet-deux')];
const NO_BOOKS = { since: null, books: [] };
const DEFAULTS = { library: NO_BOOKS, counts: { primary: 10, secondary: 10, family: 10 }, hidesFamily: false, favourites: [], fixed: [], writableEverywhere: [], starrable: [] };

test('nothing kept yet: the defaults, and nothing is written', () => {
  write({ vaults: VAULTS });
  const before = fs.readFileSync(config, 'utf8');
  assert.deepEqual(run('status', ...HERE), { code: 0, said: DEFAULTS });
  assert.equal(fs.readFileSync(config, 'utf8'), before);
});

test('each choice is kept for its own workspace, beside the others, and the vaults stay as they were', () => {
  write({ vaults: VAULTS });
  assert.equal(run('count', '--most', 'secondary:7', ...HERE).said.counts.secondary, 7);
  assert.equal(run('family-tab', '--hidden', ...HERE).said.hidesFamily, true);
  assert.deepEqual(run('status', ...HERE).said, { ...DEFAULTS, counts: { ...DEFAULTS.counts, secondary: 7 }, hidesFamily: true });
  assert.deepEqual(run('status', ...THERE).said, DEFAULTS);
  assert.equal(run('family-tab', '--shown', ...HERE).said.hidesFamily, false);
  assert.deepEqual(held().vaults, VAULTS);
});

test('the rights written for the whole computer are told, those a link would make writable apart', () => {
  write({ vaults: VAULTS, alsoLocked: ['recettes'], alsoWritable: ['potager', 'recettes'] });
  const { said } = run('status', ...HERE);
  assert.deepEqual([[...said.fixed].sort(), said.writableEverywhere], [['potager', 'recettes'], ['potager']]);
});

test('a vault whose name is that of an option is starred and described, its name given in one piece', () => {
  write({ portRegistry: {}, vaultNames: {}, remoteVaults: [{ name: '--off', baseUrl: 'https://off.invalid', apiKey: SECRET }] });
  assert.deepEqual(run('favourite', '--vault=--off', '--on', ...HERE).said.favourites, ['--off']);
  assert.equal(run('describe', '--vault=--off', '--text', 'Un texte', ...HERE).code, 0);
  assert.match(JSON.stringify(held()), /Un texte/);
  // An option of another command is refused, not passed over.
  const before = held();
  for (const more of [['--hidden'], ['--text', 'Autre'], ['--most', 'family:3']]) assert.equal(run('favourite', '--vault=--off', '--off', ...more, ...HERE).code, 1);
  assert.deepEqual(held(), before);
});

test('a star or a description meant for a vault whose name was given to another since is written of neither', () => {
  write({ portRegistry: {}, vaultNames: {}, remoteVaults: [{ name: 'recettes', baseUrl: 'https://recettes.invalid', apiKey: SECRET }] });
  const marks = vaultMarks(held());
  for (const args of [['favourite', '--vault', 'recettes', '--on'], ['describe', '--vault', 'recettes', '--text', 'Un texte']]) {
    const before = held();
    const late = run(...args, '--vault-mark', 'autre', ...HERE);
    assert.deepEqual([late.code, late.said.isStale, held()], [1, true, before]);
    // A check that lost its value is no check left out.
    for (const cut of ['--vault-mark', '--was']) assert.deepEqual([run(...args, ...HERE, cut).code, held()], [1, before]);
    assert.equal(run(...args, '--vault-mark', marks.recettes, ...HERE).code, 0);
  }
  const before = held();
  for (const cut of [['--text', '--was', 'old'], ['--text', '--was=old'], ['--was', '--text=Autre'], ['--text', '--was', '--on'], ['--text', 'Autre', '--inconnu']]) {
    assert.deepEqual([run('describe', '--vault', 'recettes', ...cut, ...HERE).code, held()], [1, before]);
  }
});

test('a vault is described for every project, and the library says so; one that is not here is refused', () => {
  write({ portRegistry: {}, vaultNames: {}, remoteVaults: [{ name: 'recettes', baseUrl: 'https://recettes.invalid', apiKey: SECRET }] });
  const told = (ran) => ran.said.library.books.map((b) => [b.name, b.description]);
  assert.deepEqual(told(run('status', ...HERE)), [['recettes', null]]);
  assert.deepEqual(told(run('describe', '--vault', 'recettes', '--text', 'Les plats de la semaine', ...HERE)), [['recettes', 'Les plats de la semaine']]);
  assert.deepEqual(told(run('status', ...THERE)), [['recettes', 'Les plats de la semaine']]);
  assert.equal(held().remoteVaults[0].apiKey, SECRET);
  const kept = fs.readFileSync(config, 'utf8');
  // A description may be the name of an option: given in one piece, and told in one piece when it is replaced.
  assert.deepEqual(told(run('describe', '--vault', 'recettes', '--text=--off', '--was=Les plats de la semaine', ...HERE)), [['recettes', '--off']]);
  assert.deepEqual(told(run('describe', '--vault', 'recettes', '--text', 'Les plats de la semaine', '--was=--off', ...HERE)), [['recettes', 'Les plats de la semaine']]);
  for (const [name, text] of [['ailleurs', 'Un texte'], ['recettes', 'deux\nlignes'], ['recettes', 'x'.repeat(201)]]) assert.equal(run('describe', '--vault', name, '--text', text, ...HERE).code, 1);
  assert.equal(fs.readFileSync(config, 'utf8'), kept);
  const late = run('describe', '--vault', 'recettes', '--text', 'Un texte', '--was', '', ...HERE);
  assert.deepEqual([late.code, late.said.isStale], [1, true], 'another text was written since');
  assert.equal(fs.readFileSync(config, 'utf8'), kept);
  assert.deepEqual(told(run('describe', '--vault', 'recettes', '--text', '', '--was', 'Les plats de la semaine', ...HERE)), [['recettes', null]]);
});

test('numbers changed elsewhere since they were shown are not written over, not even one of them', () => {
  write({ vaults: VAULTS });
  assert.equal(run('count', '--most', 'primary:10,secondary:10', ...HERE).code, 0);
  assert.equal(run('count', '--most', 'secondary:40', ...HERE).code, 0);
  const kept = fs.readFileSync(config, 'utf8');
  const late = run('count', '--most', 'primary:20,secondary:30', '--was', 'primary:10,secondary:10', ...HERE);
  assert.deepEqual([late.code, late.said.isStale], [1, true]);
  for (const was of ['dix', 'primary:10', 'primary:10,family:10', 'primary:10,primary:10']) assert.equal(run('count', '--most', 'primary:20,secondary:30', '--was', was, ...HERE).code, 1);
  assert.equal(run('count', '--most', 'primary:20', '--was', 'primary:10', '--was', 'secondary:3', ...HERE).code, 1);
  for (const text of ['--text', '--was', '--workspace']) assert.equal(run('describe', '--vault', 'bureau', '--text', text, '--was', '--text', ...HERE).said.error?.includes('twice') ?? false, false);
  assert.equal(fs.readFileSync(config, 'utf8'), kept);
  const { counts } = run('count', '--most', 'primary:20,secondary:30', '--was', 'primary:10,secondary:40', ...HERE).said;
  assert.deepEqual([counts.primary, counts.secondary], [20, 30]);
});

test('a bad call changes nothing and says why', () => {
  write({ vaults: VAULTS });
  const before = fs.readFileSync(config, 'utf8');
  for (const args of [
    ...['ailleurs:5', 'primary:0', 'primary:101', 'primary:2.5', 'primary', '', 'secondary:5,primary:0'].map((most) => ['count', '--most', most, ...HERE]), ['count', ...HERE], ['family-tab', ...HERE], ['family-tab', '--hidden', '--shown', ...HERE],
    ['autre', ...HERE], ['status'],
  ]) {
    const { code, said } = run(...args);
    assert.equal(code, 1, args.join(' '));
    assert.match(said.error, /--most|--hidden|--workspace|the command must/, args.join(' '));
  }
  assert.equal(fs.readFileSync(config, 'utf8'), before);
});

test('settings of a newer version, or a config that cannot be read: nothing is written over', () => {
  for (const value of [{ vaults: VAULTS, panelSettings: { version: 99, workspaces: {} } }, `{ "apiKey": "${SECRET}", `]) {
    write(value);
    const before = fs.readFileSync(config, 'utf8');
    assert.equal(run('count', '--most', 'primary:5', ...HERE).code, 1);
    assert.equal(fs.readFileSync(config, 'utf8'), before);
  }
});

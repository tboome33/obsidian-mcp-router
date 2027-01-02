/**
 * v0.106.0 — `unregister_vault`, the other half of register_remote_vault:
 * take a vault out of the router config from a conversation or the vault
 * panel's administration console.
 *
 * Every test drives the tool through injected read/write seams, as the
 * register_remote_vault tests do. Nothing here touches a real config file.
 */

import { vaultMarks } from '../src/helpers/vault-slug.mjs';
import { favouritesOf } from '../src/helpers/panel-settings.mjs';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { unregisterVaultTool } from '../src/tools/unregister-vault.mjs';

const CONFIG_PATH = path.join('/cfg', 'config.json');
const registry = { configPath: CONFIG_PATH };

// One remote entry, one local vault found by its folder, and a binding.
const BASE = {
  vaultsById: { 'id-notes': { path: 'C:\\VAULTS\\Notes', ports: { https: 27140, http: 27141 } } },
  vaultNames: { 'C:\\VAULTS\\Notes': 'notes' },
  remoteVaults: [
    { name: 'Remote-A', baseUrl: 'http://10.8.0.1:27180', apiKey: 'KEY-A' },
    { name: 'remote-b', baseUrl: 'http://10.8.0.1:27181', apiKey: 'KEY-B' },
  ],
  openVaults: ['Remote-A', 'notes'],
  disabledVaults: ['old'],
  workspaceBindings: {},
};

function seams(config) {
  const written = [];
  return {
    written,
    seam: {
      readFile: () => JSON.stringify(config),
      writeFile: (p, c) => written.push({ path: p, config: JSON.parse(c) }),
    },
  };
}

describe('unregister_vault', () => {
  test('a remoteVaults entry is deleted with its key, and dropped from openVaults; nothing else moves', async () => {
    const { written, seam } = seams(BASE);
    const out = await unregisterVaultTool(registry, { name: 'remote-a' }, seam);
    assert.equal(out.unregistered, true);
    assert.equal(out.name, 'Remote-A');
    assert.equal(out.removedFrom, 'remoteVaults');
    assert.equal(written.length, 1);
    assert.equal(written[0].path, CONFIG_PATH);
    const cfg = written[0].config;
    assert.deepEqual(cfg.remoteVaults.map((r) => r.name), ['remote-b']);
    assert.equal(JSON.stringify(cfg).includes('KEY-A'), false, 'the removed key is gone from the file');
    assert.deepEqual(cfg.openVaults, ['notes']);
    assert.deepEqual(cfg.disabledVaults, ['old']);
    assert.deepEqual(cfg.vaultsById, BASE.vaultsById);
  });

  test('a remote vault goes with its star: one given that name later is not starred for it', async () => {
    const { written, seam } = seams({ ...BASE, panelSettings: { version: 1, workspaces: {}, favourites: ['Remote-A', 'notes'] } });
    await unregisterVaultTool(registry, { name: 'remote-a' }, seam);
    assert.match(JSON.stringify(written), /favourites[^\]]*\[[^A\]]*notes[^A\]]*\]/);
  });

  test('« Notes » and « notes » are two vaults: the star and the access of the one that stays, stay', async () => {
    const at = (name, port) => ({ name, baseUrl: `http://10.8.0.1:${port}`, apiKey: 'inventee' });
    const config = { remoteVaults: [at('Carnet', 27189), at('carnet', 27190)], openVaults: ['Carnet', 'carnet'], panelSettings: { version: 1, workspaces: {}, favourites: ['Carnet', 'carnet'] } };
    const { written, seam } = seams(config);
    await unregisterVaultTool(registry, { name: 'Carnet', ifVaultMark: vaultMarks(config).Carnet }, seam);
    const after = written[0].config;
    assert.deepEqual([after.remoteVaults.map((v) => v.name), after.openVaults, favouritesOf(after)], [['carnet'], ['carnet'], ['carnet']]);
  });

  test('shown with its mark: the local vault of that exact name, and only while its name stands for it', async () => {
    const local = { vaultsById: { a: { path: '/v/notes' }, b: { path: '/v/Notes' } }, vaultNames: { '/v/notes': 'notes', '/v/Notes': 'Notes' } };
    const { written, seam } = seams(local);
    await unregisterVaultTool(registry, { name: 'Notes', ifVaultMark: vaultMarks(local).Notes }, seam);
    assert.deepEqual(written[0].config.disabledVaults, ['Notes']);
    // Another one answers by that name since: the one shown is not taken out behind it.
    const shown = { name: 'Loin', baseUrl: 'http://10.8.0.1:27189', apiKey: 'inventee' };
    const since = { remoteVaults: [{ ...shown, baseUrl: 'http://10.8.0.1:27190' }, shown] };
    const later = seams(since);
    await assert.rejects(unregisterVaultTool(registry, { name: 'Loin', ifVaultMark: vaultMarks({ remoteVaults: [shown] }).Loin }, later.seam), /another vault than the one shown/);
    assert.equal(later.written.length, 0);
  });

  test('a local vault whose name another one bears is not turned off: both would be', async () => {
    const far = { name: 'notes', baseUrl: 'http://10.8.0.1:27189', apiKey: 'inventee' };
    for (const config of [
      { vaultsById: { a: { path: '/v/un' }, b: { path: '/v/deux' } }, vaultNames: { '/v/un': 'notes', '/v/deux': 'notes' } },
      { vaultsById: { a: { path: '/v/un' } }, vaultNames: { '/v/un': 'notes' }, remoteVaults: [far] },
    ]) {
      const { written, seam } = seams(config);
      await assert.rejects(unregisterVaultTool(registry, { name: 'notes', ifVaultMark: vaultMarks(config).notes }, seam), /several registered vaults are named "notes"/);
      assert.equal(written.length, 0);
    }
  });

  test('« Notes » and « notes » at one address: the name written to the letter is the one taken out, whichever is turned on', async () => {
    const at = { baseUrl: 'http://10.8.0.1:27189', apiKey: 'inventee' };
    const shown = { remoteVaults: [{ name: 'Notes', ...at }, { name: 'notes', ...at, enabled: false }] };
    const since = { remoteVaults: [{ name: 'Notes', ...at, enabled: false }, { name: 'notes', ...at }] };
    for (const given of [{ ifVaultMark: vaultMarks(shown).Notes }, {}]) {
      const { written, seam } = seams(since);
      await unregisterVaultTool(registry, { name: 'Notes', ...given }, seam);
      assert.deepEqual(written[0].config.remoteVaults.map((v) => v.name), ['notes']);
    }
    // Without the mark too, the second is not the first.
    const { written, seam } = seams(shown);
    await unregisterVaultTool(registry, { name: 'notes' }, seam);
    assert.deepEqual(written[0].config.remoteVaults.map((v) => v.name), ['Notes']);
  });

  test('two entries of one name: the one shown is taken out, not the first', async () => {
    const [a, b] = BASE.remoteVaults;
    const config = { ...BASE, remoteVaults: [{ ...a, baseUrl: 'http://10.8.0.1:27189', enabled: false }, a, b] };
    const { written, seam } = seams(config);
    await unregisterVaultTool(registry, { name: 'Remote-A', ifVaultMark: vaultMarks(config)['Remote-A'] }, seam);
    assert.deepEqual(written[0].config.remoteVaults, [config.remoteVaults[0], b]);
  });

  test('ifVaultMark: another vault registered since under that name is not taken out, local or not', async () => {
    const { written, seam } = seams(BASE);
    const marks = vaultMarks(BASE);
    for (const [name, ifVaultMark] of [['Remote-A', marks.notes], ['notes', marks['Remote-A']], ['Remote-A', ''], ['remote-a', marks['Remote-A']]]) await assert.rejects(unregisterVaultTool(registry, { name, ifVaultMark }, seam), /another vault than the one shown — nothing was changed/);
    assert.equal(written.length, 0);
    await unregisterVaultTool(registry, { name: 'Remote-A', ifVaultMark: marks['Remote-A'] }, seam);
    assert.equal(written.length, 1);
  });

  test('ifVaultMark: shown, then taken out elsewhere, it does not stand for another one of the same address and nearly the same name', async () => {
    const [a] = BASE.remoteVaults;
    const mark = vaultMarks({ remoteVaults: [a, { ...a, name: 'remote-a' }] })['Remote-A'];
    const { written, seam } = seams({ ...BASE, remoteVaults: [{ ...a, name: 'remote-a' }] });
    // Nor for one whose name only has no space around it.
    for (const name of ['Remote-A', ' remote-a ']) await assert.rejects(unregisterVaultTool(registry, { name, ifVaultMark: mark }, seam), /(another vault than the one shown|is not a registered vault) — nothing was changed/);
    assert.equal(written.length, 0);
  });

  test('the designated family vault is not removed until the designation is cleared', async () => {
    for (const name of ['remote-a', 'notes']) {
      const family = name === 'notes' ? 'notes' : 'Remote-A';
      const config = { ...BASE, familyAccess: { vault: family, allowWorkspaceActivation: true, activeWorkspaces: [canonicalWorkspaceKey(process.cwd())] } };
      const { written, seam } = seams(config);
      await assert.rejects(unregisterVaultTool(registry, { name }, seam), /is the family vault/);
      // Where it is not activated: the answer of an unknown name.
      const elsewhere = seams({ ...config, familyAccess: { ...config.familyAccess, activeWorkspaces: ['k'] } });
      await assert.rejects(unregisterVaultTool(registry, { name }, elsewhere.seam), /is not a registered vault — nothing was changed/);
      assert.equal(written.length + elsewhere.written.length, 0);
    }
    // Positive control: with no family vault designated, the same removal goes through.
    const { written, seam } = seams({ ...BASE, familyAccess: { vault: null, allowWorkspaceActivation: false, activeWorkspaces: [] } });
    assert.equal((await unregisterVaultTool(registry, { name: 'remote-a' }, seam)).unregistered, true);
    assert.equal(written.length, 1);
  });

  test('a local vault found by its folder is disabled, not deleted — its entry stays', async () => {
    const { written, seam } = seams(BASE);
    const out = await unregisterVaultTool(registry, { name: 'NOTES' }, seam);
    assert.equal(out.removedFrom, 'disabledVaults');
    assert.equal(out.name, 'notes');
    assert.match(out.message, /disabledVaults/);
    const cfg = written[0].config;
    assert.deepEqual(cfg.disabledVaults, ['old', 'notes']);
    assert.deepEqual(cfg.vaultsById, BASE.vaultsById, 'the folder entry is kept');
    assert.deepEqual(cfg.openVaults, ['Remote-A']);
    assert.equal(cfg.remoteVaults.length, 2);
  });

  test('a local vault disabled under another casing gets its exact name: the loader compares exactly', async () => {
    const { written, seam } = seams({ ...BASE, disabledVaults: ['NOTES'] });
    await unregisterVaultTool(registry, { name: 'notes' }, seam);
    assert.deepEqual(written[0].config.disabledVaults, ['NOTES', 'notes']);
  });

  test('a local vault already disabled is not listed twice', async () => {
    const { written, seam } = seams({ ...BASE, disabledVaults: ['notes'] });
    await unregisterVaultTool(registry, { name: 'notes' }, seam);
    assert.deepEqual(written[0].config.disabledVaults, ['notes']);
  });

  test('bound to « Notes », a workspace does not hold back « notes », another registered vault; written in other letters than any, it does', async () => {
    const two = { ...BASE, remoteVaults: [...BASE.remoteVaults, { name: 'Notes', baseUrl: 'http://10.8.0.1:27182', apiKey: 'KEY-N' }] };
    const free = seams({ ...two, workspaceBindings: { 'i:\\projets\\x': { vault: 'Notes', also: [] } } });
    await unregisterVaultTool(registry, { name: 'notes' }, free.seam);
    assert.deepEqual(free.written[0].config.disabledVaults, ['old', 'notes']);
    const held = seams({ ...two, workspaceBindings: { 'i:\\projets\\x': { vault: 'other', also: ['NOTES'] } } });
    await assert.rejects(unregisterVaultTool(registry, { name: 'notes' }, held.seam), /still bound to 1 workspace/);
    assert.equal(held.written.length, 0);
  });

  test('refused, with nothing written, while a workspace binding names it — primary or secondary', async () => {
    for (const binding of [{ vault: 'remote-b', also: [] }, { vault: 'other', also: ['REMOTE-B'] }]) {
      const { written, seam } = seams({ ...BASE, workspaceBindings: { 'i:\\projets\\x': binding } });
      await assert.rejects(
        unregisterVaultTool(registry, { name: 'remote-b' }, seam),
        /still bound to 1 workspace\(s\) \("i:\\projets\\x"\) — nothing was changed/,
      );
      assert.equal(written.length, 0);
    }
  });

  test('an unknown name, a missing name or a missing config path is refused and writes nothing', async () => {
    const { written, seam } = seams(BASE);
    await assert.rejects(unregisterVaultTool(registry, { name: 'ghost' }, seam), /is not a registered vault — nothing was changed/);
    await assert.rejects(unregisterVaultTool(registry, { name: '  ' }, seam), /requires `name`/);
    await assert.rejects(unregisterVaultTool({}, { name: 'remote-b' }, seam), /no config path/);
    assert.equal(written.length, 0);
  });
});

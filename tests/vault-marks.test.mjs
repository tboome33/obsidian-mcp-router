/**
 * What a vault's name stands for (`vaultMark`): the running router and the config file must say the same of a vault
 * nobody touched, or every change made from the panel would be refused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadRegistry } from '../src/registry.mjs';
import { vaultMark, vaultMarks } from '../src/helpers/vault-slug.mjs';

test('two addresses the router calls apart have two marks', () => {
  const at = (baseUrl) => vaultMarks({ remoteVaults: [{ name: 'loin', baseUrl }] }).loin;
  assert.equal(at('https://10.0.0.5:27124/a'), at('https://10.0.0.5:27124/a/'));
  assert.notEqual(at('https://10.0.0.5:27124/a/'), at('https://10.0.0.5:27124/a//'));
});

test('another folder, or another identity at the same folder, is another vault', () => {
  const one = { type: 'local', path: '/v/notes', expectedVaultId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
  const marks = [one, { ...one, path: '/v/autre' }, { ...one, expectedVaultId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }, { ...one, expectedVaultId: null }].map(vaultMark);
  assert.equal(new Set(marks).size, 4);
  assert.equal(vaultMark({ ...one, expectedVaultId: one.expectedVaultId.toUpperCase() }), marks[0]);
});

test('several entries of one name: the mark is of the one the router answers by, wherever it is', () => {
  const live = { name: 'loin', baseUrl: 'https://10.0.0.5:27124', apiKey: 'inventee' };
  const off = { ...live, baseUrl: 'https://10.0.0.6:27124', enabled: false };
  const mark = vaultMark({ type: 'remote', baseUrl: live.baseUrl });
  for (const remoteVaults of [[live, off], [off, live], [live, { ...off, enabled: true }], [live, { ...off, enabled: true, apiKey: '' }]]) assert.equal(vaultMarks({ remoteVaults }).loin, mark);
  // A folder turned off, of the same name, is not the one the router answers by.
  assert.equal(vaultMarks({ vaultsById: { 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': { path: '/v/loin' } }, disabledVaults: ['/v/loin'], remoteVaults: [live] }).loin, mark);
  // Turned off, it is still told from another one.
  assert.equal(vaultMarks({ remoteVaults: [off] }).loin, vaultMark({ type: 'remote', baseUrl: off.baseUrl }));
});

test('a vault loaded by the router has the mark the file gives it: local, registered under an identity, and remote', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-marks-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const folder = (name) => {
    const at = path.join(home, name);
    const rest = path.join(at, '.obsidian', 'plugins', 'obsidian-local-rest-api');
    fs.mkdirSync(rest, { recursive: true });
    fs.writeFileSync(path.join(rest, 'data.json'), JSON.stringify({ apiKey: 'inventee', port: 27990, insecurePort: 27991 }));
    return at;
  };
  const [plain, known] = [folder('simple'), folder('connu')];
  const remoteVaults = [{ name: 'loin', baseUrl: 'https://10.0.0.5:27124/', apiKey: 'inventee' }];
  const configs = [
    { portRegistry: { [plain]: 27990 }, remoteVaults: [{ ...remoteVaults[0], baseUrl: 'https://10.0.0.5:27124/a//' }] },
    { vaultsById: { '0000000A-0000-4000-8000-000000000000': { path: known, ports: { https: 27990, http: 27991 } } }, remoteVaults },
  ];
  for (const config of configs) {
    const configPath = path.join(home, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify(config));
    const was = process.env.OBSIDIAN_ROUTER_CONFIG;
    process.env.OBSIDIAN_ROUTER_CONFIG = configPath;
    try {
      const { vaults } = await loadRegistry();
      assert.equal(vaults.length, 2, JSON.stringify(vaults.map((v) => v.name)));
      assert.deepEqual(Object.fromEntries(vaults.map((v) => [v.name, vaultMark(v)])), vaultMarks(config));
    } finally {
      if (was === undefined) delete process.env.OBSIDIAN_ROUTER_CONFIG; else process.env.OBSIDIAN_ROUTER_CONFIG = was;
    }
  }
});

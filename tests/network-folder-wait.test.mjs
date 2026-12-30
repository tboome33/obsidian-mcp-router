// A drive whose server is away makes Windows wait for it (21 s measured): the
// hooks compare the current folder with every registered vault, and must not
// touch a vault's network folder where the answer cannot change.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { familyVaultBlocked, isFamilyFolder, isFamilyInConfig } from '../src/helpers/family-access.mjs';
import { isNetworkFolder } from '../src/helpers/network-folder.mjs';

const SHARE = '\\\\server.invalid\\vaults';
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'omr-network-folder-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const folder = (name) => { const dir = path.join(root, name); fs.mkdirSync(dir, { recursive: true }); return dir; };

/** What the file system is asked about the share while `fn` runs; it answers `share(path)` in its place. */
function asked(fn, share = () => { throw Object.assign(new Error('the server is away'), { code: 'UNKNOWN' }); }) {
  const real = fs.realpathSync.native;
  const seen = [];
  fs.realpathSync.native = (p, ...rest) => {
    if (!String(p).startsWith('\\\\')) return real(p, ...rest);
    seen.push(String(p));
    return share(String(p));
  };
  try { return { value: fn(), seen }; } finally { fs.realpathSync.native = real; }
}

describe('a folder of the network, told without touching it', () => {
  const on = (p) => isNetworkFolder(p, { platform: 'win32', typeOf: (letter) => `${letter}: - ${{ Q: 'Lecteur r\x82seau ou distant', S: 'Remote/Network Drive', T: 'Removable Drive', U: 'Lecteur amovible' }[letter] ?? 'Fixed Drive'}` });
  test('by its spelling, or by what Windows says of its letter now', () => {
    for (const p of [SHARE, '//server.invalid/vaults/a', '\\\\?\\UNC\\server.invalid\\vaults', 'Q:\\vault', 'q:/vault', 'S:\\']) assert.equal(on(p), true, p);
    for (const p of ['C:\\vault', 'R:/vault', 'T:\\', 'U:\\', '\\\\?\\C:\\vault', '\\\\.\\pipe\\x', '\\\\?\\Volume{0}\\', '/home/q', 'vault', '', null, undefined]) assert.equal(on(p), false, String(p));
  });
  test('nothing is said of a letter Windows does not answer for', () => {
    assert.equal(isNetworkFolder('Q:\\vault', { platform: 'win32', typeOf: () => '' }), false);
  });
  test('the drive this runs from is not on the network, by the real question', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
    assert.equal(isNetworkFolder(root), false);
    assert.equal(isNetworkFolder(process.execPath), false);
  });
  test('a letter given to a local disk is seen at the next comparison; within one, it is asked once', async () => {
    let [type, asks] = ['Remote/Network Drive', 0];
    const now = () => isNetworkFolder('V:\\vault', { platform: 'win32', typeOf: () => { asks += 1; return type; } });
    assert.deepEqual([now(), now(), asks], [true, true, 1]);
    type = 'Fixed Drive';
    await null;
    assert.deepEqual([now(), asks], [false, 2]);
    await null;
  });
  test('never elsewhere than on Windows', () => {
    assert.equal(isNetworkFolder(SHARE, { platform: 'linux', typeOf: () => { throw new Error('not asked'); } }), false);
  });
});

describe('the family vault, beside a share that is away', { skip: process.platform !== 'win32' && 'network folders are told apart on Windows only' }, () => {
  const access = { vault: 'home', allowWorkspaceActivation: false, activeWorkspaces: [] };
  const cwd = folder('project');

  test('a folder of this computer is compared without a word to the share', () => {
    const cfg = {
      portRegistry: { [`${SHARE}\\work`]: 27991 }, vaultNames: { [`${SHARE}\\work`]: 'work' },
      remoteVaults: ['home', 'other'].map((name) => ({ name, baseUrl: `https://${name}.invalid`, localPath: `${SHARE}\\${name}` })),
      familyAccess: access,
    };
    const { value, seen } = asked(() => [familyVaultBlocked(cfg, cwd, { dirPath: cwd }), isFamilyFolder(cfg, cwd)]);
    assert.deepEqual(value, [false, false]);
    assert.deepEqual(seen, []);
    // The family vault as a folder Obsidian opens from the share, and not as a remote entry.
    const opened = { portRegistry: { [`${SHARE}\\home`]: 27995 }, vaultNames: { [`${SHARE}\\home`]: 'home' }, familyAccess: access };
    assert.deepEqual(asked(() => isFamilyFolder(opened, cwd)), { value: false, seen: [] });
  });

  test('nor is a vault of this computer, by its name; whichever side the share is on', () => {
    const [local, near] = [folder('local'), folder('near')];
    const cfg = (family) => ({
      portRegistry: { [local]: 27992, [near]: 27993 }, vaultNames: { [local]: 'local', [near]: 'near' },
      remoteVaults: [{ name: 'home', baseUrl: 'https://home.invalid', localPath: `${SHARE}\\home` }],
      familyAccess: { ...access, vault: family },
    });
    for (const [family, name] of [['home', 'local'], ['near', 'home'], ['near', 'local']]) {
      const { value, seen } = asked(() => isFamilyInConfig(cfg(family), name));
      assert.deepEqual([value, seen], [false, []], `${family} / ${name}`);
    }
  });

  test('a link of this computer to the family folder on the share still closes it', () => {
    const cfg = { remoteVaults: [{ name: 'home', baseUrl: 'https://home.invalid', localPath: `${SHARE}\\home` }], familyAccess: access };
    const link = folder('link');
    const real = fs.realpathSync.native;
    // The link leads to the share, under the name the server gives the folder.
    const { value, seen } = asked(() => {
      const share = fs.realpathSync.native;
      fs.realpathSync.native = (p, ...rest) => (p === link ? `${SHARE}\\real` : share(p, ...rest));
      return [familyVaultBlocked(cfg, link, { dirPath: link }), isFamilyFolder(cfg, link)];
    }, () => `${SHARE}\\real`);
    assert.equal(fs.realpathSync.native, real);
    assert.deepEqual(value, [true, true]);
    assert.ok(seen.length > 0, 'the share is asked where it can change the answer');
  });

  test('a virtual network drive, whose folders keep its letter once resolved, is on the network too', () => {
    const cfg = { portRegistry: { 'V:\\home': 27996 }, vaultNames: { 'V:\\home': 'home' }, familyAccess: access };
    const link = folder('to-virtual');
    const [real, run] = [fs.realpathSync.native, cp.execFileSync];
    // Both the link of this computer and the family folder lead to V:\real.
    fs.realpathSync.native = (p, ...rest) => (p === link || String(p).startsWith('V:') ? 'V:\\real' : real(p, ...rest));
    cp.execFileSync = (file, args, ...rest) => (args?.[1] === 'drivetype' ? 'V: - Remote/Network Drive' : run(file, args, ...rest));
    syncBuiltinESMExports();
    try {
      assert.deepEqual([familyVaultBlocked(cfg, link, { dirPath: link }), isFamilyFolder(cfg, link)], [true, true]);
    } finally {
      fs.realpathSync.native = real;
      cp.execFileSync = run;
      syncBuiltinESMExports();
    }
  });

  test('a folder that cannot be resolved is a doubt: the share is asked, as before', () => {
    const cfg = { remoteVaults: [{ name: 'home', baseUrl: 'https://home.invalid', localPath: `${SHARE}\\home` }], familyAccess: access };
    assert.ok(asked(() => isFamilyFolder(cfg, path.join(root, 'not-there'))).seen.length > 0);
  });

  test('a junction to a family folder of this computer still closes it', (t) => {
    const family = folder('family');
    const link = path.join(root, 'to-family');
    try { fs.symlinkSync(family, link, 'junction'); } catch (err) { t.skip(`cannot create a junction here (${err.code})`); return; }
    const cfg = { portRegistry: { [family]: 27994 }, vaultNames: { [family]: 'home' }, familyAccess: access };
    assert.equal(familyVaultBlocked(cfg, link, { dirPath: link }), true);
    fs.unlinkSync(link);
  });
});

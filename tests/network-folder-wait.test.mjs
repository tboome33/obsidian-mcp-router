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
import { placeOf } from '../src/helpers/network-folder.mjs';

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
  const place = (p) => placeOf(p, { platform: 'win32', typeOf: (letter) => `${letter}: - ${{ Q: 'Lecteur r\x82seau ou distant', S: 'Remote/Network Drive', T: 'Removable Drive', U: 'リモート ドライブ', W: '' }[letter] ?? 'Fixed Drive'}` });
  test('by its spelling, or by what Windows says of its letter now', () => {
    for (const p of [SHARE, '//server.invalid/vaults/a', '\\\\?\\UNC\\server.invalid\\vaults', 'Q:\\vault', 'q:/vault', 'S:\\']) assert.equal(place(p), 'network', p);
    for (const p of ['C:\\vault', 'R:/vault', '\\\\?\\C:\\vault']) assert.equal(place(p), 'here', p);
    for (const p of ['T:\\', 'U:\\', 'W:\\', '\\\\.\\pipe\\x', '\\\\?\\Volume{0}\\', '/home/q', 'vault', '', null, undefined]) assert.equal(place(p), 'unknown', String(p));
  });
  test('the drive this runs from is not on the network, by the real question', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
    assert.deepEqual([root, process.execPath].map((p) => placeOf(p)), ['here', 'here']);
  });
  test('never elsewhere than on Windows', () => {
    assert.equal(placeOf(SHARE, { platform: 'linux', typeOf: () => { throw new Error('not asked'); } }), 'unknown');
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

  const virtual = { portRegistry: { 'V:\\home': 27996 }, vaultNames: { 'V:\\home': 'home' }, familyAccess: access };
  let later = 0;
  /** `fn(wait)` runs while `link` and every folder of V: lead to `target`, and Windows says `type(letter)` of a drive. */
  function withDrives(link, target, type, fn) {
    const [real, run, now] = [fs.realpathSync.native, cp.execFileSync, Date.now];
    // Each run is long after the one before: no answer of another test is kept.
    later += 60_000;
    Date.now = () => now() + later;
    fs.realpathSync.native = (p, ...rest) => (p === link || String(p).startsWith('V:') ? target : real(p, ...rest));
    cp.execFileSync = (file, args, ...rest) => (args?.[1] === 'drivetype' ? type(args[2]) : run(file, args, ...rest));
    syncBuiltinESMExports();
    try { return fn((ms) => { later += ms; }); } finally {
      Date.now = now;
      fs.realpathSync.native = real;
      cp.execFileSync = run;
      syncBuiltinESMExports();
    }
  }

  test('a virtual network drive, whose folders keep its letter once resolved, is on the network too', () => {
    const link = folder('to-virtual');
    assert.deepEqual(withDrives(link, 'V:\\real', () => 'V: - Remote/Network Drive',
      () => [familyVaultBlocked(virtual, link, { dirPath: link }), isFamilyFolder(virtual, link)]), [true, true]);
  });

  test('an answer does not outlive a wait inside the comparison itself', () => {
    const real = folder('after-a-wait');
    const slow = folder('slow');
    const cfg = {
      portRegistry: { 'V:\\blue': 27998, [slow]: 27999 }, vaultNames: { 'V:\\blue': 'blue', [slow]: 'slow' },
      remoteVaults: [{ name: 'home', baseUrl: 'https://home.invalid' }, { name: 'rose', baseUrl: 'https://home.invalid', localPath: 'V:\\rose' }],
      familyAccess: access,
    };
    let type = 'V: - Remote/Network Drive';
    assert.equal(withDrives(null, real, () => type, (wait) => {
      const drives = fs.realpathSync.native;
      // V: is given to a local disk while the folder `slow` waits for a server.
      fs.realpathSync.native = (p, ...rest) => { if (p === slow) { wait(1200); type = 'V: - Fixed Drive'; } return drives(p, ...rest); };
      return familyVaultBlocked(cfg, real, { dirPath: real });
    }), true);
  });

  test('two folders written on the network are both resolved, wherever they lead', () => {
    assert.equal(withDrives(null, folder('shared'), () => 'V: - Remote/Network Drive', () => isFamilyFolder(virtual, 'V:\\other-name')), true);
  });

  test('a folder led to a drive Windows does not answer for is a doubt: both are resolved', () => {
    const link = folder('to-unknown');
    assert.deepEqual(withDrives(link, 'W:\\real', (d) => (d === 'V:' ? 'V: - Remote/Network Drive' : ''),
      () => [familyVaultBlocked(virtual, link, { dirPath: link }), isFamilyFolder(virtual, link)]), [true, true]);
  });

  test('a letter given to a local disk is seen after one second at most; comparisons in a row ask once', () => {
    const real = folder('now-local');
    let [type, asks] = ['V: - Remote/Network Drive', 0];
    assert.deepEqual(withDrives(null, real, () => { asks += 1; return type; }, (wait) => {
      const blocked = () => [familyVaultBlocked(virtual, real, { dirPath: real }), isFamilyFolder(virtual, real)];
      const before = [blocked(), blocked(), asks];
      type = 'V: - Fixed Drive';
      wait(1000);
      return [before, blocked()];
    }), [[[false, false], [false, false], 1], [true, true]]);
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

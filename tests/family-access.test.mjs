// The family vault's own route (src/helpers/family-access.mjs): reachable only
// when the router-wide option is on AND this workspace activated it; never
// through openVaults, a binding, an inactive vaultReach or a cwd that is its
// folder; hidden from list_vaults; shared for the write precondition; skipped
// by the hooks; changed only by scripts/family-access.mjs.

import { familyAliases } from '../src/helpers/panel-family-names.mjs';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  readFamilyAccess,
  familyActiveFor,
  familyActiveHere,
  familyVaultBlocked,
  isFamilyVault,
  familyAccessMalformed,
  familyNameBlocked,
  isFamilyInConfig,
  familyAccessForRegistry,
  familyIdentityCandidates,
  withoutBlockedFamilyPaths,
  withActivationAllowed,
  withWorkspaceActivation,
  withFamilyJournal,
  familyJournalOff,
  withFamilyVault,
  withOpenVault, familyNamesInConfig, familyNamesFromConfig, sharesFamilyKeysInConfig, localFamilyCandidate } from '../src/helpers/family-access.mjs';
import { isVaultReachable } from '../src/helpers/vault-reach.mjs';
import { sharingRequirement, SHARING_REASONS } from '../src/helpers/vault-sharing.mjs';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { detectVaultContext, readRouterConfig, routerConfigUnreadable } from '../hooks/_helpers/workspace-vault.mjs';
import { listVaults } from '../src/tools/list-vaults.mjs';
import { vaultSource } from '../src/helpers/vault-activity.mjs';
import { run as runScript } from '../scripts/family-access.mjs';
import { resolveSearchScope, allVaultsRefusal, allVaultsForbidden, namedSearchForbidden } from '../src/helpers/search-scope.mjs';
import { applyLockGuard } from '../src/index.mjs';
import { lockVault } from '../src/tools/lock.mjs';
import { loadRegistry } from '../src/registry.mjs';

const WS = path.resolve(os.tmpdir(), 'family-access-ws');
const KEY = canonicalWorkspaceKey(WS);

function registry(over = {}) {
  return {
    vaultReach: 'declared',
    openVaults: [],
    workspaceBinding: null,
    workspaceKey: KEY,
    familyAccess: readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } }),
    ...over,
  };
}
const access = (allow, active = []) => readFamilyAccess({
  familyAccess: { vault: 'fam', allowWorkspaceActivation: allow, activeWorkspaces: active },
});

describe('readFamilyAccess', () => {
  test('absent or malformed blocks read as no family vault, never as access', () => {
    for (const cfg of [null, {}, { familyAccess: 'fam' }, { familyAccess: [] }, { familyAccess: { vault: 3 } }]) {
      const a = readFamilyAccess(cfg);
      assert.equal(a.vault, null);
      assert.equal(a.allowWorkspaceActivation, false);
      assert.deepEqual([...a.activeWorkspaces], []);
    }
  });
  test('only exactly true turns the option on', () => {
    for (const v of ['true', 1, 'yes', {}]) {
      assert.equal(readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: v } }).allowWorkspaceActivation, false);
    }
  });
  test('a malformed activation list keeps the vault name and drops the rest', () => {
    const a = readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: 'x' } });
    assert.equal(a.vault, 'fam');
    assert.equal(familyActiveFor(a, 'x'), false);
  });
});

describe('isVaultReachable — the family rule comes first', () => {
  test('not reachable by default, whatever else names it', () => {
    const routes = [
      { vaultReach: null },
      { openVaults: ['fam'] },
      { workspaceBinding: { vault: 'fam', also: [] } },
      { workspaceBinding: { vault: 'p', also: ['fam'] } },
    ];
    for (const over of routes) {
      assert.equal(isVaultReachable('fam', registry(over)), false, JSON.stringify(over));
    }
  });
  test('activated here, but the option is off: not reachable', () => {
    assert.equal(isVaultReachable('fam', registry({ familyAccess: access(false, [KEY]) })), false);
  });
  test('option on, but this workspace did not activate it: not reachable', () => {
    assert.equal(isVaultReachable('fam', registry({ familyAccess: access(true, ['/elsewhere']) })), false);
  });
  test('option on AND activated here: reachable, even with no binding', () => {
    assert.equal(isVaultReachable('fam', registry({ familyAccess: access(true, [KEY]) })), true);
  });
  test('a paused secondary stays paused', () => {
    const r = registry({
      familyAccess: access(true, [KEY]),
      workspaceBinding: { vault: 'p', also: ['fam'], alsoPaused: ['fam'] },
    });
    assert.equal(isVaultReachable('fam', r), false);
  });
  test('other vaults are untouched', () => {
    assert.equal(isVaultReachable('other', registry({ openVaults: ['other'] })), true);
    assert.equal(isVaultReachable('other', registry({ vaultReach: null })), true);
    assert.equal(isVaultReachable('other', registry()), false);
  });
  test('a worktree or a sub-folder does not inherit the activation', () => {
    const a = access(true, [KEY]);
    assert.equal(familyActiveHere({ familyAccess: a, workspaceKey: canonicalWorkspaceKey(path.join(WS, 'sub')) }), false);
    assert.equal(familyActiveHere({ familyAccess: a, workspaceKey: KEY }), true);
  });
});

describe('the transforms', () => {
  const base = () => ({
    openVaults: ['fam', 'x'],
    familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] },
  });
  test('activation is refused while the option is off', () => {
    assert.throws(() => withWorkspaceActivation(base(), WS, true), /turned off/);
  });
  test('off suspends the activations, on restores them', () => {
    let cfg = withActivationAllowed(base(), true);
    cfg = withWorkspaceActivation(cfg, WS, true);
    assert.deepEqual(cfg.familyAccess.activeWorkspaces, [KEY]);
    cfg = withActivationAllowed(cfg, false);
    assert.deepEqual(cfg.familyAccess.activeWorkspaces, [KEY]);
    assert.equal(familyActiveFor(readFamilyAccess(cfg), KEY), false);
    cfg = withActivationAllowed(cfg, true);
    assert.equal(familyActiveFor(readFamilyAccess(cfg), KEY), true);
  });
  test('the family vault cannot be added to openVaults', () => {
    assert.throws(() => withOpenVault(base(), 'fam', true), /cannot be an open vault/);
    assert.deepEqual(withOpenVault(base(), 'y', true).openVaults, ['fam', 'x', 'y']);
    assert.deepEqual(withOpenVault(base(), 'x', false).openVaults, ['fam']);
  });
  test('declaring the family vault takes it out of openVaults', () => {
    const cfg = withFamilyVault({ openVaults: ['fam', 'x'] }, 'fam');
    assert.deepEqual(cfg.openVaults, ['x']);
    assert.equal(cfg.familyAccess.vault, 'fam');
    assert.equal(cfg.familyAccess.allowWorkspaceActivation, false);
  });
  test('changing the family vault clears the activations given to the old one', () => {
    const cfg = withFamilyVault({ familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY] } }, 'other');
    assert.deepEqual(cfg.familyAccess.activeWorkspaces, []);
  });
  test('a change that changes nothing returns the same object', () => {
    const cfg = base();
    assert.equal(withActivationAllowed(cfg, false), cfg);
    assert.equal(withOpenVault(cfg, 'x', true), cfg);
  });
});

describe('write protection', () => {
  test('the family vault requires the precondition even outside openVaults', () => {
    const r = registry();
    const got = sharingRequirement('fam', r, { familyAccess: { vault: 'fam' } });
    assert.equal(got.required, true);
    assert.equal(got.reason, SHARING_REASONS.FAMILY_VAULT);
    // From the file alone, when this session's registry does not know it yet.
    const fresh = sharingRequirement('fam', { openVaults: [] }, { familyAccess: { vault: 'fam' }, workspaceBindings: {} });
    assert.equal(fresh.reason, SHARING_REASONS.FAMILY_VAULT);
  });
  test('a second name of the family vault in the FILE requires it too, before this session knows', () => {
    const r = {
      openVaults: [],
      vaults: [
        { name: 'fam', baseUrl: 'https://127.0.0.1:27990' },
        { name: 'alias-by-url', baseUrl: 'https://127.0.0.1:27990' },
      ],
    };
    const got = sharingRequirement('alias-by-url', r, { familyAccess: { vault: 'fam' }, workspaceBindings: {} });
    assert.equal(got.reason, SHARING_REASONS.FAMILY_VAULT);
  });
});

describe('list_vaults', () => {
  test('does not name the family vault where it is not active', async () => {
    const r = {
      ...registry({ openVaults: ['fam'] }),
      vaults: [{ name: 'fam', type: 'local', path: path.join(WS, 'fam') }],
      skipped: [],
      defaultVault: null,
    };
    const out = await listVaults(r, null, { detail: 'summary' });
    const text = JSON.stringify(out);
    assert.equal(text.includes('"fam"'), false, text.slice(0, 400));
  });
});

describe('hooks', () => {
  test('a cwd that IS the family vault folder gives no vault context', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-vault-'));
    fs.mkdirSync(path.join(dir, 'wiki-meta'));
    fs.writeFileSync(path.join(dir, 'wiki-meta', 'catalog.md'), '# catalog\n');
    const cfg = {
      portRegistry: { [dir]: 27999 },
      vaultNames: { [dir]: 'fam' },
      familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] },
    };
    assert.equal(familyVaultBlocked(cfg, dir, { dirPath: dir }), true);
    assert.equal(detectVaultContext(dir, cfg), null);
    // Activated for that folder: the hooks see it again.
    const on = { ...cfg, familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [canonicalWorkspaceKey(dir)] } };
    assert.equal(detectVaultContext(dir, on)?.mode, 'cwd-is-vault');
  });
  test('a binding to the family vault gives no vault context', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-bound-'));
    fs.mkdirSync(path.join(dir, 'wiki-meta'));
    fs.writeFileSync(path.join(dir, 'wiki-meta', 'catalog.md'), '# catalog\n');
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-ws-'));
    const cfg = {
      portRegistry: { [dir]: 27998 },
      vaultNames: { [dir]: 'fam' },
      workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'fam' } },
      familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [] },
    };
    assert.equal(detectVaultContext(ws, cfg), null);
  });
});

describe('the family vault under another name', () => {
  const famDir = path.join(WS, 'fam-folder');
  test('a second registry name for the same folder or address is the family vault too', () => {
    const r = registry({
      vaultReach: null,
      vaults: [
        { name: 'fam', path: famDir, baseUrl: 'https://127.0.0.1:27990' },
        { name: 'alias-by-path', path: famDir.toUpperCase(), baseUrl: 'https://127.0.0.1:27991' },
        { name: 'alias-by-url', baseUrl: 'https://127.0.0.1:27990/' },
        { name: 'other', path: path.join(WS, 'other'), baseUrl: 'https://127.0.0.1:27992' },
      ],
    });
    // Windows compares folders case-insensitively; POSIX does not.
    assert.equal(isFamilyVault('alias-by-path', r), process.platform === 'win32');
    assert.equal(isFamilyVault('alias-by-url', r), true);
    assert.equal(isVaultReachable('alias-by-url', r), false);
    assert.equal(isFamilyVault('other', r), false);
    assert.equal(isVaultReachable('other', r), true);
  });
  test('a hook led to the family folder by another name gives no vault context', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-alias-'));
    fs.mkdirSync(path.join(dir, 'wiki-meta'));
    fs.writeFileSync(path.join(dir, 'wiki-meta', 'catalog.md'), '# catalog\n');
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-alias-ws-'));
    const cfg = {
      portRegistry: { [dir]: 27996 },
      vaultNames: { [dir]: 'alias' },
      remoteVaults: [{ name: 'fam', baseUrl: 'https://10.0.0.9:27124', apiKey: 'x', localPath: dir }],
      workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'alias' } },
      familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [] },
    };
    assert.equal(detectVaultContext(ws, cfg), null);
    // Positive control: the same binding with no family vault resolves.
    assert.equal(detectVaultContext(ws, { ...cfg, familyAccess: undefined })?.mode, 'workspace-bound');
  });
  test('a config that exists but cannot be read gives no vault context, even for a cwd that is a vault; an absent one does', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-unread-'));
    fs.mkdirSync(path.join(dir, 'wiki-meta'));
    fs.writeFileSync(path.join(dir, 'wiki-meta', 'catalog.md'), '# catalog\n');
    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-unread-cfg-'));
    const cfgPath = path.join(cfgDir, 'config.json');
    const saved = process.env.OBSIDIAN_ROUTER_CONFIG;
    process.env.OBSIDIAN_ROUTER_CONFIG = cfgPath;
    try {
      assert.equal(detectVaultContext(dir, null)?.mode, 'cwd-is-vault', 'absent config: an ordinary vault');
      fs.writeFileSync(cfgPath, '{ not json');
      assert.equal(detectVaultContext(dir, null), null, 'unreadable config: no answer');
    } finally {
      if (saved === undefined) delete process.env.OBSIDIAN_ROUTER_CONFIG;
      else process.env.OBSIDIAN_ROUTER_CONFIG = saved;
    }
  });
  test('a malformed block grants nothing at runtime, even with this workspace listed', () => {
    const bad = readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY], extra: 1, activeWorkspacesTypo: 0 } });
    assert.equal(bad.invalid, false, 'extra keys alone are not malformed');
    const broken = readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY, 7] } });
    assert.equal(broken.invalid, true);
    assert.equal(broken.vault, 'fam', 'still classified');
    assert.equal(isVaultReachable('fam', registry({ familyAccess: broken })), false);
    assert.equal(isVaultReachable('fam', registry({ familyAccess: readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY] } }) })), true);
  });
  test('the hooks classify a second name by REST address too, and close it even where active', () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-url-'));
    const cfg = {
      portRegistry: {},
      remoteVaults: [
        { name: 'fam', baseUrl: 'https://10.8.0.9:27124/', apiKey: 'x' },
        { name: 'alias', baseUrl: 'https://10.8.0.9:27124', apiKey: 'y' },
        { name: 'other', baseUrl: 'https://10.8.0.9:27125', apiKey: 'z' },
      ],
      familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [canonicalWorkspaceKey(ws)] },
    };
    assert.equal(isFamilyInConfig(cfg, 'alias'), true);
    assert.equal(isFamilyInConfig(cfg, 'other'), false);
    assert.equal(familyNameBlocked(cfg, ws, 'alias'), true);
    assert.equal(familyNameBlocked(cfg, ws, 'fam'), false);
    assert.equal(familyVaultBlocked(cfg, ws, { vaultName: 'alias' }), true);
    // And a second name never enters openVaults; designating the family vault takes one out.
    assert.throws(() => withOpenVault(cfg, 'alias', true), /cannot be an open vault/);
    const designated = withFamilyVault({ ...cfg, openVaults: ['alias', 'other'] }, 'fam');
    assert.deepEqual(designated.openVaults, ['other']);
  });
  test('activation opens the exact family name only, never a second name of it', () => {
    const r = registry({
      familyAccess: access(true, [KEY]),
      vaults: [
        { name: 'fam', path: famDir, baseUrl: 'https://127.0.0.1:27990' },
        { name: 'alias-by-url', baseUrl: 'https://127.0.0.1:27990' },
      ],
    });
    assert.equal(isVaultReachable('fam', r), true);
    assert.equal(isVaultReachable('alias-by-url', r), false);
  });
  test('a hook led to the family folder by another name gives no vault context, even where the family vault is active', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-alias-on-'));
    fs.mkdirSync(path.join(dir, 'wiki-meta'));
    fs.writeFileSync(path.join(dir, 'wiki-meta', 'catalog.md'), '# catalog\n');
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-alias-on-ws-'));
    const cfg = {
      portRegistry: { [dir]: 27994 },
      vaultNames: { [dir]: 'alias' },
      remoteVaults: [{ name: 'fam', baseUrl: 'https://10.0.0.9:27124', apiKey: 'x', localPath: dir }],
      workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'alias' } },
      familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [canonicalWorkspaceKey(ws)] },
    };
    assert.equal(familyNameBlocked(cfg, ws, 'alias'), true);
    assert.equal(familyNameBlocked(cfg, ws, 'fam'), false);
    assert.equal(detectVaultContext(ws, cfg), null);
  });
  test('the hooks read the config once: a non-object root is no config, and is the read reported unreadable', () => {
    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-obs-'));
    const cfgPath = path.join(cfgDir, 'config.json');
    const saved = process.env.OBSIDIAN_ROUTER_CONFIG;
    process.env.OBSIDIAN_ROUTER_CONFIG = cfgPath;
    try {
      fs.writeFileSync(cfgPath, '[1, 2]');
      assert.equal(readRouterConfig(), null);
      // The file changes after the read: the answer is about the read.
      fs.writeFileSync(cfgPath, '{}');
      assert.equal(routerConfigUnreadable(), true);
      assert.deepEqual(readRouterConfig(), {});
      assert.equal(routerConfigUnreadable(), false);
    } finally {
      if (saved === undefined) delete process.env.OBSIDIAN_ROUTER_CONFIG;
      else process.env.OBSIDIAN_ROUTER_CONFIG = saved;
    }
  });
  test('a malformed familyAccess block is reported, a well-formed one is not', () => {
    assert.equal(familyAccessMalformed({}), false);
    assert.equal(familyAccessMalformed({ familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } }), false);
    for (const bad of ['x', [], { vault: 3, allowWorkspaceActivation: false, activeWorkspaces: [] },
      { vault: 'fam', allowWorkspaceActivation: 'true', activeWorkspaces: [] },
      { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: 'k' }]) {
      assert.equal(familyAccessMalformed({ familyAccess: bad }), true, JSON.stringify(bad));
    }
  });
});

describe('list_vaults — the rest of the answer', () => {
  test('a family secondary not active here leaves the live binding and the activity', async () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-lv-'));
    const configPath = path.join(configDir, 'config.json');
    fs.writeFileSync(configPath, '{}');
    const mark = (name) => vaultSource({ type: 'local', path: path.join(WS, name) });
    fs.writeFileSync(path.join(configDir, 'vault-activity.json'), JSON.stringify({ version: 1, vaults: {
      fam: { lastWriteAt: '2026-12-20T10:00:00Z', recent: [{ path: 'secret-note.md', at: '2026-12-20T10:00:00Z', source: mark('fam') }] },
      p: { lastWriteAt: '2026-12-20T10:00:00Z', recent: [{ path: 'ok.md', at: '2026-12-20T10:00:00Z', source: mark('p') }] },
    } }));
    const r = {
      ...registry({ workspaceBinding: { vault: 'p', also: ['fam'], alsoWritable: ['fam'] } }),
      configPath,
      vaults: [{ name: 'p', type: 'local', path: path.join(WS, 'p') }, { name: 'fam', type: 'local', path: path.join(WS, 'fam') }],
      skipped: [],
      defaultVault: null,
    };
    const out = await listVaults(r, null, { detail: 'full' });
    assert.deepEqual(out.workspaceBinding.also, []);
    assert.deepEqual(out.workspaceBinding.alsoWritable, []);
    assert.equal(JSON.stringify(out.vaultActivity ?? {}).includes('secret-note'), false);
    // Positive control: the sidecar was read, the bound primary's activity is there.
    assert.ok(JSON.stringify(out.vaultActivity ?? {}).includes('ok.md'), JSON.stringify(out.vaultActivity));
    // Activated here: both come back.
    const on = await listVaults({ ...r, familyAccess: access(true, [KEY]) }, null, { detail: 'full' });
    assert.deepEqual(on.workspaceBinding.also, ['fam']);
    assert.ok(JSON.stringify(on.vaultActivity).includes('secret-note'));
  });
  test('binding advice naming an inactive family vault is dropped: proposal, refusal, import report', async () => {
    const r = {
      ...registry({ workspaceBinding: null }),
      vaults: [{ name: 'p', type: 'local', path: path.join(WS, 'p') }, { name: 'fam', type: 'local', path: path.join(WS, 'fam') }],
      skipped: [],
      defaultVault: null,
      bindingHint: { status: 'unconfirmed', hint: 'fam', origin: 'workspace-dotenv', byLock: false },
      workspaceRefusals: new Map([['fam', '2026-12-20'], ['p', '2026-12-20']]),
      bindingImported: { vault: 'fam', at: '2026-12-20T10:00:00Z' },
    };
    const out = await listVaults(r, null, { detail: 'full' });
    assert.equal(out.bindingHint, null);
    assert.deepEqual(out.workspaceRefusals, ['p']);
    assert.equal(out.bindingImported, null);
    // Positive control: active here, the same advice is given.
    const on = await listVaults({ ...r, familyAccess: access(true, [KEY]) }, null, { detail: 'full' });
    assert.equal(on.bindingHint?.hint, 'fam');
    assert.deepEqual(on.workspaceRefusals, ['fam', 'p']);
    assert.equal(on.bindingImported?.vault, 'fam');
  });
});

describe('scripts/family-access.mjs — backup, errors, stale clicks', () => {
  const fresh = (body) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-cfg2-'));
    const configPath = path.join(home, 'config.json');
    const vaultDir = path.join(home, 'fam');
    const text = `${JSON.stringify({ portRegistry: { [vaultDir]: 27995 }, vaultNames: { [vaultDir]: 'fam' }, apiKeys: { k: 'SECRET-VALUE' }, ...body }, null, 4)}\n`;
    fs.writeFileSync(configPath, text, { mode: 0o600 });
    return { home, configPath, text };
  };
  const backups = (home) => fs.readdirSync(home).filter((f) => f.includes('.bak-family-'));
  test('the family vault under another of its names is refused, and its activations stay', (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-alias-'));
    const dir = (name) => { const d = path.join(home, name); fs.mkdirSync(d); return d; };
    const [fam, other] = [dir('fam'), dir('other')];
    const link = path.join(home, 'link');
    try { fs.symlinkSync(fam, link, 'junction'); } catch (err) { t.skip(`cannot create a junction here (${err.code})`); return; }
    // The address its own file gives, which the config does not hold.
    const plugin = path.join(fam, '.obsidian', 'plugins', 'obsidian-local-rest-api');
    fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port: 27881, insecurePort: 27882, enableInsecureServer: true, apiKey: 'k' }));
    const configPath = path.join(home, 'config.json');
    const text = `${JSON.stringify({
      portRegistry: { [fam]: 27995, [link]: 27996, [other]: 27997 }, vaultNames: { [fam]: 'fam', [link]: 'linked', [other]: 'other' },
      remoteVaults: [{ name: 'by-address', baseUrl: 'https://127.0.0.1:27881', apiKey: 'k' }],
      familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY], sessionJournal: true },
    }, null, 2)}\n`;
    fs.writeFileSync(configPath, text);
    // In a process of its own, as it runs: this one has loaded the server, which reads no vault's folder.
    const choose = (name) => JSON.parse(spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/family-access.mjs', import.meta.url)), 'family', '--vault', name], {
      encoding: 'utf8', env: { ...process.env, OBSIDIAN_ROUTER_CONFIG: configPath, HOME: home, USERPROFILE: home, OBSIDIAN_ROUTER_SERVER_PROCESS: '' },
    }).stdout);
    for (const name of ['linked', 'by-address']) {
      assert.match(choose(name).error, /another name of the family vault/, name);
      assert.equal(fs.readFileSync(configPath, 'utf8'), text, name);
    }
    // Positive control: another vault is chosen, and that clears them.
    assert.equal(choose('other').error, undefined);
    const now = JSON.parse(fs.readFileSync(configPath, 'utf8')).familyAccess;
    assert.deepEqual([now.vault, now.activeWorkspaces ?? []], ['other', []]);
    // The link only, never what it points to.
    try { fs.unlinkSync(link); } catch { fs.rmdirSync(link); }
  });
  test('the backup holds the exact prior bytes, is private, and is made only when something changes', () => {
    const { home, configPath, text } = fresh({});
    const out = runScript(['family', '--vault', 'fam'], configPath);
    assert.equal(fs.readFileSync(out.backup, 'utf8'), text);
    if (process.platform !== 'win32') assert.equal(fs.statSync(out.backup).mode & 0o777, 0o600);
    // The same declaration again changes nothing: no second copy.
    const again = runScript(['family', '--vault', 'fam'], configPath);
    assert.equal(again.backup, undefined);
    assert.equal(backups(home).length, 1);
    // A refusal leaves no copy either.
    assert.throws(() => runScript(['family', '--vault', 'nope'], configPath), /no vault named/);
    assert.equal(backups(home).length, 1);
  });
  test('a config that is not JSON, or not an object, is refused without quoting it', () => {
    for (const body of ['{ "apiKeys": { "k": "SECRET-VALUE" ', '["SECRET-VALUE"]']) {
      const { configPath, home } = fresh({});
      fs.writeFileSync(configPath, body);
      for (const args of [['status', '--workspace', WS], ['allow', '--on'], ['family', '--vault', 'fam']]) {
        assert.throws(() => runScript(args, configPath), (err) => {
          assert.equal(String(err.message).includes('SECRET'), false, err.message);
          return /not valid JSON|not a JSON object/.test(err.message);
        });
      }
      assert.equal(fs.readFileSync(configPath, 'utf8'), body, 'nothing written');
      assert.equal(backups(home).length, 0);
    }
  });
  test('a click drawn for another family vault is refused', () => {
    const { configPath } = fresh({ familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [] } });
    assert.throws(() => runScript(['activate', '--workspace', WS, '--on', '--expect-vault', 'old'], configPath), /changed since this was shown/);
    assert.throws(() => runScript(['allow', '--off', '--expect-none'], configPath), /changed since this was shown/);
    assert.equal(runScript(['activate', '--workspace', WS, '--on', '--expect-vault', 'fam'], configPath).activeHere, true);
  });
  test('a malformed block is rewritten only by declaring the family vault again', () => {
    const { configPath } = fresh({ familyAccess: { vault: 'fam', allowWorkspaceActivation: 'yes' } });
    const before = fs.readFileSync(configPath, 'utf8');
    assert.throws(() => runScript(['allow', '--on'], configPath), /malformed/);
    assert.throws(() => runScript(['activate', '--workspace', WS, '--off'], configPath), /malformed/);
    assert.equal(fs.readFileSync(configPath, 'utf8'), before);
    const repaired = runScript(['family', '--vault', 'fam'], configPath);
    assert.equal(repaired.invalid, false);
  });
  test('declaring the family vault is refused when the one shown has changed', () => {
    const { configPath } = fresh({ familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } });
    assert.throws(() => runScript(['family', '--none', '--expect-none'], configPath), /changed since this was shown/);
    assert.equal(runScript(['family', '--none', '--expect-vault', 'fam'], configPath).familyVault, null);
  });
  test('the backup keeps raw bytes (BOM-less CRLF, non-ASCII) and a non-UTF-8 config is refused', () => {
    const { home, configPath } = fresh({});
    const vaultDir = path.join(home, 'fam');
    const raw = Buffer.from(`{\r\n  "portRegistry": { ${JSON.stringify(vaultDir)}: 27993 },\r\n  "vaultNames": { ${JSON.stringify(vaultDir)}: "fam" },\r\n  "note": "\u00e9t\u00e9"\r\n}\r\n`, 'utf8');
    fs.writeFileSync(configPath, raw);
    const out = runScript(['family', '--vault', 'fam'], configPath);
    assert.ok(fs.readFileSync(out.backup).equals(raw));
    fs.writeFileSync(configPath, Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]));
    assert.throws(() => runScript(['family', '--vault', 'fam'], configPath), /not valid UTF-8/);
  });
  test('status marks what each name stands for, and tells no address by it', () => {
    const at = (baseUrl) => runScript(['status', '--workspace', WS], fresh({ remoteVaults: [{ name: 'loin', baseUrl, apiKey: 'inventee' }] }).configPath).marks;
    const [one, same, other] = ['https://10.0.0.5:27124', 'https://10.0.0.5:27124', 'https://10.0.0.5:27125'].map(at);
    assert.equal(one.loin, same.loin);
    assert.notEqual(one.loin, other.loin);
    assert.doesNotMatch(JSON.stringify(one), /10\.0\.0\.5/);
  });
  test('status reports a malformed block', () => {
    const { configPath } = fresh({ familyAccess: { vault: 'fam', allowWorkspaceActivation: 'yes' } });
    const s = runScript(['status', '--workspace', WS], configPath);
    assert.equal(s.invalid, true);
    assert.equal(s.allowWorkspaceActivation, false);
  });
});

describe('the session journal in the family vault', () => {
  const vaultDir = path.resolve(os.tmpdir(), 'fam-journal-vault');
  const otherDir = path.resolve(os.tmpdir(), 'fam-journal-other');
  const cfg = (over = {}) => ({
    portRegistry: { [vaultDir]: 27990, [otherDir]: 27989 },
    vaultNames: { [vaultDir]: 'fam', [otherDir]: 'other' },
    familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY], ...over },
  });
  test('off even where the vault is active, unless exactly true; other vaults are untouched', () => {
    for (const target of [{ vaultName: 'fam' }, { dirPath: vaultDir }, { vaultName: 'fam', dirPath: vaultDir }, { vaultName: 'alias', dirPath: vaultDir }]) {
      assert.equal(familyJournalOff(cfg(), target), true, JSON.stringify(target));
      assert.equal(familyJournalOff(cfg({ sessionJournal: false }), target), true);
      assert.equal(familyJournalOff(cfg({ sessionJournal: 'true' }), target), true);
      assert.equal(familyJournalOff(cfg({ sessionJournal: true }), target), false);
      // A block malformed elsewhere: its setting is not trusted.
      assert.equal(familyJournalOff(cfg({ sessionJournal: true, activeWorkspaces: 'x' }), target), true);
    }
    assert.equal(familyJournalOff(cfg(), { vaultName: 'other', dirPath: otherDir }), false);
    assert.equal(familyJournalOff({}, { vaultName: 'fam' }), false);
  });
  test('the setting opens nothing: the access rule is unchanged by it', () => {
    const c = cfg({ activeWorkspaces: [], sessionJournal: true });
    assert.equal(familyVaultBlocked(c, WS, { vaultName: 'fam' }), true);
  });
  test('a wrong value is off, and closes nothing else', () => {
    for (const v of ['true', 1, null, {}]) {
      const c = cfg({ sessionJournal: v });
      assert.equal(familyAccessMalformed(c), false, String(v));
      assert.equal(familyVaultBlocked(c, WS, { vaultName: 'fam' }), false, 'the vault stays active here');
      assert.equal(familyJournalOff(c, { vaultName: 'fam' }), true);
    }
  });
  test('the local folder of a remote entry sharing only the family REST address is the family vault', () => {
    const remote = (over) => ({
      remoteVaults: [
        { name: 'fam', baseUrl: 'https://10.0.0.9:27124', apiKey: 'x' },
        { name: 'second', baseUrl: 'https://10.0.0.9:27124/', apiKey: 'x', localPath: vaultDir, ...over },
        { name: 'elsewhere', baseUrl: 'https://10.0.0.8:27124', apiKey: 'x', localPath: otherDir },
      ],
      familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY] },
    });
    for (const c of [remote({}), remote({ enabled: false })]) {
      assert.equal(familyJournalOff(c, { dirPath: vaultDir }), true);
      assert.equal(familyVaultBlocked(c, WS, { dirPath: vaultDir }), true, 'closed as any second name');
      // A journal opened under a former name of that folder.
      assert.equal(familyJournalOff(c, { vaultName: 'former', dirPath: vaultDir }), true);
      assert.equal(familyVaultBlocked(c, WS, { vaultName: 'former', dirPath: vaultDir }), true);
      assert.equal(familyVaultBlocked(c, WS, { vaultName: 'elsewhere', dirPath: otherDir }), false);
      assert.equal(familyJournalOff(c, { dirPath: otherDir }), false);
    }
  });
  test('kept by the other settings; reset by another family vault and by a repair', () => {
    const on = withFamilyJournal(cfg(), true);
    assert.equal(on.familyAccess.sessionJournal, true);
    assert.equal(withFamilyJournal(on, true), on, 'no change, no write');
    const suspended = withActivationAllowed(on, false);
    assert.equal(suspended.familyAccess.sessionJournal, true);
    assert.equal(withWorkspaceActivation(on, WS, false).familyAccess.sessionJournal, true);
    assert.equal(withFamilyVault(on, 'fam').familyAccess.sessionJournal, true);
    assert.equal('sessionJournal' in withFamilyJournal(on, false).familyAccess, false);
    assert.equal('sessionJournal' in withFamilyVault(on, 'other').familyAccess, false);
    assert.equal('sessionJournal' in withFamilyVault(on, null).familyAccess, false);
    const repaired = withFamilyVault(cfg({ sessionJournal: true, allowWorkspaceActivation: 'yes' }), 'fam');
    assert.equal('sessionJournal' in repaired.familyAccess, false);
    assert.throws(() => withFamilyJournal({}, true), /no family vault/);
    assert.throws(() => withFamilyJournal(cfg(), 'yes'), /true or false/);
  });
  test('the script turns it on and off, says it in status, and refuses a stale click or a malformed block', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-journal-'));
    const configPath = path.join(home, 'config.json');
    const write = (c) => fs.writeFileSync(configPath, JSON.stringify(c));
    write(cfg());
    assert.equal(runScript(['status', '--workspace', WS], configPath).sessionJournal, false);
    assert.equal(runScript(['journal', '--on', '--expect-vault', 'fam'], configPath).sessionJournal, true);
    assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).familyAccess.sessionJournal, true);
    assert.throws(() => runScript(['journal', '--off', '--expect-vault', 'old'], configPath), /changed since this was shown/);
    assert.throws(() => runScript(['journal'], configPath), /exactly one of --on, --off/);
    assert.equal(runScript(['journal', '--off'], configPath).sessionJournal, false);
    write(cfg({ sessionJournal: true, activeWorkspaces: 'x' }));
    assert.equal(runScript(['status', '--workspace', WS], configPath).sessionJournal, false);
    assert.throws(() => runScript(['journal', '--on'], configPath), /malformed/);
    write({ portRegistry: {} });
    assert.throws(() => runScript(['journal', '--on'], configPath), /no family vault/);
  });
});

describe('scripts/family-access.mjs', () => {
  test('declare, allow, activate, and the refusals, on a temporary config', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-cfg-'));
    const configPath = path.join(home, 'config.json');
    const vaultDir = path.join(home, 'fam');
    fs.writeFileSync(configPath, JSON.stringify({
      portRegistry: { [vaultDir]: 27997 },
      vaultNames: { [vaultDir]: 'fam' },
      openVaults: ['fam'],
    }));
    const declared = runScript(['family', '--vault', 'fam', '--workspace', WS], configPath);
    assert.equal(declared.familyVault, 'fam');
    assert.deepEqual(declared.openVaults, []);
    assert.ok(fs.existsSync(declared.backup));
    assert.throws(() => runScript(['activate', '--workspace', WS, '--on'], configPath), /turned off/);
    assert.throws(() => runScript(['open', '--vault', 'fam', '--on'], configPath), /cannot be an open vault/);
    assert.throws(() => runScript(['open', '--vaults', '{"on":["autre"],"on":["fam"]}'], configPath), /each name once/);
    // Shown before another window changed them: the list is not written over.
    const stale = runScript(['status', '--workspace', WS], configPath).seal;
    runScript(['allow', '--on'], configPath);
    const unchanged = fs.readFileSync(configPath, 'utf8');
    assert.throws(() => runScript(['open', '--workspace', WS, '--expect-seal', stale, '--vaults', '{"off":["notes"]}'], configPath), /changed since this was shown/);
    assert.equal(fs.readFileSync(configPath, 'utf8'), unchanged);
    runScript(['allow', '--off'], configPath);
    assert.throws(() => runScript(['allow', '--on', '--vaults', '{"off":["notes"]}'], configPath), /--vaults goes with open/);
    for (const more of [['--vault', 'fam', '--off'], ['--off'], ['--on'], ['--none'], ['--vault', 'fam']]) assert.throws(() => runScript(['open', ...more, '--vaults', '{"on":["autre"]}'], configPath), /--vaults goes without/);
    assert.throws(() => runScript(['family', '--vault', 'nope'], configPath), /no vault named/);
    runScript(['allow', '--on'], configPath);
    const on = runScript(['activate', '--workspace', WS, '--on'], configPath);
    assert.equal(on.activeHere, true);
    const off = runScript(['allow', '--off', '--workspace', WS], configPath);
    assert.equal(off.activeHere, false);
    assert.equal(off.savedHere, true);
    // The option with it, by one write; never where that gives it back to another workspace.
    assert.throws(() => runScript(['activate', '--workspace', WS, '--off', '--with-option'], configPath), /goes with --on/);
    const both = runScript(['activate', '--workspace', WS, '--on', '--with-option', '--expect-vault', 'fam'], configPath);
    assert.deepEqual([both.allowWorkspaceActivation, both.activeHere], [true, true]);
    runScript(['activate', '--workspace', path.join(home, 'autre'), '--on'], configPath);
    runScript(['allow', '--off'], configPath);
    const before = fs.readFileSync(configPath, 'utf8');
    assert.throws(() => runScript(['activate', '--workspace', WS, '--on', '--with-option'], configPath), /give it back to them/);
    assert.equal(fs.readFileSync(configPath, 'utf8'), before);
  });
});

describe('Codex round — identity on production shapes, and what names leak', () => {
  const famDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-real-'));
  const declared = (over) => ({ vaultReach: 'declared', workspaceBinding: null, workspaceKey: KEY, ...over });
  test('a remote family vault with a local path closes a local entry on that folder (diskPath)', () => {
    const r = declared({
      openVaults: ['alias'],
      familyAccess: readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } }),
      vaults: [
        { name: 'fam', type: 'remote', baseUrl: 'https://10.8.0.9:27124', diskPath: famDir },
        { name: 'alias', type: 'local', path: famDir, baseUrl: 'https://127.0.0.1:27999' },
      ],
    });
    assert.equal(isVaultReachable('alias', r), false);
  });
  test('a family entry left out of the registry still closes its other names (keys from the config)', () => {
    const config = {
      remoteVaults: [
        { name: 'fam', baseUrl: 'https://x.test/', apiKey: 'a', enabled: false },
        { name: 'alias', baseUrl: 'https://X.test:443', apiKey: 'b' },
        { name: 'other', baseUrl: 'https://x.test:8443', apiKey: 'c' },
      ],
      familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] },
    };
    const r = declared({
      openVaults: ['alias', 'other'],
      familyAccess: familyAccessForRegistry(config),
      vaults: [
        { name: 'alias', type: 'remote', baseUrl: 'https://X.test:443' },
        { name: 'other', type: 'remote', baseUrl: 'https://x.test:8443' },
      ],
    });
    assert.equal(isVaultReachable('alias', r), false, 'same address once the default port is dropped');
    assert.equal(isVaultReachable('other', r), true, 'positive control: another port is another vault');
  });
  test('a junction to the family folder is the family folder', (t) => {
    const link = path.join(os.tmpdir(), `fam-link-${process.pid}-${Date.now()}`);
    try {
      fs.symlinkSync(famDir, link, 'junction');
    } catch (err) {
      t.skip(`cannot create a junction here (${err.code})`);
      return;
    }
    try {
      const r = declared({
        openVaults: ['alias'],
        familyAccess: readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } }),
        vaults: [
          { name: 'fam', type: 'local', path: famDir, baseUrl: 'https://127.0.0.1:27991' },
          { name: 'alias', type: 'local', path: link, baseUrl: 'https://127.0.0.1:27992' },
        ],
      });
      assert.equal(isVaultReachable('alias', r), false);
    } finally {
      // The link only, never what it points to.
      try { fs.unlinkSync(link); } catch { fs.rmdirSync(link); }
    }
  });
  test('a hook walking folders drops a folder registered under a REST-only second name', () => {
    const aliasDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-restalias-'));
    const cfg = {
      portRegistry: { [aliasDir]: 27996 },
      vaultNames: { [aliasDir]: 'alias' },
      remoteVaults: [{ name: 'fam', baseUrl: 'https://127.0.0.1:27996', apiKey: 'x' }],
      familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] },
    };
    assert.deepEqual(withoutBlockedFamilyPaths(cfg, WS, [aliasDir]), []);
    const other = { ...cfg, remoteVaults: [{ name: 'fam', baseUrl: 'https://127.0.0.1:27997', apiKey: 'x' }] };
    assert.deepEqual(withoutBlockedFamilyPaths(other, WS, [aliasDir]), [aliasDir], 'positive control');
  });
  test('a bound search leaves an inactive family secondary out without naming it', () => {
    const r = declared({
      familyAccess: readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } }),
      workspaceBinding: { vault: 'p', also: ['fam'] },
      openVaults: [],
      vaults: [{ name: 'p', type: 'local', path: path.join(WS, 'p') }, { name: 'fam', type: 'local', path: path.join(WS, 'fam') }],
    });
    const plan = resolveSearchScope('@bound', r);
    assert.equal(JSON.stringify(plan).includes('"fam"'), false, JSON.stringify(plan));
    assert.deepEqual(plan.candidates.map((c) => c.name), ['p']);
    const on = resolveSearchScope('@bound', { ...r, familyAccess: access(true, [KEY]) });
    assert.ok(JSON.stringify(on).includes('"fam"'), 'positive control');
  });
  test('an unknown-vault error lists the known vaults without an inactive family vault', async () => {
    const r = declared({
      familyAccess: readFamilyAccess({ familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } }),
      openVaults: ['p'],
      vaults: [{ name: 'p', type: 'local', path: path.join(WS, 'p') }, { name: 'fam', type: 'local', path: path.join(WS, 'fam') }],
    });
    await assert.rejects(lockVault(r, { vault: 'nope' }), (err) => {
      assert.match(err.message, /Known vaults: p\./);
      assert.doesNotMatch(err.message, /fam/);
      return true;
    });
  });
  test('port diagnostics about an inactive family vault are dropped, others kept', async () => {
    const famPath = path.join(WS, 'fam');
    const pPath = path.join(WS, 'p');
    const r = {
      ...registry({ workspaceBinding: null }),
      vaults: [{ name: 'p', type: 'local', path: pPath }, { name: 'fam', type: 'local', path: famPath }],
      skipped: [],
      defaultVault: null,
      portCollisions: [
        { kind: 'duplicate-port', port: 1, claimants: [{ vaultPath: famPath }, { vaultPath: pPath }], message: `x ${famPath}` },
        { kind: 'duplicate-port', port: 2, claimants: [{ vaultPath: pPath }], message: 'y' },
      ],
      portDiagnostics: [{ name: 'fam', path: famPath, message: 'drift' }, { name: 'p', path: pPath, message: 'drift' }],
    };
    const out = await listVaults(r, null, { detail: 'full' });
    assert.equal(JSON.stringify(out).includes(famPath.replace(/\\/g, '\\\\')), false);
    assert.deepEqual(out.portCollisions.map((c) => c.port), [2]);
    assert.deepEqual(out.portDiagnostics.map((d) => d.name), ['p']);
  });
  test('a vault named like an option is a value, never an option', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-opt-'));
    const configPath = path.join(home, 'config.json');
    const dir = path.join(home, 'v');
    fs.writeFileSync(configPath, JSON.stringify({ portRegistry: { [dir]: 27998 }, vaultNames: { [dir]: '--workspace' } }));
    runScript(['family', '--vault', '--workspace', '--expect-none', '--workspace', WS], configPath);
    const out = runScript(['allow', '--on', '--expect-vault', '--workspace', '--workspace', WS], configPath);
    assert.equal(out.familyVault, '--workspace');
    assert.equal(out.allowWorkspaceActivation, true);
    assert.throws(() => runScript(['allow', '--on', '--bogus', '--workspace', WS], configPath), /unknown option/);
  });
});

describe('Codex round — the registry errors do not name an inactive family vault', () => {
  test('unknown vault, and no default with a family primary', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-reg-'));
    const cfgPath = path.join(home, 'config.json');
    const config = {
      portRegistry: {},
      remoteVaults: [
        { name: 'alpha', baseUrl: 'https://a.example.com', apiKey: 'k' },
        { name: 'famvault', baseUrl: 'https://f.example.com', apiKey: 'k' },
      ],
      vaultReach: 'declared',
      openVaults: ['alpha'],
      familyAccess: { vault: 'famvault', allowWorkspaceActivation: false, activeWorkspaces: [] },
    };
    fs.writeFileSync(cfgPath, JSON.stringify(config));
    const r = await loadRegistry({ configPath: cfgPath });
    assert.throws(() => r.resolveVault('nope'), (err) => {
      assert.match(err.message, /Known vaults: alpha\./);
      assert.doesNotMatch(err.message, /famvault/);
      return true;
    });
    // A primary that is the inactive family vault is not named either.
    const bound = { ...r, workspaceBinding: { vault: 'famvault' }, defaultVault: null };
    assert.throws(() => r.resolveVault.call(bound), (err) => {
      assert.doesNotMatch(err.message, /famvault/);
      assert.match(err.message, /primary vault is not available/);
      return true;
    });
    // Positive control: an ordinary missing primary IS named.
    const other = { ...r, workspaceBinding: { vault: 'gone' }, defaultVault: null };
    assert.throws(() => r.resolveVault.call(other), /primary vault "gone"/);
  });
});

describe('Codex round — a repair grants nothing', () => {
  test('a malformed block with a valid leftover activation comes back with none', () => {
    const cfg = { familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY, null] } };
    assert.equal(readFamilyAccess(cfg).invalid, true);
    const repaired = readFamilyAccess(withFamilyVault(cfg, 'fam'));
    assert.equal(repaired.invalid, false);
    assert.equal(repaired.allowWorkspaceActivation, false);
    assert.deepEqual([...repaired.activeWorkspaces], []);
    // Positive control: a well-formed block keeps its activations.
    const good = { familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [KEY] } };
    assert.deepEqual([...readFamilyAccess(withFamilyVault(good, 'fam')).activeWorkspaces], [KEY]);
  });
});

describe('Codex round 2 — identity taken before filtering, one URL rule', () => {
  const off = { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] };
  const reach = (over) => ({ vaultReach: 'declared', workspaceBinding: null, workspaceKey: KEY, ...over });
  test('a local family vault on port 443, filtered out, still closes an alias on https://127.0.0.1:443', () => {
    const famDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-443-'));
    const cfg = {
      portRegistry: { [famDir]: 443 },
      vaultNames: { [famDir]: 'fam' },
      remoteVaults: [{ name: 'alias', baseUrl: 'https://127.0.0.1:443', apiKey: 'x' }],
      familyAccess: off,
    };
    const loaded = [{ name: 'alias', type: 'remote', baseUrl: 'https://127.0.0.1:443' }];
    const r = reach({ openVaults: ['alias'], familyAccess: familyAccessForRegistry(cfg, familyIdentityCandidates(loaded)), vaults: loaded });
    assert.equal(isVaultReachable('alias', r), false);
  });
  test('a VAULT_* family entry dropped by the whitelist still closes its alias (keys captured before filtering)', () => {
    const before = [
      { name: 'fam', type: 'remote', baseUrl: 'https://f.test:27997' },
      { name: 'alias', type: 'remote', baseUrl: 'https://f.test:27997' },
    ];
    const cfg = { familyAccess: off };
    const loaded = before.filter((v) => v.name === 'alias');
    const r = reach({ openVaults: ['alias'], familyAccess: familyAccessForRegistry(cfg, familyIdentityCandidates(before)), vaults: loaded });
    assert.equal(isVaultReachable('alias', r), false);
    // Positive control: without the capture the alias is open.
    const blind = reach({ openVaults: ['alias'], familyAccess: familyAccessForRegistry(cfg, familyIdentityCandidates(loaded)), vaults: loaded });
    assert.equal(isVaultReachable('alias', blind), true);
  });
  test('a stale configured port does not close an unrelated vault when the family descriptor exists', () => {
    const famDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-drift-'));
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-other-'));
    const cfg = { portRegistry: { [famDir]: 27996, [otherDir]: 27996 }, vaultNames: { [famDir]: 'fam', [otherDir]: 'other' }, familyAccess: off };
    const loaded = [
      { name: 'fam', type: 'local', path: famDir, baseUrl: 'https://127.0.0.1:27997' },
      { name: 'other', type: 'local', path: otherDir, baseUrl: 'https://127.0.0.1:27996' },
    ];
    const r = reach({ openVaults: ['other'], familyAccess: familyAccessForRegistry(cfg, familyIdentityCandidates(loaded)), vaults: loaded });
    assert.equal(isFamilyVault('other', r), false);
    assert.equal(isVaultReachable('other', r), true);
    // and an alias on the EFFECTIVE port is closed
    const withAlias = [...loaded, { name: 'alias', type: 'remote', baseUrl: 'https://127.0.0.1:27997' }];
    const r2 = reach({ familyAccess: familyAccessForRegistry(cfg, familyIdentityCandidates(withAlias)), vaults: withAlias });
    assert.equal(isFamilyVault('alias', r2), true);
  });
  test('a folder given with a trailing separator is matched by identity', () => {
    const aliasDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-trail-'));
    const cfg = {
      portRegistry: { [aliasDir]: 27995 },
      vaultNames: { [aliasDir]: 'alias' },
      remoteVaults: [{ name: 'fam', baseUrl: 'https://127.0.0.1:27995', apiKey: 'x' }],
      familyAccess: off,
    };
    assert.deepEqual(withoutBlockedFamilyPaths(cfg, WS, [aliasDir + path.sep]), []);
  });
  test('a filtered alias is not named by a bound search, nor its folder by a collision', async () => {
    const aliasDir = path.join(WS, 'alias');
    const pDir = path.join(WS, 'p');
    const cfg = {
      portRegistry: { [aliasDir]: 27994 },
      vaultNames: { [aliasDir]: 'alias' },
      remoteVaults: [{ name: 'fam', baseUrl: 'https://127.0.0.1:27994', apiKey: 'x' }],
      familyAccess: off,
    };
    // Neither the family nor its alias was loaded in this session.
    const loaded = [{ name: 'p', type: 'local', path: pDir }];
    const access = familyAccessForRegistry(cfg, familyIdentityCandidates(loaded));
    assert.ok(access.aliases.includes('alias'));
    const r = reach({ openVaults: ['p'], workspaceBinding: { vault: 'p', also: ['alias'] }, familyAccess: access, vaults: loaded });
    const plan = resolveSearchScope('@bound', r);
    assert.equal(JSON.stringify(plan).includes('"alias"'), false, JSON.stringify(plan));
    const reg = {
      ...registry({ workspaceBinding: null }),
      familyAccess: access,
      vaults: loaded,
      skipped: [],
      defaultVault: null,
      portCollisions: [
        { kind: 'duplicate-port', port: 1, claimants: [{ vaultPath: aliasDir }, { vaultPath: pDir }], message: 'x' },
        { kind: 'duplicate-port', port: 2, claimants: [{ vaultPath: pDir }], message: 'y' },
      ],
    };
    const out = await listVaults(reg, null, { detail: 'full' });
    assert.deepEqual(out.portCollisions.map((c) => c.port), [2]);
  });
  test('the family script refuses a repeated flag and a stray argument, and an option-shaped name activates THIS workspace', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-opt2-'));
    const configPath = path.join(home, 'config.json');
    const dir = path.join(home, 'v');
    fs.writeFileSync(configPath, JSON.stringify({ portRegistry: { [dir]: 27993 }, vaultNames: { [dir]: '--workspace' } }));
    runScript(['family', '--vault', '--workspace', '--expect-none'], configPath);
    assert.throws(() => runScript(['allow', '--on', '--on'], configPath), /given twice/);
    assert.throws(() => runScript(['allow', '--on', 'unexpected'], configPath), /exactly one command/);
    runScript(['allow', '--on', '--expect-vault', '--workspace'], configPath);
    runScript(['activate', '--on', '--expect-vault', '--workspace', '--workspace', WS], configPath);
    const saved = JSON.parse(fs.readFileSync(configPath, 'utf8')).familyAccess;
    assert.deepEqual(saved.activeWorkspaces, [KEY]);
    // The command is the positional token wherever it stands.
    const off = runScript(['--off', 'activate', '--expect-vault', '--workspace', '--workspace', WS], configPath);
    assert.equal(off.activeHere, false);
  });
});

describe('Codex round 2 — the registry captures the family identity before its whitelist', () => {
  test('a VAULT_* family vault filtered out by OBSIDIAN_ROUTER_ALLOWED_VAULTS still closes its alias', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-wl-'));
    const cfgPath = path.join(home, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      portRegistry: {},
      remoteVaults: [{ name: 'alias', baseUrl: 'https://env-fam.test:27990', apiKey: 'k' }],
      vaultReach: 'declared',
      openVaults: ['alias'],
      familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] },
    }));
    const saved = { wl: process.env.OBSIDIAN_ROUTER_ALLOWED_VAULTS, v: process.env.VAULT_FAMTEST };
    process.env.OBSIDIAN_ROUTER_ALLOWED_VAULTS = 'alias';
    process.env.VAULT_FAMTEST = JSON.stringify({ name: 'fam', baseUrl: 'https://env-fam.test:27990', apiKey: 'k2' });
    try {
      const r = await loadRegistry({ configPath: cfgPath });
      assert.deepEqual(r.vaults.map((v) => v.name), ['alias'], 'the whitelist dropped the family entry');
      assert.equal(isVaultReachable('alias', r), false);
      assert.throws(() => r.resolveVault('alias'), /Unknown vault "alias"\. Known vaults: \(none\)/);
    } finally {
      for (const [k, v] of [['OBSIDIAN_ROUTER_ALLOWED_VAULTS', saved.wl], ['VAULT_FAMTEST', saved.v]]) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  });
});

describe('Codex round 2 — an alias built then filtered out', () => {
  test('is not named by a bound search', () => {
    const before = [
      { name: 'p', type: 'local', path: path.join(WS, 'p') },
      { name: 'fam', type: 'remote', baseUrl: 'https://g.test' },
      { name: 'alias2', type: 'remote', baseUrl: 'https://g.test:443' },
    ];
    const loaded = before.filter((v) => v.name === 'p');
    const access = familyAccessForRegistry({ familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } }, familyIdentityCandidates(before));
    const r = { vaultReach: 'declared', workspaceKey: KEY, openVaults: ['p'], workspaceBinding: { vault: 'p', also: ['alias2'] }, familyAccess: access, vaults: loaded };
    const plan = resolveSearchScope('@bound', r);
    assert.equal(JSON.stringify(plan).includes('alias2'), false, JSON.stringify(plan));
  });
});

describe('Codex round 3 — unbuilt names against the effective family keys', () => {
  test('an unbuilt alias on the family\'s effective port is hidden; an unbuilt vault on its stale port is not', () => {
    const famDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-eff-'));
    const aDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-unbuilt-a-'));
    const bDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-unbuilt-b-'));
    const cfg = {
      portRegistry: { [famDir]: 27996, [aDir]: 27997, [bDir]: 27996 },
      vaultNames: { [famDir]: 'fam', [aDir]: 'aliasA', [bDir]: 'plainB' },
      familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] },
    };
    const built = [{ name: 'fam', type: 'local', path: famDir, baseUrl: 'https://127.0.0.1:27997' }];
    const access = familyAccessForRegistry(cfg, familyIdentityCandidates(built));
    assert.ok(access.aliases.includes('aliasA'));
    assert.equal(access.aliases.includes('plainB'), false);
  });
});

// A session can hold the name from before the vault was deactivated: whatever
// the live fields say, what is read by the model does not name it.
describe('a registry still holding the name of the inactive family vault', () => {
  const NAME = 'household-notes';
  const held = (over = {}) => registry({
    vaults: [NAME, 'work', 'garden'].map((name) => ({ name })),
    familyAccess: readFamilyAccess({ familyAccess: { vault: NAME, allowWorkspaceActivation: false, activeWorkspaces: [] } }),
    ...over,
  });
  const BINDINGS = [
    { vault: NAME, also: ['garden'] }, { vault: 'work', also: [NAME, 'garden'] }, { vault: 'work', also: [NAME] },
  ].flatMap((b) => [b, { ...b, searchScope: 'never' }]);

  test('no search refusal says it, locked or not', () => {
    const said = [];
    let refusals = 0;
    for (const workspaceBinding of [null, ...BINDINGS]) {
      for (const lockedVault of [null, NAME]) {
        const r = held({ workspaceBinding, lockedVault });
        for (const ask of [
          () => resolveSearchScope('*', r), () => resolveSearchScope('@bound', r), () => resolveSearchScope('*', r, { confirmAllVaults: true }),
          () => { throw allVaultsRefusal('search', r); }, () => { throw allVaultsForbidden('search', r); },
          () => { throw namedSearchForbidden('search', 'elsewhere', r); },
        ]) {
          try { ask(); } catch (err) {
            if (!err?.message) continue;
            refusals += 1;
            // Left out of the list, not shown as something missing.
            const isSecondary = !lockedVault && workspaceBinding?.vault === 'work';
            if (err.message.includes(NAME) || (isSecondary && err.message.includes('unavailable'))) said.push(err.message.slice(0, 200));
          }
        }
      }
    }
    assert.ok(refusals > 20, String(refusals));
    assert.deepEqual(said, []);
  });

  test('a lock on it is said without its name, by the guard and by list_vaults', async () => {
    const r = held({ lockedVault: NAME, defaultVault: NAME, resolveVault: () => null, skipped: [] });
    applyLockGuard(r);
    assert.throws(() => r.resolveVault('work'), (err) => /locked/.test(err.message) && !err.message.includes(NAME));
    const answer = await listVaults(held({ vaults: [], lockedVault: NAME, defaultVault: NAME, skipped: [] }));
    assert.deepEqual([answer.lockedTo, answer.lockedHidden, answer.defaultVault], [null, true, null]);
  });
});

describe('the other names of the family vault, however long the chain', () => {
  const folder = path.resolve('/v/shared');
  const at = (name, port, localPath) => ({ name, baseUrl: `https://vault.test:${port}`, apiKey: 'k', ...(localPath ? { localPath } : {}) });
  const chain = [at('family', 1), at('bridge1', 1, folder), at('bridge2', 2, folder), at('target', 2), at('other', 3)];

  test('each name found brings the next one, in any order; another vault is left out', () => {
    for (const remoteVaults of [chain, [...chain].reverse()]) {
      for (const isRead of [true, false]) {
        assert.deepEqual([...familyAliases({ remoteVaults, familyAccess: { vault: 'family' } }, { isRead })].sort(), ['bridge1', 'bridge2', 'target']);
      }
    }
  });

  test('two entries under one name, one of them turned off: the name leads on from both', () => {
    for (const [first, second] of [[1, 2], [2, 1]]) {
      const remoteVaults = [at('family', 1), { ...at('bridge', 1), disabled: first === 1 }, { ...at('bridge', 2), disabled: false }, at('target', 2), at('other', 3)];
      if (second === 1) remoteVaults.reverse();
      const cfg = { remoteVaults, familyAccess: { vault: 'family' } };
      const loaded = familyIdentityCandidates([at('family', 1), at('bridge', 2), at('target', 2), at('other', 3)].map((v) => ({ ...v, type: 'remote' })));
      assert.deepEqual([...familyAccessForRegistry(cfg, loaded).aliases].sort().filter((n, i, all) => all.indexOf(n) === i), ['bridge', 'target']);
      assert.deepEqual([...familyNamesFromConfig(cfg)].sort(), ['bridge', 'target']);
    }
  });

  test('the family name itself written twice, once turned off: what that entry says is the family\'s too', () => {
    const cfg = { remoteVaults: [at('family', 1), { ...at('family', 2), enabled: false }, at('target', 2), at('other', 3)], familyAccess: { vault: 'family' } };
    const loaded = familyIdentityCandidates([at('family', 1), at('target', 2), at('other', 3)].map((v) => ({ ...v, type: 'remote' })));
    assert.deepEqual([[...familyAccessForRegistry(cfg, loaded).aliases], [...familyNamesFromConfig(cfg)]], [['target'], ['target']]);
  });

  test('a name shared by a vault of this computer and an entry turned off: what the entry says counts, the port kept for the vault does not', () => {
    const own = path.resolve('/v/own');
    const cfg = (name, family) => ({ portRegistry: { [own]: 41000 }, vaultNames: { [own]: name }, remoteVaults: [{ ...at(name, 1), enabled: false }, at('target', 1), { name: 'stale', baseUrl: 'https://127.0.0.1:41000' }], familyAccess: { vault: family } });
    const loaded = (name) => [localFamilyCandidate({ name, folder: own, https: 42000, http: null }), ...familyIdentityCandidates([at('target', 1), { name: 'stale', baseUrl: 'https://127.0.0.1:41000' }].map((v) => ({ ...v, type: 'remote' })))];
    assert.deepEqual([...familyAccessForRegistry(cfg('family', 'family'), loaded('family')).aliases], ['target']);
    assert.deepEqual([...new Set(familyAccessForRegistry(cfg('bridge', 'target'), loaded('bridge')).aliases)], ['bridge']);
    // From the entry that is off to the loaded vault of that name, and on to whoever shares its address.
    const chained = { portRegistry: { [own]: 41000 }, vaultNames: { [own]: 'bridge' }, remoteVaults: [at('family', 1), { ...at('bridge', 1), enabled: false }, { name: 'target', baseUrl: 'https://127.0.0.1:41000' }], familyAccess: { vault: 'family' }, openVaults: ['target'] };
    const there = [localFamilyCandidate({ name: 'bridge', folder: own, https: 41000, http: null }), ...familyIdentityCandidates([at('family', 1), { name: 'target', baseUrl: 'https://127.0.0.1:41000' }].map((v) => ({ ...v, type: 'remote' })))];
    assert.deepEqual([...familyAccessForRegistry(chained, there).aliases].sort(), ['bridge', 'target']);
  });

  test('the same names wherever they are asked for: by the router, one turned off among them, and from the config', () => {
    for (const remoteVaults of [chain, [...chain].reverse()]) {
      const cfg = { remoteVaults, familyAccess: { vault: 'family' } };
      // The router builds no descriptor for a remote entry that is turned off.
      for (const off of ['bridge1', 'bridge2', null]) {
        const loaded = familyIdentityCandidates(remoteVaults.filter((v) => v.name !== off).map((v) => ({ ...v, type: 'remote', diskPath: v.localPath })));
        assert.deepEqual([...familyAccessForRegistry(cfg, loaded).aliases].sort(), ['bridge1', 'bridge2', 'target'], String(off));
      }
      assert.deepEqual([...familyNamesFromConfig(cfg)].sort(), ['bridge1', 'bridge2', 'target']);
      assert.deepEqual(familyNamesInConfig(cfg, chain.map((v) => v.name)), ['bridge1', 'bridge2', 'family', 'target']);
      for (const { name } of chain) assert.deepEqual([isFamilyInConfig(cfg, name), sharesFamilyKeysInConfig(cfg, name)], [name !== 'other', name !== 'other'], name);
    }
  });

  test('an http address found on the way leads to the local vault that answers there; the same port in two local vaults leads nowhere', () => {
    const own = [localFamilyCandidate({ name: 'target', folder: path.resolve('/v/target'), https: 27124, http: 27123 })];
    const named = (vault, more) => [...familyAccessForRegistry({ familyAccess: { vault } }, [...own, ...more]).aliases].sort();
    const remote = familyIdentityCandidates([{ name: 'family', type: 'remote', baseUrl: 'https://vault.test', diskPath: folder }, { name: 'bridge', type: 'remote', baseUrl: 'http://127.0.0.1:27123', diskPath: folder }]);
    assert.deepEqual([named('family', remote), named('bridge', remote)], [['bridge', 'target'], ['family', 'target']]);
    const locals = [localFamilyCandidate({ name: 'family', folder, https: 1, http: null }), localFamilyCandidate({ name: 'bridge', folder, https: 2, http: 27123 })];
    assert.deepEqual(named('family', locals), ['bridge']);
  });

  test('from the config alone, no folder is looked at', (t) => {
    const looks = t.mock.method(fs.realpathSync, 'native', (p) => p);
    const cfg = { remoteVaults: chain, portRegistry: { [path.resolve('/v/own')]: 27124 }, familyAccess: { vault: 'family' } };
    familyAliases(cfg, { isRead: false });
    assert.equal(looks.mock.callCount(), 0);
    familyAliases({ ...cfg, portRegistry: {} });
    assert.ok(looks.mock.callCount() > 0);
  });
});

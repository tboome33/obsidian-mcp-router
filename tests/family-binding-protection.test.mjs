/**
 * The one guard every binding writer goes through (guardFamilyBinding), the
 * provisioning check that runs before anything is created, and the contacts
 * made after a confirmation. The whole path is driven in
 * family-vault-protected-e2e.test.mjs and family-vault-protected-cli.test.mjs.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  bindingOnFileOf, guardFamilyBinding, canonicalWorkspaceKey, withBinding, withoutBinding, withRefusal, readRefusals, withoutHiddenLink,
} from '../src/helpers/workspace-bindings.mjs';
import { confirmWorkspaceBinding } from '../src/tools/workspace-binding.mjs';
import { provisionVaultTool } from '../src/tools/provision-vault.mjs';

const CWD = path.resolve(os.tmpdir(), 'family-guard-ws');
const KEY = canonicalWorkspaceKey(CWD);
const FAMILY = 'household-notes';
const config = (entry, { active = false, ...rest } = {}) => ({
  familyAccess: { vault: FAMILY, allowWorkspaceActivation: active, activeWorkspaces: active ? [KEY] : [] },
  workspaceBindings: entry ? { [KEY]: entry } : {},
  ...rest,
});
const denied = (fn) => assert.throws(fn, { code: 'EFAMILYBINDING' });
const HOLDS = { vault: 'work', also: [FAMILY, 'garden'], alsoPaused: [FAMILY] };

describe('the guard of every binding writer', () => {
  test('neither added nor removed', () => {
    denied(() => withBinding(config({ vault: 'work' }), CWD, HOLDS));
    denied(() => withoutBinding(config(HOLDS), CWD));
    denied(() => guardFamilyBinding(config({ vault: 'work' }), CWD, { vault: FAMILY }));
  });

  test('a change on a visible vault leaves its role, tier and pause as they were', () => {
    const cfg = config(HOLDS);
    const next = withBinding(cfg, CWD, { ...HOLDS, alsoLocked: ['garden'] }).workspaceBindings[KEY];
    assert.deepEqual(next.alsoPaused, [FAMILY]);
    assert.deepEqual(next.alsoLocked, ['garden']);
    for (const change of [{ alsoPaused: [] }, { alsoWritable: [FAMILY] }, { also: ['garden'] }]) {
      denied(() => withBinding(cfg, CWD, { ...HOLDS, ...change }));
    }
  });

  test('several spellings are not merged into one, even when each holds the same', () => {
    const other = config({ vault: 'work' });
    other.workspaceBindings[`${KEY}/.`] = HOLDS;
    denied(() => withBinding(other, CWD, { vault: 'work' }));
    const same = config(HOLDS);
    same.workspaceBindings[`${KEY}/.`] = HOLDS;
    denied(() => withBinding(same, CWD, { ...HOLDS, alsoLocked: ['garden'] }));
  });

  test('a malformed entry is not repaired in passing', () => {
    const cfg = config({ ...HOLDS, also: [FAMILY, 'garden', null] });
    denied(() => withoutBinding(cfg, CWD));
    denied(() => withBinding(cfg, CWD, { ...HOLDS, alsoLocked: ['garden'] }));
  });

  test('as the primary, it is not replaced', () => {
    denied(() => withBinding(config({ vault: FAMILY }), CWD, { vault: 'work' }));
  });

  test('a whole new binding is refused even when it repeats the hidden name', () => {
    denied(() => guardFamilyBinding(config(HOLDS), CWD, HOLDS));
  });

  test('the refusal names nothing', () => {
    assert.throws(() => withoutBinding(config(HOLDS), CWD), (e) => e.code === 'EFAMILYBINDING'
      && !e.message.includes(FAMILY) && !/primary|secondary|\d/.test(e.message) && e.message.includes('vault panel'));
  });

  test('a recorded refusal about it survives an allowed write', () => {
    const cfg = withRefusal(config(HOLDS), CWD, FAMILY);
    assert.ok(readRefusals(withBinding(cfg, CWD, { ...HOLDS, alsoLocked: ['garden'] }), CWD).has(FAMILY));
  });

  test('where it is active, and with no family vault, nothing is refused', () => {
    assert.doesNotThrow(() => withoutBinding(config(HOLDS, { active: true }), CWD));
    assert.doesNotThrow(() => withoutBinding({ ...config(HOLDS), familyAccess: undefined }, CWD));
  });
});

describe('provision_vault bound to a workspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-provision-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'vaults', 'household');
  const attempt = async (args, active) => {
    const configPath = path.join(dir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify(config(null, {
      active, portRegistry: { [folder]: 28100 }, vaultNames: { [folder]: FAMILY },
    })));
    let ran = 0;
    const error = await provisionVaultTool({ configPath }, { linkWorkspace: CWD, ...args }, {
      runDryRunPlan: async () => ({
        path: args.path, warnings: [], steps: [], context: { knownRoots: [dir], realTarget: args.path, realRoots: [dir] },
      }),
      runProvision: async () => { ran += 1; return { code: 0, stdout: '', stderr: '', result: { ok: true } }; },
    }).then(() => null, (e) => e);
    return { ran, code: error?.code };
  };
  for (const [what, args] of [
    ['its folder, under another name', { path: folder, name: 'other' }],
    ['its name, in another folder', { path: path.join(dir, 'vaults', 'elsewhere'), name: FAMILY }],
  ]) {
    test(`${what}: refused before the setup starts; not refused where it is active`, async () => {
      assert.deepEqual(await attempt(args, false), { ran: 0, code: 'EFAMILYBINDING' });
      assert.equal((await attempt(args, true)).ran, 1, 'control: the setup starts');
    });
  }
});

describe('after a confirmation, the authorisation is read again before each contact', () => {
  const confirm = async (onPing) => {
    let text = JSON.stringify(config(null, {
      active: true, portRegistry: { '/v/work': 28100, '/v/household': 28101 }, vaultNames: { '/v/work': 'work', '/v/household': FAMILY },
    }));
    const seen = { looked: [], launched: [] };
    const vaults = [{ name: 'work', type: 'local', path: '/v/work' }, { name: FAMILY, type: 'local', path: '/v/household' }];
    await confirmWorkspaceBinding({ configPath: '/cfg/config.json', vaults, vaultReach: 'declared' }, { vault: 'work', also: [FAMILY] }, {
      cwd: CWD,
      readFile: () => text,
      writeFile: (_p, c) => { text = c; },
      ping: async (v) => { if (v.name === FAMILY) text = onPing(text); return { online: false, identity: 'unreachable' }; },
      knownToObsidian: (p) => { seen.looked.push(p); return { known: true, state: 'known' }; },
      launch: (name) => { seen.launched.push(name); return { launched: true, uri: null, reason: null }; },
    });
    return seen;
  };
  test('control: still allowed, it is looked up and opened', async () => {
    const seen = await confirm((t) => t);
    assert.ok(seen.looked.includes('/v/household'));
    assert.equal(seen.launched.length, 2);
  });
  test('switched off during the ping: neither looked up nor opened', async () => {
    const seen = await confirm((t) => JSON.stringify({ ...JSON.parse(t), familyAccess: { vault: FAMILY, allowWorkspaceActivation: false, activeWorkspaces: [] } }));
    assert.deepEqual([seen.looked.includes('/v/household'), seen.launched.length], [false, 1]);
  });
  test('config unreadable during the ping: neither looked up nor opened', async () => {
    const seen = await confirm(() => '{');
    assert.deepEqual([seen.looked.includes('/v/household'), seen.launched.length], [false, 1]);
  });
});

test('an entry that holds it, not active, is hidden and gives no digest; active, it is an entry like any other', () => {
  assert.deepEqual(bindingOnFileOf(config(HOLDS), CWD), { hidden: true, digest: null, vault: null, also: [], aliases: 0, inheritedFrom: null });
  const active = bindingOnFileOf(config(HOLDS, { active: true }), CWD);
  assert.equal(active.vault, 'work');
  assert.ok(active.also.includes(FAMILY));
  assert.equal(typeof active.digest, 'string');
});

describe('a git worktree that inherits a binding holding it', () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'family-worktree-')));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const main = path.join(dir, 'main');
  const tree = path.join(dir, 'tree');
  const admin = path.join(main, '.git', 'worktrees', 'tree');
  fs.mkdirSync(admin, { recursive: true });
  fs.mkdirSync(tree);
  const slashed = (p) => p.split(path.sep).join('/');
  fs.writeFileSync(path.join(main, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = false\n');
  fs.writeFileSync(path.join(admin, 'commondir'), '../..\n');
  fs.writeFileSync(path.join(admin, 'gitdir'), `${slashed(path.join(tree, '.git'))}\n`);
  fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${slashed(admin)}\n`);
  const MAIN = { ...HOLDS, alsoLocked: [FAMILY], somethingNewer: 1 };
  const inherited = () => ({
    ...config(null), workspaceBindings: { [canonicalWorkspaceKey(main)]: MAIN },
    remoteVaults: ['work', 'garden', 'extra', FAMILY].map((name) => ({ name, baseUrl: `https://${name}.test:1`, apiKey: 'fictional' })),
  });

  test('one change gives it its own entry, the hidden part as it was; the main one does not move', async () => {
    let text = JSON.stringify(inherited());
    const vaults = JSON.parse(text).remoteVaults.map((v) => ({ ...v, type: 'remote' }));
    const answer = await confirmWorkspaceBinding({ configPath: '/cfg/config.json', vaults, vaultReach: 'declared' }, { change: { add: 'extra' }, open: false }, {
      cwd: tree, readFile: () => text, writeFile: (_p, c) => { text = c; },
    });
    assert.ok(!JSON.stringify(answer).includes(FAMILY));
    const all = JSON.parse(text).workspaceBindings;
    assert.deepEqual(all[canonicalWorkspaceKey(main)], MAIN);
    const { vault, also, alsoLocked, alsoPaused, somethingNewer } = all[canonicalWorkspaceKey(tree)];
    assert.deepEqual({ vault, also, alsoLocked, alsoPaused, somethingNewer }, {
      vault: 'work', also: [FAMILY, 'garden', 'extra'], alsoLocked: [FAMILY], alsoPaused: [FAMILY], somethingNewer: 1,
    });
  });

  test('forgetting the link there leaves the main one alone too', () => {
    const next = withoutHiddenLink(inherited(), tree);
    assert.deepEqual(next.workspaceBindings[canonicalWorkspaceKey(main)], MAIN);
    assert.deepEqual(next.workspaceBindings[canonicalWorkspaceKey(tree)], { ...MAIN, also: ['garden'], alsoLocked: [], alsoPaused: [] });
  });
});

test('a secondary read-only for the whole computer does not become the primary in its place', () => {
  const held = { vault: FAMILY, also: ['garden', 'work'], locked: true };
  const remoteVaults = ['work', 'garden', FAMILY].map((name) => ({ name, baseUrl: `https://${name}.test:1`, apiKey: 'fictional' }));
  const cfg = config(held, { alsoLocked: ['garden'], remoteVaults });
  const before = JSON.stringify(cfg);
  assert.throws(() => withoutHiddenLink(cfg, CWD, 'garden'), /linked here as read-only, by a setting of the whole computer.*Nothing was changed/);
  assert.equal(JSON.stringify(cfg), before);
  // Another one takes the place; and that list alone, without a link here, is the ordinary choice of a primary.
  assert.equal(withoutHiddenLink(cfg, CWD, 'work').workspaceBindings[KEY].vault, 'work');
  assert.deepEqual(withoutHiddenLink(cfg, CWD, 'work').workspaceBindings[KEY].also, ['garden']);
  const unlinked = config({ vault: FAMILY, also: ['work'] }, { alsoLocked: ['garden'], remoteVaults });
  assert.equal(withoutHiddenLink(unlinked, CWD, 'garden').workspaceBindings[KEY].vault, 'garden');
  // The link counts under any spelling of the workspace.
  const twice = config({ vault: FAMILY }, { alsoLocked: ['garden'], remoteVaults });
  twice.workspaceBindings[`${KEY}/.`] = { vault: FAMILY, also: ['garden'] };
  assert.throws(() => withoutHiddenLink(twice, CWD, 'garden'), /linked here as read-only/);
  // Two spellings with two primaries: nothing is chosen between them; the same one twice is no conflict.
  const split = (vault) => {
    const cfg2 = config({ vault }, { remoteVaults });
    cfg2.workspaceBindings[`${KEY}/.`] = { vault: FAMILY };
    return cfg2;
  };
  assert.throws(() => withoutHiddenLink(split('garden'), CWD, 'work'), /recorded twice.*Nothing was changed/);
  assert.deepEqual(Object.values(withoutHiddenLink(split('work'), CWD, 'work').workspaceBindings).map((b) => b.vault), ['work', 'work']);
});

test('forgetting the link: every spelling of the workspace, and a damaged entry too', () => {
  const cfg = config({ ...HOLDS, also: [FAMILY, 'garden', null], alsoWritable: FAMILY });
  cfg.workspaceBindings[`${KEY}/.`] = HOLDS;
  const next = withoutHiddenLink(cfg, CWD);
  assert.ok(!JSON.stringify(next.workspaceBindings).includes(FAMILY));
  assert.deepEqual(next.workspaceBindings[KEY], { vault: 'work', also: ['garden', null], alsoPaused: [] });
  assert.equal(withoutHiddenLink(next, CWD), next, 'nothing left to forget');
});

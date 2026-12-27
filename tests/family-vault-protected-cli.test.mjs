/**
 * The local commands follow the same rule as the server: a binding that holds
 * the family vault, or would receive it, where that vault is not active, is
 * left as it is. The command says so in one sentence, before it writes anything:
 * neither the router config, nor the workspace's dotenv file, nor a new vault.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { homeSafeEnv } from './_home-safe-spawn.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SETUP = path.join(REPO, 'scripts', 'setup-vault.mjs');
const FAMILY = 'household-notes';
const dirs = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));

function sandbox({ binding = null, active = false } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'family-cli-')));
  dirs.push(dir);
  const ws = path.join(dir, 'ws');
  fs.mkdirSync(ws);
  const vault = (name) => {
    const p = path.join(dir, 'vaults', name);
    fs.mkdirSync(path.join(p, '.obsidian'), { recursive: true });
    fs.mkdirSync(path.join(p, 'wiki-meta'));
    fs.writeFileSync(path.join(p, 'wiki-meta', 'catalog.md'), '# Catalog\n');
    return p;
  };
  const names = ['work', 'garden', FAMILY];
  const paths = Object.fromEntries(names.map((n) => [n, vault(n)]));
  const key = canonicalWorkspaceKey(ws);
  const configPath = path.join(dir, 'config.json');
  const envPath = path.join(ws, '.env');
  fs.writeFileSync(envPath, 'OBSIDIAN_ROUTER_DEFAULT_VAULT=work\n');
  fs.writeFileSync(configPath, JSON.stringify({
    portRegistry: Object.fromEntries(names.map((n, i) => [paths[n], 28100 + i])),
    vaultNames: Object.fromEntries(names.map((n) => [paths[n], n])),
    vaultReach: 'declared',
    openVaults: [],
    familyAccess: { vault: FAMILY, allowWorkspaceActivation: active, activeWorkspaces: active ? [key] : [] },
    workspaceBindings: binding ? { [key]: { locked: false, confirmedAt: '2026-01-01', confirmedVia: 'test', ...binding } } : {},
  }, null, 2));
  return {
    dir,
    ws,
    paths,
    binding: () => JSON.parse(fs.readFileSync(configPath, 'utf8')).workspaceBindings[key],
    state: () => [fs.readFileSync(configPath, 'utf8'), fs.readFileSync(envPath, 'utf8'), fs.readdirSync(path.join(dir, 'vaults')).sort()],
    run: (args, cwd = ws) => {
      const r = spawnSync(process.execPath, [SETUP, ...args], {
        cwd,
        encoding: 'utf8',
        timeout: 60000,
        env: homeSafeEnv(path.join(dir, 'home'), { OBSIDIAN_ROUTER_CONFIG: configPath }),
      });
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    },
  };
}

function refused(s, args) {
  const before = s.state();
  const r = s.run(args);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /binding is protected and cannot be changed here/);
  assert.ok(!r.out.includes(FAMILY), r.out);
  assert.doesNotMatch(r.out, /^\s+at .*:\d+:\d+\)?$/m, 'a sentence, not a stack');
  assert.deepEqual(s.state(), before);
}

const HOLDS = { vault: 'work', also: [FAMILY, 'garden'] };

describe('local commands on a binding holding the inactive family vault', () => {
  test('--link-workspace to another vault; done where the family vault is active', () => {
    const s = sandbox({ binding: HOLDS });
    refused(s, ['--link-workspace', s.ws, 'garden']);
    const c = sandbox({ binding: HOLDS, active: true });
    const r = c.run(['--link-workspace', c.ws, 'garden']);
    assert.equal(r.status, 0, r.out);
    assert.equal(c.binding().vault, 'garden');
  });

  test('--unlink-workspace leaves the dotenv line too; done where it is active', () => {
    const s = sandbox({ binding: HOLDS });
    refused(s, ['--unlink-workspace', s.ws]);
    const c = sandbox({ binding: HOLDS, active: true });
    const r = c.run(['--unlink-workspace', c.ws]);
    assert.equal(r.status, 0, r.out);
    assert.equal(c.binding(), undefined);
  });
});

describe('local commands that would add the inactive family vault', () => {
  test('--link-workspace to it; done where it is active', () => {
    const s = sandbox();
    const before = s.state();
    const r = s.run(['--link-workspace', s.ws, FAMILY]);
    assert.equal(r.status, 1, r.out);
    assert.deepEqual(s.state(), before);
    const c = sandbox({ active: true });
    const ok = c.run(['--link-workspace', c.ws, FAMILY]);
    assert.equal(ok.status, 0, ok.out);
    assert.equal(c.binding().vault, FAMILY);
  });

  test('a new vault of that name is not created for this workspace', () => {
    const s = sandbox();
    const target = path.join(s.dir, 'other', FAMILY);
    const before = s.state();
    const r = s.run([target, '--link-workspace', s.ws]);
    assert.equal(r.status, 1, r.out);
    assert.equal(fs.existsSync(target), false);
    assert.deepEqual(s.state(), before);
    assert.match(r.out, /binding is protected and cannot be changed here/);
  });
});

test('a workspace without the family vault is linked as before', () => {
  const s = sandbox({ binding: { vault: 'work', also: [] } });
  const r = s.run(['--link-workspace', s.ws, 'garden']);
  assert.equal(r.status, 0, r.out);
  assert.equal(s.binding().vault, 'garden');
});

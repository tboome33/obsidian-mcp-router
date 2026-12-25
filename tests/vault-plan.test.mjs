// W1 — pure planning layer (scripts/vault-plan.mjs). Unit-tests the wizard's
// "answers → resolved plan" mapping without triggering setup-vault.mjs's CLI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  defaultNameFromPath,
  existingSlugs,
  knownVaultRoots,
  isPathWithinRoots,
  resolveSourceVault,
  resolvePluginProfile,
  buildProvisionPlan,
} from '../scripts/vault-plan.mjs';

const REQUIRED = ['obsidian-local-rest-api', 'mcp-router-bridge'];

function tmpVault(plugins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vp-'));
  fs.mkdirSync(path.join(dir, '.obsidian'), { recursive: true });
  if (plugins) {
    fs.writeFileSync(path.join(dir, '.obsidian', 'community-plugins.json'), JSON.stringify(plugins));
  }
  return dir;
}

test('defaultNameFromPath strips leading dot + lowercases (matches registry)', () => {
  assert.equal(defaultNameFromPath('C:\\VAULTS\\.template'), 'template');
  assert.equal(defaultNameFromPath('/home/u/MyVault'), 'myvault');
});

test('resolvePluginProfile: minimal = REQUIRED only', () => {
  assert.deepEqual(resolvePluginProfile('minimal', null, null, REQUIRED), REQUIRED);
});

test('resolvePluginProfile: custom = REQUIRED ∪ list, deduped', () => {
  const list = resolvePluginProfile('custom', ['dataview', 'mcp-router-bridge', 'x'], null, REQUIRED);
  assert.deepEqual(list.slice(0, 2), REQUIRED);
  assert.ok(list.includes('dataview'));
  assert.ok(list.includes('x'));
  assert.equal(list.filter((p) => p === 'mcp-router-bridge').length, 1, 'REQUIRED not duplicated');
});

test('resolvePluginProfile: recommended = source community-plugins ∪ REQUIRED', () => {
  const src = tmpVault(['smart-connections', 'realclaudian']);
  try {
    const list = resolvePluginProfile('recommended', null, src, REQUIRED);
    assert.ok(list.includes('smart-connections'));
    assert.ok(list.includes('realclaudian'));
    for (const r of REQUIRED) assert.ok(list.includes(r));
  } finally { fs.rmSync(src, { recursive: true, force: true }); }
});

test('existingSlugs maps derived + custom names', () => {
  const cfg = {
    portRegistry: { 'C:\\VAULTS\\Foo': 27100, 'C:\\VAULTS\\.template': 27101 },
    vaultNames: { 'C:\\VAULTS\\Foo': 'custom-foo' },
  };
  const slugs = existingSlugs(cfg);
  assert.ok(slugs.has('custom-foo'), 'custom name honored');
  assert.ok(slugs.has('template'), 'derived slug present');
});

test('knownVaultRoots = parents of registered vaults + reference parent', () => {
  const cfg = {
    portRegistry: { [path.join('C:', 'VAULTS', 'Foo')]: 1 },
    referenceVault: path.join('C:', 'VAULTS', '.template'),
  };
  const roots = knownVaultRoots(cfg);
  assert.ok(roots.some((r) => r.endsWith(path.join('C:', 'VAULTS')) || r.endsWith('VAULTS')));
});

test('isPathWithinRoots: inside allowed, sibling-prefix rejected', () => {
  const root = path.resolve('/data/vaults');
  assert.equal(isPathWithinRoots(path.resolve('/data/vaults/new'), [root]), true);
  assert.equal(isPathWithinRoots(root, [root]), true);
  assert.equal(isPathWithinRoots(path.resolve('/data/vaults-evil/new'), [root]), false, 'prefix but not subdir');
  assert.equal(isPathWithinRoots(path.resolve('/etc/passwd'), [root]), false);
});

test('isPathWithinRoots judges REAL paths: a junction under a root pointing outside is outside', (t) => {
  // Lexical before 2026-09-23: provision_vault then created a whole vault,
  // API key included, wherever the junction pointed (measured).
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'vault-plan-real-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'root');
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(isPathWithinRoots(path.join(root, 'alias', 'new-vault'), [root]), false);
  assert.equal(isPathWithinRoots(path.join(root, 'plain', 'new-vault'), [root]), true, 'control: a plain subdirectory');
  // And the other way round: a ROOT spelled through a link still admits its real inside.
  fs.symlinkSync(root, path.join(dir, 'root-alias'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(isPathWithinRoots(path.join(root, 'x'), [path.join(dir, 'root-alias')]), true);
});

// Phase 1 item 3 of the portee-ergonomie-refus roadmap (decision ergonomie-
// creation-liaison-vaults §1): "Node handles UNC paths natively, but nothing
// verifies it" — this is that verification, not a new mechanism.
// `isPathWithinRoots`/`knownVaultRoots` resolve through the platform-ambient
// `node:path` (not the structural `path.win32`-always helpers in
// vault-path-identity.mjs), so UNC separators are only meaningful when this
// process itself runs on win32 — skipped elsewhere rather than asserting a
// behavior POSIX `path.resolve` does not have.
test('isPathWithinRoots: UNC network paths resolve natively (win32)', { skip: process.platform !== 'win32' }, () => {
  const root = path.resolve('\\\\server\\share\\Vaults');
  assert.equal(isPathWithinRoots(path.resolve('\\\\server\\share\\Vaults\\New'), [root]), true);
  assert.equal(isPathWithinRoots(root, [root]), true);
  assert.equal(isPathWithinRoots(path.resolve('\\\\server\\share\\Vaults-evil\\New'), [root]), false, 'prefix but not subdir');
  assert.equal(isPathWithinRoots(path.resolve('\\\\otherserver\\share\\Vaults\\New'), [root]), false, 'different UNC host, not within root');
});

test('knownVaultRoots: a UNC vaultsRoot composes correctly (win32)', { skip: process.platform !== 'win32' }, () => {
  const cfg = { portRegistry: {}, vaultsRoot: '\\\\server\\share\\Vaults' };
  const roots = knownVaultRoots(cfg);
  assert.ok(roots.includes(path.resolve('\\\\server\\share\\Vaults')));
});

test('resolveSourceVault: from-vault by slug resolves to registered path', () => {
  const src = tmpVault(['smart-connections']);
  try {
    const cfg = { portRegistry: { [src]: 27100 }, vaultNames: {} };
    const slug = defaultNameFromPath(src);
    const r = resolveSourceVault({ source: 'from-vault', fromVault: slug }, cfg);
    assert.equal(r.sourceVault, src);
    assert.equal(r.error, undefined);
  } finally { fs.rmSync(src, { recursive: true, force: true }); }
});

test('resolveSourceVault: from-vault missing → error', () => {
  const r = resolveSourceVault({ source: 'from-vault', fromVault: '/nope/nope-vault' }, {});
  assert.match(r.error, /not found/);
});

test('resolveSourceVault: from-vault non-obsidian dir → error', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notvault-'));
  try {
    const r = resolveSourceVault({ source: 'from-vault', fromVault: dir }, {});
    assert.match(r.error, /not an Obsidian vault/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('buildProvisionPlan: default (reference/recommended/personal) — no mutation', () => {
  const src = tmpVault(['smart-connections', 'templater-obsidian']);
  const target = path.join(os.tmpdir(), 'wizard-target-' + process.pid);
  try {
    const cfg = { referenceVault: src, portRegistry: {}, vaultNames: {} };
    const plan = buildProvisionPlan({ vaultPath: target, opts: {}, cfg, requiredPlugins: REQUIRED });
    assert.equal(plan.slug, path.basename(target).toLowerCase());
    assert.equal(plan.source.kind, 'reference');
    assert.equal(plan.plugins.profile, 'recommended');
    assert.ok(plan.plugins.resolved.includes('smart-connections'));
    assert.equal(plan.wikiMode.mode, 'personal');
    assert.ok(Array.isArray(plan.steps) && plan.steps.length > 0);
    // Read-only: target must NOT have been created.
    assert.ok(!fs.existsSync(target), 'buildProvisionPlan performs no writes');
  } finally { fs.rmSync(src, { recursive: true, force: true }); }
});

test('buildProvisionPlan: --name sets slug + collision warning against a different path', () => {
  const cfg = { portRegistry: { 'C:\\VAULTS\\Existing': 27100 }, vaultNames: { 'C:\\VAULTS\\Existing': 'taken' } };
  const plan = buildProvisionPlan({
    vaultPath: path.join(os.tmpdir(), 'brandnew'),
    opts: { name: 'Taken' }, cfg, requiredPlugins: REQUIRED,
  });
  assert.equal(plan.slug, 'taken');
  assert.ok(plan.warnings.some((w) => w.code === 'slug-collision'));
});

test('buildProvisionPlan: --bare forces minimal plugin profile', () => {
  const src = tmpVault(['smart-connections', 'dataview']);
  try {
    const cfg = { referenceVault: src, portRegistry: {} };
    const plan = buildProvisionPlan({
      vaultPath: path.join(os.tmpdir(), 'bare-t'),
      opts: { source: 'bare' }, cfg, requiredPlugins: REQUIRED,
    });
    assert.equal(plan.plugins.profile, 'minimal');
    assert.deepEqual(plan.plugins.resolved, REQUIRED);
  } finally { fs.rmSync(src, { recursive: true, force: true }); }
});

test('buildProvisionPlan: --wiki-mode code when linkWorkspace; domain w/o sections warns', () => {
  const src = tmpVault(['smart-connections']);
  try {
    const cfg = { referenceVault: src, portRegistry: {} };
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
    const plan1 = buildProvisionPlan({
      vaultPath: path.join(os.tmpdir(), 'code-t'),
      opts: { linkWorkspace: ws }, cfg, requiredPlugins: REQUIRED,
    });
    assert.equal(plan1.wikiMode.mode, 'code', 'workspace-bound default = code');

    const plan2 = buildProvisionPlan({
      vaultPath: path.join(os.tmpdir(), 'dom-t'),
      opts: { wikiMode: 'domain' }, cfg, requiredPlugins: REQUIRED,
    });
    assert.ok(plan2.warnings.some((w) => w.code === 'domain-no-sections'));
    fs.rmSync(ws, { recursive: true, force: true });
  } finally { fs.rmSync(src, { recursive: true, force: true }); }
});

test('buildProvisionPlan: wikiMode.explicit distinguishes passed mode from default', () => {
  const src = tmpVault(['smart-connections']);
  try {
    const cfg = { referenceVault: src, portRegistry: {} };
    const passed = buildProvisionPlan({ vaultPath: path.join(os.tmpdir(), 'e1'), opts: { wikiMode: 'research' }, cfg, requiredPlugins: REQUIRED });
    assert.equal(passed.wikiMode.explicit, true);
    const defaulted = buildProvisionPlan({ vaultPath: path.join(os.tmpdir(), 'e2'), opts: {}, cfg, requiredPlugins: REQUIRED });
    assert.equal(defaulted.wikiMode.explicit, false, 'no --wiki-mode → not explicit (engine keeps generic template)');
    assert.match(defaulted.steps.join('\n'), /generic template unless --wiki-mode/, 'step notes the default caveat');
  } finally { fs.rmSync(src, { recursive: true, force: true }); }
});

test('buildProvisionPlan: skeleton source steps reflect the bootstrap-reference delegation', () => {
  const cfg = { referenceVault: null, portRegistry: {} };
  const plan = buildProvisionPlan({
    vaultPath: path.join(os.tmpdir(), 'sk'),
    opts: { source: 'skeleton' }, cfg, requiredPlugins: REQUIRED, skeletonDir: '/repo/templates/reference-vault-skeleton',
  });
  const joined = plan.steps.join('\n');
  assert.match(joined, /skeleton/i);
  assert.match(joined, /download the mcp-router-bridge/i);
  assert.ok(!/write \.env/.test(joined), 'skeleton plan does NOT promise the full-clone end-state');
});

test('buildProvisionPlan: the REST step says what the run will do with the ports and the key', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vp-rest-'));
  // Built, not written out: a literal this long would stop the release scan.
  const key = (label) => `KEY-${label}-DO-NOT-LEAK-0000`;
  const vault = (name, rest) => {
    const dir = path.join(root, name);
    const plugin = path.join(dir, '.obsidian', 'plugins', 'obsidian-local-rest-api');
    fs.mkdirSync(plugin, { recursive: true });
    if (rest !== undefined) fs.writeFileSync(path.join(plugin, 'data.json'), typeof rest === 'string' ? rest : JSON.stringify(rest));
    return dir;
  };
  try {
    const src = vault('source', { apiKey: key('source'), port: 27124, insecurePort: 27134 });
    const own = vault('own', { apiKey: key('own'), port: 27401, insecurePort: 27411 });
    const noPlain = vault('no-plain', { apiKey: key('no-plain'), port: 27421 });
    const copy = vault('copy', { apiKey: key('source'), port: 27124, insecurePort: 27134 });
    const shortKey = vault('short-key', { apiKey: 'short', port: 27431, insecurePort: 27441 });
    const damaged = vault('damaged', '{ not json');
    const bare = vault('bare');
    const cfg = { referenceVault: src, portRegistry: { [bare]: { https: 27451, http: 27461 } } };
    const restStep = (vaultPath, opts = {}) => {
      const plan = buildProvisionPlan({ vaultPath, opts, cfg, requiredPlugins: REQUIRED });
      assert.ok(!JSON.stringify(plan).includes('DO-NOT-LEAK'), 'no API key in the plan');
      const found = plan.steps.filter((s) => /REST API/.test(s));
      assert.equal(found.length, 1, found.join('\n'));
      return found[0];
    };

    assert.match(restStep(own), /^adopt .*HTTPS 27401, plaintext 27411.*API key.*refused if another vault claims/);
    assert.match(restStep(noPlain), /^adopt .*HTTPS 27421, plaintext to be assigned/);
    assert.match(restStep(copy), /^renumber .*same API key.*fresh REST API port pair.*fresh API key/);
    // The source itself, set up again, is not a copy of itself.
    assert.match(restStep(src), /^adopt /);
    for (const dir of [own, copy, bare]) {
      assert.match(restStep(dir, { regenerate: true }), /^--regenerate: allocate a fresh REST API port pair .* fresh API key/);
    }
    assert.match(restStep(bare), /^keep the registered REST API ports \(HTTPS 27451, plaintext 27461\) \+ generate a fresh API key/);
    for (const dir of [path.join(root, 'new'), shortKey]) {
      assert.match(restStep(dir), /^allocate a fresh REST API port pair \+ generate a fresh API key/);
    }
    for (const opts of [{}, { regenerate: true }]) {
      assert.match(restStep(damaged, opts), /^REST API ports and key: cannot be told/);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('buildProvisionPlan: plan.probe mirrors opts.probe', () => {
  const src = tmpVault(['smart-connections']);
  try {
    const cfg = { referenceVault: src, portRegistry: {} };
    assert.equal(buildProvisionPlan({ vaultPath: path.join(os.tmpdir(), 'p1'), opts: { probe: true }, cfg, requiredPlugins: REQUIRED }).probe, true);
    assert.equal(buildProvisionPlan({ vaultPath: path.join(os.tmpdir(), 'p2'), opts: {}, cfg, requiredPlugins: REQUIRED }).probe, false);
  } finally { fs.rmSync(src, { recursive: true, force: true }); }
});

test('buildProvisionPlan: --theme is applied (no longer blocked), with an apply step', () => {
  const src = tmpVault(['smart-connections']);
  try {
    const cfg = { referenceVault: src, portRegistry: {} };
    const plan = buildProvisionPlan({
      vaultPath: path.join(os.tmpdir(), 'theme-t'),
      opts: { theme: 'Blue Topaz' }, cfg, requiredPlugins: REQUIRED,
    });
    assert.equal(plan.theme.name, 'Blue Topaz');
    assert.equal(plan.theme.blocked, false);
    assert.ok(!plan.warnings.some((w) => w.code === 'theme-blocked'));
    assert.ok(plan.steps.some((s) => s.includes('apply theme "Blue Topaz"')));
  } finally { fs.rmSync(src, { recursive: true, force: true }); }
});

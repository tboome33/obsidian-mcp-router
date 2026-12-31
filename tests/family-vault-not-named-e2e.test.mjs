/**
 * Where the family vault is not active, nothing the router says names it: no
 * answer, no refusal, no start-up line. Whole serialised answers are searched,
 * for every tool that takes a vault name, as listed by the server itself. The
 * control is the same call where the vault is active: there, the name is said.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { FAMILY, own, start } from './_family-server.mjs';

const UNKNOWN = 'no-such-vault';
const VALUES = { string: 'x', number: 1, integer: 1, boolean: false, array: ['x'], object: {} };
const sample = (schema = {}) => schema.enum?.[0] ?? VALUES[Array.isArray(schema.type) ? schema.type[0] : schema.type] ?? 'x';
const requiredArgs = (tool) => Object.fromEntries((tool.inputSchema.required ?? [])
  .map((k) => [k, sample(tool.inputSchema.properties[k])]));

// The same vault under a second name, and a git worktree of the bound folder.
const SECOND = `${FAMILY}-bis`;
const alias = ({ cfg }) => cfg.remoteVaults.push({ ...cfg.remoteVaults.find((v) => v.name === FAMILY), name: SECOND });
const worktree = ({ dir, ws, key, cfg }) => {
  const main = path.join(dir, 'main');
  const admin = path.join(main, '.git', 'worktrees', 'ws');
  fs.mkdirSync(admin, { recursive: true });
  fs.writeFileSync(path.join(main, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = false\n');
  fs.writeFileSync(path.join(admin, 'commondir'), '../..\n');
  fs.writeFileSync(path.join(admin, 'gitdir'), `${path.join(ws, '.git')}\n`);
  fs.writeFileSync(path.join(ws, '.git'), `gitdir: ${admin}\n`);
  cfg.workspaceBindings = { [canonicalWorkspaceKey(main)]: cfg.workspaceBindings[key] };
};

const SITUATIONS = [
  ['a second name of it, bound', { binding: own({ also: [SECOND, 'garden'] }), arrange: alias }],
  ['a second name of it as the primary', { binding: own({ vault: SECOND, also: [FAMILY, 'garden'] }), arrange: alias }],
  ['a git worktree', { arrange: worktree }],
  ['a git worktree, as the primary', { binding: own({ vault: FAMILY, also: ['garden'] }), arrange: worktree }],
  ['several spellings of the folder', { second: own() }],
  ['read-only and paused', { binding: { ...own({ alsoLocked: [FAMILY] }), alsoPaused: [FAMILY] } }],
  ['refused before', { refusals: { [FAMILY]: { at: '2026-01-01' } } }],
  ['an open vault of every project', { extra: { openVaults: [FAMILY] } }],
  ['every vault reachable', { extra: { vaultReach: undefined } }],
  ['a secondary', {}],
  ['the primary', { binding: own({ vault: FAMILY, also: ['garden'] }) }],
  ['the locked primary', { binding: own({ vault: FAMILY, also: ['garden'], locked: true }) }],
  ['the primary without another vault', { binding: own({ vault: FAMILY, also: [] }) }],
  ['no binding, the old default key', { binding: null, extra: { defaultVault: FAMILY } }],
  ['no binding, a project file naming it', { binding: null, dotenv: `OBSIDIAN_ROUTER_DEFAULT_VAULT=${FAMILY}\n` }],
  ['no binding, a project file locking to it', { binding: null, dotenv: `OBSIDIAN_ROUTER_LOCKED=${FAMILY}\n` }],
  ['the host names it as the default', { binding: null, env: { OBSIDIAN_ROUTER_DEFAULT_VAULT: FAMILY } }],
  ['the host names an unknown default', { binding: null, env: { OBSIDIAN_ROUTER_DEFAULT_VAULT: UNKNOWN } }],
  ['the host locks to it', { env: { OBSIDIAN_ROUTER_LOCKED: FAMILY } }],
  ['the host locks to an unknown vault', { env: { OBSIDIAN_ROUTER_LOCKED: UNKNOWN } }],
  ['a malformed binding', { binding: own({ also: [FAMILY, 'garden', null] }) }],
  ['an entry without a primary', { binding: { also: [FAMILY, 'garden', 'garden'] } }],
  ['a malformed binding locked to it', { binding: { ...own({ vault: FAMILY, also: ['garden', 'garden'], locked: true }) } }],
  ['disabled', { extra: { disabledVaults: [FAMILY] } }],
  ['the primary, disabled', { binding: own({ vault: FAMILY, also: ['garden'] }), extra: { disabledVaults: [FAMILY] } }],
];

// Calls that do not carry the name, so any occurrence is the router's own.
const CALLS = [
  ['list_vaults', { detail: 'full' }],
  ['list_vaults', {}],
  ['search', { query: 'x' }],
  ['search_smart', { query: 'x' }],
  ['get_file', { path: 'a.md' }],
  ['get_file', { path: 'a.md', vault: UNKNOWN }],
  ['get_vault_rules', {}],
  ['get_wiki_context_pack', { query: 'x' }],
  ['lock_vault', { vault: UNKNOWN }],
  ['set_secondary_vault_mode', { vault: UNKNOWN, mode: 'locked' }],
  ['set_primary_vault_mode', { vault: UNKNOWN, mode: 'locked' }],
  ['set_search_scope_mode', { mode: 'auto' }],
  ['confirm_workspace_binding', { vault: UNKNOWN, open: false }],
  ['confirm_workspace_binding', { accept: UNKNOWN }],
  ['confirm_workspace_binding', { refuse: UNKNOWN }],
  ['confirm_workspace_binding', { vault: 'work', also: [], open: false }],
  ['get_file', { path: 'a.md', vault: 'extra' }],
  ['set_secondary_vault_mode', { vault: 'garden', mode: 'soft' }],
  ['set_secondary_vault_mode', { vault: 'garden', mode: 'writable' }],
  ['set_primary_vault_mode', { vault: 'work', mode: 'soft' }],
  ['confirm_workspace_binding', { change: { add: 'extra' }, open: false }],
  ['confirm_workspace_binding', { change: { remove: UNKNOWN }, open: false }],
  ['lock_vault', { vault: 'garden', persist: true }],
  ['confirm_workspace_binding', { clear: true }],
  ['unlock_vaults', { persist: true }],
];

describe('no answer names the inactive family vault when it is', () => {
  for (const [label, options] of SITUATIONS) {
    test(label, async () => {
      const s = await start(options);
      const said = [];
      for (const [tool, args] of CALLS) {
        const r = await s.call(tool, args);
        if (r.text.includes(FAMILY)) said.push(`${tool} ${JSON.stringify(args)}: ${r.text.slice(Math.max(0, r.text.indexOf(FAMILY) - 150), r.text.indexOf(FAMILY) + 40)}`);
      }
      for (const method of ['tools/list', 'resources/list', 'resources/templates/list']) {
        const m = await s.rpc(method, {});
        if (JSON.stringify(m).includes(FAMILY)) said.push(method);
      }
      if (s.stderr().includes(FAMILY)) said.push(`stderr: ${s.stderr().split('\n').filter((l) => l.includes(FAMILY)).join(' / ')}`);
      assert.deepEqual(said, []);
      assert.equal(s.hits[FAMILY], 0);
    });
  }

  test('deactivated while the session runs: silent once the change is loaded, and never contacted again', async () => {
    const s = await start({ active: true, env: { OBSIDIAN_ROUTER_NO_WATCH: '' } });
    assert.ok((await s.call('list_vaults', { detail: 'full' })).text.includes(FAMILY));
    assert.equal(s.owner('activate', '--off').activeHere, false);
    const until = Date.now() + 20_000;
    while ((await s.call('list_vaults', { detail: 'full' })).text.includes(FAMILY)) {
      assert.ok(Date.now() < until, 'the change was never loaded');
      await new Promise((r) => setTimeout(r, 100));
    }
    const [hits, printed] = [s.hits[FAMILY], s.stderr().length];
    const said = [];
    for (const [tool, args] of CALLS) if ((await s.call(tool, args)).text.includes(FAMILY)) said.push(`${tool} ${JSON.stringify(args)}`);
    assert.deepEqual([said, s.hits[FAMILY], s.stderr().slice(printed).includes(FAMILY)], [[], hits, false]);
  });

  test('control: the worktree of these suites does inherit the binding', async () => {
    const s = await start({ arrange: worktree });
    const answer = JSON.parse((await s.call('list_vaults', { detail: 'full' })).text);
    assert.deepEqual([answer.workspaceBinding.vault, answer.workspaceBinding.also, answer.workspaceBindingOnFile.hidden], ['work', ['garden'], true]);
    assert.equal(answer.workspaceBindingOnFile.isInForce, true);
    assert.ok(answer.workspaceBinding.inheritedFrom);
  });

  test('control: active, the same calls name it', async () => {
    const s = await start({ active: true });
    assert.ok((await s.call('list_vaults', { detail: 'full' })).text.includes(FAMILY));
    assert.ok((await s.call('get_file', { path: 'a.md', vault: UNKNOWN })).text.includes(FAMILY));
    assert.ok(s.stderr().includes(FAMILY));
  });
});

describe('an unknown name and the hidden name get the same answer', () => {
  for (const [label, options, asked = FAMILY] of [
    ['held as a secondary', {}],
    ['held as a read-only, paused secondary', { binding: { ...own({ alsoLocked: [FAMILY] }), alsoPaused: [FAMILY] } }],
    ['held as the primary', { binding: own({ vault: FAMILY, also: ['garden'] }) }],
    ['held nowhere', { binding: own({ also: ['garden'] }) }],
    ['in a locked session', { binding: own({ locked: true }) }],
    ['disabled', { extra: { disabledVaults: [FAMILY] } }],
    ['held under a second name', { binding: own({ also: [SECOND, 'garden'] }), arrange: alias }, SECOND],
    ['in a git worktree', { arrange: worktree }],
    ['open to every project', { extra: { openVaults: [FAMILY] } }],
    ['where every vault is reachable', { extra: { vaultReach: undefined } }],
    ['held as the primary, every vault reachable', { binding: own({ vault: FAMILY, also: ['garden'] }), extra: { vaultReach: undefined } }],
    ['no binding, open to every project', { binding: null, extra: { openVaults: [FAMILY] } }],
  ]) {
    test(`${label}, for every tool that takes a vault`, async () => {
      const s = await start(options);
      const tools = (await s.rpc('tools/list', {})).result.tools.filter((t) => t.inputSchema.properties?.vault);
      assert.ok(tools.length > 20, `${tools.length} tools take a vault`);
      const differ = [];
      for (const tool of tools) {
        const ask = async (name) => (await s.call(tool.name, { ...requiredArgs(tool), vault: name })).text
          .replaceAll(name, '<name>').replace(/"(latencyMs|at|checkedAt)":\s*[^,}]+/g, '');
        const [hidden, unknown] = [await ask(asked), await ask(UNKNOWN)];
        if (hidden !== unknown) differ.push(`${tool.name}\n  hidden : ${hidden.slice(0, 260)}\n  unknown: ${unknown.slice(0, 260)}`);
      }
      assert.deepEqual(differ, []);
      assert.equal(s.hits[FAMILY], 0);
    });
  }
});

// The family vault as a folder of this computer, named otherwise than the vault.
const local = ({ dir, cfg }) => {
  const folder = path.join(dir, 'vaults', 'maison');
  fs.mkdirSync(path.join(folder, '.obsidian'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'secret.md'), 'private');
  fs.mkdirSync(path.join(dir, 'vaults', 'template', '.obsidian'), { recursive: true });
  cfg.remoteVaults = cfg.remoteVaults.filter((v) => v.name !== FAMILY);
  Object.assign(cfg, { portRegistry: { [folder]: 28100 }, vaultNames: { [folder]: FAMILY }, referenceVault: path.join(dir, 'vaults', 'template') });
};
const LOCAL = [
  ['a secondary', { arrange: local }],
  ['the primary', { arrange: local, binding: own({ vault: FAMILY, also: ['garden'] }) }],
  ['held nowhere', { arrange: local, binding: null }],
  ['every vault reachable', { arrange: local, extra: { vaultReach: undefined } }],
];

describe('the tools that take a vault, or a folder, under another argument', () => {
  for (const [label, options] of [...LOCAL, ['another computer', {}], ['a second name', { arrange: alias, binding: own({ also: [SECOND, 'garden'] }) }]]) {
    test(`the hidden name is answered as an unknown one: ${label}`, async () => {
      const s = await start(options);
      const name = label === 'a second name' ? SECOND : FAMILY;
      const before = s.config().workspaceBindings;
      const differ = [];
      for (const [tool, args] of [
        ['confirm_workspace_binding', (n) => ({ refuse: n })],
        ['confirm_workspace_binding', (n) => ({ refuse: n, fromVaultPanel: true })],
        ['confirm_workspace_binding', (n) => ({ retract: n })],
        ['confirm_workspace_binding', (n) => ({ retract: n })],
        ['unregister_vault', (n) => ({ name: n })],
        ['plan_vault', (n) => ({ path: path.join(s.dir, 'vaults', 'new'), source: { kind: 'from-vault', fromVault: n } })],
      ]) {
        const ask = async (n) => (await s.call(tool, args(n))).text.replaceAll(n, '<name>').replace(/"approvedPlanSha256":\s*"\w+"/, '');
        const [hidden, unknown] = [await ask(name), await ask(UNKNOWN)];
        if (hidden !== unknown) differ.push(`${tool}\n  hidden : ${hidden.slice(0, 400)}\n  unknown: ${unknown.slice(0, 400)}`);
      }
      assert.deepEqual(differ, []);
      // A name already taken cannot be given twice: answered as any other taken name.
      const taken = async (n) => (await s.call('register_remote_vault', { name: n, baseUrl: 'http://127.0.0.1:1', apiKey: 'fictional' })).text.replaceAll(n, '<name>');
      assert.equal(await taken(name), await taken('extra'));
      assert.deepEqual(s.config().workspaceBindings, before);
      assert.equal(s.hits[FAMILY], 0);
    });
  }

  for (const [label, options] of LOCAL) {
    test(`a new vault and an output folder say nothing of it, and do not touch it: ${label}`, async () => {
      const s = await start(options);
      const vaults = path.join(s.dir, 'vaults');
      const maison = path.join(vaults, 'maison');
      const plan = await s.call('plan_vault', { path: path.join(vaults, 'new') });
      assert.equal(plan.refused, false, plan.text);
      const said = [plan.text];
      for (const [tool, args] of [
        ['plan_vault', { path: path.join(vaults, 'new'), name: FAMILY }],
        ['provision_vault', { path: path.join(vaults, 'new'), name: FAMILY }],
      ]) said.push((await s.call(tool, args)).text.replaceAll(FAMILY, '<asked>'));
      assert.match(said[2], /is not available/);
      assert.ok(said.every((t) => !t.includes(FAMILY) && !t.includes('maison')), said.join('\n'));
      for (const [tool, args] of [
        ['plan_vault', { path: maison }],
        ['provision_vault', { path: maison }],
        ['provision_vault', { path: path.join(maison, 'inside') }],
        ['plan_vault', { path: vaults }],
        ['provision_vault', { path: s.dir, allowOutsideRoots: true }],
        ['plan_vault', { path: path.join(vaults, 'new'), source: { kind: 'from-vault', fromVault: maison } }],
        ['download_page_assets', { assets: [], outputDir: path.join(maison, 'a') }],
        ['pptx_extract_assets', { input: 'x.pptx', outdir: path.join(maison, 'a') }],
      ]) {
        const { text } = await s.call(tool, args);
        assert.match(text, /cannot be used for a new vault here|source not found|must be inside a registered vault or inside the system temporary directory/, `${tool}: ${text}`);
        assert.ok(!text.includes(FAMILY), text);
      }
      assert.deepEqual(fs.readdirSync(maison).sort(), ['.obsidian', 'secret.md']);
      assert.deepEqual(fs.readdirSync(path.join(maison, '.obsidian')), []);
    });
  }

  // An existing vault folder using the family vault's port: the refusal comes from the real run.
  const samePort = (ctx) => {
    local(ctx);
    const vaults = path.join(ctx.dir, 'vaults');
    for (const id of ['obsidian-local-rest-api', 'mcp-router-bridge']) {
      const plugin = path.join(vaults, 'template', '.obsidian', 'plugins', id);
      fs.mkdirSync(plugin, { recursive: true });
      fs.writeFileSync(path.join(plugin, 'manifest.json'), JSON.stringify({ id, version: '1.0.0' }));
      fs.writeFileSync(path.join(plugin, 'main.js'), '');
    }
    fs.writeFileSync(path.join(vaults, 'template', '.obsidian', 'community-plugins.json'), '["obsidian-local-rest-api","mcp-router-bridge"]');
    const rest = path.join(vaults, 'old', '.obsidian', 'plugins', 'obsidian-local-rest-api');
    fs.mkdirSync(rest, { recursive: true });
    fs.writeFileSync(path.join(rest, 'data.json'), JSON.stringify({ port: 28100, insecurePort: 28101, apiKey: 'fictional-'.repeat(4) }));
  };
  test('a port the hidden vault uses is refused without saying whose it is', async () => {
    for (const active of [false, true]) {
      const s = await start({ arrange: samePort, active });
      const { text } = await s.call('provision_vault', { path: path.join(s.dir, 'vaults', 'old') });
      assert.match(text, /port 28100 but that port is already claimed by/);
      assert.equal(text.includes('maison'), active, text);
    }
  });

  test('the folder of a vault reached by its address is not enclosed either', async () => {
    for (const active of [false, true]) {
      const s = await start({ active, arrange: ({ dir, cfg }) => {
        local({ dir, cfg: { ...cfg } });
        cfg.referenceVault = path.join(dir, 'vaults', 'template');
        cfg.remoteVaults.find((v) => v.name === FAMILY).localPath = path.join(dir, 'vaults', 'maison');
      } });
      assert.equal(/cannot be used for a new vault here/.test((await s.call('plan_vault', { path: path.join(s.dir, 'vaults') })).text), !active);
    }
  });

  test('control: active, a new vault may be copied from it, and the folder is said', async () => {
    const s = await start({ arrange: local, active: true });
    const { text } = await s.call('plan_vault', { path: path.join(s.dir, 'vaults', 'new') });
    assert.ok(text.includes(FAMILY) && text.includes('maison'), text);
  });
});

describe('what the panel is told instead', () => {
  test('a binding that holds it is marked hidden, and gives nothing to write from', async () => {
    const s = await start();
    const onFile = JSON.parse((await s.call('list_vaults', { detail: 'full' })).text).workspaceBindingOnFile;
    assert.deepEqual(onFile, { hidden: true, digest: null, vault: null, also: [], aliases: 0, inheritedFrom: null, isInForce: true });
    // Turned on by another process, the router not told: the links are the same, but what is shown of them is not.
    for (const binding of [own(), own({ vault: FAMILY, also: [] })]) {
      const late = await start({ binding });
      const read = async () => JSON.parse((await late.call('list_vaults', { detail: 'full' })).text).workspaceBindingOnFile.isInForce;
      assert.equal(await read(), true);
      assert.equal(late.owner('activate', '--on', '--with-option').activeHere, true);
      assert.equal(await read(), false);
    }
    const active = await start({ active: true });
    const seen = JSON.parse((await active.call('list_vaults', { detail: 'full' })).text).workspaceBindingOnFile;
    assert.equal(seen.vault, 'work');
    assert.equal('hidden' in seen, false);
  });

  test('a paused family vault that is active here stays visible, to be resumed', async () => {
    const s = await start({ active: true, binding: { ...own(), alsoPaused: [FAMILY] } });
    assert.ok((await s.call('list_vaults', { detail: 'full' })).text.includes(FAMILY));
  });
});

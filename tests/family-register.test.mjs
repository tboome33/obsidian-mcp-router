// The family vault section (rubrique-vault-familial-conception, 2026-12-21):
// scripts/family-access.mjs `register-family` registers a vault by its REST
// address and designates it as the family vault in ONE write; its key comes
// from stdin only; the panel's transport rule (helpers/remote-vault-entry.mjs);
// and `status`'s per-vault place and listening address.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { run, readListen, vaultPlaces, Refusal } from '../scripts/family-access.mjs';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { hostPlace, transportProblem, remoteVaultEntryFromArgs } from '../src/helpers/remote-vault-entry.mjs';

// A made-up key, built in parts so that no secret scanner reads it as one.
const KEY = ['FIXTURE', 'KEY', '123'].join('-');

function fresh(body = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-reg-'));
  const configPath = path.join(home, 'config.json');
  const vaultDir = path.join(home, 'notes');
  const text = `${JSON.stringify({ portRegistry: { [vaultDir]: 27995 }, vaultNames: { [vaultDir]: 'notes' }, ...body }, null, 4)}\n`;
  fs.writeFileSync(configPath, text, { mode: 0o600 });
  return { home, configPath, text, vaultDir };
}
const readCfg = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const backups = (home) => fs.readdirSync(home).filter((f) => f.includes('.bak-family-'));
const register = (configPath, extra = [], key = KEY) =>
  run(['register-family', '--name', 'fam', ...extra], configPath, { stdin: () => `${key}\n` });

describe('the transport rule (panel and register-family)', () => {
  // One row of the design's table per case.
  const rows = [
    ['http://127.0.0.1:27123', null],
    ['https://127.0.0.1:27124', null],
    ['http://localhost:27123', null],
    ['https://[::1]:27124', null],
    ['https://10.8.0.10:27124', null],
    ['https://192.168.1.20:27124', null],
    ['https://172.16.0.5:27124', null],
    ['https://100.64.1.2:27124', null],
    ['http://10.8.0.10:27123', 'http-off-loopback'],
    ['http://192.168.1.20:27123', 'http-off-loopback'],
    ['https://8.8.8.8:27124', 'public'],
    ['https://172.32.0.1:27124', 'public'],
    ['https://vault.example.com', 'public'],
    ['not a url', 'invalid'],
  ];
  for (const [url, want] of rows) {
    test(`${url} → ${want ?? 'accepted'}`, () => assert.equal(transportProblem(url), want));
  }
  test('an octal-looking host is never private or loopback', () => {
    // The URL parser reads 010.0.0.1 as 8.0.0.1: judged on what it keeps.
    assert.equal(hostPlace('https://010.0.0.1:1'), 'public');
  });
});

describe('register-family', () => {
  test('registers AND designates in one write, with one backup of the prior bytes', () => {
    const { home, configPath, text } = fresh({ familyAccess: { vault: 'notes', allowWorkspaceActivation: true, activeWorkspaces: ['x'] } });
    const out = register(configPath, ['--base-url', 'https://10.8.0.10:27124', '--tls-insecure', '--expect-vault', 'notes']);
    const cfg = readCfg(configPath);
    assert.deepEqual(cfg.remoteVaults, [{ name: 'fam', baseUrl: 'https://10.8.0.10:27124', apiKey: KEY, tlsInsecure: true }]);
    assert.equal(cfg.familyAccess.vault, 'fam');
    // A new family vault: the activations given to the old one are gone.
    assert.deepEqual(cfg.familyAccess.activeWorkspaces, []);
    assert.equal(out.familyVault, 'fam');
    assert.equal(fs.readFileSync(out.backup, 'utf8'), text);
    assert.equal(backups(home).length, 1);
    // The answer never carries the key or the address.
    assert.ok(!JSON.stringify(out).includes(KEY));
    assert.ok(!JSON.stringify(out).includes('10.8.0.10'));
    assert.equal(out.places.fam, 'byAddress');
  });

  test('on this machine\'s loopback, HTTPS takes the plugin\'s certificate without the flag', () => {
    const { configPath } = fresh();
    register(configPath, ['--base-url', 'https://127.0.0.1:27124']);
    assert.equal(readCfg(configPath).remoteVaults[0].tlsInsecure, true);
  });

  test('--expect-vault and --expect-none together are refused, never one of them dropped', () => {
    const { configPath, text } = fresh();
    assert.throws(
      () => register(configPath, ['--base-url', 'https://10.8.0.10:27124', '--expect-vault', 'old', '--expect-none']),
      /cannot both be given/,
    );
    assert.equal(fs.readFileSync(configPath, 'utf8'), text);
  });

  test('the certificate is verified unless --tls-insecure is given', () => {
    const { configPath } = fresh();
    register(configPath, ['--base-url', 'https://192.168.1.20:27124']);
    assert.equal(readCfg(configPath).remoteVaults[0].tlsInsecure, false);
  });

  test('a refusal writes nothing at all: no entry, no designation, no backup', () => {
    const cases = [
      [['--base-url', 'http://10.8.0.10:27123'], /plain HTTP is accepted only on this machine/],
      [['--base-url', 'https://8.8.8.8:27124'], /private network/],
      [['--base-url', 'https://10.8.0.10:27124', '--expect-vault', 'other'], /changed since this was shown/],
    ];
    for (const [extra, why] of cases) {
      const { home, configPath, text } = fresh();
      assert.throws(() => register(configPath, extra), (err) => err instanceof Refusal && why.test(err.message));
      assert.equal(fs.readFileSync(configPath, 'utf8'), text);
      assert.equal(backups(home).length, 0);
    }
  });

  test('a name already registered, or designated, is refused and nothing is written', () => {
    for (const body of [
      { remoteVaults: [{ name: 'FAM', baseUrl: 'https://10.8.0.9:1', apiKey: 'other' }] },
      { familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] } },
      { disabledVaults: ['fam'] },
    ]) {
      const { home, configPath, text } = fresh(body);
      assert.throws(() => register(configPath, ['--base-url', 'https://10.8.0.10:27124']), Refusal);
      assert.equal(fs.readFileSync(configPath, 'utf8'), text);
      assert.equal(backups(home).length, 0);
    }
  });

  test('the key comes from stdin only: an empty stdin is refused, and no option takes a key', () => {
    const { configPath, text } = fresh();
    assert.throws(() => register(configPath, ['--base-url', 'https://10.8.0.10:27124'], ''), /apiKey/);
    assert.throws(
      () => run(['register-family', '--name', 'fam', '--base-url', 'https://10.8.0.10:27124', '--api-key', KEY], configPath),
      /unknown option/,
    );
    assert.equal(fs.readFileSync(configPath, 'utf8'), text);
  });

  test('a refusal message never quotes the key', () => {
    const { configPath } = fresh({ remoteVaults: [{ name: 'fam', baseUrl: 'https://10.8.0.9:1', apiKey: 'x' }] });
    assert.throws(() => register(configPath, ['--base-url', 'https://10.8.0.10:27124']), (err) => !err.message.includes(KEY));
  });

  test('the CLI reads the key from stdin', async () => {
    const { configPath } = fresh();
    const { spawnSync } = await import('node:child_process');
    const script = path.resolve('scripts/family-access.mjs');
    const ran = spawnSync(process.execPath, [script, 'register-family', '--name', 'fam', '--base-url', 'https://10.8.0.10:27124'], {
      input: `${KEY}\n`,
      encoding: 'utf8',
      env: { ...process.env, OBSIDIAN_ROUTER_CONFIG: configPath, OBSIDIAN_ROUTER_CONFIG_PATH: configPath },
    });
    const out = JSON.parse(ran.stdout.trim());
    // Run against the config the environment names: when the script's config
    // resolution ignores both names, it says so rather than passing.
    if (out.error && /cannot read the router config/.test(out.error)) {
      assert.fail(`the script did not read the test config: ${out.error}`);
    }
    assert.equal(ran.status, 0, ran.stdout);
    assert.equal(readCfg(configPath).remoteVaults[0].apiKey, KEY);
  });
});

describe('status: where each vault is, and what it listens on', () => {
  const file = (bindingHost) => () => JSON.stringify(bindingHost === undefined ? { apiKey: 'S' } : { apiKey: 'S', bindingHost });
  test('the four listening summaries, and nothing else of the file', () => {
    assert.deepEqual(readListen('/v', file('127.0.0.1')), { kind: 'loopback' });
    assert.deepEqual(readListen('/v', file('0.0.0.0')), { kind: 'all' });
    assert.deepEqual(readListen('/v', file('10.8.0.10')), { kind: 'one', address: '10.8.0.10' });
    assert.deepEqual(readListen('/v', file(undefined)), { kind: 'unknown' });
    assert.deepEqual(readListen('/v', file('my-host; rm')), { kind: 'unknown' });
    assert.deepEqual(readListen('/v', () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); }), { kind: 'unknown' });
    assert.deepEqual(readListen('/v', () => '{not json'), { kind: 'unknown' });
  });
  test('folders and loopback addresses are on this machine; other addresses are by address', () => {
    const cfg = {
      portRegistry: { '/vaults/a': 27124, '/vaults/b': 27125 },
      vaultNames: { '/vaults/a': 'a', '/vaults/b': 'b' },
      remoteVaults: [
        { name: 'loop', baseUrl: 'https://127.0.0.1:27130', apiKey: 'k' },
        { name: 'far', baseUrl: 'https://10.8.0.1:27180', apiKey: 'k' },
      ],
      familyAccess: { vault: 'a', allowWorkspaceActivation: false, activeWorkspaces: [] },
    };
    const reads = [];
    const { places, listen } = vaultPlaces(cfg, (p) => { reads.push(p); return file('0.0.0.0')(); });
    assert.deepEqual({ ...places }, { a: 'thisMachine', b: 'thisMachine', loop: 'thisMachine', far: 'byAddress' });
    // Only the family vault's settings file is read, and only its summary kept.
    assert.deepEqual({ ...listen }, { a: { kind: 'all' } });
    assert.equal(reads.length, 1);
  });

  test('a vault named like an Object property is classed like any other', () => {
    const cfg = {
      remoteVaults: [
        { name: 'constructor', baseUrl: 'https://127.0.0.1:27130', apiKey: 'k' },
        { name: '__proto__', baseUrl: 'https://10.8.0.1:27180', apiKey: 'k' },
        { name: 'toString', baseUrl: 'https://10.8.0.2:27180', apiKey: 'k' },
      ],
    };
    const { places } = vaultPlaces(cfg);
    assert.equal(places.constructor, 'thisMachine');
    assert.equal(places.toString, 'byAddress');
    assert.ok(Object.hasOwn(places, '__proto__'));
    assert.equal(Object.getOwnPropertyDescriptor(places, '__proto__').value, 'byAddress');
  });
});

describe('the shared entry rule', () => {
  test('the MCP tool and register-family build the same entry', () => {
    const a = remoteVaultEntryFromArgs({ name: 'x', baseUrl: 'https://10.8.0.1:1/', apiKey: 'k', tlsInsecure: true }).entry;
    const b = remoteVaultEntryFromArgs({ name: 'x', baseUrl: 'https://10.8.0.1:1', apiKey: 'k', tlsInsecure: true }, 'register-family').entry;
    assert.deepEqual(a, b);
    assert.deepEqual(a, { name: 'x', baseUrl: 'https://10.8.0.1:1', apiKey: 'k', tlsInsecure: true });
  });
  test('the deployment check comes before the optional fields, as it did in the tool', () => {
    const before = process.env.OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK;
    process.env.OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK = '1';
    try {
      assert.throws(
        () => remoteVaultEntryFromArgs({ name: 'x', baseUrl: 'https://8.8.8.8:1', apiKey: 'k', insecurePort: 0 }),
        /OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK is enabled/,
      );
    } finally {
      if (before === undefined) delete process.env.OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK;
      else process.env.OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK = before;
    }
  });
});

describe('status never resolves another vault folder on disk', () => {
  test('only the family vault folders are resolved; its other names are still found', async () => {
    const { familyNamesInConfig, withOpenVault } = await import('../src/helpers/family-access.mjs');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omr-family-walk-'));
    const fam = path.join(root, 'fam');
    const other = path.join(root, 'other');
    fs.mkdirSync(fam);
    fs.mkdirSync(other);
    const cfg = {
      portRegistry: { [fam]: 27124, [other]: 27125 },
      vaultNames: { [fam]: 'fam', [other]: 'other' },
      remoteVaults: [
        // Another name of the family vault: its folder written as the family's.
        { name: 'fam-remote', baseUrl: 'https://10.8.0.10:27124', apiKey: 'k', localPath: fam },
        { name: 'far', baseUrl: 'https://10.8.0.11:27124', apiKey: 'k' },
      ],
      familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] },
    };
    const real = fs.realpathSync.native;
    const resolved = [];
    fs.realpathSync.native = (p, ...rest) => { resolved.push(path.resolve(p)); return real(p, ...rest); };
    let names;
    try {
      names = familyNamesInConfig(cfg, ['fam', 'other', 'fam-remote', 'far']);
    } finally {
      fs.realpathSync.native = real;
    }
    assert.deepEqual(names, ['fam', 'fam-remote']);
    assert.ok(resolved.length > 0, 'the family folder is resolved');
    assert.deepEqual([...new Set(resolved)], [path.resolve(fam)]);
    // The writer keeps the full check: the other name is refused as an open vault.
    assert.throws(() => withOpenVault(cfg, 'fam-remote', true), /family vault cannot be an open vault/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('the script status resolves only the family folder, and names its other names', async () => {
    const { status } = await import('../scripts/family-access.mjs');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omr-family-status-'));
    const fam = path.join(root, 'fam');
    const others = ['b', 'c', 'd'].map((n) => path.join(root, n));
    for (const d of [fam, ...others]) fs.mkdirSync(d);
    const cfg = {
      portRegistry: Object.fromEntries([fam, ...others].map((d, i) => [d, 27124 + i])),
      vaultNames: Object.fromEntries([[fam, 'fam'], ...others.map((d) => [d, path.basename(d)])]),
      remoteVaults: [{ name: 'fam-remote', baseUrl: 'https://10.8.0.10:27124', apiKey: 'k', localPath: fam }],
      familyAccess: { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] },
    };
    const real = fs.realpathSync.native;
    const resolved = [];
    fs.realpathSync.native = (q, ...rest) => { resolved.push(path.resolve(q)); return real(q, ...rest); };
    let out;
    try {
      out = status(cfg, null, () => '{}');
    } finally {
      fs.realpathSync.native = real;
    }
    assert.deepEqual(out.familyNames, ['fam', 'fam-remote']);
    assert.deepEqual([...new Set(resolved)], [path.resolve(fam)]);
    // Known by the http port the config keeps alone: a write about its link is refused, so it is told here too.
    const byPort = { ...cfg, portRegistry: { ...cfg.portRegistry, [fam]: { https: 27124, http: 27999 } }, remoteVaults: [...cfg.remoteVaults, { name: 'by-port', baseUrl: 'http://127.0.0.1:27999', apiKey: 'k' }] };
    assert.deepEqual(status(byPort, null, () => '{}').familyNames, ['by-port', 'fam', 'fam-remote']);
    fs.rmSync(root, { recursive: true, force: true });
  });

  // The cases Codex asked for (2026-12-22): written vs resolved identity.
  async function counted(fn) {
    const real = fs.realpathSync.native;
    const resolved = [];
    fs.realpathSync.native = (q, ...rest) => { resolved.push(path.resolve(q)); return real(q, ...rest); };
    try { return { value: await fn(), resolved: [...new Set(resolved)] }; } finally { fs.realpathSync.native = real; }
  }
  function tree() {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'omr-family-id-')));
    const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d); return d; };
    return { root, dir, done: () => fs.rmSync(root, { recursive: true, force: true }) };
  }
  const access = { vault: 'fam', allowWorkspaceActivation: false, activeWorkspaces: [] };

  test('a family folder that is a link: a name written as its target is found', async () => {
    const { familyNamesInConfig } = await import('../src/helpers/family-access.mjs');
    const t = tree();
    const target = t.dir('target');
    const link = path.join(t.root, 'fam-link');
    fs.symlinkSync(target, link, 'junction');
    const cfg = {
      portRegistry: { [link]: 27124 },
      vaultNames: { [link]: 'fam' },
      remoteVaults: [{ name: 'by-target', baseUrl: 'https://10.8.0.10:27199', apiKey: 'k', localPath: target }],
      familyAccess: access,
    };
    const { value } = await counted(() => familyNamesInConfig(cfg, ['fam', 'by-target']));
    assert.deepEqual(value, ['by-target', 'fam']);
    t.done();
  });

  test('another name whose folder is a link to the family folder: not shown, but refused and closed', async () => {
    const { familyNamesInConfig, withOpenVault, familyVaultBlocked } = await import('../src/helpers/family-access.mjs');
    const t = tree();
    const fam = t.dir('fam');
    const link = path.join(t.root, 'alias-link');
    fs.symlinkSync(fam, link, 'junction');
    const cfg = {
      portRegistry: { [fam]: 27124 },
      vaultNames: { [fam]: 'fam' },
      remoteVaults: [{ name: 'alias', baseUrl: 'https://10.8.0.10:27199', apiKey: 'k', localPath: link }],
      familyAccess: access,
    };
    const { value, resolved } = await counted(() => familyNamesInConfig(cfg, ['fam', 'alias']));
    assert.deepEqual(value, ['fam']);
    assert.ok(!resolved.includes(path.resolve(link)));
    assert.throws(() => withOpenVault(cfg, 'alias', true), /family vault cannot be an open vault/);
    assert.equal(familyVaultBlocked(cfg, t.root, { vaultName: 'alias' }), true);
    t.done();
  });

  test('a name sharing only the REST address is found, with no folder resolved for it', async () => {
    const { familyNamesInConfig } = await import('../src/helpers/family-access.mjs');
    const cfg = {
      remoteVaults: [
        { name: 'fam', baseUrl: 'https://10.8.0.10:27124', apiKey: 'k' },
        { name: 'same-address', baseUrl: 'https://10.8.0.10:27124/', apiKey: 'k' },
        { name: 'unrelated', baseUrl: 'https://10.8.0.11:27124', apiKey: 'k', localPath: path.join(os.tmpdir(), 'omr-unrelated-folder') },
      ],
      familyAccess: access,
    };
    const { value, resolved } = await counted(() => familyNamesInConfig(cfg, ['fam', 'same-address', 'unrelated']));
    assert.deepEqual(value, ['fam', 'same-address']);
    assert.deepEqual(resolved, []);
  });

  test('a config whose only name is the family vault resolves nothing', async () => {
    const { familyNamesInConfig } = await import('../src/helpers/family-access.mjs');
    const cfg = {
      remoteVaults: [{ name: 'fam', baseUrl: 'https://10.8.0.10:27124', apiKey: 'k', localPath: path.join(os.tmpdir(), 'omr-fam-folder') }],
      familyAccess: access,
    };
    const { value, resolved } = await counted(() => familyNamesInConfig(cfg, ['fam']));
    assert.deepEqual(value, ['fam']);
    assert.deepEqual(resolved, []);
  });
});

describe('one script, one write', () => {
  const file = (t, more = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fam-open-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const at = path.join(dir, 'config.json');
    const remote = (name, port, extra) => ({ name, baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', ...extra });
    fs.writeFileSync(at, JSON.stringify({
      openVaults: ['off'], portRegistry: { [path.join(dir, 'work')]: { https: 41124, http: 41123 } }, vaultNames: { [path.join(dir, 'work')]: 'work' },
      remoteVaults: [remote('famille', 41123), remote('off', 41200, { enabled: false }), remote('plain', 41300)],
      familyAccess: { vault: 'famille', allowWorkspaceActivation: false, activeWorkspaces: [], sessionJournal: false }, ...more,
    }));
    return { at, here: path.join(dir, 'ici'), other: path.join(dir, 'autre') };
  };

  test('opened to all: not one turned off, nor another name of the family vault told by the port kept for it; taken out in any case', (t) => {
    const { at, here } = file(t);
    assert.deepEqual(run(['status', '--workspace', here], at).openable, ['plain']);
    for (const name of ['work', 'off']) assert.throws(() => run(['open', '--vault', name, '--on'], at), /cannot be an open vault/, name);
    assert.deepEqual(run(['open', '--vault', 'plain', '--on'], at).openVaults, ['off', 'plain']);
    assert.deepEqual(run(['open', '--vault', 'off', '--off'], at).openVaults, ['plain']);
    assert.throws(() => run(['open', '--vault', 'plain', '--on'], file(t, { familyAccess: 'famille' }).at), /malformed/);
  });

  test('another name told only by going from one port to the next: neither opened to all, nor chosen as the family vault', (t) => {
    const { at } = file(t);
    const dir = path.dirname(at);
    // Another vault of this computer serves at the family's address; the config still holds its former port, where a third one stands.
    const plugin = path.join(dir, 'grange', '.obsidian', 'plugins', 'obsidian-local-rest-api');
    fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port: 45100, insecurePort: 46100, enableInsecureServer: true, apiKey: 'fictional' }));
    const cfg = readCfg(at);
    Object.assign(cfg, { portRegistry: { [path.join(dir, 'grange')]: { https: 45111, http: 46111 } }, vaultNames: { [path.join(dir, 'grange')]: 'grange' }, openVaults: [] });
    cfg.remoteVaults = [['famille', 46100], ['second', 46111], ['plain', 41300]].map(([name, port]) => ({ name, baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k' }));
    cfg.familyAccess.activeWorkspaces = ['un-autre-projet'];
    fs.writeFileSync(at, JSON.stringify(cfg));
    for (const name of ['grange', 'second']) {
      assert.throws(() => run(['open', '--vault', name, '--on'], at), /cannot be an open vault/, name);
      assert.throws(() => run(['family', '--vault', name], at), /another name of the family vault/, name);
    }
    assert.deepEqual(readCfg(at), cfg);
    assert.deepEqual(run(['open', '--vault', 'plain', '--on'], at).openVaults, ['plain']);
  });

  test('a vault open to all that is another name of the one chosen as the family vault: taken off the list, and not open again with the next one', (t) => {
    for (const isRegistered of [false, true]) {
      const { at } = file(t, { familyAccess: undefined });
      const dir = path.dirname(at);
      const plugin = path.join(dir, 'grange', '.obsidian', 'plugins', 'obsidian-local-rest-api');
      fs.mkdirSync(plugin, { recursive: true });
      fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port: 45100, insecurePort: 46100, enableInsecureServer: true, apiKey: 'fictional' }));
      const cfg = readCfg(at);
      Object.assign(cfg, { portRegistry: { [path.join(dir, 'grange')]: { https: 45111, http: 46111 } }, vaultNames: { [path.join(dir, 'grange')]: 'grange' } });
      // By the port read in the vault, and by the one the config keeps.
      cfg.remoteVaults = [['miroir', 46100], ['ancien', 46111], ['plain', 41300], ['autre', 41400]].map(([name, port]) => ({ name, baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k' }));
      cfg.openVaults = ['miroir', 'plain', 'ancien'];
      fs.writeFileSync(at, JSON.stringify(cfg));
      if (isRegistered) run(['register-family', '--name', 'nouveau', '--base-url', 'https://127.0.0.1:45100'], at, { stdin: () => 'fictional' });
      else run(['family', '--vault', 'grange'], at);
      assert.deepEqual(readCfg(at).openVaults, ['plain'], String(isRegistered));
      assert.deepEqual(run(['family', '--vault', 'autre'], at).openVaults, ['plain']);
    }
  });

  test('chosen and activated here: both, for this workspace alone, and the earlier vault was turned on nowhere else', (t) => {
    const { at, here, other } = file(t);
    run(['activate', '--workspace', other, '--on', '--with-option'], at);
    const said = run(['family', '--vault', 'plain', '--activate', '--workspace', here, '--expect-vault', 'famille'], at);
    assert.deepEqual([said.familyVault, said.activeHere, said.activeWorkspaceCount], ['plain', true, 1]);
    assert.equal(run(['status', '--workspace', other], at).activeHere, false);
    // Without the word, chosen only.
    assert.equal(run(['family', '--vault', 'famille', '--workspace', here], at).activeHere, false);
    const before = fs.readFileSync(at, 'utf8');
    assert.throws(() => run(['family', '--none', '--activate', '--workspace', here], at), /goes with --vault/);
    assert.throws(() => run(['family', '--vault', 'plain', '--activate'], at), /--workspace <dir> is required/);
    assert.throws(() => run(['family', '--vault', 'plain', '--activate', '--workspace', here, '--expect-none'], at), /changed since/);
    assert.equal(fs.readFileSync(at, 'utf8'), before);
  });

  test('a yes given about a vault, a link or a setting that moved since writes nothing', (t) => {
    const moves = {
      'nothing moved': [() => {}, true],
      'the name now leads to another vault': [(cfg) => { cfg.remoteVaults[2].baseUrl = 'http://127.0.0.1:41301'; }, false],
      'the workspace is linked otherwise': [(cfg, here) => { cfg.workspaceBindings = { [canonicalWorkspaceKey(here)]: { vault: 'work' } }; }, false],
      'the switch was turned': [(cfg) => { cfg.familyAccess.allowWorkspaceActivation = true; }, false],
      'the family vault itself is another one': [(cfg) => { cfg.remoteVaults[0].baseUrl = 'http://127.0.0.1:41999'; }, false],
      'a vault known by a word of the settings moved': [(cfg) => { cfg.vaultsById = { apiKey: { path: path.resolve('/v/b') } }; }, false, { vaultsById: { apiKey: { path: path.resolve('/v/a') } } }],
      'the name is now that of the other entry': [(cfg) => { cfg.remoteVaults[2].enabled = false; cfg.remoteVaults[3].enabled = true; }, false],
      'its settings were emptied': [(cfg) => { cfg.familyAccess = null; }, false],
      'another project was linked': [(cfg, here) => { cfg.workspaceBindings = { [canonicalWorkspaceKey(`${here}-autre`)]: { vault: 'work' } }; }, true],
      'the settings of the family were not there, and are empty now': [(cfg) => { cfg.familyAccess = null; }, false, { familyAccess: undefined }],
    };
    const twice = (at) => { const cfg = readCfg(at); cfg.remoteVaults.push({ name: 'plain', baseUrl: 'http://127.0.0.1:41302', apiKey: 'k', enabled: false }); fs.writeFileSync(at, JSON.stringify(cfg)); };
    for (const [name, [move, isDone, more]] of Object.entries(moves)) {
      for (const args of [['family', '--vault', 'plain', '--activate'], ['open', '--vault', 'plain', '--on']]) {
        const { at, here } = file(t, more);
        twice(at);
        const { seal } = run(['status', '--workspace', here], at);
        const cfg = readCfg(at);
        move(cfg, here);
        fs.writeFileSync(at, JSON.stringify(cfg));
        const answer = () => run([...args, '--workspace', here, '--expect-seal', seal], at);
        if (isDone) { answer(); continue; }
        assert.throws(answer, /changed since this was shown/, `${name}: ${args[0]}`);
        assert.deepEqual(readCfg(at), cfg);
      }
    }
    const { at, here, other } = file(t);
    const linkedAs = readCfg(at);
    linkedAs.workspaceBindings = { [canonicalWorkspaceKey(here)]: { vault: 'famille', also: ['plain', 'work'], alsoPaused: ['plain'], locked: true } };
    const told = (cfg, where) => { fs.writeFileSync(at, JSON.stringify(cfg)); const s = run(['status', '--workspace', where], at); return [s.pausedHere, s.isLimitedHere, s.primaryHere]; };
    const was = readCfg(at);
    assert.deepEqual([told(linkedAs, here), told(linkedAs, other), told(was, here)], [[['plain'], true, null], [[], false, null], [[], false, null]]);
    // The primary is told, but where it is the family vault not active here.
    const named = structuredClone(linkedAs);
    Object.assign(Object.values(named.workspaceBindings)[0], { vault: 'work', also: ['famille', 'plain'] });
    assert.deepEqual([told(named, here), told(was, here)], [[['plain'], true, 'work'], [[], false, null]]);
    // The same links in another workspace are another question.
    assert.equal(typeof run(['status', '--workspace', here], at).binding, 'string');
    assert.notEqual(run(['status', '--workspace', other], at).seal, run(['status', '--workspace', here], at).seal);
    run(['activate', '--workspace', here, '--on', '--with-option'], at);
    const { seal } = run(['status', '--workspace', here], at);
    const cfg = readCfg(at);
    cfg.remoteVaults[0].baseUrl = 'http://127.0.0.1:41999';
    fs.writeFileSync(at, JSON.stringify(cfg));
    for (const way of [['--on', '--with-option'], ['--off']]) assert.throws(() => run(['activate', '--workspace', here, ...way, '--expect-seal', seal], at), /changed since this was shown/);
  });

  test('an entry the router skips, without its address or its key, is not one to open', (t) => {
    const { at, here } = file(t, { remoteVaults: [{ name: 'sans-cle', baseUrl: 'http://127.0.0.1:41400' }, { name: 'sans-adresse', apiKey: 'k' }, { name: 'plain', baseUrl: 'http://127.0.0.1:41300', apiKey: 'k' }] });
    assert.deepEqual(run(['status', '--workspace', here], at).openable.filter((n) => n !== 'work'), ['plain']);
    assert.throws(() => run(['open', '--vault', 'sans-cle', '--on'], at), /cannot be an open vault/);
  });
});

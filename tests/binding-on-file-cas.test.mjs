/**
 * v0.101.0 — `list_vaults.workspaceBindingOnFile` + `ifBindingDigest`: a
 * compare-and-set on the workspace binding.
 *
 * The vault panel rewrites the binding from a button: it reads the entry,
 * computes a new `also`, writes `{ vault, also }`. Without a precondition, a
 * sibling session that changed the entry between that read and the write was
 * overwritten in silence (Codex, review, round 3). The precondition
 * already existed for the repair calls (`ifBindingDigest`, checked inside the
 * config write lock); what was missing was a READ that hands out the digest
 * together with the values it was taken on. `bindingOnFile` is that read, and
 * these tests drive it against the real tool, through the same seams
 * workspace-binding-tool.test.mjs uses: nothing here touches a real config.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { bindingOnFile } from '../src/tools/list-vaults.mjs';
import { confirmWorkspaceBinding } from '../src/tools/workspace-binding.mjs';
import { vaultMarks } from '../src/helpers/vault-slug.mjs';
import { familyAccessForRegistry, familyIdentityCandidates } from '../src/helpers/family-access.mjs';
import { isVaultReachable, writeTierFor } from '../src/helpers/vault-reach.mjs';
import { canonicalWorkspaceKey, readBinding, WORKSPACE_BINDINGS_KEY } from '../src/helpers/workspace-bindings.mjs';

const CWD = process.cwd();
const CONFIG_PATH = path.join('/cfg', 'config.json');

const registry = () => ({
  configPath: CONFIG_PATH,
  vaults: [
    { name: 'notes', type: 'local', path: '/v/Notes' },
    { name: 'work', type: 'local', path: '/v/Work' },
    { name: 'ref', type: 'local', path: '/v/Ref' },
  ],
});

/** A config file held in memory: the tool and `bindingOnFile` read the same object. */
function disk(binding) {
  const file = {
    config: {
      portRegistry: { '/v/Notes': 27124, '/v/Work': 27125, '/v/Ref': 27126 },
      ...(binding ? { [WORKSPACE_BINDINGS_KEY]: { [canonicalWorkspaceKey(CWD)]: binding } } : {}),
    },
    writes: 0,
  };
  const readFile = () => JSON.stringify(file.config);
  const seam = {
    cwd: CWD,
    readFile,
    writeFile: (_p, c) => {
      file.config = JSON.parse(c);
      file.writes += 1;
    },
    ping: async () => ({ online: true, identity: 'confirmed' }),
    launch: () => ({ launched: false, uri: null, reason: 'test' }),
  };
  // A sibling session's own write, straight into the file.
  const sibling = (next) => {
    file.config = { ...file.config, [WORKSPACE_BINDINGS_KEY]: { [canonicalWorkspaceKey(CWD)]: next } };
  };

  return { file, seam, read: () => bindingOnFile(CONFIG_PATH, { cwd: CWD, readFile }), sibling };
}

const BOUND = { vault: 'notes', also: ['work'], locked: false, confirmedVia: 'tool' };

describe('bindingOnFile — the entry as the file holds it, read once', () => {
  test('a bound workspace: its vault, its also, and a digest', () => {
    const { read } = disk(BOUND);
    const onFile = read();
    assert.equal(onFile.vault, 'notes');
    assert.deepEqual(onFile.also, ['work']);
    assert.match(onFile.digest, /^[0-9a-f]{64}$/);
  });

  test('an unbound workspace still has a digest: "still unbound" is a precondition too', () => {
    const { read } = disk(null);
    const onFile = read();
    assert.equal(onFile.vault, null);
    assert.deepEqual(onFile.also, []);
    assert.match(onFile.digest, /^[0-9a-f]{64}$/);
    assert.notEqual(onFile.digest, disk(BOUND).read().digest);
  });

  test('the digest moves with the entry', () => {
    const { read, sibling } = disk(BOUND);
    const before = read().digest;
    sibling({ ...BOUND, also: [] });
    assert.notEqual(read().digest, before);
  });

  test('other stored spellings of the workspace are counted, since the digest does not cover them', () => {
    const { read } = disk(BOUND);
    assert.equal(read().aliases, 0);
    // A hand edit: the same directory once more, under a non-canonical spelling.
    const key = canonicalWorkspaceKey(CWD);
    const alias = `${key}${path.sep}`;
    assert.notEqual(alias, key);
    assert.equal(canonicalWorkspaceKey(alias), key, 'the fixture must spell the SAME workspace');
    const readFile = () => JSON.stringify({ [WORKSPACE_BINDINGS_KEY]: { [key]: BOUND, [alias]: { ...BOUND, also: [] } } });
    assert.equal(bindingOnFile(CONFIG_PATH, { cwd: CWD, readFile }).aliases, 1);
  });

  test('says whether the router applies what the file holds', () => {
    const { config } = disk(BOUND).file;
    const readFile = () => JSON.stringify(config);
    const held = readBinding(config, CWD);
    const inForce = (live, more = {}) => bindingOnFile(CONFIG_PATH, { cwd: CWD, readFile, live, ...more }).isInForce;
    assert.deepEqual([held, { ...held, also: [...held.also].reverse(), alsoPaused: [], searchScope: 'ask', confirmedAt: 'later' }].map((b) => inForce(b)), [true, true]);
    for (const older of [null, { ...held, vault: 'autre' }, { ...held, also: [] }, { ...held, alsoPaused: held.also }, { ...held, alsoLocked: held.also }, { ...held, alsoWritable: held.also }, { ...held, primaryTier: { vault: held.vault, mode: 'soft' } }, { ...held, searchScope: 'auto' }, { ...held, locked: !held.locked }]) {
      assert.equal(inForce(older), false, JSON.stringify(older));
    }
    assert.equal(inForce(null, { readFile: () => '{}' }), true, 'no binding on either side');
    assert.equal('isInForce' in bindingOnFile(CONFIG_PATH, { cwd: CWD, readFile }), false);
  });

  test('no config path, or a file that cannot be read: null, never a throw', () => {
    assert.equal(bindingOnFile(undefined), null);
    assert.equal(bindingOnFile(CONFIG_PATH, { cwd: CWD, readFile: () => { throw new Error('ENOENT'); } }), null);
    assert.equal(bindingOnFile(CONFIG_PATH, { cwd: CWD, readFile: () => '{not json' }), null);
  });
});

describe('workspaceBindingOnFile.digest as ifBindingDigest — a compare-and-set', () => {
  test('nobody changed the entry: the write computed from it lands', async () => {
    const { file, seam, read } = disk(BOUND);
    const onFile = read();
    await confirmWorkspaceBinding(
      registry(),
      { vault: onFile.vault, also: [...onFile.also, 'ref'], ifBindingDigest: onFile.digest },
      seam,
    );
    assert.equal(file.writes, 1);
    assert.deepEqual(readBinding(file.config, CWD).also, ['work', 'ref']);
  });

  test('a write returns the entry it left, digest included — the next edit needs no re-read', async () => {
    const { seam, read, sibling } = disk(BOUND);
    const first = read();
    const r = await confirmWorkspaceBinding(
      registry(),
      { vault: first.vault, also: [...first.also, 'ref'], ifBindingDigest: first.digest },
      seam,
    );
    // Exactly what a fresh read of the file gives now.
    assert.deepEqual(r.workspaceBindingOnFile, read());
    // And it is a working precondition for the next edit…
    await confirmWorkspaceBinding(
      registry(),
      { vault: 'notes', also: ['ref'], ifBindingDigest: r.workspaceBindingOnFile.digest },
      seam,
    );
    assert.deepEqual(readBinding(seam.readFile() && JSON.parse(seam.readFile()), CWD).also, ['ref']);
    // …that still refuses once a sibling moved the entry.
    const stale = read().digest;
    sibling({ ...BOUND, also: [] });
    await assert.rejects(
      confirmWorkspaceBinding(registry(), { vault: 'notes', also: ['work'], ifBindingDigest: stale }, seam),
      /binding entry now differs/,
    );
  });

  test('a sibling changed the entry after the read: refused, and its work survives', async () => {
    const { file, seam, read, sibling } = disk(BOUND);
    const onFile = read();
    // Between the panel's read and its write, another session drops `work`
    // and locks the workspace.
    sibling({ ...BOUND, also: [], locked: true });
    await assert.rejects(
      confirmWorkspaceBinding(
        registry(),
        { vault: onFile.vault, also: [...onFile.also, 'ref'], ifBindingDigest: onFile.digest },
        seam,
      ),
      /binding entry now differs/,
    );
    assert.equal(file.writes, 0);
    const kept = readBinding(file.config, CWD);
    assert.deepEqual(kept.also, []);
    assert.equal(kept.locked, true);
  });

  test('ifNoOtherSpellings: an alias added after the read refuses the write, the digest alone does not', async () => {
    const key = canonicalWorkspaceKey(CWD)
    const alias = `${key}${path.sep}`
    const addAlias = (file) => {
      file.config = {
        ...file.config,
        [WORKSPACE_BINDINGS_KEY]: { ...file.config[WORKSPACE_BINDINGS_KEY], [alias]: { ...BOUND, also: ['ref'] } },
      }
    }

    // With the flag: refused inside the lock, the hand-edited spelling kept.
    const guarded = disk(BOUND)
    const onFile = guarded.read()
    addAlias(guarded.file)
    assert.equal(guarded.read().digest, onFile.digest, 'the selected entry did not move: the digest alone cannot see it');
    await assert.rejects(
      confirmWorkspaceBinding(
        registry(),
        { vault: 'notes', also: ['work'], ifBindingDigest: onFile.digest, ifNoOtherSpellings: true },
        guarded.seam,
      ),
      /several spellings[\s\S]*NO BINDING WAS WRITTEN/,
    );
    assert.equal(guarded.file.writes, 0);
    assert.ok(alias in guarded.file.config[WORKSPACE_BINDINGS_KEY]);

    // Without it (a repair spelled by a diagnostic): the write collapses the spellings, as before.
    const plain = disk(BOUND)
    const before = plain.read()
    addAlias(plain.file)
    await confirmWorkspaceBinding(registry(), { vault: 'notes', also: ['work'], ifBindingDigest: before.digest }, plain.seam);
    assert.equal(plain.file.writes, 1);
    assert.equal(alias in plain.file.config[WORKSPACE_BINDINGS_KEY], false);
  });

  test('ifAddedTier: an added vault whose rights for the whole computer moved is not linked; one kept is no matter', async () => {
    for (const [lists, tier, isDone] of [[{}, 'soft', true], [{}, 'locked', false], [{ alsoLocked: ['work'] }, 'locked', true], [{ alsoLocked: ['work'] }, 'soft', false],
      [{ alsoWritable: ['work'] }, 'soft', false], [{ alsoWritable: ['ref'] }, 'soft', true],
      [{ alsoWritable: ['work'] }, 'writable', true], [{}, 'writable', false], [{ alsoLocked: ['work'], alsoWritable: ['work'] }, 'writable', false]]) {
      const { file, seam, read } = disk({ ...BOUND, also: ['ref'] });
      const digest = read().digest;
      file.config = { ...file.config, ...lists };
      const go = confirmWorkspaceBinding({ ...registry(), ...lists }, { vault: 'notes', also: ['ref', 'work'], ifBindingDigest: digest, ifAddedTier: tier }, seam);
      if (isDone) await go; else await assert.rejects(go, /for an added vault now differ/);
      assert.equal(file.writes, isDone ? 1 : 0, JSON.stringify([lists, tier]));
    }
    // Read only on file, still writable for a router that has not read it again.
    const late = disk({ ...BOUND, also: ['ref'] });
    const digest = late.read().digest;
    late.file.config = { ...late.file.config, alsoLocked: ['work'] };
    await assert.rejects(confirmWorkspaceBinding({ ...registry(), alsoWritable: ['work'] }, { vault: 'notes', also: ['ref', 'work'], ifBindingDigest: digest, ifAddedTier: 'locked' }, late.seam), /reload the router/);
    assert.equal(late.file.writes, 0);
    const { seam } = disk(BOUND);
    await assert.rejects(confirmWorkspaceBinding(registry(), { vault: 'notes', ifAddedTier: 'soft' }, seam), /goes with `ifBindingDigest`/);
  });

  test('primaryMode: goes with another primary only; the rights of the one in place are not widened by it', async () => {
    for (const tier of [{ primaryTier: { vault: 'notes', mode: 'locked' } }, {}]) {
      const { file, seam, read } = disk({ ...BOUND, ...tier });
      const before = JSON.stringify(file.config);
      for (const primaryMode of ['writable', 'soft']) {
        await assert.rejects(confirmWorkspaceBinding(registry(), { vault: 'notes', also: ['work'], ifBindingDigest: read().digest, primaryMode }, seam), /another primary[\s\S]*NO BINDING WAS WRITTEN/);
      }
      assert.equal(file.writes, 0);
      assert.equal(JSON.stringify(file.config), before);
    }
    const { file, seam, read } = disk(BOUND);
    await confirmWorkspaceBinding(registry(), { vault: 'ref', also: ['work'], ifBindingDigest: read().digest, primaryMode: 'soft' }, seam);
    assert.equal(file.writes, 1);
    // A secondary made the primary: the answer says the rights it was given.
    for (const [primaryMode, says, never] of [['soft', /asked about before each write/, /this primary is read-write/], ['writable', /this primary is read-write/, /asked about before each write/]]) {
      const moved = disk({ ...BOUND, alsoWritable: ['work'] });
      const told = JSON.stringify(await confirmWorkspaceBinding(registry(), { vault: 'work', also: [], ifBindingDigest: moved.read().digest, primaryMode }, moved.seam));
      assert.match(told, says);
      assert.doesNotMatch(told, never);
    }
  });

  test('ifVaultMarks: a name given to another vault since is not linked, be it at another address, in another folder, or here instead of there', async () => {
    const { file, seam, read } = disk(BOUND);
    const at = (baseUrl) => ({ ...file.config, remoteVaults: [{ name: 'loin', baseUrl, apiKey: 'inventee' }] });
    file.config = at('https://10.0.0.5:27124');
    const known = { ...registry(), vaults: [...registry().vaults, { name: 'loin', type: 'remote', baseUrl: 'https://10.0.0.5:27124' }] };
    const shown = vaultMarks(file.config);
    const ask = (also, ifVaultMarks) => confirmWorkspaceBinding(known, { vault: 'notes', also, ifBindingDigest: read().digest, ifVaultMarks }, seam);
    const moved = /another vault than the one shown[\s\S]*NO BINDING WAS WRITTEN/;
    await assert.rejects(ask(['work', 'loin'], { loin: vaultMarks(at('https://10.0.0.5:27125')).loin }), moved);
    await assert.rejects(ask(['work', 'loin'], { loin: shown.work }), moved);
    await assert.rejects(ask(['work'], []), /`ifVaultMarks` is/);
    // Another vault put in the same folder is registered under another identity.
    const [one, other] = ['1', '2'].map((n) => vaultMarks({ vaultsById: { [`0000000${n}-0000-4000-8000-000000000000`]: { path: '/v/Work', ports: {} } }, vaultNames: { '/v/Work': 'work' } }).work);
    assert.notEqual(one, other);
    await assert.rejects(ask(['work', 'loin'], { work: shown.loin }), moved);
    await assert.rejects(ask(['work', 'loin'], { constructor: shown.loin }), moved);
    // Of a vault out of this change, nothing is told: right or wrong, its mark gets the same answer.
    for (const mark of [shown.loin, 'autre']) await assert.rejects(ask(['work'], { loin: mark }), moved);
    assert.equal(file.writes, 0);
    await ask(['work', 'loin'], { loin: shown.loin, work: shown.work });
    assert.equal(file.writes, 1);
  });

  test('primaryMode: a vault made read-only meanwhile, linked here or not, does not become the primary', async () => {
    for (const binding of [BOUND, { ...BOUND, also: [] }]) {
      const { file, seam, read } = disk(binding);
      const { digest } = read();
      file.config = { ...file.config, alsoLocked: ['work'] };
      assert.equal(read().digest, digest);
      await assert.rejects(confirmWorkspaceBinding(registry(), { vault: 'work', also: [], ifBindingDigest: digest, primaryMode: 'soft' }, seam), /read-only now[\s\S]*NO BINDING WAS WRITTEN/);
      assert.equal(file.writes, 0);
    }
  });

  test('primaryMode writable: a right taken back meanwhile, for the whole computer, is not given again', async () => {
    const { file, seam, read } = disk(BOUND);
    const ask = (vault) => confirmWorkspaceBinding(registry(), { vault, also: [], ifBindingDigest: read().digest, primaryMode: 'writable' }, seam);
    const { digest } = read();
    file.config = { ...file.config, alsoWritable: ['work'] };
    assert.equal(read().digest, digest);
    file.config = { ...file.config, alsoWritable: [] };
    await assert.rejects(ask('work'), /not read-write here any more[\s\S]*NO BINDING WAS WRITTEN/);
    await assert.rejects(ask('ref'), /not read-write here any more/);
    assert.equal(file.writes, 0);
    file.config = { ...file.config, alsoWritable: ['work'] };
    await ask('work');
    assert.equal(file.writes, 1);
  });

  test('ifAddedTier: a former primary kept beside the new one is judged as an added vault', async () => {
    for (const [lists, isDone] of [[{}, true], [{ alsoWritable: ['notes'] }, false], [{ alsoLocked: ['notes'] }, false]]) {
      const { file, seam, read } = disk({ ...BOUND, vault: 'notes', also: ['ref'] });
      const digest = read().digest;
      file.config = { ...file.config, ...lists };
      const go = confirmWorkspaceBinding({ ...registry(), ...lists }, { vault: 'ref', also: ['notes'], ifBindingDigest: digest, ifAddedTier: 'soft' }, seam);
      if (isDone) await go; else await assert.rejects(go, /for an added vault now differ/);
      assert.equal(file.writes, isDone ? 1 : 0, JSON.stringify(lists));
    }
  });

  test('ifAddedReadOnly: among several added at once, those named are the read-only ones, and the others are not', async () => {
    for (const [lists, readOnly, isDone] of [[{ alsoLocked: ['work'] }, ['work'], true], [{}, ['work'], false], [{ alsoLocked: ['work'] }, [], false], [{ alsoLocked: ['work', 'ref'] }, ['work'], false]]) {
      const { file, seam, read } = disk({ ...BOUND, also: [] });
      const digest = read().digest;
      file.config = { ...file.config, ...lists };
      const go = confirmWorkspaceBinding({ ...registry(), ...lists }, { vault: 'notes', also: ['ref', 'work'], ifBindingDigest: digest, ifAddedTier: 'soft', ifAddedReadOnly: readOnly }, seam);
      if (isDone) await go; else await assert.rejects(go, /for an added vault now differ/);
      assert.equal(file.writes, isDone ? 1 : 0, JSON.stringify([lists, readOnly]));
    }
    const { seam, read } = disk(BOUND);
    for (const bad of [{ ifAddedTier: 'locked', ifAddedReadOnly: ['work'] }, { ifAddedReadOnly: ['work'] }, { ifAddedTier: 'soft', ifAddedReadOnly: 'work' }]) {
      await assert.rejects(confirmWorkspaceBinding(registry(), { vault: 'notes', ifBindingDigest: read().digest, ...bad }, seam), /`ifAddedReadOnly` is a list/);
    }
  });

  test('ifNotFamily: a former primary that is only ANOTHER NAME of the family vault may be let go: it was closed already, and nothing opens', async () => {
    const { file, seam, read } = disk({ ...BOUND, also: ['work'], primaryTier: { vault: 'notes', mode: 'locked' } });
    const digest = read().digest;
    const key = Object.keys(file.config.workspaceBindings)[0];
    file.config = { ...file.config, remoteVaults: [{ name: 'second', baseUrl: 'https://127.0.0.1:27124', apiKey: 'k' }],
      familyAccess: { vault: 'second', allowWorkspaceActivation: true, activeWorkspaces: [key] } };
    const vaults = [{ name: 'notes', type: 'local', path: '/v/Notes', baseUrl: 'https://127.0.0.1:27124' }, { name: 'second', type: 'remote', baseUrl: 'https://127.0.0.1:27124' }, { name: 'work', type: 'local', path: '/v/Work', baseUrl: 'https://127.0.0.1:27125' }];
    const reach = () => {
      const now = { vaultReach: 'declared', vaults, workspaceKey: key, workspaceBinding: readBinding(file.config, CWD),
        familyAccess: familyAccessForRegistry(file.config, familyIdentityCandidates(vaults)) };
      return ['notes', 'second'].map((name) => [isVaultReachable(name, now), isVaultReachable(name, now) ? writeTierFor(name, now) : 'closed']);
    };
    const before = reach();
    // Kept beside, it would be linked, closed and shown nowhere.
    await assert.rejects(confirmWorkspaceBinding(registry(), { vault: 'work', also: ['notes'], ifBindingDigest: digest, ifNotFamily: true }, seam), /no longer holds/);
    assert.deepEqual(before, [[false, 'closed'], [true, null]]);
    await confirmWorkspaceBinding(registry(), { vault: 'work', also: [], ifBindingDigest: digest, ifNotFamily: true }, seam);
    assert.equal(file.writes, 1);
    assert.deepEqual(reach(), before);
  });

  test('ifNotFamily: a vault that became the family\'s meanwhile, active here or not, is neither added nor removed; one already held is kept', async () => {
    const twin = { name: 'second', baseUrl: 'https://127.0.0.1:27125', apiKey: 'k' };
    for (const [familyVault, also, isDone] of [['ref', ['work'], true], ['work', ['work'], false], ['second', ['work'], false], ['ref', ['ref', 'work'], true]]) {
      const { file, seam, read } = disk({ ...BOUND, also: ['ref'] });
      const digest = read().digest;
      const key = Object.keys(file.config.workspaceBindings)[0];
      file.config = { ...file.config, remoteVaults: [twin],
        familyAccess: { vault: familyVault, allowWorkspaceActivation: true, activeWorkspaces: [key] } };
      const go = confirmWorkspaceBinding(registry(), { vault: 'notes', also: ['ref', ...also.filter((n) => n !== 'ref')], ifBindingDigest: digest, ifAddedTier: 'soft', ifNotFamily: true }, seam);
      if (isDone) await go; else await assert.rejects(go, /no longer holds/);
      assert.equal(file.writes, isDone ? 1 : 0, familyVault);
    }
    for (const [familyVault, isDone] of [['ref', true], ['work', false], ['second', false]]) {
      const { file, seam, read } = disk({ ...BOUND, also: ['ref', 'work'] });
      const digest = read().digest;
      file.config = { ...file.config, remoteVaults: [twin], familyAccess: { vault: familyVault, allowWorkspaceActivation: true, activeWorkspaces: Object.keys(file.config.workspaceBindings) } };
      const go = confirmWorkspaceBinding(registry(), { vault: 'notes', also: ['ref'], ifBindingDigest: digest, ifNotFamily: true }, seam);
      if (isDone) await go; else await assert.rejects(go, /no longer holds/);
      assert.equal(file.writes, isDone ? 1 : 0, `removed, ${familyVault}`);
    }
    // A new primary, the first or another; the one it replaces may be the family's, and is then kept beside.
    for (const [familyVault, also, isDone] of [['ref', [], true], ['work', [], false], ['second', [], false], ['notes', ['notes'], true], ['notes', [], false]]) {
      const { file, seam, read } = disk({ ...BOUND, also: [] });
      const digest = read().digest;
      file.config = { ...file.config, remoteVaults: [twin], familyAccess: { vault: familyVault, allowWorkspaceActivation: true, activeWorkspaces: Object.keys(file.config.workspaceBindings) } };
      const go = confirmWorkspaceBinding(registry(), { vault: 'work', also, ifBindingDigest: digest, ifNotFamily: true }, seam);
      if (isDone) await go; else await assert.rejects(go, /no longer holds/);
      assert.equal(file.writes, isDone ? 1 : 0, `primary, ${familyVault}`);
    }
    // Told by a third name alone, registered under the question: it has the address of one and the folder of the other.
    const { file, seam: via, read: now } = disk({ ...BOUND, also: [] });
    const digest = now().digest;
    const folder = path.resolve('/v/Work');
    file.config = { ...file.config, portRegistry: { '/v/Notes': 27124, [folder]: 27125 }, familyAccess: { vault: 'foyer', allowWorkspaceActivation: true, activeWorkspaces: Object.keys(file.config.workspaceBindings) },
      remoteVaults: [{ name: 'foyer', baseUrl: 'https://127.0.0.1:39001', apiKey: 'k' }, { name: 'pont', baseUrl: 'https://127.0.0.1:39001', localPath: folder, apiKey: 'k' }] };
    await assert.rejects(confirmWorkspaceBinding(registry(), { vault: 'notes', also: ['work'], ifBindingDigest: digest, ifNotFamily: true }, via), /no longer holds/);
    assert.equal(file.writes, 0);
    // Told by two entries under one name, the one that says so turned off.
    for (const [held, also, twice] of [[['ref'], ['ref', 'work'], 'pont'], [['ref', 'work'], [], 'pont'], [['ref'], ['ref', 'work'], 'foyer']]) {
      const at = disk({ ...BOUND, also: held });
      const seen = at.read().digest;
      const entry = (name, port, more) => ({ name, baseUrl: `https://127.0.0.1:${port}`, apiKey: 'k', ...more });
      at.file.config = { ...at.file.config, remoteVaults: [entry('foyer', 39001), ...(twice === 'pont' ? [entry('pont', 39001, { disabled: true }), entry('pont', 27125)] : [entry('foyer', 27125, { disabled: true })])],
        familyAccess: { vault: 'foyer', allowWorkspaceActivation: true, activeWorkspaces: Object.keys(at.file.config.workspaceBindings) } };
      const loaded = { ...registry(), familyCandidates: [{ name: 'foyer', keys: ['url:https://127.0.0.1:39001'] }, ...(twice === 'pont' ? [{ name: 'pont', keys: ['url:https://127.0.0.1:27125'] }] : [])] };
      await assert.rejects(confirmWorkspaceBinding(loaded, { vault: 'notes', also, ifBindingDigest: seen, ifNotFamily: true }, at.seam), /no longer holds/);
      assert.equal(at.file.writes, 0);
    }
    // Written so that nobody can read which vault it is: nothing is told apart from it.
    for (const also of [['ref', 'work'], []]) {
      const at = disk({ ...BOUND, also: ['ref'] });
      const seen = at.read().digest;
      at.file.config = { ...at.file.config, familyAccess: 'work' };
      await assert.rejects(confirmWorkspaceBinding(registry(), { vault: 'notes', also, ifBindingDigest: seen, ifNotFamily: true }, at.seam), /no longer holds/);
      assert.equal(at.file.writes, 0);
    }
    const { seam, read } = disk(BOUND);
    for (const bad of [{ ifNotFamily: true }, { ifBindingDigest: read().digest, ifNotFamily: false }]) {
      await assert.rejects(confirmWorkspaceBinding(registry(), { vault: 'notes', ...bad }, seam), /`ifNotFamily` is/);
    }
  });

  test('ifNoOtherSpellings is true or absent, and only with ifBindingDigest', async () => {
    const { seam, read } = disk(BOUND);
    await assert.rejects(
      confirmWorkspaceBinding(registry(), { vault: 'notes', ifNoOtherSpellings: true }, seam),
      /goes with `ifBindingDigest`/,
    );
    await assert.rejects(
      confirmWorkspaceBinding(registry(), { vault: 'notes', ifBindingDigest: read().digest, ifNoOtherSpellings: 'yes' }, seam),
      /is `true` or absent/,
    );
  });

  test('a workspace bound by a sibling after an unbound read: the stale primary pick is refused', async () => {
    const { file, seam, read, sibling } = disk(null);
    const onFile = read();
    sibling({ vault: 'work', also: [], locked: false, confirmedVia: 'tool' });
    await assert.rejects(
      confirmWorkspaceBinding(registry(), { vault: 'notes', ifBindingDigest: onFile.digest }, seam),
      /binding entry now differs/,
    );
    assert.equal(file.writes, 0);
    assert.equal(readBinding(file.config, CWD).vault, 'work');
  });
});

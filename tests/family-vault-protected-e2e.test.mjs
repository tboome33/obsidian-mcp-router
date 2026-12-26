/**
 * A binding that holds the family vault, in a workspace where that vault is not
 * active, is neither changed nor used to contact it. Driven through the real
 * server over stdio: only the config file, the dotenv file, the lock and the
 * requests received by fake vaults are looked at. Every refusal has a control
 * where the family vault IS active.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FAMILY, own, start } from './_family-server.mjs';

const REPLACEMENTS = [
  ['another list', 'confirm_workspace_binding', { vault: 'work', also: ['garden', 'extra'], open: false }],
  ['the same list, its name repeated', 'confirm_workspace_binding', { vault: 'work', also: [FAMILY, 'garden'], open: false }],
  ['another primary', 'confirm_workspace_binding', { vault: 'extra', also: [], open: false }],
  ['clear', 'confirm_workspace_binding', { clear: true }],
];

describe('a binding holding the inactive family vault', () => {
  for (const [label, tool, args] of REPLACEMENTS) {
    test(`is not replaced: ${label}`, async () => {
      const s = await start();
      const before = s.state();
      const r = await s.call(tool, args);
      assert.equal(r.refused, true, r.text);
      assert.equal(s.state(), before);
      if (!JSON.stringify(args).includes(FAMILY)) assert.ok(!r.text.includes(FAMILY), r.text);
      const active = await start({ active: true });
      const ok = await active.call(tool, args);
      assert.equal(ok.refused, false, `control, active: ${ok.text}`);
    });
  }

  test('a hidden primary: nothing changes, not even a mode', async () => {
    const s = await start({ binding: own({ vault: FAMILY, also: ['garden'], locked: true }) });
    const before = s.state();
    for (const [tool, args] of [
      ['confirm_workspace_binding', { vault: 'work', also: ['garden'], open: false }],
      ['confirm_workspace_binding', { clear: true }],
      ['set_secondary_vault_mode', { vault: 'garden', mode: 'locked' }],
      ['set_search_scope_mode', { mode: 'auto' }],
      ['lock_vault', { vault: 'garden', persist: true }],
      ['unlock_vaults', { persist: true }],
    ]) {
      const r = await s.call(tool, args);
      assert.ok(!r.text.includes(FAMILY), `${tool}: ${r.text}`);
      assert.equal(s.state(), before, `${tool} changed the binding`);
    }
  });

  test('a visible secondary is still set and paused, the hidden one keeps its tier', async () => {
    const s = await start({ binding: own({ alsoLocked: [FAMILY] }) });
    const r = await s.call('set_secondary_vault_mode', { vault: 'garden', mode: 'writable' });
    assert.equal(r.refused, false, r.text);
    assert.deepEqual(s.entry().alsoWritable, ['garden']);
    assert.deepEqual(s.entry().alsoLocked, [FAMILY]);
    assert.deepEqual([...s.entry().also].sort(), ['garden', FAMILY].sort());
  });

  test('a second spelling holding it is not erased by a change on a visible vault', async () => {
    const clean = own({ also: ['garden'] });
    const s = await start({ binding: clean, second: own() });
    const before = s.state();
    const r = await s.call('set_secondary_vault_mode', { vault: 'garden', mode: 'locked' });
    assert.equal(r.refused, true, r.text);
    assert.equal(s.state(), before);
  });

  test('a recorded refusal about it survives a change on a visible vault', async () => {
    const s = await start({ refusals: { [FAMILY]: '2026-01-01' } });
    const r = await s.call('set_secondary_vault_mode', { vault: 'garden', mode: 'locked' });
    assert.equal(r.refused, false, r.text);
    assert.deepEqual(s.config().workspaceRefusals, { [s.key]: { [FAMILY]: '2026-01-01' } });
  });

  test('a malformed binding holding it: the refusal does not describe it', async () => {
    const s = await start({ binding: own({ also: [FAMILY, 'garden', null] }) });
    const before = s.state();
    const r = await s.call('confirm_workspace_binding', { vault: 'work', also: ['garden'], open: false });
    assert.equal(r.refused, true, r.text);
    assert.ok(!r.text.includes(FAMILY), r.text);
    assert.match(r.text, /binding is protected/);
    assert.match(r.text, /Category: permission/);
    assert.equal(s.state(), before);
  });

  test('an unreadable family block protects it too', async () => {
    const s = await start({ access: { vault: FAMILY, allowWorkspaceActivation: 'yes', activeWorkspaces: 'all' } });
    const before = s.state();
    assert.equal((await s.call('confirm_workspace_binding', { vault: 'work', also: [], open: false })).refused, true);
    assert.equal(s.state(), before);
  });
});

describe('the inactive family vault is not added to a binding', () => {
  test('as a secondary or as the primary, and the answer is the one for an unknown name', async () => {
    const s = await start({ binding: own({ also: ['garden'] }) });
    const before = s.state();
    const neutral = (text, name) => text.replaceAll(name, '<name>');
    for (const make of [(n) => ({ vault: 'work', also: ['garden', n] }), (n) => ({ vault: n })]) {
      const hidden = await s.call('confirm_workspace_binding', { ...make(FAMILY), open: false });
      const unknown = await s.call('confirm_workspace_binding', { ...make('no-such-vault'), open: false });
      assert.equal(hidden.refused, true, hidden.text);
      assert.equal(neutral(hidden.text, FAMILY), neutral(unknown.text, 'no-such-vault'));
      assert.match(unknown.text, /not a registered vault/, 'a typing mistake still gets a useful answer');
      assert.ok(!unknown.text.includes(FAMILY), unknown.text);
      // The same two calls where the binding already holds it.
      const holds = await start();
      const h = await holds.call('confirm_workspace_binding', { ...make(FAMILY), open: false });
      const u = await holds.call('confirm_workspace_binding', { ...make('no-such-vault'), open: false });
      assert.equal(neutral(h.text, FAMILY), neutral(u.text, 'no-such-vault'));
      assert.equal(s.state(), before);
    }
    assert.equal(s.hits[FAMILY], 0);
  });

  test('by the import of a project file, which does not stop the start', async () => {
    const dotenv = `OBSIDIAN_ROUTER_DEFAULT_VAULT=${FAMILY}\n`;
    const s = await start({ binding: null, dotenv });
    assert.equal(s.entry(), undefined);
    assert.doesNotMatch(s.stderr(), /protected|could not|failed/i, 'nothing to announce');
    const control = await start({ binding: null, dotenv, active: true });
    assert.equal(control.entry()?.vault, FAMILY, 'control: an active one is imported');
  });
});

describe('a refused lock leaves nothing half done', () => {
  test('lock and unlock with persist: lock, project file and binding as before', async () => {
    const s = await start({ binding: own({ also: ['garden'] }), second: own(), dotenv: 'OTHER=1\n' });
    const before = [s.state(), s.dotenv(), await s.lockedTo()];
    const locked = await s.call('lock_vault', { vault: 'work', persist: true });
    assert.equal(locked.refused, true, locked.text);
    assert.deepEqual([s.state(), s.dotenv(), await s.lockedTo()], before);

    const l = await start({ binding: own({ also: ['garden'], locked: true }), second: own({ locked: true }), dotenv: 'OTHER=1\n' });
    const was = [l.state(), l.dotenv(), await l.lockedTo()];
    assert.equal(was[2], 'work', 'positive control: the session starts locked');
    const unlocked = await l.call('unlock_vaults', { persist: true });
    assert.equal(unlocked.refused, true, unlocked.text);
    assert.deepEqual([l.state(), l.dotenv(), await l.lockedTo()], was);
  });
});

describe('no contact', () => {
  test('none of these calls reaches the inactive family vault; an active one is reached', async () => {
    const s = await start();
    for (const [, tool, args] of REPLACEMENTS) await s.call(tool, { ...args, ...(args.vault ? { open: true } : {}) });
    await s.call('set_secondary_vault_mode', { vault: 'garden', mode: 'locked' });
    await s.call('list_vaults', { detail: 'full' });
    assert.equal(s.hits[FAMILY], 0);
    const active = await start({ active: true });
    await active.call('confirm_workspace_binding', { vault: 'work', also: [FAMILY, 'garden'], open: true });
    assert.ok(active.hits[FAMILY] > 0, 'positive control');
  });

  test('a paused secondary is not reached by a confirmation', async () => {
    const s = await start({ binding: { ...own({ also: ['garden'] }), alsoPaused: ['garden'] } });
    const n = s.hits.garden;
    const r = await s.call('confirm_workspace_binding', { vault: 'work', also: ['garden', 'extra'], open: true });
    assert.equal(r.refused, false, r.text);
    assert.equal(s.hits.garden, n);
    assert.ok(s.hits.extra > 0, 'positive control: another secondary is reached');
  });
});

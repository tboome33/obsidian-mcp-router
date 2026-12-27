/**
 * One change at a time (`confirm_workspace_binding({ change })`): what the vault
 * panel needs to add a vault, remove one or change the primary, including where
 * the binding holds a family vault that is not active and that nobody names.
 * Driven through the real server; the config file is compared whole.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FAMILY, own, start } from './_family-server.mjs';

const RICH = {
  ...own({ alsoLocked: [FAMILY], alsoWritable: ['garden'], locked: false }),
  alsoPaused: [FAMILY],
  searchScope: 'auto',
  somethingNewer: { kept: true },
};
const PANEL = { fromVaultPanel: true };
const change = (s, what, more = {}) => s.call('confirm_workspace_binding', { change: what, open: false, ...more });
/** The stored entry, without the two fields a write stamps. */
const stored = (s) => {
  const { confirmedAt, confirmedVia, ...rest } = s.entry();
  return rest;
};

describe('with a hidden entry, one change leaves all the rest as it was', () => {
  test('add', async () => {
    const s = await start({ binding: RICH });
    const before = stored(s);
    const r = await change(s, { add: 'extra' });
    assert.equal(r.refused, false, r.text);
    assert.deepEqual(stored(s), { ...before, also: [...before.also, 'extra'] });
    assert.ok(!r.text.includes(FAMILY), r.text);
    assert.equal(JSON.parse(r.text).hidden, true);
  });

  test('remove', async () => {
    const s = await start({ binding: RICH });
    const before = stored(s);
    const r = await change(s, { remove: 'garden' });
    assert.equal(r.refused, false, r.text);
    const after = stored(s);
    assert.deepEqual(after.also, [FAMILY]);
    assert.deepEqual(after.alsoLocked, [FAMILY]);
    assert.deepEqual(after.alsoPaused, [FAMILY]);
    assert.deepEqual(after.alsoWritable ?? [], []);
    assert.deepEqual([after.vault, after.searchScope, after.somethingNewer], [before.vault, 'auto', { kept: true }]);
    assert.ok(!r.text.includes(FAMILY), r.text);
  });

  for (const keepOld of [true, false]) {
    test(`change the primary, keepOld: ${keepOld}`, async () => {
      const s = await start({ binding: RICH });
      const r = await change(s, { primary: 'extra', keepOld });
      assert.equal(r.refused, false, r.text);
      const after = stored(s);
      assert.equal(after.vault, 'extra');
      assert.deepEqual([...after.also].sort(), [FAMILY, 'garden', ...(keepOld ? ['work'] : [])].sort());
      assert.deepEqual([after.alsoLocked, after.alsoPaused, after.alsoWritable], [[FAMILY], [FAMILY], ['garden']]);
      assert.ok(!r.text.includes(FAMILY), r.text);
    });
  }

  test('several at once, and none: confirmed again as it stands', async () => {
    const s = await start({ binding: own({ also: [FAMILY] }) });
    assert.equal((await change(s, { add: ['garden', 'extra'] })).refused, false);
    assert.deepEqual(s.entry().also, [FAMILY, 'garden', 'extra']);
    assert.equal((await change(s, { remove: ['garden', 'extra'] })).refused, false);
    assert.deepEqual(s.entry().also, [FAMILY]);
    const imported = await start({ binding: { ...RICH, confirmedVia: 'migration' } });
    const before = stored(imported);
    const r = await change(imported, { keep: true });
    assert.equal(r.refused, false, r.text);
    assert.deepEqual([stored(imported), imported.entry().confirmedVia], [before, 'tool']);
  });

  // What a tool call carries, a model can write: these two stay the person's act.
  test('no tool call removes the hidden link or replaces a hidden primary, whatever mark it carries', async () => {
    const s = await start({ binding: RICH });
    const primary = await start({ binding: own({ vault: FAMILY, also: ['garden'] }) });
    for (const more of [{}, PANEL]) {
      for (const [where, what] of [[s, { forgetHidden: true }], [primary, { primary: 'work', keepOld: false }], [primary, { add: 'extra' }], [primary, { remove: 'garden' }]]) {
        const before = where.state();
        const r = await change(where, what, more);
        assert.equal(r.refused, true, r.text);
        assert.ok(!r.text.includes(FAMILY), r.text);
        assert.equal(where.state(), before);
      }
    }
  });

  test('the panel\'s own command does both, and the same calls then work', async () => {
    const s = await start({ binding: RICH });
    const before = stored(s);
    assert.equal(s.owner('status').hiddenLink, 'secondary');
    assert.equal(s.owner('forget-link', '--expect-vault', FAMILY).hiddenLink, null);
    assert.ok(!s.state().includes(FAMILY));
    assert.deepEqual(stored(s), { ...before, also: ['garden'], alsoLocked: [], alsoPaused: [] });

    const primary = await start({ binding: own({ vault: FAMILY, also: ['garden', 'work'], locked: true, primaryTier: { vault: FAMILY, mode: 'soft' } }) });
    const untouched = primary.state();
    for (const args of [[], ['--primary', FAMILY], ['--primary', 'no-such-vault']]) {
      assert.match(primary.owner('forget-link', ...args).error, /Nothing was changed/);
      assert.equal(primary.state(), untouched);
    }
    assert.equal(primary.owner('forget-link', '--primary', 'work').hiddenLink, null);
    const { vault, also, locked } = primary.entry();
    assert.deepEqual([vault, also, locked, primary.state().includes(FAMILY)], ['work', ['garden'], false, false]);
    assert.match(primary.owner('forget-link', '--primary', 'garden').error, /changed since/);
  });

  test('that command leaves an active family vault, and a read-only or paused vault, where they are', async () => {
    const active = await start({ active: true });
    const before = active.state();
    assert.equal(active.owner('forget-link').hiddenLink, null);
    assert.equal(active.state(), before);
    for (const held of [{ alsoLocked: ['garden'] }, { alsoPaused: ['garden'] }]) {
      const s = await start({ binding: own({ vault: FAMILY, also: ['garden'], ...held }) });
      const was = s.state();
      assert.match(s.owner('forget-link', '--primary', 'garden').error, /read-only or paused/);
      assert.equal(s.state(), was);
    }
    // A hand-edited entry without a primary: the chosen vault takes the place.
    const vacant = await start({ binding: { also: [FAMILY, 'garden'] } });
    assert.equal(vacant.owner('forget-link', '--primary', 'garden').hiddenLink, null);
    assert.deepEqual([vacant.entry().vault, vacant.entry().also], ['garden', []]);
    const off = await start({ binding: own({ vault: FAMILY, also: ['garden'] }), extra: { disabledVaults: ['garden'] } });
    const was = off.state();
    assert.match(off.owner('forget-link', '--primary', 'garden').error, /disabled/);
    assert.equal(off.state(), was);
  });

  test('that command refuses a click made for another family vault, and a malformed setting', async () => {
    const s = await start({ binding: RICH });
    const broken = await start({ binding: RICH, access: { vault: FAMILY, allowWorkspaceActivation: 'yes', activeWorkspaces: [] } });
    for (const [where, args] of [[s, ['--expect-vault', 'garden']], [broken, []]]) {
      const before = where.state();
      assert.equal(typeof where.owner('forget-link', ...args).error, 'string');
      assert.equal(where.state(), before);
    }
  });

  test('that command leaves no write tier behind for the vault that goes, or the one that comes', async () => {
    const s = await start({ binding: own({ primaryTier: { vault: FAMILY, mode: 'soft' } }) });
    s.owner('forget-link');
    assert.ok(!s.state().includes(FAMILY));
    const primary = await start({ binding: own({ vault: FAMILY, also: ['garden'], primaryTier: { vault: 'work', mode: 'locked' } }) });
    primary.owner('forget-link', '--primary', 'work');
    assert.deepEqual([primary.entry().vault, primary.entry().primaryTier], ['work', undefined]);
  });

  test('the vault a refused call asked for can still be accepted, the hidden link kept', async () => {
    const s = await start({ binding: RICH });
    const before = stored(s);
    const refused = await s.call('get_file', { path: 'a.md', vault: 'extra' });
    const accept = refused.text.match(/accept: "([^"]+)"/)?.[1];
    assert.ok(accept, refused.text);
    const r = await s.call('confirm_workspace_binding', { accept, open: false });
    assert.equal(r.refused, false, r.text);
    assert.deepEqual(stored(s).also, [...before.also, 'extra']);

    const primary = await start({ binding: own({ vault: FAMILY, also: ['garden'] }) });
    const asked = await primary.call('get_file', { path: 'a.md', vault: 'extra' });
    assert.match(asked.text, /vault panel/);
    assert.ok(!asked.text.includes('Proposal'), asked.text);
    assert.match((await primary.call('confirm_workspace_binding', { accept: 'bp1_x' })).text, /vault panel/);
  });

  test('deactivated since this session started: the file decides, its tier is not set', async () => {
    for (const binding of [own(), own({ vault: FAMILY, also: ['garden'] })]) {
      const s = await start({ active: true, binding });
      s.owner('activate', '--off');
      const before = s.state();
      const r = await s.call('set_secondary_vault_mode', { vault: FAMILY, mode: 'locked' });
      assert.match(r.text, /is not a secondary of this workspace/);
      assert.ok(!r.text.includes('PRIMARY'), r.text);
      assert.equal(s.state(), before);
    }
  });

  test('none of these changes contacts it', async () => {
    const s = await start({ binding: RICH });
    for (const [what, more] of [[{ add: 'extra' }], [{ remove: 'garden' }], [{ primary: 'extra', keepOld: true }]]) {
      await s.call('confirm_workspace_binding', { change: what, open: true, ...more });
    }
    assert.equal(s.hits[FAMILY], 0);
    assert.ok(s.hits.extra > 0, 'positive control');
  });
});

describe('what a change refuses', () => {
  test('a hidden name is an unknown name', async () => {
    const s = await start({ binding: RICH });
    const before = s.state();
    for (const make of [(n) => ({ add: n }), (n) => ({ remove: n }), (n) => ({ primary: n, keepOld: true })]) {
      for (const more of [{}, PANEL]) {
        const hidden = await change(s, make(FAMILY), more);
        const unknown = await change(s, make('no-such-vault'), more);
        assert.equal(hidden.refused, true, hidden.text);
        assert.equal(hidden.text.replaceAll(FAMILY, '<n>'), unknown.text.replaceAll('no-such-vault', '<n>'));
        assert.equal(s.state(), before);
      }
    }
  });

  test('a primary that is no longer the one the person saw', async () => {
    const s = await start({ binding: RICH });
    const before = s.state();
    assert.equal((await change(s, { add: 'extra' }, { expectPrimary: 'garden' })).refused, true);
    assert.equal(s.state(), before);
    assert.equal((await change(s, { add: 'extra' }, { expectPrimary: 'work' })).refused, false);
  });

  test('a primary that is no longer registered, even where the change is already in place', async () => {
    const s = await start({ binding: own({ vault: 'gone', also: [FAMILY, 'garden'] }) });
    const before = s.state();
    for (const what of [{ add: 'garden' }, { add: 'extra' }, { keep: true }]) {
      assert.equal((await change(s, what)).refused, true, JSON.stringify(what));
      assert.equal(s.state(), before);
    }
    assert.equal(JSON.parse((await s.call('list_vaults', { detail: 'full' })).text).defaultVault, null);
  });

  test('a workspace written under several spellings', async () => {
    const plain = own({ also: ['garden'] });
    const s = await start({ binding: plain, second: plain });
    const before = s.state();
    const r = await change(s, { add: 'extra' });
    assert.match(r.text, /several spellings/);
    assert.equal(s.state(), before);
  });

  test('two changes at once, no change, or a change beside a whole binding', async () => {
    const s = await start({ binding: RICH });
    const before = s.state();
    for (const args of [
      { change: { add: 'extra', remove: 'garden' } }, { change: {} }, { change: 'add' }, { change: null },
      { change: { add: 'extra' }, vault: 'work' }, { change: { add: 'extra' }, clear: true },
      { change: { add: 'extra' }, also: [] }, { change: { add: 'extra' }, locked: true },
      { change: { add: [] } }, { change: { add: ['extra', ''] } }, { change: { add: ['extra', 'no-such-vault'] } }, { change: { remove: ['garden', 'extra'] } },
      { change: { primary: ['extra'], keepOld: true } }, { change: { keep: false } }, { change: { keep: true, keepOld: true } },
      { change: { primary: 'extra' } }, { change: { add: 'extra', other: 1 } },
    ]) {
      const r = await s.call('confirm_workspace_binding', { open: false, ...args });
      assert.equal(r.refused, true, `${JSON.stringify(args)}: ${r.text}`);
      assert.equal(s.state(), before);
    }
  });

  test('a strict secondary is not promoted, and a "never" scope still asks for the panel', async () => {
    const strict = await start({ binding: own({ also: ['garden'], alsoLocked: ['garden'] }) });
    assert.equal((await change(strict, { primary: 'garden', keepOld: true })).refused, true);
    const never = await start({ binding: { ...own({ also: ['garden'] }), searchScope: 'never' } });
    assert.equal((await change(never, { add: 'extra' })).refused, true);
    assert.equal((await change(never, { add: 'extra' }, PANEL)).refused, false);
  });
});

describe('where nothing is hidden, the same calls work', () => {
  test('add, add again, remove, change the primary; a binding with the active family vault too', async () => {
    const s = await start({ binding: own({ also: ['garden'] }) });
    const first = s.state();
    assert.equal((await change(s, { add: 'garden' })).refused, false, 'already there');
    assert.equal(s.state(), first, 'nothing written, not even the date');
    assert.equal((await change(s, { add: 'extra' })).refused, false);
    const once = s.state();
    assert.equal((await change(s, { add: 'extra' })).refused, false, 'already there');
    assert.equal(s.state(), once);
    const r = await change(s, { remove: 'garden' });
    assert.equal(r.refused, false, r.text);
    assert.equal('hidden' in JSON.parse(r.text), false);
    assert.equal((await change(s, { primary: 'extra', keepOld: true })).refused, false);
    assert.deepEqual([s.entry().vault, s.entry().also], ['extra', ['work']]);

    const active = await start({ active: true });
    assert.equal((await change(active, { remove: FAMILY })).refused, false);
    assert.deepEqual(active.entry().also, ['garden']);
    assert.equal((await change(active, { add: FAMILY })).refused, false);
    assert.ok(active.entry().also.includes(FAMILY));
  });
});

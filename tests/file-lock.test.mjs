/**
 * file-lock.test.mjs — the lock keeps ONE holder when a stale lock is taken over.
 *
 * Every race here is made deterministic: the other process's steps run at the
 * exact instant they hurt, just before the operation that takes the lock
 * directory away: `rmSync`, `rmdirSync` or `renameSync` on the lock path, or
 * the write of an owner into it. `beforeRemoval` hooks them all, so the tests do
 * not depend on which one the implementation uses first.
 */
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireLock, acquireLockAsync } from '../src/helpers/file-lock.mjs';

const STALE = { waitMs: 0, staleMs: 60_000 };
const real = { rmSync: fs.rmSync, rmdirSync: fs.rmdirSync, renameSync: fs.renameSync, writeFileSync: fs.writeFileSync };
const realRead = fs.readFileSync;

let dir;
let lockPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-lock-'));
  lockPath = path.join(dir, 'the.lock');
});
afterEach(() => {
  Object.assign(fs, real, { readFileSync: realRead });
  fs.rmSync(dir, { recursive: true, force: true });
});

const backdate = (ms = 10 * 60_000) => {
  const when = new Date(Date.now() - ms);
  fs.utimesSync(lockPath, when, when);
};
const owner = () => fs.readFileSync(path.join(lockPath, 'owner'), 'utf8');

/** Run `step` once, just before the lock directory is next removed, renamed away or stamped. */
function beforeRemoval(step, names = Object.keys(real)) {
  const hook = { ran: false };
  for (const name of names) {
    fs[name] = (target, ...rest) => {
      if ((target === lockPath || target === path.join(lockPath, 'owner')) && !hook.ran) {
        hook.ran = true;
        step();
      }
      return real[name](target, ...rest);
    };
  }
  return hook;
}

/** The holder of `token` still has the lock: its token is there and nobody else gets in. */
function assertSoleHolder(token, message) {
  assert.ok(fs.existsSync(lockPath), `${message}: the lock directory is gone`);
  assert.equal(owner(), token, `${message}: the lock has another owner`);
  assert.equal(acquireLock(lockPath, STALE), null, `${message}: a third process got in`);
}

describe('file-lock — a stale lock is taken over by exactly one process', () => {
  for (const [name, abandon] of [
    ['a stamped lock', () => { assert.ok(acquireLock(lockPath, STALE)); backdate(); }],
    ['a lock whose holder died before stamping it', () => { fs.mkdirSync(lockPath); backdate(); }],
    ['a lock whose holder died while stamping it', () => {
      fs.mkdirSync(lockPath);
      fs.writeFileSync(path.join(lockPath, 'owner'), '');
      backdate();
    }],
  ]) {
    test(`two processes judge ${name} stale: the slower one does not remove the faster one's lock`, () => {
      abandon();
      let releaseB;
      let tokenB;
      const hook = beforeRemoval(() => {
        releaseB = acquireLock(lockPath, STALE);
        assert.ok(releaseB, 'B takes the abandoned lock over');
        tokenB = owner();
      });
      const releaseC = acquireLock(lockPath, STALE);
      assert.ok(hook.ran, 'the race was exercised');
      assert.equal(releaseC, null, 'C must not hold the lock beside B');
      assertSoleHolder(tokenB, 'after C lost');
      releaseB();
      assert.equal(fs.existsSync(lockPath), false, 'B releases normally');
    });
  }

  test('a process arriving in the middle of the takeover of an unstamped lock does not get in beside it', () => {
    fs.mkdirSync(lockPath);
    backdate();
    const holders = [];
    const hook = beforeRemoval(() => { holders.push(acquireLock(lockPath, STALE)); }, ['rmSync', 'rmdirSync', 'renameSync']);
    holders.push(acquireLock(lockPath, STALE));
    assert.ok(hook.ran);
    assert.equal(holders.filter(Boolean).length, 1, 'exactly one of the two holds the lock');
    assertSoleHolder(owner(), 'after the takeover');
  });

  for (const [name, stamp] of [
    ['unstamped', () => {}],
    ['half-stamped', () => fs.writeFileSync(path.join(lockPath, 'owner'), '')],
  ]) {
    test(`two locks abandoned ${name}, one after the other, are both reaped`, () => {
      for (const age of [20 * 60_000, 10 * 60_000]) {
        fs.mkdirSync(lockPath);
        stamp();
        backdate(age);
        const release = acquireLock(lockPath, STALE);
        assert.ok(release, 'an earlier tombstone must not make the next one unreapable');
        release();
      }
    });
  }

  test('a takeover the system refuses once does not make the dead lock look alive again', () => {
    fs.mkdirSync(lockPath);
    backdate();
    fs.rmdirSync = fs.renameSync = () => { throw Object.assign(new Error('EPERM: busy'), { code: 'EPERM' }); };
    assert.equal(acquireLock(lockPath, STALE), null);
    Object.assign(fs, real);
    assert.ok(acquireLock(lockPath, STALE), 'the very next attempt reaps it');
  });

  test('the asynchronous acquirer loses the same race the same way', async () => {
    assert.ok(acquireLock(lockPath, STALE));
    backdate();
    let tokenB;
    const hook = beforeRemoval(() => {
      assert.ok(acquireLock(lockPath, STALE));
      tokenB = owner();
    });
    assert.equal(await acquireLockAsync(lockPath, STALE), null);
    assert.ok(hook.ran);
    assertSoleHolder(tokenB, 'after the async loser');
  });

  test('a stale holder that releases while it is being reaped does not cost the next holder its lock', () => {
    const releaseA = acquireLock(lockPath, STALE);
    backdate();
    let tokenB;
    const hook = beforeRemoval(() => {
      releaseA();
      assert.ok(acquireLock(lockPath, STALE), 'B takes the released lock');
      tokenB = owner();
    });
    assert.equal(acquireLock(lockPath, STALE), null, 'C judged A stale, but the lock is B\'s now');
    assert.ok(hook.ran);
    assertSoleHolder(tokenB, 'after the late reaper');
  });

  test('a lock that changes hands after being judged stale, before its owner is read, is left alone', () => {
    const releaseA = acquireLock(lockPath, STALE);
    backdate();
    let tokenB;
    fs.readFileSync = (target, ...rest) => {
      if (target === path.join(lockPath, 'owner')) {
        fs.readFileSync = realRead;
        releaseA();
        assert.ok(acquireLock(lockPath, STALE), 'B takes the released lock');
        tokenB = owner();
      }
      return realRead(target, ...rest);
    };
    assert.equal(acquireLock(lockPath, STALE), null, 'the token C read is B\'s: it must not be reaped');
    assert.ok(tokenB, 'the race was exercised');
    assertSoleHolder(tokenB, 'after the late read');
  });

  test('a release overtaken by a reaper between its check and its removal leaves the new lock alone', () => {
    const releaseA = acquireLock(lockPath, STALE);
    backdate();
    let tokenB;
    const hook = beforeRemoval(() => {
      assert.ok(acquireLock(lockPath, STALE), 'B reaps A');
      tokenB = owner();
    });
    releaseA();
    assert.ok(hook.ran);
    assertSoleHolder(tokenB, 'after A\'s late release');
  });

});

describe('file-lock — acquisition', () => {
  const busy = () => { throw Object.assign(new Error('EPERM: busy'), { code: 'EPERM' }); };

  test('a lock is never visible without its owner', () => {
    const seen = [];
    fs.writeFileSync = (...args) => {
      seen.push(fs.existsSync(lockPath));
      return real.writeFileSync(...args);
    };
    assert.ok(acquireLock(lockPath, STALE));
    assert.deepEqual(seen, [false], 'the owner is written before the lock path exists');
  });

  for (const [name, step] of [
    ['before writing its owner', 'writeFileSync'],
    ['before publishing', 'renameSync'],
  ]) {
    test(`a process overtaken ${name} does not get the lock, nor touch the winner's`, () => {
      let tokenB;
      fs[step] = (...args) => {
        Object.assign(fs, real);
        assert.ok(acquireLock(lockPath, STALE), 'B takes the lock meanwhile');
        tokenB = owner();
        return real[step](...args);
      };
      assert.equal(acquireLock(lockPath, STALE), null);
      assert.ok(tokenB, 'the race was exercised');
      assertSoleHolder(tokenB, 'after the loser');
      assert.deepEqual(fs.readdirSync(dir), ['the.lock'], 'the loser cleans up its own directory');
    });
  }

  test('a process that fails to write its owner cleans up its own directory only', () => {
    let tokenB;
    fs.writeFileSync = () => {
      Object.assign(fs, real);
      assert.ok(acquireLock(lockPath, STALE));
      tokenB = owner();
      throw Object.assign(new Error('EIO: disk'), { code: 'EIO' });
    };
    assert.throws(() => acquireLock(lockPath, STALE), /EIO/);
    assertSoleHolder(tokenB, 'after the failed writer');
    assert.deepEqual(fs.readdirSync(dir), ['the.lock']);
  });

  for (const [name, pause] of [['past the threshold', 10 * 60_000], ['for part of it', 20_000]]) test(`a process suspended ${name} before publishing starts with a fresh lock, and can release it`, () => {
    let late = 0;
    fs.renameSync = (from, to) => {
      Object.assign(fs, real);
      late = pause; // suspended here, with nobody else around
      const then = new Date(Date.now() - late);
      fs.utimesSync(from, then, then);
      return real.renameSync(from, to);
    };
    const release = acquireLock(lockPath, { ...STALE, now: () => Date.now() + late });
    assert.ok(release);
    assert.ok(late, 'the suspension was exercised');
    assertSoleHolder(owner(), 'right after acquiring');
    assert.ok(Date.now() - fs.statSync(lockPath).mtimeMs < 10_000, 'its age starts now');
    release();
    assert.equal(fs.existsSync(lockPath), false);
  });

  test('where every build is too slow the caller gives up at its deadline instead of looping', async () => {
    let clock = Date.now();
    let builds = 0;
    const slow = {
      ...STALE,
      now: () => clock,
      mkdir: (p) => {
        builds += 1;
        assert.ok(builds < 20, 'unbounded rebuilding');
        fs.mkdirSync(p);
        clock += 30_000;
      },
    };
    assert.equal(acquireLock(lockPath, slow), null);
    assert.equal(await acquireLockAsync(lockPath, slow), null);
    assert.equal(builds, 4, 'one rebuild per attempt, for each acquirer');
    assert.equal(fs.existsSync(lockPath), false, 'none of the discarded locks is left in place');
  });

  test('a build that is merely slow is kept, not started over', () => {
    let clock = Date.now();
    let builds = 0;
    const mkdir = (p) => { builds += 1; fs.mkdirSync(p); clock += 10_000; };
    assert.ok(acquireLock(lockPath, { ...STALE, now: () => clock, mkdir }));
    assert.equal(builds, 1);
  });

  test('a release still retrying in the background leaves a successor alone', async () => {
    const releaseA = await acquireLockAsync(lockPath, STALE);
    backdate();
    fs.renameSync = () => { Object.assign(fs, real); busy(); };
    releaseA();
    assert.ok(acquireLock(lockPath, STALE), 'B reaps A before the timer fires');
    const tokenB = owner();
    await new Promise((r) => setTimeout(r, 200));
    assertSoleHolder(tokenB, 'after the background retry');
  });

  test('the asynchronous acquirer never sleeps on the event loop, to publish or to release', async () => {
    const wait = Atomics.wait;
    let sleeps = 0;
    Atomics.wait = (...args) => { sleeps += 1; return wait(...args); };
    const refuse = (times) => {
      fs.renameSync = (...args) => {
        if (times > 0) { times -= 1; busy(); }
        return real.renameSync(...args);
      };
    };
    try {
      refuse(3);
      const release = await acquireLockAsync(lockPath, { waitMs: 10_000, pollMs: 1 });
      assert.ok(release);
      refuse(3);
      release();
      assert.ok(fs.existsSync(lockPath), 'the first rename was refused, and control came back');
      for (let i = 0; i < 500 && fs.existsSync(lockPath); i += 1) await new Promise((r) => setTimeout(r, 10));
      assert.equal(fs.existsSync(lockPath), false, 'released from a timer');
      assert.equal(sleeps, 0);
    } finally {
      Atomics.wait = wait;
    }
  });

  test('a lock path is refused when taken, or can be released: never taken and then stuck', () => {
    let taken = 0;
    let refused = 0;
    for (let length = 200; length <= 250; length += 1) {
      let release;
      try { release = acquireLock(path.join(dir, 'l'.repeat(length)), STALE); } catch { refused += 1; continue; }
      taken += 1;
      release();
      assert.deepEqual(fs.readdirSync(dir), [], `a ${length}-character name`);
    }
    assert.ok(taken && refused, 'both sides of the limit were crossed');
  });

  test('a publication refused once is retried even by a caller that does not wait', () => {
    fs.renameSync = () => { Object.assign(fs, real); busy(); };
    assert.ok(acquireLock(lockPath, STALE));
  });

  test('a publication refused to the end surfaces as itself, not as contention', () => {
    fs.renameSync = busy;
    assert.throws(() => acquireLock(lockPath, STALE), /EPERM/);
    assert.deepEqual(fs.readdirSync(dir), []);
  });
});

describe('file-lock — release', () => {
  test('an ordinary acquire and release leaves nothing behind', () => {
    for (let i = 0; i < 3; i++) acquireLock(lockPath, STALE)();
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  test('releasing twice never touches the next holder', () => {
    const releaseA = acquireLock(lockPath, STALE);
    releaseA();
    assert.ok(acquireLock(lockPath, STALE));
    const tokenB = owner();
    releaseA();
    assertSoleHolder(tokenB, 'after the second release');
  });

  test('a rename refused once is retried', () => {
    const release = acquireLock(lockPath, STALE);
    let calls = 0;
    fs.renameSync = (...args) => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('EPERM: busy'), { code: 'EPERM' });
      return real.renameSync(...args);
    };
    release();
    assert.equal(calls, 2);
    assert.equal(fs.existsSync(lockPath), false);
  });

  test('a reaper that takes over during the LAST refused rename keeps its lock', () => {
    const releaseA = acquireLock(lockPath, STALE);
    backdate();
    const refuse = () => { throw Object.assign(new Error('EPERM: busy'), { code: 'EPERM' }); };
    // How many renames a release tries, measured rather than assumed.
    let calls = 0;
    fs.renameSync = () => { calls += 1; refuse(); };
    releaseA();
    const last = calls;
    assert.ok(last > 1);

    calls = 0;
    let tokenB;
    fs.renameSync = () => {
      calls += 1;
      if (calls === last) {
        const refusing = fs.renameSync;
        Object.assign(fs, real);
        assert.ok(acquireLock(lockPath, STALE), 'B reaps A');
        tokenB = owner();
        fs.renameSync = refusing;
      }
      refuse();
    };
    releaseA();
    Object.assign(fs, real);
    assert.ok(tokenB, 'the race was exercised');
    assertSoleHolder(tokenB, 'after the refused release');
  });

  test('when the rename keeps failing the lock is left to expire, never deleted in place', () => {
    const release = acquireLock(lockPath, STALE);
    const token = owner();
    fs.renameSync = () => { throw Object.assign(new Error('EPERM: busy'), { code: 'EPERM' }); };
    release();
    Object.assign(fs, real);
    assert.equal(owner(), token);
    backdate();
    assert.ok(acquireLock(lockPath, STALE), 'the next process reaps it');
  });
});

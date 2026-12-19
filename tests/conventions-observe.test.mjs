/**
 * conventions-observe — the two adapters that turn a vault path into an
 * observation (phase 0B of the `conventions.md` roadmap, then its repair
 * after an adversarial review returned NO-GO).
 *
 * The rule under test is one distinction, held from both sides: a path the
 * store CONFIRMED absent is ABSENT, and a read that failed for any other
 * reason is not. The disk half runs against a directory made by
 * `fs.mkdtempSync` and removed afterwards — never a vault; the REST half runs
 * against a stub function, never a server.
 *
 * The tests titled `F<n>` are the regression tests of the review's findings.
 * The last one is the privacy sweep: ONE helper that plants a marker in every
 * position a vault controls and looks for it in everything the two modules
 * hand back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  observeFromDisk, observeOverRest, vaultPathSegments, REST_ERROR_CODES, DISK_ERROR_CODES, DISK_ERRNOS,
} from '../src/helpers/conventions-observe.mjs';
import {
  OBSERVATION, SOURCE_PRECEDENCE, HOST_INSTRUCTION_PATHS, CANONICAL_CONVENTIONS_PATH,
  classifyConventionsDocument, describeVaultConventions, planConventionsMerge, renderConventionsHeader,
  OBSERVATION_ERROR_CODES,
} from '../src/helpers/conventions-discovery.mjs';
import { sha256Text } from '../src/helpers/conventions-audit.mjs';
import { contentSha256 } from '../src/helpers/content-hash.mjs';
import { loadConventionCatalogue } from '../src/helpers/convention-catalogue.mjs';

const { catalogue } = loadConventionCatalogue();
const headingOf = (id) => {
  const entry = catalogue.find((e) => e.id === id);
  assert.ok(entry, `the catalogue has no convention "${id}"`);
  return entry.heading;
};
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** What `getFileContentStrict` resolves for a complete, unredirected 200 of the route asked. */
const served = (content) => ({ content, status: 200, redirected: false, contentRange: null, finalUrlMatches: true });
const sha256Bytes = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** A throwaway directory standing for a vault, removed when the callback returns. */
async function withTempVault(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conventions-observe-'));
  try {
    return await fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/**
 * The vault root AS `observeFromDisk` RESOLVES IT — `fs.promises.realpath`,
 * the native one. The JavaScript `fs.realpathSync` keeps a Windows 8.3 short
 * name (`RUNNER~1`, the GitHub Windows runner's temp directory) that the
 * native one expands, so a hook keyed on it never fired there (CI on PR 113:
 * 4 disk tests red on windows-latest only).
 */
const realRootOf = (p) => fs.realpathSync.native(p);

/** Make a link, or say why this machine refuses: the error's code, never a silent pass. */
function tryLink(target, link, type) {
  try {
    fs.symlinkSync(target, link, type);
    return null;
  } catch (err) {
    return String(err?.code ?? 'error');
  }
}
/** A directory link that needs no privilege on Windows (a junction), a plain one elsewhere. */
const DIRECTORY_LINK = process.platform === 'win32' ? 'junction' : 'dir';

test('rule 15a — disk: ENOENT is ABSENT, a directory at the path is INACCESSIBLE and never ABSENT', async () => {
  await withTempVault(async (root) => {
    fs.mkdirSync(path.join(root, 'CLAUDE.md'));
    fs.mkdirSync(path.join(root, 'wiki-meta'));
    fs.writeFileSync(path.join(root, 'wiki-meta', 'CLAUDE.md'), `## ${headingOf('source-type')}\n\nBody.\n`);
    // `Documentation` is a FILE: the path below it cannot exist.
    fs.writeFileSync(path.join(root, 'Documentation'), 'not a folder');

    const seen = await observeFromDisk(root, { paths: SOURCE_PRECEDENCE });
    assert.deepEqual(seen.map((o) => o.path), [...SOURCE_PRECEDENCE], 'one observation per path, in the order asked');
    const by = Object.fromEntries(seen.map((o) => [o.path, o]));

    assert.deepEqual(by[CANONICAL_CONVENTIONS_PATH], { path: CANONICAL_CONVENTIONS_PATH, state: OBSERVATION.ABSENT });
    assert.equal(by['Documentation/CLAUDE.md'].state, OBSERVATION.ABSENT);

    assert.equal(by['CLAUDE.md'].state, OBSERVATION.INACCESSIBLE);
    assert.notEqual(by['CLAUDE.md'].state, OBSERVATION.ABSENT);
    assert.deepEqual(by['CLAUDE.md'].error, { code: 'not-regular-file' }, 'the error is a fixed code, not a message');
    assert.equal(JSON.stringify(by['CLAUDE.md']).includes(root), false);
    assert.equal('content' in by['CLAUDE.md'], false);

    assert.equal(by['wiki-meta/CLAUDE.md'].state, OBSERVATION.PRESENT);
    assert.equal(by['wiki-meta/CLAUDE.md'].digest.domain, 'bytes');

    // The description built from these observations refuses to call the vault seen.
    const description = describeVaultConventions({ observations: seen, catalogue });
    assert.equal(description.complete, false);
    assert.equal(description.status, 'incomplete');

    // Positive control: without the directory in the way, the same vault is complete.
    fs.rmdirSync(path.join(root, 'CLAUDE.md'));
    const again = describeVaultConventions({ observations: await observeFromDisk(root, { paths: SOURCE_PRECEDENCE }), catalogue });
    assert.equal(again.complete, true);
    assert.equal(again.status, 'legacy-single');
    assert.deepEqual(again.candidates, ['wiki-meta/CLAUDE.md']);

    // A root that cannot be resolved confirms nothing: no path below it is ABSENT.
    const nowhere = await observeFromDisk(path.join(root, 'no-such-vault'), { paths: SOURCE_PRECEDENCE });
    for (const o of nowhere) {
      assert.equal(o.state, OBSERVATION.INACCESSIBLE, o.path);
      assert.equal(o.error.code, 'root-unreadable', o.path);
    }
    assert.equal(describeVaultConventions({ observations: nowhere, catalogue }).status, 'incomplete');
  });
});

test('second release review — disk: the SAME listing rule as REST — a refused name in a walked folder confirms no absence', async () => {
  await withTempVault(async (root) => {
    fs.mkdirSync(path.join(root, 'wiki-meta'));
    // Plain names: every path is absent, and the vault complete.
    fs.writeFileSync(path.join(root, 'notes.md'), 'x');
    const plain = describeVaultConventions({ observations: await observeFromDisk(root, { paths: SOURCE_PRECEDENCE }), catalogue });
    assert.deepEqual([plain.complete, plain.status], [true, 'none'], 'positive control');
    // A literal percent is a name: still complete.
    fs.writeFileSync(path.join(root, '100% done.md'), 'x');
    const percent = describeVaultConventions({ observations: await observeFromDisk(root, { paths: SOURCE_PRECEDENCE }), catalogue });
    assert.equal(percent.complete, true, 'a literal % is an ordinary character');
    // A name the validator refuses, that any file system accepts: an encoded
    // spelling of a watched name.
    fs.writeFileSync(path.join(root, 'CLAUDE%2Emd'), 'x');
    const seen = await observeFromDisk(root, { paths: SOURCE_PRECEDENCE });
    assert.equal(seen.some((o) => o.state === OBSERVATION.ABSENT), false, JSON.stringify(seen.map((o) => o.state)));
    assert.equal(describeVaultConventions({ observations: seen, catalogue }).complete, false);
  });
});

test('rule 15b — disk: a BOM file gives content without the BOM and a bytes digest that is not the text digest', async () => {
  await withTempVault(async (root) => {
    const text = `## ${headingOf('source-type')}\r\n\r\nCorps accentué — é.\r\n`;
    const bytes = Buffer.concat([BOM, Buffer.from(text, 'utf8')]);
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), bytes);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), Buffer.from(text, 'utf8'));
    fs.writeFileSync(path.join(root, 'GEMINI.md'), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]));

    const [bom, plain, binary] = await observeFromDisk(root, { paths: ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md'] });

    assert.equal(bom.state, OBSERVATION.PRESENT);
    assert.equal(bom.content, text, 'the BOM is gone, the CRLF line endings are kept');
    assert.notEqual(bom.content.charCodeAt(0), 0xfeff);
    assert.deepEqual(bom.digest, { algorithm: 'sha256', domain: 'bytes', value: sha256Bytes(bytes) });
    assert.notEqual(bom.digest.value, sha256Text(bom.content));

    // Positive control: with no BOM the two digests ARE equal, so the
    // difference above is the BOM and not two unrelated hashes.
    assert.equal(plain.digest.value, sha256Text(plain.content));
    assert.equal(plain.content, bom.content);

    // Bytes that are not UTF-8 are reported, not decoded into replacement characters.
    assert.equal(binary.state, OBSERVATION.MALFORMED);
    assert.equal('content' in binary, false);
    assert.equal(binary.digest.domain, 'bytes');
    assert.deepEqual(binary.error, { code: 'not-utf8' });
  });
});

test('F5b — both adapters observe ONLY the paths of the exported lists: anything else throws, in a message that names no path', async () => {
  await withTempVault(async (root) => {
    const vault = path.join(root, 'vault');
    fs.mkdirSync(vault);
    fs.writeFileSync(path.join(vault, 'notes.md'), 'a file of the vault that is nobody\'s conventions');
    fs.writeFileSync(path.join(root, 'outside.md'), 'outside the vault');
    const marker = 'zq7pathmarker9x';
    fs.writeFileSync(path.join(vault, `${marker}.md`), 'x');

    const asked = [];
    const client = { getFile: async (p) => { asked.push(p); return { content: 'x' }; } };
    const unknownPaths = {
      'a file of the vault outside the lists': 'notes.md',
      'a path that carries a name (the review input)': `${marker}/secret.md`,
      'a file named by the marker': `${marker}.md`,
      'a traversal': '../outside.md',
      'an absolute path': path.join(root, 'outside.md'),
      'an empty path': '',
      'a number': 42,
      'nothing': undefined,
      'a source path in another case': 'claude.md',
      'a source path with a trailing dot': 'CLAUDE.md.',
      'a source path with backslashes': 'wiki-meta\\CLAUDE.md',
      'a source path through a dot segment': './CLAUDE.md',
      'an alternate data stream of a source': 'CLAUDE.md::$DATA',
      'a host DIRECTORY asked as a file': '.cursor/rules',
      'a host FILE asked as a directory': { path: 'AGENTS.md', kind: 'directory' },
      'a source asked as a directory': { path: 'CLAUDE.md', kind: 'directory' },
    };
    for (const [name, entry] of Object.entries(unknownPaths)) {
      for (const [adapter, call] of Object.entries({
        disk: () => observeFromDisk(vault, { paths: ['CLAUDE.md', entry] }),
        rest: () => observeOverRest(client, { paths: ['CLAUDE.md', entry] }),
      })) {
        await assert.rejects(call, (err) => {
          assert.ok(err instanceof TypeError, `${adapter} / ${name}: a TypeError`);
          assert.equal(err.message.includes(marker), false, `${adapter} / ${name}: the message names no path`);
          assert.equal(err.message.includes('outside'), false, `${adapter} / ${name}`);
          assert.equal(err.message.includes('notes'), false, `${adapter} / ${name}`);
          assert.match(err.message, /1\/2 requested path/, `${adapter} / ${name}: it counts, with its denominator`);
          return true;
        }, `${adapter} / ${name}`);
      }
    }
    assert.deepEqual(asked, [], 'a refused list reads NOTHING — not even its valid members');

    // Positive control: every member of the two lists is accepted, by both.
    const everything = [...SOURCE_PRECEDENCE, ...HOST_INSTRUCTION_PATHS.map((h) => ({ path: h.path, kind: h.kind }))];
    const onDisk = await observeFromDisk(vault, { paths: everything });
    const overRest = await observeOverRest(client, { paths: everything });
    assert.equal(onDisk.length, everything.length);
    assert.equal(overRest.length, everything.length);
    assert.ok(onDisk.every((o) => o.state === OBSERVATION.ABSENT), 'an empty vault: every known entry is confirmed absent');
    // And none of them is a spelling the second lock refuses.
    for (const e of everything) {
      const rel = typeof e === 'string' ? e : e.path;
      for (const platform of ['win32', 'linux', 'darwin']) assert.ok(Array.isArray(vaultPathSegments(rel, platform)), `${rel} on ${platform}`);
    }
  });
});

test('G — the path lock refuses what Windows resolves elsewhere: device names, trailing dots and spaces, streams, traversal', () => {
  const refusedEverywhere = [
    '', '..', '../outside.md', 'a/../b', '/etc/passwd', '\\\\server\\share\\x', 'C:/x', 'c:\\x', 'a\0b',
    // Device names: bare, with an extension, in any case, at any depth.
    'NUL', 'nul', 'CON', 'con.txt', 'PRN', 'AUX', 'aux.md', 'COM1', 'com9.log', 'LPT1', 'lpt9', 'wiki-meta/NUL', 'NUL/CLAUDE.md', 'Con.tar.gz',
    // Windows drops a trailing dot or space: another spelling of another name.
    'CLAUDE.md.', 'CLAUDE.md ', 'CLAUDE.md..', 'wiki-meta./CLAUDE.md', 'wiki-meta /CLAUDE.md', 'Documentation/CLAUDE.md. ',
  ];
  for (const rel of refusedEverywhere) {
    for (const platform of ['win32', 'linux', 'darwin']) assert.equal(vaultPathSegments(rel, platform), null, `${JSON.stringify(rel)} on ${platform}`);
  }
  for (const notAString of [undefined, null, 42, {}, ['CLAUDE.md']]) assert.equal(vaultPathSegments(notAString), null);
  // A colon addresses an alternate data stream on Windows, and is a character elsewhere.
  assert.equal(vaultPathSegments('CLAUDE.md::$DATA', 'win32'), null);
  assert.equal(vaultPathSegments('CLAUDE.md:stream', 'win32'), null);
  assert.deepEqual(vaultPathSegments('ab:c.md', 'linux'), ['ab:c.md']);
  assert.equal(vaultPathSegments('a:b.md', 'linux'), null, 'one letter then a colon is a drive, on any platform');
  // Positive controls: names that only LOOK like the refused ones.
  assert.deepEqual(vaultPathSegments('CLAUDE.md'), ['CLAUDE.md']);
  assert.deepEqual(vaultPathSegments('wiki-meta/conventions.md'), ['wiki-meta', 'conventions.md']);
  assert.deepEqual(vaultPathSegments('./wiki-meta//CLAUDE.md'), ['wiki-meta', 'CLAUDE.md']);
  assert.deepEqual(vaultPathSegments('CONVENTIONS.md'), ['CONVENTIONS.md'], 'CON is a device, CONVENTIONS is a word');
  assert.deepEqual(vaultPathSegments('COM10'), ['COM10']);
  assert.deepEqual(vaultPathSegments('nulls.md'), ['nulls.md']);
  assert.deepEqual(vaultPathSegments('.cursor/rules'), ['.cursor', 'rules']);
});

test('G — disk: a root that vanishes during the walk confirms NOTHING: every absence of the run becomes root-unstable', async () => {
  const realLstat = fsp.lstat;
  const text = `## ${headingOf('source-type')}\n\nBody.\n`;
  /** Run `fn` with `lstat` calling `before(target)` first — the one seam a filesystem race needs. */
  const withLstatHook = async (before, fn) => {
    fsp.lstat = async (target, ...rest) => {
      before(String(target));
      return realLstat(target, ...rest);
    };
    try {
      return await fn();
    } finally {
      fsp.lstat = realLstat;
    }
  };

  await withTempVault(async (root) => {
    const make = (name) => {
      const vault = path.join(root, name);
      fs.mkdirSync(path.join(vault, 'wiki-meta'), { recursive: true });
      fs.writeFileSync(path.join(vault, 'wiki-meta', 'conventions.md'), text);
      return vault;
    };

    // Positive control FIRST: the hook installed and doing nothing, the vault
    // is read as it is — three confirmed absences.
    const steady = make('steady');
    let hooked = 0;
    const calm = await withLstatHook(() => { hooked += 1; }, () => observeFromDisk(steady, { paths: SOURCE_PRECEDENCE }));
    assert.ok(hooked > 0, 'the hook is on the path the adapter takes (else the cases below prove nothing)');
    assert.deepEqual(calm.map((o) => o.state), ['present', 'absent', 'absent', 'absent']);

    // 1. THE REVIEW INPUT: the root is resolved and verified, then goes away —
    //    every lstat below it answers ENOENT, exactly as a missing file does.
    const dropped = make('dropped');
    let removed = false;
    const afterDrop = await withLstatHook(() => {
      if (!removed) { removed = true; fs.rmSync(dropped, { recursive: true, force: true }); }
    }, () => observeFromDisk(dropped, { paths: SOURCE_PRECEDENCE }));
    assert.equal(fs.existsSync(dropped), false, 'the root really went away');
    for (const o of afterDrop) {
      assert.equal(o.state, OBSERVATION.INACCESSIBLE, o.path);
      assert.notEqual(o.state, OBSERVATION.ABSENT, o.path);
      assert.deepEqual(o.error, { code: 'root-unstable' }, o.path);
    }
    const description = describeVaultConventions({ observations: afterDrop, catalogue });
    assert.deepEqual([description.complete, description.status], [false, 'incomplete']);
    assert.equal(planConventionsMerge(description, { catalogue, catalogueVersion: 't' }).feasible, false);

    // 2. Mid-run: the canonical file is read, THEN the root goes. Since the
    //    sixth review the run is one snapshot: the file read is withdrawn
    //    with the absences after it.
    const midway = make('midway');
    let gone = false;
    const afterMidway = await withLstatHook((target) => {
      if (!gone && path.basename(target) === 'CLAUDE.md') { gone = true; fs.rmSync(midway, { recursive: true, force: true }); }
    }, () => observeFromDisk(midway, { paths: SOURCE_PRECEDENCE }));
    assert.deepEqual(afterMidway.map((o) => [o.state, o.error]), Array(4).fill([OBSERVATION.INACCESSIBLE, { code: 'root-unstable' }]));

    // 3. The root is REPLACED by another directory at the same path: it
    //    resolves, it is a directory, it can be listed — and it is not the
    //    directory the run started under.
    const swapped = make('swapped');
    let swappedOut = false;
    const afterSwap = await withLstatHook(() => {
      if (!swappedOut) { swappedOut = true; fs.renameSync(swapped, path.join(root, 'swapped-away')); fs.mkdirSync(swapped); }
    }, () => observeFromDisk(swapped, { paths: SOURCE_PRECEDENCE }));
    const identified = fs.statSync(swapped).ino !== 0 && fs.statSync(path.join(root, 'swapped-away')).ino !== 0;
    if (identified) {
      assert.ok(afterSwap.every((o) => o.state === OBSERVATION.INACCESSIBLE && o.error.code === 'root-unstable'), JSON.stringify(afterSwap));
    }
    assert.ok(DISK_ERROR_CODES.includes('root-unstable'));
  });
});

test('E — disk: an absence the final directory listing contradicts confirms NOTHING: every absence of the run becomes root-unstable', async () => {
  const realLstat = fsp.lstat;
  const text = `## ${headingOf('source-type')}\n\nBody.\n`;
  /** Run `fn` with `lstat` answering ENOENT for the entries `lie(target)` names — a file that appears after it was probed. */
  const withBlindLstat = async (lie, fn) => {
    let lied = 0;
    fsp.lstat = async (target, ...rest) => {
      if (lie(String(target))) { lied += 1; throw Object.assign(new Error('gone'), { code: 'ENOENT' }); }
      return realLstat(target, ...rest);
    };
    try {
      return [await fn(), lied];
    } finally {
      fsp.lstat = realLstat;
    }
  };
  const unstable = [OBSERVATION.INACCESSIBLE, { code: 'root-unstable' }];

  await withTempVault(async (root) => {
    // 1. THE REVIEW INPUT: `CLAUDE.md` is there, its lstat says ENOENT, and
    //    the root can still be listed — with the file in the listing.
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), text);
    const [seen, lied] = await withBlindLstat((t) => path.dirname(t) === realRootOf(root) && path.basename(t) === 'CLAUDE.md',
      () => observeFromDisk(root, { paths: SOURCE_PRECEDENCE }));
    assert.ok(lied > 0, 'the hook answered for the file (else this proves nothing)');
    assert.deepEqual(seen.map((o) => [o.state, o.error]), Array(4).fill(unstable), '0/4 absences are believed');
    const description = describeVaultConventions({ observations: seen, catalogue });
    assert.deepEqual([description.complete, description.status], [false, 'incomplete']);
    // Positive control: without the hook the same vault is read, and the
    // three other absences hold.
    assert.deepEqual((await observeFromDisk(root, { paths: SOURCE_PRECEDENCE })).map((o) => o.state), ['absent', 'present', 'absent', 'absent']);
  });

  await withTempVault(async (root) => {
    // 2. The same in a PARENT directory of a source path: `wiki-meta` is
    //    there, `wiki-meta/conventions.md` is listed in it, its lstat lies.
    fs.mkdirSync(path.join(root, 'wiki-meta'));
    fs.writeFileSync(path.join(root, 'wiki-meta', 'conventions.md'), text);
    const [seen, lied] = await withBlindLstat((t) => path.basename(t) === 'conventions.md', () => observeFromDisk(root, { paths: SOURCE_PRECEDENCE }));
    assert.ok(lied > 0);
    assert.deepEqual(seen.map((o) => [o.state, o.error]), Array(4).fill(unstable));
  });

  await withTempVault(async (root) => {
    // 3. The listing is compared CASE-FOLDED: `claude.md` listed, `CLAUDE.md`
    //    observed absent. On the volumes these vaults sit on they are one entry.
    fs.writeFileSync(path.join(root, 'claude.md'), text);
    const [seen] = await withBlindLstat((t) => path.basename(t).toLowerCase() === 'claude.md' && path.dirname(t) === realRootOf(root),
      () => observeFromDisk(root, { paths: SOURCE_PRECEDENCE }));
    assert.deepEqual(seen.map((o) => [o.state, o.error]), Array(4).fill(unstable));
  });

  await withTempVault(async (root) => {
    // 4. Positive controls — a listing that contradicts nothing leaves the
    //    absences alone: other names, a missing parent directory, and a
    //    DIRECTORY probe that a regular file of that name does not contradict.
    fs.writeFileSync(path.join(root, 'README.md'), 'x');
    fs.writeFileSync(path.join(root, 'CLAUDE.md.bak'), 'x');
    fs.writeFileSync(path.join(root, '.clinerules'), 'x');
    const seen = await observeFromDisk(root, { paths: [...SOURCE_PRECEDENCE, { path: '.clinerules', kind: 'directory' }] });
    assert.deepEqual(seen.slice(0, 4).map((o) => o.state), ['absent', 'absent', 'absent', 'absent']);
    assert.deepEqual([seen[4].kind, seen[4].state], ['directory', OBSERVATION.ABSENT]);
  });
});

test('F — disk: a regular file with a second name (a hard link) is INACCESSIBLE — never read, never ABSENT', async (t) => {
  const text = `## ${headingOf('source-type')}\n\nBody.\n`;
  await withTempVault(async (root) => {
    const outside = path.join(root, 'elsewhere.md');
    const vault = path.join(root, 'vault');
    fs.mkdirSync(vault);
    fs.writeFileSync(outside, text);
    try {
      fs.linkSync(outside, path.join(vault, 'CLAUDE.md'));
    } catch (err) {
      t.skip(`this machine refuses a hard link in its temporary directory (${err.code}): the hard-link refusal was NOT exercised`);
      return;
    }
    if (fs.lstatSync(path.join(vault, 'CLAUDE.md')).nlink < 2) {
      t.skip('this filesystem reports no link count: the hard-link refusal was NOT exercised');
      return;
    }
    const seen = await observeFromDisk(vault, { paths: SOURCE_PRECEDENCE });
    assert.deepEqual(seen[1], { path: 'CLAUDE.md', state: OBSERVATION.INACCESSIBLE, error: { code: 'hard-link' } });
    assert.equal('content' in seen[1] || 'digest' in seen[1], false, 'nothing of the file is carried');
    assert.deepEqual(seen.filter((o, i) => i !== 1).map((o) => o.state), ['absent', 'absent', 'absent']);
    const description = describeVaultConventions({ observations: seen, catalogue });
    assert.deepEqual([description.complete, description.status, description.candidates], [false, 'incomplete', []]);
    assert.ok(DISK_ERROR_CODES.includes('hard-link'));

    // Positive control: the second name removed, the SAME file is read.
    fs.rmSync(outside);
    const alone = await observeFromDisk(vault, { paths: SOURCE_PRECEDENCE });
    assert.deepEqual([alone[1].state, alone[1].content], [OBSERVATION.PRESENT, text]);
  });
});

test('F5c — disk: an errno travels only when it is on the closed list', async () => {
  assert.ok(Object.isFrozen(DISK_ERRNOS));
  for (const known of ['ENOENT', 'EACCES', 'EPERM', 'EBUSY', 'EIO', 'ELOOP']) assert.ok(DISK_ERRNOS.includes(known), known);
  const realLstat = fsp.lstat;
  await withTempVault(async (root) => {
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), 'x');
    const failingWith = async (code) => {
      fsp.lstat = async () => { throw Object.assign(new Error(`${code} happened`), { code }); };
      try {
        return (await observeFromDisk(root, { paths: ['CLAUDE.md'] }))[0];
      } finally {
        fsp.lstat = realLstat;
      }
    };
    assert.deepEqual((await failingWith('EACCES')).error, { code: 'io-error', errno: 'EACCES' });
    assert.deepEqual((await failingWith('EBUSY')).error, { code: 'io-error', errno: 'EBUSY' });
    // The shape of an errno name is not enough: a provider's own word, upper
    // case or not, does not travel.
    for (const invented of ['EJANEDOE', 'EZQ7MARKER9X', 'E2BIG_BUT_NOT_LISTED', 'Jane Doe', 404, undefined]) {
      const o = await failingWith(invented);
      assert.deepEqual([o.state, o.error], [OBSERVATION.INACCESSIBLE, { code: 'io-error' }], String(invented));
    }
    // Positive control: with the real lstat back, the file is read.
    assert.equal((await observeFromDisk(root, { paths: ['CLAUDE.md'] }))[0].state, OBSERVATION.PRESENT);
  });
});

test('rule 15c — disk: the adapter probes a directory entry without reading it', async () => {
  await withTempVault(async (root) => {
    const vault = path.join(root, 'vault');
    fs.mkdirSync(path.join(vault, '.cursor', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(vault, '.clinerules'), 'a file, not a folder');

    const probed = await observeFromDisk(vault, { paths: [
      { path: '.cursor/rules', kind: 'directory' },
      { path: '.clinerules', kind: 'directory' },
      { path: '.windsurf/rules', kind: 'directory' },
      { path: '.clinerules', kind: 'file' },
    ] });
    assert.deepEqual(probed.map((o) => [o.path, o.kind, o.state]), [
      ['.cursor/rules', 'directory', OBSERVATION.PRESENT],
      ['.clinerules', 'directory', OBSERVATION.ABSENT],
      ['.windsurf/rules', 'directory', OBSERVATION.ABSENT],
      ['.clinerules', undefined, OBSERVATION.PRESENT],
    ]);

    assert.deepEqual(await observeFromDisk(vault, {}), []);
    // No root to read under: nothing is observed, and nothing is absent.
    for (const noRoot of ['', undefined, 42]) {
      const [o] = await observeFromDisk(noRoot, { paths: ['CLAUDE.md'] });
      assert.deepEqual([o.state, o.error], [OBSERVATION.INACCESSIBLE, { code: 'invalid-path' }], String(noRoot));
    }
  });
});

test('F2 — disk: a directory link on the way (a junction on Windows) is INACCESSIBLE — never followed, never ABSENT', async (t) => {
  await withTempVault(async (root) => {
    const vault = path.join(root, 'vault');
    const outside = path.join(root, 'outside');
    fs.mkdirSync(vault);
    fs.mkdirSync(outside);
    const secret = 'PRIVATE-TEXT-OUTSIDE-THE-VAULT';
    fs.writeFileSync(path.join(outside, 'conventions.md'), `## ${headingOf('source-type')}\n\n${secret}\n`);
    fs.writeFileSync(path.join(outside, 'CLAUDE.md'), secret);

    // vault/wiki-meta -> outside (the review's second input)
    const refused = tryLink(outside, path.join(vault, 'wiki-meta'), DIRECTORY_LINK);
    if (refused !== null) {
      t.skip(`this machine refuses a directory link of type "${DIRECTORY_LINK}" (${refused}): the link case did not run`);
      return;
    }
    // vault/Documentation -> a target that does not exist (a dangling link)
    const dangling = tryLink(path.join(root, 'gone'), path.join(vault, 'Documentation'), DIRECTORY_LINK);
    // vault/.windsurf -> vault/.devin: a link that stays INSIDE the vault is refused too
    fs.mkdirSync(path.join(vault, '.devin', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(vault, '.devin', 'global_rules.md'), 'inside');
    assert.equal(tryLink(path.join(vault, '.devin'), path.join(vault, '.windsurf'), DIRECTORY_LINK), null);

    // Positive control: without the adapter's refusal the link DOES lead outside.
    assert.equal(fs.readFileSync(path.join(vault, 'wiki-meta', 'CLAUDE.md'), 'utf8'), secret);

    const seen = await observeFromDisk(vault, { paths: [
      'wiki-meta/conventions.md',
      'wiki-meta/CLAUDE.md',
      { path: '.windsurf/rules', kind: 'directory' },
      '.windsurf/global_rules.md',
      '.devin/global_rules.md',
    ] });
    for (const o of seen.slice(0, 4)) {
      assert.equal(o.state, OBSERVATION.INACCESSIBLE, o.path);
      assert.deepEqual(o.error, { code: 'symlink' }, o.path);
      assert.equal('content' in o, false, o.path);
      assert.equal('digest' in o, false, o.path);
    }
    assert.equal(JSON.stringify(seen).includes(secret), false, 'nothing outside the vault was read');
    assert.equal(seen[4].state, OBSERVATION.PRESENT, 'the same file, reached without a link, is read');

    if (dangling === null) {
      const [gone] = await observeFromDisk(vault, { paths: ['Documentation/CLAUDE.md'] });
      assert.equal(gone.state, OBSERVATION.INACCESSIBLE, 'a dangling link is an entry that exists: not ABSENT');
      assert.deepEqual(gone.error, { code: 'symlink' });
    } else {
      t.diagnostic(`SKIPPED: the dangling directory link case (${dangling})`);
    }

    // The description built on these refuses to call the vault seen.
    const description = describeVaultConventions({
      observations: await observeFromDisk(vault, { paths: SOURCE_PRECEDENCE }), catalogue,
    });
    assert.equal(description.complete, false);
    assert.equal(description.status, 'incomplete');
    assert.deepEqual(description.candidates, []);

    // The ROOT itself may be reached through a link: it is resolved once, and
    // everything below the resolved root is held to the same rule.
    fs.mkdirSync(path.join(root, 'real-vault'));
    fs.writeFileSync(path.join(root, 'real-vault', 'CLAUDE.md'), 'inside');
    assert.equal(tryLink(path.join(root, 'real-vault'), path.join(root, 'alias'), DIRECTORY_LINK), null);
    const viaAlias = await observeFromDisk(path.join(root, 'alias'), { paths: SOURCE_PRECEDENCE });
    assert.deepEqual(viaAlias.map((o) => o.state), ['absent', 'present', 'absent', 'absent'], 'a linked root is stable: its absences are kept');
    assert.equal(viaAlias[1].content, 'inside');
  });
});

test('F2 — disk: a file symlink, live or dangling, is INACCESSIBLE — never read, never ABSENT', async (t) => {
  await withTempVault(async (root) => {
    const vault = path.join(root, 'vault');
    fs.mkdirSync(vault);
    const secret = 'PRIVATE-TEXT-OUTSIDE-THE-VAULT';
    fs.writeFileSync(path.join(root, 'private.md'), secret);

    // vault/CLAUDE.md -> ../private.md (the review's first input)
    const refused = tryLink(path.join(root, 'private.md'), path.join(vault, 'CLAUDE.md'), 'file');
    if (refused !== null) {
      t.skip(`this machine refuses a file symlink (${refused}; on Windows it needs Developer Mode or an elevated process): the file-symlink case did not run — the directory-link test covers the walk`);
      return;
    }
    assert.equal(tryLink(path.join(root, 'gone.md'), path.join(vault, 'AGENTS.md'), 'file'), null);
    fs.writeFileSync(path.join(vault, 'real.md'), 'inside');
    assert.equal(tryLink(path.join(vault, 'real.md'), path.join(vault, 'GEMINI.md'), 'file'), null);
    assert.equal(tryLink(path.join(vault, 'real.md'), path.join(vault, '.clinerules'), 'file'), null);
    // Positive control: the link does lead to the private text.
    assert.equal(fs.readFileSync(path.join(vault, 'CLAUDE.md'), 'utf8'), secret);

    const seen = await observeFromDisk(vault, { paths: ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.clinerules', { path: '.clinerules', kind: 'directory' }] });
    for (const o of seen) {
      assert.equal(o.state, OBSERVATION.INACCESSIBLE, o.path);
      assert.notEqual(o.state, OBSERVATION.ABSENT, o.path);
      assert.deepEqual(o.error, { code: 'symlink' }, o.path);
      assert.equal('content' in o, false, o.path);
    }
    assert.equal(JSON.stringify(seen).includes(secret), false);
  });
});

test('F2 — disk: every error is a code of the closed list', async () => {
  assert.ok(Object.isFrozen(DISK_ERROR_CODES));
  assert.deepEqual([...DISK_ERROR_CODES].sort(), [
    'hard-link', 'invalid-path', 'io-error', 'not-regular-file', 'not-utf8', 'outside-root', 'parent-not-directory', 'root-unreadable', 'root-unstable', 'symlink',
  ]);
});

test('rule 15d — REST: a 404 is ABSENT, a 500 is INACCESSIBLE, a content that is not text is MALFORMED', async () => {
  const text = `## ${headingOf('source-type')}\n\nBody.\n`;
  const answers = {
    'wiki-meta/conventions.md': () => { throw Object.assign(new Error('Not Found'), { status: 404 }); },
    'CLAUDE.md': () => { throw Object.assign(new Error('boom at https://vault.invalid:27124/vault/CLAUDE.md'), { status: 500 }); },
    'wiki-meta/CLAUDE.md': () => served({ data: [1, 2, 3] }),
    'Documentation/CLAUDE.md': () => served(text),
    // The adapter observes known paths only: the host files stand for the
    // remaining answers.
    'AGENTS.md': () => served(null),
    'AGENT.md': () => served(0),
    'GEMINI.md': () => served(`\uFEFF${text}`),
    '.cursorrules': () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); },
    '.windsurfrules': () => { throw Object.assign(new Error('gone'), { statusCode: 404 }); },
    '.roorules': () => { throw Object.assign(new Error('[v] HTTP 404 Not Found on /vault/client.md'), { status: 404, kind: 'not_found' }); },
  };
  const asked = [];
  const getFile = async (p) => { asked.push(p); return answers[p](); };
  // The listings name the two folders and the files read, and nothing else:
  // a 404 of the accepted shape is then confirmed (R4-3), and the tree is one
  // (R5-3, R6-3: every file read is listed in its own folder).
  const listed = { '': ['wiki-meta/', 'Documentation/', 'AGENTS.md', 'AGENT.md', 'GEMINI.md'], 'wiki-meta': ['CLAUDE.md'], Documentation: ['CLAUDE.md'] };
  const seen = await observeOverRest({ getFile, listFiles: async (dir) => listed[dir] ?? [] }, { paths: Object.keys(answers) });
  const by = Object.fromEntries(seen.map((o) => [o.path, o]));
  assert.deepEqual(asked, Object.keys(answers), 'each path is asked once, in order');

  assert.deepEqual(by['wiki-meta/conventions.md'], {
    path: 'wiki-meta/conventions.md', state: OBSERVATION.ABSENT, error: { code: 'not-found', status: 404 },
  });
  // A `statusCode` with no `status` is not the shape the router's client
  // throws: absence is an allowlist of shape, and this is outside it.
  assert.deepEqual(by['.windsurfrules'], { path: '.windsurfrules', state: OBSERVATION.INACCESSIBLE, error: { code: 'http-error', status: 404 } });
  assert.equal(by['.roorules'].state, OBSERVATION.ABSENT, 'the shape the router\'s own REST client throws');

  assert.deepEqual(by['CLAUDE.md'], { path: 'CLAUDE.md', state: OBSERVATION.INACCESSIBLE, error: { code: 'http-error', status: 500 } });
  assert.deepEqual(by['.cursorrules'], { path: '.cursorrules', state: OBSERVATION.INACCESSIBLE, error: { code: 'network-error' } });
  assert.equal(JSON.stringify(seen).includes('vault.invalid'), false, 'no error message, so no URL, leaves the adapter');

  for (const p of ['wiki-meta/CLAUDE.md', 'AGENTS.md', 'AGENT.md']) {
    assert.equal(by[p].state, OBSERVATION.MALFORMED, p);
    assert.deepEqual(by[p].error, { code: 'not-text' }, p);
    assert.equal('content' in by[p], false, p);
  }

  assert.deepEqual(by['Documentation/CLAUDE.md'], {
    path: 'Documentation/CLAUDE.md',
    state: OBSERVATION.PRESENT,
    content: text,
    digest: { algorithm: 'sha256', domain: 'text', value: sha256Text(text) },
  });
  // The text digest is the router's own fingerprint of the file, BOM or not.
  // The content is handed on AS ANSWERED: the production client's decoder
  // already removed the encoding's BOM, and a BOM still there is a character (R4-1).
  assert.equal(by['GEMINI.md'].content, `\uFEFF${text}`);
  assert.equal(by['GEMINI.md'].digest.value, contentSha256(`\uFEFF${text}`));
  assert.equal(by['GEMINI.md'].digest.value, by['Documentation/CLAUDE.md'].digest.value);

  // The four source paths as answered above: one unreadable, one malformed —
  // the vault is not seen, whatever the two readable answers say.
  const description = describeVaultConventions({ observations: seen.filter((o) => SOURCE_PRECEDENCE.includes(o.path)), catalogue });
  assert.equal(description.status, 'incomplete');
  assert.deepEqual(description.sources.map((s) => s.state), ['absent', 'inaccessible', 'malformed', 'present']);
});

test('F1 — REST: absence is a structured numeric 404 and nothing else — never a message, never a contradicted status', async () => {
  const reject = (fields, message = 'x') => () => { throw Object.assign(new Error(message), fields); };
  const notAbsent = {
    // The review input: a 500 whose body, quoted in the message, holds "404".
    'a 500 whose message says 404': reject({ status: 500 }, 'upstream 404'),
    'a message that says 404 and no status': reject({}, 'HTTP 404 Not Found'),
    'a server error as the REST client throws it': reject({ status: 500, kind: 'server_error' }, '[v] HTTP 500 Internal Server Error on /vault/x: {"errorCode":404}'),
    'status 404 contradicted by statusCode 500': reject({ status: 404, statusCode: 500 }),
    'statusCode 404 contradicted by status 500': reject({ status: 500, statusCode: 404 }),
    'a 404 as a string': reject({ status: '404' }),
    'a 404 contradicted by the response it carries': reject({ status: 404, response: { status: 502 } }),
    'a 404 from an access proxy, not from the vault': reject({ status: 404, kind: 'cf_access' }),
    'a code of 404': reject({ code: 404 }),
    'a code of "404"': reject({ code: '404' }),
    'a plain string rejection': () => { throw '404'; },
    'a rejection with nothing': () => { throw undefined; },
    'a 404 object that is not numeric': reject({ status: { valueOf: () => 404 } }),
    'NaN': reject({ status: Number.NaN }),
    // --- the second review -------------------------------------------------
    // Input 1: the 404 is not the error's own — it sits on a carried response.
    'a 404 only on the carried response (review 2)': reject({ response: { status: 404 } }),
    'a 404 only on the carried response, as statusCode': reject({ response: { statusCode: 404 } }),
    'a 404 only on the cause': reject({ cause: { status: 404 } }),
    // Input 2: a 404 beside a transport failure. No answer was delivered.
    'a 404 with a transport code (review 2)': reject({ status: 404, code: 'ECONNRESET' }),
    'a 404 with a transport code on the cause': reject({ status: 404, cause: { code: 'ETIMEDOUT' } }),
    'a 404 with an errno this file does not list': reject({ status: 404, code: 'ESOMETHING' }),
    'a 404 with an undici code': reject({ status: 404, code: 'UND_ERR_SOCKET' }),
    'a 404 with a resolver code': reject({ status: 404, cause: { code: 'EAI_AGAIN' } }),
    'a 404 contradicted by the response statusCode': reject({ status: 404, response: { statusCode: 500 } }),
    'a 404 contradicted by the cause': reject({ statusCode: 404, cause: { status: 503 } }),
    'a 404 whose carried status is the string "404"': reject({ status: 404, response: { status: '404' } }),
    'a 404 of kind timeout': reject({ status: 404, kind: 'timeout' }),
    // --- the third review: absence is an ALLOWLIST OF SHAPE ------------------
    'a 404 with ERR_NETWORK (review 3)': reject({ status: 404, code: 'ERR_NETWORK' }),
    'a 404 with UND_ERR_ABORTED (review 3)': reject({ status: 404, code: 'UND_ERR_ABORTED' }),
    'a 404 whose cause carries a response of 503 (review 3)': reject({ status: 404, cause: { response: { status: 503 } } }),
    'a 404 with any code at all': reject({ status: 404, code: 'ERR_BAD_REQUEST' }),
    'a 404 with an empty code': reject({ status: 404, code: '' }),
    'a 404 with a null code': reject({ status: 404, code: null }),
    'a 404 with a cause that agrees': reject({ status: 404, cause: { status: 404 } }),
    'a 404 with an empty cause': reject({ status: 404, cause: {} }),
    'a 404 with a cause of undefined': reject({ status: 404, cause: undefined }),
    'a 404 with a response that agrees': reject({ status: 404, response: { status: 404, statusCode: 404 } }),
    'a 404 with a response of undefined': reject({ status: 404, response: undefined }),
    'a statusCode of 404 with no status': reject({ statusCode: 404 }),
    'a 404 of kind unknown (the client\'s default kind)': reject({ status: 404, kind: 'unknown' }),
    'a 404 of every other kind the client knows': reject({ status: 404, kind: 'unreachable' }),
    'a 404 of kind unauthorized': reject({ status: 404, kind: 'unauthorized' }),
    'a 404 of kind forbidden': reject({ status: 404, kind: 'forbidden' }),
    'a 404 of kind conflict': reject({ status: 404, kind: 'conflict' }),
    'a 404 of kind server_error': reject({ status: 404, kind: 'server_error' }),
    'a 404 of a kind in another case': reject({ status: 404, kind: 'NOT_FOUND' }),
    'a 404 of kind null': reject({ status: 404, kind: null }),
    'a 404 inherited from a prototype': () => { throw Object.create({ status: 404 }); },
    'a 404 as a boxed number': reject({ status: Object(404) }),
    'a 404.5': reject({ status: 404.5 }),
  };
  // One call per case, on a known path: the adapter observes nothing else.
  for (const [name, getFile] of Object.entries(notAbsent)) {
    // With a listing that WOULD confirm the absence: only the error's shape is judged.
    const [o] = await observeOverRest({ getFile: async () => getFile(), listFiles: async () => [] }, { paths: ['CLAUDE.md'] });
    assert.equal(o.state, OBSERVATION.INACCESSIBLE, name);
    assert.notEqual(o.state, OBSERVATION.ABSENT, name);
    assert.ok(REST_ERROR_CODES.includes(o.error.code), `${name}: "${o.error.code}" is on the closed list`);
    assert.notEqual(o.error.code, 'not-found', name);
  }

  // The review's consequence: that rejection on EVERY source path used to
  // describe a complete, empty, feasible vault.
  const everywhere = await observeOverRest({ getFile: notAbsent['a 500 whose message says 404'], listFiles: async () => [] }, { paths: SOURCE_PRECEDENCE });
  const description = describeVaultConventions({ observations: everywhere, catalogue });
  assert.equal(description.complete, false);
  assert.equal(description.status, 'incomplete');
  const merged = planConventionsMerge(description, { catalogue, catalogueVersion: 't' });
  assert.equal(merged.feasible, false);
  assert.deepEqual(merged.blockers, ['incomplete-observation']);

  // A caller can no longer swap the predicate for a looser one.
  const loose = await observeOverRest(
    { getFile: async () => { throw new Error('nope'); }, isNotFound: () => true, listFiles: async () => [] },
    { paths: ['CLAUDE.md'] },
  );
  assert.equal(loose[0].state, OBSERVATION.INACCESSIBLE);

  // Positive control: THE WHOLE ALLOWLIST. The error's own numeric 404, no
  // `cause`, no `response`, no `code`, and the not-found kind or none.
  const absences = {
    'status': { status: 404 },
    'status and statusCode': { status: 404, statusCode: 404 },
    'the client\'s kind': { status: 404, kind: 'not_found' },
    'both, and the client\'s kind': { status: 404, statusCode: 404, kind: 'not_found' },
    'fields that say nothing of the transport': { status: 404, kind: 'not_found', vaultName: 'v', urlPath: '/vault/x', hint: 'h' },
  };
  for (const [name, fields] of Object.entries(absences)) {
    const [o] = await observeOverRest({ getFile: async () => { throw Object.assign(new Error('500 internal'), fields); }, listFiles: async () => [] }, { paths: ['CLAUDE.md'] });
    assert.deepEqual(o, { path: 'CLAUDE.md', state: OBSERVATION.ABSENT, error: { code: 'not-found', status: 404 } }, name);
  }

  // THE PRODUCTION SHAPE, NOT A COPY OF IT: the error the router's own REST
  // client builds for a 404 is inside the allowlist. If that class gains a
  // `code` or a `cause`, every absence becomes INACCESSIBLE — and this fails.
  const { RestApiError } = await import('../src/rest-client.mjs');
  const thrown = new RestApiError('[v] HTTP 404 Not Found on /vault/CLAUDE.md', { status: 404, kind: 'not_found', vaultName: 'v', urlPath: '/vault/CLAUDE.md' });
  assert.deepEqual([thrown.status, thrown.kind, thrown.code, 'cause' in thrown, 'response' in thrown], [404, 'not_found', undefined, false, false]);
  const [real] = await observeOverRest({ getFile: async () => { throw thrown; }, listFiles: async () => [] }, { paths: ['CLAUDE.md'] });
  assert.deepEqual(real, { path: 'CLAUDE.md', state: OBSERVATION.ABSENT, error: { code: 'not-found', status: 404 } });
});

test('F5 — REST: an error is a code of a closed list and a numeric status — nothing an upstream wrote', async () => {
  assert.deepEqual([...REST_ERROR_CODES].sort(), ['http-error', 'listing-contradicts', 'listing-unavailable', 'network-error', 'not-found', 'not-text', 'read-not-authoritative', 'unknown']);
  assert.ok(Object.isFrozen(REST_ERROR_CODES));
  const cases = {
    'jane-code': [{ code: 'Jane Doe' }, { code: 'unknown' }],
    'jane-status': [{ status: 'Jane Doe' }, { code: 'unknown' }],
    'jane-kind': [{ kind: 'Jane Doe' }, { code: 'unknown' }],
    'timeout': [{ kind: 'timeout' }, { code: 'network-error' }],
    'unreachable': [{ kind: 'unreachable' }, { code: 'network-error' }],
    'reset': [{ code: 'ECONNRESET' }, { code: 'network-error' }],
    'forbidden': [{ status: 403, kind: 'forbidden' }, { code: 'http-error', status: 403 }],
    'status-out-of-range': [{ status: 99999 }, { code: 'unknown' }],
    'status-float': [{ status: 500.5 }, { code: 'unknown' }],
    'disagreeing': [{ status: 500, statusCode: 503 }, { code: 'http-error' }],
  };
  const seen = [];
  for (const [name, [fields, expected]] of Object.entries(cases)) {
    const [o] = await observeOverRest(
      { getFile: async () => { throw Object.assign(new Error('Jane Doe wrote this'), fields); } },
      { paths: ['CLAUDE.md'] },
    );
    assert.equal(o.state, OBSERVATION.INACCESSIBLE, name);
    assert.deepEqual(o.error, expected, name);
    seen.push(o);
  }
  assert.equal(JSON.stringify(seen).includes('Jane'), false);
});

test('rule 15e — REST: a directory entry and a missing client are UNKNOWN, never asked and never ABSENT', async () => {
  const asked = [];
  const getFile = async (p) => { asked.push(p); return served('x'); };
  const paths = [{ path: '.cursor/rules', kind: 'directory' }, { path: '.clinerules', kind: 'directory' }, 'AGENTS.md'];
  const seen = await observeOverRest({ getFile, listFiles: async () => ['AGENTS.md'] }, { paths });
  assert.deepEqual(seen.map((o) => o.state), [OBSERVATION.UNKNOWN, OBSERVATION.UNKNOWN, OBSERVATION.PRESENT]);
  assert.deepEqual(asked, ['AGENTS.md']);
  // Without a listing client a file read cannot be held to its listing
  // (R6-3): it is not PRESENT either.
  const unlisted = await observeOverRest({ getFile }, { paths: ['AGENTS.md'] });
  assert.deepEqual(unlisted.map((o) => [o.state, o.error?.code]), [[OBSERVATION.INACCESSIBLE, 'listing-unavailable']]);

  const noClient = await observeOverRest({}, { paths: ['CLAUDE.md'] });
  assert.deepEqual(noClient, [{ path: 'CLAUDE.md', state: OBSERVATION.UNKNOWN }]);
});

// ---------------------------------------------------------------------------
// F5 — the privacy sweep
// ---------------------------------------------------------------------------

/**
 * THE ONE HELPER. `scenario` maps a source path to what the vault holds
 * there: a string is the file's text, an Error is what reading it rejects
 * with. The helper observes the scenario over REST, classifies every text,
 * describes the vault and plans the merge — and asserts that `marker`, which
 * the caller planted in every position the vault controls, is in none of:
 * the observations (their `content` apart: that IS the file), each
 * classification, the description, the plan.
 *
 * It returns what it built, so that a caller can also assert the scenario
 * reached the branch it was written for.
 */
async function assertNoVaultTextLeaves(marker, scenario, options = {}) {
  const getFile = async (p) => {
    if (!(p in scenario)) throw Object.assign(new Error('Not Found'), { status: 404 });
    if (scenario[p] instanceof Error) throw scenario[p];
    return served(scenario[p]);
  };
  // The listings carry the marker too: names a listing returns are compared,
  // never echoed. They name the scenario's own files and folders, so that
  // the tree is one (R5-3).
  const listFiles = async (dir) => {
    const here = Object.keys(scenario).map((p) => p.split('/')).filter((s) => s.slice(0, -1).join('/') === dir).map((s) => s.at(-1));
    const folders = dir === '' ? [...new Set(Object.keys(scenario).filter((p) => p.includes('/')).map((p) => `${p.split('/')[0]}/`))] : [];
    return ['README.md', `${marker}.md`, `${marker}/`, ...here, ...folders];
  };
  const observations = await observeOverRest({ getFile, listFiles }, { paths: SOURCE_PRECEDENCE });
  // Positive control FIRST: the marker really is in what the vault holds, so
  // a clean sweep below is a finding and not an empty search.
  const planted = Object.values(scenario).map((v) => (v instanceof Error ? `${v.message} ${JSON.stringify({ ...v })}` : v)).join('\n');
  assert.ok(planted.includes(marker), 'the scenario holds the marker');
  assert.ok(planted.split(marker).length - 1 >= (options.atLeast ?? 1), `the marker is planted at least ${options.atLeast ?? 1} time(s)`);

  const withoutContent = observations.map(({ content, ...rest }) => rest);
  const classifications = Object.values(scenario)
    .filter((v) => typeof v === 'string')
    .map((text) => classifyConventionsDocument(text, catalogue, options));

  // THE CHANNELS THE SECOND REVIEW FOUND OPEN, planted on every call:
  //   - backups, whose folder and whose own name carry the marker — beside a
  //     real source, in a folder of their own, and under a source's name;
  //   - a host observation whose path is the marker;
  //   - a path REQUESTED from each adapter that is the marker.
  const backups = [
    { path: `${marker}/CLAUDE.md.bak-2026-09-11` },
    { path: `${marker}.md.bak-2026-09-11` },
    { path: `wiki-meta/${marker}.md.bak-2026-09-11` },
    { path: `CLAUDE.md.bak-${marker}` },
    { path: 'CLAUDE.md.bak-2026-09-11', digest: { algorithm: 'sha256', domain: 'bytes', value: marker } },
  ];
  const hostObservations = [
    { path: `${marker}.md`, kind: 'file', state: OBSERVATION.PRESENT },
    { path: `.cursor/${marker}`, kind: 'directory', state: OBSERVATION.PRESENT },
    { path: 'AGENTS.md', kind: 'file', state: marker },
  ];
  const description = describeVaultConventions({ observations, catalogue, ...options, backups, hostObservations });
  const merged = planConventionsMerge(description, { catalogue, catalogueVersion: 'privacy-sweep' });
  // Two of the five name a backup of a source, beside that source: the dated
  // one and the one whose suffix is the marker. The dated one carries a
  // digest (the marker) with no content to verify it against: since the fifth
  // adoption review that item is malformed and not counted. The channel is
  // open — and carries a number.
  assert.deepEqual(description.backups, { 'wiki-meta': 0, '.': 1, Documentation: 0 });

  const refusals = [];
  for (const call of [
    () => observeOverRest({ getFile }, { paths: [`${marker}/secret.md`] }),
    () => observeFromDisk(os.tmpdir(), { paths: [`${marker}.md`, { path: marker, kind: 'directory' }] }),
  ]) {
    await assert.rejects(call, (err) => { refusals.push({ name: err.name, message: err.message, stack: String(err.stack) }); return err instanceof TypeError; });
  }
  assert.equal(refusals.length, 2, 'both adapters refused the requested path');

  // The marker itself — and its sha256, bare and as a heading would be
  // normalised: a digest of a first name confirms the first name.
  const digests = [marker, marker.toLowerCase(), marker.toUpperCase(), `## ${marker}`].map((t) => sha256Text(t));
  for (const [what, value] of Object.entries({
    observations: withoutContent, classifications, description, plan: merged, 'the refusal of a requested path': refusals,
  })) {
    const json = JSON.stringify(value);
    assert.equal(json.includes(marker), false, `${what} must not carry vault-authored text (marker found)`);
    assert.equal(json.toLowerCase().includes(marker.toLowerCase()), false, `${what}: not even case-folded`);
    for (const digest of digests) assert.equal(json.includes(digest), false, `${what} must not carry a digest of the marker`);
  }
  // Positive control for the digest search: a value that does hold it is caught.
  assert.equal(JSON.stringify({ leaked: sha256Text(marker) }).includes(digests[0]), true);
  return { observations, classifications, description, plan: merged };
}

test('F5 — privacy: a marker planted in every vault-controlled position reaches no observation, classification, description or plan', async () => {
  // Lower-case letters and digits: a legal header key, a legal header value,
  // a legal heading, a legal list item — so that it can sit everywhere.
  const marker = 'zq7vaultmarker9x';
  const H = (id) => `## ${headingOf(id)}`;

  // 1. A MANAGED file: marker as a header key, a header value, an unknown
  //    heading, a section body, a language line, a member item.
  const managed = [
    `---\ntype: vault-conventions\nschema: 1\n${marker}: ${marker}\n---\n`,
    `${H('source-type')}\n\nBody ${marker}.\n`,
    `${H('languages')}\n\n**Languages of this vault: ${marker}**\n`,
    `${H('family-routing')}\n\nRouting ${marker}.\n`,
    // Three distinct names: the Members grammar refuses a name listed twice (R5-6).
    `## Members\n\n- ${marker} — ${marker}b\n* ${marker}c\n`,
    `## ${marker}\n\n${marker}\n`,
    `### ${marker} below\n\n${marker}\n`,
  ].join('\n');
  // 2. A LEGACY candidate with a customised body the library differs from,
  //    and an example quoted in a fence.
  const legacy = [
    `# ${marker}\n`,
    `~~~${marker}\n${H('wiki-query-first')}\n${marker}\n~~~\n`,
    `${H('heading-hierarchy')}\n\n${marker}\n`,
    // (A setext heading made the file out of profile since round 4: the
    // marker sits in a plain paragraph instead.)
    `${marker}\n`,
  ].join('\n');
  // 3. A FOREIGN file made of nothing but the marker, OUT OF PROFILE: an
  //    Obsidian comment, an HTML block, and headings of ours inside them —
  //    reported as uncertain, by a line and a code.
  const foreign = `# ${marker}\n\n${marker}\n\n## ${marker}\n\n- ${marker}\n\n%%\n${H('wiki-query-first')}\n${marker}\n%%\n\n`
    + `<pre>\n${H('languages')}\n**Languages of this vault: ${marker}**\n## Members\n- ${marker}\n</pre>\n`;
  // 4. A read that fails, with the marker in every field an upstream controls.
  const failure = Object.assign(new Error(`${marker} at https://${marker}.invalid/vault/${marker}`), {
    code: marker, status: marker, statusCode: marker, kind: marker, name: marker, hint: marker, vaultName: marker, urlPath: `/${marker}`,
    response: { status: marker, statusText: marker, body: marker }, cause: { code: marker, message: marker },
  });

  const snippets = { 'heading-hierarchy': `${H('heading-hierarchy')}\n\nThe library text.\n` };
  const first = await assertNoVaultTextLeaves(marker, {
    [CANONICAL_CONVENTIONS_PATH]: managed,
    'CLAUDE.md': legacy,
    'wiki-meta/CLAUDE.md': foreign,
    'Documentation/CLAUDE.md': failure,
  }, { snippets, atLeast: 30 });
  // The scenario reached the branches it was written for.
  assert.deepEqual(first.description.sources.map((s) => [s.state, s.classification?.kind ?? null]), [
    ['present', 'managed'], ['present', 'legacy-candidate'], ['present', 'foreign'], ['inaccessible', null],
  ]);
  assert.deepEqual(first.observations[3].error, { code: 'unknown' });
  const managedClass = first.description.sources[0].classification;
  assert.equal(managedClass.unknownSections.length, 1);
  assert.equal(managedClass.typedConfig.members.count, 2);
  assert.deepEqual(managedClass.languages.map((l) => l.problem), ['invalid-value']);
  assert.equal(first.plan.divergentBodies.length, 1);
  assert.ok(first.plan.blockers.includes('uncertain-occurrence') && first.plan.blockers.includes('incomplete-observation'));
  const foreignClass = first.description.sources[2].classification;
  assert.deepEqual(foreignClass.profile, { inProfile: false, feature: 'obsidian-comment', line: 9 });
  assert.deepEqual(foreignClass.occurrences.map((o) => [o.id, o.uncertain]), [['wiki-query-first', true], ['languages', true]]);
  assert.equal(foreignClass.typedConfig.members.doubts.length, 1);

  // 5. Headers that do NOT hold, each quoting the marker where a diagnostic
  //    used to quote the vault: a duplicated key (the review input), a line
  //    outside the grammar, an unclosed block.
  const brokenHeaders = {
    'a duplicated key': `---\ntype: vault-conventions\nschema: 1\n${marker}: a\n${marker}: b\n---\n\n${H('source-type')}\n`,
    'a line outside the grammar': `---\ntype: vault-conventions\nschema: 1\n${marker}: [${marker}\n---\n`,
    'an upper-case key': `---\ntype: vault-conventions\nschema: 1\n${marker.toUpperCase()}: ${marker}\n---\n`,
    'an unclosed block': `---\ntype: vault-conventions\nschema: ${marker}\n${marker}\n`,
    'a schema that is the marker': `---\ntype: vault-conventions\nschema: ${marker}\n---\n`,
  };
  for (const [name, text] of Object.entries(brokenHeaders)) {
    const swept = await assertNoVaultTextLeaves(marker, { [CANONICAL_CONVENTIONS_PATH]: text, 'CLAUDE.md': failure });
    assert.equal(swept.description.sources[0].classification.kind, 'invalid-header', name);
    assert.ok(swept.description.sources[0].classification.header.problems.length > 0, name);
  }

  // 6. Each of the review's four leaks, by its own input and its own name.
  const jane = 'Jane Doe';
  const leaks = await assertNoVaultTextLeaves(jane, {
    [CANONICAL_CONVENTIONS_PATH]: `---\ntype: vault-conventions\nschema: 1\nJane: Doe\nJane: Doe\n---\n\n## ${jane}\n`,
    'CLAUDE.md': `## ${jane}\n\n${H('languages')}\n\n**Languages of this vault: ${jane}**\n`,
    'wiki-meta/CLAUDE.md': Object.assign(new Error('refused'), { code: jane }),
  });
  assert.equal(leaks.description.sources[1].classification.unknownSections.length, 1);
  assert.equal(leaks.observations[2].state, OBSERVATION.INACCESSIBLE);

  // 7. The sweep itself can fail: handed a value that DOES carry the marker,
  //    the same search finds it (the helper is not a search that never hits).
  assert.equal(JSON.stringify(first.observations).includes(marker), true, 'the raw observations, content included, do hold the marker');
  // And a managed header rendered by the module carries none of this.
  assert.equal(renderConventionsHeader().includes(marker), false);
});

// ---------------------------------------------------------------------------
// Round 4 — the fourth review's findings, each from its own input
// ---------------------------------------------------------------------------

/** The production client's 404, as `src/rest-client.mjs` builds it. */
const notFound = () => Object.assign(new Error('[v] HTTP 404 Not Found'), { status: 404, kind: 'not_found' });

test('R4-1 — the BOM is removed exactly once, at the edge: the disk adapter strips one, the REST adapter none', async () => {
  const U = String.fromCharCode(0xfeff);
  const review = `~~~\nexample\n~~~\n## ${headingOf('languages')}\n**Languages of this vault: en**\n## Members\n- Jane\n`;
  await withTempVault(async (root) => {
    // Disk: one BOM is the encoding's, and goes; a second one is a character.
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), Buffer.concat([BOM, BOM, Buffer.from(review, 'utf8')]));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), Buffer.concat([BOM, Buffer.from(review, 'utf8')]));
    const [two, one] = await observeFromDisk(root, { paths: ['CLAUDE.md', 'AGENTS.md'] });
    assert.equal(two.content, U + review);
    assert.equal(one.content, review);
    // The review consequence: the double-BOM file reaches the classifier with
    // one BOM left — out of profile, nothing enabled, the plan not feasible.
    const seen = await observeFromDisk(root, { paths: SOURCE_PRECEDENCE });
    const description = describeVaultConventions({ observations: seen, catalogue });
    const root1 = description.sources.find((s) => s.path === 'CLAUDE.md').classification;
    assert.deepEqual([root1.profile.feature, root1.kind, root1.enabledIds], ['bom-residual', 'foreign', []]);
    assert.equal(planConventionsMerge(description, { catalogue, catalogueVersion: 't' }).feasible, false);
  });
  // REST: the production client's decoder already removed one; the adapter removes none.
  for (const prefix of ['', U, U + U]) {
    const [o] = await observeOverRest({ getFile: async () => served(prefix + review), listFiles: async () => ['CLAUDE.md'] }, { paths: ['CLAUDE.md'] });
    assert.equal(o.content, prefix + review, `${prefix.length} BOM(s) handed in, as many handed on`);
    // The router's own fingerprint of the text as answered (the one an `ifMatch` replays).
    assert.equal(o.digest.value, contentSha256(prefix + review));
    const c = classifyConventionsDocument(o.content, catalogue);
    assert.equal(c.profile.inProfile, prefix === '', `${prefix.length} BOM(s)`);
  }
});

test('R4-3 — REST absence needs POSITIVE evidence: a 404 AND a listing of the parent that does not name the file', async () => {
  const text = `## ${headingOf('source-type')}\n\nBody.\n`;
  /** A client whose GET answers 404 for every path not in `files`, and whose listings are `listings[dir]`. */
  const client = (listings, files = {}) => {
    const listed = [];
    return {
      listed,
      getFile: async (p) => { if (p in files) return served(files[p]); throw notFound(); },
      listFiles: async (dir) => { listed.push(dir); const l = listings[dir]; if (typeof l === 'function') return l(); return l; },
    };
  };
  const states = (seen) => seen.map((o) => [o.state, o.error?.code ?? null]);
  const ABS = [OBSERVATION.ABSENT, 'not-found'];
  const UNAV = [OBSERVATION.INACCESSIBLE, 'listing-unavailable'];
  const CONTRA = [OBSERVATION.INACCESSIBLE, 'listing-contradicts'];

  // 1. Without a listing function every 404 is INACCESSIBLE (fail closed: the
  //    callers that pass only `getFile` confirm nothing).
  assert.deepEqual(states(await observeOverRest({ getFile: async () => { throw notFound(); } }, { paths: SOURCE_PRECEDENCE })), Array(4).fill(UNAV));

  // 2. Every listing agrees: ABSENT, and each directory is listed ONCE.
  const agree = client({ '': ['README.md', 'wiki-meta/', 'Documentation/'], 'wiki-meta': ['index.md'], Documentation: [] });
  assert.deepEqual(states(await observeOverRest(agree, { paths: SOURCE_PRECEDENCE })), Array(4).fill(ABS));
  assert.deepEqual([...agree.listed].sort(), ['', 'Documentation', 'wiki-meta'], 'one listing per directory');

  // 3. A parent that is itself missing (its listing 404s) — then the ROOT
  //    listing must succeed and not name it.
  const noParent = client({ '': ['README.md'], 'wiki-meta': () => { throw notFound(); }, Documentation: () => { throw notFound(); } });
  assert.deepEqual(states(await observeOverRest(noParent, { paths: SOURCE_PRECEDENCE })), Array(4).fill(ABS));

  // 4. Contradictions: the listing NAMES the file (case-folded), or the root
  //    names a parent whose listing 404s (with or without its slash).
  assert.deepEqual(states(await observeOverRest(client({ '': ['claude.md'] }), { paths: ['CLAUDE.md'] })), [CONTRA]);
  assert.deepEqual(states(await observeOverRest(client({ 'wiki-meta': ['Conventions.MD'] }), { paths: [CANONICAL_CONVENTIONS_PATH] })), [CONTRA]);
  for (const name of ['wiki-meta', 'wiki-meta/', 'WIKI-META/']) {
    const c = client({ '': [name], 'wiki-meta': () => { throw notFound(); } });
    assert.deepEqual(states(await observeOverRest(c, { paths: [CANONICAL_CONVENTIONS_PATH] })), [CONTRA], name);
  }

  // 5. A listing that cannot be trusted: not an array, an array of non-strings,
  //    the production object shape un-unwrapped, a 500, a 404 of the ROOT.
  for (const [name, listing] of Object.entries({
    'undefined': undefined,
    'an object': { files: ['x.md'] },
    'a string': 'x.md',
    'a number in the array': ['x.md', 42],
    'a 500': () => { throw Object.assign(new Error('boom'), { status: 500 }); },
    'a 404 of the root': () => { throw notFound(); },
    'a 404 with a cause': () => { throw Object.assign(notFound(), { cause: {} }); },
  })) {
    assert.deepEqual(states(await observeOverRest(client({ '': listing }), { paths: ['CLAUDE.md'] })), [UNAV], name);
    assert.deepEqual(states(await observeOverRest(client({ '': listing, 'wiki-meta': () => { throw notFound(); } }), { paths: [CANONICAL_CONVENTIONS_PATH] })), [UNAV], `${name} (root behind a missing parent)`);
  }

  // 6. The fourth review's input: the ROUTE is missing (a proxy's HTML 404 on
  //    every request, the listings included). Nothing is absent.
  const routeGone = { getFile: async () => { throw notFound(); }, listFiles: async () => { throw notFound(); } };
  const seen = await observeOverRest(routeGone, { paths: SOURCE_PRECEDENCE });
  assert.deepEqual(states(seen), Array(4).fill(UNAV));
  const description = describeVaultConventions({ observations: seen, catalogue });
  assert.deepEqual([description.complete, planConventionsMerge(description, { catalogue, catalogueVersion: 't' }).feasible], [false, false]);

  // 7. Since the sixth review a file that WAS read is held to its folder's
  //    listing too (R6-3): listed once, it is PRESENT.
  const read = client({ '': ['CLAUDE.md'] }, { 'CLAUDE.md': text });
  const [present] = await observeOverRest(read, { paths: ['CLAUDE.md'] });
  assert.deepEqual([present.state, read.listed], [OBSERVATION.PRESENT, ['']]);
  assert.ok(REST_ERROR_CODES.includes('listing-unavailable') && REST_ERROR_CODES.includes('listing-contradicts'));
});

test('R4-6 — disk: a parent the final listing contradicts confirms nothing; a canonical parent that is a file is parent-not-directory', async () => {
  const realLstat = fsp.lstat;
  const realReaddir = fsp.readdir;
  const unstable = [OBSERVATION.INACCESSIBLE, 'root-unstable'];
  try {
    await withTempVault(async (root) => {
      // 1. THE REVIEW INPUT: `wiki-meta` is there; its lstat says ENOENT, the
      //    root listing names it, and listing it says ENOENT.
      fs.mkdirSync(path.join(root, 'wiki-meta'));
      const realRoot = realRootOf(root);
      const isParent = (t) => path.dirname(String(t)) === realRoot && path.basename(String(t)) === 'wiki-meta';
      fsp.lstat = async (t, ...rest) => { if (isParent(t)) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return realLstat(t, ...rest); };
      fsp.readdir = async (t, ...rest) => { if (isParent(t)) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return realReaddir(t, ...rest); };
      const seen = await observeFromDisk(root, { paths: SOURCE_PRECEDENCE });
      assert.deepEqual(seen.map((o) => [o.state, o.error?.code]), Array(4).fill(unstable));
      // The same with only the lstat lying (the listing of the parent works).
      fsp.readdir = realReaddir;
      const lstatOnly = await observeFromDisk(root, { paths: SOURCE_PRECEDENCE });
      assert.deepEqual(lstatOnly.map((o) => [o.state, o.error?.code]), Array(4).fill(unstable));
      // Positive control: with the real calls the same vault is four absences.
      fsp.lstat = realLstat;
      assert.deepEqual((await observeFromDisk(root, { paths: SOURCE_PRECEDENCE })).map((o) => o.state), Array(4).fill(OBSERVATION.ABSENT));
    });

    await withTempVault(async (root) => {
      // 2. `wiki-meta` is a FILE: the canonical file cannot be created there.
      fs.writeFileSync(path.join(root, 'wiki-meta'), 'not a folder');
      fs.writeFileSync(path.join(root, 'Documentation'), 'not a folder either');
      const seen = await observeFromDisk(root, { paths: SOURCE_PRECEDENCE });
      const by = Object.fromEntries(seen.map((o) => [o.path, o]));
      assert.deepEqual(by[CANONICAL_CONVENTIONS_PATH], { path: CANONICAL_CONVENTIONS_PATH, state: OBSERVATION.INACCESSIBLE, error: { code: 'parent-not-directory' } });
      // A legacy path under a file is confirmed absent: nothing can be there, and nothing is created there.
      assert.equal(by['Documentation/CLAUDE.md'].state, OBSERVATION.ABSENT);
      assert.equal(by['wiki-meta/CLAUDE.md'].state, OBSERVATION.ABSENT);
      const merged = planConventionsMerge(describeVaultConventions({ observations: seen, catalogue }), { catalogue, catalogueVersion: 't' });
      assert.deepEqual(merged.blockers, ['incomplete-observation', 'canonical-parent-unusable']);
      assert.ok(DISK_ERROR_CODES.includes('parent-not-directory'));
      // Every code either adapter reports is one a description passes on — and nothing more.
      assert.deepEqual([...OBSERVATION_ERROR_CODES].sort(), [...new Set([...DISK_ERROR_CODES, ...REST_ERROR_CODES])].sort());
      assert.equal(describeVaultConventions({ observations: seen, catalogue }).sources[0].errorCode, 'parent-not-directory');
    });
  } finally {
    fsp.lstat = realLstat;
    fsp.readdir = realReaddir;
  }
});

// ---------------------------------------------------------------------------
// Round 5 — the fifth review's findings, each from its own input
// ---------------------------------------------------------------------------

const R5_RULES = `## ${headingOf('languages')}\n**Languages of this vault: en**\n`;
const r5States = (seen) => seen.map((o) => [o.state, o.error?.code ?? null]);

test('R5-2 — REST: a read is PRESENT only with its provenance — a complete, unredirected 200 of the route asked', async () => {
  const one = async (answer) => (await observeOverRest({ getFile: async () => answer, listFiles: async () => ['CLAUDE.md'] }, { paths: ['CLAUDE.md'] }))[0];
  const NOT = [OBSERVATION.INACCESSIBLE, 'read-not-authoritative'];
  for (const [name, answer] of Object.entries({
    'a 206 with its Content-Range (review input)': { ...served(R5_RULES), status: 206, contentRange: 'bytes 0-40/400' },
    'a 200 with a Content-Range': { ...served(R5_RULES), contentRange: 'bytes 0-40/400' },
    'a redirected 200 (review input)': { ...served(R5_RULES), redirected: true },
    'a 302, not followed': { content: null, status: 302, redirected: true, contentRange: null, finalUrlMatches: true },
    'a 200 from another URL': { ...served(R5_RULES), finalUrlMatches: false },
    'a bare string': R5_RULES,
    'a { content } without provenance': { content: R5_RULES },
    'a status as a string': { ...served(R5_RULES), status: '200' },
    'redirected left out': (({ redirected, ...rest }) => rest)(served(R5_RULES)),
    'null': null,
  })) {
    const o = await one(answer);
    assert.deepEqual([o.state, o.error?.code], NOT, name);
    assert.equal('content' in o, false, name);
  }
  // Positive control: the same text, served whole, is PRESENT.
  assert.equal((await one(served(R5_RULES))).state, OBSERVATION.PRESENT);

  // THROUGH THE PRODUCTION CLIENT, on the wire: the adapter lines the callers
  // use, against a loopback server answering 206, 302 and 200.
  const { getFileContentStrict, listFilesIn } = await import('../src/rest-client.mjs');
  const http = await import('node:http');
  const server = http.createServer((req, res) => {
    if (req.url === '/vault/') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ files: ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'AGENT.md'] })); return; }
    if (req.url === '/vault/AGENT.md') { res.writeHead(200, { 'content-type': 'text/markdown', 'content-range': 'bytes 0-9/99' }); res.end(R5_RULES); return; }
    if (req.url === '/vault/CLAUDE.md') { res.writeHead(206, { 'content-type': 'text/markdown', 'content-range': 'bytes 0-9/99' }); res.end(R5_RULES); return; }
    if (req.url === '/vault/AGENTS.md') { res.writeHead(302, { location: '/vault/GEMINI.md' }); res.end(); return; }
    if (req.url === '/vault/GEMINI.md') { res.writeHead(200, { 'content-type': 'text/markdown' }); res.end(R5_RULES); return; }
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not Found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const vault = { name: 'v', type: 'local', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k', timeoutMs: 2000 };
    const client = {
      getFile: (rel) => getFileContentStrict(vault, rel),
      listFiles: (dir) => listFilesIn(vault, dir).then((r) => r.files),
    };
    const seen = await observeOverRest(client, { paths: ['CLAUDE.md', 'AGENTS.md', 'AGENT.md', 'GEMINI.md', '.cursorrules'] });
    assert.deepEqual(r5States(seen), [NOT, NOT, NOT, [OBSERVATION.PRESENT, null], [OBSERVATION.ABSENT, 'not-found']]);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

test('R5-3 — REST: listings and reads are ONE tree — immediate children only, and every disagreement withdraws the run\'s absences', async () => {
  const client = (listings, files = {}) => ({
    getFile: async (p) => { if (p in files) return served(files[p]); throw notFound(); },
    listFiles: async (dir) => { const l = listings[dir]; return typeof l === 'function' ? l() : l; },
  });
  const UNAV = [OBSERVATION.INACCESSIBLE, 'listing-unavailable'];
  const CONTRA = [OBSERVATION.INACCESSIBLE, 'listing-contradicts'];
  const ABS = [OBSERVATION.ABSENT, 'not-found'];
  const run = async (c, paths = SOURCE_PRECEDENCE) => r5States(await observeOverRest(c, { paths }));
  const gone = () => { throw notFound(); };

  // 1. THE REVIEW'S FIRST INPUT: the root lists a NESTED path. Not an
  //    immediate child: the listing is not used, nothing is absent.
  assert.deepEqual(await run(client({ '': ['wiki-meta/conventions.md'], 'wiki-meta': gone }), [CANONICAL_CONVENTIONS_PATH]), [UNAV]);
  // Names a listing cannot be trusted with.
  for (const bad of ['other/index.md', 'conventions%2Emd', 'a//', '/', '']) {
    assert.deepEqual(await run(client({ '': ['README.md', bad] }), ['CLAUDE.md']), [UNAV], JSON.stringify(bad));
  }
  // 2. THE REVIEW'S SECOND INPUT: the canonical folder's listing 404s, the
  //    root does not name it — and a file under it is read. Nothing holds.
  const second = await run(client({ '': ['Documentation/'], 'wiki-meta': gone, Documentation: [] }, { 'wiki-meta/CLAUDE.md': `## ${headingOf('source-type')}\n` }));
  assert.deepEqual(second, Array(4).fill(CONTRA));
  // The same with the root naming the folder: its own listing 404s while a
  // file under it is read.
  const third = await run(client({ '': ['wiki-meta/', 'Documentation/'], 'wiki-meta': gone, Documentation: [] }, { 'wiki-meta/CLAUDE.md': `## ${headingOf('source-type')}\n` }));
  assert.deepEqual(third, Array(4).fill(CONTRA));
  // 3. A folder that lists, while its parent names it as a FILE, or not at all.
  for (const root of [['wiki-meta', 'Documentation/'], ['Documentation/']]) {
    assert.deepEqual(await run(client({ '': root, 'wiki-meta': [], Documentation: [] })), Array(4).fill(CONTRA), JSON.stringify(root));
  }
  // 4. A PRESENT file whose folder the root does not name.
  assert.deepEqual(await run(client({ '': ['CLAUDE.md'] }, { 'Documentation/CLAUDE.md': 'x', 'CLAUDE.md': 'y' }), ['CLAUDE.md', 'Documentation/CLAUDE.md']), [[OBSERVATION.PRESENT, null], CONTRA]);
  // 5. A nested absence confirmed by its folder's listing, while the ROOT
  //    listing fails: no absence without the root.
  assert.deepEqual(await run(client({ '': () => { throw Object.assign(new Error('boom'), { status: 500 }); }, 'wiki-meta': [] }), [CANONICAL_CONVENTIONS_PATH]), [UNAV]);

  // Positive control: one coherent tree — two folders, a file read under one,
  // three absences — is observed as it is.
  const coherent = await run(client(
    { '': ['README.md', 'wiki-meta/', 'Documentation/'], 'wiki-meta': ['CLAUDE.md', 'index.md'], Documentation: [] },
    { 'wiki-meta/CLAUDE.md': `## ${headingOf('source-type')}\n` },
  ));
  assert.deepEqual(coherent, [ABS, ABS, [OBSERVATION.PRESENT, null], ABS]);
});

test('R5-4 — disk: every parent the walk went through is re-verified in its own parent\'s final listing', async () => {
  const realReaddir = fsp.readdir;
  const unstable = Array(4).fill([OBSERVATION.INACCESSIBLE, 'root-unstable']);
  try {
    await withTempVault(async (root) => {
      fs.mkdirSync(path.join(root, 'wiki-meta'));
      const realRoot = realRootOf(root);
      const asFile = { name: 'wiki-meta', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false };
      for (const [name, rewrite] of Object.entries({
        'the final root listing shows wiki-meta as a FILE (review input)': (entries) => entries.map((e) => (e.name === 'wiki-meta' ? asFile : e)),
        'the final root listing does not show wiki-meta at all': (entries) => entries.filter((e) => e.name !== 'wiki-meta'),
        'the final root listing shows it twice': (entries) => [...entries, ...entries.filter((e) => e.name === 'wiki-meta')],
      })) {
        fsp.readdir = async (t, ...rest) => { const got = await realReaddir(t, ...rest); return String(t) === realRoot ? rewrite(got) : got; };
        const seen = await observeFromDisk(root, { paths: SOURCE_PRECEDENCE });
        assert.deepEqual(r5States(seen), unstable, name);
      }
      // Positive control: with the real listing the same vault is four absences.
      fsp.readdir = realReaddir;
      assert.deepEqual((await observeFromDisk(root, { paths: SOURCE_PRECEDENCE })).map((o) => o.state), Array(4).fill(OBSERVATION.ABSENT));
    });
  } finally {
    fsp.readdir = realReaddir;
  }
});

// ---------------------------------------------------------------------------
// Round 6 — the sixth review's findings, each from its own input
// ---------------------------------------------------------------------------

test('R6-3 — REST: every file READ is named once, as a file, by its own folder\'s listing', async () => {
  const text = `## ${headingOf('source-type')}\n\nBody.\n`;
  const client = (listings, files) => ({
    getFile: async (p) => { if (p in files) return served(files[p]); throw notFound(); },
    listFiles: async (dir) => { const l = listings[dir]; if (typeof l === 'function') return l(); if (l === undefined) throw notFound(); return l; },
  });
  const CONTRA = [OBSERVATION.INACCESSIBLE, 'listing-contradicts'];
  const UNAV = [OBSERVATION.INACCESSIBLE, 'listing-unavailable'];
  const ABS = [OBSERVATION.ABSENT, 'not-found'];
  const PRES = [OBSERVATION.PRESENT, null];
  const run = async (c) => r5States(await observeOverRest(c, { paths: SOURCE_PRECEDENCE }));
  const tree = { '': ['wiki-meta/', 'Documentation/'], 'wiki-meta': [], Documentation: [] };

  // The review's three inputs, each read once and contradicted by a listing.
  for (const [name, listings, files] of [
    ['a root file the root listing does not name', { ...tree }, { 'CLAUDE.md': text }],
    ['a nested file its folder lists as a directory', { ...tree, 'wiki-meta': ['CLAUDE.md/'] }, { 'wiki-meta/CLAUDE.md': text }],
    ['a nested file its folder lists twice, by case', { ...tree, 'wiki-meta': ['CLAUDE.md', 'claude.md'] }, { 'wiki-meta/CLAUDE.md': text }],
  ]) {
    const seen = await run(client(listings, files));
    assert.deepEqual(seen, Array(4).fill(CONTRA), name);
    const p = planConventionsMerge(describeVaultConventions({ observations: await observeOverRest(client(listings, files), { paths: SOURCE_PRECEDENCE }), catalogue }), { catalogue, catalogueVersion: 't' });
    assert.equal(p.feasible, false, name);
  }
  // A backslash in an entry is a nested path, not a name: the listing is not used.
  assert.deepEqual(await run(client({ ...tree, '': ['wiki-meta\\conventions.md', 'Documentation/'] }, {})), Array(4).fill(UNAV));
  assert.deepEqual(await run(client({ ...tree, 'wiki-meta': ['sub\\CLAUDE.md'] }, {})), [UNAV, ABS, UNAV, ABS]);

  // Positive control: the same files, each listed once as a file, are read.
  assert.deepEqual(await run(client({ ...tree, '': ['CLAUDE.md', 'wiki-meta/', 'Documentation/'] }, { 'CLAUDE.md': text })), [ABS, PRES, ABS, ABS]);
  assert.deepEqual(await run(client({ ...tree, 'wiki-meta': ['claude.MD', 'index.md'] }, { 'wiki-meta/CLAUDE.md': text })), [ABS, ABS, PRES, ABS]);
});

test('R6-4 — disk: a file READ and every folder above it are re-verified in the final listings, like an absence', async () => {
  const realLstat = fsp.lstat;
  const realReaddir = fsp.readdir;
  const unstable = Array(4).fill([OBSERVATION.INACCESSIBLE, 'root-unstable']);
  const text = `## ${headingOf('source-type')}\n\nBody.\n`;
  try {
    await withTempVault(async (root) => {
      fs.mkdirSync(path.join(root, 'wiki-meta'));
      fs.writeFileSync(path.join(root, 'wiki-meta', 'CLAUDE.md'), text);
      const realRoot = realRootOf(root);
      const enoent = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });

      // THE REVIEW'S INPUT: the canonical walk meets `wiki-meta` as ENOENT,
      // the sibling's walk meets it as a folder and reads the file, and the
      // final root listing shows no `wiki-meta`.
      let first = true;
      fsp.lstat = async (t, ...rest) => {
        if (first && path.basename(String(t)) === 'wiki-meta') { first = false; throw enoent(); }
        return realLstat(t, ...rest);
      };
      fsp.readdir = async (t, ...rest) => {
        const got = await realReaddir(t, ...rest);
        return String(t) === realRoot ? got.filter((e) => e.name !== 'wiki-meta') : got;
      };
      assert.deepEqual(r5States(await observeFromDisk(root, { paths: SOURCE_PRECEDENCE })), unstable, 'the review input');
      fsp.lstat = realLstat;

      // The file itself gone from, or a folder in, its folder's final listing.
      const asDir = { name: 'CLAUDE.md', isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false };
      const wikiMeta = path.join(realRoot, 'wiki-meta');
      for (const [name, rewrite] of Object.entries({
        'the file not listed': (es) => es.filter((e) => e.name !== 'CLAUDE.md'),
        'the file listed as a folder': (es) => es.map((e) => (e.name === 'CLAUDE.md' ? asDir : e)),
        'the file listed twice': (es) => [...es, ...es.filter((e) => e.name === 'CLAUDE.md')],
      })) {
        fsp.readdir = async (t, ...rest) => { const got = await realReaddir(t, ...rest); return String(t) === wikiMeta ? rewrite(got) : got; };
        assert.deepEqual(r5States(await observeFromDisk(root, { paths: SOURCE_PRECEDENCE })), unstable, name);
      }
      // A vault whose only observation is a file read is held to it too.
      fsp.readdir = async (t, ...rest) => { const got = await realReaddir(t, ...rest); return String(t) === wikiMeta ? [] : got; };
      assert.deepEqual(r5States(await observeFromDisk(root, { paths: ['wiki-meta/CLAUDE.md'] })), [[OBSERVATION.INACCESSIBLE, 'root-unstable']]);

      // Positive control: the real listings — the file is read, the rest absent.
      fsp.readdir = realReaddir;
      assert.deepEqual((await observeFromDisk(root, { paths: SOURCE_PRECEDENCE })).map((o) => o.state), ['absent', 'absent', 'present', 'absent']);
    });
  } finally {
    fsp.lstat = realLstat;
    fsp.readdir = realReaddir;
  }
});

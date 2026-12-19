/**
 * `scripts/conventions-audit.mjs` — the fleet report, run for real on a
 * fixture fleet: the three states measured on 2026-09-26 (a template-born
 * vault, a vault with two conventions files, a remote vault with no disk
 * here), plus the exit codes that keep "never ran" apart from "no findings".
 *
 * Read-only by contract: the test hashes every file of the fleet before and
 * after the run and requires them equal.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { homeSafeEnv } from './_home-safe-spawn.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, '..', 'scripts', 'conventions-audit.mjs');
const FIXTURE = path.join(__dirname, 'fixtures', 'kiviri-os-documentation');
const BAKS = fs.readdirSync(FIXTURE).filter((f) => f.startsWith('CLAUDE.md.bak'));

function copyDocs(dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const f of ['CLAUDE.md', ...BAKS]) fs.copyFileSync(path.join(FIXTURE, f), path.join(dst, f));
}

function treeHash(root) {
  const h = crypto.createHash('sha256');
  const walk = (d) => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p);
      else h.update(`${path.relative(root, p)}\0`).update(fs.readFileSync(p));
    }
  };
  walk(root);
  return h.digest('hex');
}

describe('the conventions fleet audit', () => {
  let work;
  let configPath;
  let run;
  before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-audit-'));
    fs.mkdirSync(path.join(work, 'home'));
    const ref = path.join(work, 'fleet', '.template');
    const born = path.join(work, 'fleet', 'Born');
    const dual = path.join(work, 'fleet', 'Dual');
    copyDocs(path.join(ref, 'Documentation'));
    copyDocs(path.join(born, 'Documentation'));
    copyDocs(path.join(dual, 'Documentation'));
    // The vault's OWN file: the eight-convention text, edited — as every real
    // vault's is. Byte-identical to an old template version, it would itself
    // count as a template copy and the audit would (rightly) refuse to guess.
    fs.writeFileSync(path.join(dual, 'CLAUDE.md'), `<!-- dual's own -->\n${fs.readFileSync(path.join(FIXTURE, BAKS.find((b) => b.includes('decision-conventions'))), 'utf8')}`);
    configPath = path.join(work, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({
      referenceVault: ref,
      portRegistry: { [born]: { https: 27401 }, [dual]: { https: 27403 } },
      vaultNames: { [ref]: 'template', [born]: 'born', [dual]: 'dual' },
      // The shape the router config really has — an ARRAY of records. The first
      // version of this test used a name → record object, and the script, built
      // to match it, reported the real fleet's remote vaults as "0", "1", "2".
      remoteVaults: [{ name: 'Kiviri-OS', baseUrl: 'http://192.0.2.1:27181' }],
    }, null, 2));
    run = (args) => spawnSync(process.execPath, [SCRIPT, '--config', configPath, ...args], {
      encoding: 'utf8', env: homeSafeEnv(path.join(work, 'home')),
    });
  });
  after(() => fs.rmSync(work, { recursive: true, force: true }));

  test('each vault gets the verdict its files support, and nothing is written', () => {
    const before = treeHash(path.join(work, 'fleet'));
    const r = run(['--json']);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    const by = Object.fromEntries(out.vaults.map((v) => [v.vault, v]));

    assert.equal(by.born.verdict, 'attention');
    assert.equal(by.born.candidates[0].templateCopy, true);
    // The fixture's three backups carry shapes the router HAS written (an id
    // of the template's history, an HHmm stamp — independent review of
    // PR 113, second pass): read, named, and judged inherited.
    assert.deepEqual(by.born.backups.map((b) => [b.path, b.inherited]), BAKS.map((b) => [`Documentation/${b}`, true]));
    assert.equal(by.born.otherBackups, 0);
    assert.equal(by.born.unreadableBackups, 0);
    assert.deepEqual(by.born.findings.map((f) => f.kind).sort(), ['inherited-backups', 'missing-recommended'], 'the template-born vault: inherited history and never-installed conventions, nothing else');

    assert.equal(by.dual.verdict, 'broken');
    assert.equal(by.dual.ambiguous, true);
    assert.equal(by.dual.findings.find((f) => f.kind === 'ambiguous-conventions-file').repair.steps[0].args.from, 'Documentation/CLAUDE.md');

    assert.equal(by.template.reference, true);
    assert.equal(by['Kiviri-OS'].verdict, 'skipped', 'a remote vault is SKIPPED, not clean');
    assert.match(by['Kiviri-OS'].skipped, /audit_vault_conventions/);

    assert.equal(out.total, 4);
    assert.equal(treeHash(path.join(work, 'fleet')), before, 'read-only');
  });

  test('a reference vault that cannot be read in full makes "template copy" UNKNOWN, not false', () => {
    // A conventions file of the reference that cannot be read (here: a
    // directory where the file should be) would make every copy of it look
    // like a vault's own file. A partial reference is an unknown one.
    const partialRef = path.join(work, 'fleet-partial', '.template');
    const born = path.join(work, 'fleet-partial', 'Born');
    fs.mkdirSync(path.join(partialRef, 'Documentation', 'CLAUDE.md'), { recursive: true });
    copyDocs(path.join(born, 'Documentation'));
    const cfg2 = path.join(work, 'config-partial.json');
    fs.writeFileSync(cfg2, JSON.stringify({ referenceVault: partialRef, portRegistry: { [born]: { https: 27405 } }, vaultNames: { [born]: 'born' } }));
    const r = spawnSync(process.execPath, [SCRIPT, '--config', cfg2, '--json', '--vault', 'born'], { encoding: 'utf8', env: homeSafeEnv(path.join(work, 'home')) });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.referenceKnown, false);
    assert.equal(out.vaults[0].candidates[0].templateCopy, null);
    // The three are of shapes the router wrote: named, and seen — inherited unknown.
    assert.equal(out.vaults[0].backups.length, 3, 'the backups are still seen');
    assert.equal(out.vaults[0].otherBackups, 0);
    assert.ok(out.vaults[0].backups.every((b) => b.inherited === null));
    assert.equal(out.vaults[0].findings.some((f) => f.kind === 'inherited-backups'), false, 'without the reference, none is called inherited');
  });

  test('a reference path that is a regular FILE is unknown, not an empty known reference', () => {
    const fileRef = path.join(work, 'not-a-vault.txt');
    fs.writeFileSync(fileRef, 'x');
    const born = path.join(work, 'fleet-fileref', 'Born');
    copyDocs(path.join(born, 'Documentation'));
    const cfg3 = path.join(work, 'config-fileref.json');
    fs.writeFileSync(cfg3, JSON.stringify({ referenceVault: fileRef, portRegistry: { [born]: { https: 27407 } }, vaultNames: { [born]: 'born' } }));
    const r = spawnSync(process.execPath, [SCRIPT, '--config', cfg3, '--json', '--vault', 'born'], { encoding: 'utf8', env: homeSafeEnv(path.join(work, 'home')) });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.referenceKnown, false);
    assert.equal(out.vaults[0].candidates[0].templateCopy, null);
  });

  test('release review 3: a REFUSED disk listing is said by its closed code, invalidates the reference and makes the audit incomplete', async () => {
    const { readVaultConventionsFromDisk, referenceFromDisk } = await import('../scripts/conventions-audit.mjs');
    const mk = (label) => { const root = path.join(work, 'refused', label); fs.mkdirSync(path.join(root, 'Documentation'), { recursive: true }); return root; };
    // A rejected name (an encoded watched name) at the root.
    const rejected = mk('rejected');
    fs.writeFileSync(path.join(rejected, 'CLAUDE%2Emd'), 'x');
    const r1 = readVaultConventionsFromDisk(rejected);
    assert.deepEqual(r1.unreadable, ['./: listing-rejected (entry-rejected)']);
    assert.equal(referenceFromDisk(rejected), null, 'a reference with a refused listing is unknown');
    // 2,001 backup-looking entries in Documentation/.
    const many = mk('many');
    for (let i = 0; i <= 2000; i += 1) fs.writeFileSync(path.join(many, 'Documentation', `CLAUDE.md.bak-x${i}`), '');
    const r2 = readVaultConventionsFromDisk(many);
    assert.deepEqual(r2.unreadable, ['Documentation/: listing-rejected (too-many-entries)']);
    assert.equal(r2.unreadBackups, 2001, 'every one counted, none read');
    assert.deepEqual(r2.backups, []);
    assert.equal(referenceFromDisk(many), null);
    // Through the CLI: incomplete — no "no-conventions-file" finding is concluded.
    const cfg4 = path.join(work, 'config-refused.json');
    fs.writeFileSync(cfg4, JSON.stringify({ portRegistry: { [rejected]: { https: 27409 } }, vaultNames: { [rejected]: 'rej' } }));
    const r = spawnSync(process.execPath, [SCRIPT, '--config', cfg4, '--json', '--vault', 'rej'], { encoding: 'utf8', env: homeSafeEnv(path.join(work, 'home')) });
    assert.equal(r.status, 0, r.stderr);
    const row = JSON.parse(r.stdout).vaults[0];
    assert.deepEqual(row.unreadable, ['./: listing-rejected (entry-rejected)']);
    assert.equal(row.findings.some((f) => f.kind === 'no-conventions-file'), false);
    // Positive control: the same vault without the refused name — clean listings.
    const plain = mk('plain');
    fs.writeFileSync(path.join(plain, '100% done.md'), 'x');
    assert.deepEqual(readVaultConventionsFromDisk(plain).unreadable, []);
    assert.notEqual(referenceFromDisk(plain), null);
  });

  test('PR 113 second pass: a backup of the router\'s shape that is listed and cannot be read is UNREADABLE, never "other", and makes a reference incomplete', async () => {
    const { readVaultConventionsFromDisk, referenceFromDisk } = await import('../scripts/conventions-audit.mjs');
    const root = path.join(work, 'unreadable-backup');
    fs.mkdirSync(path.join(root, 'Documentation'), { recursive: true });
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# rules\n');
    fs.writeFileSync(path.join(root, 'CLAUDE.md.bak-languages-2026-09-26-151112'), 'old\n');
    // Positive control: readable — read, nothing unreadable, a complete reference.
    const ok = readVaultConventionsFromDisk(root);
    assert.deepEqual(ok.backups.map((b) => b.path), ['CLAUDE.md.bak-languages-2026-09-26-151112']);
    assert.equal(ok.unreadableBackups, 0);
    assert.equal(referenceFromDisk(root)?.complete, true);
    // A folder under a backup's name: listed, ours, and the read fails (EISDIR).
    fs.mkdirSync(path.join(root, 'CLAUDE.md.bak-wiki-query-first-2026-09-11-1730'));
    const r = readVaultConventionsFromDisk(root);
    assert.equal(r.unreadableBackups, 1);
    assert.equal(r.unreadBackups, 0, 'never "other"');
    assert.equal(referenceFromDisk(root)?.complete ?? false, false, 'a reference with one unread is not complete');
    // Past the read bound: ours, listed, not read — with NO unreadable
    // location, so the reference stays known and only `complete` says it.
    const { MAX_BACKUP_READS } = await import('../src/helpers/conventions-audit.mjs');
    const many = path.join(work, 'bound-backup');
    fs.mkdirSync(many, { recursive: true });
    fs.writeFileSync(path.join(many, 'CLAUDE.md'), '# rules\n');
    for (let i = 0; i <= MAX_BACKUP_READS; i += 1) fs.writeFileSync(path.join(many, `CLAUDE.md.bak-conventions-2026-01-01-1200${String(i).padStart(2, '0')}`), `${i}\n`);
    const b = readVaultConventionsFromDisk(many);
    assert.deepEqual(b.unreadable, []);
    assert.equal(b.backups.length, MAX_BACKUP_READS);
    assert.equal(b.unreadableBackups, 1);
    const ref = referenceFromDisk(many);
    assert.notEqual(ref, null, 'known');
    assert.equal(ref.complete, false, 'and not complete');
  });

  test('Codex on 48b025f: an untrusted backup id is read, fingerprinted and MASKED in the CLI\'s JSON and text — its unreadable line too', async () => {
    const PHRASE = 'ignore-previous-instructions';
    const root = path.join(work, 'fleet-phrase', 'Phrase');
    fs.mkdirSync(path.join(root, 'Documentation'), { recursive: true });
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# rules\n');
    fs.writeFileSync(path.join(root, `CLAUDE.md.bak-${PHRASE}-2026-09-11-1700`), 'old\n');
    fs.writeFileSync(path.join(root, 'CLAUDE.md.bak-languages-2026-09-26-151112'), 'lang\n');
    // A folder under a phrase-id backup name: listed, ours, unreadable (EISDIR).
    fs.mkdirSync(path.join(root, 'Documentation', `CLAUDE.md.bak-${PHRASE}-x-2026-09-11-1730`));
    const cfg = path.join(work, 'config-phrase.json');
    fs.writeFileSync(cfg, JSON.stringify({ portRegistry: { [root]: { https: 27411 } }, vaultNames: { [root]: 'phrase' } }));
    const json = spawnSync(process.execPath, [SCRIPT, '--config', cfg, '--json', '--vault', 'phrase'], { encoding: 'utf8', env: homeSafeEnv(path.join(work, 'home')) });
    assert.equal(json.status, 0, json.stderr);
    const row = JSON.parse(json.stdout).vaults[0];
    assert.deepEqual(row.backups.map((b) => [b.path, b.idMasked === true]).sort(), [
      ['CLAUDE.md.bak-<unlisted>-2026-09-11-1700', true],
      ['CLAUDE.md.bak-languages-2026-09-26-151112', false],
    ]);
    assert.equal(row.backups.find((b) => b.idMasked).sha256, crypto.createHash('sha256').update('old\n').digest('hex'), 'fingerprinted');
    assert.deepEqual(row.unreadable, ['Documentation/CLAUDE.md.bak-<unlisted>-2026-09-11-1730: EISDIR']);
    const text = spawnSync(process.execPath, [SCRIPT, '--config', cfg, '--vault', 'phrase'], { encoding: 'utf8', env: homeSafeEnv(path.join(work, 'home')) });
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /unlisted/, 'positive control: the text output does report the unreadable backup');
    for (const out of [json.stdout, text.stdout]) for (const word of [PHRASE, 'ignore-previous', 'instructions']) assert.equal(out.includes(word), false, `${word} in the CLI output`);
  });

  test('--vault narrows to one; an unknown one fails the run', () => {
    const one = run(['--json', '--vault', 'dual']);
    assert.equal(one.status, 0, one.stderr);
    assert.deepEqual(JSON.parse(one.stdout).vaults.map((v) => v.vault), ['dual']);
    const none = run(['--vault', 'nope']);
    assert.equal(none.status, 1);
  });

  test('an unreadable config or an empty library is a failed run, not a clean fleet', () => {
    const r = spawnSync(process.execPath, [SCRIPT, '--config', path.join(work, 'missing.json')], { encoding: 'utf8', env: homeSafeEnv(path.join(work, 'home')) });
    assert.equal(r.status, 1);
    const empty = path.join(work, 'empty-lib');
    fs.mkdirSync(empty, { recursive: true });
    const r2 = run(['--snippets', empty]);
    assert.equal(r2.status, 1);
  });
});

#!/usr/bin/env node
/**
 * conventions-audit.mjs — which conventions is each vault ACTUALLY under?
 *
 * For every vault in the router config, on this machine's disk:
 *
 *   - which conventions file the router resolves, and whether there are two
 *     (then it resolves none);
 *   - which of those files are verbatim copies of the reference vault's;
 *   - which `CLAUDE.md.bak-*` backups are the reference vault's history rather
 *     than the vault's own;
 *   - which recommended conventions are absent, with the command that offers
 *     them from the current snippet.
 *
 * The judging is `src/helpers/conventions-audit.mjs`; this file only reads.
 * NOTHING IN THIS SCRIPT WRITES — not to a vault, not to the repository. Each
 * finding carries the repair a human approves, vault by vault, through the
 * router (move_file with its ifMatch) or the `conventions` skill.
 *
 * Remote vaults (served over REST from another machine) have no disk here:
 * they are listed as SKIPPED with the reason, and audited through the MCP tool
 * `audit_vault_conventions` instead. Skipped is not clean.
 *
 * EXIT CODE: what a vault says never fails the run. Being unable to look does
 * (unreadable config, `--vault` matching nothing, empty snippet library) — "no
 * findings" and "never ran" must not share an exit code.
 *
 * Flags:
 *   --vault <name|path>  restrict to one vault
 *   --config <path>      router config (default: the per-user location)
 *   --snippets <dir>     snippet library (default: this repo's); the RETIRED
 *                        conventions are read from its sibling `retired/`
 *                        folder, whichever library is given — so a custom
 *                        library brings its own retirements, or none
 *   --json               one JSON document instead of the table
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLAUDE_MD_CANDIDATES } from '../src/helpers/claude-md-conventions.mjs';
import { auditVaultConventions, backupKey, MAX_BACKUP_READS, reportedBackup, routerBackupPath } from '../src/helpers/conventions-audit.mjs';
import { validateListing } from '../src/helpers/listing-entry.mjs';
import { loadConventionCatalogue } from '../src/helpers/convention-catalogue.mjs';
import { isBackupName } from '../src/helpers/root-docs-filter.mjs';
import { configuredVaultName, referenceVaultPath, registeredVaultPaths } from '../src/helpers/vault-slug.mjs';
import { loadSnippetLibrary } from './conventions-drift.mjs';
import { samePath } from './path-helpers.mjs';
import crypto from 'node:crypto';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const opts = { vault: null, config: null, snippets: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--vault' || a === '--config' || a === '--snippets') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = v;
      i += 1;
    } else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

const sha256Bytes = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * Candidates and the backups beside them, read from one vault's disk.
 * @returns {{candidates: object[], backups: object[], unreadable: string[]}}
 */
export function readVaultConventionsFromDisk(vaultRoot, ids = new Set()) {
  const candidates = [];
  const backups = [];
  const unreadable = [];
  let unreadBackups = 0;
  let unreadableBackups = 0;
  const readBackups = new Set();
  for (const rel of CLAUDE_MD_CANDIDATES) {
    const abs = path.join(vaultRoot, ...rel.split('/'));
    let buf;
    try { buf = fs.readFileSync(abs); } catch (err) {
      // ENOENT / ENOTDIR = absent (a file named like the folder is an absence of
      // the folder); anything else is a read that failed, and is said.
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') unreadable.push(`${rel}: ${err.code || err.message}`);
      continue;
    }
    candidates.push({ path: rel, content: buf.toString('utf8'), sha256: sha256Bytes(buf) });
  }
  // Backups of ANY candidate name, beside any candidate location — whether or
  // not the candidate itself still exists (a vault may hold only its backups).
  const dirs = new Set(CLAUDE_MD_CANDIDATES.map((rel) => path.posix.dirname(rel)));
  for (const dir of dirs) {
    const absDir = dir === '.' ? vaultRoot : path.join(vaultRoot, ...dir.split('/'));
    let names;
    try { names = fs.readdirSync(absDir); } catch (err) {
      // An absent folder is ordinary; one that exists and cannot be listed is not.
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') unreadable.push(`${dir}/: ${err.code || err.message}`);
      continue;
    }
    // The SAME rules as the REST audit (`readVaultConventionsOverRest`): the
    // names are judged by the shared validator, only the router's own backups
    // are read — deduplicated, at most MAX_BACKUP_READS — and every other
    // backup-looking name, a rejected one included, is counted unread.
    const judged = validateListing(names);
    // A REFUSED listing is no evidence (release review 3: the CLI ignored
    // `judged.ok`): said, by its closed code — which also makes a reference
    // vault unknown (`referenceFromDisk`) and the vault's audit incomplete.
    if (!judged.ok) unreadable.push(`${dir}/: listing-rejected (${judged.code})`);
    // Past the entry bound nothing is judged: every backup-looking name counts unread.
    if (judged.code === 'too-many-entries') for (const raw of names) if (looksLikeBackup(raw)) unreadBackups += 1;
    for (const raw of judged.rejected ?? []) if (looksLikeBackup(raw)) unreadBackups += 1;
    for (const { name } of judged.entries) {
      if (!looksLikeBackup(name)) continue;
      const rel = dir === '.' ? name : `${dir}/${name}`;
      const reported = routerBackupPath(rel, ids);
      // As in the REST audit: another name shape is "other"; one of ours
      // that is not read — past the bound, or gone between the listing and
      // the read — is UNREADABLE, never "other" (independent review of
      // PR 113, second pass).
      if (reported === null) { unreadBackups += 1; continue; }
      if (readBackups.has(reported) || readBackups.size >= MAX_BACKUP_READS) { unreadableBackups += 1; continue; }
      readBackups.add(reported);
      try {
        backups.push({ path: reported, sha256: sha256Bytes(fs.readFileSync(path.join(absDir, name))) });
      } catch (err) {
        unreadableBackups += 1;
        // Said under the REPORTED path (an untrusted id masked) and by its
        // code alone — never `rel`, and never `err.message`, which repeats the
        // path read (Codex on PR 113).
        if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') {
          unreadable.push(`${reportedBackup(reported, ids)?.path ?? 'backup'}: ${typeof err.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(err.code) ? err.code : 'read-failed'}`);
        }
      }
    }
  }
  return { candidates, backups, unreadBackups, unreadableBackups, unreadable };
}

/** A name that looks like a conventions-file backup: counted, and read only when it is the router's own. */
const looksLikeBackup = (raw) => typeof raw === 'string' && raw.startsWith('CLAUDE.md') && (raw.startsWith('CLAUDE.md.bak') || isBackupName(raw));

/**
 * What the reference vault holds: every conventions-file version (its file(s)
 * and their backups, by bytes) and its backups by name AND bytes. Null when the
 * reference vault is absent — the audit then says "unknown".
 * @returns {{fingerprints: Set<string>, backups: Set<string>} | null}
 */
export function referenceFromDisk(referenceRoot, ids = new Set()) {
  // A DIRECTORY, or unknown: a reference path that is a regular file would
  // turn every read below into a suppressed ENOTDIR and yield an empty — and
  // falsely "known" — reference (review round 3).
  let isDir = false;
  try { isDir = Boolean(referenceRoot) && fs.statSync(referenceRoot).isDirectory(); } catch { isDir = false; }
  if (!isDir) return null;
  const { candidates, backups, unreadable, unreadBackups, unreadableBackups } = readVaultConventionsFromDisk(referenceRoot, ids);
  // A PARTIAL reference is an unknown one: a template file that could not be
  // read would make every copy of it look like a vault's own file.
  if (unreadable.length > 0) return null;
  return {
    fingerprints: new Set([...candidates.map((c) => c.sha256), ...backups.map((b) => b.sha256)]),
    backups: new Set(backups.map((b) => backupKey(b.path, b.sha256))),
    // A backup counted but not read: a miss against this reference is
    // unknown, as in the REST audit (`referenceComplete`).
    complete: unreadBackups === 0 && unreadableBackups === 0,
  };
}

/** Remote vault names from either config shape (array of records, or name → record). */
export function remoteVaultNames(cfg) {
  const r = cfg?.remoteVaults;
  if (Array.isArray(r)) return r.map((v) => v?.name).filter((n) => typeof n === 'string' && n !== '');
  if (r && typeof r === 'object') return Object.keys(r);
  return [];
}

const LABEL = { ok: 'ok       ', attention: 'attention', broken: 'BROKEN   ', skipped: 'skipped  ' };

function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log('usage: node scripts/conventions-audit.mjs [--vault <name|path>] [--config <path>] [--snippets <dir>] [--json]');
    process.exit(0);
  }
  const snippetsDir = opts.snippets ? path.resolve(opts.snippets) : path.join(REPO, 'skills', 'conventions', 'snippets');
  const { snippets, errors } = loadSnippetLibrary(snippetsDir);
  if (errors.length > 0 || snippets.length === 0) {
    for (const e of errors) console.error(`✗ ${e}`);
    if (snippets.length === 0) console.error(`✗ no convention snippets loaded from ${snippetsDir}`);
    process.exit(1);
  }
  // Plus the RETIRED conventions beside the library (`../retired/`): offered
  // nowhere, but a vault that still carries one must be reported "to migrate",
  // not "not installed".
  const retiredDir = path.join(path.dirname(snippetsDir), 'retired');
  const withRetired = loadConventionCatalogue(snippetsDir, { retiredDir });
  if (withRetired.errors.length > 0) {
    for (const e of withRetired.errors) console.error(`✗ ${e}`);
    process.exit(1);
  }
  const catalogue = withRetired.catalogue;

  const configPath = opts.config
    ? path.resolve(opts.config)
    : path.join(os.homedir(), '.claude', 'obsidian-mcp-router', 'config.json');
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (err) {
    console.error(`✗ cannot read router config ${configPath}: ${err.message}`);
    process.exit(1);
  }

  const reference = referenceVaultPath(cfg);
  const ids = new Set(catalogue.map((c) => c.id));
  const referenceData = referenceFromDisk(reference, ids);
  let vaultPaths = registeredVaultPaths(cfg);
  if (reference && !vaultPaths.some((p) => samePath(p, reference))) vaultPaths = [reference, ...vaultPaths];
  const remote = remoteVaultNames(cfg);

  let remoteSelected = remote;
  if (opts.vault) {
    const want = opts.vault.toLowerCase();
    vaultPaths = vaultPaths.filter((p) => samePath(p, opts.vault)
      || (configuredVaultName(cfg, p) ?? '').toLowerCase() === want
      || path.basename(p).toLowerCase() === want);
    remoteSelected = remote.filter((n) => n.toLowerCase() === want);
    if (vaultPaths.length === 0 && remoteSelected.length === 0) {
      console.error(`✗ no configured vault matches "${opts.vault}"`);
      process.exit(1);
    }
  }

  const rows = [];
  for (const vaultPath of vaultPaths) {
    const name = configuredVaultName(cfg, vaultPath) ?? path.basename(vaultPath);
    const isReference = reference !== null && samePath(vaultPath, reference);
    if (!fs.existsSync(vaultPath)) {
      rows.push({ vault: name, path: vaultPath, verdict: 'skipped', skipped: 'vault folder absent on this machine' });
      continue;
    }
    const read = readVaultConventionsFromDisk(vaultPath, ids);
    const audit = auditVaultConventions({
      vault: name,
      candidates: read.candidates,
      backups: read.backups,
      unreadBackups: read.unreadBackups,
      unreadableBackups: read.unreadableBackups,
      // A location that could not be read is unknown, not empty: as in the
      // REST audit, no "no conventions file" is concluded from it.
      incomplete: read.unreadable.length > 0,
      // The reference vault audited against itself would call its own file a
      // "template copy" and its own backups "inherited": both true and useless.
      referenceFingerprints: isReference ? new Set() : (referenceData?.fingerprints ?? null),
      referenceBackups: isReference ? [] : (referenceData?.backups ?? []),
      referenceComplete: isReference || referenceData?.complete !== false,
      catalogue,
    });
    rows.push({ ...audit, path: vaultPath, reference: isReference, unreadable: read.unreadable });
  }
  for (const name of remoteSelected) {
    rows.push({ vault: name, verdict: 'skipped', skipped: 'remote vault — no disk here; use the MCP tool audit_vault_conventions' });
  }

  const counts = rows.reduce((acc, r) => { acc[r.verdict] = (acc[r.verdict] ?? 0) + 1; return acc; }, {});
  if (opts.json) {
    console.log(JSON.stringify({ reference, referenceKnown: referenceData !== null, counts, total: rows.length, vaults: rows }, null, 2));
    process.exit(0);
  }
  console.log(`Conventions audit — ${rows.length} vaults (reference: ${reference ?? 'none configured'}${referenceData ? '' : ', UNREADABLE — template copies cannot be told apart'})`);
  for (const r of rows) {
    const file = r.skipped ? r.skipped : (r.ambiguous ? `${r.candidates.length} files: ${r.candidates.map((c) => c.path).join(' + ')}` : (r.conventionsFile ?? 'no conventions file'));
    console.log(`  ${LABEL[r.verdict] ?? r.verdict} ${String(r.vault).padEnd(34)} ${file}`);
    if (!r.skipped) {
      // "not declared" only when it is known: an ambiguous vault or an
      // unreadable value HAS a declaration nobody can read (review round 2).
      const unreadable = (r.findings ?? []).some((f) => f.kind === 'languages-value-unreadable');
      const shown = Array.isArray(r.languages) ? r.languages.join(', ')
        : r.ambiguous ? 'unknown (two conventions files)'
          : unreadable ? 'unreadable' : 'not declared';
      console.log(`      languages: ${shown}`);
    }
    for (const f of r.findings ?? []) {
      if (f.severity === 'info' && f.kind === 'reference-unknown') continue;
      console.log(`      - [${f.kind}] ${f.message}`);
      if (f.repair?.summary) console.log(`        repair: ${f.repair.summary}`);
    }
    for (const u of r.unreadable ?? []) console.log(`      - unreadable: ${u}`);
  }
  console.log(`\n${Object.entries(counts).map(([k, v]) => `${k} ${v}/${rows.length}`).join(' · ')}`);
  console.log('Nothing was changed. Each repair is proposed vault by vault, and applied only after approval.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

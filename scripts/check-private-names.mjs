#!/usr/bin/env node
/**
 * check-private-names.mjs — refuse to publish a name or a domain its owner keeps private.
 *
 * `npm run gate` finds credentials and private paths. It cannot know that a first name or a home domain
 * is private. This check can, from a list that stays on the maintainer's machine:
 *
 *   $OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE, or ~/.obsidian-mcp-router/private-names.txt
 *
 * The list is never part of the repository: a list stored inside it is refused.
 *
 *   node scripts/check-private-names.mjs                 every tracked file, as recorded and as on disk
 *   node scripts/check-private-names.mjs --staged        what the next commit would record (pre-commit)
 *   node scripts/check-private-names.mjs --pre-push <address>  what a push would send (pre-push, refs on stdin)
 *   node scripts/check-private-names.mjs --dir <folder>  every file of a folder that is not a repository
 *
 * List format, one entry per line: a regular expression, matched without regard to case or accents, in the
 * text and in file names. `#` starts a comment line. `skip-path: <regular expression>` leaves out the files
 * whose path matches.
 *
 * Exit: 0 clean, or no list on this machine (it says so) · 1 a private name was found · 2 could not check.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAX_SHOWN = 40;
const ZERO = /^0+$/;

class CannotCheck extends Error {}

const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '');

/** A line as written, and as it reads once percent-encoding is undone. Accents are dropped from both. */
function readings(line) {
  const first = plain(line);
  if (!/%[0-9a-f]{2}/i.test(line)) return [first];
  const decoded = line.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try { return decodeURIComponent(run); } catch { return run; }
  });
  return [first, plain(decoded)];
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

function decodeUtf16(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return null;
}

/** Every way the bytes can read as text. A file is never left unread because its encoding is unusual: the
 *  last reading drops the NULs, which also covers UTF-16 without a mark and names inside a binary file. */
function decodings(bytes) {
  const wide = decodeUtf16(bytes);
  const texts = [bytes.toString('utf8'), ...(wide === null ? [] : [wide])];
  const hasNul = bytes.includes(0);
  let valid = true;
  try { utf8.decode(bytes); } catch { valid = false; }
  if (hasNul || !valid) texts.push(new TextDecoder('windows-1252').decode(hasNul ? bytes.filter((b) => b !== 0) : bytes));
  return texts;
}

/** The list must be read exactly: a wrong decoding would give valid expressions that match nothing. */
function decodeList(bytes) {
  let text = decodeUtf16(bytes);
  if (text === null) {
    try { text = utf8.decode(bytes); } catch { throw new CannotCheck('the list is neither UTF-8 nor UTF-16'); }
  }
  if (/[\0\uFFFD]/.test(text)) throw new CannotCheck('the list is not readable text: save it as UTF-8');
  return text;
}

export function parseList(text) {
  const names = [];
  const skips = [];
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const skip = line.match(/^skip-path:\s*(.+)$/);
    try {
      if (skip) skips.push(new RegExp(skip[1], 'i'));
      else names.push(new RegExp(plain(line), 'iu'));
    } catch (err) {
      throw new CannotCheck(`line ${i + 1} of the list is not a regular expression: ${err.message}`);
    }
  });
  if (names.length === 0) throw new CannotCheck('the list holds no name');
  if (names.some((re) => re.test(''))) throw new CannotCheck('an entry of the list matches everything');
  return { names, skips };
}

/** @returns {{ where: string, match: string }[]} */
export function scanText(where, text, names) {
  const found = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const reading of readings(line)) {
      const hit = names.map((re) => reading.match(re)).find(Boolean);
      if (hit) { found.push({ where: `${where}:${i + 1}`, match: hit[0] }); return; }
    }
  });
  return found;
}

function newScan(list) {
  const state = { found: [], files: 0, binary: 0, skipped: 0 };
  return {
    state,
    names: list.names,
    /** The copy on disk of a file already read: the same line is not reported twice. */
    again(name, bytes) {
      if (list.skips.some((re) => re.test(name))) return;
      const known = new Set(state.found.map((f) => f.where + f.match));
      for (const text of decodings(bytes)) {
        state.found.push(...scanText(name, text, list.names).filter((f) => !known.has(f.where + f.match)));
      }
    },
    text: (where, text) => state.found.push(...scanText(where, text, list.names)),
    file(name, bytes, label = name) {
      if (list.skips.some((re) => re.test(name))) { state.skipped += 1; return; }
      state.files += 1;
      state.found.push(...scanText(`${label} (file name)`, name, list.names));
      if (bytes.includes(0)) state.binary += 1;
      for (const text of decodings(bytes)) {
        const found = scanText(label, text, list.names);
        if (found.length > 0) { state.found.push(...found); break; }
      }
    },
  };
}

// The environment is inherited on purpose: during a commit, git names the index to read in GIT_INDEX_FILE.
const runGit = (args, cwd, input) => spawnSync('git', args, { cwd, input, maxBuffer: 1024 * 1024 * 1024, windowsHide: true });

function git(args, cwd, input) {
  const run = runGit(args, cwd, input);
  if (run.error || run.status !== 0) {
    throw new CannotCheck(`git ${args[0]} failed: ${run.error?.message || run.stderr.toString('utf8').trim()}`);
  }
  return run.stdout;
}

const fields = (buffer) => buffer.toString('utf8').split('\0').filter(Boolean);

/** Reads many blobs in one git process. @returns {Map<string, Buffer>} */
function readBlobs(ids, cwd) {
  const blobs = new Map();
  if (ids.length === 0) return blobs;
  const out = git(['cat-file', '--batch'], cwd, `${ids.join('\n')}\n`);
  let at = 0;
  for (const id of ids) {
    const end = out.indexOf(10, at);
    const [, type, size] = out.toString('utf8', at, end).split(' ');
    if (type !== 'blob') throw new CannotCheck(`git object ${id} could not be read`);
    blobs.set(id, out.subarray(end + 1, end + 1 + Number(size)));
    at = end + 1 + Number(size) + 1;
  }
  return blobs;
}

/** Scans the new side of `git diff --raw -z` output: `:mode mode id id status\0path\0`. */
function scanRaw(raw, cwd, scan, seen = new Set(), prefix = '') {
  const parts = fields(raw);
  const wanted = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, , id] = parts[i].split(' ');
    if (ZERO.test(id)) continue; // a deleted entry
    // A nested repository (160000) has a name but no content here.
    if (mode === '160000') { scan.file(parts[i + 1], Buffer.alloc(0), prefix + parts[i + 1]); continue; }
    const key = `${id} ${parts[i + 1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    wanted.push({ id, name: parts[i + 1] });
  }
  const blobs = readBlobs([...new Set(wanted.map((w) => w.id))], cwd);
  for (const { id, name } of wanted) scan.file(name, blobs.get(id), prefix + name);
}

function scanStaged(cwd, scan) {
  scanRaw(git(['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '-z'], cwd), cwd, scan);
  // Said, not refused: the push is what refuses. Said now because fixing it later means rewriting the commit.
  for (const who of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
    const run = runGit(['var', who], cwd);
    if (run.status === 0 && scanText(who, run.stdout.toString('utf8'), scan.names).length > 0) {
      process.stderr.write(`[private-names] WARNING: ${who} holds a private name; a push of this commit will be refused.\n`);
    }
  }
}

/** Entries of `git ls-files -s -z` or `git ls-tree -r -z`: `mode … id …\tpath\0`. */
function scanEntries(listing, cwd, scan, onDisk) {
  const entries = fields(listing).map((entry) => {
    const tab = entry.indexOf('\t');
    const head = entry.slice(0, tab);
    return { nested: head.startsWith('160000'), id: head.match(/[0-9a-f]{40,64}/)[0], name: entry.slice(tab + 1) };
  });
  const blobs = readBlobs([...new Set(entries.filter((e) => !e.nested).map((e) => e.id))], cwd);
  for (const { nested, id, name } of entries) {
    const recorded = nested ? Buffer.alloc(0) : blobs.get(id);
    scan.file(name, recorded);
    if (nested || !onDisk) continue;
    const full = path.join(cwd, name);
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    const disk = fs.readFileSync(full);
    if (!disk.equals(recorded)) scan.again(name, disk);
  }
}

function scanTracked(cwd, scan) {
  scanEntries(git(['ls-files', '-s', '-z'], cwd), cwd, scan, true);
}

function scanFolder(folder, scan) {
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const bytes = entry.isSymbolicLink() ? Buffer.from(fs.readlinkSync(full))
          : entry.isFile() ? fs.readFileSync(full) : Buffer.alloc(0);
        scan.file(path.relative(folder, full).split(path.sep).join('/'), bytes);
      }
    }
  };
  walk(folder);
}

/** Follows a tag down to what it names: each tag's own text, and a file or a folder tagged directly. */
function scanTagged(cwd, id, ref, scan) {
  for (;;) {
    const type = git(['cat-file', '-t', id], cwd).toString('utf8').trim();
    if (type === 'commit') return id;
    if (type === 'blob') { scan.file(ref, git(['cat-file', 'blob', id], cwd)); return null; }
    if (type === 'tree') { scanEntries(git(['ls-tree', '-r', '-z', id], cwd), cwd, scan, false); return null; }
    const text = git(['cat-file', 'tag', id], cwd).toString('utf8');
    scan.text(`tag ${ref}`, text);
    id = text.match(/^object ([0-9a-f]+)$/m)[1];
  }
}

/** Every commit the remote does not have yet: its files, its message, its author. A name removed by a later
 *  commit is still published by the earlier one, so the tip alone is not enough.
 *  What the remote has is asked of the remote itself. The local copies of its branches are not trusted: they
 *  outlive a change of address, and a new empty repository would then look up to date. If the remote does not
 *  answer, only the references named by this push are known, and more is read, never less. */
function scanPush(cwd, address, refs, scan) {
  const seenFiles = new Set();
  const seenCommits = new Set();
  // The last three fields: the first one, the local reference, may hold spaces.
  const pushed = refs.split(/\r?\n/).filter(Boolean).map((line) => line.split(' ').slice(-3));
  const answer = runGit(['ls-remote', '--', address], cwd);
  const there = new Set([
    ...pushed.map(([, , remoteId]) => remoteId).filter((id) => !ZERO.test(id)),
    ...(answer.status === 0 ? answer.stdout.toString('utf8').split('\n').filter(Boolean).map((l) => l.split('\t')[0]) : []),
  ]);
  // One process for all of them. An id this clone does not hold answers "missing"; a tag on a file is not a commit.
  const known = there.size === 0 ? [] : git(['cat-file', '--batch-check'], cwd, `${[...there].map((id) => `${id}^{commit}`).join('\n')}\n`)
    .toString('utf8').split('\n').map((l) => l.match(/^([0-9a-f]+) commit /)?.[1]).filter(Boolean);
  for (const [localId, remoteRef] of pushed) {
    if (ZERO.test(localId)) continue; // a deletion sends nothing
    scan.text('name of the pushed reference', remoteRef);
    const tip = scanTagged(cwd, localId, remoteRef, scan);
    if (tip === null) continue;
    const commits = git(['rev-list', '--stdin'], cwd, `${[tip, ...known.map((id) => `^${id}`)].join('\n')}\n`).toString('utf8').split('\n').filter(Boolean);
    for (const id of commits) {
      if (seenCommits.has(id)) continue;
      seenCommits.add(id);
      const short = id.slice(0, 9);
      scan.text(`commit ${short}`, git(['show', '-s', '--format=%an <%ae>%n%cn <%ce>%n%B', id], cwd).toString('utf8'));
      // -m: against each parent, so what a merge itself introduces is read too.
      scanRaw(git(['diff-tree', '--root', '-r', '-m', '--no-commit-id', '--raw', '--no-abbrev', '--no-renames', '-z', id], cwd),
        cwd, scan, seenFiles, `${short}:`);
    }
  }
  scan.state.commits = seenCommits.size;
}

function findList(env, homedir) {
  const named = env.OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE;
  const file = named || path.join(homedir, '.obsidian-mcp-router', 'private-names.txt');
  // Only a list that does not exist counts as absent. One that is there but cannot be read must block.
  if (fs.lstatSync(file, { throwIfNoEntry: false })) return path.resolve(file);
  if (named) throw new CannotCheck('OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE names a file that does not exist');
  return null;
}

function refuseListInside(listFile, folder) {
  const rel = path.relative(fs.realpathSync(folder), fs.realpathSync(listFile));
  if (rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) {
    throw new CannotCheck('the list is stored inside the folder being checked: move it out, it would be published');
  }
}

export function main(argv = process.argv.slice(2), { cwd = process.cwd(), env = process.env, homedir = os.homedir() } = {}) {
  const say = (s) => process.stderr.write(`[private-names] ${s}\n`);
  try {
    const mode = argv[0] ?? '--tracked';
    if (!['--tracked', '--staged', '--pre-push', '--dir'].includes(mode)
      || (['--pre-push', '--dir'].includes(mode) !== (argv.length === 2))) {
      throw new CannotCheck('usage: check-private-names.mjs [--staged | --pre-push <address> | --dir <folder>]');
    }
    const listFile = findList(env, homedir);
    if (!listFile) {
      say('no list on this machine: check skipped.');
      return 0;
    }
    const list = parseList(decodeList(fs.readFileSync(listFile)));
    const root = mode === '--dir'
      ? path.resolve(cwd, argv[1])
      : git(['rev-parse', '--show-toplevel'], cwd).toString('utf8').replace(/\r?\n$/, '');
    refuseListInside(listFile, root);

    const scan = newScan(list);
    if (mode === '--staged') scanStaged(root, scan);
    else if (mode === '--pre-push') scanPush(root, argv[1], fs.readFileSync(0, 'utf8'), scan);
    else if (mode === '--dir') scanFolder(root, scan);
    else scanTracked(root, scan);

    const { found, files, binary, skipped, commits } = scan.state;
    const looked = `${files} file(s)${commits === undefined ? '' : ` in ${commits} commit(s)`}, `
      + `${binary} binary, ${skipped} left out by the list`;
    if (found.length === 0) {
      say(`clean: ${looked}.`);
      return 0;
    }
    say(`${found.length} private name(s) found: ${looked}.`);
    for (const f of found.slice(0, MAX_SHOWN)) process.stderr.write(`  ${f.where}  ${f.match}\n`);
    if (found.length > MAX_SHOWN) process.stderr.write(`  … and ${found.length - MAX_SHOWN} more\n`);
    return 1;
  } catch (err) {
    say(`could not check: ${err.message}`);
    return 2;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main();
}

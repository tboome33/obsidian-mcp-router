/**
 * no-raw-conventions-pointer — nothing the router ships tells a session to
 * READ a vault's conventions file in order to learn its rules.
 *
 * WHY A REPOSITORY-WIDE SCAN. The invariant "no text written in a vault is
 * handed to a session as a rule" was broken from several places at once: the
 * brief on the first write, the SessionStart hook, and skill pages each said,
 * in their own words, "the rules are in <file> — read it". Repairing the ones
 * somebody remembered would have read as closed while the next page said it
 * again. So the CLASS is swept: every text file under the directories a
 * session is steered from, for the shapes the old instruction took.
 *
 * WHAT IT DOES NOT CLAIM. It finds these shapes, not every possible wording.
 * A new sentence that sends a session to the file in other words passes — the
 * shapes are the ones that existed, and the list grows when another is found.
 *
 * THE SCAN IS ITSELF TESTED. `the scan catches a planted violation of every
 * shape` feeds each shape one synthetic line and requires a hit: a regular
 * expression that silently stopped matching would otherwise turn this file
 * into a pass that measures nothing.
 *
 * Reads the repository's own files only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The shapes the old instruction took. Each is matched line by line.
 *
 *   read-before-writing   the brief's and the hook's sentence
 *   read-it-yourself      the brief's fallback when the file could not be read
 *   get-file-claude-md    a `get_file(` call whose path is a `CLAUDE.md`
 *   get-file-conventions  the same call with the path taken from a variable
 *                         named after the conventions file — how the brief and
 *                         the hook actually built it
 */
const SHAPES = Object.freeze([
  { id: 'read-before-writing', pattern: /read it before writing substantive pages/i },
  { id: 'read-it-yourself', pattern: /read it yourself before writing/i },
  { id: 'get-file-claude-md', pattern: /get_file\([^)\n]{0,200}CLAUDE\.md/ },
  { id: 'get-file-conventions', pattern: /get_file\([^)\n]{0,200}conventionsFiles?\b/ },
]);

/** One planted line per shape — the positive control of the scan. */
const PLANTED = Object.freeze({
  'read-before-writing': 'Read it before writing substantive pages: the file is not loaded by anything else.',
  'read-it-yourself': 'the conventions file could not be read — read it yourself before writing substantive pages',
  'get-file-claude-md': 'Then call get_file({ vault: "v", path: "Documentation/CLAUDE.md" }) and follow it.',
  'get-file-conventions': 'brief.read = `get_file({ vault: "${audit.vault}", path: "${audit.conventionsFile}" })`;',
});

/**
 * Hits that are NOT the instruction this test hunts, each with its reason.
 * `file` is repository-relative with forward slashes; an entry covers every
 * line of that file matching that shape. An entry that no longer matches
 * anything fails the suite (see the last test): a stale exemption is a hole
 * waiting for the next violation in that file.
 */
const ALLOWLIST = Object.freeze([
  {
    file: 'skills/conventions/SKILL.md',
    shape: 'get-file-claude-md',
    reason: 'the conventions skill MAINTAINS the file (install, remove, migrate): it reads it as the data it is about to edit, and recalls the blind get_file("CLAUDE.md") only as the defect v0.94.3 removed — it does not send a writer there to learn rules',
  },
  {
    file: 'src/helpers/claude-md-conventions.mjs',
    shape: 'get-file-claude-md',
    reason: 'a code comment, read by no session: it names the naive get_file("CLAUDE.md") as the defect that turned a 404 into a second conventions file, to explain why the three locations are resolved in order',
  },
]);

const TEXT_EXTENSIONS = new Set(['.md', '.mjs', '.js', '.cjs', '.ts', '.tsx', '.json', '.txt', '.yml', '.yaml', '.html', '.py', '.sh']);

/** Every text file under `dir`, recursively (or its top level only). */
function textFilesUnder(dir, { recursive = true, extensions = TEXT_EXTENSIONS } = {}) {
  const out = [];
  const walk = (current) => {
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (recursive && entry.name !== 'node_modules') walk(full);
      } else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  };
  walk(dir);
  return out;
}

/** The files a session is steered from: skills, commands, agents, the hooks' entry scripts, the server. */
function scannedFiles() {
  return [
    ...textFilesUnder(path.join(REPO, 'skills')),
    ...textFilesUnder(path.join(REPO, 'commands')),
    ...textFilesUnder(path.join(REPO, 'agents')),
    ...textFilesUnder(path.join(REPO, 'hooks'), { recursive: false, extensions: new Set(['.mjs']) }),
    ...textFilesUnder(path.join(REPO, 'src')),
  ];
}

/**
 * @param {Array<{file: string, text: string}>} documents
 * @returns {Array<{file: string, line: number, shape: string}>}
 */
function scan(documents) {
  const hits = [];
  for (const { file, text } of documents) {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      for (const shape of SHAPES) {
        if (shape.pattern.test(lines[i])) hits.push({ file, line: i + 1, shape: shape.id });
      }
    }
  }
  return hits;
}

const rel = (full) => path.relative(REPO, full).split(path.sep).join('/');
const repositoryHits = () => scan(scannedFiles().map((full) => ({ file: rel(full), text: fs.readFileSync(full, 'utf8') })));
const allowed = (hit) => ALLOWLIST.some((a) => a.file === hit.file && a.shape === hit.shape);

test('the scan catches a planted violation of every shape', () => {
  assert.deepEqual(Object.keys(PLANTED).sort(), SHAPES.map((s) => s.id).sort(), 'one planted line per shape');
  for (const shape of SHAPES) {
    const hits = scan([{ file: 'planted.md', text: `A clean line.\n${PLANTED[shape.id]}\nAnother clean line.\n` }]);
    assert.deepEqual(
      hits.filter((h) => h.shape === shape.id).map((h) => h.line), [2],
      `the scan must find the planted "${shape.id}" line — a pattern that matches nothing proves nothing`,
    );
  }
});

test('the scan leaves the new wording alone', () => {
  const clean = [
    'Call get_vault_rules({ vault: "v" }) before writing substantive pages.',
    'the vault\'s rules could not be read — call get_vault_rules({ vault: "v" }) again before writing substantive pages',
    'To read other vault files, use get_file({ vault: "v", path: "wiki/..." }).',
  ].join('\n');
  assert.deepEqual(scan([{ file: 'clean.md', text: clean }]), []);
});

test('the scan really reads the repository: the directories it names hold files', () => {
  const files = scannedFiles().map(rel);
  for (const prefix of ['skills/', 'commands/', 'agents/', 'hooks/', 'src/']) {
    assert.ok(files.some((f) => f.startsWith(prefix)), `no file scanned under ${prefix} — the scan would pass on nothing`);
  }
  // The three places the instruction lived are in the scanned set by name.
  for (const file of ['src/tools/vault-conventions.mjs', 'hooks/hot-cache-load.mjs', 'skills/save/SKILL.md']) {
    assert.ok(files.includes(file), `${file} is not scanned`);
  }
  assert.ok(files.every((f) => !f.startsWith('hooks/') || f.split('/').length === 2), 'hooks: entry scripts only');
});

test('no shipped text sends a session to read the vault\'s conventions file for its rules', () => {
  const violations = repositoryHits().filter((h) => !allowed(h));
  assert.deepEqual(
    violations, [],
    `these lines point a session at the raw conventions file — say "the vault's rules, served by get_vault_rules" instead:\n${violations.map((v) => `  ${v.file}:${v.line} (${v.shape})`).join('\n')}`,
  );
});

test('every allowlist entry has a reason and still matches something', () => {
  const hits = repositoryHits();
  for (const entry of ALLOWLIST) {
    assert.ok(typeof entry.reason === 'string' && entry.reason.length > 40, `${entry.file}: an exemption without a reason is a hole`);
    assert.ok(SHAPES.some((s) => s.id === entry.shape), `${entry.file}: unknown shape ${entry.shape}`);
    assert.ok(
      hits.some((h) => h.file === entry.file && h.shape === entry.shape),
      `${entry.file} no longer holds a "${entry.shape}" line: remove the exemption`,
    );
  }
});

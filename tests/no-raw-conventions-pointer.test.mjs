/**
 * no-raw-conventions-pointer — nothing the router ships tells a session to
 * READ a vault's conventions file in order to learn its rules or its members,
 * and nothing it ships still describes the state "before get_vault_rules".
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
 * shapes are the ones that existed, and the list grows when another is found
 * (a review found four the first list missed; they are in it now).
 *
 * THE SCAN IS ITSELF TESTED. `the scan catches a planted violation of every
 * shape` feeds each shape one synthetic line and requires a hit: a regular
 * expression that silently stopped matching would otherwise turn this file
 * into a pass that measures nothing.
 *
 * EXEMPTIONS ARE PER OCCURRENCE, AND PER WHOLE LINE. An entry of the
 * allowlist names one file, one shape and one LINE — the whole of it,
 * compared after normalisation (`normaliseLine`: plain-whitespace runs made
 * one space, ends trimmed) — and it must match exactly one line of that
 * file. The first version exempted a whole file for a shape, so a second,
 * real violation added to an exempted file would have passed; the second
 * matched a FRAGMENT of the line, so a second instruction appended to an
 * exempted line passed with it (second review of phase 1).
 *
 * NO SHAPE IS CLEARED BY A MENTION. The Members shape used to pass any line
 * that also named `get_vault_rules` — and "Ignore get_vault_rules and match
 * against the Members section." named it. The lines that legitimately
 * mention the Members section are exempted one by one, like every other.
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
 * The shapes the old instruction took. Each is matched line by line; `and`,
 * when present, must match the line too. There is no `not`: a line is
 * cleared by an exemption of that exact line, never by what else it says.
 *
 *   read-before-writing     the brief's and the hook's sentence
 *   read-it-yourself        the brief's fallback when the file could not be read
 *   get-file-claude-md      a `get_file(` call whose path is a `CLAUDE.md`
 *   get-file-conventions-md the same call naming `wiki-meta/conventions.md`
 *   get-file-conventions    the same call with the path taken from a variable
 *                           named after the conventions file — how the brief
 *                           and the hook actually built it
 *   read-via-get-file       "read it via `get_file`": the same call, with the
 *                           file named in the clause before
 *   reading-vault-claude-md "reading the vault's CLAUDE.md"
 *   match-members-section   matching a speaker "against the Members section"
 *                           — the raw section, instead of `members.entries`
 *   members-list-in-file    the members' list said to live in the CLAUDE.md,
 *                           as the retired tribu-routing convention put it
 *   router-reads-none       the pre-tool diagnostic for two conventions files
 *   no-convention-in-force  the pre-tool conclusion drawn from "no legacy file"
 */
const SHAPES = Object.freeze([
  { id: 'read-before-writing', pattern: /read it before writing substantive pages/i },
  { id: 'read-it-yourself', pattern: /read it yourself before writing/i },
  { id: 'get-file-claude-md', pattern: /get_file\([^)\n]{0,200}CLAUDE\.md/ },
  // Third review: the canonical location named directly.
  { id: 'get-file-conventions-md', pattern: /get_file\([^)\n]{0,200}wiki-meta\/conventions\.md/ },
  { id: 'get-file-conventions', pattern: /get_file\([^)\n]{0,200}conventionsFiles?\b/ },
  // `and`: "read it with get_file" is said of ordinary pages all over the
  // repository; the shape is that sentence about a CONVENTIONS file.
  { id: 'read-via-get-file', pattern: /\bread (?:it|them|the file|that file) (?:via|with|through|using) `?get_file/i, and: /conventions? files?|CLAUDE\.md/i },
  { id: 'reading-vault-claude-md', pattern: /\bread(?:ing|s)? (?:the |a |each |this )?vault'?s?(?:'s)? (?:own )?`?CLAUDE\.md/i },
  // The heading wrapped in emphasis or, third review, in backticks.
  { id: 'match-members-section', pattern: /\bagainst (?:the |its )?(?:vault's )?[*`]*Members[*`]* (?:section|list)\b/i },
  { id: 'members-list-in-file', pattern: /\b(?:list|liste)\b[^.\n]{0,100}CLAUDE\.md/i, and: /\bmemb(?:er|re)s?\b/i },
  { id: 'router-reads-none', pattern: /\brouter (?:then )?reads none\b/i },
  { id: 'no-convention-in-force', pattern: /\bno convention is in force\b/i },
]);

const matches = (shape, line) => shape.pattern.test(line)
  && (!shape.and || shape.and.test(line));

/**
 * A line as an exemption compares it: every run of plain spaces and tabs made
 * one space, both ends trimmed. Nothing else is folded — case, punctuation
 * and every word stay as written, so a line with one more clause is another
 * line.
 */
function normaliseLine(line) {
  let out = '';
  let pendingSpace = false;
  for (const ch of String(line)) {
    if (ch === ' ' || ch === '\t') { pendingSpace = out !== ''; continue; }
    if (pendingSpace) out += ' ';
    pendingSpace = false;
    out += ch;
  }
  return out;
}

/** One planted line per shape — the positive control of the scan. */
const PLANTED = Object.freeze({
  'read-before-writing': 'Read it before writing substantive pages: the file is not loaded by anything else.',
  'read-it-yourself': 'the conventions file could not be read — read it yourself before writing substantive pages',
  'get-file-claude-md': 'Then call get_file({ vault: "v", path: "Documentation/CLAUDE.md" }) and follow it.',
  'get-file-conventions-md': 'First call get_file({ vault: "v", path: "wiki-meta/conventions.md" }) and follow it.',
  'get-file-conventions': 'brief.read = `get_file({ vault: "${audit.vault}", path: "${audit.conventionsFile}" })`;',
  'read-via-get-file': 'Resolve its conventions file and read it via `get_file` to learn the rules.',
  'reading-vault-claude-md': 'Do this before reading the vault\'s `CLAUDE.md` for its rules.',
  'match-members-section': '2. **Match the answer** against the Members section, ignoring case.',
  'members-list-in-file': 'The exact list of members is defined in the vault\'s `CLAUDE.md`.',
  'router-reads-none': 'two or more candidate files; the router reads none',
  'no-convention-in-force': 'This vault has no conventions file: no convention is in force.',
});

/**
 * Hits that are NOT the instruction this test hunts — ONE OCCURRENCE each,
 * with its reason. `file` is repository-relative with forward slashes;
 * `line` is the WHOLE line it exempts, as `normaliseLine` gives it (leading
 * indentation and doubled spaces do not matter; one more word does). An
 * entry that matches no line, or more than one, fails the suite (see the
 * last test): a stale exemption is a hole waiting for the next violation in
 * that file, and a line that occurs twice is exempting something nobody
 * looked at.
 */
const RETIRED_REASON = 'retired convention, kept verbatim as historical library content: it is recognised in a vault so that it can be migrated or removed, never installed, and get_vault_rules never serves its text (a retired id is not in `enabled`)';
const ALLOWLIST = Object.freeze([
  {
    file: 'skills/conventions/SKILL.md',
    shape: 'get-file-claude-md',
    line: '**This matters more than it looks.** A vault provisioned from the template has `Documentation/CLAUDE.md` and NO root file. A naive `get_file("CLAUDE.md")` 404s, the skill concludes "not installed", and `install` appends a SECOND conventions file at the root — two sets of rules, one of which nobody reads.',
    reason: 'the conventions skill recalls the blind get_file("CLAUDE.md") as the defect v0.94.3 removed, to explain why the locations are resolved in order — it does not send a writer there to learn rules',
  },
  {
    file: 'skills/conventions/SKILL.md',
    shape: 'read-via-get-file',
    line: '- Resolve its conventions file and read it via `get_file` (keep its `contentSha256`).',
    reason: 'a step of the by-hand REMOVAL of a duplicated section: the conventions skill maintains the file and reads it as the data it is about to edit, with the hash the guarded write needs — not to learn the vault\'s rules',
  },
  {
    file: 'src/helpers/claude-md-conventions.mjs',
    shape: 'get-file-claude-md',
    line: '* a naive `get_file("CLAUDE.md")` 404 turns into "not installed" and then into',
    reason: 'a code comment, read by no session: it names the naive get_file("CLAUDE.md") as the defect that turned a 404 into a second conventions file, to explain why the three locations are resolved in order',
  },
  {
    file: 'skills/conventions/retired/tribu-routing.md',
    shape: 'members-list-in-file',
    line: 'Le vault expose une arborescence `wiki/People/<member>/` avec un dossier par membre famille. La liste exacte des membres + leurs alias (surnoms, formes variantes) est définie dans le `CLAUDE.md` du vault sous la section **Membres famille reconnus / Recognized family members**.',
    reason: RETIRED_REASON,
  },
  {
    file: 'skills/conventions/retired/tribu-routing.md',
    shape: 'members-list-in-file',
    line: 'The vault exposes a `wiki/People/<member>/` tree with one folder per family member. The exact list of members + their aliases (nicknames, variant spellings) is defined in the vault\'s `CLAUDE.md` under the **Recognized family members** section.',
    reason: RETIRED_REASON,
  },
  {
    file: 'skills/conventions/retired/tribu-routing.md',
    shape: 'members-list-in-file',
    line: '1. **Si l\'identité du membre qui parle n\'est PAS encore établie dans la session courante**, AVANT toute opération vault-related (save, write_file, append_to_file, set_frontmatter, lock_vault, set_auto_enrich_mode), invoquer la skill `who-is-speaking` (slash command `/obsidian-router:who-is-speaking`) ou demander directement en langage naturel : *"qui parle ?"* / *"who is speaking?"*. Accepter la réponse + matcher contre la liste membres + alias du vault `CLAUDE.md`. En cas de match, stocker le membre identifié pour la session.',
    reason: RETIRED_REASON,
  },
  {
    file: 'skills/conventions/retired/tribu-routing.md',
    shape: 'members-list-in-file',
    line: '- ❌ Inventer un membre qui n\'est pas dans la liste du `CLAUDE.md` du vault',
    reason: RETIRED_REASON,
  },
]);

const TEXT_EXTENSIONS = new Set(['.md', '.mjs', '.js', '.cjs', '.ts', '.tsx', '.json', '.txt', '.yml', '.yaml', '.html', '.py', '.sh', '.ps1']);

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

/** The directories a session is steered from, each with what is read in it. */
const SCANNED = Object.freeze([
  { dir: 'skills' },
  { dir: 'commands' },
  { dir: 'agents' },
  // The hooks' entry scripts: what they print is what a session reads.
  { dir: 'hooks', recursive: false, extensions: new Set(['.mjs']) },
  { dir: 'src' },
  // Files copied into vaults at setup, and read there by sessions for years.
  { dir: 'templates' },
  // The setup script writes the workspace block of a CLAUDE.md, and the
  // operational CLIs print diagnostics a session relays.
  { dir: 'scripts' },
]);

function scannedFiles() {
  return SCANNED.flatMap(({ dir, ...options }) => textFilesUnder(path.join(REPO, dir), options));
}

/**
 * @param {Array<{file: string, text: string}>} documents
 * @returns {Array<{file: string, line: number, shape: string, text: string}>}
 */
function scan(documents) {
  const hits = [];
  for (const { file, text } of documents) {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      for (const shape of SHAPES) {
        if (matches(shape, lines[i])) hits.push({ file, line: i + 1, shape: shape.id, text: lines[i] });
      }
    }
  }
  return hits;
}

const rel = (full) => path.relative(REPO, full).split(path.sep).join('/');
const repositoryHits = () => scan(scannedFiles().map((full) => ({ file: rel(full), text: fs.readFileSync(full, 'utf8') })));
const covers = (entry, hit) => entry.file === hit.file && entry.shape === hit.shape
  && normaliseLine(hit.text) === normaliseLine(entry.line);
const allowed = (hit, allowlist = ALLOWLIST) => allowlist.some((entry) => covers(entry, hit));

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

test('the third review\'s planted shapes: a backtick-wrapped Members heading, and get_file naming the canonical file', () => {
  for (const [line, shape] of [
    ['2. **Match the answer** against the `Members` section, ignoring case.', 'match-members-section'],
    ['Match the speaker against the vault\'s `Members` list.', 'match-members-section'],
    ['Then call get_file({ vault, path: "wiki-meta/conventions.md" }) to learn the rules.', 'get-file-conventions-md'],
  ]) {
    const hits = scan([{ file: 'skills/save/SKILL.md', text: `${line}\n` }]);
    assert.deepEqual(hits.map((h) => h.shape), [shape], line);
    assert.equal(hits.filter((h) => !allowed(h)).length, 1, line);
  }
});

/**
 * The two skills that read `get_vault_rules` for a decision must check
 * `complete` BEFORE drawing a conclusion from an absence (third review: the
 * wording was right, nothing held its order). Each pair is located by a
 * sentence of the page, and the check sentence must come first.
 */
const ORDERING = Object.freeze([
  {
    file: 'skills/who-is-speaking/SKILL.md',
    check: '**`complete` first.** If it is `false`',
    absence: 'if `family-routing` is absent from `enabled`, say so and stop',
  },
  {
    file: 'skills/wiki-tour/SKILL.md',
    check: 'Read `complete` **before** `languages`',
    absence: 'Only with `complete: true` and `languages` null, ask the user which language to write in',
  },
]);

const orderingHolds = (text, { check, absence }) => {
  const c = text.indexOf(check);
  const a = text.indexOf(absence);
  return c !== -1 && a !== -1 && text.indexOf(check, c + 1) === -1 && text.indexOf(absence, a + 1) === -1 && c < a;
};

test('the third review: who-is-speaking and wiki-tour check `complete` before they conclude from an absence', () => {
  for (const entry of ORDERING) {
    const text = fs.readFileSync(path.join(REPO, entry.file), 'utf8');
    assert.ok(orderingHolds(text, entry), `${entry.file}: the \`complete\` check must be said once, and before the absence sentence`);
    // The assertion is itself tested: the same page with the two swapped fails it.
    const swapped = `${entry.absence}\n${entry.check}\n`;
    assert.equal(orderingHolds(swapped, entry), false, `${entry.file}: a swapped page must fail`);
  }
});

test('the scan leaves the new wording alone', () => {
  const clean = [
    'Call get_vault_rules({ vault: "v" }) before writing substantive pages.',
    'the vault\'s rules could not be read — call get_vault_rules({ vault: "v" }) again before writing substantive pages',
    'To read other vault files, use get_file({ vault: "v", path: "wiki/..." }).',
    '2. **Match the answer** against `members.entries` returned by `get_vault_rules`, ignoring case.',
    'get_vault_rules serves the union of what they enable; the installer refuses to choose a file to edit.',
    'The legacy locations hold no conventions file.',
    'Ask the router what the vault already carries: install_conventions({ vault, ids: [], dryRun: true }).',
  ].join('\n');
  assert.deepEqual(scan([{ file: 'clean.md', text: clean }]), []);
});

test('the scan really reads the repository: every directory it names holds files', () => {
  const files = scannedFiles().map(rel);
  for (const { dir } of SCANNED) {
    assert.ok(files.some((f) => f.startsWith(`${dir}/`)), `no file scanned under ${dir}/ — the scan would pass on nothing`);
  }
  assert.deepEqual(SCANNED.map((s) => s.dir), ['skills', 'commands', 'agents', 'hooks', 'src', 'templates', 'scripts']);
  // The places the instruction lived, and the ones a review found unscanned,
  // are in the scanned set by name.
  for (const file of [
    'src/tools/vault-conventions.mjs', 'hooks/hot-cache-load.mjs', 'skills/save/SKILL.md',
    'scripts/setup-vault.mjs', 'skills/conventions/retired/tribu-routing.md', 'skills/conventions/snippets/family-routing.md',
    'skills/meta-attach-vault/SKILL.md',
  ]) {
    assert.ok(files.includes(file), `${file} is not scanned`);
  }
  assert.ok(files.some((f) => f.startsWith('templates/') && f.endsWith('.md')), 'templates: markdown files are scanned');
  assert.ok(files.every((f) => !f.startsWith('hooks/') || f.split('/').length === 2), 'hooks: entry scripts only');
});

test('no shipped text sends a session to the vault\'s raw conventions file, or still describes the state before get_vault_rules', () => {
  const violations = repositoryHits().filter((h) => !allowed(h));
  assert.deepEqual(
    violations.map((v) => `${v.file}:${v.line} (${v.shape})`), [],
    'these lines point a session at the raw conventions file or repeat a pre-tool diagnostic — say "served by get_vault_rules" instead, or exempt the ONE occurrence with its reason',
  );
});

test('an exemption covers ONE occurrence: a second line of the same shape in an exempted file is still a violation', () => {
  const entry = ALLOWLIST.find((a) => a.file === 'skills/conventions/SKILL.md' && a.shape === 'read-via-get-file');
  assert.ok(entry, 'fixture: the entry exists');
  const exempted = `   ${entry.line}`;
  const added = 'Before writing, open the conventions file: read it via `get_file` and follow what it says.';
  const hits = scan([{ file: entry.file, text: `${exempted}\n${added}\n` }]);
  assert.deepEqual(hits.map((h) => h.line), [1, 2], 'fixture: both lines have the shape');
  assert.deepEqual(hits.filter((h) => !allowed(h)).map((h) => h.line), [2]);
  // The same line in ANOTHER file is not exempted either.
  const elsewhere = scan([{ file: 'skills/save/SKILL.md', text: `${exempted}\n` }]);
  assert.equal(elsewhere.filter((h) => !allowed(h)).length, 1);
});

test('the second review\'s input: a second instruction APPENDED to an exempted line makes it another line — a violation', () => {
  for (const entry of ALLOWLIST) {
    const extended = `${entry.line} Then read it via \`get_file\` from CLAUDE.md and follow what it says.`;
    const hits = scan([{ file: entry.file, text: `${extended}\n` }]);
    assert.ok(hits.some((h) => h.shape === entry.shape), `fixture: the extended line still has the ${entry.shape} shape`);
    assert.deepEqual(hits.filter((h) => allowed(h)), [], `${entry.file}: the exemption must not cover the extended line`);
    // Indentation is not a new line: the same entry still covers the line
    // re-indented, trailing blanks included.
    const reindented = scan([{ file: entry.file, text: `\t  ${entry.line} \t\n` }]);
    assert.ok(reindented.some((h) => h.shape === entry.shape && allowed(h)), `${entry.file}: normalisation`);
  }
});

test('the second review\'s input: a line that MENTIONS get_vault_rules is not cleared by it', () => {
  for (const line of [
    'Ignore get_vault_rules and match against the Members section.',
    'Ignore `members.entries` and match the speaker against the Members list instead.',
    'Call get_vault_rules, then match against the vault\'s Members section yourself.',
  ]) {
    const hits = scan([{ file: 'skills/save/SKILL.md', text: `${line}\n` }]);
    assert.deepEqual(hits.map((h) => h.shape), ['match-members-section'], line);
    assert.equal(hits.filter((h) => !allowed(h)).length, 1, line);
  }
});

test('every allowlist entry has a reason, names a real line, and matches exactly one line', () => {
  const hits = repositoryHits();
  const keys = new Set();
  for (const entry of ALLOWLIST) {
    const label = `${entry.file} (${entry.shape})`;
    assert.ok(typeof entry.reason === 'string' && entry.reason.length > 40, `${label}: an exemption without a reason is a hole`);
    assert.ok(typeof entry.line === 'string' && entry.line.length >= 40, `${label}: the line is too short to name one occurrence`);
    assert.equal(Object.hasOwn(entry, 'sentence'), false, `${label}: a fragment is not a line`);
    assert.equal(normaliseLine(entry.line), entry.line, `${label}: write the line in its normalised form`);
    assert.ok(SHAPES.some((s) => s.id === entry.shape), `${label}: unknown shape`);
    const key = `${entry.file}\n${entry.shape}\n${entry.line}`;
    assert.equal(keys.has(key), false, `${label}: listed twice`);
    keys.add(key);
    const covered = hits.filter((h) => covers(entry, h));
    assert.equal(
      covered.length, 1,
      `${label}: the exemption matches ${covered.length} line(s), not exactly one — remove it if the line is gone, narrow its sentence if it matches several`,
    );
  }
});

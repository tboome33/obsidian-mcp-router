/**
 * install_conventions — one guarded write for many conventions, verified by
 * reading the file back.
 *
 * The REST layer is injected (`_deps`), in the shape of the real one: an
 * in-memory vault whose `writeFileIfMatch` really compares the expected hash
 * with the current bytes, and whose create-only `writeFile` really refuses an
 * existing file. Nothing touches a vault, a config or the network. The snippet
 * library is the package's own (read-only); the one test that needs a
 * different library builds it under fs.mkdtempSync.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  installConventionsTool,
  loadConventionSnippets,
  loadRetiredCatalogue,
  SNIPPETS_DIR,
  CONVENTION_ID_RE,
  TOOL_DEFINITION,
  BACKUP_INFIX,
} from '../src/tools/install-conventions.mjs';
import { contentSha256 } from '../src/helpers/content-hash.mjs';
import {
  findConventionSection, detectConventions, removeConvention, verifyRemoval,
} from '../src/helpers/claude-md-conventions.mjs';
import { RETIRED_DIR } from '../src/helpers/convention-catalogue.mjs';
import { readVaultLanguages, renderLanguagesSection, LANGUAGES_PLACEHOLDER } from '../src/helpers/convention-languages.mjs';
import { IF_MATCH_EXEMPT, preconditionState } from '../src/helpers/vault-sharing.mjs';
import { TOOL_WRITE_FLOOR } from '../src/helpers/skill-capabilities.mjs';
import { _internals } from '../src/index.mjs';

const VAULT = { name: 'v', baseUrl: 'http://unused.invalid' };
const registry = { resolveVault: () => VAULT };

// Read as the loader reads it — LF, no BOM — so a checkout with CRLF (the
// Windows CI runner's autocrlf) compares text with text, not text with `\r`.
const asLf = (t) => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t).replace(/\r\n?/g, '\n');
const snippet = (id) => asLf(fs.readFileSync(path.join(SNIPPETS_DIR, `${id}.md`), 'utf8'));
const headingOf = (id) => snippet(id).split('\n', 1)[0];

/**
 * An in-memory vault with the real semantics of the three REST calls the tool
 * uses. `files` maps a vault-relative path to its content. Every call is
 * recorded in `calls`, so a test can say exactly what reached the "wire".
 */
function fakeVault(files = {}, hooks = {}) {
  const store = new Map(Object.entries(files));
  const calls = [];
  const notFound = (p) => Object.assign(new Error(`not found: ${p}`), { kind: 'not_found', status: 404 });
  const conflict = (p) => Object.assign(new Error(`conflict: ${p}`), { kind: 'conflict', status: 409 });
  const deps = {
    listFilesIn: async (_v, dir = '') => {
      calls.push({ op: 'list', dir });
      const prefix = dir ? `${dir}/` : '';
      const names = new Set();
      for (const p of store.keys()) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        const slash = rest.indexOf('/');
        names.add(slash === -1 ? rest : `${rest.slice(0, slash)}/`);
      }
      if (dir && names.size === 0) throw notFound(dir);
      return { files: [...names].sort() };
    },
    getFileContent: async (_v, p) => {
      calls.push({ op: 'get', path: p });
      if (hooks.onGet) {
        const override = hooks.onGet(p, calls.filter((c) => c.op === 'get').length, store);
        if (override !== undefined) return override;
      }
      if (!store.has(p)) throw notFound(p);
      return store.get(p);
    },
    writeFileIfMatch: async (_v, p, content, expectedSha) => {
      calls.push({ op: 'cas', path: p, content, expectedSha });
      if (!store.has(p)) throw conflict(p);
      if (contentSha256(store.get(p)) !== expectedSha) throw conflict(p);
      store.set(p, content);
      return { casMode: 'atomic' };
    },
    // The bridge's compare-and-swap route, in the shape of the real
    // `attemptAtomicCas`: it writes, refuses with a conflict, or says the
    // route cannot serve (`hooks.casUnusable` is the HTTP status it answers).
    attemptAtomicCas: async (_v, p, content, expectedSha) => {
      calls.push({ op: 'atomic', path: p, content, expectedSha });
      if (hooks.casUnusable) return { routeUnusable: true, status: hooks.casUnusable };
      if (!store.has(p)) throw conflict(p);
      if (contentSha256(store.get(p)) !== expectedSha) throw conflict(p);
      store.set(p, content);
      return { ok: true, response: {} };
    },
    writeFile: async (_v, p, content, opts = {}) => {
      calls.push({ op: 'put', path: p, content, opts });
      if (opts.applyIfContentPreexists === false && store.has(p)) throw conflict(p);
      store.set(p, content);
    },
  };
  const writes = () => calls.filter((c) => c.op === 'cas' || c.op === 'put' || c.op === 'atomic');
  return { store, calls, deps, writes };
}

const PREAMBLE = '# Vault rules\n\nSome text the user wrote.\n';

describe('install_conventions — the write', () => {
  test('installs several conventions in ONE write, guarded by the hash of the bytes it read', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    const res = await installConventionsTool(registry, { ids: ['source-type', 'log-discipline', 'heading-hierarchy'] }, v.deps);

    assert.equal(v.writes().length, 1, 'more than one write for one install');
    const [w] = v.writes();
    assert.equal(w.op, 'cas', 'an existing file must be written with writeFileIfMatch');
    assert.equal(w.expectedSha, contentSha256(PREAMBLE), 'the precondition is not the hash of what was read');
    assert.ok(w.content.startsWith(PREAMBLE), 'the original bytes were not preserved as the prefix');

    assert.deepEqual(res.installed, ['source-type', 'log-discipline', 'heading-hierarchy']);
    assert.deepEqual(res.alreadyPresent, []);
    assert.equal(res.verified, true, `not verified: ${JSON.stringify(res.problems)}`);
    assert.equal(res.path, 'CLAUDE.md');
    assert.equal(res.written, true);
    assert.equal(res.contentSha256, contentSha256(v.store.get('CLAUDE.md')));
    for (const id of res.installed) {
      assert.equal(res.detection.find((d) => d.id === id).installed, true, `${id} not detected`);
    }
  });

  test('the installed text IS the package snippet — nothing is re-typed on the way', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    await installConventionsTool(registry, { ids: ['log-discipline', 'path-disambiguation'] }, v.deps);
    const after = v.store.get('CLAUDE.md');
    for (const id of ['log-discipline', 'path-disambiguation']) {
      const section = findConventionSection(after, headingOf(id));
      assert.equal(section.found, true);
      assert.equal(section.text.replace(/\n+$/, ''), snippet(id).replace(/\n+$/, ''), `${id} differs from its snippet`);
    }
  });

  test('a concurrent edit between the read and the write is a 409 with an actionable message — nothing overwritten', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE }, {
      // The user saves the file in Obsidian right after the tool read it.
      onGet: (p, n, store) => {
        if (n === 1) {
          const read = store.get(p);
          store.set(p, `${read}\n## Personal\n\nwritten meanwhile\n`);
          return read;
        }
        return undefined;
      },
    });
    await assert.rejects(
      () => installConventionsTool(registry, { ids: ['source-type'] }, v.deps),
      (err) => {
        assert.equal(err.kind, 'conflict');
        assert.equal(err.status, 409);
        assert.match(err.message, /changed since it was read/);
        assert.match(err.message, /Run install_conventions again/);
        return true;
      },
    );
    assert.match(v.store.get('CLAUDE.md'), /written meanwhile/, 'the concurrent edit was clobbered');
  });

  test('already-present conventions are skipped and reported, never re-appended', async () => {
    const original = `${PREAMBLE}\n${snippet('source-type')}`;
    const v = fakeVault({ 'CLAUDE.md': original });
    const res = await installConventionsTool(registry, { ids: ['source-type', 'log-discipline'] }, v.deps);
    assert.deepEqual(res.alreadyPresent, ['source-type']);
    assert.deepEqual(res.installed, ['log-discipline']);
    assert.equal(findConventionSection(v.store.get('CLAUDE.md'), headingOf('source-type')).occurrences, 1);
    assert.equal(res.verified, true, JSON.stringify(res.problems));
  });

  test('everything already present → no write at all, and it says so', async () => {
    const original = `${PREAMBLE}\n${snippet('source-type')}`;
    const v = fakeVault({ 'CLAUDE.md': original });
    const res = await installConventionsTool(registry, { ids: ['source-type'] }, v.deps);
    assert.equal(v.writes().length, 0);
    assert.equal(res.written, false);
    assert.deepEqual(res.installed, []);
    assert.deepEqual(res.alreadyPresent, ['source-type']);
    assert.equal(res.verified, true);
  });

  test('an unknown but well-formed id is reported, and the known ones still install', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    const res = await installConventionsTool(registry, { ids: ['no-such-convention', 'log-discipline'] }, v.deps);
    assert.deepEqual(res.unknown, ['no-such-convention']);
    assert.deepEqual(res.installed, ['log-discipline']);
    assert.equal(res.verified, true);
    // Verified is not satisfied: one id named was not installable. A summary
    // must not read the first as the second.
    assert.equal(res.satisfied, false);
    const ok = await installConventionsTool(registry, { ids: ['source-type'] }, v.deps);
    assert.equal(ok.satisfied, true);
  });

  for (const hostile of ['../CLAUDE', '..', 'a/b', 'a\\b', 'Source-Type', 'log-discipline.md', '', ' log-discipline', '-x']) {
    test(`a malformed id is refused before any I/O: ${JSON.stringify(hostile)}`, async () => {
      const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
      await assert.rejects(
        () => installConventionsTool(registry, { ids: ['log-discipline', hostile] }, v.deps),
        (err) => {
          assert.equal(err.kind, 'validation');
          assert.match(err.message, /malformed id/);
          return true;
        },
      );
      assert.equal(v.calls.length, 0, 'the vault was touched before the id was refused');
    });
  }

  test('no conventions file → created at the vault root, create-only', async () => {
    const v = fakeVault({ 'wiki/a.md': 'x' });
    const res = await installConventionsTool(registry, { ids: ['log-discipline', 'source-type'] }, v.deps);
    const [w] = v.writes();
    assert.equal(v.writes().length, 1);
    assert.equal(w.op, 'put');
    assert.equal(w.path, 'CLAUDE.md');
    assert.equal(w.opts.applyIfContentPreexists, false, 'the create was not create-only');
    assert.equal(res.created, true);
    assert.equal(res.verified, true, JSON.stringify(res.problems));
    assert.ok(w.content.startsWith(headingOf('log-discipline')), 'a created file must start with the first snippet');
  });

  test('a file created by someone else meanwhile is a conflict, not an overwrite', async () => {
    const v = fakeVault({ 'wiki/a.md': 'x' });
    const original = v.deps.writeFile;
    v.deps.writeFile = async (vault, p, content, opts) => {
      v.store.set(p, 'theirs\n');
      return original(vault, p, content, opts);
    };
    await assert.rejects(
      () => installConventionsTool(registry, { ids: ['log-discipline'] }, v.deps),
      (err) => err.kind === 'conflict' && /created by someone else/.test(err.message),
    );
    assert.equal(v.store.get('CLAUDE.md'), 'theirs\n');
  });

  test('two conventions files → refused, both named, nothing written', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE, 'Documentation/CLAUDE.md': PREAMBLE });
    await assert.rejects(
      () => installConventionsTool(registry, { ids: ['log-discipline'] }, v.deps),
      (err) => {
        assert.equal(err.kind, 'validation');
        assert.match(err.message, /CLAUDE\.md, Documentation\/CLAUDE\.md/);
        return true;
      },
    );
    assert.equal(v.writes().length, 0);
  });

  test('the template layout (Documentation/CLAUDE.md only) is found — no second file at the root', async () => {
    const v = fakeVault({ 'Documentation/CLAUDE.md': PREAMBLE, 'wiki-meta/hot.md': 'h' });
    const res = await installConventionsTool(registry, { ids: ['log-discipline'] }, v.deps);
    assert.equal(res.path, 'Documentation/CLAUDE.md');
    assert.equal(v.store.has('CLAUDE.md'), false);
    assert.equal(v.writes()[0].op, 'cas');
  });

  test('a read-back that lost a section → verified: false, with the id named', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE }, {
      // Second GET is the read-back: serve the written content minus log-discipline.
      onGet: (p, n, store) => {
        if (n !== 2) return undefined;
        const written = store.get(p);
        const s = findConventionSection(written, headingOf('log-discipline'));
        return written.slice(0, s.start) + written.slice(s.end);
      },
    });
    const res = await installConventionsTool(registry, { ids: ['source-type', 'log-discipline'] }, v.deps);
    assert.equal(res.written, true);
    assert.equal(res.verified, false);
    assert.ok(res.problems.some((p) => /log-discipline/.test(p)), JSON.stringify(res.problems));
    assert.equal(res.detection.find((d) => d.id === 'log-discipline').installed, false);
  });

  test('an unclosed fence above the append point is refused BEFORE writing', async () => {
    const v = fakeVault({ 'CLAUDE.md': `${PREAMBLE}\n\`\`\`markdown\nan example never closed\n` });
    await assert.rejects(
      () => installConventionsTool(registry, { ids: ['log-discipline'] }, v.deps),
      (err) => err.kind === 'validation' && /never closed/.test(err.message),
    );
    assert.equal(v.writes().length, 0);
  });

  test('a CRLF file gets CRLF sections, and still verifies', async () => {
    const crlf = PREAMBLE.replace(/\n/g, '\r\n');
    const v = fakeVault({ 'CLAUDE.md': crlf });
    const res = await installConventionsTool(registry, { ids: ['heading-hierarchy'] }, v.deps);
    const after = v.store.get('CLAUDE.md');
    assert.equal(/[^\r]\n/.test(after), false, 'a bare LF was mixed into a CRLF file');
    assert.equal(res.verified, true, JSON.stringify(res.problems));
  });
});

describe('install_conventions — dryRun and state', () => {
  test('dryRun writes nothing and returns the plan', async () => {
    const original = `${PREAMBLE}\n${snippet('source-type')}`;
    const v = fakeVault({ 'CLAUDE.md': original });
    const res = await installConventionsTool(registry, { ids: ['source-type', 'log-discipline'], dryRun: true }, v.deps);
    assert.equal(v.writes().length, 0);
    assert.equal(res.written, false);
    assert.equal(res.dryRun, true);
    assert.deepEqual(res.wouldInstall, ['log-discipline']);
    assert.deepEqual(res.alreadyPresent, ['source-type']);
    assert.equal(res.contentSha256, contentSha256(original));
  });

  test('dryRun with ids: [] returns the whole library and its detection — the pickers\' state', async () => {
    const v = fakeVault({});
    const res = await installConventionsTool(registry, { ids: [], dryRun: true }, v.deps);
    const onDisk = fs.readdirSync(SNIPPETS_DIR).filter((f) => f.endsWith('.md')).length;
    const retiredOnDisk = fs.readdirSync(RETIRED_DIR).filter((f) => f.endsWith('.md')).length;
    const offered = res.catalogue.filter((c) => !c.retired);
    const retired = res.catalogue.filter((c) => c.retired === true);
    assert.equal(offered.length, onDisk, `catalogue ${offered.length}/${onDisk} snippets`);
    assert.equal(retired.length, retiredOnDisk, `retired ${retired.length}/${retiredOnDisk}`);
    // Detection covers both: a retired convention a vault still carries must show.
    assert.equal(res.detection.length, onDisk + retiredOnDisk);
    assert.ok(res.detection.every((d) => d.installed === false));
    assert.equal(res.fileExisted, false);
    assert.equal(v.writes().length, 0);
  });

  test('an empty ids list without dryRun is refused', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    await assert.rejects(() => installConventionsTool(registry, { ids: [] }, v.deps), /ids` is empty/);
    assert.equal(v.calls.length, 0);
  });

  test('the catalogue is the package library: every snippet, heading = its first line', () => {
    const cat = loadConventionSnippets();
    const files = fs.readdirSync(SNIPPETS_DIR).filter((f) => f.endsWith('.md'));
    assert.equal(cat.length, files.length, `${cat.length}/${files.length} snippets loaded`);
    for (const c of cat) {
      assert.match(c.id, CONVENTION_ID_RE);
      assert.equal(c.heading, headingOf(c.id));
    }
  });

  test('a snippet file that is not a convention (no ## first line) is not installable', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'install-conventions-'));
    try {
      fs.writeFileSync(path.join(dir, 'good.md'), '## Good\n\nbody\n');
      fs.writeFileSync(path.join(dir, 'bad.md'), 'no heading here\n');
      fs.writeFileSync(path.join(dir, 'Upper.md'), '## Upper\n');
      assert.deepEqual(loadConventionSnippets(dir).map((c) => c.id), ['good']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('install_conventions — registration and classification', () => {
  test('registered as a WRITE tool, with a handler and a schema', () => {
    assert.ok(_internals.WRITE_TOOL_NAMES.has('install_conventions'));
    assert.ok(_internals.TOOLS.some((t) => t.name === 'install_conventions'));
    assert.equal(typeof _internals.TOOL_HANDLERS.install_conventions, 'function');
    assert.ok(TOOL_DEFINITION.inputSchema.properties.confirmSecondaryWrite, 'no confirmSecondaryWrite — a soft secondary could never be written');
  });

  test('the shared-vault gate exempts it, WITH a reason — it does its own compare-and-swap', () => {
    assert.ok(IF_MATCH_EXEMPT.has('install_conventions'));
    assert.match(IF_MATCH_EXEMPT.get('install_conventions'), /compare-and-swap/);
    assert.equal(preconditionState('install_conventions', { ids: ['bilingual'] }), 'not-applicable');
  });

  test('a dryRun is not a write for the tier gate, the audit line or the refresh — a real run is', () => {
    assert.equal(_internals.requiresAlsoTierCheck('install_conventions', { ids: [], dryRun: true }), false);
    assert.equal(_internals.toolActuallyWrote('install_conventions', { ids: [], dryRun: true }), false);
    assert.equal(_internals.requiresAlsoTierCheck('install_conventions', { ids: ['bilingual'] }), true);
    // The handler's test is `=== true`: the string "true" writes, so it must be gated.
    assert.equal(_internals.requiresAlsoTierCheck('install_conventions', { ids: ['bilingual'], dryRun: 'true' }), true);
  });

  test('a skill that calls it must admit MUTATING writes to vault content — it can remove a section', () => {
    assert.deepEqual(TOOL_WRITE_FLOOR.install_conventions, { mode: 'mutating', atom: 'vault:content' });
  });

  test('`remove` is declared in the schema, and a removal is a write for the tier gate', () => {
    assert.equal(TOOL_DEFINITION.inputSchema.properties.remove?.type, 'array');
    assert.equal(_internals.requiresAlsoTierCheck('install_conventions', { ids: [], remove: ['source-type'] }), true);
    assert.equal(_internals.requiresAlsoTierCheck('install_conventions', { ids: [], remove: ['source-type'], dryRun: true }), false);
  });

  test('detectConventions sees the library headings exactly as the tool reports them', () => {
    const cat = loadConventionSnippets();
    const all = cat.map((c) => c.text).join('\n');
    assert.ok(detectConventions(all, cat).every((d) => d.installed && !d.duplicate));
  });
});

// ---------------------------------------------------------------------------
// Removal: `remove: [ids]` cuts a convention's section out of the file — after
// a sidecar backup, checked before and after, under the same compare-and-swap.
// ---------------------------------------------------------------------------

describe('install_conventions — remove', () => {
  const AT = new Date(2026, 0, 2, 3, 4, 5);
  const SUFFIX = 'a1b2c3d4';
  const BACKUP = `CLAUDE.md${BACKUP_INFIX}2026-01-02-030405-${SUFFIX}`;
  const run = (v, args, extra = {}) => installConventionsTool(
    registry, args, { ...v.deps, now: () => AT, randomSuffix: () => SUFFIX, ...extra },
  );

  // HAND-WRITTEN FIXTURES (PR #108 review). A file is PIECES written out line
  // by line below and concatenated; the expected result of a removal is the
  // same pieces without one. Nothing here asks the production locator where a
  // section ends: a locator that took one line too many, or one section too
  // many, would not agree with a concatenation. Only the heading LINE of each
  // convention is read from the library, since that line is its identity.
  const H = {
    source: headingOf('source-type'),
    paths: headingOf('path-disambiguation'),
    log: headingOf('log-discipline'),
  };
  const HEAD = ['# Vault rules', '', 'Some text the user wrote.', ''];
  const SOURCE = [H.source, '', 'Where a page comes from.', ''];
  const PERSONAL = ['## Personal rules', '', 'Mine, not the library\'s.', ''];
  // A convention that SHOWS headings inside two fenced blocks (backticks, then
  // tildes), and has a sub-section of its own after them.
  const PATHS = [
    H.paths, '', 'Two roots, one name.', '',
    '```markdown',
    '## A heading shown inside the example',
    '# And a title shown inside it',
    '```',
    '',
    '~~~',
    '## Another one, in a tilde block',
    '~~~',
    '',
    '### A sub-section of the convention', '', 'Still the convention.', '',
  ];
  const LOG = [H.log, '', 'A thin journal.', ''];
  const piece = (lines, eol = '\n') => lines.map((l) => l + eol).join('');
  const file = (pieces, eol = '\n') => pieces.map((p) => piece(p, eol)).join('');
  const ALL = [HEAD, SOURCE, PERSONAL, PATHS, LOG];

  test('removing one convention leaves every other byte of the file unchanged', async () => {
    const original = file(ALL);
    const expected = file([HEAD, SOURCE, PERSONAL, LOG]);
    const v = fakeVault({ 'CLAUDE.md': original });

    const res = await run(v, { ids: [], remove: ['path-disambiguation'] });

    assert.equal(v.store.get('CLAUDE.md'), expected, 'the file is not the original minus exactly the section');
    assert.deepEqual(res.removed, ['path-disambiguation']);
    assert.deepEqual(res.notPresent, []);
    assert.deepEqual(res.installed, []);
    assert.equal(res.written, true);
    assert.equal(res.verified, true, JSON.stringify(res.problems));
    assert.equal(res.detection.find((d) => d.id === 'path-disambiguation').installed, false);
    assert.equal(res.detection.find((d) => d.id === 'source-type').installed, true);
    assert.equal(res.detection.find((d) => d.id === 'log-discipline').installed, true);
    assert.equal(res.contentSha256, contentSha256(expected));
  });

  test('the first, a middle and the last section are each cut whole — the owner\'s section stays', async () => {
    for (const [id, kept] of [
      ['source-type', [HEAD, PERSONAL, PATHS, LOG]],
      ['path-disambiguation', [HEAD, SOURCE, PERSONAL, LOG]],
      ['log-discipline', [HEAD, SOURCE, PERSONAL, PATHS]],
    ]) {
      const v = fakeVault({ 'CLAUDE.md': file(ALL) });
      const res = await run(v, { ids: [], remove: [id] });
      assert.equal(v.store.get('CLAUDE.md'), file(kept), `${id}: not the file minus exactly its section`);
      assert.equal(res.verified, true, `${id}: ${JSON.stringify(res.problems)}`);
    }
  });

  test('a CRLF file loses exactly the section, and nothing else moves', async () => {
    const v = fakeVault({ 'CLAUDE.md': file(ALL, '\r\n') });
    const res = await run(v, { ids: [], remove: ['path-disambiguation'] });
    assert.equal(v.store.get('CLAUDE.md'), file([HEAD, SOURCE, PERSONAL, LOG], '\r\n'));
    assert.equal(res.verified, true, JSON.stringify(res.problems));
  });

  test('a last section that ends the file without a newline is cut, and what precedes it is intact', async () => {
    for (const eol of ['\n', '\r\n']) {
      const kept = file([HEAD, SOURCE, PERSONAL], eol);
      const original = `${kept}${[H.log, '', 'A thin journal, no final newline.'].join(eol)}`;
      const v = fakeVault({ 'CLAUDE.md': original });
      const res = await run(v, { ids: [], remove: ['log-discipline'] });
      assert.equal(v.store.get('CLAUDE.md'), kept);
      assert.equal(res.verified, true, JSON.stringify(res.problems));
    }
  });

  // ---- the end of a section in doubt (PR #108 review, finding 1) -----------

  // Opened at column 0, closed by a fence indented by two spaces: CommonMark
  // closes the block there; the shared scanner (column 0 only) does not.
  const INDENTED_CLOSER = [
    H.paths, '', 'Two roots, one name.', '',
    '```markdown',
    'an example',
    '  ```',
    '',
  ];

  test('a code block closed by an INDENTED fence: the removal is refused, the lines named, nothing written', async () => {
    for (const eol of ['\n', '\r\n']) {
      const original = file([HEAD, SOURCE, INDENTED_CLOSER, PERSONAL, LOG], eol);
      const personalLine = HEAD.length + SOURCE.length + INDENTED_CLOSER.length + 1;
      const logLine = personalLine + PERSONAL.length;
      for (const dryRun of [false, true]) {
        const v = fakeVault({ 'CLAUDE.md': original });
        await assert.rejects(
          () => run(v, { ids: [], remove: ['path-disambiguation'], dryRun }),
          (err) => {
            assert.equal(err.kind, 'validation');
            assert.match(err.message, /in doubt, so nothing was written/);
            assert.ok(err.message.includes(`line ${personalLine}: ## Personal rules`), err.message);
            assert.ok(err.message.includes(`line ${logLine}: ${H.log.slice(0, 40)}`), err.message);
            return true;
          },
        );
        assert.equal(v.writes().length, 0, 'something was written — a backup included');
        assert.equal(v.store.get('CLAUDE.md'), original);
      }
    }
  });

  test('an indented closer with NO heading below it in the file is not a doubt: the last section is cut', async () => {
    const kept = file([HEAD, SOURCE, PERSONAL]);
    const v = fakeVault({ 'CLAUDE.md': kept + piece(INDENTED_CLOSER) });
    const res = await run(v, { ids: [], remove: ['path-disambiguation'] });
    assert.equal(v.store.get('CLAUDE.md'), kept);
    assert.equal(res.verified, true, JSON.stringify(res.problems));
  });

  test('opener and closer both indented: the block is prose to the scanner, the section ends where it should', async () => {
    const both = [H.paths, '', '  ```', 'an example', '  ```', ''];
    const v = fakeVault({ 'CLAUDE.md': file([HEAD, both, PERSONAL, LOG]) });
    const res = await run(v, { ids: [], remove: ['path-disambiguation'] });
    assert.equal(v.store.get('CLAUDE.md'), file([HEAD, PERSONAL, LOG]));
    assert.equal(res.verified, true, JSON.stringify(res.problems));
  });

  test('verifyRemoval refuses a cut that took the owner\'s section — asked without the locator', () => {
    // The `after` a too-wide cut would produce, written by hand: the
    // convention AND everything below it are gone.
    const before = file([HEAD, SOURCE, INDENTED_CLOSER, PERSONAL, LOG]);
    const tooWide = file([HEAD, SOURCE]);
    const verdict = verifyRemoval({ before, after: tooWide, heading: H.paths, catalogue: [] });
    assert.equal(verdict.ok, false);
    const personalLine = HEAD.length + SOURCE.length + INDENTED_CLOSER.length + 1;
    assert.ok(
      verdict.problems.some((p) => p.includes(`line ${personalLine} of the file (## Personal rules) is a heading with indented code fences read as fences`)),
      JSON.stringify(verdict.problems),
    );

    // And the right cut of a sound file passes the same question.
    const sound = verifyRemoval({ before: file(ALL), after: file([HEAD, SOURCE, PERSONAL, LOG]), heading: H.paths, catalogue: [] });
    assert.deepEqual(sound, { ok: true, problems: [] });

    // A cut that starts in the middle of a line, or on another heading, fails.
    const midLine = verifyRemoval({ before: file(ALL), after: file(ALL).replace('Two roots, one name.\n', ''), heading: H.paths, catalogue: [] });
    assert.equal(midLine.ok, false);
    assert.ok(midLine.problems.some((p) => /does not begin with the convention's own heading/.test(p)), JSON.stringify(midLine.problems));
  });

  test('removeConvention refuses with `ambiguous-boundary` and the file\'s line numbers; the content is returned untouched', () => {
    const before = file([HEAD, SOURCE, INDENTED_CLOSER, PERSONAL]);
    const cut = removeConvention(before, H.paths);
    assert.equal(cut.removed, false);
    assert.equal(cut.reason, 'ambiguous-boundary');
    assert.equal(cut.content, before);
    assert.deepEqual(cut.doubts, [
      {
        line: HEAD.length + SOURCE.length + INDENTED_CLOSER.length + 1,
        text: '## Personal rules',
        why: 'a heading with indented code fences read as fences',
      },
    ]);
  });

  // ---- round 2 of the review: setext headings, and a cut that stops too early

  // The owner's next section, titled the underlined way (no `#` at all).
  const SETEXT_H2 = ['Personal rules', '--------------', '', 'Mine, not the library\'s.', ''];
  const SETEXT_H1 = ['Personal rules', '==============', '', 'Mine, not the library\'s.', ''];

  test('an indented closer followed by a section titled with an UNDERLINE (setext): refused, the title line named, nothing written', async () => {
    for (const eol of ['\n', '\r\n']) {
      for (const owner of [SETEXT_H2, SETEXT_H1]) {
        const original = file([HEAD, SOURCE, INDENTED_CLOSER, owner], eol);
        const titleLine = HEAD.length + SOURCE.length + INDENTED_CLOSER.length + 1;
        const cut = removeConvention(original, H.paths);
        assert.equal(cut.reason, 'ambiguous-boundary', `${owner[1][0]} / ${JSON.stringify(eol)}: the cut was not refused`);
        assert.equal(cut.content, original);
        assert.deepEqual(cut.doubts.map((d) => [d.line, d.text]), [[titleLine, 'Personal rules']]);

        const v = fakeVault({ 'CLAUDE.md': original });
        await assert.rejects(
          () => run(v, { ids: [], remove: ['path-disambiguation'] }),
          (err) => err.kind === 'validation' && err.message.includes(`line ${titleLine}: Personal rules`),
        );
        assert.equal(v.writes().length, 0);
        assert.equal(v.store.get('CLAUDE.md'), original);

        // verifyRemoval, given by hand the result the too-wide cut would give.
        const verdict = verifyRemoval({ before: original, after: file([HEAD, SOURCE], eol), heading: H.paths, catalogue: [] });
        assert.equal(verdict.ok, false);
        assert.ok(verdict.problems.some((p) => p.includes(`line ${titleLine} of the file (Personal rules)`)), JSON.stringify(verdict.problems));
      }
    }
  });

  test('a setext-titled section after a SOUND convention is kept, byte for byte', async () => {
    for (const owner of [SETEXT_H2, SETEXT_H1]) {
      const v = fakeVault({ 'CLAUDE.md': file([HEAD, SOURCE, PATHS, owner]) });
      const res = await run(v, { ids: [], remove: ['path-disambiguation'] });
      assert.equal(v.store.get('CLAUDE.md'), file([HEAD, SOURCE, owner]));
      assert.equal(res.verified, true, JSON.stringify(res.problems));
    }
  });

  // A block opened AND closed by indented fences, showing a heading: the
  // column-0 reading takes that example line for the end of the section.
  const EXAMPLE_IN_INDENTED_FENCE = [
    H.paths, '', 'Two roots, one name.', '',
    '  ```markdown',
    '## A heading shown in the example',
    '  ```',
    '',
    'Still the convention.',
    '',
  ];

  test('a cut that would STOP on an example heading inside an indented fence is refused — the convention is not half removed', async () => {
    const original = file([HEAD, SOURCE, EXAMPLE_IN_INDENTED_FENCE, PERSONAL]);
    const exampleLine = HEAD.length + SOURCE.length + 6;
    const cut = removeConvention(original, H.paths);
    assert.equal(cut.reason, 'ambiguous-boundary');
    assert.deepEqual(cut.doubts, [{
      line: exampleLine,
      text: '## A heading shown in the example',
      why: 'not a heading with indented code fences read as fences',
    }]);

    const v = fakeVault({ 'CLAUDE.md': original });
    await assert.rejects(
      () => run(v, { ids: [], remove: ['path-disambiguation'] }),
      (err) => err.kind === 'validation' && err.message.includes(`line ${exampleLine}: ## A heading shown in the example`),
    );
    assert.equal(v.writes().length, 0);

    // The half removal, written by hand: the convention's heading and its
    // first lines gone, its example and its last paragraph left behind.
    const half = file([HEAD, SOURCE, EXAMPLE_IN_INDENTED_FENCE.slice(5), PERSONAL]);
    const verdict = verifyRemoval({ before: original, after: half, heading: H.paths, catalogue: [], expectAbsent: true });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((p) => p.includes(`line ${exampleLine} of the file`)), JSON.stringify(verdict.problems));
  });

  test('a convention heading that is only an EXAMPLE inside the owner\'s indented code block is not cut out of their section', async () => {
    // For the column-0 reading the indented fences are prose, so the example
    // line is a real heading and the "section" runs to the next heading —
    // through the end of the owner's block and the rest of their section.
    const owner = [
      '## Personal rules', '',
      '  ```markdown',
      H.paths,
      'what the convention looks like',
      '  ```',
      '',
      'More of mine.',
      '',
    ];
    const original = file([HEAD, owner, LOG]);
    const exampleLine = HEAD.length + 4;
    const cut = removeConvention(original, H.paths);
    assert.equal(cut.reason, 'ambiguous-boundary');
    assert.deepEqual(cut.doubts.map((d) => [d.line, d.why]), [[exampleLine, 'not a heading with indented code fences read as fences']]);

    const v = fakeVault({ 'CLAUDE.md': original });
    await assert.rejects(() => run(v, { ids: [], remove: ['path-disambiguation'] }), (err) => err.kind === 'validation');
    assert.equal(v.writes().length, 0);
    assert.equal(v.store.get('CLAUDE.md'), original);
  });

  test('the lines a refusal names are those of the file as read, even when an earlier section of the same call would go first', async () => {
    const original = file([HEAD, SOURCE, INDENTED_CLOSER, PERSONAL]);
    const personalLine = HEAD.length + SOURCE.length + INDENTED_CLOSER.length + 1;
    const v = fakeVault({ 'CLAUDE.md': original });
    await assert.rejects(
      // source-type sits ABOVE and is cut first in the plan: counted on the
      // plan, the line would be SOURCE.length lower.
      () => run(v, { ids: [], remove: ['source-type', 'path-disambiguation'] }),
      (err) => {
        assert.ok(err.message.includes(`line ${personalLine}: ## Personal rules`), err.message);
        assert.ok(!err.message.includes(`line ${personalLine - SOURCE.length}:`), err.message);
        assert.match(err.message, /Line numbers are counted in the file as it is now/);
        return true;
      },
    );
    assert.equal(v.writes().length, 0);
  });

  test('no shipped or retired snippet is refused: each one, followed by a section of the owner\'s, is cut exactly', () => {
    const library = [
      ...fs.readdirSync(SNIPPETS_DIR).filter((f) => f.endsWith('.md')).map((f) => path.join(SNIPPETS_DIR, f)),
      ...fs.readdirSync(RETIRED_DIR).filter((f) => f.endsWith('.md')).map((f) => path.join(RETIRED_DIR, f)),
    ];
    assert.ok(library.length >= 14, `only ${library.length} snippets found`);
    for (const full of library) {
      const body = asLf(fs.readFileSync(full, 'utf8')).replace(/\n*$/, '\n\n');
      const heading = body.split('\n', 1)[0];
      const before = `${piece(HEAD)}${body}${piece(PERSONAL)}`;
      const cut = removeConvention(before, heading);
      assert.equal(cut.reason, null, `${path.basename(full)}: refused (${cut.reason}) ${JSON.stringify(cut.doubts ?? [])}`);
      assert.equal(cut.content, `${piece(HEAD)}${piece(PERSONAL)}`, `${path.basename(full)}: not the file minus the snippet`);
      assert.equal(cut.section, body);
    }
  });

  // ---- the backup ----------------------------------------------------------

  test('the backup is written BEFORE the change, beside the file, identical to the original', async () => {
    const original = file(ALL);
    const v = fakeVault({ 'CLAUDE.md': original });
    const res = await run(v, { ids: [], remove: ['source-type'] });

    const writes = v.writes();
    assert.equal(writes.length, 2, `${writes.length} writes, expected the backup then the file`);
    assert.equal(writes[0].op, 'put');
    assert.equal(writes[0].path, BACKUP);
    assert.equal(writes[0].opts.applyIfContentPreexists, false, 'the backup could overwrite a file');
    assert.equal(writes[0].content, original, 'the backup is not the file as read');
    assert.equal(writes[1].path, 'CLAUDE.md');
    assert.equal(writes[1].expectedSha, contentSha256(original), 'the precondition is not the hash of what was read');
    assert.equal(v.store.get(BACKUP), original);
    assert.deepEqual(res.backup, { path: BACKUP, contentSha256: contentSha256(original) });
  });

  test('the backup name ends in the suffix drawn for THAT call: two removals in the same second, two suffixes, two names', async () => {
    // Deterministic: the two suffixes are given. (Asserting that two real
    // random draws differ would fail once in 2^32 on correct code.)
    const names = [];
    for (const suffix of ['00000001', 'fffffffe']) {
      const v = fakeVault({ 'CLAUDE.md': file(ALL) });
      const res = await run(v, { ids: [], remove: ['source-type'] }, { randomSuffix: () => suffix });
      names.push(res.backup.path);
    }
    assert.deepEqual(names, [
      `CLAUDE.md${BACKUP_INFIX}2026-01-02-030405-00000001`,
      `CLAUDE.md${BACKUP_INFIX}2026-01-02-030405-fffffffe`,
    ]);
  });

  test('with no suffix injected, the tool draws one itself: eight hex characters', async () => {
    const v = fakeVault({ 'CLAUDE.md': file(ALL) });
    const res = await installConventionsTool(registry, { ids: [], remove: ['source-type'] }, { ...v.deps, now: () => AT });
    assert.match(res.backup.path, /^CLAUDE\.md\.bak-conventions-2026-01-02-030405-[0-9a-f]{8}$/);
  });

  test('a suffix that is not eight hex characters is never used in a name', async () => {
    const v = fakeVault({ 'CLAUDE.md': file(ALL) });
    await assert.rejects(
      () => run(v, { ids: [], remove: ['source-type'] }, { randomSuffix: () => '../x' }),
      (err) => err.kind === 'backup_failed' && err.backupState === 'absent',
    );
    assert.equal(v.writes().length, 0);
  });

  test('a backup name already taken is never overwritten — another name is drawn', async () => {
    const original = file(ALL);
    const v = fakeVault({ 'CLAUDE.md': original, [BACKUP]: 'an older backup\n' });
    const drawn = [SUFFIX, '0f0f0f0f'];
    const res = await run(v, { ids: [], remove: ['source-type'] }, { randomSuffix: () => drawn.shift() });
    assert.equal(v.store.get(BACKUP), 'an older backup\n', 'an existing backup was overwritten');
    const second = `CLAUDE.md${BACKUP_INFIX}2026-01-02-030405-0f0f0f0f`;
    assert.equal(res.backup.path, second);
    assert.equal(v.store.get(second), original);
  });

  test('when the backup cannot be written, the removal is aborted: the file is said unchanged, the sidecar said apart', async () => {
    const original = file(ALL);
    for (const [status, state, said] of [
      [403, 'absent', /No sidecar file was written/],
      [507, 'unknown', /Whether a sidecar file exists at .* is unknown/],
    ]) {
      const v = fakeVault({ 'CLAUDE.md': original });
      const put = v.deps.writeFile;
      const failing = async (vault, p, content, opts) => {
        if (p.includes(BACKUP_INFIX)) throw Object.assign(new Error('disk says no'), { status });
        return put(vault, p, content, opts);
      };
      await assert.rejects(
        () => run(v, { ids: ['heading-hierarchy'], remove: ['source-type'] }, { writeFile: failing }),
        (err) => {
          assert.equal(err.kind, 'backup_failed');
          assert.match(err.message, /could not be confirmed \(disk says no\)/);
          assert.match(err.message, /CLAUDE\.md was not changed/);
          assert.match(err.message, said);
          assert.equal(err.backupState, state);
          return true;
        },
      );
      assert.equal(v.store.get('CLAUDE.md'), original, 'the file changed without a backup');
      assert.equal(v.calls.filter((c) => c.op === 'cas' || c.op === 'atomic').length, 0, 'the conventions file was written');
    }
  });

  test('a backup that reads back different aborts the removal, and the sidecar left behind is NAMED as unverified', async () => {
    const original = file(ALL);
    const v = fakeVault({ 'CLAUDE.md': original }, {
      onGet: (p) => (p.includes(BACKUP_INFIX) ? 'truncated' : undefined),
    });
    await assert.rejects(() => run(v, { ids: [], remove: ['source-type'] }), (err) => {
      assert.equal(err.kind, 'backup_failed');
      assert.equal(err.backupState, 'unverified');
      assert.equal(err.backupPath, BACKUP);
      assert.ok(err.message.includes(`A sidecar file was written at ${BACKUP} but is NOT verified`), err.message);
      assert.match(err.message, /CLAUDE\.md was not changed/);
      return true;
    });
    assert.equal(v.store.get('CLAUDE.md'), original);
    assert.ok(v.store.has(BACKUP), 'the fixture no longer leaves the sidecar the message speaks of');
  });

  // ---- the write -----------------------------------------------------------

  test('refused when the file changed since it was read — nothing overwritten, the backup named', async () => {
    const original = file(ALL);
    const v = fakeVault({ 'CLAUDE.md': original }, {
      // The owner saves the file in Obsidian right after the tool read it.
      onGet: (p, n, store) => {
        if (p !== 'CLAUDE.md' || n !== 1) return undefined;
        const read = store.get(p);
        store.set(p, `${read}\n## Added meanwhile\n\nkeep me\n`);
        return read;
      },
    });
    await assert.rejects(
      () => run(v, { ids: [], remove: ['source-type'] }),
      (err) => {
        assert.equal(err.kind, 'conflict');
        assert.equal(err.status, 409);
        assert.match(err.message, /changed since it was read/);
        assert.ok(err.message.includes(BACKUP), 'the conflict does not say where the backup is');
        // The same structured fields as every other failure after the backup.
        assert.equal(err.backupPath, BACKUP);
        assert.equal(err.fileState, 'unchanged');
        return true;
      },
    );
    assert.equal(v.store.get('CLAUDE.md'), `${original}\n## Added meanwhile\n\nkeep me\n`, 'the file is not what the owner saved');
  });

  test('a removal is written through the compare-and-swap route ONLY: route unusable → refused, never the two-step fallback', async () => {
    const original = file(ALL);
    for (const status of [404, 400, 413, 415]) {
      const v = fakeVault({ 'CLAUDE.md': original }, { casUnusable: status });
      await assert.rejects(
        () => run(v, { ids: ['heading-hierarchy'], remove: ['source-type'] }),
        (err) => {
          assert.equal(err.kind, 'cas_unavailable');
          assert.equal(err.status, status);
          assert.equal(err.fileState, 'unchanged');
          assert.equal(err.backupPath, BACKUP);
          assert.match(err.message, /was NOT written — CLAUDE\.md was not changed/);
          assert.ok(err.message.includes(BACKUP), 'the refusal does not say where the backup is');
          return true;
        },
      );
      assert.equal(v.store.get('CLAUDE.md'), original);
      assert.equal(v.calls.filter((c) => c.op === 'cas').length, 0, `HTTP ${status}: writeFileIfMatch (and its fallback) was used for a removal`);
      assert.equal(v.store.get(BACKUP), original, 'the verified backup is not there');
    }
  });

  test('a removal that goes through reports `casMode: "atomic"`; an install alone keeps writeFileIfMatch', async () => {
    const removal = fakeVault({ 'CLAUDE.md': file(ALL) });
    const res = await run(removal, { ids: [], remove: ['source-type'] });
    assert.equal(res.casMode, 'atomic');
    assert.deepEqual(removal.calls.filter((c) => c.op === 'cas' || c.op === 'atomic').map((c) => c.op), ['atomic']);

    const install = fakeVault({ 'CLAUDE.md': file(ALL) }, { casUnusable: 404 });
    await run(install, { ids: ['heading-hierarchy'] });
    assert.deepEqual(install.calls.filter((c) => c.op === 'cas' || c.op === 'atomic').map((c) => c.op), ['cas']);
  });

  test('a write that does not answer: the file is said UNKNOWN, and the backup is still named', async () => {
    const original = file(ALL);
    const v = fakeVault({ 'CLAUDE.md': original });
    const silent = async () => { throw Object.assign(new Error('socket hang up'), { kind: 'network' }); };
    await assert.rejects(
      () => run(v, { ids: [], remove: ['source-type'] }, { attemptAtomicCas: silent }),
      (err) => {
        assert.equal(err.fileState, 'unknown');
        assert.equal(err.backupPath, BACKUP);
        assert.match(err.message, /^socket hang up Whether CLAUDE\.md was changed is UNKNOWN/);
        assert.ok(err.message.includes(BACKUP));
        return true;
      },
    );
  });

  test('dryRun writes nothing — no backup either — and shows exactly what would disappear', async () => {
    const original = file(ALL);
    const v = fakeVault({ 'CLAUDE.md': original });
    const res = await run(v, { ids: ['heading-hierarchy'], remove: ['path-disambiguation', 'claim-citations'], dryRun: true });
    assert.equal(v.writes().length, 0);
    assert.deepEqual([...v.store.keys()], ['CLAUDE.md']);
    assert.equal(v.store.get('CLAUDE.md'), original);
    assert.equal(res.written, false);
    assert.deepEqual(res.wouldRemove, ['path-disambiguation']);
    assert.deepEqual(res.notPresent, ['claim-citations']);
    assert.deepEqual(res.wouldInstall, ['heading-hierarchy']);
    assert.deepEqual(res.removed, []);
    assert.equal(res.backup, undefined);
    assert.deepEqual(res.removalPreview, [{ id: 'path-disambiguation', heading: H.paths, text: piece(PATHS) }]);
  });

  test('install and remove in ONE call: one backup, one write, both verified', async () => {
    const v = fakeVault({ 'CLAUDE.md': file(ALL) });
    const res = await run(v, { ids: ['heading-hierarchy', 'source-type'], remove: ['path-disambiguation', 'claim-citations'] });

    assert.equal(v.calls.filter((c) => c.op === 'cas' || c.op === 'atomic').length, 1, 'more than one write of the conventions file');
    assert.equal(v.calls.filter((c) => c.op === 'put').length, 1, 'more than one backup');
    assert.deepEqual(res.installed, ['heading-hierarchy']);
    assert.deepEqual(res.alreadyPresent, ['source-type']);
    assert.deepEqual(res.removed, ['path-disambiguation']);
    assert.deepEqual(res.notPresent, ['claim-citations']);
    assert.equal(res.verified, true, JSON.stringify(res.problems));

    const kept = file([HEAD, SOURCE, PERSONAL, LOG]);
    const after = v.store.get('CLAUDE.md');
    assert.ok(after.startsWith(kept), 'what was kept is not the original minus the removed section');
    assert.equal(after.slice(kept.length).trim(), snippet('heading-hierarchy').trim(), 'what follows is not exactly the installed snippet');
  });

  test('a section present twice is refused for the whole call — nothing written, no backup', async () => {
    const original = file([...ALL, SOURCE]);
    const first = HEAD.length + 1;
    const second = ALL.reduce((n, p) => n + p.length, 0) + 1;
    const v = fakeVault({ 'CLAUDE.md': original });
    await assert.rejects(
      () => run(v, { ids: ['heading-hierarchy'], remove: ['source-type', 'log-discipline'] }),
      (err) => {
        assert.equal(err.kind, 'validation');
        assert.ok(err.message.includes(`more than one copy of source-type (lines ${first}, ${second})`), err.message);
        return true;
      },
    );
    assert.equal(v.writes().length, 0);
    assert.equal(v.store.get('CLAUDE.md'), original);
  });

  test('an id in both lists is refused before any I/O', async () => {
    const v = fakeVault({ 'CLAUDE.md': file(ALL) });
    await assert.rejects(() => run(v, { ids: ['source-type'], remove: ['source-type'] }), /named in both/);
    assert.equal(v.calls.length, 0);
  });

  test('a malformed id in `remove` is refused before any I/O', async () => {
    const v = fakeVault({ 'CLAUDE.md': file(ALL) });
    await assert.rejects(() => run(v, { ids: [], remove: ['../CLAUDE'] }), /malformed id/);
    await assert.rejects(() => run(v, { ids: [], remove: 'source-type' }), /`remove` must be an array/);
    assert.equal(v.calls.length, 0);
  });

  test('an unknown id in `remove` is reported, never guessed at; a RETIRED one is removable', async () => {
    const retired = asLf(fs.readFileSync(path.join(RETIRED_DIR, 'bilingual.md'), 'utf8'));
    const v = fakeVault({ 'CLAUDE.md': `${file(ALL)}${retired}` });
    const res = await run(v, { ids: [], remove: ['no-such-convention', 'bilingual'] });
    assert.deepEqual(res.unknown, ['no-such-convention']);
    assert.equal(res.satisfied, false);
    assert.deepEqual(res.removed, ['bilingual']);
    assert.equal(res.verified, true, JSON.stringify(res.problems));
    assert.equal(v.store.get('CLAUDE.md'), file(ALL));
  });

  test('nothing to remove → no write, no backup, and it says so', async () => {
    const v = fakeVault({ 'CLAUDE.md': file(ALL) });
    const res = await run(v, { ids: [], remove: ['claim-citations'] });
    assert.equal(v.writes().length, 0);
    assert.equal(res.written, false);
    assert.deepEqual(res.removed, []);
    assert.deepEqual(res.notPresent, ['claim-citations']);
    assert.equal(res.verified, true);
  });

  test('a read-back that still holds the removed section → verified: false, with the id named', async () => {
    const original = file(ALL);
    const v = fakeVault({ 'CLAUDE.md': original }, {
      // GET 1 reads the file, GET 2 reads the backup back, GET 3 is the
      // read-back of the file: serve it as if the write had not taken.
      onGet: (p, n) => (p === 'CLAUDE.md' && n === 3 ? original : undefined),
    });
    const res = await run(v, { ids: [], remove: ['source-type'] });
    assert.equal(res.written, true);
    assert.equal(res.verified, false);
    assert.ok(res.problems.some((p) => /source-type is still detectable/.test(p)), JSON.stringify(res.problems));
  });
});

// ---------------------------------------------------------------------------
// `languages` carries a value that belongs to the vault (decision
// convention-languages-remplace-bilingual, 2026-09-26), and `bilingual` is
// retired: recognised in a file, never installed.
// ---------------------------------------------------------------------------

describe('install_conventions — the languages value, and retired conventions', () => {
  const retiredText = (id) => asLf(fs.readFileSync(path.join(RETIRED_DIR, `${id}.md`), 'utf8'));
  const VALUE_LINE = '**Languages of this vault: fr, en**';

  test('`languages` without a value is refused before any I/O', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    await assert.rejects(() => installConventionsTool(registry, { ids: ['languages'] }, v.deps), /carries a value/);
    assert.equal(v.calls.length, 0);
  });

  test('the value lands in the section\'s value line — never the placeholder — and is read back', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    const res = await installConventionsTool(registry, { ids: ['languages'], languages: ['fr', 'en'] }, v.deps);
    assert.deepEqual(res.installed, ['languages']);
    assert.equal(res.verified, true, JSON.stringify(res.problems));
    const after = v.store.get('CLAUDE.md');
    assert.ok(after.includes(VALUE_LINE), 'value line missing');
    assert.ok(!after.includes(LANGUAGES_PLACEHOLDER), 'placeholder written');
    assert.deepEqual(readVaultLanguages(after).languages, ['fr', 'en']);
    assert.deepEqual(res.vaultLanguages.languages, ['fr', 'en']);
    // Everything but the value line IS the library snippet.
    const expected = renderLanguagesSection(snippet('languages'), ['fr', 'en']).text.replace(/\n+$/, '');
    assert.ok(after.includes(expected), 'rendered section differs from the library snippet');
  });

  test('a string value is accepted the way the owner types it', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    const res = await installConventionsTool(registry, { ids: ['languages'], languages: 'FR en' }, v.deps);
    assert.deepEqual(res.vaultLanguages.languages, ['fr', 'en']);
    assert.equal(res.verified, true);
  });

  test('a value that is not ISO 639-1 is refused with the reason, before any I/O', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    await assert.rejects(
      () => installConventionsTool(registry, { ids: ['languages'], languages: ['français'] }, v.deps),
      /ISO 639-1/,
    );
    assert.equal(v.calls.length, 0);
  });

  test('a value given for a call that does not name `languages` is refused, not dropped', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    await assert.rejects(
      () => installConventionsTool(registry, { ids: ['source-type'], languages: ['fr'] }, v.deps),
      /not among the ids/,
    );
    assert.equal(v.calls.length, 0);
  });

  test('already in place: the value given is NOT written over the vault\'s own', async () => {
    const own = renderLanguagesSection(snippet('languages'), ['fr']).text;
    const v = fakeVault({ 'CLAUDE.md': `${PREAMBLE}\n${own}` });
    const res = await installConventionsTool(registry, { ids: ['languages'], languages: ['fr', 'en'] }, v.deps);
    assert.deepEqual(res.alreadyPresent, ['languages']);
    assert.equal(res.written, false);
    assert.equal(v.writes().length, 0);
    assert.deepEqual(res.vaultLanguages.languages, ['fr']);
  });

  test('a dryRun of `languages` needs no value, and reports the vault\'s current one', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    const res = await installConventionsTool(registry, { ids: ['languages'], dryRun: true }, v.deps);
    assert.deepEqual(res.wouldInstall, ['languages']);
    assert.equal(res.vaultLanguages.installed, false);
    assert.equal(v.writes().length, 0);
  });

  test('a retired id is reported in `retired`, never installed — the known ids still install', async () => {
    const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
    const res = await installConventionsTool(registry, { ids: ['bilingual', 'source-type'] }, v.deps);
    assert.deepEqual(res.retired, ['bilingual']);
    assert.deepEqual(res.unknown, []);
    assert.deepEqual(res.installed, ['source-type']);
    assert.equal(res.verified, true);
    assert.equal(res.satisfied, false);
    const after = v.store.get('CLAUDE.md');
    assert.equal(findConventionSection(after, retiredText('bilingual').split('\n', 1)[0]).found, false);
  });

  test('dryRun lists retired conventions flagged, and detects one a vault still carries', async () => {
    const v = fakeVault({ 'CLAUDE.md': `${PREAMBLE}\n${retiredText('bilingual')}` });
    const res = await installConventionsTool(registry, { ids: [], dryRun: true }, v.deps);
    const bilingual = res.catalogue.find((c) => c.id === 'bilingual');
    assert.ok(bilingual, 'bilingual absent from the catalogue');
    assert.equal(bilingual.retired, true);
    assert.ok(res.catalogue.filter((c) => !c.retired).every((c) => c.retired === undefined));
    assert.equal(res.detection.find((d) => d.id === 'bilingual')?.installed, true);
    assert.equal(res.detection.find((d) => d.id === 'source-type')?.installed, false);
  });

  test('an id in BOTH folders is retired — never installed, whatever snippets/ says', async () => {
    const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'install-conventions-'));
    try {
      fs.writeFileSync(path.join(lib, 'twice.md'), '## Twice\n\noffered copy\n');
      const retiredDir = path.join(lib, 'retired');
      fs.mkdirSync(retiredDir);
      fs.writeFileSync(path.join(retiredDir, 'twice.md'), '## Twice\n\nretired copy\n');
      const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
      const res = await installConventionsTool(registry, { ids: ['twice'] }, {
        ...v.deps,
        loadCatalogue: () => loadConventionSnippets(lib),
        loadRetired: () => loadRetiredCatalogue(retiredDir),
      });
      assert.deepEqual(res.retired, ['twice']);
      assert.deepEqual(res.installed, []);
      assert.equal(v.writes().length, 0);
    } finally {
      fs.rmSync(lib, { recursive: true, force: true });
    }
  });

  test('a `languages` value for a library that does not ship `languages` reports unknown, not "not among the ids"', async () => {
    const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'install-conventions-'));
    try {
      fs.writeFileSync(path.join(lib, 'other.md'), '## Other\n\nbody\n');
      const v = fakeVault({ 'CLAUDE.md': PREAMBLE });
      const res = await installConventionsTool(registry, { ids: ['languages', 'other'], languages: ['fr'] }, {
        ...v.deps,
        loadCatalogue: () => loadConventionSnippets(lib),
        loadRetired: () => [],
      });
      assert.deepEqual(res.unknown, ['languages']);
      assert.deepEqual(res.installed, ['other']);
      assert.equal(res.satisfied, false);
    } finally {
      fs.rmSync(lib, { recursive: true, force: true });
    }
  });

  test('the retired folder is read like the library, and an absent folder is an empty one', () => {
    const cat = loadRetiredCatalogue();
    assert.ok(cat.some((c) => c.id === 'bilingual' && c.retired === true));
    for (const c of cat) assert.equal(c.heading, retiredText(c.id).split('\n', 1)[0]);
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'install-conventions-')), 'nothing-retired');
    assert.deepEqual(loadRetiredCatalogue(dir), []);
  });
});

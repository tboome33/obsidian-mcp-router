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
import os from 'node:os';
import path from 'node:path';

import { observeFromDisk, observeOverRest, REST_ERROR_CODES, DISK_ERROR_CODES } from '../src/helpers/conventions-observe.mjs';
import {
  OBSERVATION, SOURCE_PRECEDENCE, CANONICAL_CONVENTIONS_PATH,
  classifyConventionsDocument, describeVaultConventions, planConventionsMerge, renderConventionsHeader,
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

test('rule 15b — disk: a BOM file gives content without the BOM and a bytes digest that is not the text digest', async () => {
  await withTempVault(async (root) => {
    const text = `## ${headingOf('source-type')}\r\n\r\nCorps accentué — é.\r\n`;
    const bytes = Buffer.concat([BOM, Buffer.from(text, 'utf8')]);
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), bytes);
    fs.writeFileSync(path.join(root, 'plain.md'), Buffer.from(text, 'utf8'));
    fs.writeFileSync(path.join(root, 'binary.md'), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]));

    const [bom, plain, binary] = await observeFromDisk(root, { paths: ['CLAUDE.md', 'plain.md', 'binary.md'] });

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

test('rule 15c — disk: the adapter reads inside the root only, and probes a directory entry without reading it', async () => {
  await withTempVault(async (root) => {
    const vault = path.join(root, 'vault');
    fs.mkdirSync(path.join(vault, '.cursor', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(vault, '.clinerules'), 'a file, not a folder');
    fs.writeFileSync(path.join(root, 'outside.md'), 'outside the vault');

    const escaped = await observeFromDisk(vault, { paths: ['../outside.md', path.join(root, 'outside.md'), '', 42] });
    for (const o of escaped) {
      assert.equal(o.state, OBSERVATION.INACCESSIBLE, String(o.path));
      assert.deepEqual(o.error, { code: 'invalid-path' }, String(o.path));
      assert.equal('content' in o, false, String(o.path));
    }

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

    // On Windows a colon in a name addresses an alternate data stream of the
    // file before it: not a path of the vault.
    fs.writeFileSync(path.join(vault, 'CLAUDE.md'), 'the file');
    const [stream, nul] = await observeFromDisk(vault, { paths: ['CLAUDE.md::$DATA', 'CLAUDE.md\0.txt'] });
    assert.deepEqual([nul.state, nul.error], [OBSERVATION.INACCESSIBLE, { code: 'invalid-path' }]);
    if (process.platform === 'win32') {
      assert.deepEqual([stream.state, stream.error], [OBSERVATION.INACCESSIBLE, { code: 'invalid-path' }]);
      assert.equal('content' in stream, false);
    } else {
      // Elsewhere a colon is an ordinary character, and no such file exists.
      assert.equal(stream.state, OBSERVATION.ABSENT);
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
    // vault/inner -> vault/real: a link that stays INSIDE the vault is refused too
    fs.mkdirSync(path.join(vault, 'real'));
    fs.writeFileSync(path.join(vault, 'real', 'CLAUDE.md'), 'inside');
    assert.equal(tryLink(path.join(vault, 'real'), path.join(vault, 'inner'), DIRECTORY_LINK), null);

    // Positive control: without the adapter's refusal the link DOES lead outside.
    assert.equal(fs.readFileSync(path.join(vault, 'wiki-meta', 'CLAUDE.md'), 'utf8'), secret);

    const seen = await observeFromDisk(vault, { paths: [
      'wiki-meta/conventions.md',
      'wiki-meta/CLAUDE.md',
      { path: 'wiki-meta', kind: 'directory' },
      'inner/CLAUDE.md',
      'real/CLAUDE.md',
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
    assert.equal(tryLink(path.join(vault, 'real'), path.join(root, 'alias'), DIRECTORY_LINK), null);
    const [viaAlias] = await observeFromDisk(path.join(root, 'alias'), { paths: ['CLAUDE.md'] });
    assert.equal(viaAlias.state, OBSERVATION.PRESENT);
    assert.equal(viaAlias.content, 'inside');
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
    assert.equal(tryLink(path.join(root, 'gone.md'), path.join(vault, 'dangling.md'), 'file'), null);
    fs.writeFileSync(path.join(vault, 'real.md'), 'inside');
    assert.equal(tryLink(path.join(vault, 'real.md'), path.join(vault, 'inner.md'), 'file'), null);
    // Positive control: the link does lead to the private text.
    assert.equal(fs.readFileSync(path.join(vault, 'CLAUDE.md'), 'utf8'), secret);

    const seen = await observeFromDisk(vault, { paths: ['CLAUDE.md', 'dangling.md', 'inner.md', { path: 'CLAUDE.md', kind: 'directory' }] });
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
  for (const code of ['invalid-path', 'root-unreadable', 'symlink', 'not-regular-file', 'outside-root', 'io-error', 'not-utf8']) {
    assert.ok(DISK_ERROR_CODES.includes(code), code);
  }
});

test('rule 15d — REST: a 404 is ABSENT, a 500 is INACCESSIBLE, a content that is not text is MALFORMED', async () => {
  const text = `## ${headingOf('source-type')}\n\nBody.\n`;
  const answers = {
    'wiki-meta/conventions.md': () => { throw Object.assign(new Error('Not Found'), { status: 404 }); },
    'CLAUDE.md': () => { throw Object.assign(new Error('boom at https://vault.invalid:27124/vault/CLAUDE.md'), { status: 500 }); },
    'wiki-meta/CLAUDE.md': () => ({ content: { data: [1, 2, 3] } }),
    'Documentation/CLAUDE.md': () => ({ content: text }),
    'null.md': () => null,
    'number.md': () => ({ content: 0 }),
    'bare.md': () => `\uFEFF${text}`,
    'refused.md': () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); },
    'statuscode.md': () => { throw Object.assign(new Error('gone'), { statusCode: 404 }); },
    'client.md': () => { throw Object.assign(new Error('[v] HTTP 404 Not Found on /vault/client.md'), { status: 404, kind: 'not_found' }); },
  };
  const asked = [];
  const getFile = async (p) => { asked.push(p); return answers[p](); };
  const seen = await observeOverRest({ getFile }, { paths: Object.keys(answers) });
  const by = Object.fromEntries(seen.map((o) => [o.path, o]));
  assert.deepEqual(asked, Object.keys(answers), 'each path is asked once, in order');

  assert.deepEqual(by['wiki-meta/conventions.md'], {
    path: 'wiki-meta/conventions.md', state: OBSERVATION.ABSENT, error: { code: 'not-found', status: 404 },
  });
  assert.equal(by['statuscode.md'].state, OBSERVATION.ABSENT);
  assert.equal(by['client.md'].state, OBSERVATION.ABSENT, 'the shape the router\'s own REST client throws');

  assert.deepEqual(by['CLAUDE.md'], { path: 'CLAUDE.md', state: OBSERVATION.INACCESSIBLE, error: { code: 'http-error', status: 500 } });
  assert.deepEqual(by['refused.md'], { path: 'refused.md', state: OBSERVATION.INACCESSIBLE, error: { code: 'network-error' } });
  assert.equal(JSON.stringify(seen).includes('vault.invalid'), false, 'no error message, so no URL, leaves the adapter');

  for (const p of ['wiki-meta/CLAUDE.md', 'null.md', 'number.md']) {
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
  assert.equal(by['bare.md'].content, text);
  assert.equal(by['bare.md'].digest.value, contentSha256(`\uFEFF${text}`));
  assert.equal(by['bare.md'].digest.value, by['Documentation/CLAUDE.md'].digest.value);

  // The four source paths as answered above: one unreadable, one malformed —
  // the vault is not seen, whatever the two readable answers say.
  const description = describeVaultConventions({ observations: seen, catalogue });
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
  };
  const paths = Object.keys(notAbsent);
  const seen = await observeOverRest({ getFile: async (p) => notAbsent[p]() }, { paths });
  for (const o of seen) {
    assert.equal(o.state, OBSERVATION.INACCESSIBLE, o.path);
    assert.notEqual(o.state, OBSERVATION.ABSENT, o.path);
    assert.ok(REST_ERROR_CODES.includes(o.error.code), `${o.path}: "${o.error.code}" is on the closed list`);
    assert.notEqual(o.error.code, 'not-found', o.path);
  }

  // The review's consequence: that rejection on EVERY source path used to
  // describe a complete, empty, feasible vault.
  const everywhere = await observeOverRest({ getFile: notAbsent['a 500 whose message says 404'] }, { paths: SOURCE_PRECEDENCE });
  const description = describeVaultConventions({ observations: everywhere, catalogue });
  assert.equal(description.complete, false);
  assert.equal(description.status, 'incomplete');
  const merged = planConventionsMerge(description, { catalogue, catalogueVersion: 't' });
  assert.equal(merged.feasible, false);
  assert.deepEqual(merged.blockers, ['incomplete-observation']);

  // A caller can no longer swap the predicate for a looser one.
  const loose = await observeOverRest(
    { getFile: async () => { throw new Error('nope'); }, isNotFound: () => true },
    { paths: ['CLAUDE.md'] },
  );
  assert.equal(loose[0].state, OBSERVATION.INACCESSIBLE);

  // Positive control: the three structured 404s ARE absences.
  const absent = await observeOverRest({ getFile: async (p) => {
    throw Object.assign(new Error('500 internal'), p === 'a' ? { status: 404 } : p === 'b' ? { statusCode: 404 } : { status: 404, statusCode: 404, kind: 'not_found' });
  } }, { paths: ['a', 'b', 'c'] });
  assert.deepEqual(absent.map((o) => o.state), [OBSERVATION.ABSENT, OBSERVATION.ABSENT, OBSERVATION.ABSENT]);
});

test('F5 — REST: an error is a code of a closed list and a numeric status — nothing an upstream wrote', async () => {
  assert.deepEqual([...REST_ERROR_CODES].sort(), ['http-error', 'network-error', 'not-found', 'not-text', 'unknown']);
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
  const seen = await observeOverRest(
    { getFile: async (p) => { throw Object.assign(new Error('Jane Doe wrote this'), cases[p][0]); } },
    { paths: Object.keys(cases) },
  );
  for (const o of seen) {
    assert.equal(o.state, OBSERVATION.INACCESSIBLE, o.path);
    assert.deepEqual(o.error, cases[o.path][1], o.path);
  }
  assert.equal(JSON.stringify(seen.map((o) => o.error)).includes('Jane'), false);
});

test('rule 15e — REST: a directory entry, a path outside the vault and a missing client are UNKNOWN, never asked and never ABSENT', async () => {
  const asked = [];
  const getFile = async (p) => { asked.push(p); return { content: 'x' }; };
  const seen = await observeOverRest({ getFile }, { paths: [{ path: '.cursor/rules', kind: 'directory' }, '../secrets.md', 'ok.md'] });
  assert.deepEqual(seen.map((o) => o.state), [OBSERVATION.UNKNOWN, OBSERVATION.UNKNOWN, OBSERVATION.PRESENT]);
  assert.deepEqual(asked, ['ok.md']);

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
    return { content: scenario[p] };
  };
  const observations = await observeOverRest({ getFile }, { paths: SOURCE_PRECEDENCE });
  // Positive control FIRST: the marker really is in what the vault holds, so
  // a clean sweep below is a finding and not an empty search.
  const planted = Object.values(scenario).map((v) => (v instanceof Error ? `${v.message} ${JSON.stringify({ ...v })}` : v)).join('\n');
  assert.ok(planted.includes(marker), 'the scenario holds the marker');
  assert.ok(planted.split(marker).length - 1 >= (options.atLeast ?? 1), `the marker is planted at least ${options.atLeast ?? 1} time(s)`);

  const withoutContent = observations.map(({ content, ...rest }) => rest);
  const classifications = Object.values(scenario)
    .filter((v) => typeof v === 'string')
    .map((text) => classifyConventionsDocument(text, catalogue, options));
  const description = describeVaultConventions({ observations, catalogue, ...options });
  const merged = planConventionsMerge(description, { catalogue, catalogueVersion: 'privacy-sweep' });

  for (const [what, value] of Object.entries({ observations: withoutContent, classifications, description, plan: merged })) {
    const json = JSON.stringify(value);
    assert.equal(json.includes(marker), false, `${what} must not carry vault-authored text (marker found)`);
    assert.equal(json.toLowerCase().includes(marker.toLowerCase()), false, `${what}: not even case-folded`);
  }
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
    `## Members\n\n- ${marker} — ${marker}\n* ${marker}\n`,
    `## ${marker}\n\n${marker}\n`,
    `### ${marker} below\n\n${marker}\n`,
  ].join('\n');
  // 2. A LEGACY candidate with an uncertain section, a hidden value, a
  //    customised body the library differs from.
  const legacy = [
    `# ${marker}\n`,
    `%%\n${H('wiki-query-first')}\n${marker}\n%%\n`,
    `${H('heading-hierarchy')}\n\n${marker}\n`,
    `${marker}\n===\n`,
  ].join('\n');
  // 3. A FOREIGN file made of nothing but the marker.
  const foreign = `# ${marker}\n\n${marker}\n\n## ${marker}\n\n- ${marker}\n\n<pre>\n${H('languages')}\n**Languages of this vault: ${marker}**\n</pre>\n`;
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

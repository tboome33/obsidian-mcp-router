/**
 * conventions-observe — the two adapters that turn a vault path into an
 * observation (phase 0B of the `conventions.md` roadmap).
 *
 * The rule under test is one distinction, held from both sides: a path the
 * store CONFIRMED absent is ABSENT, and a read that failed for any other
 * reason is not. The disk half runs against a directory made by
 * `fs.mkdtempSync` and removed afterwards — never a vault; the REST half runs
 * against a stub function, never a server.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { observeFromDisk, observeOverRest } from '../src/helpers/conventions-observe.mjs';
import {
  OBSERVATION, SOURCE_PRECEDENCE, CANONICAL_CONVENTIONS_PATH, describeVaultConventions,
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
    assert.match(by['CLAUDE.md'].error, /^E[A-Z]+$/, 'the error is a code, not a message');
    assert.equal(by['CLAUDE.md'].error.includes(root), false);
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
  });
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
  };
  const asked = [];
  const getFile = async (p) => { asked.push(p); return answers[p](); };
  const seen = await observeOverRest({ getFile }, { paths: Object.keys(answers) });
  const by = Object.fromEntries(seen.map((o) => [o.path, o]));
  assert.deepEqual(asked, Object.keys(answers), 'each path is asked once, in order');

  assert.deepEqual(by['wiki-meta/conventions.md'], { path: 'wiki-meta/conventions.md', state: OBSERVATION.ABSENT });
  assert.equal(by['statuscode.md'].state, OBSERVATION.ABSENT);

  assert.deepEqual(by['CLAUDE.md'], { path: 'CLAUDE.md', state: OBSERVATION.INACCESSIBLE, error: '500' });
  assert.deepEqual(by['refused.md'], { path: 'refused.md', state: OBSERVATION.INACCESSIBLE, error: 'ECONNREFUSED' });
  assert.equal(JSON.stringify(seen).includes('vault.invalid'), false, 'no error message, so no URL, leaves the adapter');

  for (const p of ['wiki-meta/CLAUDE.md', 'null.md', 'number.md']) {
    assert.equal(by[p].state, OBSERVATION.MALFORMED, p);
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

test('rule 15e — REST: a directory entry, a path outside the vault and a missing client are UNKNOWN, never asked and never ABSENT', async () => {
  const asked = [];
  const getFile = async (p) => { asked.push(p); return { content: 'x' }; };
  const seen = await observeOverRest({ getFile }, { paths: [{ path: '.cursor/rules', kind: 'directory' }, '../secrets.md', 'ok.md'] });
  assert.deepEqual(seen.map((o) => o.state), [OBSERVATION.UNKNOWN, OBSERVATION.UNKNOWN, OBSERVATION.PRESENT]);
  assert.deepEqual(asked, ['ok.md']);

  const noClient = await observeOverRest({}, { paths: ['CLAUDE.md'] });
  assert.deepEqual(noClient, [{ path: 'CLAUDE.md', state: OBSERVATION.UNKNOWN }]);

  // The 404 predicate can be replaced, and is then the one consulted.
  const custom = await observeOverRest(
    { getFile: async () => { throw new Error('nope'); }, isNotFound: () => true },
    { paths: ['CLAUDE.md'] },
  );
  assert.equal(custom[0].state, OBSERVATION.ABSENT);
});

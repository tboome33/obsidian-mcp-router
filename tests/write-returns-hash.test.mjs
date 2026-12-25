/**
 * The four surgical writes return the note's new `contentSha256` — and only
 * when it names a text the caller has seen: the text their `ifMatch` proved,
 * plus their own change.
 *
 * Driven against a small stateful HTTP server that holds ONE note and behaves
 * like Local REST API: POST adds a line break when the note has none at its end,
 * PATCH answers with the exact text it wrote. `intrude` lets another writer
 * change the note between two requests, which is the whole subject here.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { patchFileTool } from '../src/tools/patch-file.mjs';
import { appendToFileTool } from '../src/tools/append-to-file.mjs';
import { setFrontmatterTool } from '../src/tools/set-frontmatter.mjs';
import { mergeFrontmatterTool } from '../src/tools/merge-frontmatter.mjs';
import { writeFileTool } from '../src/tools/write-file.mjs';
import { writeBundleTool } from '../src/tools/write-bundle.mjs';
import { contentSha256 } from '../src/helpers/content-hash.mjs';
import { NO_HASH, appendPostImage, onlyKeyChanged } from '../src/helpers/write-post-image.mjs';

let server;
let baseUrl;
/** The note on the fake disk. */
let note;
/** Methods received, in order. */
let seen;
/** `(method, nth) => void`, called before a request is served (nth from 1). */
let intrude;
/** Rewrites the text the frontmatter PATCH is about to write. */
let relayout;
/** Methods answered with a 500, by `${method}${nth}`. */
let broken;

/** Replace or add one `key: value` line, the way the plugin's rebuild ends up. */
function patchKey(text, key, value) {
  const m = /^---\n([\s\S]*?)---\n/.exec(text);
  const lines = m ? m[1].split('\n').slice(0, -1) : [];
  const body = m ? text.slice(m[0].length) : text;
  const line = `${key}: ${value}`;
  const at = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (at === -1) lines.push(line);
  else lines[at] = line;
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { method } = req;
    seen.push(method);
    const nth = seen.filter((m) => m === method).length;
    intrude(method, nth);
    if (broken.has(`${method}${nth}`)) return void res.writeHead(500).end('broken');
    // No bridge: the atomic route is absent, as on a plain vault.
    if (!req.url.startsWith('/vault/')) return void res.writeHead(404).end();
    if (method === 'GET') return void res.writeHead(200, { 'Content-Type': 'text/markdown' }).end(note);
    if (method === 'PUT') { note = body; return void res.writeHead(204).end(); }
    if (method === 'POST') {
      note = `${note}${note.endsWith('\n') ? '' : '\n'}${body}`;
      return void res.writeHead(204).end();
    }
    if (method === 'PATCH') {
      const value = /json/.test(req.headers['content-type']) ? JSON.parse(body) : body;
      note = req.headers['target-type'] === 'frontmatter'
        ? relayout(patchKey(note, decodeURIComponent(req.headers.target), value))
        : `${note}${value}`;
      return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(note);
    }
    return void res.writeHead(500).end('unexpected');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const NOTE = '---\nstatus: open\nupdated: 2026-12-22\n---\n# H\n\ntext\n\n# Other\n\nkept\n';

beforeEach(() => {
  note = NOTE;
  seen = [];
  intrude = () => {};
  relayout = (t) => t;
  broken = new Set();
});

const registry = {
  defaultVault: 'v',
  resolveVault: () => ({ name: 'v', baseUrl, apiKey: 'k', timeoutMs: 5000, tlsInsecure: false, extraHeaders: null }),
};

const WRITES = {
  'patch_file heading': (extra) => patchFileTool(registry, {
    path: 'a.md', operation: 'append', targetType: 'heading', target: 'H', content: 'mine', ...extra,
  }),
  'patch_file frontmatter': (extra) => patchFileTool(registry, {
    path: 'a.md', operation: 'replace', targetType: 'frontmatter', target: 'status', content: 'closed', ...extra,
  }),
  append_to_file: (extra) => appendToFileTool(registry, { path: 'a.md', content: 'mine\n', ...extra }),
  set_frontmatter: (extra) => setFrontmatterTool(registry, { path: 'a.md', key: 'status', value: 'closed', ...extra }),
  merge_frontmatter: (extra) => mergeFrontmatterTool(registry, {
    path: 'a.md', values: { status: 'closed', updated: '2026-12-23', added: 3 }, ...extra,
  }),
};
const ifMatch = () => contentSha256(NOTE);
const noHash = (out, reason) => {
  assert.equal('contentSha256' in out, false, `a hash was returned: ${JSON.stringify(out)}`);
  assert.equal(out.contentSha256Unavailable, reason);
};

for (const [name, write] of Object.entries(WRITES)) {
  describe(name, () => {
    test('with ifMatch: the hash of the note as it now stands, usable for the next write', async () => {
      const out = await write({ ifMatch: ifMatch() });
      assert.notEqual(note, NOTE, 'the write did not reach the note');
      assert.equal(out.contentSha256, contentSha256(note));
      assert.equal('contentSha256Unavailable' in out, false);
      const next = await writeFileTool(registry, { path: 'a.md', content: 'next', ifMatch: out.contentSha256 });
      assert.equal(note, 'next');
      assert.equal(next.contentSha256, contentSha256('next'));
    });

    test('without ifMatch: written, no hash and no reason', async () => {
      const out = await write({});
      assert.notEqual(note, NOTE);
      assert.equal('contentSha256' in out, false);
      assert.equal('contentSha256Unavailable' in out, false);
    });

    test('another writer AFTER the write: the returned hash no longer opens the note', async () => {
      const out = await write({ ifMatch: ifMatch() });
      note += 'theirs\n';
      await assert.rejects(
        writeFileTool(registry, { path: 'a.md', content: 'next', ifMatch: out.contentSha256 }),
        /precondition failed/,
      );
      assert.match(note, /theirs/);
    });

    test('another writer between the check and the write: never a hash that covers their text', async () => {
      // Lands just before the first mutating request, after every read.
      let done = false;
      intrude = (method) => {
        if (method !== 'GET' && !done) { done = true; note = note.replace('kept', 'theirs'); }
      };
      const out = await write({ ifMatch: ifMatch() });
      assert.equal(done, true);
      if (name === 'patch_file heading') {
        // The router rewrites the whole note, so their text is gone (the known
        // window of a check-then-write). The hash names what the caller knows.
        assert.equal(out.contentSha256, contentSha256(note));
        assert.doesNotMatch(note, /theirs/);
      } else {
        assert.match(note, /theirs/);
        noHash(out, NO_HASH.OTHER_CHANGES);
      }
    });
  });
}

describe('patch_file', () => {
  test('heading: the text it patches is the text ifMatch checked — one read, not two', async () => {
    // Before, the tool checked one read and patched another. A change landing
    // between them was rewritten as if the caller had seen it.
    intrude = (method, nth) => { if (method === 'GET' && nth === 2) note = note.replace('kept', 'theirs'); };
    const out = await WRITES['patch_file heading']({ ifMatch: ifMatch() });
    assert.deepEqual(seen, ['GET', 'PUT']);
    assert.equal(out.contentSha256, contentSha256(note));
  });

  test('heading, skipped because the content is already there: the hash of the untouched note', async () => {
    const out = await WRITES['patch_file heading']({ content: 'text', applyIfContentPreexists: true, ifMatch: ifMatch() });
    assert.equal(out.patched, false);
    assert.deepEqual(seen, ['GET']);
    assert.equal(out.contentSha256, ifMatch());
  });

  test('block target: written, and the reason there is no hash', async () => {
    const out = await patchFileTool(registry, {
      path: 'a.md', operation: 'replace', targetType: 'block', target: 'b', content: 'x', ifMatch: ifMatch(),
    });
    assert.equal(out.patched, true);
    noHash(out, NO_HASH.BLOCK_TARGET);
  });

  test('frontmatter append: the value merges with one the plugin read itself, so no hash', async () => {
    const out = await WRITES['patch_file frontmatter']({ operation: 'append', ifMatch: ifMatch() });
    noHash(out, NO_HASH.FRONTMATTER_MERGE);
  });
});

describe('append_to_file', () => {
  test('a note without a final line break: the hash counts the one the plugin adds', async () => {
    note = 'no newline';
    const out = await WRITES.append_to_file({ ifMatch: contentSha256('no newline') });
    assert.equal(note, 'no newline\nmine\n');
    assert.equal(out.contentSha256, contentSha256(note));
  });

  test('the read-back fails: the append is still reported as done, without a hash', async () => {
    broken.add('GET2');
    const out = await WRITES.append_to_file({ ifMatch: ifMatch() });
    assert.equal(note, `${NOTE}mine\n`);
    assert.equal(out.bytesAppended, 5);
    noHash(out, NO_HASH.READ_BACK_FAILED);
  });
});

describe('frontmatter writes', () => {
  test('the plugin laid another property out differently: no hash, then a stable note gives one', async () => {
    relayout = (t) => t.replace('updated: 2026-12-22', 'updated: "2026-12-22"');
    const first = await WRITES.set_frontmatter({ ifMatch: ifMatch() });
    assert.equal(first.set, true);
    noHash(first, NO_HASH.OTHER_CHANGES);
    const second = await WRITES.set_frontmatter({ value: 'open', ifMatch: contentSha256(note) });
    assert.equal(second.contentSha256, contentSha256(note));
  });

  test('merge: another writer between two keys is caught by the chain', async () => {
    intrude = (method, nth) => { if (method === 'PATCH' && nth === 2) note = note.replace('kept', 'theirs'); };
    const out = await WRITES.merge_frontmatter({ ifMatch: ifMatch() });
    assert.equal(out.applied, 3);
    noHash(out, NO_HASH.OTHER_CHANGES);
  });

  test('merge: a key already written and changed by another writer before the next one', async () => {
    intrude = (method, nth) => { if (method === 'PATCH' && nth === 2) note = note.replace('status: closed', 'status: theirs'); };
    noHash(await WRITES.merge_frontmatter({ ifMatch: ifMatch() }), NO_HASH.OTHER_CHANGES);
  });

  test('merge: once one key loses the proof, later clean keys do not bring it back', async () => {
    let first = true;
    relayout = (t) => { const out = first ? t.replace('kept', 'theirs') : t; first = false; return out; };
    const out = await WRITES.merge_frontmatter({ ifMatch: ifMatch() });
    assert.equal(out.applied, 3);
    noHash(out, NO_HASH.OTHER_CHANGES);
  });

  test('merge: one key fails — no hash, and the reason says so', async () => {
    broken.add('PATCH2');
    const out = await WRITES.merge_frontmatter({ ifMatch: ifMatch() });
    assert.equal(out.failed, 1);
    noHash(out, NO_HASH.KEY_FAILED);
  });

  test('merge with no key at all: nothing written, the hash that was proved', async () => {
    const out = await WRITES.merge_frontmatter({ values: {}, ifMatch: ifMatch() });
    assert.deepEqual(seen, ['GET']);
    assert.equal(out.contentSha256, ifMatch());
  });
});

describe('write_bundle', () => {
  const run = (files, steps) => {
    // The bundle runs on several notes: serve them all from one map.
    const api = {
      getFileContent: async (_v, p) => {
        files.onRead?.(p);
        if (!(p in files)) throw Object.assign(new Error('absent'), { kind: 'not_found' });
        return files[p];
      },
      writeFile: async (_v, p, c) => { files.onWrite?.(p, c); files[p] = c; },
      writeFileIfMatch: async (_v, p, c) => { files.onWrite?.(p, c); files[p] = c; },
      deleteFile: async (_v, p) => { delete files[p]; },
      assertContentMatches: async (_v, p) => files[p],
      listFilesIn: async (_v, dir) => ({ files: Object.keys(files).filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)) }),
    };
    const args = Array.isArray(steps) ? { steps } : steps;
    return writeBundleTool(registry, { vault: 'v', ...args }, { ...api, executors: files.executors });
  };

  test('an edit landing right after a guarded append is not rolled back over', async () => {
    const files = { 'a.md': 'mine\n' };
    Object.defineProperty(files, 'executors', { value: {
      append: async (_r, { path, content }) => {
        const text = files[path] + content;
        files[path] = `${text}theirs\n`; // someone else, before the bundle looks
        return { contentSha256: contentSha256(text) };
      },
      write: async () => { throw new Error('second step fails'); },
    } });
    const out = await run(files, [
      { op: 'append', path: 'a.md', content: 'added\n', ifMatch: contentSha256('mine\n') },
      { op: 'write', path: 'b.md', content: 'x' },
    ]);
    assert.equal(out.ok, false);
    assert.equal(files['a.md'], 'mine\nadded\ntheirs\n');
  });

  test('the bundle cannot read the note back: what the step proved still protects a later edit', async () => {
    const files = { 'a.md': 'mine\n' };
    let down = false;
    Object.defineProperty(files, 'executors', { value: {
      append: async (_r, { path, content }) => {
        files[path] += content;
        down = true;
        return { contentSha256: contentSha256(files[path]) };
      },
      write: async () => { files['a.md'] += 'theirs\n'; throw new Error('second step fails'); },
    } });
    Object.defineProperty(files, 'onRead', { value: (p) => {
      if (down && p === 'a.md') { down = false; throw new Error('timeout'); }
    } });
    const out = await run(files, [
      { op: 'append', path: 'a.md', content: 'added\n', ifMatch: contentSha256('mine\n') },
      { op: 'write', path: 'b.md', content: 'x' },
    ]);
    assert.match(out.warnings.join(' '), /timeout/);
    assert.equal(files['a.md'], 'mine\nadded\ntheirs\n');
  });

  test('a guarded step refused because the note moved wrote nothing: their text is not rolled back over', async () => {
    const files = { 'a.md': 'mine\n' };
    Object.defineProperty(files, 'executors', { value: {
      append: async () => {
        files['a.md'] = 'theirs\n';
        throw Object.assign(new Error('ifMatch precondition failed'), { kind: 'conflict', status: 409 });
      },
    } });
    const out = await run(files, [{ op: 'append', path: 'a.md', content: 'x', ifMatch: contentSha256('mine\n') }]);
    assert.equal(out.ok, false);
    assert.equal(files['a.md'], 'theirs\n');
  });

  test('the journal kept for a recovery holds the notes the bundle touched, not the refused one', async () => {
    const files = { 'a.md': 'a\n', 'b.md': 'b\n' };
    Object.defineProperty(files, 'executors', { value: {
      append: async (_r, { path }) => {
        if (path === 'b.md') {
          files['a.md'] = 'theirs a\n'; // keeps the rollback partial, so the journal is kept
          files['b.md'] = 'theirs b\n';
          throw Object.assign(new Error('ifMatch precondition failed'), { kind: 'conflict', status: 409 });
        }
        files[path] += 'added\n';
        return { contentSha256: contentSha256(files[path]) };
      },
    } });
    const out = await run(files, [
      { op: 'append', path: 'a.md', content: 'added\n', ifMatch: contentSha256('a\n') },
      { op: 'append', path: 'b.md', content: 'added\n', ifMatch: contentSha256('b\n') },
    ]);
    assert.equal(out.outcome, 'rolled-back-partial');
    const kept = Object.keys(files).filter((p) => p.includes('write-journal'));
    assert.equal(kept.length, 1);
    assert.deepEqual(Object.keys(JSON.parse(files[kept[0]]).backups), ['a.md']);
  });

  test('a note already put back is not in the journal kept for a recovery', async () => {
    const files = { 'a.md': 'a\n', 'b.md': 'b\n' };
    Object.defineProperty(files, 'executors', { value: {
      append: async (_r, { path }) => {
        files[path] += 'added\n';
        return { contentSha256: contentSha256(files[path]) };
      },
      write: async () => { files['b.md'] = 'theirs b\n'; throw new Error('third step fails'); },
    } });
    const out = await run(files, [
      { op: 'append', path: 'a.md', content: 'added\n', ifMatch: contentSha256('a\n') },
      { op: 'append', path: 'b.md', content: 'added\n', ifMatch: contentSha256('b\n') },
      { op: 'write', path: 'c.md', content: 'x' },
    ]);
    assert.equal(out.outcome, 'rolled-back-partial');
    assert.equal(files['a.md'], 'a\n');
    const kept = Object.keys(files).filter((p) => p.includes('write-journal'));
    assert.deepEqual(Object.keys(JSON.parse(files[kept[0]]).backups), ['b.md']);
  });

  test('the last journal write fails: the one before it already leaves out a note no step reached', async () => {
    const files = { 'a.md': 'a\n', 'b.md': 'b\n' };
    Object.defineProperty(files, 'executors', { value: {
      append: async () => { files['a.md'] = 'a\npartial\n'; throw new Error('first step fails'); },
    } });
    Object.defineProperty(files, 'onWrite', { value: (p, c) => {
      if (p.includes('write-journal') && c.includes('rolled-back-unverified')) throw new Error('disk full');
    } });
    const out = await run(files, [
      { op: 'append', path: 'a.md', content: 'x' },
      { op: 'append', path: 'b.md', content: 'x' },
    ]);
    assert.equal(out.outcome, 'rolled-back-unverified');
    assert.match(out.warnings.join(' '), /disk full.*recover:true/);
    const kept = Object.keys(files).filter((p) => p.includes('write-journal'));
    assert.deepEqual(Object.keys(JSON.parse(files[kept[0]]).backups), ['a.md']);
  });

  describe('a recovery never deletes the only copy of what was overwritten', () => {
    const journalOf = (files) => {
      const [p] = Object.keys(files).filter((k) => k.includes('write-journal'));
      return p ? JSON.parse(files[p]) : null;
    };
    const failing = (texts) => {
      const files = { ...texts };
      Object.defineProperty(files, 'executors', { value: {
        append: async (_r, { path }) => {
          files[path] += 'added\n';
          if (path === 'z.md') throw new Error('last step fails');
          return { contentSha256: contentSha256(files[path]) };
        },
      } });
      return files;
    };
    const step = (path, text) => ({ op: 'append', path, content: 'added\n', ...(text && { ifMatch: contentSha256(text) }) });

    test('nothing left to restore: listed as such, a recovery is refused', async () => {
      const files = failing({ 'z.md': 'z\n' });
      const out = await run(files, [step('z.md')]);
      assert.equal(out.outcome, 'rolled-back-unverified');
      const before = JSON.stringify(files);
      assert.match(before, /z\\\\nadded/); // the overwritten text, in the journal
      const [entry] = (await run(files, { recover: true })).pending;
      assert.equal(entry.recoverable, false);
      assert.deepEqual(entry.salvage, ['z.md']);
      await assert.rejects(run(files, { recover: out.operationId, confirm: true }), /nothing left to restore/);
      assert.equal(JSON.stringify(files), before);
    });

    test('a second, different text for the same note: neither copy is lost', async () => {
      const files = failing({ 'z.md': 'z\n' });
      let down = true;
      Object.defineProperty(files, 'onWrite', { value: (p) => { if (down && p === 'z.md') throw new Error('restore fails'); } });
      const out = await run(files, [step('z.md')]);
      assert.equal(out.outcome, 'rolled-back-partial');
      const saved = journalOf(files).salvage;
      assert.equal(saved['z.md'].content, 'z\nadded\n');
      down = false;
      files['z.md'] = 'written since\n';
      const back = await run(files, { recover: out.operationId, confirm: true });
      assert.equal(back.outcome, 'rolled-back-partial');
      assert.match(back.rollback.paths[0].reason, /already holds a different copy/);
      assert.equal(files['z.md'], 'written since\n');
      assert.deepEqual(journalOf(files).salvage, saved);
      files['z.md'] = '\ufeffz\nadded\n'; // same hash, not the same text
      assert.equal((await run(files, { recover: out.operationId, confirm: true })).ok, false);
      assert.deepEqual(journalOf(files).salvage, saved);
      files['z.md'] = 'z\nadded\n'; // the text already saved: nothing to lose, so it is restored
      assert.equal((await run(files, { recover: out.operationId, confirm: true })).ok, true);
      assert.equal(files['z.md'], 'z\n');
    });

    test('the last note is recovered without a new copy: the older copy stays', async () => {
      const files = failing({ 'a.md': 'a\n', 'z.md': 'z\n' });
      const append = files.executors.append;
      files.executors.append = async (r, args) => {
        if (args.path === 'z.md') files['a.md'] = 'theirs\n';
        return append(r, args);
      };
      const out = await run(files, [step('a.md', 'a\n'), step('z.md')]);
      assert.equal(out.outcome, 'rolled-back-partial');
      assert.deepEqual(Object.keys(journalOf(files).backups), ['a.md']);
      const saved = journalOf(files).salvage;
      assert.deepEqual(Object.keys(saved), ['z.md']);
      files['a.md'] = 'a\n'; // put back by hand: the recovery has nothing to overwrite
      const back = await run(files, { recover: out.operationId, confirm: true });
      assert.equal(back.outcome, 'rolled-back');
      assert.deepEqual(journalOf(files)?.salvage, saved);
      assert.match(back.message, /KEPT/);
    });
  });

  test('refused after an earlier step on the same note: that step alone is undone', async () => {
    const files = { 'a.md': 'mine\n' };
    let calls = 0;
    Object.defineProperty(files, 'executors', { value: {
      append: async (_r, { path, content }) => {
        calls += 1;
        if (calls === 2) throw Object.assign(new Error('ifMatch precondition failed'), { kind: 'conflict', status: 409 });
        files[path] += content;
        return { contentSha256: contentSha256(files[path]) };
      },
    } });
    const step = { op: 'append', path: 'a.md', content: 'added\n', ifMatch: contentSha256('mine\n') };
    const out = await run(files, [step, step]);
    assert.equal(out.outcome, 'rolled-back');
    assert.equal(files['a.md'], 'mine\n');
  });

  test('a merge with no key is skipped: it wrote nothing, so it owns nothing', async () => {
    const files = { 'a.md': 'mine\n' };
    Object.defineProperty(files, 'executors', { value: {
      merge_frontmatter: async () => {
        files['a.md'] += 'theirs\n';
        return { applied: 0, failed: 0, contentSha256: contentSha256('mine\n') };
      },
    } });
    const out = await run(files, [{ op: 'merge_frontmatter', path: 'a.md', values: {}, ifMatch: contentSha256('mine\n') }]);
    assert.equal(out.steps[0].status, 'skipped');
    assert.doesNotMatch((out.warnings ?? []).join(' '), /something else wrote/);
  });

  test('without another writer the same bundle is rolled back', async () => {
    const files = { 'a.md': 'mine\n' };
    Object.defineProperty(files, 'executors', { value: {
      append: async (_r, { path, content }) => {
        files[path] += content;
        return { contentSha256: contentSha256(files[path]) };
      },
      write: async () => { throw new Error('second step fails'); },
    } });
    await run(files, [
      { op: 'append', path: 'a.md', content: 'added\n', ifMatch: contentSha256('mine\n') },
      { op: 'write', path: 'b.md', content: 'x' },
    ]);
    assert.equal(files['a.md'], 'mine\n');
  });
});

describe('onlyKeyChanged', () => {
  const fm = (...lines) => `---\n${lines.join('\n')}\n---\nbody\n`;
  const YES = {
    'a value replaced': [fm('a: 1', 'b: 2'), fm('a: 9', 'b: 2'), 'a'],
    'a key added': [fm('b: 2'), fm('b: 2', 'a: 1'), 'a'],
    'a key added beside a longer one that starts the same': [fm('a:b: 2'), fm('a:b: 2', 'a: 1'), 'a'],
    'a first frontmatter block': ['body\n', fm('a: 1'), 'a'],
    'an indented list replaced by a scalar': [fm('a:', '  - x', '  - y', 'b: 2'), fm('a: 1', 'b: 2'), 'a'],
    'a list at the margin': [fm('a:', '- x', '- y', 'b: 2'), fm('a:', '  - z', 'b: 2'), 'a'],
    'an accented name': [fm('été: 1', 'b: 2'), fm('été: 9', 'b: 2'), 'été'],
    'CRLF': [fm('a: 1', 'b: 2').replaceAll('\n', '\r\n'), fm('a: 9', 'b: 2').replaceAll('\n', '\r\n'), 'a'],
    'a leading BOM on one side only': [`\uFEFF${fm('a: 1')}`, fm('a: 2'), 'a'],
  };
  const NO = {
    'another key changed': [fm('a: 1', 'b: 2'), fm('a: 9', 'b: 3'), 'a'],
    'another key added': [fm('a: 1'), fm('a: 9', 'b: 3'), 'a'],
    'another key removed': [fm('a: 1', 'b: 2'), fm('a: 9'), 'a'],
    'a longer key that starts the same': [fm('a: 1', 'a:b: 2'), fm('a: 9', 'a:b: 3'), 'a'],
    'the body changed': [fm('a: 1'), fm('a: 9').replace('body', 'theirs'), 'a'],
    'the key absent from the result': [fm('b: 2'), fm('b: 2'), 'a'],
    'a comment dropped': [fm('a: 1', '# note', 'b: 2'), fm('a: 9', 'b: 2'), 'a'],
    'a name YAML may quote': [fm('"a: x": 1', 'b: 2'), fm('"a: x": 2', 'b: 2'), 'a: x'],
    'a name with quotes in it, next to the unquoted one': [fm("'a': 1"), fm('"\'a\'": 1'), "'a'"],
    'a name that reads as a list item': [fm('b:', '- foo: 1'), fm('b:', '- foo: 2'), '- foo'],
    'a property hidden behind a bare carriage return': [fm('a: 1\rb: 2'), fm('a: 9'), 'a'],
    'a property whose name starts with a dash and a no-break space': [fm('a: 1', '-\u00a0b: 2'), fm('a: 9'), 'a'],
    'a longer name with a no-break space after the colon': [fm('b: 2', 'a:\u00a0b: 1'), fm('b: 2', 'a: 9'), 'a'],
    'a comment the plugin would never write, in the new entry': [fm('a: 1'), fm('a: 9', '  # theirs'), 'a'],
    'a blank line in the new entry': [fm('a: 1', 'b: 2'), fm('a: 9', '', 'b: 2'), 'a'],
    'the property moved': [fm('a: 1', 'b: 2'), fm('b: 2', 'a: 9'), 'a'],
    'a new property that is not last': [fm('b: 2'), fm('a: 1', 'b: 2'), 'a'],
    'the property there twice': [fm('a: 1', 'a: 2'), fm('a: 1', 'a: 9'), 'a'],
    'a comment on the old value': [fm('a: 1 # why', 'b: 2'), fm('a: 9', 'b: 2'), 'a'],
    'a comment under the old value': [fm('a: 1', '  # why', 'b: 2'), fm('a: 9', 'b: 2'), 'a'],
    'a blank line after the old value': [fm('a: 1', '', 'b: 2'), fm('a: 9', 'b: 2'), 'a'],
    'another fence': [fm('a: 1').replace('\n---\n', '\n---  \n'), fm('a: 9'), 'a'],
    'an unclosed block': ['---\na: 1\nbody\n', fm('a: 9'), 'a'],
    'an answer that is not the note': [fm('a: 1'), 'OK', 'a'],
    'an empty answer': [fm('a: 1'), '', 'a'],
    'no text to compare with': [null, fm('a: 1'), 'a'],
  };
  for (const [label, args] of Object.entries(YES)) test(`yes — ${label}`, () => assert.equal(onlyKeyChanged(...args), true));
  for (const [label, args] of Object.entries(NO)) test(`no — ${label}`, () => assert.equal(onlyKeyChanged(...args), false));
});

test('appendPostImage adds a line break only when the note lacks one', () => {
  assert.equal(appendPostImage('a\n', 'b'), 'a\nb');
  assert.equal(appendPostImage('a', 'b'), 'a\nb');
  assert.equal(appendPostImage('', 'b'), '\nb');
});

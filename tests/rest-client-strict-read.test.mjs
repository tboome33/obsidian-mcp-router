/**
 * getFileContentStrict — THE SAME READ AS getFileContent, WITH ITS PROVENANCE.
 *
 * The conventions observer may only take a text for a vault's file when the
 * answer was the whole file, from the file route it asked: a `206` may omit a
 * header or a fence, a redirected `200` may be another document (fifth
 * review, finding 2). So the strict read follows NO redirect and reports
 * status, redirect, Content-Range and URL — and getFileContent itself is
 * unchanged (it still follows a same-origin redirect).
 *
 * Real servers on loopback, as everywhere the claim is about the wire.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  getFileContent, getFileContentStrict, listFilesIn, listFilesInStrict, RestApiError, STRICT_READ_REFUSALS, strictHeadersRefusal,
} from '../src/rest-client.mjs';

const KEY = 'KEY-STRICT-READ';

function serve(handler) {
  const seen = { requests: [], keys: 0 };
  const server = http.createServer((req, res) => {
    seen.requests.push(req.url);
    if ((req.headers.authorization || '') === `Bearer ${KEY}`) seen.keys += 1;
    handler(req, res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }));
  });
}
const close = (s) => new Promise((r) => { s.server.closeAllConnections?.(); s.server.close(r); });
const vaultAt = (port) => ({ name: 'v', type: 'local', baseUrl: `http://127.0.0.1:${port}`, apiKey: KEY, timeoutMs: 2000 });
const BOM = String.fromCharCode(0xfeff);

test('strict read: a 200 is the content with its provenance — status, no redirect, no range, the URL asked', async () => {
  const s = await serve((req, res) => { res.writeHead(200, { 'content-type': 'text/markdown' }); res.end(`${BOM}${BOM}# Notes\n`); });
  try {
    const r = await getFileContentStrict(vaultAt(s.port), 'wiki-meta/conventions.md');
    assert.deepEqual(r, { content: `${BOM}# Notes\n`, status: 200, redirected: false, contentRange: null, finalUrlMatches: true });
    assert.deepEqual(s.seen.requests, ['/vault/wiki-meta/conventions.md'], 'the same route getFileContent asks');
    assert.equal(s.seen.keys, 1, 'authenticated as getFileContent is');
    // Positive control: getFileContent reads the same answer as the same text.
    assert.equal(await getFileContent(vaultAt(s.port), 'wiki-meta/conventions.md'), r.content);
  } finally {
    await close(s);
  }
});

test('strict read: a 206 is returned as a 206, with its Content-Range', async () => {
  const s = await serve((req, res) => { res.writeHead(206, { 'content-type': 'text/markdown', 'content-range': 'bytes 0-9/100' }); res.end('## Languag'); });
  try {
    const r = await getFileContentStrict(vaultAt(s.port), 'CLAUDE.md');
    assert.deepEqual([r.status, r.contentRange, r.redirected], [206, 'bytes 0-9/100', false]);
  } finally {
    await close(s);
  }
});

test('strict read: a 302 is NOT followed — returned without content, redirected — while getFileContent still follows it', async () => {
  const s = await serve((req, res) => {
    if (req.url === '/vault/CLAUDE.md') { res.writeHead(302, { location: '/vault/other.md' }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/markdown' }); res.end('another document');
  });
  try {
    const r = await getFileContentStrict(vaultAt(s.port), 'CLAUDE.md');
    assert.deepEqual(r, { content: null, status: 302, redirected: true, contentRange: null, finalUrlMatches: true });
    assert.deepEqual(s.seen.requests, ['/vault/CLAUDE.md'], 'the target was never asked');
    // getFileContent is unchanged: it follows the same-origin redirect.
    assert.equal(await getFileContent(vaultAt(s.port), 'CLAUDE.md'), 'another document');
    assert.deepEqual(s.seen.requests, ['/vault/CLAUDE.md', '/vault/CLAUDE.md', '/vault/other.md']);
  } finally {
    await close(s);
  }
});

test('strict read: a 404 and a 500 throw the client\'s usual typed error; a dead port is unreachable', async () => {
  const s = await serve((req, res) => {
    res.writeHead(req.url.endsWith('missing.md') ? 404 : 500, { 'content-type': 'text/plain' }); res.end('nope');
  });
  try {
    await assert.rejects(getFileContentStrict(vaultAt(s.port), 'missing.md'), (err) => err instanceof RestApiError && err.status === 404 && err.kind === 'not_found' && err.code === undefined);
    await assert.rejects(getFileContentStrict(vaultAt(s.port), 'boom.md'), (err) => err instanceof RestApiError && err.status === 500);
  } finally {
    await close(s);
  }
  await assert.rejects(getFileContentStrict(vaultAt(s.port), 'CLAUDE.md'), (err) => err instanceof RestApiError && err.kind === 'unreachable');
});

// --- the 0B review's finding 4: a 200 that is not the file as stored ----------

const RULES = '# Rules\n\n## Languages\n\n**Languages of this vault: fr**\n';
const refusedFor = (reason) => (err) => err instanceof RestApiError && err.kind === 'not-authoritative'
  && err.reason === reason && err.status === undefined && !err.message.includes('Rules');

test('strict read refuses, one case per refusal: an unknown Content-Encoding, invalid UTF-8, an HTML page — and a gzip body stays a read', async () => {
  const zlib = await import('node:zlib');
  const s = await serve((req, res) => {
    if (req.url.endsWith('gzip.md')) {
      res.writeHead(200, { 'content-type': 'text/markdown', 'content-encoding': 'gzip' });
      res.end(zlib.gzipSync(Buffer.from(RULES, 'utf8')));
    } else if (req.url.endsWith('coded.md')) {
      // Plain text under a coding the transport does not decode: passed through as is.
      res.writeHead(200, { 'content-type': 'text/markdown', 'content-encoding': 'x-custom' });
      res.end(RULES);
    } else if (req.url.endsWith('latin1.md')) {
      res.writeHead(200, { 'content-type': 'text/markdown' });
      res.end(Buffer.concat([Buffer.from([0xff, 0xfe, 0x41]), Buffer.from(RULES, 'utf8')]));
    } else if (req.url.endsWith('login.md')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-location': '/login' });
      res.end(RULES);
    } else {
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' });
      res.end(RULES);
    }
  });
  try {
    const v = vaultAt(s.port);
    // Positive controls: plain and gzip are reads, with their provenance.
    const plain = await getFileContentStrict(v, 'plain.md');
    assert.deepEqual([plain.content, plain.status, plain.finalUrlMatches], [RULES, 200, true]);
    const gz = await getFileContentStrict(v, 'gzip.md');
    assert.equal(gz.content, RULES, 'a coding the transport decodes is read');
    await assert.rejects(getFileContentStrict(v, 'coded.md'), refusedFor('content-encoding'));
    await assert.rejects(getFileContentStrict(v, 'latin1.md'), refusedFor('not-utf8'));
    await assert.rejects(getFileContentStrict(v, 'login.md'), refusedFor('content-type'));
    // getFileContent itself is unchanged: it still reads them.
    assert.ok((await getFileContent(v, 'latin1.md')).includes('# Rules'));
  } finally {
    await close(s);
  }
});

test('strict read refuses an empty or missing final URL — said by the transport, or it is not a match', async () => {
  // undici always reports a final URL, so the judge is driven directly.
  const asked = 'http://127.0.0.1:1/vault/CLAUDE.md';
  const answer = (url, headers = { 'content-type': 'text/markdown' }) => ({ url, headers: new Headers(headers) });
  for (const url of ['', undefined, null, 'http://127.0.0.1:1/vault/other.md']) {
    assert.equal(strictHeadersRefusal(answer(url), asked), 'final-url', String(url));
  }
  assert.equal(strictHeadersRefusal(answer(asked), asked), null, 'positive control: the URL asked');
  assert.equal(strictHeadersRefusal(answer(asked, { 'content-encoding': 'gzip, br' }), asked), null);
  assert.equal(strictHeadersRefusal(answer(asked, { 'content-encoding': 'gzip, compress' }), asked), 'content-encoding');
  assert.equal(strictHeadersRefusal(answer(asked, { 'content-type': 'application/xhtml+xml' }), asked), 'content-type');
  assert.equal(strictHeadersRefusal(answer(asked, { 'content-type': ' TEXT/HTML ;charset=x' }), asked), 'content-type');
  assert.deepEqual([...STRICT_READ_REFUSALS].sort(), [
    'content-encoding', 'content-range', 'content-type', 'final-url', 'not-json', 'not-utf8', 'redirect', 'status',
  ]);
});

// --- the release review's finding 2: a listing has the provenance of a read ---

test('strict listing: a whole JSON 200 of the route asked is the listing; 206, ranged 200, redirect, HTML, bad JSON are refused', async () => {
  const body = JSON.stringify({ files: [] });
  const s = await serve((req, res) => {
    const u = req.url;
    if (u === '/vault/') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ files: ['CLAUDE.md'] })); return; }
    if (u.startsWith('/vault/partial/')) { res.writeHead(206, { 'content-type': 'application/json', 'content-range': 'bytes 0-11/200' }); res.end(body); return; }
    if (u.startsWith('/vault/ranged/')) { res.writeHead(200, { 'content-type': 'application/json', 'content-range': 'bytes 0-11/200' }); res.end(body); return; }
    if (u.startsWith('/vault/moved/')) { res.writeHead(302, { location: '/vault/' }); res.end(); return; }
    if (u.startsWith('/vault/html/')) { res.writeHead(200, { 'content-type': 'text/html' }); res.end(body); return; }
    if (u.startsWith('/vault/text/')) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(body); return; }
    if (u.startsWith('/vault/broken/')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"files": ['); return; }
    if (u.startsWith('/vault/coded/')) { res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'x-custom' }); res.end(body); return; }
    if (u.startsWith('/vault/latin1/')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])); return; }
    res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"errorCode":40400}');
  });
  try {
    const v = vaultAt(s.port);
    // Positive control.
    assert.deepEqual(await listFilesInStrict(v, ''), { files: ['CLAUDE.md'] });
    for (const [dir, reason] of [
      ['partial', 'status'], ['ranged', 'content-range'], ['moved', 'redirect'], ['html', 'content-type'],
      ['text', 'content-type'], ['broken', 'not-json'], ['coded', 'content-encoding'], ['latin1', 'not-utf8'],
    ]) {
      await assert.rejects(listFilesInStrict(v, dir), (err) => err instanceof RestApiError && err.kind === 'not-authoritative'
        && err.reason === reason && err.status === undefined, `${dir} → ${reason}`);
    }
    assert.equal(s.seen.requests.filter((r) => r === '/vault/').length, 1, 'the redirect was not followed');
    // A 404 is the client's usual not_found — so the observer can walk up.
    await assert.rejects(listFilesInStrict(v, 'gone'), (err) => err instanceof RestApiError && err.status === 404 && err.kind === 'not_found');
    // The non-strict listing is unchanged: it still accepts the ranged 200.
    assert.deepEqual(await listFilesIn(v, 'ranged'), { files: [] });
  } finally {
    await close(s);
  }
});

test('getFileContent takes a caller deadline too: nothing is sent once it has passed, and a slow redirect is not followed after it', async () => {
  const s = await serve((req, res) => {
    if (req.url === '/vault/wiki/a.md') {
      setTimeout(() => { res.writeHead(302, { location: '/vault/wiki/b.md' }); res.end(); }, 250);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/markdown' }); res.end('# B\n');
  });
  try {
    const v = vaultAt(s.port);
    assert.equal(await getFileContent(v, 'wiki/a.md'), '# B\n', 'positive control: followed without a deadline');
    s.seen.requests.length = 0;
    await assert.rejects(getFileContent(v, 'wiki/a.md', { deadlineAt: Date.now() + 100 }), (err) => err.kind === 'timeout');
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(s.seen.requests, ['/vault/wiki/a.md'], 'no hop after the deadline');
    s.seen.requests.length = 0;
    await assert.rejects(getFileContent(v, 'wiki/a.md', { deadlineAt: Date.now() - 1 }), (err) => err.kind === 'timeout');
    assert.deepEqual(s.seen.requests, []);
  } finally {
    await close(s);
  }
});

// --- the third review's decision 5: a caller's deadline, across redirect hops --

test('a caller deadline: nothing is sent once it has passed, and a slow redirect is not followed after it', async () => {
  const at = [];
  const s = await serve((req, res) => {
    at.push(Date.now());
    if (req.url.startsWith('/vault/wiki-meta/') && !req.url.includes('hop')) {
      // A same-origin redirect, answered after the caller's deadline.
      setTimeout(() => { res.writeHead(302, { location: '/vault/wiki-meta/?hop=1' }); res.end(); }, 250);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ files: ['conventions.md'] }));
  });
  try {
    const v = vaultAt(s.port);
    // Positive control: without a deadline the redirect is followed.
    assert.deepEqual((await listFilesIn(v, 'wiki-meta')).files, ['conventions.md']);
    assert.equal(s.seen.requests.length, 2, 'fixture: the listing redirects once');
    s.seen.requests.length = 0;
    at.length = 0;
    const deadlineAt = Date.now() + 100;
    await assert.rejects(listFilesIn(v, 'wiki-meta', { deadlineAt }), (err) => err instanceof RestApiError && err.kind === 'timeout');
    await new Promise((r) => setTimeout(r, 300)); // past the late 302
    assert.equal(s.seen.requests.length, 1, `no hop after the deadline: ${JSON.stringify(s.seen.requests)}`);
    assert.ok(at.every((t) => t < deadlineAt), 'no request reached the server after the deadline');
    // Already passed: nothing at all is sent, by either read.
    s.seen.requests.length = 0;
    const past = { deadlineAt: Date.now() - 1 };
    await assert.rejects(listFilesIn(v, 'wiki-meta', past), (err) => err.kind === 'timeout');
    await assert.rejects(getFileContentStrict(v, 'CLAUDE.md', past), (err) => err.kind === 'timeout');
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(getFileContentStrict(v, 'CLAUDE.md', { signal: aborted.signal }), (err) => err.kind === 'timeout');
    assert.deepEqual(s.seen.requests, [], 'nothing sent once the deadline has passed');
  } finally {
    await close(s);
  }
});

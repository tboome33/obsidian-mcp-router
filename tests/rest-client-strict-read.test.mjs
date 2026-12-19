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

import { getFileContent, getFileContentStrict, RestApiError } from '../src/rest-client.mjs';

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

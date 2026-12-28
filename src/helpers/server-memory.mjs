/**
 * server-memory.mjs — the memory of the dedicated server, asked of the agent
 * that runs on it (`view-agent/view-agent-direct.py`, `GET /memory`).
 *
 * It is the memory of the WHOLE server, not of a vault: a container can reach
 * its own limit while the server has room. Nobody else can stand in for the
 * agent: without its answer the figure is "not measured", never this computer's.
 */

import { oneRequest, readBodyBounded } from '../rest-client.mjs';
import { resolveViewAgentToken } from './view-link.mjs';

/** The answer's format. A reader refuses one it does not know. */
export const MEMORY_FORMAT = 1;

/** For the whole question, body included. */
export const MEMORY_TIMEOUT_MS = 3000;

const MAX_BODY = 4096;

/** Below this part left, the panel warns. */
export const LOW_MEMORY = 0.1;

export const MEMORY_MEANING = 'Memory of the dedicated server as a whole, not of one vault: a vault\'s container may have a '
  + 'lower limit of its own. status "measured": totalBytes, usedBytes and availableBytes (what the system could still '
  + 'give, reclaimable memory included; used = total - available), low true when less than 10 % is available, '
  + 'receivedAt when the answer arrived. "not-measured": the server gave no valid figure (older agent, not turned on '
  + 'there, unreachable); say so, never give an estimate nor this computer\'s memory. "not-configured": this router '
  + 'has no server set. ';

/** The server's address as set for this process, without its final slash; null when unset or not http(s). */
export function serverAddress(env = process.env) {
  return normalAddress(env.OBSIDIAN_ROUTER_VIEW_AGENT_URL);
}

export function normalAddress(value) {
  try {
    const url = new URL(String(value ?? '').trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

const whole = (n) => Number.isSafeInteger(n) && n >= 0;

/** One question. No address, token or error text in the answer. */
export async function readServerMemory({ env = process.env, timeoutMs = MEMORY_TIMEOUT_MS } = {}) {
  const deadlineAt = Date.now() + timeoutMs;
  if (!(env.OBSIDIAN_ROUTER_VIEW_AGENT_URL ?? '').trim()) return { status: 'not-configured' };
  const address = serverAddress(env);
  const { token } = resolveViewAgentToken(env);
  // The agent refuses the question without a token: it is not sent.
  // Reading its file is not cut short, but counts in the delay.
  const left = deadlineAt - Date.now();
  if (!address || !token || left <= 0) return { status: 'not-measured' };
  try {
    // A redirect would carry the token elsewhere.
    const res = await fetch(`${address}/memory`, {
      headers: { 'X-View-Token': token, 'Cache-Control': 'no-store' },
      dispatcher: oneRequest(),
      redirect: 'manual',
      signal: AbortSignal.timeout(left),
    });
    // `Age`: a copy kept by something on the way, not this moment's figure.
    // `Content-Range`: a part of an answer.
    if (res.status !== 200 || res.headers.has('age') || res.headers.has('content-range')) {
      await res.body?.cancel().catch(() => {});
      return { status: 'not-measured' };
    }
    const { totalBytes, availableBytes } = JSON.parse(await readBodyBounded(res, { fatal: true, maxBytes: MAX_BODY }));
    if (!whole(totalBytes) || !whole(availableBytes) || totalBytes === 0 || availableBytes > totalBytes) return { status: 'not-measured' };
    return {
      status: 'measured',
      totalBytes,
      usedBytes: totalBytes - availableBytes,
      availableBytes,
      low: availableBytes < totalBytes * LOW_MEMORY,
      receivedAt: new Date().toISOString(),
    };
  } catch {
    return { status: 'not-measured' };
  }
}

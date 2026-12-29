/**
 * Thin HTTPS client for the Obsidian Local REST API.
 *
 * Handles:
 *  - Bearer auth
 *  - Self-signed TLS (per-vault tlsInsecure flag)
 *  - Timeouts
 *  - Path encoding
 */
import { fetch, Agent } from 'undici';
import { encodeVaultPath, normalizeAnchor } from './helpers/click-to-open.mjs';
import {
  PREFIX_PROBE_TIMEOUT_MS,
  rememberOpenPrefixFromRoot,
  resolveOpenPrefix,
} from './helpers/open-prefix.mjs';
import { contentSha256 } from './helpers/content-hash.mjs';
import { applyHeadingPatch, HeadingPatchError } from './helpers/heading-patch.mjs';
import { safeForMessage } from './helpers/sanitize.mjs';
import { IDENTITY_RELATIVE_PATH, validateVaultIdentity } from './helpers/vault-identity.mjs';
import { LISTING_MAX_ENTRIES } from './helpers/listing-entry.mjs';
import { isPlacedInVault } from './helpers/vault-path-guard.mjs';

const insecureAgent = new Agent({ connect: { rejectUnauthorized: false } });
const secureAgent = new Agent();

/**
 * The vault-relative path `pingVault` asks for when it needs to tell a refused
 * key from a misleading public route. Deliberately one that is overwhelmingly
 * unlikely to exist: the question is "was the key accepted", never "what is in
 * this vault". A vault that DOES hold this file answers 200, which establishes
 * nothing about identity and leaves the verdict `unverified` — the fail-safe
 * direction, since the only thing a 200 can do here is stop the probe from
 * condemning a vault. (Pen-tested: a listener answering 200 on this path is
 * `online`, `unverified`.)
 */
const IDENTITY_PROBE_PATH = 'router-identity-probe.does-not-exist';

/** Cap on the confirming round trip — see `pingVault`. */
const IDENTITY_CONFIRM_TIMEOUT_MS = 3000;

/**
 * The confirming request's budget: the vault's own, capped, and never a value
 * `request()` would have to interpret. A configured `timeoutMs` of 0, a negative
 * number or NaN would sail through a bare `Math.min` and mean whatever the
 * transport happens to do with it; here anything that is not a positive finite
 * number falls back to the cap, so the bound is a bound.
 */
function identityConfirmTimeout(vault) {
  const own = vault?.timeoutMs;
  return Number.isFinite(own) && own > 0
    ? Math.min(own, IDENTITY_CONFIRM_TIMEOUT_MS)
    : IDENTITY_CONFIRM_TIMEOUT_MS;
}

function agentFor(vault) {
  return vault.tlsInsecure ? insecureAgent : secureAgent;
}

/**
 * The same agent, for ONE request. `fetch` sends a request again by itself when
 * the server answers 421 (Fetch standard), `redirect: 'manual'` or not; the
 * strict reads promise one request, so the second one fails instead.
 */
function onceThrough(agent) {
  let sent = false;
  return {
    dispatch(options, handler) {
      if (sent) throw new Error('one request only');
      sent = true;
      return agent.dispatch(options, handler);
    },
  };
}

/** The same for one request to another service than a vault, certificate checked. */
export const oneRequest = () => onceThrough(secureAgent);

/**
 * Categorized error for REST API calls. Tools can branch on `kind` instead
 * of string-matching error messages.
 *
 * Kinds:
 *  - 'unreachable'   — network failure (ECONNREFUSED, ENOTFOUND)
 *  - 'timeout'       — AbortError after vault.timeoutMs
 *  - 'unauthorized'  — HTTP 401 (bad API key, expired)
 *  - 'forbidden'     — HTTP 403 (incl. Cloudflare Access without service token)
 *  - 'cf_access'     — redirect to *.cloudflareaccess.com (CF Access policy)
 *  - 'not_found'     — HTTP 404
 *  - 'conflict'      — HTTP 409 (Apply-If-Content-Preexists)
 *  - 'server_error'  — HTTP 5xx
 *  - 'unknown'       — anything else
 */
export class RestApiError extends Error {
  constructor(message, { kind, vaultName, status, urlPath, hint, errorCode } = {}) {
    // Sanitise HERE, in the constructor, and not at the twelve construction
    // sites. Every one of those composes a message from something that came off
    // the wire, and the worst is `categorizeHttpStatus`, which splices in 200
    // bytes of the HTTP RESPONSE BODY verbatim. Proven end-to-end against a
    // local server answering 500 with a hostile body: the forged
    // `</output></result><result>` wrapper and live ANSI/OSC bytes arrived in
    // the model's context through `Error: ${err.message}`, and ALSO on the
    // SUCCESS path — `move_file` surfaces this message inside its `warning`
    // field when the source delete fails.
    //
    // Redirect handling interpolates hostnames taken from a `Location` header,
    // i.e. also server-chosen. Doing this per-site would have covered the two a
    // reviewer named and left ten; the constructor is the one place every
    // present and future RestApiError must pass through.
    //
    // The cap is generous (2000) because these messages carry an actionable
    // `hint` after the untrusted part, and truncating the hint would trade a
    // security fix for a usability regression.
    super(safeForMessage(message, 2000));
    this.name = 'RestApiError';
    this.kind = kind || 'unknown';
    this.vaultName = vaultName;
    this.status = status;
    this.urlPath = urlPath;
    // Local REST API's own code, where a caller must tell its answer from a proxy's.
    if (Number.isInteger(errorCode)) this.errorCode = errorCode;
    this.hint = hint;
  }
}

function categorizeFetchError(err, vault, urlPath, budgetMs) {
  // undici wraps node errors in a `cause` chain.
  const cause = err?.cause;
  const code = err?.code || cause?.code;

  if (err.name === 'AbortError') {
    // The budget that actually applied, which is not always `vault.timeoutMs`:
    // a caller may override it per request. Naming the vault's default here
    // would misreport the deadline that was really missed.
    const ms = Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : vault.timeoutMs;
    return new RestApiError(
      `[${vault.name}] timed out after ${ms}ms calling ${urlPath}`,
      {
        kind: 'timeout',
        vaultName: vault.name,
        urlPath,
        hint:
          'Increase timeoutMs for this vault, or check whether the vault is reachable on the network.',
      },
    );
  }

  if (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ECONNRESET' ||
    code === 'EHOSTUNREACH' ||
    code === 'UND_ERR_SOCKET' ||
    /fetch failed/i.test(err.message)
  ) {
    const isLocal = vault.baseUrl.includes('127.0.0.1') || vault.baseUrl.includes('localhost');
    return new RestApiError(
      `[${vault.name}] unreachable at ${vault.baseUrl}${urlPath} (${code || 'fetch failed'})`,
      {
        kind: 'unreachable',
        vaultName: vault.name,
        urlPath,
        hint: isLocal
          ? 'Open Obsidian on this vault and confirm Local REST API plugin is enabled.'
          : 'Check the host is online (try `curl -k <baseUrl>/`) and that the tunnel/VPN is up.',
      },
    );
  }

  return new RestApiError(`[${vault.name}] ${err.message}`, {
    kind: 'unknown',
    vaultName: vault.name,
    urlPath,
  });
}

function makeCfAccessError(vault, urlPath, status = 302) {
  return new RestApiError(
    `[${vault.name}] blocked by Cloudflare Access at ${urlPath}`,
    {
      kind: 'cf_access',
      vaultName: vault.name,
      status,
      urlPath,
      hint:
        'Add a Service Token policy at Cloudflare Zero Trust and set its Client ID + Secret in this vault\'s extraHeaders.',
    },
  );
}

function categorizeHttpStatus(status, statusText, body, vault, urlPath) {
  // Cloudflare Access surface — fires on any status with cloudflareaccess.com
  // in either the body (HTML login page) or the redirect Location header.
  // Was previously gated on status === 302 which missed the case where fetch
  // followed the redirect and surfaced as 200 OK at the IDP page.
  if (/cloudflareaccess\.com/i.test(body || '')) {
    return makeCfAccessError(vault, urlPath, status);
  }

  const truncated = body ? `: ${String(body).slice(0, 200)}` : '';
  const base = `[${vault.name}] HTTP ${status} ${statusText} on ${urlPath}${truncated}`;

  if (status === 401) {
    return new RestApiError(base, {
      kind: 'unauthorized',
      vaultName: vault.name,
      status,
      urlPath,
      hint:
        'API key is wrong or expired. Open the vault in Obsidian, copy the key from Settings → Local REST API → API Key, and update the router config.',
    });
  }
  if (status === 403) {
    return new RestApiError(base, {
      kind: 'forbidden',
      vaultName: vault.name,
      status,
      urlPath,
      hint:
        'The server accepted the API key but refused the operation. If you go through Cloudflare Access, check the service token headers.',
    });
  }
  if (status === 404) {
    // The bridge plugin (obsidian-mcp-router-bridge) registers two
    // additional routes onto Local REST API: /search/smart and
    // /templates/execute. If the bridge isn't enabled in the target vault,
    // those URLs 404 — but the user wouldn't know why. Surface a hint so
    // the failure points at the missing plugin instead of a generic
    // "not_found".
    const bridgeRoutes = ['/search/smart', '/templates/execute'];
    const isBridgeRoute = bridgeRoutes.some(
      (r) => urlPath === r || urlPath.startsWith(`${r}?`),
    );
    // `/open/<path>` (used by open_in_obsidian) is ALSO a bridge route, but a
    // 404 there is AMBIGUOUS: the file may simply not exist in the vault, OR
    // the bridge plugin may not be installed/enabled (so the route is absent).
    // The hint names both causes so the caller can disambiguate.
    // Bridge 0.10.0+ serves it under /mcp-router-bridge/open/ (Local REST API
    // 5.4.0 reserves /open/ — see helpers/open-prefix.mjs).
    const isOpenRoute = urlPath.startsWith('/open/') || urlPath.startsWith('/mcp-router-bridge/open/');
    let hint;
    if (isOpenRoute) {
      hint = `Route ${urlPath} returned 404 — AMBIGUOUS: either the file doesn't exist in this vault, OR the "obsidian-mcp-router-bridge" plugin (>= 0.2.0, which registers the click-to-open route; >= 0.10.0 on Local REST API 5.4.0) isn't installed/enabled. Check the path first, then the plugin (https://github.com/tboome33/obsidian-mcp-router-bridge).`;
    } else if (isBridgeRoute) {
      hint = `Route ${urlPath} not found. The "obsidian-mcp-router-bridge" plugin is probably not installed or not enabled in this vault. Install it from https://github.com/tboome33/obsidian-mcp-router-bridge and toggle it on in Community plugins.`;
    }
    let errorCode;
    try { errorCode = JSON.parse(body)?.errorCode; } catch { /* not Local REST API's own answer */ }
    return new RestApiError(base, {
      kind: 'not_found',
      vaultName: vault.name,
      status,
      urlPath,
      hint,
      errorCode,
    });
  }
  if (status === 409) {
    return new RestApiError(base, {
      kind: 'conflict',
      vaultName: vault.name,
      status,
      urlPath,
      hint: 'Resource state conflicts with the request (e.g. file already exists with different content).',
    });
  }
  if (status >= 500) {
    return new RestApiError(base, {
      kind: 'server_error',
      vaultName: vault.name,
      status,
      urlPath,
      hint: 'Obsidian or a plugin in the target vault threw an error. Check Obsidian dev console (Ctrl+Shift+I).',
    });
  }
  return new RestApiError(base, {
    kind: 'unknown',
    vaultName: vault.name,
    status,
    urlPath,
  });
}

function authHeaders(vault) {
  const headers = {
    Authorization: `Bearer ${vault.apiKey}`,
    Accept: 'application/json',
  };
  // Merge any vault-specific extra headers (e.g. Cloudflare Access service
  // token pair, custom reverse-proxy auth tokens). Per-call headers override
  // these in the request() helper.
  if (vault.extraHeaders) {
    Object.assign(headers, vault.extraHeaders);
  }
  return headers;
}

function encodePath(p) {
  // Encode each segment separately to keep slashes intact.
  return p
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

/**
 * Manual redirect follower that preserves auth headers across SAME-HOST
 * redirects. We can't use `fetch`'s built-in `redirect: 'follow'` because
 * undici (and the WHATWG fetch spec) strips `Authorization` and other auth
 * headers on cross-origin redirects — even harmless ones like `http://x` →
 * `https://x` (different origin per the spec). For Local REST API calls,
 * losing the bearer key turns a normal proxy normalization into a 401.
 *
 * Strategy:
 *  - Follow up to 3 redirects on the SAME host (auth preserved verbatim).
 *  - Treat any redirect whose Location lands on *.cloudflareaccess.com as
 *    a cf_access error immediately (don't follow — the IDP page would 200
 *    with no body we care about).
 *  - Refuse cross-host redirects to protect the API key from leaking.
 *  - Method and body are preserved across redirects (we want consistent
 *    semantics for an API client; spec-mandated 301/302→GET conversion is
 *    inappropriate when the redirect is just URL normalization).
 */
async function fetchWithSafeRedirect(vault, urlPath, fetchOpts, { beforeFetch } = {}) {
  let currentUrl = `${vault.baseUrl}${urlPath}`;
  let res;
  // The status of the LAST redirect we followed. A hop that then fails at the
  // transport level (times out, resets) must not erase the fact that the
  // endpoint ANSWERED — it did, with a 3xx — or `pingVault` would read the
  // failure as "nothing listening" and send the binding off to open a window
  // on an answering port. (Round-8 review, finding 1.)
  let lastAnsweredStatus = null;
  // A redirect response we will not use is DISCARDED, not abandoned: its body
  // is never read, and a listener that follows its `302` with an endless body
  // would otherwise keep the connection — and the buffer — alive after this
  // call had returned. (Round-8 review, finding 3.)
  const discard = (r) => r?.body?.cancel().catch(() => {});
  for (let depth = 0; depth <= 3; depth++) {
    // Checked before EVERY fetch, a redirect hop included: a caller's
    // deadline governs requests, not logical operations (third review of the
    // conventions brief: a delayed same-origin redirect sent one more request
    // after the deadline had passed).
    beforeFetch?.();
    try {
      res = await fetch(currentUrl, { ...fetchOpts, redirect: 'manual' });
    } catch (err) {
      if (lastAnsweredStatus !== null && err && typeof err === 'object') err.answeredStatus = lastAnsweredStatus;
      throw err;
    }

    if (res.status < 300 || res.status >= 400) return { res, currentUrl };

    const location = res.headers.get('location');
    if (!location) return { res, currentUrl }; // 3xx without Location — surface as is

    const target = new URL(location, currentUrl);

    // Cloudflare Access on the redirect target.
    if (/cloudflareaccess\.com$/i.test(target.hostname)) {
      await discard(res);
      throw makeCfAccessError(vault, urlPath, res.status);
    }

    // Block cross-ORIGIN redirects — auth headers would be needed at an
    // endpoint we did not authenticate against, which is unsafe regardless
    // of TLS. The origin is host AND port: on loopback every vault is a port,
    // so "same host" alone let a listener on port A redirect the router — key
    // and all — to port B, and have B's answer attributed to A's registry
    // entry (pen-test scenario A5, 2026-09-08). The one cross-port redirect
    // allowed is the classical reverse-proxy UPGRADE, http on the default port
    // to https on the default port, on the same hostname — and ONLY that
    // mapping: an upgrade to an arbitrary https port would let a loopback
    // listener on port A send the key to a self-signed listener on port B
    // whenever `tlsInsecure` is set, which is every local vault (round-8
    // review, finding 2). Speaking TLS does not make B the vault.
    const here = new URL(currentUrl);
    const portOf = (u) => u.port || (u.protocol === 'https:' ? '443' : '80');

    // Block HTTPS → HTTP downgrades first, for their own message: the redirect
    // would re-send the bearer API key and any extraHeaders (incl. Cloudflare
    // Access service tokens) in cleartext. (The origin rule below would refuse
    // them too, but "downgrade" is the word the operator needs.)
    if (here.protocol === 'https:' && target.protocol === 'http:') {
      await discard(res);
      throw new RestApiError(
        `[${vault.name}] refused HTTPS→HTTP downgrade redirect to ${target.toString()}`,
        {
          kind: 'unknown',
          vaultName: vault.name,
          urlPath,
          status: res.status,
          hint:
            'A redirect tried to downgrade the channel to cleartext HTTP, which would send your API key and other auth headers in the clear. Configure your reverse proxy to keep redirects on HTTPS.',
        },
      );
    }

    // SAME ORIGIN — scheme, host AND port (`URL.origin` normalises hostname
    // case and default ports). Comparing host and port but not scheme let
    // `http://host:8443 → https://host:8443` through as "same port" (round-9
    // review): equal ports are not equal origins when the scheme changes.
    const upgrade =
      here.protocol === 'http:' && target.protocol === 'https:' &&
      target.hostname === here.hostname && portOf(here) === '80' && portOf(target) === '443';
    if (target.origin !== here.origin && !upgrade) {
      await discard(res);
      throw new RestApiError(
        `[${vault.name}] refused cross-origin redirect from ${here.origin} to ${target.origin}`,
        {
          kind: 'unknown',
          vaultName: vault.name,
          urlPath,
          status: res.status,
          hint:
            'Redirects to another scheme, host or port are blocked to keep the API key from being sent to an endpoint you did not authenticate against (the one exception is an http→https upgrade between the default ports on the same host). Configure your reverse proxy to keep redirects on the same origin.',
        },
      );
    }

    if (depth === 3) {
      await discard(res);
      throw new RestApiError(
        `[${vault.name}] too many redirects (>3) starting at ${urlPath}`,
        { kind: 'unknown', vaultName: vault.name, urlPath, status: res.status },
      );
    }

    await discard(res);
    lastAnsweredStatus = res.status;
    currentUrl = target.toString();
    // Same origin → fall through, headers (incl. Authorization) preserved verbatim.
  }
  return { res, currentUrl };
}

/**
 * A caller's own limit on a request, OFF BY DEFAULT: an absolute `deadlineAt`
 * (epoch milliseconds) and/or an `AbortSignal`. Neither given, nothing here
 * changes the request. Given:
 *   - `check()` throws a `timeout` RestApiError when the deadline has passed or
 *     the signal is aborted — called before every fetch, redirect hops included;
 *   - `budget` is the vault's budget cut down to the time left, so a request in
 *     flight is aborted at the deadline, not `timeoutMs` after it started;
 *   - `link(controller)` aborts the request's controller with the signal, and
 *     returns the function that unlinks it.
 */
function callerLimit(vault, urlPath, budget, { deadlineAt, signal } = {}) {
  const hasDeadline = Number.isFinite(deadlineAt);
  const hasSignal = signal != null && typeof signal.aborted === 'boolean';
  const check = () => {
    if ((hasDeadline && Date.now() >= deadlineAt) || (hasSignal && signal.aborted)) {
      throw new RestApiError(`[${vault.name}] the caller's deadline passed before a request to ${urlPath}`, {
        kind: 'timeout',
        vaultName: vault.name,
        urlPath,
      });
    }
  };
  const left = hasDeadline ? Math.max(1, deadlineAt - Date.now()) : Infinity;
  const link = (controller) => {
    if (!hasSignal) return () => {};
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    return () => signal.removeEventListener('abort', onAbort);
  };
  return { check, budget: Math.min(budget, left), link, active: hasDeadline || hasSignal };
}

async function request(vault, method, urlPath, { headers = {}, body, json = true, timeoutMs, deadlineAt, signal, reportDirectRefusal } = {}) {
  const controller = new AbortController();
  // Per-request override, for the rare endpoint whose payload is not on the
  // scale the vault's default was chosen for. `/smart-env/sources` returns the
  // whole vector store — 22 MB on this fleet's largest vault, 3.9 s on loopback
  // — against a default of 10 s that was sized for single-note reads.
  const ownBudget = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : vault.timeoutMs;
  const limit = callerLimit(vault, urlPath, ownBudget, { deadlineAt, signal });
  limit.check();
  // `vault.beforeWrite(urlPath)` throws to hold back a write: asked here, right
  // before each request leaves, so that no fallback of a helper goes round it.
  const beforeFetch = method === 'GET' || !vault.beforeWrite ? limit.check : () => { limit.check(); vault.beforeWrite(urlPath); };
  const budget = limit.budget;
  const timeout = setTimeout(() => controller.abort(), budget);
  const unlink = limit.link(controller);

  // THE BUDGET RUNS UNTIL THE BODY HAS BEEN READ, not until the headers have.
  // The first version cleared the timer in a `finally` around the fetch — i.e.
  // the moment the HEADERS arrived — and read the body afterwards with no clock
  // at all. Pen-tested (2026-09-08): a listener that answers `200 OK` at once
  // and then never sends the body held `pingVault` for 15 s and counting on a
  // 2 s budget (undici's own body timeout is 300 s), and `list_vaults` pings the
  // whole fleet under one `Promise.all`, so ONE such port hung the whole
  // listing. Same for a 401 whose body stalls, and for the probe's 404.
  let res;
  let finalUrl;
  try {
    try {
      const result = await fetchWithSafeRedirect(vault, urlPath, {
        method,
        dispatcher: agentFor(vault),
        headers: { ...authHeaders(vault), ...headers },
        body,
        signal: controller.signal,
      }, { beforeFetch });
      res = result.res;
      finalUrl = result.currentUrl;
    } catch (err) {
      if (err instanceof RestApiError) throw err;
      const categorized = categorizeFetchError(err, vault, urlPath, budget);
      // A hop that failed AFTER a redirect had answered keeps that status:
      // the endpoint is not absent, it sent us somewhere that then failed.
      if (Number.isInteger(err?.answeredStatus)) categorized.status = err.answeredStatus;
      else if (reportDirectRefusal && categorized.kind === 'unreachable' && (err?.code || err?.cause?.code) === 'ECONNREFUSED') {
        categorized.directRefusal = true;
      }
      throw categorized;
    }

    if (!res.ok) {
      // A stalled or oversized error body must not hide the status that was
      // already known: read what arrives within the budget, classify on the
      // status regardless.
      const text = await readBodyBounded(res).catch(() => '');
      throw categorizeHttpStatus(res.status, res.statusText, text, vault, urlPath);
    }

    // Defense in depth: if a same-host redirect chain somehow ends up on a
    // cloudflareaccess.com URL with status 200 (page-served via custom domain
    // mapping, etc.), surface it as cf_access too.
    if (/cloudflareaccess\.com/i.test(finalUrl || '')) {
      throw makeCfAccessError(vault, urlPath, res.status);
    }

    const contentType = res.headers.get('content-type') || '';
    let text;
    try {
      text = await readBodyBounded(res);
    } catch (err) {
      throw categorizeBodyError(err, vault, urlPath, budget, res.status);
    }
    // Accept both "application/json" and any vendor-specific "+json" subtype
    // (e.g. application/vnd.olrapi.note+json from Local REST API content
    // negotiation).
    if (json && /\bapplication\/(?:[a-z0-9.+-]+\+)?json\b/i.test(contentType)) {
      try {
        return JSON.parse(text);
      } catch (err) {
        throw categorizeBodyError(err, vault, urlPath, budget, res.status);
      }
    }
    return text;
  } finally {
    clearTimeout(timeout);
    unlink();
  }
}

/**
 * Ceiling on a response body, decoded. The largest legitimate answer measured
 * on this fleet is the whole vector store of its biggest vault (22 MB,
 * `/smart-env/sources`); the ceiling sits an order of magnitude above it so
 * that a listener cannot make the router allocate without bound — a chunked
 * body carries no Content-Length to check up front, so the count is kept while
 * reading.
 */
const MAX_RESPONSE_BYTES = 256 * 1024 * 1024;

/**
 * Read a response body under the request's abort signal AND under a byte
 * ceiling. `res.text()` would do the first; nothing did the second.
 */
export async function readBodyBounded(res, { fatal = false, maxBytes = MAX_RESPONSE_BYTES } = {}) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      const err = new Error(`response body exceeds ${maxBytes} bytes`);
      err.name = 'ResponseTooLarge';
      throw err;
    }
    chunks.push(value);
  }
  // `TextDecoder`, not `Buffer.toString`: the Fetch `text()`/`json()` this
  // replaces strips a leading UTF-8 BOM, and `Buffer` keeps U+FEFF, which
  // `JSON.parse` then refuses — a BOM-prefixed healthy answer would have gone
  // from accepted to `unverified`. (Round-8 review, finding 5.)
  // `fatal`, for the strict read only: bytes that are not UTF-8 are refused
  // rather than replaced by U+FFFD (third review of 0B, finding 4).
  if (!fatal) return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    const err = new Error('response body is not valid UTF-8');
    err.name = 'NotUtf8';
    throw err;
  }
}

/**
 * Why the strict read refused an answer that was a 200 — a CLOSED list: the
 * observer counts the read as inaccessible, and the reason travels as one of
 * these words, never as anything the server sent.
 */
export const STRICT_READ_REFUSALS = Object.freeze([
  'final-url', 'content-encoding', 'content-type', 'not-utf8',
  // The strict LISTING's own (`listFilesInStrict`):
  'redirect', 'status', 'content-range',
  // Second release review: a body past the strict bound, and a listing that
  // is not exactly `{"files":[<strings>]}` or holds too many names.
  'too-large', 'not-listing', 'too-many-entries',
  // The strict search's own (`noteDatesStrict`):
  'not-note-dates',
]);

/**
 * The strict requests ask for the body UNCODED (`Accept-Encoding: identity`)
 * and refuse any other coding (second release review: a gzip body missing its
 * trailer was decoded to a short, well-formed listing). The Local REST API
 * compresses only when asked: what it serves without a coding is the stored
 * text, nothing for the transport to reassemble.
 */
const STRICT_REQUEST_HEADERS = Object.freeze({ 'accept-encoding': 'identity' });

/** The largest strict LISTING body: directory evidence, not a store (2,000 names of 255 characters fit, unescaped). */
export const STRICT_LISTING_MAX_BYTES = 1024 * 1024;
/** The largest strict READ body: several times a document the classifier still reads (`MAX_DOCUMENT_CHARS`, at 3 UTF-8 bytes per code unit). */
export const STRICT_READ_MAX_BYTES = 4 * 1024 * 1024;

function strictRefusal(vault, urlPath, reason) {
  const err = new RestApiError(`[${vault.name}] the answer to ${urlPath} is not a file the router can take as read (${reason})`, {
    kind: 'not-authoritative',
    vaultName: vault.name,
    urlPath,
  });
  err.reason = reason;
  return err;
}

/**
 * The 200 of a strict read, judged before its body is read: the URL the
 * answer is for, its coding, its media type. Null when it stands. Exported
 * for its tests: undici's transport always reports a final URL, so the empty
 * and missing cases are driven directly.
 */
export function strictHeadersRefusal(res, requested) {
  // The answer of the URL asked, said by the transport — an empty or missing
  // final URL says nothing, so it is not a match.
  if (typeof res.url !== 'string' || res.url === '' || res.url !== requested) return 'final-url';
  // Uncoded, or said to be uncoded — nothing else (`STRICT_REQUEST_HEADERS`).
  const coding = res.headers.get('content-encoding');
  if (coding !== null) {
    const tokens = coding.split(',').map((t) => t.trim().toLowerCase()).filter((t) => t !== '');
    if (!tokens.every((t) => t === 'identity')) return 'content-encoding';
  }
  // A login page, a proxy's error page: HTML is never a vault's markdown file.
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'content-type';
  return null;
}

/**
 * The media type a strict FILE read takes: `text/markdown`, parameters
 * allowed — the type the Local REST API gives a `.md` file (its OpenAPI
 * contract derives the type from the extension; every REST fixture of this
 * repository serves `text/markdown`, some with `; charset=utf-8`). Anything
 * else — JSON (a service's own diagnostic), `application/octet-stream`, no
 * type at all — is not the Markdown of the file asked, and is refused
 * (`content-type`): the observer then counts the read as incomplete instead of
 * classifying the body as a foreign document (independent review of PR 113,
 * finding 1). Exported for its tests.
 */
export function isMarkdownMediaType(header) {
  if (typeof header !== 'string') return false;
  return header.split(';')[0].trim().toLowerCase() === 'text/markdown';
}

/**
 * A body that could not be read AFTER a status had arrived. It carries that
 * status: the difference between "nothing answered" and "something answered
 * and then stalled" is exactly what `pingVault` needs to keep from sending
 * `confirm_workspace_binding` off to open a window on a held port.
 */
function categorizeBodyError(err, vault, urlPath, budget, status) {
  if (err?.name === 'AbortError') {
    return new RestApiError(
      `[${vault.name}] answered HTTP ${status} on ${urlPath} but the body did not arrive within ${budget}ms`,
      {
        kind: 'timeout',
        vaultName: vault.name,
        status,
        urlPath,
        hint:
          'The server sent headers and then stalled. Something IS listening on this port; if it is not the vault, find what holds the port.',
      },
    );
  }
  if (err?.name === 'ResponseTooLarge') {
    return new RestApiError(
      `[${vault.name}] answered HTTP ${status} on ${urlPath} with a body over ${MAX_RESPONSE_BYTES} bytes — refused`,
      { kind: 'unknown', vaultName: vault.name, status, urlPath },
    );
  }
  return new RestApiError(
    `[${vault.name}] answered HTTP ${status} on ${urlPath} but the body could not be read: ${safeForMessage(err?.message ?? String(err), 200)}`,
    { kind: 'unknown', vaultName: vault.name, status, urlPath },
  );
}

// --- Public API ---

/**
 * Is this vault reachable — and is the thing that answered actually THIS vault?
 *
 * IDENTITY, NOT MERELY LIVENESS. `GET /` on Local REST API is a PUBLIC endpoint:
 * it answers 200 with `{status:"OK", manifest, versions, authenticated}` to
 * anyone, key or no key. So "it answered" only ever proved that SOME Obsidian
 * REST server holds that port — never that it is the vault we mean. When two
 * vaults are configured for one port the loser fails to bind, and the winner
 * cheerfully answers the loser's ping.
 *
 * Measured on the maintainer's fleet, 2026-09-08: `C:\VAULTS\Robert` was CLOSED in
 * Obsidian, another vault held its port 27126, and `list_vaults` reported
 * `robert: online: true` with a latency. Reading that line, nobody would go
 * looking for a port collision.
 *
 * The signal that separates the two is already in the same response, for free:
 * `authenticated` is true only when the server accepted the key WE sent.
 * Verified against the live fleet before being relied on — right vault + our
 * key → true; squatter + our key → false, HTTP 200.
 *
 * WHAT THIS PROVES, AND WHAT IT DOES NOT — stated because the first draft
 * overclaimed, an adversarial review caught it, and a penetration test then
 * narrowed it again:
 *   - `confirmed` means the endpoint CLAIMED it accepted this vault's key. The
 *     SERVER is never authenticated: a bearer key over loopback goes to whoever
 *     holds the port, and a listener that answers `authenticated: true` without
 *     looking at the header is `confirmed` (pen-tested, scenario A1). Nor are
 *     keys guaranteed unique: a vault copied folder-and-all carries its source's
 *     key (the fleet had one such pair on 2026-09-08, since rotated). So
 *     `confirmed` is the common healthy case reported as such — evidence, never
 *     proof — and it gates nothing: it is a report, not a permission. Resisting
 *     a malicious listener would take server authentication (a pinned
 *     certificate checked BEFORE the key is sent), which is a transport change,
 *     not a verdict.
 *   - A POSITIVE answer is TAKEN ON TRUST, and that asymmetry is deliberate. A
 *     refusal is confirmed against an authenticated route before it costs
 *     anyone anything; an acceptance is not, because confirming every healthy
 *     vault would double the fleet's ping cost to re-prove the common case.
 *   - A refusal does NOT prove a squatter either: a STALE stored key gives the
 *     same answer. Both causes are named in the message rather than one being
 *     asserted.
 *
 * Four verdicts, because "cannot tell" is not "wrong":
 *   - `confirmed`   — it answered and said it accepted a key we actually sent.
 *   - `rejected`    — it answered and REFUSED this vault's key: either the
 *                     confirming authenticated request came back 401, or the
 *                     public route itself did. Either something else holds the
 *                     port, or the stored key is stale. Reported `online: false`:
 *                     the credentials this router holds cannot read or write it,
 *                     so calling it up would promise something no tool can
 *                     deliver.
 *   - `unreachable` — no connection, or none within the budget. Nothing is known
 *                     to be listening. The ONE verdict under which
 *                     `confirm_workspace_binding` opens Obsidian, because it is
 *                     the one a window can change.
 *   - `unverified`  — something answered, and identity could not be
 *                     established. With `online: true`: it said nothing about
 *                     authentication (an older plugin); we hold no key for it
 *                     (`missingApiKey`, already reported on its own); it said
 *                     "not authenticated" and the confirming request did NOT
 *                     come back with a refusal (it succeeded, timed out, or the
 *                     connection dropped) — and, pen-tested (A2), a listener that
 *                     is not Obsidian at all and answers without checking keys.
 *                     With `online: false`: it answered with something the
 *                     router cannot use — a 403, a 5xx, a refused redirect, a
 *                     401 for a vault we hold no key for. Liveness at most; never
 *                     a denial, never a confirmation, and never a reason to open
 *                     a window, since the port is held by SOMETHING.
 *
 * WHY A SECOND REQUEST BEFORE CONDEMNING. `GET /` is a public route, so a proxy
 * may cache it, or answer it anonymously while forwarding authenticated routes
 * correctly — in which case `authenticated:false` says nothing about whether
 * this router can actually use the vault. Taking a healthy vault offline is the
 * worst thing this function can do, so the demotion is CONFIRMED against a route
 * that genuinely requires the key, and only a real 401 there decides it. The
 * extra round trip happens only on the failing path.
 *
 * @param {object} vault
 * @returns {Promise<{online: boolean, identity: 'confirmed'|'rejected'|'unverified'|'unreachable',
 *                    latencyMs: number, info?: unknown, error?: string}>}
 */
export async function pingVault(vault, { deadlineAt, reportDirectRefusal = false } = {}) {
  const start = Date.now();
  try {
    const info = await request(vault, 'GET', '/', { deadlineAt, reportDirectRefusal });
    const latencyMs = Date.now() - start;
    // Free information: the root lists the routes the bridge actually got, so
    // every ping (list_vaults pings the fleet) refreshes the click-to-open
    // prefix cache. Only a positive finding is kept — see open-prefix.mjs.
    rememberOpenPrefixFromRoot(vault, info);
    // OWN property only, and on a plain object only. `info` is parsed JSON off
    // the network: a plain `info.authenticated` walks the prototype chain, so a
    // response that omits the field entirely could still yield `false` from
    // `Object.prototype` and condemn a healthy vault. `Object.hasOwn` keeps
    // "absent" distinguishable from "false", which is the whole difference
    // between `unverified` and `rejected`.
    const authenticated =
      info && typeof info === 'object' && !Array.isArray(info) && Object.hasOwn(info, 'authenticated')
        ? info.authenticated
        : undefined;

    // Gated on actually HAVING sent a key. Without one `authenticated:false` is
    // the expected answer for the right vault, and calling that a squatter
    // would turn `missingApiKey` into a phantom port collision.
    if (authenticated === false && vault.apiKey) {
      // CONFIRM before condemning — see the header. Only a genuine 401 on a
      // route that REQUIRES the key demotes the vault; anything else (it works,
      // it times out, the host vanished between the two calls) leaves the
      // public route's word unconfirmed, and an unconfirmed accusation must not
      // take a working vault offline.
      //
      // The route is a path chosen because it is overwhelmingly unlikely to
      // exist: authorisation is checked BEFORE existence, so a wrong key answers
      // 401 and a right key answers 404 — the two verdicts we need — without
      // listing a directory or naming a real note. Measured against Local REST
      // API 4.0.2: `/vault/` with the right key returns 200 and 57 bytes of root
      // listing; this route returns 404 in 50 bytes, and 401 with a wrong key.
      //
      // Two things this deliberately does NOT claim. It cannot GUARANTEE no read:
      // a vault is free to contain a file by this name, and then the answer is
      // 200 with its content. That is the fail-safe direction — a 200 leaves the
      // vault `online` and `unverified`, so the worst case is that the probe
      // declines to condemn. And the name carries no leading dot on purpose:
      // a dot-file would collide with real content even less often, but any
      // gateway with a policy against dot-paths would answer 401 for a reason
      // that has nothing to do with the key, and THAT failure is not fail-safe —
      // it would take a healthy vault offline. Collision costs a wasted probe;
      // a spurious 401 costs the user their vault.
      //
      // BOUNDED, and deliberately tighter than the vault's own budget. The
      // first call already answered, so the endpoint is up and a confirmation
      // that does not come back quickly is not going to; without a cap, a
      // server that answers `/` instantly and then hangs would make every ping
      // pay a second full timeout, and `list_vaults` pings the whole fleet.
      // A timeout here is NOT a refusal — it leaves the verdict `unverified`.
      let refusalConfirmed = false;
      try {
        await request(vault, 'GET', `/vault/${IDENTITY_PROBE_PATH}`, {
          timeoutMs: identityConfirmTimeout(vault), deadlineAt,
        });
      } catch (err) {
        refusalConfirmed = err?.kind === 'unauthorized';
      }
      if (refusalConfirmed) {
        return {
          online: false,
          identity: 'rejected',
          latencyMs: Date.now() - start,
          error:
            `[${vault.name}] a server IS listening at ${vault.baseUrl}, but it REFUSED this vault's ` +
            `API key (confirmed with an authenticated request). TWO causes look identical from here ` +
            `and both are worth checking: something ELSE holds this port — a vault absent from ` +
            `portRegistry can squat one without ever appearing in the collision report — or the key ` +
            `stored for this vault is stale. No vault listing was requested. ` +
            `\`node <router-repo>/scripts/setup-vault.mjs --check-ports\` answers the first; ` +
            `Obsidian → Settings → Local REST API → API Key answers the second.`,
          info,
        };
      }
    }

    return {
      online: true,
      // `confirmed` is gated on HAVING SENT A KEY, not only on the answer.
      // Without one, `authenticated: true` cannot mean "it accepted ours" — a
      // cached or proxy-generated body can carry that shape, and claiming
      // confirmation from it would promise exactly what the header says this
      // function does not prove. Keyless vaults stay `unverified`, which is what
      // `missingApiKey` already tells the reader.
      identity: authenticated === true && vault.apiKey ? 'confirmed' : 'unverified',
      // Measured at RETURN, not before the confirmation round trip: on the
      // `authenticated:false` path this function may have waited for a second
      // request, and reporting the first call's latency would hide that wait
      // from the very listing a user reads to spot a slow vault.
      latencyMs: Date.now() - start,
      info,
    };
  } catch (err) {
    // A 401 ON THE PUBLIC ROUTE IS A REFUSAL, NOT AN ABSENCE. `GET /` is public
    // on Local REST API itself, so this is the gateway case: something in front
    // protects even that route, or the whole endpoint rejects the stored
    // credentials. Either way a server ANSWERED and turned our key away, which
    // is exactly `rejected` — and it needs no confirming round trip, because a
    // 401 already IS the authenticated verdict the confirmation goes looking
    // for. Classifying it `unreachable` was wrong twice over: it said nothing
    // answered when something did, and `confirm_workspace_binding` exempts only
    // `rejected`, so it went on to launch Obsidian on a vault whose credentials
    // are the problem. Found by the fourth review round, reproduced against a
    // server that 401s its root before it was believed.
    //
    // GATED ON HAVING SENT A KEY, like `confirmed` is. Without one nothing of
    // ours was refused — a gate that wants a key for the public route turned
    // away an empty hand — so the verdict is `unverified`, and `missingApiKey`
    // already says why. (Pen-test review, finding 5.)
    const latencyMs = Date.now() - start;
    if (err?.kind === 'unauthorized') {
      if (vault.apiKey) {
        return {
          online: false,
          identity: 'rejected',
          latencyMs,
          error:
            `[${vault.name}] a server IS listening at ${vault.baseUrl} and REFUSED this vault's API key ` +
            `on the public route itself. TWO causes look identical from here: the key stored for this ` +
            `vault is stale, or something in front of it (a gateway, a proxy) is answering. Opening ` +
            `Obsidian fixes neither. Original error: ${err.message}`,
        };
      }
      return {
        online: false,
        identity: 'unverified',
        latencyMs,
        error:
          `[${vault.name}] a server at ${vault.baseUrl} requires authentication even on the public ` +
          `route, and this router holds NO key for this vault (missingApiKey). Nothing was refused ` +
          `because nothing was offered: add the key before reading anything into this. ` +
          `Original error: ${err.message}`,
      };
    }
    // ANSWERED IS NOT ABSENT. Only a connection-level failure — nothing
    // listening, or nothing within the budget — is `unreachable`. A 403, a
    // 5xx, a refused redirect, a body the client would not take: a server DID
    // answer, the router cannot use the answer, and whose server it is cannot
    // be said. That is `unverified` with `online: false`, and for
    // `confirm_workspace_binding` it is NOT a reason to open a window — the port
    // is held by something, and a window cannot take it back. Before this
    // branch existed, every one of those read as `unreachable` and sent the
    // binding off to launch Obsidian against a port it could never bind.
    // (Pen-test review, finding 4: a refused cross-host redirect — a 302, i.e.
    // an answer — was being reported as "nothing answered".)
    //
    // A TIMEOUT WITH A STATUS IS AN ANSWER. `request()` now keeps its clock
    // running through the body, and a body that stalls after the headers
    // arrived throws `timeout` WITH the status it had already seen: something
    // is listening, it just will not finish. That is not `unreachable` — the
    // round-7 review named exactly this hole, and the measurement behind it was
    // worse than a misclassification: before the clock covered the body, the
    // ping did not time out at all.
    const message = safeForMessage(err?.message ?? String(err), 400);
    const answered = Number.isInteger(err?.status);
    if (!answered && (err?.kind === 'unreachable' || err?.kind === 'timeout')) {
      return { online: false, identity: 'unreachable', latencyMs, error: message, ...(err.directRefusal === true ? { directRefusal: true } : {}) };
    }
    return {
      online: false,
      identity: 'unverified',
      latencyMs,
      error:
        `[${vault.name}] a server answered at ${vault.baseUrl} but the router could not use the ` +
        `answer (${err?.kind ?? 'error'}${answered ? `, HTTP ${err.status}` : ''}); ` +
        `whose server it is cannot be said from here, and opening Obsidian will not free the port. ` +
        `Original error: ${message}`,
    };
  }
}

/**
 * @param {{deadlineAt?: number, signal?: AbortSignal}} [limit] optional, off
 *   by default: no request — redirect hops included — is sent once the
 *   deadline has passed or the signal is aborted (`callerLimit`).
 */
export function listFilesIn(vault, directory = '', { deadlineAt, signal } = {}) {
  const dir = directory ? encodePath(directory) + '/' : '';
  return request(vault, 'GET', `/vault/${dir}`, { deadlineAt, signal });
}

/**
 * @param {{deadlineAt?: number, signal?: AbortSignal}} [limit] optional, off
 *   by default, as for `listFilesIn`: checked before every request, redirect
 *   hops included (release review: the brief's page read-back followed a
 *   redirect after the brief's deadline).
 */
export function getFileContent(vault, filePath, { deadlineAt, signal } = {}) {
  return request(vault, 'GET', `/vault/${encodePath(filePath)}`, { json: false, deadlineAt, signal });
}

/**
 * The same authenticated GET of a vault file as `getFileContent` — WITH ITS
 * PROVENANCE, for a caller that must know the text is the whole file, served
 * by the file route it asked (the conventions observer, `observeOverRest`).
 *
 * The difference is the redirect policy: ONE request, `redirect: 'manual'`,
 * nothing followed. A redirected read may describe another document, so a
 * 3xx is RETURNED (no content, `redirected: true`) for the caller to refuse,
 * never followed. Everything else is `getFileContent`'s own: the same
 * headers, the same timeout budget running until the body is read, the same
 * bounded body reader (which removes ONE leading BOM), and the same typed
 * `RestApiError` thrown for a transport failure or a status of 400 or more
 * (`categorizeFetchError`, `categorizeHttpStatus`).
 *
 * @returns {Promise<{content: string|null, status: number, redirected: boolean,
 *   contentRange: string|null, finalUrlMatches: boolean}>}
 *   `content` is null for a 3xx; `contentRange` is the response's
 *   `Content-Range` header, or null; `finalUrlMatches` says the response is
 *   the answer of the URL that was requested.
 * @param {{deadlineAt?: number, signal?: AbortSignal}} [limit] optional, off
 *   by default, as for `listFilesIn`: nothing is sent once it has passed, and
 *   a request in flight is aborted when it does.
 */
export function getFileContentStrict(vault, filePath, limits = {}) {
  return strictFileRead(vault, filePath, limits, { markdownOnly: true });
}

/**
 * The strict read of a conventions-file BACKUP, for the audit, which only
 * fingerprints and compares it — never serves it. Everything
 * `getFileContentStrict` requires (one request, nothing followed, the URL
 * asked, uncoded, a bounded fatal UTF-8 body; a 206, a range or a 3xx
 * returned for the caller to refuse) EXCEPT the Markdown media type: the
 * Local REST API derives the type from the file name, and a backup's name
 * ends in its stamp, not `.md` (independent review of PR 113, second pass —
 * measured: the audit had stopped reading every router backup). HTML is
 * still refused (`strictHeadersRefusal`).
 */
export function getBackupContentStrict(vault, filePath, limits = {}) {
  return strictFileRead(vault, filePath, limits, { markdownOnly: false });
}

// Distinct from a UUID and from null (unusable or contradictory evidence).
export const REST_MARKER_UNAVAILABLE = Symbol('REST marker unavailable');

// One authenticated GET of the existing marker; never change config-directory
// permissions. Only its direct 404 or Local REST API's typed config-dir refusal
// means unavailable. Everything else must supply a valid UUID or fail closed.
export async function readRestVaultId(vault, limits = {}) {
  try {
    const r = await strictFileRead(vault, IDENTITY_RELATIVE_PATH.join('/'), limits,
      { markdownOnly: false, markerRead: true });
    if (r.redirected || !r.finalUrlMatches || r.contentRange !== null) return null;
    if (r.status === 404) return REST_MARKER_UNAVAILABLE;
    if (r.status === 403) {
      // Upstream ErrorCode.ConfigDirAccessNotAllowed, not a generic 403 or
      // message substring. The strict reader requires JSON media for this case.
      return JSON.parse(r.content)?.errorCode === 40321 ? REST_MARKER_UNAVAILABLE : null;
    }
    if (r.status !== 200) return null;
    return validateVaultIdentity(JSON.parse(r.content)).identity?.vaultId ?? null;
  } catch { return null; } // never accept a timeout/reset, even after 403/404 headers
}

async function strictFileRead(vault, filePath, { deadlineAt, signal } = {}, { markdownOnly, markerRead = false }) {
  const urlPath = `/vault/${encodePath(filePath)}`;
  const requested = `${vault.baseUrl}${urlPath}`;
  const controller = new AbortController();
  const limit = callerLimit(vault, urlPath, vault.timeoutMs, { deadlineAt, signal });
  limit.check();
  const budget = limit.budget;
  const timeout = setTimeout(() => controller.abort(), budget);
  const unlink = limit.link(controller);
  try {
    let res;
    try {
      res = await fetch(requested, {
        method: 'GET',
        dispatcher: onceThrough(agentFor(vault)),
        headers: { ...authHeaders(vault), ...STRICT_REQUEST_HEADERS },
        signal: controller.signal,
        redirect: 'manual',
      });
    } catch (err) {
      throw categorizeFetchError(err, vault, urlPath, budget);
    }
    // Only a non-empty final URL equal to the one asked is a match.
    const finalUrlMatches = typeof res.url === 'string' && res.url !== '' && res.url === requested;
    const contentRange = res.headers.get('content-range');
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      return { content: null, status: res.status, redirected: true, contentRange, finalUrlMatches };
    }
    // Marker-only exceptions still pass provenance, full bounded-body and UTF-8
    // checks below; never infer unavailability from a thrown transport error.
    const markerStatus = markerRead && (res.status === 403 || res.status === 404);
    if (!res.ok && !markerStatus) {
      // An error body is drained under the STRICT cap, not the general one
      // (Codex, PR 113: a 256 MiB error body outlived the strict bound). Past
      // it the stream is cancelled and the status alone is categorised.
      const text = await readBodyBounded(res, { maxBytes: STRICT_READ_MAX_BYTES }).catch(() => '');
      throw categorizeHttpStatus(res.status, res.statusText, text, vault, urlPath);
    }
    // A 200 that is not the file as stored (third review of 0B, finding 4):
    // the URL, the coding and the media type are judged before the body is
    // read, and the body must be UTF-8. Each is a typed refusal the observer
    // counts as inaccessible — never a text it reads.
    const headerRefusal = strictHeadersRefusal(res, requested);
    // A direct 404 is a status decision, not a document to parse. Its error
    // page need not have the same media type as a stored vault file.
    const refused = (markerRead && res.status === 404 && headerRefusal === 'content-type' ? null : headerRefusal)
      ?? (markerRead && res.status === 403 &&
          (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() !== 'application/json' ? 'content-type' : null)
      ?? (!markdownOnly || isMarkdownMediaType(res.headers.get('content-type')) ? null : 'content-type');
    if (refused !== null) {
      await res.body?.cancel().catch(() => {});
      throw strictRefusal(vault, urlPath, refused);
    }
    let content;
    try {
      content = await readBodyBounded(res, { fatal: true, maxBytes: STRICT_READ_MAX_BYTES });
    } catch (err) {
      if (err?.name === 'NotUtf8') throw strictRefusal(vault, urlPath, 'not-utf8');
      if (err?.name === 'ResponseTooLarge') throw strictRefusal(vault, urlPath, 'too-large');
      throw categorizeBodyError(err, vault, urlPath, budget, res.status);
    }
    return { content, status: res.status, redirected: res.redirected === true, contentRange, finalUrlMatches };
  } finally {
    clearTimeout(timeout);
    unlink();
  }
}

/**
 * ONE request whose answer is JSON, or a throw: the common part of the strict
 * listing and the strict search. Nothing followed, nothing repeated.
 *
 * @returns {Promise<string>} the body, UTF-8, at most `maxBytes`
 */
async function strictJsonText(vault, urlPath, { method = 'GET', headers = {}, body, maxBytes, deadlineAt, signal }) {
  const requested = `${vault.baseUrl}${urlPath}`;
  const controller = new AbortController();
  const limit = callerLimit(vault, urlPath, vault.timeoutMs, { deadlineAt, signal });
  limit.check();
  const budget = limit.budget;
  const timeout = setTimeout(() => controller.abort(), budget);
  const unlink = limit.link(controller);
  try {
    let res;
    try {
      res = await fetch(requested, {
        method,
        dispatcher: onceThrough(agentFor(vault)),
        headers: { ...authHeaders(vault), ...headers, ...STRICT_REQUEST_HEADERS },
        body,
        signal: controller.signal,
        redirect: 'manual',
      });
    } catch (err) {
      throw categorizeFetchError(err, vault, urlPath, budget);
    }
    const refuse = async (reason) => {
      await res.body?.cancel().catch(() => {});
      return strictRefusal(vault, urlPath, reason);
    };
    if (res.status >= 300 && res.status < 400) throw await refuse('redirect');
    if (!res.ok) {
      // Under the strict listing cap, as the file read's (Codex, PR 113).
      const text = await readBodyBounded(res, { maxBytes: STRICT_LISTING_MAX_BYTES }).catch(() => '');
      throw categorizeHttpStatus(res.status, res.statusText, text, vault, urlPath);
    }
    if (res.status !== 200) throw await refuse('status');
    if (res.headers.get('content-range') !== null) throw await refuse('content-range');
    const refused = strictHeadersRefusal(res, requested);
    if (refused !== null) throw await refuse(refused);
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!/^application\/(?:[a-z0-9.+-]+\+)?json$/.test(type)) throw await refuse('content-type');
    try {
      return await readBodyBounded(res, { fatal: true, maxBytes });
    } catch (err) {
      if (err?.name === 'NotUtf8') throw strictRefusal(vault, urlPath, 'not-utf8');
      if (err?.name === 'ResponseTooLarge') throw strictRefusal(vault, urlPath, 'too-large');
      throw categorizeBodyError(err, vault, urlPath, budget, res.status);
    }
  } finally {
    clearTimeout(timeout);
    unlink();
  }
}

/**
 * A directory listing WITH THE PROVENANCE of `getFileContentStrict`, for the
 * conventions observer, whose absences rest on listings (release review: a
 * `206` — or a `200` with a Content-Range — of `{"files":[]}` confirmed every
 * location absent, and both interfaces called the vault complete and empty).
 *
 * One request, nothing followed. The answer is the listing only when it is a
 * `200` with no Content-Range, of the URL asked (non-empty final URL equal to
 * it), in a coding the transport decodes, typed JSON, UTF-8 that parses. Any
 * other answer THROWS a `RestApiError` of kind `not-authoritative` and a
 * `reason` of `STRICT_READ_REFUSALS`, with no HTTP status — so the observer
 * counts the listing as unavailable and confirms nothing with it. A 404, or
 * any status of 400 or more, throws the client's usual typed error, exactly
 * as `listFilesIn` does.
 *
 * @param {{deadlineAt?: number, signal?: AbortSignal}} [limit] as for `listFilesIn`
 * @returns {Promise<object>} the parsed body (`{ files: [...] }` from the API)
 */
export async function listFilesInStrict(vault, directory = '', { deadlineAt, signal } = {}) {
  const dir = directory ? encodePath(directory) + '/' : '';
  const urlPath = `/vault/${dir}`;
  const text = await strictJsonText(vault, urlPath, { maxBytes: STRICT_LISTING_MAX_BYTES, deadlineAt, signal });
  // Not `JSON.parse`: it keeps the LAST of two `files` keys, accepts any
  // other key and any element type (second release review: a duplicate key
  // turned a populated listing into an empty one).
  const files = parseFilesListing(text);
  if (files === null) throw strictRefusal(vault, urlPath, 'not-listing');
  if (files.length > LISTING_MAX_ENTRIES) throw strictRefusal(vault, urlPath, 'too-many-entries');
  return { files };
}

/** The largest strict SEARCH body: some 100,000 notes at 150 bytes each. */
export const STRICT_SEARCH_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Every note's date of last change, as the vault's own Obsidian has it: one
 * `POST /search/` with a JsonLogic query, which writes nothing. The Local REST
 * API has no limit and no sort for it: the whole list comes back, or nothing
 * does. One entry that is not a note with a date refuses the whole answer.
 *
 * @param {{deadlineAt?: number, signal?: AbortSignal}} [limit] as for `listFilesIn`
 * @returns {Promise<{ path: string, mtime: number }[]>} unsorted, milliseconds
 */
export async function noteDatesStrict(vault, { deadlineAt, signal } = {}) {
  const urlPath = '/search/';
  const text = await strictJsonText(vault, urlPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/vnd.olrapi.jsonlogic+json' },
    body: '{"var":"stat.mtime"}',
    maxBytes: STRICT_SEARCH_MAX_BYTES,
    deadlineAt,
    signal,
  });
  let entries;
  try { entries = JSON.parse(text); } catch { /* refused below */ }
  const seen = new Set();
  const valid = (e) => isPlacedInVault(e?.filename) && /[^/]\.md$/i.test(e.filename) && !seen.has(e.filename) && seen.add(e.filename)
    && typeof e.result === 'number' && e.result > 0 && !Number.isNaN(new Date(e.result).getTime());
  if (!Array.isArray(entries) || !entries.every(valid)) throw strictRefusal(vault, urlPath, 'not-note-dates');
  return entries.map(({ filename, result }) => ({ path: filename, mtime: result }));
}

/**
 * The strict reader of a listing body: EXACTLY `{"files":[<strings>]}`, with
 * optional JSON whitespace between tokens — one key, spelled `files` without
 * escapes, an array of JSON strings, nothing after the closing brace. One
 * pass over the text, no backtracking. Null for anything else: a second key
 * (a duplicate `files` included), a non-array, a non-string element, a
 * control character in a string, a bad escape, trailing bytes.
 *
 * @param {string} text
 * @returns {string[]|null}
 */
export function parseFilesListing(text) {
  if (typeof text !== 'string') return null;
  const n = text.length;
  let i = 0;
  const ws = () => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c !== 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) break;
      i += 1;
    }
  };
  const literal = (s) => {
    if (text.startsWith(s, i)) { i += s.length; return true; }
    return false;
  };
  const SIMPLE = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
  const string = () => {
    if (text.charCodeAt(i) !== 0x22) return null;
    i += 1;
    let out = '';
    let from = i;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        out += text.slice(from, i);
        i += 1;
        return out;
      }
      if (c < 0x20) return null;
      if (c === 0x5c) {
        out += text.slice(from, i);
        const e = text[i + 1];
        if (e === 'u') {
          const hex = text.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else if (e !== undefined && Object.hasOwn(SIMPLE, e)) {
          out += SIMPLE[e];
          i += 2;
        } else {
          return null;
        }
        from = i;
        continue;
      }
      i += 1;
    }
    return null;
  };
  ws();
  if (!literal('{')) return null;
  ws();
  if (!literal('"files"')) return null;
  ws();
  if (!literal(':')) return null;
  ws();
  if (!literal('[')) return null;
  ws();
  const files = [];
  if (!literal(']')) {
    for (;;) {
      const s = string();
      if (s === null) return null;
      files.push(s);
      ws();
      if (literal(']')) break;
      if (!literal(',')) return null;
      ws();
    }
  }
  ws();
  if (!literal('}')) return null;
  ws();
  return i === n ? files : null;
}

/**
 * Default deadline for `/smart-env/sources`. The whole vector store travels in
 * one response: 22 MB on this fleet's largest vault, 3.9 s over loopback with
 * gzip negotiated. A vault's ordinary `timeoutMs` (10 s by default) is sized
 * for single-note reads and would abort a healthy transfer on a slow link.
 */
export const SMART_ENV_TIMEOUT_MS = 240_000;

/**
 * GET /smart-env/sources — the Smart Connections whole-note records, as NDJSON.
 *
 * A BRIDGE route, not a Local REST API one: the store lives in a dot-directory
 * the core API does not serve. Returns the raw body (`json: false`) because the
 * payload is newline-delimited, not a JSON document — the first line is a header
 * object and the rest are the store's own record lines, which the caller feeds
 * to `parseAjsonSources` verbatim.
 *
 * A 404 here means THE ROUTE IS ABSENT — an older bridge, or none — never "this
 * vault has no vectors"; the route itself answers that case with a 200 whose
 * header says so. The caller must keep those two apart: one asks the user to
 * upgrade the bridge, the other is an ordinary fact about the vault.
 *
 * @param {object} vault registry vault descriptor
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<string>} the NDJSON body
 */
export function getSmartEnvSources(vault, opts = {}) {
  return request(vault, 'GET', '/smart-env/sources', {
    json: false,
    timeoutMs: Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : SMART_ENV_TIMEOUT_MS,
  });
}

/**
 * Get a file with metadata (content + frontmatter parsed as object + tags +
 * stat). Uses the Accept: application/vnd.olrapi.note+json content negotiation
 * supported by Local REST API.
 */
export function getNote(vault, filePath) {
  return request(vault, 'GET', `/vault/${encodePath(filePath)}`, {
    headers: { Accept: 'application/vnd.olrapi.note+json' },
  });
}

/**
 * Move/rename a file. There is no native endpoint on Local REST API, so we
 * fall back to GET source → PUT destination → DELETE source.
 *
 * If the destination already exists and `overwrite` is not true, we throw
 * before writing anything (a non-atomic check, but acceptable for a single
 * user). If DELETE source fails after PUT succeeds, the file is duplicated;
 * the function returns sourceDeleted: false and a warning instead of throwing,
 * so the caller can decide whether to clean up.
 */
export async function moveFileFromTo(vault, fromPath, toPath, opts = {}) {
  if (fromPath === toPath) {
    return { moved: false, sourceDeleted: false, warning: 'Source and destination are the same.' };
  }

  // 1. Read source (errors propagate — typically not_found if source missing)
  const content = await getFileContent(vault, fromPath);

  // 1b. ifMatch precondition on the SOURCE (C1): refuse to move if the source
  // changed since the caller read it. Non-atomic (a writer could slip in
  // before the DELETE), but catches the stale-source case.
  if (opts.ifMatch) {
    const srcStr = typeof content === 'string' ? content : String(content);
    if (contentSha256(srcStr) !== opts.ifMatch) {
      throw makeIfMatchConflict(vault, fromPath, 'content-changed');
    }
  }

  // 2. Refuse to overwrite if the user did not opt in
  if (!opts.overwrite) {
    try {
      await getFileContent(vault, toPath);
      // Got here = destination exists
      throw new RestApiError(
        `[${vault.name}] cannot move to "${toPath}": destination already exists. Pass overwrite: true to replace.`,
        { kind: 'conflict', vaultName: vault.name, urlPath: `/vault/${encodePath(toPath)}` },
      );
    } catch (err) {
      if (!(err instanceof RestApiError) || err.kind !== 'not_found') {
        throw err;
      }
      // 404 → destination does not exist → we are good to write
    }
  }

  // 3. Write at destination
  await writeFile(vault, toPath, content);

  // 4. Delete source — non-fatal failure
  try {
    await deleteFile(vault, fromPath);
    return { moved: true, sourceDeleted: true };
  } catch (err) {
    return {
      moved: true,
      sourceDeleted: false,
      warning: `Wrote ${toPath} but failed to delete source ${fromPath}: ${err.message}`,
    };
  }
}

/**
 * Create a file or replace its content. Always overwrites if the file exists,
 * unless `applyIfContentPreexists` is set to false (server returns 409 then).
 *
 * @param {object} vault
 * @param {string} filePath  — path relative to vault root
 * @param {string} content   — new file content (markdown text)
 * @param {object} [opts]
 */
export async function writeFile(vault, filePath, content, opts = {}) {
  const headers = { 'Content-Type': 'text/markdown' };
  if (opts.applyIfContentPreexists === false) {
    // "CREATE ONLY" IS ENFORCED HERE, IN THE ROUTER — the header alone never
    // did it. Verified against the installed Local REST API 4.0.2 (the whole
    // fleet): its bundle contains ZERO occurrences of `Apply-If-Content-
    // Preexists`; the only related header it reads is
    // `Reject-If-Content-Preexists`, and only in the PATCH handler. So for the
    // life of this option — `write_file`'s `ifNew`, the bundle's journal
    // creation and restore-if-absent, the source ledger's first write, the
    // reserved-path writer — every "must not exist yet" PUT was a plain
    // overwrite, and Phase 4's shared-vault gate credited `ifNew: true` with a
    // compare-and-swap against absence that did not exist. (Fable 5.1 round,
    // verifying the gate's assumptions about existing code.)
    //
    // GET-probe then PUT: check-then-write, one round trip wide — the same
    // grade as `assertContentMatches`, and `HONEST_LIMIT` says so. A 404 means
    // absent; any other error is the vault's own and surfaces unchanged. The
    // header is still sent, harmlessly, for a server that may one day honour it.
    headers['Apply-If-Content-Preexists'] = 'false';
    let exists = true;
    try {
      await getFileContent(vault, filePath);
    } catch (err) {
      if (err instanceof RestApiError && err.kind === 'not_found') exists = false;
      else throw err;
    }
    if (exists) {
      throw new RestApiError(
        `[${vault.name}] "${filePath}" already exists, and this write was create-only (ifNew / applyIfContentPreexists: false).`,
        {
          kind: 'conflict',
          vaultName: vault.name,
          status: 409,
          urlPath: `/vault/${encodePath(filePath)}`,
          hint:
            'Read it with get_file and either pass its contentSha256 as ifMatch to replace it deliberately, '
            + 'or choose another path. Nothing was written.',
        },
      );
    }
  }
  return request(vault, 'PUT', `/vault/${encodePath(filePath)}`, {
    headers,
    body: content,
    json: false,
  });
}

/**
 * Build the actionable conflict error thrown when an ifMatch precondition
 * fails — the C1 "someone changed this since you read it" signal. Kept as one
 * helper so the atomic-route path and the fallback path phrase it identically.
 *
 * @param {object} vault
 * @param {string} filePath
 * @param {'content-changed'|'target-missing'} reason
 * @param {string|null} [currentSha]
 */
function makeIfMatchConflict(vault, filePath, reason, currentSha = null) {
  const why =
    reason === 'target-missing'
      ? `the file no longer exists (it was deleted or moved since you read it)`
      : `its content changed since you read it`;
  return new RestApiError(
    `[${vault.name}] ifMatch precondition failed for "${filePath}": ${why}.`,
    {
      kind: 'conflict',
      vaultName: vault.name,
      status: 409,
      urlPath: `/vault/${encodePath(filePath)}`,
      hint:
        'Re-read the file with get_file, rebuild your change on the CURRENT content, and retry with the fresh contentSha256. This guard prevents silently overwriting another session\'s (or your own concurrent) edit.',
    },
  );
}

/**
 * Attempt the cooperative-CAS overwrite ONLY — no fallback, tight feature
 * detection. The building block the reserved-path writer (F3-b) uses so it can
 * choose its OWN behaviour when the CAS route is unusable (a late-read backup,
 * or a strict skip) instead of the generic GET-compare fallback below.
 *
 * ATOMIC ONLY BETWEEN COOPERATING CAS WRITERS. The bridge serialises
 * read→compare→write against OTHER `/vault-cas` writes — NOT against a plain
 * core `PUT /vault`, the open Obsidian editor, or a Sync/LiveSync apply. This is
 * inherent to optimistic concurrency (see the bridge's `vault-cas.ts`).
 *
 * Outcomes:
 *   - `{ ok: true, response }`            — the CAS write applied.
 *   - THROWS `kind:'conflict'` (409)      — the precondition failed; the file
 *                                           was left intact. NEVER masked.
 *   - `{ routeUnusable: true, status }`   — the route cannot service this write
 *                                           (404 absent bridge; 400 body-not-text;
 *                                           413 too large; 415 media type). The
 *                                           caller decides the fallback.
 *   - THROWS the original error           — a real BUG or hard failure: a 400
 *                                           `bad-precondition` (a malformed sha —
 *                                           masking it would hide the bug),
 *                                           401/403, 5xx, network. Tightened on
 *                                           purpose (codex H2): only an
 *                                           established route-unusable shape
 *                                           degrades.
 *
 * @param {object} vault
 * @param {string} filePath
 * @param {string} content
 * @param {string} expectedSha  64-hex content hash
 * @returns {Promise<{ ok: true, response: object } | { routeUnusable: true, status: number }>}
 */
export async function attemptAtomicCas(vault, filePath, content, expectedSha) {
  try {
    const response = await request(vault, 'PUT', `/vault-cas/${encodePath(filePath)}`, {
      headers: {
        'If-Match-Content-Sha256': expectedSha,
        'Content-Type': 'text/plain',
      },
      body: content,
      json: true,
    });
    return { ok: true, response };
  } catch (err) {
    if (err instanceof RestApiError && err.kind === 'conflict') {
      const isMissing = /target-missing/.test(err.message);
      throw makeIfMatchConflict(vault, filePath, isMissing ? 'target-missing' : 'content-changed');
    }
    // A malformed-precondition 400 is a BUG (we compute the sha ourselves, so it
    // should never happen) — surface it, never degrade through a weaker path
    // where the same bug would pass silently.
    if (err instanceof RestApiError && err.status === 400 && /bad-precondition/.test(err.message)) {
      throw err;
    }
    const routeUnusable =
      err instanceof RestApiError &&
      (err.kind === 'not_found' || err.status === 400 || err.status === 413 || err.status === 415);
    if (routeUnusable) return { routeUnusable: true, status: err.status };
    throw err; // 401/403, 5xx, timeout, network — not recoverable this way
  }
}

/**
 * Conditional full-file write — C1 optimistic concurrency. Writes `content`
 * ONLY if the file's current content still hashes to `expectedSha` (the value
 * the caller got from get_file's contentSha256). Otherwise throws a 409 conflict
 * and writes nothing. REDUCES the clobber window; does not close it.
 *
 * Two tiers, chosen at runtime by feature-detection:
 *   1. COOPERATIVE CAS (preferred): PUT /vault-cas/<path> on the
 *      obsidian-mcp-router-bridge plugin (>= 0.7.0). The bridge
 *      reads-compares-writes inside the Obsidian process under a mutex. ATOMIC
 *      ONLY BETWEEN COOPERATING CAS WRITERS: it makes the check and the write
 *      indivisible against OTHER /vault-cas writes — but NOT against a writer
 *      that bypasses the route (a plain core PUT /vault — the router's own
 *      DEFAULT non-ifMatch write, the open Obsidian editor, an Obsidian
 *      Sync/LiveSync apply). Full clobber-prevention would need every writer to
 *      opt in. Content travels as text/plain, which does not change the bytes on
 *      disk.
 *   2. FALLBACK: if the route is unusable — a 404 (older/absent bridge) OR a
 *      400/413/415 (route present but cannot service this request shape) — the
 *      router VERIFIES THE HASH IMMEDIATELY BEFORE A NON-CONDITIONAL core PUT
 *      (GET-compare-then-PUT). This reduces the window to the interval between
 *      that GET and the PUT; a writer landing strictly inside it is still
 *      overwritten. Strictly better than the unconditional write it replaces,
 *      but NOT closed. A genuine 409 conflict is NEVER a fallback trigger — the
 *      precondition failing must surface, not be retried through a weaker path.
 *
 * The CAS path relies on the bridge's adapter.read() returning the same bytes
 * get_file (core GET /vault) returned, so `expectedSha` is comparable on both
 * sides; both hash cores strip a leading BOM to keep the two read paths in
 * agreement (helpers/content-hash.mjs). The fallback path re-reads through the
 * very same GET the caller used, so it is self-consistent.
 *
 * @param {object} vault
 * @param {string} filePath
 * @param {string} content     — the full new file content
 * @param {string} expectedSha — 64-hex content hash the edit is based on
 * @returns {Promise<{ casMode: 'atomic'|'fallback', response?: object }>}
 */
export async function writeFileIfMatch(vault, filePath, content, expectedSha) {
  // Tier 1 — the cooperative-CAS bridge route (atomic only between cooperating
  // CAS writers; the `casMode: 'atomic'` label below names that tier).
  try {
    const response = await request(vault, 'PUT', `/vault-cas/${encodePath(filePath)}`, {
      headers: {
        'If-Match-Content-Sha256': expectedSha,
        'Content-Type': 'text/plain',
      },
      body: content,
      json: true,
    });
    return { casMode: 'atomic', response };
  } catch (err) {
    if (err instanceof RestApiError && err.kind === 'conflict') {
      // The bridge rejected the precondition (a real 409). Its body carries
      // reason=content-changed|target-missing; the message includes it, but
      // we normalize to our actionable phrasing. We can't always tell the two
      // reasons apart from the truncated message, so infer from the body text.
      // A conflict is NEVER a fallback trigger — it is the guard doing its job.
      const isMissing = /target-missing/.test(err.message);
      throw makeIfMatchConflict(vault, filePath, isMissing ? 'target-missing' : 'content-changed');
    }
    // Fall back when the atomic route is UNUSABLE, not when it worked and said
    // "no". Unusable = 404 (route absent: the bridge handler itself never 404s,
    // so a 404 here unambiguously means an older/disabled bridge) OR a
    // 400/413/415 (route present but it can't service this request shape — an
    // empty body the parser turned into {}, a body over the size limit, a proxy
    // rejecting text/plain). In every such case the always-present core PUT
    // /vault path CAN service the write, and the fallback re-verifies the
    // precondition itself. Auth (401/403), 5xx, timeout, and network errors are
    // NOT recoverable this way → surface unchanged.
    const routeUnusable =
      err instanceof RestApiError &&
      (err.kind === 'not_found' ||
        err.status === 400 ||
        err.status === 413 ||
        err.status === 415);
    if (!routeUnusable) {
      throw err;
    }
    // Fall through to the GET-compare fallback below.
  }

  // Tier 2 — GET-compare-then-PUT fallback.
  let current;
  try {
    current = await getFileContent(vault, filePath);
  } catch (err) {
    if (err instanceof RestApiError && err.kind === 'not_found') {
      throw makeIfMatchConflict(vault, filePath, 'target-missing');
    }
    throw err;
  }
  const currentStr = typeof current === 'string' ? current : String(current);
  const currentSha = contentSha256(currentStr);
  if (currentSha !== expectedSha) {
    throw makeIfMatchConflict(vault, filePath, 'content-changed', currentSha);
  }
  await writeFile(vault, filePath, content);
  return { casMode: 'fallback' };
}

/**
 * Router-side precondition guard for the surgical / non-full-file write tools
 * (patch, delete, move-source, frontmatter-merge). GETs the file, hashes it,
 * and throws a 409 conflict unless it still matches `expectedSha`. This is the
 * fallback TIER only — it is NOT atomic (a writer can slip in between this
 * check and the subsequent mutation), but it reliably catches the common
 * "I read it, someone changed it, I'm about to act on stale content" case.
 * The atomic tier exists only for full-file writes (writeFileIfMatch).
 *
 * @param {object} vault
 * @param {string} filePath
 * @param {string} expectedSha
 * @returns {Promise<string>} the text that matched — what the caller has proved
 *   they saw, so the write tools can tell their own change from someone else's
 */
export async function assertContentMatches(vault, filePath, expectedSha) {
  let current;
  try {
    current = await getFileContent(vault, filePath);
  } catch (err) {
    if (err instanceof RestApiError && err.kind === 'not_found') {
      throw makeIfMatchConflict(vault, filePath, 'target-missing');
    }
    throw err;
  }
  const currentStr = typeof current === 'string' ? current : String(current);
  if (contentSha256(currentStr) !== expectedSha) {
    throw makeIfMatchConflict(vault, filePath, 'content-changed');
  }
  return currentStr;
}

/**
 * Append content at the end of a file. Creates the file if it doesn't exist.
 */
export function appendToFile(vault, filePath, content, opts = {}) {
  const headers = { 'Content-Type': 'text/markdown' };
  if (opts.createTargetIfMissing === false) {
    headers['Create-Target-If-Missing'] = 'false';
  }
  return request(vault, 'POST', `/vault/${encodePath(filePath)}`, {
    headers,
    body: content,
    json: false,
  });
}

/**
 * Delete a file from the vault.
 */
export function deleteFile(vault, filePath) {
  return request(vault, 'DELETE', `/vault/${encodePath(filePath)}`, {
    json: false,
  });
}

/**
 * Surgical edit: patch a heading, block, or frontmatter field.
 *
 * @param {object} vault
 * @param {string} filePath
 * @param {object} args
 *   @param {"append"|"prepend"|"replace"} args.operation
 *   @param {"heading"|"block"|"frontmatter"} args.targetType
 *   @param {string} args.target           — heading path / block id / frontmatter key
 *   @param {string|object} args.content   — new content (string for heading/block, any for frontmatter)
 *   @param {string} [args.targetDelimiter]
 *   @param {boolean} [args.createTargetIfMissing]
 *   @param {boolean} [args.applyIfContentPreexists]
 *   @param {boolean} [args.trimTargetWhitespace]
 *   @param {string} [args.expectedSha]    — heading targets only: refuse (409)
 *     unless the text about to be patched still hashes to this. The heading
 *     branch reads the file itself, after the caller's own ifMatch check, so
 *     without this a write landing between the two reads was patched over and
 *     rewritten as if the caller had seen it.
 * @returns {Promise<object|string>} heading: `{ content, applied, … }` with the
 *   exact text written; block/frontmatter: the plugin's answer, which is the
 *   patched text it wrote
 */
export async function patchFile(vault, filePath, args) {
  const {
    operation,
    targetType,
    target,
    content,
    targetDelimiter,
    createTargetIfMissing,
    applyIfContentPreexists,
    trimTargetWhitespace,
    expectedSha,
  } = args;

  // Heading targets are patched ROUTER-SIDE (GET → line-based edit → PUT)
  // instead of being forwarded to Local REST API's PATCH. The plugin's heading
  // engine computes character offsets on LF-normalized content and splices
  // them into the raw bytes — on a CRLF file every line above the target
  // shifts the true offset by one byte, so appends land mid-line and replaces
  // swallow the heading (real corruption, 2026-08-02; same failure class as
  // the "heading containing a slash" bug). The line-based engine is immune
  // and keeps the file's own line endings. Trade-off: GET+PUT is the same
  // non-atomic read-modify-write tier as the plugin's own PATCH; the ifMatch
  // guard upstream still applies.
  if (targetType === 'heading') {
    if (typeof content !== 'string') {
      throw new RestApiError(
        `[${vault.name}] heading patch content must be a string`,
        { kind: 'unknown', vaultName: vault.name, urlPath: `/vault/${encodePath(filePath)}` },
      );
    }
    const raw = expectedSha === undefined
      ? await getFileContent(vault, filePath)
      : await assertContentMatches(vault, filePath, expectedSha);
    let result;
    try {
      result = applyHeadingPatch(typeof raw === 'string' ? raw : String(raw), {
        operation,
        target,
        content,
        targetDelimiter,
        createTargetIfMissing,
        applyIfContentPreexists,
        trimTargetWhitespace,
      });
    } catch (err) {
      if (err instanceof HeadingPatchError) {
        throw new RestApiError(`[${vault.name}] ${err.message}`, {
          kind: err.code === 'invalid-target' ? 'not_found' : 'unknown',
          vaultName: vault.name,
          status: 400,
          urlPath: `/vault/${encodePath(filePath)}`,
          hint: 'Heading targets need the FULL ancestry path joined by the delimiter (default "::") — read the file with get_file to inspect its heading structure.',
        });
      }
      throw err;
    }
    if (result.applied) {
      await writeFile(vault, filePath, result.content);
    }
    return result;
  }

  // For frontmatter targets, anything that is not a string should be JSON-
  // encoded so types are preserved (numbers stay numbers, booleans stay
  // booleans, arrays/objects keep their structure). Strings still go through
  // as plain text/markdown — the YAML parser on the server side handles them.
  const isFrontmatterJson = targetType === 'frontmatter' && typeof content !== 'string';
  const headers = {
    // THE PATCH FORMAT THIS ROUTER SPEAKS, NAMED. Local REST API 5.x refuses a
    // PATCH that targets by header without saying which format it means
    // (`400 PatchHeaderTargetingRequiresExplicitVersion`): under `1` the
    // headers below keep their 4.x meaning, under `2` the same headers switch
    // to a raw-content mode with a DIFFERENT `Target` encoding. Measured
    // 2026-09-26: 4.0.2's bundle never reads this header (0 occurrences), so it
    // is ignored there, and 5.1.0 documents `1` as "everything behaves exactly
    // as before". `1` is the only value both read the same way — `2`, or the
    // URL-path targeting 5.x prefers, would mean something else to a 4.0.2
    // vault (13 of the 15 found on disk that day). Deprecated in 5.x and
    // removed in 6.0: before 6.0 ships, this must move to URL-path targeting
    // gated on the plugin version.
    'Markdown-Patch-Version': '1',
    Operation: operation,
    'Target-Type': targetType,
    Target: encodeURIComponent(target),
    'Content-Type': isFrontmatterJson ? 'application/json' : 'text/markdown',
  };
  if (targetDelimiter) headers['Target-Delimiter'] = targetDelimiter;
  if (createTargetIfMissing != null) {
    headers['Create-Target-If-Missing'] = String(createTargetIfMissing);
  }
  if (applyIfContentPreexists != null) {
    // THE HEADER THE PLUGIN ACTUALLY READS. Local REST API 4.0.2's PATCH
    // handler does `req.get("Reject-If-Content-Preexists") == "true"` — nothing
    // named `Apply-If-Content-Preexists` exists in its bundle, so the header
    // this router sent under that name was silently dropped for block and
    // frontmatter targets (the heading branch is router-side and honoured the
    // option). Same meaning, inverted spelling: "apply if preexists: false" is
    // "reject if preexists: true". (Fable 5.1 round.)
    headers['Reject-If-Content-Preexists'] = applyIfContentPreexists ? 'false' : 'true';
  }
  if (trimTargetWhitespace != null) {
    headers['Trim-Target-Whitespace'] = String(trimTargetWhitespace);
  }

  const body = isFrontmatterJson ? JSON.stringify(content) : content;

  return request(vault, 'PATCH', `/vault/${encodePath(filePath)}`, {
    headers,
    body,
    json: false,
  });
}

export function searchSimple(vault, query, contextLength = 100) {
  const params = new URLSearchParams({
    query,
    contextLength: String(contextLength),
  });
  return request(vault, 'POST', `/search/simple/?${params.toString()}`);
}

/**
 * Semantic search via the obsidian-mcp-router-bridge plugin's API extension
 * to Local REST API (which registers the /search/smart route).
 *
 * Requires both the `obsidian-mcp-router-bridge` plugin AND the
 * `smart-connections` plugin to be installed and enabled in the target vault.
 * Smart Connections must have indexed the vault (it does so automatically on
 * plugin load).
 *
 * Quirk: the endpoint expects the body as a JSON string in plain text — i.e.
 * Content-Type is text/plain and the body is a stringified JSON object. The
 * handler does its own JSON.parse. Sending Content-Type: application/json
 * with a JSON object directly fails with "must be a string (was an object)".
 */
export function searchSmart(vault, query, filter = {}) {
  const payload = JSON.stringify({ query, filter });
  return request(vault, 'POST', '/search/smart', {
    headers: { 'Content-Type': 'text/plain' },
    body: payload,
  });
}

/**
 * Execute a Templater template against the vault, optionally creating a new
 * note from it. Requires the `templater-obsidian` plugin to be installed.
 *
 * Quirk note: unlike /search/smart (which expects a JSON-string body in
 * text/plain), /templates/execute is validated by a different schema that
 * requires a real JSON object — so we send application/json here.
 */
export function executeTemplate(vault, { name, args = {}, createFile, targetPath } = {}) {
  const payload = { name, arguments: args };
  if (createFile != null) payload.createFile = createFile;
  if (targetPath != null) payload.targetPath = targetPath;
  return request(vault, 'POST', '/templates/execute', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/**
 * Navigate the Obsidian instance serving this vault to a file — and bring its
 * window to the front — by calling the bridge plugin's public `/open` route
 * SERVER-SIDE. No browser is involved: this is the browser-free counterpart to
 * a click-to-open *link*. In clients that proxy link clicks through a browser
 * (notably Claude Desktop's web link handling), a clicked http link always pops
 * a browser tab; calling /open from here (the router process) never does — the
 * bridge does the workspace navigation + focus dance directly.
 *
 * We discard the tiny HTML page /open returns (`json: false` → text, ignored).
 * request() throws a categorized RestApiError on 404 (file not in the vault),
 * connection refused (Obsidian / Local REST API not running), etc.
 *
 * @param {object} vault - registry vault descriptor (uses baseUrl/timeoutMs).
 * @param {string} filePath - vault-relative path of the file to open.
 * @param {object} [opts]
 * @param {string} [opts.anchor] - optional heading to scroll to (emitted as
 *   `?h=`, exactly like click-to-open). Leading `#` optional; empty → ignored.
 * @returns {Promise<{ ok: true, anchor: string|null }>}
 */
export async function openInObsidian(vault, filePath, { anchor } = {}) {
  const cleanAnchor = normalizeAnchor(anchor);
  const encodedPath = encodeVaultPath(filePath);
  const query = cleanAnchor ? `?h=${encodeURIComponent(cleanAnchor)}` : '';
  // The prefix the bridge announced: on Local REST API 5.4.0 `/open/` is not
  // the bridge's (an authenticated GET there finds no route at all).
  const prefix = await resolveVaultOpenPrefix(vault);
  await request(vault, 'GET', `${prefix}${encodedPath}${query}`, { json: false });
  return { ok: true, anchor: cleanAnchor || null };
}

/**
 * The click-to-open prefix this vault's bridge serves (`/mcp-router-bridge/open/`
 * on bridge 0.10.0+, `/open/` before), asked over the vault's own REST channel
 * and cached briefly — see helpers/open-prefix.mjs for the order (`/ping`,
 * then the root's route list, then `/open/`). Never throws.
 *
 * @param {object} vault
 * @returns {Promise<string>}
 */
export function resolveVaultOpenPrefix(vault) {
  return resolveOpenPrefix(vault, {
    fetchPing: (v) => request(v, 'GET', '/ping', { timeoutMs: PREFIX_PROBE_TIMEOUT_MS }),
    fetchRoot: (v) => request(v, 'GET', '/', { timeoutMs: PREFIX_PROBE_TIMEOUT_MS }),
  });
}

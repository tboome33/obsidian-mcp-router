#!/usr/bin/env node
/**
 * session-auto-journal.mjs
 *
 * Multi-event hook that auto-writes one journal file per Claude Code
 * session under `<vault>/wiki-meta/Sessions/` (v0.12.8+; was `wiki/Sessions/`
 * in v0.12.4–v0.12.7). Complements (does NOT replace) the manual `/save`
 * skill: this hook owns the chronological per-session journal AND the
 * auto-append of a 2-line summary to `wiki-meta/journal.md` at SessionEnd;
 * `/save` owns polished, type-classified documents in `wiki/Decisions/`,
 * `wiki/Refs/`, `wiki/Answers/`, etc.
 *
 * Dispatches on `hook_event_name` from the stdin JSON payload:
 *
 *   - SessionStart:      create `<date>-<HHMM>-<workspace-slug>.md` with
 *                        an open frontmatter; record state. THEN self-heal:
 *                        reconcile stale-open journals left by prior crashed
 *                        sessions (a SessionEnd that never fired) — close them
 *                        + backfill their log.md line. The per-session closure
 *                        + log entry therefore no longer depend SOLELY on
 *                        SessionEnd. See `_helpers/session-reconcile.mjs`.
 *   - UserPromptSubmit:  append `## HH:MM — User prompt` + verbatim prompt.
 *                        Captures `firstUserPrompt` (used as "objectif"
 *                        in the log.md entry).
 *   - PostToolUse:       append `### HH:MM — tool: <name>` + concise args
 *                        for write-flavored tools (Write/Edit/Bash/MCP
 *                        write/patch/append). Reads skipped.
 *   - SessionEnd:        append closure marker, update frontmatter
 *                        `status: closed` + `ended-at` + `duration`,
 *                        prepend a heuristic recap section right after
 *                        frontmatter, and append a single 2-line entry
 *                        to `wiki-meta/journal.md` with the format:
 *                          - YYYY-MM-DD HH:MM — session — [[<basename>]] — <obj>
 *                            → <result one-line>
 *                        Idempotent via basename grep. Delete state file.
 *
 * Vault target (per workspace-bound design, picked 2026-05-23):
 *   - cwd-is-vault:    write under `<cwd>/wiki-meta/Sessions/`
 *   - workspace-bound: write under `<associated-vault>/wiki-meta/Sessions/`
 *   - else:            silent exit (the workspace has no associated vault)
 *
 * Version history:
 *   - v0.12.4: introduced (wiki/Sessions/)
 *   - v0.12.5: path-disambiguation convention + PATH RESOLUTION RULES
 *   - v0.12.6: /review+ hardening (8 fixes including filename collision)
 *   - v0.12.8: relocated wiki/Sessions/ → wiki-meta/Sessions/,
 *              + auto-append of 2-line summary to wiki-meta/log.md on SessionEnd
 *   - v0.19.0: SessionStart self-healing reconciliation — orphaned open
 *              journals (SessionEnd never fired) are closed + their log.md
 *              line backfilled on the next session start, via the shared
 *              `_helpers/session-reconcile.mjs` module (also powers
 *              `backfill-log-from-sessions --include-open`).
 *
 * State management: one JSON file per active session at
 * `~/.claude/obsidian-mcp-router/session-journals/<session-id>.json`.
 * Cleaned up on SessionEnd.
 *
 * Privacy: user prompts and tool args are written as typed EXCEPT for
 * secrets, which are masked as `«redacted»` before anything is written
 * (`src/helpers/redact-secrets.mjs`, router v0.100.0+). The original design
 * wrote everything verbatim on the premise "vaults locaux non-syncés
 * extérieurement"; that premise broke once vaults were served from a server
 * and shared over the network, and on 2026-10-04 a session note was found
 * holding a sudo password piped into `sudo -S`. Masking runs BEFORE every
 * truncation (a cut can split the pattern that identifies a secret). A prompt
 * or command longer than CHECK_MAX_CHARS (512 Ki characters) is not read: the
 * journal gets a notice instead. The masking recognises shapes and names, not
 * intent: a session that handles secrets on purpose should still set
 * OBSIDIAN_ROUTER_NO_SESSION_JOURNAL.
 *
 * Wire up in ~/.claude/settings.json:
 *   "SessionStart": [{ "matcher": "startup|resume|clear", "hooks": [
 *     { "type": "command", "command": "node \"<router>/hooks/session-auto-journal.mjs\"" }
 *   ]}],
 *   "UserPromptSubmit": [{ "matcher": "", "hooks": [
 *     { "type": "command", "command": "node \"<router>/hooks/session-auto-journal.mjs\"" }
 *   ]}],
 *   "PostToolUse": [{
 *     "matcher": "Write|Edit|MultiEdit|Bash|mcp__obsidian-router__write_file|mcp__obsidian-router__patch_file|mcp__obsidian-router__append_to_file|mcp__obsidian-router__set_frontmatter|mcp__obsidian-router__merge_frontmatter|mcp__obsidian-router__delete_file|mcp__obsidian-router__move_file",
 *     "hooks": [{ "type": "command", "command": "node \"<router>/hooks/session-auto-journal.mjs\"" }]
 *   }],
 *   "SessionEnd": [{ "matcher": "", "hooks": [
 *     { "type": "command", "command": "node \"<router>/hooks/session-auto-journal.mjs\"" }
 *   ]}]
 *
 * Opt-out per-session: set OBSIDIAN_ROUTER_NO_SESSION_JOURNAL=true.
 *
 * Cross-platform Node (no bash). Silent exit 0 on any failure — never
 * blocks Claude Code.
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  loadWorkspaceDotenv,
  readRouterConfig,
  detectVaultContext,
  hookWriteTier,
  routerConfigUnreadable,
  familyVaultBlocked,
  familyJournalOff,
} from './_helpers/workspace-vault.mjs';
import { reconcileVaultSessions, buildLogLineSummary } from './_helpers/session-reconcile.mjs';
import { isLoggedTool, isRouterWriteTool, routerWriteToolName } from './_helpers/tool-names.mjs';
import { writeTargets } from '../src/helpers/write-targets.mjs';
import { resolveScaffold } from '../src/helpers/wiki-meta-scaffolds.mjs';
import { redactSecrets, redactDeep } from '../src/helpers/redact-secrets.mjs';

// Same truthy vocabulary as check-router-update.mjs and the other hooks.
const TRUTHY = new Set(['true', '1', 'yes', 'on']);

// ---------------------------------------------------------------------------
// State directory
// ---------------------------------------------------------------------------

const STATE_DIR = path.join(
  os.homedir(),
  '.claude',
  'obsidian-mcp-router',
  'session-journals',
);

function stateFilePath(sessionId) {
  // Defensive: sanitize the session_id to avoid path traversal even though
  // Claude Code emits a UUID-like string.
  const safe = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(STATE_DIR, `${safe}.json`);
}

function readState(sessionId) {
  try { return JSON.parse(fs.readFileSync(stateFilePath(sessionId), 'utf8')); }
  catch { return null; }
}

function writeState(state) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(stateFilePath(state.sessionId), JSON.stringify(state, null, 2));
  } catch { /* swallow */ }
}

function deleteState(sessionId) {
  try { fs.unlinkSync(stateFilePath(sessionId)); }
  catch { /* swallow */ }
}

// ---------------------------------------------------------------------------
// Time + slug helpers
// ---------------------------------------------------------------------------

function pad2(n) { return String(n).padStart(2, '0'); }

function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function hhmm(d = new Date()) {
  return `${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

function hhmmColon(d = new Date()) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function workspaceSlug(cwd) {
  // Use the cwd's directory name as the slug. Lowercase + replace
  // non-alphanumeric with `-`. Cap length at 40 to keep filenames sane.
  const base = path.basename(cwd) || 'workspace';
  return base.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'workspace';
}

function humanDuration(startIso, endIso) {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'unknown';
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h${pad2(m)}m`;
}

// ---------------------------------------------------------------------------
// Input parsing
// ---------------------------------------------------------------------------

function readStdinPayload() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    if (!raw) return {};
    return JSON.parse(raw);
  } catch { return {}; }
}

function resolveCwd(payload) {
  if (typeof payload.cwd === 'string' && payload.cwd) return payload.cwd;
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

// ---------------------------------------------------------------------------
// Tool-argument summarization (short, lossy, secrets masked)
// ---------------------------------------------------------------------------
//
// Every free-text value copied from a payload goes through `redactSecrets`
// (or `redactDeep` for an object) BEFORE `truncate`: cutting first could leave
// the start of a password in clear once the pattern around it is gone. A text
// too long to check comes back as a notice; an object is read only as far as
// the 200 characters kept of its JSON (`budget`).

function truncate(s, max) {
  if (s == null) return '';
  const str = String(s);
  if (str.length <= max) return str;
  return str.slice(0, max - 1) + '…';
}

function summarizeToolInput(toolName, input) {
  if (!input || typeof input !== 'object') return '';
  switch (toolName) {
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
      return `file: ${input.file_path || '?'}`;
    case 'Bash':
      return `\`\`\`bash\n${truncate(redactSecrets(input.command || ''), 200)}\n\`\`\``;
    case 'Read':
      return `file: ${input.file_path || '?'}`;
    default:
      // MCP router tools — most have a path or vault+path. Try common keys.
      if (input.path) return `path: ${input.path}${input.vault ? ` (vault: ${input.vault})` : ''}`;
      if (input.target) return `target: ${input.target}`;
      return truncate(JSON.stringify(redactDeep(input, { budget: 200 })), 200);
  }
}

// Tools that get logged in the journal. Reads are intentionally absent
// (too noisy). The PostToolUse hook config also filters at the matcher
// layer; this is the second line of defense.
//
// v0.12.5 (review+ pass 1 fix — codex P2 #2): `execute_template` is a
// router-side write tool when called with `createFile: true` (it can
// materialize a file in the vault). Listing it here so its writes land
// in the journal. The matcher in hooks.example.json was widened to
// match.
// v0.56.0 (Lot 5): the exact-name Set this used to be only recognised the
// `mcp__obsidian-router__*` form, so the journal went blind the moment the
// server was provided by the plugin (`mcp__plugin_obsidian-router_router__*`)
// or reached through MCPHub. Matching moved to hooks/_helpers/tool-names.mjs,
// which matches by suffix and therefore covers every registration form.

// ---------------------------------------------------------------------------
// Journal file creation
// ---------------------------------------------------------------------------

// Quote a frontmatter scalar unless it is unambiguously inert.
//
// THE ONLY UNGUARDED VAULT WRITER (found 2026-09-14, during the invalid-
// frontmatter investigation). Every other place the router emits YAML runs a
// quoting predicate; this one interpolated raw. It survived because Windows
// forbids `:` inside a path segment, so `cwd:` could never produce the `: `
// that YAML reads as a nested mapping — but a POSIX cwd such as
// `/home/x/Project: Alpha` breaks the block outright, and the session journal
// is the one file a user never inspects until they need it. Quoting costs
// nothing and removes the platform dependency.
// SINGLE quotes, not double, and that choice is load-bearing. These very
// fields are read back by `session-reconcile.parseFrontmatter`, which strips
// a surrounding quote pair but does NOT un-escape anything inside it. A
// double-quoted Windows path would therefore be read back with
// its backslashes DOUBLED — the exact defect `digest-generator` documents for
// its own `for:` path field. In YAML single quotes a backslash is a literal
// backslash and the only escape is `''`, so a Windows path round-trips
// byte-for-byte. Newlines collapse to a space: a real newline is legal YAML
// but would split the line under a line-oriented reader.
function yamlScalar(value) {
  const s = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/^[A-Za-z0-9_.\-]+$/.test(s) && !/^(true|false|null|~|yes|no|on|off)$/i.test(s)) return s;
  return `'${s.replace(/'/g, "''")}'`;
}

function buildOpeningContent(state) {
  const fm = [
    '---',
    'type: session',
    `date: ${yamlScalar(state.dateIso)}`,
    `session-id: ${yamlScalar(state.sessionId)}`,
    `workspace: ${yamlScalar(state.workspaceSlug)}`,
    `cwd: ${yamlScalar(state.cwd)}`,
    `started-at: ${yamlScalar(state.startedAt)}`,
    'status: open',
    '---',
    '',
    `# Session ${state.dateIso} ${state.startTime} — ${state.workspaceSlug}`,
    '',
    '> Auto-generated by `session-auto-journal.mjs` (router v0.12.4+). One file per Claude Code session, chronological. Polished documents go elsewhere — see `/save` skill for type-classified output (decisions, references, answers).',
    '',
    '## Chronological log',
    '',
  ].join('\n');
  return fm;
}

// Read only the head of a journal file. A journal can carry ~100 KB of
// verbatim prompt per entry, and all we need is its frontmatter block.
function readHead(absPath, bytes = 4096) {
  let fd;
  try {
    fd = fs.openSync(absPath, 'r');
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

function isOpenJournal(absPath) {
  const head = readHead(absPath);
  if (!head || !head.startsWith('---\n')) return false;
  const end = head.indexOf('\n---', 3);
  if (end === -1) return false; // frontmatter longer than the head slice
  return /^status:[ \t]*open[ \t]*$/m.test(head.slice(4, end));
}

// The filename embeds `HHMM` read at SessionStart, and that same
// basename is the dedup key `appendLogMdEntry` greps for. So the "same
// session_id resolves to the same filename (idempotent on resume)" invariant
// claimed below only ever held WITHIN one clock minute: a resume that lands
// after the minute rolls over (state JSON lost to a crash) used to mint a
// second journal file — and then a second journal.md line — for one session.
// Before minting a new name, reuse an OPEN journal already on disk for this
// (date, workspace, session-id) triple. Only an open one is resumable: a
// closed journal belongs to a finished occurrence, and appending to it would
// corrupt the recap and frontmatter SessionEnd already wrote.
function findResumableJournal(sessionsDir, dateIso, slug, sessionIdShort) {
  const prefix = `${dateIso}-`;
  const suffix = `-${slug}-${sessionIdShort}.md`;
  let names;
  try { names = fs.readdirSync(sessionsDir); }
  catch { return null; }
  const candidates = names
    .filter((n) => {
      if (!n.startsWith(prefix) || !n.endsWith(suffix)) return false;
      if (n.length <= prefix.length + suffix.length) return false;
      // The only variable slot between prefix and suffix is `HHMM`.
      return /^\d{4}$/.test(n.slice(prefix.length, n.length - suffix.length));
    })
    .sort()
    .reverse(); // most recent HHMM first
  for (const name of candidates) {
    const abs = path.join(sessionsDir, name);
    if (isOpenJournal(abs)) return abs;
  }
  return null;
}

// The user narrowed this workspace's PRIMARY (read-only strict, or read-only
// unless asked): the journal is the hook's own write into the vault, with
// no one to ask, so it stops — the one still open included, and the next
// prompt, tool call and closing leave it as it is. Asked of the config as it
// stands NOW, so a tier set mid-session takes effect at the next event.
//
// A CONFIG THAT CANNOT BE READ IS NOT "NO TIER": a journal already open in
// workspace-bound mode took its vault from that config, and the tier lives in
// it — so the journal stops until the config reads again (failing closed, as
// the tier itself does). A journal whose cwd IS the vault never needed the
// config, and cannot be narrowed by it.
//
// THE FAMILY VAULT TOO, on a journal already open: the journal keeps the
// folder it resolved at its first event, and the family vault's activation
// can be withdrawn while the session runs. Its folder is checked against the
// config as it is NOW at every event, closing included; a blocked journal
// stops, it is not moved elsewhere (review, 2026-12-20). An unreadable
// config stops a cwd-is-vault journal as well: it may declare that folder the
// family vault.
//
// AND EVEN WHERE THE FAMILY VAULT IS ACTIVE, the journal is off in it until the
// person turns it on in the Administration tab (familyAccess.sessionJournal,
// the user's decision of 2026-12-23): it copies people's requests into a
// vault several people read. Same rule on an open journal, here, and on a new
// one, in ensureJournalForSession.
function journalBlockedByTier(cwd, state = null) {
  try {
    const cfg = readRouterConfig();
    if (!cfg) {
      if (routerConfigUnreadable()) return !!state;
      return !!state && state.vaultMode !== 'cwd-is-vault';
    }
    // By name AND by folder: the state always holds the folder, so a
    // journal opened under a second name of the family vault stops too.
    if (state && familyVaultBlocked(cfg, cwd, { vaultName: state.vaultSlug || null, dirPath: state.vaultPath || null })) {
      return true;
    }
    if (state && familyJournalOff(cfg, { vaultName: state.vaultSlug || null, dirPath: state.vaultPath || null })) {
      return true;
    }

    return hookWriteTier(cfg, cwd) !== null;
  } catch {
    // The question could not be answered: an open journal waits, a cwd that is
    // the vault included (it may be the family vault).
    return !!state;
  }
}

function ensureJournalForSession(payload) {
  const cwd = resolveCwd(payload);

  // v0.12.5 (review+ pass 2 — Reviewer A + codex pass 2 P3): when Claude
  // Code omits session_id (very rare), use a raw UUID as the fallback.
  // Earlier iterations tried `unknown-${Date.now()}` then
  // `fallback-${randomUUID()}` — both lost entropy at the downstream
  // `slice(0, 8)` because the deterministic prefix consumed the whole
  // window. A raw UUID (no prefix) preserves 32 bits of entropy in the
  // first 8 alphanum chars → fallback sessions can no longer share a
  // filename suffix.
  const sessionId = payload.session_id || randomUUID();

  // Existing state for this session?
  const existing = readState(sessionId);
  if (journalBlockedByTier(cwd, existing)) return null;
  if (existing) return existing;

  loadWorkspaceDotenv(cwd);

  // Opt-out check. Accepts the same truthy vocabulary as every other hook
  // (true / 1 / yes / on) — it used to compare against the exact string
  // 'true', so OBSIDIAN_ROUTER_NO_SESSION_JOURNAL=1 silently kept journaling
  // a user who believed they had turned it off. This hook writes prompts
  // verbatim into the vault, so a half-working opt-out is not acceptable.
  if (TRUTHY.has(String(process.env.OBSIDIAN_ROUTER_NO_SESSION_JOURNAL || '').trim().toLowerCase())) {
    return null;
  }

  const cfg = readRouterConfig();
  const ctx = detectVaultContext(cwd, cfg);
  if (!ctx) return null; // no associated vault — silent skip
  // The family vault takes no journal unless the person turned it on. Nothing
  // is created, and the journal does not go to another vault instead.
  if (familyJournalOff(cfg, { vaultName: ctx.slug || null, dirPath: ctx.vaultPath })) return null;

  const now = new Date();
  const slug = workspaceSlug(cwd);
  const dateIso = isoDate(now);
  const hh = hhmm(now);
  // v0.12.5 (review+ pass 1 fix — codex P2 #1): include a session-id
  // discriminator in the filename so two distinct sessions for the same
  // workspace started within the same minute don't collide on the same
  // journal file. Same session_id resolves to the same filename (idempotent
  // on resume); different session_ids produce different filenames.
  const sessionIdShort = String(sessionId).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'session0';
  const filename = `${dateIso}-${hh}-${slug}-${sessionIdShort}.md`;
  // v0.12.8: Sessions/ now lives under wiki-meta/ (was wiki/ in v0.12.4–v0.12.7).
  // It's an auto-generated scaffold, not user content — consistent with the
  // v0.12.0 separation. Migration of legacy `wiki/Sessions/` is opt-in via
  // `setup-vault.mjs --migrate-sessions-to-wiki-meta`.
  const sessionsDir = path.join(ctx.vaultPath, 'wiki-meta', 'Sessions');

  try { fs.mkdirSync(sessionsDir, { recursive: true }); }
  catch { return null; }

  // Resume an open journal for this session if one exists (see
  // `findResumableJournal`), else mint the current-minute name.
  const journalPath = findResumableJournal(sessionsDir, dateIso, slug, sessionIdShort)
    || path.join(sessionsDir, filename);

  const state = {
    sessionId,
    cwd,
    vaultPath: ctx.vaultPath,
    vaultMode: ctx.mode,
    vaultSlug: ctx.slug,
    workspaceSlug: slug,
    journalPath,
    dateIso,
    startTime: `${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
    startedAt: now.toISOString(),
    counters: { prompts: 0, toolCalls: 0, writes: 0, bash: 0, reads: 0, mcpWrites: 0 },
    files: [],
    bashHighlights: [],
  };

  // If the file already exists (rare: SessionStart with resume + we just
  // didn't have state JSON), don't overwrite. Else create fresh.
  if (!fs.existsSync(journalPath)) {
    try { fs.writeFileSync(journalPath, buildOpeningContent(state), 'utf8'); }
    catch { return null; }
  }

  writeState(state);
  return state;
}

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

function appendToJournal(state, content) {
  try { fs.appendFileSync(state.journalPath, content, 'utf8'); }
  catch { /* swallow */ }
}

function handleSessionStart(payload) {
  // 1. Ensure THIS session's journal exists.
  const state = ensureJournalForSession(payload);
  // 2. Self-heal: reconcile any STALE, non-live open session journals left
  //    behind by prior crashed sessions (a SessionEnd that never fired). This
  //    is the robustness fix for the log.md ↔ Sessions/ desync: per-session
  //    closure + the log.md line no longer depend SOLELY on SessionEnd firing.
  //    Skipped when journaling is opted out or there's no associated vault
  //    (ensureJournalForSession returned null). Best-effort, never blocks.
  if (state) reconcileOrphanSessions(state);
}

// Liveness window (minutes) for reconciliation. An open session whose state
// JSON was touched within this window is treated as possibly concurrent/live
// and left alone (don't clobber a session running in another terminal).
// Override with OBSIDIAN_ROUTER_SESSION_LIVE_WINDOW_MIN.
function resolveLiveWindowMs() {
  const raw = Number(process.env.OBSIDIAN_ROUTER_SESSION_LIVE_WINDOW_MIN);
  const mins = Number.isFinite(raw) && raw > 0 ? raw : 120;
  return mins * 60 * 1000;
}

function reconcileOrphanSessions(state) {
  try {
    reconcileVaultSessions({
      vaultPath: state.vaultPath,
      stateDir: STATE_DIR,
      currentJournalPath: state.journalPath,
      liveWindowMs: resolveLiveWindowMs(),
      marker: `<!-- reconciled ${isoDate()} (no SessionEnd) -->`,
    });
  } catch { /* never block Claude Code */ }
}

// Cap on user-prompt bytes written verbatim to the journal. A user
// pasting a 50 MB log dump into a prompt would otherwise produce a
// journal markdown that Obsidian can't render. Truncating at ~100 KB
// keeps the journal usable while preserving the typical short prompt
// verbatim. The full content is still visible in Claude Code's own
// transcript on disk — the journal is a navigation aid, not the
// source of truth. (review+ pass 1 fix — Reviewer A IMPORTANT #5)
const MAX_PROMPT_BYTES = 100_000;

function handleUserPromptSubmit(payload) {
  const state = ensureJournalForSession(payload);
  if (!state) return;
  // Masked first: both the journal block and the journal.md objective
  // (`firstUserPrompt`) are cut from this string.
  const original = String(payload.prompt || '');
  const promptRaw = redactSecrets(original).trim();
  if (!promptRaw) return;
  const prompt = promptRaw.length > MAX_PROMPT_BYTES
    ? promptRaw.slice(0, MAX_PROMPT_BYTES) +
      `\n\n> [truncated by session-auto-journal — original prompt was ${original.trim().length} chars; full content in Claude Code transcript]\n`
    : promptRaw;

  const time = hhmmColon();
  const block = `\n## ${time} — User prompt\n\n${prompt}\n`;
  appendToJournal(state, block);

  state.counters.prompts = (state.counters.prompts || 0) + 1;
  // v0.12.8: capture the first non-empty user prompt's first line as the
  // session "objectif" — used in the log.md entry composed at SessionEnd.
  // Bounded to ~120 chars so a long prompt doesn't blow the log line.
  if (!state.firstUserPrompt) {
    const firstLine = (promptRaw.split('\n').find((l) => l.trim()) || '').trim();
    if (firstLine) state.firstUserPrompt = truncate(firstLine, 120);
  }
  writeState(state);
}

function handlePostToolUse(payload) {
  const state = ensureJournalForSession(payload);
  if (!state) return;
  const toolName = payload.tool_name || '';
  if (!isLoggedTool(toolName)) return;

  const time = hhmmColon();
  const summary = summarizeToolInput(toolName, payload.tool_input);
  const block = `\n### ${time} — tool: ${toolName}\n${summary}\n`;
  appendToJournal(state, block);

  // Update counters + collect highlights for the recap
  state.counters.toolCalls = (state.counters.toolCalls || 0) + 1;
  if (toolName === 'Write' || toolName === 'Edit' || toolName === 'MultiEdit') {
    state.counters.writes = (state.counters.writes || 0) + 1;
    const fp = payload.tool_input?.file_path;
    if (fp && !state.files.includes(fp)) state.files.push(fp);
  } else if (toolName === 'Bash') {
    state.counters.bash = (state.counters.bash || 0) + 1;
    // Masked before the 80-character cut below; the highlight is copied into
    // the recap and into the journal.md line.
    const cmd = redactSecrets(String(payload.tool_input?.command || '')).trim();
    if (cmd && state.bashHighlights.length < 8) {
      // Keep up to 8 distinct bash commands as recap highlights, first
      // ~80 chars each (enough to recognize the command + first arg).
      const short = truncate(cmd, 80);
      if (!state.bashHighlights.includes(short)) state.bashHighlights.push(short);
    }
  } else if (isRouterWriteTool(toolName)) {
    state.counters.mcpWrites = (state.counters.mcpWrites || 0) + 1;
    // WHICH FILES THIS CALL REALLY WROTE — asked of the one definition,
    // `src/helpers/write-targets.mjs`, instead of guessed from a field list.
    //
    // The line this replaces was `[input.path, input.from, input.to,
    // input.targetPath].filter(Boolean)`, and it carried BOTH of the bugs the
    // shared module was extracted to fix, in the release that fixed them
    // everywhere else:
    //
    //   write_bundle     steps:[{path:'wiki/a.md'}, …]  -> []  the recap's
    //                    "Files touched" was EMPTY for the tool that writes the
    //                    most files at once (and the tool was not even
    //                    recognised as a router write — see ROUTER_WRITE_TOOLS);
    //   execute_template targetPath:'wiki/t.md', no      -> ['wiki/t.md']
    //                    createFile                          reported as touched
    //                                                        when nothing was
    //                                                        written at all.
    //
    // `routerWriteToolName` strips whatever prefix the host imposed
    // (`mcp__plugin_obsidian-router_router__write_bundle` → `write_bundle`),
    // because the table over there is keyed on the bare names the server
    // declares. No `declares` check: a hook has no `inputSchema` in scope, and
    // the table is pinned against the real schemas in
    // `tests/security-invariants.test.mjs`.
    const input = payload.tool_input || {};
    for (const f of writeTargets(routerWriteToolName(toolName), input)) {
      if (!state.files.includes(f)) state.files.push(f);
    }
  }

  writeState(state);
}

function buildRecap(state, endedAt) {
  const c = state.counters || {};
  const totalTools = c.toolCalls || 0;
  const breakdown = [];
  if (c.writes) breakdown.push(`${c.writes} writes`);
  if (c.bash) breakdown.push(`${c.bash} bash`);
  if (c.mcpWrites) breakdown.push(`${c.mcpWrites} mcp writes`);
  const breakdownStr = breakdown.length ? ` (${breakdown.join(', ')})` : '';

  const filesLine = (state.files || []).length
    ? '- **Files touched** (' + state.files.length + '): ' + state.files.slice(0, 15).map((f) => '`' + f + '`').join(', ')
      + (state.files.length > 15 ? ' …' : '')
    : null;

  const bashLine = (state.bashHighlights || []).length
    // Masked again here: a state file written by a hook older than v0.100.0
    // holds the highlights as typed.
    ? '- **Bash highlights**: ' + state.bashHighlights.map((b) => '`' + redactSecrets(b) + '`').join(' · ')
    : null;

  const duration = humanDuration(state.startedAt, endedAt);

  const lines = [
    '',
    '## Recap (auto-generated)',
    '',
    `- **${c.prompts || 0} user prompts** · **${totalTools} tool calls**${breakdownStr}`,
    filesLine,
    bashLine,
    `- **Workspace**: \`${state.workspaceSlug}\` · **Duration**: ${duration}`,
    `- **Vault**: ${state.vaultMode === 'workspace-bound' ? state.vaultSlug : '(cwd-is-vault)'}`,
    '',
    '> Recap heuristique (counts + filesystem activity). Pour un résumé extractif LLM, lance `/save` sur cette session et choisis "polish recap".',
    '',
  ];
  return lines.filter((x) => x !== null).join('\n');
}

function rewriteFrontmatter(state, endedAt) {
  // Update the top frontmatter block: status open → closed, add
  // ended-at + duration. Keep other keys intact. Idempotent.
  let content;
  try { content = fs.readFileSync(state.journalPath, 'utf8'); }
  catch { return; }
  if (!content.startsWith('---\n')) return;
  const end = content.indexOf('\n---\n', 4);
  if (end < 0) return;
  let block = content.slice(4, end);
  // v0.12.5 (review+ pass 1 fix — Reviewer A IMPORTANT #2): if the user
  // (or some other code path) removed the `status:` key, the previous
  // `block.replace(/^status:.*$/m, ...)` was a silent no-op — the
  // journal stayed marked `open` forever. Fall back to appending the
  // key so SessionEnd always lands a `status: closed`.
  if (/^status:/m.test(block)) {
    block = block.replace(/^status:.*$/m, 'status: closed');
  } else {
    block += '\nstatus: closed';
  }
  block = block.replace(/\s*$/, '');
  if (!/^ended-at:/m.test(block)) block += `\nended-at: ${endedAt}`;
  const duration = humanDuration(state.startedAt, endedAt);
  if (!/^duration:/m.test(block)) block += `\nduration: ${duration}`;
  const newContent = '---\n' + block + '\n---\n' + content.slice(end + 5);
  try { fs.writeFileSync(state.journalPath, newContent, 'utf8'); }
  catch { /* swallow */ }
}

function insertRecapAfterFrontmatter(state, recap) {
  let content;
  try { content = fs.readFileSync(state.journalPath, 'utf8'); }
  catch { return; }
  if (!content.startsWith('---\n')) return;
  const end = content.indexOf('\n---\n', 4);
  if (end < 0) return;
  const head = content.slice(0, end + 5); // up to and including the closing `---\n`
  const tail = content.slice(end + 5);
  // Don't double-insert if a Recap section already exists at the top.
  if (tail.startsWith('\n## Recap')) return;
  try { fs.writeFileSync(state.journalPath, head + recap + tail, 'utf8'); }
  catch { /* swallow */ }
}

// v0.12.9 (review+ pass 1 — A1): sanitize a string before insertion as
// the human-readable portion of a log.md entry. Defends against four
// markdown-injection vectors that would corrupt the surrounding bullet:
//   1. `|`        → would break markdown tables (kept from v0.12.8)
//   2. `[[`/`]]` → would create parasitic wikilinks pointing wherever
//   3. `<!--`     → would open an HTML comment hiding subsequent log lines
//   4. leading `- `/`* `/`# `/`> ` → would create a new bullet/heading/quote
//
// Strategy : insert U+200B (zero-width space) between the chars that compose
// each opening token. ZWSP is invisible in Obsidian's rendered preview AND
// in monospace source view, so the displayed text is unchanged for
// well-behaved input but the parser can no longer recognize the token.
function sanitizeForLogEntry(s) {
  if (s == null) return '';
  let out = String(s);
  out = out.replace(/\|/g, '\\|');
  out = out.replace(/\[\[/g, '[​[');
  out = out.replace(/\]\]/g, ']​]');
  out = out.replace(/<!--/g, '<​!--');
  out = out.replace(/-->/g, '-​->');
  // Neutralize a leading markdown structural char (bullet, heading, quote).
  out = out.replace(/^(\s*)([-*#>])/, (_m, ws, ch) => `${ws}\\${ch}`);
  return out;
}

// v0.12.8: the one-line "objectif" + "résultat" summary of the log.md
// auto-append. Since v0.100.0 it is IMPORTED from `_helpers/session-reconcile.mjs`
// (`buildLogLineSummary`): this file kept its own copy, the two drifted, and the
// copy here was the one that did not mask a state file written before v0.100.0.

// v0.12.8: append a 2-line entry to <vault>/wiki-meta/journal.md at SessionEnd
// (`wiki-meta/log.md` before v0.58.0 — still accepted, see
// `wiki-meta-scaffolds.mjs`).
// Format A (Karpathy-strict, validated 2026-05-24):
//   - YYYY-MM-DD HH:MM — session — [[<basename>]] — <objectif>
//     → <résultat one-line>
//
// Idempotent: if a line containing the journal basename already exists in
// the journal, do nothing (prevents dup on accidental re-trigger of
// SessionEnd). Silent skip when the journal is absent — the wiki scaffold
// (`wiki` skill) is responsible for creating it, not this hook.
function appendLogMdEntry(state, endedAt) {
  const resolved = resolveScaffold(state.vaultPath, 'journal', { fs, path });
  if (!resolved) return; /* journal absent — silent skip */
  const logPath = resolved.absPath;
  let existing;
  try { existing = fs.readFileSync(logPath, 'utf8'); }
  catch { return; /* unreadable — silent skip */ }

  // Basename (without .md) used as the wikilink target AND the dedup grep key.
  const basename = path.basename(state.journalPath, '.md');
  if (existing.includes(`[[${basename}]]`)) return; // already logged

  const { objective, result } = buildLogLineSummary(state, endedAt);
  // v0.12.10 (review+ pass 1 — codex P2-2): derive BOTH the date AND the
  // time from the same Date instance (local timezone) so a SessionEnd at
  // 00:30 Europe/Paris doesn't get UTC date 2026-05-24 + local time 00:30
  // = 2026-05-24 00:30 (wrong day, misorders the log vs the journal
  // filename which uses local-time `hhmm`). Both must come from the same
  // wall clock.
  const t = new Date(endedAt);
  const date = `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
  const hhmmStr = `${pad2(t.getHours())}:${pad2(t.getMinutes())}`;

  // v0.12.9 (review+ pass 1 fix — Reviewer A A1): sanitize user-controlled
  // text written into log.md so a prompt containing markdown active syntax
  // can't corrupt the log structure or spawn parasitic wikilinks/comments.
  // Specifically guards against:
  //   - `|`  → breaks markdown tables (was already escaped in v0.12.8)
  //   - `[[X]]` → parasitic wikilinks (insert U+200B zero-width joiner)
  //   - `<!--` / `-->` → opens/closes HTML comments hiding content
  //   - leading `- ` / `* ` / `# ` / `> ` on the first char → creates a
  //     new bullet/heading/quote that breaks the entry's structure
  const safeObjective = sanitizeForLogEntry(objective);
  const safeResult = sanitizeForLogEntry(result);

  const entry = `\n- ${date} ${hhmmStr} — session — [[${basename}]] — ${safeObjective}\n  → ${safeResult}\n`;
  try { fs.appendFileSync(logPath, entry, 'utf8'); }
  catch { /* swallow — never block Claude Code */ }
}

function handleSessionEnd(payload) {
  const sessionId = payload.session_id || '';
  const state = readState(sessionId);
  if (!state) return;
  if (journalBlockedByTier(state.cwd || resolveCwd(payload), state)) {
    // Nothing is written in the vault, but the session is over: its local
    // working state goes too (review, 2026-12-23). The journal file stays open and
    // is closed by a later reconciliation, if the vault takes a journal again.
    deleteState(sessionId);
    return;
  }
  const endedAt = new Date().toISOString();

  // Closing chronological marker
  const time = hhmmColon();
  appendToJournal(state, `\n## ${time} — Session closed\n\nReason: ${payload.reason || 'unknown'}\n`);

  // Heuristic recap inserted at the top (after frontmatter)
  const recap = buildRecap(state, endedAt);
  insertRecapAfterFrontmatter(state, recap);

  // Frontmatter status: closed + ended-at + duration
  rewriteFrontmatter(state, endedAt);

  // v0.12.8: append a single 2-line entry to wiki-meta/journal.md.
  // Idempotent + silent on missing log.md.
  appendLogMdEntry(state, endedAt);

  deleteState(sessionId);
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

function main() {
  const payload = readStdinPayload();
  const event = payload.hook_event_name || '';

  try {
    switch (event) {
      case 'SessionStart':       handleSessionStart(payload); break;
      case 'UserPromptSubmit':   handleUserPromptSubmit(payload); break;
      case 'PostToolUse':        handlePostToolUse(payload); break;
      case 'SessionEnd':         handleSessionEnd(payload); break;
      default:
        // Unknown event — silent no-op so the same script can be wired
        // to additional events later without breaking.
        break;
    }
  } catch { /* never throw — silent best-effort */ }

  process.exit(0);
}

main();

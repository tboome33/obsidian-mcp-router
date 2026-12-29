/**
 * set_auto_enrich_mode — runtime auto-enrichment mode toggle.
 *
 * Auto-enrichment is the wiki tracking layer where Claude proactively
 * suggests saves at three triggers (validation / result / topic-switch).
 * The mode controls how much friction the user sees:
 *
 *   - "ClaudeAsk"  — Claude proposes, user confirms every save (default)
 *   - "Hybrid"     — Auto-save type-safe items (facts, URLs), ask on
 *                    high-stakes (decisions, ADRs, rules, techniques)
 *   - "FullAuto"   — Auto-save everything; audit log + sensitivity filter
 *                    + hard cap (degrades to ClaudeAsk after N saves)
 *   - "off"        — No auto-suggestions; user invokes /save manually
 *
 * Mirrors the lock-mode architecture: state lives on `registry.autoEnrichMode`,
 * persistence is opt-in via `OBSIDIAN_ROUTER_AUTO_ENRICH=<mode>` in
 * `<cwd>/.env` so the mode survives router restarts — with ONE exception,
 * since v0.89.0: "FullAuto" is refused there. The router no longer reads that
 * mode back from a workspace file (accepted option 4 of the decision
 * `liaison-workspace-vault-hors-depot`), so writing it would leave a line the
 * next start-up ignores. The mode still applies to the session; only the write
 * is refused, and the refusal names the two places the router does take it
 * from. The other three modes persist exactly as before.
 *
 * The actual behavior change happens in Claude's reasoning — the mode
 * value is surfaced via `list_vaults` (field `autoEnrichMode`) and the
 * CLAUDE.md consigne at the vault root tells Claude which behavior to
 * apply per mode. The router itself doesn't enforce anything; it just
 * tracks the mode and exposes it.
 */

import path from 'node:path';
import os from 'node:os';
import { upsertDotenvVar, removeDotenvVar } from '../helpers/dotenv-writer.mjs';
import { safeForMessage } from '../helpers/sanitize.mjs';
import { VALID_MODES, canonicalizeMode } from '../helpers/auto-enrich-mode.mjs';

// The vocabulary and its alias table moved to helpers/auto-enrich-mode.mjs so
// that helpers/workspace-dotenv.mjs — which runs before any dependency is
// known to exist, and must therefore not import this file — can ask the SAME
// table whether a value carried by a workspace file means FullAuto. Re-exported
// here because this module has been the import site since v0.8.2; there is one
// definition, and this is a view of it, never a copy.
export { VALID_MODES, canonicalizeMode };

/**
 * The one mode a workspace file may not choose, and the two places it may
 * legitimately come from. Named here so the refusal message, the tool
 * description and the policy module all say the same thing.
 *
 * Accepted option 4 of the decision `liaison-workspace-vault-hors-depot`
 * (maintainer, 2026-09-03): FullAuto is the only mode that turns a file which
 * travels with a cloned repository into standing permission to write into a
 * vault without asking. It keeps both of its honest homes and loses the one
 * that nobody signed for.
 */
export const FILE_REFUSED_MODE = 'FullAuto';
/**
 * Where to put the mode so that it OUTLIVES this session. Both spellings are
 * the same origin — `host`, the environment the router starts in — which is
 * why this constant does not claim to list "the two homes" of the mode: the
 * second home, a call during the session, is precisely the one that does not
 * survive a restart, so naming it in a message about persistence would answer
 * a question nobody asked. The loader's own stderr message names both homes,
 * because there the reader has not asked for persistence at all.
 */
export const MODE_PERSISTENT_HOMES =
  "the MCP host's server declaration (an `env` entry beside the router's command), "
  + 'or the variable in your shell or profile';

/**
 * Set the auto-enrichment mode for the current session.
 *
 * Args:
 *   - mode (required): one of "ClaudeAsk" | "Hybrid" | "FullAuto" | "off".
 *     Case-insensitive — we normalize to the canonical capitalization.
 *   - persist (optional): if true, write OBSIDIAN_ROUTER_AUTO_ENRICH=<mode>
 *     to <cwd>/.env so the mode survives router restarts — "off" included,
 *     written as the literal: a REMOVED line would read as the default
 *     (ClaudeAsk) at the next start and silently bring suggestions back.
 *     Refused for "FullAuto", which no workspace file may set: the mode is
 *     applied to the session anyway and the returned `persistRefused` says
 *     where to set it instead.
 *   - ifMode (optional): refuse, and change nothing, unless this is the mode in
 *     force now.
 *
 * Returns `{ mode, previousMode, persisted, envPath?, persistRefused, message }`.
 */
export async function setAutoEnrichMode(registry, args = {}) {
  const { mode: rawMode, persist } = args;

  if (!rawMode || typeof rawMode !== 'string') {
    throw new Error(
      'set_auto_enrich_mode: missing required argument `mode` (string). ' +
        `Valid modes: ${VALID_MODES.join(', ')}.`,
    );
  }

  // Normalize capitalization. We accept "claudeask" / "CLAUDEASK" / etc.
  // but the canonical stored form is the one in VALID_MODES.
  const mode = canonicalizeMode(rawMode);
  if (!mode) {
    throw new Error(
      // The REJECTED value, so by definition not one of VALID_MODES — i.e.
      // whatever the caller sent. The success path of this tool is sanitized;
      // this refusal was not.
      `set_auto_enrich_mode: invalid mode "${safeForMessage(rawMode, 80)}". ` +
        `Valid modes: ${VALID_MODES.join(', ')}.`,
    );
  }

  // The caller's own precondition, before anything is applied.
  if (args.ifMode !== undefined && (registry.autoEnrichMode ?? 'ClaudeAsk') !== args.ifMode) {
    throw new Error('set_auto_enrich_mode: the mode moved meanwhile, so this change was not made. Nothing was changed.');
  }

  // Apply the mode in-memory BEFORE attempting persistence — even if the
  // .env write fails (homedir refusal below, or filesystem error), the
  // session-local mode takes effect.
  const previousMode = registry.autoEnrichMode;
  registry.autoEnrichMode = mode;
  // Provenance: the mode is now this session's doing, whatever a workspace
  // file said at start-up (decision `liaison-workspace-vault-hors-depot`).
  registry.autoEnrichModeSource = { origin: 'runtime', variable: null };

  let persisted = false;
  let persistError = null;
  let envPath = null;
  // Why the mode was not written to the workspace file, when it was not. Null
  // when it was written, and null when nobody asked for persistence.
  let persistRefused = null;

  // FullAuto is never persisted into a workspace file, because the router no
  // longer READS it from one (accepted option 4 of the decision
  // `liaison-workspace-vault-hors-depot`). Writing a line the next start-up
  // would refuse is not persistence, it is a promise the file cannot keep —
  // so the refusal happens here, at the moment the promise would be made.
  //
  // A STRUCTURED RESULT, not an exception. The homedir refusal below throws,
  // and that shape has a cost: an exception reads as "the call failed", which
  // invites a retry, when in fact the mode IS active for this session and the
  // only thing that did not happen is the file write. The two refusals differ
  // in kind — one is "you are almost certainly in the wrong directory", the
  // other is "this mode does not come from files any more" — and only the
  // second one is a permanent property of the mode, worth reporting calmly.
  if (persist && mode === FILE_REFUSED_MODE) {
    persistRefused = {
      mode,
      variable: 'OBSIDIAN_ROUTER_AUTO_ENRICH',
      reason:
        `"${FILE_REFUSED_MODE}" is never read back from a workspace file, so it is never written to one either. `
        + `The mode IS active for this session — nothing else is needed to use it now. `
        + `To make it survive a restart, set OBSIDIAN_ROUTER_AUTO_ENRICH=${FILE_REFUSED_MODE} in the environment the router starts in: ${MODE_PERSISTENT_HOMES}. `
        + `The other three modes (${VALID_MODES.filter((m) => m !== FILE_REFUSED_MODE).join(', ')}) still persist here as before.`,
    };
  } else if (persist) {
    const cwd = process.cwd();
    // Same homedir refusal as lock_vault: writing OBSIDIAN_ROUTER_AUTO_ENRICH
    // to ~/.env when Claude Code was launched from $HOME is almost always
    // unintended. The session lock IS active either way — refusal only
    // blocks the .env write, not the mode change itself.
    const samePath = (a, b) => {
      const ra = path.resolve(a);
      const rb = path.resolve(b);
      if (process.platform === 'win32') {
        return ra.toLowerCase() === rb.toLowerCase();
      }
      return ra === rb;
    };
    if (samePath(cwd, os.homedir())) {
      throw new Error(
        `set_auto_enrich_mode: refusing to persist OBSIDIAN_ROUTER_AUTO_ENRICH in your home directory (${cwd}/.env). ` +
          `That's almost always unintended — Claude Code was launched from your home rather than a project folder. ` +
          `Either: (a) re-run set_auto_enrich_mode from a real project directory, OR (b) set OBSIDIAN_ROUTER_AUTO_ENRICH=${mode} manually in your shell profile (.bashrc / PowerShell $PROFILE) for true machine-wide persistence. ` +
          `The in-memory mode IS active for this session.`,
      );
    }
    envPath = path.join(cwd, '.env');
    // Always write the literal mode value, including "off". Earlier we
    // tried "remove the line entirely" as a clever shortcut for "off
    // persisted", but that was buggy: startup interprets a missing env
    // var as the default ("ClaudeAsk"), so a user who explicitly chose
    // "off" for a sensitive/debug vault would silently get auto-suggestions
    // back after the next restart. The honest persistence is to write
    // the literal — `validateAutoEnrichMode("off")` recognizes it cleanly
    // via canonicalizeMode and the boot path keeps the user's intent.
    // THE MODE IS ALREADY IN FORCE when this write runs: a file the process
    // cannot write (read-only checkout, a lock another process held) must
    // not turn an applied mode into a failed call. Reported instead — the
    // same rule the lock tool and the refusal follow. (Codex, round on 1fad78c.)
    try {
      await upsertDotenvVar(envPath, 'OBSIDIAN_ROUTER_AUTO_ENRICH', mode);
      persisted = true;
    } catch (err) {
      // A value the shared validator refuses is a broken input, not a
      // half-state: it fails the call, as lock_vault's does. (The mode is a
      // canonical word here, so this branch is a rule kept for symmetry.)
      if (err?.name === 'DotenvValueError') throw err;
      persistError = safeForMessage(err?.message || String(err), 160);
    }
  }

  return ({
    mode,
    previousMode: previousMode ?? null,
    persisted,
    envPath: persisted ? envPath : undefined,
    // Present (an object) only when persistence was ASKED FOR and refused.
    // Null both when it succeeded and when it was never requested, so a caller
    // can branch on it without also having to check `persist`.
    persistRefused,
    // Why the write FAILED when it was attempted and allowed — a message,
    // never a throw: the mode itself is in force for the session.
    persistError,
    message:
      `Auto-enrichment mode set to "${mode}". ` +
      (persisted
        ? `OBSIDIAN_ROUTER_AUTO_ENRICH=${mode} written to ${envPath} — mode survives restart.`
        : persistRefused
          ? `Not persisted: ${persistRefused.reason}`
          : persistError
            ? `The mode is active for this session, but OBSIDIAN_ROUTER_AUTO_ENRICH could NOT be written to ${envPath} (${persistError}) — it will not survive a restart. Fix the file and run set_auto_enrich_mode again with persist:true.`
          // The advice has to match the mode. Telling a FullAuto caller to
          // "use persist:true" would send them at the one path that now
          // refuses — advice guaranteed to fail, which is worse than none.
          : mode === FILE_REFUSED_MODE
            ? `Mode is volatile (this session only). "${FILE_REFUSED_MODE}" is not written to a workspace .env — to make it survive a restart, set OBSIDIAN_ROUTER_AUTO_ENRICH=${FILE_REFUSED_MODE} in the environment the router starts in: ${MODE_PERSISTENT_HOMES}.`
            : `Mode is volatile (this session only). Use persist:true to make it survive restarts.`),
  });
}

// The dotenv writer this file used to fork from lock.mjs ("the cost of
// duplication is lower than the cost of a new shared module that two tools
// depend on") lives in helpers/dotenv-writer.mjs since a THIRD tool needed it.
// The upsert updates the FIRST occurrence: the reader's "parent wins" rule
// means the first line to APPLY is the one that takes effect — with one
// exception since v0.89.0, a FullAuto line is refused and skipped, so a later
// line for the same key can be the one that applies. Rewriting the first
// occurrence keeps the file coherent for the next start-up either way.

// Exported for tests only. `canonicalizeMode` and `VALID_MODES` are re-exported
// at the top of this file from helpers/auto-enrich-mode.mjs, where they now
// live — don't add them here too.
export const _internals = { upsertDotenvVar, removeDotenvVar };

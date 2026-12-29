/**
 * lock_vault / unlock_vaults — runtime isolation toggle.
 *
 * "Lock mode" restricts the router to a single vault for the duration of
 * a session. Useful when you want to:
 *   - Prevent accidental writes to the wrong vault (safety)
 *   - Route a shared Claude install per-user (Donald's session locks
 *     to "donald", Mitch's locks to "mitch")
 *   - Focus a long session on one vault and reject cross-vault drift
 *
 * Lock state is stored as `registry.lockedVault` (mutated in-place by
 * these handlers). The actual enforcement happens via an
 * `applyLockGuard()` monkey-patch on `registry.resolveVault` (see
 * src/index.mjs) plus explicit checks in fan-out tools (search,
 * search_smart) for `vault: "*"`.
 *
 * Persistence: `persist: true` records `locked: true` on this workspace's
 * BINDING, in the user's own router config — that is what a restart reads.
 * It also writes `OBSIDIAN_ROUTER_LOCKED=<vault>` into `<cwd>/.env`, but only
 * as a portable hint for another machine: since the binding registry landed,
 * a lock named by a project file is reported and NOT applied at start-up, so
 * the dotenv line alone no longer survives anything. The result's `persisted`
 * means "will survive a restart" and is therefore false whenever the config
 * could not be written, with `hintWritten` reporting the dotenv half
 * separately.
 */

import path from 'node:path';
import os from 'node:os';
import fsSync from 'node:fs';
import { upsertDotenvVar, removeDotenvVar } from '../helpers/dotenv-writer.mjs';
import { assertDotenvScalar } from '../helpers/dotenv-scalar.mjs';
import { safeForMessage } from '../helpers/sanitize.mjs';
import { hiddenRegistryName } from '../helpers/family-access.mjs';
import { _internals as registryInternals } from '../registry.mjs';
import {
  updateConfigBindings,
  FAMILY_BINDING_CODE,
  withBinding,
  readBinding,
  readRefusals,
  refreshRegistryBindingHint,
  rawBindingEntry,
  bindingIncoherences,
  bindingRepairFor,
  hiddenBindingName,
  BINDING_REPAIR_REQUIRED_CODE,
  NEVER_MEMBERSHIP_CODE,
  registryIncoherences,
  registryFactsFor,
  unresolvedSecondaryFacts,
  describeUnresolvedSecondaries,
  writerBindableNames,
  authoritativeLockedVault,
  assertBindingAsRead,
  BINDING_MOVED_CODE,
} from '../helpers/workspace-bindings.mjs';
import {
  disabledVaultNames,
  disabledSinceStart,
  DISABLED_SINCE_START,
} from '../helpers/vault-slug.mjs';
import {
  isVaultReachable,
  isPromotionOfLockedSecondaryOnDisk,
  isPromotionOfPausedSecondaryOnDisk,
  pausedSecondaryPromotionError,
  unreachableReason,
  lockedSecondaryPromotionError,
  PROMOTION_REFUSED_CODE,
} from '../helpers/vault-reach.mjs';

/**
 * The refusal both the preflight (live registry) and the in-lock check (the
 * file) speak — ONE sentence, so the two cannot drift apart.
 */
const { resolveDefaultVaultWithSource } = registryInternals;

const promotionRefusal = (vault) =>
  `lock_vault: "${vault}" is an alsoLocked SECONDARY of this workspace, and persist:true would `
  + 'record it as the workspace\'s PRIMARY — lifting that hard read-only tier from the conversation. '
  + 'Lock without persist (the lock stays for this session only), edit `alsoLocked` in config.json '
  + 'if this workspace is meant to maintain that vault, or clear the binding first.';

/** The condition is on what the config holds: a volatile lock writes nothing there. */
function conditionNeedsPersist(tool, { persist, ifBindingDigest }) {
  if (ifBindingDigest !== undefined && persist !== true) {
    throw new Error(`${tool}: \`ifBindingDigest\` is a condition on the recorded binding, so it goes with persist: true. Nothing was changed.`);
  }
}

// A call made on a condition is either done on the entry it names or not made
// at all: where the config could not be read or written, nobody compared.
const CONDITION_UNCHECKED_CODE = 'ECONDITIONUNCHECKED';
function conditionUnchecked(tool, why = 'your router config could not be read or written') {
  const err = new Error(`${tool}: ${why}, so \`ifBindingDigest\` was not checked. Nothing was changed: neither the lock in force, nor your config, nor the .env.`);
  err.code = CONDITION_UNCHECKED_CODE;
  return err;
}

/**
 * Lock the router to a single vault.
 *
 * Args:
 *   - vault (required): name of the vault to lock to.
 *   - persist (optional): if true, write OBSIDIAN_ROUTER_LOCKED=<vault>
 *     into <cwd>/.env so the lock survives router restarts.
 *   - ifBindingDigest (optional, with persist): lock only if this workspace's
 *     binding entry is still the one with that digest.
 */
export async function lockVault(registry, args = {}) {
  const { vault, persist, ifBindingDigest } = args;
  conditionNeedsPersist('lock_vault', args);

  if (!vault || typeof vault !== 'string') {
    throw new Error(
      'lock_vault: missing required argument `vault` (string). Pass the name of the vault to lock to (see list_vaults).',
    );
  }

  // Verify the target is a real, active vault. Locking to a disabled or
  // unknown vault would brick every tool call until unlock.
  const isHidden = hiddenRegistryName(vault, registry);
  const target = registry.vaults.find((v) => v.name === vault);
  if (!target || isHidden) {
    // Without an inactive family vault: an error is read like any answer.
    const known = registry.vaults.filter((v) => !hiddenRegistryName(v.name, registry))
      .map((v) => v.name).join(', ') || '(none)';
    // A VAULT THE LOADER SKIPPED AS DISABLED is not "not in the active set"
    // for the reader: the loader said why (Codex, round 16, R103). AND THE
    // FILE AS IT IS NOW DECIDES, through the same function `resolveVault` and
    // `list_vaults` ask — round 16 added this sentence and left it on the
    // start-up verdict alone, so a vault re-enabled under `--no-watch` was
    // allowed by two doors and "remove it from `disabledVaults` first" by
    // this one (Codex, round 17).
    const verdict = isHidden ? null : disabledSinceStart(registry, vault, fsSync.readFileSync);
    throw new Error(
      verdict === DISABLED_SINCE_START.STILL
        ? `lock_vault: cannot lock to "${vault}" — it is DISABLED by \`disabledVaults\` in the config file, so this `
          + 'session did not load it. Remove it from `disabledVaults` first, then restart, then lock. '
          + `Known vaults: ${known}.`
        : verdict === DISABLED_SINCE_START.REENABLED
          ? `lock_vault: cannot lock to "${vault}" — it was DISABLED by \`disabledVaults\` when this session started, `
            + 'so it was not loaded; the config file no longer disables it. Restart the session (or wait for '
            + `hot-reload) to load it, then lock. Known vaults: ${known}.`
          : verdict === DISABLED_SINCE_START.UNVERIFIED
            ? `lock_vault: cannot lock to "${vault}" — it was DISABLED by \`disabledVaults\` when this session `
              + 'started, so it was not loaded. The config file could not be read just now, so whether it still '
              + `disables it is unverified: check \`disabledVaults\` in it, then restart. Known vaults: ${known}.`
            : `lock_vault: cannot lock to "${vault}" — not in the active vault set. Known vaults: ${known}.`,
    );
  }
  // Same reasoning, one guard further: applyLockGuard() (src/index.mjs) makes
  // EVERY subsequent resolveVault() call — including calls that omit `vault`
  // — resolve `registry.lockedVault` specifically. Once vaultReach:
  // "declared" is active, resolveVault() refuses a vault this workspace
  // cannot reach, so locking to one it does not yet reach would brick every
  // tool call exactly as the comment above warns against for a disabled or
  // unknown vault — just one guard later, and previously unchecked here.
  if (!isVaultReachable(vault, registry)) {
    throw new Error(
      `lock_vault: cannot lock to "${vault}" — ` + unreachableReason(vault, registry,
        'it is registered but not reachable from this workspace ' +
        '(vaultReach: "declared" is active, and this workspace\'s binding does not name it, nor is it in ' +
        '`openVaults`). Locking to it would refuse every subsequent call until unlock. Bind this workspace ' +
        'to it with confirm_workspace_binding first, or add it to `openVaults` in config.json.'),
    );
  }

  // A PERSISTED lock rewrites the binding with the locked vault as PRIMARY
  // (`recordLockInBinding` below) — and a primary is never under a write
  // tier. So `lock_vault({ vault: S, persist: true })` on an `alsoLocked`
  // secondary S was a one-call way past "no exceptions", through a tool whose
  // whole purpose is to RESTRICT the session (review round 3). Refused
  // before anything is applied, in-memory lock included, so the refusal
  // leaves no half-state behind. A volatile lock to S stays allowed: it
  // does not touch the binding, S stays a locked secondary, and every write
  // routed to it is still refused by the gate.
  // NO IN-MEMORY PREFLIGHT HERE EITHER (round 13). It answered from this
  // session's copy of the binding, which a sibling can have outgrown, and a
  // preflight that refuses decides: a strict tier the file no longer held
  // refused a valid persisted lock. `recordLockInBinding` asks the FILE
  // inside the config lock, and its refusal takes the in-memory lock back
  // (see the catch below), so no half-state is left either way.

  // A NAME THAT CANNOT BE PERSISTED IS REFUSED BEFORE ANYTHING IS APPLIED.
  // The value check used to live only around the `.env` write, at the END of
  // the persist path: a vault named `safe\nINJECTED=false` had the in-memory
  // lock applied and the binding recorded with `locked: true` before the
  // writer refused it, and the call then threw — a failed call that had
  // locked the session and written the config. Round on faf5b4b (Codex,
  // gpt-6-astra), which is also where the previous round's claim "a broken
  // input is not a half-state" was measured false. Asking the same shared
  // validator here, in the same breath as the promotion refusal, is what
  // makes that claim true.
  if (persist) assertDotenvScalar(vault, 'OBSIDIAN_ROUTER_LOCKED', path.join(process.cwd(), '.env'));

  // Apply the lock state BEFORE attempting persistence — even if the
  // persist write fails (refused below, or filesystem error), the
  // in-memory lock takes effect. The user can still re-run with persist
  // pointing at a sensible directory. What it was before is kept for the
  // ONE refusal that must leave no half-state: the promotion check, asked
  // again of the file inside the config lock (see below).
  const before = { lockedVault: registry.lockedVault, lockSource: registry.lockSource };
  registry.lockedVault = vault;
  // Provenance: from here on the lock is this session's doing, whatever a
  // workspace file said at start-up (decision `liaison-workspace-vault-hors-depot`).
  registry.lockSource = { origin: 'runtime', variable: null };

  let hintWritten = false;
  let hintError = null;
  let envPath = null;
  let bindingRecorded = null;
  if (persist) {
    const cwd = process.cwd();
    // Refuse to write a `.env` at the user's home directory. That's
    // almost always a mistake (Claude Code launched from `~`) and
    // creating ~/.env silently would surprise the user. The proper
    // place for a global lock is `~/.claude/...` config or a real
    // project directory.
    //
    // Case-folding caveat: Windows paths are case-insensitive (NTFS),
    // so `C:\Users\Alice` and `C:\Users\alice` resolve to the same
    // directory. We normalize case on Windows before comparison so a
    // mixed-case cwd doesn't bypass the refusal.
    const samePath = (a, b) => {
      const ra = path.resolve(a);
      const rb = path.resolve(b);
      if (process.platform === 'win32') {
        return ra.toLowerCase() === rb.toLowerCase();
      }
      return ra === rb;
    };
    if (samePath(cwd, os.homedir())) {
      if (ifBindingDigest !== undefined) {
        // Asked on a condition nobody compared: nothing is left of it.
        registry.lockedVault = before.lockedVault;
        registry.lockSource = before.lockSource;
        throw conditionUnchecked('lock_vault', 'this session was started from your home directory, where no lock is recorded');
      }
      throw new Error(
        `lock_vault: refusing to persist OBSIDIAN_ROUTER_LOCKED in your home directory (${cwd}/.env). ` +
          `That's almost always unintended — Claude Code was launched from your home rather than a project folder. ` +
          `Either: (a) run \`lock_vault\` again from a real project directory, OR (b) set OBSIDIAN_ROUTER_LOCKED=${vault} manually in your shell profile (.bashrc / PowerShell $PROFILE) for true machine-wide persistence. ` +
          `The in-memory lock IS active for this session.`,
      );
    }
    envPath = path.join(cwd, '.env');
    // THE BINDING FIRST, THE PORTABLE HINT SECOND. Persisting a lock is an
    // explicit act of the user saying "this workspace goes with this vault,
    // permanently" — which is exactly a confirmation, so since v0.90.0 it is
    // recorded in the user's OWN config; the dotenv line stays as the portable
    // hint for the next machine. Best effort: a config this process cannot
    // write must not undo a lock that is already in force.
    //
    // The binding is also the half that can REFUSE: the promotion check above
    // was asked of the live registry, and `recordLockInBinding` asks it again
    // of the file, inside the config lock — a sibling session may have marked
    // this vault a strict secondary of this workspace in between (under
    // `--no-watch` the live copy never learns). The hint used to be written
    // FIRST, which would have left `OBSIDIAN_ROUTER_LOCKED=<vault>` in the
    // workspace file for a lock the config then refused to record. (Codex,
    // round on fd9e1cd.)
    try {
      bindingRecorded = recordLockInBinding(registry, cwd, vault, { ifBindingDigest });
      if (bindingRecorded === null && ifBindingDigest !== undefined) throw conditionUnchecked('lock_vault');
    } catch (err) {
      if (err?.code !== BINDING_MOVED_CODE && err?.code !== CONDITION_UNCHECKED_CODE && err?.code !== PROMOTION_REFUSED_CODE && err?.code !== BINDING_REPAIR_REQUIRED_CODE
        && err?.code !== FAMILY_BINDING_CODE && err?.code !== NEVER_MEMBERSHIP_CODE) throw err;
      // The preflight promised "no half-state", and the stale path keeps that
      // promise by hand: the in-memory lock applied above is taken back, so a
      // refused persist:true does not degrade into a volatile lock the user
      // did not ask for. The same for a binding that needs repairing first.
      registry.lockedVault = before.lockedVault;
      registry.lockSource = before.lockSource;
      throw err;
    }
    // A LOCK THAT WAS RECORDED IS THE BINDING'S LOCK, and its source says so.
    // Left as 'runtime', `confirm_workspace_binding({ clear: true })` — which
    // releases a lock by asking who imposed it — kept the session locked after
    // removing the very binding that held the lock, while answering "all
    // registered vaults are available again"; the next start then disagreed
    // with the session. Found in the sixth review, 2026-09-04.
    if (bindingRecorded) registry.lockSource = { origin: 'binding', variable: null };
    // THE BINDING IS ALREADY RECORDED when this write runs, and the lock is in
    // force in memory. A file the process cannot write — a read-only checkout,
    // a lock another process held past the wait — must not turn that into a
    // failed call: the first version let the error escape raw, and the caller
    // saw a failure for a lock that was persisted. Reported instead, the way
    // `unlock_vaults` and the refusal already do. (Codex, round on 1fad78c.)
    try {
      await upsertDotenvVar(envPath, 'OBSIDIAN_ROUTER_LOCKED', vault);
      hintWritten = true;
    } catch (err) {
      // A VALUE the shared validator refuses is the caller's input being
      // broken (a name carrying a newline would write extra lines): that is
      // not a half-state to report, it is a call to fail — the security pin
      // in tests/security-invariants.test.mjs holds this tool to it. Only the
      // FILE's failures (unwritable, symlinked, held by another process) are
      // reported. The refusal that matters happens BEFORE anything is applied
      // (see `assertDotenvScalar` above); this branch is the backstop that
      // keeps a validator refusal from ever being reported as an I/O failure.
      if (err?.name === 'DotenvValueError') throw err;
      hintError = safeForMessage(err?.message || String(err), 160);
    }
  }

  // `persisted` MEANS "WILL SURVIVE A RESTART", and since v0.90.0 only the
  // binding does that. The workspace `.env` line is still written — it is the
  // portable hint that lets the next machine PROPOSE this lock — but a lock a
  // project file names is no longer imposed on start-up, so reporting the
  // dotenv write as persistence would promise something that has stopped being
  // true. The Codex review of 2026-09-03 flagged the older mismatch (a
  // `persisted: true` that meant "the .env, at least"); closing the gate that
  // same day turned it from misleading into false.
  const persisted = bindingRecorded !== null;
  // WHAT THIS LOCK CARRIED OVER AS A SECONDARY THAT THIS SESSION CANNOT
  // RESOLVE — the previous primary, typically, when the file dropped or
  // disabled it. Kept by the round-13 rule; unsaid until round 15 (O2).
  // Same sentence as the confirmation tool's success.
  const carriedFacts = bindingRecorded?.carriedFacts ?? [];
  const carriedNote = describeUnresolvedSecondaries(carriedFacts, { locked: true });
  // WHAT THIS SESSION HAS NOT LOADED, measured against its catalogue — the
  // same question the confirmation tool asks. Derived from the facts it
  // counted a disabled secondary this session still holds (Codex, round 16).
  const notLoadedHere = (bindingRecorded?.also ?? []).filter((n) => !registry.vaults.some((v) => v.name === n));
  const hintFailed = hintError
    ? ` OBSIDIAN_ROUTER_LOCKED could NOT be written to ${envPath} (${hintError}) — the portable hint for another machine is missing, nothing else.`
    : '';
  return ({
    locked: true,
    vault,
    persisted,
    // The portable hint, reported separately from the thing that persists.
    hintWritten,
    // Why it is missing when it is — a message, never a throw, because the
    // lock is already in force and (when the config could be written) already
    // recorded. Null when written, or never attempted.
    hintError,
    envPath: hintWritten ? envPath : undefined,
    // What was recorded in the user's own config, or null when nothing was
    // (no persist asked, or a config that could not be written).
    bindingRecorded: bindingRecorded
      ? { vault: bindingRecorded.vault, locked: bindingRecorded.locked, also: bindingRecorded.also }
      : bindingRecorded,
    // Secondaries the recorded binding declares that this session cannot
    // resolve (kept, not added — see the message). Empty in the ordinary case.
    notLoadedHere,
    message:
      `Router locked to "${vault}". ` +
      (persisted
        ? 'The workspace is bound to it in your own router config, so the lock survives a restart'
          + (hintWritten ? `, and OBSIDIAN_ROUTER_LOCKED=${vault} was written to ${envPath} as a portable hint for another machine.` : `.${hintFailed}`)
          + carriedNote
        : hintWritten
          ? `OBSIDIAN_ROUTER_LOCKED=${vault} was written to ${envPath}, but your router config could NOT be written`
            + ' — so this lock does NOT survive a restart: a lock named only by a project file is no longer'
            + ' applied at start-up. Fix the config permissions and run lock_vault again.'
          : hintError
            ? `Your router config could NOT be written, and neither could the .env hint.${hintFailed} This lock is volatile (this session only); fix the permissions and run lock_vault again.`
            : 'Lock is volatile (this session only). Use persist:true to make it survive restarts.'),
  });
}

/**
 * Unlock the router (clear the active lock).
 *
 * Args:
 *   - persist (optional): if true, ALSO remove the
 *     OBSIDIAN_ROUTER_LOCKED line from <cwd>/.env so the unlock
 *     survives a restart. If false (default), only the in-memory lock
 *     is cleared — a persisted .env entry would re-lock at next startup.
 */
export async function unlockVaults(registry, args = {}) {
  const { persist, ifBindingDigest } = args;
  conditionNeedsPersist('unlock_vaults', args);

  const oldSource = registry.lockSource;
  const wasLocked = registry.lockedVault;
  // WHO IMPOSED IT, read before it is cleared. A lock the HOST set
  // (`OBSIDIAN_ROUTER_LOCKED` in the MCP declaration or the launching shell)
  // is re-imposed at every start whatever this tool writes: the config cannot
  // lift it, and the message used to promise "it will not come back on
  // restart" regardless. Found in the sixth review, 2026-09-04.
  // ASKED OF THE HOST'S OWN DECLARATION, NOT ONLY OF THE LOCK'S PROVENANCE.
  // `adoptRouting` sets the source to `binding` when a confirmed binding
  // carries `locked: true` (and a volatile unlock sets it to `unset`), so a
  // host lock the binding had been shadowing read as "no host lock" here,
  // `persisted: true`, "will not come back on restart" — and the next start
  // re-imposed it from the environment. (Codex, rounds 14 and 15, O1.) The
  // variable itself is what re-imposes, so the variable is what is asked.
  // AND THE HOST CANDIDATE IS VALIDATED AS START-UP VALIDATES IT: a variable
  // naming a vault this session does not know, or one this workspace cannot
  // reach, is rejected at start-up and re-imposes nothing (round 16 — the
  // round-15 line read the variable's presence as a lock to come).
  // AND IT IS ASKED AFTER THE BINDING IS ADOPTED, NOT BEFORE. `isVaultReachable`
  // answers from this workspace's BINDING, and `recordLockInBinding` below can
  // adopt a sibling's — so a candidate unreachable under the old binding and
  // reachable under the new one was judged on the binding this call was about
  // to replace, and the answer went out as "will not come back on restart"
  // for a lock the next start re-imposes. Evaluated at each use, after the
  // write. (Codex, round 17, D.)
  const hostCandidate = authoritativeLockedVault();
  const hostWouldApply = () => Boolean(hostCandidate)
    && (registry.vaults || []).some((v) => v.name === hostCandidate)
    && isVaultReachable(hostCandidate, registry);
  const liftedCameFromHost = registry.lockSource?.origin === 'host';
  // WHICH OF THE THREE ORIGINS THE LIFTED LOCK HAD. Round 16 split the host
  // message in two on `liftedCameFromHost` alone, so everything that was not
  // the host was called "the binding" — including a `lock_vault` call made in
  // this session, whose origin is `runtime`. (Codex, round 17.)
  const liftedCameFromBinding = registry.lockSource?.origin === 'binding';
  registry.lockedVault = null;
  registry.lockSource = { origin: 'unset', variable: null };

  let persistRemoved = false;
  let bindingLifted = false;
  let envPath = null;
  if (persist) {
    envPath = path.join(process.cwd(), '.env');
    // Symmetrical with `lock_vault --persist`: lift the lock in the user's own
    // config too, or a restart would re-lock from the binding even after the
    // dotenv line is gone. It does NOT remove the binding — the workspace still
    // goes with its vault, it is simply no longer restricted to it. Best effort,
    // and before the throwing branch below so an unwritable config cannot mask
    // the dotenv failure, which is the one that actually re-locks on restart.
    try {
      bindingLifted = recordLockInBinding(registry, process.cwd(), null, { ifBindingDigest }) !== null;
      if (!bindingLifted && ifBindingDigest !== undefined) throw conditionUnchecked('unlock_vaults');
    } catch (err) {
      // A protected binding, one that moved, or a call on a condition that was not met or not checked, refuses the whole call: the lock in force stays.
      if (err?.code === FAMILY_BINDING_CODE || ifBindingDigest !== undefined) {
        registry.lockedVault = wasLocked;
        registry.lockSource = oldSource;
        throw err;
      }
      if (err?.code !== BINDING_REPAIR_REQUIRED_CODE) throw err;
      const recorded = err.recordedLock ?? wasLocked;
      const relock = hiddenRegistryName(recorded, registry) ? '' : ` — to "${safeForMessage(recorded, 80)}"`;
      // The in-memory lock IS already cleared above; the recorded one is
      // not, on purpose, and the router WILL re-lock from it on restart until
      // the entry is repaired. Said in full, the dotenv line left alone.
      // THE REPAIR KEEPS THE LOCK. The spelled call carries `locked: true`
      // (the entry as written has it), so a successful repair re-applies the
      // binding lock in this session at once — "until the binding is
      // repaired" was the wrong condition. (Codex, round 13.)
      throw new Error(
        `unlock_vaults: in-memory lock cleared for this session, but ${err.message.replace(/^unlock_vaults --persist: /, '')} `
        // TO THE PRIMARY THE REPAIR NAMES, not unconditionally to the one
        // recorded today: a repair whose diagnostic hands out the placeholder
        // ends with whichever primary the user chooses, and the lock follows
        // it. (Codex, round 14 — the round-13 sentence promised the old name.)
        + `The router WILL re-lock${relock} at the next restart `
        + 'if the entry is left as it is, and in this session as soon as the repair spelled above succeeds, to '
        + 'the PRIMARY THAT REPAIR NAMES (the same vault, or the one you choose in place of the placeholder), '
        + 'because that repair KEEPS the lock (locked: true). After repairing, run unlock_vaults({ persist: true }) '
        + 'again to lift it.',
      );
    }
    try {
      persistRemoved = await removeDotenvVar(envPath, 'OBSIDIAN_ROUTER_LOCKED');
    } catch (err) {
      // The in-memory lock IS already cleared above. Surface the
      // partial-success state explicitly.
      //
      // WHAT ACTUALLY RE-LOCKS ON RESTART IS THE BINDING, not the dotenv line.
      // Since v0.90.0 a lock named only by a project file is refused at
      // start-up, so a leftover `.env` line is now inert — and telling the
      // user to go and delete it would send them to fix the harmless half
      // while the real one (a binding whose lock could not be lifted) went
      // unmentioned. The two cases are reported separately for that reason.
      throw new Error(
        `unlock_vaults: in-memory lock cleared, but failed to remove `
        + `OBSIDIAN_ROUTER_LOCKED from ${envPath} (${err.message}). `
        + (bindingLifted
          ? (liftedCameFromHost || hostWouldApply()
            ? 'No lock is recorded for this workspace in your router config any more, but the host declares one '
              + '(OBSIDIAN_ROUTER_LOCKED in your MCP declaration or your shell) and it comes back at the next '
              + 'start — for as long as that variable is set and the vault it names is loaded and reachable '
              + 'then; the leftover line is only a stale hint for another machine.'
            : 'No lock is recorded for this workspace in your router config, so the router will NOT '
              + 're-lock; the leftover line is only a stale hint for another machine — remove it when convenient.')
          : `Your router config could ALSO not be written, so if a lock is recorded there the router WILL re-lock to `
            + `"${wasLocked}" on next restart. Fix the config permissions and run unlock_vaults again.`),
      );
    }
  }

  // Asked HERE, so the answer rests on the binding this call leaves behind.
  const hostReimposes = liftedCameFromHost || hostWouldApply();

  return ({
    locked: false,
    wasLocked: wasLocked || null,
    // `persisted` MEANS THE SAME THING ON BOTH TOOLS: "this survives a
    // restart". It used to be `persist === true` here — a report of what the
    // CALLER ASKED FOR, not of what happened — so an unlock on an unwritable
    // config returned `persisted: true` beside `bindingLifted: false`, two
    // fields of one response contradicting each other while the binding stayed
    // locked and came back at the next start. Asymmetry between `lock_vault`
    // and `unlock_vaults` on a field of the same name was the part that made
    // it hard to see. (Codex, round 5.)
    // And never true for a host lock: nothing this tool writes outlives the
    // host's own declaration.
    persisted: persist === true && bindingLifted && !hostReimposes,
    envPath: persist ? envPath : undefined,
    persistRemoved,
    // Whether the lock was lifted where it actually persists.
    bindingLifted,
    // Whether the host's own OBSIDIAN_ROUTER_LOCKED re-imposes the lock at the
    // next start, which no persist can prevent.
    hostReimposes,
    message:
      wasLocked
        ? `Router unlocked from "${wasLocked}".` +
          (persist
            ? (hostReimposes
              // WHICH lock the host holds: the one just lifted, or one a
              // binding lock had shadowed (round 16 — "this lock came from
              // the host" named a binding lock).
              ? (liftedCameFromHost
                ? ` This lock came from the host — OBSIDIAN_ROUTER_LOCKED in your MCP declaration or your shell —`
                  + ' and the router config cannot lift that: it comes back at the next start, for as long as that'
                  + ' variable is set and the vault it names is loaded and reachable then.'
                : ` The lock just lifted came from ${liftedCameFromBinding ? 'the binding' : 'this session (lock_vault)'},`
                  + ' but the host also declares one — OBSIDIAN_ROUTER_LOCKED='
                  + `${safeForMessage(hostCandidate, 80)} in your MCP declaration or your shell — which the router config`
                  + ' cannot lift: it comes back at the next start, for as long as that variable is set and the vault'
                  + ' it names is loaded and reachable then.')
              : bindingLifted
              // True also when the workspace had no recorded lock at all —
              // "no lock is recorded" is the fact the user needs, and it is
              // the same fact in both cases.
              ? ' No lock is recorded for this workspace in your router config any more,'
                + ' so it will not come back on restart.'
              : ' Your router config could NOT be written — if a lock was recorded there,'
                + ' it will come back on restart.')
              + (persistRemoved
                // BY KEY, WHATEVER IT NAMED: after a repair that chose another
                // primary, the line still named the old one (Codex, round 15).
                ? ` The OBSIDIAN_ROUTER_LOCKED line was also removed from ${envPath} (whatever vault it named).`
                : ` No OBSIDIAN_ROUTER_LOCKED line found in ${envPath} — already absent.`)
            // A volatile unlock leaves whatever is recorded in the config
            // untouched, and THAT is what re-locks. A leftover `.env` line no
            // longer does anything on its own.
            : (hostReimposes
              ? (liftedCameFromHost
                ? ' In-memory only; this lock came from the host (OBSIDIAN_ROUTER_LOCKED in your MCP'
                  + ' declaration or your shell) and comes back on restart while that variable is set.'
                // SAME SPLIT AS THE PERSIST BRANCH (round 17): everything
                // that is not the host is not "the host".
                : ` In-memory only; the lock just lifted came from ${liftedCameFromBinding ? 'the binding' : 'this session'},`
                  + ' and the host declares one too (OBSIDIAN_ROUTER_LOCKED), which comes back on restart while that'
                  + ' variable is set.')
              : ' In-memory only; a lock recorded in your router config will come back on restart.'
                + ' Use persist:true to lift it there too.'))
        : 'Router was not locked. No-op.',
  });
}

// ---------------------------------------------------------------------------
// .env mutation helpers — line-oriented, preserve other lines verbatim
// ---------------------------------------------------------------------------

// `upsertDotenvVar` / `removeDotenvVar` used to live here (and a fork of them
// in auto-enrich.mjs). They moved to helpers/dotenv-writer.mjs the day a third
// caller arrived — `confirm_workspace_binding({ refuse })` — and are still
// re-exported through `_internals` below for the tests that reach them here.

// Exported for tests only.
/**
 * Record (or lift) the lock on this workspace's binding, in the user's own
 * config.
 *
 * RETURNS: the binding's state when the operation succeeded — INCLUDING the
 * case where there was nothing to lift, which is a success and reports
 * `{ vault: null, locked: false, also: [] }` for a workspace with no binding.
 * `null` means one thing only: the config could not be written, so a lock
 * recorded there may still be in force. The caller turns that distinction into
 * `bindingLifted`, and `skills/unlock` tells Claude what each value means — an
 * earlier version returned `null` for both and had the skill announce a lock
 * that had never existed.
 *
 * BEST EFFORT BY DESIGN. The lock itself is already in force in memory and
 * already written to the workspace file by the time this runs; a config the
 * process cannot write must not turn a successful lock into a failed tool
 * call. The caller reports what happened instead.
 *
 * When `locked` is true and the workspace has no binding yet, one is CREATED:
 * persisting a lock is the user saying "this workspace goes with this vault,
 * permanently", which is a confirmation in everything but name.
 *
 * NOTHING IS LOST WHEN THE LOCK NAMES ANOTHER VAULT. The first version wrote
 * `also: existing.vault === vault ? existing.also : []`, so locking a
 * workspace bound to A (with B also bound) onto C left `{ vault: C, also: [] }`
 * — A and B silently gone, while the comment above the line claimed a lock
 * "does not change which OTHER vaults this workspace is bound to". Measured on
 * 2026-09-03. The locked vault does become the PRIMARY, because that is what
 * the user just said this workspace goes with; the previous primary and every
 * secondary move into `also`, where they stay bound — and addressable by name
 * again once the lock is lifted; while it holds, the guard answers for the
 * primary alone.
 *
 * @param {object} registry
 * @param {string} cwd
 * @param {string|null} vault the vault to lock to, or null to lift the lock
 * @returns {{ vault: string|null, locked: boolean, also: string[] }|null}
 */
function recordLockInBinding(registry, cwd, vault, { ifBindingDigest, ...seams } = {}) {
  if (!registry?.configPath) return null;
  try {
    let wrote = false;
    // The secondaries this lock carries over that this session cannot resolve
    // (round 15); read inside the lock, reported on the result.
    let carriedFacts = [];
    const next = updateConfigBindings(registry.configPath, (cfg) => {
      // READ INSIDE THE LOCK. Everything this transform decides — which
      // secondaries survive, whose confirmation this was — is derived from
      // the binding as it is NOW, not from a copy read before the lock was
      // taken. That was the shape of the merge review's BLOCKER.
      assertBindingAsRead(cfg, cwd, ifBindingDigest, vault ? 'lock_vault' : 'unlock_vaults');
      const existing = readBinding(cfg, cwd);
      if (vault) {
        // AN ENTRY THE ROUTER CANNOT READ AS WRITTEN IS NOT REBUILT FROM
        // NOTHING. With `existing` null and a hand-edited entry that still
        // carries secondaries and tiers, the persist below would have written
        // `{ vault, also: [] }` over them — a lock erasing declarations it was
        // never asked about. Same rule as the proposal and the acceptance:
        // repair first, and the refusal spells out what to re-pass. Only the
        // null case: a coherent binding is carried over below, as before.
        // (Codex, round 10, angle B.)
        // ANY incoherent entry, not only one whose repaired reading is null:
        // round 10 guarded the null case and a persisted lock to a NEW
        // primary over `{ vault, also: ["a","a"], alsoLocked: ["a"] }` still
        // added a role on top of an entry to repair, normalising it in
        // passing. (Codex, round 11.) Repair first, then lock.
        {
          const raw = rawBindingEntry(cfg, cwd);
          const incoherences = bindingIncoherences(raw);
          if (incoherences.length) {
            // THE REGISTRY FACTS TOO — this is the third door that spells a
            // repair, and round 11 left it spelling `vault: "ghost"`. (Codex,
            // round 12.)
            incoherences.push(...registryIncoherences(raw, registryFactsFor(cfg, registry.vaults)));
            const err = new Error(
              'lock_vault --persist: the lock was NOT recorded and NO BINDING WAS WRITTEN; the lock in force '
              + 'before this call, if any, stays as it was. '
              + bindingRepairFor(cfg, cwd, raw, incoherences),
            );
            // Coded, so the catch below lets it through as a refusal on
            // purpose instead of folding it into "the config could not be
            // written" — which would ALSO have left the in-memory lock in
            // place as a volatile lock nobody asked for.
            err.code = BINDING_REPAIR_REQUIRED_CODE;
            throw err;
          }
        }
        // ASKED AGAIN, OF THE FILE. `lockVault`'s preflight asked
        // `isPromotionOfLockedSecondary` of the live registry; between that
        // answer and this lock a sibling session may have recorded `vault` as
        // a strict secondary of this very workspace, and the `keep` filter
        // below would have read that fresh tier and dropped it as "no longer
        // a secondary" — the promotion the preflight exists to refuse, through
        // the re-read meant to make the write safe. (Codex, round on fd9e1cd.)
        if (isPromotionOfLockedSecondaryOnDisk(vault, existing, cfg)) {
          throw lockedSecondaryPromotionError(promotionRefusal(vault));
        }
        if (isPromotionOfPausedSecondaryOnDisk(vault, existing)) {
          throw pausedSecondaryPromotionError('lock_vault', vault);
        }
        // THE NAME THIS LOCK RECORDS AS PRIMARY MUST BE ONE A BINDING MAY
        // NAME — the writer's rule, asked of the FILE inside the lock. Round
        // 13: the confirmation tool got that rule in round 12 and this writer
        // did not, so `lock_vault --persist old` over a coherent entry wrote a
        // primary the file no longer listed, and the next start found no such
        // vault. The secondaries carried over are kept, not added (the same
        // keep-not-add rule as the confirmation tool).
        if (!writerBindableNames(cfg, registry.vaults).has(vault)) {
          // TWO CAUSES, TWO REMEDIES: "register it, then lock again" sent the
          // owner of a DISABLED vault to re-register it, for an exclusion no
          // registration lifts (Codex, round 15).
          const off = disabledVaultNames(cfg).has(vault);
          const err = new Error(
            off
              ? `lock_vault --persist: "${safeForMessage(vault, 80)}" is DISABLED by \`disabledVaults\` in the config `
                + 'file, so it cannot be recorded as this workspace\'s primary. The lock was NOT recorded and NO '
                + 'BINDING WAS WRITTEN; the lock in force before this call, if any, stays as it was. Registering '
                + 'it again or restarting lifts nothing: remove it from `disabledVaults` first, then lock again.'
              : `lock_vault --persist: "${safeForMessage(vault, 80)}" is not a vault the config file registers (or `
                + 'only this session\'s environment provided it and it has since gone), so it cannot be recorded '
                + 'as this workspace\'s primary. The lock was NOT recorded and NO BINDING WAS WRITTEN; the lock in '
                + 'force before this call, if any, stays as it was. Register it (setup-vault, or remoteVaults), '
                + 'then lock again.',
          );
          err.code = BINDING_REPAIR_REQUIRED_CODE;
          throw err;
        }
        wrote = true;
        // The previous primary and its secondaries, minus the new primary.
        // `withBinding` drops the primary from `also` itself; the filter here
        // is what keeps the ORDER meaningful (previous primary first).
        const carried = existing
          ? [existing.vault, ...existing.also].filter((n) => n !== vault)
          : [];
        // WHAT THIS LOCK CARRIES OVER THAT THIS SESSION CANNOT RESOLVE — the
        // previous primary in particular, which becomes a secondary by this
        // call even when the file dropped or disabled it (kept, by the
        // round-13 rule; never named, until round 15). Read here, inside the
        // lock, for the sentence `lockVault` adds to its success.
        carriedFacts = unresolvedSecondaryFacts({ vault, also: carried.filter((n) => !hiddenBindingName(cfg, cwd, n)) }, registryFactsFor(cfg, registry.vaults));
        // The tier of each secondary that STAYS a secondary survives; the
        // previous primary joins `also` with no tier (soft), like any newly
        // declared secondary. Same rule as confirm_workspace_binding.
        const keep = (list) => (existing && Array.isArray(list) ? list.filter((n) => carried.includes(n)) : []);
        return withBinding(cfg, cwd, {
          vault,
          also: carried,
          locked: true,
          alsoLocked: keep(existing?.alsoLocked),
          alsoWritable: keep(existing?.alsoWritable),
          // AN EXPLICIT LOCK IS A CONFIRMATION, so it replaces `migration`.
          // Keeping it meant the briefing went on saying "NOBODY CONFIRMED
          // THIS BINDING" after the user had locked the workspace by hand —
          // an accusation the user's own action had already answered. A real
          // confirmation (`tool`, `attach`) is not overwritten: it is not
          // this lock's place to claim it.
          confirmedVia: existing && existing.confirmedVia !== 'migration'
            ? existing.confirmedVia
            : 'lock',
          confirmedAt: existing?.confirmedAt || undefined,
        });
      }
      // Lifting a lock never removes the binding — the workspace still goes
      // with its vault, it is simply no longer restricted to it. With no
      // binding at all there is nothing to lift, and the config is returned
      // untouched rather than rewritten to the same bytes.
      if (!existing || !existing.locked) return cfg;
      // THE SAME DISCIPLINE ON THE WAY OUT. Lifting a persisted lock rewrites
      // the whole entry through `withBinding`, which normalises — so lifting
      // a lock recorded on an incoherent entry repaired that entry in silence
      // while the lock path refused to touch it (Codex, round 12). Refused,
      // coded, with the repair spelled out; `unlockVaults` says what that
      // leaves in force.
      {
        const raw = rawBindingEntry(cfg, cwd);
        const incoherences = bindingIncoherences(raw);
        if (incoherences.length) {
          incoherences.push(...registryIncoherences(raw, registryFactsFor(cfg, registry.vaults)));
          const err = new Error(
            `unlock_vaults --persist: the lock recorded on the binding`
            + `${hiddenBindingName(cfg, cwd, existing.vault) ? '' : ` (to "${safeForMessage(existing.vault, 80)}")`} `
            + `was NOT lifted and NO BINDING WAS WRITTEN. ${bindingRepairFor(cfg, cwd, raw, incoherences)}`,
          );
          err.code = BINDING_REPAIR_REQUIRED_CODE;
          // WHAT THE FILE WILL RE-LOCK TO — the binding's primary, not
          // whatever this session happened to hold in memory. (Codex, round
          // 13: the message named `wasLocked`, which could be another vault,
          // or null.)
          err.recordedLock = existing.vault;
          throw err;
        }
      }
      wrote = true;
      return withBinding(cfg, cwd, { ...existing, locked: false });
    }, seams);
    // NOT-WRITING IS A SUCCESS ON THE LIFT PATH, and the difference matters to
    // the sentence the user reads. `null` from this function means "the config
    // could not be written, a recorded lock may still be there"; a workspace
    // with no binding, or one already unlocked, has nothing to lift and the
    // honest report is that no lock will come back. The first version returned
    // `null` for both, and `skills/unlock` told Claude to say the lock was
    // still recorded — for a workspace that never had one.
    // ONE PLACE APPLIES THE RESULT TO THE LIVE REGISTRY, for both paths. The
    // first version of the no-write branch refreshed `workspaceBinding` and
    // the hint but not `defaultVault`, so an `unlock_vaults --persist` that
    // found the disk binding already pointing elsewhere adopted that binding
    // while still routing unqualified calls to the vault this session had
    // started on — a registry contradicting itself, and writes landing in the
    // vault the user had moved away from. A repair that reaches only one of
    // two exit paths is the shape this repository keeps rediscovering.
    // (Codex, round 5.)
    const b = readBinding(next, cwd);
    // THE LIVE REGISTRY LEARNS WHAT THE FILE NOW SAYS. Without this,
    // `list_vaults` kept reporting the binding as it was at start-up —
    // `locked: false` right after a persistent lock, `locked: true` right
    // after a persistent unlock — indefinitely under `--no-watch`. Codex
    // round 2, 2026-09-03. The registry object is the same one the server
    // holds, so this is the in-session half of the write.
    // ONLY A CALL THAT WROTE ADOPTS THE BINDING — and with it the default, so
    // the two never move apart. Both halves of that rule were learned the hard
    // way, one lot apart:
    //
    //   - An earlier round made BOTH exit paths adopt, because a no-write
    //     `unlock_vaults --persist` that found the disk binding pointing
    //     elsewhere adopted the binding and left the default behind: a
    //     registry contradicting itself. Correct diagnosis, and the fix
    //     matched the halves.
    //   - The binding lot's seventh round showed the pair should not move at
    //     all when nothing was written. `registry.workspaceBinding` is what
    //     `isVaultReachable` consults on every call, so adopting a sibling's
    //     binding from a call that changed nothing silently changes which
    //     vaults answer. Moving neither keeps the halves matched AND leaves a
    //     no-op a no-op.
    //
    // The REFUSALS are different, and are adopted either way: nothing routes
    // by them, and a refusal recorded elsewhere must be honoured on sight.
    registry.workspaceRefusals = readRefusals(next, cwd);
    // AN UNRESOLVABLE PRIMARY DECIDES NOTHING, the same rule the binding tool
    // learned in the same round: a sibling can register a vault AND bind to it
    // while this session runs, and under `--no-watch` that name is one this
    // catalogue has never heard of.
    // A WRITE IS ADOPTED, AND THE CASCADE KEEPS THE PAIR COHERENT. Two rounds
    // got this wrong in opposite directions, which is worth spelling out
    // because the second correction looked like the safe one.
    //
    //   Round 7 gated the DEFAULT on "can this session resolve the primary"
    //   and adopted the binding anyway: the default ended up undeclared by
    //   the binding in force, and every unqualified call failed.
    //
    //   Round 8 gated BOTH on it. That produced something worse and quieter:
    //   a write this session REFUSED TO APPLY. Record `sci` as a locked
    //   secondary while a sibling's primary is unknown here, and the tier is
    //   written, reported as in force, and NOT applied — this session keeps an
    //   older binding in which `sci` may still be writable. A restriction the
    //   user asked for, confirmed to them, and silently not applied.
    //
    // The write is the user's instruction and the file is the truth, so it is
    // always adopted. What the primary's resolvability decides is the DEFAULT,
    // and that question already has one answer in this repository: the real
    // cascade. It returns the binding's primary when that resolves, and falls
    // through to whatever is reachable — or to nothing — when it does not.
    // Coherent either way, with no second implementation of "which vault is
    // the default". (Codex, round nine, both passes.)
    if (wrote) {
      registry.workspaceBinding = b;
      const again = resolveDefaultVaultWithSource({
        vaults: registry.vaults || [],
        binding: b,
        reach: registry,
      });
      registry.defaultVault = again.name;
      registry.defaultVaultSource = { origin: again.origin, variable: again.variable };
    }
    // The hint is a statement ABOUT the binding, so it is re-read whenever the
    // binding changes.
    refreshRegistryBindingHint(registry);
    if (b) return { vault: b.vault, locked: b.locked, also: b.also.filter((n) => !hiddenBindingName(next, cwd, n)), carriedFacts };
    // NO BINDING, AND WHICH OPERATION THIS WAS DECIDES THE ANSWER. Lifting a
    // lock on a workspace that has none is a SUCCESS — there is nothing to
    // lift and nothing will come back — and `unlock_vaults` turns it into
    // `bindingLifted: true`. Locking that produced no binding is a failure,
    // because a lock was asked for and is not recorded anywhere. Collapsing
    // the two into `null` had `skills/unlock` announce a lock that had never
    // existed; unifying the two exit paths above brought the collapse back for
    // twenty minutes, which is why it is written out here rather than left to
    // the shape of the code.
    return vault ? null : { vault: null, locked: false, also: [] };
  } catch (err) {
    // A REFUSED PROMOTION IS NOT A WRITE THAT FAILED. Everything else this
    // best-effort writer meets — a config it cannot read, a lock it cannot
    // take — is `null`, "the config could not be written, fix it and retry";
    // sending the user to fix permissions on a file that refused on purpose
    // would be the wrong sentence. The code on the error is the difference.
    // A "never" search scope refusing a new primary is refused on purpose
    // too: same path, the rollback above runs (Codex, review round 12).
    if (err?.code === PROMOTION_REFUSED_CODE || err?.code === BINDING_REPAIR_REQUIRED_CODE
      || err?.code === FAMILY_BINDING_CODE || err?.code === NEVER_MEMBERSHIP_CODE
      || err?.code === BINDING_MOVED_CODE) throw err;
    return null;
  }
}

export const _internals = { upsertDotenvVar, removeDotenvVar, recordLockInBinding };

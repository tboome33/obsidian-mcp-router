/**
 * set_secondary_vault_mode — record, for THIS workspace, the write tier of
 * one of its SECONDARY (`also`) vaults.
 *
 * The conversational half of decision `portee-et-mode-ecriture-des-vaults`
 * §2: when the user asks to configure the secondary vaults, those
 * vaults that answer are detected and bound, then
 * for EACH one the user is asked which of three modes it gets. This tool
 * records one answer. The three modes, in the user's own words:
 *
 *   - `locked`   — lecture seule stricte : refused unconditionally, no
 *                  write-call override, no direct promotion to primary while
 *                  listed. This tool can change a binding-local tier; clearing
 *                  the binding also removes its local tiers.
 *   - `soft`     — lecture seule, écriture possible sur demande : refused
 *                  unless the write carries `confirmSecondaryWrite: true`,
 *                  which the model may only set after asking the user.
 *                  The default of every secondary; recording it EXPLICITLY
 *                  is how a vault leaves the other two modes.
 *   - `writable` — lecture-écriture automatique : no friction.
 *
 * And, orthogonal to the three (v0.107.0), `paused`: the vault stays a
 * secondary with its tier, and is unreachable from this workspace until
 * `paused: false` — the vault panel's ■ and ▶. Recorded in `alsoPaused` on
 * the same binding record, so the pause and the tier are one atomic write
 * and resuming cannot lose the tier (Codex, review of v0.107.0).
 *
 * ---------------------------------------------------------------------------
 * WHERE THE ANSWER LIVES
 * ---------------------------------------------------------------------------
 * On the BINDING RECORD of this workspace, in the user's own router config
 * (`workspaceBindings.<canonical cwd>.alsoLocked` / `.alsoWritable`), through
 * `updateConfigBindings` — the ONE writer of that section, with its
 * inter-process lock and atomic write. Per workspace, because that is what
 * the user described: the same reference base can be strict in a project
 * that only consults it and read-write in the one that maintains it (where
 * it is the PRIMARY, and this tool does not apply at all).
 *
 * The decision page first described these as GLOBAL config lists; those
 * still work (`alsoWriteTierFor` reads both, locked anywhere wins). This
 * tool never touches them — a vault the global list locks stays locked
 * whatever is recorded here, and the result says so.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT WILL NOT DO
 * ---------------------------------------------------------------------------
 *   - Bind anything. The vault must already be a secondary of this
 *     workspace's binding (`confirm_workspace_binding({ vault, also })`).
 *     A tool that both binds and qualifies would be a tool that binds a
 *     vault the user never named, by accident, while answering a question
 *     about another one.
 *   - Qualify the PRIMARY. It is always read-write, by the decision.
 *   - Act on a workspace with no binding, or on another workspace than the
 *     current one — same reasons as `confirm_workspace_binding`.
 */

import fs from 'node:fs';
import { writeFileAtomicSync } from '../helpers/write-file-atomic.mjs';
import { safeForMessage } from '../helpers/sanitize.mjs';
import {
  readBinding,
  readRefusals,
  withBinding,
  canonicalWorkspaceKey,
  updateConfigBindings,
  refreshRegistryBindingHint,
  rawBindingEntry,
  bindingIncoherences,
  hiddenBindingName,
  registryIncoherences,
  registryFactsFor,
  bindingRepairFor,
  BINDING_REPAIR_REQUIRED_CODE,
  assertBindingAsRead,
} from '../helpers/workspace-bindings.mjs';
import { isGatedDeployment, gatedDeploymentRefusal } from '../helpers/workspace-dotenv.mjs';
import { alsoLockedEntries, alsoWritableEntries } from '../helpers/vault-slug.mjs';
import { _internals as registryInternals } from '../registry.mjs';
import { _internals as bindingInternals } from './workspace-binding.mjs';

const { resolveDefaultVaultWithSource } = registryInternals;

export const TOOL_NAME = 'set_secondary_vault_mode';

/** The closed vocabulary of a secondary's write tier. */
export const SECONDARY_MODES = Object.freeze(['locked', 'soft', 'writable']);

const MODE_WORDS = Object.freeze({
  locked: 'read-only, strict (no override, no promotion)',
  soft: 'read-only, with a per-write override once the user has said yes in the conversation',
  writable: 'read-write, no friction',
});

export const TOOL_DEFINITION = {
  name: TOOL_NAME,
  description:
    'Record, for the CURRENT workspace, the write tier of one of its SECONDARY vaults (a vault in the binding\'s `also`). '
    + 'Three modes: "locked" = read-only, strict — every write is refused, confirmSecondaryWrite is ignored, and the '
    + 'vault cannot be promoted to primary from the conversation; "soft" = read-only with a per-write override — a write '
    + 'is refused unless it carries confirmSecondaryWrite: true, which you may set ONLY after asking the user and getting '
    + 'their explicit yes (this is the default of every secondary); "writable" = read-write, no friction. Recorded on '
    + 'this workspace\'s binding in the user\'s own router config, so the same vault can be strict in one project and '
    + 'writable in another. The vault must ALREADY be a secondary of this workspace (confirm_workspace_binding with '
    + '`also`) — this never binds. It never qualifies the primary, which is always read-write. Call it once per '
    + 'secondary, with the mode the user chose; the "configure-secondary-vaults" skill is the guided conversation '
    + 'that detects the open vaults and asks the question for each. Not available on a gated deployment '
    + '(OBSIDIAN_ROUTER_READONLY / ALLOWED_VAULTS / USER_ID): the workspace there is the server\'s own directory, '
    + 'shared by every caller, so one caller would be opening a vault for writing on behalf of all of them. '
    + '`paused: true` PAUSES the secondary instead (or as well): it stays in the binding with its tier, and nothing '
    + 'reads or writes it from this workspace until `paused: false` — only on the user\'s say-so, in both directions.',
  inputSchema: {
    type: 'object',
    properties: {
      vault: {
        type: 'string',
        description: 'A secondary vault of this workspace — a name from the binding\'s `also` (see list_vaults → workspaceBinding.also).',
      },
      mode: {
        type: 'string',
        enum: [...SECONDARY_MODES],
        description: '"locked" | "soft" | "writable" — see the tool description for what each means.',
      },
      paused: {
        type: 'boolean',
        description: 'true pauses this secondary for this workspace (unreachable, tier kept); false resumes it. '
          + 'Give `mode`, `paused`, or both.',
      },
      ifBindingDigest: {
        type: 'string',
        description: 'Precondition: list_vaults → workspaceBindingOnFile.digest. The change is recorded only if this workspace\'s binding entry is still the one with that digest; otherwise the call is refused and nothing is written.',
      },
      ifTier: {
        type: 'string',
        enum: [...SECONDARY_MODES],
        description: 'Precondition: the write tier that must be in force for this vault once the call is done, the lists kept for the whole computer (alsoLocked, alsoWritable) counted. Otherwise the call is refused and nothing is written. Pass the tier the user was told.',
      },
    },
    required: ['vault'],
    additionalProperties: false,
  },
};

/**
 * Which mode a normalised binding currently records for `vault`.
 * @param {{ alsoLocked?: string[], alsoWritable?: string[] }} binding
 * @param {string} vault
 */
function recordedMode(binding, vault) {
  if (Array.isArray(binding?.alsoLocked) && binding.alsoLocked.includes(vault)) return 'locked';
  if (Array.isArray(binding?.alsoWritable) && binding.alsoWritable.includes(vault)) return 'writable';
  return 'soft';
}

/**
 * Record the write tier of `args.vault` for the current workspace.
 *
 * @param {object} registry the live registry — the binding is read from it and updated on it
 * @param {{ vault?: string, mode?: string }} args
 * @param {{ cwd?: string, readFile?: Function, writeFile?: Function }} [seams] test seams
 */
export async function setSecondaryVaultMode(registry, args = {}, seams = {}) {
  const {
    cwd = process.cwd(),
    readFile = (p) => fs.readFileSync(p, 'utf8'),
    writeFile = (p, c) => writeFileAtomicSync(p, c),
  } = seams;

  const configPath = registry?.configPath;
  if (!configPath) {
    throw new Error('set_secondary_vault_mode: the router has no config path — nothing to record the mode into.');
  }
  const key = canonicalWorkspaceKey(cwd);
  if (!key) {
    throw new Error('set_secondary_vault_mode: no usable working directory, so there is no workspace whose secondary to qualify.');
  }

  // NOT ON A GATED DEPLOYMENT — the same rule, and the same sentence, as
  // `confirm_workspace_binding`. This tool writes a write TIER onto the
  // server's own workspace binding, in the config every tenant shares: one
  // caller could open a vault for writing on behalf of all of them, which is
  // the opposite of what the tier exists for. Closed in Phase 6.
  if (isGatedDeployment()) {
    throw gatedDeploymentRefusal('set_secondary_vault_mode', "a secondary's write tier");
  }

  const vault = args.vault;
  if (typeof vault !== 'string' || vault.trim() === '') {
    throw new Error('set_secondary_vault_mode: `vault` is required — a secondary vault of this workspace (see list_vaults → workspaceBinding.also).');
  }
  const pausedArg = args.paused;
  if (pausedArg !== undefined && typeof pausedArg !== 'boolean') {
    throw new Error('set_secondary_vault_mode: `paused` must be true or false.');
  }
  if (args.mode === undefined && pausedArg === undefined) {
    throw new Error('set_secondary_vault_mode: give `mode` ("locked" | "soft" | "writable"), `paused` (true | false), or both.');
  }
  const modeGiven = args.mode !== undefined;
  const mode = typeof args.mode === 'string' ? args.mode.trim().toLowerCase() : args.mode;
  if (modeGiven && !SECONDARY_MODES.includes(mode)) {
    throw new Error(
      `set_secondary_vault_mode: \`mode\` must be one of ${SECONDARY_MODES.map((m) => `"${m}"`).join(', ')} `
      + `(got ${safeForMessage(JSON.stringify(args.mode), 60)}).`,
    );
  }

  if (args.ifTier !== undefined && !SECONDARY_MODES.includes(args.ifTier)) {
    throw new Error(`set_secondary_vault_mode: \`ifTier\` must be one of ${SECONDARY_MODES.map((m) => `"${m}"`).join(', ')}.`);
  }

  // EVERY ACCEPTANCE OR REFUSAL IS DECIDED INSIDE THE CONFIG LOCK, against the
  // file as it is — never against `registry.workspaceBinding`, which is what
  // this process loaded (or last wrote) and which another session may have
  // overtaken since: process A still holds `ref` as its primary while B has
  // re-bound the workspace onto `notes` with `ref` as a secondary, and A's
  // answer about `ref` must be recorded, not refused on A's stale copy. The
  // first version asked the live copy first, "for a message that names what
  // this session sees" — and refused on it. (Codex, round on fd9e1cd.) The
  // live registry LEARNS from the file afterwards, below.
  const shown = safeForMessage(vault, 80);
  const io = { readFile, writeFile };
  let previousMode = null;
  let previousPaused = null;
  // The mode this call ends with: the one given, or the one recorded.
  let finalMode = null;
  // Whether the transform actually changed anything. Read after the lock to
  // decide if this session's ROUTING may move — see the block below.
  let wrote = false;
  const next = updateConfigBindings(configPath, (cfg) => {
    assertBindingAsRead(cfg, cwd, args.ifBindingDigest, 'set_secondary_vault_mode');
    const existing = readBinding(cfg, cwd);
    if (!existing) {
      throw new Error(
        'set_secondary_vault_mode: this workspace has no binding in the router config'
        + (registry.workspaceBinding
          ? ' any more (another session or a hand edit removed it since this session started)'
          : '')
        + `, so "${shown}" is not a secondary of anything. `
        + 'Bind the workspace first: confirm_workspace_binding({ vault: <primary>, also: [...] }).',
      );
    }
    const hidden = (n) => hiddenBindingName(cfg, cwd, n);
    if (existing.vault === vault && !hidden(vault)) {
      throw new Error(
        `set_secondary_vault_mode: "${shown}" is this workspace's PRIMARY vault, which is always read-write. `
        + 'Only a secondary (a vault in `also`) has a write tier.',
      );
    }
    if (!existing.also.includes(vault) || hidden(vault)) {
      const secondaries = existing.also.filter((n) => !hidden(n)).map((n) => `"${safeForMessage(n, 60)}"`).join(', ') || '(none)';
      throw new Error(
        `set_secondary_vault_mode: "${shown}" is not a secondary of this workspace. Secondaries: ${secondaries}. `
        + 'Add it first with confirm_workspace_binding({ vault: <primary>, also: [...] }), then record its mode.',
      );
    }
    previousMode = recordedMode(existing, vault);
    previousPaused = Array.isArray(existing.alsoPaused) && existing.alsoPaused.includes(vault);
    finalMode = modeGiven ? mode : previousMode;
    if (args.ifTier !== undefined) {
      // On file, and as this router enforces them: without a watch on the file, its own copy may be older.
      const both = [[alsoLockedEntries(cfg), alsoWritableEntries(cfg)], [registry.alsoLocked, registry.alsoWritable]];
      const inForce = both.map(([locked, writable]) => (finalMode === 'locked' || locked?.includes(vault) ? 'locked' : finalMode === 'writable' || writable?.includes(vault) ? 'writable' : 'soft'));
      if (inForce.some((tier) => tier !== args.ifTier)) {
        throw new Error(`set_secondary_vault_mode: the rights kept for the whole computer for "${shown}" now differ from those this change was made for, `
          + 'so NOTHING WAS WRITTEN. Read list_vaults again, then ask the user again; if the config file already says so, reload the router first.');
      }
    }
    const finalPaused = pausedArg === undefined ? previousPaused : pausedArg;
    const changes = previousMode !== finalMode || previousPaused !== finalPaused;
    // AN ENTRY THE ROUTER HAD TO REPAIR TO READ IS NOT REWRITTEN BY A TIER
    // CHANGE. This was the last writer of the binding record without the
    // rule the lock, the unlock and the confirmation follow (rounds 10–12):
    // changing one secondary's mode rewrote the whole entry through
    // `withBinding`, which normalises — a duplicate, a tier without a role, a
    // malformed field vanished in silence behind "mode recorded". Carried as
    // "to settle at the bump" since round 10; both passes of round 15 called
    // it what it is. Same refusal, same renderer, same code — and asked ONLY
    // when something would be written: the no-op below stays a no-op.
    if (changes) {
      const raw = rawBindingEntry(cfg, cwd);
      const incoherences = bindingIncoherences(raw);
      if (incoherences.length) {
        incoherences.push(...registryIncoherences(raw, registryFactsFor(cfg, registry.vaults)));
        const err = new Error(
          `set_secondary_vault_mode: the mode of "${shown}" was NOT recorded and NO BINDING WAS WRITTEN. `
          + bindingRepairFor(cfg, cwd, raw, incoherences),
        );
        err.code = BINDING_REPAIR_REQUIRED_CODE;
        throw err;
      }
    }
    // THE SAME ANSWER TWICE WRITES NOTHING — decided HERE, not left to
    // `withBinding`'s identity rule. That rule compares NORMALISED records,
    // and a hand-authored binding with no `confirmedAt` normalises to one
    // carrying today's date, so re-recording its unchanged mode rewrote the
    // file that holds every vault's API key and stamped a confirmation date
    // nobody gave. (Codex, round on fd9e1cd.) `updateConfigBindings` reads
    // the returned identity and leaves the file alone.
    if (!changes) return cfg;
    wrote = true;
    const alsoLocked = existing.alsoLocked.filter((n) => n !== vault);
    const alsoWritable = existing.alsoWritable.filter((n) => n !== vault);
    if (finalMode === 'locked') alsoLocked.push(vault);
    if (finalMode === 'writable') alsoWritable.push(vault);
    // Always written, even empty, so a resume overrides the stored list.
    const alsoPaused = (existing.alsoPaused || []).filter((n) => n !== vault);
    if (finalPaused) alsoPaused.push(vault);
    return withBinding(cfg, cwd, { ...existing, alsoLocked, alsoWritable, alsoPaused });
  }, io);

  // The live registry learns what the file now says — the gate reads
  // `registry.workspaceBinding` on every call, so the mode is in force at once.
  // AND THE DEFAULT VAULT WITH IT (tier 0 of the cascade): a binding adopted
  // from the file may name another primary than the one this session loaded,
  // and a registry whose binding says `notes` while unqualified calls still go
  // to `ref` is the self-contradiction `lock_vault` had to fix in round 5.
  const binding = readBinding(next, cwd);
  // WHAT THIS SESSION ROUTED BY BEFORE THE ADOPTION, kept so the answer can
  // say what this call changed beyond the tier it was asked for (round 17).
  const routingBefore = { defaultVault: registry.defaultVault, lockedVault: registry.lockedVault };
  let adopted = null;
  let unlockableAdoptedPrimary = null;
  // The refusals: `withBinding` drops a stale refusal of any bound vault
  // on its way through, and the live copy must say what the file says
  // (Codex, round on b59eb00 — found one writer over, in lock.mjs).
  registry.workspaceRefusals = readRefusals(next, cwd);
  // A CALL THAT WRITES NOTHING MUST NOT RE-ROUTE — asking for the mode a
  // secondary already has returns the config untouched, and this block used to
  // move `defaultVault` to whatever primary the FILE held, silently re-routing
  // a session whose sibling had re-bound the workspace.
  //
  // BUT A WRITE IS ALWAYS ADOPTED, and round eight got that backwards here.
  // It refused to adopt when the FILE's primary was unknown to this session —
  // and this tool's whole job is recording a RESTRICTION. Locking `sci`
  // read-only then wrote the tier, reported it in force, and left this session
  // on an older binding where `sci` was still writable. A restriction the user
  // asked for, confirmed to them, and not applied. The primary's resolvability
  // has nothing to say about a secondary's tier.
  //
  // What it does decide is the DEFAULT, and the real cascade answers that:
  // the binding's primary when it resolves, whatever is reachable otherwise.
  // One answer to one question, no second implementation. (Codex, round nine.)
  if (wrote) {
    registry.workspaceBinding = binding;
    const again = resolveDefaultVaultWithSource({
      vaults: registry.vaults || [],
      binding,
      reach: registry,
    });
    registry.defaultVault = again.name;
    registry.defaultVaultSource = { origin: again.origin, variable: again.variable };
    // AND THE LOCK THE ADOPTED BINDING CARRIES — the same rule as the
    // confirmation tool's `adoptRouting`. Adopting a sibling's re-binding
    // (primary `b`, unlocked) while keeping this session's binding lock on
    // `a` routed unqualified calls to a vault the adopted binding no longer
    // named, and refused `b` under a lock the file had lifted. (Codex, round
    // 16, W2.) A binding lock is set or released; a host lock is re-derived.
    //
    // BUT `adoptRouting` MAY ASSUME WHAT THIS PATH MAY NOT. Its own comment
    // says the guards it dropped "belonged to the paths that do NOT write"
    // and that `assertBindable` has already refused any name the live
    // registry cannot resolve. Here the binding is not one this call wrote:
    // it is a SIBLING's, adopted whole, and nothing validated its primary.
    // Locking to a vault this session never loaded is exactly what
    // `lock_vault` refuses twice before applying — and through
    // `applyLockGuard` it makes every later call resolve a name that is not
    // there. A mechanism copied without its discipline, one round after the
    // copy. (Codex, round 17, C7.) So the lock is adopted only where
    // `lock_vault` would allow it, and what this call changed about the
    // session's routing is REPORTED rather than done in silence.
    // ONLY THE CATALOGUE IS ASKED, and deliberately not reachability:
    // `registry.workspaceBinding` is the adopted binding by now, and a
    // binding's own primary is reachable BY DEFINITION — a second check
    // there would be dead code, which this lot has twice learned reads as
    // coverage.
    const lockable = binding.locked
      && (registry.vaults || []).some((v) => v.name === binding.vault);
    if (lockable) {
      registry.lockedVault = binding.vault;
      registry.lockSource = { origin: 'binding', variable: null };
    } else if (registry.lockSource?.origin === 'binding') {
      bindingInternals.releaseBindingLock(registry);
    }
    if (binding.locked && !lockable) unlockableAdoptedPrimary = binding.vault;
    adopted = {
      primaryBefore: routingBefore.defaultVault,
      primaryAfter: registry.defaultVault,
      lockBefore: routingBefore.lockedVault,
      lockAfter: registry.lockedVault,
    };
  }
  refreshRegistryBindingHint(registry);

  // A GLOBAL list can outrank what was just recorded (locked anywhere wins).
  // Said in the result rather than silently: the user just answered a
  // question and deserves to know if config.json answered it first.
  const globallyLocked = Array.isArray(registry.alsoLocked) && registry.alsoLocked.includes(vault);
  const globallyWritable = Array.isArray(registry.alsoWritable) && registry.alsoWritable.includes(vault);
  let overriddenBy = null;
  if (globallyLocked && finalMode !== 'locked') overriddenBy = 'alsoLocked';
  else if (globallyWritable && finalMode === 'soft') overriddenBy = 'alsoWritable';

  // A NO-OP REPORTS THE FILE, AND THIS SESSION MAY HOLD SOMETHING ELSE. When
  // nothing was written, nothing was adopted — deliberately, so that a call
  // changing nothing cannot re-route a session. But the answer is then
  // describing the FILE while `list_vaults` will describe the session, and the
  // reader has no way to tell. Silence there is the same lie the write path
  // had: a tier reported as in force that this process does not apply. Said
  // out loud instead. (Codex, round nine, the report-versus-state pass.)
  const sessionTier = (b) => {
    if (!b) return null;
    if ((b.alsoLocked || []).includes(vault)) return 'locked';
    if ((b.alsoWritable || []).includes(vault)) return 'writable';
    return (b.also || []).includes(vault) ? 'soft' : null;
  };
  const inForceHere = sessionTier(registry.workspaceBinding);
  const sessionDiffers = !wrote && inForceHere !== finalMode;
  // THE PAUSE IS A RESTRICTION, and a restriction asked for is applied here
  // even when the file already held it (a sibling session paused it): only
  // the pause is taken over, nothing re-routes. A resume the file already
  // holds is reported instead, like the tier above. (Codex, review of v0.107.0.)
  const live = registry.workspaceBinding;
  const pausedLive = () => Array.isArray(registry.workspaceBinding?.alsoPaused)
    && registry.workspaceBinding.alsoPaused.includes(vault);
  if (!wrote && pausedArg === true && live && Array.isArray(live.also) && live.also.includes(vault) && !pausedLive()) {
    registry.workspaceBinding = { ...live, alsoPaused: [...(live.alsoPaused || []), vault] };
  }
  const pauseDiffers = pausedArg !== undefined && pausedLive() !== pausedArg;

  // A WRITE ADOPTS THE FILE'S BINDING, WHICH IS NOT ALWAYS THE ONE THIS
  // SESSION HELD. Round 16 made that adoption carry the lock; nothing said
  // it. The user asked for one secondary's tier and could walk away with a
  // different primary and a different lock — a re-routing they never
  // requested, reported nowhere. (Codex, round 17.)
  const routingChanged = adopted
    && (adopted.primaryBefore !== adopted.primaryAfter || adopted.lockBefore !== adopted.lockAfter);
  const named = (v) => (v === null || v === undefined ? 'none' : `"${safeForMessage(String(v), 80)}"`);

  return {
    workspace: key,
    vault,
    mode: finalMode,
    previousMode,
    paused: Array.isArray(binding?.alsoPaused) && binding.alsoPaused.includes(vault),
    // What THIS session applies right now.
    pausedInForceHere: pausedLive(),
    previousPaused,
    // What THIS session applies right now, which is what a write to `vault`
    // will actually meet. Equal to `mode` whenever this call wrote.
    modeInForceHere: inForceHere,
    effectiveMode: overriddenBy === 'alsoLocked' ? 'locked' : overriddenBy === 'alsoWritable' ? 'writable' : finalMode,
    overriddenBy,
    // What the write ALSO changed about this session's routing, because it
    // adopted the binding the file holds (round 17). `null` when nothing was
    // written, or when the adopted binding routed exactly as this one did.
    adoptedRouting: routingChanged ? adopted : null,
    message:
      `"${shown}" is now ${MODE_WORDS[finalMode]} as a secondary of this workspace`
      + (previousMode === finalMode ? ' (unchanged).' : ` (was: ${previousMode}).`)
      + (pausedArg === undefined
        ? ''
        : pausedArg
          ? ` It is PAUSED: nothing reads or writes it from this workspace until it is resumed${previousPaused ? ' (it already was)' : ''}.`
          : ` It is ${previousPaused ? 'resumed' : 'not paused'}: reachable again from this workspace, with that tier.`)
      + (overriddenBy
        ? ` NOTE: config.json's global \`${overriddenBy}\` list also names this vault and takes precedence — the mode in force is "${overriddenBy === 'alsoLocked' ? 'locked' : 'writable'}" until that list is edited by hand.`
        : '')
      + (sessionDiffers
        ? ' NOTE: nothing was written, because the config file already held this mode — so THIS session '
          + `did not adopt that binding, and what it applies to "${shown}" right now is `
          + `${inForceHere === null ? 'no secondary tier at all (the binding this session holds does not declare it)' : `"${inForceHere}"`}`
          + '. Another session changed the binding after this one started. Restart the session, or '
          + 'retry once hot-reload has caught up, before relying on the recorded mode here.'
        : '')
      + (pauseDiffers
        ? ` NOTE: THIS session still applies ${pausedLive() ? 'the pause' : 'no pause'} to "${shown}": nothing was `
          + 'written, because the config file already held that answer, and this session was started before it. '
          + 'Restart the session, or retry once hot-reload has caught up, before relying on it here.'
        : '')
      + (routingChanged
        ? ' NOTE: this write also adopted the binding the config file holds, which another session had changed:'
          + ` this session's primary is now ${named(adopted.primaryAfter)} (was ${named(adopted.primaryBefore)})`
          + ` and its lock ${named(adopted.lockAfter)} (was ${named(adopted.lockBefore)}). Calls that name no vault`
          + ' go to the primary — check it before relying on one.'
        : '')
      + (unlockableAdoptedPrimary
        ? ' NOTE: that binding records a lock on '
          + `"${safeForMessage(unlockableAdoptedPrimary, 80)}", which this session has not loaded. The lock was `
          + 'NOT applied here — applying it would refuse every call until unlock, which is what lock_vault '
          + 'itself refuses for the same name. It applies at the next start, once that vault is loaded.'
        : '')
      + ' Recorded in your own router config, for this workspace only.',
  };
}

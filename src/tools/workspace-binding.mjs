/**
 * confirm_workspace_binding — the conversational half of the workspace→vault
 * binding.
 *
 * Points 1 and 2 of the accepted decision `liaison-workspace-vault-hors-depot`
 * ask for a binding the USER confirms, once per machine, rather than one a
 * project file decides on its own. `--attach` is the deliberate command-line
 * half; this is the half that works inside a conversation: Claude sees an
 * unconfirmed hint in `list_vaults`, tells the user, the user says yes, and
 * this records it.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT WILL AND WILL NOT DO
 * ---------------------------------------------------------------------------
 *   - It records a binding for the CURRENT workspace only. There is no
 *     parameter for another path: binding a directory the user is not in is
 *     not a thing a conversation should be able to do by accident.
 *   - Every vault named must ALREADY BE REGISTERED. A binding can never call a
 *     vault into existence, exactly like the dotenv hint it replaces — the
 *     value is checked against the registry, not against a pattern.
 *   - It may OPEN the vaults it binds, because a vault whose Obsidian is not
 *     running does not answer and a binding to a closed vault would be a
 *     promise that does not work. Opening is subordinate to this explicit
 *     call: nothing here runs at start-up, and nothing opens a vault the user
 *     did not name.
 *   - `clear: true` removes the binding and returns the workspace to ALL
 *     vaults — the third state, and the way to undo a confirmation.
 *   - `refuse: "<vault>"` records that the user said NO to a proposal
 *     (decision `refus-d-une-proposition-de-liaison`, accepted 2026-09-04).
 *     Until then a proposal could only be adopted or endured: the one the
 *     user did not want was re-announced at every session, forever, because
 *     nothing could write down that the question had been answered. The
 *     refusal is written on TWO sides with two roles — the user's own config,
 *     where it is the AUTHORITY that silences the question; and, only when
 *     this project's `.env` itself carried that very proposal, the same file,
 *     as `OBSIDIAN_ROUTER_REFUSED_VAULT`: a portable HINT that survives an
 *     uninstall of the router and makes the question be asked once more,
 *     with its context, after a reinstall. A cloned repository carrying that
 *     line can silence nobody; at worst it makes a question be asked, once.
 *   - `retract: "<vault>"` takes a refusal back. Binding the vault does too,
 *     through `withBinding` — adopting is the opposite of refusing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomicSync } from '../helpers/write-file-atomic.mjs';
import { safeForMessage, identifierForCall } from '../helpers/sanitize.mjs';
import {
  HINT_STATUS,
  withoutBinding,
  protectedBindingError,
  readBinding,
  boundVaults,
  canonicalWorkspaceKey,
  guardFamilyBinding,
  hiddenBindingName,
  hiddenLinkRole,
  updateConfigBindings,
  withMigrationState,
  refreshRegistryBindingHint,
  authoritativeDefaultVault,
  authoritativeLockedVault,
  readRefusals,
  withRefusal,
  withoutRefusal,
  rawBindingEntry,
  bindingIncoherences,
  bindingRepairFor,
  rawEntryDigest,
  rawSecondaryTiers,
  bindingOnFileOf,
  bindingEntryDigest,
  inheritedBindingSource,
  bindingEntryAliases,
  registryIncoherences,
  registryFactsFor,
  unresolvedSecondaryFacts,
  describeUnresolvedSecondaries,
  writerBindableNames,
  BINDING_INCOHERENCE,
  normalizeSearchScope,
  noteConfigSeen,
  parseConfigText,
} from '../helpers/workspace-bindings.mjs';
import { familyNamesFromConfig, readFamilyAccess } from '../helpers/family-access.mjs';
import { familyAliases } from '../helpers/panel-family-names.mjs';

/** A clear refused because it would lift a "never" search scope. */
export const CLEAR_HOLDS_NEVER_CODE = 'ERR_CLEAR_WOULD_LIFT_NEVER_SCOPE';
import { alsoLockedEntries, alsoWritableEntries, disabledVaultNames, vaultMarks } from '../helpers/vault-slug.mjs';
import { FROM_VAULT_PANEL_PROP } from './set-search-scope-mode.mjs';
import { upsertDotenvVar } from '../helpers/dotenv-writer.mjs';
import {
  envKeyOrigin,
  envKeySourceFile,
  ENV_ORIGINS,
  REFUSED_VAULT_KEY,
  isGatedDeployment,
  gatedDeploymentRefusal,
} from '../helpers/workspace-dotenv.mjs';
import { launchObsidianVault, isVaultKnownToObsidian } from '../helpers/obsidian-launcher.mjs';
import { pingVault } from '../rest-client.mjs';
import { pathBasename, _internals as registryInternals } from '../registry.mjs';
import {
  alsoWriteTierFor,
  isVaultReachable,
  isPromotionOfLockedSecondaryOnDisk,
  isPromotionOfPausedSecondaryOnDisk,
  pausedSecondaryPromotionError,
  lockedSecondaryPromotionError,
} from '../helpers/vault-reach.mjs';
import { resolveProposalId, canOpenLocally, sameSecondarySet } from '../helpers/binding-proposal.mjs';
import {
  applyBindingWrite,
  describeBindingWriteEffects,
  BINDING_WRITE_MODE,
} from '../helpers/binding-write.mjs';

const { resolveDefaultVaultWithSource } = registryInternals;

/** How the binding got there, recorded for the human who reads the config later. */
const CONFIRMED_VIA = 'tool';

/**
 * The refusal both the preflight (live registry) and the in-lock check (the
 * file) speak — ONE sentence, so the two cannot drift apart.
 */
const promotionRefusal = (primary) =>
  `confirm_workspace_binding: "${safeForMessage(primary, 80)}" is an alsoLocked SECONDARY of this `
  + 'workspace; binding the workspace to it as its primary would lift that hard read-only tier from '
  + 'the conversation. Edit `alsoLocked` in config.json if this workspace is meant to maintain that '
  + 'vault, or clear the binding first (confirm_workspace_binding({ clear: true })) and re-bind — '
  + 'two explicit acts, not one.';

const severalSpellingsError = () => new Error(
  'confirm_workspace_binding: the config file holds this workspace under several spellings (a hand '
  + 'edit), and this write would collapse them all into one — so NO BINDING WAS WRITTEN. list_vaults '
  + 'reports the count as workspaceBindingOnFile.aliases; repair the binding first.',
);

/**
 * The one change a `change` argument asks for, or a refusal.
 *
 * @returns {{ kind: 'add'|'remove'|'primary'|'keep', names: string[], keepOld: boolean }}
 */
function bindingChangeOf(args) {
  const beside = ['vault', 'also', 'locked', 'clear', 'refuse', 'retract', 'accept', 'ifBindingDigest', 'ifNoOtherSpellings', 'ifAddedTier', 'ifAddedReadOnly', 'ifNotFamily', 'ifVaultMarks', 'primaryMode']
    .filter((k) => args[k] !== undefined);
  if (beside.length) {
    throw new Error(`confirm_workspace_binding: \`change\` cannot be combined with ${beside.map((k) => `\`${k}\``).join(', ')}. `
      + 'Nothing was changed.');
  }
  const { keepOld, ...what } = args.change && typeof args.change === 'object' ? args.change : {};
  const [kind, ...more] = Object.keys(what);
  const names = kind === 'keep' && what.keep === true ? [] : [what[kind]].flat();
  const isList = Array.isArray(what[kind]);
  if (more.length || !['add', 'remove', 'primary', 'keep'].includes(kind) || (isList && (kind === 'primary' || !names.length))
    || (kind === 'keep' && names.length) || names.some((n) => typeof n !== 'string' || n.trim() === '')
    || (kind === 'primary' ? typeof keepOld !== 'boolean' : keepOld !== undefined)) {
    throw new Error('confirm_workspace_binding: `change` is exactly one of { add: <vault or list> }, { remove: <vault or list> }, '
      + '{ primary: <vault>, keepOld: true|false } or { keep: true }. Nothing was changed.');
  }
  return { kind, names, keepOld: keepOld === true };
}

/**
 * The name a `refuse` or a `retract` is about, validated at the boundary: a
 * plain vault name, nothing that could become a second `.env` line or a
 * message that drives a terminal. NOT checked against the registry — a refusal
 * may name a vault this machine does not have (`unknown-vault` is a signalled
 * status, and refusing it is how the notice stops), so the registry has
 * nothing to say about it.
 */
function refusalName(arg, verb) {
  if (typeof arg !== 'string' || arg.trim() === '') {
    throw new Error(
      `confirm_workspace_binding: \`${verb}\` must name a vault — the one this workspace `
      + (verb === 'refuse' ? 'should no longer be asked about.' : 'may be asked about again.'),
    );
  }
  if (/[\r\n\0]/.test(arg) || arg.length > 255) {
    throw new Error(
      `confirm_workspace_binding: \`${verb}\` must be a plain vault name (no line break, at most 255 `
      + `characters); got "${safeForMessage(arg, 60)}".`,
    );
  }
  return arg;
}

/**
 * Record (or clear) this workspace's binding — or refuse, or un-refuse, a
 * proposal.
 *
 * @param {object} registry the live registry — used for the vault catalogue and configPath
 * @param {{ vault?: string, also?: string[], locked?: boolean, open?: boolean, clear?: boolean, refuse?: string, retract?: string, change?: object, expectPrimary?: string }} args
 * @param {{ cwd?: string, readFile?: Function, writeFile?: Function, launch?: Function, knownToObsidian?: Function, upsertDotenv?: Function }} [seams] test seams
 */
export async function confirmWorkspaceBinding(registry, args = {}, seams = {}) {
  const {
    cwd = process.cwd(),
    readFile = (p) => fs.readFileSync(p, 'utf8'),
    writeFile = (p, c) => writeFileAtomicSync(p, c),
    launch = launchObsidianVault,
    knownToObsidian = isVaultKnownToObsidian,
    ping = pingVault,
    upsertDotenv = upsertDotenvVar,
  } = seams;

  const configPath = registry?.configPath;
  if (!configPath) {
    throw new Error('confirm_workspace_binding: the router has no config path — nothing to write a binding into.');
  }
  const key = canonicalWorkspaceKey(cwd);
  if (!key) {
    throw new Error('confirm_workspace_binding: no usable working directory, so there is no workspace to bind.');
  }

  // NOT ON A GATED DEPLOYMENT — for ANY verb. `refuse` and `retract` were
  // closed when the Fable round on 7efbad1 measured them writing the shared
  // config and the server's own `.env` under READONLY; `vault`, `also`,
  // `locked` and `clear` have exactly the same exposure and were left open
  // only because they predate that round. Every path of this tool writes the
  // SERVER's workspace binding into a config all the tenants share, which is
  // why `register_remote_vault` is hidden there too. Closed in Phase 6, the
  // design question the roadmap parked.
  if (isGatedDeployment()) {
    throw gatedDeploymentRefusal('confirm_workspace_binding', 'a workspace binding');
  }

  // Everything below goes through `updateConfigBindings`, the ONE writer of
  // `workspaceBindings` on disk: it re-reads the file (another session,
  // `--attach` or a hand edit may have touched it) and writes atomically (the
  // config holds the vault registry and API keys — a torn write is a router
  // that no longer starts).
  // The last text read is kept for `adoptRefusalsRead`, below.
  let textRead = null;
  const io = { readFile: (p) => { textRead = readFile(p); return textRead; }, writeFile };
  const readConfig = () => {
    try {
      return parseConfigText(io.readFile(configPath));
    } catch (err) {
      throw new Error(
        `confirm_workspace_binding: cannot read the router config at ${configPath} (${err.code || err.message}). `
        + 'Nothing was changed.',
      );
    }
  };

  // ONE CHANGE AT A TIME: `change` names what to add, remove or make primary, and
  // the rest of the binding is read from the file inside the lock, then written
  // back as it was. It is how the vault panel edits a binding, including one that
  // holds the family vault where it is not active and nobody may name it.
  const change = args.change === undefined ? null : bindingChangeOf(args);
  if (!change && args.expectPrimary !== undefined) {
    throw new Error('confirm_workspace_binding: `expectPrimary` goes with `change`, and with nothing else.');
  }

  // A REFUSAL IS ITS OWN ACT. `refuse` and `retract` answer a proposal; the
  // other arguments write a binding. One call, one act — a call that both
  // bound and refused would be writing two answers to one question, and
  // whichever this function happened to apply first would win in silence.
  // `accept` joins them: answering a proposal is one act, and the answer is a
  // single token the model copies. Combining it with `vault` or `also` would be
  // the caller composing a binding again, which is the whole thing the proposal
  // exists to stop.
  const verbs = ['refuse', 'retract', 'accept'].filter((k) => args[k] !== undefined);
  // `ifBindingDigest` is a PRECONDITION on the `vault` path only — the repair
  // call a diagnostic spells out carries it, so that call cannot land on a
  // binding a sibling session has since replaced (round 10). The verbs have
  // their own precondition (the identifier) or none to have (a refusal).
  if (args.ifBindingDigest !== undefined && (typeof args.ifBindingDigest !== 'string' || args.ifBindingDigest === '')) {
    throw new Error('confirm_workspace_binding: `ifBindingDigest` must be the digest string a diagnostic handed you.');
  }
  if (args.ifBindingDigest !== undefined && (verbs.length || args.clear !== undefined || args.vault === undefined)) {
    throw new Error(
      'confirm_workspace_binding: `ifBindingDigest` goes with `vault` (a re-confirmation that repairs a binding) '
      + 'and with nothing else — not with accept, refuse, retract or clear.',
    );
  }
  // `ifNoOtherSpellings` NARROWS that precondition (v0.102.2). The digest
  // covers the entry under the selected key; a write collapses EVERY stored
  // spelling of this workspace into the canonical key. A caller that computed
  // its write from an entry it read earlier (the vault panel) cannot tell
  // whether a hand edit added another spelling since — the digest would not
  // move — so it asks the router to refuse, inside the write lock, when any
  // other spelling is on file. Only with `ifBindingDigest`.
  if (args.ifNoOtherSpellings !== undefined && args.ifNoOtherSpellings !== true) {
    throw new Error('confirm_workspace_binding: `ifNoOtherSpellings` is `true` or absent.');
  }
  if (args.ifNoOtherSpellings === true && args.ifBindingDigest === undefined) {
    throw new Error('confirm_workspace_binding: `ifNoOtherSpellings` goes with `ifBindingDigest`, and with nothing else.');
  }
  // `ifAddedTier`: the digest covers this workspace's entry, not the lists of
  // rights kept for the whole computer. A caller that said which rights an added
  // vault will have asks the router to refuse, inside the write lock, when they moved.
  if (args.ifAddedTier !== undefined && !['soft', 'locked', 'writable'].includes(args.ifAddedTier)) {
    throw new Error('confirm_workspace_binding: `ifAddedTier` is `soft`, `locked`, `writable` or absent.');
  }
  if (args.ifAddedTier !== undefined && args.ifBindingDigest === undefined) {
    throw new Error('confirm_workspace_binding: `ifAddedTier` goes with `ifBindingDigest`, and with nothing else.');
  }
  // Several added at once may not all have the same: those named here are the read-only ones.
  if (args.ifAddedReadOnly !== undefined && (args.ifAddedTier !== 'soft' || !Array.isArray(args.ifAddedReadOnly) || args.ifAddedReadOnly.some((name) => typeof name !== 'string'))) {
    throw new Error('confirm_workspace_binding: `ifAddedReadOnly` is a list of vault names, and goes with `ifAddedTier: "soft"`.');
  }
  if (args.ifNotFamily !== undefined && (args.ifNotFamily !== true || args.ifBindingDigest === undefined)) {
    throw new Error('confirm_workspace_binding: `ifNotFamily` is `true` or absent, and goes with `ifBindingDigest`.');
  }
  if (args.ifVaultMarks !== undefined && (args.ifBindingDigest === undefined || args.ifVaultMarks === null || typeof args.ifVaultMarks !== 'object' || Array.isArray(args.ifVaultMarks) || Object.values(args.ifVaultMarks).some((mark) => typeof mark !== 'string'))) {
    throw new Error('confirm_workspace_binding: `ifVaultMarks` is { <vault>: <mark> }, and goes with `ifBindingDigest`.');
  }
  if (args.primaryMode !== undefined && (!['soft', 'writable'].includes(args.primaryMode) || args.ifBindingDigest === undefined)) {
    throw new Error('confirm_workspace_binding: `primaryMode` is `soft`, `writable` or absent, and goes with `ifBindingDigest`.');
  }
  if (verbs.length) {
    const others = ['vault', 'also', 'locked', 'clear'].filter((k) => args[k] !== undefined);
    if (verbs.length > 1 || others.length) {
      throw new Error(
        `confirm_workspace_binding: \`${verbs[0]}\` cannot be combined with `
        + `${[...verbs.slice(1), ...others].map((k) => `\`${k}\``).join(', ')} — refusing a proposal and `
        + 'binding a vault are two separate calls.',
      );
    }
    // The gated refusal is at the top of this function now, for every verb.
    // `accept` does NOT return here: it resolves to a binding and then flows
    // through the same write path as an ordinary confirmation, so that every
    // invariant that path has earned — the lock tri-state, the tier carry-over,
    // the promotion re-check inside the lock, the live-registry apply, the hint
    // refresh, the open verdicts — applies to it without being written twice.
    if (verbs[0] !== 'accept') {
      const ctx = { registry, cwd, key, configPath, io, upsertDotenv };
      return verbs[0] === 'refuse'
        ? refuseProposal(ctx, refusalName(args.refuse, 'refuse'))
        : retractRefusal(ctx, refusalName(args.retract, 'retract'));
    }
  }

  if (args.clear === true) {
    // READ INSIDE THE LOCK, and reported from there. `had` used to come from a
    // read taken before the lock, so the message could name a vault another
    // process had already replaced.
    //
    // THE WORKSPACE IS ALSO RECORDED AS CONSIDERED, which is what makes this
    // clear permanent. The one-time import only wrote the workspace into
    // `imported[]` when it had actually imported something — so a workspace
    // that was ALREADY BOUND at the first start of this version was never
    // recorded, and clearing its binding re-opened the window: the next start
    // read the dotenv hint again and put the binding back, `confirmedVia:
    // 'migration'`. Measured against the real `loadRegistry` on 2026-09-03.
    // The registry side closes it for `already-bound`; this closes it for the
    // act the user just performed, whatever the migration had decided.
    let had = null;
    let hadRawEntry = false;
    let hadIncoherentEntry = false;
    let refusals = null;
    // WHAT REMAINS AFTER THE CLEAR. For an ordinary workspace, nothing. For a
    // git worktree whose main checkout is bound, the main checkout's binding:
    // removing the worktree's own entry hands it back to inheritance (v0.123.0).
    let after = null;
    updateConfigBindings(configPath, (cfg) => {
      guardFamilyBinding(cfg, cwd);
      had = readBinding(cfg, cwd);
      const raw = rawBindingEntry(cfg, cwd);
      hadRawEntry = raw !== undefined;
      hadIncoherentEntry = bindingIncoherences(raw).length > 0;
      // Untouched by a clear — read so the live copy below is the file's,
      // not whatever this process loaded at start-up.
      refusals = readRefusals(cfg, cwd);
      // NOTHING OF ITS OWN, AND AN INHERITED BINDING: nothing to clear, and
      // nothing is written — not even the migration record, which would close
      // this worktree's import window for an act that removed nothing.
      // (Codex, review round 2.)
      if (raw === undefined && had?.inheritedFrom) return cfg;
      // A "NEVER" SEARCH SCOPE IS NOT CLEARED AWAY (maintainer, 2026-11-22). With
      // no binding, `vault: "*"` is free again — so a clear would undo the
      // user's "never search outside the binding" by another door than
      // set_search_scope_mode, which refuses an agent's loosening. Read from
      // the RAW entry, so an entry too damaged to read as a binding but whose
      // scope reads "never" (an unreadable value included) is held too.
      // The user first chooses another scope in the vault panel; then clears.
      if (raw && typeof raw === 'object' && normalizeSearchScope(raw.searchScope).searchScope === 'never') {
        const err = new Error(
          `confirm_workspace_binding: this workspace's search scope is "never" (never search vaults outside the binding), and `
          + 'clearing the binding would lift it — without a binding, vault: "*" is free. NOTHING WAS CHANGED. '
          + (had
            ? 'The user first chooses another search scope in the vault panel (Configuration tab), then the '
              + 'binding can be cleared.'
            // An entry too damaged to read as a binding: the panel's choice
            // (set_search_scope_mode) needs a readable binding, so the repair
            // comes first — re-binding the vaults the entry already names
            // stays open under "never" (Codex, review round 10).
            : 'The entry cannot be read as a binding: repair it first (the entry for this workspace in your router config; then '
              + 'confirm_workspace_binding with the vaults it already names; by hand in the config when it names '
              + 'none), then the user chooses another search '
              + 'scope in the vault panel, then the binding can be cleared.'),
        );
        err.code = CLEAR_HOLDS_NEVER_CODE;
        throw err;
      }
      const cleared = withMigrationState(withoutBinding(cfg, cwd), { cwd, recordImported: true });
      after = readBinding(cleared, cwd);
      return cleared;
    }, io);

    // NOTHING OF ITS OWN TO CLEAR: the binding this worktree uses is its main
    // checkout's, and a clear here cannot remove it — that entry belongs to
    // another directory. Said as such, and the session is left as it was:
    // "no longer bound" would be false the moment it was printed.
    if (!hadRawEntry && had?.inheritedFrom) {
      registry.workspaceRefusals = refusals;
      const from = safeForMessage(String(had.inheritedFrom), 200);
      return {
        cleared: false,
        workspace: key,
        previous: null,
        boundTo: had.vault,
        inheritedFrom: had.inheritedFrom,
        message: `This git worktree has no binding of its own: it inherits the binding of its main checkout `
          + `"${from}" (vault "${safeForMessage(had.vault, 80)}") from your config, and nothing changed. To give `
          + 'this worktree a different binding, bind it here (confirm_workspace_binding({ vault, also })): that '
          + 'creates its own entry, which takes precedence. To change what every worktree of that repository '
          + 'inherits, change the binding of the main checkout itself.',
      };
    }

    // THE LIVE REGISTRY IS RELEASED TOO, not only the file. The first version
    // wrote the config and returned "all registered vaults are available
    // again" while the running server stayed bound — and with `--no-watch`
    // there is nothing to reload it, so the sentence stayed false for the rest
    // of the session. Found by the Codex review, 2026-09-03.
    registry.workspaceBinding = after;
    registry.workspaceRefusals = refusals;
    // A lock the BINDING imposed goes with it. One the host imposed does not —
    // and a host lock the binding had been SHADOWING comes back, whatever
    // vault it names. The first version kept the host lock only when it named
    // the same vault as the binding, so clearing a binding locked to A
    // silently dropped a host lock on B. Codex round 2.
    //
    // THE TEST IS THE SOURCE, NOT THE NAME. Comparing `registry.lockedVault`
    // with `had.vault` asks "does the lock in force name the vault the file
    // said a moment ago", and those can differ for a reason that has nothing
    // to do with the host: this session started locked to A by its binding,
    // another process re-bound the workspace to B, and `had` — correctly read
    // inside the lock — is now B. The name comparison then failed, so the
    // session stayed locked to A while this call answered "all registered
    // vaults are available again". `lockSource` says who imposed the lock,
    // which is the question actually being asked. (Codex, round 5.)
    if (registry.lockSource?.origin === 'binding') releaseBindingLock(registry);
    // AN INHERITED BINDING THAT LOCKS locks again, with the precedence a
    // binding lock has everywhere else (`adoptRouting` installs it over a host
    // lock) — but only when its vault is one this session holds and reaches,
    // the check start-up applies to every lock candidate. A lock naming a
    // vault `resolveVault()` refuses would fail every call until unlocked.
    // (Codex, review of v0.123.0, 6a.)
    // A LOCK THIS SESSION CHOSE (`lock_vault`, origin "runtime") is the
    // user's explicit act and is never displaced by a clear. (Codex, round 2.)
    if (after?.locked
      && registry.lockSource?.origin !== 'runtime'
      && (registry.vaults || []).some((v) => v.name === after.vault)
      && isVaultReachable(after.vault, registry)) {
      registry.lockedVault = after.vault;
      registry.lockSource = { origin: 'binding', variable: null };
    }
    // A lock that SURVIVES this — a volatile `lock_vault` of this session, or
    // the host's — is not this call's to lift, but it is this call's to
    // mention: "all registered vaults are available again" was said while the
    // guard still refused every one of them. (Sixth review, 2026-09-04.)
    const stillLocked = registry.lockedVault
      ? ` The session is still locked to "${safeForMessage(String(registry.lockedVault), 80)}" by `
        + (registry.lockSource?.origin === 'host'
          ? 'the host\'s OBSIDIAN_ROUTER_LOCKED, which this call does not touch.'
          : registry.lockSource?.origin === 'binding'
            ? 'the binding this git worktree now inherits from its main checkout, which is locked.'
            : 'this session\'s own lock_vault call; unlock_vaults lifts it.')
      : '';
    // Same correction one field over: the default is re-derived when the
    // BINDING was the tier that chose it — and also when it merely names the
    // vault just unbound, which re-runs the cascade for the same answer at
    // worst. The name half is kept on purpose: it costs one resolution and
    // covers a registry whose source field is stale.
    if (after || registry.defaultVaultSource?.origin === 'binding' || registry.defaultVault === had?.vault) {
      // The binding was tier 0; with it gone the cascade answers again. THE
      // REAL CASCADE is re-run, not a hand-rolled imitation of it: a second
      // implementation of "which vault is the default" would be a second
      // answer to the one question this whole lot exists to have one answer
      // for, and it would drift the first time a tier changed.
      const again = resolveDefaultVaultWithSource({
        vaults: registry.vaults || [],
        binding: after,
        reach: registry,
      });
      registry.defaultVault = again.name;
      registry.defaultVaultSource = { origin: again.origin, variable: again.variable };
    }
    // The hint is a statement ABOUT the binding: with the binding gone, a hint
    // that read `confirmed` a moment ago is an unconfirmed proposal again.
    refreshRegistryBindingHint(registry);

    // CLEARING INTO AN INHERITED BINDING is said as what it is — the
    // worktree's own entry went, its main checkout's binding applies again —
    // and not as "no longer bound", which the next sentence would contradict.
    if (after) {
      const alsoNote = after.also.length
        ? ` with ${after.also.map((n) => `"${safeForMessage(n, 80)}"`).join(', ')} also bound`
        : '';
      return {
        cleared: true,
        workspace: key,
        previous: had ? { vault: had.vault, also: had.also } : null,
        boundTo: after.vault,
        inheritedFrom: after.inheritedFrom,
        message: `This git worktree's own binding entry was removed${had ? ` (it was bound to "${safeForMessage(had.vault, 80)}")` : ''}. `
          + `It now uses the binding of its main checkout "${safeForMessage(String(after.inheritedFrom), 200)}" again, `
          + `inherited from your config: "${safeForMessage(after.vault, 80)}"${alsoNote}.`
          + ((registry.vaults || []).some((v) => v.name === after.vault)
            ? ''
            : ` That primary is not a vault this session holds, so it is ignored here and calls that name no vault `
              + `go to "${safeForMessage(String(registry.defaultVault ?? 'no default'), 80)}" (${safeForMessage(String(registry.defaultVaultSource?.origin ?? 'unset'), 40)}); `
              + 'repair the main checkout\'s binding.')
          + stillLocked,
      };
    }
    return {
      cleared: true,
      workspace: key,
      previous: had ? { vault: had.vault, also: had.also } : null,
      boundTo: null,
      message: had
        // SANITISED. `had.vault` comes straight out of a hand-editable config
        // and is never checked against the registry on this path, so a name
        // carrying an escape sequence or a newline reached this message raw —
        // measured on 2026-09-03. Every other config-derived value in this
        // file goes through `safeForMessage`; this one had been missed.
        ? `This workspace is no longer bound to "${safeForMessage(had.vault, 80)}". Reachability still follows vaultReach: with "declared", only openVaults remain reachable (possibly none); otherwise registered vaults are available. The default follows the reachable cascade.${stillLocked}`
        : hadRawEntry
          // AN ENTRY THE ROUTER COULD NOT READ AS WRITTEN WAS REMOVED — a
          // clear is the one act for which that needs no prior repair, and
          // "nothing changed" would have been false. (Codex, round 11.) An
          // EMPTY entry is not "could not read": it means no binding, and
          // its removal is said as such. (Codex, round 12.)
          ? (hadIncoherentEntry
            ? `This workspace held an entry the router could not read as a binding (no usable primary, or the wrong shape); it has been removed, so the workspace now has no binding. Reachability still follows vaultReach: with "declared", only openVaults are reachable (possibly none); otherwise registered vaults are available.${stillLocked}`
            : `This workspace held an empty binding entry, which already meant no binding; the entry has been removed. Reachability still follows vaultReach: with "declared", only openVaults are reachable (possibly none); otherwise registered vaults are available.${stillLocked}`)
          : `This workspace had no binding; nothing changed. Reachability still follows vaultReach: with "declared", only openVaults are reachable (possibly none); otherwise registered vaults are available.${stillLocked}`,
    };
  }

  /**
   * THE REFUSALS THIS SESSION HONOURS — the one field that is pure knowledge.
   *
   * SEVEN ROUNDS WENT INTO DRAWING THIS LINE, and it moved twice. Round 3 made
   * the acceptance preflight refresh the session from the file, so that
   * "re-run the refused call" was advice rather than a loop. Round 4 found the
   * refresh half-done and made it WIDER — default vault and lock guard too.
   * Rounds 5 and 6 each found a blocker inside that widening, and round 6
   * split it: knowledge on any path, routing only after a write.
   *
   * ROUND 7 SHOWED THE SPLIT WAS STILL IN THE WRONG PLACE. The binding is not
   * knowledge. `isVaultReachable` consults `registry.workspaceBinding` on
   * EVERY call, so installing a sibling session's binding changes which vaults
   * answer — and doing it from a path that then refuses could leave this
   * session's default vault no longer declared by the binding just adopted:
   * the next unqualified call fails where it had worked.
   *
   * THE RULE IS ABOUT SIDE EFFECTS, NOT IMMUTABILITY, and round 7 first wrote
   * it too broadly — "reachability is settled once per session and stays
   * settled" is simply false. It moves by three authorised routes: this
   * session writing a binding, the user clearing one, and the config watcher
   * reloading the whole registry (on by default; `--no-watch` turns it off).
   * What it must never do is move as a SIDE EFFECT of a call that refused.
   *
   * The refusals are the residue, and they really are knowledge: nothing
   * routes by them, they gate PROPOSALS only, and a no recorded by another
   * session must be honoured the moment it is seen. The hint goes with them,
   * because a hint is a claim about a binding and stale claims are what
   * round 3 was about.
   *
   * @param {Map<string, unknown>} refusals
   */
  const adoptRefusals = (refusals) => {
    registry.workspaceRefusals = refusals;
    // THE HINT IS RE-CLASSIFIED. It is computed once at start-up, so a hint
    // the user had just adopted through this very call went on being reported
    // as `unconfirmed` — and this tool's own description tells Claude to offer
    // a confirmation whenever it sees that status, so the assistant would keep
    // proposing what had already been accepted. Under `--no-watch` nothing
    // ever corrected it. Measured through the real `list_vaults`, in one
    // process, in the final review of 2026-09-03.
    refreshRegistryBindingHint(registry);
  };

  /**
   * Adopt refusals from the config just READ, on a path that may still fail. The
   * read is noted with them, or a reload that cannot read the file would fall
   * back on an older one and forget them. Not for after a write: the text read
   * is then older than the file.
   *
   * @param {Map<string, unknown>} refusals
   */
  const adoptRefusalsRead = (refusals) => {
    noteConfigSeen(configPath, textRead);
    adoptRefusals(refusals);
  };

  /**
   * WHERE THIS SESSION'S CALLS GO — the default vault and the lock guard.
   *
   * ONLY AFTER A SUCCESSFUL WRITE. See `adoptRefusals` above for why: on any
   * path that can still refuse, moving these is changing the session on the
   * way to changing nothing, and both of the last two review rounds found a
   * separate blocker inside that one mistake.
   *
   * @param {object|null} binding the binding that was just written
   */
  const adoptRouting = (binding) => {
    // THE BINDING HERE IS THE ONE JUST WRITTEN, and everything the earlier
    // versions of this function guarded against belonged to the paths that do
    // NOT write. `assertBindable` has already refused any name the live
    // registry cannot resolve, so the primary resolves; `clear` has its own
    // release and its own cascade re-run, thirty lines up. Branches for a null
    // or unresolvable binding would be dead code here, and dead code reads as
    // coverage — the lesson phase 6 of this lot was rewritten around.
    registry.defaultVault = binding.vault;
    registry.defaultVaultSource = { origin: 'binding', variable: null };
    // A LOCK THAT IS RECORDED IS A LOCK THAT IS IN FORCE. An early version
    // stored `locked: true`, reported it back, and never touched
    // `registry.lockedVault` — the only field the lock guard reads. So the
    // tool said the workspace was locked, `list_vaults` agreed, and every
    // other vault still answered. A restart did not help either: start-up
    // derived the lock from the environment alone. Found by the Codex review,
    // 2026-09-03; the start-up half is fixed in src/index.mjs.
    if (binding.locked) {
      registry.lockedVault = binding.vault;
      registry.lockSource = { origin: 'binding', variable: null };
    } else if (registry.lockSource?.origin === 'binding') {
      // ONLY A BINDING-IMPOSED LOCK IS THIS FUNCTION'S TO LIFT — the test is
      // the SOURCE, never the mere presence of a lock, and the `clear` path
      // has said so since an earlier lot's fifth round. Testing
      // `registry.lockedVault` alone is a mechanism copied without its
      // discipline, and it cost a blocker: a session that had called
      // `lock_vault` had its own isolation dropped by a binding change it
      // never asked for. (Codex, round five.)
      //
      // The binding no longer imposes a lock — either because the workspace
      // was re-bound elsewhere, or because it was re-confirmed with
      // `locked: false` on the SAME vault (round 2 of an earlier lot found
      // that case left the live guard locked while the file and the response
      // both said unlocked). A binding-imposed lock goes; a host-imposed one
      // is re-derived, not merely kept, so that a host lock the binding had
      // been shadowing comes back rather than being dropped with it.
      releaseBindingLock(registry);
    }
  };

  // ACCEPT — a proposal id resolves to a vault AND to the binding it joins.
  //
  // The id is a hash of (workspace, vault, role, digest of the binding), so it
  // only resolves against the binding it was minted for. That is the whole
  // concurrency guarantee: if another session added a secondary, set a tier or
  // cleared the binding since the proposal was handed out, no vault's id
  // matches any more and the yes is refused rather than applied to a world that
  // no longer exists.
  //
  // Called TWICE, deliberately, and this file already works that way for the
  // locked-secondary promotion: once here against the LIVE binding, for an
  // early and readable answer, and once inside the lock against the FILE, which
  // is the call that DECIDES. A preflight alone would be exactly the race the
  // id exists to close.
  const resolveAcceptance = (binding, refusals, rawEntry, cfgForNames) => {
    // A BINDING THE FILE HOLDS IN A SHAPE THE ROUTER HAD TO REPAIR TO READ IS
    // NOT ONE TO ADD TO — the same rule as the proposal path in
    // `resolveVault`, asked again here because the identifier cannot ask it:
    // the digest is computed on the FORGIVING reading, so an entry hand-edited
    // into a duplicate between the proposal and the yes keeps the same digest,
    // the identifier still resolves, and without this check the add would be
    // applied on top of a binding the decision says must be read first. Asked
    // BEFORE the identifier, because the repair outranks every other answer:
    // a yes to a proposal minted over a coherent file is still a yes the file
    // as it stands cannot honour. (Decision, "Mal configuré"; 2026-09-18.)
    const incoherences = bindingIncoherences(rawEntry);
    // A PRIMARY NO REGISTRY KNOWS IS NAMED HERE TOO — the injection round
    // 10 added to `resolveVault` and not to this door, so an acceptance
    // refused for a duplicate could still spell a repair call naming the
    // unknown primary. Same fact, same renderer. (Codex, round 11.)
    // AND ASKED WHETHER OR NOT THE ENTRY IS STRUCTURALLY COHERENT, as the
    // proposal door already does (round 12): an identifier minted while the
    // primary was registered still resolves after a sibling drops that
    // primary from the file — the entry is coherent and unchanged — and the
    // yes then fell through to `assertBindable`, which refused the primary
    // as "not a registered vault … register it first" with no repair spelled.
    // (Codex, round 14, scenario S10.) Only an unbindable PRIMARY refuses
    // here, the decision's own row; a kept secondary blocks nothing.
    const facts = registryIncoherences(rawEntry, registryFactsFor(cfgForNames, registry.vaults));
    const primaryUnbindable = facts.some((f) => f.kind === BINDING_INCOHERENCE.PRIMARY_NOT_REGISTERED
      || f.kind === BINDING_INCOHERENCE.PRIMARY_DISABLED);
    if (incoherences.length || primaryUnbindable) {
      incoherences.push(...facts);
      throw new Error(
        'confirm_workspace_binding: the acceptance was NOT applied and NO BINDING WAS WRITTEN (this '
        + 'session\'s refusals were refreshed from the file; its binding and routing are unchanged). '
        + bindingRepairFor(cfgForNames, cwd, rawEntry, incoherences),
      );
    }
    const target = resolveProposalId(args.accept, {
      workspaceKey: key,
      binding,
      vaultNames: registry.vaults.map((v) => v.name),
    });
    if (!target) {
      throw new Error(
        'confirm_workspace_binding: this proposal no longer matches this workspace\'s binding. '
        + 'Either the binding changed since the proposal was made — another session added a '
        + 'secondary, set a tier, or cleared it — or the identifier is not one this router minted. '
        + 'NO BINDING WAS WRITTEN (this session has been refreshed from the file, which is a change '
        + 'to what it knows, not to what it holds). Re-run the call that was refused and relay WHAT COMES BACK: it may '
        + 'hand you a new proposal, or it may now succeed (another session bound this vault), or it '
        + 'may refuse without proposing (another session refused this vault, or the binding needs '
        + 'repairing). A fresh proposal is one of the answers, not the answer.',
      );
    }
    // A vault this workspace already declares never produced a proposal, and
    // accepting one for it would be answering a question nobody asked.
    if (binding && (binding.vault === target || (binding.also || []).includes(target))) {
      throw new Error(
        `confirm_workspace_binding: this workspace already declares ${identifierForCall(target)}, `
        + 'so there is nothing to accept. No binding was written.',
      );
    }
    // A DURABLE REFUSAL OUTRANKS AN ACCEPT, and this is not symmetric with the
    // `vault` path on purpose. Naming a vault explicitly IS the user bringing
    // it up again, and that drops the refusal. An `accept` answers a proposal,
    // and a refused vault is never proposed.
    //
    // THE REFUSALS ARE PASSED IN, never read from the live registry here, and
    // that was a real hole: reading `registry.workspaceRefusals` even inside
    // the lock meant a refusal ANOTHER PROCESS had just recorded was invisible.
    // The sequence is concrete — A is handed a proposal for `sci`; B refuses
    // `sci` without touching the binding, so the digest does not move and the
    // id still resolves; A accepts, and the stale in-memory Map says nothing.
    // The earlier comment here also claimed an id for a refused vault could
    // only have been fabricated, which is simply false: it can have been
    // RECEIVED, before the refusal. (Codex, round 2 — its blocking finding.)
    if (refusals?.has?.(target)) {
      throw new Error(
        `confirm_workspace_binding: ${identifierForCall(target)} was REFUSED for this workspace, so `
        + 'it is not proposed and an acceptance for it is not applied. Take the refusal back first '
        + `with confirm_workspace_binding({ retract: ${identifierForCall(target)} }) — that is the `
        + 'route, and it is the only one to offer. (Writing a binding that names the vault would '
        + 'also drop the refusal, as a side effect, but DO NOT assemble that call: passing `vault` '
        + 'REPLACES this workspace\'s primary and drops every secondary not passed again.) '
        + 'No binding was written.',
      );
    }
    return binding
      ? { target, primary: binding.vault, also: [...(binding.also || []), target] }
      : { target, primary: target, also: [] };
  };
  // THE PREFLIGHT READS THE FILE, NOT THIS SESSION'S MEMORY, and that was a
  // blocking defect on its own. A preflight is allowed to be optimistic — the
  // lock decides — but it is NOT allowed to REJECT on a stale copy, and this
  // one did, in two ways. A retracts a refusal in one session and hands the
  // other a perfectly valid proposal: the second session's in-memory Map still
  // says "refused", and it throws before ever reaching the lock. Same with the
  // binding: a proposal minted against the file's current state does not
  // resolve against a stale copy, so the yes is turned away with "this no
  // longer matches" when it matches perfectly. Under `--no-watch` nothing ever
  // corrects either, so the user can never say yes. (Codex, round 3.)
  //
  // The vault NAMES still come from the live registry: that is deliberate and
  // unchanged, because the live catalogue is what this session can actually
  // resolve — it holds remote and `VAULT_*` vaults the config file does not
  // list — and `assertBindable` below already refuses anything the file does
  // not also know.
  // AND IT REFRESHES THIS SESSION WHILE IT IS THERE. Whatever the preflight
  // then decides, the session now holds what the file says — which is what
  // makes the advice in a refusal true. Otherwise "re-run the call that was
  // refused and you will get a fresh proposal" is a lie: the next proposal is
  // minted from `registry.workspaceBinding`, and under `--no-watch` that is
  // still the binding this session started with, so the SAME dead identifier
  // comes back and the next yes fails identically, forever. The refresh inside
  // the lock does not cover this, because the preflight now rejects first.
  // (Codex, rounds 2 and 3 — two halves of one loop.)
  const accepted = args.accept === undefined ? null : (() => {
    const fresh = readConfig();
    if (hiddenLinkRole(fresh, cwd) === 'primary') throw protectedBindingError();
    // READ TO DECIDE, INSTALL ALMOST NOTHING — and the distinction is round
    // seven's repair. The binding is passed to `resolveAcceptance` as a LOCAL
    // value and never assigned to the registry, because
    // `registry.workspaceBinding` is not knowledge: `isVaultReachable` reads
    // it on every call, so installing a sibling's binding from a path that
    // can still refuse changes which vaults answer — and can leave this
    // session's default vault no longer declared by the binding it just
    // adopted, so the next unqualified call fails where it worked.
    //
    // The stale-proposal loop rounds 2 and 3 closed stays closed, from the
    // other end: `resolveVault` now mints the proposal from the FILE, so
    // re-running a refused call cannot keep returning the same dead
    // identifier. Nothing has to be installed here to make that true.
    //
    // The REFUSALS are different and are still adopted: nothing routes by
    // them, they gate proposals only, and a refusal recorded elsewhere must be
    // honoured the moment it is seen.
    adoptRefusalsRead(readRefusals(fresh, cwd));
    return resolveAcceptance(readBinding(fresh, cwd), registry.workspaceRefusals, rawBindingEntry(fresh, cwd), fresh);
  })();

  // Under `change`, the primary, the secondaries and the names to judge are set
  // inside the lock, from the file (`resolveChange`).
  let primary = accepted ? accepted.primary : args.vault;
  if (!change && (typeof primary !== 'string' || primary.trim() === '')) {
    throw new Error(
      'confirm_workspace_binding: `vault` is required (the vault this workspace should be bound to). '
      + 'Pass `clear: true` instead to remove the binding; vaultReach still determines reachability.',
    );
  }
  // A vault this workspace declared as an `alsoLocked` SECONDARY cannot be
  // promoted to PRIMARY from the conversation: `alsoWriteTierFor` returns
  // null for a primary, so this call was the one-step way past "no
  // exceptions" (decision portee-et-mode-ecriture-des-vaults §2; review
  // round 3). Read against the LIVE binding here, for an early answer; the
  // check that DECIDES is asked again of the file, inside the lock (below).
  // NO IN-MEMORY PROMOTION PREFLIGHT ANY MORE. It answered from this
  // session's copy of the binding "for an early, readable message", and a
  // preflight that refuses DECIDES: round 11 found it refusing a valid repair
  // on the strength of a tier the file no longer held, and round 12 found the
  // same for an ACCEPTANCE — the proposal minted from the file names the
  // file's primary, and a stale session still holding that vault as strict
  // turned the yes away before the lock could look. The check inside the
  // lock, asked of the file, is the one judge for every path; the message
  // is the same sentence, one round trip later. (Codex, rounds 11 and 12.)

  // EVERY name is checked against the registry. This is the same rule the
  // dotenv hint has always had, and the reason a binding cannot reach a vault
  // the user never registered.
  //
  // AGAINST BOTH THE LIVE REGISTRY AND THE CONFIG JUST RE-READ. The live
  // registry is what this session can actually resolve (it includes remote
  // and VAULT_* vaults the config file does not list); the file is what the
  // NEXT session will load. A vault removed from the config since start-up is
  // still in the live registry under `--no-watch`, and round 1 of the Codex
  // review showed the tool happily binding to it — a binding the next start
  // would silently fall through. Requiring both closes that without letting
  // a vault that is in the file but not yet loaded be bound either.
  // The file's vault names come from `vaultSlug`, the one boundary that
  // type-checks the config's word. The first version derived them here by
  // hand — `typeof onDisk.vaultNames[vp] === 'string' ? … : basename(vp)` —
  // which is precisely the expression the `vaultNames` sweep collapsed into
  // that helper, and precisely what its scan guard refuses outside it. Two
  // separate repairs meeting: this one decides WHICH vaults may be bound, the
  // helper decides what a vault is CALLED, and only one of them should own
  // the second question.
  const known = new Map(registry.vaults.map((v) => [v.name, v]));
  // An acceptance brings in one name; the vaults already bound are kept.
  let requested = accepted
    ? [accepted.primary, accepted.target]
    : [primary, ...(Array.isArray(args.also) ? args.also : [])];
  let also = (accepted ? accepted.also : requested.slice(1)).filter((n) => n !== primary);

  /**
   * The binding a `change` asks for, from the file as it is inside the lock.
   * Only the names the change brings in are judged: a vault already bound is kept
   * without a word, the hidden family vault included.
   *
   * @returns {boolean} false when the binding already says it
   */
  const resolveChange = (cfg) => {
    if (bindingEntryAliases(cfg, cwd).length > 0) throw severalSpellingsError();
    const raw = rawBindingEntry(cfg, cwd);
    const current = readBinding(cfg, cwd);
    if (!current) {
      throw new Error('confirm_workspace_binding: '
        + (bindingIncoherences(raw).length
          ? bindingRepairFor(cfg, cwd, raw)
          : 'this workspace has no binding to change. Bind it first with `vault`. Nothing was changed.'));
    }
    if (hiddenBindingName(cfg, cwd, current.vault)) throw protectedBindingError();
    if (args.expectPrimary !== undefined && args.expectPrimary !== current.vault) {
      throw new Error('confirm_workspace_binding: the primary vault of this workspace is now '
        + `"${safeForMessage(current.vault, 80)}", not the one this change was made for. Nothing was changed.`);
    }
    const { kind, names } = change;
    // A hidden name is never "already there": it is judged as an unknown one.
    const isBound = (n) => current.also.includes(n) && !hiddenBindingName(cfg, cwd, n);
    primary = kind === 'primary' ? names[0] : current.vault;
    requested = kind === 'add' ? [primary, ...names] : [primary];
    if (kind === 'primary') {
      also = [...(change.keepOld ? [current.vault] : []), ...current.also].filter((n) => n !== primary);
      return primary !== current.vault;
    }
    if (kind === 'add') {
      also = [...new Set([...current.also, ...names])].filter((n) => n !== primary);
      return names.some((n) => n !== primary && !isBound(n));
    }
    const stranger = kind === 'remove' ? names.find((n) => !isBound(n)) : undefined;
    if (stranger !== undefined) {
      throw new Error(`confirm_workspace_binding: "${safeForMessage(stranger, 80)}" is not a secondary of this workspace, `
        + 'so it cannot be removed. Nothing was changed.');
    }
    also = current.also.filter((n) => !names.includes(n));
    return true;
  };

  /**
   * Refuse any name this machine will not resolve — against BOTH the live
   * registry and the config as it is INSIDE THE LOCK.
   *
   * The live registry is what this session can actually reach (it includes
   * remote and `VAULT_*` vaults the config file does not list); the file is
   * what the NEXT session will load. A vault removed from the config since
   * start-up is still in the live registry under `--no-watch`, and round 1 of
   * the Codex review showed the tool happily binding to it — a binding the
   * next start would silently fall through.
   *
   * THE FILE HALF IS RE-READ INSIDE THE LOCK. Validating it from a copy taken
   * before the lock is the same defect as deciding `locked` outside it: A
   * validates vault X, B removes X from the config and saves, A takes the lock
   * and writes a binding to a vault that is no longer there — and reports
   * success. Found by Codex in round 5, one field over from where round 4 had
   * just fixed it. The check now runs on the config the transform was handed,
   * and throwing from there propagates out of `updateConfigBindings`, which
   * releases the lock on every exit path.
   *
   * The file's vault names come from `vaultSlug`, the one boundary that
   * type-checks the config's word about a name.
   */
  const assertBindable = (cfg) => {
    // THE SET IS A SHARED PREDICATE NOW, not a local expression. The refusal
    // that PROPOSES has to ask the same question before it offers an
    // identifier, or it hands out a yes this function will turn away.
    // (Codex, round four.)
    // THE FILE'S NAMES PLUS THE ENVIRONMENT'S REMOTES — `writerBindableNames`,
    // the one rule. The first version exempted EVERY remote from the file
    // check (`type === 'local' && !fileNames.has(n)`), so a remote a sibling
    // had removed from the file could still be bound and the next start found
    // no such vault; a remote the environment provides is the one case the
    // exemption was for, and it is now told apart by its `source`. The same
    // set feeds every diagnostic that spells a repair, so "cannot be bound"
    // is said exactly when this refuses. (Codex, round 12 — the hole carried
    // as open since round 5.)
    const bindable = writerBindableNames(cfg, registry.vaults);
    // A SECONDARY THE ENTRY ALREADY HOLDS IS KEPT, NOT ADDED — and keeping is
    // not subject to bindability. Round 13 (both passes, scenario S3): session
    // A binds a secondary its ENVIRONMENT provides; session B, without that
    // variable, cannot resolve the name, so B's acceptance of an unrelated
    // proposal was refused for a secondary B was merely carrying over, and
    // the repair spelled for B dropped A's secondary — tier included — with
    // the precondition satisfied. What was in the entry as written stays
    // allowed in the call; whether this session can reach it is a separate
    // question this check does not answer. A name the FILE cannot bind may
    // still be served by a session whose environment provides it or which
    // holds an older descriptor, and registering that name later may make it
    // resolvable — "may", because reaching it also depends on the lock, on
    // `vaultReach`, and on the session having loaded it. ("Simply cannot
    // reach it" was too strong, and so was the "becomes reachable for good"
    // that replaced it: the unresolved-secondary diagnostics say the cases
    // apart, and this comment should not pre-empt them. Codex, rounds 10
    // and 11.) The PRIMARY
    // is never exempt: a repair that keeps an unregistered primary is not a
    // repair.
    //
    // AND THE ENTRY'S OWN PRIMARY IS A NAME THE ENTRY HOLDS TOO. Round 13
    // read "what the entry holds" from `also`, which never contains the
    // primary — the same blind spot that made a repair lose the old primary
    // until the owner's question exposed it. The consequence here was an
    // asymmetry between two ways of asking for one binding: naming the old
    // primary as a secondary while changing primary was refused as "not a
    // registered vault" when the file no longer binds it, while leaving it
    // out and letting a repair carry it over succeeded.
    //
    // THE EXEMPTION STILL ONLY APPLIES TO A SECONDARY POSITION (`i > 0`
    // below), so this cannot make an unbindable name the new PRIMARY — that
    // refusal is untouched, and a repair that keeps an unregistered primary
    // is still not a repair. (Codex, review of the demotion.)
    // A WORKTREE WITH NO ENTRY OF ITS OWN keeps what it INHERITED the same way
    // (v0.123.0): the main checkout's entry is the one its first write starts from.
    const ownEntryHere = rawBindingEntry(cfg, cwd);
    const rawEntryHere = ownEntryHere !== undefined ? ownEntryHere : inheritedBindingSource(cfg, cwd)?.raw;
    const keptFromEntry = new Set(rawSecondaryTiers(rawEntryHere)?.also ?? []);
    if (rawEntryHere && typeof rawEntryHere === 'object' && !Array.isArray(rawEntryHere)
      && typeof rawEntryHere.vault === 'string' && rawEntryHere.vault.trim() !== '') {
      keptFromEntry.add(rawEntryHere.vault);
    }
    // THE FAMILY VAULT, WHERE IT IS NOT ACTIVE, IS A NAME NOBODY REGISTERED: it
    // gets the answer of an unknown name, whatever the entry holds, and it is
    // not in the list of the vaults that can be bound.
    const hidden = (n) => hiddenBindingName(cfg, cwd, n);
    const unknown = requested.filter((n, i) => typeof n !== 'string' || hidden(n)
      || !((known.has(n) && bindable.has(n)) || (i > 0 && keptFromEntry.has(n))));
    if (!unknown.length) return;
    // TWO DIFFERENT ABSENCES, said apart (round 13, scenario S2): a name the
    // FILE lists that this session has not loaded is a reload, not a
    // registration — "register it first" sent the reader to re-register a
    // vault a sibling had just registered.
    // THREE CAUSES, EACH NAME UNDER ITS OWN (round 14: a call adding one name
    // the file lists but this session has not loaded AND one nobody
    // registered said both were "not a registered vault"; and a DISABLED
    // vault was told "register it first" for an exclusion no registration
    // lifts).
    const quoted = (list) => list.map((n) => `"${safeForMessage(String(n), 60)}"`).join(', ');
    const disabled = disabledVaultNames(cfg);
    const notLoaded = unknown.filter((n) => typeof n === 'string' && !hidden(n) && bindable.has(n) && !known.has(n));
    const off = unknown.filter((n) => typeof n === 'string' && !hidden(n) && !bindable.has(n) && disabled.has(n));
    const unregistered = unknown.filter((n) => !notLoaded.includes(n) && !off.includes(n));
    // THE CATALOGUE IS SANITISED TOO. These names come from `vaultNames`, from
    // `remoteVaults[].name` and from vault paths — all hand-editable — so a
    // name carrying a terminal escape or a newline reached this message raw
    // while the rejected argument beside it was carefully cleaned. Half a
    // guard reads as a guard. Found in the final review, 2026-09-03.
    // AND IT LISTS WHAT CAN BE BOUND, not what this session knows: the first
    // list could cite the very name it was refusing. (Codex, round 13.)
    const available = [...known.keys()].filter((n) => bindable.has(n) && !hidden(n))
      .map((n) => safeForMessage(String(n), 60)).join(', ') || '(none)';
    const parts = [];
    if (notLoaded.length) {
      parts.push(`${quoted(notLoaded)} is listed in the config file but this session has not loaded it (the file `
        + 'and this session\'s catalogue differ — typically a sibling session registered it and hot-reload is '
        + 'off here, or has not fired yet). Nothing needs registering: retry in a moment, or restart the '
        + 'session, then confirm.');
    }
    if (off.length) {
      parts.push(`${quoted(off)} is DISABLED by \`disabledVaults\` in the config file, so it cannot be bound as a `
        + 'new name; registering it again or restarting lifts nothing — remove it from `disabledVaults` first.');
    }
    if (unregistered.length) {
      parts.push(`${quoted(unregistered)} is not a registered vault, so it cannot be bound. Registered vaults: `
        + `${available}. Register it first (setup-vault), then confirm.`);
    }
    throw new Error(`confirm_workspace_binding: ${parts.join(' ')} No binding was written.`);
  };
  // `locked` IS TRI-STATE. `true` locks, `false` unlocks, and ABSENT keeps
  // whatever the binding already says. The first version wrote
  // `args.locked === true`, so re-confirming a locked workspace without
  // mentioning the lock — the ordinary way of adding an `also` — silently
  // unlocked it on disk while the live guard stayed locked, and the restart
  // sided with the disk. Found in round 2 (2026-09-03), in this tool and in
  // `--attach` alike: the same rewrite-drops-the-lock shape, twice.
  //
  // AND THE "WHATEVER IT ALREADY SAYS" IS READ INSIDE THE LOCK. Reading it
  // from the copy above and applying the result in the transform is the same
  // defect one field over: A reads `locked: false`, B persists `locked: true`,
  // A re-confirms without mentioning the lock and writes its stale `false`
  // over B — inside the very function that re-reads to prevent exactly that.
  // Found in the final review, 2026-09-03; the merge review had found the
  // identical shape in the migration.
  let refusalsDropped = [];
  // THE TRANSFORM ITSELF LIVES IN `helpers/binding-write.mjs` SINCE THE LOT
  // « réparation des liaisons ». What used to be a closure here is now a
  // shared function, for one reason: the accepted decision of 2026-09-20
  // opens a command-line route to a repair, and a sharing that covered the
  // MESSAGES but not the TRANSFORMATION would have rebuilt the very defect
  // the lot exists to close — two repairers, drifting.
  //
  // WHAT MOVED AND WHAT STAYED. The ORDER of the guards moved (it is the
  // contract, and it belongs with the transform); the guards' own SENTENCES
  // stayed here, because a tool refusal names a call and a CLI refusal names
  // a flag. The mode is `replace`: this tool has always replaced, and the
  // decision explicitly declined to break that general API (Q4 — no
  // `dropSecondaries` obligation imposed on every writer).
  let writePlan = null;
  // A change already in place writes nothing, but this session adopts the
  // binding all the same: its primary is judged like any other.
  const isAlreadyThere = (cfg) => {
    if (!change || resolveChange(cfg)) return false;
    assertBindable(cfg);
    return true;
  };
  const next = updateConfigBindings(configPath, (cfg) => (isAlreadyThere(cfg) ? cfg : applyBindingWrite(cfg, cwd, {
    mode: BINDING_WRITE_MODE.REPLACE,
    // Under a "never" search scope, a write that adds a vault needs the vault
    // panel's mark (withBinding holds it otherwise; the maintainer, 2026-11-22).
    allowGrowUnderNever: args[FROM_VAULT_PANEL_PROP] === true,
    primary,
    also,
    // TRI-STATE, passed through as it came. `true` locks, `false` unlocks, and
    // ABSENT keeps whatever the entry already says — including, since this lot,
    // the lock of an entry that names no primary (see `planBindingWrite`).
    locked: args.locked,
    primaryMode: args.primaryMode,
    confirmedVia: CONFIRMED_VIA,
  }, {
    // THE PRECONDITION IS ASKED BEFORE THE NAMES ARE JUDGED. `assertBindable`
    // exempts a secondary the entry holds (round 13) — so when a sibling
    // REMOVES that secondary between the diagnostic and the spelled repair,
    // the name is no longer "kept", and asked first the writer refused it as
    // "not a registered vault … register it first" for what was a stale
    // repair: the digest would have said so, one statement later. (Codex,
    // round 14, scenario S9.) A stale repair is refused as stale; the names
    // are judged on a call that is at least about the entry it was spelled
    // for.
    // THE REPAIR CALL HAS A PRECONDITION, LIKE THE YES. A diagnostic spells
    // out `{ vault, also }` to re-pass, and a plain `{ vault, also }` replaces
    // whatever the file holds at write time — so between the diagnostic and
    // the call a sibling session could have bound this workspace elsewhere,
    // and the repair would put an old photograph over its work (Codex, round
    // 10 — a blocker the round-10 repair itself created by recommending the
    // call). The digest is taken on the entry AS WRITTEN, so it moves for a
    // hand-edited duplicate too, not only for what the repaired reading sees.
    // THE ENTRY AS WRITTEN, THROUGH THE SAME FUNCTION THE DIAGNOSTIC USED.
    // `bindingDigest` projected it (five fields, coerced, absent == null) and
    // the precondition let a stale repair recreate an entry a sibling had
    // deleted; `rawEntryDigest` is the identity of the entry itself. (Codex,
    // round 11.)
    precondition: () => {
    // WHEN THE BINDING IS INHERITED (a git worktree with no entry of its own),
    // the digest is the inherited entry's with its origin: `bindingEntryDigest`,
    // which is exactly `rawEntryDigest(rawPrevious)` whenever an own entry exists.
    if (args.ifBindingDigest !== undefined && bindingEntryDigest(cfg, cwd) !== args.ifBindingDigest) {
      adoptRefusalsRead(readRefusals(cfg, cwd));
      throw new Error(
        'confirm_workspace_binding: this workspace\'s binding entry now differs from the one that diagnostic '
        + 'described (another session changed or removed it, or it was changed and is still different), so '
        + 'the repair was NOT applied and NO BINDING WAS WRITTEN (this session\'s refusals were refreshed from '
        + 'the file; its binding and routing are unchanged). Do NOT retry this repair with the same digest: it '
        + 'refuses for as long as the entry differs from the one it was spelled for. Re-run the call that '
        + 'PRODUCED the diagnostic — the access that was refused (get_file, search, …), the acceptance, the '
        + 'lock_vault --persist, or the unlock_vaults --persist — and follow WHAT COMES BACK: a new diagnostic '
        + 'with a fresh digest, a proposal, a success, or a refusal for a reason of its own.',
      );
    }
    if (args.ifNoOtherSpellings === true && bindingEntryAliases(cfg, cwd).length > 0) {
      adoptRefusalsRead(readRefusals(cfg, cwd));
      throw severalSpellingsError();
    }
    // Asked about as an ordinary vault: it may have become the family's, or another name of it, while the question waited.
    if (args.ifNotFamily === true) {
      const was = readBinding(cfg, cwd);
      const had = was?.also ?? [];
      // As the config names them now, and as this router's vaults were when it loaded them: one may only be told by a third.
      const { vault: family, invalid } = readFamilyAccess(cfg);
      const names = [family, ...familyNamesFromConfig(cfg), ...familyAliases(cfg, { isRead: false, known: registry.familyCandidates ?? [] })];
      const across = also === undefined || also === null ? [] : [...also.filter((name) => !had.includes(name)), ...had.filter((name) => !also.includes(name))];
      // A new primary is asked about too. The one it replaces is told by its place, and may be kept beside. Let go, the family's
      // would stay in use by its own activation, without the rights this project gave it.
      // By its own name alone: under another one it is closed as a primary too, and leaving changes nothing of what is reached.
      const isReplaced = Boolean(primary) && primary !== was?.vault;
      const moved = isReplaced ? [primary, ...across.filter((name) => name !== was?.vault)] : across;
      // Written in a way nobody can read, it does not say which vault is the family's.
      const isFamilyLeft = isReplaced && Boolean(was?.vault) && was.vault === family && !(also ?? []).includes(was.vault);
      // Kept, another name of it would be linked, closed, and shown nowhere.
      const isOtherNameKept = isReplaced && Boolean(was?.vault) && was.vault !== family && names.includes(was.vault) && (also ?? []).includes(was.vault);
      if (isFamilyLeft || isOtherNameKept || (moved.length > 0 && (invalid || moved.some((name) => names.includes(name))))) {
        adoptRefusalsRead(readRefusals(cfg, cwd));
        throw new Error('confirm_workspace_binding: what this change was asked about a vault no longer holds, so NO BINDING WAS WRITTEN. '
          + 'Read list_vaults again, then ask the user again.');
      }
    }
    // A name may have been given to another vault since it was shown. Asked of the vaults of this change alone, and of a
    // hidden one answered as of any that moved: where a vault nobody may name is, is not to be found out by asking.
    const inChange = new Set([primary, ...(also ?? [])]);
    const marks = new Map(Object.entries(vaultMarks(cfg)));
    if (Object.entries(args.ifVaultMarks ?? {}).some(([name, mark]) => !inChange.has(name) || hiddenBindingName(cfg, cwd, name) || marks.get(name) !== mark)) {
      adoptRefusalsRead(readRefusals(cfg, cwd));
      throw new Error('confirm_workspace_binding: a name of this change now stands for another vault than the one shown, so NO BINDING WAS WRITTEN. '
        + 'Read list_vaults again, then ask the user again.');
    }
    // The rights of a NEW primary, and nothing else: those of the one in place are changed by set_primary_vault_mode, not under a binding that stays the same.
    if (args.primaryMode !== undefined && (!primary || readBinding(cfg, cwd)?.vault === primary)) {
      throw new Error('confirm_workspace_binding: `primaryMode` goes with another primary than the one in place. NO BINDING WAS WRITTEN. '
        + 'The user changes the rights of the primary in place in the vault panel.');
    }
    // Made read-only meanwhile, for the whole computer or here, it is no choice for a primary: that would let it be written to.
    const wasHere = readBinding(cfg, cwd);
    if (args.primaryMode !== undefined && [...alsoLockedEntries(cfg), ...(registry.alsoLocked ?? []), ...((wasHere?.also ?? []).includes(primary) ? wasHere.alsoLocked ?? [] : [])].includes(primary)) {
      adoptRefusalsRead(readRefusals(cfg, cwd));
      throw new Error('confirm_workspace_binding: this vault is read-only now, so it is not made the primary. NO BINDING WAS WRITTEN. '
        + 'Read list_vaults again, then ask the user again.');
    }
    // `writable` keeps a right the vault HAS as a secondary here, as the file says it now: one taken back meanwhile is not given again.
    if (args.primaryMode === 'writable') {
      const was = readBinding(cfg, cwd);
      const tier = (was?.also ?? []).includes(primary)
        ? alsoWriteTierFor(primary, { alsoLocked: alsoLockedEntries(cfg), alsoWritable: alsoWritableEntries(cfg), workspaceBinding: was })
        : null;
      if (tier !== 'writable') {
        adoptRefusalsRead(readRefusals(cfg, cwd));
        throw new Error('confirm_workspace_binding: this vault is not read-write here any more, so it is not made a read-write primary. '
          + 'NO BINDING WAS WRITTEN. Read list_vaults again, then ask the user again.');
      }
    }
    if (args.ifAddedTier !== undefined) {
      const had = readBinding(cfg, cwd)?.also ?? [];
      const tierOf = (locked, writable) => (name) => (locked?.includes(name) ? 'locked' : writable?.includes(name) ? 'writable' : 'soft');
      // On file, and as this router enforces them: without a watch on the file, its own copy may be older.
      const both = [tierOf(alsoLockedEntries(cfg), alsoWritableEntries(cfg)), tierOf(registry.alsoLocked, registry.alsoWritable)];
      if ((also ?? []).some((name) => !had.includes(name) && both.some((tier) => tier(name) !== (args.ifAddedReadOnly?.includes(name) ? 'locked' : args.ifAddedTier)))) {
        adoptRefusalsRead(readRefusals(cfg, cwd));
        throw new Error('confirm_workspace_binding: the rights kept for the whole computer for an added vault now differ from those '
          + 'this change was made for, so NO BINDING WAS WRITTEN. Read list_vaults again, then ask the user again; if the config file already says so, reload the router first.');
      }
    }
    },
    // A refusal of any vault being bound is dropped by `withBinding` itself;
    // read here, inside the lock, only so the answer can SAY so.
    // THE PROMOTION REFUSAL IS ASKED AGAIN, OF THE FILE. The preflight above
    // answered from the live registry; between it and this lock a sibling
    // session may have recorded `primary` as a strict secondary of this very
    // workspace (`set_secondary_vault_mode`; under `--no-watch` the live copy
    // never learns), and the `keep` filter below would then have read that
    // fresh tier and dropped it as "no longer a secondary" — the bypass the
    // preflight exists to stop, through the re-read meant to make the write
    // safe. (Codex, round on fd9e1cd.)
    // ASKED OF THE ENTRY AS WRITTEN WHEN THE REPAIRED READING IS NULL. Round
    // 10 made the tiers of a primary-less entry survive the repair call by
    // reading them from the raw entry — and left this guard reading
    // `previous`, null for that very entry. So the repair call could name a
    // secondary the entry holds as STRICT as the new primary, and the hard
    // tier was lifted by the call the diagnostic told the user to make — the
    // promotion this guard exists to refuse, through the door round 10
    // opened. The raw entry is read under a sentinel primary (no vault can be
    // named that), so its own tiers stay visible to the question. (Round 11,
    // own read before the review.)
    // NO SENTINEL: the tiers are read with no primary at all (round 11 — a
    // sentinel is a name a vault can carry, and one of that name lost its
    // strict tier before the question was asked).
    // `source` IS THAT SAME READING, computed once by the transform and shared
    // with the lock and the tiers, so the three cannot drift apart again.
    guardPromotion: ({ source }) => {
    // A hidden name has no role to speak of: it is judged as unknown, below.
    if (hiddenBindingName(cfg, cwd, primary)) return;
    const refusedBefore = readRefusals(cfg, cwd);
    refusalsDropped = requested.filter((n) => refusedBefore.has(n));
    if (isPromotionOfLockedSecondaryOnDisk(primary, source, cfg)) {
      // THE REFUSALS ARE HONOURED ON SIGHT here as on every other refusing
      // exit of this transform: they were just read, and a refusal recorded
      // elsewhere must not stay unknown because this call refused. (Codex,
      // round 11.)
      adoptRefusalsRead(refusedBefore);
      throw lockedSecondaryPromotionError(promotionRefusal(primary));
    }
    if (isPromotionOfPausedSecondaryOnDisk(primary, source)) {
      adoptRefusalsRead(refusedBefore);
      throw pausedSecondaryPromotionError('confirm_workspace_binding', primary);
    }
    },
    // THE ACCEPTANCE IS RE-RESOLVED AGAINST THE FILE, and this is the call that
    // decides. The preflight above answered from the live registry; between it
    // and this lock a sibling session may have changed the binding, and under
    // `--no-watch` the live copy never learns. Re-resolving here throws if no
    // vault's id matches any more — which is precisely what "the binding moved"
    // means — and the re-derived pair must equal what this transform is about
    // to write, or the write is not the one that was approved.
    reresolve: ({ previous }) => {
    if (accepted) {
      // THE REFRESH WRAPS BOTH REFUSALS OF THIS BLOCK — and the first version
      // of it was unreachable in exactly the case it was written for. It sat
      // after `resolveAcceptance`, which THROWS when the identifier no longer
      // matches, so the branch that refreshed ran only when the identifier
      // still matched and something else disagreed. The stale-proposal loop it
      // was meant to break went straight past it. (Codex, round 3.)
      //
      // TWO CLAIMS THAT WERE TOO BROAD, and both are corrected here. It is not
      // "every exit": `assertBindable` and the locked-secondary re-check throw
      // BEFORE this block, and neither refreshes (the preflight has already
      // read the file for them, which is what makes that acceptable). And what
      // follows a refusal is not "a new proposal": re-running the refused call
      // may propose again, may now SUCCEED because the sibling session bound
      // that vault, or may refuse silently because it refused it — which is
      // exactly the advice the messages themselves now give. (Codex, round 5,
      // on a sentence a round-4 repair had left standing beside the messages
      // it corrected.)
      // REFUSALS ONLY, for the same reason: every exit from this block is a
      // REFUSAL, and a refusal must leave both the routing AND the reachability
      // of this session exactly as it found them. The binding read inside the
      // lock is used to DECIDE, never installed. (Codex, rounds five to seven.)
      const refreshLive = () => adoptRefusalsRead(readRefusals(cfg, cwd));
      let onDisk;
      try {
        // The FILE's refusals, not the live Map: another process may have
        // recorded one since this session started, and under `--no-watch` the
        // copy in memory never learns.
        onDisk = resolveAcceptance(previous, readRefusals(cfg, cwd), rawBindingEntry(cfg, cwd), cfg);
      } catch (err) {
        refreshLive();
        throw err;
      }
      // COMPARED BY A PREDICATE THAT AGREES WITH THE IDENTIFIER, and the
      // accuracy matters: `bindingDigest` does not CALL `sameSecondarySet`, so
      // putting them in one file buys proximity, not a shared implementation.
      // What holds them together is a test that drives both over the same
      // permutations and requires the same answer, plus the scan below that
      // refuses a hand-spelled comparison at this call site. Saying they
      // "cannot drift" was an overclaim. (Codex, round 5.)
      if (onDisk.target !== accepted.target
        || onDisk.primary !== primary
        || !sameSecondarySet(onDisk.also, also)) {
        refreshLive();
        // WHAT THE REFRESH DID IS WHAT THE SENTENCE SAYS. `refreshLive` adopts
        // the refusals and nothing else since round 7; the sentence went on
        // claiming the session had been "refreshed to the binding" — the
        // adoption this path deliberately does not do. (Codex, round 10.)
        throw new Error(
          'confirm_workspace_binding: this workspace\'s binding changed while the acceptance was '
          + 'being applied, so it was NOT applied and NO BINDING WAS WRITTEN (this session\'s refusals '
          + 'were refreshed from the file; its binding and routing are unchanged). Re-run the call that '
          + 'was refused and relay what comes back. It may propose again, it may now succeed, or it '
          + 'may refuse without proposing — the answer depends on what the other session did, so read '
          + 'it rather than predicting it.',
        );
      }
    }
    },
    // THE NAMES ARE JUDGED AFTER THE ACCEPTANCE IS RE-RESOLVED. Round 14 put
    // `assertBindable` right after the digest — before this block — so a
    // primary a sibling dropped BETWEEN the preflight and this lock was
    // refused here as "not a registered vault … register it first", and the
    // in-lock `resolveAcceptance`, the one that spells the repair with the
    // placeholder and the digest, never ran. (Codex, round 15, S13.) The
    // digest, the promotion guard and the re-resolution all decide on the
    // entry; the names come last.
    assertNames: (c) => assertBindable(c),
    // The plan's own facts, kept for the answer: what the write DID, said
    // once, by the code that decided it. See `describeBindingWriteEffects`.
    onPlan: (plan) => { writePlan = plan; },
  })), io);

  // Apply to the LIVE registry too, so the session that just confirmed does
  // not have to be restarted to see its own answer.
  const binding = readBinding(next, cwd);
  // THE WRITE SUCCEEDED, so both halves apply: what the session knows, and
  // where its calls now go. This is the ONLY place the second half runs.
  //
  // AND THIS IS WHY `adoptRouting` NEEDS NO NULL OR UNRESOLVABLE BRANCH.
  // `assertBindable(cfg)` runs inside the lock, after the digest precondition
  // and the acceptance's re-resolution, on every path that reaches this line, and it refuses any
  // requested name that is absent from the live registry OR from the file —
  // except a secondary the entry already held, which is KEPT (round 13) and
  // named below as not answering from here. `primary` is a validated
  // non-empty string, so the binding just written is non-null and its vault is
  // one this session resolves. Branches for the other cases would be dead code
  // reading as coverage — the lesson phase 6 was rewritten around. The two
  // paths that DO see a null or unusable binding are `clear`, which has its
  // own release and its own cascade re-run, and the acceptance preflight,
  // which is knowledge-only by design.
  //
  // (The comment that stood here claimed one adopter shared by three call
  // sites, "the widest of them the only correct one". Round 6 measured the
  // opposite: the widest was the mistake, and it cost two blockers.)
  // THE WRITE SUCCEEDED, so this session adopts the whole of it: the binding
  // it just recorded (which is also what decides reachability from here on),
  // the refusals as the file now holds them, and the routing that follows.
  registry.workspaceBinding = binding;
  adoptRefusals(readRefusals(next, cwd));
  adoptRouting(binding);

  // Open what is not open. Best effort by design: a window that did not appear
  // must not undo a binding that was recorded.
  //
  // WHETHER A VAULT IS OPEN IS ASKED, NOT ASSUMED. The first version tested
  // `v.online` — a field that EXISTS ONLY on the `list_vaults` response, never
  // on a registry entry, so it was always `undefined` and every bound vault
  // was relaunched, running or not. The test did not catch it because it built
  // its own registry entries with `online: true`: it measured a world the test
  // had made up. Found by the Codex review, 2026-09-03.
  //
  // A ping costs a round trip to loopback and this is an explicit user action,
  // so the cost is proportionate — unlike in the session-start hook, where the
  // same question is deliberately left to `list_vaults`.
  //
  // ASKED AGAIN BEFORE EACH EFFECT (the ping, the look into Obsidian's own list,
  // the launch), from the file: a vault paused or no longer allowed here since
  // the confirmation is not contacted. A file that cannot be read allows nothing.
  const mayContact = (name) => {
    try {
      const cfg = readConfig();
      const current = readBinding(cfg, cwd);
      return Boolean(current) && boundVaults(current).includes(name)
        && !current.alsoPaused?.includes(name) && !hiddenBindingName(cfg, cwd, name);
    } catch { return false; }
  };
  const opened = [];
  if (args.open !== false) {
    for (const name of boundVaults(binding)) {
      const v = known.get(name);
      if (!v || !mayContact(name)) continue;
      // A ping that THROWS is not evidence of anything — `pingVault` catches
      // its own errors, so a throw here is a defect, and a defect must not
      // authorise a launch: it is reported as unverified, with the message.
      const alive = await ping(v).catch((err) => ({
        pingFailed: true,
        error: `ping failed before returning a verdict: ${safeForMessage(err?.message ?? String(err), 200)}`,
      }));
      // THE DECISION IS MADE ON IDENTITY, NOT ON `online`. `online` alone let a
      // listener that answers without checking keys — a dev server, anything
      // but Obsidian on this port — pass for the open vault, and the vault
      // stayed closed in silence (pen-test scenario A2, the morning's bug with
      // a different squatter). Four verdicts, four answers, and only ONE of
      // them is "open a window":
      //   confirmed   → it is up and it says it is ours: nothing to do or say.
      //   rejected    → a server answered and turned our key away — something
      //                 else holds the port, or the stored key is stale. A
      //                 window fixes neither: in the squatter case the new
      //                 window cannot bind the port either, so the user would
      //                 get a window, no vault and no explanation. Reported.
      //   unverified  → something answered, and it could not be shown to be
      //                 this vault: an older plugin, a keyless vault, a proxy,
      //                 a 403 — or a squatter. Obsidian may well be open
      //                 already, and a window cannot take a held port back, so
      //                 it is REPORTED, not launched; the user, who can see
      //                 their screen, decides.
      //   unreachable → nothing connected: the one case a window changes.
      // No verdict at all is not a verdict of absence — nor of presence: a
      // ping that threw, or came back without a verdict (every producer sets
      // one; `pingVault` always does), says NOTHING about the port. It is
      // reported as exactly that — unknown, no open request sent — and not
      // narrated as "something answered", which it did not establish.
      if (alive?.pingFailed || typeof alive?.identity !== 'string') {
        opened.push({ vault: name, launched: false, uri: null, reason: 'ping-failed', error: alive?.error ?? 'the ping returned no verdict' });
        continue;
      }
      const identity = alive.identity;
      if (identity === 'confirmed') continue;
      if (identity === 'rejected') {
        opened.push({ vault: name, launched: false, uri: null, reason: 'key-refused', error: alive?.error ?? null });
        continue;
      }
      if (identity !== 'unreachable') {
        // The ping's own diagnostic travels with the entry: it is what tells an
        // older plugin from a Cloudflare gate from a stalled body.
        opened.push({ vault: name, launched: false, uri: null, reason: 'identity-unverified', online: alive?.online === true, error: alive?.error ?? null });
        continue;
      }
      // The Obsidian-side label is the on-disk basename WITH its casing, not
      // the router's lowercased slug — the URI handler matches what Obsidian
      // registered. Remote vaults have no local path and nothing to open.
      // The SAME predicate the proposal's `willOpen` is built from — see
      // helpers/binding-proposal.mjs for why it is not spelled twice.
      const label = canOpenLocally(v) ? pathBasename(v.path) : null;
      if (!label) continue;
      // OBSIDIAN'S OWN LIST IS ASKED BEFORE THE URI IS SENT. The handler of
      // `obsidian://open?vault=` does not open a folder: it looks the name up
      // in Obsidian's list, and for a folder that was never opened by hand it
      // answers with a modal "Vault not found" box and opens nothing. Sending
      // it there showed that box at the end of a binding that had succeeded
      // (the same defect `provision_vault` had until after v0.129.1). So an
      // ESTABLISHED absence is reported, with the one gesture that fixes it,
      // and nothing is dispatched. Anything else — listed, or a list that
      // could not be read, which proves nothing — still launches. A reader
      // that throws is read as "could not be read": it must not turn a
      // recorded binding into a failed call, nor silence a vault Obsidian may
      // know perfectly well.
      let listed = null;
      if (!mayContact(name)) continue;
      try { listed = knownToObsidian(v.path); } catch { listed = null; }
      if (listed?.state === 'absent') {
        opened.push({ vault: name, launched: false, uri: null, reason: 'not-in-obsidian', path: v.path });
        continue;
      }
      if (!mayContact(name)) continue;
      const r = launch(label);
      opened.push({ vault: name, launched: r.launched, uri: r.uri, reason: r.reason });
    }
  }

  // What the answer may name: a hidden vault the change kept is only `hidden: true`.
  const onFile = bindingOnFileOf(next, cwd);
  const isShown = (n) => !hiddenBindingName(next, cwd, n);
  also = also.filter(isShown);
  const rawNow = rawBindingEntry(next, cwd);
  const several = also.length > 0;
  // A KEPT SECONDARY THIS SESSION HAS NOT LOADED IS NOT "ADDRESSABLE BY NAME"
  // from here: the writer keeps it (round 13), the open loop above skipped it
  // in silence, and the sentence below promised an access the next call
  // answered with "Unknown vault". Named, in the response and in the message.
  // (Codex, round 14, both passes.)
  const notLoadedHere = also.filter((n) => !known.has(n));
  const reachableAlso = also.filter((n) => known.has(n));
  // THE CAUSE IS ASKED, NOT INFERRED FROM "not in the catalogue". Round 14
  // said "not in the config file … nor provided by its environment" for
  // every such name — false for one the file lists that a sibling registered
  // after this session started, and for one `disabledVaults` excludes. The
  // three facts are told apart, by the same function the lock's success
  // uses, from the config just written. (Codex, round 15, both passes.)
  const notLoadedNote = describeUnresolvedSecondaries(
    unresolvedSecondaryFacts(
      onFile.hidden ? { ...rawNow, also } : rawNow,
      registryFactsFor(next, registry.vaults),
    ),
    { locked: binding.locked },
  );
  // THE TWO CONSEQUENCES THAT READ BACKWARDS IF THEY ARE NOT SAID (decision
  // of 2026-09-20, and the fact its Q4 established). Keeping a lock while
  // changing primary MOVES it onto another vault; and dropping a secondary is
  // not "reducing an access" — `alsoWriteTierFor` returns null before it ever
  // consults the global lists, so a strict vault that stays reachable another
  // way comes out WRITABLE. Built by the transform that decided them, not
  // re-derived here.
  const effects = describeBindingWriteEffects(writePlan, (n) => `"${safeForMessage(String(n), 80)}"`);
  return {
    cleared: false,
    workspace: key,
    boundTo: primary,
    also,
    // What this write dropped, and where the lock landed — the facts behind
    // the sentences above, for a caller that would rather read data.
    droppedSecondaries: writePlan?.droppedSecondaries ?? [],
    lockMovedTo: writePlan?.lockMovesTo ?? null,
    // The entry as THIS write left it, with its digest (v0.102.2): a caller
    // chaining edits (the vault panel) passes it as the next ifBindingDigest
    // without a list_vaults round trip — the same shape list_vaults returns.
    workspaceBindingOnFile: onFile,
    ...(onFile.hidden ? { hidden: true } : {}),
    // The secondaries above that this session cannot resolve: declared, kept,
    // not answering from here. Empty in the ordinary case.
    notLoadedHere,
    locked: binding.locked,
    opened,
    // The refusals this binding made stale, and dropped. Named so the user
    // hears that an earlier "no" is gone, rather than discovering it the day
    // the binding is cleared and the proposal comes back.
    refusalsDropped,
    message:
      // Sanitised like every other config-derived name in this file: these
      // are the REGISTERED spellings, which come from `vaultNames` and from
      // vault paths, so they are the config's word and not the router's.
      //
      // "ADDRESSABLE BY NAME" IS ONLY TRUE UNLOCKED. While the lock holds, the
      // guard refuses every vault but the primary, secondaries included; they
      // stay bound and answer again once it is lifted. (Sixth review.)
      (several
        ? `This workspace is now bound to "${safeForMessage(primary, 80)}"`
          + (reachableAlso.length
            ? `, with ${reachableAlso.map((n) => `"${safeForMessage(n, 80)}"`).join(', ')} also bound and `
              + (binding.locked ? 'addressable by name once the lock is lifted (while it holds, no other vault answers).' : 'addressable by name.')
            : '.')
          + notLoadedNote
        : `This workspace is now bound to "${safeForMessage(primary, 80)}".`)
      + describeOpened(opened)
      + (refusalsDropped.length
        ? ` The earlier refusal of ${refusalsDropped.map((n) => `"${safeForMessage(n, 80)}"`).join(', ')} recorded for this workspace is dropped — binding a vault is adopting it.`
        : '')
      + (effects.length ? ` ${effects.join(' ')}` : '')
      + ' The binding lives in your own router config, not in this project, so it does not travel with a clone.',
  };
}

/**
 * The sentence(s) the `opened` list earns in the message: one per outcome,
 * and NOTHING for a vault that was simply up. The earlier single sentence
 * counted every entry as "not running", which became false the day an entry
 * could mean "answered, but not provably yours" — a vault that may be wide
 * open. Names are the registered spellings, sanitised like every other
 * config-derived name in this file.
 */
function describeOpened(opened) {
  const launched = opened.filter((o) => o.launched);
  const refused = opened.filter((o) => o.reason === 'key-refused');
  const unverified = opened.filter((o) => o.reason === 'identity-unverified');
  const unknown = opened.filter((o) => o.reason === 'ping-failed');
  const unlisted = opened.filter((o) => o.reason === 'not-in-obsidian');
  const failed = opened.filter((o) => !o.launched && !refused.includes(o) && !unverified.includes(o) && !unknown.includes(o) && !unlisted.includes(o));
  const names = (list) => list.map((o) => `"${safeForMessage(o.vault, 80)}"`).join(', ');
  let s = '';
  if (launched.length) {
    s += ` Sent an open request for ${launched.length} vault(s) on whose port nothing answered within the budget — Obsidian may take a moment, and a vault answers only once it is open.`;
  }
  if (unlisted.length) {
    s += ` ${unlisted.map((o) => `"${safeForMessage(o.vault, 80)}" (${safeForMessage(String(o.path), 200)})`).join(', ')} `
      + 'is not in Obsidian\'s list of vaults yet — NOT opened: Obsidian would only answer "Vault not found". '
      + 'In Obsidian, choose "Open folder as vault" on that folder once; the vault answers after that.';
  }
  if (failed.length) {
    s += ` ${names(failed)} could not be opened from here (see \`opened\`).`;
  }
  if (unknown.length) {
    s += ` ${names(unknown)} could not be pinged at all (see \`opened[].error\`) — neither reachability nor identity is known, so no open request was sent; list_vaults is the next question.`;
  }
  if (refused.length) {
    s += ` ${names(refused)} answered on its port but REFUSED the stored key — NOT opened: a window fixes neither a stale key nor another process holding the port (list_vaults → identity "rejected").`;
  }
  if (unverified.length) {
    s += ` ${names(unverified)} answered but could not be shown to be the vault itself (list_vaults → identity "unverified") — NOT opened: its Obsidian may already be open, and if it is not, something else holds its port and a window cannot take it back.`;
  }
  return s;
}

/**
 * Record that this workspace refused a proposal — `confirm_workspace_binding
 * ({ refuse })`. See the header for the two sides and their roles.
 *
 * THE CONFIG FIRST, THE FILE SECOND, and the file only when it SPOKE. The
 * decision's trap 3: writing into a cloned repository's `.env` is accepting
 * that a `git commit` carries the line to a colleague. Harmless by
 * construction — it asks them a question, once — but it has to be a
 * consequence the user is told about, not a discovery. The mitigation the
 * decision asked to examine first is applied as the rule: the line is written
 * only into the file the LOADER took this very proposal from, i.e. only when
 * `OBSIDIAN_ROUTER_DEFAULT_VAULT` came from this workspace's `.env` and names
 * the vault being refused. A proposal from the host leaves the project's file
 * untouched: there is no line there to answer.
 *
 * @param {{ registry: object, cwd: string, key: string, configPath: string, io: object, upsertDotenv: Function }} ctx
 * @param {string} name the vault being refused
 */
async function refuseProposal({ registry, cwd, key, configPath, io, upsertDotenv }, name) {
  const shown = safeForMessage(name, 80);
  // The same name twice, for its two jobs: `shown` reads inside a sentence and
  // may be clipped; `called` is spelled into a command and never is.
  const called = identifierForCall(name);
  let alreadyRefused = false;
  const next = updateConfigBindings(configPath, (cfg) => {
    // A VAULT THIS WORKSPACE IS BOUND TO CANNOT BE REFUSED. The binding in
    // force outranks a refusal anyway (the classifier says `confirmed`, trap
    // 5), so recording one beside it would be writing two answers to the one
    // question — and the day the binding is cleared, the stale "no" would
    // silence a proposal the user had adopted in between. Asked of the FILE,
    // inside the lock, like every decision that ends in a write here.
    const bound = readBinding(cfg, cwd);
    // A hidden vault's role is not said: it is answered as an unknown name.
    if (bound && boundVaults(bound).includes(name) && !hiddenBindingName(cfg, cwd, name)) {
      // THE REMEDY DEPENDS ON THE ROLE. "Clear the binding" is the right way
      // out for the primary and the wrong one for a secondary, where it would
      // throw away the primary and every other secondary to refuse one name;
      // the Fable round on 7efbad1 found the briefing sending a user there.
      // IDENTIFIERS IN AN ACTIONABLE COMMAND GO THROUGH `identifierForCall`.
      // Raising the cap (round on 1fad78c) fixed the truncation and left the
      // other half: a primary named `team"notes` produced
      // `{ vault: "team"notes" }`, an invalid call (Codex on faf5b4b). The
      // JSON literal is lossless and correctly escaped, and it brings its own
      // quotes — so there are none around it here.
      const primaryShown = identifierForCall(bound.vault);
      const remainder = bound.also.filter((n) => n !== name).map(identifierForCall).join(', ');
      throw new Error(
        bound.vault === name && bound.inheritedFrom
          ? `confirm_workspace_binding: this git worktree inherits "${shown}" as its primary from its main checkout `
            + `"${safeForMessage(String(bound.inheritedFrom), 200)}", so that vault cannot be refused here — a binding in `
            + 'force is the opposite answer, and a clear here clears nothing (the entry is the main checkout\'s). Bind '
            + 'this worktree to another vault first (confirm_workspace_binding({ vault })), or change the main '
            + 'checkout\'s binding; then refuse.'
          : bound.vault === name
          ? `confirm_workspace_binding: this workspace is bound to "${shown}" as its primary, so that vault cannot be `
            + 'refused — a binding in force is the opposite answer. Clear the binding first '
            + '(confirm_workspace_binding({ clear: true })), or bind the workspace elsewhere; then refuse.'
          : `confirm_workspace_binding: "${shown}" is a SECONDARY of this workspace (in \`also\`), so it cannot be `
            + 'refused — a binding in force is the opposite answer. Re-confirm the binding without it first '
            + `(confirm_workspace_binding({ vault: ${primaryShown}, also: [${remainder}] })), then refuse.`,
      );
    }
    alreadyRefused = readRefusals(cfg, cwd).has(name);
    return withRefusal(cfg, cwd, name);
  }, io);

  // The live registry hears the answer in the same session: the very next
  // `list_vaults` reports the proposal as `refused`, and the briefing of the
  // next session says nothing — under `--no-watch` as everywhere else.
  registry.workspaceRefusals = readRefusals(next, cwd);
  const hint = refreshRegistryBindingHint(registry);
  const silencesCurrentHint = hint?.status === HINT_STATUS.REFUSED && hint.hint === name;

  // THE PORTABLE HALF. The file is the loader's record, never a path composed
  // from `cwd` — the same discipline as the one-time import — and it has to
  // be THIS workspace's file, so a test seam pointing `cwd` elsewhere cannot
  // make the tool write into the directory the process was started in.
  //
  // A WORKSPACE FILE PROPOSES A VAULT THROUGH TWO LINES — the default-vault
  // hint and the lock hint, which the one-time import decides first. The
  // reader (`dotenvRefusalHint`) honours a refusal beside either; the first
  // version of this writer looked at the default line alone, so a workspace
  // whose only proposal was `OBSIDIAN_ROUTER_LOCKED=X` got a config-only
  // refusal, and after a reinstall the untouched file had X imported LOCKED
  // despite the explicit no (Codex, both engines, round on 1fad78c).
  const proposalKey = ['OBSIDIAN_ROUTER_DEFAULT_VAULT', 'OBSIDIAN_ROUTER_LOCKED'].find((envKey) => {
    const source = envKeySourceFile(envKey);
    return Boolean(source)
      && envKeyOrigin(envKey) === ENV_ORIGINS.WORKSPACE_DOTENV
      && process.env[envKey] === name
      && canonicalWorkspaceKey(path.dirname(source)) === key;
  }) || null;
  const file = proposalKey ? envKeySourceFile(proposalKey) : null;
  const fileProposedThisVault = Boolean(file);
  let hintWritten = false;
  let hintError = null;
  if (fileProposedThisVault) {
    // Best effort: the refusal is in force from the config alone. A file the
    // process cannot write costs the reinstall memory, nothing else, and the
    // answer says which half is missing rather than failing a call that did
    // record the user's decision.
    //
    // QUOTED WHEN THE NAME HAS WHITESPACE, exactly as `--attach` quotes the
    // proposal line it stands beside: a `.env` is also sourced by shells, and
    // the loader strips matched outer quotes on read, so the two lines are
    // read back as the same name.
    const literal = /\s/.test(name) ? `"${name}"` : name;
    try {
      await upsertDotenv(file, REFUSED_VAULT_KEY, literal);
      hintWritten = true;
    } catch (err) {
      hintError = err?.message || String(err);
    }
  }

  const where = hintWritten
    ? `, and ${REFUSED_VAULT_KEY}=${shown} was written to ${file} beside the line that proposed it. That line is the portable half: it survives an uninstall of the router and makes the question be asked once more, with this context, after a reinstall — it silences nobody by itself, so a clone of this repository carrying it is at worst asked once. It may travel with the project if the file is committed.`
    : fileProposedThisVault
      ? `. ${REFUSED_VAULT_KEY} could NOT be written to ${file} (${safeForMessage(hintError || 'unknown error', 120)}): the refusal is in force from your config alone; only the memory that would survive a reinstall is missing.`
      : `. Nothing was written to this project's .env: as the router loaded it, neither its OBSIDIAN_ROUTER_DEFAULT_VAULT nor its OBSIDIAN_ROUTER_LOCKED line proposed "${shown}" (the host may have; a line the host overrode does not count), and a refusal is written only beside a line the router took from the file.`;
  return {
    refused: true,
    vault: name,
    workspace: key,
    alreadyRefused,
    silencesCurrentHint,
    hintWritten,
    envPath: hintWritten ? file : undefined,
    hintError,
    message:
      (alreadyRefused
        ? `"${shown}" was already refused for this workspace; nothing changed in your router config`
        : `Refused: this workspace will not be asked about the vault "${shown}" again. Recorded in your own router config, which is the answer that silences the question`)
      + where
      + ` Bind it later with confirm_workspace_binding({ vault: ${called} }) — which drops the refusal — or take the refusal back with confirm_workspace_binding({ retract: ${called} }).`,
  };
}

/**
 * Take a refusal back — `confirm_workspace_binding({ retract })`. The config
 * half only: a proposal naming that vault is signalled again, as any
 * unanswered proposal is. The file's `OBSIDIAN_ROUTER_REFUSED_VAULT` line, if
 * any, is left alone on purpose — it is a memory that a refusal happened, not
 * an answer, and the briefing reads it as exactly that.
 *
 * @param {{ registry: object, cwd: string, key: string, configPath: string, io: object }} ctx
 * @param {string} name
 */
async function retractRefusal({ registry, cwd, key, configPath, io }, name) {
  const shown = safeForMessage(name, 80);
  let had = false;
  const next = updateConfigBindings(configPath, (cfg) => {
    had = readRefusals(cfg, cwd).has(name);
    return withoutRefusal(cfg, cwd, name);
  }, io);
  registry.workspaceRefusals = readRefusals(next, cwd);
  refreshRegistryBindingHint(registry);
  return {
    retracted: had,
    vault: name,
    workspace: key,
    message: had
      ? `The refusal of "${shown}" is withdrawn: a proposal naming it is signalled again, like any proposal `
        + 'this workspace has not answered. This project\'s .env is left as it is — an '
        + `${REFUSED_VAULT_KEY} line there, if any, records that a refusal happened, and is read as that.`
      : `No refusal of "${shown}" was recorded for this workspace; nothing changed.`,
  };
}

/**
 * Drop a binding-imposed lock and RE-DERIVE what the host imposes, if
 * anything. The host's `OBSIDIAN_ROUTER_LOCKED` is an authority the binding
 * may have been shadowing; removing the binding must restore it, not erase
 * it. Validated against the live vault set like every other lock candidate:
 * a host lock naming a vault that is gone yields no lock, not a broken one.
 */
function releaseBindingLock(registry) {
  const fromHost = authoritativeLockedVault();
  // "Validated against the live vault set like every other lock candidate" —
  // and, since Phase 2, against REACHABILITY too, exactly as `validateLock`
  // does at start-up: a host lock naming a vault this workspace cannot reach
  // was rejected when the server started, and re-deriving it here without
  // that half of the check handed it back — `lockedVault` set to a name
  // `resolveVault()` refuses, every call failing until `unlock_vaults`.
  // Found in review round 3, one site over from the start-up fix.
  const active = fromHost
    && (registry.vaults || []).some((v) => v.name === fromHost)
    && isVaultReachable(fromHost, registry);
  registry.lockedVault = active ? fromHost : null;
  registry.lockSource = active
    ? { origin: 'host', variable: 'OBSIDIAN_ROUTER_LOCKED' }
    : { origin: 'unset', variable: null };
}

/** Exported for tests only. */
export const _internals = { CONFIRMED_VIA, defaultConfigDir: path.dirname, releaseBindingLock };

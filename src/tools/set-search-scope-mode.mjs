/**
 * set_search_scope_mode — record, for THIS workspace, whether an agent may
 * search EVERY reachable vault (`search` / `search_smart` with `vault: "*"`),
 * including vaults that are not bound to it.
 *
 * Asked for by the maintainer on 2026-11-22, from the vault panel, as a single choice:
 *
 *   - `auto`  — « Autoriser la recherche automatique dans tous les vaults
 *               accessibles, même non liés au workspace » : "*" passes
 *               without `confirmAllVaults`.
 *   - `ask`   — « Autoriser la recherche sur demande … » : "*" needs
 *               `confirmAllVaults: true`, set only after the user's yes. The
 *               DEFAULT; recording it removes the field from the binding.
 *   - `never` — « Ne jamais autoriser de recherches dans des vaults non liés au
 *               workspace » : "*" is refused whatever the call carries.
 *
 * The rule it tunes is helpers/search-scope.mjs (decision
 * recherche-globale-sur-accord). `"@bound"` is never affected.
 *
 * WHERE THE ANSWER LIVES — on the binding record of this workspace, as
 * `searchScope`, through `updateConfigBindings` (the one writer of that
 * section, with its inter-process lock and atomic write), exactly like
 * `primaryTier` and `alsoPaused`. A workspace with no binding has nothing to
 * tune: there, "*" is free and the tool refuses.
 *
 * WHAT IT WILL NOT DO
 *   - Run on a gated deployment (OBSIDIAN_ROUTER_READONLY / ALLOWED_VAULTS /
 *     USER_ID): one caller's answer would stand for every tenant.
 *   - Rewrite a binding the router had to repair to read.
 *
 * Changing it is the USER's call, in both directions (the description says
 * so): like the write tiers, this is hygiene against inadvertence, and an
 * agent that set it itself would defeat its purpose.
 *
 * LOOSENING NEEDS THE PANEL (maintainer, 2026-11-22). A permission rule that lets
 * the panel's click through in Claude Code's auto mode lets the MODEL's call
 * through too — Claude Code does not tell them apart — so the model could
 * move "ask" to "auto" and then search everywhere unasked. Hence two locks:
 *   1. here: a change towards a LOOSER mode (never → ask → auto) is refused
 *      unless the call carries `fromVaultPanel: true`;
 *   2. in the vault panel mod (hooks/vault-panel/register.tsx): a `tool.call`
 *      hook — which hears the MODEL's tool calls, never the mod's own
 *      `$.mcp.call` (a separate `mcp.call` event) — denies any model call to
 *      this tool that carries `fromVaultPanel`.
 * Tightening stays open to anyone. What this does NOT stop: a host without the
 * panel mod (another MCP client) whose agent forges the field against the
 * description, and an agent with a shell editing the config file by hand.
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
  rawBindingEntry,
  bindingIncoherences,
  registryIncoherences,
  registryFactsFor,
  bindingRepairFor,
  BINDING_REPAIR_REQUIRED_CODE,
  SEARCH_SCOPE_MODES,
  bindingEntryAliases,
  assertBindingAsRead,
} from '../helpers/workspace-bindings.mjs';
import { isGatedDeployment, gatedDeploymentRefusal } from '../helpers/workspace-dotenv.mjs';

export const TOOL_NAME = 'set_search_scope_mode';

/** The panel's mark — the one argument the vault panel mod refuses to the model. */
export const FROM_VAULT_PANEL_PROP = 'fromVaultPanel';
export const LOOSEN_NEEDS_PANEL_CODE = 'ERR_SEARCH_SCOPE_LOOSEN_NEEDS_PANEL';

// Strictest first: a move up this list loosens.
const STRICTNESS = Object.freeze({ never: 0, ask: 1, auto: 2 });

const MODE_WORDS = Object.freeze({
  auto: 'searching every reachable vault is allowed WITHOUT asking',
  ask: 'searching every reachable vault is allowed only after the user said yes (confirmAllVaults)',
  never: 'searching vaults outside this workspace\'s binding is NEVER allowed',
});

export const TOOL_DEFINITION = {
  name: TOOL_NAME,
  description:
    'Record, for the CURRENT workspace, whether search / search_smart may query EVERY reachable vault '
    + '(vault: "*"), including vaults not bound to this workspace. Three modes: "auto" = allowed without asking '
    + '(no confirmAllVaults needed); "ask" = allowed only with confirmAllVaults: true, after the user said yes '
    + '(the default — recording it removes the setting); "never" = refused whatever the call carries. vault: '
    + '"@bound" (the bound vaults) is never affected. Recorded on this workspace\'s binding in the user\'s own '
    + 'router config (list_vaults → workspaceBinding.searchScope; absent means "ask"). Changing it is the USER\'s '
    + 'call, in both directions — the vault panel offers it; never change it on your own initiative, and never '
    + 'to get past a refusal. LOOSENING (never → ask → auto) is refused to an agent: only the user\'s click in the '
    + 'vault panel (Configuration tab) loosens it — if the user asks you to loosen it, tell them to click there. '
    + 'Tightening (towards "never") you may do when the user asks. Needs a workspace binding. Not available on a '
    + 'gated deployment (OBSIDIAN_ROUTER_READONLY / ALLOWED_VAULTS / USER_ID).',
  inputSchema: {
    type: 'object',
    properties: {
      mode: {
        type: 'string',
        enum: [...SEARCH_SCOPE_MODES],
        description: '"auto" | "ask" | "never" — see the tool description for what each means.',
      },
      [FROM_VAULT_PANEL_PROP]: {
        type: 'boolean',
        description: 'Set ONLY by the vault panel\'s own click. NEVER set it yourself: it is the user\'s gesture, '
          + 'and in Claude Code the panel refuses any agent call that carries it.',
      },
      ifBindingDigest: {
        type: 'string',
        description: 'Precondition: list_vaults → workspaceBindingOnFile.digest. The scope is recorded only if this workspace\'s binding entry is still the one with that digest; otherwise the call is refused and nothing is written.',
      },
    },
    required: ['mode'],
    additionalProperties: false,
  },
};

/**
 * Record the search scope of the current workspace.
 *
 * @param {object} registry the live registry — the binding is read from it and updated on it
 * @param {{ mode?: string }} args
 * @param {{ cwd?: string, readFile?: Function, writeFile?: Function }} [seams] test seams
 */
export async function setSearchScopeMode(registry, args = {}, seams = {}) {
  const {
    cwd = process.cwd(),
    readFile = (p) => fs.readFileSync(p, 'utf8'),
    writeFile = (p, c) => writeFileAtomicSync(p, c),
  } = seams;

  const configPath = registry?.configPath;
  if (!configPath) {
    throw new Error(`${TOOL_NAME}: the router has no config path — nothing to record the mode into.`);
  }
  const key = canonicalWorkspaceKey(cwd);
  if (!key) {
    throw new Error(`${TOOL_NAME}: no usable working directory, so there is no workspace to set it for.`);
  }
  if (isGatedDeployment()) {
    throw gatedDeploymentRefusal(TOOL_NAME, 'the search scope');
  }
  const mode = typeof args.mode === 'string' ? args.mode.trim().toLowerCase() : args.mode;
  if (!SEARCH_SCOPE_MODES.includes(mode)) {
    throw new Error(
      `${TOOL_NAME}: \`mode\` must be one of ${SEARCH_SCOPE_MODES.map((m) => `"${m}"`).join(', ')} `
      + `(got ${safeForMessage(JSON.stringify(args.mode), 60)}).`,
    );
  }

  const io = { readFile, writeFile };
  let previousMode = null;
  // Decided INSIDE the config lock, against the file as it is — never against
  // `registry.workspaceBinding`, which another session may have overtaken.
  const next = updateConfigBindings(configPath, (cfg) => {
    assertBindingAsRead(cfg, cwd, args.ifBindingDigest, TOOL_NAME);
    const existing = readBinding(cfg, cwd);
    if (!existing) {
      throw new Error(
        `${TOOL_NAME}: this workspace has no binding, so there is nothing to set — without a binding, `
        + 'vault: "*" is free here. Bind the workspace first: confirm_workspace_binding({ vault: <primary>, also: [...] }).',
      );
    }
    // A CHOICE THIS SESSION WOULD NOT ENFORCE IS NOT RECORDED — the rule
    // set_primary_vault_mode follows: where another session re-bound the
    // workspace to another primary since this one started, the file and this
    // session disagree, and the panel would tick a choice not in force here
    // (Codex, review round 4). Nothing is written; the session restarts.
    // Not the primary alone: "never" is enforced against the binding's
    // MEMBERSHIP (which vaults are bound, which paused), so a session whose
    // secondaries differ from the file's would apply the choice to another
    // set of vaults than the one recorded (Codex, review round 5).
    const sameSet = (a, b) => {
      const x = [...new Set(Array.isArray(a) ? a : [])].sort();
      const y = [...new Set(Array.isArray(b) ? b : [])].sort();
      return x.length === y.length && x.every((n, i) => n === y[i]);
    };
    // Another spelling of this workspace in the file (a hand edit) would be
    // collapsed — lost — by the write: refuse, as list_vaults' `aliases`
    // tells the user to repair first (Codex, review round 6).
    if (bindingEntryAliases(cfg, cwd).length > 0) {
      throw new Error(
        `${TOOL_NAME}: the config holds this workspace under more than one spelling (a hand edit); writing now `
        + 'would collapse them. NOTHING WAS RECORDED. Repair the config first (list_vaults → workspaceBindingOnFile.aliases).',
      );
    }
    const live0 = registry.workspaceBinding;
    if (!live0 || live0.vault !== existing.vault
      || !sameSet(live0.also, existing.also) || !sameSet(live0.alsoPaused, existing.alsoPaused)) {
      throw new Error(
        `${TOOL_NAME}: the config file and THIS session do not hold the same binding for this workspace `
        + `(file: "${safeForMessage(existing.vault, 80)}" + ${existing.also.length} secondaries; this session: `
        + `${live0 ? `"${safeForMessage(String(live0.vault), 80)}" + ${(live0.also ?? []).length} secondaries` : 'no binding'}) `
        + '— another session changed it since this one started, so a choice recorded now would apply here to '
        + 'other vaults than the ones recorded. NOTHING WAS RECORDED. Restart the session, then choose again.',
      );
    }
    previousMode = existing.searchScope || 'ask';
    // Loosening is the panel's click alone (see the header). Decided against
    // the FILE, inside the lock: the mode in force is what is being loosened.
    // An unreadable stored value reads as "never" (normalizeSearchScope), so
    // any change away from it counts as loosening.
    const was = STRICTNESS[previousMode] ?? STRICTNESS.never;
    if (STRICTNESS[mode] > was && args[FROM_VAULT_PANEL_PROP] !== true) {
      const err = new Error(
        `${TOOL_NAME}: loosening the search scope (from "${previousMode}" to "${mode}") is the user's click in `
        + 'the vault panel (Configuration tab → search outside the bound vaults), never an agent\'s call. '
        + 'NOTHING WAS RECORDED. Tell the user to choose it there; tightening (towards "never") stays open to you.',
      );
      err.code = LOOSEN_NEEDS_PANEL_CODE;
      throw err;
    }
    // An explicit "ask" left in the file by a hand edit is cleaned up when
    // "ask" is chosen again: the default is never written down (round 4).
    const raw0 = rawBindingEntry(cfg, cwd);
    const storesDefault = mode === 'ask' && raw0 && typeof raw0 === 'object' && raw0.searchScope !== undefined;
    if (previousMode === mode && !storesDefault) return cfg;
    const raw = rawBindingEntry(cfg, cwd);
    const incoherences = bindingIncoherences(raw);
    if (incoherences.length) {
      incoherences.push(...registryIncoherences(raw, registryFactsFor(cfg, registry.vaults)));
      const err = new Error(
        `${TOOL_NAME}: the search scope was NOT recorded and NO BINDING WAS WRITTEN. `
        + bindingRepairFor(cfg, cwd, raw, incoherences),
      );
      err.code = BINDING_REPAIR_REQUIRED_CODE;
      throw err;
    }
    return withBinding(cfg, cwd, { ...existing, searchScope: mode });
  }, io);

  // THE LIVE REGISTRY LEARNS WHAT THE FILE NOW SAYS, when this session holds
  // the same primary: the search scope reads `registry.workspaceBinding` on
  // every call, so the choice is in force at once.
  const fileBinding = readBinding(next, cwd);
  registry.workspaceRefusals = readRefusals(next, cwd);
  const live = registry.workspaceBinding;
  // Always true here — the transform refused otherwise — kept as the guard
  // the next reader of this block would otherwise have to prove.
  const sameLive = !!live && !!fileBinding && live.vault === fileBinding.vault;
  if (sameLive) {
    // `inheritedFrom` and the provenance follow the FILE, as in
    // set_primary_vault_mode: a git worktree's first write has just given it
    // an entry of its own (Codex, review round 4).
    const { searchScope: _drop, inheritedFrom: _was, ...withoutScope } = live;
    const provenance = live.inheritedFrom && !fileBinding.inheritedFrom
      ? { confirmedAt: fileBinding.confirmedAt, confirmedVia: fileBinding.confirmedVia }
      : {};
    const rest = typeof fileBinding.inheritedFrom === 'string'
      ? { ...withoutScope, ...provenance, inheritedFrom: fileBinding.inheritedFrom }
      : { ...withoutScope, ...provenance };
    registry.workspaceBinding = fileBinding.searchScope && fileBinding.searchScope !== 'ask'
      ? { ...rest, searchScope: fileBinding.searchScope }
      : rest;
  }
  const inForceHere = sameLive ? (registry.workspaceBinding.searchScope || 'ask') : null;

  return {
    workspace: key,
    mode,
    previousMode,
    modeInForceHere: inForceHere,
    message:
      `In this workspace, ${MODE_WORDS[mode]}`
      + (previousMode === mode ? ' (unchanged).' : ` (was: ${previousMode}).`)
      + (inForceHere === null
        ? ' NOTE: THIS session holds another binding than the one in the config file (another session re-bound '
          + 'the workspace since it started), so the setting is NOT applied here. Restart the session before relying on it.'
        : ' THIS session applies it at once.')
      // R4 (Codex, round 6): a session lock refuses every multi-vault search
      // whatever the scope — said, so "allowed" is not read as "possible now".
      + (registry.lockedVault
        ? ` NOTE: this session is currently locked to "${safeForMessage(String(registry.lockedVault), 80)}": `
          + 'multi-vault searches stay refused until unlock_vaults.'
        : '')
      + ' Recorded in your own router config, for this workspace only; sessions already open pick it up when '
      + 'they next reload the router\'s config.',
  };
}

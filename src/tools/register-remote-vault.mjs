/**
 * register_remote_vault — MCP tool. Register, from the conversation, a REMOTE
 * vault that is ALREADY OPEN and already reachable over the network — without
 * requiring a hand edit of config.json.
 *
 * Decision ergonomie-creation-liaison-vaults §2 (2026-09-04, ACCEPTED). The
 * `remoteVaults` shape already works — registry.mjs has read `{name, baseUrl,
 * apiKey, ...}` since v0.9.0 — what was missing was a way to fill it in from a
 * session rather than editing the file by hand.
 *
 * ALWAYS writes to config.json — the router's OWN config — NEVER to a
 * workspace `.env`: the apiKey is a bearer token, and
 * `transport-des-cles-de-vault` is unconditional about where a key may live.
 *
 * GATED DEPLOYMENTS (OBSIDIAN_ROUTER_USER_ID): registered in LOCAL_ONLY_TOOL_
 * NAMES in src/index.mjs, hidden and refused there — NOT because it touches
 * local disk (it doesn't), but because MCPHub's multi-tenant instances all
 * read the SAME central config.json (registry.mjs, ALLOWED_VAULTS comment).
 * Left open, one tenant could plant a `remoteVaults` entry whose NAME another
 * tenant's OBSIDIAN_ROUTER_ALLOWED_VAULTS happens to include — that tenant's
 * sessions would then be silently routed through a vault (baseUrl + apiKey)
 * the planting tenant chose. plan_vault/provision_vault are excluded for a
 * different reason (they write to the HOST filesystem); this tool joins the
 * same Set for this one.
 */

import { updateConfigBindings } from '../helpers/workspace-bindings.mjs';
import { safeForMessage } from '../helpers/sanitize.mjs';
import {
  remoteVaultEntryFromArgs,
  assertNameFree,
  nameCollides,
  collisionMessage,
  withRemoteVaultEntry,
} from '../helpers/remote-vault-entry.mjs';

// The argument checks and the entry they make live in
// helpers/remote-vault-entry.mjs, shared with scripts/family-access.mjs
// `family-register`: one rule for both ways of registering a vault.

/**
 * @param {object} registry the live registry (used for `configPath`)
 * @param {object} args tool input — see the schema in src/index.mjs
 * @param {{ readFile?: Function, writeFile?: Function }} [seams] test seams,
 *   threaded straight through to updateConfigBindings — omitted in production.
 */
export async function registerRemoteVaultTool(registry, args = {}, seams = {}) {
  const { name, baseUrl, entry, localPathDeclared } = remoteVaultEntryFromArgs(args);

  // FAIL BEFORE WRITING, not after — the same deployment-wide policy
  // loadRegistry enforces at (re)load (registry.mjs's ENFORCE_WG_OR_LOOPBACK
  // section). Skipping this pre-check would let a public-TLS baseUrl (a
  // transport this tool and docs/remote-vaults.md explicitly endorse) get
  // written, return a confident `registered: true`, and then fail silently at
  // the next reload — logged to the server's stderr only, never surfaced to
  // the calling session, leaving the vault permanently unreachable behind a
  // response that claimed success.
  const configPath = registry && registry.configPath;
  if (!configPath) {
    throw new Error('register_remote_vault: the router has no config path — nothing to write into.');
  }

  // Case-insensitive (helpers/remote-vault-entry.mjs, nameCollides).
  // AGAINST BOTH THE LIVE REGISTRY AND THE CONFIG JUST RE-READ — same split as
  // confirm_workspace_binding's assertBindable, one file over, and for the same
  // reason. The live registry is what THIS session can already see, including a
  // `VAULT_*` env-var vault, which is never in config.json at all (registry.mjs:
  // "a VAULT_* entry OVERRIDES any same-name vault already added from
  // portRegistry or remoteVaults") — a collision there would not be a security
  // hole, but the newly-written entry would silently lose to the env var at the
  // next reload, which is worth refusing up front rather than shipping quietly
  // broken. The file re-read INSIDE THE LOCK is what catches a race against
  // another session or process writing the same name concurrently.
  const liveNames = registry && Array.isArray(registry.vaults) ? registry.vaults.map((v) => v.name) : [];
  if (liveNames.some((n) => nameCollides(n, name))) {
    throw new Error(collisionMessage(name));
  }

  // WHETHER THE FILE DISABLES THIS NAME, read inside the lock: registering a
  // name `disabledVaults` lists writes a descriptor the loader will skip, and
  // the message promised it "becomes reachable" (Codex, round 16, W5).
  let disabledNow = false;
  updateConfigBindings(configPath, (cfg) => {
    assertNameFree(cfg, name, undefined, process.cwd());
    const { next, disabled } = withRemoteVaultEntry(cfg, entry);
    disabledNow = disabled;
    return next;
  }, { ...seams, suppliesBinding: false });

  return {
    registered: true,
    name,
    baseUrl,
    disabled: disabledNow,
    // DECLARED, NOT VERIFIED — said in the result, so nobody reads the stored
    // field as a checked fact.
    ...(localPathDeclared
      ? {
        localPath: { path: entry.localPath, status: 'declared' },
        localPathNote:
          'localPath was stored as declared: the server cannot check that this directory holds the same '
          + `files as the vault. Verify it from a terminal with \`setup-vault.mjs --attach "${safeForMessage(name, 60)}" --local-path <dir>\`.`,
      }
      : {}),
    message:
      `Registered remote vault "${name}" in your router config (never in a workspace .env). `
      + (disabledNow
        ? '`disabledVaults` names it, so no session will load it until it is removed from that list. '
        // REGISTERED IS NOT REACHABLE: the router loads it at the next reload
        // or restart, and under vaultReach "declared" a workspace reaches it
        // only once it declares it (round 16).
        : 'This session loads it at the next config reload — or at the next restart if this server was '
          + 'started with --no-watch; with vaultReach "declared" active, a workspace then reaches it once it '
          + 'declares it (confirm_workspace_binding) or `openVaults` lists it.'),
  };
}

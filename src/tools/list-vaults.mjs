/**
 * list_vaults — meta-tool that returns the catalogue of configured vaults
 * along with their online status and latency.
 *
 * Pings each ACTIVE vault in parallel. Disabled vaults are surfaced in a
 * separate `disabled[]` field with their reason — they are NOT pinged
 * (no point: they're hidden from the MCP surface, and pinging them
 * would just add latency and timeout noise).
 *
 * v0.10.0 — adds top-level `defaultVaultStatus` field. Surfaces whether
 * the default vault is reachable at session start, together with an
 * `obsidian://open?vault=<obsidianName>` URI the convention
 * `default-vault-health-check` uses to compose a clickable one-click
 * fix in the natural-language warning. See
 * `wiki/obsidian-mcp-router/router-ux-improvements-roadmap.md` Phase 1.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pingVault } from '../rest-client.mjs';
import { runningBuild } from '../helpers/build-identity.mjs';
import { defaultRouterConfigPath, readHookHeartbeat, sessionHooksStatus } from '../helpers/hooks-heartbeat.mjs';
import { pathBasename } from '../registry.mjs';
import {
  liveDisabledVaultNames,
  disabledSinceStart,
  DISABLED_SINCE_START,
  vaultMark,
} from '../helpers/vault-slug.mjs';
import { probeConversionToolbox } from '../helpers/conversion-readiness.mjs';
import { DEFAULT_PROJECT_ROOT as PROJECT_ROOT } from '../markdownify/markitdown.mjs';
import { isVaultReachable, isPausedSecondary } from '../helpers/vault-reach.mjs';
import { hiddenRegistryName, familyVaultName, pathKeys, vaultFolderKeys } from '../helpers/family-access.mjs';
import { sharingRequirement } from '../helpers/vault-sharing.mjs';
import { HINT_STATUS, bindingOnFileOf, hiddenBindingName, isSameReach, readBinding } from '../helpers/workspace-bindings.mjs';
import { classifyVaultReachability, REACHABILITY } from '../helpers/vault-reachability.mjs';
import { LIST_VAULTS_GUIDE } from '../helpers/list-vaults-guide.mjs';
import { portEntryOf } from '../helpers/port-registry.mjs';
import { viewAgentStatus, probeViewAgentHealth, VIEW_AGENT_SETUP } from '../helpers/view-link.mjs';
import { resolveInsecurePort } from '../helpers/click-to-open.mjs';
import { RECENT_LISTED, readActivity, vaultSource } from '../helpers/vault-activity.mjs';

/**
 * Can a session get a READ LINK for this vault from this router instance — said before it
 * asks, rather than discovered from a null (2026-10-11). Three providers, any one suffices:
 * the local click-to-open link (a plaintext port is known), a smart link (pure HMAC), or the
 * view agent (configured, its token readable, its /health not unreachable — an agent that
 * answers /health with an error may still serve /view, and a provider is free not to have
 * the route, so only "no answer at all" counts against it).
 *
 * `agentListsVault` is what the agent's /health says, when it says it: false is NOT a
 * refusal — view-agent-direct serves an undeclared vault from the vault hints — so it only
 * earns a hint.
 */
function readLinkFor(v, agent, health) {
  let clickToOpen = false;
  try { clickToOpen = resolveInsecurePort(v) != null; } catch { /* unknown → no local link */ }
  const viewLink = agent.smartLinks ? 'smart' : (agent.configured ? 'view-agent' : null);
  const agentListsVault = viewLink === 'view-agent' && Array.isArray(health.vaults)
    ? health.vaults.includes(v.name)
    : null;
  const agentUsable = viewLink === 'view-agent' && !agent.urlInvalid && !agent.tokenError
    && health.status !== 'unreachable';
  const available = clickToOpen || viewLink === 'smart' || agentUsable;
  let hint = null;
  if (!available && viewLink === 'view-agent') {
    hint = agent.urlInvalid
      ? 'OBSIDIAN_ROUTER_VIEW_AGENT_URL is not a valid http(s) URL'
      : agent.tokenError || `the view agent at ${agent.url} did not answer /health — check that it runs and that the network path (WireGuard) is up`;
  } else if (!available && v.type === 'remote') {
    hint = 'remote vault, and this router has no view agent — see viewAgent.hint';
  } else if (!available) {
    hint = 'no plaintext HTTP port is known for this vault, or its Local REST API HTTP server is off';
  } else if (!clickToOpen && agentListsVault === false) {
    hint = `the view agent does not list "${v.name}": it serves it only if it accepts vault hints (view-agent-direct does)`;
  }
  return { available, clickToOpen, viewLink, agentListsVault, hint };
}

/** The top-level `viewAgent` field: configuration, /health, and what to do when it matters. */
function viewAgentReport(agent, health, results) {
  const remote = results.filter((r) => r.type === 'remote').length;
  let hint = null;
  if (!agent.configured && !agent.smartLinks && remote > 0) {
    hint = `${remote} remote vault(s) here, and no view agent on this router instance: get_view_link is hidden and `
      + `no read link can be given for them. ${VIEW_AGENT_SETUP}`;
  } else if (agent.configured && agent.urlInvalid) {
    hint = 'OBSIDIAN_ROUTER_VIEW_AGENT_URL is not a valid http(s) URL.';
  } else if (agent.configured && agent.tokenError) {
    hint = `${agent.tokenError}.`;
  } else if (agent.configured && health.status === 'unreachable') {
    hint = `The view agent at ${agent.url} did not answer /health — check that it runs and that the network path (WireGuard) is up.`;
  }
  return {
    ...agent,
    health: health.status,
    vaultsListed: Array.isArray(health.vaults) ? health.vaults.length : null,
    hint,
  };
}

/**
 * The HTTPS port the router will actually dial, read back off the baseUrl it
 * composed. Cheaper and less forgeable than plumbing a second field down: the
 * baseUrl IS what the client uses, so a drift between it and any parallel field
 * would be invisible.
 */
function portFromBaseUrl(baseUrl) {
  try {
    const port = Number.parseInt(new URL(baseUrl).port, 10);
    return Number.isInteger(port) ? port : null;
  } catch {
    return null;
  }
}

/** What the router's own record says this vault's ports are. */
function registeredPortsFor(registry, vaultPath) {
  if (!vaultPath || !registry?.config) return { https: null, http: null };
  return portEntryOf(registry.config, vaultPath);
}

/**
 * The complete vocabulary of `*Source.origin` — the ONE authoritative list.
 * The tool description explains every one of these, a test proves it does, and
 * `listVaults` refuses to emit anything outside it. A tenth value is added
 * here first, and the test says where else it has to be explained.
 */
export const SETTING_ORIGINS = Object.freeze([
  'binding', 'workspace-dotenv', 'host', 'runtime', 'default', 'unset', 'unknown',
]);
// REMOVED in v0.126.0, with the cascade tiers that produced them: 'config'
// (config.json's `defaultVault`), 'first-healthy' and 'first-active'. Kept as
// a list so the description can say they are gone, and so a registry built by
// an older path that still carries one is reported as `unknown`, not as truth.
export const REMOVED_SETTING_ORIGINS = Object.freeze(['config', 'first-healthy', 'first-active']);
const SETTING_ORIGIN_SET = new Set(SETTING_ORIGINS);
/**
 * Build the `defaultVaultStatus` summary for the list_vaults response.
 *
 * Exported as a pure helper (no I/O) so unit tests can exercise the URI
 * composition + null cases without needing to ping real vaults.
 *
 * Parameters:
 *  - `defaultVaultName`: registry.defaultVault — the resolved slug, or
 *    null/undefined when no vault matched the resolution cascade.
 *  - `pingedResults`: the `results[]` array built by `listVaults`. Each
 *    entry must carry `{ name, type, path?, online, error?, missingApiKey? }`.
 *
 * Returns null when:
 *  - `defaultVaultName` is falsy (empty registry / no cascade match)
 *  - `defaultVaultName` doesn't match any entry in `pingedResults`
 *    (post-load mutation — leave for the convention layer to surface)
 *
 * Otherwise returns a frozen-shape object: `{ name, obsidianName, type,
 * online, error, missingApiKey, openUri, path }`. `path` is `null` for
 * remote vaults (no on-disk folder to derive a basename from).
 *
 * For LOCAL vaults the obsidian:// URI handler matches against the vault
 * label registered in Obsidian itself, which is the on-disk folder
 * basename WITH its on-disk casing. The router slug is lowercased
 * (defaultNameFromPath), so we need the exact-case basename here.
 *
 * For REMOTE vaults there's no local Obsidian to open. We still emit an
 * openUri using the router slug — the convention layer can branch on
 * `type !== 'local'` to skip the suggestion, but a remote vault MAY also
 * be opened locally if the user happens to have a clone, so surfacing
 * the URI is harmless.
 */
export function buildDefaultVaultStatus(defaultVaultName, pingedResults) {
  if (!defaultVaultName) return null;
  const def = pingedResults.find((r) => r.name === defaultVaultName);
  if (!def) return null;
  const defPath = def.path; // undefined for remote vaults
  const obsidianName = defPath ? pathBasename(defPath) : def.name;
  const openUri = `obsidian://open?vault=${encodeURIComponent(obsidianName)}`;
  return {
    name: def.name,
    obsidianName,
    type: def.type,
    online: def.online,
    error: def.error || null,
    missingApiKey: def.missingApiKey || false,
    openUri,
    path: defPath || null,
  };
}

// The vault activity this session may see: the vaults it reaches and the
// ones its binding names (a paused secondary is bound, not reached).
function activityInScope(registry, reached, hidden = () => false) {
  const binding = registry.workspaceBinding;
  const names = new Set([
    ...(reached ?? []).map((v) => v.name),
    ...(binding?.vault ? [binding.vault] : []),
    ...(Array.isArray(binding?.also) ? binding.also : []),
  ]);
  const all = readActivity(registry.configPath);

  // A family vault not active here is out of scope even when bound: its
  // recent file names are its content.
  // Only the files marked as those of the vault the name stands for NOW: one
  // without a mark (written before the source was recorded) may be another's.
  // Far more is kept than listed here: `read_recent_files` gives it, one vault
  // at a time.
  return Object.fromEntries(Object.entries(all).filter(([name]) => names.has(name) && !hidden(name)).map(([name, a]) => {
    // The first of that name, as `resolveVault` picks it.
    const vault = (registry.vaults ?? []).find((v) => v.name === name);
    const source = vault && vaultSource(vault);
    const own = source && Array.isArray(a?.recent) ? a.recent.filter((e) => e?.source === source) : [];
    // The date goes with the files: the last write may have been the other vault's.
    return [name, { lastWriteAt: own[0]?.at ?? null, recent: own.slice(0, RECENT_LISTED).map(({ path: p, at }) => ({ path: p, at })) }];
  }));
}

// HOW MUCH OF THE ANSWER (RTK borrowings, item 2.5). Measured on the
// transcripts of this machine (54 calls since 2026-11-16), the full answer had a
// median of 20,764 bytes, two thirds of them read by the vault panel and the
// diagnostic skills only: per-vault descriptions and read links, the sidecar
// activity, the toolbox and view-agent reports, the build and hook heartbeats,
// a reachability diagnosis repeated for every healthy vault, and one sentence
// repeated for every vault awaiting declaration. Every session pays for them at
// its first call. So the default is a SUMMARY that keeps everything a session
// acts on, and `detail: "full"` returns the answer as it was. Nothing is cut in
// silence: the summary names what it left out and how to get it (`omitted`).
export const LIST_VAULTS_DETAILS = Object.freeze(['summary', 'full', 'guide']);

// Top-level fields only the full answer carries, in the order they appear there.
export const SUMMARY_OMITTED_FIELDS = Object.freeze([
  'conversionToolbox', 'viewAgent', 'vaultActivity', 'portDiagnostics', 'routerBuild', 'sessionHooks',
]);

// Per-vault fields only the full answer carries. `reachability` is the one
// conditional omission: the summary keeps it for any vault that is NOT healthy,
// because there it is the explanation of the problem.
export const SUMMARY_OMITTED_VAULT_FIELDS = Object.freeze(['description', 'shownDescription', 'readLink']);

// The one sentence every vault awaiting declaration carried, word for word.
export const AWAITING_DECLARATION_REASON = 'not reachable from this workspace (vaultReach: "declared" — bind this '
  + 'workspace to it, or add it to `openVaults`)';

/**
 * Validates `list_vaults`'s arguments: none, or `{ detail }` with one of
 * LIST_VAULTS_DETAILS. Anything else is refused before any vault is pinged, so
 * a misspelt argument cannot silently return the summary to a caller that
 * asked for more.
 *
 * @param {unknown} args
 * @returns {'summary' | 'full' | 'guide'}
 */
export function listVaultsDetail(args) {
  // No argument at all (the dispatcher turns an absent `arguments` into {}).
  // `null` is a value, not an absence, and is refused below like any non-object.
  if (args === undefined) return 'summary';
  // A plain object only: a Map, a Date or an object that INHERITS `detail` would
  // otherwise read as {} and quietly get the summary (review of 616d02c).
  const proto = args !== null && typeof args === 'object' && !Array.isArray(args)
    ? Object.getPrototypeOf(args)
    : undefined;
  if (proto !== Object.prototype && proto !== null) {
    throw new Error('list_vaults: arguments must be a plain object, e.g. {} or { "detail": "full" }');
  }
  const extra = Reflect.ownKeys(args).filter((k) => k !== 'detail');
  if (extra.length > 0) {
    throw new Error(
      `list_vaults: unknown argument ${extra.map((k) => JSON.stringify(String(k))).join(', ')} — `
      + `the only argument is "detail" (${LIST_VAULTS_DETAILS.map((m) => `"${m}"`).join(', ')})`,
    );
  }
  if (!Object.prototype.hasOwnProperty.call(args, 'detail')) return 'summary';
  // Read once: a getter could answer differently on a second read. An explicit
  // `detail: undefined` is refused like any other value outside the two.
  const value = args.detail;
  if (!LIST_VAULTS_DETAILS.includes(value)) {
    throw new Error(
      `list_vaults: \`detail\` must be one of ${LIST_VAULTS_DETAILS.map((m) => `"${m}"`).join(', ')} `
      + `(got ${JSON.stringify(value) ?? String(value)})`,
    );
  }
  return value;
}

/**
 * The summary view of a full `list_vaults` answer. Pure: it reads `full` and
 * returns a new object, so the full answer stays the one source of every value.
 *
 * @param {object} full the object `listVaults(..., { detail: 'full' })` returns
 * @returns {object}
 */
export function summarizeListVaults(full) {
  const out = {};
  for (const [key, value] of Object.entries(full)) {
    if (SUMMARY_OMITTED_FIELDS.includes(key)) continue;
    out[key] = value;
  }
  out.detail = 'summary';
  out.vaults = (full.vaults || []).map((v) => {
    const slim = {};
    for (const [key, value] of Object.entries(v)) {
      if (SUMMARY_OMITTED_VAULT_FIELDS.includes(key)) continue;
      if (key === 'reachability' && value?.status === REACHABILITY.HEALTHY) continue;
      slim[key] = value;
    }
    return slim;
  });
  let awaiting = 0;
  out.disabled = (full.disabled || []).map((d) => {
    if (d.awaitingDeclaration === true && d.reason === AWAITING_DECLARATION_REASON) {
      awaiting += 1;
      const { reason, ...rest } = d;
      return rest;
    }
    return d;
  });
  out.omitted = {
    fields: [...SUMMARY_OMITTED_FIELDS],
    vaultFields: [...SUMMARY_OMITTED_VAULT_FIELDS, 'reachability (only when its status is "healthy")'],
    // Said once instead of once per vault: every disabled[] entry with
    // awaitingDeclaration true and no `reason` carries exactly this one.
    awaitingDeclarationReason: awaiting > 0 ? AWAITING_DECLARATION_REASON : null,
    howToGetAll: 'call list_vaults({ "detail": "full" })',
  };
  return out;
}

/**
 * The MCP handler. The arguments are checked FIRST, once: a refused call reads
 * neither the shared config nor the registry, and what was checked is what is
 * passed on (`{ detail }`), so an argument object cannot answer differently on
 * a second read (review rounds 1 and 2 of 616d02c).
 *
 * @param {() => object | null} readSharedConfig the config AS IT IS ON DISK
 */
export function makeListVaultsHandler(readSharedConfig) {
  return async (registry, args) => {
    const detail = listVaultsDetail(args);
    // Fixed text: neither the config nor the registry is read for it.
    if (detail === 'guide') return LIST_VAULTS_GUIDE;
    return listVaults(registry, readSharedConfig(), { detail });
  };
}

export async function listVaults(registry, sharedConfig = null, args = undefined) {
  const detail = listVaultsDetail(args);
  if (detail === 'guide') return LIST_VAULTS_GUIDE;
  const full = detail === 'full';
  // Reachability (decision portee-et-mode-ecriture-des-vaults §1, trap 4 of
  // the page: "list_vaults must keep SHOWING what's unreachable, never hide
  // it"). Computed LIVE against `registry.workspaceBinding` for the same
  // reason `resolveVault()` does — see helpers/vault-reach.mjs's header — so
  // this partition can never go stale relative to what resolveVault() would
  // actually accept a moment later. A no-op split (everything reachable)
  // when `vaultReach` is inactive, which is the default.
  const [reachable, unreachable] = registry.vaults.reduce(
    (acc, v) => { acc[isVaultReachable(v.name, registry) ? 0 : 1].push(v); return acc; },
    [[], []],
  );
  // THE ONE EXCEPTION TO 'keep showing what is unreachable': the family vault,
  // not activated here, is not named at all (helpers/family-access.mjs). A
  // name in this list is a name in the model's context.
  const hidden = (name) => hiddenRegistryName(name, registry);
  const unreachableShown = unreachable.filter((v) => !hidden(v.name));
  // A port diagnostic about an inactive family vault names it and its folder:
  // dropped like the vault (a collision with an ordinary vault included, so
  // the ordinary one's side of it shows only where the family vault is open).
  const hiddenFolderKeys = new Set([
    ...(registry.vaults || []).filter((v) => v && hidden(v.name)).flatMap(vaultFolderKeys),
    ...(familyVaultName(registry) && hidden(familyVaultName(registry)) && Array.isArray(registry.familyAccess?.keys)
      ? registry.familyAccess.keys.filter((k) => k.startsWith('path:'))
      : []),
    // the folders of its other names, loaded or not
    ...(familyVaultName(registry) && hidden(familyVaultName(registry)) && Array.isArray(registry.familyAccess?.aliasFolderKeys)
      ? registry.familyAccess.aliasFolderKeys
      : []),
  ]);
  const diagnosticHidden = (e) => !!e && (hidden(e.name)
    || [e.vaultPath, e.path, ...(Array.isArray(e.claimants) ? e.claimants.map((c) => c && c.vaultPath) : [])]
      .some((p) => pathKeys(p).some((k) => hiddenFolderKeys.has(k))));

  // The view agent's /health, probed WHILE the vaults are pinged — never after them, so a
  // session start pays max(ping, 2 s) at worst, not the sum. Without the token: see
  // probeViewAgentHealth.
  // Only when a remote vault is pinged: a router with local vaults alone has nothing to ask
  // the agent about, and a black-holed agent would cost every session start its 2 s (review).
  // The summary carries neither readLink nor viewAgent, so it neither reads the agent's
  // configuration (its token file included) nor waits on the probe.
  const agent = full ? viewAgentStatus(process.env) : null;
  const healthPromise = !full
    ? Promise.resolve(null)
    : reachable.some((v) => v.type === 'remote')
      ? probeViewAgentHealth({ env: process.env })
      : Promise.resolve({ status: agent.configured ? 'not-probed' : 'not-configured', vaults: null });

  const pinged = await Promise.all(
    reachable.map(async (v) => {
      const ping = await pingVault(v);
      // WHICH VAULTS DEMAND A PRECONDITION, said BEFORE a write is refused
      // rather than only by the refusal (Phase 4 of portee-ergonomie-refus-
      // roadmap, decision ergonomie-creation-liaison-vaults point 6). The
      // requirement is computed from the binding registry, so there is no
      // switch to read anywhere and no way for a caller to find out except by
      // being told: `list_vaults` is where a session looks.
      //
      // Both fields are ALWAYS present, even when false/null — the same
      // contract rule `disabled[]` follows one field down: a caller must never
      // have to tell "not shared" from "this router is too old to know".
      const sharing = sharingRequirement(v.name, registry, sharedConfig);
      return {
        name: v.name,
        type: v.type,
        baseUrl: v.baseUrl,
        path: v.path,
        // Full only: the summary leaves it out, so it does not even read it.
        description: full ? v.description : undefined,
        // What the person wrote of a remote vault in the panel, beside the text it was registered with.
        ...(full && v.shownDescription ? { shownDescription: v.shownDescription } : {}),
        isDefault: v.name === registry.defaultVault,
        online: ping.online,
        // WHY it is up or down, which `online` alone cannot say. The one that
        // matters is "rejected": a server answered on this vault's port and
        // refused this vault's key — EITHER something else holds the port OR
        // the stored key is stale, and from here the two are indistinguishable
        // (saying only the first was the first draft's mistake). That case used
        // to read as `online: true` — see pingVault. Always present, like the
        // two fields below it: a caller must never have to tell "not verified"
        // from "this router is too old to know".
        identity: ping.identity ?? 'unverified',
        latencyMs: ping.latencyMs,
        error: ping.error,
        missingApiKey: v.missingApiKey || false,
        writesRequireIfMatch: sharing.required,
        sharingReason: sharing.reason,
        // WHY it is in that state, and what — if anything — would help
        // (v0.94.0, lot 7). `online` and `identity` say WHAT was observed;
        // this says which of eight situations that adds up to, and it exists
        // to stop one sentence being given for most of them: "open this vault
        // in Obsidian" is right for exactly one. A window cannot take a port
        // back from another process, cannot refresh a stale key, and is not
        // needed at all to read a port that moved on disk.
        reachability: classifyVaultReachability({
          name: v.name,
          endpointState: {
            effectivePorts: { https: portFromBaseUrl(v.baseUrl), http: v.insecurePort ?? null },
            registeredPorts: registeredPortsFor(registry, v.path),
            // CARRIED FROM THE RESOLVER, not inferred here. This said `'disk'`
            // for every vault — remote registrations with no local `data.json`
            // included — and the first repair replaced that with a guess
            // (`httpEnabled !== null`, which is also true of `undefined`, and
            // which says nothing about where the HTTPS port came from anyway).
            // Only the loader knows; it now says so. (Adversarial rounds 1 and
            // 2, finding 9.)
            httpsSource: v.httpsSource ?? 'registry',
            httpEnabled: v.httpEnabled ?? null,
            issues: (registry.portDiagnostics || []).filter(
              (d) => d.path === v.path && d.kind !== 'port-drift' && d.kind !== 'port-unrecorded',
            ),
          },
          probeResult: {
            answered: ping.identity !== 'unreachable',
            authenticated: ping.identity === 'rejected' ? false : (ping.identity === 'confirmed' ? true : null),
            identity: ping.identity ?? 'unverified',
          },
          collisions: (registry.portCollisions || []).filter((f) => f.vaultPath === v.path),
        }),
      };
    }),
  );
  const health = await healthPromise;
  const results = full
    ? pinged.map((r, i) => ({ ...r, readLink: readLinkFor(reachable[i], agent, health) }))
    : pinged;

  // Disabled vaults from the registry's skipped[] list, PLUS any vault this
  // workspace cannot currently reach (not pinged, same reasoning as a
  // genuinely disabled vault: no point spending a round-trip on a name
  // resolveVault() would refuse anyway). Read-only metadata. Each entry has
  // { name, type, reason, awaitingDeclaration }. Always returned, even when
  // empty, so callers don't have to special-case "no disabled" vs "field
  // missing".
  //
  // TWO KINDS OF ABSENCE LIVED IN ONE ARRAY, AND THAT LOCKED A DOOR FROM THE
  // INSIDE. A vault the user DISABLED (or one the registry skipped as
  // malformed) is not a candidate for anything — the operator said no. A vault
  // that is merely UNREACHABLE under `vaultReach: "declared"` is the opposite:
  // it is registered, healthy and available, and the only thing missing is the
  // declaration the `bind-workspace` wizard exists to make. The wizard read
  // the array as one kind and excluded both, so on a workspace with no binding
  // and no `openVaults` it could offer nothing at all — and binding is what
  // would have made the candidates appear. Measured by the whole-lot review
  // (2026-09-06); it is trap 3 of the decision `portee-et-mode-ecriture-des-
  // vaults`, which required the binding TOOL to stay able to name such a
  // vault, one layer above where the trap actually bit.
  //
  // So the distinction is DATA, not prose a reader has to parse out of
  // `reason`: `awaitingDeclaration: true` means "registered and healthy, this
  // workspace has simply never declared it — bind it and it answers".
  // A VAULT DISABLED AFTER THIS SESSION STARTED is still in the catalogue and
  // unreachable, and read as "bind this workspace to it" — the very
  // declaration `confirm_workspace_binding` refuses for a disabled vault.
  // The FILE as it is now decides (Codex, round 15, pass B); the start-up copy
  // is the fallback when it cannot be read.
  // `null` when NEITHER the file nor a start-up copy could be read: then the
  // loader's verdict is the only one there is, and no re-enabling is claimed.
  // THE FILE AS IT IS NOW, through the one function the three doors that ask
  // this question share (round 17 — `lock_vault` had been left on the
  // start-up verdict). `null` here means neither the file nor this session's
  // copy could answer.
  const disabledNow = liveDisabledVaultNames(registry, fs.readFileSync);
  const disabledSince = (name) => disabledNow !== null && disabledNow.has(name);
  const disabled = [
    // A VAULT THE LOADER SKIPPED AS DISABLED that the file no longer disables
    // (re-enabled since start-up, `--no-watch`) is not "disabled": it is not
    // loaded yet (Codex, round 16, R103). And one whose current state could
    // not be read is neither: said as unverified rather than folded into the
    // start-up verdict (round 17).
    ...(registry.skipped || []).filter((s) => !hidden(s.name)).map((s) => {
      // ASKED UNCONDITIONALLY: the helper owns the "was it skipped AS
      // disabled?" test too, so no door re-derives it (round 17).
      const verdict = disabledSinceStart(registry, s.name, fs.readFileSync);
      return {
        name: s.name,
        type: s.type,
        reason: verdict === DISABLED_SINCE_START.REENABLED
          ? 'disabled when this session started; the config file no longer disables it — restart the session '
            + '(or wait for hot-reload) to load it'
          : verdict === DISABLED_SINCE_START.UNVERIFIED
            ? 'disabled when this session started; the config file could not be read just now, so whether it '
              + 'still disables it is unverified'
            : s.reason,
        awaitingDeclaration: false,
      };
    }),
    ...unreachableShown.map((v) => (isPausedSecondary(v.name, registry)
      ? {
        name: v.name,
        type: v.type,
        reason: 'paused for this workspace (a secondary of its binding, kept with its write tier — '
          + 'set_secondary_vault_mode with paused: false resumes it)',
        awaitingDeclaration: false,
      }
      : disabledSince(v.name)
      ? {
        name: v.name,
        type: v.type,
        // NO RESTART IS OWED for a descriptor this session already holds:
        // the declaration is what was missing, and it is refused while the
        // list names the vault (round 16 — "then restart" sent the reader to
        // a restart that declares nothing).
        reason: 'disabled (`disabledVaults` names it since this session started — a binding cannot name it while '
          + 'it does; remove it from that list, then bind this workspace to it)',
        awaitingDeclaration: false,
      }
      : {
        name: v.name,
        type: v.type,
        reason: AWAITING_DECLARATION_REASON,
        awaitingDeclaration: true,
      })),
  ];

  // Default vault health summary (v0.10.0) — null when no default vault
  // resolved (empty registry / no cascade match) OR when the resolved
  // default name isn't in the pinged results (pathological post-load
  // mutation; let the convention layer surface the inconsistency).
  const defaultVaultStatus = buildDefaultVaultStatus(registry.defaultVault, results);

  // Is the conversion toolbox provisioned? Eight tools go through markitdown
  // (a ninth, youtube, only degrades), and it is installed by an explicit
  // opt-in and never on its own — so a fresh install has them dormant with
  // nothing saying so until the first call ENOENTs mid-task. This is the
  // discovery call `meta-status` already makes, which is why the answer belongs
  // here rather than in a new tool. The counts live in one place,
  // `MARKITDOWN_TOOLS` / `MARKITDOWN_DEGRADED_TOOLS`, so prose like this cannot
  // drift away from them again.
  //
  // FILESYSTEM ONLY, no subprocess: the default-vault health-check convention
  // calls list_vaults at session start, and a Python probe on that path would
  // be a real cost paid by everyone to inform the few. `probeConversionToolbox`
  // never throws — a readiness check that could break discovery would be a far
  // worse trade than not knowing.
  // Full answer only (item 2.5): the summary does not carry it.
  const conversionToolbox = full
    ? probeConversionToolbox({ projectRoot: PROJECT_ROOT, env: process.env })
    : undefined;

  // WHERE each session setting came from (v0.88.0) — the "provenance" lot of
  // the accepted decision `liaison-workspace-vault-hors-depot`. A workspace is
  // very often a cloned repository, and its `.env` travels with it: until the
  // binding moves out of the repository, the router must at least be able to
  // say "this mode was chosen by this project's file, not by you" instead of
  // applying it silently. Each field is `{ origin, variable }`:
  //
  //   origin 'workspace-dotenv' — applied from `<cwd>/.env` by this process
  //          'host'             — already in the environment at start-up (the
  //                               MCP host's server declaration, a launcher, a shell)
  //          'runtime'          — set during this session by lock_vault /
  //                               set_auto_enrich_mode
  //          ('config', 'first-healthy', 'first-active' — REMOVED in v0.126.0:
  //                               nothing but a binding, the host or the cwd
  //                               being the vault chooses a default any more)
  //          'default'          — nothing set it; the documented default applies
  //          'unset'            — no value at all (not locked, no vault resolved)
  //          'unknown'          — a registry that predates this field, or one
  //                               built by a path that does not record it
  //   variable — the environment variable that carried it, or null
  //
  // The values are validated against the registry either way: a workspace file
  // can only ever name a vault the user already registered.
  // Written as literals rather than built from a variable, so the guard in
  // tests/setting-provenance.test.mjs — which collects `origin: '<literal>'`
  // across the producers and requires the tool description to explain every
  // one of them — can actually see these three. A fallback assembled from an
  // argument was invisible to it, and `unknown` went undocumented.
  const UNKNOWN = Object.freeze({ origin: 'unknown', variable: null });
  const UNSET = Object.freeze({ origin: 'unset', variable: null });
  const BY_DEFAULT = Object.freeze({ origin: 'default', variable: null });
  // The recorded source is VALIDATED at the boundary, not trusted: a registry
  // built by another path could carry a malformed object or an origin outside
  // the documented vocabulary, and this response is a contract. Anything that
  // does not typecheck becomes `unknown` — the answer for "cannot say".
  const sourceOr = (recorded, fallback) => {
    const ok = recorded
      && typeof recorded === 'object'
      && SETTING_ORIGIN_SET.has(recorded.origin)
      && (recorded.variable === null || typeof recorded.variable === 'string');
    if (ok) return recorded;
    return recorded ? UNKNOWN : fallback;
  };
  // The binding, validated at the boundary like everything else in this
  // response. A registry built by another path could carry anything, and a
  // half-formed binding is worse than none: a caller would phrase "you are
  // bound to undefined" at the top of a session. Rebuilt rather than passed
  // through, so extra fields cannot ride along into the contract.
  const bindingOrNull = (b) => {
    // A secondary that is the family vault, not active here, is left out of
    // the live copy as from every list (helpers/family-access.mjs). The file
    // still names it: `workspaceBindingOnFile` then says only `hidden`, and a
    // caller writes with confirm_workspace_binding's `change`.
    const str = (v) => typeof v === 'string' && v !== '' && !hidden(v);
    if (!b || typeof b !== 'object' || Array.isArray(b) || !str(b.vault)) return null;
    return {
      vault: b.vault,
      also: Array.isArray(b.also) ? b.also.filter(str) : [],
      locked: b.locked === true,
      confirmedAt: str(b.confirmedAt) ? b.confirmedAt : null,
      confirmedVia: str(b.confirmedVia) ? b.confirmedVia : null,
      // The write tier of each secondary, for THIS workspace — what the
      // "configure-secondary-vaults" conversation reads back before asking.
      alsoLocked: Array.isArray(b.alsoLocked) ? b.alsoLocked.filter(str) : [],
      alsoWritable: Array.isArray(b.alsoWritable) ? b.alsoWritable.filter(str) : [],
      // The secondaries this workspace paused (v0.107.0): in `also`, not reachable.
      alsoPaused: Array.isArray(b.alsoPaused) ? b.alsoPaused.filter(str) : [],
      // The write tier of the PRIMARY (v0.117.0): "writable" unless the user
      // narrowed it, and only while the stored tier still names this primary.
      primaryMode: b.primaryTier && b.primaryTier.vault === b.vault && ['locked', 'soft'].includes(b.primaryTier.mode)
        ? b.primaryTier.mode
        : 'writable',
      // The workspace's SEARCH SCOPE (2026-11-22, set_search_scope_mode):
      // whether search / search_smart may query every reachable vault —
      // "ask" (the default) unless the user chose "auto" or "never". An
      // unreadable stored value reads as "never", as the router applies it.
      searchScope: b.searchScope === undefined || b.searchScope === 'ask'
        ? 'ask'
        : (b.searchScope === 'auto' ? 'auto' : 'never'),
      // A GIT WORKTREE WITH NO ENTRY OF ITS OWN reads its main checkout's
      // binding (v0.123.0): the main checkout's path, or null when the
      // binding is this workspace's own.
      inheritedFrom: str(b.inheritedFrom) ? b.inheritedFrom : null,
    };
  };
  // The hint, same treatment. `status` must be one the classifier can produce
  // — anything else is a registry this build does not understand, and silence
  // beats a status a caller would branch on wrongly. Derived from the
  // classifier's own vocabulary rather than copied: the copy said "five" for
  // a whole release after the sixth status (`refused`) arrived, and a status
  // the classifier produces but this validator drops is a proposal the user
  // has answered being reported as no proposal at all.
  const HINT_STATUSES = new Set(Object.values(HINT_STATUS));
  // The four origins an ENVIRONMENT VARIABLE can have (ENV_ORIGINS), which is
  // a strict subset of SETTING_ORIGINS: the cascade tiers that read no
  // variable cannot be the origin of a proposal.
  const ENV_ORIGIN_SET = new Set(['workspace-dotenv', 'host', 'runtime', 'unknown']);
  const hintOrNull = (h) => {
    if (!h || typeof h !== 'object' || Array.isArray(h) || !HINT_STATUSES.has(h.status)) return null;
    return {
      status: h.status,
      hint: typeof h.hint === 'string' && h.hint ? h.hint : null,
      boundTo: typeof h.boundTo === 'string' && h.boundTo ? h.boundTo : null,
      // Whether the workspace file ITSELF says this proposal was refused here
      // before (OBSIDIAN_ROUTER_REFUSED_VAULT naming the same vault). A fact
      // about the file, carried whatever the status; it means something only
      // for a signalled one, where it is the reinstall case: the config that
      // held the answer is gone, and the file is the last memory of it.
      previouslyRefused: h.previouslyRefused === true,
      // WHERE the proposal came from. Constrained to the environment origins,
      // because a proposal only ever arrives through an environment variable:
      // an origin from elsewhere in SETTING_ORIGINS ("config", "binding", …)
      // would describe a tier that cannot make one, so it is dropped rather
      // than reported. The difference that matters here is `workspace-dotenv`
      // (this project's file) against `host` (the user's own MCP declaration);
      // naming the wrong one sends the user to the wrong file.
      origin: ENV_ORIGIN_SET.has(h.origin) ? h.origin : null,
      // WHICH of the file's two proposal lines carried it. `true` means
      // OBSIDIAN_ROUTER_LOCKED — the file is asking for a LOCKED binding, so
      // an acceptance that omits `locked: true` gives the user something other
      // than what they said yes to. False for the default-vault line, and for
      // a proposal that came from the host.
      byLock: h.byLock === true,
    };
  };
  // The one-time import's report. Three fields, all required, the vault name
  // among them — a report that could arrive half-formed would be worse than
  // none, because a caller would announce an import it cannot describe.
  const importedOrNull = (i) => {
    const str = (v) => typeof v === 'string' && v !== '';
    return i && typeof i === 'object' && !Array.isArray(i) && str(i.vault) && str(i.at)
      ? {
        vault: i.vault,
        at: i.at,
        // WHETHER THE IMPORT ALSO CARRIED A LOCK. A workspace file that had
        // `OBSIDIAN_ROUTER_LOCKED` set is migrated to a LOCKED binding, so
        // the isolation the user had persisted survives the upgrade — and a
        // caller that reported the import without saying the session is
        // restricted to one vault would be describing half of what happened.
        locked: i.locked === true,
        dotenvFile: str(i.dotenvFile) ? i.dotenvFile : null,
      }
      : null;
  };
  // The refusal has its own shape, so it has its own validator. Five string
  // fields, all required, and an origin that can only be the one origin a
  // refusal can have: a file is the only thing this rule refuses. Anything
  // else — a missing field, a number, an origin from somewhere else — is not
  // reported at all rather than reported half-true.
  const refusalOrNull = (recorded) => {
    const str = (v) => typeof v === 'string' && v !== '';
    const ok = recorded
      && typeof recorded === 'object'
      && str(recorded.value) && str(recorded.canonical) && str(recorded.reason)
      && recorded.origin === 'workspace-dotenv'
      && str(recorded.variable);
    // REBUILT, not passed through: a registry built by another path could
    // carry extra fields, and this response is a contract that says five. The
    // three source fields above are passed through because their shape is two
    // keys checked exhaustively; this one is wider and worth reconstructing.
    return ok ? {
      value: recorded.value,
      canonical: recorded.canonical,
      origin: recorded.origin,
      variable: recorded.variable,
      reason: recorded.reason,
    } : null;
  };

  const answer = ({
    // Which view this is: "full" here, "summary" once summarizeListVaults ran.
    detail: 'full',
    // NULL, not absent, when nothing chose: an unbound session has no default
    // vault (v0.126.0) and every call there names its vault.
    defaultVault: hidden(registry.defaultVault) ? null : registry.defaultVault ?? null,
    defaultVaultStatus,
    defaultVaultSource: sourceOr(registry.defaultVaultSource, registry.defaultVault ? UNKNOWN : UNSET),
    lockSource: sourceOr(registry.lockSource, registry.lockedVault ? UNKNOWN : UNSET),
    // A mode is present but nobody recorded WHO set it: `ClaudeAsk` is the
    // documented default, but it is also a value a host, a workspace file or a
    // tool call can set explicitly — so a mode with no source is `unknown`,
    // and only a registry carrying no mode at all is `default`.
    autoEnrichModeSource: sourceOr(registry.autoEnrichModeSource, registry.autoEnrichMode ? UNKNOWN : BY_DEFAULT),
    // What a workspace file asked for and did NOT get (v0.89.0) — the accepted
    // option 4 of the same decision. A SEPARATE field, deliberately, and not a
    // tenth value of SETTING_ORIGINS: `autoEnrichModeSource` answers "who chose
    // the mode in force", and a refused value chose nothing. Naming it there
    // would credit a file for the default that replaced it, which is the exact
    // lie the provenance lot was built to stop telling.
    //
    // Validated at the boundary like the sources above: a registry built by
    // another path could carry anything, and this response is a contract.
    // Anything that does not typecheck becomes null — "no refusal to report" —
    // because a half-formed refusal is worse than none.
    autoEnrichModeRefused: refusalOrNull(registry.autoEnrichModeRefused),
    // WHICH vaults this workspace is bound to (v0.90.0) — points 1-2 of the
    // same decision. Three states, and the difference matters to every caller
    // that phrases it for a human:
    //   an object          → bound to `vault`, plus `also[]` if several
    //   null               → NO binding: NO default vault (v0.126.0, unless the
    //                        host names one or the cwd is a vault), and the
    //                        reachable vaults — all registered ones, or only
    //                        `openVaults` under vaultReach "declared" — are
    //                        addressable by NAME only. Never "no vault".
    // `also` is information the router did not have before this lot: `--attach
    // a --also b` wrote only `a` to the dotenv file, and `b` lived solely in a
    // CLAUDE.md prose block the router never read.
    workspaceBinding: bindingOrNull(registry.workspaceBinding),
    // The reach switch and the vaults reachable WITHOUT a binding (v0.126.0),
    // so a caller — the vault panel first — can say "no primary; these can be
    // named explicitly" without re-reading config.json. `openVaults` is NOT a
    // source of default: it lists what a call may NAME.
    vaultReach: registry.vaultReach === 'declared' ? 'declared' : null,
    openVaults: Array.isArray(registry.openVaults)
      ? registry.openVaults.filter((n) => typeof n === 'string' && n !== '' && !hidden(n))
      : [],
    // config.json keys that no longer do anything (v0.126.0), reported and never
    // removed: the file is the user's. Today only `defaultVault`, which stopped
    // choosing the default vault — `{ key, value, note }` per entry, [] when clean.
    obsoleteConfigKeys: typeof registry.configuredDefault === 'string' && registry.configuredDefault !== ''
      ? [{
        key: 'defaultVault',
        value: hidden(registry.configuredDefault) ? null : registry.configuredDefault,
        note: 'Ignored since v0.126.0: config.json no longer chooses a default vault. Bind the workspace '
          + '(confirm_workspace_binding), set OBSIDIAN_ROUTER_DEFAULT_VAULT in the MCP host server '
          + 'declaration, or name the vault in each call. The key can be deleted.',
      }]
      : [],
    // THE ENTRY AS THE FILE HOLDS IT NOW, for a caller about to rewrite it
    // (v0.101.0, the vault panel). `workspaceBinding` above is the LIVE copy,
    // which can lag the file (`--no-watch`, a sibling session); a caller that
    // builds `{ vault, also }` from it and writes would put an old photograph
    // over newer work. This field is ONE read of the file: the digest is the
    // `ifBindingDigest` precondition confirm_workspace_binding checks inside
    // its write lock, and `vault`/`also` are the values it was taken on — a
    // caller computes its write from THESE and passes the digest, so the
    // write lands only on the entry it was computed from. null when the file
    // cannot be read.
    workspaceBindingOnFile: bindingOnFile(registry.configPath, { live: registry.workspaceBinding, isUnnamed: hidden }),
    // What this workspace's dotenv file PROPOSED, and how it stands against
    // the binding. A SEPARATE field, never an origin: a hint that was not
    // applied is not the source of what replaced it. `status` is one of
    // HINT_STATUS's six values; `hintIsWorthSignalling` says which three are
    // worth telling the user — the other three (none, confirmed, refused) are
    // silence.
    // A proposal naming an inactive family vault is not advice to give: it
    // is dropped, like the vault itself (the stored copy stays in
    // workspaceBindingOnFile, for a writer).
    bindingHint: ((h) => (h && (hidden(h.hint) || hidden(h.boundTo)) ? null : h))(hintOrNull(registry.bindingHint)),
    // WHICH vaults this workspace REFUSED, by name, from the user's own config
    // (decision refus-d-une-proposition-de-liaison). Always an array, empty
    // when nothing was refused — the list a retraction picks from. Names
    // only: the dates sit in config.json for the human who reads it.
    workspaceRefusals: registry.workspaceRefusals instanceof Map
      ? [...registry.workspaceRefusals.keys()].filter((n) => typeof n === 'string' && n !== '' && !hidden(n))
      : [],
    // What the ONE-TIME import created at THIS start-up, or null. Rebuilt and
    // validated like the two above: the report of an automatic decision is
    // exactly the field a caller must be able to trust.
    bindingImported: ((i) => (i && hidden(i.vault) ? null : i))(importedOrNull(registry.bindingImported)),
    conversionToolbox,
    // Whether this router instance can hand out READ LINKS for remote vaults (2026-10-11):
    // the view agent's configuration (url as an origin, token by its SOURCE only), its
    // /health, and a hint saying where to configure it when remote vaults exist without one.
    viewAgent: full ? viewAgentReport(agent, health, results) : undefined,
    configPath: registry.configPath,
    // When each vault was last written THROUGH THIS ROUTER, and the last
    // files it created or changed there (newest first, at most five), from
    // the sidecar beside the config — `{}` before the first write. An edit
    // made in Obsidian itself never reaches it. The sidecar is shared by every
    // session of the machine: only the vaults this session reaches, or binds
    // (a paused secondary included), are handed out.
    vaultActivity: full ? activityInScope(registry, results, hidden) : undefined,
    vaults: results,
    disabled,
    // Port collisions + registry drift detected when the config was loaded
    // (v0.77.0). This is the ANSWER to an "online: false" above that has no
    // other explanation: two vaults on one port means the second one to start
    // never bound its socket. Always an array — empty when the fleet is clean.
    portCollisions: (registry.portCollisions || []).filter((e) => !diagnosticHidden(e)),
    // What each vault's OWN configuration says about its ports, versus what
    // the router had recorded (v0.94.0, lot 1). A `port-drift` entry here is
    // the answer to a vault that "went offline" without anyone closing it: its
    // plugin now binds a different number, and the router has already followed
    // it to the new one. Reading `data.json` needs no server, so these appear
    // for CLOSED vaults too — which is exactly when they are most useful.
    // Refreshing the router's record is a separate explicit act; nothing here
    // has written anything. Always an array.
    portDiagnostics: full ? (registry.portDiagnostics || []).filter((e) => !diagnosticHidden(e)) : undefined,
    // Lock state — null when the router is in normal multi-vault mode,
    // a vault name when the router is restricted to a single vault for
    // the current session. See `lock_vault` / `unlock_vaults` tools.
    // A concealed lock is still effective, but its name is not part of this view.
    lockedTo: hidden(registry.lockedVault) ? null : registry.lockedVault || null,
    ...(hidden(registry.lockedVault) ? { lockedHidden: true } : {}),
    // Auto-enrichment mode — controls whether/how Claude proactively
    // proposes wiki saves at three triggers (validation pins, result
    // digests, topic-switch checkpoints). One of:
    //   - "ClaudeAsk"  — propose, user always confirms (default)
    //   - "Hybrid"     — auto-save type-safe items, ask on high-stakes
    //   - "FullAuto"   — auto-save everything (audit log + safety nets)
    //   - "off"        — no auto-suggestions; manual /save only
    // See `set_auto_enrich_mode` tool to change this at runtime.
    // Legacy fallback: a registry from a pre-v0.8.2 boot path won't have
    // this field set. Default to 'ClaudeAsk' — the safe default that
    // matches the documented behavior (propose + always confirm). We do
    // NOT silently default to 'off' here, because absence of an explicit
    // mode means "user hasn't customized" and the safe default applies.
    autoEnrichMode: registry.autoEnrichMode || 'ClaudeAsk',
    // WHICH CODE is answering (helpers/build-identity.mjs). "0.95.0" named 64
    // commits on 2026-09-26; the fingerprint names one tree, and
    // scripts/identify-build.mjs turns it into a commit.
    // `marks`: what each name shown here stands for in THIS router, whose reading of the config may be older than the file.
    routerBuild: full ? {
      ...safeBuild(),
      marks: Object.fromEntries([...reachable, ...unreachableShown].filter((v) => v.source !== 'env' && !hidden(v.name)).reverse().map((v) => [v.name, vaultMark(v)])),
    } : undefined,
    // Whether this session's plugin hooks RAN (helpers/hooks-heartbeat.mjs).
    // A session without them has no hot.md, no decisions recall, no briefing —
    // and before this field, nothing told it so.
    sessionHooks: full ? safeHooksStatus(registry.configPath) : undefined,
  });
  return full ? answer : summarizeListVaults(answer);
}

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER_STARTED_AT = new Date(Date.now() - Math.round(process.uptime() * 1000));

function safeBuild() {
  try {
    const b = runningBuild(PLUGIN_ROOT);
    return { version: b.version, fingerprint: b.fingerprint, gitHead: b.gitHead, hooksManifest: b.hooksManifest, root: b.root, identify: b.identify, knows: ['primaryMode'] };
  } catch (err) {
    return { unavailable: String(err?.message ?? err).slice(0, 200) };
  }
}

/**
 * This workspace's binding entry as the config FILE holds it, read once:
 * `{ digest, vault, also, aliases }` (digest = `rawEntryDigest` of the raw entry, the
 * value confirm_workspace_binding's `ifBindingDigest` compares; an absent
 * entry has a digest too, so "still unbound" is a precondition like any
 * other). null when there is no config path or the file cannot be read.
 */
export function bindingOnFile(configPath, { cwd = process.cwd(), readFile = (p) => fs.readFileSync(p, 'utf8'), live, isUnnamed = () => false } = {}) {
  if (typeof configPath !== 'string' || !configPath) return null;
  try {
    // `aliases`: other stored spellings of this same workspace (a hand edit).
    // The digest covers the selected entry only, while a write collapses EVERY
    // spelling into the canonical key — so a caller doing a compare-and-set
    // must not write while it is non-zero: the collapse would be unconditioned.
    const cfg = JSON.parse(readFile(configPath));
    const found = bindingOnFileOf(cfg, cwd);
    // Whether what this router applies is what the file says: `live` may be older.
    // Nor do the two agree where one of them may name a linked vault and the other not:
    // turned on here since, the family vault would be missing from what is shown, and nothing would say so.
    if (live === undefined) return found;
    const bound = readBinding(cfg, cwd);
    const unnamed = (one, isHidden) => JSON.stringify([one?.vault, ...(one?.also ?? [])].filter((n) => typeof n === 'string' && isHidden(n)).sort());
    return { ...found, isInForce: isSameReach(live, bound) && unnamed(live, isUnnamed) === unnamed(bound, (n) => hiddenBindingName(cfg, cwd, n)) };
  } catch {
    return null;
  }
}

function safeHooksStatus(configPath) {
  try {
    const cfgPath = typeof configPath === 'string' && configPath ? configPath : defaultRouterConfigPath();
    return sessionHooksStatus({
      heartbeat: readHookHeartbeat({ cwd: process.cwd(), configPath: cfgPath }),
      startedAt: SERVER_STARTED_AT,
      now: new Date(),
      hooksManifest: runningBuild(PLUGIN_ROOT).hooksManifest,
      workspace: process.cwd(),
    });
  } catch (err) {
    return { status: 'unknown', message: String(err?.message ?? err).slice(0, 200) };
  }
}

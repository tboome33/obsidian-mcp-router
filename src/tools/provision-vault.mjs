// provision_vault — LAYER 1. Applies a set of wizard answers in ONE call by
// driving the layer-0 engine (scripts/setup-vault.mjs). Returns a step-by-step
// report plus port / insecurePort / openUri / probeResult.
//
// SECURITY (spec §7.3, non-negotiable):
//   - LOCAL-ONLY + a read-only gate: registered only on a non-gated router
//     (absent when OBSIDIAN_ROUTER_USER_ID is set) AND hidden/refused under
//     OBSIDIAN_ROUTER_READONLY (it is in WRITE_TOOL_NAMES). Both gates are in
//     src/index.mjs. This handler is the second layer of defense:
//   - It refuses any target path OUTSIDE the known vault roots (config
//     vaultsRoot + portRegistry roots) unless `allowOutsideRoots: true`. The
//     gate is FAIL-CLOSED: when the config has NO known roots at all, an
//     arbitrary path is still refused without the explicit opt-in (review+ W2).
//   - The --from-vault credential exclusions (workspace.json + secret data.json
//     never copied, port + key regenerated) are applied by the engine
//     regardless of the calling layer.

import {
  runDryRunPlan as defaultRunDryRunPlan,
  runProvision as defaultRunProvision,
  provisionPlanCore,
  provisionExecOptions,
} from '../helpers/vault-wizard-engine.mjs';
import { verifyPlanSeal, isPlanSeal, PlanDriftError } from '../helpers/plan-seal.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { defaultNameFromPath } from '../helpers/vault-slug.mjs';
import { familyVaultBlocked } from '../helpers/family-access.mjs';
import {
  guardFamilyBinding,
  protectedBindingError,
  storedSearchScope,
  NEVER_MEMBERSHIP_CODE,
} from '../helpers/workspace-bindings.mjs';
export async function provisionVaultTool(registry, args = {}, _deps = {}) {
  const runDryRunPlan = _deps.runDryRunPlan || defaultRunDryRunPlan;
  const runProvision = _deps.runProvision || defaultRunProvision;
  // A PRESENT `path`/`vaultPath` must be a string, checked BEFORE the `||`
  // fallback below — which is a fallback for MISSING, not for wrong-typed.
  // Found in review (codex): `args.path || args.vaultPath` treats any FALSY
  // value (`false`, `0`, not just `undefined`/`''`) as absent, so a caller
  // that mistakenly sent `path: false` alongside a valid `name` had that
  // malformed value silently erased before vault-wizard-engine.mjs's own
  // type check ever saw it — provisioning at the name-composed location
  // instead of refusing the caller's malformed request.
  for (const [field, value] of [['path', args.path], ['vaultPath', args.vaultPath]]) {
    if (value !== undefined && value !== null && typeof value !== 'string') {
      throw new Error(`provision_vault: \`${field}\` must be a string.`);
    }
  }
  // `linkWorkspace` resolved at the door, as plan_vault does (see there):
  // dry run, seal and real run all see the same absolute workspace.
  const input = {
    ...args,
    path: args.path || args.vaultPath,
    ...(typeof args.linkWorkspace === 'string' && args.linkWorkspace ? { linkWorkspace: path.resolve(args.linkWorkspace) } : {}),
  };
  if (!input.path && !input.name) {
    throw new Error('provision_vault requires `path` (the target vault location) or `name` (composes a path under the configured vaultsRoot).');
  }
  // Validate the seal SHAPE before spawning the planner — a typo must surface
  // as a validation error, not silently behave like "no seal".
  if (args.approvedPlanSha256 !== undefined && !isPlanSeal(args.approvedPlanSha256)) {
    // PlanDriftError so the refusal classifies as validation, not unknown.
    throw new PlanDriftError(
      'Invalid approvedPlanSha256: expected a 64-char lowercase hex plan seal (the value plan_vault returned).',
      { op: 'provision', provided: String(args.approvedPlanSha256) },
    );
  }
  // Drive the child against the SERVER'S active config, not setup-vault's
  // default (which may point elsewhere when the router was launched with
  // --config). review+ W2 P2.
  const configPath = registry && registry.configPath;

  // 1) Dry-run first: compute the plan, enforce the path gate, and surface any
  //    blocking condition BEFORE mutating anything.
  const plan = await runDryRunPlan(input, { configPath });
  const warn = (code) => (plan.warnings || []).find((w) => w.code === code);

  const roots = (plan.context && plan.context.knownRoots) || [];
  // FAIL-CLOSED: refuse when the target is outside known roots OR when there are
  // NO known roots at all — either way, no arbitrary-directory creation without
  // the explicit opt-in. Gated on the plan's OWN warnings (path-outside-known-
  // roots / no-known-roots), so plan_vault surfaces the same condition and the
  // frontend can request allowOutsideRoots BEFORE this write call (review+ W2).
  const outsideRoots = Boolean(warn('path-outside-known-roots') || warn('no-known-roots'));
  if (outsideRoots && !args.allowOutsideRoots) {
    throw new Error(
      `Refused: ${plan.path} is outside all known vault roots ` +
      `[${roots.join(', ') || '(none configured)'}]. provision_vault will not create a vault ` +
      `at an arbitrary location. Pass allowOutsideRoots:true to override, or choose a path ` +
      `under a known root (a registered vault's parent dir, or config vaultsRoot).`,
    );
  }
  const srcErr = warn('source-error');
  if (srcErr) throw new Error(`Refused: ${srcErr.message}`);
  const collision = warn('slug-collision');
  if (collision) throw new Error(`Refused: ${collision.message}`);
  // "*" / "@bound" are the search tools' selectors — never a vault name. The
  // plan only warns; the mutating run is where the warning must stop.
  const reserved = warn('reserved-name');
  if (reserved) throw new Error(`Refused: ${reserved.message}`);

  // C3 sealed preview: if the caller approved a plan_vault preview, refuse to
  // provision when the freshly-recomputed plan no longer matches — BEFORE the
  // real (filesystem-mutating) run. The gate checks above already surface the
  // blocking drifts (collision / source-error / outside-roots) with specific
  // messages; the seal is the final catch-all for subtler environmental drift
  // (a changed source plugin set, a flipped non-blocking warning) and for
  // cross-target replay. Verified against the SAME curated core plan_vault
  // sealed, so an identical environment passes.
  if (args.approvedPlanSha256 !== undefined) {
    verifyPlanSeal({
      op: 'provision',
      identity: { target: plan.path ?? null },
      plan: { core: provisionPlanCore(plan), exec: provisionExecOptions(input) },
      approvedPlanSha256: args.approvedPlanSha256,
      previewHint: 'call plan_vault with the same arguments',
    });
  }

  // The REAL target and roots the dry-run's gate judged, as IT resolved them:
  // the real run's pin must land on that target, inside those roots, compared
  // as given (pin-provision-target.mjs). Resolving them again here — even
  // right after the dry-run — would judge a target or a root swapped for a
  // link in between on where it points by then (Codex review, round 3: an
  // attacker blocked until the dry-run ends can still act after it). A plan
  // without them is refused: nothing would bind the real run to the gate.
  // Checked LAST before the real run, after the gates and the seal, so their
  // own, more specific refusals are the ones a caller sees first.
  const approvedTarget = plan.context && typeof plan.context.realTarget === 'string' ? plan.context.realTarget : null;
  const approvedRoots = plan.context && Array.isArray(plan.context.realRoots)
    && plan.context.realRoots.every((r) => typeof r === 'string') ? plan.context.realRoots : null;
  if (approvedTarget === null || approvedRoots === null) {
    throw new Error('Refused: the dry-run plan did not report the real target and roots its gate judged, so the real run could not be bound to them.');
  }

  // 2) Real run (nonce'd --json → the engine emits a spoof-proof result line).
  //
  // bindToWorkspace (default false) is resolved to a real `linkWorkspace` HERE,
  // on a COPY used only for this spawn — never earlier. `input` itself feeds
  // BOTH the dry-run plan (whose wikiMode/steps depend on whether linkWorkspace
  // is set — vault-plan.mjs's defaultWikiMode and its "bind workspace" step)
  // AND, above, the C3 seal's `exec` options: mutating `input.linkWorkspace`
  // before either of those would make provision_vault recompute a DIFFERENT
  // plan/seal than plan_vault sealed for the identical `{bindToWorkspace:true}`
  // request — plan_vault never performs this resolution (provisionExecOptions
  // captures `bindToWorkspace` verbatim, as a boolean, precisely so the seal
  // only ever has to compare that boolean). Found in review: resolving it
  // earlier made every plan_vault→provision_vault call with bindToWorkspace:true
  // refuse with a false plan_drift, because nothing in the environment had
  // actually drifted — only this tool's own pre-seal mutation had.
  //
  // "Current workspace" is the same process.cwd() confirm_workspace_binding
  // treats as the caller's workspace by default. An explicit `linkWorkspace`
  // (an arbitrary path, already supported) always wins.
  const boundByFlag = args.bindToWorkspace === true && !input.linkWorkspace;
  const execInput = boundByFlag ? { ...input, linkWorkspace: process.cwd() } : input;
  // A "NEVER" SEARCH SCOPE IS ASKED BEFORE ANYTHING IS CREATED. Binding the new
  // vault adds a vault to the workspace's binding, which withBinding refuses
  // under "never" — but only at the END of the run, after the vault's files,
  // its ports in the router config and the workspace hint were written
  // (Codex, review round 12). Refused here instead, while nothing exists.
  // FAIL CLOSED on a config that exists but cannot be read (the binding writer
  // could not judge it either); an absent one has no binding to protect.
  // NO EXCEPTION FOR A VAULT ALREADY BOUND: the name the setup child binds is
  // its own slug (lowercased, or a configured alias), not the plan's, so
  // matching them here refused some re-provisions and let others through to a
  // late refusal (Codex, review round 14). Under "never", provisioning with a
  // binding is refused whole; the user changes the scope first. A skeleton is
  // never bound (the child exits before linking), so it is not asked. What
  // this cannot close: a scope changed to "never" by another session WHILE the
  // run is under way — the binding is then refused at its end only if it adds
  // a vault (withBinding judges membership growth, not the provisioning).
  if (execInput.linkWorkspace && configPath && plan?.source?.kind !== 'skeleton') {
    let cfg = null;
    try {
      cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        throw new Error(
          // A FIXED SENTENCE, never the parser's: a JSON error quotes the text
          // around the fault, which can be a vault's apiKey (Codex, round 15).
          `provision_vault: the router config could not be read (${err?.code === 'EACCES' || err?.code === 'EPERM' ? 'permission denied' : err instanceof SyntaxError ? 'not valid JSON' : 'unreadable'}), so `
          + 'whether binding the new vault is allowed cannot be judged. NOTHING WAS CREATED. Fix the config, or '
          + 'provision without bindToWorkspace / linkWorkspace.',
        );
      }
    }
    // Resolved as the child resolves it, so both judge the same workspace
    // key (a relative or odd spelling found nothing here; Codex, round 15).
    if (cfg) {
      if (familyVaultBlocked(cfg, execInput.linkWorkspace, { dirPath: plan.path })) throw protectedBindingError();
      guardFamilyBinding(cfg, execInput.linkWorkspace, {
        vault: execInput.name?.toLowerCase() || defaultNameFromPath(plan.path),
      });
    }
    if (cfg && storedSearchScope(cfg, execInput.linkWorkspace) === 'never') {
      const err = new Error(
        'provision_vault: the workspace to bind has the search scope "never" (never search vaults outside its '
        + 'binding), and binding the new vault would open it to search. NOTHING WAS CREATED. Provision it without '
        + 'bindToWorkspace / linkWorkspace, or the user first chooses another search scope in the vault panel.',
      );
      err.code = NEVER_MEMBERSHIP_CODE;
      throw err;
    }
  }
  // `expectedTarget` / `approvedRoots`: the real run must pin the path the
  // dry-run gated, inside the roots it gated against — not a path recomposed
  // from a config changed since, nor roots re-resolved after a swap (options
  // of the spawn, so neither `input` nor the seal ever sees them).
  const { code, stdout, stderr, result } = await runProvision(execInput, {
    configPath, expectedTarget: approvedTarget, approvedRoots,
  });

  if (!result) {
    throw new Error(
      `Provisioning did not produce a result (exit ${code}).\n` +
      (stderr || stdout || '').trim().slice(0, 800),
    );
  }

  // A non-zero exit WITH a parsed result means the probe went red (exit 3) but
  // the vault WAS provisioned — surface it as a soft failure, not a throw.
  return ({
    ok: result.ok === true && (code === 0 || code === 3),
    kind: result.kind || plan.source.kind,
    path: result.abs,
    slug: result.slug,
    obsidianName: result.obsidianName,
    port: result.port ?? null,
    insecurePort: result.insecurePort ?? null,
    openUri: result.openUri,
    // `opened` is measured, not attempted: the engine dispatches the
    // `obsidian://` URI AND checks that Obsidian's own registry knows this
    // vault, because the protocol handler resolves the name against that
    // registry and refuses a vault nobody has ever opened by hand. A newly
    // provisioned vault is exactly that case, so `opened: true` used to be
    // wrong on the most common call there is. `openInstruction` names the one
    // manual gesture left; it is null when there is none.
    opened: result.opened,
    ...(result.launched !== undefined ? { launched: result.launched } : {}),
    ...(result.knownToObsidian !== undefined ? { knownToObsidian: result.knownToObsidian } : {}),
    ...(result.openSkipped !== undefined ? { openSkipped: result.openSkipped } : {}),
    ...(result.openInstruction ?{ openInstruction: result.openInstruction } : {}),
    probeResult: result.probe ?? null,
    ...(result.bridgeDownloaded !== undefined ? { bridgeDownloaded: result.bridgeDownloaded } : {}),
    ...(result.message ? { message: result.message } : {}),
    // The dry-run plan's own steps never mention bindToWorkspace — it is
    // deliberately invisible to the ENGINE (see the comment above execInput):
    // resolving it earlier would make the dry-run plan itself diverge from
    // what plan_vault sealed. Appended here, display-only, AFTER the real run
    // — reporting what actually happened, not part of any sealed plan.
    // A skeleton is never bound (the child exits before linking): not said.
    steps: boundByFlag && plan?.source?.kind !== 'skeleton' ? [...plan.steps, `bound the current workspace (${process.cwd()}) to this vault`] : plan.steps,
    warnings: plan.warnings,
    // Hooks are intentionally NOT auto-wired from an MCP call — the tool never
    // mutates ~/.claude/settings.json. Wire them via the skill or the CLI.
    hooksWired: false,
    exitCode: code,
  });
}

#!/usr/bin/env node
// FIRST IMPORT, AND IT MUST STAY FIRST: this is the router server's launcher,
// and its own static imports below evaluate BEFORE it loads src/index.mjs. So
// the process is marked here too, ahead of all of them — the vault-disk probe
// of the session hook refuses to run where the mark is set. src/index.mjs
// carries the same first import for consumers that load it directly.
import '../src/helpers/mark-server-process.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  ensureDependencies,
  formatFailure,
  PACKAGE_ROOT as packageRoot,
} from '../src/helpers/ensure-deps.mjs';
import { subprocessOptions } from '../src/helpers/subprocess-env.mjs';
import { applyWorkspaceDotenv } from '../src/helpers/workspace-dotenv.mjs';
import { parsePanelLaunch } from '../src/helpers/panel-launch.mjs';
import { routerConfigPath } from '../src/helpers/workspace-hooks.mjs';

// NOTE: `../src/index.mjs` is imported DYNAMICALLY at the bottom of this
// file, after ensureDependencies() has had a chance to repair the install.
// A static import here would be hoisted above everything — including the
// dependency check — and the process would die with ERR_MODULE_NOT_FOUND
// before it could explain itself. Keep this file's static imports limited
// to node: builtins and dependency-free local helpers. See
// src/helpers/ensure-deps.mjs for the full rationale (Lot 5).

/**
 * Workspace .env loader — no dependency on `dotenv`.
 *
 * The router needs to honor per-workspace env vars like VAULT_PATH and
 * OBSIDIAN_ROUTER_DEFAULT_VAULT to support per-project default vault
 * resolution. Claude Code does not auto-load .env files into the spawned
 * MCP process, so we do it here.
 *
 * Behavior (the policy and the parser live in src/helpers/workspace-dotenv.mjs,
 * shared with the two hooks that load the same file):
 * - Reads .env from process.cwd() if present.
 * - Existing env vars (set by the parent) win — never overwrite.
 * - ONLY the keys the router's own writers put in a workspace .env are
 *   taken (OBSIDIAN_ROUTER_DEFAULT_VAULT, _LOCKED, _AUTO_ENRICH,
 *   _REFUSED_VAULT, VAULT_PATH, the MD_* sandbox, the enumerated
 *   OBSIDIAN_ROUTER_NO_* opt-outs). A
 *   workspace is often a cloned repository, and a repository's .env used to
 *   be able to set GIT_CONFIG_GLOBAL, NODE_OPTIONS, MARKITDOWN_PATH — or
 *   OBSIDIAN_ROUTER_CONFIG — in this process (v0.87.0). Anything else is
 *   ignored and named once on stderr, which for an MCP server is its log.
 * - One accepted key has a value it may not carry: OBSIDIAN_ROUTER_AUTO_ENRICH
 *   is fine, OBSIDIAN_ROUTER_AUTO_ENRICH=FullAuto (in any of its spellings) is
 *   not applied from a workspace file (v0.89.0, accepted option 4 of the
 *   decision `liaison-workspace-vault-hors-depot`). That refusal reaches this
 *   stderr through the same single warning as the ignored and withheld keys —
 *   the binary keeps the default `warn` precisely so it does — and it carries
 *   the migration line for a file written by an earlier `auto-mode persist`.
 * - What WAS taken is named too, on one line. A cloned repository's file can
 *   pick which of the user's REGISTERED vaults this session reads, locks and
 *   enriches (every value is checked against the registry; an unregistered
 *   vault cannot be named into existence), and the log should say the choice
 *   came from the file rather than from the host.
 * - Silently no-ops if .env is missing or unreadable. Never throws.
 */
function loadDotenvSync(cwd) {
  const { applied } = applyWorkspaceDotenv({ cwd });
  if (applied.length) {
    // The names are the router's own — the policy admits no other — so they
    // are safe to print as they are. Nothing else is: not the values, not
    // the path (the operator knows the server's cwd).
    try {
      process.stderr.write(`[obsidian-mcp-router] .env: applied ${applied.join(', ')}\n`);
    } catch { /* a closed stderr is not our problem */ }
  }
}

function parseArgs(argv) {
  const args = { configPath: undefined, watch: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else if (a === '--version' || a === '-v') {
      printVersion();
      process.exit(0);
    } else if (a === '--config' || a === '-c') {
      args.configPath = argv[++i];
      if (!args.configPath) {
        console.error('--config requires a path argument');
        process.exit(2);
      }
    } else if (a === '--no-watch') {
      args.watch = false;
    } else if (a.startsWith('--')) {
      console.error(`Unknown flag: ${a}`);
      console.error('Run `obsidian-mcp-router --help` for usage.');
      process.exit(2);
    }
  }
  return args;
}

function printHelp() {
  process.stdout.write(`obsidian-mcp-router — multi-vault Obsidian MCP server

USAGE
  obsidian-mcp-router [options]
  obsidian-mcp-router --attach <vault-slug> [--also <slug>]...
  obsidian-mcp-router --install-plugins <vault> (--dry-run | --approved-plan-sha256 <seal>)
  obsidian-mcp-router --plugin-health <vault> [--json]
  obsidian-mcp-router --plugin-installs [--json]
  obsidian-mcp-router --panel-project <id> [--config <absolute path>]

SETUP
      --attach <slug>   Bind the CURRENT directory to vault(s) that already
                        exist in the router config. Writes the .env binding,
                        adds a CLAUDE.md block naming the vaults, guards
                        .gitignore, and checks that the router plugin loads
                        here (the user install — without it the binding is
                        inert). Writes nothing to .claude/settings.json.
                        Provisions nothing; idempotent; safe to re-run.
                        Extra vaults: --also <slug> (repeatable). They are NOT
                        auto-loaded — address them with vault: "<slug>".
                        Other flags: --workspace <path>, --no-plugin,
                        --no-claude-md, --no-gitignore.
                        Run \`node scripts/setup-vault.mjs --help\` for the
                        full vault-creation toolbox.

      --install-plugins <vault> --dry-run
      --install-plugins <vault> --approved-plan-sha256 <seal>
                        Download the code of the plugins the vault ENABLES
                        but lacks (plus Local REST API and the bridge), from
                        their GitHub releases, into .obsidian/plugins. Only
                        plugins on the network allowlist; the bridge from its
                        own release. The dry run prints the plan and a seal;
                        the apply needs that seal. --only id,id narrows it,
                        --force reinstalls code already on disk. data.json is
                        never touched.

      --plugin-health <vault> [--json] [--offline]
                        Per plugin: code on disk, enabled, version, and —
                        when the REST API answers — loaded by Obsidian. Names
                        "enabled without code" and "bridge absent" with their
                        fix. Exit 1 when a required plugin has no code.

      --plugin-installs [--json]
                        Read-only. Every install Claude Code recorded for this
                        plugin: the user install, folder (project/local)
                        installs beside it, worktrees, folders not found,
                        diverging versions — with the cleanup command for
                        each folder. Runs nothing. Exit 1 when there is
                        something to clean up.

OPTIONS
  -c, --config <path>   Path to config file. Default:
                        ~/.claude/obsidian-mcp-router/config.json
                        Also reads OBSIDIAN_ROUTER_CONFIG env var.

      --no-watch        Disable hot-reload of the config file.
                        Default is to watch for changes and reload.

  -h, --help            Show this help and exit.
  -v, --version         Show version and exit.

ENVIRONMENT
  OBSIDIAN_ROUTER_CONFIG          Same as --config.
  OBSIDIAN_ROUTER_NO_WATCH        Set to any value to disable hot-reload.
  OBSIDIAN_ROUTER_DEFAULT_VAULT   From the host (shell, MCP declaration):
                                  the default vault for this process (vault
                                  name from list_vaults), winning over
                                  VAULT_PATH. config.json's defaultVault is
                                  ignored since v0.126.0: an unbound session
                                  has no default. From a workspace .env: a
                                  PROPOSAL, reported by list_vaults
                                  (bindingHint) and never applied — the
                                  workspace's confirmed binding decides.
  OBSIDIAN_ROUTER_REFUSED_VAULT   Workspace .env only: a proposal the user
                                  refused here before. Written by
                                  confirm_workspace_binding({ refuse }),
                                  beside the line it answers. A hint, never
                                  an authority — the refusal that silences
                                  the question lives in config.json.
  VAULT_PATH                      Auto-detection: if set to a path that
                                  matches one of the registered vaults'
                                  paths, that vault becomes the default.
                                  setup-vault.mjs writes this into every
                                  bootstrapped vault's .env, so opening
                                  Claude Code in a vault directory uses
                                  that vault as default with no config.
  OBSIDIAN_ROUTER_LOCKED          Lock the router to a single vault for
                                  this process. While locked, every tool
                                  call targeting another vault throws,
                                  cross-vault fan-out is refused, and
                                  list_vaults reports lockedTo: <vault>.
                                  Lift via the unlock_vaults MCP tool or
                                  by removing this var. Set at runtime via
                                  lock_vault({ vault, persist: true }) which
                                  writes this var to <cwd>/.env.
  OBSIDIAN_ROUTER_AUTO_ENRICH     Wiki auto-enrichment mode for Claude's
                                  proactive save suggestions. One of:
                                  ClaudeAsk (default — propose + confirm),
                                  Hybrid (auto-save type-safe, ask on
                                  high-stakes), FullAuto (auto-save all
                                  with audit log), or off (no auto). Set at
                                  runtime via set_auto_enrich_mode({ mode,
                                  persist: true }) which writes this var to
                                  <cwd>/.env. Surfaced in list_vaults under
                                  field autoEnrichMode.
                                  FullAuto is the one value NOT taken from a
                                  workspace .env (v0.89.0), in any of its
                                  spellings: that mode is standing permission
                                  to write into a vault without asking, and
                                  the .env a cloned repository carries must
                                  not grant it. It still comes from this
                                  environment (an env entry in the MCP host's
                                  server declaration, or your shell), or from
                                  a call during the session. persist:true
                                  therefore refuses to write it and applies it
                                  to the session instead. A refusal is named
                                  on this stderr and in list_vaults under
                                  field autoEnrichModeRefused.
                                  SCOPE, stated honestly: this closes the .env
                                  door only. Files Claude itself reads in a
                                  repository (CLAUDE.md, .claude/commands,
                                  hooks) can still ask Claude to CALL
                                  set_auto_enrich_mode, and the router cannot
                                  tell that call from one the user made. The
                                  auto-mode skill instructs Claude to set
                                  FullAuto only on the user's own request in
                                  the conversation, never on a workspace
                                  file's instruction.

The router auto-loads a .env file from the cwd at startup, so the
variables above can be set per-workspace without touching ~/.claude.
Existing env vars in the parent process win over .env.

The server speaks MCP over stdio. It is meant to be invoked by an MCP
client (Claude Desktop, Claude Code) — not directly from a terminal.
`);
}

function printVersion() {
  const pkgPath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    'package.json',
  );
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  process.stdout.write(`${pkg.name} v${pkg.version}\n`);
}

// ── `--panel-project` ────────────────────────────────────────────────
// The panel of an application that does not start the router in the project's
// folder. Decided FIRST, before any other command, before the project's .env is
// read and before anything is installed: that server reads nothing of the folder it starts in. See
// src/helpers/panel-projects.mjs. The full router is not started at all.
const panelLaunch = parsePanelLaunch(process.argv.slice(2), { config: process.env.OBSIDIAN_ROUTER_CONFIG });

// ── `--attach` passthrough (v0.65.0, roadmap W4) ─────────────────────
// Bind the current workspace to already-registered vault(s). Delegated to
// scripts/setup-vault.mjs, which owns the workspace writes.
//
// It is intercepted HERE, before parseArgs (which rejects unknown flags),
// before loadDotenvSync (a workspace being attached for the first time has no
// .env yet — that is the point) and before the dependency self-heal (the
// setup script and its imports are node: builtins + local modules, so this
// answers even on a torn install).
//
// Why the server binary carries a setup subcommand at all: this is the one
// command a user needs BEFORE the router has any presence in their workspace.
// The skill and the MCP tools ship inside the Claude Code plugin, and the
// plugin is enabled per-workspace by one of the very writes below — so they
// cannot be the entry point without a bootstrap paradox. `obsidian-mcp-router`
// is on PATH the moment the package is installed.
//
// ── `--install-plugins` / `--plugin-health` passthroughs ─────────────
// Same pattern, same place, same reasons, for the two plugin commands:
// `--install-plugins <vault>` downloads the code of the plugins a vault has
// enabled but lacks (sealed: --dry-run, then --approved-plan-sha256), and
// `--plugin-health <vault>` reports what is on disk and what Obsidian loaded.
// They are subcommands of THIS binary because Claude Code blocks ad-hoc
// third-party code downloads: one named command is something the user can
// authorise; an agent improvising a download is not. And they run in a CHILD,
// not here, for a second reason besides the entrypoint check: this process
// carries the server mark (its first import), and both scripts read vault
// disk, which the mark forbids. The child's environment is built from the
// allowlist, which does not pass the mark on.
//
// ONE spawn site for the three commands, not three: the subprocess-env guard
// counts spawn sites, and a table keeps the count honest about what this file
// does — start one of its own scripts under the `setup-vault` profile.
const PASSTHROUGH_SCRIPTS = {
  '--attach': 'setup-vault.mjs',
  '--install-plugins': 'install-plugins.mjs',
  '--plugin-health': 'plugin-health.mjs',
  '--plugin-installs': 'plugin-installs.mjs',
};
if (!panelLaunch && Object.prototype.hasOwnProperty.call(PASSTHROUGH_SCRIPTS, process.argv[2])) {
  // Spawned rather than imported on purpose: setup-vault.mjs runs its CLI only
  // when it IS the process entrypoint (it compares import.meta.url to argv[1]),
  // so an in-process import would define helpers and do nothing at all. The
  // child inherits stdio, receives the `setup-vault` allowlist as its
  // environment (subprocess-env.mjs — not this shell's, whole), and its exit
  // code is propagated verbatim.
  const flag = process.argv[2];
  const script = join(packageRoot, 'scripts', PASSTHROUGH_SCRIPTS[flag]);
  if (!existsSync(script)) {
    process.stderr.write(
      `[obsidian-mcp-router] ${flag} needs ${script}, which is missing from this install.\n`,
    );
    process.exit(1);
  }
  const res = spawnSync(process.execPath, [script, ...process.argv.slice(2)], subprocessOptions('setup-vault', {
    stdio: 'inherit',
  }));
  process.exit(res.status === null ? 1 : res.status);
}

if (panelLaunch) await runPanelServer(panelLaunch);
else await runRouter();

async function runPanelServer({ error, project, configPath, application }) {
  if (error) {
    process.stderr.write(`[obsidian-mcp-router] ${error}\n`);
    process.exit(2);
  }
  try {
    const { startPanelServer } = await import('../src/panel-server.mjs');
    const { version } = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
    await startPanelServer({ project, configPath: configPath ?? routerConfigPath(), version, application });
  } catch (err) {
    // No repair here: opening a panel never installs anything.
    process.stderr.write(`[obsidian-mcp-router] The panel server could not start (${err?.code ?? 'error'}). `
      + 'If its dependencies are missing, run `npm install --omit=dev --ignore-scripts` in the router folder.\n');
    process.exit(1);
  }
}

async function runRouter() {
  // Load .env from cwd BEFORE parsing args or reading env, so VAULT_PATH /
  // OBSIDIAN_ROUTER_DEFAULT_VAULT / OBSIDIAN_ROUTER_NO_WATCH from the
  // project's .env are visible.
  loadDotenvSync(process.cwd());

  const args = parseArgs(process.argv.slice(2));
  if (process.env.OBSIDIAN_ROUTER_NO_WATCH) args.watch = false;

  // ── Dependency self-heal ─────────────────────────────────────────────
  // Everything above this line runs with node: builtins only, so --help and
  // --version answer even on a tree that has never been installed.
  //
  // stderr, never stdout: stdout is the MCP stdio channel and a single stray
  // byte desynchronises the protocol framing.
  const deps = ensureDependencies({
    packageRoot,
    log: (msg) => process.stderr.write(`[obsidian-mcp-router] ${msg}\n`),
  });

  if (deps.status !== 'ok') {
    process.stderr.write(`${formatFailure({ packageRoot, ...deps })}\n`);
    process.exit(1);
  }

  let startServer;
  try {
    ({ startServer } = await import('../src/index.mjs'));
  } catch (err) {
    // The probe only covers the specifiers we import directly; a torn or
    // partial tree can still break on a transitive. Say so precisely rather
    // than surfacing a bare ERR_MODULE_NOT_FOUND.
    process.stderr.write(
      `${formatFailure({
        packageRoot,
        missing: [String(err?.message || err)],
        reason: 'the server module graph failed to load even though the direct dependencies resolved',
      })}\n`,
    );
    process.exit(1);
  }

  startServer(args).catch((err) => {
    console.error('[obsidian-mcp-router] Fatal:', err);
    process.exit(1);
  });
}

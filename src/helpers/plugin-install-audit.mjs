/**
 * plugin-install-audit — read-only diagnosis of how many times Claude Code has
 * installed a plugin, and why.
 *
 * WHY THIS EXISTS. Claude Code records one entry per install scope in
 * `<config>/plugins/installed_plugins.json`: one `scope: user` entry, plus one
 * `scope: project` (or `local`) entry per FOLDER whose `.claude/settings.json`
 * (or `settings.local.json`) enables the plugin. It creates that folder entry by
 * itself, at the next session start in the folder, even when a user install
 * already exists (measured on Claude Code 2.1.351;
 * tests/plugin-project-scope-repro.test.mjs reproduces it). A repository that
 * COMMITS the key gives every git worktree its own entry. `claude plugin update`
 * refreshes only the entry of the folder it runs in, so the others stay frozen
 * on whatever version they had.
 *
 * Up to v0.130.0 the router's own attach wizard and vault skeleton wrote that
 * key: one machine ended up with 49 entries for this plugin (1 user + 48
 * project, 27 of them worktrees, 1 for a folder that no longer existed).
 *
 * WHAT THIS RETURNS. Every entry of the plugin, classified: the user install
 * (and whether ~/.claude/settings.json turns it off), the folder installs beside
 * it, the folders that cannot be found, what each folder's own settings say
 * (true / false / absent / unreadable — a `false` is the folder's choice and is
 * never called redundant), whether an enabling settings.json is tracked by git
 * (then every new worktree re-creates the entry), the versions in use — and,
 * ONLY when an active user install would still cover the folder, the command
 * that removes the folder's entry. It never runs that command and never writes.
 *
 * `--keep-data` IS PART OF THE COMMAND, ALWAYS. The plugin's persistent data
 * directory (`<config>/plugins/data/<plugin>-<marketplace>/`) is one directory
 * shared by every scope of the plugin. Claude Code's CLI reference says it is
 * deleted with the LAST scope only, and 2.1.351 kept it when another install
 * remained; the flag costs nothing and does not depend on either.
 */

import nodeFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { subprocessOptions } from './subprocess-env.mjs';

const BOM = new RegExp('^' + String.fromCharCode(0xfeff));

export const ROUTER_PLUGIN_KEY = 'obsidian-router@obsidian-mcp-router-marketplace';

/**
 * Claude Code's configuration directory: `CLAUDE_CONFIG_DIR` when set, else
 * `<home>/.claude`. Every path this module reads hangs off it.
 */
export function claudeConfigDir({ homeDir = os.homedir(), env = process.env } = {}) {
  const fromEnv = env && typeof env.CLAUDE_CONFIG_DIR === 'string' ? env.CLAUDE_CONFIG_DIR.trim() : '';
  return fromEnv ? path.resolve(fromEnv) : path.join(homeDir, '.claude');
}

/** The persistent data directory Claude Code keeps for a plugin id. */
export function pluginDataDir(configDir, pluginKey) {
  return path.join(configDir, 'plugins', 'data', pluginKey.replace('@', '-'));
}

/**
 * Is `p` a git worktree? A linked worktree has a `.git` FILE (pointing at the
 * main repository's metadata), a main checkout a `.git` directory. When the
 * folder cannot be read, Claude Code's own layout (`.claude/worktrees/<name>`)
 * is the fallback evidence.
 */
export function isWorktreeFolder(p, fsImpl = nodeFs) {
  if (!p) return false;
  try {
    return fsImpl.statSync(path.join(p, '.git')).isFile();
  } catch {
    return /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+/.test(String(p));
  }
}

/**
 * Read the plugin's entries from installed_plugins.json, whichever shape it has
 * (v2: `plugins[key]` is an array of scoped entries; v1: a single object).
 * Returns `{ entries, error }`; never throws.
 */
export function readPluginEntries(installedPluginsPath, pluginKey, fsImpl = nodeFs) {
  let json;
  try {
    json = JSON.parse(fsImpl.readFileSync(installedPluginsPath, 'utf8').replace(BOM, ''));
  } catch (err) {
    return { entries: [], error: err && err.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  const raw = (json && json.plugins && json.plugins[pluginKey]) ?? (json ? json[pluginKey] : undefined);
  if (raw === undefined || raw === null) return { entries: [], error: null };
  const list = Array.isArray(raw) ? raw : [raw];
  // A row with no `scope` is read as the user install only in the old
  // single-object shape, and only when it names no folder; anywhere else its
  // scope is not known, and nothing is ever proposed for it.
  const legacy = !Array.isArray(raw);
  return {
    entries: list.filter((e) => e && typeof e === 'object').map((e) => ({
      scope: typeof e.scope === 'string' ? e.scope
        : legacy && !(typeof e.projectPath === 'string' && e.projectPath) ? 'user' : 'unknown',
      projectPath: typeof e.projectPath === 'string' && e.projectPath ? e.projectPath : null,
      version: typeof e.version === 'string' ? e.version : null,
      installPath: typeof e.installPath === 'string' ? e.installPath : null,
    })),
    error: null,
  };
}

/**
 * What one settings file says about the plugin: `true`, `false`, `null` (no
 * such key, or no such file) or `'unreadable'`. `exists` tells the two `null`s
 * apart.
 */
export function readPluginSetting(file, pluginKey, fsImpl = nodeFs) {
  let text;
  try { text = fsImpl.readFileSync(file, 'utf8'); } catch (err) {
    return { file, exists: !(err && err.code === 'ENOENT'), value: err && err.code === 'ENOENT' ? null : 'unreadable' };
  }
  try {
    const json = JSON.parse(text.replace(BOM, ''));
    const v = json && json.enabledPlugins && typeof json.enabledPlugins === 'object'
      ? json.enabledPlugins[pluginKey] : undefined;
    return { file, exists: true, value: v === true ? true : v === false ? false : null };
  } catch {
    return { file, exists: true, value: 'unreadable' };
  }
}

/** Both files Claude Code reads per folder, reported separately. */
export function folderPluginSetting(folder, pluginKey, fsImpl = nodeFs) {
  return {
    settings: readPluginSetting(path.join(folder, '.claude', 'settings.json'), pluginKey, fsImpl),
    local: readPluginSetting(path.join(folder, '.claude', 'settings.local.json'), pluginKey, fsImpl),
  };
}

/** Is `file` tracked by the git repository it sits in? `null` when git cannot tell. */
export function defaultGitTracked(file) {
  try {
    const r = spawnSync('git', ['ls-files', '--error-unmatch', '--', path.basename(file)], subprocessOptions('git', {
      cwd: path.dirname(file), encoding: 'utf8', timeout: 10_000,
    }));
    if (r.error) return null;
    return r.status === 0;
  } catch {
    return null;
  }
}

/** The command that removes one folder's entry; it must run FROM that folder. */
export function cleanupCommand(pluginKey, scope) {
  return `claude plugin uninstall ${pluginKey} --scope ${scope} --keep-data`;
}

// PowerShell reads four characters besides the ASCII apostrophe as a single
// quote (U+2018, U+2019, U+201A, U+201B): inside a single-quoted literal each
// is escaped by doubling it, like the apostrophe itself. French folder names
// carry U+2019 often enough to matter.
const PS_SINGLE_QUOTES = new RegExp('[' + [0x27, 0x2018, 0x2019, 0x201a, 0x201b].map((c) => String.fromCharCode(c)).join('') + ']', 'g');
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * The same, as one PowerShell 7 line that runs the uninstall only if the
 * change of directory succeeded (`&&`, not `;` — a failed `Set-Location`
 * followed by `;` would uninstall from whatever folder the shell was in).
 * The path is a single-quoted literal, every kind of single quote doubled.
 * `null` when the folder is not an absolute path or holds a control
 * character: no line is better than a line that runs somewhere else.
 */
export function cleanupPowerShellLine(folder, pluginKey, scope) {
  const p = String(folder ?? '');
  // Either shape counts: the line is read on the machine that recorded the
  // path, which need not be the one running this (a C:\ path seen on Linux).
  if (!p || !(path.win32.isAbsolute(p) || path.posix.isAbsolute(p)) || CONTROL_CHARS.test(p)) return null;
  const literal = `'${p.replace(PS_SINGLE_QUOTES, (q) => q + q)}'`;
  return `Set-Location -LiteralPath ${literal} && ${cleanupCommand(pluginKey, scope)}`;
}

/** Is `p` an existing directory? Never throws. */
function isDir(p, fsImpl) {
  if (!p) return false;
  try { return fsImpl.statSync(p).isDirectory(); } catch { return false; }
}

function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  const pb = String(b).split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0; const y = pb[i] ?? 0;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

/** True when two folder paths name the same folder (case-folded off Linux). */
function sameFolder(a, b) {
  if (!a || !b) return false;
  const fold = (s) => (process.platform === 'linux' ? s : s.toLowerCase());
  return fold(path.resolve(a)) === fold(path.resolve(b));
}

/** Why a recorded user install does not count as the folders' fallback. */
export const USER_INACTIVE_TEXT = Object.freeze({
  'ambiguous': 'installed_plugins.json records the user install more than once: which one loads is not known.',
  'copy-missing': 'The user install is recorded, but its copy is missing on disk: it loads nothing. ' +
    'Reinstall it (claude plugin install <plugin> --scope user).',
  'settings-unreadable': 'Your user settings cannot be read, so whether the user install is turned on is not known.',
  'disabled': 'The user install is turned off in your user settings (enabledPlugins false).',
});

/**
 * Audit every install of `pluginKey`. Read-only.
 *
 * @param {object} [opts]
 * @param {string} [opts.homeDir]       defaults to os.homedir()
 * @param {string} [opts.configDir]     defaults to CLAUDE_CONFIG_DIR, else <home>/.claude
 * @param {string} [opts.pluginKey]     defaults to the router's key
 * @param {object} [opts.fsImpl]        fs-like (readFileSync, existsSync, statSync)
 * @param {(file:string)=>boolean|null} [opts.gitTracked]
 */
export function auditPluginInstalls({
  homeDir = os.homedir(),
  configDir = claudeConfigDir({ homeDir }),
  pluginKey = ROUTER_PLUGIN_KEY,
  fsImpl = nodeFs,
  gitTracked = defaultGitTracked,
} = {}) {
  const installedPluginsPath = path.join(configDir, 'plugins', 'installed_plugins.json');
  const { entries, error } = readPluginEntries(installedPluginsPath, pluginKey, fsImpl);

  // The user install counts as the folders' fallback only when it is
  // POSITIVELY there: one user row, its copy on disk, and user settings that
  // can be read and do not turn it off. Anything less is reported, and no
  // removal is ever proposed on it — a folder install may be the only working
  // copy of the plugin.
  const userSetting = readPluginSetting(path.join(configDir, 'settings.json'), pluginKey, fsImpl);
  const userRows = entries.filter((e) => e.scope === 'user');
  const userEntry = userRows[0] || null;
  let userInactive = null;
  if (userRows.length > 1) userInactive = 'ambiguous';
  else if (userEntry && !isDir(userEntry.installPath, fsImpl)) userInactive = 'copy-missing';
  else if (userSetting.value === 'unreadable') userInactive = 'settings-unreadable';
  else if (userSetting.value === false) userInactive = 'disabled';
  const userActive = !!userEntry && userInactive === null;

  const folders = entries
    .filter((e) => e.scope !== 'user')
    .map((e) => {
      let found = false;
      try { found = !!e.projectPath && fsImpl.statSync(e.projectPath).isDirectory(); } catch { found = false; }
      const setting = found ? folderPluginSetting(e.projectPath, pluginKey, fsImpl) : null;
      const enablingFiles = setting
        ? [['settings', setting.settings], ['local', setting.local]]
          .filter(([, f]) => f.value === true)
          .map(([kind, f]) => ({ file: f.file, tracked: kind === 'settings' ? gitTracked(f.file) : false }))
        : [];
      const optedOut = !!setting && (setting.settings.value === false || setting.local.value === false);
      const settingUnreadable = !!setting && (setting.settings.value === 'unreadable' || setting.local.value === 'unreadable');
      // Only proposed when the folder would still have the plugin afterwards
      // (an active user install), when the folder is really there, when its
      // own settings can be read and do not say `false` (that is the folder's
      // choice), and for a scope the CLI names.
      const removable = userActive && found && !optedOut && !settingUnreadable
        && (e.scope === 'project' || e.scope === 'local');
      const powershell = removable ? cleanupPowerShellLine(e.projectPath, pluginKey, e.scope) : null;
      return {
        scope: e.scope,
        projectPath: e.projectPath,
        version: e.version,
        installPath: e.installPath,
        found,
        worktree: found ? isWorktreeFolder(e.projectPath, fsImpl) : /[\\/]\.claude[\\/]worktrees[\\/]/.test(String(e.projectPath || '')),
        setting: setting ? { settings: setting.settings.value, local: setting.local.value } : null,
        optedOut,
        settingUnreadable,
        enablingFiles,
        // No PowerShell line means no command: a copyable line that cannot be
        // trusted to run in that folder is worse than none.
        command: removable && powershell
          ? {
            cwd: e.projectPath,
            run: cleanupCommand(pluginKey, e.scope),
            powershell,
          }
          : null,
      };
    });

  const versions = [...new Set(entries.map((e) => e.version).filter(Boolean))].sort(compareVersions);
  const newest = versions.length ? versions[versions.length - 1] : null;
  const notFound = folders.filter((f) => !f.found);
  // One predicate for "redundant", "cleanup" and "healthy": a folder install
  // is redundant exactly when a command to remove it is proposed.
  const redundant = folders.filter((f) => f.command);
  const recreators = folders.filter((f) => f.enablingFiles.length > 0);

  const warnings = [];
  if (folders.some((f) => f.command)) {
    warnings.push(
      `Keep --keep-data on every uninstall: ${pluginDataDir(configDir, pluginKey)} is ONE directory shared by every ` +
      'install of the plugin, the user install included.',
    );
    warnings.push(
      "The uninstall also rewrites that folder's .claude/settings.json (the plugin's key goes, \"enabledPlugins\": {} stays). " +
      'In a git repository that is a change to commit; it is what stops new worktrees from re-creating the entry.',
    );
  }
  if (!userEntry && folders.length > 0) {
    warnings.push(
      'No user install: these folder installs are the only way the plugin loads. Install it for the user first ' +
      `(claude plugin install ${pluginKey} --scope user); no removal is proposed until then.`,
    );
  } else if (userEntry && !userActive) {
    warnings.push(USER_INACTIVE_TEXT[userInactive].replace('<plugin>', pluginKey) + (folders.length > 0
      ? ' The folder installs may be what loads the plugin: no removal is proposed until then.' : ''));
  }
  if (folders.some((f) => f.settingUnreadable)) {
    warnings.push(
      "A folder whose .claude settings cannot be read gets no command: whether it turns the plugin off is not known.",
    );
  }
  if (folders.some((f) => f.scope === 'unknown')) {
    warnings.push(
      'An entry with no scope is listed, never removed: Claude Code would not know which install to remove.',
    );
  }
  if (notFound.length > 0) {
    warnings.push(
      'A folder that cannot be found (a drive not mounted, a folder moved or deleted) gets no command: the uninstall ' +
      'has to run from the folder. If it only is not mounted, run the audit again once it is. If it is gone for good, ' +
      'the entry is inert; removing it means editing installed_plugins.json by hand, after copying that file to a dated backup.',
    );
  }

  return {
    pluginKey,
    configDir,
    installedPluginsPath,
    error,
    user: userEntry
      ? { version: userEntry.version, installPath: userEntry.installPath, setting: userSetting.value, active: userActive, inactive: userInactive }
      : null,
    total: entries.length,
    folders,
    redundant,
    notFound,
    worktrees: folders.filter((f) => f.worktree),
    recreators,
    versions,
    divergent: versions.length > 1,
    behind: newest ? entries.filter((e) => e.version && e.version !== newest).length : 0,
    newest,
    dataDir: pluginDataDir(configDir, pluginKey),
    cleanup: folders.filter((f) => f.command).map((f) => f.command),
    warnings,
    healthy: !error && userActive && folders.length === 0,
  };
}

/**
 * How the plugin reaches ONE folder, for the attach wizard: the user install,
 * this folder's own settings, and the entries recorded for this folder.
 */
export function pluginReachForFolder(folder, opts = {}) {
  const audit = auditPluginInstalls({ ...opts, gitTracked: opts.gitTracked || defaultGitTracked });
  const fsImpl = opts.fsImpl || nodeFs;
  const pluginKey = audit.pluginKey;
  const here = folderPluginSetting(folder, pluginKey, fsImpl);
  const installedHere = audit.folders.filter((f) => sameFolder(f.projectPath, folder));
  const enablesHere = here.settings.value === true || here.local.value === true;
  const offHere = here.settings.value === false || here.local.value === false;
  let state;
  if (offHere) state = 'off-here';
  else if (audit.user && audit.user.active) state = enablesHere ? 'user+folder' : 'user';
  else if (enablesHere) state = 'folder-only';
  else if (audit.user) state = 'user-disabled';
  else state = 'none';
  return {
    state,
    audit,
    here: { settings: here.settings.value, local: here.local.value, settingsFile: here.settings.file },
    installedHere,
    trackedEnable: enablesHere && here.settings.value === true ? (opts.gitTracked || defaultGitTracked)(here.settings.file) : false,
  };
}

/** Human-readable report, one finding per line. */
export function formatPluginInstallAudit(a) {
  const lines = [];
  if (a.error === 'missing') return `No ${a.installedPluginsPath} — Claude Code has installed no plugin here.`;
  if (a.error) return `Cannot read ${a.installedPluginsPath} (${a.error}).`;
  lines.push(`${a.pluginKey}: ${a.total} install entr${a.total === 1 ? 'y' : 'ies'} in ${a.installedPluginsPath}`);
  if (a.user) {
    lines.push(`  user install: v${a.user.version}${a.user.active ? '' : ` — NOT COUNTED: ${USER_INACTIVE_TEXT[a.user.inactive].replace('<plugin>', a.pluginKey)}`}`);
  } else {
    lines.push('  no user install — the plugin loads only in the folders listed below.');
    lines.push(`  To make it load everywhere: claude plugin install ${a.pluginKey} --scope user`);
  }
  if (a.folders.length === 0) {
    if (a.user && a.user.active) lines.push('  OK — one user install, no folder install.');
    return lines.join('\n');
  }
  lines.push(
    `  ${a.folders.length} folder install(s)${a.redundant.length ? `, ${a.redundant.length} redundant with the user install` : ''}: ` +
    `${a.worktrees.length} in git worktrees, ${a.notFound.length} for folders not found; ` +
    `versions in use: ${a.versions.join(', ')}${a.divergent ? ` (divergent: ${a.behind} entr${a.behind === 1 ? 'y' : 'ies'} behind v${a.newest})` : ''}.`,
  );
  for (const f of a.folders) {
    const tags = [
      f.scope, `v${f.version}`, f.worktree ? 'worktree' : null,
      f.found ? null : 'FOLDER NOT FOUND',
      f.optedOut ? 'the folder turns the plugin off (enabledPlugins false) — its choice, left alone' : null,
      f.settingUnreadable ? 'its .claude settings cannot be read — left alone' : null,
      f.scope === 'unknown' ? 'no scope recorded — left alone' : null,
    ].filter(Boolean).join(', ');
    lines.push(`  - ${f.projectPath} (${tags})`);
    for (const x of f.enablingFiles) {
      lines.push(`      enabled by ${x.file}${x.tracked ? ' — tracked by git: every new worktree re-creates an entry' : ''}`);
    }
  }
  if (a.cleanup.length > 0) {
    lines.push('', 'Cleanup — one line per folder, PowerShell 7 (each runs only if its Set-Location succeeds):');
    for (const c of a.cleanup) lines.push(`  ${c.powershell}`);
  }
  if (a.warnings.length > 0) {
    lines.push('', ...a.warnings.map((w) => `WARNING: ${w}`));
  }
  return lines.join('\n');
}

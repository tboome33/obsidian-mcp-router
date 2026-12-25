/**
 * Tests for hooks/session-auto-journal.mjs (v0.12.4).
 *
 * Covers:
 *   - SessionStart creates the journal file with frontmatter
 *   - UserPromptSubmit appends verbatim user prompts
 *   - PostToolUse appends entries for write-flavored tools (Write/Bash/MCP)
 *   - PostToolUse is silent for non-logged tools (e.g. Read)
 *   - SessionEnd inserts heuristic recap + closes frontmatter + cleans state
 *   - Workspace-bound mode (cwd is code project, vault via .env link)
 *   - No vault association → silent skip (no file created)
 *   - OBSIDIAN_ROUTER_NO_SESSION_JOURNAL=true → opt-out
 */

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HOOK_PATH = path.resolve(__dirname, '..', 'hooks', 'session-auto-journal.mjs');

let workDir;
let vaultDir;          // simulated vault (has wiki-meta/catalog.md)
let codeWorkspace;     // code workspace (no wiki-meta/) — linked to vaultDir via .env
let plainCwd;          // no-vault cwd
let configPath;        // router config registering vaultDir
let stateDirOverride;  // we'll point HOME to here so state JSONs don't pollute the real home

function fakeHome() {
  return stateDirOverride;
}

before(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-journal-'));

  vaultDir = path.join(workDir, 'my-vault');
  fs.mkdirSync(path.join(vaultDir, 'wiki-meta'), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'wiki-meta', 'catalog.md'), '# Catalog\n');

  codeWorkspace = path.join(workDir, 'code-workspace');
  fs.mkdirSync(codeWorkspace, { recursive: true });

  plainCwd = path.join(workDir, 'plain');
  fs.mkdirSync(plainCwd, { recursive: true });

  configPath = path.join(workDir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({
    portRegistry: { [vaultDir]: 27999 },
    vaultNames: { [vaultDir]: 'my-vault' },
  }, null, 2));

  stateDirOverride = path.join(workDir, 'fake-home');
  fs.mkdirSync(stateDirOverride, { recursive: true });
});

after(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

beforeEach(() => {
  // Wipe Sessions/ from the vault between tests so each test starts fresh
  const sessionsDir = path.join(vaultDir, 'wiki-meta', 'Sessions');
  if (fs.existsSync(sessionsDir)) {
    fs.rmSync(sessionsDir, { recursive: true, force: true });
  }
  // Wipe state dir between tests
  const stateDir = path.join(stateDirOverride, '.claude', 'obsidian-mcp-router', 'session-journals');
  if (fs.existsSync(stateDir)) {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
  // Clean any .env left behind in workspaces
  for (const cwd of [codeWorkspace, plainCwd]) {
    const e = path.join(cwd, '.env');
    if (fs.existsSync(e)) fs.unlinkSync(e);
  }
});

function runHook({
  event,
  cwd,
  sessionId = 'test-session-1',
  prompt = '',
  toolName = '',
  toolInput = {},
  reason = 'logout',
  env = {},
  workspaceDotenv = null,
  binding = null,
} = {}) {
  if (workspaceDotenv !== null) {
    fs.writeFileSync(path.join(cwd, '.env'), workspaceDotenv);
  }
  // Since v0.90.0 a CONFIRMED BINDING is what associates a workspace with a
  // vault; a project `.env` only proposes. Rewritten per run so a test can
  // have the binding, or deliberately not have it.
  // `binding: false` rewrites the config with NO bindings at all — the state a
  // refusal test needs, and not the same thing as `null` (leave the config
  // alone), which is what every pre-existing caller relies on.
  if (binding !== null) {
    fs.writeFileSync(configPath, JSON.stringify({
      portRegistry: { [vaultDir]: 27999 },
      vaultNames: { [vaultDir]: 'my-vault' },
      ...(binding ? { workspaceBindings: { [canonicalWorkspaceKey(cwd)]: binding } } : {}),
    }, null, 2));
  }
  const payload = {
    hook_event_name: event,
    cwd,
    session_id: sessionId,
  };
  if (event === 'UserPromptSubmit') payload.prompt = prompt;
  if (event === 'PostToolUse') { payload.tool_name = toolName; payload.tool_input = toolInput; }
  if (event === 'SessionEnd') payload.reason = reason;

  return spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: {
      ...process.env,
      OBSIDIAN_ROUTER_CONFIG: configPath,
      // Redirect $HOME / $USERPROFILE so the hook's state dir lands under
      // our scratch workDir instead of the developer's real home.
      HOME: stateDirOverride,
      USERPROFILE: stateDirOverride,
      ...env,
    },
    timeout: 10000,
  });
}

// Where the hook parks its per-session state JSON, given the redirected
// HOME/USERPROFILE above.
function stateFile(sessionId) {
  return path.join(
    stateDirOverride, '.claude', 'obsidian-mcp-router',
    'session-journals', `${sessionId}.json`,
  );
}

function pad2(n) { return String(n).padStart(2, '0'); }

// `YYYY-MM-DD HH:MM` in LOCAL time — the format the hook stamps into journal.md.
function localStamp(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} `
    + `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function findJournal() {
  const sessionsDir = path.join(vaultDir, 'wiki-meta', 'Sessions');
  if (!fs.existsSync(sessionsDir)) return null;
  const files = fs.readdirSync(sessionsDir).filter((f) => f.endsWith('.md'));
  if (files.length === 0) return null;
  // Tests only ever create one journal each — return the first.
  return path.join(sessionsDir, files[0]);
}

function listJournals() {
  const sessionsDir = path.join(vaultDir, 'wiki-meta', 'Sessions');
  if (!fs.existsSync(sessionsDir)) return [];
  return fs.readdirSync(sessionsDir).filter((f) => f.endsWith('.md'));
}

function readJournal() {
  const p = findJournal();
  return p ? fs.readFileSync(p, 'utf8') : null;
}

// ---------------------------------------------------------------------------

describe('session-auto-journal — cwd-is-vault mode', () => {
  test('SessionStart creates a journal file with frontmatter', () => {
    const r = runHook({ event: 'SessionStart', cwd: vaultDir });
    assert.equal(r.status, 0, r.stderr);
    const content = readJournal();
    assert.ok(content, 'journal file should exist');
    assert.match(content, /^---\n/);
    assert.match(content, /type: session/);
    assert.match(content, /status: open/);
    assert.match(content, /session-id: test-session-1/);
    assert.match(content, /## Chronological log/);
  });

  test('UserPromptSubmit lazy-creates the journal + appends prompt verbatim', () => {
    const r = runHook({
      event: 'UserPromptSubmit',
      cwd: vaultDir,
      sessionId: 'lazy-session',
      prompt: 'Hello world — verbatim prompt content',
    });
    assert.equal(r.status, 0, r.stderr);
    const content = readJournal();
    assert.ok(content, 'journal should be lazy-created');
    assert.match(content, /User prompt/);
    assert.match(content, /Hello world — verbatim prompt content/);
  });

  test('PostToolUse appends a Write tool entry with the file_path', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'tool-session' });
    const r = runHook({
      event: 'PostToolUse',
      cwd: vaultDir,
      sessionId: 'tool-session',
      toolName: 'Write',
      toolInput: { file_path: '/foo/bar.mjs' },
    });
    assert.equal(r.status, 0, r.stderr);
    const content = readJournal();
    assert.match(content, /tool: Write/);
    assert.match(content, /file: \/foo\/bar\.mjs/);
  });

  test('PostToolUse appends a Bash entry with the command', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'bash-session' });
    const r = runHook({
      event: 'PostToolUse',
      cwd: vaultDir,
      sessionId: 'bash-session',
      toolName: 'Bash',
      toolInput: { command: 'git status --short' },
    });
    assert.equal(r.status, 0, r.stderr);
    const content = readJournal();
    assert.match(content, /tool: Bash/);
    assert.match(content, /git status --short/);
  });

  test('PostToolUse is silent for filtered-out tools (Read)', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'read-session' });
    const before = readJournal();
    const r = runHook({
      event: 'PostToolUse',
      cwd: vaultDir,
      sessionId: 'read-session',
      toolName: 'Read',
      toolInput: { file_path: '/foo/bar.mjs' },
    });
    assert.equal(r.status, 0, r.stderr);
    const after = readJournal();
    assert.equal(after, before, 'journal should not change for Read tool');
  });

  test('SessionEnd inserts recap + closes frontmatter + deletes state', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'end-session' });
    runHook({
      event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'end-session',
      prompt: 'do the thing',
    });
    runHook({
      event: 'PostToolUse', cwd: vaultDir, sessionId: 'end-session',
      toolName: 'Write', toolInput: { file_path: '/foo/output.md' },
    });
    runHook({
      event: 'PostToolUse', cwd: vaultDir, sessionId: 'end-session',
      toolName: 'Bash', toolInput: { command: 'npm run build' },
    });
    const r = runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'end-session', reason: 'logout' });
    assert.equal(r.status, 0, r.stderr);

    const content = readJournal();
    assert.ok(content);
    // Recap inserted near the top after frontmatter
    assert.match(content, /## Recap \(auto-generated\)/);
    assert.match(content, /1 user prompts/);
    assert.match(content, /1 writes/);
    assert.match(content, /1 bash/);
    assert.match(content, /\/foo\/output\.md/);
    assert.match(content, /npm run build/);
    // Frontmatter closed
    assert.match(content, /status: closed/);
    assert.match(content, /ended-at:/);
    assert.match(content, /duration:/);
    // Closure marker in chrono
    assert.match(content, /Session closed/);

    // State JSON cleaned up
    assert.equal(fs.existsSync(stateFile('end-session')), false,
      'state file should be deleted after SessionEnd');
  });
});

// ---------------------------------------------------------------------------

describe('session-auto-journal — workspace-bound mode', () => {
  test('SessionStart creates the journal in the BOUND vault (not in cwd)', () => {
    const r = runHook({
      event: 'SessionStart',
      cwd: codeWorkspace,
      sessionId: 'ws-session',
      binding: { vault: 'my-vault' },
    });
    assert.equal(r.status, 0, r.stderr);
    const content = readJournal();
    assert.ok(content, 'journal should be in the linked vault');
    assert.match(content, /workspace: code-workspace/);
    // The journal should NOT be in the code workspace
    assert.equal(fs.existsSync(path.join(codeWorkspace, 'wiki-meta', 'Sessions')), false);
  });

  test('a workspace .env alone is REFUSED — it may not choose where a transcript is written', () => {
    // One of the four resolvers swept for the Codex finding of 2026-09-03,
    // and the one that WRITES: this hook copies the session's prompts and tool
    // calls into the vault it picks. A cloned repository choosing that vault
    // would decide where a user's own conversation gets recorded.
    //
    // COMPARE THE WHOLE DIRECTORY, BEFORE AND AFTER. The first version of
    // this assertion filtered the listing for a filename built from the
    // session id — and the hook strips non-alphanumerics when it builds that
    // name, so the filter matched nothing and the test compared [] with [].
    // It passed under a mutation that removed the gate entirely: a vacuous
    // refusal test, in the very round that was written to catch vacuous tests.
    const dir = path.join(vaultDir, 'wiki-meta', 'Sessions');
    const ls = () => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
    const before = ls();
    const r = runHook({
      event: 'SessionStart',
      cwd: codeWorkspace,
      sessionId: 'ws-refused',
      workspaceDotenv: 'OBSIDIAN_ROUTER_DEFAULT_VAULT="my-vault"\n',
      binding: false, // rewrite the config WITHOUT a binding
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ls(), before, 'nothing may be written on a project file\'s word');
    fs.rmSync(path.join(codeWorkspace, '.env'), { force: true });
  });
});

// ---------------------------------------------------------------------------

describe('session-auto-journal — the primary narrowed by the user', () => {
  const dir = () => path.join(vaultDir, 'wiki-meta', 'Sessions');
  const ls = () => (fs.existsSync(dir()) ? fs.readdirSync(dir()).sort() : []);

  for (const mode of ['locked', 'soft']) {
    test(`a ${mode} primary: the hook writes nothing into the vault, from the first event to the last`, () => {
      const before = ls();
      const binding = { vault: 'my-vault', primaryTier: { vault: 'my-vault', mode } };
      for (const [event, extra] of [
        ['SessionStart', {}],
        ['UserPromptSubmit', { prompt: 'write something down' }],
        ['PostToolUse', { toolName: 'Write', toolInput: { file_path: 'x.md' } }],
        ['SessionEnd', {}],
      ]) {
        const r = runHook({ event, cwd: codeWorkspace, sessionId: `tier-${mode}`, binding, ...extra });
        assert.equal(r.status, 0, r.stderr);
      }
      assert.deepEqual(ls(), before, 'nothing may be written into a vault the user narrowed');
    });
  }

  test('a tier set MID-SESSION stops the next write; the journal already open is left as it is', () => {
    const open = { vault: 'my-vault' };
    runHook({ event: 'SessionStart', cwd: codeWorkspace, sessionId: 'tier-mid', binding: open });
    const journal = fs.readdirSync(dir()).map((f) => path.join(dir(), f))[0];
    const sizeBefore = fs.statSync(journal).size;
    const locked = { vault: 'my-vault', primaryTier: { vault: 'my-vault', mode: 'locked' } };
    runHook({ event: 'UserPromptSubmit', cwd: codeWorkspace, sessionId: 'tier-mid', prompt: 'after the lock', binding: locked });
    runHook({ event: 'SessionEnd', cwd: codeWorkspace, sessionId: 'tier-mid', binding: locked });
    assert.equal(fs.existsSync(stateFile('tier-mid')), false, 'a locked primary: the local state goes too');
    assert.equal(fs.statSync(journal).size, sizeBefore, 'no line added after the user locked the primary');
    // Lifted ("writable"), the next event writes again.
    runHook({ event: 'UserPromptSubmit', cwd: codeWorkspace, sessionId: 'tier-mid', prompt: 'after the lift', binding: open });
    assert.ok(fs.statSync(journal).size > sizeBefore);
  });

  test('a config that cannot be read stops a workspace-bound journal already open: no tier is not the same as no answer', () => {
    runHook({ event: 'SessionStart', cwd: codeWorkspace, sessionId: 'tier-corrupt', binding: { vault: 'my-vault' } });
    const journal = fs.readdirSync(dir()).map((f) => path.join(dir(), f))[0];
    const sizeBefore = fs.statSync(journal).size;
    fs.writeFileSync(configPath, '{ this is not json');
    runHook({ event: 'UserPromptSubmit', cwd: codeWorkspace, sessionId: 'tier-corrupt', prompt: 'written while the config is unreadable' });
    runHook({ event: 'SessionEnd', cwd: codeWorkspace, sessionId: 'tier-corrupt' });
    assert.equal(fs.existsSync(stateFile('tier-corrupt')), false, 'an unreadable config: the local state goes too');
    assert.equal(fs.statSync(journal).size, sizeBefore, 'the journal waits until the config reads again');
  });

  test('a journal already open stops when its vault becomes the family vault, and resumes once activated here', () => {
    runHook({ event: 'SessionStart', cwd: codeWorkspace, sessionId: 'fam-mid', binding: { vault: 'my-vault' } });
    const journal = fs.readdirSync(dir()).map((f) => path.join(dir(), f))[0];
    const sizeBefore = fs.statSync(journal).size;
    const withFamily = (familyAccess) => fs.writeFileSync(configPath, JSON.stringify({
      portRegistry: { [vaultDir]: 27999 },
      vaultNames: { [vaultDir]: 'my-vault' },
      workspaceBindings: { [canonicalWorkspaceKey(codeWorkspace)]: { vault: 'my-vault' } },
      familyAccess,
    }, null, 2));
    // Declared the family vault while the session runs, not activated here.
    withFamily({ vault: 'my-vault', allowWorkspaceActivation: true, activeWorkspaces: [] });
    runHook({ event: 'UserPromptSubmit', cwd: codeWorkspace, sessionId: 'fam-mid', prompt: 'after the family declaration' });
    runHook({ event: 'PostToolUse', cwd: codeWorkspace, sessionId: 'fam-mid', toolName: 'Bash', toolInput: { command: 'ls' } });
    assert.equal(fs.statSync(journal).size, sizeBefore, 'no line added to the family vault');
    // Activated for this workspace: the journal goes on.
    withFamily({ vault: 'my-vault', allowWorkspaceActivation: true, activeWorkspaces: [canonicalWorkspaceKey(codeWorkspace)], sessionJournal: true });
    runHook({ event: 'UserPromptSubmit', cwd: codeWorkspace, sessionId: 'fam-mid', prompt: 'after the activation' });
    assert.ok(fs.statSync(journal).size > sizeBefore);
    // Suspended by the option: the closing writes nothing either.
    withFamily({ vault: 'my-vault', allowWorkspaceActivation: false, activeWorkspaces: [canonicalWorkspaceKey(codeWorkspace)], sessionJournal: true });
    const sizeOn = fs.statSync(journal).size;
    runHook({ event: 'SessionEnd', cwd: codeWorkspace, sessionId: 'fam-mid' });
    assert.equal(fs.statSync(journal).size, sizeOn, 'the closing does not write into a suspended family vault');
  });

  // The family vault ACTIVE here, its journal setting as given.
  const activeFamily = (cwd, over = {}) => fs.writeFileSync(configPath, JSON.stringify({
    portRegistry: { [vaultDir]: 27999 },
    vaultNames: { [vaultDir]: 'my-vault' },
    ...(cwd === codeWorkspace ? { workspaceBindings: { [canonicalWorkspaceKey(cwd)]: { vault: 'my-vault' } } } : {}),
    familyAccess: { vault: 'my-vault', allowWorkspaceActivation: true, activeWorkspaces: [canonicalWorkspaceKey(cwd)], ...over },
  }, null, 2));
  const restoreConfig = () => fs.writeFileSync(configPath, JSON.stringify({ portRegistry: { [vaultDir]: 27999 }, vaultNames: { [vaultDir]: 'my-vault' } }, null, 2));

  for (const [label, at] of [['bound to it', () => codeWorkspace], ['whose folder IS it', () => vaultDir]]) {
    test(`an ACTIVE family vault takes no journal by default, from a session ${label}; turned on, it does`, () => {
      const cwd = at();
      const sid = `fam-off-${cwd === vaultDir ? 'cwd' : 'bound'}`;
      const journalMd = path.join(vaultDir, 'wiki-meta', 'journal.md');
      fs.writeFileSync(journalMd, '# Journal\n');
      try {
        activeFamily(cwd);
        for (const [event, extra] of [
          ['SessionStart', {}],
          ['UserPromptSubmit', { prompt: 'a private question' }],
          ['PostToolUse', { toolName: 'Bash', toolInput: { command: 'ls' } }],
          ['SessionEnd', {}],
        ]) {
          const r = runHook({ event, cwd, sessionId: sid, ...extra });
          assert.equal(r.status, 0, r.stderr);
        }
        assert.equal(fs.existsSync(dir()), false, 'not even the Sessions folder');
        assert.equal(fs.readFileSync(journalMd, 'utf8'), '# Journal\n');
        // Positive control: the same session, the setting on.
        activeFamily(cwd, { sessionJournal: true });
        runHook({ event: 'UserPromptSubmit', cwd, sessionId: sid, prompt: 'the first copied one' });
        assert.equal(ls().length, 1);
        const text = fs.readFileSync(path.join(dir(), ls()[0]), 'utf8');
        assert.match(text, /the first copied one/);
        assert.doesNotMatch(text, /a private question/, 'nothing asked while it was off is replayed');
      } finally {
        fs.rmSync(journalMd, { force: true });
        restoreConfig();
      }
    });

    test(`turned off mid-session, the open journal stops at the next event, closing included, from a session ${label}`, () => {
      const cwd = at();
      const sid = `fam-stop-${cwd === vaultDir ? 'cwd' : 'bound'}`;
      try {
        activeFamily(cwd, { sessionJournal: true });
        runHook({ event: 'SessionStart', cwd, sessionId: sid });
        const journal = path.join(dir(), ls()[0]);
        const before = fs.readFileSync(journal);
        activeFamily(cwd);
        runHook({ event: 'UserPromptSubmit', cwd, sessionId: sid, prompt: 'after it was turned off' });
        runHook({ event: 'PostToolUse', cwd, sessionId: sid, toolName: 'Bash', toolInput: { command: 'ls' } });
        assert.ok(fs.existsSync(stateFile(sid)), 'kept while the session runs, so it can resume');
        runHook({ event: 'SessionEnd', cwd, sessionId: sid });
        assert.ok(fs.readFileSync(journal).equals(before), 'not one byte changed');
        assert.equal(fs.existsSync(stateFile(sid)), false, 'the local working state goes with the session');
        assert.equal(ls().length, 1, 'no second journal');
      } finally {
        restoreConfig();
      }
    });
  }

  test('on, off, on again, then closed: nothing asked while it was off reaches the journal, its recap or journal.md', () => {
    const cwd = codeWorkspace;
    const sid = 'fam-onoffon';
    const journalMd = path.join(vaultDir, 'wiki-meta', 'journal.md');
    fs.writeFileSync(journalMd, '# Journal\n');
    const say = (prompt) => runHook({ event: 'UserPromptSubmit', cwd, sessionId: sid, prompt });
    try {
      activeFamily(cwd, { sessionJournal: true });
      runHook({ event: 'SessionStart', cwd, sessionId: sid });
      activeFamily(cwd);
      say('OFF-PROMPT');
      runHook({ event: 'PostToolUse', cwd, sessionId: sid, toolName: 'Bash', toolInput: { command: 'echo OFF-COMMAND' } });
      activeFamily(cwd, { sessionJournal: true });
      say('ON-PROMPT');
      runHook({ event: 'SessionEnd', cwd, sessionId: sid });
      const text = ls().map((f) => fs.readFileSync(path.join(dir(), f), 'utf8')).join('\n') + fs.readFileSync(journalMd, 'utf8');
      assert.match(fs.readFileSync(journalMd, 'utf8'), /ON-PROMPT/);
      assert.doesNotMatch(text, /OFF-(PROMPT|COMMAND)/);
    } finally {
      fs.rmSync(journalMd, { force: true });
      restoreConfig();
    }
  });

  test('the environment opt-out wins over the family setting turned on', () => {
    try {
      activeFamily(codeWorkspace, { sessionJournal: true });
      runHook({ event: 'UserPromptSubmit', cwd: codeWorkspace, sessionId: 'fam-env', prompt: 'x', env: { OBSIDIAN_ROUTER_NO_SESSION_JOURNAL: 'true' } });
      assert.deepEqual(ls(), []);
    } finally {
      restoreConfig();
    }
  });

  test('a journal already open stops when its folder becomes the family vault under a second name', () => {
    runHook({ event: 'SessionStart', cwd: codeWorkspace, sessionId: 'fam-alias', binding: { vault: 'my-vault' } });
    const journal = fs.readdirSync(dir()).map((f) => path.join(dir(), f))[0];
    const sizeBefore = fs.statSync(journal).size;
    fs.writeFileSync(configPath, JSON.stringify({
      portRegistry: { [vaultDir]: 27999 },
      vaultNames: { [vaultDir]: 'my-vault' },
      remoteVaults: [{ name: 'fam', baseUrl: 'https://10.0.0.9:27124', apiKey: 'x', localPath: vaultDir }],
      workspaceBindings: { [canonicalWorkspaceKey(codeWorkspace)]: { vault: 'my-vault' } },
      familyAccess: { vault: 'fam', allowWorkspaceActivation: true, activeWorkspaces: [] },
    }, null, 2));
    runHook({ event: 'UserPromptSubmit', cwd: codeWorkspace, sessionId: 'fam-alias', prompt: 'after the family declaration' });
    assert.equal(fs.statSync(journal).size, sizeBefore, 'no line added to the family folder under its other name');
    fs.writeFileSync(configPath, JSON.stringify({ portRegistry: { [vaultDir]: 27999 }, vaultNames: { [vaultDir]: 'my-vault' } }, null, 2));
  });

  test('a cwd-is-vault journal already open stops while the config cannot be read: it may declare that folder the family vault', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'cwd-corrupt', binding: false });
    const journal = fs.readdirSync(dir()).map((f) => path.join(dir(), f))[0];
    const sizeBefore = fs.statSync(journal).size;
    fs.writeFileSync(configPath, '{ this is not json');
    runHook({ event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'cwd-corrupt', prompt: 'while unreadable' });
    assert.equal(fs.statSync(journal).size, sizeBefore);
    // An ABSENT config is not unreadable: no family vault can be declared, the journal goes on.
    fs.rmSync(configPath);
    runHook({ event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'cwd-corrupt', prompt: 'with no config at all' });
    assert.ok(fs.statSync(journal).size > sizeBefore);
    fs.writeFileSync(configPath, JSON.stringify({ portRegistry: { [vaultDir]: 27999 }, vaultNames: { [vaultDir]: 'my-vault' } }, null, 2));
  });

  test('a tier that names ANOTHER vault is stale and stops nothing; one that cannot be read stops everything', () => {
    const stale = { vault: 'my-vault', primaryTier: { vault: 'old-primary', mode: 'locked' } };
    runHook({ event: 'SessionStart', cwd: codeWorkspace, sessionId: 'tier-stale', binding: stale });
    assert.ok(ls().length > 0, 'a tier of a former primary does not apply');
    fs.rmSync(dir(), { recursive: true, force: true });
    const unreadable = { vault: 'my-vault', primaryTier: {} };
    const before = ls();
    runHook({ event: 'SessionStart', cwd: codeWorkspace, sessionId: 'tier-unreadable', binding: unreadable });
    assert.deepEqual(ls(), before, 'an unreadable restriction fails closed');
  });
});

describe('session-auto-journal — skip conditions', () => {
  test('No vault association → silent skip (no file)', () => {
    const r = runHook({ event: 'SessionStart', cwd: plainCwd, sessionId: 'skip-1' });
    assert.equal(r.status, 0, r.stderr);
    const content = readJournal();
    assert.equal(content, null, 'no journal should be created');
  });

  test('OBSIDIAN_ROUTER_NO_SESSION_JOURNAL=true → silent skip', () => {
    const r = runHook({
      event: 'SessionStart',
      cwd: vaultDir,
      sessionId: 'optout-1',
      env: { OBSIDIAN_ROUTER_NO_SESSION_JOURNAL: 'true' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readJournal(), null, 'no journal should be created');
  });

  test('Unknown event name → silent no-op (forward-compat)', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'unknown-event-session' });
    const before = readJournal();
    const r = spawnSync(process.execPath, [HOOK_PATH], {
      input: JSON.stringify({ hook_event_name: 'SomeFutureEvent', cwd: vaultDir, session_id: 'unknown-event-session' }),
      encoding: 'utf8',
      env: { ...process.env, OBSIDIAN_ROUTER_CONFIG: configPath, HOME: stateDirOverride, USERPROFILE: stateDirOverride },
      timeout: 10000,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readJournal(), before, 'unknown event should not modify the journal');
  });
});

// ---------------------------------------------------------------------------
// Review+ pass 1 regression tests (v0.12.5 fixes for findings 1-7)
// ---------------------------------------------------------------------------

describe('session-auto-journal — review+ pass 1 regressions', () => {
  test('codex P2 #1 — distinct session_ids never collide on filename', () => {
    // Two SessionStarts for the same workspace within the same minute
    // (the tests run within ms of each other → identical YYYY-MM-DD-HHMM).
    // Pre-fix: both resolved to the same `journalPath` and the second
    // session appended into the first session's file.
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'session-aaaa-1111' });
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'session-bbbb-2222' });
    const files = listJournals();
    assert.equal(files.length, 2, `expected 2 distinct journal files, got ${files.length}: ${files.join(', ')}`);
    // Each filename should carry a different session-id discriminator
    const ids = files.map((f) => f.match(/-(sessiona|sessionb|[a-z0-9]{1,8})\.md$/)?.[1] || f);
    assert.notEqual(ids[0], ids[1], 'filenames should carry distinct session-id suffixes');
  });

  test('Reviewer A IMPORTANT #2 — SessionEnd closes frontmatter even when `status:` was removed', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'no-status-session' });
    // Manually strip `status: open` from the frontmatter to simulate a
    // user editing the file or a bug somewhere upstream.
    const jp = findJournal();
    const original = fs.readFileSync(jp, 'utf8');
    const stripped = original.replace(/^status:.*$\n/m, '');
    assert.doesNotMatch(stripped, /^status:/m, 'sanity check: status removed');
    fs.writeFileSync(jp, stripped);

    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'no-status-session', reason: 'logout' });
    const after = fs.readFileSync(jp, 'utf8');
    assert.match(after, /^status: closed$/m, 'status: closed should have been appended');
  });

  test('Reviewer A IMPORTANT #5 — user prompts > 100 KB are truncated with a marker', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'huge-prompt-session' });
    const huge = 'x'.repeat(120_000); // 120 KB, above the 100 KB cap
    runHook({
      event: 'UserPromptSubmit',
      cwd: vaultDir,
      sessionId: 'huge-prompt-session',
      prompt: huge,
    });
    const content = readJournal();
    assert.ok(content.length < huge.length + 5000, 'journal should be smaller than the original prompt');
    assert.match(content, /\[truncated by session-auto-journal/);
    assert.match(content, /original prompt was 120000 chars/);
  });

  test('codex P2 #2 — execute_template (with createFile) is logged + targetPath added to state.files', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'template-session' });
    runHook({
      event: 'PostToolUse',
      cwd: vaultDir,
      sessionId: 'template-session',
      toolName: 'mcp__obsidian-router__execute_template',
      toolInput: { name: 'Templates/Daily.md', createFile: true, targetPath: 'Daily/2026-05-23.md' },
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'template-session', reason: 'logout' });
    const content = readJournal();
    assert.match(content, /tool: mcp__obsidian-router__execute_template/);
    // The recap should list the created file
    assert.match(content, /Daily\/2026-05-23\.md/);
  });

  // THE SECOND COPY THE FACTORISATION LEFT OUTSIDE. This hook derived its
  // "Files touched" list from `[input.path, input.from, input.to,
  // input.targetPath]`, which carried BOTH of the bugs `write-targets.mjs` was
  // extracted to fix — in the release that fixed them everywhere else.
  test('write_bundle is a router write, and every step lands in "Files touched"', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'bundle-session' });
    runHook({
      event: 'PostToolUse',
      cwd: vaultDir,
      sessionId: 'bundle-session',
      toolName: 'mcp__obsidian-router__write_bundle',
      toolInput: {
        steps: [
          { op: 'write', path: 'wiki/bundle-a.md', content: 'x' },
          { op: 'append', path: 'wiki/bundle-b.md', content: 'y' },
        ],
      },
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'bundle-session', reason: 'logout' });
    const content = readJournal();
    // It has to be LOGGED at all: `write_bundle` was absent from
    // ROUTER_WRITE_TOOLS, so the hook never fired for the tool that writes the
    // most files in one call.
    assert.match(content, /tool: mcp__obsidian-router__write_bundle/,
      'write_bundle is not recognised as a router write tool');
    assert.match(content, /1 mcp writes/, 'the mcpWrites counter did not see the bundle');
    // The "Files touched" LINE specifically — the chronological entry above it
    // echoes the raw arguments, so matching the whole document would go green
    // with the recap still empty.
    const touched = content.match(/- \*\*Files touched\*\* \(\d+\): (.*)/);
    assert.ok(touched, `the recap has no "Files touched" line at all:\n${content}`);
    assert.match(touched[1], /wiki\/bundle-a\.md/, 'the recap dropped a bundle step');
    assert.match(touched[1], /wiki\/bundle-b\.md/, 'the recap dropped a bundle step');
  });

  test('a render-only execute_template is not reported as a file touched', () => {
    // The old field list read `targetPath` unconditionally, so a call that
    // rendered a template and wrote NOTHING was recapped as having touched the
    // file. `writeTargets` applies the handler's own `createFile === true` gate.
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'render-only-session' });
    runHook({
      event: 'PostToolUse',
      cwd: vaultDir,
      sessionId: 'render-only-session',
      toolName: 'mcp__obsidian-router__execute_template',
      toolInput: { name: 'Templates/Daily.md', targetPath: 'wiki/never-written.md' },
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'render-only-session', reason: 'logout' });
    const content = readJournal();
    // Asserted on the "Files touched" LINE, not on the whole recap section. The
    // chronological log above it records the raw arguments — `targetPath` and
    // all — and that is correct: it is a faithful transcript of what was ASKED,
    // not a claim about what was written. Only the recap line makes that claim.
    assert.doesNotMatch(content, /\*\*Files touched\*\*/,
      'the recap claims a file was touched by a render that wrote nothing');
    assert.match(content, /tool: mcp__obsidian-router__execute_template/,
      'the call itself must still be logged — silence would be a different bug');
  });

  test('codex P3 #3 — move_file adds both `from` and `to` to state.files', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'move-session' });
    runHook({
      event: 'PostToolUse',
      cwd: vaultDir,
      sessionId: 'move-session',
      toolName: 'mcp__obsidian-router__move_file',
      toolInput: { from: 'wiki/old-path.md', to: 'wiki/new-path.md' },
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'move-session', reason: 'logout' });
    const content = readJournal();
    assert.match(content, /wiki\/old-path\.md/, 'recap should list the source path');
    assert.match(content, /wiki\/new-path\.md/, 'recap should list the destination path');
  });

  test('codex pass 2 P3 — fallback session_id (Claude Code omits one) does not collide on filename', () => {
    // Simulate Claude Code omitting session_id by passing an empty string.
    // The hook should generate a UUID-based id and the filename's 8-char
    // discriminator must be uuid-derived (not a constant prefix).
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: '' });
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: '' });
    const files = listJournals();
    assert.equal(files.length, 2,
      `expected 2 distinct journal files for two missing-session_id starts, got ${files.length}: ${files.join(', ')}`);
    // Each filename's last 11 chars are `<8-char>.md` — the 8-char part
    // must be UUID-derived (not the literal "fallback").
    for (const f of files) {
      const suffix = f.slice(-11, -3); // chars before `.md`
      assert.notEqual(suffix, 'fallback', `filename suffix should not be the literal "fallback": ${f}`);
      assert.match(suffix, /^[a-f0-9]{8}$/i, `filename suffix should be UUID-derived hex (got "${suffix}" in ${f})`);
    }
  });

  test('Reviewer A IMPORTANT #7 — SessionStart 2x with same session_id is idempotent on the journal file', () => {
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'resume-test-session' });
    const before = readJournal();
    const filesBefore = listJournals();
    assert.equal(filesBefore.length, 1);

    // Simulate a crash-recovery scenario: state JSON wiped, journal file
    // still on disk. Second SessionStart for the same session_id must
    // NOT overwrite the journal file — and must not open a second one either,
    // even if the clock has since rolled into the next minute (the journal
    // basename embeds HHMM; the hook resumes the open journal instead).
    fs.unlinkSync(stateFile('resume-test-session'));

    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'resume-test-session' });
    const after = readJournal();
    const filesAfter = listJournals();
    assert.equal(filesAfter.length, 1, 'still exactly one journal file');
    assert.equal(after, before, 'journal file content must not change on idempotent resume');
  });

  // Rename the journal's HHMM slot instead of waiting for the clock, so the
  // "resume landed in a later minute" case is exercised deterministically.
  // Returns the new basename.
  function shiftJournalMinute(sessionId) {
    const sessionsDir = path.join(vaultDir, 'wiki-meta', 'Sessions');
    const original = listJournals()[0];
    const hhmm = original.match(/^\d{4}-\d{2}-\d{2}-(\d{4})-/)[1];
    // Any other valid HHMM slot for the same (today's) date works — the hook
    // matches the slot by shape, not by ordering.
    const shifted = original.replace(`-${hhmm}-`, hhmm === '0000' ? '-0101-' : '-0000-');
    fs.renameSync(path.join(sessionsDir, original), path.join(sessionsDir, shifted));
    fs.unlinkSync(stateFile(sessionId)); // crash: state JSON lost
    return shifted;
  }

  test('resume in a LATER minute reuses the open journal (no second file, no second log line)', () => {
    const sessionId = 'resume-min-1';
    const logPath = path.join(vaultDir, 'wiki-meta', 'journal.md');
    fs.writeFileSync(logPath, '---\ntype: wiki-log\n---\n\n# Journal\n\nAppend-only.\n', 'utf8');

    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId });
    const shifted = shiftJournalMinute(sessionId);

    // The journal basename embeds HHMM, and it is ALSO the dedup key for the
    // journal.md line. Before the fix this minted a second journal file, and
    // SessionEnd then wrote a second journal.md line for one session.
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId });
    const files = listJournals();
    assert.deepEqual(files, [shifted],
      `resume must reuse the open journal, got: ${files.join(', ')}`);

    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId, reason: 'logout' });
    const log = fs.readFileSync(logPath, 'utf8');
    assert.equal((log.match(/— session —/g) || []).length, 1,
      'one journal.md line for one session, whatever minute the resume landed in');
    assert.match(log, new RegExp(`\\[\\[${shifted.replace(/\.md$/, '')}\\]\\]`),
      'the log line must point at the resumed journal');
  });

  test('a CLOSED journal is never resumed — a later SessionStart opens a new one', () => {
    const sessionId = 'resume-min-2';
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId });
    const shifted = shiftJournalMinute(sessionId);

    // Mark it closed, as SessionEnd would have. That session is over: appending
    // to it would land after its recap and contradict `status: closed`.
    const abs = path.join(vaultDir, 'wiki-meta', 'Sessions', shifted);
    fs.writeFileSync(abs, fs.readFileSync(abs, 'utf8').replace(/^status: open$/m, 'status: closed'), 'utf8');

    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId });
    const files = listJournals();
    assert.equal(files.length, 2,
      `a closed journal must not be resumed, got: ${files.join(', ')}`);
  });
});

// ---------------------------------------------------------------------------
// v0.12.8 — log.md auto-append on SessionEnd
// ---------------------------------------------------------------------------

describe('session-auto-journal — v0.12.8 journal auto-append', () => {
  // Minimal wiki-meta/journal.md so the hook has a file to append to. The
  // CURRENT name: the whole fleet is migrated, so this is the branch every real
  // SessionEnd takes. The legacy fallback gets its own test below.
  function ensureLogMd() {
    const logPath = path.join(vaultDir, 'wiki-meta', 'journal.md');
    fs.writeFileSync(logPath, '---\ntype: wiki-log\n---\n\n# Journal\n\nAppend-only.\n', 'utf8');
    return logPath;
  }

  test('SessionEnd appends one parseable line to wiki-meta/journal.md with verb session, wikilink, objective, result', () => {
    const logPath = ensureLogMd();
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'log-test-1' });
    runHook({
      event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'log-test-1',
      prompt: 'add a new MCP tool for fetching weather data',
    });
    runHook({
      event: 'PostToolUse', cwd: vaultDir, sessionId: 'log-test-1',
      toolName: 'Write', toolInput: { file_path: '/foo/weather.mjs' },
    });
    runHook({
      event: 'PostToolUse', cwd: vaultDir, sessionId: 'log-test-1',
      toolName: 'Bash', toolInput: { command: 'npm test' },
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'log-test-1', reason: 'logout' });

    const logContent = fs.readFileSync(logPath, 'utf8');
    // Verb prefix + wikilink to the journal basename
    assert.match(logContent, /— session — \[\[\d{4}-\d{2}-\d{2}-\d{4}-[^\]]+\]\] — /,
      'the journal should contain the verb-prefixed line with a wikilink to the session');
    // Objective derived from first user prompt
    assert.match(logContent, /add a new MCP tool for fetching weather data/,
      'objective should be the first user prompt');
    // Result line (indented continuation arrow)
    assert.match(logContent, /\n {2}→ /,
      'result should appear on the indented continuation line');
    // Result mentions the counters we generated
    assert.match(logContent, /1 writes/);
    assert.match(logContent, /1 bash/);
    assert.match(logContent, /first bash: npm test/);
  });

  test('SessionEnd journal append is idempotent (basename grep dedup)', () => {
    const logPath = ensureLogMd();
    const sessionId = 'idemp-test-1';
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId });
    // SessionEnd deletes the state JSON, so snapshot it first: putting it back
    // is what lets us fire a genuine SECOND SessionEnd for the same session.
    const stateSnapshot = fs.readFileSync(stateFile(sessionId), 'utf8');
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId, reason: 'logout' });
    const count1 = (fs.readFileSync(logPath, 'utf8').match(/— session —/g) || []).length;
    assert.equal(count1, 1, 'one session line after first SessionEnd');

    // Re-trigger SessionEnd on the SAME state (a dual-fired event). The dedup
    // grep on the journal basename must swallow the second append.
    //
    // Restoring the snapshot is what makes this deterministic. This used to
    // run a 2nd SessionStart+SessionEnd instead, which re-derived the journal
    // basename — and therefore the dedup key — from the clock at that moment.
    // A run whose two SessionStarts straddled a minute boundary got a
    // different key and a legitimate second line, so the test failed for a
    // reason that had nothing to do with the dedup it claims to cover. That
    // was rare when idle and common under load (concurrent `npm test` runs
    // slow each hook spawn), which is what made it look like a shared-state
    // race between test runs.
    fs.writeFileSync(stateFile(sessionId), stateSnapshot, 'utf8');
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId, reason: 'logout' });
    const count2 = (fs.readFileSync(logPath, 'utf8').match(/— session —/g) || []).length;
    assert.equal(count2, 1, 'still one session line after re-trigger (dedup by basename)');
  });

  test('SessionEnd appends to the pre-0.58.0 wiki-meta/log.md and creates no duplicate', () => {
    // v0.58.0 compat: a vault not yet renamed must keep working, and the hook
    // must NOT open a second journal beside the old one.
    const legacyPath = path.join(vaultDir, 'wiki-meta', 'log.md');
    const newPath = path.join(vaultDir, 'wiki-meta', 'journal.md');
    if (fs.existsSync(newPath)) fs.unlinkSync(newPath);
    fs.writeFileSync(legacyPath, '---\ntype: wiki-log\n---\n\n# Log\n', 'utf8');

    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'legacy-log-1' });
    runHook({
      event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'legacy-log-1',
      prompt: 'objectif sur un vault non migre',
    });
    const r = runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'legacy-log-1', reason: 'logout' });
    assert.equal(r.status, 0, r.stderr);
    const legacyContent = fs.readFileSync(legacyPath, 'utf8');
    assert.match(legacyContent, /— session — \[\[/, 'the legacy journal must receive the entry');
    assert.match(legacyContent, /objectif sur un vault non migre/);
    assert.equal(fs.existsSync(newPath), false, 'journal.md must NOT be created beside log.md');
    fs.unlinkSync(legacyPath);
  });

  test('SessionEnd silent-skips when NO journal exists under either name', () => {
    const logPath = path.join(vaultDir, 'wiki-meta', 'journal.md');
    const legacyPath = path.join(vaultDir, 'wiki-meta', 'log.md');
    if (fs.existsSync(logPath)) fs.unlinkSync(logPath);
    if (fs.existsSync(legacyPath)) fs.unlinkSync(legacyPath);

    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'no-log-test-1' });
    const r = runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'no-log-test-1', reason: 'logout' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(logPath), false, 'the journal should NOT be created by the hook (wiki skill owns scaffolding)');
    assert.equal(fs.existsSync(legacyPath), false, 'nor should the legacy name be created');
    // But the journal file itself should still exist (the recap + frontmatter rewrite happened)
    const journal = readJournal();
    assert.ok(journal, 'journal file should still exist');
    assert.match(journal, /status: closed/, 'journal frontmatter should still be closed');
  });
});

// ---------------------------------------------------------------------------
// v0.12.9 — /review+ pass 1 regression tests
// ---------------------------------------------------------------------------

describe('session-auto-journal — v0.12.9 review+ pass 1 regressions', () => {
  function ensureLogMd() {
    const logPath = path.join(vaultDir, 'wiki-meta', 'journal.md');
    fs.writeFileSync(logPath, '---\ntype: wiki-log\n---\n\n# Journal\n', 'utf8');
    return logPath;
  }

  test('A1 — objective with [[wikilink]] gets ZWSP-escaped (no parasitic link)', () => {
    const logPath = ensureLogMd();
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'inj-wiki-1' });
    runHook({
      event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'inj-wiki-1',
      prompt: 'malicious payload [[secret-page]] here',
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'inj-wiki-1', reason: 'logout' });
    const log = fs.readFileSync(logPath, 'utf8');
    // Original unescaped form must NOT appear (would create a wikilink to secret-page)
    assert.doesNotMatch(log, /malicious payload \[\[secret-page\]\] here/);
    // But the visible text must still appear (so the user sees what was attempted)
    assert.match(log, /malicious payload/);
    assert.match(log, /secret-page/);
  });

  test('A1 — objective starting with "- " gets escaped (does not spawn a sub-bullet)', () => {
    const logPath = ensureLogMd();
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'inj-bullet-1' });
    runHook({
      event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'inj-bullet-1',
      prompt: '- inject a new bullet at top level',
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'inj-bullet-1', reason: 'logout' });
    const log = fs.readFileSync(logPath, 'utf8');
    assert.match(log, /\\- inject a new bullet/, 'leading dash must be backslash-escaped');
  });

  test('A1 — objective with <!-- gets ZWSP-escaped (does not hide log content)', () => {
    const logPath = ensureLogMd();
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'inj-comment-1' });
    runHook({
      event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'inj-comment-1',
      prompt: 'open comment <!-- that hides everything after',
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'inj-comment-1', reason: 'logout' });
    const log = fs.readFileSync(logPath, 'utf8');
    assert.doesNotMatch(log, /<!-- that hides/, 'raw comment opener must be neutralized');
  });

  test('codex P2-1 — multiline bash hint is collapsed to a single line in the result', () => {
    const logPath = ensureLogMd();
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'multiline-bash-1' });
    runHook({
      event: 'PostToolUse',
      cwd: vaultDir,
      sessionId: 'multiline-bash-1',
      toolName: 'Bash',
      toolInput: { command: 'cat <<EOF\nline1\nline2\nEOF' },
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'multiline-bash-1', reason: 'logout' });
    const log = fs.readFileSync(logPath, 'utf8');
    // The log entry must be exactly 2 markdown lines (after the leading \n).
    // Extract the entry for our session and split into lines.
    // Find OUR session's entry by basename (filename = YYYY-MM-DD-HHMM-<workspace>-<sessionidshort>.md
    // where sessionidshort = first 8 alphanum chars of 'multiline-bash-1' = 'multilin').
    const filename = listJournals()[0].replace(/\.md$/, '');
    const entryMatch = log.match(new RegExp(`\\n(- \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} — session — \\[\\[${filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\] — [^\\n]+\\n  → [^\\n]+\\n)`));
    assert.ok(entryMatch, `should find the session entry for ${filename}, log was:\n${log}`);
    const entry = entryMatch[1];
    // 2 lines expected (header + arrow continuation); no stray newlines from the heredoc
    const lines = entry.trimEnd().split('\n');
    assert.equal(lines.length, 2, `expected 2 lines, got ${lines.length}:\n${entry}`);
    // The collapsed bash hint should appear as 'cat <<EOF line1 line2 EOF' (spaces, not newlines)
    assert.match(log, /first bash: cat <<EOF line1 line2 EOF/);
  });

  test('codex P2-2 — log date and time derive from the same local Date (no UTC/local mix)', () => {
    // We can't easily force the timezone in node:test, but we can verify
    // that the date and time both correspond to the same local moment by
    // checking they agree with `new Date().toLocaleString()` semantics.
    const logPath = ensureLogMd();
    const startedAt = new Date();
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'tz-test-1' });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'tz-test-1', reason: 'logout' });
    const endedAt = new Date();
    const log = fs.readFileSync(logPath, 'utf8');
    const m = log.match(/\n- (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) — session — \[\[[^\]]+\]\]/);
    assert.ok(m, 'should find a session entry with date+time');

    // Every local-time minute stamp the hook could legitimately have written,
    // i.e. the window this test just spanned. Stepping 30s can't skip a minute.
    // Comparing against a window rather than one `new Date()` read after the
    // fact keeps the assertion exact while surviving a minute — or midnight —
    // rollover landing between the two spawns.
    const stamps = new Set();
    for (let t = startedAt.getTime(); t <= endedAt.getTime(); t += 30_000) {
      stamps.add(localStamp(new Date(t)));
    }
    stamps.add(localStamp(endedAt));

    // A UTC date paired with a local time (the bug this guards) falls outside
    // the window in every zone offset from UTC by at least a day boundary.
    const stamped = `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
    assert.ok(stamps.has(stamped),
      `log stamp ${stamped} should be a local-time stamp from this run's window (${[...stamps].join(' | ')})`);

    // Bonus: the filename's date prefix is stamped at SessionStart and must be
    // a local date from the same window (not a UTC one).
    const localDates = new Set([...stamps].map((s) => s.slice(0, 10)));
    const filenameDate = listJournals()[0].match(/^(\d{4}-\d{2}-\d{2})/)[1];
    assert.ok(localDates.has(filenameDate),
      `journal filename date ${filenameDate} should be local (window: ${[...localDates].join(' | ')})`);
  });

  test('A1 — pipe chars still escaped (regression from v0.12.8)', () => {
    const logPath = ensureLogMd();
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId: 'inj-pipe-1' });
    runHook({
      event: 'UserPromptSubmit', cwd: vaultDir, sessionId: 'inj-pipe-1',
      prompt: 'objective with | pipe chars',
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId: 'inj-pipe-1', reason: 'logout' });
    const log = fs.readFileSync(logPath, 'utf8');
    assert.match(log, /objective with \\\| pipe chars/);
  });
});

// ---------------------------------------------------------------------------
// Secrets are masked before anything reaches the vault
// ---------------------------------------------------------------------------
//
// Found 2026-10-04: a vault session note held a sudo password, copied from a
// Bash command of the form "echo <password> | sudo -S …". The values below are
// built at run time so this file never holds a credential-shaped literal.

describe('session-auto-journal — secrets are masked before reaching the vault', () => {
  const PW = ['Qx7', 'mV2', 'pL9', 'zK4'].join('');
  const PW2 = ['Ha8', 'wT5', 'nB3', 'cR6'].join('');
  // The first characters of a secret: what a truncation that ran BEFORE the
  // masking would leave in clear.
  const PW_HEAD = PW.slice(0, 4);

  function ensureJournalMd() {
    const logPath = path.join(vaultDir, 'wiki-meta', 'journal.md');
    fs.writeFileSync(logPath, '---\ntype: wiki-log\n---\n\n# Journal\n\nAppend-only.\n', 'utf8');
    return logPath;
  }

  /**
   * A command whose password straddles a `truncate(cmd, cut)` boundary
   * (`truncate` keeps `cut - 1` characters plus an ellipsis), so that cutting
   * BEFORE masking would leave the password's first characters in clear.
   */
  function straddling(cut) {
    const lead = 'cd /srv/app && ';
    const sep = ' && ';
    const filler = 'x'.repeat(cut - 8 - lead.length - sep.length - "echo '".length);
    const cmd = `${lead}${filler}${sep}echo '${PW}' | sudo -S systemctl restart app`;
    const kept = cmd.slice(0, cut - 1);
    assert.ok(kept.includes(PW_HEAD) && !kept.includes(PW),
      `fixture: a cut at ${cut} must keep the start of the password, not all of it`);
    return cmd;
  }

  test('a password piped to sudo -S reaches neither the journal, its recap nor journal.md', () => {
    const logPath = ensureJournalMd();
    const sessionId = 'redact-sudo';
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId });
    // First Bash call: feeds the "first bash" hint of the journal.md line.
    runHook({ event: 'PostToolUse', cwd: vaultDir, sessionId, toolName: 'Bash', toolInput: { command: `echo '${PW}' | sudo -S ip6tables -S` } });
    // Cut points of the recap highlight (80) and of the journal block (200).
    runHook({ event: 'PostToolUse', cwd: vaultDir, sessionId, toolName: 'Bash', toolInput: { command: straddling(80) } });
    runHook({ event: 'PostToolUse', cwd: vaultDir, sessionId, toolName: 'Bash', toolInput: { command: straddling(200) } });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId, reason: 'logout' });

    const journal = String(readJournal());
    const log = fs.readFileSync(logPath, 'utf8');
    for (const [where, text] of [['journal', journal], ['journal.md', log]]) {
      assert.ok(!text.includes(PW_HEAD), `${where} holds the start of the password:\n${text}`);
    }
    assert.ok(journal.includes('«redacted» | sudo -S ip6tables -S'), `the command stays readable:\n${journal}`);
    assert.match(journal, /## Recap/, 'the recap was written');
    assert.match(log, /first bash: echo «redacted»/, `journal.md line:\n${log}`);
  });

  test('a secret pasted in a user prompt is masked in the journal and in the journal.md objective', () => {
    const logPath = ensureJournalMd();
    const sessionId = 'redact-prompt';
    runHook({
      event: 'UserPromptSubmit', cwd: vaultDir, sessionId,
      prompt: `relance la base avec DB_PASSWORD=${PW} puis vérifie\n\nAuthorization: Bearer ${PW2}`,
    });
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId, reason: 'logout' });

    const journal = String(readJournal());
    const log = fs.readFileSync(logPath, 'utf8');
    for (const [where, text] of [['journal', journal], ['journal.md', log]]) {
      assert.ok(!text.includes(PW_HEAD), `${where} holds the password:\n${text}`);
      assert.ok(!text.includes(PW2.slice(0, 4)), `${where} holds the token:\n${text}`);
    }
    assert.match(log, /relance la base avec DB_PASSWORD=«redacted» puis vérifie/, `objective:\n${log}`);
  });

  test('a huge prompt and a huge command made to slow the masking are journaled without stalling the hook', () => {
    // 2 MB of `echo `: before the masking was bounded, 100 KB of it took more
    // than 280 s. runHook kills the hook after 10 s. Past CHECK_MAX_CHARS the
    // text is not read at all: the journal gets a notice instead.
    const sessionId = 'redact-huge';
    const huge = `echo '${PW}' | sudo -S whoami; ${'echo '.repeat(400_000)}`;
    const r1 = runHook({ event: 'UserPromptSubmit', cwd: vaultDir, sessionId, prompt: huge });
    const r2 = runHook({ event: 'PostToolUse', cwd: vaultDir, sessionId, toolName: 'Bash', toolInput: { command: huge } });
    for (const [what, r] of [['prompt', r1], ['command', r2]]) {
      assert.equal(r.signal, null, `${what}: the hook was killed (${r.error?.code ?? 'no error code'})`);
      assert.equal(r.status, 0, `${what}: ${r.stderr}`);
    }
    const journal = String(readJournal());
    assert.ok(!journal.includes(PW_HEAD), 'nothing of the password');
    assert.equal(journal.match(/too long to check/g)?.length, 2, `one notice per entry:\n${journal.slice(0, 600)}`);
  });

  test('a session started by an older hook, whose state holds text in clear, is masked at SessionEnd', () => {
    // A v0.97 hook stored the first prompt and the Bash highlights as typed;
    // SessionEnd copies them into the recap and into journal.md.
    const logPath = ensureJournalMd();
    const sessionId = 'redact-upgrade';
    runHook({ event: 'SessionStart', cwd: vaultDir, sessionId });
    const st = JSON.parse(fs.readFileSync(stateFile(sessionId), 'utf8'));
    st.firstUserPrompt = `relance avec DB_PASSWORD=${PW}`;
    st.bashHighlights = [`echo '${PW}' | sudo -S whoami`];
    st.counters.bash = 1;
    fs.writeFileSync(stateFile(sessionId), JSON.stringify(st));
    runHook({ event: 'SessionEnd', cwd: vaultDir, sessionId, reason: 'logout' });
    const journal = String(readJournal());
    const log = fs.readFileSync(logPath, 'utf8');
    for (const [where, text] of [['journal (recap)', journal], ['journal.md', log]]) {
      assert.ok(!text.includes(PW_HEAD), `${where} holds the password:\n${text}`);
    }
    assert.match(log, /relance avec DB_PASSWORD=«redacted»/, `journal.md:\n${log}`);
  });

  test('a credential inside a router tool\'s JSON arguments is masked, the rest kept', () => {
    const sessionId = 'redact-json';
    runHook({
      event: 'PostToolUse', cwd: vaultDir, sessionId,
      toolName: 'mcp__obsidian-router__write_bundle',
      toolInput: { vault: 'v', steps: [{ path: 'wiki/a.md', content: `token: ${PW}\n` }], apiKey: PW2 },
    });
    const journal = String(readJournal());
    assert.ok(!journal.includes(PW_HEAD), `journal holds the token from the content:\n${journal}`);
    assert.ok(!journal.includes(PW2.slice(0, 4)), `journal holds the apiKey value:\n${journal}`);
    assert.match(journal, /wiki\/a\.md/, 'the written path stays readable');
  });
});


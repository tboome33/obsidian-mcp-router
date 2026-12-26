/**
 * A real router over stdio, in a throwaway workspace, with fake vaults that count
 * the requests they receive. One of them is the family vault, not active in the
 * workspace unless asked (`active: true`, the positive control of these suites).
 */
import { after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { homeSafeEnv } from './_home-safe-spawn.mjs';
import { answerGuard } from './_slow-runner.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(REPO, 'bin', 'obsidian-mcp-router.mjs');
const OWNER = path.join(REPO, 'scripts', 'family-access.mjs');
export const FAMILY = 'household-notes';
const cleanups = [];
after(async () => { for (const c of cleanups.reverse()) await c(); });

export const own = (extra = {}) => ({ vault: 'work', also: [FAMILY, 'garden'], locked: false, confirmedAt: '2026-01-01', confirmedVia: 'test', ...extra });

export async function start({ binding = own(), active = false, second = null, dotenv = null, access, refusals = null, extra = {}, env = {}, arrange = null } = {}) {
  const hits = Object.create(null);
  const names = ['work', 'garden', 'extra', FAMILY];
  const remoteVaults = [];
  const servers = [];
  for (const name of names) {
    hits[name] = 0;
    const server = http.createServer((req, res) => {
      hits[name] += 1;
      req.resume();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"status":"OK","authenticated":true}');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    remoteVaults.push({ name, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'fictional', timeoutMs: 3000 });
  }
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'family-protected-')));
  const ws = path.join(dir, 'ws');
  fs.mkdirSync(ws);
  const key = canonicalWorkspaceKey(ws);
  const configPath = path.join(dir, 'config.json');
  const envPath = path.join(ws, '.env');
  if (dotenv) fs.writeFileSync(envPath, dotenv);
  const bindings = binding ? { [key]: binding } : {};
  if (second) bindings[`${key}${path.sep}`] = second;
  const cfg = {
    portRegistry: {}, vaultNames: {}, remoteVaults, vaultReach: 'declared', openVaults: [],
    familyAccess: access ?? { vault: FAMILY, allowWorkspaceActivation: active, activeWorkspaces: active ? [key] : [] },
    workspaceBindings: bindings,
    ...extra,
    ...(refusals ? { workspaceRefusals: { [key]: refusals } } : {}),
  };
  // Last word on the files and the config, before the server starts.
  arrange?.({ dir, ws, key, cfg });
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  const child = spawn(process.execPath, [BIN, '--config', configPath], {
    cwd: ws,
    env: homeSafeEnv(path.join(dir, 'home'), {
      OBSIDIAN_ROUTER_NO_WATCH: '1', OBSIDIAN_ROUTER_LOCKED: '', OBSIDIAN_ROUTER_VIEW_AGENT_URL: '',
      OBSIDIAN_ROUTER_VAULT_CONFORMANCE: 'off', ...env,
    }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = ''; let err = ''; let id = 0;
  const waiting = new Map();
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    out += d;
    for (let i = out.indexOf('\n'); i >= 0; i = out.indexOf('\n')) {
      const line = out.slice(0, i); out = out.slice(i + 1);
      try { const m = JSON.parse(line); waiting.get(m.id)?.(m); } catch { /* not a message */ }
    }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const n = ++id;
    const stop = answerGuard(child, (why) => reject(new Error(`${why} waiting for ${method}\n${err}`)));
    waiting.set(n, (m) => { stop(); resolve(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
  });
  cleanups.push(async () => {
    const gone = new Promise((r) => child.once('exit', r));
    if (child.exitCode === null) { child.kill(); await gone; }
    servers.forEach((s) => s.close());
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const call = async (name, args) => {
    const m = await rpc('tools/call', { name, arguments: args });
    return { refused: Boolean(m.error || m.result?.isError), text: m.error ? m.error.message : (m.result.content ?? []).map((c) => c.text ?? '').join('\n') };
  };
  const read = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  return {
    call,
    rpc,
    hits,
    dir,
    key,
    stderr: () => err,
    /** The panel's local command, as the person's click runs it. */
    owner: (command, ...args) => {
      const r = spawnSync(process.execPath, [OWNER, command, '--workspace', ws, ...args], {
        encoding: 'utf8', env: homeSafeEnv(path.join(dir, 'home'), { OBSIDIAN_ROUTER_CONFIG: configPath }),
      });
      return JSON.parse(r.stdout);
    },
    entry: () => read().workspaceBindings[key],
    config: read,
    // The migration bookkeeping of a first start is not a binding.
    state: () => { const { workspaceBindings, workspaceRefusals } = read(); return JSON.stringify({ workspaceBindings, workspaceRefusals }); },
    dotenv: () => (fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : null),
    lockedTo: async () => JSON.parse((await call('list_vaults', { detail: 'summary' })).text).lockedTo,
  };
}

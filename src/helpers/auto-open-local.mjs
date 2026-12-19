import { setTimeout as sleepFor } from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRestVaultId, REST_MARKER_UNAVAILABLE } from '../rest-client.mjs';
import { readVaultIdentity } from '../vault-identity-store.mjs';
import { isValidUuid, sameUuid } from './vault-identity.mjs';
import { stripExtendedPathPrefix } from './vault-path-identity.mjs';
import { acquireLock, LOCK_STALE_MS, lockPathFor } from './file-lock.mjs';
import { launchObsidianVault, isVaultKnownToObsidian } from './obsidian-launcher.mjs';

// Leave a fixed allowance between the startup deadline and stale-lock reaping.
const LEASE_MARGIN_MS = 1000;
// Independent of file-lock lifetime; overlapping calls in this router cannot both lead.
const flights = new Map();

function readOwner(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

// Same host-user state root as the default router config, independent of session
// TEMP, workspace config or plugin installation. An unresolvable path cannot launch.
export function takeLocalOpenLease(vault, home = os.homedir()) {
  const canonical = stripExtendedPathPrefix(fs.realpathSync.native(vault.path));
  const dir = path.join(home, '.claude', 'obsidian-mcp-router', 'local-open-locks');
  const key = path.basename(lockPathFor(canonical, 'local-open'));
  const current = flights.get(key);
  if (current) return current;
  let outcome = 'pending';
  // A local observer holds this exact flight, not the next one at the same path.
  const flight = { startedAt: Date.now(), state: () => outcome };
  flights.set(key, flight);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const lock = path.join(dir, key);
    const unlock = acquireLock(lock, { waitMs: 0 });
    const owner = path.join(lock, 'owner');
    if (!unlock) {
      flights.delete(key);
      // The other process does not export its verdict. Observe *this* lease
      // finishing, then demand our own positive REST and disk evidence.
      const stamp = readOwner(owner);
      if (!stamp) throw new Error('Cannot identify the other local open lease; retry the tool.');
      const startedAt = fs.statSync(lock).mtimeMs;
      return { startedAt, state: () => {
        try { return fs.readFileSync(owner, 'utf8') === stamp ? 'pending' : 'failed'; }
        catch (e) { return e.code === 'ENOENT' ? 'finished' : 'failed'; }
      } };
    }
    // Capture synchronously, before yielding; never adopt another process's stamp.
    const stamp = readOwner(owner);
    const ours = typeof stamp === 'string' && stamp.startsWith(`${process.pid}:`) &&
      /^[0-9a-f]{16}$/.test(stamp.slice(stamp.indexOf(':') + 1));
    let held = true;
    const release = (success = false) => {
      if (!held) return;
      held = false;
      outcome = success ? 'finished' : 'failed';
      try { unlock(); } finally { flights.delete(key); }
    };
    release.isCurrent = (minRemainingMs = 0) => {
      if (!held || !ours || !Number.isFinite(minRemainingMs) || minRemainingMs < 0) return false;
      try {
        const mtime = fs.statSync(lock).mtimeMs;
        return readOwner(owner) === stamp &&
          LOCK_STALE_MS - Math.max(0, Date.now() - mtime) >= minRemainingMs;
      } catch { return false; }
    };
    return release;
  } catch (err) { flights.delete(key); throw err; }
}

// One lease per real directory, including within a process. Take it BEFORE the
// initial probe: an old refusal must not outlive another caller's successful flight.
// Across processes the existing shared lock is best effort. Rarely, stale-lock
// recovery permits two open requests. With unchanged registry and filesystem,
// both request the same verified vault. Neither request writes or replays a tool.
// The shared lock itself is a separate concern; host focus behaviour is not assumed.
// A follower only observes the existing startup, never promotes itself to launcher.
export function makeLocalPreflight({ ping, readIdentity = readVaultIdentity, readEndpointId = readRestVaultId,
  launch = launchObsidianVault, known = isVaultKnownToObsidian, takeLease = takeLocalOpenLease,
  now = Date.now, sleep = sleepFor, waitMs = 12_000, intervalMs = 350,
} = {}) {
  return async function preflight(vault, authorize) {
    // Unstamped registrations are ineligible, even if a concurrent call exists.
    if (!isValidUuid(vault.expectedVaultId)) return;
    authorize();
    const lease = takeLease(vault);
    const release = typeof lease === 'function' ? lease : null;
    const joinedAt = now();
    const followerEnd = Math.min(joinedAt, lease?.startedAt ?? joinedAt) + waitMs;
    let success = false;
    let holdUntil = 0;
    try {
      const startup = () => authorize({ startup: true });
      // Return this verifier only after an observed startup. Run it at
      // confirmation, and let the caller run it again after its async warm-up.
      const readMatchingDiskId = async expected => {
        const disk = await readIdentity(vault.path);
        const diskId = disk?.identity?.vaultId;
        if (disk?.status !== 'ok' || !sameUuid(diskId, expected)) {
          throw new Error('On-disk vault identity is missing or differs after startup; tool not dispatched.');
        }
        return diskId;
      };
      const verifyStartedVault = async deadlineAt => {
        startup();
        const diskId = await readMatchingDiskId(vault.expectedVaultId);
        authorize({ startup: true, diskId });
        const endpointId = await readEndpointId(vault, { deadlineAt });
        // Only reached after this flight's authenticated confirmation. If the
        // exact marker is protected or absent, the listener cannot corroborate
        // the disk/session/current-registration UUID. As on ordinary open-vault
        // dispatch, a shared port and credential cannot distinguish listeners.
        if (endpointId !== REST_MARKER_UNAVAILABLE && !sameUuid(endpointId, diskId)) {
          throw new Error('REST vault UUID missing or different; tool not dispatched. Open the intended vault manually and check its configured port.');
        }
        // The awaited marker request can outlive the first disk observation.
        // Supply fresh matching evidence to the final registration check.
        const currentDiskId = await readMatchingDiskId(diskId);
        if (deadlineAt !== undefined && now() >= deadlineAt) {
          throw new Error('Local startup identity could not be confirmed in time.');
        }
        authorize({ startup: true, diskId: currentDiskId });
      };
      const probe = deadlineAt => ping(vault, { deadlineAt, reportDirectRefusal: true });
      if (!release) {
        // Joining is irreversible. No observer can fall through to ordinary
        // dispatch, acquire a lease again, or borrow the leader's disk check.
        const end = followerEnd;
        let waitForVerdict = false;
        let first = true;
        while (now() < end) {
          startup();
          const state = lease?.state?.();
          if (state === 'failed') throw new Error('Other local open failed or changed; retry the tool.');
          if (!waitForVerdict || state !== 'pending') {
            const p = await probe(first ? Math.min(end, now() + 1500) : end);
            first = false;
            if (now() >= end) break;
            startup();
            if (p?.identity === 'confirmed') {
              await verifyStartedVault(end);
              if (now() >= end) break;
              return verifyStartedVault;
            }
            if (p?.identity === 'rejected') throw new Error(p.error || 'Vault credentials rejected.');
            // Refusal means startup is still observable. An inconclusive reply
            // instead waits for completion; a released lock alone proves nothing.
            if (p?.identity !== 'unreachable' || p.directRefusal !== true) waitForVerdict = true;
          }
          await sleep(Math.min(intervalMs, Math.max(0, end - now())));
        }
        throw new Error('Another router was opening this vault, but its identity could not be confirmed in time.');
      }
      const first = await probe(now() + Math.min(waitMs, 1500));
      authorize();
      // Only a lease owner which never started anything gets ordinary dispatch.
      if (first?.identity !== 'unreachable' || first.directRefusal !== true) {
        success = true;
        return;
      }
      startup();
      const disk = await readIdentity(vault.path);
      if (disk?.status !== 'ok' || !sameUuid(disk.identity?.vaultId, vault.expectedVaultId)) {
        throw new Error('On-disk vault identity is missing or differs from the registration; no open request sent.');
      }
      // Both matches must be current at dispatch. Never fall back to a basename.
      const entry = known(vault.path, { includeId: true });
      if (entry?.state === 'absent') throw new Error(`Open folder as vault once by hand in Obsidian: ${vault.path}`);
      if (entry?.state !== 'known' || typeof entry.id !== 'string' || !entry.id.trim()) {
        throw new Error('No matching vault ID could be verified in the Obsidian registry; open the registered folder manually.');
      }
      authorize({ startup: true, diskId: disk.identity.vaultId });
      // Final synchronous ownership check: discard the old refusal, never
      // reclaim/promote this caller. The check and the OS handoff are not atomic.
      const startupDeadline = now() + waitMs;
      if (release.isCurrent?.(waitMs + LEASE_MARGIN_MS) !== true) {
        throw new Error('Local open lease expired or changed, or has too little time left; retry the tool.');
      }
      // Even a launcher timeout can mean the OS has already received the URI.
      holdUntil = startupDeadline;
      const result = launch(entry.id, { timeoutMs: Math.min(waitMs, 2000) });
      if (!result.launched) throw new Error(`Could not confirm Obsidian launch for ${vault.name}: ${result.reason}`);
      const end = holdUntil;
      while (now() < end) {
        startup();
        const p = await probe(end);
        if (now() >= end) break;
        if (p?.identity === 'confirmed') {
          await verifyStartedVault(end);
          if (now() >= end) break;
          success = true;
          holdUntil = 0;
          return verifyStartedVault;
        }
        if (p?.identity !== 'unreachable') throw new Error(p?.error || 'Obsidian answered without confirming vault identity.');
        await sleep(Math.min(intervalMs, end - now()));
      }
      throw new Error(`Obsidian was launched for ${vault.name}, but its Local REST API did not come up within ${waitMs} ms.`);
    } finally {
      // If the caller leaves or authority changes after dispatch, stop probing.
      // Keep other sessions from launching again during the remaining startup window.
      try { if (holdUntil > now()) await sleep(holdUntil - now()); } finally { release?.(success); }
    }
  };
}

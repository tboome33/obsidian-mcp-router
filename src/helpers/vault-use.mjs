/**
 * When each vault was last read THROUGH THIS ROUTER, how many times a day, and
 * how many notes it held when it was last counted. What the memory panel's
 * library is drawn from: a vault long unread goes up, a big one is thick.
 *
 * Kept in `vault-use.json` beside the config, apart from `vault-activity.json`:
 * a router that does not know these figures rewrites a vault's entry there
 * whole, and would drop them at its next write.
 *
 * Nothing says WHAT was read: no path, no question, no session. A reading made
 * in Obsidian itself never reaches it, nor does a search over several vaults:
 * it looks everywhere, and would make every vault a recent one.
 *
 * Shape: `{ version: 1, vaults: { <vaultSource>: { name, lastReadAt, days: { "2026-12-31": 4 }, notes: { count, at } } } }`.
 * Keyed by WHICH vault it is, so a name given to another vault starts afresh.
 */
import fs from 'node:fs';
import path from 'node:path';
import { acquireLockAsync, lockPathFor } from './file-lock.mjs';
import { vaultSource } from './vault-activity.mjs';
import { writeFileAtomicSync } from './write-file-atomic.mjs';

export const USE_FILE = 'vault-use.json';
/** Days whose readings are kept, one figure each. `lastReadAt` stays whatever its age. */
export const DAYS_KEPT = 90;
/** Readings that follow one another are written together, this often at most. */
export const WRITE_EVERY_MS = 2000;

// Those that read the content of ONE vault's notes. Listing a folder, opening a
// link or checking the vault's rules is not consulting it.
const READING_TOOLS = new Set([
  'get_file',
  'get_frontmatter',
  'search',
  'search_smart',
  'get_page_neighbors',
  'get_wiki_context_pack',
  'wiki_path',
]);

/** Does this call consult one vault, the default one when none is named? */
export function readsOneVault(toolName, args = {}) {
  return READING_TOOLS.has(toolName) && args?.vault !== '*' && args?.vault !== '@bound';
}

export function usePathFor(configPath) {
  return configPath ? path.join(path.dirname(configPath), USE_FILE) : null;
}

const isDate = (at) => typeof at === 'string' && !Number.isNaN(Date.parse(at)) && new Date(at).toISOString() === at;
const isDay = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && isDate(`${day}T00:00:00.000Z`);
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const isRecord = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** An entry with only what is well formed in it: the file is on the user's disk, anyone may have edited it. */
function cleanEntry(raw) {
  if (!isRecord(raw)) return null;
  const days = Object.entries(isRecord(raw.days) ? raw.days : {}).filter(([day, n]) => isDay(day) && isCount(n) && n > 0);
  return {
    ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
    ...(isDate(raw.lastReadAt) ? { lastReadAt: raw.lastReadAt } : {}),
    days: Object.fromEntries(days),
    ...(isRecord(raw.notes) && isCount(raw.notes.count) && isDate(raw.notes.at) ? { notes: { count: raw.notes.count, at: raw.notes.at } } : {}),
  };
}

function parse(text) {
  try {
    const data = JSON.parse(text);
    if (data?.version === 1 && isRecord(data.vaults)) {
      return new Map(Object.entries(data.vaults).map(([source, raw]) => [source, cleanEntry(raw)]).filter(([, entry]) => entry));
    }
  } catch {
    // Missing or unreadable: figures of convenience, they start over.
  }
  return new Map();
}

const readText = (file) => fs.readFileSync(file, 'utf8');

/**
 * What is known of each vault, by its `vaultSource`.
 *
 * @param {string|null} configPath
 * @returns {Map<string, { name?: string, lastReadAt?: string, days: Record<string, number>, notes?: { count: number, at: string } }>}
 */
export function readUse(configPath, { readFile = readText } = {}) {
  const file = usePathFor(configPath);
  if (!file) return new Map();
  try {
    return parse(readFile(file));
  } catch {
    return new Map();
  }
}

/** One vault's entry with what this router saw added to it: sums and latest dates, so two routers never undo each other. */
function merged(before, seen) {
  const days = { ...before?.days };
  for (const [day, n] of Object.entries(seen.days)) days[day] = (days[day] ?? 0) + n;
  const kept = Object.entries(days).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, DAYS_KEPT);
  const latest = (a, b) => (!a || (b && b > a) ? b : a);
  const lastReadAt = latest(before?.lastReadAt, seen.lastReadAt);
  const notes = !before?.notes || (seen.notes && seen.notes.at > before.notes.at) ? seen.notes : before.notes;
  return { name: seen.name, ...(lastReadAt ? { lastReadAt } : {}), days: Object.fromEntries(kept), ...(notes ? { notes } : {}) };
}

/**
 * The recorder of one router process. Nothing here waits or throws: a
 * convenience does not hold up the reading it follows. The first reading is
 * written at once, those of the next moments together; what could not be
 * written is kept for the next time.
 *
 * @param {{ now?: () => number, everyMs?: number, readFile?: Function, writeFile?: Function, lock?: Function }} [seams]
 */
export function createUseRecorder({
  now = Date.now, everyMs = WRITE_EVERY_MS,
  readFile = readText, writeFile = writeFileAtomicSync, lock = (file) => acquireLockAsync(lockPathFor(file, 'use'), { waitMs: 2000 }),
} = {}) {
  /** Not yet written: config path → source → what was seen. */
  const pending = new Map();
  let writing = null;
  let timer = null;

  const seenOf = (configPath, vault) => {
    const of = pending.get(configPath) ?? new Map();
    pending.set(configPath, of);
    const source = vaultSource(vault);
    const seen = of.get(source) ?? { name: vault.name, days: {} };
    of.set(source, seen);
    return seen;
  };

  async function writeOne(configPath, seen) {
    const file = usePathFor(configPath);
    let release = null;
    try {
      release = await lock(file);
      if (!release) return false;
      const all = readUse(configPath, { readFile });
      for (const [source, one] of seen) all.set(source, merged(all.get(source), one));
      writeFile(file, `${JSON.stringify({ version: 1, vaults: Object.fromEntries(all) }, null, 2)}\n`);
      return true;
    } catch {
      return false;
    } finally {
      release?.();
    }
  }

  async function writeAll() {
    for (const [configPath, seen] of [...pending]) {
      pending.delete(configPath);
      if (await writeOne(configPath, seen)) continue;
      // Seen meanwhile and seen before: both wait for the next writing.
      const later = pending.get(configPath) ?? new Map();
      for (const [source, one] of seen) later.set(source, later.has(source) ? merged(one, later.get(source)) : one);
      pending.set(configPath, later);
    }
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    writing = (writing ?? Promise.resolve()).then(writeAll);
    return writing;
  }

  let lastFlush = -Infinity;
  function soon() {
    if (timer) return;
    const wait = Math.max(0, lastFlush + everyMs - now());
    timer = setTimeout(() => { lastFlush = now(); void flush(); }, wait);
    timer.unref?.();
  }

  /** What `add` puts in the vault's entry, kept and soon written. */
  function note(configPath, vault, add) {
    try {
      if (!configPath || !vault) return;
      add(seenOf(configPath, vault), new Date(now()).toISOString());
      soon();
    } catch {
      // Nothing recorded, and the answer given stands.
    }
  }

  return {
    /** The vault was consulted. */
    noteRead: (configPath, vault) => note(configPath, vault, (seen, at) => {
      const day = at.slice(0, 10);
      seen.lastReadAt = at;
      seen.days[day] = (seen.days[day] ?? 0) + 1;
    }),
    /** The vault said how many notes it holds, to a question asked for something else. */
    noteCount: (configPath, vault, count) => {
      if (isCount(count)) note(configPath, vault, (seen, at) => { seen.notes = { count, at }; });
    },
    /** Writes what waits, now. */
    flush,
  };
}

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
 * `since` is when the file was begun: a vault with no reading was not read
 * since then, which says nothing of the time before.
 *
 * Shape: `{ version: 1, since, vaults: { <vaultSource>: { name, lastReadAt, days: { "2026-12-31": 4 }, notes: { count, at } } } }`.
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
/** A vault's notes are counted again after this long, and only once it was consulted. Two routers that count at the same moment both do: it is harmless. */
export const COUNT_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
/** A count that failed is not tried again by this process before this long. */
const RETRY_COUNT_MS = 24 * 60 * 60 * 1000;
/** The count goes over the whole vault: it lets the work that follows a reading go first. */
export const COUNT_AFTER_MS = 5000;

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

const nothing = () => ({ since: null, vaults: new Map() });

/** The file's own content, checked. Null: in a form this version does not know. */
function useIn(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return nothing();
  }
  if (isRecord(data) && data.version !== undefined && data.version !== 1) return null;
  if (!isRecord(data?.vaults)) return nothing();
  const entries = Object.entries(data.vaults).map(([source, raw]) => [source, cleanEntry(raw)]).filter(([, entry]) => entry);
  return { since: isDate(data.since) ? data.since : null, vaults: new Map(entries) };
}

const readText = (file) => fs.readFileSync(file, 'utf8');

/**
 * What is known of each vault, by its `vaultSource`. Missing or unreadable, it
 * is nothing: figures of convenience, they start over.
 *
 * @param {string|null} configPath
 * @returns {{ since: string|null, vaults: Map<string, { name?: string, lastReadAt?: string, days: Record<string, number>, notes?: { count: number, at: string } }> }}
 */
export function readUse(configPath, { readFile = readText } = {}) {
  const file = usePathFor(configPath);
  if (!file) return nothing();
  try {
    return useIn(readFile(file)) ?? nothing();
  } catch {
    return nothing();
  }
}

/** What stands in the file before it is written over: one that is there and cannot be read now is left alone. */
function useToAddTo(file, readFile) {
  let text;
  try {
    text = readFile(file);
  } catch (err) {
    return err?.code === 'ENOENT' ? nothing() : null;
  }
  return useIn(text);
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
 * @param {{ countNotes?: ((vault: object) => Promise<number|null>)|null, countAfterMs?: number, now?: () => number, everyMs?: number, readFile?: Function, writeFile?: Function, lock?: Function }} [seams]
 *   `countNotes`: asks the vault how many notes it holds
 */
export function createUseRecorder({
  countNotes = null, countAfterMs = COUNT_AFTER_MS, now = Date.now, everyMs = WRITE_EVERY_MS,
  readFile = readText, writeFile = writeFileAtomicSync, lock = (file) => acquireLockAsync(lockPathFor(file, 'use'), { waitMs: 2000 }),
} = {}) {
  /** Not yet written: config path → source → what was seen. */
  const pending = new Map();
  /** Before when each vault's notes are not asked for again. */
  const notBefore = new Map();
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
      const before = useToAddTo(file, readFile);
      if (!before) return false;
      const { since, vaults } = before;
      for (const [source, one] of seen) vaults.set(source, merged(vaults.get(source), one));
      writeFile(file, `${JSON.stringify({ version: 1, since: since ?? new Date(now()).toISOString(), vaults: Object.fromEntries(vaults) }, null, 2)}\n`);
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

  function countLater(configPath, vault) {
    if (!countNotes || !configPath || !vault) return;
    const source = vaultSource(vault);
    if (now() < (notBefore.get(source) ?? -Infinity)) return;
    notBefore.set(source, now() + RETRY_COUNT_MS);
    setTimeout(async () => {
      try {
        const known = readUse(configPath, { readFile }).vaults.get(source)?.notes;
        if (known && Math.abs(now() - Date.parse(known.at)) < COUNT_EVERY_MS) return;
        const count = await countNotes(vault);
        if (!isCount(count)) return;
        // Known to this process, whether it can be written or not.
        notBefore.set(source, now() + COUNT_EVERY_MS);
        note(configPath, vault, (seen, at) => { seen.notes = { count, at }; });
      } catch {
        // Not counted this time.
      }
    }, countAfterMs).unref?.();
  }

  return {
    /** The vault was consulted. */
    noteRead: (configPath, vault) => note(configPath, vault, (seen, at) => {
      const day = at.slice(0, 10);
      seen.lastReadAt = at;
      seen.days[day] = (seen.days[day] ?? 0) + 1;
      countLater(configPath, vault);
    }),
    /** Writes what waits, now. */
    flush,
  };
}

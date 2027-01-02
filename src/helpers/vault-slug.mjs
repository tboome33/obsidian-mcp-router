/**
 * vault-slug.mjs — what the router config says about a vault, type-checked
 * once, where the config's word becomes the program's.
 *
 * It began as the answer to one question — "what is this vault's slug?" — and
 * the name is from then. The remit is now every hand-editable `config.json`
 * value that names or locates a vault: `vaultNames`, `portRegistry`,
 * `defaultVault`, `disabledVaults`, `referenceVault`, `vaultsRoot`, and
 * `remoteVaults[].localPath`. They are
 * one class, they failed the same way, and splitting them across two modules
 * would recreate the duplication this file exists to end. See "The config's
 * OTHER answers about vaults" near the bottom for why they landed here rather
 * than in a sibling.
 *
 * ---------------------------------------------------------------------------
 * THE HOLE THIS CLOSES
 * ---------------------------------------------------------------------------
 * `config.json` maps a vault path to a display name:
 *
 *   "vaultNames": { "C:/VAULTS/Notes": "notes" }
 *
 * That file is hand-editable and hand-edited. Nothing between the text editor
 * and the reader checks that the VALUE is a string: `{"C:/VAULTS/Notes": 123}`
 * is perfectly good JSON, parses without a murmur, and only announces itself
 * much later — at the first reader that calls a string method on it.
 *
 * Before this module there were 22 such readers across 9 files, each having
 * re-derived the same expression by hand:
 *
 *   (vaultNames[vp] || defaultNameFromPath(vp)).toLowerCase()
 *
 * Nine of them threw a TypeError on the number — including three inside
 * `hooks/_helpers/doc-drift-detector.mjs` and one inside
 * `hooks/_helpers/workspace-vault.mjs`, which is how a mistyped config broke a
 * hook's always-exit-0 promise. The other twelve did not throw, which is the
 * worse half: they passed the number on as if it were a vault name, and one of
 * them (`scripts/setup-vault.mjs`, the `--link-workspace` tail) wrote it into a
 * workspace `.env` where the next session would read it back and resolve
 * nothing.
 *
 * Twenty-two guards would have been the wrong repair — the twenty-third site
 * gets written next month and is a guard short. The type is checked ONCE, here,
 * at the boundary where the config's word becomes the program's, and every
 * reader goes through this module. `tests/vault-slug.test.mjs` scans the tree
 * and fails if a direct `vaultNames[...]` read reappears anywhere else, so the
 * twenty-third site cannot be added quietly.
 *
 * ---------------------------------------------------------------------------
 * WHAT A BAD VALUE DOES
 * ---------------------------------------------------------------------------
 * It is IGNORED, and the slug falls back to the path — exactly as if the key
 * had never been written. Not a throw (a hook must exit 0 whatever the config
 * says), and not a `String()` coercion either: coercion would turn a typo'd
 * `123` into a real, resolvable vault name that can collide with or shadow a
 * neighbouring vault, which moves the failure somewhere harder to see rather
 * than removing it. "Unreadable override" and "no override" are the same
 * situation, and the config already treats other junk this way — `asPort` in
 * `src/registry.mjs` and `normalizePortEntry` in `helpers/port-registry.mjs`
 * both drop a value they cannot read and fall back.
 *
 * An EMPTY string is a bad value too. Twenty-one of the twenty-two readers used
 * `||`, so `""` already fell through to the path everywhere but
 * `scripts/meta-audit-bridge-readiness.mjs`, which used `??` and would have
 * labelled the vault with the empty string. This module makes that uniform.
 *
 * The bad value is not printed. That is deliberate: `22b62c4` (accepted option
 * 4 of the decision `liaison-workspace-vault-hors-depot`) had to repair three
 * start-up warnings that echoed an untrusted value raw, and a hook's stderr is
 * the text Claude reads when the hook blocks. There is nothing to say here that
 * the fallback does not already say by working.
 *
 * ---------------------------------------------------------------------------
 * CASE IS PRESERVED ON THE OVERRIDE, NEVER ON THE FALLBACK
 * ---------------------------------------------------------------------------
 * `defaultNameFromPath` lowercases, because it invents the name and has to
 * invent it identically for every reader. A CONFIGURED name is returned
 * verbatim: the real fleet carries `HOMELAB` in `vaultNames`, and
 * `scripts/gen-remote-config.mjs` prints that name and matches it
 * case-insensitively itself. A reader that compares slugs lowercases the RESULT
 * of `vaultSlug()` — which is now guaranteed to be a string, so that call is
 * finally safe.
 *
 * ---------------------------------------------------------------------------
 * WHY THE SIX COPIES OF defaultNameFromPath COLLAPSED INTO THIS ONE
 * ---------------------------------------------------------------------------
 * There were six, in `src/registry.mjs`, `scripts/setup-vault.mjs`,
 * `scripts/vault-plan.mjs`, `scripts/gen-remote-config.mjs`,
 * `hooks/vault-link-linter.mjs` and `hooks/_helpers/workspace-vault.mjs`. Three
 * of them carried a TODO asking for this module; the three TODOs disagreed
 * about how many copies there were (they said 3, 3 and 4), which is the usual
 * sign that the count had stopped being checked.
 *
 * The stated reason for duplicating — "setup-vault.mjs is intentionally a
 * standalone script with no src/ imports" — had expired: that file imports
 * eight `src/helpers/` modules today. The copies were identical on strings;
 * two of them (registry's, via `isWindowsPath`, and workspace-vault's) also
 * survived a non-string. This one keeps the surviving behaviour, so collapsing
 * them removed a crash rather than introducing one.
 *
 * Node builtins only, and one local import that is itself `node:path`-only.
 * This module sits on the start-up path of the binary AND of every hook, and
 * the hooks are expected to run on a checkout with no `node_modules` at all.
 * Keep it that way — same contract as `helpers/auto-enrich-mode.mjs`.
 */

import crypto from 'node:crypto';
import path from 'node:path';
import { isWindowsPath } from './vault-path-identity.mjs';
import { isValidUuid } from './vault-identity.mjs';

/**
 * The slug a vault gets when the config names no other: the basename of its
 * path, leading dot stripped (`.template` → `template`), lowercased.
 *
 * Windows-path detection is structural rather than platform-based, because
 * `portRegistry` stores Windows paths verbatim and a CI runner on Linux
 * loading that config must still treat `\` as a separator. See
 * `helpers/vault-path-identity.mjs`.
 *
 * Returns `''` for anything that is not a non-empty string. The registry's
 * former copy would have thrown there (`path.posix.basename(123)` is a
 * TypeError); the empty string is the answer that lets a caller keep going.
 *
 * @param {unknown} p
 * @returns {string}
 */
export function defaultNameFromPath(p) {
  if (!p || typeof p !== 'string') return '';
  const base = (isWindowsPath(p) ? path.win32 : path.posix).basename(p);
  return base.replace(/^\./, '').toLowerCase();
}

/**
 * The config's `vaultNames` map, or null when it is missing or is not a plain
 * object.
 *
 * The shape is checked, not just the values: `"vaultNames": "notes"` and
 * `"vaultNames": ["notes"]` are both parseable JSON that a `cfg.vaultNames ||
 * {}` would have accepted and then indexed with a path — reading `undefined`
 * from a string, or worse a real `Array.prototype` member. An array is refused
 * outright because its keys are indices and could never match a vault path.
 *
 * @param {unknown} cfg
 * @returns {Record<string, unknown>|null}
 */
export function vaultNamesOf(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const names = cfg.vaultNames;
  if (!names || typeof names !== 'object' || Array.isArray(names)) return null;
  return names;
}

/**
 * The name the config configures for this vault path — validated — or null
 * when it configures none.
 *
 * Null means "no usable override", and covers four situations a caller has no
 * reason to tell apart: no `vaultNames` map, no entry for this path, an entry
 * that is not a string, and an entry that is the empty string.
 *
 * `Object.hasOwn` rather than a plain lookup: a bare `{}` from `JSON.parse`
 * still carries `Object.prototype`, so an unguarded read for a path spelled
 * `constructor` or `toString` comes back with a function, and `typeof fn ===
 * 'function'` would have failed the string test one step too late to be
 * obvious. Same guard, and the same reason, as `MODE_ALIASES` in
 * `helpers/auto-enrich-mode.mjs`.
 *
 * Case is preserved and the value is NOT trimmed — see the module header.
 *
 * @param {unknown} cfg the parsed router config
 * @param {unknown} vaultPath the registry key to look up
 * @returns {string|null}
 */
export function configuredVaultName(cfg, vaultPath) {
  const names = vaultNamesOf(cfg);
  if (!names || typeof vaultPath !== 'string') return null;
  if (!Object.hasOwn(names, vaultPath)) return null;
  const value = names[vaultPath];
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * THE question this module exists to answer: the slug this vault is known by
 * under this config — the configured name when there is a usable one, the
 * path-derived default otherwise.
 *
 * Always a string, so the `.toLowerCase()` that nearly every caller applies to
 * the result cannot throw.
 *
 * @param {unknown} cfg the parsed router config
 * @param {unknown} vaultPath the registry key
 * @returns {string}
 */
export function vaultSlug(cfg, vaultPath) {
  const configured = configuredVaultName(cfg, vaultPath);
  return configured === null ? defaultNameFromPath(vaultPath) : configured;
}

/**
 * Slug → absolute vault path, or null when no registered vault answers to it.
 *
 * Case-insensitive on both sides (NTFS and SMB are, and the slugs are things
 * people type). The input is trimmed; a blank slug matches nothing rather than
 * matching the first vault whose name happens to be empty.
 *
 * This replaces four hand-written copies of the same loop — in
 * `hooks/_helpers/workspace-vault.mjs` (`resolveVaultBySlug`),
 * `scripts/setup-vault.mjs` (`resolveSlugToVaultPath`, plus an inline copy in
 * the standalone `--link-workspace` handler) and
 * `scripts/backfill-log-from-sessions.mjs`. They differed only in which
 * guards they had bothered to write; this one has the union of them.
 *
 * @param {unknown} cfg the parsed router config
 * @param {unknown} slug
 * @returns {string|null}
 */
export function resolveVaultBySlug(cfg, slug) {
  if (!cfg || !slug) return null;
  const exact = String(slug);
  if (!exact.trim()) return null;

  // AN EXACT NAME RESOLVES TO ITS OWN VAULT — compared VERBATIM, the way the
  // registry compares it (`resolveVault`: `x.name === target`). This used to
  // lowercase both sides and take the first hit, so with two vaults named
  // `notes` and `NOTES` a caller asking for `NOTES` — validated as registered
  // and permitted by the whitelist under the server's exact rule — got the
  // PATH of `notes`, the one the server excludes, and the hooks journalled,
  // autocommitted and recalled into a vault every tool call refuses.
  //
  // AND THE EXACT PASS DOES NOT TRIM. The first repair trimmed before
  // comparing, which reopened the same hole one whitespace over: with A named
  // `notes` and B named `" notes "`, a binding to B passed `bindingIsActive`
  // verbatim and then resolved to A's path. A name the registry accepts as
  // itself must keep its identity all the way to the path. (Codex, rounds on
  // the Phase 6 commit and on its repair.)
  for (const vaultPath of registeredVaultPaths(cfg)) {
    if (vaultSlug(cfg, vaultPath) === exact) return vaultPath;
  }

  // A NAME THAT EXACTLY NAMES A REMOTE VAULT HAS NO LOCAL PATH — and must not
  // be answered with a folded local one. `registeredVaultPaths` lists local
  // entries only, so `NOTES` (a remote vault) missed the exact pass above and
  // the fallback below happily returned the path of local `notes`: the hooks
  // then journalled, autocommitted and recalled into a vault the whitelist
  // excluded, under a slug that named a different one. The honest answer for a
  // remote name is "no local directory". (Codex, whole-lot review, 2026-09-06.)
  for (const r of Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []) {
    if (r && typeof r.name === 'string' && r.name === exact) return null;
  }

  // No exact match: fall back to a case-insensitive one on the TRIMMED name,
  // because this resolver also serves people typing a name at a command line,
  // where insisting on the exact case — or on the absence of a stray space —
  // would be hostile for no safety gained. But ONLY when it is unambiguous:
  // two vaults folding onto one spelling make the answer a guess, and a guess
  // here is the wrong vault written into.
  const target = exact.trim().toLowerCase();
  const folded = registeredVaultPaths(cfg).filter((vp) => vaultSlug(cfg, vp).trim().toLowerCase() === target);
  return folded.length === 1 ? folded[0] : null;
}

/**
 * The registry keys, in config order — the set of vaults every resolver above
 * iterates. Its own function because `cfg.portRegistry` deserves the same
 * shape check as `vaultNames`: an array or a string there would otherwise be
 * enumerated by `Object.keys` into indices or nothing.
 *
 * @param {unknown} cfg
 * @returns {string[]}
 */
export function registeredVaultPaths(cfg) {
  const records = vaultRecordsOf(cfg);
  if (records !== null) return records.map((r) => r.path);
  if (!cfg || typeof cfg !== 'object') return [];
  const registry = cfg.portRegistry;
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) return [];
  return Object.keys(registry);
}

/**
 * The migrated registry's records, or `null` when this config has not been
 * migrated.
 *
 * ---------------------------------------------------------------------------
 * TWO SCHEMAS, ONE CANONICAL SOURCE
 * ---------------------------------------------------------------------------
 * A config at `schemaVersion: 2` keys its vaults by UUID in `vaultsById`; an
 * older one keys them by absolute path in `portRegistry`. Both are READ — a
 * router that could not read the old shape would strand anyone who had not
 * migrated yet — but after a migration there is exactly one source: the
 * migration REMOVES `portRegistry`, so no second, independently-editable copy
 * of the same facts survives to drift from it (§6.3, decision D7).
 *
 * The path index every existing caller relies on is DERIVED from these records
 * on each call, which is what makes "one source" true in practice rather than
 * in a comment: there is no stored second index anybody could edit.
 *
 * Custom NAMES are not moved in here. They stay in `vaultNames`, keyed by path,
 * exactly as before — the specification asks that local names survive the
 * migration, and the surest way to keep a reference resolvable is not to move
 * it.
 *
 * @returns {Array<{vaultId: string, path: string, ports: object, owner: object|null}>|null}
 */
export function vaultRecordsOf(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return null;
  const byId = cfg.vaultsById;
  if (!byId || typeof byId !== 'object' || Array.isArray(byId)) return null;

  const records = [];
  for (const vaultId of Object.keys(byId)) {
    const record = byId[vaultId];
    // Same boundary discipline as `vaultNames`: whatever JSON parsed is not
    // necessarily the shape the reader wants, and a hand-edited entry must
    // yield nothing rather than a vault whose path is `undefined`.
    if (!record || typeof record !== 'object' || Array.isArray(record)) continue;
    if (typeof record.path !== 'string' || record.path.length === 0) continue;
    // Anything this version does not know about is carried in `extra` rather
    // than dropped. A newer router may have written it, and a rebuild from
    // three named fields is how a nested extension disappears without anybody
    // noticing — spreading the top-level configuration preserves top-level
    // keys and says nothing about the inside of a record (adversarial review of
    // this release, finding 10).
    const { path: _p, ports: _ports, owner: _owner, ...extra } = record;
    records.push({
      vaultId,
      path: record.path,
      ports: record.ports && typeof record.ports === 'object' && !Array.isArray(record.ports)
        ? record.ports
        : {},
      owner: record.owner && typeof record.owner === 'object' && !Array.isArray(record.owner)
        ? record.owner
        : null,
      extra,
    });
  }
  return records;
}

/** True when this config has been migrated to the UUID-keyed schema. */
export function isMigratedRegistry(cfg) {
  return vaultRecordsOf(cfg) !== null;
}

/**
 * Make sure the legacy path-keyed container exists and is an object, and hand
 * it back for writing.
 *
 * Lives HERE rather than beside the writer that needs it, because this file is
 * the one place allowed to touch `cfg.portRegistry` raw — the source scan in
 * `tests/vault-slug.test.mjs` refuses that access everywhere else, and it is
 * right to: a hand-edited `"portRegistry": "AB"` once manufactured vault paths
 * named "0" and "1", and the fix for that reached its first site and stopped
 * while ten other files kept reading the raw container. Adding an exemption to
 * the scan for one more caller is how that hole comes back; moving the access
 * to where the discipline already lives is not.
 *
 * @param {object} cfg mutated in place
 * @returns {object} the container
 */
export function ensurePortRegistryContainer(cfg) {
  const current = cfg.portRegistry;
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    cfg.portRegistry = {};
  }
  return cfg.portRegistry;
}

/**
 * Every slug the config registers, in config order — for "did you mean" error
 * text and for the status listing.
 *
 * @param {unknown} cfg
 * @returns {string[]}
 */
export function knownVaultSlugs(cfg) {
  return registeredVaultPaths(cfg).map((vaultPath) => vaultSlug(cfg, vaultPath));
}

// ---------------------------------------------------------------------------
// The config's OTHER answers about vaults
// ---------------------------------------------------------------------------
//
// `vaultNames` was the first key of this class to be swept, not the only one.
// The three below are read from the same hand-editable file, by the same
// readers, under the same assumption that whatever JSON parsed is the type the
// reader wanted. They are validated here, under the same policy, for the same
// reason — see the module header.
//
// WHY THEY LIVE IN A FILE CALLED vault-slug.mjs. Two of the functions above —
// `vaultNamesOf` and `registeredVaultPaths` — are already config accessors
// rather than slug derivations, so this module's real remit has been "the
// config's word about vaults, type-checked once" since it was written. Naming
// it after the first question it answered was the narrow choice; putting the
// sibling keys in a second module now would recreate, one commit later, the
// exact split whose repair this file is. `referenceVault` and `vaultsRoot` are
// vault paths, so they are in remit; `portStart` is NOT here because it is
// already guarded at its one real reader (`isPort` in helpers/port-registry.mjs)
// and it is not about a vault.

/**
 * The config's `defaultVault` — the slug of the vault to use when nothing else
 * names one — validated, or null when the config names none usable.
 *
 * WHO ACTUALLY NEEDED THIS. Of the eight readers of `defaultVault`, six read
 * `registry.defaultVault`, which is the RESOLVED name: `resolveDefaultVault‑
 * WithSource` only honors a configured default that passed `isActive`, i.e.
 * that equals the `name` of a vault already in the active set — and those names
 * are strings this module produced. So the registry is already a boundary for
 * that key, and everything downstream of it was safe.
 *
 * The exceptions are the readers that never go through the registry: the two
 * HOOKS, which parse `config.json` themselves. One of them,
 * `hooks/_helpers/doc-drift-detector.mjs`, did
 * `(cfg.defaultVault || '').toLowerCase()` — and a non-string is truthy, so
 * `||` never caught it and the `TypeError` came straight out of a hook that
 * two entry points call and that must exit 0 whatever the config says. That is
 * the same failure the `vaultNames` sweep removed, one key over.
 *
 * @param {unknown} cfg
 * @returns {string|null}
 */
export function configuredDefaultVault(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const value = cfg.defaultVault;
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The config's `disabledVaults`, as an array of usable entries — always an
 * array, never null, so a caller may iterate it without a guard.
 *
 * THE CONTAINER IS THE DANGEROUS PART HERE, not the elements. `disabledVaults`
 * is a LIST, and the likeliest hand-edit by far is to write the single vault
 * you meant as a bare string:
 *
 *   "disabledVaults": "template"        instead of  ["template"]
 *
 * A string is iterable. `new Set("template")` is therefore not an error — it is
 * `{t, e, m, p, l, a}`, a set of CHARACTERS, and a fleet with a one-character
 * vault slug would have that vault silently disabled by a line that named a
 * different one. Measured, not reasoned about. Three of the six readers were
 * exposed: two built a `Set` straight from the value and one called `.map` on
 * it (which throws instead, on everything but an array). The other three
 * already wrote `Array.isArray` by hand — this replaces all six, so the guard
 * is in one place rather than in half the places.
 *
 * ELEMENTS are filtered to non-empty strings rather than coerced. One caller
 * used to write `String(s).toLowerCase()`, which turned a numeric entry `123`
 * into the name `"123"` — and a vault whose folder is named `123` has exactly
 * that slug, so the coercion could disable a real vault on the strength of a
 * typo. Dropping it is the same refusal to coerce the module already applies
 * to `vaultNames`.
 *
 * Entries may be a vault NAME or a PATH, and the two are compared differently
 * by different callers (case-sensitively in `src/registry.mjs`, lowercased in
 * the drift detector). That is deliberately NOT normalised here: this function
 * answers "what did the config actually list", and each caller keeps the
 * comparison it documents.
 *
 * @param {unknown} cfg
 * @returns {string[]}
 */
export function disabledVaultEntries(cfg) {
  return stringArrayEntries(cfg, 'disabledVaults');
}

/**
 * The NAMES `disabledVaults` disables — the entries as written, plus the
 * slug of every registered PATH the list names. The loader accepts either
 * spelling ("users know their vault path, rarely the generated name"), and
 * every writer-side reader compared the raw entries to NAMES: a local vault
 * disabled by its path was skipped at start-up and still "bindable" for the
 * confirmation, the persisted lock, the diagnostics and `list_vaults`.
 * (Codex, round 16, W5.) One function, the loader's own rule: a folder turned
 * off by its path leaves its name to another vault that bears it.
 *
 * @param {unknown} cfg
 * @returns {Set<string>}
 */
export function disabledVaultNames(cfg) {
  const entries = new Set(disabledVaultEntries(cfg));
  const out = new Set(entries);
  const paths = registeredVaultPaths(cfg);
  const kept = new Set([
    ...paths.filter((vp) => !entries.has(vp)).map((vp) => vaultSlug(cfg, vp)),
    ...(Array.isArray(cfg?.remoteVaults) ? cfg.remoteVaults : []).filter((r) => r?.baseUrl && r.apiKey && r.enabled !== false).map((r) => r.name),
  ]);
  for (const vp of paths) {
    if (entries.has(vp) && !kept.has(vaultSlug(cfg, vp))) out.add(vaultSlug(cfg, vp));
  }
  return out;
}

/**
 * The three answers to "the loader skipped this vault as disabled — does the
 * file still disable it?", and `null` for a vault the loader did not skip
 * that way.
 *
 * Round 16 gave that question to `resolveVault` and to `list_vaults` and
 * wrote the re-read twice, each with its own fallback; `lock_vault`, whose
 * sentence was ADDED by the same round, kept answering from the start-up
 * verdict alone, so a vault re-enabled under `--no-watch` was "is DISABLED …
 * remove it from `disabledVaults` first" from one door while the other two
 * already said it was allowed. A repair that reaches its first two call
 * sites and not the third reads as closed — the defect class this repo has
 * now paid for five times. One function, three callers, and a scan that
 * refuses a fourth reader of `skipped` outside it. (Codex, round 17.)
 *
 * `UNVERIFIED` is the answer round 16 could not give: both readers folded an
 * unreadable file into a verdict (`resolveVault` kept "is DISABLED", and
 * `list_vaults` fell back to the start-up copy without saying so), and a
 * state nobody could check is not a state observed.
 */
export const DISABLED_SINCE_START = Object.freeze({
  STILL: 'still-disabled',
  REENABLED: 're-enabled',
  UNVERIFIED: 'unverified',
});

/**
 * `disabledVaults` as the FILE holds it right now — `null` when neither the
 * file nor this session's parsed copy could answer.
 *
 * @param {{configPath?: string, config?: unknown}} registry
 * @param {(p: string, enc: string) => string} readFileSync
 * @returns {Set<string>|null}
 */
export function liveDisabledVaultNames(registry, readFileSync) {
  try {
    return disabledVaultNames(JSON.parse(readFileSync(registry.configPath, 'utf8')));
  } catch {
    // The start-up copy is a fact about a file that HAS been read, so it
    // beats nothing — but it is not the file now, and the caller is told
    // which of the two it got by the verdict it receives.
    if (registry && registry.config && typeof registry.config === 'object') {
      return disabledVaultNames(registry.config);
    }
    return null;
  }
}

/**
 * @param {{skipped?: Array<{name?: string, reason?: string}>, configPath?: string, config?: unknown}} registry
 * @param {string} name
 * @param {(p: string, enc: string) => string} readFileSync
 * @returns {'still-disabled'|'re-enabled'|'unverified'|null}
 */
export function disabledSinceStart(registry, name, readFileSync) {
  const skippedOff = (registry?.skipped || []).some(
    (s) => s && s.name === name && s.reason === 'disabled',
  );
  if (!skippedOff) return null;
  const now = liveDisabledVaultNames(registry, readFileSync);
  if (now === null) return DISABLED_SINCE_START.UNVERIFIED;
  return now.has(name) ? DISABLED_SINCE_START.STILL : DISABLED_SINCE_START.REENABLED;
}

/**
 * Shared body for every "array of vault names, hand-editable" config key in
 * this module (`disabledVaults`, `openVaults`, `alsoWritable`, `alsoLocked`):
 * absent/malformed container → `[]`, a bare string is NOT iterated
 * character-by-character (that would silently "match" a one-letter vault
 * slug instead of the name actually written), non-string/empty entries are
 * dropped. Factored out rather than copied per key — this module's own
 * opening argument is that the class of guard belongs in ONE place, and four
 * byte-identical bodies differing only in the property name read is exactly
 * the shape that argument is against.
 *
 * @param {unknown} cfg
 * @param {string} key
 * @returns {string[]}
 */
function stringArrayEntries(cfg, key) {
  if (!cfg || typeof cfg !== 'object') return [];
  const raw = cfg[key];
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry) => typeof entry === 'string' && entry !== '');
}

/**
 * The config's `referenceVault` — the `.template` vault new vaults are cloned
 * from — validated, or null.
 *
 * The sinks here are path functions, and they are not uniformly forgiving:
 * `fs.existsSync(123)` returns `false` (so the two readers that guard with it
 * fail closed, with their own clear message, and were never at risk), while
 * `path.join(123, …)`, `path.resolve(123)` and `samePath(123, …)` all throw a
 * `TypeError`. Three readers reached the throwing kind — including
 * `buildOnDiskPortMap`, which pushes this value into the list of vaults whose
 * `data.json` it reads, i.e. straight into `path.join`. Measured with a probe
 * rather than assumed, because "it's a path, it'll be fine" is exactly the
 * assumption this class is made of.
 *
 * @param {unknown} cfg
 * @returns {string|null}
 */
export function referenceVaultPath(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const value = cfg.referenceVault;
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The config's `vaultsRoot` — a directory under which provisioning a new vault
 * is allowed — validated, or null.
 *
 * Its one reader already sat inside a `try`/`catch`, so this key was never a
 * live defect. It is here anyway: the guard that saved it is a `catch` around
 * `path.resolve`, which silently swallows the difference between "not
 * configured" and "configured wrong", and the scan in
 * `tests/vault-slug.test.mjs` can only be a scan if every reader of the class
 * goes through the same door.
 *
 * @param {unknown} cfg
 * @returns {string|null}
 */
export function vaultsRootPath(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const value = cfg.vaultsRoot;
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The config's `vaultReach` switch — validated, or null.
 *
 * `"declared"` is the only value that means anything today (decision
 * portee-et-mode-ecriture-des-vaults §1): when set, a vault is reachable from
 * a session only if that workspace's binding names it (`vault` or `also`), or
 * it is listed in `openVaults`. ANYTHING ELSE — absent, a typo, an old value —
 * falls back to null, which is today's unchanged behaviour (every registered
 * vault reachable from everywhere). This is deliberately a closed vocabulary
 * rather than a boolean: a future third mode can be added without a second
 * reader having to learn a new truthy check.
 *
 * @param {unknown} cfg
 * @returns {'declared'|null}
 */
export function vaultReachMode(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  return cfg.vaultReach === 'declared' ? 'declared' : null;
}

/**
 * The config's `openVaults` — vault names reachable from ANY workspace even
 * when `vaultReach: "declared"` is active — as an array of usable entries.
 * Same container guard as `disabledVaultEntries` (a bare string is iterable
 * character-by-character, which would silently "open" a one-letter vault
 * slug instead of the one actually named).
 *
 * @param {unknown} cfg
 * @returns {string[]}
 */
export function openVaultEntries(cfg) {
  return stringArrayEntries(cfg, 'openVaults');
}

/**
 * The config's `alsoWritable` — secondary (`also`) vaults a binding may write
 * to directly, no friction (decision portee-et-mode-ecriture-des-vaults §2,
 * tier 1 of 3). Same shape and same container guard as `openVaultEntries`.
 *
 * @param {unknown} cfg
 * @returns {string[]}
 */
export function alsoWritableEntries(cfg) {
  return stringArrayEntries(cfg, 'alsoWritable');
}

/**
 * The config's `alsoLocked` — secondary (`also`) vaults that refuse EVERY
 * write unconditionally, no conversational override possible (decision
 * portee-et-mode-ecriture-des-vaults §2, tier 3 of 3 — the hard tier). Same
 * shape and same container guard as `openVaultEntries`.
 *
 * @param {unknown} cfg
 * @returns {string[]}
 */
export function alsoLockedEntries(cfg) {
  return stringArrayEntries(cfg, 'alsoLocked');
}

/**
 * What a vault's name stands for: a mark of its folder, with the identity registered for it, or of its address, that tells none of them.
 * The address is the one the router calls (`remoteEndpoint`): `…/a/` and `…/a//` lead to two places.
 *
 * @param {{ type?: string, path?: string, expectedVaultId?: string|null, baseUrl?: unknown }} vault as the config or the running router has it
 * @returns {string}
 */
export function vaultMark({ type, path: folder, expectedVaultId, baseUrl }) {
  return crypto.createHash('sha256').update(JSON.stringify(type === 'remote' ? ['remote', String(baseUrl)] : ['local', folder, isValidUuid(expectedVaultId) ? expectedVaultId.toLowerCase() : null])).digest('hex').slice(0, 16);
}

/**
 * Every registered vault with its mark, as the file has them now. Several may bear one name: the one the router answers by
 * comes first, those it does not load (turned off, or without an address or a key) last.
 *
 * @param {unknown} cfg the parsed router config
 * @returns {{ name: string, mark: string, remoteIndex: number, path?: string }[]} `remoteIndex`: its place in `remoteVaults`, -1 for a local one, which has its folder (`path`)
 */
export function markedVaults(cfg) {
  const ids = new Map((vaultRecordsOf(cfg) ?? []).map((r) => [r.path, r.vaultId]));
  // As the loader judges them, one by one: a folder turned off says nothing of a distant vault of the same name.
  const off = new Set(disabledVaultEntries(cfg));
  const all = [
    ...registeredVaultPaths(cfg).map((vp) => ({ name: vaultSlug(cfg, vp), path: vp, mark: vaultMark({ path: vp, expectedVaultId: ids.get(vp) }), remoteIndex: -1, isLoaded: !off.has(vp) })),
    ...(Array.isArray(cfg?.remoteVaults) ? cfg.remoteVaults : []).map((r, remoteIndex) => typeof r?.name === 'string' && {
      name: r.name, mark: vaultMark({ type: 'remote', baseUrl: String(r.baseUrl).replace(/\/$/, '') }), remoteIndex, isLoaded: Boolean(r.baseUrl && r.apiKey) && r.enabled !== false,
    }).filter(Boolean),
  ].map(({ isLoaded, ...v }) => [isLoaded && !off.has(v.name), v]);
  return [true, false].flatMap((isOn) => all.filter(([isLoaded]) => isLoaded === isOn).map(([, v]) => v));
}

/**
 * The mark of each registered name. A name given to another vault since the router showed it has another mark. A vault only
 * an environment variable gives is in no file: it has none.
 *
 * @param {unknown} cfg the parsed router config
 * @returns {Record<string, string>}
 */
export function vaultMarks(cfg) {
  return Object.fromEntries(markedVaults(cfg).reverse().map((v) => [v.name, v.mark]));
}

/**
 * The vault names THE FILE knows — the set a workspace binding may name.
 *
 * ONE PREDICATE, TWO READERS, and the second reader is why this exists at all.
 * `confirm_workspace_binding` refuses to bind a LOCAL vault the config file
 * does not list, because the file is what the next start-up reads. That check
 * was written inside the tool, which left the REFUSAL free to offer a proposal
 * for exactly such a vault — a perfectly valid identifier whose acceptance the
 * same tool then turns away. A proposal whose acceptance cannot be given is not
 * a proposal; that is the same rule the gated deployment already obeys.
 * (Codex, round four — the round that read the phases assembled instead of one
 * diff at a time.)
 *
 * TWO WAYS A LIVE VAULT IS ABSENT FROM THIS SET, and the caller must not claim
 * one of them: a vault only the environment provides (`VAULT_*`), and — far
 * more common — a vault the file DID list and a sibling session has removed
 * since this process loaded it. The set answers "is it in the file NOW"; it
 * says nothing about where the live entry came from. (Codex, round five.)
 *
 * Remote entries join this set on the strength of `remoteVaults[].name` alone.
 * The exemption `assertBindable` once gave every remote (a remote the file no
 * longer listed could still be proposed AND bound — carried as a known limit
 * from round 5) is closed since round 12: the writer's set is
 * `writerBindableNames` in workspace-bindings.mjs, this set plus the remotes
 * the ENVIRONMENT provides (`VAULT_*`, marked `source: 'env'`), and every
 * diagnostic asks that same set.
 *
 * @param {unknown} cfg the parsed router config
 * @returns {Set<string>}
 */
export function bindableVaultNames(cfg) {
  return new Set([
    ...registeredVaultPaths(cfg).map((vp) => vaultSlug(cfg, vp)),
    ...(Array.isArray(cfg?.remoteVaults) ? cfg.remoteVaults : [])
      .map((r) => (typeof r?.name === 'string' ? r.name : null))
      .filter(Boolean),
  ]);
}

// ---------------------------------------------------------------------------
// `remoteVaults[].localPath` — a remote vault whose files ALSO sit here
// ---------------------------------------------------------------------------
//
// The case it serves, measured before it was written: Obsidian runs in a
// container and is reached over its Local REST API (so the vault is REMOTE to
// the router — every note goes through HTTP), but the container's volume is a
// directory on the very machine the router and its hooks run on. Without a way
// to say so, the hooks found no hot cache to load and `search_smart` declined
// its freshness check as `no-local-disk`, both about a disk that was right
// there.
//
// The field is the CONFIG'S WORD, typed once here like every other key this
// module reads. What it may be used for is decided at each reader, and
// deliberately narrowly — see `remoteVaultDescriptor` in src/registry.mjs,
// which surfaces it as `diskPath` (never `path`: every `type === 'local' &&
// path` test in the server keeps its meaning, and a server tool never reads a
// note's CONTENT from this directory).

/**
 * An absolute directory spelling this router can use on either platform family:
 * a drive-letter or UNC path (Windows), or a `/`-rooted one (POSIX). No NUL,
 * no relative spelling — a relative `localPath` would be resolved against
 * whichever cwd a hook happened to start in, which is a different directory
 * per workspace.
 *
 * @param {unknown} p
 * @returns {boolean}
 */
export function isAbsoluteLocalPath(p) {
  if (typeof p !== 'string' || p === '' || p.includes('\0')) return false;
  return isWindowsPath(p) || p.startsWith('/');
}

/**
 * The declared local directory of the remote vault named EXACTLY `name`, or
 * null. Exact, as the registry compares names; and only for an entry the
 * registry would load at all (`name`, `baseUrl`, `apiKey` present, not
 * `enabled: false`) — a directory attached to a vault the server skips would
 * hand the hooks a vault the session cannot see.
 *
 * @param {unknown} cfg
 * @param {unknown} name
 * @returns {string|null}
 */
export function remoteVaultLocalPath(cfg, name) {
  if (!cfg || typeof name !== 'string' || !name) return null;
  for (const r of Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []) {
    if (!r || typeof r !== 'object' || r.name !== name) continue;
    if (!r.baseUrl || !r.apiKey || r.enabled === false) return null;
    return isAbsoluteLocalPath(r.localPath) ? r.localPath : null;
  }
  return null;
}

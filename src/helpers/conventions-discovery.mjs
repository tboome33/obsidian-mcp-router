/**
 * conventions-discovery — ONE description of where a vault's conventions live,
 * and ONE deterministic plan for bringing them into a single file.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 * A vault's conventions file is found today BY NAME, at the three places of
 * `CLAUDE_MD_CANDIDATES`, by several code paths that do not behave alike: the
 * audit refuses two files, the installer picks, the docs sync counts. The
 * owner decided (2026-12-19) that the file becomes `wiki-meta/conventions.md`,
 * that a file is recognised by its STRUCTURE and not by its name, that a
 * `CLAUDE.md` which is not ours is never touched, and that two files of ours
 * are MERGED — the union of what each enables.
 *
 * This module is the single reader those later phases will share. It writes
 * nothing, moves nothing and rewires nothing: it describes, and it plans.
 *
 * ---------------------------------------------------------------------------
 * THE WAYS A READER LIKE THIS LOSES OR INVENTS SOMEBODY'S RULES, AND THE REFUSALS
 * ---------------------------------------------------------------------------
 *   1. "COULD NOT READ" TAKEN FOR "NOT THERE". A 500, a permission error or a
 *      path nobody probed is not an absent file. So an observation has FIVE
 *      states, only one of which is a confirmed absence, and a vault with
 *      anything else on a source path is `complete: false` — its plan is
 *      returned, and is not feasible. Two observations of one path that
 *      disagree are no observation at all (`UNKNOWN`), in whatever order
 *      they arrive.
 *   2. A LINE THAT MAY NOT BE WHAT IT LOOKS LIKE. A convention heading inside
 *      a code block, an HTML block or an Obsidian comment is an example or a
 *      switched-off rule — and so is a Members section, a member, a declared
 *      language. This code does NOT model how those constructs interact
 *      (three versions that did each lost to one more interaction). It reads
 *      a STRICT PROFILE — plain Markdown whose only hiding construct is a
 *      code fence at column 0 — and refuses, whole, any document that shows a
 *      sign of anything else (`PROFILE_FEATURES`): nothing in it is enabled
 *      or supplied, and a merge is blocked until a human has looked.
 *   3. A FILE CLAIMED BECAUSE OF ITS NAME — OR OF A HEADER NOBODY CHECKED.
 *      `CLAUDE.md` at a vault root is the file Claude Code auto-loads for
 *      anybody; most of them are not ours. A document is ours when it carries
 *      our header, read by a grammar that accepts what this code writes and
 *      little else; or, WITH NO FRONTMATTER AT ALL, one of our headings. A
 *      frontmatter that is not our header is never set aside to let the
 *      headings under it decide — with ONE named exception, the block the
 *      router's own vault template writes (`type: wiki-claude`, flat grammar,
 *      no key twice): a file under it is read as if it had no frontmatter,
 *      and is never `managed`.
 *   4. SOMEBODY'S WORDS IN A LOG. A description and a plan are read by tools,
 *      written to reports and kept. They carry paths, catalogue ids, line
 *      numbers, digests and codes of closed lists — and no heading, key,
 *      value or sentence that a vault's author wrote.
 *   5. A DIGEST THAT IDENTIFIES LESS THAN THE PLAN. A later phase will act on
 *      a plan the owner agreed to, named by its digest. The digest is over
 *      everything the plan decides and everything it decided FROM, under a
 *      versioned format (`computePlanDigest`).
 *
 * PURE: strings in, plans out. No filesystem, no network — the observations
 * come from `conventions-observe.mjs`, the catalogue from the caller. The
 * built-ins used are `node:crypto`, for digests, and `node:util`, to tell a
 * proxy from an object without running any of its code (`plainSnapshot`).
 */
import crypto from 'node:crypto';
import { types as utilTypes } from 'node:util';

import { CLAUDE_MD_CANDIDATES } from './claude-md-conventions.mjs';
import { contentSha256 } from './content-hash.mjs';
import { scanHeadings, normaliseHeadingText } from './markdown-headings.mjs';
import {
  BILINGUAL_EQUIVALENT, LANGUAGES_CONVENTION_ID, LANGUAGES_HEADING, RETIRED_BILINGUAL_ID,
  hasUnfilledPlaceholder, maskLanguagesValue, readVaultLanguages,
} from './convention-languages.mjs';
import { isBackupName } from './root-docs-filter.mjs';
import { parseMembersSection } from './conventions-members.mjs';

/**
 * THE ONE CALL into the Members grammar of `conventions-members.mjs` (owned
 * elsewhere, and still being tightened): a change of its signature is a fix
 * of this function alone. The entries the grammar reads in a section, or null
 * when it refuses the section.
 */
function membersGrammarEntries(sectionText) {
  try {
    const parsed = parseMembersSection(sectionText);
    return parsed?.readable === true && Array.isArray(parsed.entries) ? parsed.entries : null;
  } catch {
    return null;
  }
}

const sha256 = (text) => crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');

/**
 * The digest of a TYPED Members list: of its entries, in order, as canonical
 * JSON (`[[folder, [alias, ...]], ...]`) under a versioned prefix. Two lists
 * have the same digest exactly when they hold the same names in the same
 * order. Null for anything that is not a list of `{folder, aliases}` strings.
 */
export function typedMembersDigest(entries) {
  if (!Array.isArray(entries)) return null;
  const rows = [];
  for (let i = 0; i < entries.length; i += 1) {
    const e = Object.hasOwn(entries, i) ? entries[i] : undefined;
    if (!e || typeof e.folder !== 'string' || !Array.isArray(e.aliases) || !e.aliases.every((a) => typeof a === 'string')) return null;
    rows.push([e.folder, [...e.aliases]]);
  }
  return sha256(`typed-members-v1\n${JSON.stringify(rows)}`);
}

/**
 * The names a classification's Members section holds, kept BESIDE its record,
 * never in it: a member's name is personal data and a classification ends up
 * in plans and logs; the record keeps a count, and a digest of a short list of
 * first names is as good as the names to anyone with a dictionary. PRIVATE to
 * this module: the only reader is `describeVaultConventions`, which moves them
 * into the description's own binding (`DESCRIPTION_BINDINGS`) at the moment it
 * classifies — so a Members record cannot be carried into another
 * description with its names.
 */
const MEMBERS_BINDINGS = new WeakMap();
const membersEntriesOf = (membersRecord) => MEMBERS_BINDINGS.get(membersRecord) ?? null;

/**
 * THE PROVENANCE of a description: every description `describeVaultConventions`
 * (or `deriveDescription`) returns is deep-frozen at creation and registered
 * here, keyed by the description object, with the evidence a consumer that
 * must not trust a caller's object needs — per source path the verified
 * digests and the typed Members. An object that is not a key here (a copy, a
 * clone, a JSON round trip, one assembled by hand) was not produced by this
 * module in this process; a frozen one cannot have been changed since.
 */
const DESCRIPTION_BINDINGS = new WeakMap();

function freezeDeep(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) freezeDeep(value[key]);
    Object.freeze(value);
  }
  return value;
}

/**
 * The evidence bound to a GENUINE description, or null for any other object:
 * `{derived, from, catalogueIdentity, sources: [{path, textSha256, observedDigest, typedMembers, sectionDigests}]}`,
 * frozen. `catalogueIdentity` is the `catalogueIdentity` of the catalogue the
 * description was classified with (null when none was readable);
 * `sectionDigests`, per occurrence of the source's classification, the
 * `comparableSectionDigest` of the section under its original id. `textSha256` is the sha256 of the UTF-8 text this module classified
 * — computed here, never taken from the observer; `observedDigest` is the
 * observer's digest, VERIFIED here against that text (see
 * `verifyObservedDigest`), and `typedMembers` the names the source's Members
 * section holds, with their `typedMembersDigest`. `derived` is true for a
 * description `deriveDescription` built: it is not an observation of a vault,
 * and `from` is the description it was derived from.
 */
export function descriptionEvidence(description) {
  return description !== null && typeof description === 'object' ? DESCRIPTION_BINDINGS.get(description) ?? null : null;
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * Does an observer's digest hold for the text it came with? Each domain is
 * checked against the contract of the observer that emits it — exactly that
 * contract, or an honest observation is refused:
 *
 *   text    the REST observer hands on the text as the client decoded it (a
 *           default `TextDecoder`, which removed ONE leading BOM) and digests
 *           it with the router's `contentSha256`, which ignores one more
 *           leading BOM. So the value must be `contentSha256` of the text — not
 *           the sha256 of its UTF-8: a file that starts with two BOMs arrives
 *           with one, and is digested without it (fourth review: the literal
 *           hash made that honest file MALFORMED, where v0.133.0 read it).
 *   bytes   the disk observer (`observeFromDisk`) reads the raw bytes B,
 *           decodes them with a FATAL UTF-8 decoder that KEEPS a BOM
 *           (`ignoreBOM: true`) into D, and hands over T = D without ONE
 *           leading U+FEFF, if D starts with one. A fatal decode round-trips
 *           exactly (B is the UTF-8 of D), so the pairs (B, T) it can produce
 *           are exactly:
 *             - B = BOM + utf8(T), for every T (D started with a BOM);
 *             - B = utf8(T), ONLY when T does not start with U+FEFF — had D
 *               started with one, the observer would have removed it, and T
 *               would not start with it (sixth review: the digest of ONE BOM
 *               beside a text still starting with a BOM was accepted, a pair
 *               no observer produces).
 *           The value must be the sha256 of a candidate of that list. A bytes
 *           digest from an observer under another contract fails, and is
 *           refused like any digest that disagrees.
 */
function verifyObservedDigest(digest, text) {
  if (digest.domain === 'text') return digest.value === contentSha256(text);
  return producibleBytes(text).some((bytes) => digest.value === crypto.createHash('sha256').update(bytes).digest('hex'));
}

/** The byte sequences the disk observer can have read for the text it handed over (see `verifyObservedDigest`). */
function producibleBytes(text) {
  const utf8 = Buffer.from(text, 'utf8');
  const withBom = Buffer.concat([UTF8_BOM, utf8]);
  return text.charCodeAt(0) === 0xfeff ? [withBom] : [utf8, withBom];
}

/**
 * THE LIMITS of `plainSnapshot`: how deep a value may nest and how many values
 * it may hold in all. A caller's list of observations is a handful of objects;
 * a value past either bound is not one a description is made from. Module
 * constants: no caller can raise them (fifth review: raised limits turned a
 * cyclic input into a stack overflow). The depth bound is what ends a cycle —
 * after `depth` levels, whatever the shape.
 */
export const SNAPSHOT_LIMITS = Object.freeze({ depth: 32, values: 200000 });
const SNAPSHOT_DEPTH = SNAPSHOT_LIMITS.depth;
const SNAPSHOT_VALUES = SNAPSHOT_LIMITS.values;

const NOT_PLAIN = Symbol('not-plain');

// THE INTRINSICS the snapshot reads with, CAPTURED AT MODULE LOAD: a caller
// that replaces `Reflect.ownKeys`, or puts a getter on `Object.prototype` or a
// setter on `Array.prototype`, changes nothing below.
//
// AN ALLOWLIST (sixth review). The fifth version refused exotic objects by
// asking `util.types` for their class; `util.types.isKeyObject` READS A
// PROPERTY of its argument — a symbol, through the prototype chain — so a
// getter planted under that symbol ran six times during a snapshot and
// emptied an occupied canonical observation, and a Proxy used as a PROTOTYPE
// had its traps run. A blocklist of classes cannot converge. So a caller's
// value is touched through these six and nothing else — `typeof`, and:
//
//   isProxy                    reads an internal slot of V8's; runs no code.
//                              Asked FIRST of every object: the four below
//                              would run a proxy's traps.
//   isArray                    on a non-proxy, the [[Class]] of the object;
//                              runs no code.
//   getPrototypeOf             on a non-proxy, the ordinary [[GetPrototypeOf]]
//                              (module namespace objects answer null): reads a
//                              slot, runs no code. Its answer is only ever
//                              COMPARED, by identity, with the two prototypes
//                              captured here — a Proxy prototype is refused by
//                              that comparison, and nothing is asked of it.
//   ownKeys,                   on a non-proxy whose prototype is one of the
//   getOwnPropertyDescriptor   three accepted, the ordinary or array internal
//                              methods: they list keys and copy a descriptor
//                              without calling a getter, a setter or a trap —
//                              for ORDINARY objects. A host-exotic object (the
//                              global of a `node:vm` context over a proxy
//                              sandbox) runs traps here and is outside the
//                              contract: see `plainSnapshot`.
//                              (A module namespace object can THROW here, for a
//                              binding not yet initialised: the walk is wrapped,
//                              and a throw is a refusal, never caller code.)
//
// No other `util.types` call, no `instanceof`, no `in`, no
// `Object.prototype.toString`, no property read of a caller's value: a
// descriptor's own `value` and `enumerable` are read from the DESCRIPTOR,
// which this engine made. A test scans this function's source for any call
// outside the list (`tests/conventions-adoption.test.mjs`, probe 21).
//
// The other four entries touch only what this module made: a descriptor
// (`hasOwn`), a copy (`defineProperty`, `create`), a number (`isFinite`).
// Descriptors written here have no prototype, so a polluted `get` or `value`
// is not read from them; copies are built with `defineProperty`, never by
// assignment, so no inherited setter runs.
const captured = Object.freeze({
  isProxy: utilTypes.isProxy,
  isArray: Array.isArray,
  getPrototypeOf: Reflect.getPrototypeOf,
  ownKeys: Reflect.ownKeys,
  getOwnPropertyDescriptor: Reflect.getOwnPropertyDescriptor,
  hasOwn: Object.hasOwn,
  defineProperty: Object.defineProperty,
  create: Object.create,
  isFinite: Number.isFinite,
  objectPrototype: Object.prototype,
  arrayPrototype: Array.prototype,
});
const ownValue = (descriptor) => descriptor !== undefined && captured.hasOwn(descriptor, 'value') && descriptor.enumerable === true;
const dataDescriptor = (value) => ({ __proto__: null, value, enumerable: true, writable: true, configurable: true });

/**
 * Is `s` WELL-FORMED UTF-16 — no lone surrogate? A lone surrogate encodes to
 * UTF-8 as U+FFFD, so two different strings would share one digest (fifth
 * review). `String.prototype.isWellFormed`, captured, where the runtime has it.
 */
const isWellFormed = typeof String.prototype.isWellFormed === 'function'
  ? Function.prototype.call.bind(String.prototype.isWellFormed)
  : (s) => {
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const next = s.charCodeAt(i + 1);
        if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
        i += 1;
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        return false;
      }
    }
    return true;
  };

/**
 * A PLAIN DEEP COPY of a caller's value, made by reading it ONCE and only as
 * data — or `{ ok: false }`, never an exception.
 *
 * Every entry point that takes caller data snapshots it first and reads the
 * copy only (fourth review: a `content` getter answered one text to the
 * classifier and another to the digest check; a custom `Symbol.iterator` on a
 * validated list yielded a power id to the code that copied it). So the walk
 * reads OWN DATA PROPERTY DESCRIPTORS and nothing else, through intrinsics
 * captured at load: no getter is called, no iterator is run, no inherited
 * property is seen, and a proxy is refused before any of its traps could run
 * (`util.types.isProxy`). A copy cannot change after it was checked: it is new
 * objects — with NO prototype, so a key the input lacked reads as absent and
 * never through a polluted `Object.prototype` — holding well-formed strings,
 * booleans, finite numbers and null, and nobody else holds a reference to it.
 *
 * Accepted: null, a WELL-FORMED string (no lone surrogate), a boolean, a
 * finite number; an array (`Array.isArray`) whose prototype IS the captured
 * `Array.prototype` and whose own keys are exactly `length` and its
 * contiguous indices, each an enumerable data property (copied by index, from
 * its descriptor); an object whose prototype IS the captured
 * `Object.prototype`, or null, whose own keys are well-formed strings, each
 * an enumerable data property. An object property whose value is `undefined`
 * is left out, as JSON leaves it out. EVERYTHING else refuses the whole
 * value, and is never asked anything more: a proxy, any other prototype (a
 * class instance, an array subclass, a prototype that is a Proxy), a symbol
 * key, an accessor, a non-enumerable key, a hole, an extra property on an
 * array, a number that is not finite, `undefined` in an array, a function, a
 * bigint, a symbol, a lone surrogate — and a value nested deeper, or larger,
 * than `SNAPSHOT_LIMITS`, which no caller can change.
 *
 * NO CLASS IS ASKED. An exotic object whose prototype was stripped (a Date, a
 * Map, a WeakRef, a URL…) holds no own enumerable data, and copies as `{}`:
 * that is why `{}` means nothing anywhere a copy is read — every reader holds
 * its value to REQUIRED keys (sixth review: "a closed verdict by shape, not by
 * class").
 *
 * WHAT THIS IS A DEFENCE AGAINST, AND WHAT IT IS NOT. It defends against
 * malformed, corrupted or carelessly built caller DATA: a value read twice, an
 * accessor, an iterator, a proxy, a class instance. It is NOT a sandbox
 * against hostile code running in this process. Such code shares the heap and
 * needs no help from this function; and a host-exotic object can run code
 * without being a proxy the engine reports — seventh review: the global of a
 * `node:vm` context backed by a proxy sandbox answers `false` to
 * `util.types.isProxy` and still runs the sandbox's traps on
 * `Reflect.ownKeys`. Host-exotic objects able to invoke caller code are
 * outside this contract; no source scan could prove otherwise. Nothing a vault
 * holds can produce one: vault content reaches this code as strings.
 *
 * @returns {{ok: true, value: unknown} | {ok: false}}
 */
export function plainSnapshot(value) {
  let budget = SNAPSHOT_VALUES;
  const walk = (v, level) => {
    budget -= 1;
    if (budget < 0) return NOT_PLAIN;
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'string') return isWellFormed(v) ? v : NOT_PLAIN;
    if (typeof v === 'number') return captured.isFinite(v) ? v : NOT_PLAIN;
    if (typeof v !== 'object' || level >= SNAPSHOT_DEPTH) return NOT_PLAIN;
    // A proxy, before anything else: every call below would run its traps.
    if (captured.isProxy(v)) return NOT_PLAIN;
    const isList = captured.isArray(v);
    // The prototype, compared by identity — before any key is read.
    const proto = captured.getPrototypeOf(v);
    if (isList ? proto !== captured.arrayPrototype : proto !== captured.objectPrototype && proto !== null) return NOT_PLAIN;
    const keys = captured.ownKeys(v);
    for (let k = 0; k < keys.length; k += 1) {
      if (typeof keys[k] !== 'string' || !isWellFormed(keys[k])) return NOT_PLAIN;
    }
    if (isList) {
      const length = captured.getOwnPropertyDescriptor(v, 'length').value;
      if (keys.length !== length + 1) return NOT_PLAIN;
      const out = [];
      for (let i = 0; i < length; i += 1) {
        const d = captured.getOwnPropertyDescriptor(v, String(i));
        if (!ownValue(d)) return NOT_PLAIN;
        const copy = walk(d.value, level + 1);
        if (copy === NOT_PLAIN || copy === undefined) return NOT_PLAIN;
        captured.defineProperty(out, String(i), dataDescriptor(copy));
      }
      return out;
    }
    const out = captured.create(null);
    for (let k = 0; k < keys.length; k += 1) {
      const d = captured.getOwnPropertyDescriptor(v, keys[k]);
      if (!ownValue(d)) return NOT_PLAIN;
      if (d.value === undefined) continue;
      const copy = walk(d.value, level + 1);
      if (copy === NOT_PLAIN) return NOT_PLAIN;
      captured.defineProperty(out, keys[k], dataDescriptor(copy));
    }
    return out;
  };
  let copy;
  try {
    copy = walk(value, 0);
  } catch {
    // Only an engine refusal reaches here (a module namespace binding not yet
    // initialised): no caller code ran — the allowlist above calls none.
    copy = NOT_PLAIN;
  }
  return copy === NOT_PLAIN || copy === undefined ? { ok: false } : { ok: true, value: copy };
}

/**
 * The own DATA property `name` of a caller's options object, read once from
 * its descriptor: `{ ok: true, value }` (undefined when there is none), or
 * `{ ok: false }` when it is an accessor or not enumerable, or the object is a
 * proxy or not a plain object at all — asked through the same allowlist as
 * `plainSnapshot`, in the same order, and within the same contract (ordinary
 * objects; a host-exotic object that throws is refused). The value itself is
 * not copied — `plainSnapshot` it.
 */
export function ownDataField(object, name) {
  if (object === undefined || object === null) return { ok: true, value: undefined };
  if (typeof object !== 'object' || captured.isProxy(object) || captured.isArray(object)) return { ok: false };
  // A host-exotic object can throw from these calls (seventh review): that is
  // a refusal, never an exception.
  try {
    const proto = captured.getPrototypeOf(object);
    if (proto !== captured.objectPrototype && proto !== null) return { ok: false };
    const d = captured.getOwnPropertyDescriptor(object, name);
    if (d === undefined) return { ok: true, value: undefined };
    return ownValue(d) ? { ok: true, value: d.value } : { ok: false };
  } catch {
    return { ok: false };
  }
}

// ---------------------------------------------------------------------------
// 1a. Path lists — four exports, never mixed
// ---------------------------------------------------------------------------

/** Where the conventions file lives from now on. */
export const CANONICAL_CONVENTIONS_PATH = 'wiki-meta/conventions.md';

/**
 * Where it lived before. IMPORTED, not re-typed: a second spelling of the
 * same three paths is how `scripts/setup-vault.mjs` came to need a test that
 * fails when the two definitions disagree.
 */
export const LEGACY_CONVENTIONS_PATHS = Object.freeze([...CLAUDE_MD_CANDIDATES]);

/**
 * Every path a conventions source may sit at, in the order a merge reads
 * them: the canonical file first, so that its values come first when two
 * files declare the same thing differently.
 */
export const SOURCE_PRECEDENCE = Object.freeze([CANONICAL_CONVENTIONS_PATH, ...LEGACY_CONVENTIONS_PATHS]);

/**
 * The directories a conventions source sits in — `.` is the vault's root.
 * Derived from the list above. They are the ONLY keys a description counts
 * backups under: constants of this file, never a directory name read from a
 * vault.
 */
export const BACKUP_DIRECTORIES = Object.freeze([...new Set(
  SOURCE_PRECEDENCE.map((p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.')),
)]);

const hostEntry = (path, kind, hosts) => Object.freeze({ path, kind, hosts: Object.freeze(hosts) });

/**
 * Files and directories that at least one agent host loads BY ITSELF when it
 * is started in a vault. This list answers a different question from the
 * three above — "what will a host read here without being asked", not "where
 * are our conventions" — and it is kept apart so that no reader ever treats a
 * host file as a conventions source because its name is on a list.
 *
 * `.clinerules` is on it twice on purpose: Cline reads it as a file or as a
 * directory of rule files.
 *
 * The `hosts` names are those of the phase's specification, not a measurement
 * made here: they say which host a path is attributed to, for a report.
 * Per-host provenance that was checked lives in `contracts/agent-host-targets.json`.
 */
export const HOST_INSTRUCTION_PATHS = Object.freeze([
  hostEntry('CLAUDE.md', 'file', ['claude-code']),
  hostEntry('CLAUDE.local.md', 'file', ['claude-code']),
  hostEntry('.claude/CLAUDE.md', 'file', ['claude-code']),
  hostEntry('AGENTS.md', 'file', ['codex', 'gemini', 'cursor', 'windsurf']),
  hostEntry('AGENTS.override.md', 'file', ['codex']),
  hostEntry('AGENTS.local.md', 'file', ['codex']),
  hostEntry('AGENT.md', 'file', ['amp']),
  hostEntry('GEMINI.md', 'file', ['gemini']),
  hostEntry('.cursorrules', 'file', ['cursor']),
  hostEntry('.windsurfrules', 'file', ['windsurf']),
  hostEntry('.clinerules', 'file', ['cline']),
  hostEntry('.roorules', 'file', ['roo']),
  hostEntry('.rules', 'file', ['zed']),
  hostEntry('.github/copilot-instructions.md', 'file', ['copilot']),
  hostEntry('.devin/global_rules.md', 'file', ['devin']),
  hostEntry('.windsurf/global_rules.md', 'file', ['windsurf']),
  hostEntry('.claude/rules', 'directory', ['claude-code']),
  hostEntry('.cursor/rules', 'directory', ['cursor']),
  hostEntry('.windsurf/rules', 'directory', ['windsurf']),
  hostEntry('.devin/rules', 'directory', ['devin']),
  hostEntry('.clinerules', 'directory', ['cline']),
  hostEntry('.cline/rules', 'directory', ['cline']),
  hostEntry('.roo/rules', 'directory', ['roo']),
  hostEntry('.continue/rules', 'directory', ['continue']),
  hostEntry('.github/instructions', 'directory', ['copilot']),
]);

// ---------------------------------------------------------------------------
// 1b. Observation states
// ---------------------------------------------------------------------------

/**
 * What a caller learned about one path.
 *
 * ABSENT IS A CONFIRMATION — a structured 404, no directory entry — and never
 * "the read failed". The three states below it exist so that a failed read
 * has somewhere to go that is not ABSENT:
 *
 *   INACCESSIBLE  the path was asked for and the answer was an error, or a
 *                 refusal (a link on the way, something that is not a file)
 *   MALFORMED     an answer came back and it is not text
 *   UNKNOWN       the path was not asked for at all — or was observed twice,
 *                 with two answers
 */
export const OBSERVATION = Object.freeze({
  PRESENT: 'present',
  ABSENT: 'absent',
  INACCESSIBLE: 'inaccessible',
  MALFORMED: 'malformed',
  UNKNOWN: 'unknown',
});

const OBSERVATION_STATES = new Set(Object.values(OBSERVATION));

// ---------------------------------------------------------------------------
// 1c. One document
// ---------------------------------------------------------------------------

/** The `type` a managed conventions file declares in its header. */
export const CONVENTIONS_FILE_TYPE = 'vault-conventions';

/** The header schema this code reads. An integer: `"1"` is not it. */
export const CONVENTIONS_SCHEMA = 1;

/**
 * Retired conventions and the current one each of them now means.
 *
 * A retired convention found in a file still ENABLES something: a vault that
 * carries `bilingual` has languages, and dropping the mapping would merge it
 * into a file that declares none. A retired id that is NOT here enables
 * nothing and blocks the merge (`retired-unmapped`) — guessing a successor
 * for it would be inventing a rule.
 */
export const RETIRED_ID_MAP = Object.freeze({
  [RETIRED_BILINGUAL_ID]: LANGUAGES_CONVENTION_ID,
  'tribu-routing': 'family-routing',
});

/** The typed section the `family-routing` convention reads its members from. */
export const MEMBERS_HEADING = 'Members';

/** The id of the convention that needs a Members section. */
const FAMILY_ROUTING_ID = 'family-routing';

/** Every `code` a header problem can carry. A problem is `{ code, line }` and nothing of the header's text. */
export const HEADER_PROBLEMS = Object.freeze([
  'unclosed',        // the block opens and never closes
  'not-key-value',   // a line of the block is not `key: value` as the grammar has it
  'duplicate-key',   // a key is declared a second time (the line is the second one)
  'type-not-exact',  // no line of the block is `type: vault-conventions`
  'schema-missing',  // no `schema` key
  'schema-not-1',    // a `schema` that is not the integer 1
  'body-out-of-profile', // the header holds and the body is not a document this code reads (the line is the feature's)
  'legacy-scalar-quoted', // the vault template's block (`type: wiki-claude`) with a quoted value: not the template's block, so not read (the line is the first quoted value's)
]);

/**
 * Every `code` a doubt can carry. A doubt is `{ line, code }` and nothing of
 * the line's text. Outside the profile everything is in doubt
 * (`PROFILE_FEATURES` says why); inside it, only a Members section whose list
 * is not one block of plain items.
 */
export const DOUBT_CODES = Object.freeze([
  'out-of-profile',      // the line holds a convention or Members heading, in a document that is not read
  'members-layout',      // in Members: an item-looking line that is not part of ONE block of items standing alone, or a second block
  'members-not-an-item', // in Members: a thematic break, or an item with no letter and no digit, or a marker this reader does not count
  'members-unreadable',  // in Members: the Members grammar (`parseMembersSection`) refuses the list, or counts other items than this reader
]);

/**
 * The header a managed conventions file starts with — the one text later
 * phases write, and the one `classifyConventionsDocument` recognises. It ends
 * with a blank line so that a body can be appended as it is.
 */
export function renderConventionsHeader() {
  return `---\ntype: ${CONVENTIONS_FILE_TYPE}\nschema: ${CONVENTIONS_SCHEMA}\n---\n\n`;
}

// ---------------------------------------------------------------------------
// The SHAPES a copy is held to. `plainSnapshot` copies an exotic object whose
// prototype was stripped as `{}`; so `{}` must mean nothing — every reader of
// a copy requires its keys (sixth review). Each answers true or false, on a
// SNAPSHOT, and runs nothing.
// ---------------------------------------------------------------------------

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * A catalogue as the library gives it: the list, or the loader's
 * `{catalogue: list, …}`; NOT EMPTY (the library never is), and every entry
 * a record with a text `id` and a text `heading`. A shapeless entry refuses
 * the whole — it is not skipped.
 */
export function catalogueShapeHolds(catalogue) {
  const list = Array.isArray(catalogue) ? catalogue : (isRecord(catalogue) && Array.isArray(catalogue.catalogue) ? catalogue.catalogue : null);
  return list !== null && list.length > 0 && list.every((e) => isRecord(e) && isText(e.id) && isText(e.heading));
}

/** The library texts, by id: a record, NOT EMPTY, every value a text. */
export function snippetsShapeHolds(snippets) {
  return isRecord(snippets) && Object.keys(snippets).length > 0 && Object.values(snippets).every((t) => typeof t === 'string');
}

/** The router's shipped templates: a list (it may be empty), every entry `{name, text}`, both texts. */
function scaffoldsShapeHolds(scaffolds) {
  return Array.isArray(scaffolds) && scaffolds.every((s) => isRecord(s) && typeof s.name === 'string' && typeof s.text === 'string');
}

/** A list of observations: every entry a record with a text `path` and a text `state` (which one is `normaliseObservation`'s question). */
function observationsShapeHold(list) {
  return Array.isArray(list) && list.every((o) => isRecord(o) && typeof o.path === 'string' && typeof o.state === 'string');
}

/** The catalogue as a clean list, from the array or from the loader's result. */
function catalogueEntries(catalogue) {
  const list = Array.isArray(catalogue)
    ? catalogue
    : (Array.isArray(catalogue?.catalogue) ? catalogue.catalogue : []);
  return list.filter((e) => e && typeof e.id === 'string' && typeof e.heading === 'string' && e.heading.trim() !== '');
}

/** A heading as the catalogue compares it: no leading hashes, trimmed. */
function identityOf(heading) {
  return normaliseHeadingText(String(heading ?? '').replace(/^\s*#{1,6}[ \t]+/, ''));
}

/**
 * Text as two copies of the same section compare: one line-ending style, no
 * trailing whitespace on a line, none at the end. Nothing else is folded —
 * a changed word is a customised body, and must read as one.
 */
function comparable(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n')
    .replace(/\s+$/, '');
}

/**
 * The revision of THE COMPARABLE FORM below. A digest of that form is only
 * comparable with a digest of the same revision: the text history
 * (`contracts/conventions-text-history.json`) records the revision it was
 * built with, and a history of another revision proves nothing. Change the
 * form — what `comparable` folds, what the Languages mask hides — and this
 * changes with it.
 *
 * The form folds line endings and trailing whitespace. Two trailing spaces
 * are a Markdown hard break, so the form is "identical under the
 * comparator", not "identical once rendered": no library snippet, current or
 * released, ends a line in whitespace (measured, and kept so by a test), so
 * the fold erases nothing the library wrote.
 */
export const COMPARABLE_FORM_REVISION = 'comparable-v1';

/**
 * A convention section as two copies of it compare — ONE implementation, for
 * the classifier's `bodyMatchesLibrary` and for the text history alike: the
 * section of convention `id`, the Languages value masked when `id` is the
 * Languages convention (the rule is compared, not the value a vault
 * declares), then `comparable`. `id` is the ORIGINAL id, the one the heading
 * names — never a successor.
 */
export function comparableForm(id, text) {
  return comparable(id === LANGUAGES_CONVENTION_ID ? maskLanguagesValue(text) : text);
}

/** The sha256 of `comparableForm(id, text)`, UTF-8: what the text history lists. */
export function comparableSectionDigest(id, text) {
  return sha256(comparableForm(id, text));
}

/**
 * The identity of a catalogue as this module reads it: its well-formed
 * entries, in order, `{id, heading, retired}`. A description is bound to the
 * identity of the catalogue it was classified with (`descriptionEvidence`):
 * a consumer handed another catalogue must not plan from it (Dot, review of
 * 9bebea3: a renamed heading turned a rejection into a confirmation).
 */
export function catalogueIdentity(catalogue) {
  const entries = catalogueEntries(catalogue).map((e) => [e.id, e.heading, e.retired === true]);
  return sha256(`catalogue-identity-v1\n${JSON.stringify(entries)}`);
}

// --- the header -------------------------------------------------------------

/**
 * Is this line blank AS MARKDOWN HAS IT: nothing, or spaces and tabs. Never
 * `trim()`, which also eats U+00A0 and a dozen other characters.
 */
const isBlank = (line) => /^[ \t]*$/.test(line);

/**
 * A plain scalar: it STARTS with a letter or a digit, then letters, digits,
 * `.`, `-`, `_`, and spaces that are not at the end. The first character is
 * what keeps YAML's indicators out: `- item` is a sequence, not a word.
 */
const PLAIN = '[A-Za-z0-9](?:[A-Za-z0-9._ -]*[A-Za-z0-9._-])?';

/**
 * THE GRAMMAR OF ONE HEADER LINE — everything else is refused.
 *
 *   key     `[a-z][a-z0-9_-]*`, from column 0
 *   `: `    exactly one colon and exactly one space
 *   value   a plain scalar, or the same in matching single or double quotes
 *
 * So there is no flow collection, no block scalar, no inline `#` comment, no
 * anchor, no tag, no empty value, no continuation line, no trailing space.
 * What this code writes (`renderConventionsHeader`) passes; so does a flat key
 * somebody adds by hand; a YAML document does not, and is not meant to.
 */
const HEADER_LINE = new RegExp(`^([a-z][a-z0-9_-]*): (?:(${PLAIN})|"(${PLAIN})"|'(${PLAIN})')$`);

/** The two words of our type's name: what a block that MENTIONS it holds, however it spells it. */
const TYPE_WORDS = Object.freeze(CONVENTIONS_FILE_TYPE.split('-'));

/**
 * Does this block mention our type, in any loose form? NO YAML IS INTERPRETED:
 * the block's letters, lower-cased, everything else dropped, hold both words.
 * Three rounds of claim detection by regular expression each lost to one more
 * legal YAML spelling (a continuation line, a commented complex key, an
 * escape); a test that reads no syntax has no syntax to get wrong. It only
 * chooses a LABEL — `invalid-header` rather than `foreign` — for a file that,
 * having a frontmatter, is never a candidate either way.
 */
function mentionsOurType(blockLines) {
  const letters = blockLines.join('\n').toLowerCase().replace(/[^a-z]/g, '');
  return TYPE_WORDS.every((word) => letters.includes(word));
}

/**
 * Read the document's frontmatter, if its first line is exactly `---`.
 *
 * It consults two keys only: `type` and `schema`. A header is not a place
 * this code takes paths, permissions or instructions from.
 *
 * THE RULE (third review): a document that starts with a frontmatter is ours
 * when that block passes the strict grammar above AND declares our type and
 * schema — or it is NEVER a legacy candidate. There is no third reading in
 * which a block this code could not parse is set aside as "somebody's own
 * frontmatter" and the headings under it then make the file ours.
 *
 * `problems` are `{ code, line }` with a code of `HEADER_PROBLEMS`. They never
 * quote a key or a value: both are the file's author's words.
 *
 * @param {string[]} lines the document's lines
 * @returns {{frontmatter: boolean, bodyFrom: number, claims: boolean, schema: number|null,
 *   problems: Array<{code: string, line: number|null}>}} `bodyFrom` is the index of the
 *   first line after a CLOSED block (0 when there is none); `claims` is true for a block
 *   that holds, and for one that mentions our type
 */
function readHeader(lines) {
  if (lines[0] !== '---') return { frontmatter: false, bodyFrom: 0, claims: false, schema: null, problems: [] };
  const close = lines.indexOf('---', 1);
  if (close === -1) {
    const blank = lines.findIndex((l, i) => i >= 1 && isBlank(l));
    const run = lines.slice(1, blank === -1 ? lines.length : blank).slice(0, 64);
    return { frontmatter: true, bodyFrom: 0, claims: mentionsOurType(run), schema: null, problems: [{ code: 'unclosed', line: 1 }] };
  }

  const problems = [];
  const entries = [];
  for (let i = 1; i < close; i += 1) {
    const m = HEADER_LINE.exec(lines[i]);
    if (!m) {
      problems.push({ code: 'not-key-value', line: i + 1 });
      continue;
    }
    const quoted = m[2] === undefined;
    entries.push({ key: m[1], value: m[2] ?? m[3] ?? m[4], quoted, line: i + 1 });
  }
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.key)) problems.push({ code: 'duplicate-key', line: e.line });
    seen.add(e.key);
  }
  if (!entries.some((e) => e.key === 'type' && e.value === CONVENTIONS_FILE_TYPE)) {
    problems.push({ code: 'type-not-exact', line: null });
  }
  const declared = entries.find((e) => e.key === 'schema');
  let schema = null;
  if (!declared) {
    problems.push({ code: 'schema-missing', line: null });
  } else {
    if (!declared.quoted && /^-?\d+$/.test(declared.value)) schema = Number(declared.value);
    // The integer 1, written `1`: not `"1"`, not `1.0`, not `+1`, not `01`.
    if (declared.quoted || declared.value !== String(CONVENTIONS_SCHEMA)) problems.push({ code: 'schema-not-1', line: declared.line });
  }
  problems.sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity));
  // THE LEGACY SCAFFOLD FRONTMATTER (sixth decision): the block our own
  // vault template has always written — every line of the flat grammar
  // above, no key twice, no value quoted, and `type` exactly `wiki-claude`. It is
  // the ONE frontmatter a legacy candidate may carry: the file is then read
  // as if it had none (its lines stay hidden lines), and it is never ours.
  const grammatical = !problems.some((p) => p.code === 'not-key-value' || p.code === 'duplicate-key');
  // Every value an unquoted plain scalar, as the template writes them (sixth review).
  const templateType = entries.some((e) => e.key === 'type' && e.value === LEGACY_SCAFFOLD_TYPE);
  const legacyScaffold = grammatical && entries.every((e) => !e.quoted) && templateType;
  // THE TEMPLATE'S BLOCK WITH A QUOTED VALUE is refused like any other block,
  // and said for what it is (release review: a quoted `mode` was reported as
  // `type-not-exact` and `schema-missing`, as if it tried to be our header).
  // One problem, on the line of the first quoted value.
  const firstQuoted = entries.find((e) => e.quoted);
  const reported = grammatical && templateType && firstQuoted
    ? [{ code: 'legacy-scalar-quoted', line: firstQuoted.line }]
    : problems;
  return {
    frontmatter: true,
    bodyFrom: close + 1,
    claims: problems.length === 0 || mentionsOurType(lines.slice(1, close)),
    schema,
    problems: reported,
    legacyScaffold,
  };
}

/** The `type` of the frontmatter the router's vault template writes (`templates/reference-vault-skeleton/CLAUDE.md`). */
export const LEGACY_SCAFFOLD_TYPE = 'wiki-claude';

// --- the document profile -----------------------------------------------------

/**
 * The lines of `text`: 1-based number, offsets (`end` is past the terminator),
 * and the text without its line ending. A CR is part of the line ending ONLY
 * when an LF follows it: a CR that ends the text is a character of the last
 * line, and `profileOf` refuses it (`line-terminator`).
 */
function splitLines(text) {
  const lines = [];
  let offset = 0;
  let no = 0;
  for (;;) {
    const nl = text.indexOf('\n', offset);
    const lineEnd = nl === -1 ? text.length : nl;
    const raw = text.slice(offset, lineEnd);
    no += 1;
    lines.push({ line: no, start: offset, end: nl === -1 ? text.length : nl + 1, text: nl !== -1 && raw.endsWith('\r') ? raw.slice(0, -1) : raw });
    if (nl === -1) break;
    offset = nl + 1;
  }
  return lines;
}

/**
 * Why a document is OUT OF PROFILE — a closed list. A classification carries
 * one of these and a line number, and nothing of the line.
 */
export const PROFILE_FEATURES = Object.freeze([
  'bom-residual',          // a U+FEFF anywhere in the text handed in: the adapters remove the encoding's one, so what is left is a character some reader drops and this one does not
  'line-terminator',       // a lone CR (the last character of the text included), U+2028, U+2029, U+0085, VT or FF: a line break to some reader, and not to this one
  'frontmatter-malformed', // the first line is `---` followed by spaces or tabs
  'fence-unclosed',        // a column-0 code fence that never closes
  'fence-malformed',       // a column-0 backtick run whose info string holds a backtick
  'fence-indented',        // a fence marker behind indentation, `>` or a list marker that is not an aligned indented fence (`alignedFenceEnd`) nor a tab-aligned fence (`tabOpener`) nor a blockquote fence (`blockquoteFenceEnd`) — or, inside a column-0 fence, an indented closer
  'html',                  // a line that starts (after 0–3 spaces) with `<`; or, mid-line outside inline code, any `<` then a letter, `/`, `!` or `?` that is not exactly one of `ANGLE_PLACEHOLDERS` — an admitted autolink (`withoutAutolinks`) excepted
  'footnote',              // `[^` anywhere: a footnote, whose definition a renderer moves or drops
  'obsidian-comment',      // `%%` anywhere on a line
  'math-block',            // `$$` anywhere on a line
  'indented-rule-line',    // a line indented by 4+ spaces or a tab that reads as a heading or as a languages value
  'html-comment',          // `<!--` or `-->` anywhere on a line: an HTML comment that may hide the lines after it
  'inline-code-unclosed',  // a backtick run (not escaped) with no run of the same length after it on the line: an inline code span that may run on into the next lines (`inlineCodeOf`)
  'setext',                // a line of `=` or `-` (0–3 spaces before, blanks after) right under a non-blank line: a heading this reader does not read
  'declaration-not-standalone', // a line naming the languages declaration that is not the whole-line value, alone between a heading or blank line and a blank line, a heading or the end
  'document-too-large',    // more than MAX_DOCUMENT_CHARS characters: not read (line 1)
  'too-many-headings',     // more than MAX_HEADINGS lines that look like an ATX heading: not read (the line of the first one past the bound)
]);

/**
 * Bounds on what the classifier reads. The whole shipped library and the
 * vault template together are about 76,000 characters and 103 heading lines
 * (measured 2026-12-19); these sit several times above, and a document past
 * either is out of profile, by a closed code.
 */
export const MAX_DOCUMENT_CHARS = 256 * 1024;
export const MAX_HEADINGS = 1000;
/** A line that may be an ATX heading — counted for `MAX_HEADINGS`, whatever its container. */
const HEADING_LIKE = /^[ \t>]*#{1,6}(?:[ \t]|$)/;

/** Anything but `\n` and `\r\n` that some reader takes for the end of a line. */
const EXOTIC_TERMINATOR = /[\r\u2028\u2029\u0085\v\f]/;
/** A fence marker at column 0 — the only place this code understands one. */
const FENCE_AT_COLUMN_0 = /^(`{3,}|~{3,})(.*)$/;
/** The same run behind indentation, or behind what a container puts in front (`>`, a list marker). */
const FENCE_ELSEWHERE = /^(?:[ \t]+|(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))+[ \t]*)(?:`{3,}|~{3,})/;
/** Indented by four columns or more: four spaces, or a tab within the first four. */
const INDENTED_CODE = /^(?: {4,}| {0,3}\t)/;

/**
 * The marker run of a fence opener that starts at `at`: a run of three or
 * more backticks or tildes, SCANNED BY A LOOP, and the rest of the line as its
 * info string — or null. (Release review 3: `(~{3,})[^`]*$` backtracked
 * quadratically on a long run followed by a backtick.) `counters.markerChars`
 * counts the characters scanned — the tests' measure, not a clock.
 */
function fenceRunAt(text, at, counters) {
  const ch = text[at];
  if (ch !== '`' && ch !== '~') return null;
  let end = at;
  while (text[end] === ch) end += 1;
  if (counters) counters.markerChars = (counters.markerChars ?? 0) + (end - at);
  if (end - at < 3) return null;
  return { run: text.slice(at, end), info: text.slice(end) };
}

/**
 * The three indented or quoted openers that are read, each `{indent, run,
 * info}` or null — the prefix checked by position, the run by `fenceRunAt`,
 * the info string separately:
 *
 *   ALIGNED   one to three SPACES — no tab — then the marker (any info string;
 *             `alignedFenceEnd` refuses a backtick in a backtick run's);
 *   TAB       EXACTLY ONE TAB, then the marker, an info string without
 *             backticks (real-vault probe: the shipped
 *             `default-vault-health-check` example, its three spaces turned
 *             into one tab by an editor) — judged by `alignedFenceEnd`, under
 *             its strict rule;
 *   QUOTE     a single `>` at column 0, at most one space, the marker, an info
 *             string without backticks (`blockquoteFenceEnd`).
 */
function alignedOpener(text, counters) {
  let n = 0;
  while (text[n] === ' ') n += 1;
  if (n < 1 || n > 3) return null;
  const r = fenceRunAt(text, n, counters);
  return r && { indent: text.slice(0, n), ...r };
}
function tabOpener(text, counters) {
  if (text[0] !== '\t') return null;
  const r = fenceRunAt(text, 1, counters);
  return r && !r.info.includes('`') ? { indent: '\t', ...r } : null;
}
function quoteOpener(text, counters) {
  if (text[0] !== '>') return null;
  const at = text[1] === ' ' ? 2 : 1;
  const r = fenceRunAt(text, at, counters);
  return r && !r.info.includes('`') ? { indent: text.slice(0, at), ...r } : null;
}
/** A line that is nothing but a fence run, behind any whitespace. */
const BARE_FENCE_RUN = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/;
/**
 * A line that may open a container an indented fence can sit in: a list item
 * (behind any indentation or quote marker, empty or not) or a footnote
 * definition. Deliberately wide: a match only makes the rule below stricter.
 */
const MAY_OPEN_CONTAINER = /^[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|\[\^[^\]]*\]:)/;

/**
 * THE ONE INDENTED FENCE THAT IS READ — the "aligned indented fence".
 *
 * The library's own `default-vault-health-check` snippet holds a code block
 * inside a numbered item, opened and closed by a marker behind three spaces.
 * Refusing it would refuse every vault that installed that snippet. So one
 * more construct is admitted, bounded so that it ends at the same line
 * whether it sits at the top level or inside a list item (see the note on the
 * supported grammar below):
 *
 *   OPENER  one to three spaces, then the marker. With at most three spaces
 *           it is a fence whatever container it sits in.
 *   CLOSER  (a) the first later line with EXACTLY the same leading spaces,
 *           the same marker character, a run at least as long, and nothing
 *           after it. Identical indentation makes it a closer in every
 *           reading.
 *   BETWEEN (b) every non-blank line starts with at least those spaces. A
 *           less indented line would end a list item — and the fence with it
 *           — in one reading, while staying inside the fence in the other.
 *           (b) is asked only when that other reading EXISTS: when some line
 *           before the opener may open a list item or a footnote
 *           (`MAY_OPEN_CONTAINER`, matched on any line, hidden or not). With
 *           no such line the opener can only be at the top level, there is
 *           one reading, and a less indented line is inside the fence in it —
 *           the second review's `  ~~~` / `example` / `  ~~~` is that case.
 *
 * And one refusal more than the rule states, on the same reasoning: a bare
 * run of that marker between the two, behind ANY OTHER indentation, closes
 * the fence in one reading (two spaces are a closer at the top level; five
 * are one inside an item whose content starts at column 3) and not in the
 * other. Two readings: refused.
 *
 * THE TAB-ALIGNED FENCE (`tabOpener`) is judged here too, under the
 * strict form of (b) ALWAYS — whether or not a container is possible. Every
 * non-blank line up to the closer starts with a tab, and the region ends
 * before the next column-0 line. A non-blank line without a tab before the
 * closer: refused, at the opener.
 *
 * THIS IS A SUPPORTED GRAMMAR, NOT A MODEL OF A RENDERER (release review 3).
 * The text of an admitted region — space-aligned, tab-aligned or quoted —
 * is NEVER read as a heading, a languages declaration or a Members item,
 * whatever a renderer displays. A renderer may show some of it (Markdig showed
 * a tab-indented `## Members` inside a list item as a heading): such text is
 * omitted, never served. What the bounds guarantee is the other direction —
 * no line OUTSIDE a region, at column 0, is hidden by it.
 *
 * @param {object} opener `alignedOpener` or `tabOpener` of the opener line
 * @param {boolean} tab whether it is the tab-aligned form
 * @param {boolean} containerBefore whether a line before the opener may open a
 *   container (`MAY_OPEN_CONTAINER`) — kept by the caller INCREMENTALLY
 *   (release review 3: each fence rescanned every line before it)
 * @returns {{closer: number}|{refusedAt: number}} indexes into `lines`
 */
function alignedFenceEnd(lines, open, opener, tab, containerBefore) {
  const { indent, run, info } = opener;
  if (run[0] === '`' && info.includes('`')) return { refusedAt: open };
  const containerPossible = tab || containerBefore;
  for (let k = open + 1; k < lines.length; k += 1) {
    const { text } = lines[k];
    if (isBlank(text)) continue;
    if (containerPossible && !text.startsWith(indent)) return { refusedAt: tab ? open : k };
    const bare = BARE_FENCE_RUN.exec(text);
    if (bare && bare[2][0] === run[0] && bare[2].length >= run.length) return bare[1] === indent ? { closer: k } : { refusedAt: k };
  }
  return { refusedAt: open };
}

/** Inside a blockquote, a line that is nothing but a fence run, behind any `>`-and-whitespace prefix. */
const QUOTED_BARE_RUN = /^(>[ \t>]*)(`{3,}|~{3,})[ \t]*$/;

/**
 * THE ONE QUOTED FENCE THAT IS READ — the "blockquote fence" (real-vault
 * probe: 2/12 vaults were refused for a hand-written callout holding a fenced
 * example, `> [!important] …` / `> ```yaml` / `> key: "value"` / `> ```` ).
 * A supported form, not a model of a renderer (see `alignedFenceEnd`): its
 * text is never read as a rule, whatever a renderer displays.
 *
 *   OPENER  `quoteOpener`: a single `>` at column 0, at most one space,
 *           the marker. No nesting, no list marker, no second space.
 *   CLOSER  the first later line with the SAME prefix (`>` or `> `), the same
 *           marker character, a run at least as long, nothing after it but
 *           spaces — found BEFORE any line that does not start with `>`.
 *   BETWEEN every line starts with `>`, and the region ends inside the
 *           blockquote, before any line that does not. A bare run of the
 *           same marker behind ANOTHER `>` prefix (`>  ````, `> > ````) is a
 *           closer in one reading and not in the other: refused.
 *
 * Every other quoted fence stays `fence-indented` (`FENCE_ELSEWHERE`).
 *
 * @returns {{closer: number}|{refusedAt: number}} indexes into `lines`
 */
function blockquoteFenceEnd(lines, open, opener) {
  const { indent: prefix, run } = opener;
  for (let k = open + 1; k < lines.length; k += 1) {
    const { text } = lines[k];
    // The blockquote ends before a closer: the opener is what the owner must look at.
    if (!text.startsWith('>')) return { refusedAt: open };
    const bare = QUOTED_BARE_RUN.exec(text);
    if (bare && bare[2][0] === run[0] && bare[2].length >= run.length) return bare[1] === prefix ? { closer: k } : { refusedAt: k };
  }
  return { refusedAt: open };
}

/** The ATX heading a single line is, by the shared scanner's own rules, or null. */
function atxOf(lineText) {
  const [heading] = scanHeadings(lineText);
  return heading && heading.style === 'atx' ? heading : null;
}

/** Would this line, its indentation set aside, be read as a languages section's value line? */
function mayBeLanguagesValue(lineText) {
  return readVaultLanguages(`## ${LANGUAGES_HEADING}\n${lineText.trim()}`).problem !== 'missing-value';
}

/** The label of the languages declaration, in any case: a line holding it is a declaration, or claims to be one. */
const DECLARATION_LABEL = /languages of this vault/i;
/** A setext underline: `=` or `-` only, behind 0–3 spaces, blanks after. */
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/**
 * Is the declaration on line `i` ALONE — its own block, which no reader can
 * join to a construct opened or continued on a neighbouring line?
 *
 *   (a) the line is the value line, whole: the languages reader's own pattern
 *       (`readVaultLanguages`), with no indentation in front;
 *   (b) the line before is blank or an ATX heading — or there is none in the
 *       body (`bodyFrom`);
 *   (c) the line after is blank or an ATX heading — or there is none.
 *
 * A line after the value can only be hidden by opening a fence, and a fence
 * opener is neither blank nor a heading: reading the raw text is exact here.
 */
function declarationStandsAlone(lines, i, bodyFrom) {
  const { text } = lines[i];
  if (!mayBeLanguagesValue(text) || text !== text.trimStart()) return false;
  const before = lines[i - 1];
  const after = lines[i + 1];
  const beforeOk = i === bodyFrom || isBlank(before.text) || (before.status === 'visible' && atxOf(before.text) !== null);
  const afterOk = after === undefined || isBlank(after.text) || atxOf(after.text) !== null;
  return beforeOk && afterOk;
}

/**
 * The line's inline code, read as CommonMark reads it on one line: OUTSIDE a
 * span a backslash escapes the ASCII punctuation after it (an escaped
 * backtick opens nothing); a run of N backticks opens a span that the next
 * run of exactly N closes; INSIDE a span a backslash is a plain character.
 *
 * @returns {{text: string, unpaired: boolean}} the line with every span
 *   removed, and whether a run found no partner on the line (a span that may
 *   run on into the next lines)
 */
function inlineCodeOf(lineText) {
  let out = '';
  let unpaired = false;
  for (let i = 0; i < lineText.length;) {
    const ch = lineText[i];
    if (ch === '\\' && i + 1 < lineText.length && /[!-/:-@[-`{-~]/.test(lineText[i + 1])) {
      out += lineText.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch !== '`') {
      out += ch;
      i += 1;
      continue;
    }
    let n = i;
    while (lineText[n] === '`') n += 1;
    const len = n - i;
    // The closing run: the next maximal run of exactly `len` backticks.
    let close = -1;
    for (let k = n; k < lineText.length;) {
      if (lineText[k] !== '`') { k += 1; continue; }
      let e = k;
      while (lineText[e] === '`') e += 1;
      if (e - k === len) { close = e; break; }
      k = e;
    }
    if (close === -1) {
      unpaired = true;
      out += lineText.slice(i, n);
      i = n;
    } else {
      i = close;
    }
  }
  return { text: out, unpaired };
}

/**
 * THE PLACEHOLDERS the shipped library texts write in angle brackets — the
 * only tag-like tokens a profile line may hold (sixth review, an allowlist:
 * a list of HTML names always misses one, `<noframes>` and `<xmp>` swallowed
 * the heading after them). MEASURED from the shipped snippets, retired
 * snippets and templates; a test fails when a shipped text uses one that is
 * not here.
 */
export const ANGLE_PLACEHOLDERS = Object.freeze(['<vault>', '<languages>', '<member>', '<autre membre>']);

/** The schemes of the one autolink form the profile admits. */
const AUTOLINK_SCHEMES = Object.freeze(['https:', 'http:', 'mailto:']);
/** The longest admitted autolink, `<` and `>` included. */
export const AUTOLINK_MAX_CHARS = 2000;

/**
 * The line with every ADMITTED AUTOLINK removed — the one HTML-looking form
 * the profile reads (independent review of PR 113, finding 2: `Voir
 * <https://example.org>.` in a legacy file lost the vault its languages).
 * Admitted: `<`, a scheme of `AUTOLINK_SCHEMES` (lower case), then characters
 * that are none of whitespace, `<`, `>` or a backtick, then `>` — on one line,
 * at most `AUTOLINK_MAX_CHARS` characters. CommonMark renders exactly that as
 * a link; it is no tag (a tag name holds no `:`), opens no HTML block, and
 * can hide nothing. Anything else keeps every check it had: `<javascript:…>`,
 * a candidate holding a space or a quote and a space, one cut at the end of
 * the line, and whatever follows an autolink (`<https://a><div>`). Each
 * candidate is scanned by a loop that stops at the next `<`, so the scan is
 * linear in the line. Used for the two HTML checks only.
 */
function withoutAutolinks(text) {
  if (!text.includes('<')) return text;
  let out = '';
  let from = 0;
  for (let at = text.indexOf('<'); at !== -1; at = text.indexOf('<', at + 1)) {
    const scheme = AUTOLINK_SCHEMES.find((s) => text.startsWith(s, at + 1));
    if (!scheme) continue;
    let k = at + 1 + scheme.length;
    const limit = Math.min(text.length, at + AUTOLINK_MAX_CHARS - 1);
    while (k < limit && !/[\s<>`]/.test(text[k])) k += 1;
    if (k >= text.length || text[k] !== '>' || k - at + 1 > AUTOLINK_MAX_CHARS) continue;
    // Masked by spaces of the same length, never removed: removing it would
    // glue what stood on either side — two backtick runs become one, and a
    // code span that hid nothing then swallows a real tag (confirmation
    // review of c8848ec).
    out += text.slice(from, at) + ' '.repeat(k + 1 - at);
    from = k + 1;
    at = k;
  }
  return out + text.slice(from);
}

/**
 * Does this line (inline code removed) hold a tag-like token: `<` then an
 * ASCII letter, `/`, `!` or `?`? Each one must be, from its `<` to the first
 * `>` after it, exactly one of `ANGLE_PLACEHOLDERS`; anything else — any
 * element, a closing tag, a tag cut at the end of the line — is refused.
 */
function holdsInlineHtml(text) {
  for (let at = text.indexOf('<'); at !== -1; at = text.indexOf('<', at + 1)) {
    if (!/^[A-Za-z/!?]/.test(text.slice(at + 1))) continue;
    const end = text.indexOf('>', at);
    if (end === -1 || !ANGLE_PLACEHOLDERS.includes(text.slice(at, end + 1))) return true;
  }
  return false;
}

/**
 * THE STRICT PROFILE: mark every line `visible` or `hidden`, or say why this
 * document is not one this code reads.
 *
 * ---------------------------------------------------------------------------
 * WHY A PROFILE AND NOT A PARSER
 * ---------------------------------------------------------------------------
 * Three versions of this pass modelled how the constructs that hide text
 * interact — a fence in a list item, an HTML block, an Obsidian comment,
 * indented code — and each lost, in review, to one more interaction (the
 * last: a `%%` inside indented code that opened a comment here and not in the
 * renderer, and swallowed the `<pre>` that hid a heading). A reader that must
 * agree with two renderers line for line will keep losing that argument.
 *
 * So this pass understands the code fence in two bounded forms, and refuses
 * every document that holds a sign of anything else:
 *
 *   UNDERSTOOD  a code fence whose opening AND closing markers are at column
 *               0, the aligned indented fence (`alignedFenceEnd`, three
 *               spaces or one tab) and the blockquote fence
 *               (`blockquoteFenceEnd`). Their
 *               lines are hidden, for certain — and so are the lines of a
 *               closed frontmatter.
 *   REFUSED     see `PROFILE_FEATURES`. Outside a column-0 fence, any line
 *               that could start an HTML block, an Obsidian comment, a math
 *               block or a fence this code would not see, and any indented
 *               line that could be a rule.
 *
 * A refused document is not read at all (see `classifyConventionsDocument`).
 * That is over-strict on purpose: it costs a question to a human, and the
 * other error reads a rule nobody sees.
 *
 * @param {Array<{line: number, text: string, status?: string}>} lines marked in place
 * @param {number} bodyFrom index of the first line after a closed frontmatter
 * @param {object|null} [counters] `markerChars`, `containerProbes`: the work, counted
 * @returns {{feature: string, line: number}|null} the FIRST disqualifying feature, or null
 */
function profileOf(lines, bodyFrom, counters = null) {
  const refuse = (feature, l) => ({ feature, line: l.line });
  // THE SIZE is bounded before this pass, and before any line is split
  // (`classifyConventionsDocument`). The NUMBER OF HEADINGS here: the lines
  // are already bounded by the size, and every heading-like line is counted,
  // so that the refusal states the measured number.
  let headingLines = 0;
  let firstPast = null;
  for (const l of lines) {
    if (HEADING_LIKE.test(l.text)) {
      headingLines += 1;
      if (headingLines === MAX_HEADINGS + 1) firstPast = l;
    }
  }
  if (firstPast) return { ...refuse('too-many-headings', firstPast), limit: MAX_HEADINGS, measured: headingLines };
  // The BOM is removed ONCE, at the edge, by the adapter that decoded the
  // bytes. This pass removes none: a U+FEFF still here, at the start or
  // anywhere else, is a character one reader drops and another keeps.
  for (const l of lines) if (l.text.includes('\uFEFF')) return refuse('bom-residual', l);
  for (const l of lines) if (EXOTIC_TERMINATOR.test(l.text)) return refuse('line-terminator', l);
  if (/^---[ \t]+$/.test(lines[0].text)) return refuse('frontmatter-malformed', lines[0]);
  for (let i = 0; i < bodyFrom; i += 1) lines[i].status = 'hidden';

  // Has any line before index `open` — hidden or not, frontmatter included —
  // possibly opened a container (`MAY_OPEN_CONTAINER`)? Kept INCREMENTALLY:
  // the openers come in document order, so each line is tested once.
  // `counters.containerProbes` counts the lines tested.
  let containerScanned = 0;
  let containerSeen = false;
  const containerBefore = (open) => {
    for (; containerScanned < open; containerScanned += 1) {
      if (counters) counters.containerProbes = (counters.containerProbes ?? 0) + 1;
      if (!containerSeen && MAY_OPEN_CONTAINER.test(lines[containerScanned].text)) containerSeen = true;
    }
    return containerSeen;
  };
  let fence = null;
  for (let i = bodyFrom; i < lines.length; i += 1) {
    const l = lines[i];
    const marker = FENCE_AT_COLUMN_0.exec(l.text);
    if (fence !== null) {
      l.status = 'hidden';
      if (marker && marker[1][0] === fence.ch && marker[1].length >= fence.len && isBlank(marker[2])) fence = null;
      // CommonMark closes a fence on a marker indented by up to three spaces;
      // this code does not. Past such a line the two would disagree.
      else {
        const bare = BARE_FENCE_RUN.exec(l.text);
        if (bare && /^ {1,3}$/.test(bare[1]) && bare[2][0] === fence.ch && bare[2].length >= fence.len) return refuse('fence-indented', l);
      }
      continue;
    }
    if (marker) {
      if (marker[1][0] === '`' && marker[2].includes('`')) return refuse('fence-malformed', l);
      fence = { ch: marker[1][0], len: marker[1].length, opener: l };
      l.status = 'hidden';
      continue;
    }
    const tabbed = tabOpener(l.text, counters);
    const aligned = tabbed ?? alignedOpener(l.text, counters);
    if (aligned) {
      const end = alignedFenceEnd(lines, i, aligned, tabbed !== null, containerBefore(i));
      if (end.closer === undefined) return refuse('fence-indented', lines[end.refusedAt]);
      for (let k = i; k <= end.closer; k += 1) lines[k].status = 'hidden';
      i = end.closer;
      continue;
    }
    // The blockquote fence: hidden from opener to closer, exactly as an
    // aligned fence is — the same exemption from the line checks, no other.
    const quoted = quoteOpener(l.text, counters);
    if (quoted) {
      const end = blockquoteFenceEnd(lines, i, quoted);
      if (end.closer === undefined) return refuse('fence-indented', lines[end.refusedAt]);
      for (let k = i; k <= end.closer; k += 1) lines[k].status = 'hidden';
      i = end.closer;
      continue;
    }
    if (FENCE_ELSEWHERE.test(l.text)) return refuse('fence-indented', l);
    const linkFree = withoutAutolinks(l.text);
    if (/^ {0,3}</.test(linkFree)) return refuse('html', l);
    if (l.text.includes('%%')) return refuse('obsidian-comment', l);
    if (l.text.includes('$$')) return refuse('math-block', l);
    if (INDENTED_CODE.test(l.text) && (l.text.trimStart().startsWith('#') || mayBeLanguagesValue(l.text))) return refuse('indented-rule-line', l);
    if (l.text.includes('<!--') || l.text.includes('-->')) return refuse('html-comment', l);
    const code = inlineCodeOf(l.text);
    if (code.unpaired) return refuse('inline-code-unclosed', l);
    // Code spans are taken from the ORIGINAL line, then autolinks are masked
    // in what is left: the autolink mask can never change where a span ends.
    if (holdsInlineHtml(withoutAutolinks(code.text))) return refuse('html', l);
    if (l.text.includes('[^')) return refuse('footnote', l);
    // The frontmatter's own delimiters are hidden lines, never met here.
    if (SETEXT_UNDERLINE.test(l.text) && i > 0 && !isBlank(lines[i - 1].text)) return refuse('setext', l);
    if (DECLARATION_LABEL.test(l.text) && !declarationStandsAlone(lines, i, bodyFrom)) return refuse('declaration-not-standalone', l);
    l.status = 'visible';
  }
  return fence === null ? null : refuse('fence-unclosed', fence.opener);
}

/**
 * For every line, is it where a reader sees it?
 *
 *   visible    the document is in profile, and the line is outside every
 *              column-0 fence and the frontmatter
 *   hidden     the document is in profile, and the line is inside one
 *   ambiguous  the document is OUT OF PROFILE: nothing is said of any line
 *
 * @param {string} content the document, as decoded by an adapter (which
 *   removed the encoding's BOM, if any: a U+FEFF still here is out of profile)
 * @returns {Array<{line: number, start: number, end: number, status: 'visible'|'hidden'|'ambiguous'}>}
 *   one entry per line; offsets are into the text handed in. No text is
 *   returned.
 */
export function scanStructuralVisibility(content) {
  const lines = splitLines(typeof content === 'string' ? content : '');
  const refused = profileOf(lines, readHeader(lines.map((l) => l.text)).bodyFrom);
  return lines.map(({ line, start, end, status }) => ({ line, start, end, status: refused ? 'ambiguous' : status }));
}

/** A top-level list item: `-` or `*` at column 0, then one to four spaces, then its content. */
const TOP_LEVEL_ITEM = /^[-*]( {1,4})(?=\S)/;
/** Anything a reader may take for the start of a list item, at any indentation. */
const ITEM_LOOKING = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
/** A CommonMark thematic break. */
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
/** At least one letter or digit, in any script. */
const HAS_CONTENT = /[\p{L}\p{N}]/u;

/** The column the first non-blank character of a line sits at, a tab stopping at the next multiple of 4. */
function indentColumns(lineText) {
  let col = 0;
  for (const ch of lineText) {
    if (ch === ' ') col += 1;
    else if (ch === '\t') col += 4 - (col % 4);
    else break;
  }
  return col;
}

/**
 * Read a Members section's list — the VISIBLE lines of the section after its
 * heading — or say why it is not read.
 *
 * THE RULE (fourth review): the list is ONE contiguous block. It starts with a
 * top-level item (`TOP_LEVEL_ITEM`) right after the heading or a blank line;
 * each of its lines is a top-level item or an indented continuation (an
 * item-looking continuation indented at least to its item's content); it ends
 * with a blank line or the end of the section. Every item has a letter or a
 * digit. Anything else that a reader may count — an item-looking line outside
 * the block, a second block, a block glued to a line, a thematic break —
 * makes the section uncertain, and the count is not given.
 *
 * @param {Array<{line: number, text: string, status: string}>} body the section's lines after its heading
 * @returns {{count: number|null, doubts: Array<{line: number, code: string}>}}
 */
function readMembersList(body) {
  const doubts = [];
  const doubt = (l, code) => doubts.push({ line: l.line, code });
  let blocks = 0;
  let count = 0;
  let k = 0;
  while (k < body.length) {
    const l = body[k];
    if (l.status !== 'visible' || isBlank(l.text)) { k += 1; continue; }
    if (THEMATIC_BREAK.test(l.text)) { doubt(l, 'members-not-an-item'); k += 1; continue; }
    const before = body[k - 1];
    const startsBlock = TOP_LEVEL_ITEM.test(l.text) && (before === undefined || (before.status === 'visible' && isBlank(before.text)));
    if (!startsBlock) {
      if (ITEM_LOOKING.test(l.text)) doubt(l, /^[-*]/.test(l.text) && !/^[-*][ \t]*$/.test(l.text) ? 'members-layout' : 'members-not-an-item');
      k += 1;
      continue;
    }
    // One block, from `k` to the first line that is not part of it.
    blocks += 1;
    let content = 0;
    for (; k < body.length; k += 1) {
      const m = body[k];
      if (m.status !== 'visible') break;
      if (isBlank(m.text)) break;
      if (THEMATIC_BREAK.test(m.text)) break;
      const item = TOP_LEVEL_ITEM.exec(m.text);
      if (item) {
        content = 1 + item[1].length;
        if (!HAS_CONTENT.test(m.text.slice(content))) doubt(m, 'members-not-an-item');
        count += 1;
        continue;
      }
      if (!/^[ \t]/.test(m.text)) break;
      if (ITEM_LOOKING.test(m.text) && indentColumns(m.text) < content) doubt(m, 'members-layout');
    }
    const after = body[k];
    if (after !== undefined && !(after.status === 'visible' && isBlank(after.text))) {
      // Glued to what follows: a hidden line, a thematic break, or a line
      // that is neither an item nor indented.
      doubt(after, THEMATIC_BREAK.test(after.text) && after.status === 'visible' ? 'members-not-an-item' : 'members-layout');
      if (after.status === 'visible' && THEMATIC_BREAK.test(after.text)) k += 1;
    }
  }
  if (blocks > 1) doubts.push({ line: body.find((l) => l.status === 'visible' && TOP_LEVEL_ITEM.test(l.text))?.line ?? null, code: 'members-layout' });
  doubts.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return doubts.length > 0 ? { count: null, doubts } : { count, doubts };
}

/**
 * The classification of a document past `MAX_DOCUMENT_CHARS`, built from its
 * LENGTH alone: nothing of it is split, parsed or searched. Out of profile
 * (`document-too-large`, line 1, with the limit and the measured size) and
 * `foreign`, like any refused document; and, since no heading of it can be
 * reported, ONE doubt on line 1 (`out-of-profile`, in the Members doubts) —
 * which the planner turns into `uncertain-occurrence` and
 * `members-uncertain`, as for any refused document that holds headings of
 * ours. Unread is never "holds nothing".
 */
function tooLargeClassification(length) {
  return {
    kind: 'foreign',
    header: { present: false, schema: null, problems: [] },
    profile: { inProfile: false, feature: 'document-too-large', line: 1, limit: MAX_DOCUMENT_CHARS, measured: length },
    occurrences: [],
    enabledIds: [],
    languages: [],
    typedConfig: { members: { present: false, count: null, sections: [], problem: 'uncertain', doubts: [{ line: 1, code: 'out-of-profile' }] } },
    unknownSections: [],
    retiredUnmapped: [],
  };
}

/**
 * Describe ONE document: is it ours, what does it enable, what else is in it.
 *
 * @param {string} content the document's text, as an adapter decoded it. No
 *   BOM is removed here (a U+FEFF is out of profile: `bom-residual`); the
 *   lines and offsets returned are those of the text handed in.
 * @param {Array<{id: string, heading: string, retired?: boolean}>|{catalogue: Array}} catalogue
 *   the convention library, as `loadConventionCatalogue()` returns it
 * @param {{snippets?: Record<string, string>, scaffolds?: Array<{name: string, text: string}>}} [options]
 *   `snippets` — the library's section texts by id, to tell a customised body
 *   from the library's; `scaffolds` — the router's own shipped templates, to
 *   tell an untouched one from somebody's file
 *
 * WHAT `kind` MEANS, AND WHY THE ORDER OF THE TESTS IS THE RULE:
 *
 *   managed           it starts with our header, the header holds, and the
 *                     document is in profile
 *   invalid-header    it starts with a frontmatter that does not hold as our
 *                     header, AND either mentions our type or sits above a
 *                     convention heading; or the header holds and the body is
 *                     out of profile
 *   legacy-candidate  NO FRONTMATTER AT ALL, in profile, and at least one
 *                     convention heading
 *   scaffold          no convention at all, in profile, and the text IS one of
 *                     the router's shipped templates. An EDITED scaffold is
 *                     `foreign`: once somebody has written in it, it is theirs
 *   foreign           everything else, the empty document included
 *
 * IN PROFILE (`profileOf`), a line is visible or it is inside a column-0
 * fence or the frontmatter. A catalogue heading on a visible line is an
 * occurrence, and its section runs to the next visible heading of its level
 * or higher; a hidden line has no effect at all — it is not an occurrence,
 * supplies nothing, ends nothing.
 *
 * OUT OF PROFILE, NOTHING IS READ: no id is enabled, no language and no
 * Members are supplied, and the file is neither `managed` nor a candidate.
 * Every line that holds a catalogue heading or a Members heading — wherever
 * it sits, behind whatever prefix — is REPORTED as an uncertain occurrence
 * (doubt `out-of-profile`), which blocks a merge until a human has looked.
 * `profile` says which feature refused the document, and on which line.
 *
 * NOTHING HERE CARRIES THE DOCUMENT'S PROSE. An occurrence's `heading` is the
 * CATALOGUE's heading it matched; everything else is ids, line numbers,
 * offsets, counts, digests and codes of closed lists.
 */
export function classifyConventionsDocument(content, catalogue, options = {}) {
  const text = typeof content === 'string' ? content : '';
  const entries = catalogueEntries(catalogue);
  const snippets = options?.snippets && typeof options.snippets === 'object' ? options.snippets : {};
  const scaffolds = Array.isArray(options?.scaffolds) ? options.scaffolds : [];

  // THE SIZE OF WHAT IS READ, bounded BEFORE anything reads it — no line is
  // split, no header is parsed (second release review: the bound used to be
  // checked after both). Discovery is synchronous, and the brief's deadline
  // cannot interrupt it. Nothing of such a document is searched either, so
  // no heading of it can be reported: it BLOCKS instead, by a doubt on its
  // first line (`out-of-profile`) — it may hold conventions and a Members
  // section that nobody has read.
  if (text.length > MAX_DOCUMENT_CHARS) return tooLargeClassification(text.length);

  const lines = splitLines(text);
  // `counters`, when handed in, records the lines split: the tests' proof
  // that an oversized document reached no split.
  if (options?.counters && typeof options.counters === 'object') options.counters.linesSplit = lines.length;
  const read = readHeader(lines.map((l) => l.text));
  const refused = profileOf(lines, read.bodyFrom, options?.counters && typeof options.counters === 'object' ? options.counters : null);

  // Two catalogue entries with one heading would report the same lines twice,
  // under two ids. The first — the offered one, the loader lists those first —
  // is the one a heading denotes.
  const byIdentity = new Map();
  for (const entry of entries) {
    const identity = identityOf(entry.heading);
    if (!byIdentity.has(identity)) byIdentity.set(identity, entry);
  }
  const isConventionShape = (h) => h.style === 'atx' && h.indent === 0 && h.level === 2;

  const found = [];
  const memberSections = [];
  const memberDoubts = [];
  const unknownSections = [];
  let masked = '';
  if (refused) {
    // Not read — searched, with the widest net: every piece of every line,
    // cut at anything that may be a line break, behind any container prefix,
    // at any heading level.
    for (const l of lines) {
      for (const piece of l.text.split(new RegExp(EXOTIC_TERMINATOR, 'g'))) {
        const h = atxOf(piece.replace(/^[\s>*+\-\d.)]*/, ''));
        if (h === null) continue;
        const identity = normaliseHeadingText(h.text);
        if (byIdentity.has(identity)) found.push({ entry: byIdentity.get(identity), line: l.line, start: l.start, end: l.end, certain: false });
        else if (identity === MEMBERS_HEADING) memberDoubts.push({ line: l.line, code: 'out-of-profile' });
      }
    }
  } else {
    // The document as a reader sees it: every hidden line is blanked, in
    // place, so that offsets and line numbers are those of `text`. The shared
    // scanner then finds the headings among what is left.
    masked = lines.map((l) => (l.status === 'visible' ? text.slice(l.start, l.end) : text.slice(l.start, l.end).replace(/[^\r\n]/g, ' '))).join('');
    const headings = scanHeadings(masked);
    // Where each heading's section ends — the next heading of level 1 or 2,
    // or the end — in ONE reverse pass (release review: each heading searched
    // the array from its beginning, and 4,000 Members headings cost 8 million
    // evaluations). `counters`, when the caller hands one, counts the
    // boundary probes — the test's measure of the work, not a clock.
    // `closes(h, start)`: does heading `h` end a section that starts at `start`?
    const counters = options?.counters && typeof options.counters === 'object' ? options.counters : null;
    const closes = (h, start) => {
      if (counters) counters.sectionEndProbes = (counters.sectionEndProbes ?? 0) + 1;
      return h.level <= 2 && h.start > start;
    };
    const ends = new Array(headings.length);
    let nextBoundary = text.length;
    for (let i = headings.length - 1; i >= 0; i -= 1) {
      ends[i] = nextBoundary;
      if (closes(headings[i], -1)) nextBoundary = headings[i].start;
    }
    const sectionEnd = (i) => ends[i];
    for (let i = 0; i < headings.length; i += 1) {
      const h = headings[i];
      const entry = isConventionShape(h) ? byIdentity.get(normaliseHeadingText(h.text)) : undefined;
      if (entry) found.push({ entry, line: h.line, start: h.start, end: sectionEnd(i), certain: true });
      else if (h.level !== 2) continue;
      else if (isConventionShape(h) && normaliseHeadingText(h.text) === MEMBERS_HEADING) memberSections.push({ line: h.line, start: h.start, end: sectionEnd(i) });
      // A line and a level. NOT a digest of the heading: a heading is often a
      // first name, and the sha256 of a first name is a first name to anybody
      // holding a list of them.
      else unknownSections.push({ line: h.line, level: h.level });
    }
  }

  // --- occurrences of catalogue headings, in document order -----------------
  const totals = new Map();
  for (const f of found) totals.set(f.entry.id, (totals.get(f.entry.id) ?? 0) + 1);
  const ordinal = new Map();
  const occurrences = found.map((f) => {
    const { entry } = f;
    const retired = entry.retired === true;
    const effectiveId = retired
      ? (Object.hasOwn(RETIRED_ID_MAP, entry.id) ? RETIRED_ID_MAP[entry.id] : null)
      : entry.id;
    const nth = (ordinal.get(entry.id) ?? 0) + 1;
    ordinal.set(entry.id, nth);

    let bodyMatchesLibrary = null;
    let sectionSha256 = null;
    if (f.certain) {
      const mine = text.slice(f.start, f.end);
      // The section is identified by its digest. Its text stays in the vault.
      sectionSha256 = sha256(mine);
      if (!retired && typeof snippets[entry.id] === 'string') {
        // The declared languages differ from one vault to the next on purpose:
        // the rule is compared, not the value (`comparableForm` masks it).
        bodyMatchesLibrary = comparableForm(entry.id, mine) === comparableForm(entry.id, snippets[entry.id]);
      }
    }
    return {
      id: entry.id,
      effectiveId,
      retired,
      // The CATALOGUE's heading, which this line equals — not a copy of the line.
      heading: identityOf(entry.heading),
      line: f.line,
      start: f.start,
      end: f.end,
      occurrence: nth,
      of: totals.get(entry.id),
      bodyMatchesLibrary,
      sectionSha256,
      doubts: f.certain ? [] : [{ line: f.line, code: 'out-of-profile' }],
      uncertain: !f.certain,
    };
  });

  const certain = occurrences.filter((o) => !o.uncertain);

  // --- what the certain occurrences enable ----------------------------------
  const enabled = new Set();
  const retiredUnmapped = [];
  for (const o of certain) {
    if (o.effectiveId !== null) enabled.add(o.effectiveId);
    else if (!retiredUnmapped.includes(o.id)) retiredUnmapped.push(o.id);
  }
  const enabledIds = inCatalogueOrder([...enabled], entries);

  // --- the languages each certain occurrence declares -----------------------
  const languages = [];
  for (const o of certain) {
    if (o.retired && o.id === RETIRED_BILINGUAL_ID) {
      languages.push({ source: 'bilingual', line: o.line, value: [...BILINGUAL_EQUIVALENT], problem: null });
    } else if (!o.retired && o.id === LANGUAGES_CONVENTION_ID) {
      // THAT section only, and only what is VISIBLE in it: the reader is
      // handed the masked text, so a value line inside a fence is not there
      // for it to find. (Read on the whole document, two languages sections
      // answer `duplicate-section` and neither value is seen — while a merge
      // needs each of them.)
      const section = masked.slice(o.start, o.end);
      const declared = readVaultLanguages(section);
      let problem = declared.problem;
      if (!declared.installed) problem = 'missing-value';
      else if (hasUnfilledPlaceholder(section)) problem = 'unfilled-placeholder';
      languages.push({
        source: 'languages',
        line: o.line,
        // The value as PARSED — ISO 639-1 codes from a closed list — or null.
        // What the file actually wrote there is not returned.
        value: (problem ?? null) === null && Array.isArray(declared.languages) ? [...declared.languages] : null,
        problem: problem ?? null,
      });
    }
  }

  // --- the typed Members section ---------------------------------------------
  // A count: a member's name is personal data, and a classification ends up
  // in plans and logs.
  let membersCount = null;
  let membersEntries = null;
  if (memberSections.length === 1) {
    const { start, end } = memberSections[0];
    const list = readMembersList(lines.filter((l) => l.start > start && l.start < end));
    memberDoubts.push(...list.doubts);
    // AND THE REAL GRAMMAR (fifth review): the section as a reader sees it —
    // hidden lines blanked — must be a list the Members parser accepts, with
    // the same number of items this reader counted. Either refusal, or a
    // disagreement, is a doubt; no name is kept in the record.
    membersEntries = membersGrammarEntries(masked.slice(start, end));
    const parsed = membersEntries === null ? null : membersEntries.length;
    if (list.doubts.length === 0 && parsed !== list.count) memberDoubts.push({ line: memberSections[0].line, code: 'members-unreadable' });
    membersCount = list.count;
  }
  let membersProblem = null;
  if (memberSections.length > 1) membersProblem = 'duplicate';
  else if (memberDoubts.length > 0) membersProblem = 'uncertain';
  const membersPresent = memberSections.length === 1 && membersProblem === null;
  const members = {
    present: membersPresent,
    count: membersPresent ? membersCount : null,
    sections: memberSections,
    problem: membersProblem,
    doubts: memberDoubts,
  };
  // The names, bound BESIDE the record (`MEMBERS_BINDINGS`): only for a list
  // this reader vouches for, with the count it measured.
  if (membersPresent && Array.isArray(membersEntries) && membersEntries.length === membersCount) {
    const entries = membersEntries.map((e) => ({ folder: e.folder, aliases: [...e.aliases] }));
    MEMBERS_BINDINGS.set(members, freezeDeep({ digest: typedMembersDigest(entries), entries }));
  }

  // --- the kind -------------------------------------------------------------
  // A frontmatter is held to the header grammar when it holds, when it
  // mentions our type, or when a convention heading sits under it: with a
  // frontmatter there is no fourth case in which the file is a candidate —
  // except the legacy scaffold frontmatter, read as if it were not there.
  const bare = !read.frontmatter || read.legacyScaffold === true;
  const held = !bare && (read.claims || certain.length > 0);
  const problems = held ? [...read.problems] : [];
  if (held && refused) problems.push({ code: 'body-out-of-profile', line: refused.line });
  let kind;
  if (held) {
    kind = problems.length === 0 ? 'managed' : 'invalid-header';
  } else if (bare && certain.length > 0) {
    kind = 'legacy-candidate';
  } else if (!refused && occurrences.length === 0 && scaffolds.some((s) => typeof s?.text === 'string' && comparable(s.text) === comparable(text))) {
    kind = 'scaffold';
  } else {
    kind = 'foreign';
  }

  return {
    kind,
    header: { present: held, schema: held ? read.schema : null, problems },
    profile: {
      inProfile: refused === null,
      feature: refused?.feature ?? null,
      line: refused?.line ?? null,
      ...(Number.isInteger(refused?.limit) ? { limit: refused.limit, measured: refused.measured } : {}),
    },
    occurrences,
    enabledIds,
    languages,
    typedConfig: { members },
    unknownSections,
    retiredUnmapped,
  };
}

/** `ids` in the order the catalogue offers them; an id it does not offer goes last, as met. */
function inCatalogueOrder(ids, entries) {
  const order = entries.filter((e) => e.retired !== true).map((e) => e.id);
  const have = new Set(ids);
  return [...order.filter((id) => have.has(id)), ...ids.filter((id) => !order.includes(id))];
}

// ---------------------------------------------------------------------------
// 1d. One vault
// ---------------------------------------------------------------------------

const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * A digest as it travels in a description: the three fields, each held to
 * what it may be, or null. A digest that is not a sha256 in hex, or does not
 * say what it is a digest OF, identifies nothing — and a description must not
 * carry whatever string an observation put there.
 */
function cleanDigest(digest) {
  if (!digest || typeof digest !== 'object') return null;
  if (digest.algorithm !== 'sha256' || (digest.domain !== 'bytes' && digest.domain !== 'text')) return null;
  if (typeof digest.value !== 'string' || !SHA256_HEX.test(digest.value)) return null;
  return { algorithm: 'sha256', domain: digest.domain, value: digest.value };
}

/**
 * The state an observation really supports. Anything that is not a known
 * state, and a PRESENT observation that carries no text, is downgraded —
 * never upgraded: an observation this code cannot read must not end up as a
 * confirmed absence or as an empty file.
 */
/**
 * Every error code an observation may carry that a description passes on
 * (`sources[].errorCode`): the disk adapter's and the REST adapter's, as
 * `conventions-observe.mjs` declares them (its tests check the inclusion).
 */
export const OBSERVATION_ERROR_CODES = Object.freeze([
  // disk
  'invalid-path', 'root-unreadable', 'root-unstable', 'symlink', 'hard-link', 'not-regular-file',
  'outside-root', 'io-error', 'not-utf8', 'parent-not-directory',
  // REST
  'not-found', 'http-error', 'network-error', 'not-text', 'unknown', 'listing-unavailable', 'listing-contradicts', 'read-not-authoritative',
]);

function stateOf(observation) {
  if (!observation || !OBSERVATION_STATES.has(observation.state)) return OBSERVATION.UNKNOWN;
  if (observation.state === OBSERVATION.PRESENT && typeof observation.content !== 'string') return OBSERVATION.MALFORMED;
  return observation.state;
}

const DIGEST_KEYS = ['algorithm', 'domain', 'value'];

/**
 * An observation's digest, held to its shape EXACTLY: `{ ok: true, digest }`
 * — `digest` null when the observation carries none — or `{ ok: false }` for
 * anything else that sits where a digest goes (fourth review: `value: "xxx"`,
 * a wrong length, an unknown algorithm or domain were silently discarded, and
 * the source read as if undigested). Reads a SNAPSHOT (`plainSnapshot`).
 */
function readDigest(digest) {
  if (digest === undefined || digest === null) return { ok: true, digest: null };
  if (typeof digest !== 'object' || Array.isArray(digest)) return { ok: false };
  const keys = Object.keys(digest);
  if (keys.length !== DIGEST_KEYS.length || !DIGEST_KEYS.every((k) => keys.includes(k))) return { ok: false };
  const clean = cleanDigest(digest);
  return clean === null ? { ok: false } : { ok: true, digest: clean };
}

/**
 * Does a backup the caller listed carry only what can be checked? A backup is
 * counted by its path and never read; but one that carries a digest must
 * carry the content it is the digest of, and the digest must hold for it in
 * its own domain (fifth review: "every digest supplied anywhere"). A digest
 * with nothing to verify it against, one that does not hold, a content that
 * is not text: the item is MALFORMED — not counted, like any item that is not
 * a backup's.
 */
function backupHolds(b) {
  const hasContent = Object.hasOwn(b, 'content');
  if (hasContent && typeof b.content !== 'string') return false;
  if (!Object.hasOwn(b, 'digest')) return true;
  const read = readDigest(b.digest);
  return read.ok && read.digest !== null && hasContent && verifyObservedDigest(read.digest, b.content);
}

/**
 * ONE OBSERVATION as this module reads it, from a SNAPSHOT: a fresh object of
 * the fields it may carry — or MALFORMED when its parts contradict each other.
 * A contradictory observation is not read on the strength of either half
 * (fourth review: a canonical path observed ABSENT while it carried occupied
 * content and its digest let a plan create over that file):
 *
 *   - a state that is not one of `OBSERVATION`, or none;
 *   - a digest that is not one (`readDigest`);
 *   - a content on anything but PRESENT, or a content that is not text;
 *   - a digest on anything but PRESENT or MALFORMED (a disk read that was not
 *     UTF-8 is MALFORMED and keeps the digest of its bytes);
 *   - a digest that does not hold, in its own domain, for the content beside
 *     it (`verifyObservedDigest`), on either list;
 *   - on the source list, PRESENT without a content. A HOST observation that
 *     says only "present" is not a contradiction: host files are probed, not
 *     read.
 *
 * A contradictory observation keeps its path and kind, and nothing else.
 * An entry with no path is no observation (null).
 */
function normaliseObservation(o, channel) {
  if (o === null || typeof o !== 'object' || Array.isArray(o) || typeof o.path !== 'string') return null;
  const out = { path: o.path, ...(o.kind !== undefined && { kind: o.kind }) };
  const state = OBSERVATION_STATES.has(o.state) ? o.state : null;
  const read = readDigest(o.digest);
  const hasContent = Object.hasOwn(o, 'content');
  const contradicts = state === null
    || !read.ok
    || (hasContent && (state !== OBSERVATION.PRESENT || typeof o.content !== 'string'))
    || (read.digest !== null && state !== OBSERVATION.PRESENT && state !== OBSERVATION.MALFORMED)
    || (channel === 'source' && state === OBSERVATION.PRESENT && !hasContent)
    // A digest is verified against the content it travels with, in its own
    // domain — on EITHER list (fifth review: a host observation with the
    // source's content and a bytes digest of another file was believed).
    || (hasContent && read.digest !== null && !verifyObservedDigest(read.digest, o.content));
  if (contradicts) return { ...out, state: OBSERVATION.MALFORMED };
  return {
    ...out,
    state,
    ...(hasContent && { content: o.content }),
    ...(read.digest !== null && { digest: read.digest }),
    ...(o.error !== undefined && { error: o.error }),
  };
}

/** `value` with every object's keys sorted, so that one content has one JSON. */
function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalJson(value[key]);
    return out;
  }
  return value === undefined ? null : value;
}

/**
 * A path as two spellings of one directory entry compare: one separator, one
 * Unicode form, ONE CASE. Always folded: the vaults this serves sit on
 * Windows volumes and SMB shares, where `CLAUDE.md` and `claude.md` are one
 * file. On a store that does tell them apart, folding can only turn two
 * agreeing observations of two files into a conflict — which costs a second
 * look, and never a wrong answer.
 */
const foldPath = (p) => p.replace(/\\/g, '/').normalize('NFC').toLowerCase();

/**
 * ONE verdict per directory entry, from EVERYTHING that was observed of it.
 *
 * The first version kept the FIRST observation of a path and dropped the
 * rest: four ABSENT then one UNKNOWN for the canonical path described a
 * complete vault, and the same five in the other order an incomplete one.
 * The second compared the observations of one path — inside one list, and by
 * exact spelling. A review then handed in every source path ABSENT and, on
 * the other list, `CLAUDE.md` PRESENT: the source list won, in silence, and
 * the vault was complete, empty and mergeable.
 *
 * So the two lists are reconciled TOGETHER, by folded path:
 *
 *   agreement     every observation of the entry gives the same state; every
 *                 one that carries a content, the same content; every one
 *                 that carries a digest of one domain, the same digest —
 *                 whichever list it came on. A host observation that says
 *                 only "present" is compatible with a source that was read.
 *   anything else NOBODY is believed: the entry is UNKNOWN. Not the worse
 *                 answer, not the first, not the list that looked harder — a
 *                 caller that reports a file both present and absent has not
 *                 observed it.
 *
 * A directory entry (`.clinerules` as a directory of rules) is another
 * question than the file of the same name, and has its own key.
 *
 * The outcome does not depend on the order, nor on which list said what.
 *
 * Every observation is first read by `normaliseObservation`: a contradictory
 * one is MALFORMED before it is compared with anything.
 *
 * @returns {Map<string, {conflict: boolean, state: string|null, source: object|null}>}
 *   by key (`file` or `directory`, a tab, the folded path). `source` is the
 *   normalised observation of the source list, when there is one and nothing
 *   conflicts.
 */
function reconcileObservations(observations, hostObservations) {
  const entries = new Map();
  const add = (given, channel) => {
    const o = normaliseObservation(given, channel);
    if (o === null) return;
    const key = `${channel === 'host' && o.kind === 'directory' ? 'directory' : 'file'}\t${foldPath(o.path)}`;
    let entry = entries.get(key);
    if (!entry) {
      entry = {
        states: new Set(), fingerprints: new Set(), contents: new Set(), digests: { bytes: new Set(), text: new Set() }, unreadable: false, source: null,
      };
      entries.set(key, entry);
    }
    entry.states.add(OBSERVATION_STATES.has(o.state) ? o.state : OBSERVATION.UNKNOWN);
    // What each observation says the file HOLDS, from either list: two
    // contents, or two digests of one domain, are two files.
    if (typeof o.content === 'string') entry.contents.add(o.content);
    const digest = cleanDigest(o.digest);
    if (digest) entry.digests[digest.domain].add(digest.value);
    if (channel !== 'source') return;
    try {
      entry.fingerprints.add(JSON.stringify(canonicalJson({
        state: o.state ?? null,
        content: typeof o.content === 'string' ? o.content : null,
        digest: o.digest ?? null,
      })));
    } catch {
      entry.unreadable = true;
    }
    entry.source ??= o;
  };
  for (const o of Array.isArray(observations) ? observations : []) add(o, 'source');
  for (const o of Array.isArray(hostObservations) ? hostObservations : []) add(o, 'host');

  const out = new Map();
  for (const [key, entry] of entries) {
    // Every digest of the entry, from either list — one that came WITHOUT a
    // content included — must hold for the entry's content, in its own
    // domain: a host's bytes digest of another file beside the source's text
    // is two files, not one observed twice.
    const [content] = entry.contents;
    const unverified = entry.contents.size === 1 && ['bytes', 'text'].some((domain) => [...entry.digests[domain]]
      .some((value) => !verifyObservedDigest({ algorithm: 'sha256', domain, value }, content)));
    const conflict = entry.unreadable || unverified || entry.states.size > 1 || entry.fingerprints.size > 1
      || entry.contents.size > 1 || entry.digests.bytes.size > 1 || entry.digests.text.size > 1;
    out.set(key, {
      conflict,
      state: conflict ? OBSERVATION.UNKNOWN : [...entry.states][0],
      source: conflict ? null : entry.source,
    });
  }
  return out;
}

/** The kinds a merge reads from. */
const MERGEABLE_KINDS = new Set(['managed', 'legacy-candidate']);

/**
 * Describe ONE vault from what was observed of it.
 *
 * @param {object} input
 * @param {Array<{path: string, state: string, content?: string, digest?: object, error?: object}>} input.observations
 *   one per path of `SOURCE_PRECEDENCE`. A path with no observation is
 *   UNKNOWN — "nobody looked" — and never ABSENT. A path observed twice with
 *   two answers is UNKNOWN as well — whichever list each answer came on, and
 *   whatever the case of its spelling (see `reconcileObservations`). An
 *   observation whose parts contradict each other — ABSENT with a content or
 *   a digest, PRESENT without a content, a state or a digest that is not one
 *   — is MALFORMED (`normaliseObservation`). The lists are read through
 *   `plainSnapshot`: a list that is not plain data observes nothing.
 * @param {Array<{path: string, kind?: 'file'|'directory', state: string}>} [input.hostObservations]
 *   what was observed of `HOST_INSTRUCTION_PATHS`. `kind` tells the two
 *   `.clinerules` entries apart; without it an observation is a file's. An
 *   observation here that contradicts one of `observations` makes that
 *   SOURCE unknown, and the vault incomplete.
 * @param {Array<{path: string}>} [input.backups] backup files seen beside the
 *   sources. COUNTED, never read as a source: a backup is the history of a
 *   file, and reading one as the vault's rules is the 2026-09-26
 *   misdiagnosis. The description gives a count per directory of
 *   `BACKUP_DIRECTORIES` and nothing else; a file whose name is not a
 *   backup's, or that sits in any other directory, is not counted.
 * @param {Array|{catalogue: Array}} input.catalogue
 * @param {Record<string, string>} [input.snippets]
 * @param {Array<{name: string, text: string}>} [input.scaffolds]
 *
 * `status`, FIRST MATCH WINS:
 *
 *   incomplete          a source path is neither PRESENT nor ABSENT. Nothing
 *                       else can be said about a vault half seen.
 *   canonical-occupied  the canonical path holds a file that is not a
 *                       conventions file of ours (foreign, a header that does
 *                       not hold, or an untouched scaffold). Later phases
 *                       must refuse to write there.
 *   mixed               a managed canonical file AND another source still to
 *                       be merged into it
 *   canonical           a managed canonical file, alone
 *   legacy-multiple     no managed canonical file, two or more sources
 *   legacy-single       no managed canonical file, one source
 *   none                no source at all
 *
 * The description carries no document text and no error text: a source is its
 * path, its state, its digest and its classification (see
 * `classifyConventionsDocument`). `library.snippetDigests` identifies the
 * library texts the classification compared against — the repository's own,
 * not the vault's — so that a plan can say which library it was made with.
 */
export function describeVaultConventions(input = {}) {
  // READ ONCE, AS DATA. Every field of the input from its own data descriptor,
  // each value — the three lists a caller assembles AND the library (catalogue,
  // snippets, scaffolds: fifth review, a throwing proxy escaped for all three)
  // — as a PLAIN SNAPSHOT: all later code reads the copies, so nothing a
  // getter, an iterator or a proxy would answer can differ between two reads,
  // and nothing reads an original. 6/6 fields. Each copy GIVEN is then held to
  // its SHAPE (sixth review: a stripped exotic copies as `{}`, so `{}` must
  // mean nothing): observations a list of `{path, state, …}`, backups a list,
  // the catalogue and the snippets non-empty and well formed, the scaffolds a
  // list of `{name, text}`. Any of them unreadable or shapeless: nothing was
  // observed — every source path is UNKNOWN, and the vault incomplete.
  const FIELDS = ['observations', 'hostObservations', 'backups', 'catalogue', 'snippets', 'scaffolds'];
  const SHAPES = [observationsShapeHold, observationsShapeHold, Array.isArray, catalogueShapeHolds, snippetsShapeHolds, scaffoldsShapeHolds];
  const copies = FIELDS.map((name, i) => {
    const field = ownDataField(input, name);
    if (!field.ok || field.value === undefined) return field;
    const copy = plainSnapshot(field.value);
    return copy.ok && SHAPES[i](copy.value) ? copy : { ok: false };
  });
  const readable = copies.every((c) => c.ok);
  const [observations, hostObservations, backups, catalogue, snippets, scaffolds] = readable
    ? copies.map((c) => c.value)
    : [[], undefined, [], undefined, undefined, undefined];

  const hostSupplied = Array.isArray(hostObservations);
  const reconciled = reconcileObservations(observations, hostSupplied ? hostObservations : []);

  const evidence = [];
  const sources = SOURCE_PRECEDENCE.map((path) => {
    const entry = reconciled.get(`file\t${foldPath(path)}`);
    // Contradicted evidence is no evidence; and an entry only the host list
    // observed was probed, not read: as a SOURCE nobody looked at it.
    const observation = entry?.source ?? undefined;
    let state = stateOf(observation);
    let digest = observation?.digest ?? null;
    // THE DIGEST IS BOUND TO THE CONTENT: a digest that does not hold for the
    // text it came with is two observations of two files — the source is
    // MALFORMED, never read on the strength of either.
    if (state === OBSERVATION.PRESENT && digest !== null && !verifyObservedDigest(digest, observation.content)) {
      state = OBSERVATION.MALFORMED;
      digest = null;
    }
    const classification = state === OBSERVATION.PRESENT
      ? classifyConventionsDocument(observation.content, catalogue, { snippets, scaffolds })
      : null;
    const typedMembers = classification ? membersEntriesOf(classification.typedConfig.members) : null;
    evidence.push({
      path,
      textSha256: state === OBSERVATION.PRESENT ? sha256(observation.content) : null,
      observedDigest: state === OBSERVATION.PRESENT && digest !== null ? { ...digest, verified: true } : null,
      typedMembers,
      // Per occurrence, in the classification's order: the digest of the
      // section's COMPARABLE form under its ORIGINAL id (`comparableSectionDigest`),
      // null for an uncertain one. PRIVATE evidence, never in the description:
      // the public output stays what it was. The adoption policy looks it up
      // in the text history; nothing else reads it.
      sectionDigests: classification
        ? classification.occurrences.map((o) => (o.uncertain ? null : comparableSectionDigest(o.id, observation.content.slice(o.start, o.end))))
        : null,
    });
    return {
      path,
      role: path === CANONICAL_CONVENTIONS_PATH ? 'canonical' : 'legacy',
      state,
      digest,
      // The adapter's error code, when it is one of the closed list — never
      // a word the vault or an upstream wrote.
      errorCode: state !== OBSERVATION.PRESENT && OBSERVATION_ERROR_CODES.includes(observation?.error?.code) ? observation.error.code : null,
      classification,
    };
  });

  const { complete, managed, candidates, scaffolds: scaffoldPaths, foreign, invalid, status } = summariseSources(sources);

  // --- what agent hosts load by themselves ----------------------------------
  const sourceByPath = new Map(sources.map((s) => [s.path, s]));
  const ROUTER_KINDS = new Set(['managed', 'legacy-candidate', 'scaffold']);
  const hostInstructionFiles = HOST_INSTRUCTION_PATHS.map((entry) => {
    const observed = reconciled.get(`${entry.kind}\t${foldPath(entry.path)}`);
    const source = entry.kind === 'file' ? sourceByPath.get(entry.path) : undefined;
    let state = observed ? observed.state : OBSERVATION.UNKNOWN;
    // A host file that is also a source path was observed as a source: where
    // the two lists agree, the source's state is the one that was checked
    // against a content (a PRESENT without text is MALFORMED there).
    if (source && observed && !observed.conflict && source.state !== OBSERVATION.UNKNOWN) state = source.state;
    return {
      path: entry.path,
      kind: entry.kind,
      state,
      hosts: [...entry.hosts],
      // Ours only when the STRUCTURE says so. A `CLAUDE.md` that is foreign is
      // on this list with `false`: a host loads it, and the router leaves it.
      managedByRouter: Boolean(source && ROUTER_KINDS.has(source.classification?.kind)),
    };
  });

  const hiddenUnknown = hostInstructionFiles
    .filter((h) => h.path.startsWith('.') && h.state === OBSERVATION.UNKNOWN);
  const hiddenPathsObserved = hostSupplied && hiddenUnknown.length === 0;
  let note = null;
  if (!hostSupplied) {
    note = 'No host-instruction path was observed, so whether this vault holds hidden agent rule files is unknown, not "none".';
  } else if (hiddenUnknown.length > 0) {
    note = `${hiddenUnknown.length}/${hostInstructionFiles.filter((h) => h.path.startsWith('.')).length} hidden host-instruction paths were not observed, so whether this vault holds them is unknown, not "none".`;
  }

  // The library texts, by digest — of the EXACT text handed in, the one a
  // writer will put in a file. Not of the text as two copies are compared for
  // drift (`comparable`): that drops trailing spaces, and two trailing spaces
  // are a line break in Markdown. Two libraries that render differently must
  // not share an identity. Keyed by catalogue id only: a key the catalogue
  // does not know is nobody's snippet.
  const snippetDigests = {};
  if (snippets && typeof snippets === 'object') {
    for (const entry of catalogueEntries(catalogue)) {
      if (entry.retired !== true && typeof snippets[entry.id] === 'string') snippetDigests[entry.id] = sha256(snippets[entry.id]);
    }
  }

  // Backups: HOW MANY, beside which source. Not their paths — a backup's name
  // and the folder it was found in are whatever somebody typed. One is
  // counted when it sits in a source's directory AND is named after a source
  // of that directory (`CLAUDE.md.bak-…`): the backup of any other file is
  // not a conventions backup.
  const backupCounts = Object.fromEntries(BACKUP_DIRECTORIES.map((dir) => [dir, 0]));
  for (const b of Array.isArray(backups) ? backups : []) {
    if (!b || typeof b !== 'object' || typeof b.path !== 'string' || !backupHolds(b)) continue;
    const segments = b.path.replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.');
    const name = segments.pop();
    if (typeof name !== 'string' || !isBackupName(name)) continue;
    const beside = SOURCE_PRECEDENCE.find((source) => {
      const cut = source.lastIndexOf('/');
      const dir = cut === -1 ? '' : source.slice(0, cut);
      return foldPath(dir) === foldPath(segments.join('/')) && foldPath(name).startsWith(`${foldPath(source.slice(cut + 1))}.`);
    });
    if (beside !== undefined) backupCounts[beside.includes('/') ? beside.slice(0, beside.lastIndexOf('/')) : '.'] += 1;
  }

  return brand({
    complete,
    sources,
    managed,
    candidates,
    scaffolds: scaffoldPaths,
    foreign,
    invalid,
    hostInstructionFiles,
    status,
    coverage: { hiddenPathsObserved, note },
    library: { snippetDigests },
    backups: backupCounts,
  }, { derived: false, from: null, sources: evidence, catalogueIdentity: catalogue === undefined ? null : catalogueIdentity(catalogue) });
}

/** Freeze a description and its evidence, deeply, and register the pair. */
function brand(description, evidence) {
  freezeDeep(description);
  DESCRIPTION_BINDINGS.set(description, freezeDeep(evidence));
  return description;
}

/**
 * What a description's sources add up to: completeness, the paths of each
 * kind and the `status` (`describeVaultConventions` documents it). One
 * function for an observed description and a derived one.
 */
function summariseSources(sources) {
  const complete = sources.every((s) => s.state === OBSERVATION.PRESENT || s.state === OBSERVATION.ABSENT);
  const ofKind = (kind) => sources.filter((s) => s.classification?.kind === kind).map((s) => s.path);
  const canonical = sources[0];
  const canonicalKind = canonical.classification?.kind ?? null;
  const canonicalManaged = canonicalKind === 'managed';
  const others = sources.filter((s) => s !== canonical && MERGEABLE_KINDS.has(s.classification?.kind));
  // A file of ours WITHOUT its header sitting at the canonical path is a
  // source like any other: it is read, and a later phase gives it its header.
  const mergeable = sources.filter((s) => MERGEABLE_KINDS.has(s.classification?.kind));

  let status;
  if (!complete) status = 'incomplete';
  else if (canonical.state === OBSERVATION.PRESENT && !MERGEABLE_KINDS.has(canonicalKind)) status = 'canonical-occupied';
  else if (canonicalManaged) status = others.length > 0 ? 'mixed' : 'canonical';
  else if (mergeable.length > 1) status = 'legacy-multiple';
  else if (mergeable.length === 1) status = 'legacy-single';
  else status = 'none';
  return {
    complete,
    managed: ofKind('managed'),
    candidates: ofKind('legacy-candidate'),
    scaffolds: ofKind('scaffold'),
    foreign: ofKind('foreign'),
    invalid: ofKind('invalid-header'),
    status,
  };
}

/**
 * A GENUINE description of the same observation with some source paths read
 * as ABSENT — for a consumer that must plan from fewer sources than were
 * observed (a source ignored, a selection served) without building a
 * description by hand. Built here, from the frozen original, and branded
 * `derived`: it is not an observation of a vault, and a consumer that needs
 * one (`descriptionEvidence(...).derived === false`) refuses it.
 *
 * @param {object} description a genuine description
 * @param {{absentPaths: string[]}} options source paths (of `SOURCE_PRECEDENCE`) to read as ABSENT
 * @returns the derived description, or null when `description` is not
 *   genuine or a path is not a source path
 */
export function deriveDescription(description, options) {
  const evidence = descriptionEvidence(description);
  if (evidence === null) return null;
  // READ ONCE, AS DATA, like every other caller input.
  const field = ownDataField(options, 'absentPaths');
  const copy = field.ok && field.value !== undefined ? plainSnapshot(field.value) : { ok: false };
  const absentPaths = copy.ok ? copy.value : null;
  if (!Array.isArray(absentPaths) || !absentPaths.every((p) => SOURCE_PRECEDENCE.includes(p))) return null;
  const absent = new Set(absentPaths);
  const sources = description.sources.map((s) => (absent.has(s.path) && s.state === OBSERVATION.PRESENT
    ? { path: s.path, role: s.role, state: OBSERVATION.ABSENT, digest: null, errorCode: null, classification: null }
    : s));
  const sourceEvidence = evidence.sources.map((e) => (absent.has(e.path) && description.sources.find((s) => s.path === e.path).state === OBSERVATION.PRESENT
    ? { path: e.path, textSha256: null, observedDigest: null, typedMembers: null, sectionDigests: null }
    : e));
  return brand({ ...description, sources, ...summariseSources(sources) }, {
    derived: true, from: description, sources: sourceEvidence, catalogueIdentity: evidence.catalogueIdentity,
  });
}

// ---------------------------------------------------------------------------
// 1e. The merge plan
// ---------------------------------------------------------------------------

/** Every reason a plan is not feasible. A plan is returned either way. */
export const MERGE_BLOCKERS = Object.freeze([
  'incomplete-observation',
  'canonical-occupied',
  'canonical-parent-unusable',
  'invalid-header',
  'missing-digest',
  'uncertain-occurrence',
  'retired-unmapped',
  'members-duplicate',
  'members-conflict',
  'members-uncertain',
  'missing-library-snippet',
]);

/**
 * The format of `planDigest`. Part of what is hashed: a digest of one format
 * is never one of another. `v3` because the library texts are now identified
 * by the digest of their exact text (`v2` hashed them with their trailing
 * spaces removed): the same plan does not hash to what it did.
 */
export const PLAN_DIGEST_VERSION = 'v3';

/**
 * Refuse anything that is not PLAIN JSON: null, a boolean, a string, a finite
 * number, an array of those, an object literal of those.
 *
 * `JSON.stringify` does not refuse the rest — it REWRITES it, quietly: a Map
 * and a Set become `{}` whatever they hold, `undefined` vanishes from an
 * object and becomes `null` in an array, `NaN` becomes `null`, a Date becomes
 * a string. Each of those is two different plans with one digest. A digest
 * that identifies a plan has to be computed from a value that has exactly one
 * JSON, or not at all.
 *
 * The errors name the KIND of what was refused and never its content.
 */
function assertPlainJson(value, depth = 0) {
  if (depth > 32) throw new TypeError('computePlanDigest: the plan is nested too deeply to be plain JSON');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('computePlanDigest: the plan holds a number that is not finite');
    return;
  }
  if (typeof value !== 'object') throw new TypeError(`computePlanDigest: the plan holds a value of type ${typeof value}`);
  if (Array.isArray(value)) {
    // By index, not `for…of` over entries only: a hole is an `undefined`.
    for (let i = 0; i < value.length; i += 1) assertPlainJson(value[i], depth + 1);
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError('computePlanDigest: the plan holds an object that is not a plain object');
  if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError('computePlanDigest: the plan holds a symbol key');
  for (const key of Object.keys(value)) assertPlainJson(value[key], depth + 1);
}

/** A field of the plan that must be a list — an absent or mistyped one is not an empty one. */
function listField(plan, name) {
  if (!Array.isArray(plan[name])) throw new TypeError(`computePlanDigest: the plan's ${name} is not a list`);
  return plan[name];
}
function objectField(plan, name) {
  if (plan[name] === null || typeof plan[name] !== 'object' || Array.isArray(plan[name])) {
    throw new TypeError(`computePlanDigest: the plan's ${name} is not an object`);
  }
  return plan[name];
}

/**
 * The digest that IDENTIFIES a plan — recomputable from the plan alone, so
 * that a later phase can check, before it acts, that the plan it holds is the
 * plan that was agreed.
 *
 * WHAT IS HASHED, and each is there because leaving it out let two different
 * plans share a digest (an adversarial review produced three):
 *
 *   catalogueVersion   which library
 *   observed           EVERY source path with its state, kind and digest — an
 *                      absent file, an unread one and somebody else's file at
 *                      the canonical path are three situations
 *   enabledIds         the union
 *   languages          the value, whether it is unresolved, each contribution
 *   members            where they are read from, how many, what is wrong
 *   archive            what would be preserved
 *   untouched          what is left alone, and why
 *   blockers           why it may not run
 *   divergentBodies    which sections differ from the library, by digest
 *   librarySnippets    the library texts of the enabled ids, by the digest of
 *                      their EXACT text
 *
 *   feasible, sources  what a later phase reads first: whether it may run, and
 *                      the files it would merge. Both follow from the above;
 *                      they are hashed so that neither can be edited alone
 *
 * NOT hashed: `report` (prose for a human, derived from the above) and the
 * line number of a divergent body (its digest says more).
 *
 * The hashed text is the version, a colon, and the canonical JSON (keys
 * sorted) of those fields.
 *
 * THE INPUT IS VALIDATED, not coerced: the whole plan must be plain JSON
 * (`assertPlainJson`), and each hashed field must be there with its type. A
 * plan that has been through `JSON.parse(JSON.stringify(plan))` is accepted
 * and hashes to the same digest.
 *
 * @param {ReturnType<typeof planConventionsMerge>} plan
 * @returns {string} sha256, hex
 * @throws {TypeError} when the plan is not plain JSON or lacks a hashed field
 */
export function computePlanDigest(plan) {
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) throw new TypeError('computePlanDigest: the plan is not an object');
  assertPlainJson(plan);
  const p = plan;
  const languages = objectField(p, 'languages');
  const members = objectField(p, 'members');
  const payload = canonicalJson({
    catalogueVersion: p.catalogueVersion ?? null,
    feasible: p.feasible === true,
    sources: listField(p, 'sources').map((s) => ({ path: s?.path ?? null, digest: s?.digest ?? null })),
    observed: listField(p, 'observed').map((o) => ({
      path: o?.path ?? null, state: o?.state ?? null, kind: o?.kind ?? null, digest: o?.digest ?? null,
    })),
    enabledIds: listField(p, 'enabledIds'),
    languages: {
      value: languages.value ?? null,
      unresolved: languages.unresolved === true,
      contributions: listField(languages, 'contributions'),
    },
    members: { from: members.from ?? null, count: members.count ?? null, problem: members.problem ?? null },
    archive: listField(p, 'archive'),
    untouched: listField(p, 'untouched'),
    blockers: listField(p, 'blockers'),
    divergentBodies: listField(p, 'divergentBodies').map((d) => ({
      id: d?.id ?? null, path: d?.path ?? null, sectionSha256: d?.sectionSha256 ?? null,
    })),
    librarySnippets: listField(p, 'librarySnippets'),
  });
  return sha256(`${PLAN_DIGEST_VERSION}:${JSON.stringify(payload)}`);
}

const listOf = (value) => (Array.isArray(value) ? value : []);

const copyDigest = (digest) => (digest ? { ...digest } : null);

/**
 * Plan the merge of a vault's conventions sources into one file. NOTHING IS
 * DONE: the plan says what a merge would read, enable, keep and leave alone,
 * and whether it may run at all.
 *
 * @param {ReturnType<typeof describeVaultConventions>} description
 * @param {{catalogue: Array|{catalogue: Array}, catalogueVersion: string}} context
 *   `catalogueVersion` is echoed and hashed: a plan made against one library
 *   is not the plan for another.
 *
 * THE RULES (owner decision D3, then two reviews):
 *
 *   UNION. Every certain occurrence of every managed or candidate source
 *   enables its id; a duplicate counts once; a convention absent from one
 *   file is not switched off by that absence. A file that is foreign, an
 *   untouched scaffold or a header that does not hold contributes NOTHING and
 *   is listed in `untouched`.
 *
 *   LANGUAGES ARE AN ORDERED UNION. Sources in `SOURCE_PRECEDENCE` order,
 *   occurrences in document order, each declared value in its own order, the
 *   first appearance of a code winning. The retired `bilingual` contributes
 *   `fr, en` AFTER every declared value, wherever it sits: it is what an old
 *   switch used to mean, and a vault whose owner later wrote `en` must not
 *   become French-first because the old switch is read first. With the
 *   convention enabled and no usable value anywhere, the value is `null` and
 *   `unresolved` — never an invented `fr`. That does not block: the id stays
 *   enabled and the gap is flagged for the owner.
 *
 *   MEMBERS COME FROM ONE PLACE. The first source, in precedence order, that
 *   holds exactly one Members section nobody doubts. Two sources each holding
 *   one is a conflict and blocks: two lists of people are not merged by a
 *   script. A Members heading in a document out of profile blocks too
 *   (`members-uncertain`) — it is not skipped in favour of another file's
 *   list.
 *
 *   DOUBT BLOCKS. A convention or Members heading in ANY present source that
 *   is out of profile (`uncertain-occurrence`) leaves the plan not feasible
 *   until a human has looked at that file.
 *
 *   A SOURCE IS NAMED BY ITS DIGEST. One that would be merged and carries no
 *   valid digest cannot be identified later: `missing-digest`. And so is what
 *   would be WRITTEN: an enabled convention with no library text handed in
 *   blocks (`missing-library-snippet`).
 *
 * `report` is for a human and quotes no vault text: paths, ids, line numbers
 * and counts only. `planDigest` identifies the plan (`computePlanDigest`).
 */
export function planConventionsMerge(description, { catalogue, catalogueVersion } = {}) {
  const entries = catalogueEntries(catalogue);
  const all = Array.isArray(description?.sources) ? description.sources : [];
  const present = all.filter((s) => s.state === OBSERVATION.PRESENT && s.classification);
  const merging = present.filter((s) => MERGEABLE_KINDS.has(s.classification.kind));
  const blockers = new Set();
  const report = [];

  if (description?.complete !== true) {
    blockers.add('incomplete-observation');
    const unseen = all.filter((s) => s.state !== OBSERVATION.PRESENT && s.state !== OBSERVATION.ABSENT);
    report.push(unseen.length > 0
      ? `Not every source path could be observed (${unseen.map((s) => `${s.path}: ${s.state}`).join(', ')}): a file that could not be read is not an absent file.`
      : 'The description is not complete: no plan can be trusted.');
  }

  const canonical = all.find((s) => s.path === CANONICAL_CONVENTIONS_PATH);
  if (canonical?.state === OBSERVATION.PRESENT && !MERGEABLE_KINDS.has(canonical.classification?.kind)) {
    blockers.add('canonical-occupied');
    report.push(`${CANONICAL_CONVENTIONS_PATH} exists and is not a conventions file of the router (${canonical.classification?.kind ?? 'unreadable'}): it is never overwritten.`);
  }
  if (canonical?.errorCode === 'parent-not-directory') {
    blockers.add('canonical-parent-unusable');
    report.push(`The folder of ${CANONICAL_CONVENTIONS_PATH} is a file: the canonical file cannot be written there until a human moves it.`);
  }

  // --- what is left alone ---------------------------------------------------
  const untouched = present
    .filter((s) => !MERGEABLE_KINDS.has(s.classification.kind))
    .map((s) => ({ path: s.path, reason: s.classification.kind }));
  for (const u of untouched) {
    if (u.reason === 'invalid-header') {
      // It says it is ours and cannot be read as ours. Merging without it
      // would drop whatever it enables, in silence.
      blockers.add('invalid-header');
      report.push(`${u.path} starts with a conventions header that does not hold: it is left untouched, and must be repaired or set aside before a merge.`);
    } else {
      report.push(`${u.path} is left untouched (${u.reason}).`);
    }
  }

  // --- doubt, in any present source ----------------------------------------
  for (const s of present) {
    const doubted = [
      ...s.classification.occurrences.filter((o) => o.uncertain).map((o) => o.line),
      ...listOf(s.classification.typedConfig.members.doubts).filter((d) => d.code === 'out-of-profile').map((d) => d.line),
    ].sort((a, b) => a - b);
    if (doubted.length === 0) continue;
    blockers.add('uncertain-occurrence');
    const profile = s.classification.profile;
    if (profile?.feature === 'document-too-large') {
      report.push(`${s.path} is larger than this reader reads (${profile.measured} characters, limit ${profile.limit}): it was not read at all, so it may hold conventions or a Members section — nothing in it is read until it is made smaller.`);
      continue;
    }
    report.push(`${s.path} is not a document this reader vouches for (${profile?.feature ?? 'out of profile'}, line ${profile?.line ?? '?'}), and it holds ${doubted.length} convention or Members heading(s) (line ${doubted.join(', ')}): nothing in it is read until a human has looked.`);
  }

  // --- the union ------------------------------------------------------------
  const enabled = [];
  const divergentBodies = [];
  for (const s of merging) {
    for (const id of s.classification.enabledIds) if (!enabled.includes(id)) enabled.push(id);
    if (s.classification.retiredUnmapped.length > 0) {
      blockers.add('retired-unmapped');
      report.push(`${s.path} carries retired convention(s) with no successor on record (${s.classification.retiredUnmapped.join(', ')}).`);
    }
    for (const o of s.classification.occurrences) {
      if (!o.uncertain && o.bodyMatchesLibrary === false) {
        divergentBodies.push({ id: o.id, path: s.path, line: o.line, sectionSha256: o.sectionSha256 ?? null });
      }
    }
  }
  const enabledIds = inCatalogueOrder(enabled, entries);

  // --- languages ------------------------------------------------------------
  const contributions = [];
  const explicit = [];
  const fallback = [];
  for (const s of merging) {
    for (const l of s.classification.languages) {
      contributions.push({ path: s.path, line: l.line, source: l.source, value: l.value ? [...l.value] : null, problem: l.problem ?? null });
      if (!Array.isArray(l.value)) continue;
      const into = l.source === 'bilingual' ? fallback : explicit;
      for (const code of l.value) into.push(code);
    }
  }
  const languagesEnabled = enabledIds.includes(LANGUAGES_CONVENTION_ID);
  const ordered = [...new Set([...explicit, ...fallback])];
  const languages = {
    value: languagesEnabled && ordered.length > 0 ? ordered : null,
    unresolved: languagesEnabled && ordered.length === 0,
    contributions,
  };
  if (languages.unresolved) {
    report.push('The languages convention is enabled and no source declares a readable value: the value is left unresolved, for the owner to give.');
  }

  // --- members --------------------------------------------------------------
  const membersOf = (s) => s.classification.typedConfig.members;
  const withMembers = merging.filter((s) => membersOf(s).present);
  const duplicated = merging.filter((s) => membersOf(s).problem === 'duplicate');
  // In ANY present source: a document out of profile is never one of the
  // merged ones, and its Members heading may still be the real list.
  const doubted = present.filter((s) => membersOf(s).problem === 'uncertain');
  const members = {
    from: withMembers[0]?.path ?? null,
    count: withMembers.length > 0 ? membersOf(withMembers[0]).count : null,
    problem: null,
  };
  if (doubted.length > 0) {
    blockers.add('members-uncertain');
    members.problem = 'uncertain';
    report.push(`${doubted.map((s) => `${s.path} (line ${listOf(membersOf(s).doubts).map((d) => d.line).join(', ')})`).join('; ')}: a Members section that is not read — its document is out of profile, or its list is not one block of plain items — and it is neither used nor skipped.`);
  }
  if (duplicated.length > 0) {
    blockers.add('members-duplicate');
    members.problem = 'duplicate';
    report.push(`${duplicated.map((s) => s.path).join(', ')}: more than one Members section in the same file.`);
  }
  if (withMembers.length > 1) {
    blockers.add('members-conflict');
    members.problem = 'conflict';
    report.push(`${withMembers.map((s) => s.path).join(', ')} each hold a Members section: two lists of people are not merged automatically.`);
  }
  if (members.problem === null && withMembers.length === 0 && enabledIds.includes(FAMILY_ROUTING_ID)) {
    members.problem = 'missing';
    report.push(`${FAMILY_ROUTING_ID} is enabled and no source holds a Members section.`);
  }

  // --- what the plan reads, and what it must preserve -----------------------
  const sources = merging.map((s) => ({ path: s.path, digest: copyDigest(s.digest) }));
  const undigested = sources.filter((s) => s.digest === null);
  if (undigested.length > 0) {
    blockers.add('missing-digest');
    report.push(`${undigested.map((s) => s.path).join(', ')}: no valid sha256 digest came with the observation, so the file a merge would read cannot be identified later.`);
  }
  // A managed canonical file that is the only source is already the result:
  // nothing would be rewritten, so nothing needs preserving.
  const nothingToMerge = merging.length === 0
    || (merging.length === 1 && merging[0].path === CANONICAL_CONVENTIONS_PATH && merging[0].classification.kind === 'managed');
  const archive = nothingToMerge ? [] : sources.map((s) => ({ path: s.path, digest: copyDigest(s.digest) }));
  const observed = all.map((s) => ({
    path: s.path, state: s.state, kind: s.classification?.kind ?? null, digest: copyDigest(s.digest),
  }));
  const snippetDigests = description?.library?.snippetDigests ?? {};
  const librarySnippets = enabledIds.map((id) => ({
    id,
    sha256: typeof snippetDigests[id] === 'string' && SHA256_HEX.test(snippetDigests[id]) ? snippetDigests[id] : null,
  }));
  // An enabled convention whose library text was not handed in: the plan
  // could not say WHICH text a writer would put in the file.
  const unidentified = librarySnippets.filter((s) => s.sha256 === null).map((s) => s.id);
  if (unidentified.length > 0) {
    blockers.add('missing-library-snippet');
    report.push(`${unidentified.length}/${librarySnippets.length} enabled convention(s) came with no library text (${unidentified.join(', ')}): the plan cannot identify what a merge would write.`);
  }

  report.unshift(merging.length === 0
    ? 'No conventions source to merge.'
    : `${merging.length} source(s) to read (${sources.map((s) => s.path).join(', ')}); ${enabledIds.length} convention(s) enabled by their union.`);
  if (divergentBodies.length > 0) {
    report.push(`${divergentBodies.length} section(s) differ from the library's text and are kept as written (${divergentBodies.map((d) => `${d.id} in ${d.path}`).join(', ')}).`);
  }

  const blockerList = MERGE_BLOCKERS.filter((b) => blockers.has(b));
  const plan = {
    feasible: blockerList.length === 0,
    blockers: blockerList,
    catalogueVersion: catalogueVersion ?? null,
    observed,
    sources,
    enabledIds,
    languages,
    members,
    divergentBodies,
    archive,
    untouched,
    librarySnippets,
    report,
    planDigestVersion: PLAN_DIGEST_VERSION,
  };
  plan.planDigest = computePlanDigest(plan);
  return plan;
}

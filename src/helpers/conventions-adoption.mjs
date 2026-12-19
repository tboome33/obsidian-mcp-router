/**
 * conventions-adoption — the AUTOMATIC ADOPTION policy (phase 2A, first step):
 * a pure evaluator and the post-adoption source selection. NO WRITER, no I/O:
 * nothing here reads a vault, writes a file or changes what any tool serves.
 *
 * NOT WIRED, ON PURPOSE. No tool imports this module, and none may until the
 * LOCAL APPROVALS ship: the power conventions an adoption leaves inert
 * (`declaredNotApproved`) would otherwise stop being served on adoption, with
 * no way for the owner to turn them back on. Wiring comes after approvals,
 * with an explicit migration of the power conventions vaults already use.
 *
 * THE BOUNDARY. This module trusts no object a caller assembles. A description
 * is read only when `describeVaultConventions` produced it in this process
 * (`descriptionEvidence`): deep-frozen at creation, branded, and bound to its
 * evidence — per source the text digest computed from the content, the
 * observer's digest verified against it, the typed Members its section holds.
 * Anything else — a copy, a clone, a description with one piece swapped, a
 * hand-made occurrence — is ONE closed verdict, `description-unverified`, and
 * never an exception. Every other caller input — the context, the typed
 * Members, the history and its record — is READ ONCE, AS DATA: each option
 * from its own data descriptor, its value through `plainSnapshot`, and all
 * later code reads the copy (fourth review: a custom iterator on a validated
 * list yielded a power id to the code that copied it). A value that is not
 * plain data is a closed verdict. The history and a held record are then
 * checked field by field, and a record is believed only when it is EQUAL to
 * the one re-evaluating the bound description yields.
 *
 * THE GOVERNING INVARIANT (design review, Codex): adoption never increases the
 * authority of vault-authored data. Concretely:
 *
 *   - What is adopted is the OBSERVED CONFIGURATION — the recognised ids, the
 *     declared languages, the Members list as typed values — never a file's
 *     text. The canonical text is GENERATED from the library and those typed
 *     values alone; the sources are left untouched, and adoption grants no
 *     right to modify, move or delete them.
 *   - A recognised id whose text was EDITED BY HAND is not adopted
 *     automatically (Roland, 2026-12-19): generating would replace the
 *     owner's text by the library's, and an edited restriction would vanish.
 *     The rule is POSITIVE: adoption is automatic only when every recognised
 *     section is PROVEN to be library text (`bodyMatchesLibrary === true`);
 *     edited (`divergent-convention-text`), retired (`retired-convention-text`
 *     — no library text exists to prove it against) or not compared, it is
 *     `owner-confirmation-required` with the ids as written (`divergentIds`,
 *     and `retiredIds` with their successors). An adoptable plan therefore
 *     never carries such a body (`diagnostics.divergent` stays, and is
 *     empty). Unknown sections stay where they are, unserved.
 *   - The owner is asked only when NOTHING ELSE closes the vault: a blocker
 *     or a closed state is the verdict alone.
 *   - Conventions that grant POWER (`POWER_CONVENTION_IDS`) are never in the
 *     adopted active set: they are listed as `declaredNotApproved`, inert
 *     until a local approval this module does not implement.
 *   - A header buys nothing: the structural fingerprint holds for a file that
 *     declares our header exactly as for one that does not.
 *   - Languages and Members are typed data, flagged `untrusted`: validation
 *     proves their syntax and that they are the values the source holds,
 *     never an identity or an entitlement.
 *   - A foreign file at a legacy path is ignored for EVERYTHING that decides
 *     adoption — merge blockers, Members, languages — and kept by fingerprint.
 *   - A canonical file the policy did not establish prevents adoption,
 *     whatever its header says.
 *   - Establishment is MONOTONIC (`history.canonicalEstablished`): once set,
 *     legacy sources are never unioned nor preferred again. The canonical file
 *     is served only when it is VERIFIED to be the file the record describes;
 *     missing, changed or unverifiable, it is a closed state — nothing is
 *     served, and nothing is adopted afresh.
 *
 * Everything returned is frozen, deeply. Nothing carries document prose: ids,
 * paths, line numbers, digests, closed codes — plus, in a plan, the generated
 * text (library text and validated typed values only).
 */
import crypto from 'node:crypto';

import {
  CANONICAL_CONVENTIONS_PATH, OBSERVATION, SOURCE_PRECEDENCE,
  catalogueShapeHolds, classifyConventionsDocument, deriveDescription, descriptionEvidence, ownDataField, plainSnapshot, planConventionsMerge, snippetsShapeHolds,
  renderConventionsHeader, typedMembersDigest,
} from './conventions-discovery.mjs';
import { LANGUAGES_CONVENTION_ID, renderLanguagesSection } from './convention-languages.mjs';
import { MEMBERS_SECTION_HEADING, parseMembersSection } from './conventions-members.mjs';

/** The policy this module implements. Bound into every record: a record made under another policy does not hold for this one. */
export const ADOPTION_POLICY_VERSION = 'adoption-v1';

/**
 * Conventions that grant POWER over what an agent does with the vault — never
 * adopted into the active set, whatever a file declares:
 *
 *   auto-enrichment   sets how far an agent saves on its own (`ClaudeAsk`,
 *                     `Hybrid`, `FullAuto`, `off`): a forged declaration would
 *                     switch on automatic writes.
 *   family-routing    routes saves into per-person folders by the Members
 *                     list: a forged declaration plus an injected Members list
 *                     would send a person's notes where the forger chose.
 *
 * THIS LIST IS NOT THE WHOLE STORY, and the module must not be wired on it.
 * Other library conventions also direct actions beyond the page being
 * written: `heading-hierarchy` tells a session to flip the status of the
 * decision it supersedes, `roadmap-discipline` and `log-discipline` to update
 * another page and append to the journal, `wiki-query-first` to make extra
 * reads, `default-vault-health-check` to probe (design review and seventh
 * code review, 2026-12-19). MANDATORY BEFORE WIRING: replace this two-id
 * denylist by a versioned allowlist of explicitly reviewed INERT ids,
 * unclassified ids staying inactive, enforced alike in the fingerprint, the
 * generation, the record validation and the canonical verification. The retired
 * `tribu-routing` is covered: the classification maps it to `family-routing`
 * (`RETIRED_ID_MAP`) before this module sees it.
 */
export const POWER_CONVENTION_IDS = Object.freeze(['auto-enrichment', 'family-routing']);

/**
 * THE STRUCTURAL FINGERPRINT a source needs for AUTOMATIC adoption: at least
 * this many DISTINCT library conventions, each on a certain heading, power
 * ones not counted — whatever header the file declares (a header is a line
 * anybody can paste). One exact heading can be incidental: a project file
 * that pasted one snippet is not the vault's conventions file; the router's
 * own files, as shipped and as measured on the fleet, carry four or more. A
 * source with exactly one is not refused outright: it needs the owner's
 * explicit confirmation (`owner-confirmation-required`), which this module
 * does not take — and which is asked only when no other reason closes the
 * vault (a blocker or a closed state is the verdict alone).
 */
export const LEGACY_FINGERPRINT_MIN_IDS = 2;

/** Why a vault is not adoptable, or what its established state is — a CLOSED list, in reporting order. */
export const ADOPTION_REASONS = Object.freeze([
  'invalid-context',            // no catalogue, catalogue version, policy version or library texts handed in
  'history-malformed',          // the migration history is not one this policy wrote: nothing is decided from it
  'description-unverified',     // the description is not one `describeVaultConventions` produced in this process
  'incomplete-observation',     // a source path is neither PRESENT nor ABSENT
  'source-undigested',          // a present source carries no observer digest: the record could not bind it
  'canonical-present',          // a canonical file exists that this policy did not establish
  'source-out-of-profile',      // a present source is out of the profile this reader vouches for
  'source-invalid-header',      // a present source carries a conventions header that does not hold
  'ambiguous-sources',          // more than one source of ours: which one is the vault's is a human's call
  'no-source',                  // nothing to adopt
  'no-library-identity',        // the source carries no library convention on a certain heading
  'owner-confirmation-required', // adopting is the owner's explicit call: ONE library convention, a section not proven to be library text, or two Languages sections — asked only when no other reason applies
  'divergent-convention-text',  // a recognised convention's text was edited by hand (`divergentIds` lists them): the library text would replace the owner's
  'retired-convention-text',    // a RETIRED convention's section is present: there is no library text to prove it against (`retiredIds` names its successor)
  'languages-ambiguous',        // the source declares Languages more than once: which declaration is the vault's is the owner's call
  'library-mismatch',          // the library texts handed in are not the ones the description was made with
  'no-adoptable-convention',    // every recognised convention is a power one: nothing would be active
  'blocked',                    // the merge plan has blockers (`blockers` lists them)
  'languages-unresolved',       // languages is enabled and no value is readable: the policy never invents one
  'members-unverified',         // a Members section exists and its typed list was not handed in, is not the one the source holds, or does not round-trip
  'generated-not-recognised',   // the generated text does not classify back as exactly the adopted configuration
  'already-established',        // the canonical file was established: adoption never runs again
]);

/** The states of a verdict — a CLOSED list. Only `adoptable` carries a plan; only `established` lets the canonical file be served. */
export const ADOPTION_STATES = Object.freeze([
  'adoptable',
  'not-eligible',
  'history-malformed',
  'description-unverified',
  'established',
  'established-unverified',
  'canonical-missing-after-establishment',
  'canonical-changed',
]);

/** Why a held record is not the one the current evidence yields — a CLOSED list. */
export const RECORD_INVALIDATIONS = Object.freeze([
  'record-malformed',           // not a record of this shape, or a field differs that no code below names
  'source-changed',             // a source path's state, kind, verified text digest or observer digest differs
  'digest-domain-mismatch',     // an observer digest of another domain: re-observe by the same channel
  'catalogue-version',
  'policy-version',
  'recomputed-not-adoptable',   // the current evidence does not yield an adoption plan at all
  'adopted-changed',            // the adopted configuration (ids, languages, Members count) differs
  'merge-plan-changed',         // the merge plan digest differs
  'output-changed',             // an output digest differs
]);

/** Invalidations that a legitimate change of the world explains — a stale record, not a forged one. */
const STALENESS = new Set(['source-changed', 'digest-domain-mismatch', 'catalogue-version', 'policy-version']);

const SHA256_HEX = /^[0-9a-f]{64}$/;
const sha256Text = (text) => crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
const MERGEABLE = new Set(['managed', 'legacy-candidate']);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

/** A plain object: not null, not a list, made by `{}` or `Object.create(null)` — nothing inherited to be read by accident. */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The own ENUMERABLE DATA properties of `value`, when it is a plain object
 * whose keys are all in `allowed` (and, with `required`, all of `allowed`
 * present); null otherwise. An accessor, a non-enumerable or symbol key, or
 * an unexpected key refuses the whole: what validates is exactly what a JSON
 * round trip keeps.
 */
function ownFields(value, allowed, { required = false } = {}) {
  if (!isPlainObject(value)) return null;
  const out = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.includes(key)) return null;
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !('value' in d) || d.enumerable !== true) return null;
    out[key] = d.value;
  }
  if (required && !allowed.every((k) => Object.hasOwn(out, k))) return null;
  return out;
}

/** A digest held to its shape, or null. Never coerced. */
function cleanDigest(digest) {
  if (!digest || typeof digest !== 'object') return null;
  if (digest.algorithm !== 'sha256' || (digest.domain !== 'bytes' && digest.domain !== 'text')) return null;
  if (typeof digest.value !== 'string' || !SHA256_HEX.test(digest.value)) return null;
  return { algorithm: 'sha256', domain: digest.domain, value: digest.value };
}

/** `value` with every object's keys sorted: one content, one JSON. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  return value === undefined ? null : value;
}
const sameJson = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/**
 * The digests of a GENERATED text, one per domain. Both are known exactly: the
 * writer will put the text in the file as UTF-8 with no BOM, so its bytes are
 * the UTF-8 encoding of the text.
 */
function outputDigests(text) {
  return [
    { algorithm: 'sha256', domain: 'text', value: sha256Text(text) },
    { algorithm: 'sha256', domain: 'bytes', value: crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex') },
  ];
}

/** The digest of `list` in `domain`, or null — never one of another domain. */
const sameDomain = (list, domain) => (Array.isArray(list) ? list.map(cleanDigest).find((d) => d && d.domain === domain) ?? null : null);

/** The evidence of a description OBSERVED by `describeVaultConventions` in this process — not a derived one — or null. */
function observedEvidence(description) {
  const evidence = descriptionEvidence(description);
  return evidence !== null && evidence.derived === false ? evidence : null;
}

/**
 * The distinct library ids a source enables on CERTAIN headings — power ones
 * left out: they are the headings a forged file is written for, and adoption
 * never activates them, so they prove nothing about whose file it is.
 */
const certainIds = (source) => new Set(source.classification.occurrences
  .filter((o) => !o.uncertain && typeof o.effectiveId === 'string' && !POWER_CONVENTION_IDS.includes(o.effectiveId))
  .map((o) => o.effectiveId));

/**
 * Does a classification enable, or carry an occurrence of, a POWER convention?
 * The adoption grants none (`declaredNotApproved` lists them, and no local
 * approval exists yet), so a file to SERVE that holds one is not a file this
 * policy generated — whatever a record claims.
 */
const holdsPower = (classification) => classification.enabledIds.some((id) => POWER_CONVENTION_IDS.includes(id))
  || classification.occurrences.some((o) => POWER_CONVENTION_IDS.includes(o?.effectiveId) || POWER_CONVENTION_IDS.includes(o?.id));

/** The Members section the generated text carries, from TYPED entries only. */
function renderMembers(entries) {
  const lines = entries.map((e) => `- ${e.folder}${e.aliases.length > 0 ? `: ${e.aliases.join(', ')}` : ''}`);
  return `## ${MEMBERS_SECTION_HEADING}\n\n${lines.join('\n')}\n`;
}

/**
 * The typed Members list, VERIFIED: it must be a list of `{folder, aliases}`
 * that, rendered, the Members grammar reads back to exactly the same entries,
 * AND whose typed digest is the one the description's evidence binds to the
 * source's own Members section — the same names, not only as many. Anything
 * else is refused whole, and nothing of it is kept.
 */
function verifiedMembers(given, { from, count, bound }) {
  const fields = ownFields(given, ['from', 'entries'], { required: true });
  if (!fields || fields.from !== from || !Array.isArray(fields.entries) || !bound) return null;
  const entries = [];
  for (let i = 0; i < fields.entries.length; i += 1) {
    const e = ownFields(Object.hasOwn(fields.entries, i) ? fields.entries[i] : undefined, ['folder', 'aliases'], { required: true });
    if (!e || typeof e.folder !== 'string' || !Array.isArray(e.aliases) || !e.aliases.every((a) => typeof a === 'string')) return null;
    entries.push({ folder: e.folder, aliases: [...e.aliases] });
  }
  if (entries.length !== count) return null;
  const text = renderMembers(entries);
  let parsed;
  try { parsed = parseMembersSection(text); } catch { return null; }
  if (parsed?.readable !== true || !Array.isArray(parsed.entries) || parsed.entries.length !== entries.length) return null;
  const same = parsed.entries.every((p, i) => p.folder === entries[i].folder
    && p.aliases.length === entries[i].aliases.length && p.aliases.every((a, j) => a === entries[i].aliases[j]));
  if (!same) return null;
  if (typedMembersDigest(entries) !== bound.digest) return null;
  return { entries, text };
}

/** Are `snippets[id]`, for every id, the library texts the description was made with, byte for byte? */
function libraryMatches(ids, snippets, description) {
  const digests = description.library.snippetDigests;
  if (!snippets || typeof snippets !== 'object') return false;
  return ids.every((id) => typeof snippets[id] === 'string' && Object.hasOwn(digests, id) && digests[id] === sha256Text(snippets[id]));
}

/**
 * The generated canonical text: our header, the library's text of each
 * adopted id in catalogue order (languages filled with its typed value), then
 * the typed Members list. Nothing else — no byte of a vault file.
 */
function generate(active, snippets, languagesValue, members) {
  const parts = [renderConventionsHeader()];
  for (const id of active) {
    let text = snippets[id];
    if (typeof text !== 'string') return null;
    if (id === LANGUAGES_CONVENTION_ID) {
      const rendered = renderLanguagesSection(text, languagesValue);
      if (!rendered.ok) return null;
      text = rendered.text;
    }
    parts.push(text.endsWith('\n') ? `${text}\n` : `${text}\n\n`);
  }
  if (members) parts.push(members.text);
  return parts.join('');
}

/**
 * Does the generated text read back as EXACTLY the adopted configuration —
 * `managed`, in profile, the same ids, every body the library's, the same
 * Members count? A self-check of our own output, not a parse of a vault file.
 */
function readsBack(text, catalogue, snippets, active, members) {
  const c = classifyConventionsDocument(text, catalogue, { snippets });
  if (c.kind !== 'managed' || c.profile.inProfile !== true) return false;
  const ids = [...c.enabledIds].sort();
  if (ids.length !== active.length || !ids.every((id, i) => id === [...active].sort()[i])) return false;
  if (!c.occurrences.every((o) => !o.uncertain && o.bodyMatchesLibrary === true)) return false;
  const m = c.typedConfig.members;
  return members ? m.present === true && m.count === members.entries.length : m.present === false && m.sections.length === 0;
}

/**
 * Every source path with its state, kind and digests — the WHOLE source set a
 * record binds, ignored foreign files included. `textSha256` was computed by
 * this process from the content; `observedDigest` is the observer's, VERIFIED
 * by `describeVaultConventions` against that content (`verified: true`) — a
 * digest that did not hold made its source MALFORMED, so an unverified one
 * never reaches a record.
 */
const sourceSet = (description, evidence) => description.sources.map((s, i) => ({
  path: s.path,
  state: s.state,
  kind: s.classification?.kind ?? null,
  textSha256: evidence.sources[i].textSha256,
  observedDigest: evidence.sources[i].observedDigest ? { ...evidence.sources[i].observedDigest } : null,
}));

const RECORD_KEYS = ['policyVersion', 'catalogueVersion', 'sources', 'adopted', 'outputDigests', 'mergePlanDigest'];

/**
 * A held record, held WHOLE to its shape, or null: its keys exactly; both
 * versions; one entry per source path, in order, each PRESENT with a kind and
 * both digests or ABSENT with none, the canonical path ABSENT (adoption only
 * creates); the adopted configuration (ids — no power one —, languages,
 * Members count); and BOTH output digests, text then bytes. The shape only:
 * whether the values are TRUE is `compareRecord`'s question.
 */
function readRecord(record) {
  const r = ownFields(record, RECORD_KEYS, { required: true });
  if (!r) return null;
  if (typeof r.policyVersion !== 'string' || r.policyVersion === '' || typeof r.catalogueVersion !== 'string' || r.catalogueVersion === '') return null;
  if (typeof r.mergePlanDigest !== 'string' || !SHA256_HEX.test(r.mergePlanDigest)) return null;
  if (!Array.isArray(r.sources) || r.sources.length !== SOURCE_PRECEDENCE.length) return null;
  const sources = [];
  for (let i = 0; i < SOURCE_PRECEDENCE.length; i += 1) {
    const s = ownFields(Object.hasOwn(r.sources, i) ? r.sources[i] : undefined, ['path', 'state', 'kind', 'textSha256', 'observedDigest'], { required: true });
    if (!s || s.path !== SOURCE_PRECEDENCE[i]) return null;
    if (s.state === OBSERVATION.PRESENT) {
      const o = ownFields(s.observedDigest, ['algorithm', 'domain', 'value', 'verified'], { required: true });
      const digest = cleanDigest(o);
      if (typeof s.kind !== 'string' || typeof s.textSha256 !== 'string' || !SHA256_HEX.test(s.textSha256) || digest === null || o.verified !== true) return null;
      sources.push({ path: s.path, state: s.state, kind: s.kind, textSha256: s.textSha256, observedDigest: { ...digest, verified: true } });
    } else if (s.state === OBSERVATION.ABSENT) {
      if (s.kind !== null || s.textSha256 !== null || s.observedDigest !== null) return null;
      sources.push({ path: s.path, state: s.state, kind: null, textSha256: null, observedDigest: null });
    } else {
      return null;
    }
  }
  if (sources[0].state !== OBSERVATION.ABSENT) return null;
  const a = ownFields(r.adopted, ['active', 'languages', 'membersCount'], { required: true });
  if (!a || !Array.isArray(a.active) || a.active.length === 0) return null;
  for (let i = 0; i < a.active.length; i += 1) {
    const id = Object.hasOwn(a.active, i) ? a.active[i] : undefined;
    if (typeof id !== 'string' || POWER_CONVENTION_IDS.includes(id) || a.active.indexOf(id) !== i) return null;
  }
  if (a.languages !== null && !(Array.isArray(a.languages) && a.languages.length > 0 && a.languages.every((l, i) => Object.hasOwn(a.languages, i) && typeof l === 'string'))) return null;
  if (a.membersCount !== null && !(Number.isInteger(a.membersCount) && a.membersCount > 0)) return null;
  if (!Array.isArray(r.outputDigests) || r.outputDigests.length !== 2) return null;
  const text = Object.hasOwn(r.outputDigests, 0) ? cleanDigest(ownFields(r.outputDigests[0], ['algorithm', 'domain', 'value'], { required: true })) : null;
  const bytes = Object.hasOwn(r.outputDigests, 1) ? cleanDigest(ownFields(r.outputDigests[1], ['algorithm', 'domain', 'value'], { required: true })) : null;
  if (text?.domain !== 'text' || bytes?.domain !== 'bytes') return null;
  return {
    policyVersion: r.policyVersion,
    catalogueVersion: r.catalogueVersion,
    sources,
    adopted: { active: [...a.active], languages: a.languages ? [...a.languages] : null, membersCount: a.membersCount },
    outputDigests: [text, bytes],
    mergePlanDigest: r.mergePlanDigest,
  };
}

/**
 * Is a held `record` the one the CURRENT evidence yields? `expected` is the
 * record re-evaluating the bound description produces (null when it produces
 * no plan); `sources` the current source set. Every field is compared — each
 * source's state, kind and two digests (an observer digest of another domain
 * is `digest-domain-mismatch`, an answer to re-obtain by the same channel),
 * both versions, the adopted configuration, the merge plan digest and both
 * output digests —, and a difference no code names is `record-malformed`.
 */
function compareRecord(record, expected, { sources, catalogueVersion, policyVersion }) {
  const invalid = new Set();
  const held = readRecord(record);
  if (held === null) {
    invalid.add('record-malformed');
  } else {
    for (let i = 0; i < SOURCE_PRECEDENCE.length; i += 1) {
      const h = held.sources[i];
      const s = sources[i];
      if (h.state !== s.state || h.kind !== s.kind || h.textSha256 !== s.textSha256) { invalid.add('source-changed'); continue; }
      const a = h.observedDigest;
      const b = s.observedDigest;
      if (a === null && b === null) continue;
      if (a === null || b === null) invalid.add('source-changed');
      else if (a.domain !== b.domain) invalid.add('digest-domain-mismatch');
      else if (a.value !== b.value) invalid.add('source-changed');
    }
    if (held.catalogueVersion !== catalogueVersion) invalid.add('catalogue-version');
    if (held.policyVersion !== policyVersion) invalid.add('policy-version');
    const want = expected === null ? null : readRecord(expected);
    if (want === null) {
      invalid.add('recomputed-not-adoptable');
    } else {
      if (!sameJson(held.adopted, want.adopted)) invalid.add('adopted-changed');
      if (held.mergePlanDigest !== want.mergePlanDigest) invalid.add('merge-plan-changed');
      if (!sameJson(held.outputDigests, want.outputDigests)) invalid.add('output-changed');
      if (invalid.size === 0 && !sameJson(held, want)) invalid.add('record-malformed');
    }
  }
  const invalidatedBy = RECORD_INVALIDATIONS.filter((c) => invalid.has(c));
  return { valid: invalidatedBy.length === 0, invalidatedBy };
}

/**
 * The migration history, held to its shape. There are exactly TWO ways to
 * say "not established": leave the option out (or pass `undefined`) — no
 * history at all —, or say it, `{canonicalEstablished: false}`. Any other
 * value must be a plain object whose own enumerable data keys are
 * `canonicalEstablished` — REQUIRED, a real boolean — and, optionally,
 * `record` (a plain object — its content is validated where it is read).
 * Anything else — `{}`, a record without the flag, a string, a list, null,
 * an inherited, computed or non-enumerable flag, an unexpected key — is
 * MALFORMED: `{}` is what an exotic object with a stripped prototype copies
 * as, and it says nothing (sixth review). It reads a SNAPSHOT
 * (`plainSnapshot`): the entry points copy the history before this is
 * called, so every check below sees the values every later read sees.
 */
function readHistory(history) {
  if (history === undefined) return { ok: true, established: false, record: undefined };
  const h = ownFields(history, ['canonicalEstablished', 'record']);
  if (!h) return { ok: false };
  if (!Object.hasOwn(h, 'canonicalEstablished') || typeof h.canonicalEstablished !== 'boolean') return { ok: false };
  if (Object.hasOwn(h, 'record') && !isPlainObject(h.record)) return { ok: false };
  return { ok: true, established: h.canonicalEstablished === true, record: h.record };
}

function verdict(fields) {
  const reasons = ADOPTION_REASONS.filter((r) => fields.reasons.has(r));
  return deepFreeze({
    policyVersion: fields.policyVersion ?? null,
    catalogueVersion: fields.catalogueVersion ?? null,
    state: fields.state,
    eligible: fields.state === 'adoptable',
    reasons,
    blockers: fields.blockers ?? [],
    // The recognised ids, AS WRITTEN, whose text is not proven to be the library's (edited by hand, or retired), when that is what the owner must confirm — ids only.
    divergentIds: fields.divergentIds ?? [],
    // Of those, the retired ones and the id each maps to (`{ id, mapsTo }`).
    retiredIds: fields.retiredIds ?? [],
    plan: fields.plan ?? null,
    recordCheck: fields.recordCheck ?? null,
  });
}

/**
 * THE ADOPTION ITSELF, on a genuine description and its evidence: the
 * reasons, the merge blockers and — when there is none — the plan. Called by
 * `evaluateAdoption` on the observed description, and on the description
 * re-derived after establishment to recompute the record. With
 * `membersFromEvidence`, the typed Members are the ones the evidence binds to
 * the source (a recomputation, not a caller's claim).
 */
function adopt(description, evidence, { catalogue, catalogueVersion, policyVersion, snippets }, givenMembers, { membersFromEvidence = false } = {}) {
  const reasons = new Set();
  if (description.complete !== true) reasons.add('incomplete-observation');
  if (description.sources[0].state === OBSERVATION.PRESENT) reasons.add('canonical-present');

  const present = description.sources.filter((s) => s.state === OBSERVATION.PRESENT);
  const ignored = [];
  description.sources.forEach((s, i) => {
    if (s.state !== OBSERVATION.PRESENT) return;
    const c = s.classification;
    if (evidence.sources[i].observedDigest === null) reasons.add('source-undigested');
    if (c.profile.inProfile !== true) { reasons.add('source-out-of-profile'); return; }
    if (c.kind === 'invalid-header') reasons.add('source-invalid-header');
    if (c.kind === 'foreign' && s.path !== CANONICAL_CONVENTIONS_PATH) {
      ignored.push({ path: s.path, kind: c.kind, textSha256: evidence.sources[i].textSha256, observedDigest: evidence.sources[i].observedDigest ? { ...evidence.sources[i].observedDigest } : null });
    }
  });
  const mergeable = present.filter((s) => MERGEABLE.has(s.classification.kind));
  // One library convention only: the owner's call — asked below, and only if
  // nothing closes the vault first (round 8: it was added before the blockers).
  let singleConvention = false;
  if (mergeable.length === 0) reasons.add('no-source');
  else if (mergeable.length > 1) reasons.add('ambiguous-sources');
  else {
    const n = certainIds(mergeable[0]).size;
    if (n === 0) reasons.add('no-library-identity');
    else if (n < LEGACY_FINGERPRINT_MIN_IDS) singleConvention = true;
  }

  // The merge planner's union, blockers, languages and Members — on a GENUINE
  // description from which the ignored foreign files are absent: nothing in
  // them can veto, add or change anything.
  const merged = ignored.length > 0 ? deriveDescription(description, { absentPaths: ignored.map((g) => g.path) }) : description;
  const mergedEvidence = descriptionEvidence(merged);
  const merge = planConventionsMerge(merged, { catalogue, catalogueVersion });
  if (merge.blockers.length > 0) reasons.add('blocked');

  const powerless = merge.enabledIds.filter((id) => !POWER_CONVENTION_IDS.includes(id));
  if (!libraryMatches(powerless, snippets, description)) reasons.add('library-mismatch');
  if (mergeable.length > 0 && powerless.length === 0) reasons.add('no-adoptable-convention');
  if (merge.languages.unresolved && powerless.includes(LANGUAGES_CONVENTION_ID)) reasons.add('languages-unresolved');

  let members = null;
  const from = merge.members.from;
  if (from !== null || givenMembers !== undefined) {
    const index = from === null ? -1 : SOURCE_PRECEDENCE.indexOf(from);
    const bound = index === -1 ? null : mergedEvidence.sources[index].typedMembers;
    const claim = membersFromEvidence && bound ? { from, entries: bound.entries.map((e) => ({ folder: e.folder, aliases: [...e.aliases] })) } : givenMembers;
    members = from !== null && merge.members.problem === null ? verifiedMembers(claim, { from, count: merge.members.count, bound }) : null;
    if (members === null) reasons.add('members-unverified');
  }

  // WHAT ONLY THE OWNER CAN DECIDE (Roland, 2026-12-19), asked only once
  // NOTHING ELSE closes the vault — every reason above (a blocker, an
  // incomplete observation, an occupied canonical path, two sources, another
  // library, unverified Members, …) wins, and there is nothing to confirm yet
  // (round 8: a single convention was asked for beside a blocker).
  //   - ONE library convention only (`LEGACY_FINGERPRINT_MIN_IDS`).
  //   - A recognised section NOT PROVEN to be the library's text. The rule is
  //     POSITIVE (round 8): adoption is automatic only when EVERY recognised
  //     section of the source has `bodyMatchesLibrary === true` — compared as
  //     `classifyConventionsDocument` compares it: line endings, trailing
  //     whitespace and the languages value do not count; a BOM is removed by
  //     the observer before. Anything else waits for the owner: `false` (the
  //     text was edited by hand: `divergent-convention-text`), and `null` or
  //     absent — a RETIRED id, which has no library text to compare with
  //     (`retired-convention-text`, `retiredIds` names its successor), or a
  //     section nothing compared. Adopting would write the LIBRARY text in
  //     its place, and an owner's "ask first" would be dropped in silence.
  //     Ids only, as written, never the text. The library keeps no older
  //     shipped version of a snippet, so a section copied from one reads as
  //     edited too; and EVERY vault carrying a retired section waits.
  //   - Languages declared MORE THAN ONCE in the source (Dot): the planner
  //     would union them into one declaration nobody wrote.
  let divergentIds = [];
  let retiredIds = [];
  if (reasons.size === 0) {
    const order = (Array.isArray(catalogue) ? catalogue : catalogue.catalogue).map((e) => e.id);
    const byOrder = (a, b) => order.indexOf(a) - order.indexOf(b);
    const unproven = mergeable[0].classification.occurrences.filter((o) => o.bodyMatchesLibrary !== true);
    divergentIds = [...new Set(unproven.map((o) => o.id))].sort(byOrder);
    retiredIds = [...new Set(unproven.filter((o) => o.retired === true).map((o) => o.id))].sort(byOrder)
      .map((id) => ({ id, mapsTo: unproven.find((o) => o.id === id).effectiveId ?? null }));
    if (singleConvention) reasons.add('owner-confirmation-required');
    if (unproven.some((o) => o.retired !== true)) reasons.add('owner-confirmation-required').add('divergent-convention-text');
    if (retiredIds.length > 0) reasons.add('owner-confirmation-required').add('retired-convention-text');
    if (merge.languages.contributions.length > 1) reasons.add('owner-confirmation-required').add('languages-ambiguous');
  }

  if (reasons.size > 0) return { reasons, blockers: merge.blockers, plan: null, divergentIds, retiredIds };

  const languagesValue = powerless.includes(LANGUAGES_CONVENTION_ID) ? merge.languages.value : null;
  const text = generate(powerless, snippets, languagesValue, members);
  if (text === null || !readsBack(text, catalogue, snippets, powerless, members)) {
    reasons.add('generated-not-recognised');
    return { reasons, blockers: merge.blockers, plan: null };
  }

  const output = outputDigests(text);
  const source = mergeable[0];
  return {
    reasons,
    blockers: [],
    plan: {
      // What is adopted: the configuration, never a file.
      active: powerless,
      declaredNotApproved: merge.enabledIds.filter((id) => POWER_CONVENTION_IDS.includes(id)),
      languages: languagesValue ? { value: [...languagesValue], untrusted: true } : null,
      members: members ? { from, entries: members.entries, untrusted: true, authority: 'none' } : null,
      // What stays as it is, and is still said.
      diagnostics: {
        divergent: merge.divergentBodies.map((d) => ({ id: d.id, path: d.path, sectionSha256: d.sectionSha256 })),
        unserved: source.classification.unknownSections.map((u) => ({ path: source.path, line: u.line, level: u.level })),
      },
      // Foreign files at legacy paths: not the vault's conventions, left alone, kept by fingerprint.
      ignored,
      // What a writer would create — and the only thing adoption grants.
      output: { path: CANONICAL_CONVENTIONS_PATH, text, digests: output },
      grants: { create: CANONICAL_CONVENTIONS_PATH, exclusiveCreate: true, modifySources: false },
      record: {
        policyVersion,
        catalogueVersion,
        sources: sourceSet(description, evidence),
        adopted: { active: [...powerless], languages: languagesValue ? [...languagesValue] : null, membersCount: members ? members.entries.length : null },
        outputDigests: output,
        mergePlanDigest: merge.planDigest,
      },
    },
  };
}

/**
 * The standing of an ESTABLISHED vault's canonical file: `established` only
 * when every link of this chain holds —
 *
 *   1. the canonical path is observed PRESENT, and is `managed`;
 *   1b. THE SERVED FILE, ON ITS OWN, holds no power convention
 *      (`holdsPower`): checked before the record is even read, so that no
 *      record — forged, stale, or carrying a staleness exception — can make
 *      a file that enables one servable (fourth review);
 *   2. the record is held to its shape (`readRecord` — no power id adopted);
 *   3. the text digest THIS PROCESS computed from the canonical content is
 *      EQUAL to the record's text output digest (a verified match, whatever
 *      domain the observer measured), and the observer's verified digest, when
 *      of the bytes domain, to the record's bytes one;
 *   4. the text regenerated from the record's adopted configuration, the
 *      library texts the description was made with and the canonical file's
 *      own typed Members has, in BOTH domains, the record's output digests —
 *      and, classified, holds no power convention either: the regenerated
 *      text is checked by what it IS, not only by the record it came from.
 *
 * A link that cannot be checked is `established-unverified`; a file that is
 * not the recorded one is `canonical-changed`; an absent one is
 * `canonical-missing-after-establishment`.
 */
function canonicalStanding(description, evidence, record, { catalogue, snippets }) {
  const canonicalSource = description.sources[0];
  if (canonicalSource.state === OBSERVATION.ABSENT) return 'canonical-missing-after-establishment';
  if (canonicalSource.state !== OBSERVATION.PRESENT) return 'established-unverified';
  if (canonicalSource.classification.kind !== 'managed') return 'canonical-changed';
  if (holdsPower(canonicalSource.classification)) return 'canonical-changed';
  const held = readRecord(record);
  if (held === null) return 'established-unverified';
  const proof = evidence.sources[0];
  if (proof.textSha256 !== sameDomain(held.outputDigests, 'text').value) return 'canonical-changed';
  if (proof.observedDigest?.domain === 'bytes' && proof.observedDigest.value !== sameDomain(held.outputDigests, 'bytes').value) return 'canonical-changed';
  const { active, languages, membersCount } = held.adopted;
  if (!libraryMatches(active, snippets, description)) return 'established-unverified';
  let members = null;
  if (membersCount !== null) {
    if (!proof.typedMembers || proof.typedMembers.entries.length !== membersCount) return 'established-unverified';
    members = { text: renderMembers(proof.typedMembers.entries) };
  }
  const text = generate(active, snippets, active.includes(LANGUAGES_CONVENTION_ID) ? languages : null, members);
  if (text === null) return 'established-unverified';
  if (holdsPower(classifyConventionsDocument(text, catalogue, { snippets }))) return 'established-unverified';
  return sameJson(outputDigests(text), held.outputDigests) ? 'established' : 'established-unverified';
}

/**
 * The established state. Never a plan: once established, nothing is adopted
 * again. The record is compared with the one RE-EVALUATING the evidence yields
 * — the same observation with the canonical path read as ABSENT, as it was
 * when adoption ran. A legacy source edited, a new library or a new policy
 * makes the record STALE (`recordCheck.valid: false`) and never
 * un-establishes the vault; a record that differs while nothing changed is
 * not the record of this vault, and the canonical file is then
 * `established-unverified` — not served.
 */
function establishedVerdict(description, evidence, history, context, base) {
  const reasons = new Set(['already-established']);
  if (description.complete !== true) reasons.add('incomplete-observation');
  let state = canonicalStanding(description, evidence, history.record, context);
  const before = deriveDescription(description, { absentPaths: [CANONICAL_CONVENTIONS_PATH] });
  const beforeEvidence = descriptionEvidence(before);
  const recomputed = adopt(before, beforeEvidence, context, undefined, { membersFromEvidence: true }).plan?.record ?? null;
  const recordCheck = compareRecord(history.record, recomputed, {
    sources: sourceSet(before, beforeEvidence), catalogueVersion: base.catalogueVersion, policyVersion: base.policyVersion,
  });
  if (state === 'established' && !recordCheck.valid && !recordCheck.invalidatedBy.some((c) => STALENESS.has(c))) state = 'established-unverified';
  return verdict({ ...base, state, reasons, recordCheck });
}

/**
 * The context, held to its SHAPE: a catalogue and library texts as the
 * library gives them — non-empty, every entry well formed
 * (`catalogueShapeHolds`, `snippetsShapeHolds`: a shapeless entry refuses the
 * whole, it is not skipped) — and both versions texts. `{}` is no library
 * (sixth review: a stripped exotic copies as `{}`).
 */
function validContext({ catalogue, catalogueVersion, policyVersion, snippets }) {
  return catalogueShapeHolds(catalogue) && typeof catalogueVersion === 'string' && catalogueVersion !== ''
    && typeof policyVersion === 'string' && policyVersion !== '' && snippetsShapeHolds(snippets);
}

/**
 * Evaluate whether a vault's conventions may be adopted AUTOMATICALLY, and if
 * so, the plan of that adoption.
 *
 * A FOREIGN file at a legacy path — classified foreign, in profile — is not
 * the vault's conventions file: it is ignored for everything that decides
 * adoption, reported in `plan.ignored`, its fingerprint kept in the record
 * like every source's, and adoption grants no right over it. Two sources of
 * OURS stay `ambiguous-sources`, whatever the merge planner would make of
 * them: which file is the vault's is the owner's call, and a union would put
 * in the active set ids from a file nobody chose.
 *
 * @param {ReturnType<typeof describeVaultConventions>} description — as
 *   `describeVaultConventions` returned it, in this process; anything else is
 *   `description-unverified`
 * @param {object} context
 * @param {Array|{catalogue: Array}} context.catalogue
 * @param {string} context.catalogueVersion
 * @param {string} [context.policyVersion] defaults to `ADOPTION_POLICY_VERSION`
 * @param {Record<string, string>} context.snippets the library texts, by id —
 *   the ones the description was made with (checked by digest)
 * @param {{from: string, entries: Array<{folder: string, aliases: string[]}>}} [context.members]
 *   the TYPED Members list of the source the description names, when there is
 *   one — re-verified here against the names that source holds, never trusted
 * @param {{canonicalEstablished?: boolean, record?: object}} [context.history]
 *   the shared migration state, kept OUTSIDE the vault. `canonicalEstablished`
 *   is monotonic: this function never returns a plan while it is set. A
 *   malformed history is `history-malformed`: closed.
 * @returns a frozen verdict: `{state, eligible, reasons, blockers, plan, recordCheck}`
 */
export function evaluateAdoption(description, options = {}) {
  return evaluateFrom(description, readOptions(options, OPTION_NAMES));
}

const CONTEXT_NAMES = ['catalogue', 'catalogueVersion', 'policyVersion', 'snippets'];
const OPTION_NAMES = [...CONTEXT_NAMES, 'members', 'history'];

/**
 * A caller's options, READ ONCE, AS DATA: each of `names` from the object's
 * own data descriptor (`ownDataField`), its value copied by `plainSnapshot`.
 * `values` holds the copies (undefined where the caller gave nothing);
 * `unreadable` names every option that was an accessor, sat on an object
 * that is not plain, or is not plain data itself. Nothing is called.
 */
function readOptions(options, names) {
  // No prototype: an option the caller did not give reads as undefined, never through a polluted Object.prototype.
  const values = Object.create(null);
  const unreadable = new Set();
  for (const name of names) {
    const field = ownDataField(options, name);
    if (!field.ok) { unreadable.add(name); continue; }
    if (field.value === undefined) { values[name] = undefined; continue; }
    const copy = plainSnapshot(field.value);
    if (copy.ok) values[name] = copy.value;
    else unreadable.add(name);
  }
  return { values, unreadable };
}

/** `evaluateAdoption` on options already read (`readOptions`): every value here is a private plain copy. */
function evaluateFrom(description, { values, unreadable }) {
  const { catalogue, catalogueVersion, snippets } = values;
  const policyVersion = values.policyVersion === undefined ? ADOPTION_POLICY_VERSION : values.policyVersion;
  const base = { policyVersion, catalogueVersion };
  const context = { catalogue, catalogueVersion, policyVersion, snippets };
  if (CONTEXT_NAMES.some((n) => unreadable.has(n)) || !validContext(context)) {
    return verdict({ ...base, state: 'not-eligible', reasons: new Set(['invalid-context']) });
  }
  if (unreadable.has('history')) return verdict({ ...base, state: 'history-malformed', reasons: new Set(['history-malformed']) });
  const h = readHistory(values.history);
  if (!h.ok) return verdict({ ...base, state: 'history-malformed', reasons: new Set(['history-malformed']) });
  // A Members list that is not plain data is a claim nobody can verify: refused (`members-unverified`).
  const givenMembers = unreadable.has('members') ? null : values.members;
  const evidence = observedEvidence(description);
  if (evidence === null) return verdict({ ...base, state: 'description-unverified', reasons: new Set(['description-unverified']) });
  // MONOTONIC: an established vault is never adopted again — from anything.
  if (h.established) return establishedVerdict(description, evidence, h, context, base);

  const { reasons, blockers, plan, divergentIds, retiredIds } = adopt(description, evidence, context, givenMembers);
  if (plan === null) return verdict({ ...base, state: 'not-eligible', reasons, blockers, divergentIds, retiredIds });
  const recordCheck = h.record !== undefined
    ? compareRecord(h.record, plan.record, { sources: plan.record.sources, catalogueVersion, policyVersion })
    : null;
  return verdict({ ...base, state: 'adoptable', reasons, blockers: [], plan, recordCheck });
}

/** Selections `selectConventionsSource` returned, each with the description it was made for. */
const SELECTIONS = new WeakMap();

/**
 * Which source SERVES a vault's conventions, given the migration history.
 *
 *   established   the canonical file alone, ONLY when `evaluateAdoption`, with
 *                 the same context, finds the vault `established` (the
 *                 canonical file verified, the record not a forgery) —
 *                 `legacyUnion: false`, every present legacy source of ours
 *                 `suppressed`. Any other state is `closed`: NOTHING is
 *                 served, from legacy content or from a canonical file nobody
 *                 verified.
 *   not yet       today's behaviour, unchanged: the union of every source of
 *                 ours, in precedence order (`legacy-union`).
 *   malformed     a history or a description that is not genuine: `closed`.
 *   no library    a context `evaluateAdoption` would refuse (`invalid-context`):
 *                 `closed` — on the not-established path too, where no
 *                 evaluation runs.
 *
 * @param context the same as `evaluateAdoption`'s (catalogue, versions, snippets)
 * @returns frozen `{mode, sources, suppressed, legacyUnion, standing}`
 */
export function selectConventionsSource(description, history, context = {}) {
  const evidence = observedEvidence(description);
  const done = (selection) => {
    deepFreeze(selection);
    if (evidence !== null) SELECTIONS.set(selection, description);
    return selection;
  };
  const closed = (suppressed, standing) => done({ mode: 'closed', sources: [], suppressed, legacyUnion: false, standing });
  // READ ONCE, AS DATA: the history and the context are copied before
  // anything is decided, and only the copies are read — here and by the
  // evaluation below.
  const snapshot = history === undefined ? { ok: true, value: undefined } : plainSnapshot(history);
  if (!snapshot.ok) return closed([], 'history-malformed');
  const h = readHistory(snapshot.value);
  if (!h.ok) return closed([], 'history-malformed');
  if (evidence === null) return closed([], 'description-unverified');
  // THE CONTEXT, validated on BOTH paths, as `evaluateAdoption` validates it
  // (Dot): a legacy union served from a context nobody could read would be
  // the one answer the policy gives without its library. `invalid-context`.
  const read = readOptions(context, CONTEXT_NAMES);
  const { catalogue, catalogueVersion, snippets } = read.values;
  const policyVersion = read.values.policyVersion === undefined ? ADOPTION_POLICY_VERSION : read.values.policyVersion;
  if (CONTEXT_NAMES.some((n) => read.unreadable.has(n)) || !validContext({ catalogue, catalogueVersion, policyVersion, snippets })) {
    return closed([], 'invalid-context');
  }
  const ours = (s) => s.state === OBSERVATION.PRESENT && MERGEABLE.has(s.classification.kind);
  if (h.established) {
    const suppressed = description.sources.slice(1).filter(ours).map((s) => s.path);
    const v = evaluateFrom(description, { values: { ...read.values, history: snapshot.value }, unreadable: read.unreadable });
    if (v.state !== 'established') return closed(suppressed, v.state);
    return done({ mode: 'canonical', sources: [CANONICAL_CONVENTIONS_PATH], suppressed, legacyUnion: false, standing: 'established' });
  }
  return done({ mode: 'legacy-union', sources: description.sources.filter(ours).map((s) => s.path), suppressed: [], legacyUnion: true, standing: null });
}

/**
 * The description restricted to the selected sources: a GENUINE derived
 * description (`deriveDescription`) in which every other present source path
 * reads ABSENT — what a serving path would hand the planner once wired, so
 * that the canonical file's Members section and the untouched legacy
 * source's are not two lists competing.
 *
 * @returns the restricted description, or null — never the input — when the
 *   description is not genuine, or the selection is not one
 *   `selectConventionsSource` returned for THIS description
 */
export function restrictToSelection(description, selection) {
  if (observedEvidence(description) === null) return null;
  if (selection === null || typeof selection !== 'object' || SELECTIONS.get(selection) !== description) return null;
  const keep = new Set(selection.sources);
  const absentPaths = description.sources.filter((s) => s.state === OBSERVATION.PRESENT && !keep.has(s.path)).map((s) => s.path);
  return deriveDescription(description, { absentPaths });
}

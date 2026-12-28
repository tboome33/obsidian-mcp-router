import { setFrontmatterTool } from './set-frontmatter.mjs';
import { buildClickToOpenUrl } from '../helpers/click-to-open.mjs';
import { assertContentMatches } from '../rest-client.mjs';
import { isContentSha256 } from '../helpers/content-hash.mjs';
import { canonicalVaultPath } from '../helpers/vault-path-guard.mjs';
import { NO_HASH, hashFields } from '../helpers/write-post-image.mjs';
/**
 * Apply multiple frontmatter key/value updates in sequence.
 *
 * Caveat: this is not atomic. If the third of five updates fails, the first
 * two will already be applied. The result includes a per-key status so the
 * caller can see which succeeded. For atomic multi-key updates, fetch the
 * file with get_frontmatter, modify the object client-side, then write back
 * the whole file via write_file — but that rewrites the entire file content.
 */
export async function mergeFrontmatterTool(registry, args = {}) {
  const { vault: name, values, createIfMissing = true, ifMatch } = args;
  // Containment first — see set-frontmatter.mjs. Missed in the first pass.
  const filePath = canonicalVaultPath(args.path, 'path');
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error('Missing or invalid argument: values (must be a key/value object)');
  }
  if (ifMatch !== undefined && !isContentSha256(ifMatch)) {
    throw new Error(
      'Invalid ifMatch: expected a 64-char lowercase hex content hash (the contentSha256 field from get_file).',
    );
  }

  // Resolve the vault ONCE up front so the result carries the CANONICAL vault name
  // (honouring the default-vault cascade + single-vault lock) — the per-key sub-calls
  // resolve internally but only return the name. Best-effort: an unknown name throws here
  // and the per-key writes below surface it; we then fall back to the raw arg. The
  // deterministic viewLink hook reads `result.vault`, so a non-canonical name here would
  // point the view-agent at the WRONG vault (review+ pass 1 — Code Reviewer + codex convergent).
  // EXCEPT when no vault can be resolved at all: an unbound session has no
  // default (v0.126.0), and swallowing that here turned it into one "failed"
  // row per key instead of the one refusal that names the vaults to choose from.
  if (!name && !registry.defaultVault) registry.resolveVault(name);
  let resolvedVault = null;
  try { resolvedVault = registry.resolveVault(name); } catch { /* best-effort */ }
  const resolvedVaultName = resolvedVault ? resolvedVault.name : name || registry.defaultVault;

  // ifMatch (C1): check the whole-file precondition ONCE before any key is
  // written. Because the per-key writes are already sequential/non-atomic, this
  // guards against operating on a file that changed since the caller read it —
  // it does not make the multi-key update itself atomic. A mismatch throws
  // before the first mutation. Needs a resolved vault to read from.
  const guarded = ifMatch !== undefined && resolvedVault !== null;
  const carry = {
    seen: guarded ? await assertContentMatches(resolvedVault, filePath, ifMatch) : null,
  };

  const results = [];
  let firstError = null;

  for (const [key, value] of Object.entries(values)) {
    try {
      await setFrontmatterTool(registry, {
        // The vault taken above: a lock changed between two keys must not send
        // the rest of them to another vault.
        vault: resolvedVault?.name ?? name,
        path: filePath,
        key,
        value,
        createIfMissing,
      }, carry);
      results.push({ key, status: 'ok' });
    } catch (err) {
      results.push({ key, status: 'failed', error: err.message });
      if (!firstError) firstError = err;
    }
  }

  // best-effort click-to-open URL from the already-resolved vault (local vaults only).
  const clickToOpenUrl = resolvedVault ? buildClickToOpenUrl(resolvedVault, filePath) : null;

  return ({
    vault: resolvedVaultName,
    path: filePath,
    applied: results.filter((r) => r.status === 'ok').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
    ...(firstError && { firstError: firstError.message }),
    ...(guarded && (firstError
      ? hashFields(null, NO_HASH.KEY_FAILED)
      : hashFields(carry.seen, NO_HASH.OTHER_CHANGES))),
    ...(clickToOpenUrl && { clickToOpenUrl }),
  });
}

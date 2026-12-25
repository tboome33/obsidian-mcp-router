import { appendToFile, assertContentMatches, getFileContent } from '../rest-client.mjs';
import { buildClickToOpenUrl } from '../helpers/click-to-open.mjs';
import { isContentSha256 } from '../helpers/content-hash.mjs';
import { canonicalVaultPath } from '../helpers/vault-path-guard.mjs';
import { NO_HASH, appendPostImage, hashFields } from '../helpers/write-post-image.mjs';

/**
 * The new hash of a guarded append, or why there is none — see
 * write-post-image. The append has already landed: a read-back that fails must
 * not turn it into an error, or the caller would append twice.
 */
async function appendHashFields(vault, filePath, expected) {
  let after;
  try {
    after = await getFileContent(vault, filePath);
  } catch {
    return hashFields(null, NO_HASH.READ_BACK_FAILED);
  }
  return after === expected ? hashFields(expected) : hashFields(null, NO_HASH.OTHER_CHANGES);
}

export async function appendToFileTool(registry, args = {}) {
  const { vault: name, content, requireExisting = false, ifMatch } = args;
  // Containment BEFORE anything else touches the path — this tool was the
  // sharpest of the five: `../commands/app:reload/` reached `POST /commands/`
  // and executed an arbitrary Obsidian command. See vault-path-guard.
  const filePath = canonicalVaultPath(args.path, 'path');
  if (typeof content !== 'string') {
    throw new Error('Missing required argument: content (string)');
  }
  if (ifMatch !== undefined && !isContentSha256(ifMatch)) {
    throw new Error(
      'Invalid ifMatch: expected a 64-char lowercase hex content hash (the contentSha256 field from get_file).',
    );
  }

  const vault = registry.resolveVault(name);
  // ifMatch (C1): whole-file precondition, same tier as patch_file's — the
  // append itself is not hash-locked, but it refuses to append to a file that
  // changed since the caller read it. Without this an `ifMatch` on an append
  // was accepted and silently ignored, which is worse than not offering it:
  // a bundle could pre-check the precondition against a backup and then append
  // to a file a third party had rewritten in between (C2 review).
  const before = ifMatch !== undefined
    ? await assertContentMatches(vault, filePath, ifMatch)
    : null;
  await appendToFile(vault, filePath, content, {
    createTargetIfMissing: requireExisting ? false : undefined,
  });
  const clickToOpenUrl = buildClickToOpenUrl(vault, filePath);
  return ({
    vault: vault.name,
    path: filePath,
    bytesAppended: Buffer.byteLength(content, 'utf8'),
    ...(before !== null && await appendHashFields(vault, filePath, appendPostImage(before, content))),
    ...(clickToOpenUrl && { clickToOpenUrl }),
  });
}

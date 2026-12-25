import { patchFile, assertContentMatches } from '../rest-client.mjs';
import { buildClickToOpenUrl } from '../helpers/click-to-open.mjs';
import { isContentSha256 } from '../helpers/content-hash.mjs';
import { canonicalVaultPath } from '../helpers/vault-path-guard.mjs';
import { NO_HASH, hashFields, onlyKeyChanged } from '../helpers/write-post-image.mjs';

/** The new hash of a guarded patch, or why there is none — see write-post-image. */
function patchHashFields({ operation, targetType, target }, before, result) {
  if (targetType === 'heading') return hashFields(result.content);
  if (targetType !== 'frontmatter') return hashFields(null, NO_HASH.BLOCK_TARGET);
  if (operation !== 'replace') return hashFields(null, NO_HASH.FRONTMATTER_MERGE);
  return onlyKeyChanged(before, result, target)
    ? hashFields(result)
    : hashFields(null, NO_HASH.OTHER_CHANGES);
}

export async function patchFileTool(registry, args = {}) {
  const { vault: name, ifMatch } = args;
  // Containment first — see vault-path-guard.
  const filePath = canonicalVaultPath(args.path, 'path');
  if (!args.operation) throw new Error('Missing required argument: operation');
  if (!args.targetType) throw new Error('Missing required argument: targetType');
  if (!args.target) throw new Error('Missing required argument: target');
  if (args.content == null) throw new Error('Missing required argument: content');
  if (ifMatch !== undefined && !isContentSha256(ifMatch)) {
    throw new Error(
      'Invalid ifMatch: expected a 64-char lowercase hex content hash (the contentSha256 field from get_file).',
    );
  }

  const vault = registry.resolveVault(name);
  // ifMatch (C1): whole-file precondition. Non-atomic — the patch itself is
  // not hash-locked — but it refuses to patch content that changed since the
  // caller read it. Checked before the mutation so a stale patch never lands.
  // A heading patch reads the file itself: it carries the precondition along
  // and checks it on that very read.
  const before = ifMatch !== undefined && args.targetType !== 'heading'
    ? await assertContentMatches(vault, filePath, ifMatch)
    : null;
  const result = await patchFile(vault, filePath, {
    operation: args.operation,
    targetType: args.targetType,
    target: args.target,
    content: args.content,
    targetDelimiter: args.targetDelimiter,
    createTargetIfMissing: args.createTargetIfMissing,
    applyIfContentPreexists: args.applyIfContentPreexists,
    trimTargetWhitespace: args.trimTargetWhitespace,
    expectedSha: ifMatch,
  });
  const clickToOpenUrl = buildClickToOpenUrl(vault, filePath);
  // Heading targets are patched router-side and report whether the patch was
  // actually applied (applyIfContentPreexists can skip it) and whether the
  // target heading had to be created. Block/frontmatter targets go through
  // the plugin's PATCH, which reports neither — patched stays true there.
  const skipped = result && result.applied === false;
  return ({
    vault: vault.name,
    path: filePath,
    operation: args.operation,
    targetType: args.targetType,
    target: args.target,
    patched: !skipped,
    ...(skipped && { skippedReason: result.skippedReason }),
    ...(result && result.createdTarget && { createdTarget: true }),
    ...(ifMatch !== undefined && patchHashFields(args, before, result)),
    ...(clickToOpenUrl && { clickToOpenUrl }),
  });
}

import { getFileContent } from '../rest-client.mjs';
import { canonicalVaultPath } from '../helpers/vault-path-guard.mjs';
import { buildClickToOpenUrl } from '../helpers/click-to-open.mjs';
import { contentSha256 } from '../helpers/content-hash.mjs';
import { isSanitizerClean } from '../helpers/sanitize.mjs';
import { readOutline, readSection } from '../helpers/note-sections.mjs';

export async function getFile(registry, {
  vault: name, path: filePath, section, outline, sectionDelimiter,
} = {}) {
  if (!filePath) {
    throw new Error('Missing required argument: path');
  }
  if (outline !== undefined && typeof outline !== 'boolean') {
    throw new Error('Invalid outline: expected true or false.');
  }
  if (section !== undefined && (typeof section !== 'string' || section.trim() === '')) {
    throw new Error('Invalid section: expected the heading of a section, as a non-empty string.');
  }
  if (sectionDelimiter !== undefined && (typeof sectionDelimiter !== 'string' || sectionDelimiter === '')) {
    throw new Error('Invalid sectionDelimiter: expected a non-empty string.');
  }
  // VALIDATED BEFORE THE REGISTRY IS TOUCHED. Fail on the path first: a bad
  // path is a caller error and resolving a vault can itself throw, start a
  // tunnel, or log — work that a refused call should never cause.
  //
  // CONTAINMENT ON THE READ SIDE TOO. The guard was wired into the seven write
  // tools and stopped there, while this module puts a caller path on the wire
  // through the same encodePath: `../../active/` reaches GET /active, and
  // `../` reaches GET /. A read is a smaller blast radius than a write, not a
  // different question.
  const safePath = canonicalVaultPath(filePath, 'path');
  const vault = registry.resolveVault(name);
  const content = await getFileContent(vault, safePath);
  // THE RESPONSE ECHOES THE CANONICAL SPELLING, not the caller's.
  // Reading `safePath` while answering with `filePath` meant a request for
  // a redundant spelling read one file and named another: the REST layer got
  // the canonical form, the model got the original, and the link was built
  // from the original too. The whole point of canonicalising is that ONE
  // spelling addresses the file — answering with a different one gives that up.
  const clickToOpenUrl = buildClickToOpenUrl(vault, safePath);

  // A PART OF THE NOTE. Same read, less sent back. The fingerprint is the one
  // of the WHOLE note, which is what `ifMatch` compares, so it can guard a
  // patch or an append. It is NOT called `contentSha256` here: in this tool
  // that name goes with a `content` that is the whole note, and a section
  // written back with write_file under that hash would replace the note.
  if (outline === true || section !== undefined) {
    if (typeof content !== 'string') {
      throw new Error('This file was not returned as text: read it without section or outline.');
    }
    const part = outline === true
      ? readOutline(content, section, sectionDelimiter)
      : readSection(content, section, sectionDelimiter);
    return {
      vault: vault.name,
      path: safePath,
      partial: true,
      ...part,
      noteContentSha256: contentSha256(content),
      ...(typeof part.content === 'string' && { contentAlteredForDisplay: !isSanitizerClean(part.content) }),
      ...(clickToOpenUrl && { clickToOpenUrl }),
    };
  }
  // The content field is opaque to the router (string for raw markdown,
  // object for the `application/vnd.olrapi.note+json` content-negotiated
  // representation). Only sanitize strings — let the structured form pass
  // through untouched so frontmatter types are preserved.
  //
  // contentSha256 (C1) is computed on the DECODED content BEFORE sanitize (one
  // leading BOM ignored), which is what the bridge's atomic CAS read compares
  // against (the two agree for a file with at most one leading BOM). It is not
  // a hash of the raw bytes: see the scope note below. Hashing the sanitized
  // copy instead would make a replayed `ifMatch` a guaranteed mismatch for
  // every file the sanitiser alters. Only strings get a hash — the structured
  // note+json form has no single canonical byte content to pin.
  // RAW — normalized once by `wrapResult` at the wire boundary.
  //
  // This tool used to sanitize `content` here and nothing else: `path` is a
  // caller argument and the structured (note+json) branch returned whatever the
  // REST API produced, both straight through. It was also the tool the
  // round-10 sweep skipped precisely BECAUSE the module already contained the
  // word `sanitize` — the grep-shaped guard saw it and moved on. Two different
  // failures, one cause: normalization living where it is easy to half-do.
  return {
    vault: vault.name,
    path: safePath,
    content,
    // Hashed on the decoded text, before any sanitisation, and NOT re-walked:
    // it is hex, and an `ifMatch` replay compares it against the same hash of
    // the file's text at that moment.
    ...(typeof content === 'string' && { contentSha256: contentSha256(content) }),
    // THE TEXT THE CLIENT RECEIVES IS NOT ALWAYS THE TEXT ON DISK, and the hash
    // above is always the hash of the text on disk. `wrapResult` rewrites some
    // sequences on the way out (a tag-like token loses its `<`, control
    // characters are dropped, U+2028 becomes a newline). A caller that rebuilds
    // a whole file from what it read and writes it back with this hash as
    // `ifMatch` then changes the user's text under a perfectly valid
    // precondition. It could not know: the altered text looks ordinary.
    //
    // So the read says so. A PREDICATE asked of the sanitiser itself — the same
    // one the wire boundary applies — not a list of patterns kept by hand, and
    // nothing here is rewritten (tool modules return raw).
    //
    // Scope, stated: this compares the DECODED string with its wire form, and
    // "the text on disk" above means that decoded string. A leading BOM and
    // bytes that were not valid UTF-8 are already gone when the string reaches
    // this function (`readBodyBounded` decodes; `contentSha256` ignores one
    // leading BOM as well). So `false` is not a statement about the bytes: a
    // BOM never sets the flag by itself (BOM + a tag-like token does, through
    // the token), a file with ONE leading BOM hashes the same in both write
    // modes (with two, the atomic route refuses and the fallback keeps one),
    // and the whole-file rewrite removes the BOM (third and fifth Codex
    // rounds, reproduced). An
    // absent flag (non-string content) means "unknown", never "clean".
    ...(typeof content === 'string' && { contentAlteredForDisplay: !isSanitizerClean(content) }),
    ...(clickToOpenUrl && { clickToOpenUrl }),
  };
}

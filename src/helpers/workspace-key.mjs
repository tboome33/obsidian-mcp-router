import path from 'node:path';
import { normalizePathForCompare } from './vault-path-identity.mjs';
export function canonicalWorkspaceKey(cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return null;
  return normalizePathForCompare(path.resolve(cwd));
}

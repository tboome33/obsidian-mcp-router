const MARKER = '.obsidian-mcp-router-open-local'

// Match path.join(os.homedir(), MARKER) on the supported absolute forms.
// Do not use the hook/project cwd to resolve a relative home. Unsupported
// roots or parent traversal need native semantics; no path means unknown.
export function markerPath(family, home) {
  if (typeof home !== 'string' || !home || home.includes('\0')) return null
  if (family === 'posix') {
    if (!home.startsWith('/')) return null
    const parts = home.split('/').filter(p => p !== '' && p !== '.')
    if (parts.includes('..')) return null
    return '/' + [...parts, MARKER].join('/')
  }

  if (family !== 'windows') return null
  const win = home.replace(/\\/g, '/')
  const drive = /^([A-Za-z]:)\/(.*)$/s.exec(win)
  const unc = /^\/\/([^/]+)\/+([^/]+)(?:\/+(.*))?$/s.exec(win)
  // Device namespaces, incomplete UNC roots, root-relative and drive-relative
  // names have no safe substitute here. Never infer a drive or account.
  if (!drive && (!unc || [unc[1], unc[2]].some(p => !p || p === '.' || p === '..' || p === '?'))) return null
  const root = drive ? drive[1] + '\\' : '\\\\' + unc[1] + '\\' + unc[2] + '\\'
  const parts = (drive ? drive[2] : unc[3] || '').split('/').filter(p => p !== '' && p !== '.')
  if (parts.includes('..')) return null
  return root + [...parts, MARKER].join('\\')
}

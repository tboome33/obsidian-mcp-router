import { markerPath } from '../../src/helpers/local-open-marker.js'

type Family = 'windows' | 'posix'
type Host = { platform?: string; isHosted?: boolean; isWorkspaceRemote?: boolean }

// SessionInfo.platform is the engine's OS, not the UI's or the spelling of a path.
export function localPreferenceHost(info: Host | undefined): Family | null {
  if (info?.isHosted !== false || info.isWorkspaceRemote === true) return null
  switch (info.platform) {
    case 'windows': return 'windows'
    case 'linux': case 'macos': case 'wsl': return 'posix'
    default: return null
  }
}

// Compare a native missing-file diagnostic only to the actual requested file.
function sameMarkerPath(family: Family, reported: string, requested: string) {
  if (reported === requested) return true
  if (family !== 'windows') return false
  const parts = (s: string) => s.replace(/\\/g, '/').split('/').filter(p => p !== '' && p !== '.').join('/')
  const drive = /^([A-Za-z]):[\\/]/
  const a = drive.exec(reported), b = drive.exec(requested)
  if (a || b) return !!a && !!b && a[1].toLowerCase() === b[1].toLowerCase() &&
    parts(reported.slice(2)) === parts(requested.slice(2))
  if (!/^\\\\[^\\/.?]/.test(requested) || !/^(?:\\\\|\/\/)[^\\/.?]/.test(reported)) return false
  return parts(reported) === parts(requested)
}

// The real worker reports a HooksError "... $.fs.read(path) failed: ENOENT"
// without an errno field. Neither a policy error nor another path proves No.
export async function readLocalOpenStatus(family: Family, home: string | undefined, readFile: (path: string) => Promise<string>): Promise<boolean | null> {
  const path = markerPath(family, home)
  if (!path) return null
  try {
    return await readFile(path) === 'yes\n'
  } catch (err) {
    if (!(err instanceof Error) || err.name !== 'HooksError') return null
    const match = /^[^:\r\n]+: \$\.fs\.read\(([^\r\n]+)\) failed: ENOENT$/.exec(err.message)
    return match && sameMarkerPath(family, match[1], path) ? false : null
  }
}

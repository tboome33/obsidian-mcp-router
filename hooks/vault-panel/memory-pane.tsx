import type { MemoryRecent, Snapshot, VaultRow } from '../../types'
import type { MemoryView, MessageScreen, PanelProject, PanelRecent, VaultScreen } from '../../src/helpers/memory-view.mjs'

// The new "Gestion de la mémoire" pane as Claude draws it. What it shows is
// decided in src/helpers/memory-view.mjs, which ChatGPT and Hermes will share.
// This file only turns the vault pane's own reading into the facts that module
// takes (`memoryFacts`), and its answer into elements (`drawMemory`): it reaches
// neither the router nor the engine. register.tsx does.

// Under this many cells the rights go on a line of their own.
const STACKED_UNDER = 64

const stateOf = (row: VaultRow) => {
  if (row.online === true) return 'open'
  if (row.online === null) return 'not-checked'

  if (row.type === 'remote') return 'unreachable'

  // A vault the router has no line for: neither "closed" nor "remote" is known.
  return row.type === 'local' ? 'closed' : 'not-checked'
}

/** The facts as this session's own router gives them, in the form every application uses. */
export function memoryFacts(from: {
  label: string
  snap: Snapshot | null
  error: string | null
  isRefusal: boolean
  held: MemoryRecent | null
}): { project: PanelProject; recent?: PanelRecent } {
  const { label, snap, error, held } = from
  // After a failed reading, what was read before is not shown as if it still held.
  if (error !== null) {
    if (!from.isRefusal) return { project: { status: 'silent', label, detail: error } }

    // The refusal's text is the vault pane's, about its own links and buttons: only its rule is kept.
    return { project: { status: 'blocked', label, detail: error, rule: /mcp__[\w-]+__list_vaults/.exec(error)?.[0] ?? null } }
  }
  if (!snap) return { project: { status: 'reading', label } }
  const row = snap.primary

  return {
    project: {
      status: 'known',
      label,
      vaults: row
        ? [
            {
              name: row.name,
              role: 'primary',
              kind: row.type === 'remote' || row.type === 'local' ? row.type : null,
              writeTier: snap.primaryMode ?? null,
              exclusive: snap.isLocked,
              state: stateOf(row),
            },
          ]
        : [],
      // Hidden, or not known to be absent: the same words, which do not say "none".
      primaryAbsence: snap.hiddenLink === 'primary' || snap.isBindingUnread ? 'hidden' : 'none',
      lockedTo: snap.lockedTo,
      lockedHidden: snap.isLockedHidden === true,
      inheritedFrom: snap.inheritedFrom ?? null,
      isImported: snap.isImported,
    },
    // An older router has no `read_recent_files`, and the permissions may refuse
    // it: the few files `list_vaults` gave are then shown, said to be a short list.
    recent:
      !row || held?.vault !== row.name
        ? { status: 'reading' }
        : (held.recent ?? { status: 'short', files: snap.activity?.[row.name]?.recent ?? [], rule: held.refusedRule }),
  }
}

/** `els`: the drawing surface's own elements; `Svg` where it has one. */
export function drawMemory(
  view: MemoryView,
  els: { Box: any; Text: any; Button: any; Svg: any },
  given: {
    columns: number
    marks: { open: string; closed: string; unreachable: string }
    /** Where Claude still offers what this pane does not: the vault pane. */
    oldPanel: string
    onTab: (id: string) => void
    onRetry: () => void
  },
) {
  const { Box, Text, Button, Svg } = els
  const isNarrow = given.columns < STACKED_UNDER

  const dot = (screen: VaultScreen) => {
    const isOk = screen.tone === 'ok'
    const isBad = screen.tone === 'bad'
    if (Svg) {
      const source = isOk ? given.marks.open : isBad ? given.marks.unreachable : given.marks.closed

      return <Svg key="memory-dot" source={source} alt={screen.stateText} width={12} height={12} />
    }

    return <Text key="memory-dot">{isOk ? '●' : isBad ? '✕' : '○'}</Text>
  }

  // The three tiers as the mockup draws them, the one in force named in words.
  const rights = (screen: VaultScreen) => (
    <Box key="memory-rights" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
      <Text size="caption" dimColor>
        {screen.rights.title}
      </Text>
      {screen.rights.tiers.map(r => (
        <Text key={`memory-tier-${r.tier}`} size="caption" dimColor={!r.isChosen}>
          {`${r.isChosen ? '◉' : '○'} ${r.icon}`}
        </Text>
      ))}
      <Text key="memory-rights-text" size="caption">
        {screen.rights.text}
      </Text>
    </Box>
  )

  const tile = (screen: VaultScreen) => (
    <Box key="memory-main" flexDirection="column" gap={1} borderStyle="round" borderColor="claude" paddingX={1}>
      <Box key="memory-head" flexDirection={isNarrow ? 'column' : 'row'} justifyContent="space-between" gap={isNarrow ? 0 : 2}>
        <Box flexDirection="row" gap={1} alignItems="center" flexShrink={1}>
          {dot(screen)}
          <Text key="memory-name" weight="semibold" wrap="truncate-end">
            {screen.name}
          </Text>
        </Box>
        {rights(screen)}
      </Box>
      {screen.state !== 'open' && (
        <Text key="memory-state" color={screen.tone === 'bad' ? 'error' : 'warning'}>
          {screen.stateText}
        </Text>
      )}
      {screen.notes.map((note, at) => (
        <Text
          key={`memory-note-${at}`}
          size="caption"
          color={note.tone === 'warning' ? 'warning' : undefined}
          dimColor={note.tone !== 'warning'}
        >
          {note.text}
        </Text>
      ))}
      <Box key="memory-recent" flexDirection="column">
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text weight="semibold">{screen.recent.title}</Text>
          {screen.recent.count && (
            <Text key="memory-count" size="caption" dimColor>
              {screen.recent.count}
            </Text>
          )}
        </Box>
        <Text key="memory-recent-note" size="caption" dimColor>
          {screen.recent.note}
        </Text>
        {screen.recent.files.map((file, at) => (
          <Box key={`memory-file-${at}`} flexDirection="row" justifyContent="space-between" gap={2}>
            <Box flexShrink={1}>
              <Text size="caption">{file.path}</Text>
            </Box>
            <Box flexShrink={0}>
              <Text size="caption" dimColor>
                {file.when}
              </Text>
            </Box>
          </Box>
        ))}
      </Box>
      <Box key="memory-foot" flexDirection="column">
        <Box flexDirection="row" gap={1} justifyContent="flex-end">
          <Text color="claude">●</Text>
          <Text size="caption">{screen.badge}</Text>
        </Box>
        <Text key="memory-soon" size="caption" dimColor>
          {`${screen.soon} ${given.oldPanel}`}
        </Text>
      </Box>
    </Box>
  )

  const words = (screen: MessageScreen) => (
    <Box key="memory-message" flexDirection="column" gap={1}>
      <Text key="memory-heading" weight="semibold">
        {screen.heading}
      </Text>
      {screen.lines.map((line, at) => (
        <Text key={`memory-line-${at}`} color={screen.tone === 'warning' ? 'warning' : undefined}>
          {line}
        </Text>
      ))}
      {screen.canRetry && (
        <Box flexDirection="row">
          <Button key="memory-retry" label={view.retry} variant="secondary" onPress={given.onRetry} />
        </Box>
      )}
      {screen.isSoon && (
        <Text key="memory-old-panel" size="caption" dimColor>
          {given.oldPanel}
        </Text>
      )}
    </Box>
  )

  return (
    <Box flexDirection="column" gap={1}>
      <Box key="memory-project" flexDirection="row" gap={1}>
        <Text size="caption" dimColor>
          {view.project.title}
        </Text>
        <Text size="caption" weight="semibold">
          {view.project.name}
        </Text>
      </Box>
      <Text key="memory-title" weight="semibold">
        {view.title}
      </Text>
      <Box key="memory-tabs" flexDirection="row" flexWrap="wrap" gap={1}>
        {view.tabs.map(tab => (
          <Button
            key={`memory-tab-${tab.id}`}
            label={tab.label}
            variant={tab.isSelected ? 'primary' : 'secondary'}
            dimColor={!tab.isReady}
            onPress={() => given.onTab(tab.id)}
          />
        ))}
      </Box>
      {view.screen.kind === 'vault' ? tile(view.screen) : words(view.screen)}
    </Box>
  )
}

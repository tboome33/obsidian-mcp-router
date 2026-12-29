import type { MemoryRecent, Snapshot, VaultRow } from '../../types'
import type { Enrichment, MemoryView, MessageScreen, PanelChange, QuestionPage, PanelControls, PanelProject, PanelRecent, VaultScreen, WorkspaceScreen } from '../../src/helpers/memory-view.mjs'
import { ENRICHMENTS } from '../../src/helpers/memory-view.mjs'
import { LOOK_COLORS, brainDrawing, legendColor, pictureOf } from '../../src/helpers/memory-look.mjs'

// The new "Gestion de la mémoire" pane as Claude draws it. What it shows is
// decided in src/helpers/memory-view.mjs, its colours and its brain in
// memory-look.mjs, both shared with the page ChatGPT and Hermes show. A pane
// takes no page, so the frames are drawn here, to look like that page's.
// This file only turns the vault pane's own reading into the facts that module
// takes (`memoryFacts`), and its answer into elements (`drawMemory`): it reaches
// neither the router nor the engine. register.tsx does.

// Under this many cells the rights go on a line of their own.
const STACKED_UNDER = 48
const ACCENT = LOOK_COLORS.accent[0]
// A line between two rows: thinner than a cell, in a grey of the person's theme.
const LINE = 0.06
// What stands above and below the tile, in rows: the tile takes the rest of the pane.
const AROUND_TILE = 5.6

// Seen on a light ground as on a dark one.
const FAINT = '#8080802e'
// The rows a file takes, and those of all that is around the list: the head of the pane and of the tile, then its foot.
const FILE_ROWS = 1.12
const AROUND_LIST = 12.8
const BRAIN_ROWS = 19
const FEWEST_FILES = 5

const cells = (text: string) => [...text].length

/**
 * The part of the list on screen. The desktop scrolls a whole pane, never one
 * part of it: the list shows what fits, so that the tile's foot stays in view,
 * and a bar beside it moves it. Following the whole pane's scrolling instead made the tabs and
 * the foot tremble. No height known, or all of it fits: all of it.
 */
export function listWindow(given: { total: number; rows: number; taken: number; top: number }) {
  const { total, rows, taken } = given
  const room = Math.max(FEWEST_FILES, Math.floor((rows - AROUND_LIST - taken) / FILE_ROWS))
  const size = rows > 0 && room < total ? room : total
  const top = Math.min(Math.max(0, given.top), total - size)

  // One line stays from a page to the next.
  return { top, size, isWhole: size === total, before: Math.max(0, top - size + 1), after: Math.min(total - size, top + size - 1) }
}

/** The blanks each side of a tab's label, or null: no room for frames. Tighter only where the pane is too narrow. */
export function tabPad(labels: string[], columns: number): number | null {
  const words = labels.reduce((sum, label) => sum + cells(label), 0) + labels.length - 1

  return [2, 1].find(pad => words + labels.length * 2 * (pad + 1) <= columns) ?? null
}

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
  /** The family vault's name here, or null. */
  family?: string | null
  /** The router gave the binding as its file holds it, one entry whose every link may be named. */
  isEntryKnown?: boolean
}): { project: PanelProject; recent?: PanelRecent; controls?: PanelControls } {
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
            ...[...(snap.secondaries ?? []).map(s => ({ s, paused: false })), ...(snap.paused ?? []).map(s => ({ s, paused: true }))].map(
              ({ s, paused }) => ({
                name: s.name,
                role: 'secondary' as const,
                family: s.name === from.family,
                kind: s.type === 'remote' || s.type === 'local' ? (s.type as 'remote' | 'local') : null,
                writeTier: s.mode ?? null,
                paused,
                state: stateOf(s),
              }),
            ),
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
    // This session's router makes the changes: the same tools as the vault pane's, under the same permissions.
    controls: {
      status: 'allowed',
      links: from.isEntryKnown === true && !snap.inheritedFrom && !snap.lockedTo && !snap.isLockedHidden,
      enrichment: ENRICHMENTS.includes(snap.autoEnrichMode as Enrichment) ? (snap.autoEnrichMode as Enrichment) : 'ClaudeAsk',
      inForce: snap.autoEnrichMode ?? 'ClaudeAsk',
    },
  }
}

/** `els`: the drawing surface's own elements; `Svg` where it has one. */
export function drawMemory(
  view: MemoryView,
  els: { Box: any; Text: any; Button: any; Svg: any; Select: any; Client: any },
  given: {
    columns: number
    /** How many rows the pane shows, 0 when nobody said. */
    rows: number
    marks: { open: string; closed: string; unreachable: string }
    /** Where Claude still offers what this pane does not: the vault pane. */
    oldPanel: string
    onTab: (id: string) => void
    onBrain: () => void
    /** The first file on screen. */
    top: number
    onTop: (top: number) => void
    onRetry: () => void
    onPage: (page: 'primary' | 'conventions' | null) => void
    onKeepOld: (isOn: boolean) => void
    onPick: (name: string) => void
    onMode: (mode: Enrichment) => void
    onSort: (next: string) => void
    onChange: (change: PanelChange) => void
    onAnswer: (isYes: boolean) => void
  },
) {
  const { Box, Text, Button, Svg, Select, Client } = els
  const isNarrow = given.columns < STACKED_UNDER
  const brainRows = view.brain.drawing && view.brain.isOpen ? BRAIN_ROWS : 0

  const dot = (screen: VaultScreen) => {
    const isOk = screen.tone === 'ok'
    const isBad = screen.tone === 'bad'
    if (Svg) {
      const source = isOk ? given.marks.open : isBad ? given.marks.unreachable : given.marks.closed

      return <Svg key="memory-dot" source={source} alt={screen.stateText} width={12} height={12} />
    }

    return <Text key="memory-dot">{isOk ? '●' : isBad ? '✕' : '○'}</Text>
  }

  const line = (key: string, isStrong = false) => <Box key={key} height={LINE} flexShrink={0} backgroundColor={isStrong ? 'promptBorder' : FAINT} />
  // A press with no button drawn around it: `label` is what a screen reader says.
  const bare = (key: string, label: string, inside: unknown, onPress: () => void) => (
    <Button key={key} label={label} plain onPress={onPress}>
      {inside as never}
    </Button>
  )

  // The three tiers as the mockup draws them: the icons alone, the words for a screen reader.
  const rights = (screen: VaultScreen) => (
    <Box key="memory-rights" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center" flexShrink={0}>
      <Text size="caption" dimColor>
        {screen.rights.title}
      </Text>
      {screen.rights.tiers.map(r => {
        const mark = <Text size="caption">{`${r.isChosen ? '◉' : '○'} ${r.icon}`}</Text>

        return screen.rights.canChange && !screen.isBusy && !r.isChosen ? (
          bare(`memory-tier-${r.tier}`, r.label, mark, () => given.onChange({ action: 'rights', value: r.tier }))
        ) : (
          <Box key={`memory-right-${r.tier}`}>{mark}</Box>
        )
      })}
      {!screen.rights.isKnown && (
        <Text key="memory-rights-text" size="caption">
          {screen.rights.text}
        </Text>
      )}
    </Box>
  )

  const button = (key: string, label: string, onPress: () => void, isMain = false) => (
    <Button key={key} label={label} variant={isMain ? 'primary' : 'secondary'} onPress={onPress} />
  )

  // Real tabs, as in the vault pane: a frame cut under its sides, on a line that runs across the pane.
  // `isMarked`: the frame of the one in sight is violet too.
  const tabRow = (key: string, all: { id: string; label: string; isSelected: boolean }[], columns: number, onPress: ((id: string) => void) | null, isMarked = false) => {
    const pad = tabPad(all.map(tab => tab.label), columns)

    return (
      <Box key={`${key}s`} flexDirection="column">
        {pad !== null && (
          <Box key={`${key}s-line`} position="absolute" top={2} left={0} right={0} height={1} overflow="hidden">
            <Box position="absolute" top={0} left={-1} right={-1} height={2} borderStyle="single" borderColor="inactive" />
          </Box>
        )}
        <Box flexDirection="row" flexWrap={pad === null ? 'wrap' : undefined} gap={1} alignItems="flex-start">
          {all.map(tab => {
            const blanks = ' '.repeat(pad ?? 1)
            const text = (
              <Text weight={tab.isSelected ? 'bold' : undefined} color={tab.isSelected ? ACCENT : undefined} dimColor={!tab.isSelected}>
                {`${blanks}${tab.label}${blanks}`}
              </Text>
            )
            const label = onPress ? bare(`${key}-${tab.id}`, tab.label, text, () => onPress(tab.id)) : text

            return pad === null ? (
              label
            ) : (
              <Box key={`${key}-frame-${tab.id}`} height={2} overflow="hidden" flexShrink={0} flexDirection="column">
                <Box borderStyle="round" borderColor={isMarked && tab.isSelected ? ACCENT : 'inactive'} flexDirection="column" paddingBottom={1} flexShrink={0} minHeight={5}>
                  {label}
                </Box>
              </Box>
            )
          })}
        </Box>
        {pad === null && line(`${key}s-line`, true)}
      </Box>
    )
  }

  const acting = (isBusy: boolean) => {
    // While a change is on its way nothing more can be pressed: the choices stay, as words.
    const press = (key: string, label: string, onPress: () => void, isMain = false) =>
      isBusy ? (
        <Text key={key} dimColor>
          {label}
        </Text>
      ) : (
        button(key, label, onPress, isMain)
      )
    const ask = (question: QuestionPage) => (
      <Box key="memory-question" flexDirection="column" gap={1}>
        <Text key="memory-question-title" weight="semibold">
          {question.title}
        </Text>
        {question.lines.map((line, at) => (
          <Text key={`memory-question-${at}`}>{line}</Text>
        ))}
        <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="flex-end">
          {press('memory-no', question.no, () => given.onAnswer(false))}
          {press('memory-yes', question.yes, () => given.onAnswer(true), true)}
        </Box>
      </Box>
    )

    return { press, ask }
  }

  // What is open in the tile in place of the last files.
  const pageOf = (screen: VaultScreen, page: NonNullable<VaultScreen['page']>) => {
    const { press, ask } = acting(screen.isBusy)
    if (page.kind === 'question') return ask(page)
    if (page.kind === 'primary') {
      const isOn = page.keep?.isOn === true
      const { picked } = page

      return (
        <Box key="memory-page" flexDirection="column" gap={1}>
          <Text weight="semibold">{page.title}</Text>
          {picked !== null && (
            <Box key="memory-pick" flexDirection="column" gap={0.3}>
              <Text size="caption" dimColor>{page.label}</Text>
              {screen.isBusy ? (
                <Text>{picked}</Text>
              ) : Select ? (
                <Select
                  key="memory-pick-list"
                  options={page.choices.map(choice => ({ value: choice.name, label: choice.label }))}
                  value={picked}
                  onSelect={given.onPick}
                />
              ) : (
                page.choices.map(choice => button(`memory-pick-${choice.name}`, `${choice.name === picked ? '◉' : '○'} ${choice.label}`, () => given.onPick(choice.name)))
              )}
            </Box>
          )}
          {page.keep && <Box flexDirection="row">{press('memory-keep', `${isOn ? '☑' : '☐'} ${page.keep.label}`, () => given.onKeepOld(!isOn))}</Box>}
          <Text key="memory-page-note" size="caption" dimColor>
            {page.note}
          </Text>
          <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="flex-end">
            {press('memory-cancel', page.cancel, () => given.onPage(null))}
            {picked !== null && press('memory-choose', page.pick, () => given.onChange({ action: 'primary', value: picked, keepOld: isOn }), true)}
          </Box>
        </Box>
      )
    }

    return (
      <Box key="memory-page" flexDirection="column" gap={1}>
        <Box key="memory-page-head" flexDirection="row" flexWrap="wrap" justifyContent="space-between" gap={1} alignItems="center">
          <Text weight="semibold">{page.title}</Text>
          {press('memory-back', page.back, () => given.onPage(null))}
        </Box>
        <Text key="memory-page-scope">{page.scope}</Text>
      </Box>
    )
  }

  // What opens a page of the tile: not while a change is on its way, nor for the page in sight.
  const door = (screen: VaultScreen, page: 'primary' | 'conventions', draw: (key: string, label: string, press: () => void) => unknown) => {
    const found = screen.isBusy ? undefined : screen.doors.find(d => d.page === page && !d.isOpen)

    return found ? (draw(`memory-door-${page}`, found.label, () => given.onPage(page)) as never) : null
  }

  const tile = (screen: VaultScreen) => (
    <Box key="memory-main" flexDirection="column" gap={0.5} borderStyle="round" borderColor="claude" paddingX={1} minHeight={Math.max(0, given.rows - AROUND_TILE - brainRows)}>
      <Box key="memory-head" flexDirection={isNarrow ? 'column' : 'row'} justifyContent="space-between" gap={isNarrow ? 0 : 2} alignItems={isNarrow ? 'flex-start' : 'center'}>
        <Box flexDirection="row" gap={1} alignItems="center" flexShrink={1}>
          {dot(screen)}
          <Text key="memory-name" weight="semibold" wrap="truncate-end">
            {screen.name}
          </Text>
        </Box>
        {rights(screen)}
      </Box>
      {line('memory-head-line', true)}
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
      {screen.notice && (
        <Text key="memory-notice" color={screen.notice.tone === 'warning' ? 'warning' : undefined}>
          {screen.notice.text}
        </Text>
      )}
      {screen.page ? pageOf(screen, screen.page) : recent(screen)}
      <Box key="memory-rest" flexGrow={1} />
      <Box key="memory-foot" flexDirection="column" gap={1}>
        <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
          <Box flexDirection="row">{door(screen, 'primary', (key, label, press) => button(key, label, press))}</Box>
          <Box flexDirection="row" gap={2} alignItems="center">
            {door(screen, 'conventions', (key, label, press) => button(key, label, press))}
            <Box flexDirection="row" gap={1} alignItems="center">
              <Text size="caption" color="claude">●</Text>
              <Text size="caption" dimColor>{screen.badge}</Text>
            </Box>
          </Box>
        </Box>
        {screen.soon && (
          <Text key="memory-soon" size="caption" dimColor>
            {`${screen.soon} ${given.oldPanel}`}
          </Text>
        )}
      </Box>
    </Box>
  )

  const recent = (screen: VaultScreen) => {
    const { files, sort } = screen.recent
    const extra = screen.notes.length + (screen.notice ? 1 : 0) + (screen.state !== 'open' ? 1 : 0) + (screen.soon ? 2 : 0)
    const list = listWindow({
      total: files.length,
      rows: given.rows,
      taken: extra * 1.5 + brainRows,
      top: given.top,
    })
    const height = list.size * FILE_ROWS
    const track = Math.max(1, height - 2.4)
    const arrow = (key: string, mark: string, label: string, to: number) =>
      to === list.top ? (
        <Text key={key} size="caption" dimColor>{mark}</Text>
      ) : (
        bare(key, label, <Box width={2} justifyContent="center" flexShrink={0}><Text size="caption">{mark}</Text></Box>, () => given.onTop(to))
      )
    const bar = list.isWhole ? null : (
      <Box key="memory-list-bar" flexDirection="column" alignItems="center" flexShrink={0} width={2}>
        {arrow('memory-list-up', '▲', view.list.before, list.before)}
        {Client ? (
          <Client key="memory-list-track" module="./memory-bar.tsx" width={2} height={track} props={{ total: files.length, size: list.size, top: list.top, rows: track }} />
        ) : (
          <Box flexDirection="column" height={track} width={1}>
            <Box height={(track * list.top) / files.length} flexShrink={0} />
            <Box height={(track * list.size) / files.length} width={1} flexShrink={0} backgroundColor="#a0a0a0" />
          </Box>
        )}
        {arrow('memory-list-down', '▼', view.list.after, list.after)}
      </Box>
    )

    return (
      <Box key="memory-recent" flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
          <Box flexDirection="row" gap={1} alignItems="center">
            <Text weight="semibold">{screen.recent.title}</Text>
            {screen.recent.count && (
              <Text key="memory-count" size="caption" dimColor>
                {screen.recent.count}
              </Text>
            )}
          </Box>
          {sort && bare('memory-sort', sort.title, <Text size="caption" color={ACCENT}>{`${sort.label} ⇅`}</Text>, () => given.onSort(sort.next))}
        </Box>
        <Box flexDirection="row" gap={1}>
        <Box key="memory-files" flexDirection="column" flexGrow={1} flexShrink={1}>
        {files.slice(list.top, list.top + list.size).map((file, at) => (
          <Box key={`memory-file-${list.top + at}`} flexDirection="column">
            {at > 0 && line(`memory-file-line-${at}`)}
            <Box flexDirection="row" justifyContent="space-between" gap={2} paddingY={0.2}>
              <Box flexShrink={1}>
                <Text size="caption">{file.path}</Text>
              </Box>
              <Box flexShrink={0}>
                <Text size="caption" dimColor>
                  {file.when}
                </Text>
              </Box>
            </Box>
          </Box>
        ))}
        </Box>
        {bar}
        </Box>
        <Text key="memory-recent-note" size="caption" dimColor>
          {screen.recent.note}
        </Text>
      </Box>
    )
  }

  const workspace = (screen: WorkspaceScreen) => {
    const { enrichment } = screen
    const { press, ask } = acting(screen.isBusy)

    return (
      <Box key="memory-workspace" flexDirection="column" gap={1} borderStyle="round" borderColor="inactive" paddingX={1} paddingY={0.5}>
        <Text weight="semibold">{screen.title}</Text>
        <Text key="memory-page-scope">{screen.scope}</Text>
        {screen.notice && (
          <Text key="memory-notice" weight="semibold" color={screen.notice.tone === 'warning' ? 'warning' : undefined}>
            {screen.notice.text}
          </Text>
        )}
        {screen.note && <Text key="memory-workspace-note" dimColor>{screen.note}</Text>}
        {enrichment && (
          <Box key="memory-enrich" flexDirection="column" gap={1}>
            <Text>{enrichment.title}</Text>
            {tabRow(
              'memory-enrich',
              enrichment.options.map(o => ({ id: o.mode, label: `${o.isChosen ? '✓ ' : ''}${o.label}`, isSelected: o.isShown })),
              given.columns - 4,
              screen.isBusy ? null : id => given.onMode(id as Enrichment),
              true,
            )}
            {enrichment.inForce && (
              <Text key="memory-enrich-other" size="caption" color="warning">
                {enrichment.inForce}
              </Text>
            )}
            {enrichment.question ? (
              ask(enrichment.question)
            ) : (
              <Box key="memory-enrich-one" flexDirection="column" gap={1}>
                <Text>{enrichment.text}</Text>
                <Text size="caption" dimColor>
                  {enrichment.hint}
                </Text>
                <Box flexDirection="row" justifyContent="flex-end">
                  {enrichment.choose.isDone ? (
                    <Text weight="semibold" color={ACCENT}>
                      {enrichment.choose.label}
                    </Text>
                  ) : (
                    press('memory-enrich-choose', enrichment.choose.label, () => given.onChange({ action: 'enrichment', value: enrichment.choose.mode }), true)
                  )}
                </Box>
              </Box>
            )}
          </Box>
        )}
        {line('memory-workspace-line')}
        <Text key="memory-workspace-soon" size="caption" dimColor>
          {`${screen.soon} ${given.oldPanel}`}
        </Text>
      </Box>
    )
  }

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

  const tabs = tabRow('memory-tab', view.tabs, given.columns, given.onTab)

  const { brain } = view
  const brainPicture = () => {
    // Its own proportions, narrower in a narrow pane.
    const width = given.columns < STACKED_UNDER ? 280 : 400

    return (
      <Box key="memory-brain" flexDirection="column" gap={0.5} borderStyle="round" borderColor="promptBorder" paddingX={1} alignItems="center">
          {brain.drawing && Svg && <Svg key="memory-brain-picture" source={pictureOf(brainDrawing(brain.drawing))} alt={brain.alt} width={width} height={Math.round((width * 285) / 400)} />}
          <Box key="memory-brain-names" flexDirection="row" flexWrap="wrap" columnGap={2} justifyContent="center">
            {brain.names.map(one =>
              bare(
                `memory-brain-name-${one.number}`,
                one.name,
                <Text size="caption">{`${one.number}. ${one.name}`}</Text>,
                () => given.onTab(one.tab),
              ),
            )}
          </Box>
        <Box key="memory-brain-legend" flexDirection="row" flexWrap="wrap" columnGap={2} justifyContent="center">
          {brain.legend.map(one => (
            <Box key={`memory-brain-${one.key}`} flexDirection="row" gap={1} alignItems="center">
              <Text size="caption" color={legendColor(one.key)}>■</Text>
              <Text size="caption" dimColor>{one.text}</Text>
            </Box>
          ))}
        </Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap={0.5}>
      <Box key="memory-project" flexDirection="row" gap={1}>
        <Text size="caption" dimColor>
          {view.project.title}
        </Text>
        <Text size="caption" weight="semibold">
          {view.project.name}
        </Text>
      </Box>
      <Box key="memory-title" flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
        <Box flexDirection="row" gap={2} alignItems="center">
          <Text weight="semibold">{view.title}</Text>
          {brain.drawing && bare('memory-brain-toggle', brain.label, <Text>{`🧠 ${brain.isOpen ? '▴' : '▾'}`}</Text>, given.onBrain)}
        </Box>
        {button('memory-workspace-open', view.workspace.label, () => given.onTab(view.workspace.id), view.workspace.isOpen)}
      </Box>
      {brain.drawing && brain.isOpen && brainPicture()}
      {tabs}
      <Box key="memory-air" height={0.3} />
      {view.screen.kind === 'vault' ? tile(view.screen) : view.screen.kind === 'workspace' ? workspace(view.screen) : words(view.screen)}
    </Box>
  )
}

import type { MemoryRecent, Snapshot, VaultRow } from '../../types'
import type { Enrichment, MemoryView, MessageScreen, PanelChange, PanelConventions, QuestionPage, PanelControls, PanelProject, PanelRecent, VaultScreen, WorkspaceScreen } from '../../src/helpers/memory-view.mjs'
import { ENRICHMENTS } from '../../src/helpers/memory-view.mjs'
import { LOOK_COLORS, brainDrawing, legendColor, pictureOf } from '../../src/helpers/memory-look.mjs'

// The new "Gestion de la mémoire" pane as Claude draws it. What it shows is
// decided in src/helpers/memory-view.mjs, its colours and its brain in
// memory-look.mjs, both shared with the page ChatGPT and Hermes show. A pane
// takes no page, so the frames are drawn here, to look like that page's.
// This file only turns the vault pane's own reading into the facts that module
// takes (`memoryFacts`), and its answer into elements (`drawMemory`): it reaches
// neither the router nor the engine. register.tsx does.

// Under this many cells the brain is drawn smaller, and the rights go on a line of their own.
const STACKED_UNDER = 48
const RIGHTS_STACKED_UNDER = 86
// The rows the unfolded rights take: three choices with a sentence each, and the button.
const RIGHTS_ROWS = 9.5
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
// The conventions' page has its table's head above the list; its rows hold a name and a description that wraps.
const AROUND_CONVENTIONS = 13.8
const FEWEST_CONVENTIONS = 2
const TABLE_HEAD = 1.03
// What stands beside a description, in cells: the frame, the second column, the bar and the blanks between.
const BESIDE_WHAT = 20
const STATE_COLUMN = 11
// The widest a bubble of help gets, in cells, and where one under the title begins.
const TIP_COLUMNS = 40
const UNDER_TITLE = 3.2
// Characters of the small text in a cell's width, a little under what is seen: a line too many is a blank, one too few hides the foot.
const SMALL = 1.5

/** The rows each convention takes, its name and its description wrapped. */
export function conventionRows(whats: string[], columns: number) {
  const width = Math.max(12, (columns - BESIDE_WHAT) * SMALL)

  return whats.map(what => 1.35 + 0.88 * Math.max(1, Math.ceil(cells(what) / width)))
}

const cells = (text: string) => [...text].length

/**
 * The part of the list on screen. The desktop scrolls a whole pane, never one
 * part of it: the list shows what fits, so that the tile's foot stays in view,
 * and a bar beside it moves it. Following the whole pane's scrolling instead made the tabs and
 * the foot tremble. No height known, or all of it fits: all of it.
 * `heights`: the rows of each line, where they differ. As many are shown as fit from the first one on.
 */
export function listWindow(given: { total: number; rows: number; taken: number; top: number; heights?: number[]; around?: number; fewest?: number }) {
  const { total, rows, taken, heights, around = AROUND_LIST, fewest = FEWEST_FILES } = given
  const room = rows > 0 ? rows - around - taken : Infinity
  // How many lines fit from one of them on, going down or up.
  const fitting = (from: number, step: 1 | -1) => {
    let count = 0
    let used = 0
    for (let at = from; at >= 0 && at < total; at += step) {
      used += heights?.[at] ?? FILE_ROWS
      if (count >= fewest && used > room) break
      count += 1
    }

    return count
  }
  // The first line shown once the list is at its end.
  const last = total - fitting(total - 1, -1)
  const top = Math.min(Math.max(0, given.top), last)
  const size = fitting(top, 1)

  // One line stays from a page to the next.
  return { top, size, last, room, isWhole: size === total, before: Math.max(0, top - fitting(top, -1) + 1), after: Math.min(last, top + Math.max(1, size - 1)) }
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
  /** The conventions as last read, of whichever vault, and why the last reading failed. */
  conventions?: { vault: string; items: { id: string; installed: boolean }[]; doubt?: 'elsewhere' | 'failed' | 'unknown' | null } | null
  conventionsFailure?: string | null
  /** The sentence for a router too old to say where the rules are. */
  oldRouter?: string
}): { project: PanelProject; recent?: PanelRecent; controls?: PanelControls; conventions?: PanelConventions } {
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
    conventions: {
      canOpen: row?.type === 'local',
      ...(row && from.conventions?.vault === row.name
        ? from.conventions.doubt
          ? { status: from.conventions.doubt === 'unknown' ? ('failed' as const) : from.conventions.doubt, detail: from.conventions.doubt === 'unknown' ? (from.oldRouter ?? null) : null }
          : { status: 'found', items: from.conventions.items.map(c => ({ id: c.id, isOn: c.installed })) }
        : from.conventionsFailure
          ? { status: 'failed', detail: from.conventionsFailure }
          : { status: 'reading' }),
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
    onPage: (page: 'primary' | 'conventions' | 'rights' | null) => void
    /** A right ticked in the unfolded list, not confirmed yet. */
    onTier: (tier: 'locked' | 'soft' | 'writable') => void
    onKeepOld: (isOn: boolean) => void
    onPick: (name: string) => void
    onMode: (mode: Enrichment) => void
    onSort: (next: string) => void
    onChange: (change: PanelChange) => void
    onAnswer: (isYes: boolean) => void
    /** A convention's own page of explanations. */
    onHelp: (id: string) => void
    /** Opens the closed primary. */
    onOpen: () => void
    onReadConventions: () => void
  },
) {
  const { Box, Text, Button, Svg, Select, Client } = els
  const isNarrow = given.columns < RIGHTS_STACKED_UNDER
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

  // Help while the pointer rests on an icon. `tipOn` is what it rests on, `tip` the bubble, which moves
  // nothing. What is drawn after a bubble hides it: so it opens upwards, or is drawn at the very end.
  const tipOn = (id: string, ...inside: unknown[]) => (
    <Box key={`memory-tip-on-${id}`} flexDirection="row" gap={1} alignItems="center" flexShrink={0} hover={{ scope: `memory-tip-${id}` }}>
      {inside as never}
    </Box>
  )
  const tip = (id: string, text: string | null | undefined, place: { top?: number; bottom?: number; left?: number; right?: number }) =>
    text ? (
      <Box
        key={`memory-tip-${id}`}
        position="absolute"
        {...place}
        width={Math.max(8, Math.min(TIP_COLUMNS, given.columns - 6, Math.ceil(cells(text) / SMALL) + 3))}
        display="none"
        hover={{ scope: `memory-tip-${id}`, display: 'flex' }}
        borderStyle="round"
        borderColor="promptBorder"
        backgroundColor="inverseText"
        paddingX={0.7}
      >
        <Text size="caption">{text}</Text>
      </Box>
    ) : null

  // The right in force alone, and an arrow that unfolds the three.
  const rights = (screen: VaultScreen) => (
    <Box key="memory-rights" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center" flexShrink={0}>
      <Text size="caption" dimColor>
        {screen.rights.title}
      </Text>
      {tipOn(
        'rights',
        <Text key="memory-rights-text" size="caption">
          {screen.rights.icon ?? screen.rights.text}
        </Text>,
        screen.rights.canChange &&
          !screen.isBusy &&
          bare('memory-rights-toggle', [`${screen.rights.text}.`, screen.rights.what, screen.rights.toggle].filter(Boolean).join(' '), <Box width={2} justifyContent="center"><Text size="caption">{screen.rights.isOpen ? '▴' : '▾'}</Text></Box>, () =>
            given.onPage(screen.rights.isOpen ? null : 'rights'),
          ),
      )}
    </Box>
  )

  // Unfolded: one box to tick a line, and nothing changes before the button.
  const rightsChoice = (screen: VaultScreen) => {
    const { confirm } = screen.rights

    return (
      <Box key="memory-rights-choice" flexDirection="column" gap={0.4}>
        {screen.rights.tiers.map(r => {
          const mark = <Text weight={r.isPicked ? 'semibold' : undefined}>{`${r.isPicked ? '☑' : '☐'} ${r.icon} ${r.label}`}</Text>

          return (
            <Box key={`memory-right-${r.tier}`} flexDirection="column">
              <Box flexDirection="row">{r.isPicked || screen.isBusy ? <Box paddingX={0.65}>{mark}</Box> : bare(`memory-tier-${r.tier}`, r.label, mark, () => given.onTier(r.tier))}</Box>
              <Box paddingLeft={3.5}>
                <Text size="caption" dimColor>
                  {r.what}
                </Text>
              </Box>
            </Box>
          )
        })}
        <Box flexDirection="row" justifyContent="flex-end" alignItems="center" minHeight={1.5}>
          {confirm && !screen.isBusy && button('memory-rights-confirm', confirm.label, () => given.onChange({ action: 'rights', value: confirm.tier }), true)}
        </Box>
        {line('memory-rights-line')}
      </Box>
    )
  }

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

    const heights = conventionRows(page.items.map(c => c.what), given.columns)
    const list = listWindow({
      total: page.items.length,
      rows: given.rows,
      taken: besides(screen) + (page.note ? 1.5 : 0),
      top: given.top,
      heights,
      around: AROUND_CONVENTIONS,
      fewest: FEWEST_CONVENTIONS,
    })
    // The table reaches the foot: its lines share what they leave. On a pane too low, it is as tall as its lines.
    const shown = heights.slice(list.top, list.top + list.size).reduce((sum, h) => sum + h, 0)
    const tall = list.isWhole ? undefined : TABLE_HEAD + Math.max(list.room, shown)

    return (
      <Box key="memory-page" flexDirection="column" gap={0.5}>
        <Box key="memory-page-head" flexDirection="row" gap={1} alignItems="center">
          <Text weight="semibold">{page.title}</Text>
          {page.count && (
            <Text size="caption" dimColor>
              {page.count}
            </Text>
          )}
        </Box>
        <Text key="memory-page-scope" size="caption">{page.scope}</Text>
        {page.note && (
          <Box key="memory-conventions-note" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
            <Text size="caption" color={page.note.tone === 'warning' ? 'warning' : undefined}>
              {page.note.text}
            </Text>
            {page.open && press('memory-conventions-open', page.open, given.onOpen)}
            {page.canRetry && press('memory-conventions-retry', view.retry, given.onReadConventions)}
          </Box>
        )}
        {page.items.length > 0 && (
          <Box flexDirection="row" gap={1}>
            <Box key="memory-conventions" flexDirection="column" flexGrow={1} flexShrink={1} minHeight={tall}>
              <Box key="memory-conventions-head" flexDirection="row" alignItems="stretch" backgroundColor={FAINT}>
                <Box flexGrow={1} flexShrink={1} paddingX={0.5} paddingY={0.2}><Text size="caption" weight="semibold">{page.columns.name}</Text></Box>
                {columnLine()}
                <Box width={STATE_COLUMN} flexShrink={0} justifyContent="center" paddingY={0.2}><Text size="caption" weight="semibold">{page.columns.state}</Text></Box>
              </Box>
              {page.items.slice(list.top, list.top + list.size).map((one, at) => (
                <Box key={`memory-convention-${one.id}`} flexDirection="column" flexGrow={1}>
                  {at > 0 && line(`memory-convention-line-${one.id}`)}
                  <Box flexDirection="row" alignItems="stretch" flexGrow={1}>
                    <Box key={`memory-convention-text-${one.id}`} flexDirection="column" justifyContent="center" flexShrink={1} flexGrow={1} paddingX={0.5} paddingY={0.25}>
                      <Box flexDirection="row" gap={1} alignItems="center">
                        <Text weight="semibold">{one.name}</Text>
                        {tipOn(`help-${one.id}`, bare(`memory-convention-help-${one.id}`, one.help, <Box width={2} justifyContent="center"><Text weight="semibold" dimColor>?</Text></Box>, () => given.onHelp(one.id)))}
                        {tip(`help-${one.id}`, one.help, { bottom: 1.4, left: 0 })}
                      </Box>
                      <Text size="caption" dimColor>
                        {one.what}
                      </Text>
                    </Box>
                    {columnLine()}
                    <Box key={`memory-convention-choice-${one.id}`} width={STATE_COLUMN} flexDirection="row" gap={0.5} flexShrink={0} justifyContent="center" alignItems="center">
                      {one.choices.map(choice => radio(one, choice, screen.isBusy))}
                    </Box>
                  </Box>
                </Box>
              ))}
            </Box>
            {barOf(list, page.items.length, tall ?? 0)}
          </Box>
        )}
      </Box>
    )
  }

  // The line between the table's two columns.
  const columnLine = () => <Box width={LINE * 2} flexShrink={0} backgroundColor="promptBorder" />

  // Yes or no: one of the two holds, and only the other can be pressed.
  const radio = (one: { id: string; isOn: boolean; press: string | null }, choice: { isOn: boolean; label: string }, isBusy: boolean) => {
    const isChosen = choice.isOn === one.isOn
    const mark = (
      <Text size="caption" weight={isChosen ? 'semibold' : undefined} color={isChosen && one.isOn ? ACCENT : undefined} dimColor={!isChosen}>
        {`${isChosen ? '◉' : '○'} ${choice.label}`}
      </Text>
    )

    return !isChosen && one.press && !isBusy ? (
      bare(`memory-convention-switch-${one.id}`, one.press, mark, () => given.onChange({ action: 'convention', value: one.id, isOn: choice.isOn }))
    ) : (
      <Box key={`memory-convention-${choice.isOn ? 'yes' : 'no'}-${one.id}`} paddingX={0.65}>{mark}</Box>
    )
  }

  // The rows of what may stand between the tile's head and its list, and under it.
  const besides = (screen: VaultScreen) =>
    (screen.notes.length + (screen.notice ? 1 : 0) + (screen.state !== 'open' ? 1 : 0) + (screen.soon ? 2 : 0)) * 1.5 +
    (screen.rights.isOpen ? RIGHTS_ROWS : 0) +
    (isNarrow ? 1 : 0) +
    brainRows

  // The grey bar beside a list that does not fit, or nothing.
  const barOf = (list: ReturnType<typeof listWindow>, total: number, tall: number) => {
    if (list.isWhole) return null
    const track = Math.max(1, tall - 2)
    const arrow = (key: string, mark: string, label: string, to: number) =>
      to === list.top ? (
        <Text key={key} size="caption" dimColor>{mark}</Text>
      ) : (
        tipOn(key, bare(key, label, <Box width={2} justifyContent="center" flexShrink={0}><Text size="caption">{mark}</Text></Box>, () => given.onTop(to)), tip(key, label, { bottom: 1.3, right: 0 }))
      )

    return (
      <Box key="memory-list-bar" flexDirection="column" alignItems="center" flexShrink={0} width={2}>
        {arrow('memory-list-up', '▲', view.list.before, list.before)}
        {Client ? (
          <Client key="memory-list-track" module="./memory-bar.tsx" width={2} height={track} props={{ total, size: list.size, top: list.top, last: list.last, rows: track }} />
        ) : (
          <Box flexDirection="column" height={track} width={1}>
            <Box height={(track * list.top) / total} flexShrink={0} />
            <Box height={(track * list.size) / total} width={1} flexShrink={0} backgroundColor="#a0a0a0" />
          </Box>
        )}
        {arrow('memory-list-down', '▼', view.list.after, list.after)}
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
          {tipOn('state', dot(screen), tip('state', screen.stateTip, { bottom: 1.4, left: 0 }))}
          <Text key="memory-name" weight="semibold" wrap="truncate-end">
            {screen.name}
          </Text>
        </Box>
        {rights(screen)}
        {tip('rights', screen.rights.tip, { bottom: 1.5, right: 0 })}
      </Box>
      {line('memory-head-line', true)}
      {screen.rights.isOpen && rightsChoice(screen)}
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
            {door(screen, 'conventions', (key, label, press) => tipOn('conventions', button(key, label, press)))}
            {/* Where the page was opened: an arrow closes it. Its word is for a screen reader. */}
            {screen.page?.kind === 'conventions' && !screen.isBusy && tipOn('back',
              <Button key="memory-back" label={screen.page.back} variant="secondary" onPress={() => given.onPage(null)}>
                <Text weight="semibold">←</Text>
              </Button>,
            )}
            <Box flexDirection="row" gap={1} alignItems="center">
              <Text size="caption" color="claude">●</Text>
              <Text size="caption" dimColor>{screen.badge}</Text>
            </Box>
          </Box>
          {tip('conventions', screen.isBusy ? null : screen.doors.find(d => d.page === 'conventions' && !d.isOpen)?.tip, { bottom: 2, right: 0 })}
          {tip('back', screen.page?.kind === 'conventions' && !screen.isBusy ? screen.page.back : null, { bottom: 2, right: 0 })}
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
    const list = listWindow({ total: files.length, rows: given.rows, taken: besides(screen), top: given.top })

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
          {sort && tipOn('sort', bare('memory-sort', sort.title, <Text size="caption" color={ACCENT}>{`${sort.label} ⇅`}</Text>, () => given.onSort(sort.next)))}
          {tip('sort', sort?.title, { bottom: 1.4, right: 0 })}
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
        {barOf(list, files.length, list.size * FILE_ROWS)}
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
  // Too narrow, the button goes under the title: so does its bubble.
  const isTitleOnTwoLines = cells(view.title) + cells(view.workspace.label) + 14 > given.columns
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
          {brain.drawing && tipOn('brain', bare('memory-brain-toggle', brain.label, <Text>{`🧠 ${brain.isOpen ? '▴' : '▾'}`}</Text>, given.onBrain))}
        </Box>
        {tipOn('workspace', button('memory-workspace-open', view.workspace.label, () => given.onTab(view.workspace.id), view.workspace.isOpen))}
      </Box>
      {brain.drawing && brain.isOpen && brainPicture()}
      {tabs}
      <Box key="memory-air" height={0.3} />
      {view.screen.kind === 'vault' ? tile(view.screen) : view.screen.kind === 'workspace' ? workspace(view.screen) : words(view.screen)}
      {brain.drawing && tip('brain', brain.label, { top: UNDER_TITLE, left: 0 })}
      {tip('workspace', view.workspace.tip, { top: UNDER_TITLE + (isTitleOnTwoLines ? 2 : 0), right: 0 })}
    </Box>
  )
}

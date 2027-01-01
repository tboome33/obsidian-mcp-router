import type { FamilyAccess, MemoryRecent, PanelSettings, Secondary, Snapshot, VaultRow, WorkspaceHooks } from '../../types'
import type {
  Act, Block, BlocksScreen, Card, CardSet, CardStep, Do, Enrichment, MemoryView, MessageScreen, Option, PanelChange, PanelControls, PanelConventions, PanelProject, PanelRecent, PanelVault, QuestionPage, Side,
  Rights, VaultScreen, WorkspaceScreen,
} from '../../src/helpers/memory-view.mjs'
import { ENRICHMENTS, cardsThatFit, describedAs } from '../../src/helpers/memory-view.mjs'
import { LOOK_COLORS, legendColor, githubDrawing, libraryPicture, lockDrawing, pencilDrawing, pictureOf, switchDrawing } from '../../src/helpers/memory-look.mjs'

// The new "Gestion de la mémoire" pane as Claude draws it. What it shows is
// decided in src/helpers/memory-view.mjs, its colours and its library in
// memory-look.mjs, both shared with the page ChatGPT and Hermes show. A pane
// takes no page, so the frames are drawn here, to look like that page's.
// This file only turns the vault pane's own reading into the facts that module
// takes (`memoryFacts`), and its answer into elements (`drawMemory`): it reaches
// neither the router nor the engine. register.tsx does.

// Under this many cells the library is a table alone: its shelves could not be read. Nor could two lists side by side.
const SHELVES_FROM = 58
const RIGHTS_STACKED_UNDER = 86
// The rows the unfolded rights take: three choices with a sentence each, and the button.
const RIGHTS_ROWS = 9.5
// Around a page made of blocks, measured in the application: the head of the pane, then the page's own title and its
// buttons; the page that links vaults has more under its lists.
const AROUND_NAMED = 7
const AROUND_BLOCKS = 9.5
const AROUND_LINKING = 11
// What a frame and its title take, the blank under a block, a button, and a line of small text.
const FRAME_ROWS = 2
const ACT_ROWS = 1.5
const SMALL_ROWS = 0.85
// A number of three figures and its button.
const COUNT_FIELD = 15
// The page that links vaults: the rows of a name, of a list's own frame and title, of its search, of the arrows between two lists one under the other. Measured in the application.
const PICK_ROWS = 1.22
const SIDE_ROWS = 2.5
const FIND_ROWS = 1.75
const ARROW_ROWS = 2.6
const FEWEST_PICKS = 3
const HOOK_GUIDES = 'https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/features/'
const CONVENTION_GUIDES = 'https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/conventions/'
const BLOCK_GAP = 0.5
const ACCENT = LOOK_COLORS.accent[0]
const PENCIL = pictureOf(pencilDrawing(ACCENT))
const GITHUB = pictureOf(githubDrawing())
const LOCK = pictureOf(lockDrawing())
// A line between two rows: thinner than a cell, in a grey of the person's theme.
const LINE = 0.06
// What stands above and below the tile, in rows: the tile takes the rest of the pane.
const AROUND_TILE = 5.6

// Seen on a light ground as on a dark one.
const FAINT = '#8080802e'
// The application's own button, as measured there, in points: its height, and the radius of its corners.
const BUTTON_HIGH = 28
const BUTTON_ROUND = 8
const buttonFrame = (width: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${BUTTON_HIGH}" viewBox="0 0 ${width} ${BUTTON_HIGH}"><rect x="0.5" y="0.5" width="${width - 1}" height="${BUTTON_HIGH - 1}" rx="${BUTTON_ROUND - 0.5}" fill="none" stroke="#808080" stroke-opacity="0.4"/></svg>`
// Its two sides, GitHub's mark and the blank after it, then its words, a little wider than they were seen.
const guideWidth = (label: string) => 48 + 7 * [...label].length
// The ground of a ticked vault, as in `page.css`.
const PICKED = `${ACCENT}29`
// The rows a file takes, and those of all that is around the list: the head of the pane and of the tile, then its foot.
const FILE_ROWS = 1.12
const AROUND_LIST = 12.8
// The library: its caption and its legend, then the picture, about two fifths of a row a cell of its width, less the frame.
const brainRowsAt = (columns: number) => 4 + (columns < SHELVES_FROM ? 11 : 0.36 * Math.min(170, columns - 5))
/** Nothing to see, but a size: an image keeps its proportions when the application narrows it. */
const blankOf = (width: number, height: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><path d="M0 0" fill="none"/></svg>`
const FEWEST_FILES = 5
// Around the cards that turn a function on or off: in a vault's tile, then on the hooks' own page. The bar under them never leaves.
const AROUND_CARDS = { tile: 12.9, page: 10.6 }
// A card's frame and its name, and one that shows no more than its name, for want of room.
const CARD_ROWS = 2.25
const SLIM_ROWS = 2.25
// The line that unfolds its help, alone.
const FOLD_ROWS = 1
const CARD_GAP = 0.4
// Under this many columns, the way to the guide is above the card's other buttons: beside them it would be cut.
const GUIDE_BESIDE_FROM = 54
// The blank it makes, in rows.
const CARD_BLANK = 0.25
// What is said above the cards, on one line: as high as the line it takes the place of.
const NOTICE_ROWS = 1.35
// A pane that does not say how high it is.
const USUAL_ROWS = 44
// The widest a bubble of help gets, in cells, and where one under the title begins.
const TIP_COLUMNS = 40
const UNDER_TITLE = 3.2
// As wide as it is high: a cell is about half as wide as a row is high.
const RING = { columns: 2.1, rows: 1 }
// Characters of the small text in a cell's width, a little under what is seen: a line too many is a blank, one too few hides the foot.
const SMALL = 1.5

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
  return { top, size, last, room, isWhole: size === total, before: Math.max(0, top - Math.max(1, fitting(top, -1) - 1)), after: Math.min(last, top + Math.max(1, size - 1)) }
}

/** The blanks each side of a tab's label, or null: no room for frames. Tighter only where the pane is too narrow. */
export function tabPad(labels: string[], columns: number): number | null {
  const words = labels.reduce((sum, label) => sum + cells(label), 0) + labels.length - 1

  return [2, 1].find(pad => words + labels.length * 2 * (pad + 1) <= columns) ?? null
}

const stateOf = (row: VaultRow & { isTurnedOff?: boolean }): PanelVault['state'] => {
  if (row.isTurnedOff) return 'disabled'
  if (row.online === true) return 'open'
  if (row.online === null) return 'not-checked'

  if (row.type === 'remote') return 'unreachable'

  // A vault the router has no line for: neither "closed" nor "remote" is known.
  return row.type === 'local' ? 'closed' : 'not-checked'
}

const kindOf = (row: VaultRow | undefined) => (row?.type === 'remote' || row?.type === 'local' ? (row.type as 'remote' | 'local') : null)
// A vault of this machine, closed, whose folder Obsidian does list: what a press can open.
const isOpenable = (row: VaultRow) => row.type === 'local' && row.online === false && Boolean(row.path) && row.isListedExactly === true

/** The files last read of a vault; the few of the vaults' own list where that reading was refused. */
const recentFor = (name: string, held: MemoryRecent | undefined | null, snap: Snapshot): PanelRecent =>
  !held ? { status: 'reading' } : (held.recent ?? { status: 'short', files: snap.activity?.[name]?.recent ?? [], rule: held.refusedRule })

/** The facts as this session's own router gives them, in the form every application uses. */
// Rights kept for the whole computer hold over what this workspace's own entry says, the strictest first, as the router does.
export function tierInForce(settings: PanelSettings | null | undefined, s: { name: string; mode?: Secondary['mode'] | null }) {
  // Not read: only the strictest is certain.
  if (!settings) {
    return s.mode === 'locked' ? ('locked' as const) : null
  }
  const isFixed = settings.fixed.includes(s.name)
  const isWritable = settings.writableEverywhere.includes(s.name)

  return s.mode === 'locked' || (isFixed && !isWritable) ? ('locked' as const) : isFixed ? ('writable' as const) : (s.mode ?? null)
}

/** Is the session held to its primary now? The saved limit may have been lifted, or another vault hold it; an older router does not say. */
export function isLimitedNow(snap: Snapshot): boolean {
  return snap.isLocked === true && (snap.lockedTo === snap.primary?.name || snap.isLockSaid !== true)
}

export function memoryFacts(from: {
  label: string
  snap: Snapshot | null
  error: string | null
  isRefusal: boolean
  held: MemoryRecent | null
  /** The last files of the vaults that are not the primary, each as read. */
  others?: Record<string, MemoryRecent>
  /** The family vault and where it stands, as the person's own script says; null: not known. */
  family?: FamilyAccess | null
  /** They were read on other links than those drawn: no question about them would be sure. */
  isFamilyAhead?: boolean
  /** Why that could not be read, where asking again may help. */
  familyFailure?: string | null
  /** How the panel is shown here, and the rights written for the whole computer; null: not known. */
  settings?: PanelSettings | null
  hooks?: WorkspaceHooks | null
  /** The closed vaults Obsidian was asked to open. */
  waiting?: string[]
  /** The vault whose conventions are asked for, where it is not the primary. */
  asked?: string | null
  /** The router gave the binding as its file holds it, one entry whose every link may be named. */
  isEntryKnown?: boolean
  /** The conventions as last read, of whichever vault, and why the last reading failed. */
  conventions?: { vault: string; items: { id: string; installed: boolean }[]; doubt?: 'elsewhere' | 'failed' | 'unknown' | null; readAt?: number } | null
  conventionsFailure?: string | null
  /** The sentence for a router too old to say where the rules are. */
  oldRouter?: string
}): { project: PanelProject; recent?: PanelRecent; others?: Record<string, PanelRecent>; controls?: PanelControls; conventions?: PanelConventions } {
  const { label, snap, error, held } = from
  // After a failed reading, what was read before is not shown as if it still held.
  if (error !== null) {
    if (!from.isRefusal) return { project: { status: 'silent', label, detail: error } }

    // The refusal's text is the vault pane's, about its own links and buttons: only its rule is kept.
    return { project: { status: 'blocked', label, detail: error, rule: /mcp__[\w-]+__list_vaults/.exec(error)?.[0] ?? null } }
  }
  if (!snap) return { project: { status: 'reading', label } }
  const off = new Map((snap.turnedOff ?? []).map(v => [v.name, v.type]))
  const said = <Row extends VaultRow>(v: Row) => (off.has(v.name) ? { ...v, online: null, type: v.type ?? off.get(v.name) ?? null, isTurnedOff: true } : v)
  const isUnlisted = (name: string) => snap.listed !== undefined && !snap.listed.includes(name)
  const row = snap.primary && said(snap.primary)
  const fam = from.family && !from.family.invalid ? from.family : null
  const familyName = fam?.familyVault ?? null
  const familyNames = [familyName, ...(fam?.familyNames ?? [])]
  const openable = (fam?.openable ?? []).filter(name => !familyNames.includes(name))
  // Another name of the family vault is no secondary to show, nor to unlink here.
  const isOrdinary = (v: { name: string }) => v.name === familyName || !familyNames.includes(v.name)
  const secondaries = (snap.secondaries ?? []).filter(isOrdinary)
  const pausedOnes = (snap.paused ?? []).filter(isOrdinary)
  const linked: Secondary[] = [...secondaries, ...pausedOnes]
  const free = snap.available ?? []
  const rows: VaultRow[] = [...(row ? [row] : []), ...linked, ...free]
  // In use here and not linked: a vault of this workspace all the same.
  const familyRow = familyName !== null && fam?.activeHere && familyName !== row?.name && !linked.some(v => v.name === familyName)
    // Turned on is a fact of its own: the router may have no line for that vault now.
    ? (rows.find(v => v.name === familyName) ?? said({ name: familyName, online: null, type: null, description: null, uiUrl: null })) : undefined
  // Its own setting says it is restricted to its primary; what holds now is the session's lock, which may have been lifted, or be elsewhere.
  const isLimited = isLimitedNow(snap)
  // Restricted to its primary by its own setting, which a press here undoes: that is no other lock.
  const isOwnLock = snap.isLocked && snap.lockedTo === row?.name
  // Nothing holds a write back in a vault that is not linked: the rights kept for the whole computer are the secondaries' (vault-reach.mjs).
  const familyVault: PanelVault[] = familyRow
    ? [{ name: familyRow.name, role: null, family: true, kind: kindOf(familyRow), state: stateOf(familyRow), isUnlisted: isUnlisted(familyRow.name), writeTier: 'writable' }]
    : []
  const tierOf = (s: { name: string; mode?: Secondary['mode'] | null }) => tierInForce(from.settings, s)
  const conventionsOf = from.asked ? (rows.find(v => v.name === from.asked) ?? (familyRow?.name === from.asked ? familyRow : undefined)) : row

  return {
    project: {
      status: 'known',
      label,
      vaults: row
        ? [
            {
              name: row.name,
              role: 'primary',
              family: row.name === familyName,
              kind: kindOf(row),
              writeTier: snap.primaryMode ?? null,
              exclusive: isLimited,
              isUnlisted: isUnlisted(row.name),
              state: stateOf(row),
            },
            ...[...secondaries.map(s => ({ s: said(s), paused: false })), ...pausedOnes.map(s => ({ s: said(s), paused: true }))].map(
              ({ s, paused }) => ({
                name: s.name,
                role: 'secondary' as const,
                family: s.name === familyName,
                kind: kindOf(s),
                writeTier: tierOf(s),
                paused,
                isUnlisted: isUnlisted(s.name),
                state: stateOf(s),
              }),
            ),
            ...familyVault,
          ]
        : familyVault,
      // Hidden, or not known to be absent (the file may name one the router does not apply yet): the same words, which do not say "none".
      primaryAbsence: snap.hiddenLink === 'primary' || snap.isBindingUnread || snap.isBindingBehind ? 'hidden' : 'none',
      lockedTo: isOwnLock ? null : snap.lockedTo,
      lockedHidden: snap.isLockedHidden === true,
      // This session's own router says what is in force; elsewhere only the saved settings are known.
      isLive: true,
      isLimitSaved: snap.isLocked && !isLimited && !snap.lockedTo && !snap.isLockedHidden,
      inheritedFrom: snap.inheritedFrom ?? null,
      isImported: snap.isImported,
    },
    // An older router has no `read_recent_files`, and the permissions may refuse
    // it: the few files `list_vaults` gave are then shown, said to be a short list.
    recent: !row || held?.vault !== row.name ? { status: 'reading' } : recentFor(row.name, held, snap),
    others: Object.fromEntries(rows.filter(v => v !== row).map(v => [v.name, recentFor(v.name, from.others?.[v.name], snap)])),
    // This session's router makes the changes: the same tools as the vault pane's, under the same permissions.
    controls: {
      status: 'allowed',
      links: from.isEntryKnown === true && !snap.inheritedFrom && (!snap.lockedTo || isOwnLock) && !snap.isLockedHidden,
      enrichment: ENRICHMENTS.includes(snap.autoEnrichMode as Enrichment) ? (snap.autoEnrichMode as Enrichment) : 'ClaudeAsk',
      inForce: snap.autoEnrichMode ?? 'ClaudeAsk',
      search: snap.searchScope ?? null,
      isFixedUnread: !from.settings,
      fixed: linked.map(v => v.name).filter(name => from.settings?.fixed.includes(name)),
      ...(from.settings && row ? { primaryBeside: !isOrdinary(row) ? ('never' as const) : from.settings.writableEverywhere.includes(row.name) ? ('writable' as const) : from.settings.fixed.includes(row.name) ? ('locked' as const) : ('soft' as const) } : {}),
      openable: rows.filter(isOpenable).map(v => v.name),
      // One that would be writable at once, for every project, is linked where that is said.
      // That setting not read, no one can be told apart from it: none is offered, but as the primary, which it does not concern.
      // Nor can the family's vault be told apart while its settings are not read: none is, as either.
      candidates: (fam && (from.settings || !row) ? free : [])
        .filter(v => kindOf(v) !== null && !familyNames.includes(v.name) && !from.settings?.writableEverywhere.includes(v.name))
        .map(v => ({ name: v.name, kind: fam?.places?.[v.name] === 'thisMachine' ? ('local' as const) : kindOf(v)!, isReadOnly: from.settings?.fixed.includes(v.name) === true })),
      ...(from.settings ? { counts: from.settings.counts, hidesFamily: from.settings.hidesFamily } : {}),
      // Only what this session's router lists too: a vault it hides is not told by the library.
      canDescribe: Boolean(from.settings?.library),
      // The mod asks the AI itself, and reads the vault as this session may.
      // An application too old to have an AI to ask cannot be told beforehand: the press then says that it failed.
      suggests: 'field',
      suggestable: rows.map(v => v.name),
      library: from.settings?.library ? { ...from.settings.library, books: from.settings.library.books.filter(b => rows.some(v => v.name === b.name) && (b.name === familyRow?.name || linked.some(v => v.name === b.name) || b.name === row?.name || !familyNames.includes(b.name))) } : null,
      ...(from.hooks ? { hooks: { always: from.hooks.alwaysOn, chosen: from.hooks.optIn.map(h => ({ name: h.name, isOn: h.enabled, isEverywhere: h.global })), canChange: true, guides: HOOK_GUIDES } } : from.hooks === null ? { hooks: null } : {}),
      ...(fam ? {
        isFamilyOff: fam.allowWorkspaceActivation !== true,
        family: familyName === null ? ('none' as const) : ('ready' as const),
        familyName,
        isFamilyAhead: from.isFamilyAhead === true,
        // The same vault under another name is no other vault, and one the router does not load is no choice.
        familyVaults: fam.vaults.filter(name => name === familyName || (!familyNames.includes(name) && (fam.invalid || !fam.openable || fam.openable.includes(name)))).map(name => ({ name, kind: fam.places?.[name] === 'thisMachine' ? ('local' as const) : ('remote' as const), isSilent: rows.find(v => v.name === name)?.online === false, ...(fam.pausedHere ? { isPaused: fam.pausedHere.includes(name) } : {}) })),
        // Seen on screen where the primary is: said by the script alone where it is not.
        isLimitUnseen: !row && fam.isLimitedHere === true,
      } : {}),
      canOpenAll: true,
      isFamilyUnread: !fam,
      openVaults: fam && !fam.invalid ? {
        isAll: fam.isReachOpen === true,
        // The family vault is never offered. One on the list that can no longer be opened, a name of the family's since too, can still be taken out.
        vaults: [...openable.map(name => ({ name, isOpen: fam.openVaults.includes(name), isKnown: true })), ...fam.openVaults.filter(name => !openable.includes(name)).map(name => ({ name, isOpen: true, isKnown: false }))],
      } : null,
      ...(!fam && from.familyFailure ? { familyWhy: from.familyFailure } : {}),
      isOpening: from.waiting ?? [],
      hasGuides: true,
      hasConsole: true,
    },
    conventions: {
      canOpen: conventionsOf ? isOpenable(conventionsOf) : false,
      ...(conventionsOf && from.conventions?.vault === conventionsOf.name
        ? from.conventions.doubt
          ? { status: from.conventions.doubt === 'unknown' ? ('failed' as const) : from.conventions.doubt, detail: from.conventions.doubt === 'unknown' ? (from.oldRouter ?? null) : null }
          : { status: 'found', guides: CONVENTION_GUIDES, items: from.conventions.items.map(c => ({ id: c.id, isOn: c.installed })), at: from.conventions.readAt === undefined ? null : new Date(from.conventions.readAt).toISOString() }
        : from.conventionsFailure
          ? { status: 'failed', detail: from.conventionsFailure }
          : { status: 'reading' }),
    },
  }
}

/** A page of blocks cut in the lines it can be shown by: a frame is drawn again around those of its lines that are in sight. */
type Piece = { key: string; rows: number; box: { id: string; title: string; count: string | null } | null; draw: () => unknown }

/** `els`: the drawing surface's own elements; `Svg` where it has one. */
export function drawMemory(
  view: MemoryView,
  els: { Box: any; Text: any; Button: any; Svg: any; Select: any; Client: any; Input?: any },
  given: {
    columns: number
    /** How many rows the pane shows, 0 when nobody said. */
    rows: number
    marks: { open: string; closed: string; unreachable: string }
    onTab: (id: string) => void
    onBrain: () => void
    /** The first file on screen. */
    top: number
    onTop: (top: number) => void
    onRetry: () => void
    /** What was being written when it was last sent, kept in the field when nothing was saved. */
    typed: { vault: string; said: string } | null
    /** What is searched for among the vaults that can be linked. */
    onFind: (said: string) => void
    /** `of`: whose text it is and what the field was drawn with. */
    onType: (of: string, said: string) => void
    /** `of` null: `drawn` is itself what was typed. */
    onTyped: (vault: string, of: string | null, drawn: string, send: (said: string) => void) => void
    /** What a press asks, as the shared description says it. */
    onDo: (what: Do) => void
    /** A page of a vault's tile; `vault`: whose, null for the primary. */
    onPage: (page: 'primary' | 'conventions' | 'rights' | null, vault: string | null) => void
    /** A right ticked in the unfolded list, not confirmed yet. */
    onTier: (tier: 'locked' | 'soft' | 'writable', vault: string | null) => void
    onKeepOld: (isOn: boolean) => void
    onPick: (name: string) => void
    onMode: (mode: Enrichment) => void
    onSort: (next: string) => void
    onChange: (change: PanelChange) => void
    onAnswer: (answer: boolean | 'other') => void
    /** Opens a closed vault; null: the primary. */
    onOpen: (vault: string | null) => void
    /** The words of the control for a number, where nothing can be typed. */
    words: { set: string; less: (label: string) => string; more: (label: string) => string }
    onReadConventions: () => void
  },
) {
  const { Box, Text, Button, Svg, Select, Client, Input } = els
  const isNarrow = given.columns < RIGHTS_STACKED_UNDER
  const brainRows = view.brain.drawing && view.brain.isOpen ? brainRowsAt(given.columns) : 0

  // Several vaults on one screen: each one's parts are told apart by its name.
  const of = (vault: string | null) => (vault === null ? '' : `-${vault}`)
  const dot = (screen: { tone: string; stateText: string }, vault: string | null = null) => {
    const isOk = screen.tone === 'ok'
    const isBad = screen.tone === 'bad'
    if (Svg) {
      const source = isOk ? given.marks.open : isBad ? given.marks.unreachable : given.marks.closed

      return <Svg key={`memory-dot${of(vault)}`} source={source} alt={screen.stateText} width={12} height={12} />
    }

    return <Text key={`memory-dot${of(vault)}`}>{isOk ? '●' : isBad ? '✕' : '○'}</Text>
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
  // A group's name has at most 64 characters.
  const scopeOf = (id: string) => `memory-tip-${id}`.slice(0, 64)
  const tipOn = (id: string, ...inside: unknown[]) => (
    <Box key={`memory-tip-on-${id}`} flexDirection="row" gap={1} alignItems="center" flexShrink={0} hover={{ scope: scopeOf(id) }}>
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
        hover={{ scope: scopeOf(id), display: 'flex' }}
        borderStyle="round"
        borderColor="promptBorder"
        backgroundColor="inverseText"
        paddingX={0.7}
      >
        <Text size="caption">{text}</Text>
      </Box>
    ) : null

  const pencil = () => !Svg ? <Text weight="semibold" color={ACCENT}>✎</Text> : (
    <Box width={RING.columns + 0.7} height={RING.rows} paddingX={0} paddingY={0} justifyContent="center" alignItems="center" borderStyle="round" borderColor={ACCENT}>
      <Svg source={PENCIL} alt="" width={13} height={13} />
    </Box>
  )

  // The right in force alone, and a pencil that unfolds the three.
  const rights = (one: Rights, isBusy: boolean) => (
    <Box key={`memory-rights${of(one.vault)}`} flexDirection="row" flexWrap="wrap" gap={1} alignItems="center" flexShrink={0}>
      <Text size="caption" dimColor>
        {one.title}
      </Text>
      {tipOn(
        `rights${of(one.vault)}`,
        <Text key={`memory-rights-text${of(one.vault)}`} size="caption">
          {one.icon ?? one.text}
        </Text>,
        one.canChange &&
          !isBusy &&
          bare(`memory-rights-toggle${of(one.vault)}`, [`${one.text}.`, one.what, one.toggle].filter(Boolean).join(' '), pencil(), () =>
            given.onPage(one.isOpen ? null : 'rights', one.vault),
          ),
      )}
    </Box>
  )

  // Unfolded: one box to tick a line, and nothing changes before the button.
  const rightsChoice = (one: Rights, isBusy: boolean) => {
    const { confirm } = one

    return (
      <Box key="memory-rights-choice" flexDirection="column" gap={0.4}>
        {one.tiers.map(r => {
          const mark = <Text weight={r.isPicked ? 'semibold' : undefined}>{`${r.isPicked ? '☑' : '☐'} ${r.icon} ${r.label}`}</Text>

          return (
            <Box key={`memory-right-${r.tier}`} flexDirection="column">
              <Box flexDirection="row">{r.isPicked || isBusy ? <Box paddingX={0.65}>{mark}</Box> : bare(`memory-tier-${r.tier}`, r.label, mark, () => given.onTier(r.tier, one.vault))}</Box>
              <Box paddingLeft={3.5}>
                <Text size="caption" dimColor>
                  {r.what}
                </Text>
              </Box>
            </Box>
          )
        })}
        <Box flexDirection="row" justifyContent="flex-end" alignItems="center" minHeight={1.5}>
          {confirm && !isBusy && button('memory-rights-confirm', confirm.label, () => given.onChange({ action: 'rights', value: confirm.tier, ...(one.vault === null ? {} : { vault: one.vault }) }), true)}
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
          {question.other && press('memory-other', question.other, () => given.onAnswer('other'))}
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
          {page.keep?.isFixed && <Text size="caption">{page.keep.label}</Text>}
          {page.keep && !page.keep.isFixed && <Box flexDirection="row">{press('memory-keep', `${isOn ? '☑' : '☐'} ${page.keep.label}`, () => given.onKeepOld(!isOn))}</Box>}
          <Text key="memory-page-note" size="caption" dimColor>
            {page.note}
          </Text>
          <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="flex-end">
            {press('memory-cancel', page.cancel, () => given.onPage(null, null))}
            {picked !== null && press('memory-choose', page.pick, () => given.onChange({ action: 'primary', value: picked, keepOld: isOn }), true)}
          </Box>
        </Box>
      )
    }

    const { cards } = page

    return (
      <Box key="memory-page" flexDirection="column" gap={0.5}>
        {headOfCards(page.title, page.count)}
        {!(cards && screen.notice) && <Text key="memory-page-scope" size="caption" dimColor>{page.scope}</Text>}
        {page.note && (
          <Box key="memory-conventions-note" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
            <Text size="caption" color={page.note.tone === 'warning' ? 'warning' : undefined}>
              {page.note.text}
            </Text>
            {page.open && press('memory-conventions-open', page.open, () => given.onOpen(page.vault))}
            {page.canRetry && press('memory-conventions-retry', view.retry, given.onReadConventions)}
          </Box>
        )}
        {cards && cardsInTile(screen, cards).draw(screen.isBusy)}
      </Box>
    )
  }

  // ---- What can be turned on or off: one card each, the same for conventions and hooks ----
  const headOfCards = (title: string, count: string | null | undefined) => (
    <Box key="memory-page-head" flexDirection="row" flexWrap="wrap" columnGap={1} justifyContent="space-between" alignItems="center">
      <Text key="memory-heading" weight="semibold">{title}</Text>
      {count && <Text key="memory-cards-count" size="caption" dimColor>{count}</Text>}
    </Box>
  )

  const isGuideBeside = given.columns >= GUIDE_BESIDE_FROM
  // A long name beside a long state takes a second line: letters, the two sides of the card, and the switch, in cells.
  const headWraps = (card: Card, more = 0) => (cells(card.name) * 0.67 + cells(card.state) * 0.63 + 8.5 + more > given.columns - 4.3 ? 1 : 0)
  const cardRows = (card: Card, isSlim: boolean) => {
    if (isSlim) return SLIM_ROWS + headWraps(card, 3)
    if (card.question) return CARD_ROWS + card.question.lines.reduce((sum, line) => sum + SMALL_ROWS * cardLines(line), 0) + ACT_ROWS + 0.6
    const said = [card.what, card.note, ...(card.help?.lines ?? [])].filter(Boolean) as string[]

    return CARD_ROWS + headWraps(card) + said.reduce((sum, line) => sum + SMALL_ROWS * cardLines(line), 0) + (card.help ? 0.4 + (isGuideBeside ? 0 : ACT_ROWS + 0.3) : 0) + (card.fold ? (card.help?.guide && isGuideBeside ? ACT_ROWS : FOLD_ROWS) + 0.3 : 0)
  }

  // Its name says what it is about; the eye has the card around it.
  const pressNamed = (act: NonNullable<Card['turn']>, isBusy: boolean) => (isBusy ? <Text key={`memory-${act.id}`} dimColor>{act.label}</Text> : (
    <Button key={`memory-${act.id}`} label={act.name} variant="secondary" onPress={() => given.onDo(act.do)}><Text>{act.label}</Text></Button>
  ))

  // The application gives a button that holds a picture the height of a card: this one has its frame drawn behind it, as high
  // and as round as the button beside it, and no ground. Nothing may be placed inside a button: it is placed on its frame.
  const guideOf = (guide: NonNullable<Card['turn']>, isBusy: boolean) => {
    if (isBusy || !Svg) return pressNamed(guide, isBusy)
    const width = guideWidth(guide.label)

    return (
      <Box key={`memory-frame-${guide.id}`} flexShrink={0}>
        <Svg source={buttonFrame(width)} alt="" width={width} height={BUTTON_HIGH} />
        <Box position="absolute" top={0} bottom={0} left={0} right={0} flexDirection="row" justifyContent="center" alignItems="center">
          {bare(`memory-${guide.id}`, guide.name, (
            <Box flexDirection="row" gap={0.5} alignItems="center" paddingX={0.6}>
              <Svg source={GITHUB} alt="" width={18} height={18} />
              <Text>{guide.label}</Text>
            </Box>
          ), () => given.onDo(guide.do))}
        </Box>
      </Box>
    )
  }

  // Its state in a word, and what changes it: a switch, fainter where nothing can be changed from here; a lock on what is always on.
  const stateOf = (card: Card, isBusy: boolean) => {
    const shown = (canTurn: boolean) => Svg && <Svg key={`memory-switch-${card.id}`} source={pictureOf(switchDrawing(card.isOn, canTurn))} alt="" width={34} height={20} />

    return [
      <Box key={`memory-state-${card.id}`} flexDirection="row" gap={0.5} alignItems="center">
        {card.isAlways && Svg && <Svg source={LOCK} alt="" width={14} height={14} />}
        <Text size="caption" dimColor>{card.state}</Text>
      </Box>,
      card.isAlways ? null : !card.turn || isBusy ? shown(false) : Svg ? bare(`memory-${card.turn.id}`, card.turn.name, shown(true), () => given.onDo(card.turn!.do)) : pressNamed(card.turn, false),
    ]
  }

  // An unfolding word, with its arrow: a press with no frame around it.
  const foldOf = (card: Card, isBusy: boolean, isSlim = false) => {
    if (!card.fold) return null
    const words = <Text size="caption" color={ACCENT} dimColor={isBusy}>{`${card.help ? '▴' : '▸'}${isSlim ? '' : ` ${card.fold.label}`}`}</Text>

    return isBusy ? <Box key={`memory-${card.fold.id}`} paddingX={0.65}>{words}</Box> : bare(`memory-${card.fold.id}`, card.fold.name, words, () => given.onDo(card.fold!.do))
  }

  // What a card says, sentence by sentence: where even alone it is higher than its room, part of them, and a grey bar.
  const saidIn = (card: Card) => (card.question ? card.question.lines : [card.what, card.note, ...(card.help?.lines ?? [])]).filter(Boolean) as string[]
  const sentencesIn = (card: Card) => saidIn(card).flatMap(said => said.split(/(?<=[.!?]) (?=\p{Lu})/u))
  const smallRows = (said: string[]) => said.reduce((sum, line) => sum + SMALL_ROWS * cardLines(line), 0)
  const partOf = (card: Card, room: number) => {
    const said = sentencesIn(card)
    const left = Math.max(SMALL_ROWS, room - (cardRows(card, false) - smallRows(saidIn(card))))
    const list = listWindow({ total: said.length, rows: left, taken: 0, top: given.top, heights: said.map(line => smallRows([line])), around: 0, fewest: 1 })

    return (
      <Box key="memory-card-part" flexDirection="row" gap={1}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {said.slice(list.top, list.top + list.size).map((line, at) => <Text key={`memory-card-part-${list.top + at}`} size="caption">{line}</Text>)}
        </Box>
        {barOf(list, said.length, left)}
      </Box>
    )
  }

  const cardOf = (card: Card, isSlim: boolean, isBusy: boolean, part: ReturnType<typeof partOf> | null = null) => {
    const { question, help } = card
    const isUsed = Boolean(question || help)
    const { press } = acting(isBusy)

    return (
      <Box key={`memory-card-${card.id}`} flexDirection="column" gap={isSlim ? 0 : 0.3} borderStyle="round" borderColor={isUsed ? ACCENT : 'promptBorder'} paddingX={1} flexShrink={0}>
        {question ? (
          <Box key="memory-question" flexDirection="column" gap={0.3}>
            <Text key="memory-question-title" weight="semibold">{question.title}</Text>
            {part ?? question.lines.map((line, at) => <Text key={`memory-question-${at}`} size="caption">{line}</Text>)}
            <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="flex-end">
              {press('memory-no', question.no, () => given.onAnswer(false))}
              {press('memory-yes', question.yes, () => given.onAnswer(true), true)}
            </Box>
          </Box>
        ) : (
          <Box key={`memory-card-in-${card.id}`} flexDirection="column" gap={0.3}>
            <Box flexDirection="row" gap={1} justifyContent="space-between" alignItems="center">
              <Box flexShrink={1}><Text weight="semibold">{card.name}</Text></Box>
              <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
                {stateOf(card, isBusy)}
                {isSlim && foldOf(card, isBusy, true)}
              </Box>
            </Box>
            {!isSlim && !part && card.what && <Text size="caption" dimColor>{card.what}</Text>}
            {!isSlim && !part && card.note && <Text key={`memory-card-note-${card.id}`} size="caption">{card.note}</Text>}
            {help && (
              <Box key={`memory-help-${card.id}`} flexDirection="column" gap={0.3}>
                {line(`memory-help-line-${card.id}`)}
                {part ?? help.lines.map((said, at) => <Text key={`memory-help-${card.id}-${at}`} size="caption">{said}</Text>)}
                {help.guide && !isGuideBeside && <Box flexDirection="row">{guideOf(help.guide, isBusy)}</Box>}
              </Box>
            )}
            {!isSlim && card.fold && (
              <Box flexDirection="row" gap={1} justifyContent="space-between" alignItems="center" minHeight={FOLD_ROWS}>
                {foldOf(card, isBusy)}
                {help?.guide && isGuideBeside && guideOf(help.guide, isBusy)}
              </Box>
            )}
          </Box>
        )}
      </Box>
    )
  }

  // `notice`: what is said, in the place of the `about` rows that say what the page is about; the pages are made as without it.
  const seenOf = (set: CardSet, around: number, notice: { text: string } | null, about: number) => {
    const pageRoom = (given.rows > 0 ? given.rows : USUAL_ROWS) - around
    const room = pageRoom - (notice ? Math.max(0, NOTICE_ROWS + 1.2 * (linesOf(notice.text, given.columns) - 1) - about) : 0)
    // Under a question, only its two answers, and leaving the page: another card pressed would take its place.
    const isAsking = set.cards.some(card => card.question)
    const { cards, bar, slim } = cardsThatFit(set, room, (card, isSlim) => cardRows(card, isSlim) + CARD_BLANK, pageRoom)

    const isTooHigh = cards.length === 1 && Boolean(cards[0]!.help || cards[0]!.question) && cardRows(cards[0]!, false) + CARD_BLANK > room

    return {
      bar,
      draw: (isBusy: boolean) => <Box key={`memory-cards-${set.id}`} flexDirection="column" gap={CARD_GAP}>{cards.map(card => cardOf(card, slim.includes(card.id), isBusy || (isAsking && !card.question), isTooHigh ? partOf(card, room - CARD_BLANK) : null))}</Box>,
    }
  }

  const cardsInTile = (screen: VaultScreen, set: CardSet) => {
    const { page } = screen

    return seenOf(set, AROUND_CARDS.tile + besides(screen) - noticeRows(screen.notice) + (page?.kind === 'conventions' && page.note ? SMALL_ROWS * smallLines(page.note.text) + 0.5 : 0), screen.notice, NOTICE_ROWS)
  }

  // Always at the foot: the way back, and the other pages of cards.
  const barOfCards = (steps: CardStep[], back: { key: string; label: string; go: () => void }, isBusy: boolean) => (
    <Box key="memory-cards-bar" flexDirection="column" gap={0.5}>
      {line('memory-cards-bar-line')}
      <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
        {isBusy ? <Text key={back.key} dimColor>{back.label}</Text> : button(back.key, back.label, back.go)}
        <Box key="memory-cards-steps" flexDirection="row" gap={0.5} alignItems="center">
          {steps.map(step =>
            step.do && !isBusy ? (
              <Button key={`memory-${step.id}`} label={step.name} variant="secondary" onPress={() => given.onDo(step.do!)}><Text>{step.label}</Text></Button>
            ) : step.isChosen ? (
              <Box key={`memory-${step.id}`} borderStyle="round" borderColor={ACCENT} paddingX={0.9} paddingY={0.1}><Text weight="bold" color={ACCENT}>{step.label}</Text></Box>
            ) : (
              <Box key={`memory-${step.id}`} paddingX={0.9}><Text dimColor>{step.label}</Text></Box>
            ),
          )}
        </Box>
      </Box>
    </Box>
  )

  // An address to copy takes several lines.
  const noticeRows = (notice: { text: string } | null) => (notice ? 0.3 + 1.2 * linesOf(notice.text, given.columns) : 0)
  // The rows of what may stand between the tile's head and its list, and under it.
  const besides = (screen: VaultScreen) =>
    noticeRows(screen.notice) + (screen.notes.length + (screen.state !== 'open' ? 1 : 0) + (screen.soon ? 2 : 0)) * 1.5 +
    rowsOf(screen.blocks.flatMap(block => piecesOf(block, screen.isBusy))) +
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

    return found ? (draw(`memory-door-${page}`, found.label, () => given.onPage(page, screen.rights.vault)) as never) : null
  }

  // The word of the arrow that closes the page open in the tile; none under a question, which has its own no.
  const wayBack = ({ page, isBusy }: VaultScreen) => (page && 'back' in page && !isBusy ? page.back : null)

  const tile = (screen: VaultScreen) => (
    <Box key="memory-main" flexDirection="column" gap={0.5} borderStyle="round" borderColor="claude" paddingX={1} minHeight={Math.max(0, given.rows - AROUND_TILE - brainRows)}>
      <Box key="memory-head" flexDirection={isNarrow ? 'column' : 'row'} justifyContent="space-between" gap={isNarrow ? 0 : 2} alignItems={isNarrow ? 'flex-start' : 'center'}>
        <Box flexDirection="row" gap={1} alignItems="center" flexShrink={1}>
          {tipOn('state', dot(screen), tip('state', screen.stateTip, { bottom: 1.4, left: 0 }))}
          <Text key="memory-name" weight="semibold" wrap="truncate-end">
            {screen.name}
          </Text>
        </Box>
        {rights(screen.rights, screen.isBusy)}
        {tip(`rights${of(screen.rights.vault)}`, screen.rights.tip, { bottom: 1.5, right: 0 })}
      </Box>
      {line('memory-head-line', true)}
      {screen.rights.isOpen && rightsChoice(screen.rights, screen.isBusy)}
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
      {screen.blocks.flatMap(block => piecesOf(block, screen.isBusy)).map(piece => piece.draw())}
      {screen.page ? pageOf(screen, screen.page) : recent(screen)}
      <Box key="memory-rest" flexGrow={1} />
      <Box key="memory-foot" flexDirection="column" gap={1}>
        {screen.page?.kind === 'conventions' ? barOfCards(screen.page.cards ? cardsInTile(screen, screen.page.cards).bar : [], { key: 'memory-back', label: `← ${screen.page.back}`, go: () => given.onPage(null, null) }, screen.isBusy) : (
        <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
          <Box flexDirection="row" flexWrap="wrap" gap={1}>
            {screen.acts.map(act => actButton(act, screen.isBusy))}
            {door(screen, 'primary', (key, label, press) => button(key, label, press))}
          </Box>
          <Box flexDirection="row" gap={2} alignItems="center">
            {door(screen, 'conventions', (key, label, press) => tipOn('conventions', button(key, label, press)))}
            {/* Where the page was opened: an arrow closes it. Its word is for a screen reader. */}
            {wayBack(screen) !== null && tipOn('back',
              <Button key="memory-back" label={wayBack(screen)!} variant="secondary" onPress={() => given.onPage(null, null)}>
                <Text weight="semibold">←</Text>
              </Button>,
            )}
            <Box flexDirection="row" gap={1} alignItems="center">
              <Text size="caption" color="claude">●</Text>
              <Text size="caption" dimColor>{screen.badge}</Text>
            </Box>
          </Box>
          {tip('conventions', screen.isBusy ? null : screen.doors.find(d => d.page === 'conventions' && !d.isOpen)?.tip, { bottom: 2, right: 0 })}
          {tip('back', wayBack(screen), { bottom: 2, right: 0 })}
        </Box>
        )}
        {screen.soon && (
          <Text key="memory-soon" size="caption" dimColor>
            {screen.soon}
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
        {screen.recent.canRetry && <Box flexDirection="row">{button('memory-recent-retry', view.retry, given.onRetry)}</Box>}
      </Box>
    )
  }

  // ---- The pages made of blocks ---------------------------------------------------
  const wide = Math.max(12, (given.columns - 8) * SMALL)
  const linesOf = (text: string, width = wide) => Math.max(1, Math.ceil(cells(text) / width))
  // The small text holds more of them in the same width.
  const smallLines = (text: string, less = 0) => linesOf(text, Math.max(12, (wide - less) * 1.2))
  // In a card, as measured in the application: 87 letters in a pane of 55, less what a last word leaves blank.
  const cardLines = (text: string) => linesOf(text, Math.max(12, (given.columns - 4.3) * 1.6))
  const rowsOf = (pieces: Piece[]) => pieces.reduce((sum, piece) => sum + piece.rows, 0)

  const actButton = (act: Act, isBusy: boolean) => {
    // Its sign alone would say nothing to a screen reader.
    const label = act.id === 'back' ? (act.tip ?? act.label) : act.label
    if (isBusy || act.isOff) return <Text key={`memory-${act.id}`} dimColor>{act.label}</Text>
    const drawn = (
      <Button key={`memory-${act.id}`} label={label} variant={act.look === 'main' ? 'primary' : 'secondary'} onPress={() => given.onDo(act.do)}>
        {act.id === 'back' ? <Text weight="semibold">{act.label}</Text> : undefined}
      </Button>
    )

    return act.tip ? (
      <Box key={`memory-act-${act.id}`} flexDirection="row">
        {tipOn(act.id, drawn)}
        {tip(act.id, act.tip, act.id === 'back' ? { bottom: 2, left: 0 } : { bottom: 2, right: 0 })}
      </Box>
    ) : drawn
  }
  const toned = (tone: string) => ({ color: tone === 'warning' ? 'warning' : undefined, dimColor: tone === 'quiet', weight: tone === 'strong' ? 'semibold' : undefined, size: tone === 'quiet' ? 'caption' : undefined })

  // A mark to press, its words, and under them what it means.
  const marked = (key: string, mark: string, one: { label: string; what: string | null; do: Do | null }, isOn: boolean, isBusy: boolean) => {
    const words = <Text weight={isOn ? 'semibold' : undefined}>{`${mark} ${one.label}`}</Text>

    return (
      <Box key={`${key}-line`} flexDirection="column">
        <Box flexDirection="row" gap={1} alignItems="center">
          {one.do && !isBusy ? bare(key, one.label, words, () => given.onDo(one.do!)) : <Box key={key} paddingX={0.65}>{words}</Box>}
        </Box>
        {one.what && <Box paddingLeft={3.5}><Text size="caption" dimColor>{one.what}</Text></Box>}
      </Box>
    )
  }
  const markedRows = (one: { label: string; what: string | null }) => 0.95 * linesOf(one.label, Math.max(12, wide - 6)) + (one.what ? SMALL_ROWS * smallLines(one.what, 6) : 0)
  const listed = (key: string, options: Option[], isBusy: boolean) => options.map(o => marked(`${key}-${o.id}`, o.isChosen ? '◉' : '○', { ...o, do: o.isChosen ? null : o.do }, o.isChosen, isBusy))

  const picker = (block: Extract<Block, { type: 'select' }>, isBusy: boolean) => {
    const pick = (name: string) => given.onDo({ show: { ...block.show, pick: name } })

    return (
      <Box key={`memory-${block.id}`} flexDirection="column" gap={0.3}>
        <Text size="caption" dimColor>{block.label}</Text>
        {isBusy ? (
          <Text>{block.options.find(o => o.name === block.picked)?.label ?? block.picked}</Text>
        ) : Select ? (
          <Select key={`memory-${block.id}-list`} options={block.options.map(o => ({ value: o.name, label: o.label }))} value={block.picked} onSelect={pick} />
        ) : (
          block.options.map(o => button(`memory-${block.id}-${o.name}`, `${o.name === block.picked ? '◉' : '○'} ${o.label}`, () => pick(o.name)))
        )}
      </Box>
    )
  }

  const entry = (block: Extract<Block, { type: 'entry' }>, isBusy: boolean) => {
    // What was written for another vault, whose place this one took, is not this one's.
    const drawn = given.typed?.vault === block.of ? given.typed.said : block.value
    const of = JSON.stringify([block.of, drawn])
    const send = (said: string) => {
      const value = describedAs(said)
      if (value !== block.value) given.onDo({ change: { action: 'describe', value, ...(block.vault ? { vault: block.vault } : {}) } })
    }

    return (
      <Box key={`memory-${block.id}`} flexDirection="column" gap={0.3}>
        <Text size="caption" dimColor>{block.label}</Text>
        {isBusy || !Input ? <Text>{drawn}</Text> : (
          <Input key={`memory-${block.id}-field`} value={drawn} rows={4} onInput={(said: string) => given.onType(of, said)} onSubmit={(said: string) => given.onTyped(block.of, null, said, send)} />
        )}
        {!isBusy && Input && (
          <Box flexDirection="row" justifyContent="flex-end">
            <Button key={`memory-${block.id}-save`} label={block.send} variant="primary" onPress={() => given.onTyped(block.of, of, drawn, send)} />
          </Box>
        )}
      </Box>
    )
  }

  const counter = (block: Extract<Block, { type: 'number' }>, isBusy: boolean) => {
    const ask = (count: number) => {
      const asked = Math.min(block.max, Math.max(block.min, Math.round(count)))
      if (Number.isFinite(asked) && asked !== block.value) given.onDo({ change: { action: 'count', value: `${block.place}:${asked}` } })
    }
    const step = (key: string, sign: string, label: string, by: number) =>
      block.value + by < block.min || block.value + by > block.max ? <Text key={key} dimColor>{sign}</Text> : bare(key, label, <Box width={2} justifyContent="center"><Text weight="semibold">{sign}</Text></Box>, () => ask(block.value + by))

    return (
      <Box key={`memory-${block.id}`} flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
        <Text>{block.label}</Text>
        {isBusy || block.place === null ? (
          <Text key={`memory-${block.id}-value`} weight="semibold">{String(block.value)}</Text>
        ) : Input ? (
          <Box width={COUNT_FIELD} flexShrink={0}>
            <Input key={`memory-${block.id}-field`} value={String(block.value)} submitLabel={given.words.set} onSubmit={(value: string) => ask(value.trim() === '' ? NaN : Number(value))} />
          </Box>
        ) : (
          <Box flexDirection="row" gap={1} alignItems="center">
            {step(`memory-${block.id}-less`, '−', given.words.less(block.label), -1)}
            <Text key={`memory-${block.id}-value`} weight="semibold">{String(block.value)}</Text>
            {step(`memory-${block.id}-more`, '+', given.words.more(block.label), 1)}
          </Box>
        )}
      </Box>
    )
  }

  // One vault among several.
  const smallTile = (one: Extract<Block, { type: 'vault' }>, isBusy: boolean) => (
    <Box key={`memory-vault-${one.id}`} flexDirection="column" gap={0.4} borderStyle="round" borderColor="promptBorder" paddingX={1}>
      <Box flexDirection={isNarrow ? 'column' : 'row'} justifyContent="space-between" gap={isNarrow ? 0 : 2} alignItems={isNarrow ? 'flex-start' : 'center'}>
        <Box flexDirection="row" gap={1} alignItems="center" flexShrink={1}>
          {tipOn(`state-${one.id}`, dot(one, one.id), tip(`state-${one.id}`, one.stateTip, { bottom: 1.4, left: 0 }))}
          <Text weight="semibold" wrap="truncate-end" dimColor={one.isPaused}>{one.name}</Text>
        </Box>
        {rights(one.rights, isBusy)}
        {tip(`rights-${one.id}`, one.rights.tip, { bottom: 1.5, right: 0 })}
      </Box>
      {one.rights.isOpen && rightsChoice(one.rights, isBusy)}
      {one.lines.map((said, at) => <Text key={`memory-vault-line-${at}`} {...toned(said.tone)}>{said.text}</Text>)}
      {one.files.map((file, at) => (
        <Box key={`memory-vault-file-${at}`} flexDirection="row" justifyContent="space-between" gap={2}>
          <Box flexShrink={1}><Text size="caption">{file.path}</Text></Box>
          <Box flexShrink={0}><Text size="caption" dimColor>{file.when}</Text></Box>
        </Box>
      ))}
      {one.note && <Text size="caption" dimColor>{one.note}</Text>}
      {one.acts.length > 0 && <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="flex-end">{one.acts.map(act => actButton(act, isBusy))}</Box>}
    </Box>
  )

  // The two lists of names and the arrows between them. One grey bar moves both: a list that fits whole stays as it is, so a long one moves alone.
  const transfer = (block: Extract<Block, { type: 'transfer' }>, taken: number, isBusy: boolean) => {
    const isWide = given.columns >= SHELVES_FROM
    const { left, right, find, acts } = block
    const hint = isWide ? block.hint : block.hintStacked
    const own = { left: SIDE_ROWS + (find ? FIND_ROWS : 0), right: SIDE_ROWS }
    const around = taken + brainRows + (hint ? 0.9 * linesOf(hint) + BLOCK_GAP : 0)
    const room = given.rows - AROUND_LINKING - around
    const windowOf = (side: Side) => {
      // One under the other, they share the height that the rest leaves: half each, and what one does not need goes to the other.
      const free = room - own.left - own.right - (acts.length > 0 ? ARROW_ROWS : 0)
      const other = side.id === 'left' ? right : left
      const beside = isWide ? own[side.id] : room - Math.max(free / 2, free - other.rows.length * PICK_ROWS)

      return listWindow({ total: side.rows.length, rows: given.rows, taken: around + beside, top: given.top, heights: side.rows.map(() => PICK_ROWS), around: AROUND_LINKING, fewest: FEWEST_PICKS })
    }
    const lists = { left: windowOf(left), right: windowOf(right) }
    const longest = lists.left.last >= lists.right.last ? left : right
    const column = (side: Side, tools: unknown) => {
      const list = lists[side.id]

      return (
        <Box key={`memory-side-${side.id}`} flexDirection="column" gap={0.4} flexGrow={1} flexShrink={1} width={isWide ? 0 : undefined} borderStyle="round" borderColor="promptBorder" paddingX={1}>
          <Text weight="semibold">{side.title}</Text>
          {tools as never}
          {side.rows.length === 0 && <Text size="caption" dimColor>{side.empty}</Text>}
          {side.rows.slice(list.top, list.top + list.size).map(row => {
            // Nothing to tick where nothing may be moved.
            const shown = row.do ? `${row.isPicked ? '☑' : '☐'} ${row.label}` : row.label
            const words = <Text wrap="truncate-end" weight={row.isPicked ? 'semibold' : undefined}>{shown}</Text>

            return (
              <Box key={`memory-row-${side.id}-${row.name}`} flexDirection="row" justifyContent="space-between" gap={1} alignItems="center" backgroundColor={row.isPicked ? PICKED : undefined}>
                <Box flexShrink={1}>{row.do && !isBusy ? bare(`memory-tick-${side.id}-${row.name}`, shown, words, () => given.onDo(row.do!)) : <Box paddingX={0.65}>{words}</Box>}</Box>
                {row.note && <Box flexShrink={0}><Text size="caption" dimColor>{row.note}</Text></Box>}
              </Box>
            )
          })}
        </Box>
      )
    }

    return (
      <Box key="memory-transfer" flexDirection="column" gap={BLOCK_GAP}>
        <Box flexDirection="row" gap={1}>
          <Box key="memory-sides" flexDirection={isWide ? 'row' : 'column'} gap={1} flexGrow={1} flexShrink={1}>
            {column(left, find && Input && !isBusy ? (
              <Input key="memory-find" placeholder={find.label} value={find.value} submitLabel={find.send} onInput={given.onFind} onSubmit={given.onFind} />
            ) : null)}
            {acts.length > 0 && (
              <Box key="memory-arrows" flexDirection={isWide ? 'column' : 'row'} gap={1} alignItems="center" justifyContent="center" flexShrink={0}>
                {acts.map(act => {
                  const isLit = act.look === 'main' && !isBusy
                  const arrow = <Text weight="bold" size="title" dimColor={isBusy} color={isLit ? '#ffffff' : undefined}>{`   ${isWide ? act.sign : act.stacked}   `}</Text>

                  // The application's own main button is black: violet says here what can be pressed, as in the other two.
                  return (
                    <Box key={`memory-arrow-${act.id}`} borderStyle="round" borderColor={isLit ? ACCENT : FAINT} backgroundColor={isLit ? ACCENT : FAINT} paddingX={0} paddingY={0.1}>
                      {isBusy ? arrow : bare(`memory-${act.id}`, act.label, arrow, () => given.onDo(act.do))}
                    </Box>
                  )
                })}
              </Box>
            )}
            {column(right, null)}
          </Box>
          {barOf(lists[longest.id], longest.rows.length, lists[longest.id].room)}
        </Box>
        {hint && <Text key="memory-transfer-hint" size="caption" dimColor>{hint}</Text>}
      </Box>
    )
  }

  // The pages of a tab: the one in sight is violet, as the enrichment's.
  const partsRow = (parts: BlocksScreen['parts']) => (
    <Box key="memory-parts" flexDirection="row" flexWrap="wrap" gap={0.5} alignItems="center" backgroundColor={FAINT} borderStyle="round" borderColor={FAINT} paddingX={0.3} paddingY={0.1}>
      {parts.map(part => (
        <Box key={`memory-part-frame-${part.id}`} borderStyle="round" borderColor={part.isChosen ? ACCENT : '#00000000'} backgroundColor={part.isChosen ? 'inverseText' : undefined} paddingX={0.5} paddingY={0.1}>
          {bare(`memory-part-${part.id}`, part.label, <Text weight={part.isChosen ? 'bold' : undefined} color={part.isChosen ? ACCENT : undefined}>{part.label}</Text>, () => part.do && given.onDo(part.do))}
        </Box>
      ))}
    </Box>
  )

  function piecesOf(block: Block, isBusy: boolean, box: Piece['box'] = null): Piece[] {
    const one = (key: string, rows: number, draw: () => unknown): Piece[] => [{ key, rows: rows + BLOCK_GAP, box, draw }]
    switch (block.type) {
      case 'text':
        return one(`memory-text-${block.text.slice(0, 24)}`, textRows(block), () => (
          <Box key={`memory-text-${block.text.slice(0, 24)}`} flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
            <Box flexShrink={1}><Text {...toned(block.tone)}>{block.text}</Text></Box>
            {block.acts.map(act => actButton(act, isBusy))}
          </Box>
        ))
      case 'acts':
        return one(`memory-acts-${block.acts[0]?.id}`, ACT_ROWS, () => (
          <Box key={`memory-acts-${block.acts[0]?.id}`} flexDirection="row" flexWrap="wrap" gap={1} justifyContent="flex-end">{block.acts.map(act => actButton(act, isBusy))}</Box>
        ))
      case 'choice':
        return one(`memory-${block.id}`, block.options.reduce((sum, o) => sum + markedRows(o), 0), () => <Box key={`memory-${block.id}`} flexDirection="column" gap={0.3}>{listed(`memory-${block.id}`, block.options, isBusy)}</Box>)
      case 'chips':
        return one(`memory-${block.id}`, 1.5 * linesOf([block.label, ...block.options.map(o => o.label)].join('    ')), () => (
          <Box key={`memory-${block.id}`} flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
            <Text size="caption" dimColor>{block.label}</Text>
            {block.options.map(o => {
              const words = <Text size="caption" weight={o.isChosen ? 'bold' : undefined} color={o.isChosen ? ACCENT : undefined}>{o.label}</Text>

              return isBusy || o.isChosen || !o.do ? <Box key={`memory-${block.id}-${o.id}`} paddingX={0.65}>{words}</Box> : bare(`memory-${block.id}-${o.id}`, o.label, words, () => given.onDo(o.do!))
            })}
          </Box>
        ))
      case 'check':
        return one(`memory-${block.id}`, markedRows(block), () => marked(`memory-${block.id}`, block.isOn ? '☑' : '☐', block, block.isOn, isBusy))
      case 'number':
        return one(`memory-${block.id}`, 1.2, () => counter(block, isBusy))
      case 'action': {
        // Its button takes its place first: the words have the rest.
        const beside = block.acts.reduce((sum, act) => sum + cells(act.label) + 5, 0)
        const said = [block.what, block.how].filter((line): line is string => line !== null)

        return one(`memory-${block.id}`, 1 + SMALL_ROWS * said.reduce((sum, line) => sum + smallLines(line, beside * SMALL), 0), () => (
          <Box key={`memory-${block.id}`} flexDirection="row" gap={1} justifyContent="space-between" alignItems="center">
            <Box flexDirection="column" flexShrink={1}>
              <Box flexDirection="row" flexWrap="wrap" columnGap={1} alignItems="center">
                <Text weight="semibold">{block.title}</Text>
                {block.count && <Text size="caption" dimColor>{block.count}</Text>}
              </Box>
              <Text size="caption" dimColor>{block.what}</Text>
              {block.how && <Text size="caption">{block.how}</Text>}
            </Box>
            {block.acts.length > 0 && <Box flexShrink={0} flexDirection="row" gap={1}>{block.acts.map(act => actButton(act, isBusy))}</Box>}
          </Box>
        ))
      }
      case 'entry':
        return one(`memory-${block.id}`, 3.2, () => entry(block, isBusy))
      case 'select':
        return one(`memory-${block.id}`, 2.8, () => picker(block, isBusy))
      case 'transfer':
        // Alone on its page, it moves its own lists: see blocksPage.
        return []
      case 'meter':
        return one('memory-meter', 4 + rowsOfLines(block.lines), () => (
          <Box key="memory-meter" flexDirection="column" gap={0.4} borderStyle="round" borderColor="promptBorder" paddingX={1}>
            <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between">
              <Text weight="semibold">{block.title}</Text>
              <Text size="caption" color={block.isLow ? 'warning' : undefined}>{block.label}</Text>
            </Box>
            {block.percent !== null && <Box height={0.3} backgroundColor="promptBorder"><Box height={0.3} width={`${block.percent}%`} backgroundColor={block.isLow ? 'warning' : 'success'} /></Box>}
            {block.lines.map((said, at) => <Text key={`memory-meter-${at}`} size="caption" dimColor>{said}</Text>)}
          </Box>
        ))
      case 'box':
        return block.blocks.flatMap(inside => piecesOf(inside, isBusy, { id: block.id, title: block.title, count: block.count }))
      case 'vault':
        return one(`memory-vault-${block.id}`, 3 + (isNarrow ? 1 : 0) + (block.rights.isOpen ? RIGHTS_ROWS : 0) + rowsOfLines(block.lines.map(l => l.text)) + block.files.length * 1.2 + (block.note ? 1.2 : 0) + (block.acts.length > 0 ? 2 : 0), () => smallTile(block, isBusy))
    }
  }
  // Beside its buttons where there is room for both, above them otherwise.
  const textRows = ({ text, tone, acts }: Extract<Block, { type: 'text' }>) => {
    const own = tone === 'quiet' ? smallLines(text) * SMALL_ROWS : linesOf(text) * 1.05
    if (acts.length === 0) return own
    const isBeside = cells(text) + acts.reduce((sum, act) => sum + (cells(act.label) + 5) * SMALL, 0) <= wide

    return isBeside ? Math.max(own, ACT_ROWS) : own + 1 + ACT_ROWS
  }
  const rowsOfLines = (lines: string[]) => lines.reduce((sum, said) => sum + 1.2 * linesOf(said), 0)

  // What fits of a long page, with the grey bar beside it; the lines of one frame stay in it.
  const sheet = (pieces: Piece[], taken: number, around: number) => {
    const heights = pieces.map((piece, at) => piece.rows + (piece.box && piece.box.id !== pieces[at - 1]?.box?.id ? FRAME_ROWS : 0))
    const list = listWindow({ total: pieces.length, rows: given.rows, taken: taken + brainRows, top: given.top, heights, around, fewest: 1 })
    const groups: { box: Piece['box']; pieces: Piece[] }[] = []
    for (const piece of pieces.slice(list.top, list.top + list.size)) {
      const last = groups.at(-1)
      if (last && piece.box && last.box?.id === piece.box.id) last.pieces.push(piece)
      else groups.push({ box: piece.box, pieces: [piece] })
    }

    return (
      <Box key="memory-sheet" flexDirection="row" gap={1}>
        <Box flexDirection="column" gap={BLOCK_GAP} flexGrow={1} flexShrink={1} minHeight={list.isWhole ? undefined : list.room}>
          {groups.map(({ box, pieces: some }) =>
            box ? (
              <Box key={`memory-box-${box.id}`} flexDirection="column" gap={BLOCK_GAP} borderStyle="round" borderColor="promptBorder" paddingX={1}>
                <Box flexDirection="row" gap={1} alignItems="center">
                  <Text weight="semibold">{box.title}</Text>
                  {box.count && <Text size="caption" dimColor>{box.count}</Text>}
                </Box>
                {some.map(piece => piece.draw())}
              </Box>
            ) : (
              some.map(piece => piece.draw())
            ),
          )}
        </Box>
        {barOf(list, pieces.length, list.room)}
      </Box>
    )
  }

  const noticeOf = (notice: BlocksScreen['notice']) =>
    notice && (
      <Text key="memory-notice" weight="semibold" color={notice.tone === 'warning' ? 'warning' : undefined}>
        {notice.text}
      </Text>
    )

  const blocksPage = (screen: BlocksScreen) => {
    const pieces = [...screen.blocks, ...screen.items].flatMap(block => piecesOf(block, screen.isBusy))
    const linking = screen.blocks.find(block => block.type === 'transfer')
    // Too narrow for one line, the pages' buttons take several.
    const lines = Math.ceil((screen.parts.reduce((sum, part) => sum + cells(part.label) + 6, 0) + screen.acts.reduce((sum, act) => sum + cells(act.label) + 5, 0)) / Math.max(1, given.columns))
    const tabs = screen.parts.length > 0 ? 0.6 + 2.4 * (lines - 1) : 0
    const taken = noticeRows(screen.notice) + tabs
    if (screen.cards) {
      const { bar, draw } = seenOf(screen.cards, AROUND_CARDS.page + tabs + rowsOf(pieces) + brainRows, screen.notice, rowsOf(pieces))

      return (
        <Box key={`memory-page-${screen.id}`} flexDirection="column" gap={0.5} minHeight={Math.max(0, given.rows - AROUND_TILE - brainRows)}>
          {headOfCards(screen.heading, screen.count)}
          {!screen.notice && pieces.map(piece => piece.draw())}
          {noticeOf(screen.notice)}
          {draw(screen.isBusy)}
          <Box key="memory-rest" flexGrow={1} />
          {barOfCards(bar, { key: 'memory-cards-leave', label: screen.leave!.label, go: () => given.onDo(screen.leave!.do) }, screen.isBusy)}
        </Box>
      )
    }

    return (
    <Box key={`memory-page-${screen.id}`} flexDirection="column" gap={0.5}>
      {/* A question is alone on screen: what stood above it is of no use to answer it. */}
      {!screen.question && (
        <Box key="memory-blocks-head" flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
          <Box flexDirection="row" gap={1} alignItems="center">
            {screen.back && actButton(screen.back, screen.isBusy)}
            {/* Its pages say where one is: the heading would say it twice. */}
            {screen.parts.length > 0 ? partsRow(screen.parts) : screen.isNamed ? null : <Text key="memory-heading" weight="semibold">{screen.heading}</Text>}
          </Box>
          <Box flexDirection="row" flexWrap="wrap" gap={1}>{screen.acts.map(act => actButton(act, screen.isBusy))}</Box>
        </Box>
      )}
      {noticeOf(screen.notice)}
      {screen.question ? acting(screen.isBusy).ask(screen.question) : linking ? [...pieces.map(piece => piece.draw()), transfer(linking, taken + rowsOf(pieces), screen.isBusy)] : sheet(pieces, taken, screen.isNamed ? AROUND_NAMED : AROUND_BLOCKS)}
    </Box>
    )
  }

  const workspace = (screen: WorkspaceScreen) => {
    const { enrichment } = screen
    const { press, ask } = acting(screen.isBusy)
    const first: Piece = {
      key: 'memory-enrichment', box: { id: 'workspace', title: screen.title, count: null },
      rows: linesOf(screen.scope) + (enrichment ? 8.9 + linesOf(enrichment.text) + (enrichment.question ? 4 : 0) : 2),
      draw: () => (
      <Box key="memory-enrichment" flexDirection="column" gap={1}>
        <Text key="memory-page-scope">{screen.scope}</Text>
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
      </Box>
      ),
    }

    return (
      <Box key="memory-workspace" flexDirection="column" gap={0.5}>
        {noticeOf(screen.notice)}
        {screen.question ? ask(screen.question) : sheet([first, ...screen.blocks.flatMap(block => piecesOf(block, screen.isBusy))], noticeRows(screen.notice), AROUND_NAMED)}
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
    </Box>
  )

  // The workspace is no memory: its own pages take the place of the tabs.
  const tabs = view.pages ? (
    <Box key="memory-pages" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
      {actButton(view.pages.back, false)}
      {partsRow(view.pages.parts)}
    </Box>
  ) : tabRow('memory-tab', view.tabs, given.columns, given.onTab)

  const { brain } = view
  // Too narrow, the button goes under the title: so does its bubble.
  const isTitleOnTwoLines = cells(view.title) + cells(view.workspace.label) + 14 > given.columns
  const brainPicture = () => {
    const isWide = given.columns >= SHELVES_FROM
    const size = brain.drawing && libraryPicture(brain.drawing, isWide)

    return (
      <Box key="memory-brain" flexDirection="column" gap={0.5} borderStyle="round" borderColor="promptBorder" paddingX={1} alignItems="center">
        <Text key="memory-brain-caption" weight="semibold">{brain.caption}</Text>
        {/* What answers the pointer is drawn in a frame, whose height never follows its width: 300 by 150 when nothing is said.
            So an image that shows nothing takes the width there is and gives the height; the frame lies over it, cut to it. */}
        {size && Svg && (
          <Box key="memory-brain-picture" flexDirection="column">
            <Svg source={blankOf(size.width, size.height)} alt="" width={size.width} />
            <Box position="absolute" top={0} bottom={0} left={0} right={0} overflow="hidden">
              <Svg source={size.source} alt={brain.alt} width={size.width} height={size.height} isInteractive />
            </Box>
          </Box>
        )}
        <Box key="memory-brain-legend" flexDirection="row" flexWrap="wrap" columnGap={2} justifyContent="center">
          {brain.legend.map(one => (
            <Box key={`memory-brain-${one.key}`} flexDirection="row" gap={1} alignItems="center">
              <Text size="caption" color={legendColor(one.key)}>■</Text>
              <Text size="caption">{one.text}</Text>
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
      {view.screen.kind === 'vault' ? tile(view.screen) : view.screen.kind === 'workspace' ? workspace(view.screen) : view.screen.kind === 'blocks' ? blocksPage(view.screen) : words(view.screen)}
      {brain.drawing && tip('brain', brain.label, { top: UNDER_TITLE, left: 0 })}
      {tip('workspace', view.workspace.tip, { top: UNDER_TITLE + (isTitleOnTwoLines ? 2 : 0), right: 0 })}
    </Box>
  )
}

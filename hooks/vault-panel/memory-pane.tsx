import type { FamilyAccess, MemoryRecent, PanelSettings, Secondary, Snapshot, VaultRow, WorkspaceHooks } from '../../types'
import type {
  Act, Block, BlocksScreen, Card, CardSet, CardStep, ConventionsPage, Do, Enrichment, PrimaryPage, MemoryView, MessageScreen, Option, PanelChange, PanelControls, PanelConventions, PanelProject, PanelRecent, PanelVault, QuestionPage, Side,
  Rights, Tier, VaultScreen,
} from '../../src/helpers/memory-view.mjs'
import { ENRICHMENTS, cardsThatFit, describedAs } from '../../src/helpers/memory-view.mjs'
import { LOOK_COLORS, RIGHT_ICONS, SEEN_THROUGH, badgeDrawing, checkDrawing, frameEnd, framedDrawing, iconDrawing, legendColor, libraryPicture, pictureOf, pressDrawing, radioDrawing, switchDrawing } from '../../src/helpers/memory-look.mjs'

import { drawForm, formRows, type MemoryForms } from './memory-forms'

// The new "Gestion de la mémoire" pane as Claude draws it. What it shows is
// decided in src/helpers/memory-view.mjs, its colours and its library in
// memory-look.mjs, both shared with the page ChatGPT and Hermes show. A pane
// takes no page, so the frames are drawn here, to look like that page's.
// This file only turns the vault pane's own reading into the facts that module
// takes (`memoryFacts`), and its answer into elements (`drawMemory`): it reaches
// neither the router nor the engine. register.tsx does.

// Under this many cells the library is a table alone: its shelves could not be read. Nor could two lists side by side.
const SHELVES_FROM = 58
const RIGHTS_STACKED_UNDER = 44
// The rows the unfolded rights take: three choices with a sentence each, and the two buttons.
const RIGHTS_ROWS = 14
// Unfolded, as in the mockup: how wide, how high each of its lines, and how far under the tile's top.
const RIGHTS_COLUMNS = 35
const RIGHT_HIGH = 65
const RIGHTS_TOP = 3.9
// Around a page made of blocks, measured in the application: the head of the pane, then the page's own title and its
// buttons; the page that links vaults has more under its lists.
const AROUND_NAMED = 7
const AROUND_BLOCKS = 9.5
const AROUND_LINKING = 11
// What a frame and its title take, the blank under a block, a button, and a line of small text.
const FRAME_ROWS = 2
const ACT_ROWS = 1.5
const SMALL_ROWS = 0.85
// A number of three figures, as wide as the mockup's.
const COUNT_FIELD = 7.5
// A field's frame, in rows.
const FIELD_ROWS = 1.9
// Around the settings, in rows: the head of the pane and theirs, and what the page is about; its tabs, on one line or on two.
const AROUND_SETTINGS = 9.8
const TABS_ROWS = { one: 2.7, two: 5 }
// Under this width, in cells, the four tabs go on two lines, as in the mockup.
const TABS_FROM = 57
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
// Lines in a grey seen on both grounds, as no picture knows the person's theme.
const GREY = '#808080'
// A line between two rows: thinner than a cell, in a grey of the person's theme.
const LINE = 0.06
// What stands above and below the tile, in rows: the tile takes the rest of the pane.
const AROUND_TILE = 5.6
// A page with tabs of its own above it leaves a little less.
const AROUND_SHEET = 5.4

// Seen on a light ground as on a dark one.
const FAINT = '#8080802e'
// The ground of a ticked vault, as in `page.css`.
const PICKED = SEEN_THROUGH.wash
const CTA = LOOK_COLORS.cta[0]
// The red of the mockup's button, the same on both grounds.
const DANGER = '#ad3137'
// A favourite's star, its edge and its ground.
const STAR = { edge: '#a66200', ground: '#ffc456' }
// A button's height and its corners, in points, as in the approved mockup; the end that is drawn, and a cell's width.
const PRESS_HIGH = 36
const END = 10
// The blank each side of the tile, in cells, and what it and the frames leave less of a line's width.
const TILE_PAD = 1.9
const IN_TILE = 6.1
const NAME_OUT = 1
// What a right takes in the picker, whatever its words: the stars stand apart, in one column.
const GRANT_COLUMNS = 13.9
const STEP_HIGH = 34
// A frame of the mockup: how high, how round, its ground and its edge.
type Frame = { high?: number; radius?: number; fill?: string | null; stroke?: string | null; pad?: number; isWide?: boolean }
// The rows a file takes, and those of all that is around the list: the head of the pane and of the tile, then its foot.
const FILE_ROWS = 1.7
/** The pencil beside a description, in rows. */
const PENCIL_ROWS = 1.6
const AROUND_LIST = 15
/** Nothing to see, but a size: an image keeps its proportions when the application narrows it. */
const blankOf = (width: number, height: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><path d="M0 0" fill="none"/></svg>`
const FEWEST_FILES = 5
// Around the lines that turn a function on or off: in a vault's tile, then on the hooks' own page. The bar under them never leaves,
// and the one that saves has its room kept, so that nothing moves when it comes.
const AROUND_CARDS = { tile: 21, page: 17.6 }
// A line's name and its switch; one that shows no more, for want of room.
const CARD_ROWS = 1.3
const SLIM_ROWS = 1.3
// What unfolds its help, and the way to the guide.
const FOLD_ROWS = 0.95
// Above and under each line, with the thin rule between two of them.
const CARD_BLANK = 0.6
// What the mockup has between two lines beyond that: given where there is room left for it.
const CARD_GIVE = 1.4
// What is said above them, on one line: as high as the line it takes the place of.
const NOTICE_ROWS = 1.35
// The vaults that can be the primary: the rows of one, and of all that stands around their list.
const PICK_LINE = 3
const AROUND_PICKS = 27.8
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

/** How many vaults a page of the picker has room for. */
export const picksFor = ({ rows }: { rows: number }) =>
  Math.max(2, Math.min(6, Math.floor(((rows > 0 ? rows : USUAL_ROWS) - AROUND_PICKS) / PICK_LINE)))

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
  // Said of a vault the same way, linked or not: another address of this computer (127.0.0.2) is this computer too.
  const placed = (v: VaultRow) => (fam?.places?.[v.name] === 'thisMachine' ? ('local' as const) : kindOf(v))
  const familyVault: PanelVault[] = familyRow
    ? [{ name: familyRow.name, role: null, family: true, kind: placed(familyRow), state: stateOf(familyRow), isUnlisted: isUnlisted(familyRow.name), writeTier: 'writable' }]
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
              kind: placed(row),
              writeTier: snap.primaryMode ?? null,
              exclusive: isLimited,
              isUnlisted: isUnlisted(row.name),
              server: row.server ?? null,
              state: stateOf(row),
            },
            ...[...secondaries.map(s => ({ s: said(s), paused: false })), ...pausedOnes.map(s => ({ s: said(s), paused: true }))].map(
              ({ s, paused }) => ({
                name: s.name,
                role: 'secondary' as const,
                family: s.name === familyName,
                kind: placed(s),
                writeTier: tierOf(s),
                paused,
                isUnlisted: isUnlisted(s.name),
                server: s.server ?? null,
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
        .map(v => ({ name: v.name, kind: placed(v)!, isReadOnly: from.settings?.fixed.includes(v.name) === true, server: v.server ?? null })),
      ...(from.settings ? { counts: from.settings.counts, hidesFamily: from.settings.hidesFamily, ...(from.settings.starrable ? { starrable: from.settings.starrable } : {}), favourites: (from.settings.favourites ?? []).filter(name => rows.some(v => v.name === name)) } : {}),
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
type Piece = {
  key: string
  rows: number
  box: { id: string; title: string; count: string | null } | null
  /** No blank under it: the next one is the same list's. */
  isTight?: boolean
  /** `inner`: the cells there are across. */
  draw: (inner: number) => unknown
}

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
    onStars: (isOn: boolean) => void
    /** The first file on screen. */
    top: number
    onTop: (top: number) => void
    onRetry: () => void
    /** What was being written when it was last sent, kept in the field when nothing was saved. */
    typed: { vault: string; said: string; over: string } | null
    /** Whether what is being written differs from what is saved; `of`: as for `onType`. */
    changed: { of: string; isChanged: boolean } | null
    /** What is searched for among the vaults that can be linked. */
    onFind: (said: string) => void
    /** `of`: whose text it is and what the field was drawn with. */
    onType: (of: string, said: string, isChanged: boolean) => void
    /** `of` null: `drawn` is itself what was typed; `over`: what was saved when it was drawn. */
    onTyped: (vault: string, over: string, of: string | null, drawn: string, send: (said: string) => void) => void
    /** What a press asks, as the shared description says it. */
    onDo: (what: Do) => void
    /** A page of a vault's tile; `vault`: whose, null for the primary. */
    onPage: (page: 'rights' | null, vault: string | null) => void
    /** A right ticked in the unfolded list, not confirmed yet. */
    onTier: (tier: 'locked' | 'soft' | 'writable', vault: string | null) => void
    onChange: (change: PanelChange) => void
    /** What only this application does on the spot. */
    forms: MemoryForms
    onAnswer: (answer: boolean | 'other') => void
    /** Opens a closed vault; null: the primary. */
    onOpen: (vault: string | null) => void
    onReadConventions: () => void
  },
) {
  const { Box, Text, Button, Svg, Select, Client, Input } = els
  const isNarrow = given.columns < RIGHTS_STACKED_UNDER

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

  const icon = (name: Parameters<typeof iconDrawing>[0], color: string = ACCENT, size = 16, more: { isFull?: boolean; fill?: string } = {}) =>
    Svg ? <Svg source={pictureOf(iconDrawing(name, color, { size, ...more }))} alt="" width={size} height={size} /> : null
  // One choice of several, as an application draws it.
  const dotOf = (isPicked: boolean) => (Svg ? <Svg source={pictureOf(radioDrawing(isPicked, isPicked ? ACCENT : GREY))} alt="" width={16} height={16} /> : <Text color={isPicked ? ACCENT : undefined}>{isPicked ? '◉' : '○'}</Text>)
  // A frame with the mockup's corners. The application rounds a Box one way only, so the two ends are drawn and the words
  // stand between them, on the same ground: the three touch, and make one shape whatever the words' length.
  const slab = (key: string, { high = PRESS_HIGH, radius = 8, fill = null, stroke = null, pad = 0.2, isWide = false }: Frame, ...inside: unknown[]) => {
    const words = (more: Record<string, unknown>) => <Box flexDirection="row" gap={0.7} alignItems="center" {...more}>{inside as never}</Box>
    if (!Svg) return <Box key={key} borderStyle="round" borderColor={stroke ?? fill ?? undefined} backgroundColor={fill ?? undefined} paddingX={0.7}>{words({})}</Box>
    const end = (side: 'left' | 'right') => <Box flexShrink={0}><Svg source={pictureOf(frameEnd(side, { width: END, height: high, radius, fill, stroke }))} alt="" width={END} height={high} /></Box>
    const edge = <Box height={LINE} flexShrink={0} backgroundColor={stroke ?? fill ?? undefined} />

    return (
      <Box key={key} flexDirection="row" gap={0} flexGrow={isWide ? 1 : undefined}>
        {end('left')}
        <Box flexDirection="column" gap={0} flexGrow={isWide ? 1 : undefined} flexShrink={1}>
          {edge}
          {words({ flexGrow: 1, backgroundColor: fill ?? undefined, paddingX: pad, ...(isWide ? { justifyContent: 'space-between' } : {}) })}
          {edge}
        </Box>
        {end('right')}
      </Box>
    )
  }
  // A press with a violet frame around it, its sign and its words.
  const framed = (key: string, label: string, inside: unknown[], onPress: () => void, high = PRESS_HIGH) =>
    bare(key, label, slab(`${key}-frame`, { high, fill: SEEN_THROUGH.wash, stroke: SEEN_THROUGH.frame, pad: high > PRESS_HIGH ? 0.3 : 0.2 }, ...inside), onPress)
  // Words to press with no frame: what gives up, beside what saves. Under the pointer the application greys the room a
  // press takes, no more: as high and as wide as a button, or that grey is a pill around the words.
  const flat = (id: string, label: string, onPress: (() => void) | null) => {
    const drawn = slab(`memory-${id}-room`, {}, <Text key="words" weight="medium" size="caption" dimColor={!onPress}>{label}</Text>)

    return onPress ? bare(`memory-${id}`, label, drawn, onPress) : drawn
  }
  const ghost = (act: Act, isBusy: boolean) => flat(act.id, act.label, isBusy || act.isOff ? null : () => given.onDo(act.do))
  // A sign alone to press, in the middle of its square, for the same reason.
  const signIn = (side: number, name: Parameters<typeof iconDrawing>[0], color: string, size = 16, more: { fill?: string } = {}) => {
    if (!Svg) return null
    const [tag, attributes, ...lines] = iconDrawing(name, color, { size, ...more })
    const room = ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${side} ${side}`, width: side, height: side }, [tag, { ...(attributes as object), x: (side - size) / 2, y: (side - size) / 2 }, ...lines]]

    return <Svg source={pictureOf(room)} alt="" width={side} height={side} />
  }
  // The one press a page is for. The application's own main button is black: violet says it here, as in the other applications.
  const mainPress = (act: { id: string; label: string; isOff: boolean }, sign: Parameters<typeof iconDrawing>[0] | null, isBusy: boolean, onPress: () => void, isPale = false) => {
    const isOff = act.isOff || isBusy
    // `isPale`: off, it is the same violet, light, and waits for a text to be changed.
    const isGrey = isOff && !isPale
    const drawn = slab(`memory-main-${act.id}`, { fill: isGrey ? SEEN_THROUGH.dull : isOff ? `${CTA}80` : CTA },
      sign && icon(sign, isGrey ? GREY : '#ffffff'),
      <Text key="words" weight="medium" size="caption" dimColor={isGrey} color={isGrey ? undefined : '#ffffff'}>{act.label}</Text>)

    return isOff ? drawn : bare(`memory-${act.id}`, act.label, drawn, onPress)
  }

  const tierIcon = (tier: Tier | undefined, color = ACCENT) => tier && icon(RIGHT_ICONS[tier], color, 17)
  const tierOf = (one: Rights) => one.tiers.find(r => r.isChosen)?.tier

  // The right in force, in its frame: pressed, it unfolds the three.
  const rights = (one: Rights, isBusy: boolean) => {
    const words = [tierIcon(tierOf(one)), <Text key={`memory-rights-text${of(one.vault)}`} weight="medium" size={one.isOfWorkspace ? undefined : 'caption'} color={ACCENT}>{one.text}</Text>]

    const chevron = one.isOpen ? 'chevron-up' : 'chevron-down'
    const tier = tierOf(one)
    // Drawn whole, its words too: the application's own font is wider and heavier than the other applications'.
    const look = pressDrawing(one.text, { signs: [tier ? RIGHT_ICONS[tier] : null, chevron], color: ACCENT, fill: SEEN_THROUGH.wash, stroke: one.isOpen ? ACCENT : SEEN_THROUGH.frame, ...(one.isOfWorkspace ? {} : { high: 32, size: 13, pad: 10 }) })
    const label = [`${one.text}.`, one.what, one.toggle].filter(Boolean).join(' ')
    const turn = () => given.onPage(one.isOpen ? null : 'rights', one.vault)

    return (
      <Box key={`memory-rights${of(one.vault)}`} flexDirection="column" gap={one.isOfWorkspace ? 0.5 : 0.3} alignItems={isNarrow ? 'flex-start' : 'flex-end'} flexShrink={0}>
        <Box flexDirection="row" gap={0.6} alignItems="center">
          {one.isOfWorkspace && icon('layers', GREY)}
          <Text size="caption" dimColor>{one.title}</Text>
        </Box>
        {tipOn(
          `rights${of(one.vault)}`,
          one.canChange && !isBusy
            ? Svg
              ? bare(`memory-rights-toggle${of(one.vault)}`, label, <Svg source={pictureOf(look.drawn)} alt="" width={look.width} height={look.high} />, turn)
              : framed(`memory-rights-toggle${of(one.vault)}`, label, [...words, chevron === 'chevron-up' ? '▴' : '▾'].map((w, n) => (typeof w === 'string' ? <Text key={`sign-${n}`}>{w}</Text> : w)), turn)
            : <Box key={`memory-rights-words${of(one.vault)}`} flexDirection="row" gap={0.6} alignItems="center">{words as never}</Box>,
        )}
      </Box>
    )
  }

  // Unfolded: one line to choose, and nothing changes before the button.
  const noticeText = (notice: VaultScreen['notice']) => notice && (
    <Text key="memory-notice" weight="semibold" color={notice.tone === 'warning' ? 'warning' : ACCENT}>
      {notice.text}
    </Text>
  )

  // Floating, it covers what the tile says: that is said in it.
  const rightsChoice = (one: Rights, isBusy: boolean, isFloating = false, notice: VaultScreen['notice'] = null) => {
    const { confirm } = one

    // As wide as the mockup's, its three lines of one height; a narrow pane gives them all its width, and their words wrap.
    return (
      <Box key="memory-rights-choice" flexDirection="column" gap={0.3} borderStyle="round" borderColor="promptBorder" backgroundColor={isFloating ? 'inverseText' : undefined} paddingX={0.5} paddingY={0.3} width={isNarrow ? undefined : RIGHTS_COLUMNS}>
        <Box key="memory-rights-lines" flexDirection="column" gap={0}>
          {one.tiers.map(r => {
            const words = (
              <Box flexDirection="row" gap={2} alignItems="flex-start" width={isNarrow ? undefined : RIGHTS_COLUMNS - 3.1}>
                {/* In the middle of the title's line, not of its top. */}
                <Box paddingTop={0.1} flexShrink={0}>{dotOf(r.isPicked)}</Box>
                <Box flexDirection="column" gap={0.25} flexShrink={1}>
                  <Box flexDirection="row" gap={0.5} alignItems="center">
                    {tierIcon(r.tier)}
                    <Text weight="semibold" color={r.isPicked ? ACCENT : undefined}>{r.label}</Text>
                  </Box>
                  <Text size="caption" dimColor>{r.what}</Text>
                </Box>
              </Box>
            )
            const drawn = isNarrow
              ? <Box paddingX={0.9} paddingY={0.4} backgroundColor={r.isPicked ? PICKED : undefined}>{words}</Box>
              : slab(`memory-right-${r.tier}-room`, { high: RIGHT_HIGH, fill: r.isPicked ? PICKED : null, pad: 0 }, words)

            return <Box key={`memory-right-${r.tier}`} flexDirection="row">{r.isPicked || isBusy ? drawn : bare(`memory-tier-${r.tier}`, `${r.label}. ${r.what}`, drawn, () => given.onTier(r.tier, one.vault))}</Box>
          })}
        </Box>
        {notice && <Box paddingX={0.5} paddingBottom={0.2}>{noticeText(notice)}</Box>}
        {line('memory-rights-line')}
        {confirm && (
          <Box flexDirection="row" gap={0.55} justifyContent="flex-end" alignItems="center" paddingX={0.35} paddingTop={0.1} paddingBottom={0.15}>
            {!isBusy && flat('rights-cancel', one.cancel, () => given.onPage(null, null))}
            {mainPress({ id: 'rights-confirm', label: confirm.label, isOff: confirm.isOff }, null, isBusy, () => given.onChange({ action: 'rights', value: confirm.tier, ...(one.vault === null ? {} : { vault: one.vault }) }), true)}
          </Box>
        )}
      </Box>
    )
  }

  const button = (key: string, label: string, onPress: () => void, isMain = false) => (
    <Button key={key} label={label} variant={isMain ? 'primary' : 'secondary'} onPress={onPress} />
  )

  // Real tabs, as in the vault pane: a frame cut under its sides, on a line that runs across the pane.
  // `isMarked`: the frame of the one in sight is violet too.
  const tabRow = (key: string, all: { id: string; label: string; isSelected: boolean; tip?: string | null }[], columns: number, onPress: ((id: string) => void) | null, isMarked = false) => {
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

            const drawn = pad === null ? (
              label
            ) : (
              <Box key={`${key}-frame-${tab.id}`} height={2} overflow="hidden" flexShrink={0} flexDirection="column">
                <Box borderStyle="round" borderColor={isMarked && tab.isSelected ? ACCENT : 'inactive'} flexDirection="column" paddingBottom={1} flexShrink={0} minHeight={5}>
                  {label}
                </Box>
              </Box>
            )
            return tab.tip ? tipOn(`tab-${tab.id}`, drawn) : drawn
          })}
        </Box>
        {pad === null && line(`${key}s-line`, true)}
        {all.map(tab => tip(`tab-${tab.id}`, tab.tip, { bottom: 2.2, left: 0 }))}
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

  // Several words side by side, of which one is chosen: violet.
  // Several choices on one ground, the one in sight on a light frame. The application's own frame here: a drawn one has one height, whatever it holds.
  const segments = (key: string, all: { id: string; label: string; isChosen: boolean; do: Do | null }[], isBusy: boolean) => (
    <Box key={key} flexDirection="row" gap={0.2} alignItems="center" borderStyle="single" borderColor={SEEN_THROUGH.dull} backgroundColor={SEEN_THROUGH.dull} paddingX={0.15} paddingY={0.1}>
      {all.map(one => {
        // Words that end with a count: the count stands a little apart.
        const [, said = one.label, count = null] = /^(.*\S) (\d+)$/.exec(one.label) ?? []
        const look = { size: 'caption' as const, color: one.isChosen ? ACCENT : undefined, dimColor: !one.isChosen }
        const words = (
          <Box flexDirection="row" gap={0.5} alignItems="center">
            <Text {...look} weight={one.isChosen ? 'medium' : 'regular'}>{said}</Text>
            {count !== null && <Text {...look} tabular>{count}</Text>}
          </Box>
        )
        if (one.isChosen) return <Box key={`${key}-${one.id}`} borderStyle="single" borderColor={SEEN_THROUGH.line} backgroundColor="inverseText" paddingX={0.9} paddingY={0.3}>{words}</Box>
        const drawn = <Box paddingX={0.9} paddingY={0.3}>{words}</Box>

        return isBusy || !one.do ? <Box key={`${key}-${one.id}`}>{drawn}</Box> : bare(`${key}-${one.id}`, one.label, drawn, () => given.onDo(one.do!))
      })}
    </Box>
  )

  // The vaults that can be the primary, in place of the last files.
  const picker = (page: PrimaryPage, isBusy: boolean) => (
    <Box key="memory-page" flexDirection="column" gap={0.5}>
      <Box key="memory-page-head" flexDirection="row" gap={1} justifyContent="space-between" alignItems="center">
        <Text key="memory-heading" weight="semibold" size="heading">{page.title}</Text>
        {!isBusy && bare('memory-pick-close', page.close.label, signIn(34, 'x', GREY) ?? <Text>✕</Text>, () => given.onDo(page.close.do))}
      </Box>
      {page.find && (
        <Box key="memory-pick-search" flexDirection="row" gap={0.6} alignItems="center" borderStyle="single" borderColor={page.find.value === '' ? SEEN_THROUGH.line : ACCENT} paddingX={0.7} paddingY={0.3}>
          {icon('search', GREY)}
          <Box flexGrow={1} flexShrink={1}>
            {Input && !isBusy ? <Input key="memory-pick-find" placeholder={page.find.short} value={page.find.value} submitLabel={page.find.send} onInput={given.onFind} onSubmit={given.onFind} /> : <Text dimColor>{page.find.value || page.find.label}</Text>}
          </Box>
          {page.find.value !== '' && !isBusy && bare('memory-pick-clear', page.find.clear, signIn(28, 'x', GREY) ?? <Text>✕</Text>, () => given.onFind(''))}
        </Box>
      )}
      {page.places.length > 0 && (
        <Box key="memory-pick-narrow" flexDirection="row" flexWrap="wrap" columnGap={1} rowGap={0.3} justifyContent="space-between" alignItems="center">
          {segments('memory-pick-place', page.places, isBusy)}
          {page.star && (() => {
            const { star } = page
            const words = slab('memory-pick-star-frame', star.isOn ? { fill: SEEN_THROUGH.wash, stroke: SEEN_THROUGH.frame } : { stroke: SEEN_THROUGH.line },
              icon('star', star.isOn ? ACCENT : GREY, 16, { isFull: star.isOn }) ?? <Text>{star.isOn ? '★' : '☆'}</Text>,
              <Text key="words" size="caption" weight={star.isOn ? 'medium' : 'regular'} color={star.isOn ? ACCENT : undefined}>{star.label}</Text>)

            return isBusy ? words : bare('memory-pick-star', star.label, words, () => given.onDo(star.do))
          })()}
        </Box>
      )}
      {page.rows.length > 0 && (
        <Box key="memory-pick-rows" flexDirection="column">
          {page.rows.map((row, at) => {
            const words = (
              <Box flexDirection="row" gap={0.8} alignItems="center" paddingY={0.75} paddingX={0.55}>
                {dotOf(row.isPicked)}
                <Box flexDirection="column">
                  <Text weight="semibold" wrap="truncate-end" color={row.isPicked ? ACCENT : undefined}>{row.label}</Text>
                  <Box flexDirection="row" gap={0.5} alignItems="center">{icon(row.isRemote ? 'cloud' : 'monitor', GREY, 13)}<Text size="caption" dimColor>{row.where}</Text></Box>
                </Box>
              </Box>
            )
            const star = signIn(38, 'star', row.star.isOn ? STAR.edge : GREY, 18, { fill: row.star.isOn ? STAR.ground : undefined }) ?? <Box paddingX={0.9}><Text>{row.star.isOn ? '★' : '☆'}</Text></Box>

            return (
              <Box key={`memory-pick-line-${row.name}`} flexDirection="column">
                {at > 0 && line(`memory-pick-rule-${at}`)}
                <Box flexDirection="row" backgroundColor={row.isPicked ? PICKED : undefined}>
                <Box width={0.27} flexShrink={0} backgroundColor={row.isPicked ? ACCENT : undefined} />
                <Box flexDirection="row" gap={0} alignItems="center" flexGrow={1} flexShrink={1} paddingRight={0.45}>
                  <Box flexGrow={1} flexShrink={1}>{isBusy || !row.do ? words : bare(`memory-pick-vault-${row.name}`, `${row.label}, ${row.where}, ${row.right}`, words, () => given.onDo(row.do!))}</Box>
                  <Box flexDirection="row" gap={0.6} alignItems="center" flexShrink={0} width={isNarrow ? undefined : GRANT_COLUMNS}>{tierIcon(row.tier, ACCENT)}<Text size="caption" dimColor>{row.right}</Text></Box>
                  <Box flexShrink={0}>{isBusy || !row.star.do ? star : bare(`memory-star-${row.name}`, row.star.label, star, () => given.onDo(row.star.do!))}</Box>
                </Box>
                </Box>
              </Box>
            )
          })}
        </Box>
      )}
      {page.none && (
        <Box key="memory-pick-none" flexDirection="column" gap={0.5} alignItems="center">
          <Text dimColor>{page.none.text}</Text>
          {page.none.all && actButton(page.none.all, isBusy)}
        </Box>
      )}
      {page.range && (
        <Box key="memory-pick-pages" flexDirection="row" gap={1} justifyContent="space-between" alignItems="center">
          <Text key="memory-pick-range" size="caption" dimColor>{page.range}</Text>
          {page.page && (
            <Box flexDirection="row" gap={1} alignItems="center">
              {[page.before, page.after].map((act, at) => {
                const arrow = signIn(34, at === 0 ? 'chevron-left' : 'chevron-right', act && !isBusy ? GREY : '#80808059') ?? <Text dimColor={!act}>{at === 0 ? '‹' : '›'}</Text>
                const drawn = act && !isBusy ? bare(`memory-${act.id}`, act.label, arrow, () => given.onDo(act.do)) : <Box key={`memory-pick-end-${at}`}>{arrow}</Box>

                return at === 0 ? [drawn, <Text key="memory-pick-page" size="caption" dimColor>{page.page}</Text>] : drawn
              })}
            </Box>
          )}
        </Box>
      )}
      {page.picked && (
        <Box key="memory-picked" flexDirection="column" gap={0.3}>
          <Box flexDirection="row">{slab('memory-picked-frame', { high: 34, fill: SEEN_THROUGH.wash, pad: 0.1, isWide: true }, <Text key="words" size="caption" color={ACCENT}>{`${page.picked.text} · `}<Text weight="semibold">{page.picked.name}</Text></Text>)}</Box>
          {page.picked.keep.do && !isBusy
            ? <Box flexDirection="row">{bare('memory-keep', page.picked.keep.label, <Box flexDirection="row" gap={0.8} alignItems="center">{Svg ? <Svg source={pictureOf(checkDrawing(page.picked.keep.isOn, page.picked.keep.isOn ? CTA : GREY))} alt="" width={16} height={16} /> : <Text>{page.picked.keep.isOn ? '☑' : '☐'}</Text>}<Text size="caption">{page.picked.keep.label}</Text></Box>, () => given.onDo(page.picked!.keep.do!))}</Box>
            : <Text key="memory-keep" size="caption">{page.picked.keep.label}</Text>}
          {page.picked.lines.map((said, at) => <Text key={`memory-picked-${at}`} size="caption" dimColor>{said}</Text>)}
        </Box>
      )}
      {page.note && <Text key="memory-page-note" size="caption" dimColor>{page.note}</Text>}
      {page.missing && (
        <Box key="memory-pick-missing" flexDirection="column" gap={0.2}>
          <Box flexDirection="row">{folding('pick-help', page.missing.label, page.missing.label, page.missing.isOpen, isBusy ? null : () => given.onDo(page.missing!.do), true)}</Box>
          {page.missing.isOpen && <Box paddingX={0.65}><Text size="caption" dimColor>{page.missing.text}</Text></Box>}
        </Box>
      )}
    </Box>
  )

  // What is open in the tile in place of the last files.
  const pageOf = (screen: VaultScreen, page: NonNullable<VaultScreen['page']>) => {
    const isBusy = isHeld(screen)
    const { press, ask } = acting(isBusy)
    if (page.kind === 'question') return ask(page)
    if (page.kind === 'primary') return picker(page, isBusy)
    const { cards } = page
    const [before, all, using, vault] = page.scope

    return (
      <Box key="memory-page" flexDirection="column" gap={0.5}>
        {headOfCards(page.title, page.count)}
        {!(cards && screen.notice) && (
          <Box key="memory-page-scope" flexDirection="row" gap={0.8} alignItems="center" paddingTop={0.15} paddingBottom={0.35}>
            {icon('layers', ACCENT)}
            <Box flexShrink={1}><Text size="caption"><Text dimColor>{`${before} `}</Text><Text weight="semibold">{all}</Text><Text dimColor>{` ${using} `}</Text><Text weight="semibold">{`${vault}.`}</Text></Text></Box>
          </Box>
        )}
        {page.note && (
          <Box key="memory-conventions-note" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
            <Text size="caption" color={page.note.tone === 'warning' ? 'warning' : undefined}>
              {page.note.text}
            </Text>
            {page.open && press('memory-conventions-open', page.open, () => given.onOpen(page.vault))}
            {page.canRetry && press('memory-conventions-retry', view.retry, given.onReadConventions)}
          </Box>
        )}
        {cards && cardsInTile(screen, page, cards).draw(isBusy)}
      </Box>
    )
  }

  // ---- What can be turned on or off: one line each, the same for conventions and hooks ----
  const headOfCards = (title: string, count: string | null | undefined) => (
    <Box key="memory-page-head" flexDirection="row" flexWrap="wrap" columnGap={1} justifyContent="space-between" alignItems="center" paddingTop={0.4}>
      <Box flexDirection="row" gap={0.7} alignItems="center">{icon('book', ACCENT, 19)}<Text key="memory-heading" weight="semibold" size="heading">{title}</Text></Box>
      {count && slab('memory-cards-total', { high: 27, radius: 7, fill: SEEN_THROUGH.wash, pad: 0 }, <Text key="memory-cards-count" size="caption" weight="semibold" color={ACCENT}>{count}</Text>)}
    </Box>
  )

  // A long name beside a long state takes a second line: letters, and the switch, in cells.
  const headWraps = (card: Card, more = 0) => (cells(card.name) * 0.67 + (card.said ? cells(card.said) * 0.63 + 3 : 5.5) + 3 + more > given.columns - IN_TILE ? 1 : 0)
  const saidIn = (card: Card) => [card.what, card.note, card.help?.text, card.help?.example && `${card.help.example.label} ${card.help.example.text}`].filter(Boolean) as string[]
  const cardRows = (card: Card, isSlim: boolean) =>
    isSlim ? SLIM_ROWS + headWraps(card, 3) : CARD_ROWS + headWraps(card) + smallRows(saidIn(card)) + (card.fold ? FOLD_ROWS : 0) + (card.help ? 0.8 + (card.help.guide ? FOLD_ROWS + 0.2 : 0) : 0)

  // Its state: a switch, fainter where nothing can be changed from here; a lock on what is always on.
  const stateOf = (card: Card, isBusy: boolean) => {
    const shown = (canTurn: boolean) => (Svg ? <Svg key={`memory-switch-${card.id}`} source={pictureOf(switchDrawing(card.isOn, canTurn))} alt={card.state} width={37} height={22} /> : <Text>{card.isOn ? '☑' : '☐'}</Text>)

    return [
      card.said && (
        <Box key={`memory-state-${card.id}`} flexDirection="row" gap={0.5} alignItems="center">
          {icon('lock', GREY, 14)}
          <Text size="caption" dimColor>{card.said}</Text>
        </Box>
      ),
      card.said ? null : !card.turn || isBusy ? shown(false) : bare(`memory-${card.turn.id}`, card.turn.name, shown(true), () => given.onDo(card.turn!.do)),
    ]
  }

  // An unfolding word, with its arrow: a press with no frame around it.
  const folding = (id: string, name: string, label: string, isOpen: boolean, onPress: (() => void) | null, isQuiet = false) => {
    const words = (
      <Box flexDirection="row" gap={0.4} alignItems="center">
        {icon(isOpen ? 'chevron-down' : 'chevron-right', onPress && !isQuiet ? ACCENT : GREY, 14) ?? <Text size="caption">{isOpen ? '▾' : '▸'}</Text>}
        {label !== '' && <Text size="caption" weight={isQuiet ? undefined : 'medium'} color={isQuiet ? undefined : ACCENT} dimColor={isQuiet || !onPress}>{label}</Text>}
      </Box>
    )

    return onPress ? bare(`memory-${id}`, name, words, onPress) : <Box key={`memory-${id}`}>{words}</Box>
  }
  const foldOf = (card: Card, isBusy: boolean, isSlim = false) =>
    card.fold && folding(card.fold.id, card.fold.name, isSlim ? '' : card.fold.label, card.help !== null, isBusy ? null : () => given.onDo(card.fold!.do))

  // What a line says, sentence by sentence: where even alone it is higher than its room, part of them, and a grey bar.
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

  const cardOf = (card: Card, isSlim: boolean, isBusy: boolean, part: ReturnType<typeof partOf> | null = null, give = 0) => {
    const { help } = card

    return (
      <Box key={`memory-card-${card.id}`} flexDirection="column" gap={0.1} flexShrink={0}>
        {line(`memory-card-line-${card.id}`)}
        <Box height={0.35 + give * 0.5} />
        <Box flexDirection="row" gap={1} justifyContent="space-between" alignItems="center">
          <Box flexShrink={1}><Text weight="semibold">{card.name}</Text></Box>
          <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
            {stateOf(card, isBusy)}
            {isSlim && foldOf(card, isBusy, true)}
          </Box>
        </Box>
        {!isSlim && !part && card.what && <Text size="caption" dimColor>{card.what}</Text>}
        {!isSlim && !part && card.note && <Text key={`memory-card-note-${card.id}`} size="caption">{card.note}</Text>}
        {!isSlim && card.fold && <Box flexDirection="row">{foldOf(card, isBusy)}</Box>}
        {help && (
          <Box key={`memory-help-${card.id}`} flexDirection="row" backgroundColor={SEEN_THROUGH.dull}>
            <Box width={0.27} flexShrink={0} backgroundColor={SEEN_THROUGH.frame} />
            <Box flexDirection="column" gap={0.2} paddingX={0.8} paddingY={0.3} flexShrink={1} flexGrow={1}>
              {part ?? [
                help.text && <Text key={`memory-help-${card.id}-text`} size="caption">{help.text}</Text>,
                help.example && <Text key={`memory-help-${card.id}-example`} size="caption"><Text weight="semibold">{`${help.example.label} `}</Text>{help.example.text}</Text>,
              ]}
              {help.guide && (
                <Box flexDirection="row">
                  {(() => {
                    const words = <Box flexDirection="row" gap={0.5} alignItems="center"><Text size="caption" color={ACCENT} dimColor={isBusy}>{help.guide.label}</Text>{icon('external-link', ACCENT, 13)}</Box>

                    return isBusy ? words : bare(`memory-${help.guide.id}`, help.guide.name, words, () => given.onDo(help.guide!.do))
                  })()}
                </Box>
              )}
            </Box>
          </Box>
        )}
        {give > 0 && <Box height={give * 0.5} />}
      </Box>
    )
  }

  // `notice`: what is said, in the place of the `about` rows that say what the page is about; the pages are made as without it.
  const seenOf = (set: CardSet, read: string | null, around: number, notice: { text: string } | null, about: number) => {
    const pageRoom = (given.rows > 0 ? given.rows : USUAL_ROWS) - around
    const room = pageRoom - (notice ? Math.max(0, NOTICE_ROWS + 1.2 * (linesOf(notice.text, given.columns) - 1) - about) : 0)
    const { cards, bar, range, slim } = cardsThatFit(set, room, (card, isSlim) => cardRows(card, isSlim) + CARD_BLANK, pageRoom)
    const left = room - cards.reduce((sum, card) => sum + cardRows(card, slim.includes(card.id)) + CARD_BLANK, 0)
    const give = Math.max(0, Math.min(CARD_GIVE, left / cards.length))
    const isTooHigh = cards.length === 1 && Boolean(cards[0]!.help) && cardRows(cards[0]!, false) + CARD_BLANK > room

    return {
      bar,
      draw: (isBusy: boolean) => (
        <Box key={`memory-cards-${set.id}`} flexDirection="column" gap={0.2}>
          <Box key="memory-cards-range" flexDirection="row" flexWrap="wrap" columnGap={1} justifyContent="space-between">
            <Text size="caption" dimColor>{range}</Text>
            {read && <Text key="memory-cards-read" size="caption" dimColor>{read}</Text>}
          </Box>
          <Box height={0.3} />
          {cards.map(card => cardOf(card, slim.includes(card.id), isBusy, isTooHigh ? partOf(card, room - CARD_BLANK) : null, give))}
        </Box>
      ),
    }
  }

  const cardsInTile = (screen: VaultScreen, page: ConventionsPage, set: CardSet) =>
    seenOf(set, page.read, AROUND_CARDS.tile + besides(screen) - noticeRows(screen.notice) + (page.note ? SMALL_ROWS * smallLines(page.note.text) + 0.5 : 0), screen.notice, NOTICE_ROWS)

  // What was turned and is not saved yet: to save all at once, or to forget.
  const savingBar = (set: CardSet | null, isBusy: boolean) =>
    set && (set.reset || set.save) ? (
      <Box key="memory-cards-saving" flexDirection="column" gap={0.4}>
      {line('memory-cards-saving-line')}
      <Box flexDirection="row" flexWrap="wrap" columnGap={1} rowGap={0.3} justifyContent="space-between" alignItems="center">
        {set.reset
          ? (isBusy ? <Text size="caption" dimColor>{set.reset.label}</Text> : <Box marginLeft={-0.9}>{bare('memory-cards-reset', set.reset.label, slab('memory-cards-reset-room', {}, icon('reset', ACCENT), <Text key="words" size="caption" weight="medium" color={ACCENT}>{set.reset.label}</Text>), () => given.onDo(set.reset!.do))}</Box>)
          : <Box />}
        {set.save && (
          <Box flexDirection="row" gap={0.55} alignItems="center">
            {set.cancel && ghost(set.cancel, isBusy)}
            {mainPress(set.save, 'check', isBusy, () => given.onDo(set.save!.do))}
          </Box>
        )}
      </Box>
      </Box>
    ) : null

  const returning = (key: string, act: Act, isBusy: boolean) => {
    const words = slab(`${key}-frame`, { fill: SEEN_THROUGH.dull, stroke: SEEN_THROUGH.line }, icon('arrow-left', GREY) ?? <Text>←</Text>, <Text key="words" weight="medium" size="caption" dimColor={isBusy}>{act.label}</Text>)

    return isBusy ? <Box key={key}>{words}</Box> : bare(key, act.label, words, () => given.onDo(act.do))
  }

  // A page's number on its small square, a circle for the one in sight; the arrows have no ground.
  const stepOf = (step: CardStep, isBusy: boolean) => {
    const canPress = step.do !== null && !isBusy
    const sign = step.id === 'cards-before' ? 'chevron-left' as const : step.id === 'cards-after' ? 'chevron-right' as const : null
    const drawn = sign ? signIn(STEP_HIGH, sign, canPress ? GREY : '#80808059') ?? <Text dimColor={!canPress}>{step.label}</Text>
      : step.isChosen ? (Svg
        ? <Svg source={pictureOf(badgeDrawing({ size: STEP_HIGH, radius: (STEP_HIGH - 1) / 2, fill: SEEN_THROUGH.wash, stroke: ACCENT, color: ACCENT, word: step.label }))} alt={step.label} width={STEP_HIGH} height={STEP_HIGH} />
        : <Text weight="bold" color={ACCENT}>{step.label}</Text>)
        : slab(`memory-${step.id}-frame`, { high: STEP_HIGH, radius: 9, fill: SEEN_THROUGH.dull, pad: 0.25 }, <Text key="words" weight="medium" dimColor={!canPress}>{step.label}</Text>)

    return canPress ? bare(`memory-${step.id}`, step.name, drawn, () => given.onDo(step.do!)) : <Box key={`memory-${step.id}`}>{drawn}</Box>
  }

  // Always at the foot: the way back, and the other pages of lines.
  const barOfCards = (set: CardSet | null, steps: CardStep[], back: { key: string; act: Act }, isBusy: boolean) => (
    <Box key="memory-cards-bar" flexDirection="column" gap={0.4}>
      {savingBar(set, isBusy)}
      {line('memory-cards-bar-line')}
      <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
        {returning(back.key, back.act, isBusy)}
        <Box key="memory-cards-steps" flexDirection="row" gap={0.35} alignItems="center">
          {steps.map(step => stepOf(step, isBusy))}
        </Box>
      </Box>
    </Box>
  )

  // While a change is on its way, or the rights are unfolded, nothing else of the tile answers.
  const isHeld = (screen: VaultScreen) => screen.isBusy || screen.rights.isOpen

  // An address to copy takes several lines.
  const noticeRows = (notice: { text: string } | null) => (notice ? 0.3 + 1.2 * linesOf(notice.text, given.columns) : 0)
  // The rows of what may stand between the tile's head and its list, and under it.
  const besides = (screen: VaultScreen) =>
    noticeRows(screen.notice) + (screen.notes.length + (screen.state !== 'open' ? 1 : 0) + (screen.soon ? 2 : 0)) * 1.5 +
    rowsOf(screen.blocks.flatMap(block => piecesOf(block, screen.isBusy))) +
    (screen.rights.isOpen && isNarrow ? RIGHTS_ROWS : 0) +
    (isNarrow ? 1.9 : 0)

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
            <Box height={(track * list.size) / total} width={1} flexShrink={0} backgroundColor={SEEN_THROUGH.frame} />
          </Box>
        )}
        {arrow('memory-list-down', '▼', view.list.after, list.after)}
      </Box>
    )
  }

  const tile = (screen: VaultScreen) => {
    const { page, pick, door } = screen
    const isBusy = isHeld(screen)
    const name = [
      dot(screen),
      <Text key="memory-name" weight="bold" size="heading" wrap="truncate-end">{screen.name}</Text>,
      pick && icon(page?.kind === 'primary' ? 'chevron-up' : 'chevron-down', isBusy || pick.isOff ? GREY : ACCENT),
    ]
    const named = slab('memory-pick-frame', { high: 34, fill: page?.kind === 'primary' ? SEEN_THROUGH.dull : null, pad: 0 }, ...name)

    return (
    <Box key="memory-main" flexDirection="column" gap={0.5} borderStyle="round" borderColor="promptBorder" paddingX={TILE_PAD - NAME_OUT} paddingTop={0.6} minHeight={page?.kind === 'primary' ? undefined : Math.max(0, given.rows - AROUND_TILE)}>
      {/* The name's ground goes past the words under it, as far as its blank: the name keeps in line with them. */}
      <Box key="memory-head" paddingRight={NAME_OUT} flexDirection={isNarrow ? 'column' : 'row'} justifyContent="space-between" gap={isNarrow ? 0.3 : 2} alignItems="flex-start">
        <Box flexDirection="column" flexShrink={1}>
          <Box flexDirection="row">{tipOn('state', pick && !pick.isOff && !isBusy ? bare('memory-pick', `${screen.name}. ${pick.label}`, named, () => given.onDo(pick.do)) : named, tip('state', screen.stateTip, { bottom: 1.8, left: 0 }))}</Box>
          <Box paddingLeft={2.9}><Text key="memory-role" size="caption" dimColor>{screen.role}</Text></Box>
        </Box>
        {/* Under the name in a narrow pane, in line with it too. */}
        {isNarrow ? <Box paddingLeft={NAME_OUT}>{rights(screen.rights, screen.isBusy)}</Box> : rights(screen.rights, screen.isBusy)}
        {tip(`rights${of(screen.rights.vault)}`, screen.rights.tip, { bottom: 1.5, right: 0 })}
      </Box>
      <Box key="memory-body" flexDirection="column" gap={0.5} flexGrow={1} paddingX={NAME_OUT}>
      <Box height={0.5} />
      {line('memory-head-line')}
      <Box height={0.3} />
      {screen.rights.isOpen && isNarrow && rightsChoice(screen.rights, screen.isBusy)}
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
      {!(screen.rights.isOpen && !isNarrow) && noticeText(screen.notice)}
      {screen.blocks.flatMap(block => piecesOf(block, isBusy)).map(piece => piece.draw(given.columns - IN_TILE))}
      {page ? pageOf(screen, page) : recent(screen)}
      <Box key="memory-rest" flexGrow={1} />
      <Box key="memory-foot" flexDirection="column" gap={0.7}>
        {page?.kind === 'conventions' ? barOfCards(page.cards, page.cards ? cardsInTile(screen, page, page.cards).bar : [], { key: 'memory-back', act: page.back }, isBusy)
          : page?.kind === 'primary' ? (
            <Box key="memory-pick-foot" flexDirection="column" gap={0.4}>
              {line('memory-pick-foot-line')}
              <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
                {returning('memory-back', page.back, isBusy)}
                {page.confirm && mainPress(page.confirm, 'swap', isBusy, () => given.onDo(page.confirm!.do))}
              </Box>
            </Box>
          ) : (
            <Box flexDirection="column" gap={0.7}>
              {screen.acts.length > 0 && <Box flexDirection="row" flexWrap="wrap" gap={1}>{screen.acts.map(act => actButton(act, isBusy))}</Box>}
              {door && doorOf(door, isBusy)}
              {tip('conventions', isBusy ? null : door?.tip, { bottom: 2.4, right: 0 })}
            </Box>
          )}
        {screen.soon && (
          <Text key="memory-soon" size="caption" dimColor>
            {screen.soon}
          </Text>
        )}
      </Box>
      </Box>
      {/* Over the description and the files, which do not move. Last: what is drawn after would hide it. */}
      {screen.rights.isOpen && !isNarrow && <Box key="memory-rights-over" position="absolute" top={RIGHTS_TOP} right={TILE_PAD}>{rightsChoice(screen.rights, screen.isBusy, true, screen.notice)}</Box>}
    </Box>
    )
  }

  // The way to the conventions, as wide as the tile: how many are on, and whether something waits to be saved.
  const doorOf = (door: NonNullable<VaultScreen['door']>, isBusy: boolean) => {
    const inside = (
      <Box key="memory-door" flexDirection="row" width={Math.max(20, given.columns - 1.5 - 2 * (TILE_PAD - 1))}>{slab('memory-door-frame', { high: 50, radius: 10, fill: SEEN_THROUGH.dull, stroke: SEEN_THROUGH.line, pad: 0.4, isWide: true },
        <Box key="words" flexDirection="row" gap={0.9} alignItems="center" flexShrink={1}>
          {icon('book', isBusy ? GREY : ACCENT, 18)}
          <Text weight="semibold" dimColor={isBusy}>{door.label}</Text>
          {door.state && slab('memory-door-state', { high: 22, radius: 7, pad: 0, ...(door.isDraft ? { fill: SEEN_THROUGH.amber, stroke: SEEN_THROUGH.amberFrame } : { stroke: SEEN_THROUGH.frame }) }, <Text key="words" size="caption" color={door.isDraft ? '#a3600f' : ACCENT}>{door.state}</Text>)}
        </Box>,
        <Box key="count" flexDirection="row" gap={0.9} alignItems="center" flexShrink={0}>
          {door.count && <Text size="caption" dimColor>{door.count}</Text>}
          {icon('chevron-right', GREY) ?? <Text>›</Text>}
        </Box>)}</Box>
    )

    return isBusy ? inside : tipOn('conventions', bare('memory-door-conventions', [door.label, door.count, door.state].filter(Boolean).join('. '), inside, () => given.onDo(door.do)))
  }

  const recent = (screen: VaultScreen) => {
    const { files } = screen.recent
    const list = listWindow({ total: files.length, rows: given.rows, taken: besides(screen), top: given.top })

    return (
      <Box key="memory-recent" flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" gap={0.8} alignItems="center">
          {tipOn('recent', <Text weight="semibold">{screen.recent.title}</Text>)}
          {screen.recent.count && (
            <Text key="memory-count" size="caption" dimColor>
              {screen.recent.count}
            </Text>
          )}
          {tip('recent', screen.recent.tip, { bottom: 1.4, left: 0 })}
        </Box>
        <Box flexDirection="row" gap={1}>
        <Box key="memory-files" flexDirection="column" flexGrow={1} flexShrink={1}>
        {files.slice(list.top, list.top + list.size).map((file, at) => (
          <Box key={`memory-file-${list.top + at}`} flexDirection="column">
            {at > 0 && line(`memory-file-line-${at}`)}
            <Box flexDirection="row" justifyContent="space-between" gap={2} paddingY={0.75}>
              <Box flexDirection="row" gap={0.6} alignItems="center" flexShrink={1}>
                {icon('file', GREY, 15)}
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
        {screen.recent.note && (
          <Text key="memory-recent-note" size="caption" dimColor>
            {screen.recent.note}
          </Text>
        )}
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
  const cardLines = (text: string) => linesOf(text, Math.max(12, (given.columns - IN_TILE) * 1.6))
  const rowsOf = (pieces: Piece[]) => pieces.reduce((sum, piece) => sum + piece.rows, 0)

  const actButton = (act: Act, isBusy: boolean) => {
    // Its sign alone would say nothing to a screen reader.
    const label = act.id === 'back' ? (act.tip ?? act.label) : act.label
    if (isBusy || act.isOff) return <Box key={`memory-${act.id}`} paddingX={0.9}><Text weight="medium" size="caption" dimColor>{act.label}</Text></Box>
    const drawn = act.look === 'main'
      ? mainPress({ id: act.id, label: act.label, isOff: false }, null, false, () => given.onDo(act.do))
      : bare(`memory-${act.id}`, label, slab(`memory-${act.id}-frame`, { high: 32, fill: SEEN_THROUGH.dull, stroke: SEEN_THROUGH.line, pad: 0 }, <Text key="words" weight="medium" size="caption">{act.label}</Text>), () => given.onDo(act.do))

    return act.tip ? (
      <Box key={`memory-act-${act.id}`} flexDirection="row">
        {tipOn(act.id, drawn)}
        {tip(act.id, act.tip, act.id === 'back' ? { bottom: 2, left: 0 } : { bottom: 2, right: 0 })}
      </Box>
    ) : drawn
  }
  const toned = (tone: string) => ({ color: tone === 'warning' ? 'warning' : tone === 'bad' ? 'error' : undefined, dimColor: tone === 'quiet' || tone === 'fine', weight: tone === 'strong' ? 'semibold' : undefined, size: ['quiet', 'fine', 'bad'].includes(tone) ? 'caption' : undefined })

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

  const selector = (block: Extract<Block, { type: 'select' }>, isBusy: boolean) => {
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
    // What was written for another vault, whose place this one took, is not this one's; nor is it put over a text saved since, unseen.
    const drawn = given.typed?.vault === block.of && given.typed.over === block.value ? given.typed.said : block.value
    const of = JSON.stringify([block.of, drawn, block.value])
    const isChanged = given.changed?.of === of ? given.changed.isChanged : describedAs(drawn) !== block.value
    const send = (said: string) => {
      const value = describedAs(said)
      // Nothing to save: it is left as it is.
      given.onDo(value === block.value ? block.cancel.do : { change: { action: 'describe', value, ...(block.vault ? { vault: block.vault } : {}) } })
    }

    return (
      <Box key={`memory-${block.id}`} flexDirection="column" gap={0.45} paddingTop={0.2} paddingBottom={0.9}>
        <Text weight="semibold">{block.label}</Text>
        {isBusy || !Input ? <Text>{drawn}</Text> : (
          <Box key={`memory-${block.id}-frame-${block.value}`} flexDirection="column" borderStyle="single" borderColor={SEEN_THROUGH.frame} paddingX={0.3} paddingY={0.4}>
            <Input key={`memory-${block.id}-field`} value={drawn} placeholder={block.hint} rows={3} onInput={(said: string) => given.onType(of, said, describedAs(said) !== block.value)} onSubmit={(said: string) => given.onTyped(block.of, block.value, null, said, send)} />
          </Box>
        )}
        {!isBusy && Input && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={1} rowGap={0.4} justifyContent="space-between" alignItems="center">
            {block.suggest
              ? tipOn('suggest', bare('memory-suggest', block.suggest.label, Svg ? <Svg source={pictureOf(framedDrawing('wand', ACCENT))} alt="" width={32} height={32} /> : <Text color={ACCENT}>{block.suggest.label}</Text>, () => given.onDo(block.suggest!.do)), tip('suggest', `${block.suggest.label}. ${block.suggest.tip}`, { top: 2, left: 0 }))
              // A wand alone: its bubble says what it does, what is sent, and what it costs.
              : <Box />}
            <Box flexDirection="row" gap={0.6} alignItems="center">
              {ghost(block.cancel, isBusy)}
              {mainPress({ id: `${block.id}-save`, label: block.send, isOff: !isChanged }, 'check', isBusy, () => given.onTyped(block.of, block.value, of, drawn, send), true)}
            </Box>
          </Box>
        )}
      </Box>
    )
  }

  // A field in the mockup's frame: the application's own has no edge.
  // Claude gives a field of one line a width of its own; one of two lines takes the whole width, and the frame shows its first.
  const typedIn = (id: string, { value, placeholder, isWrong = false, sign, width, onInput, onSubmit }: { value: string; placeholder?: string; isWrong?: boolean; sign?: string; width?: number; onInput: (said: string) => void; onSubmit?: () => void }, isBusy: boolean) => (
    <Box key={`memory-${id}-frame`} flexDirection="row" gap={0.6} alignItems={width ? 'center' : 'flex-start'} width={width} height={width ? undefined : FIELD_ROWS} flexShrink={0} overflow="hidden" borderStyle="single" borderColor={isWrong ? 'error' : SEEN_THROUGH.line} paddingX={0.6} paddingY={0.25}>
      {sign && <Box paddingTop={0.6} flexShrink={0}>{icon(sign as Parameters<typeof iconDrawing>[0], GREY)}</Box>}
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        {Input && !isBusy ? <Input key={`memory-${id}`} value={value} placeholder={placeholder} rows={width ? undefined : 2} submitLabel="↵" onInput={onInput} onSubmit={onSubmit ?? onInput} /> : <Text dimColor>{value || placeholder || ' '}</Text>}
      </Box>
    </Box>
  )
  // A plain button: an edge, and the ground of the tile.
  const plainPress = (id: string, label: string, sign: Parameters<typeof iconDrawing>[0] | null, onPress: (() => void) | null) => {
    const drawn = slab(`memory-${id}-frame`, { stroke: SEEN_THROUGH.line }, sign && icon(sign, GREY), <Text key="words" weight="medium" size="caption" dimColor={!onPress}>{label}</Text>)

    return onPress ? bare(`memory-${id}`, label, drawn, onPress) : <Box key={`memory-${id}`}>{drawn}</Box>
  }
  // What takes something away is red.
  const dangerPress = (act: { id: string; label: string; isOff: boolean }, onPress: () => void) => {
    const drawn = slab(`memory-danger-${act.id}`, { fill: act.isOff ? SEEN_THROUGH.dull : DANGER }, <Text key="words" weight="medium" size="caption" dimColor={act.isOff} color={act.isOff ? undefined : '#ffffff'}>{act.label}</Text>)

    return act.isOff ? <Box key={`memory-${act.id}`}>{drawn}</Box> : bare(`memory-${act.id}`, act.label, drawn, onPress)
  }
  const tickOf = (isOn: boolean) => (Svg ? <Svg source={pictureOf(checkDrawing(isOn, isOn ? ACCENT : GREY))} alt="" width={16} height={16} /> : <Text color={isOn ? ACCENT : undefined}>{isOn ? '☑' : '☐'}</Text>)
  const switchOf = (isOn: boolean, canTurn = true) => (Svg ? <Svg source={pictureOf(switchDrawing(isOn, canTurn))} alt="" width={37} height={22} /> : <Text>{isOn ? '☑' : '☐'}</Text>)
  const badge = (key: string, text: string, isSoon = false) => slab(key, { high: 27, radius: 7, fill: isSoon ? SEEN_THROUGH.dull : SEEN_THROUGH.wash, pad: 0 }, <Text key="words" size="caption" weight={isSoon ? 'medium' : 'semibold'} color={isSoon ? undefined : ACCENT} dimColor={isSoon}>{text}</Text>)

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
      {one.rights.isOpen && <Box flexDirection={isNarrow ? 'column' : 'row'} justifyContent="flex-end">{rightsChoice(one.rights, isBusy)}</Box>}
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
    const around = taken + (hint ? 0.9 * linesOf(hint) + BLOCK_GAP : 0)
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

  function piecesOf(block: Block, isBusy: boolean, box: Piece['box'] = null): Piece[] {
    const one = (key: string, rows: number, draw: (inner: number) => unknown, isTight = false): Piece[] => [{ key, rows: rows + (isTight ? 0 : BLOCK_GAP), box, draw, isTight }]
    switch (block.type) {
      case 'text':
        return one(`memory-text-${block.text.slice(0, 24)}`, textRows(block), () => (
          <Box key={`memory-text-${block.text.slice(0, 24)}`} flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
            <Box flexShrink={1}><Text {...toned(block.tone)}>{block.text}</Text></Box>
            {block.acts.map(act => actButton(act, isBusy))}
          </Box>
        ))
      case 'acts': {
        const back = block.acts.find(act => act.look === 'bare')
        if (back) {
          // The way back to the administration: words alone, under the line of what the page holds for.
          const words = slab('memory-admin-back-room', { high: 30 }, icon('arrow-left', ACCENT) ?? <Text color={ACCENT}>←</Text>, <Text key="words" size="caption" weight="medium" color={ACCENT}>{back.label}</Text>)

          return one(`memory-acts-${back.id}`, ACT_ROWS, () => <Box key={`memory-acts-${back.id}`} flexDirection="row" marginLeft={-0.9}>{isBusy ? words : bare(`memory-${back.id}`, back.label, words, () => given.onDo(back.do))}</Box>)
        }

        return one(`memory-acts-${block.acts[0]?.id}`, ACT_ROWS, () => (
          <Box key={`memory-acts-${block.acts[0]?.id}`} flexDirection="row" flexWrap="wrap" gap={1} justifyContent="flex-end">{block.acts.map(act => actButton(act, isBusy))}</Box>
        ))
      }
      case 'heading':
        return one(`memory-heading-${block.title}`, 1.3 + (block.text ? 0.75 + SMALL_ROWS * smallLines(block.text) : 0), () => (
          <Box key={`memory-heading-${block.title}`} flexDirection="column" gap={0.45} paddingBottom={block.text ? 0.8 : 0}>
            <Box flexDirection="row" flexWrap="wrap" columnGap={1} justifyContent="space-between" alignItems="center">
              <Text weight="semibold" size="heading">{block.title}</Text>
              {block.badge && badge(`memory-badge-${block.title}`, block.badge, block.isSoon)}
            </Box>
            {block.text && <Text size="caption" dimColor>{block.text}</Text>}
          </Box>
        ))
      case 'modes':
        return block.options.flatMap((o, at) => one(`memory-${block.id}-${o.id}`, (at < block.options.length - 1 ? 3 : 3.45) + SMALL_ROWS * smallLines(o.what, 8), inner => {
          const words = (
            <Box flexDirection="row" gap={0.9} alignItems="flex-start" width={inner} borderStyle="single" borderColor={o.isPicked ? SEEN_THROUGH.frame : SEEN_THROUGH.line} backgroundColor={o.isPicked ? SEEN_THROUGH.wash : undefined} paddingX={1.2} paddingY={1.3}>
              <Box paddingTop={0.1} flexShrink={0}>{dotOf(o.isPicked)}</Box>
              <Box flexDirection="column" gap={0.15} flexGrow={1} flexShrink={1}>
                <Box flexDirection="row" justifyContent="space-between" gap={1} alignItems="center">
                  <Text weight="semibold" color={o.isPicked ? ACCENT : undefined}>{o.label}</Text>
                  {o.now && <Box flexDirection="row" gap={0.4} alignItems="center" flexShrink={0}>{icon('check', ACCENT, 14)}<Text size="caption" weight="medium" color={ACCENT}>{o.now}</Text></Box>}
                </Box>
                <Text size="caption" dimColor>{o.what}</Text>
              </Box>
            </Box>
          )

          return <Box key={`memory-${block.id}-${o.id}-line`} flexDirection="column" paddingBottom={at < block.options.length - 1 ? 0.65 : 1.3}>{isBusy || o.isPicked || !o.do ? words : bare(`memory-${block.id}-${o.id}`, `${o.label}. ${o.what}`, words, () => given.onDo(o.do!))}</Box>
        }, true))
      case 'fact':
        return one('memory-fact', 1.45 + SMALL_ROWS * smallLines(block.text, 4), () => (
          <Box key="memory-fact" flexDirection="row" gap={0.8} alignItems="flex-start" paddingBottom={0.8}>
            <Box paddingTop={0.1} flexShrink={0}>{icon(block.icon as Parameters<typeof iconDrawing>[0], ACCENT, 17)}</Box>
            <Box flexDirection="column" gap={0.1} flexShrink={1}>
              <Text size="caption" weight="semibold">{block.title}</Text>
              <Text size="caption" dimColor>{block.text}</Text>
            </Box>
          </Box>
        ))
      case 'rule':
        return one('memory-rule', 1.5, () => <Box key="memory-rule" flexDirection="column" paddingY={1.2}>{line('memory-rule-line')}</Box>)
      case 'switch':
        return one(`memory-${block.id}-line`, 1.3 + SMALL_ROWS * smallLines(block.text, 16), () => (
          <Box key={`memory-${block.id}-line`} flexDirection="row" gap={1} justifyContent="space-between" alignItems="center">
            <Box flexDirection="column" gap={0.25} flexShrink={1}>
              <Text weight="semibold" size="heading">{block.title}</Text>
              <Text size="caption" dimColor>{block.text}</Text>
            </Box>
            <Box flexDirection="row" gap={0.9} alignItems="center" flexShrink={0}>
              <Text size="caption" color={block.isOn ? 'success' : undefined} dimColor={!block.isOn}>{block.state}</Text>
              {block.do && !isBusy ? bare(`memory-${block.id}`, `${block.label}. ${block.state}`, switchOf(block.isOn), () => given.onDo(block.do!)) : switchOf(block.isOn, false)}
            </Box>
          </Box>
        ))
      case 'numbers':
        return block.rows.flatMap(row => one(`memory-count-${row.place}-line`, 2.9, () => (
          <Box key={`memory-count-${row.place}-line`} flexDirection="column">
            <Box flexDirection="row" gap={1} justifyContent="space-between" alignItems="center" paddingY={0.45}>
              <Box flexDirection="row" gap={0.8} alignItems="center" flexShrink={1}>{icon(row.icon as Parameters<typeof iconDrawing>[0], ACCENT, 17)}<Text weight="medium">{row.label}</Text></Box>
              {typedIn(`count-${row.place}`, { value: row.value, isWrong: row.isWrong, width: COUNT_FIELD, onInput: said => given.onDo({ fill: row.place, said: said.trim(), saved: row.saved, of: 'counts' }) }, isBusy || block.isOff)}
            </Box>
            {line(`memory-count-${row.place}-rule`)}
          </Box>
        ), true))
      case 'routes':
        return block.rows.flatMap((row, at) => {
          const isLast = at === block.rows.length - 1
          const draw = (inner: number) => {
            const words = (
              <Box flexDirection="row" gap={1.1} alignItems="center" width={inner} paddingX={0.3} paddingY={0.6}>
                <Box flexShrink={0}>{icon(row.icon as Parameters<typeof iconDrawing>[0], ACCENT, 19)}</Box>
                <Box flexDirection="column" gap={0.1} flexGrow={1} flexShrink={1}>
                  <Text weight="semibold">{row.title}</Text>
                  <Text size="caption" dimColor>{row.what}</Text>
                </Box>
                {row.badge && <Box flexShrink={0}>{badge(`memory-route-${row.id}-badge`, row.badge, row.isSoon)}</Box>}
                {row.do && <Box flexShrink={0}>{icon('chevron-right', GREY, 17) ?? <Text dimColor>›</Text>}</Box>}
              </Box>
            )

            return (
              <Box key={`memory-route-${row.id}-line`} flexDirection="column" paddingBottom={isLast ? 0.5 : 0}>
                {row.do && !isBusy ? bare(`memory-route-${row.id}`, `${row.title}. ${row.what}`, words, () => given.onDo(row.do!)) : words}
                {!isLast && line(`memory-route-${row.id}-rule`)}
              </Box>
            )
          }

          return one(`memory-route-${row.id}-line`, 2.25 + SMALL_ROWS * smallLines(row.what, row.badge ? 24 : 8) + (isLast ? 0.5 : 0), draw, true)
        })
      case 'fold':
        return one(`memory-${block.id}-line`, 1.2 + (block.isOpen ? 0.3 + block.lines.reduce((sum, said) => sum + 0.2 + SMALL_ROWS * smallLines(said, 4), 0) : 0), () => (
          <Box key={`memory-${block.id}-line`} flexDirection="column" gap={0.2}>
            <Box flexDirection="row">{folding(block.id, block.label, block.label, block.isOpen, isBusy ? null : () => given.onDo(block.do))}</Box>
            {block.isOpen && block.lines.map((said, at) => <Box key={`memory-${block.id}-${at}`} paddingLeft={1.5}><Text size="caption" dimColor>{`•  ${said}`}</Text></Box>)}
          </Box>
        ))
      case 'ticks': {
        const across = isNarrow ? 1 : 2
        const lines = Array.from({ length: Math.ceil(block.rows.length / across) }, (_, at) => block.rows.slice(at * across, (at + 1) * across))

        return [
          ...one(`memory-${block.id}-find-line`, 2, () => {
            const only = <Box flexDirection="row" gap={0.6} alignItems="center" paddingY={0.3}>{tickOf(block.only.isOn)}<Text size="caption" dimColor>{block.only.label}</Text></Box>

            return (
              <Box key={`memory-${block.id}-find-line`} flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
                <Box flexGrow={1} flexShrink={1} minWidth={16} flexDirection="column">{typedIn(`${block.id}-find`, { value: block.find.value, placeholder: block.find.label, sign: 'search', onInput: given.onFind }, isBusy)}</Box>
                {isBusy ? only : bare(`memory-${block.id}-only`, block.only.label, only, () => given.onDo(block.only.do))}
              </Box>
            )
          }),
          ...lines.flatMap((some, at) => one(`memory-${block.id}-${at}`, some.some(row => row.what) ? 2.3 : 1.45, inner => (
            <Box key={`memory-${block.id}-${at}`} flexDirection="row" gap={1.6} paddingBottom={at === lines.length - 1 ? 0.6 : 0}>
              {some.map(row => {
                const width = across === 1 ? inner : (inner - 1.6) / 2
                const words = (
                  <Box flexDirection="row" gap={0.8} alignItems="center" width={width} paddingX={0.45} paddingY={0.45} backgroundColor={row.isOn ? SEEN_THROUGH.wash : undefined}>
                    <Box flexShrink={0}>{tickOf(row.isOn)}</Box>
                    <Box flexDirection="column" flexShrink={1}>
                      <Text size="caption" wrap="truncate-end" weight={row.isOn ? 'medium' : undefined} color={row.isOn ? ACCENT : undefined}>{row.label}</Text>
                      {row.what && <Text size="caption" dimColor>{row.what}</Text>}
                    </Box>
                  </Box>
                )

                return <Box key={`memory-${row.id}-line`} flexDirection="column" width={width}>{row.do && !isBusy ? bare(`memory-${row.id}`, row.said, words, () => given.onDo(row.do!)) : words}{line(`memory-${row.id}-rule`)}</Box>
              })}
            </Box>
          ), true)),
          ...(block.empty ? one(`memory-${block.id}-empty`, 1.2, () => <Text key={`memory-${block.id}-empty`} size="caption" dimColor>{block.empty}</Text>) : []),
        ]
      }
      case 'saving':
        return one('memory-saving', 2.6, () => (
          <Box key="memory-saving" flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center" paddingTop={0.6}>
            {block.reset ? (() => {
              const isOff = block.reset.isOff || isBusy
              const words = slab('memory-saving-reset-room', {}, icon('reset', isOff ? GREY : ACCENT), <Text key="words" size="caption" weight="medium" color={isOff ? undefined : ACCENT} dimColor={isOff}>{block.reset.label}</Text>)

              return <Box marginLeft={-0.9}>{isOff ? words : bare(`memory-${block.reset.id}`, block.reset.label, words, () => given.onDo(block.reset!.do))}</Box>
            })() : <Box />}
            <Box flexDirection="row" gap={0.55} alignItems="center">
              {block.cancel && ghost(block.cancel, isBusy)}
              {block.save && mainPress(block.save, null, isBusy, () => given.onDo(block.save!.do), true)}
            </Box>
          </Box>
        ))
      case 'form':
        return one(`memory-form-${block.id}`, formRows(block.id, given.forms), inner => drawForm(block.id, given.forms, {
          Box, Text, Input, inner, isBusy, icon, bare, flat, mainPress, dangerPress, plainPress, folding, dotOf, tickOf, switchOf, line, signIn,
          typed: (id, more) => typedIn(id, more, isBusy),
        }))
      case 'described': {
        const label = block.text === null ? <Text size="caption" color={ACCENT}>{block.act.label}</Text> : null
        const press = isBusy ? null : tipOn('described', bare(`memory-${block.act.id}`, block.act.label, (
          <Box flexDirection="row" gap={0.6} alignItems="center">
            {Svg ? <Svg source={pictureOf(framedDrawing('pencil', ACCENT))} alt="" width={32} height={32} /> : <Text color={ACCENT}>✎</Text>}
            {label}
          </Box>
        ), () => given.onDo(block.act.do)))

        return one(`memory-described-${block.act.id}`, Math.max(1.3, 1.05 * linesOf(block.text ?? '', wide - 6), PENCIL_ROWS) + 0.5, () => (
          <Box key={`memory-described-${block.act.id}`} flexDirection="row" gap={1} justifyContent="space-between" alignItems="flex-start" paddingY={0.6}>
            {block.text !== null && <Box flexShrink={1}><Text dimColor>{block.text}</Text></Box>}
            {press}
            {tip('described', isBusy ? null : block.act.tip, { bottom: 1.6, right: 0 })}
          </Box>
        ))
      }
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
      case 'entry':
        return one(`memory-${block.id}`, 9.2, () => entry(block, isBusy))
      case 'select':
        return one(`memory-${block.id}`, 2.8, () => selector(block, isBusy))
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
    const own = ['quiet', 'fine', 'bad'].includes(tone) ? smallLines(text) * SMALL_ROWS : linesOf(text) * 1.05
    if (acts.length === 0) return own
    const isBeside = cells(text) + acts.reduce((sum, act) => sum + (cells(act.label) + 5) * SMALL, 0) <= wide

    return isBeside ? Math.max(own, ACT_ROWS) : own + 1 + ACT_ROWS
  }
  const rowsOfLines = (lines: string[]) => lines.reduce((sum, said) => sum + 1.2 * linesOf(said), 0)

  // What fits of a long page, with the grey bar beside it; the lines of one frame stay in it.
  const sheet = (pieces: Piece[], taken: number, around: number, inner = given.columns - 1.5, isFree = false) => {
    const heights = pieces.map((piece, at) => piece.rows + (piece.box && piece.box.id !== pieces[at - 1]?.box?.id ? FRAME_ROWS : 0))
    const list = listWindow({ total: pieces.length, rows: given.rows, taken, top: given.top, heights, around, fewest: 1 })
    // The grey bar takes its place beside them.
    const across = Math.max(20, list.isWhole ? inner : inner - 3)
    const groups: { box: Piece['box']; pieces: Piece[] }[] = []
    for (const piece of pieces.slice(list.top, list.top + list.size)) {
      const last = groups.at(-1)
      if (last && piece.box && last.box?.id === piece.box.id) last.pieces.push(piece)
      else groups.push({ box: piece.box, pieces: [piece] })
    }

    return (
      <Box key="memory-sheet" flexDirection="row" gap={1}>
        <Box flexDirection="column" gap={0} flexGrow={1} flexShrink={1} minHeight={list.isWhole || isFree ? undefined : list.room}>
          {groups.map(({ box, pieces: some }) =>
            box ? (
              <Box key={`memory-box-${box.id}`} flexDirection="column" gap={BLOCK_GAP} marginBottom={BLOCK_GAP} borderStyle="round" borderColor="promptBorder" paddingX={1}>
                <Box flexDirection="row" gap={1} alignItems="center">
                  <Text weight="semibold">{box.title}</Text>
                  {box.count && <Text size="caption" dimColor>{box.count}</Text>}
                </Box>
                {some.map(piece => piece.draw(across))}
              </Box>
            ) : (
              some.map(piece => <Box key={`${piece.key}-room`} flexDirection="column" paddingBottom={piece.isTight ? 0 : BLOCK_GAP}>{piece.draw(across)}</Box>)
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
    const taken = noticeRows(screen.notice)

    return (
    <Box key={`memory-page-${screen.id}`} flexDirection="column" gap={0.5}>
      {/* A question is alone on screen: what stood above it is of no use to answer it. */}
      {!screen.question && (
        <Box key="memory-blocks-head" flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
          <Box flexDirection="row" gap={1} alignItems="center">
            {screen.back && actButton(screen.back, screen.isBusy)}
            {/* Its pages say where one is: the heading would say it twice. */}
            {screen.parts.length > 0 ? segments('memory-part', screen.parts, screen.isBusy) : screen.isNamed ? null : <Text key="memory-heading" weight="semibold">{screen.heading}</Text>}
          </Box>
          <Box flexDirection="row" flexWrap="wrap" gap={1}>{screen.acts.map(act => actButton(act, screen.isBusy))}</Box>
        </Box>
      )}
      {noticeOf(screen.notice)}
      {screen.question ? acting(screen.isBusy).ask(screen.question) : linking ? [...pieces.map(piece => piece.draw(given.columns - 1.5)), transfer(linking, taken + rowsOf(pieces), screen.isBusy)] : sheet(pieces, taken, screen.isNamed ? AROUND_NAMED : AROUND_BLOCKS)}
    </Box>
    )
  }

  // What holds beyond the vaults, in one frame: where one is, whom it holds for, and the page. How the last change ended is said under it.
  const settingsPage = ({ title, icon: sign, back, parts, context }: NonNullable<MemoryView['settings']>) => {
    const { screen } = view
    const inner = Math.max(20, given.columns - 3.3)
    const isBusy = screen.kind === 'blocks' && screen.isBusy
    const across = inner < TABS_FROM ? 2 : 4
    const tabWidth = (inner - 1.8 - 0.35 * (across - 1)) / across
    const around = AROUND_SETTINGS + (across === 2 ? TABS_ROWS.two : TABS_ROWS.one)
    const tab = (part: (typeof parts)[number]) => {
      const inside = <Box flexDirection="row" gap={0.6} alignItems="center" justifyContent="center" flexGrow={1}>{!isNarrow && icon(part.icon as Parameters<typeof iconDrawing>[0], part.isChosen ? ACCENT : GREY, 17)}<Text size="caption" weight={part.isChosen ? 'semibold' : 'medium'} color={part.isChosen ? ACCENT : undefined} dimColor={!part.isChosen}>{part.label}</Text></Box>
      if (part.isChosen && !part.do) return <Box key={`memory-part-${part.id}`} flexDirection="row" width={tabWidth} borderStyle="single" borderColor={SEEN_THROUGH.line} backgroundColor="inverseText" paddingX={0} paddingY={0.88}>{inside}</Box>
      const drawn = part.isChosen
        ? <Box flexDirection="row" width={tabWidth} borderStyle="single" borderColor={SEEN_THROUGH.line} backgroundColor="inverseText" paddingX={0} paddingY={0.88}>{inside}</Box>
        : <Box flexDirection="row" width={tabWidth} paddingY={0.96}>{inside}</Box>

      return isBusy ? <Box key={`memory-part-${part.id}`}>{drawn}</Box> : bare(`memory-part-${part.id}`, part.label, drawn, () => given.onDo(part.do!))
    }
    const head = [
      <Box key="memory-settings-head" flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
        <Box flexDirection="row" gap={0.9} alignItems="center">{icon(sign as Parameters<typeof iconDrawing>[0], ACCENT, 23)}<Text key="memory-heading" weight="semibold" size="title">{title}</Text></Box>
        {plainPress(back.id, back.label, 'arrow-left', () => given.onDo(back.do))}
      </Box>,
      <Box key="memory-settings-tabs" flexDirection="row" flexWrap="wrap" marginTop={0.8} columnGap={0.35} rowGap={0.35} width={inner} borderStyle="single" borderColor={SEEN_THROUGH.line} backgroundColor={SEEN_THROUGH.dull} paddingX={0.35} paddingY={0.35}>{parts.map(tab)}</Box>,
      <Box key="memory-settings-context" flexDirection="row" gap={0.7} alignItems="center" paddingTop={0.7} paddingBottom={0.6}>
        {icon(context.icon as Parameters<typeof iconDrawing>[0], GREY, 17)}
        <Box flexShrink={1}><Text size="caption" dimColor>{`${context.before} `}<Text weight="semibold">{context.strong}</Text>{context.after === '' || context.after.startsWith(',') ? context.after : ` ${context.after}`}</Text></Box>
      </Box>,
      line('memory-settings-line'),
      <Box key="memory-settings-air" height={0.35} />,
    ]
    const frame = (isFull: boolean, ...inside: unknown[]) => (
      <Box key={`memory-settings-${screen.kind === 'blocks' ? screen.id : 'message'}`} flexDirection="column" gap={0.65} borderStyle="round" borderColor="promptBorder" paddingX={TILE_PAD} paddingTop={1.8} paddingBottom={1.6} minHeight={isFull ? Math.max(0, given.rows - AROUND_SHEET + 2) : undefined}>
        {[...head, ...inside] as never}
      </Box>
    )
    if (screen.kind !== 'blocks') return frame(false, screen.kind === 'message' && words(screen))
    const said = screen.notice && <Text key="memory-notice" size="caption" color={screen.notice.tone === 'warning' ? 'warning' : 'success'}>{screen.notice.text}</Text>
    if (screen.question) return frame(false, acting(screen.isBusy).ask(screen.question))
    const pieces = [...screen.blocks, ...screen.items].flatMap(block => piecesOf(block, screen.isBusy))
    // A form is filled as a whole: too tall for the pane, the pane itself moves.
    if (screen.blocks.some(block => block.type === 'form')) return frame(false, ...pieces.map(piece => piece.draw(inner)), said)
    if (screen.cards) {
      const { cards } = screen
      const about = rowsOf(pieces) + noticeRows(screen.notice)
      const { bar, draw } = seenOf(cards, null, AROUND_CARDS.page + (across === 2 ? TABS_ROWS.two : TABS_ROWS.one) + about, null, 0)

      return frame(true,
        <Box key="memory-page-head" flexDirection="row" flexWrap="wrap" columnGap={1} justifyContent="space-between" alignItems="center">
          <Text weight="semibold" size="heading">{screen.heading}</Text>
          {screen.count && badge('memory-cards-total', screen.count)}
        </Box>,
        ...pieces.map(piece => piece.draw(inner)),
        said,
        draw(screen.isBusy),
        <Box key="memory-rest" flexGrow={1} />,
        savingBar(cards, screen.isBusy),
        line('memory-cards-bar-line'),
        <Box key="memory-cards-bar" flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
          <Box flexShrink={1}><Text key="memory-cards-status" size="caption" dimColor>{cards.status ?? ''}</Text></Box>
          <Box key="memory-cards-steps" flexDirection="row" gap={0.35} alignItems="center">{bar.map(step => stepOf(step, screen.isBusy))}</Box>
        </Box>)
    }

    return frame(false, sheet(pieces, noticeRows(screen.notice), around, inner, true), said)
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

  const tabs = tabRow('memory-tab', view.tabs, given.columns, given.onTab)

  const { brain } = view
  const isBrainAlone = Boolean(brain.drawing) && brain.isOpen
  // A gear in its square, as the pencil beside a description.
  const gearPicture = () => (Svg ? <Svg source={pictureOf(view.gear.isOn ? framedDrawing('settings', ACCENT, PRESS_HIGH, { fill: SEEN_THROUGH.wash, stroke: SEEN_THROUGH.frame }) : framedDrawing('settings', GREY, PRESS_HIGH))} alt="" width={PRESS_HIGH} height={PRESS_HIGH} /> : <Text>⚙</Text>)
  // The brain in the gear's frame, with its arrow: violet while the library is unfolded.
  const brainPress = () => slab('memory-brain-press', brain.isOpen ? { fill: SEEN_THROUGH.wash, stroke: SEEN_THROUGH.frame } : { stroke: SEEN_THROUGH.line },
    <Text key="sign" size="title">🧠</Text>,
    icon(brain.isOpen ? 'chevron-up' : 'chevron-down', ACCENT, 18) ?? <Text key="arrow" color={ACCENT}>{brain.isOpen ? '▴' : '▾'}</Text>)
  const brainPicture = () => {
    const isWide = given.columns >= SHELVES_FROM
    const size = brain.drawing && libraryPicture(brain.drawing, isWide)

    return (
      <Box key="memory-brain" flexDirection="column" gap={0.5} borderStyle="round" borderColor="promptBorder" paddingX={1} alignItems="center">
        <Box key="memory-brain-head" flexDirection="row" flexWrap="wrap" columnGap={1.5} rowGap={0.3} alignItems="center" justifyContent="center">
          <Text key="memory-brain-caption" weight="semibold">{brain.caption}</Text>
          {/* Without its shelves, the drawing has nothing to sort out. */}
          {isWide && brain.star && bare('memory-brain-star', `${brain.star.label}. ${brain.star.tip}`,
            slab('memory-brain-star-frame', { high: 32, ...(brain.star.isOn ? { fill: SEEN_THROUGH.wash, stroke: SEEN_THROUGH.frame } : { stroke: SEEN_THROUGH.line }) },
              icon('star', brain.star.isOn ? ACCENT : GREY, 16, { isFull: brain.star.isOn }) ?? <Text>{brain.star.isOn ? '★' : '☆'}</Text>,
              <Text key="words" size="caption" weight="medium" color={brain.star.isOn ? ACCENT : undefined}>{brain.star.label}</Text>), () => given.onStars(!brain.star!.isOn))}
        </Box>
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
      <Box key="memory-title" flexDirection="row" flexWrap="wrap" gap={1} justifyContent="space-between" alignItems="center">
        <Text weight="semibold">{view.title}</Text>
        {/* Both stay where they are on every page: a button that moves is pressed by mistake. */}
        <Box key="memory-presses" flexDirection="row" gap={0.8} alignItems="center">
          {brain.drawing && tipOn('brain', bare('memory-brain-toggle', brain.label, brainPress(), given.onBrain))}
          {tipOn('workspace', bare('memory-workspace-open', view.gear.label, gearPicture(), () => (view.gear.go ? given.onTab(view.gear.go) : given.onBrain())))}
        </Box>
      </Box>
      {/* Unfolded, the brain has the pane to itself; folded again, the page that was there is back. */}
      {isBrainAlone ? brainPicture() : !view.settings && tabs}
      <Box key="memory-air" height={0.3} />
      {isBrainAlone ? null : view.settings ? settingsPage(view.settings) : view.screen.kind === 'vault' ? tile(view.screen) : view.screen.kind === 'blocks' ? blocksPage(view.screen) : words(view.screen)}
      {brain.drawing && tip('brain', brain.label, { top: UNDER_TITLE - 1, right: 0 })}
      {tip('workspace', view.gear.tip, { top: UNDER_TITLE - 1, right: 0 })}
    </Box>
  )
}

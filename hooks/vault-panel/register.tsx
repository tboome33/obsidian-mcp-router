import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { AdminForm, CreatedVault, CreateForm, FamilyAccess, MemoryDoing, MemoryRecent, Opening, PanelSettings, SearchScope, Secondary, SecondaryMode, Snapshot, VaultActivity, VaultConventions, VaultRow, WireguardState, WorkspaceHooks } from '../../types'
import { FR } from './locale-fr'
import { localPreferenceHost, readLocalOpenStatus } from './local-open-status'
import type { MemoryForms } from './memory-forms'
import { drawMemory, isLimitedNow, memoryFacts, picksFor, tierInForce } from './memory-pane'
import { HOME_PAGES, NOTES_LOOKED_AT, describeRequest, isTelling } from '../../src/helpers/describe-request.mjs'
import { FIRST_CONVENTIONS, after, agreedTo, figuresOf, isAskedApart, isLinkPast, isOffered, leftTicked, madeIn, memoryView, movedBy, namesIn, proposedIn, questionOf, replacedIn, savedFrom, shownAfter, tierAsPrimary, ticked, turnedBy, unmoved, unsettled, vaultsIn, withoutVaults } from '../../src/helpers/memory-view.mjs'
import type { Do, PanelChange } from '../../src/helpers/memory-view.mjs'

const PANE = 'vault-panel'
const REFRESH_MS = 120_000
// The startup read: tried every 3 s for 30 s while the router comes up.
const STARTUP_TRIES = 10
const STARTUP_RETRY_MS = 3_000
// list_vaults pings every vault (2 s budget for the view agent): 15 s is
// several times what a healthy read takes.
const READ_TIMEOUT_MS = 15_000
// The same opt-out values as the plugin's other hooks.
const TRUTHY = new Set(['true', '1', 'yes', 'on'])

// The router as /mcp lists it: shipped as a plugin, or declared by hand.
const SERVERS = ['plugin:obsidian-router:router', 'obsidian-router']
const ROUTER_TOOL =
  /^mcp__(plugin_obsidian-router_router|obsidian-router)__(confirm_workspace_binding|set_secondary_vault_mode|set_primary_vault_mode|set_search_scope_mode|lock_vault|unlock_vaults|set_auto_enrich_mode)$/

// The two router tools that take the pane's mark, under ANY server name — the
// plugin's, or one declared by hand (a trailing `_` in its name included) —
// as whatever follows the LAST `__` of the tool name. A GUARD ERRS TOWARDS
// REFUSING: another server's tool literally named `…__set_search_scope_mode`
// that carried a `fromVaultPanel` argument would be refused too, and that is
// accepted; `reset_search_scope_mode` or `audit-set_search_scope_mode` is not
// one (Codex, rounds 10 to 14). A hub that renames the router's tools
// (`<prefix>-<tool>`) cannot be told by its name, and is a documented limit.
// The router asks the mark of a looser search scope (set_search_scope_mode)
// and, under "never", of a binding that gains a vault
// (confirm_workspace_binding); the pane sets it on its own clicks and refuses
// it to the model (the `tool.call` guard).
const MARKED_TOOL = /(?:^|__)(?:set_search_scope_mode|confirm_workspace_binding)$/
const FROM_VAULT_PANEL = 'fromVaultPanel'

const snapshot = atom({ plugin: 'obsidian-router', key: 'snapshot' } as const, null)
const busy = atom({ plugin: 'obsidian-router', key: 'busy' } as const, null)
const error = atom({ plugin: 'obsidian-router', key: 'error' } as const, null)
const failure = atom({ plugin: 'obsidian-router', key: 'failure' } as const, null)
// The closed local vaults Obsidian was asked to open: those not answering yet
// (`waiting`), and those that did not open, with why. A name leaves both as
// soon as a read finds its vault up, or no longer bound.
const NOTHING_OPENING: Opening = { waiting: [], failed: [] }
const opening = atom({ plugin: 'obsidian-router', key: 'opening' } as const, NOTHING_OPENING)
const filter = atom({ plugin: 'obsidian-router', key: 'filter' } as const, '')
// The two folded parts of the pane: the closed secondaries, and adding one.
const showClosed = atom({ plugin: 'obsidian-router', key: 'showClosed' } as const, false)
const showAdd = atom({ plugin: 'obsidian-router', key: 'showAdd' } as const, false)
// The search of the left column, in "Ajouter un vault" and in the setup form.
const addQuery = atom({ plugin: 'obsidian-router', key: 'addQuery' } as const, '')
// The names picked in each column of "Ajouter un vault": the vaults to add at
// the left, the secondaries to take out at the right.
const addPick = atom({ plugin: 'obsidian-router', key: 'addPick' } as const, { left: [] as string[], right: [] as string[] })
// A workspace with no primary yet: the binding being composed on screen — the
// primary picked in the menu, the secondaries moved to the right column
// (`also`), the names ticked in each column (`left`, `right`: the form's own,
// never those of "Ajouter un vault", whose arrows write), the offered list
// unfolded past its first rows (`all`; `allRadios` for the primary's radios,
// where there is no menu), and, where the secondaries are folded (the phone),
// their part opened (`more`). Sent in one write by "Lier ce workspace";
// nothing here is bound until then. Emptied at every session start and once
// the workspace has a primary, and pruned of the names the router no longer
// lists, at every read (`pruneDraft`): a draft never comes back by itself.
type SetupDraft = {
  primary: string | null
  also: string[]
  left: string[]
  right: string[]
  all: boolean
  allRadios: boolean
  more: boolean
}
const EMPTY_DRAFT: SetupDraft = { primary: null, also: [], left: [], right: [], all: false, allRadios: false, more: false }
const setupDraft = atom({ plugin: 'obsidian-router', key: 'setupDraft' } as const, EMPTY_DRAFT)
// The offered rows the setup form draws before "Afficher les N autres": with
// some forty vaults the arrows and "Lier ce workspace" stay in sight.
const SETUP_ROWS = 8
// The menu's values: "no vault chosen", and a vault's name after a prefix —
// two namespaces, so that no vault's name is the first line's value.
const NO_VAULT = '-'
const menuValue = (name: string) => `v:${name}`
const menuName = (value: string) => (value.startsWith('v:') ? value.slice(2) : '')
// "Lier ce workspace" is under way: a second press sends nothing (act() reads
// `busy` after an await, so two presses could both find the pane idle).
let isBindingSetup = false

// The draft as this module shapes it: one an older module left in the atom
// (fewer fields) is completed before anything reads its lists.
function wholeDraft(now: SetupDraft): SetupDraft {
  const raw = now as Partial<SetupDraft> | null | undefined

  return raw && Array.isArray(raw.also) && Array.isArray(raw.left) && Array.isArray(raw.right) ? now : { ...EMPTY_DRAFT, ...(raw ?? {}) }
}

function editDraft($: EngineInterface, edit: (now: SetupDraft) => SetupDraft) {
  return update($, setupDraft, now => edit(wholeDraft(now)))
}

function pruneDraft(now: SetupDraft, next: Snapshot): SetupDraft {
  const isEmpty =
    !now.primary && now.also.length + now.left.length + now.right.length === 0 && !now.all && !now.allRadios && !now.more
  if (next.primary) {
    return isEmpty ? now : EMPTY_DRAFT
  }
  const listed = new Set(next.available.map(v => v.name))
  const kept: SetupDraft = {
    ...now,
    primary: now.primary && listed.has(now.primary) ? now.primary : null,
    also: now.also.filter(n => listed.has(n)),
    left: now.left.filter(n => listed.has(n)),
    right: now.right.filter(n => listed.has(n)),
  }
  const isSame =
    kept.primary === now.primary && kept.also.length === now.also.length && kept.left.length === now.left.length && kept.right.length === now.right.length

  return isSame ? now : kept
}
// Bumped at every open and close of the pane: the band reads it so that it is
// drawn again; what the toggle says comes from isPanePlaced.
const paneVersion = atom({ plugin: 'obsidian-router', key: 'paneVersion' } as const, 0)
// The language the texts are drawn in: written on a change, so every drawing
// that reads it is drawn again in the new language.
const language = atom({ plugin: 'obsidian-router', key: 'language' } as const, 'fr')
// The administration console: folded by default; its form; the vault whose
// removal waits for a second press; WireGuard as last detected.
const showAdmin = atom({ plugin: 'obsidian-router', key: 'showAdmin' } as const, false)
// The administration's accordion: the one section unfolded (its name, as in
// `admin-sec-<name>`), or none. "Général" at first.
const adminSection = atom({ plugin: 'obsidian-router', key: 'adminSection' } as const, 'general' as string | null)
// The pane's menu folded into "☰" on a narrow pane: whether its list is open.
const navOpen = atom({ plugin: 'obsidian-router', key: 'navOpen' } as const, false)
// Which ways of opening a vault the console allows, kept in the plugin's
// store: a local vault in Obsidian, a remote one in the default browser, a
// remote one in Claude's own browser. A way turned off draws no mark.
const openers = atom({ plugin: 'obsidian-router', key: 'openers' } as const, { obsidian: true, browser: true, claude: true })
const localAutoOpen = atom({ plugin: 'obsidian-router', key: 'localAutoOpen' } as const, null)
const EMPTY_FORM: AdminForm = { kind: 'local', name: '', host: '127.0.0.1', port: '', uiPort: '', apiKey: '', scheme: 'https' }
const adminForm = atom({ plugin: 'obsidian-router', key: 'adminForm' } as const, EMPTY_FORM)
// Not `confirmRemove`: a session updated while it asked still holds there the bare name the former version kept.
const confirmRemove = atom({ plugin: 'obsidian-router', key: 'confirmRemoval' } as const, null)
const removePick = atom({ plugin: 'obsidian-router', key: 'removePick' } as const, null)
const updateState = atom({ plugin: 'obsidian-router', key: 'update' } as const, null)
// Whether the pane applies a newer version on its own when a session starts:
// the footer's switch, kept in the plugin's store. Off until switched on.
const autoUpdate = atom({ plugin: 'obsidian-router', key: 'autoUpdate' } as const, false)
const EMPTY_CREATE: CreateForm = { name: '', path: '', mode: 'personal', conventions: [], languages: '', bind: true }
const createForm = atom({ plugin: 'obsidian-router', key: 'createForm' } as const, EMPTY_CREATE)
// The band's pick: the secondary whose controls stand on the line while the
// line is too short for every secondary's slot (the menu then lists them
// all, and a pick names one here); null, or a name no longer bound, is the
// first in the binding's order.
const bandPick = atom({ plugin: 'obsidian-router', key: 'bandPick' } as const, null)
// The vault just created, until the person moves on: while it is set the
// console shows what is left to do in Obsidian, not the form.
const createdVault = atom({ plugin: 'obsidian-router', key: 'createdVault' } as const, null)
// The form's field that stops the creation: said beside it, not at the pane's top.
const createProblem = atom({ plugin: 'obsidian-router', key: 'createProblem' } as const, null)
const wireguard = atom({ plugin: 'obsidian-router', key: 'wireguard' } as const, null)
// This workspace's hooks, read when the console is opened.
const workspaceHooks = atom({ plugin: 'obsidian-router', key: 'workspaceHooks' } as const, null)
// The Configuration tab is in sight: this workspace's hooks and settings.
const showConfig = atom({ plugin: 'obsidian-router', key: 'showConfig' } as const, false)
// The primary vault's conventions, as audit_vault_conventions reports them.
const primaryConventions = atom({ plugin: 'obsidian-router', key: 'primaryConventions' } as const, null)
// What the person ticked or unticked among them and has not saved: a draft,
// sent to the router by "Enregistrer" only.
const conventionsDraft = atom({ plugin: 'obsidian-router', key: 'conventionsDraft' } as const, null)
// Why the Configuration tab's last read of the hooks, or of the conventions,
// failed: said in that section, and cleared by the next read that succeeds.
// Not `failure`, which only the next action clears and every tab shows: a
// read that failed once stayed in red on every tab after the next one worked
// (maintainer, on a remote VM, v0.119.1).
const readFailures = atom({ plugin: 'obsidian-router', key: 'readFailures' } as const, { hooks: null, conventions: null, family: null })
// The family vault's own route and the open vaults, as scripts/family-access.mjs
// last read them from the router config (Administration → Vault access, and
// the Configuration tab's switch for this workspace).
const familyAccess = atom({ plugin: 'obsidian-router', key: 'familyAccess' } as const, null)

// ---- Texts ----------------------------------------------------------------
// Every text the pane and the band show comes from locales/<code>.json in the
// plugin's folder (one file per language: copy fr.json, translate the values,
// keep the keys and the {variables}). French is also compiled in (FR): what is
// drawn before the files are read, and where a key a file lacks falls back.
let strings: Record<string, string> = FR

function t(key: string, vars: Record<string, string | number> = {}) {
  const text = strings[key] ?? FR[key] ?? key

  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole))
}
// The one/other forms of a counted text (`<key>.one`, `<key>.other`).
const tn = (key: string, count: number, vars: Record<string, string | number> = {}) =>
  t(`${key}.${count > 1 ? 'other' : 'one'}`, { count, ...vars })

// The plugin's folder; null where the engine gives none (the test kit).
function pluginRoot($: EngineInterface): string | null {
  try {
    return $.plugin.root || null
  } catch {
    return null
  }
}

// One language file, or null where it cannot be read or is not an object of
// strings (a hand-edited file with a typo falls back to French, key by key).
async function readLocale($: EngineInterface, code: string): Promise<Record<string, string> | null> {
  const root = pluginRoot($)
  if (!root || !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(code)) {
    return null
  }
  try {
    const parsed = JSON.parse(await $.fs.read(`${root}/locales/${code}.json`)) as unknown
    if (!parsed || typeof parsed !== 'object') {
      return null
    }

    return Object.fromEntries(Object.entries(parsed).filter((pair): pair is [string, string] => typeof pair[1] === 'string'))
  } catch {
    return null
  }
}

async function loadLanguage($: EngineInterface, code: string) {
  const fr = (await readLocale($, 'fr')) ?? {}
  const chosen = code === 'fr' ? {} : ((await readLocale($, code)) ?? {})
  strings = { ...FR, ...fr, ...chosen }
}

// The languages the plugin ships or the person added: every locales/*.json,
// named by its own `_meta.name`.
async function availableLanguages($: EngineInterface) {
  const root = pluginRoot($)
  const found: { code: string; name: string }[] = []
  try {
    const entries = root ? await $.fs.list(`${root}/locales`) : []
    for (const entry of entries) {
      const code = entry.kind === 'file' && entry.name.endsWith('.json') ? entry.name.slice(0, -5) : null
      const file = code ? await readLocale($, code) : null
      if (code && file) {
        found.push({ code, name: file['_meta.name'] ?? code })
      }
    }
  } catch {
    // The two shipped ones below.
  }

  // French is compiled in: always offered, even with its file unread.
  if (!found.some(l => l.code === 'fr')) {
    found.push({ code: 'fr', name: FR['_meta.name'] ?? 'Français' })
  }
  if (found.length === 1) {
    found.push({ code: 'en', name: 'English' })
  }

  return found.sort((a, b) => a.name.localeCompare(b.name))
}

// The language a session starts in: the one chosen in the console (kept in
// the plugin's store), else OBSIDIAN_ROUTER_LANG, else French.
async function startLanguage($: EngineInterface) {
  const stored = await $.store.get('language').catch(() => undefined)
  const fromEnv = await $.env.get('OBSIDIAN_ROUTER_LANG')
  const code = typeof stored === 'string' && stored ? stored : (fromEnv ?? '').trim().toLowerCase() || 'fr'
  await loadLanguage($, code)
  await update($, language, () => code)
}

async function setLanguage($: EngineInterface, code: string) {
  await $.store.set('language', code).catch(() => undefined)
  await loadLanguage($, code)
  await update($, language, () => code)
  $.ui.toast(t('admin.languageSaved', { language: strings['_meta.name'] ?? code }))
}

// The status marks, all on one 12×12 box.
const MARK = {
  open: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#2da44e"/></svg>',
  closed:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.5" fill="none" stroke="#8c8c8c" stroke-width="1.5"/></svg>',
  unreachable:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M2 2L10 10M10 2L2 10" stroke="#d1242f" stroke-width="1.8" stroke-linecap="round"/></svg>',
}

// Each tier's badge: the pane's menu and the band above the prompt show the
// same one, so the band reads without a legend of its own.
const MODES: { mode: SecondaryMode; icon: string }[] = [
  { mode: 'locked', icon: '🔒' },
  { mode: 'soft', icon: '✋' },
  { mode: 'writable', icon: '✏️' },
]
const iconOf = (mode: SecondaryMode) => MODES.find(m => m.mode === mode)?.icon ?? '🔒'

// The workspace's search scope (router v0.124.0+, set_search_scope_mode): may
// an agent search every reachable vault, unbound ones included? One choice,
// in this order — the most open first, as the maintainer listed them.
const SEARCH_SCOPES: SearchScope[] = ['auto', 'ask', 'never']
// The ground a legend item takes under the pointer, and the tiles' marks or
// radios of its kind with it (the desktop's hover groups, lit from the
// legend alone).
const HOVER_GROUND = 'inactive'
// The same tiers as marks, in the grey of the band's other marks: a graphical
// surface draws them in place of the badges, so the band's line has one style.
const LOCK_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5" rx="1.2" fill="none" stroke="#6e7781" stroke-width="1.4"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2" fill="none" stroke="#6e7781" stroke-width="1.4"/></svg>'
const HAND_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M5 8.5V3.5a1 1 0 012 0V7m0-4.5v-1a1 1 0 012 0V7m0-4a1 1 0 012 0v5m0-3a1 1 0 012 0v4.5c0 2.5-2 4.5-4.5 4.5H8c-1.3 0-2.4-.6-3.1-1.6L3 9.6a1 1 0 011.6-1.2L5 9.5" fill="none" stroke="#6e7781" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const PEN_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M11.3 2.2l2.5 2.5-7.6 7.6-3.3.8.8-3.3z" fill="none" stroke="#6e7781" stroke-width="1.4" stroke-linejoin="round"/></svg>'
const markOf = (mode: SecondaryMode) => (mode === 'writable' ? PEN_MARK : mode === 'soft' ? HAND_MARK : LOCK_MARK)
const modeLabel = (mode: SecondaryMode) => t(`mode.${mode}`)

// What the band's line holds in `columns` cells. Its first form, when every
// secondary's slot fits: "Principal :", a gap, "●", a gap, the primary, a gap,
// a one-cell spacer, a gap, "Secondaires :", then per secondary a gap, its
// frame (a cell each side, on the desktop; on the terminal "│" and a gap
// after the first instead), its ▶ and a gap, its name, a gap and its badge
// (two cells), a gap, "│" and its marks when it has any; the toggle after a
// gap of two, with room for its chrome. Its second form, when they do not
// all fit (asked from a small screen, v0.116.13: the line showed none and
// an inert count): a menu of every secondary where the slots were, then the
// slot of the one picked without its name; and, when even that runs over,
// no headings and the toggle as its glyph. In the current language's words.
// Measured in cells: the band also cuts any text that still runs over, so a
// misjudged width costs a cut, never a second line.
// A character's cells on a terminal line: two for the East Asian wide ranges
// (CJK, Hangul, full-width forms) and the emoji planes, none for a joiner, a
// variation selector or a combining mark, one otherwise.
const charCells = (code: number) =>
  code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0x0300 && code <= 0x036f)
    ? 0
    : (code >= 0x1100 && code <= 0x115f) ||
        (code >= 0x2e80 && code <= 0xa4cf) ||
        (code >= 0xac00 && code <= 0xd7a3) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xfe30 && code <= 0xfe4f) ||
        (code >= 0xff00 && code <= 0xff60) ||
        (code >= 0xffe0 && code <= 0xffe6) ||
        (code >= 0x23e9 && code <= 0x23fa) ||
        (code >= 0x1f300 && code <= 0x1faff) ||
        (code >= 0x20000 && code <= 0x3fffd)
      ? 2
      : 1
const cells = (text: string) => [...text].reduce((sum, char) => sum + charCells(char.codePointAt(0) ?? 0), 0)
// The glyph the pane's toggle keeps when the line is compact: the one its
// labels start with ("◧ Masquer le panneau").
const PANE_GLYPH = '◧'
// The cells the pane's toggle takes at the right: the gap of two before it,
// its longer label and its chrome. (Compact, it is the glyph alone; nothing
// is measured past that form, the last one.)
function toggleCells() {
  return 2 + Math.max(cells(t('band.show')), cells(t('band.hide'))) + 4
}
// The cells a secondary's slot takes, with the gap before it: its frame (a
// cell each side, on a graphical surface) or, on the terminal, "│ " after
// the first; its control (▶, dimmed while paused); a gap and its name when
// it is named (the picked one is not: the menu names it); a gap and its badge
// (two cells); then, when it has marks, a gap and the "│" before them (each
// mark counted with its gap, in `mark`).
function slotCells(name: string | null, mark: number, isFramed: boolean, isFirst: boolean) {
  return 1 + (isFramed ? 2 : isFirst ? 0 : 2) + 1 + (name === null ? 0 : 1 + cells(name)) + 1 + 2 + (mark > 0 ? 2 + mark : 0)
}
// The line's fixed part with its words: "Principal :" and a gap, "● " and
// the primary with its marks (`primaryMark`, their cells with their gaps) in
// its frame when `isFramed` (the first form on a graphical surface; the
// second form frames nothing), a gap, the spacer and a gap, "Secondaires :",
// the toggle. (Compact, the headings are left out and the toggle is its
// glyph: the last form, measured against nothing.)
function baseCells(primary: string | null, primaryMark: number, isFramed: boolean) {
  const frame = isFramed ? 2 : 0

  return cells(t('band.primary')) + 1 + frame + 2 + primaryMark + cells(primary ?? t('band.none')) + 1 + 1 + 1 + cells(t('band.secondaries')) + toggleCells()
}
// How many secondaries, in the binding's order, the line holds as full slots
// after its fixed part — every one of them, or the line takes its second
// form. `marks[i]` (and `primaryMark`): the cells that name's marks take
// beside it. `isFramed`: a graphical surface, which frames each slot.
function bandFit(primary: string | null, secondaries: string[], columns: number, marks: number[] = [], primaryMark = 0, isFramed = false) {
  let used = baseCells(primary, primaryMark, isFramed)
  let shown = 0
  for (const [i, name] of secondaries.entries()) {
    used += slotCells(name, marks[i] ?? 0, isFramed, i === 0)
    if (used > columns) {
      break
    }
    shown += 1
  }

  return { shown, hidden: secondaries.length - shown }
}
// The cells the menu takes in the line's second form: its longest row, the
// chevron and its chrome.
function menuCells(labels: string[]) {
  return Math.max(0, ...labels.map(cells)) + 4
}
// Whether the line's second form runs over `columns` with its full labels:
// the fixed part, a gap, then the menu (`menu`: its rows) and the picked slot
// without its name — or, on a surface without the menu (`menu` null), the
// dim count of the others ("+N") and the picked slot with its name. Nothing
// is framed in that form, on any surface. The line is then compact (no
// headings, the toggle as its glyph).
function bandPickIsCompact(primary: string | null, primaryMark: number, menu: string[] | null, picked: { name: string; mark: number; others: number }, columns: number) {
  const second = menu ? menuCells(menu) + slotCells(null, picked.mark, false, true) : cells(`+${picked.others}`) + slotCells(picked.name, picked.mark, false, true)

  return baseCells(primary, primaryMark, false) + 1 + second > columns
}

type Binding = {
  vault: string
  also: string[]
  locked: boolean
  confirmedVia?: string
  alsoLocked?: string[]
  alsoWritable?: string[]
  /** The secondaries this project paused (router v0.107.0+): bound, unreachable. */
  alsoPaused?: string[]
  /** The primary's own write tier (router v0.117.0+): absent from an older router. */
  primaryMode?: SecondaryMode
  /** May an agent search vaults outside the binding? (router v0.124.0+): absent from an older router. */
  searchScope?: SearchScope
  /** A git worktree with no binding of its own reads its main checkout's (router v0.123.0+). */
  inheritedFrom?: string | null
}

// A `remoteVaults` entry on the loopback is a vault of this machine's own
// Obsidian, registered by its REST address: shown as local.
function isLoopbackUrl(url: string | undefined) {
  try {
    const host = new URL(url ?? '').hostname

    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1'
  } catch {
    return false
  }
}

// `hidden`: the entry holds a link to the family vault, not activated here. The
// router then gives neither its content nor a digest: a click names the ONE
// change it makes (`change`), and the router keeps that link as it is.
type OnFile = { digest: string | null; vault: string | null; also: string[]; aliases?: number; hidden?: boolean; isInForce?: boolean }

type ListVaults = {
  workspaceBinding: Binding | null
  vaults: { name: string; type?: string; online?: boolean; description?: string; baseUrl?: string; path?: string | null }[]
  disabled: { name: string; type?: string; reason?: string; awaitingDeclaration?: boolean }[]
  configPath?: string
  /** A session lock set by lock_vault: runtime only, not in the binding. */
  lockedTo?: string | null
  /** It is locked to a vault this workspace may not be told the name of. */
  lockedHidden?: boolean
  /** The wiki's auto-enrichment mode in force for this session. */
  autoEnrichMode?: string
  /** The router's own version, as it reports it. */
  routerBuild?: { version?: string; knows?: unknown; marks?: unknown } | null
  /** The binding entry as the config file holds it, read once (router v0.101.0+). */
  workspaceBindingOnFile?: OnFile | null
  /** When each vault was last written through the router, and its last files (router v0.115.0+). */
  vaultActivity?: Record<string, VaultActivity>
  /** The vaults reachable without a binding, by name only (router v0.126.0+). */
  openVaults?: string[]
  /** The session's default vault: null when nothing chose one (router v0.126.0+). */
  defaultVault?: string | null
}

let server: string | null = null
// How many times this session asked the engine to connect the router.
let connectTries = 0
let ticker: Timer | null = null
let isPaneOpen = false
// The pane is on screen, not only asked for: a pane opened unasked in a narrow
// terminal waits undrawn (`isPlaced: false`). What the band's toggle says.
let isPanePlaced = false
// This session turned the band above the prompt off (OBSIDIAN_ROUTER_NO_VAULT_BAND).
let isBandOptedOut = false
// The pane was closed (by the person or an unload) since this
// session started: the startup read must not open it any more.
let isStartupCancelled = false
// This session opted out: a pane an earlier start was opening is closed.
let isOptedOut = false
// This session's opt-out has been read: until then a drawn pane reads nothing.
let isEnvKnown = false
// Where this session draws, as known before anything is drawn (see detectHost):
// 'terminal', the CLI in a console — no pane, no band, no /vaults; 'app',
// Claude Desktop or another graphical surface; 'unknown', nothing said yet —
// nothing opens on its own until a graphical surface attaches.
type Host = 'terminal' | 'app' | 'unknown'
let host: Host = 'unknown'
// This session showed the panel: the person asked for it (/vaults,
// /vault-setup, the band's toggle), or the workspace was bound when the start
// read it. The pane and the band then stay through a binding cleared in the
// session; until then an unbound workspace shows neither.
let hasShown = false
// /vaults and /vault-setup are registered (once per session, terminal never).
let areCommandsRegistered = false
// detectHost has answered for this start. Until then a session.attach is
// only recorded (earlyAttach): the roster detectHost reads may have been
// taken before it, and the start folds those surfaces in once it answers.
let isHostDetected = false
const earlyAttach = new Set<string>()
// The start whose app startup ran: it runs once per start, whichever of
// session.start and session.attach gets there first.
let appStartedFor = 0
// The start whose update check ran: once per start, and only where the panel
// may show — Claude Desktop's start, or a /vaults on a host not yet known.
let updateCheckedFor = 0
// Bumped by every open and close of the pane (see openPane).
let paneEpoch = 0
// Bumped by every session.start: work a previous start left running reads a
// stale number and drops its result.
let generation = 0
// Bumped by every refresh: a slower, older answer never overwrites a newer one.
let lastRefresh = 0
// Who holds the pane (`busy`). The mark lives in the session's state, which
// outlives the code that set it: the plugin's own update reloads this module
// while its update is still awaited, and the line that cleared the mark never
// ran — the pane then refused every click for the rest of the session
// (maintainer, v0.124.0). So a start clears the mark, and work an earlier start
// left running finds the number moved and leaves the mark alone.
let busyHold = 0

async function holdPane($: EngineInterface, doing: string) {
  busyHold += 1
  const mine = busyHold
  await update($, busy, () => doing)

  return mine
}

async function releasePane($: EngineInterface, mine: number) {
  if (mine === busyHold) {
    await update($, busy, () => null)
  }
}
// The binding entry the router last reported, by a read or a write, with its
// digest: what the next click is computed from. null: read it afresh.
let lastOnFile: OnFile | null = null
// The router refuses a write that would collapse another spelling of this
// workspace (ifNoOtherSpellings, v0.102.2+): only then may a click start from
// an entry kept from an earlier read. An older router ignores the ask, so
// each click reads the entry afresh, right before its write.
let canKeepEntry = false

// `version` at least `[major, minor, patch]`; false when it cannot be read.
function atLeast(version: string | undefined, min: [number, number, number]) {
  const parts = (version ?? '').split('.').map(Number)
  if (parts.length < 3 || parts.some(n => !Number.isInteger(n))) {
    return false
  }
  for (let i = 0; i < 3; i += 1) {
    if (parts[i]! !== min[i]!) {
      return parts[i]! > min[i]!
    }
  }

  return true
}
// Reads of the router in flight, whoever started them.
let reading = 0

// The engine's words when Claude Code's permissions refuse a call the panel
// makes on its own: `$.mcp.call(<server>, <tool>) refused: <reason>` (in auto
// mode the classifier has no request of the model's to judge the call against,
// so it gives no verdict). The router was never reached, and asking again in
// 3 s gets the same answer. Only this form: the engine's other error,
// `$.mcp.call: no connected MCP tool …`, is a server not (yet) connected, which
// the next server name or the next startup try may well reach.
const REFUSED = /\$\.mcp\.call\([^()]*\) refused: (.*)$/s
// The engine's words for a server the session does not run. At a session's
// start this is a router still starting; later, one whose start failed: the
// engine then leaves it alone for 15 minutes, and no read of the panel's can
// bring it back.
const NOT_CONNECTED = /no connected MCP tool/
const WRITE_TOOLS = [
  'confirm_workspace_binding',
  'set_secondary_vault_mode',
  'set_primary_vault_mode',
  'set_search_scope_mode',
  'set_auto_enrich_mode',
  'lock_vault',
  'unlock_vaults',
  'install_conventions',
  'register_remote_vault',
  'unregister_vault',
]

class Refused extends Error {
  /** The permission rule that would let this call through. */
  readonly rule: string

  constructor(server: string, tool: string, reason: string) {
    const rule = (t: string) => `mcp__${server.replace(/:/g, '_')}__${t}`
    const by = /auto mode/i.test(reason) ? t('refused.byAuto') : t('refused.byPermissions')
    const writes = t('refused.writesWarning', { rules: WRITE_TOOLS.map(rule).join(', ') })
    super(
      WRITE_TOOLS.includes(tool)
        ? t('refused.write', { by, tool, writes })
        : t('refused.read', {
            by,
            tool,
            writes,
            list: rule('list_vaults'),
            links: `${rule('list_files')}, ${rule('get_view_link')}`,
          }),
    )
    this.rule = rule(tool)
  }
}

// Every refusal's text starts with the lead: how the pane tells it from a
// router that does not answer.
const isRefusal = (text: string | null) => !!text && text.startsWith(t('refused.lead'))

// Calls a router tool, finding which name the router is connected under.
async function call($: EngineInterface, tool: string, args: Record<string, unknown> = {}) {
  // The plugin's own router (`router` in its .mcp.json) is asked to connect
  // first: at session start it is often still connecting, and a call made
  // then fails. Connecting answers with the exact name to call it by.
  // Bounded per session: a refusal (a router declared by hand, no plugin
  // server) is not asked again at every call. A connect a previous session
  // left pending never names this one's server.
  const asked = generation
  function connected(name: string) {
    if (asked !== generation) return
    const first = server !== SERVERS[0] && name === SERVERS[0]
    server = name
    if (first && !isOptedOut) void localSetting($, 'status', asked)
  }
  if (!server && connectTries < STARTUP_TRIES) {
    connectTries += 1
    const linked = await $.mcp.connect('router').catch(() => null)
    if (linked?.isConnected && asked === generation) {
      connected(linked.server)
    }
  }
  const names = server ? [server] : SERVERS
  let lastError = t('error.routerMissing')
  // A name that failed otherwise than "not connected" keeps its error: the
  // next name, declared nowhere, would only say it is not connected.
  let isKept = false
  for (const name of names) {
    try {
      const result = await $.mcp.call(name, tool, args)
      connected(name)
      const text = result.content.map(block => block.text ?? '').join('\n')
      if (result.isError) {
        throw new Error(text || t('error.toolFailed', { tool }))
      }

      return text
    } catch (err) {
      const said = err instanceof Error ? err.message : String(err)
      if (!isKept) {
        lastError = said
        isKept = !NOT_CONNECTED.test(said)
      }
      const refused = REFUSED.exec(said)
      if (refused) {
        throw new Refused(name, tool, refused[1]!)
      }
      if (server) {
        break
      }
    }
  }
  throw new Error(lastError)
}

// A remote vault's Obsidian runs in a container with a web UI; the router's
// description names it, as a full URL or as a port on the vault's own host.
function uiUrlOf(baseUrl: string | undefined, description: string | undefined) {
  const full = description?.match(/UI\s+(https?:\/\/[^\s,)]+)/)
  if (full?.[1]) {
    // Parsed, not taken as written: only an http(s) address goes on. A range
    // of ports (`https://10.8.0.1:3001-3007`, one per streamed desktop) names
    // its first: `new URL` refuses the range whole, and the icon went missing.
    try {
      const url = new URL(full[1].replace(/^(https?:\/\/[^/:]+:\d{1,5})-\d{1,5}(?=\/|$)/i, '$1'))

      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
    } catch {
      return null
    }
  }
  const port = description?.match(/UI\s*:(\d{2,5})/)?.[1]
  if (!port || !baseUrl) {
    return null
  }
  try {
    return `https://${new URL(baseUrl).hostname}:${port}/`
  } catch {
    return null
  }
}

// The app's own browser pane, as the session names it: the tool-name spelling
// first, then the /mcp one.
const BROWSERS = ['Claude_Browser', 'Claude Browser']
// The app's own panes beside the conversation, the browser's among them.
const VIEW = 'ccd_view'

// A note the vault holds: the first one at its root, else in wiki/. The view
// agent only brings a vault's window to the front on its way to a note.
async function someNote($: EngineInterface, vault: string) {
  for (const directory of ['', 'wiki']) {
    const listed = JSON.parse(await call($, 'list_files', { vault, directory })) as { files?: string[] }
    const note = listed.files?.find(f => f.toLowerCase().endsWith('.md'))
    if (note) {
      return directory ? `${directory}/${note}` : note
    }
  }

  return null
}

// Several remote vaults can share one streamed desktop: the address of their
// UI then shows whichever window is in front. The router's view agent, run
// beside them, brings this vault's window to the front first, through a link
// of its own. Where it cannot (no agent on this router, a vault it does not
// serve, no note), the UI's own address, as before.
async function uiTarget($: EngineInterface, row: VaultRow & { uiUrl: string }) {
  try {
    const note = await someNote($, row.name)
    if (note) {
      const link = JSON.parse(await call($, 'get_view_link', { vault: row.name, note })) as { url?: string }
      if (link.url && /^https?:\/\//.test(link.url)) {
        return link.url
      }
    }
  } catch {
    // The UI's own address below.
  }

  return row.uiUrl
}

// The person's screen is not this machine's: the app reaches the session over
// SSH (Claude Desktop on a remote host), the session is hosted, or it runs on
// a Linux with no display. `open`/`xdg-open` would then look for a browser
// (or Obsidian) where nobody sees it — on a headless server, none at all.
// Read at each use: a terminal can attach or leave.
async function isFarFromScreen($: EngineInterface): Promise<boolean> {
  // $.env.get takes its name spelled out, so the variables are listed.
  const set = (value: string | undefined) => !!(value ?? '').trim()
  const ssh = [
    await $.env.get('SSH_CONNECTION').catch(() => undefined),
    await $.env.get('SSH_CLIENT').catch(() => undefined),
    await $.env.get('SSH_TTY').catch(() => undefined),
  ]
  if (ssh.some(set)) {
    return true
  }
  const info = await $.session.info().catch(() => undefined)
  if (info?.isHosted) {
    return true
  }
  if (set(await $.env.get('APPDATA').catch(() => undefined)) || info?.platform !== 'linux') {
    return false
  }

  return (
    !set(await $.env.get('DISPLAY').catch(() => undefined)) && !set(await $.env.get('WAYLAND_DISPLAY').catch(() => undefined))
  )
}

// browse (OpenCode Browser): an extension that drives the person's own Chrome
// for an agent, through a relay this session reaches. Over SSH its relay runs
// here and the browser on their machine: the one way this panel has to open a
// page on their screen.
const BROWSE = 'browse'
// browse waits for the page to load: past this, the address is copied instead.
const BROWSE_TIMEOUT_MS = 10_000

// Opens an address in a new tab of the person's Chrome through browse; true
// when browse says it did. A server the session has not started yet (one
// added after it began, or held) is connected first, under the name /mcp
// gives it. The tab opens in the background: browse 0.1.5 never gives its
// tabs the focus (its `page.bringToFront()` is a no-op, OPENCODE_BROWSER_
// ALLOW_FOREGROUND on the relay included; tried 2026-12-03). It stays until
// closed (`keepOpen`), rather than going as an idle tab.
async function openInBrowse($: EngineInterface, url: string): Promise<boolean> {
  const open = async (server: string) => {
    const result = await $.mcp.call(server, 'tabs', { action: 'new', url, keepOpen: true })

    return !result.isError
  }
  const attempt = async () => {
    try {
      return await open(BROWSE)
    } catch {
      const joined = await $.mcp.connect(BROWSE).catch(() => null)

      return joined?.isConnected ? await open(joined.server).catch(() => false) : false
    }
  }

  return await Promise.race([attempt(), $.clock.sleep(BROWSE_TIMEOUT_MS).then(() => false)])
}

// An address handed to the person where this machine cannot show it: opened
// in their Chrome through browse when it answers, else put on the clipboard
// of the app they look at, and said; written out whole when the app took
// nothing, so they can copy it. A desktop Link would not do: on a remote
// surface it opens https only, and the view agent's links are http.
async function handOver($: EngineInterface, url: string) {
  const isHanded = await handedOver($, url)
  await update($, failure, () => (isHanded ? null : t('error.farLink', { url })))
}

// Did one of the two take it? Said in a toast when so; else the pane that asked says it.
async function handedOver($: EngineInterface, url: string): Promise<boolean> {
  if (/^https?:\/\//i.test(url) && (await openInBrowse($, url))) {
    $.ui.toast(t('toast.openedInBrowse'))

    return true
  }
  const copied = await $.ui.copy({ text: url }).catch(() => ({ isCopied: false as const }))
  if (copied.isCopied) {
    $.ui.toast(t('toast.linkCopied'))
  }

  return copied.isCopied
}

// Hands an address to the default browser (Chrome): no shell parses it, so
// the `&` of its query is only text. A desktop Link would do it alone, but
// opens https addresses only, and the view agent's links are http. Far from
// the person's screen, the address is handed over instead (handOver).
async function openInBrowser($: EngineInterface, row: VaultRow) {
  if (!row.uiUrl) {
    return
  }
  const url = await uiTarget($, { ...row, uiUrl: row.uiUrl })
  if (await isFarFromScreen($)) {
    await handOver($, url)

    return
  }
  const launchers = (await $.env.get('APPDATA'))
    ? [['rundll32', 'url.dll,FileProtocolHandler', url]]
    : [['open', url], ['xdg-open', url]]
  let lastError = t('error.noLauncher')
  for (const argv of launchers) {
    try {
      const ran = await $.process.run(argv, { timeoutMs: 10_000 })
      if (ran.exitCode !== 0) {
        throw new Error(ran.stderr.trim() || t('error.launcherExit', { program: argv[0] ?? '', code: ran.exitCode }))
      }
      await update($, failure, () => null)

      return
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  await update($, failure, () => t('error.browser', { error: lastError }))
}

// The ways of opening a vault this session allows, from the plugin's store:
// each on unless the console turned it off.
type Openers = { obsidian: boolean; browser: boolean; claude: boolean }
async function startOpeners($: EngineInterface) {
  const stored = (await $.store.get('openers').catch(() => undefined)) as Partial<Openers> | undefined
  if (stored && typeof stored === 'object') {
    await update($, openers, () => ({
      obsidian: stored.obsidian !== false,
      browser: stored.browser !== false,
      claude: stored.claude !== false,
    }))
  }
}

// The fourth row belongs to the local router user, not to the mod store.
let localSettingQueue: Promise<void> = Promise.resolve()
function localSetting($: EngineInterface, choice: 'status' | 'on' | 'off', session = generation) {
  const current = () => generation === session
  const bundled = () => current() && server === SERVERS[0]
  const publish = (value: boolean | null) => update($, localAutoOpen, old => !current() ? old : bundled() ? value : null)
  localSettingQueue = localSettingQueue.then(async () => {
    if (!current()) return
    if (choice === 'status') {
      // Read only: opening the panel (or a new session) must not spawn a program.
      await publish(null)
      // A manual/remote router need not share the panel's account. An
      // unavailable platform or OS-derived home is unknown, never a guess.
      if (!bundled()) return
      const family = localPreferenceHost(await $.session.info())
      if (!family || !bundled()) return
      // Node uses exactly one environment variable. Its fallback is an OS
      // account lookup on BOTH platforms, not HOMEDRIVE + HOMEPATH.
      const home = family === 'windows' ? await $.env.get('USERPROFILE') : await $.env.get('HOME')
      if (!bundled()) return
      const status = await readLocalOpenStatus(family, home, path => $.fs.read(path))
      await publish(status)
      return
    }
    const root = pluginRoot($)
    if (!root) throw new Error(t('admin.openRouterError'))
    const ran = await $.process.run(['node', `${root}/scripts/local-open-setting.mjs`, choice], { timeoutMs: 5000 })
    const actual = ran.stdout.trim()
    if (ran.exitCode !== 0 || actual !== choice) {
      throw new Error(t('admin.openRouterError'))
    }
    const family = localPreferenceHost(await $.session.info())
    await publish(family ? actual === 'on' : null)
  }).catch(async () => {
    await publish(null)
    if (choice !== 'status') await update($, failure, old => current() ? t('admin.openRouterError') : old)
  })
  return localSettingQueue
}

// One way turned on or off from the console, kept for the next sessions.
async function setOpener($: EngineInterface, way: keyof Openers, isOn: boolean) {
  const next = { ...(await read($, openers)), [way]: isOn }
  await update($, openers, () => next)
  await $.store.set('openers', next).catch(() => undefined)
}

// Shows a remote vault's web UI in the app's own browser pane.
async function openUi($: EngineInterface, row: VaultRow) {
  if (!row.uiUrl) {
    return
  }
  await openInClaude($, await uiTarget($, { ...row, uiUrl: row.uiUrl }))
}

// Shows an address in the app's own browser pane, brought into view.
async function openInClaude($: EngineInterface, url: string) {
  let lastError = t('error.innerBrowserMissing')
  for (const name of BROWSERS) {
    try {
      const result = await $.mcp.call(name, 'preview_start', { url })
      if (result.isError) {
        throw new Error(result.content.map(block => block.text ?? '').join(' '))
      }
      // The tab opens in the pane as it stands, often hidden: a click would
      // seem to do nothing. Brought into view after it; where the app cannot,
      // the tab is open all the same.
      await $.mcp.call(VIEW, 'show_pane', { pane: 'preview' }).catch(() => undefined)

      return
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  // Over SSH the app's browser pane is not the session's (no Claude_Browser
  // server there): the address is handed over as 🌐 does, not refused.
  if (await isFarFromScreen($)) {
    await handOver($, url)

    return
  }
  await update(
    $,
    failure,
    () => t('error.innerBrowser', { error: lastError }),
  )
}

// A local vault opens alone through Obsidian's own protocol, by the name
// Obsidian registered: its folder's name, casing kept.
// Obsidian's own id for the folder when its list gave one (`vault` takes a
// name or an id), the folder's name otherwise.
const obsidianUri = (row: VaultRow & { path: string }) => {
  const folder = row.path.split(/[\\/]/).filter(Boolean).pop() ?? row.path

  return `obsidian://open?vault=${encodeURIComponent(row.obsidianId ?? folder)}`
}

// Opens one note of a vault: a local one in Obsidian, at that file; a remote
// one through the view agent's link to it, in Claude's browser or the default
// one, as `inClaude` says. No link to that note, no page: the UI's own address
// shows whatever note (or shared desktop's vault) is in front, so a failure is
// said rather than covered.
async function openNote($: EngineInterface, row: VaultRow, note: string, inClaude: boolean) {
  if (row.type !== 'remote' && row.path) {
    // No shell parses it (`openUrl`): the `&` before `file` stays text.
    await openUrl($, `${obsidianUri({ ...row, path: row.path })}&file=${encodeURIComponent(note)}`)

    return
  }
  let url: string | null = null
  let why = ''
  try {
    const link = JSON.parse(await call($, 'get_view_link', { vault: row.name, note })) as { url?: string }
    url = link.url && /^https?:\/\//.test(link.url) ? link.url : null
  } catch (err) {
    why = message(err)
  }
  if (!url) {
    await update($, failure, () => t('error.noteLink', { note, error: why || t('error.noteLinkNone') }))

    return
  }
  await (inClaude ? openInClaude($, url) : openUrl($, url))
}

// Hands the obsidian:// address to the system, the way a click in a browser
// would: cmd's `start` on Windows (the address is percent-encoded, so cmd
// finds none of its own characters in it), `open` on a Mac, `xdg-open`
// elsewhere.
async function openInObsidian($: EngineInterface, row: VaultRow) {
  if (!row.path) {
    return
  }
  const session = generation
  // Obsidian would start where nobody sees it, if at all: said, not tried.
  if (await isFarFromScreen($)) {
    await update($, failure, () => t('error.farObsidian', { name: row.name }))

    return
  }
  const uri = obsidianUri({ ...row, path: row.path })
  // `start` with its empty title argument, as the router launches a vault:
  // explorer.exe was handed the same address and opened nothing.
  const launchers = (await $.env.get('APPDATA')) ? [['cmd', '/c', 'start', '', uri]] : [['open', uri], ['xdg-open', uri]]
  let lastError = t('error.noLauncher')
  for (const argv of launchers) {
    try {
      const ran = await $.process.run(argv, { timeoutMs: 10_000 })
      // A non-zero exit is a failure, and the next launcher is tried.
      if (ran.exitCode !== 0) {
        throw new Error(ran.stderr.trim() || t('error.launcherExit', { program: argv[0] ?? '', code: ran.exitCode }))
      }
      $.ui.toast(t('toast.openingObsidian', { name: row.name }))
      await update($, failure, () => null)
      // Closed when pressed: its dot turns green when it answers, not at the
      // next periodic read.
      if (row.online === false) {
        void watchOpening($, session, [row.name]).catch(() => undefined)
      }

      return
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  await update($, failure, () => t('error.obsidian', { name: row.name, error: lastError }))
}

// A backup file, as a hand or a tool leaves one beside a note before editing
// it: `CLAUDE.md.bak`, `CLAUDE.md.bak-2026-12-02-before`, `note.bak.md`. Read
// on the file's own name, never on a folder's.
const isBackup = (path: string) => /\.bak(?:$|[-.~_])/i.test(path.split(/[\\/]/).pop() ?? path)

// The last files of each vault without its backups: a write the router did,
// but no note anyone opens from the panel. The date of the last write stays.
function withoutBackups(activity: Record<string, VaultActivity>): Record<string, VaultActivity> {
  return Object.fromEntries(
    Object.entries(activity).map(([name, a]) => [
      name,
      Array.isArray(a?.recent) ? { ...a, recent: a.recent.filter(entry => !isBackup(entry.path)) } : a,
    ]),
  )
}

// The machine an address names, without the rest of it.
const serverOf = (address: string | null | undefined): string | null => {
  try {
    return new URL(address ?? '').hostname || null
  } catch {
    return null
  }
}

// The mark of a name: its own, whatever it is called (« constructor » is one).
const markFor = (marks: Record<string, string> | undefined, name: string) => (marks && Object.hasOwn(marks, name) ? marks[name] : undefined)

const marksOf = (marks: unknown): Record<string, string> =>
  marks && typeof marks === 'object' ? Object.fromEntries(Object.entries(marks).filter((one): one is [string, string] => typeof one[1] === 'string')) : {}

function toSnapshot(data: ListVaults, fetchedAt: number): Snapshot {
  // Two of one name: the router answers by the first, and its mark is that one's.
  const byName = new Map([...data.vaults].reverse().map(v => [v.name, v]))
  const row = (name: string): VaultRow => {
    const v = byName.get(name)
    const isLoopback = v?.type === 'remote' && isLoopbackUrl(v.baseUrl)
    return {
      name,
      online: v?.online ?? null,
      type: isLoopback ? 'local' : (v?.type ?? null),
      description: v?.description ?? null,
      uiUrl: v?.type === 'remote' && !isLoopback ? uiUrlOf(v.baseUrl, v.description) : null,
      server: v?.type === 'remote' && !isLoopback ? serverOf(v.baseUrl) : null,
      path: v?.type === 'remote' ? null : (v?.path ?? null),
    }
  }
  const b = data.workspaceBinding
  const bound = new Set(b ? [b.vault, ...(b.also ?? [])] : [])
  // A paused secondary stays in the binding; the router keeps it out of reach.
  const pausedNames = new Set((b?.alsoPaused ?? []).filter(n => n !== b?.vault && (b?.also ?? []).includes(n)))
  const modeOf = (name: string): SecondaryMode =>
    b?.alsoLocked?.includes(name) ? 'locked' : b?.alsoWritable?.includes(name) ? 'writable' : 'soft'
  const disabledRow = (name: string) => {
    const d = data.disabled.find(x => x.name === name)

    return d ? { name, online: null, type: d.type ?? null, description: null, uiUrl: null } : null
  }
  const available = [
    ...[...new Set(data.vaults.map(v => v.name))].filter(name => !bound.has(name)).map(row),
    ...data.disabled
      // One row for a name: the vault the router answers by, as its mark.
      .filter((d, i, all) => d.awaitingDeclaration && !bound.has(d.name) && !data.vaults.some(v => v.name === d.name) && all.findIndex(one => one.awaitingDeclaration && one.name === d.name) === i)
      .map(d => ({ name: d.name, online: null, type: d.type ?? null, description: null, uiUrl: null })),
  ].sort((x, y) => x.name.localeCompare(y.name, 'fr', { sensitivity: 'base' }))

  return {
    primary: b ? row(b.vault) : null,
    // Only a router that knows the primary's tier reports one: an older one
    // leaves it out, and the panel then tells the rights without offering to set them.
    ...(b?.primaryMode ? { primaryMode: b.primaryMode } : {}),
    // Same rule for the search scope: an older router leaves it out, and the
    // panel then does not offer to set it.
    ...(b && SEARCH_SCOPES.includes(b.searchScope as SearchScope) ? { searchScope: b.searchScope as SearchScope } : {}),
    isLocked: b?.locked ?? false,
    lockedTo: data.lockedTo ?? null,
    isLockSaid: data.lockedTo !== undefined,
    isLockedHidden: data.lockedHidden === true,
    // The router shows no primary when it is the hidden one.
    hiddenLink: data.workspaceBindingOnFile?.hidden === true ? (b ? 'secondary' : 'primary') : null,
    isBindingUnread: data.workspaceBindingOnFile === null,
    autoEnrichMode: data.autoEnrichMode ?? null,
    entryDigest: data.workspaceBindingOnFile?.digest ?? null,
    ...(data.workspaceBindingOnFile?.isInForce === false ? { isBindingBehind: true } : {}),
    // An inherited binding was imported in the main checkout: the Confirm key here would only copy it.
    isImported: b?.confirmedVia === 'migration' && !b?.inheritedFrom,
    // One line on screen whatever the folder is called: control and line-separator characters become spaces.
    inheritedFrom: typeof b?.inheritedFrom === 'string' && b.inheritedFrom
      ? b.inheritedFrom.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
      : null,
    secondaries: (b?.also ?? []).filter(name => !pausedNames.has(name)).map(name => ({ ...row(name), mode: modeOf(name) })),
    available,
    // In service from here: one that waits to be declared, or activated, is not yet.
    listed: [...new Set(data.vaults.map(v => v.name))],
    // An old entry turned off may bear the name of one in service, which holds; one turned on again since is only not loaded yet.
    turnedOff: data.disabled
      .filter(d => d.reason?.startsWith('disabled') && !/no longer disables|is unverified/.test(d.reason) && !byName.has(d.name))
      .map(d => ({ name: d.name, type: d.type ?? null })),
    paused: [...pausedNames].map(name => ({
      ...(byName.has(name) ? row(name) : (disabledRow(name) ?? row(name))),
      mode: modeOf(name),
    })),
    routerVersion: data.routerBuild?.version ?? null,
    routerKnows: Array.isArray(data.routerBuild?.knows) ? data.routerBuild.knows.filter((one: unknown): one is string => typeof one === 'string') : [],
    ...(data.routerBuild?.marks ? { marks: marksOf(data.routerBuild.marks) } : {}),
    order: (b?.also ?? []).filter(name => name !== b?.vault),
    // Unbound: what a call may NAME without a binding. No default among them:
    // since router v0.126.0 an unbound session has none.
    openReach: b ? [] : (data.openVaults ?? []).filter(name => byName.has(name)),
    // An unbound session can still have a default the HOST named: it is said,
    // never hidden behind "no default". Only from a router that reports
    // `openVaults` (v0.126.0+): an older one still fell back to "the first
    // vault that answers", which is no host's choice and must not read as one.
    ...(!b && data.openVaults !== undefined ? { unboundDefault: data.defaultVault ?? null } : {}),
    activity: withoutBackups(data.vaultActivity ?? {}),
    fetchedAt,
  }
}

type RouterConfig = {
  remoteVaults?: { name?: string; baseUrl?: string; description?: string }[]
  vaultNames?: Record<string, string>
  vaultsById?: Record<string, { path?: string; ports?: { http?: number; https?: number } }>
}

// The router pings only the vaults this workspace reaches; a registered local
// vault outside them is probed here, on its Local REST API port: an answer
// means its Obsidian is open. Only paths and ports are taken from the config.
async function localPorts($: EngineInterface, configPath: string) {
  const ports = new Map<string, string>()
  try {
    const config = JSON.parse(await $.fs.read(configPath)) as RouterConfig
    for (const entry of Object.values(config.vaultsById ?? {})) {
      // A vault with no name of its own is named after its folder, lowercased.
      const name = entry.path
        ? (config.vaultNames?.[entry.path] ?? entry.path.split(/[\\/]/).filter(Boolean).pop())
        : undefined
      // A port is a number in range, or nothing: a string from a malformed
      // config could otherwise move the probe off 127.0.0.1.
      const isPort = (p: unknown): p is number => Number.isInteger(p) && (p as number) > 0 && (p as number) < 65536
      const http = entry.ports?.http
      const https = entry.ports?.https
      const url = isPort(http)
        ? `http://127.0.0.1:${http}/`
        : isPort(https)
          ? `https://127.0.0.1:${https}/`
          : null
      if (name && url) {
        ports.set(name.toLowerCase(), url)
      }
    }
  } catch {
    // No config to read: those vaults stay unknown.
  }

  return ports
}

async function probe($: EngineInterface, url: string) {
  const timeout = $.clock.sleep(2000).then(() => false)
  const answer = $.http.fetch(url).then(
    () => true,
    () => false,
  )

  return Promise.race([answer, timeout])
}

async function fillUnknown($: EngineInterface, snap: Snapshot, configPath: string | undefined) {
  const rows = [snap.primary, ...snap.secondaries, ...snap.available].filter(
    (r): r is VaultRow => r !== null && r.online === null,
  )
  if (rows.length === 0 || !configPath) {
    return
  }
  const ports = await localPorts($, configPath)
  await Promise.all(
    rows.map(async r => {
      const url = ports.get(r.name.toLowerCase())
      if (url) {
        r.online = await probe($, url)
        r.type = r.type ?? 'local'
      }
    }),
  )
}

// A paused vault is out of the router's list (it is not pinged), so its row
// comes with no address: a remote one's web UI is read from the router
// config, as for any vault this workspace does not reach; a local one gets its
// folder in markObsidianKnown.
async function keepPausedOpeners($: EngineInterface, snap: Snapshot, configPath: string | undefined) {
  const rows = (snap.paused ?? []).filter(r => !r.uiUrl && r.type !== 'local')
  if (rows.length === 0 || !configPath) {
    return
  }
  try {
    const config = JSON.parse(await $.fs.read(configPath)) as RouterConfig
    for (const r of rows) {
      const entry = (config.remoteVaults ?? []).find(v => v.name === r.name)
      if (!entry?.baseUrl) {
        continue
      }
      if (isLoopbackUrl(entry.baseUrl)) {
        r.type = 'local'
      } else {
        r.type = 'remote'
        r.uiUrl = uiUrlOf(entry.baseUrl, entry.description)
      }
    }
  } catch {
    // No config to read: the row opens nothing, and says so when pressed.
  }
}

// Where Obsidian keeps the list of the vaults it knows, on each platform.
// The places to look, in order: Windows, then a Mac, then Linux.
async function obsidianRegistries($: EngineInterface) {
  const appData = await $.env.get('APPDATA')
  if (appData) {
    return [`${appData}/obsidian/obsidian.json`]
  }
  const home = await $.env.get('HOME')
  if (!home) {
    return []
  }
  const xdg = await $.env.get('XDG_CONFIG_HOME')

  return [
    `${home}/Library/Application Support/obsidian/obsidian.json`,
    `${xdg || `${home}/.config`}/obsidian/obsidian.json`,
  ]
}

// A folder path as Obsidian's list and the router's config may both spell it.
const samePath = (p: string) => p.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()
// That very folder: casing kept, but for a drive's letter. Off Windows, a "\" is a character of the name.
const folderPath = (p: string) =>
  /^(?:[a-z]:[\\/]|\\\\)/i.test(p)
    ? p.replace(/[\\/]+/g, '/').replace(/\/$/, '').replace(/^[a-z]:/, drive => drive.toUpperCase())
    : p.replace(/\/+/g, '/').replace(/\/$/, '')

// Folder → Obsidian's own id for it: the 💎 opens a vault by that id, so two
// vaults whose folders share a name cannot be mistaken for each other.
// `exact` is that very folder; `folded`, one that may differ from it by its
// casing alone, null where two do: on a disk that tells them apart, another vault.
async function obsidianFolders($: EngineInterface): Promise<{ exact: Map<string, string>; folded: Map<string, string | null> } | null> {
  for (const registry of await obsidianRegistries($)) {
    try {
      const parsed = JSON.parse(await $.fs.read(registry)) as { vaults?: Record<string, { path?: string }> }
      const exact = new Map<string, string>()
      const folded = new Map<string, string | null>()
      for (const [id, entry] of Object.entries(parsed.vaults ?? {})) {
        if (typeof entry?.path === 'string') {
          exact.set(folderPath(entry.path), id)
          folded.set(samePath(entry.path), folded.has(samePath(entry.path)) ? null : id)
        }
      }

      return { exact, folded }
    } catch {
      // Not here: the next place, if any. Unreadable everywhere is not
      // evidence that a vault is unknown — the 💎 stays, opening by name.
    }
  }

  return null
}

// Marks every local row with its folder and whether Obsidian lists it: the 💎
// link (obsidian://open?vault=…) only opens a vault Obsidian already knows,
// and for one it does not, Obsidian pops "vault not found" up — the panel says
// to open it once by hand instead. Rows the router listed without a folder
// (a vault this workspace has not declared) get theirs from the router config.
async function markObsidianKnown($: EngineInterface, snap: Snapshot, configPath: string | undefined) {
  const rows = [snap.primary, ...snap.secondaries, ...snap.available, ...(snap.paused ?? [])].filter(
    (r): r is VaultRow => r !== null && r.type !== 'remote',
  )
  if (rows.length === 0) {
    return
  }
  if (configPath && rows.some(r => !r.path)) {
    try {
      const config = JSON.parse(await $.fs.read(configPath)) as RouterConfig
      // Null: two of them go by that name, and which one is meant is not known.
      const byName = new Map<string, string | null>()
      for (const entry of Object.values(config.vaultsById ?? {})) {
        const name = entry.path
          ? (config.vaultNames?.[entry.path] ?? entry.path.split(/[\\/]/).filter(Boolean).pop())
          : undefined
        if (name && entry.path) {
          byName.set(name.toLowerCase(), byName.has(name.toLowerCase()) ? null : entry.path)
        }
      }
      for (const r of rows) {
        if (!r.path) {
          r.path = byName.get(r.name.toLowerCase()) ?? null
          r.isPathGuessed = r.path !== null
        }
      }
    } catch {
      // No config to read: those rows keep no folder, and no 💎.
    }
  }
  const known = await obsidianFolders($)
  for (const r of rows) {
    const exact = r.path && known ? known.exact.get(folderPath(r.path)) : undefined
    r.isKnownToObsidian = r.path && known ? known.folded.has(samePath(r.path)) : null
    r.obsidianId = exact ?? (r.path && known ? known.folded.get(samePath(r.path)) : null) ?? null
    r.isListedExactly = exact !== undefined && !r.isPathGuessed
  }
}

// The router's refusal of a stale precondition speaks of a repair diagnostic;
// for a click, what happened is simpler.
const STALE = /binding entry now differs|for an added vault now differ/
// And its refusal when a hand edit stored this workspace twice (ifNoOtherSpellings).
const SPELLINGS = /several spellings/
// And its refusal of a `change` made for another primary (expectPrimary).
const OTHER_PRIMARY = /is now "([^"]*)", not the one this change was made for/
const plainly = (text: string) => {
  const primary = OTHER_PRIMARY.exec(text)?.[1]

  return primary !== undefined
    ? t('error.primaryChanged', { primary })
    : STALE.test(text) ? t('error.stale') : SPELLINGS.test(text) ? t('error.spellings') : text
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

// Obsidian takes a few seconds to start, and its vault answers only then: the
// read that follows a press finds it still closed, and the next periodic one is
// two minutes away — the button stayed, as if the press had done nothing
// (seen in v0.140.0). So the router is read again after each of these waits,
// about a minute in all, until every vault asked for answers.
const OPENING_WAITS_MS = [2_000, 3_000, 5_000, 5_000, 10_000, 15_000, 20_000]
// The newest watch: a second press takes over from the one under way.
let openingWatch = 0

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// What a fresh read says of the vaults being opened.
function settleOpening(now: Opening, snap: Snapshot): Opening {
  const rows = [snap.primary, ...snap.secondaries, ...snap.available].filter((r): r is VaultRow => r !== null)
  const isStillClosed = (name: string) => rows.some(r => sameName(r.name, name) && r.online !== true)
  const waiting = now.waiting.filter(isStillClosed)
  const failed = now.failed.filter(f => isStillClosed(f.name))

  return waiting.length === now.waiting.length && failed.length === now.failed.length ? now : { waiting, failed }
}

// Follows vaults until they answer; one that never does is named, not left as
// a button that seems to do nothing. `failed`: what the router did not launch.
// `session`: the generation of the press. Its launch may answer after a new
// session took the pane over, and that pane never asked for these vaults.
async function watchOpening($: EngineInterface, session: number, names: string[], failed: Opening['failed'] = []) {
  if (session !== generation) {
    return
  }
  const mine = ++openingWatch
  const isCurrent = () => session === generation && mine === openingWatch
  const settled = (f: Opening['failed'][number]) => !names.some(n => sameName(n, f.name)) && !failed.some(g => sameName(g.name, f.name))
  // A vault an earlier press is still waiting for stays waited for.
  await update($, opening, now =>
    isCurrent()
      ? {
          waiting: [...now.waiting.filter(n => !names.some(m => sameName(m, n)) && !failed.some(f => sameName(f.name, n))), ...names],
          failed: [...now.failed.filter(settled), ...failed],
        }
      : now,
  )
  try {
    for (const waitMs of OPENING_WAITS_MS) {
      if ((await read($, opening)).waiting.length === 0) {
        return
      }
      await $.clock.sleep(waitMs)
      if (!isCurrent()) {
        return
      }
      await refresh($)
      if (!isCurrent()) {
        return
      }
    }
  } finally {
    // Also when a wait or a read throws: "opening" never stays on screen with
    // nobody left to follow it.
    await update($, opening, now =>
      isCurrent() && now.waiting.length > 0
        ? { waiting: [], failed: [...now.failed, ...now.waiting.map(name => ({ name, why: 'late' as const }))] }
        : now,
    )
  }
}

// Why the router left a closed vault alone, in the panel's words. A vault whose
// port answers without being shown to be it (key refused, identity not
// established) is not one to open in Obsidian: a window fixes neither.
function whyNotOpened(reason: unknown): Opening['failed'][number]['why'] {
  if (reason === 'not-in-obsidian') {
    return 'unlisted'
  }

  return reason === 'key-refused' || reason === 'identity-unverified' ? 'answered' : 'refused'
}

// The press on "Ouvrir les vaults fermés". Re-confirming the binding as it
// stands opens EVERY bound local vault whose Obsidian does not answer — the
// router's own way. Its answer says, vault by vault, what it launched: only
// those are waited for, and the closed ones it left are named with the reason.
async function openClosedVaults($: EngineInterface, primary: string, closed: string[]) {
  const session = generation
  let launched = closed
  let failed: Opening['failed'] = []
  const outcome = await rebind(
    $,
    { doing: t('action.openClosed.doing'), done: null },
    primary,
    { keep: true },
    {
      isOpening: true,
      answer: text => {
        let opened: unknown
        try {
          opened = (JSON.parse(text) as { opened?: unknown }).opened
        } catch {
          return
        }
        // An older router says nothing of what it opened: every one is awaited.
        if (!Array.isArray(opened)) {
          return
        }
        const said = opened.filter(
          (o): o is { vault: string; launched?: unknown; reason?: unknown } => !!o && typeof (o as { vault?: unknown }).vault === 'string',
        )
        const answerFor = (name: string) => said.find(o => sameName(o.vault, name))
        // Not in the answer: found open by the router, so the next read draws it.
        launched = closed.filter(name => answerFor(name)?.launched !== false)
        failed = closed
          .filter(name => answerFor(name)?.launched === false)
          .map(name => ({ name, why: whyNotOpened(answerFor(name)?.reason) }))
      },
    },
  )
  if (outcome === 'done') {
    await watchOpening($, session, launched, failed)
  }
}

// Reads the state back and draws it. Only the newest refresh writes, checked
// before EACH write: an older answer landing late never overwrites a newer one.
// A read that never answers (a router call made while the server was still
// connecting can stay pending) is given up after READ_TIMEOUT_MS: it then
// counts as a failure, so the startup tries go on and the pane is not left
// on "Lecture du router…" for good.
function withTimeout<T>($: EngineInterface, work: Promise<T>): Promise<T> {
  const late = $.clock.sleep(READ_TIMEOUT_MS).then(() => {
    throw new Error(t('error.timeout'))
  })

  return Promise.race([work, late])
}

// The newest read of the router, under way or done: what a caller whose own
// answer was dropped for it waits for, rather than reading again (which would
// drop that one in turn — a /vaults awaiting it would draw an empty pane).
let latestRead: Promise<boolean> = Promise.resolve(false)
// The newest read's failure in the engine's own words, null once it answered:
// what a press on ↻ decides a redial on, whatever the pane is showing.
let lastFailure: string | null = null
// What the last redial had to say (under way, refused, nothing came back):
// shown for as long as the server stays not connected.
let redialNote: string | null = null

function refresh($: EngineInterface): Promise<boolean> {
  const work = readRouter($)
  latestRead = work
  void rereadSettings($).catch(() => undefined)

  return work
}

// What a pane draws from the person's own scripts is as fresh as the vaults:
// what another window changed must not stay on screen. All that the memory pane
// shows while it is open, a failed reading included; once it is closed, the
// rights kept for the whole computer, which the vault pane still draws from.
async function rereadSettings($: EngineInterface) {
  if (isMemoryOpen && hasMemorySettings) {
    const inUse = async () => {
      const fam = await read($, familyAccess)

      return fam?.activeHere ? fam.familyVault : null
    }
    const before = await inUse()
    await Promise.all([readPanelSettings($), readFamily($), readHooks($)])
    // Its files are asked for only while it is in use: known only now.
    if ((await inUse()) !== before) {
      await readMemoryOthers($)
    }
  } else if ((await read($, panelSettings)) !== null) {
    await readPanelSettings($)
  }
}

async function readRouter($: EngineInterface): Promise<boolean> {
  const id = ++lastRefresh
  reading += 1
  try {
    const data = JSON.parse(await withTimeout($, call($, 'list_vaults', { detail: 'full' }))) as ListVaults
    const next = toSnapshot(data, await $.clock.now())
    next.defaultRoot = data.configPath ? await defaultVaultRoot($, data.configPath) : null
    await keepPausedOpeners($, next, data.configPath)
    await fillUnknown($, next, data.configPath)
    await markObsidianKnown($, next, data.configPath)
    if (id === lastRefresh) {
      if ('workspaceBindingOnFile' in data) {
        lastOnFile = data.workspaceBindingOnFile ?? null
        canKeepEntry = atLeast(data.routerBuild?.version, [0, 102, 2])
      }
      // One write, which a newer read's cannot be undone by; and it says
      // whether this read is the one that found the workspace bound — then
      // the search typed in the setup form is not "Ajouter un vault"'s.
      let isNewlyBound = false
      await update($, snapshot, now => {
        isNewlyBound = false
        if (id !== lastRefresh) {
          return now
        }
        isNewlyBound = now?.primary === null && !!next.primary

        return next
      })
      if (isNewlyBound) {
        await update($, addQuery, () => '')
      }
      await update($, opening, now => (id === lastRefresh ? settleOpening(now, next) : now))
      // Checked again inside the write: a read overtaken while the snapshot
      // was being written must not prune the draft of the newer one.
      await editDraft($, now => (id === lastRefresh ? pruneDraft(now, next) : now))
    }
    if (id === lastRefresh) {
      lastFailure = null
      redialNote = null
      await update($, error, () => null)
      scheduleMemoryRecent($, next.primary?.name ?? null)
      // It reads its file again by itself: looked at again then, once for these links.
      const behind = next.isBindingBehind ? (next.entryDigest ?? 'hidden') : null
      if (behind !== null && behindFor !== behind) {
        readSoon($)
      }
      behindFor = behind
    }

    return true
  } catch (err) {
    if (id === lastRefresh) {
      const said = message(err)
      lastFailure = said
      // What a redial had to say stands for as long as the server stays not
      // connected: the periodic read does not put the engine's raw words back.
      // A failure of another kind ends it: the note is not shown again later.
      // Not while a redial is under way: a read given up on meanwhile (the
      // server is being dialed) leaves the redial its say.
      const note = redialNote
      const isUnderWay = redialingFor === generation
      const isStillDown = NOT_CONNECTED.test(said) || (isUnderWay && said === t('error.timeout'))
      if (!isStillDown && !isUnderWay) {
        redialNote = null
      }
      await update($, error, () => (note && isStillDown ? note : said))
    }

    return false
  } finally {
    reading -= 1
  }
}

// A refresh nobody awaits: what it could not write (a session that ended
// meanwhile) is dropped, never left as an unhandled rejection.
function background($: EngineInterface) {
  void refresh($).catch(() => undefined)
}

// ---- The memory pane ----------------------------------------------------------
// The new "Gestion de la mémoire", beside this pane. Its drawing is in
// memory-pane.tsx, what it shows in src/helpers/memory-view.mjs. It shares this
// module's one reading of the router, and the vault pane's own actions; it adds
// the last files of the vaults in sight and how the panel is shown here.
const MEMORY_PANE = 'memory-panel'
// Every file the router kept, not only those shown: the backups among them are left out.
const MEMORY_RECENT_ASKED = 100
const memoryRecent = atom({ plugin: 'obsidian-router', key: 'memoryRecent' } as const, null)
const memoryOthers = atom({ plugin: 'obsidian-router', key: 'memoryOthers' } as const, {})
const memoryConventions = atom({ plugin: 'obsidian-router', key: 'memoryConventions' } as const, null)
const panelSettings = atom({ plugin: 'obsidian-router', key: 'panelSettings' } as const, null)
const memoryTab = atom({ plugin: 'obsidian-router', key: 'memoryTab' } as const, 'main')
const memoryBrain = atom({ plugin: 'obsidian-router', key: 'memoryBrain' } as const, false)
const memoryStars = atom({ plugin: 'obsidian-router', key: 'memoryStars' } as const, false)
const memoryTop = atom({ plugin: 'obsidian-router', key: 'memoryTop' } as const, 0)
const memoryDoing = atom({ plugin: 'obsidian-router', key: 'memoryDoing' } as const, null)
// The text being written: never read while drawing, which would draw the field again at each key.
const memoryDraft = atom({ plugin: 'obsidian-router', key: 'memoryDraft' } as const, null)
const memoryProblem = atom({ plugin: 'obsidian-router', key: 'memoryProblem' } as const, null)
const memoryChanged = atom({ plugin: 'obsidian-router', key: 'memoryChanged' } as const, null)
let isMemoryOpen = false
let memoryTicker: Timer | null = null
// Each read of the last files: a later one supersedes it.
let memoryReads = 0
// The same for the other vaults' files, for their conventions, and for how the panel is shown.
let memoryOtherReads = 0
let memoryConventionReads = 0
let panelSettingReads = 0
// The person's own scripts were asked once since the pane opened.
let hasMemorySettings = false
// Each close of the pane: what was opening or drawing it before does not start its polling again.
let memoryEpoch = 0
// Each press whose end is said in the memory pane: a later one takes the place of what an earlier one still had to say.
let memorySayers = 0
// The last description asked of the AI: an older answer writes nothing.
let memorySuggestions = 0
// Each web page asked for in that pane, numbered: only the last one says how it went.
let memoryLinks = 0

// Closed: the polling ends, a reading of the files on its way writes nothing,
// and the next opening starts from no files rather than from these. A reading
// of the vaults goes on: the vault pane shares it.
// How many times the page that holds it was left: a key given back late belongs to none of the next ones.
let keyPages = 0
const dropKey = ($: EngineInterface) => {
  keyPages += 1

  // The certificate was accepted for the address of that page alone.
  return update($, adminForm, now => (now.apiKey || now.acceptedFor ? { ...now, apiKey: '', acceptedFor: null } : now))
}

async function stopMemory($: EngineInterface) {
  isMemoryOpen = false
  memoryTicker?.cancel()
  memoryTicker = null
  memoryReads += 1
  memoryOtherReads += 1
  memoryConventionReads += 1
  memoryEpoch += 1
  hasMemorySettings = false
  const mine = memoryReads
  const others = memoryOtherReads
  // A question left on screen is not answered by a later opening.
  await update($, memoryDoing, () => null)
  // Nor does a key typed and not sent outlive the pane.
  await dropKey($)
  await update($, memoryTop, () => 0)
  // Opened again meanwhile: the files are its new reading's.
  await update($, memoryRecent, now => (mine === memoryReads ? null : now))
  await update($, memoryOthers, now => (others === memoryOtherReads ? {} : now))
  await update($, memoryConventions, now => (others === memoryOtherReads ? null : now))
}

function adoptMemory($: EngineInterface) {
  isMemoryOpen = true
  memoryTicker ??= $.clock.every(REFRESH_MS, () => {
    // The vault pane polls already: one reading serves both.
    if (!ticker) {
      background($)
    }
  })
}

// A new session: nothing of the last one stays.
// What each vault's name stood for when it was last read.
const stoodFor = new Map<string, string>()

// What the panel can take out. One without a mark is given by the environment; a router that gives no marks at all is an
// older one, and says so once asked.
const removableOf = (snap: Snapshot | null | undefined) => (snap?.available ?? []).filter(v => !snap?.marks || markFor(snap.marks, v.name))

// A name now given to another vault: what was ticked, typed or asked under it was about the other one. And what is open
// to every workspace already waits to be opened no more.
async function forgetReplaced($: EngineInterface, { marks, openVaults }: Pick<FamilyAccess, 'marks' | 'openVaults'>) {
  await settle($, 'open', id => openVaults.includes(id))
  const replaced: string[] = replacedIn(stoodFor, Object.entries(marks ?? {}))
  if (replaced.length === 0) return
  const primary = (await read($, snapshot))?.primary?.name ?? null
  if (primary !== null && replaced.includes(primary)) {
    // The count at its tile's foot was the other one's.
    countedFor = null
    await dropConventions($, null)
  }
  await update($, confirmRemove, now => (now !== null && replaced.includes(JSON.parse(now)[0]) ? null : now))
  await update($, removePick, now => (now !== null && replaced.includes(now) ? null : now))
  await update($, memoryDoing, now => {
    // A change on its way was sent as it was shown: how it ends is still said, and its page stays until then.
    if (!now || now.isSent) return now && { ...now, ...withoutVaults(now, replaced, primary), page: now.page, vault: now.vault, tier: now.tier }
    const { asking, shown } = now
    // One of the vaults a question is about, or the primary it was asked beside.
    const isAbout = asking && [...vaultsIn(asking as PanelChange, primary), shown?.primary ?? primary].some(name => name && replaced.includes(name))
    return { ...withoutVaults(now, replaced, primary), ...(isAbout ? { asking: null, shown: null, tier: null, ended: 'stale' } : {}) }
  })
}

// What was ticked and is so by now is ticked no more.
async function settle($: EngineInterface, of: string, isOn: (id: string) => boolean | undefined) {
  await update($, memoryDoing, now => (now?.drafts?.[of] ? { ...now, drafts: unsettled(now.drafts, of, isOn) } : now))
}

async function settleConventions($: EngineInterface, found: VaultConventions | null) {
  if (found) await settle($, `conventions:${found.vault}`, id => found.items.find(one => one.id === id)?.installed)
}

async function forgetMemory($: EngineInterface) {
  await stopMemory($)
  panelSettingReads += 1
  await update($, panelSettings, () => null)
  await update($, memoryTab, () => 'main')
}

// The epoch the pane is open in, or null: closed, or another session's, before it was up.
async function openMemory($: EngineInterface): Promise<number | null> {
  const epoch = memoryEpoch
  await $.ui.open({ id: MEMORY_PANE, title: t('memory.title') })
  // The session turned out to be the CLI's meanwhile.
  if (host === 'terminal') {
    await $.ui.close({ id: MEMORY_PANE }).catch(() => undefined)

    return null
  }
  // Closed, or another session started (which counts as a close), meanwhile: left closed.
  if (epoch !== memoryEpoch) {
    return null
  }
  adoptMemory($)

  return epoch
}

// After each reading of the router, and only while the memory pane is open. On a
// timer of its own: whoever waits for the vaults never waits for these files,
// and the work outlives the event that asked for the vaults.
function scheduleMemoryRecent($: EngineInterface, primary: string | null) {
  if (!isMemoryOpen) {
    return
  }
  const epoch = memoryEpoch
  // Closed since, even if opened again: that opening plans its own.
  $.clock.after(0, () => {
    if (epoch === memoryEpoch) {
      void readMemoryOthers($).catch(() => undefined)
    }
  })
  if (!hasMemorySettings) {
    hasMemorySettings = true
    $.clock.after(0, () => {
      if (epoch === memoryEpoch) {
        void readMemorySettings($).catch(() => undefined)
      }
    })
  }
  $.clock.after(0, () => void serveConventionsAsked($).catch(() => undefined))
  if (!primary) {
    return
  }
  memoryReads += 1
  const mine = memoryReads
  $.clock.after(0, () => void readMemoryRecent($, primary, mine).catch(() => undefined))
}

// The press that asked for the conventions (their page's, or « try again »): the
// primary it was made under, and whether its one reading is still owed, the vault
// being closed then. Reading them contacts the vault: no refresh asks for more
// than what a press is owed. `wasFamily`: that vault was the family's then.
let conventionsAsked: { primary: string | null; isOwed: boolean; wasFamily: boolean } | null = null

const isFamilyName = (fam: FamilyAccess | null, name: string | null) => name !== null && (fam?.familyVault === name || fam?.familyNames?.includes(name) === true)

// Is the vault of the page (null: the primary it was opened under) in use here still? Null: not known yet.
// `wasFamily`: it was the family's at the press. Another window may name another one since: its link alone says nothing then.
async function isConventionsPageUsed($: EngineInterface, snap: Snapshot, vault: string | null, primary: string | null, wasFamily: boolean): Promise<boolean | null> {
  const name = vault ?? snap.primary?.name ?? null
  if (vault === null ? name !== primary : isLimitedNow(snap) || (snap.paused ?? []).some(v => v.name === vault)) {
    return false
  }
  const isLinked = vault === null || (snap.secondaries ?? []).some(v => v.name === vault)
  // The family's, whatever its role here, is in use only while activated.
  const fam = await read($, familyAccess)
  if (!fam && server !== SERVERS[0]) {
    // Another router than the plugin's: the family's state is never known there, and that router alone decides.
    return isLinked
  }

  return fam && (wasFamily || isFamilyName(fam, name) ? fam.activeHere === true && fam.familyVault === name : isLinked)
}

// A press asks for the conventions of the page: one reading, made now or once the vault is back.
async function askConventions($: EngineInterface, vault: string | null) {
  const snap = await read($, snapshot)
  const primary = snap?.primary?.name ?? null
  conventionsAsked = { primary, isOwed: true, wasFamily: isFamilyName(await read($, familyAccess), vault ?? primary) }
  // Those of the last opening may be long out of date: no line of them is shown.
  const why = (vault === null ? snap?.primary : vaultRow(snap, vault))?.online === false ? t('memory.conventions.closed') : null
  await (vault === null ? dropConventions($, why) : dropOtherConventions($, vault, why))
  await serveConventionsAsked($)
}

async function serveConventionsAsked($: EngineInterface) {
  const ask = conventionsAsked
  const pageNow = async () => {
    const snap = await read($, snapshot)
    const doing = await read($, memoryDoing)
    if (!isMemoryOpen || !snap || !ask || ask !== conventionsAsked || doing?.page !== 'conventions' || doing.isSent) {
      return null
    }
    const vault = doing.vault ?? null
    const row = vault === null ? snap.primary : vaultRow(snap, vault)

    return { vault, isDue: ask.isOwed && row?.online !== false, isUsed: await isConventionsPageUsed($, snap, vault, ask.primary, ask.wasFamily) }
  }
  let page = await pageNow()
  if (ask && page?.isDue && page.isUsed !== false) {
    // Another window may have turned the family's off since: asked again right before, as for a change.
    await readFamily($)
    // Emptied first, unless another refresh has served it meanwhile: nothing is waited for between the last look and the reading.
    if (ask === conventionsAsked && ask.isOwed) {
      await (page.vault === null ? dropConventions($, null) : dropOtherConventions($, page.vault, null))
    }
    page = await pageNow()
  }
  if (!ask || !page) {
    return
  }
  const { vault, isDue, isUsed } = page
  // Nobody asked for another primary's, nor for those of a vault that is not used here (any more), open or not:
  // the page closes with what it was about, and what was owed with it.
  if (isUsed === false) {
    ask.isOwed = false
    await update($, memoryDoing, was => (was?.page === 'conventions' && (was.vault ?? null) === vault && !was.isSent ? { ended: was.ended, of: was.of, detail: was.detail, made: was.made, drafts: was.drafts } : was))

    return
  }
  if (ask !== conventionsAsked || !ask.isOwed || !isDue) {
    return
  }
  if (isUsed === null) {
    // Which vault is the family's cannot be told: nothing is read, and the page says why rather than « closed ».
    const why = (await read($, readFailures)).family
    await (vault === null ? dropConventions($, why) : dropOtherConventions($, vault, why))

    return
  }
  ask.isOwed = false
  await (vault === null ? readConventions($, ask.primary) : readOtherConventions($, vault))
}

// A vault of this workspace as last read, under any of its roles.
const vaultRow = (snap: Snapshot | null, name: string): VaultRow | null =>
  snap ? ([...(snap.primary ? [snap.primary] : []), ...(snap.secondaries ?? []), ...(snap.paused ?? []), ...(snap.available ?? [])].find(v => v.name === name) ?? null) : null

async function dropOtherConventions($: EngineInterface, vault: string, failure: string | null) {
  memoryConventionReads += 1
  await update($, memoryConventions, () => ({ vault, found: null, failure }))
}

// The conventions of a vault that is not the primary, for the page open on it. Gives what IT read, null where it failed or was overtaken.
async function readOtherConventions($: EngineInterface, vault: string): Promise<VaultConventions | null> {
  memoryConventionReads += 1
  const mine = memoryConventionReads
  const keep = async (found: VaultConventions | null, failure: string | null) => {
    if (mine === memoryConventionReads) await settleConventions($, found)
    await update($, memoryConventions, now => (mine === memoryConventionReads ? { vault, found, failure } : now))
  }
  try {
    const found = await auditConventions($, vault)
    await keep(found, null)

    return mine === memoryConventionReads ? found : null
  } catch (err) {
    await keep(null, t('config.conventions.readFailed', { error: message(err) }))

    return null
  }
}

// `vault`: whose page, null for the primary.
async function showMemoryPage($: EngineInterface, page: 'conventions' | 'rights' | null, vault: string | null = null) {
  conventionsAsked = null
  // A page opened since: an opening that ends late says nothing in it.
  memorySayers += 1
  await update($, memoryDoing, now => shownAfter(now, { page, vault }) as MemoryDoing)
  // Its own list: from its first line. The rights of one vault among several unfold where it stands.
  if (vault === null || page === 'conventions') {
    await update($, memoryTop, () => 0)
  }
  if (page === 'conventions') {
    await askConventions($, vault)
  }
}

async function readMemoryRecent($: EngineInterface, primary: string, mine: number) {
  // Closed, or overtaken, since it was put on the timer: nothing is asked.
  if (!isMemoryOpen || mine !== memoryReads) {
    return
  }
  const found = await lastFilesOf($, primary)
  await update($, memoryRecent, now => (mine === memoryReads ? found : now))
  await countConventions($, primary, mine)
}

// The primary whose conventions were read for the count at its tile's foot. Once each: their page reads them again, and so does a change.
let countedFor: string | null = null

async function countConventions($: EngineInterface, primary: string, mine: number) {
  const epoch = memoryEpoch
  const snap = await read($, snapshot)
  const isOver = () => !isMemoryOpen || mine !== memoryReads || epoch !== memoryEpoch
  if (isOver() || countedFor === primary || conventionsAsked?.isOwed || snap?.primary?.name !== primary || snap.primary.online === false
    || (await isConventionsPageUsed($, snap, null, primary, false)) !== true || (await read($, primaryConventions))?.vault === primary || isOver()) {
    return
  }
  countedFor = primary
  await readConventions($, primary)
}

// The vaults of the tab in sight, one after the other: nobody waits for what they do not look at.
async function readMemoryOthers($: EngineInterface) {
  if (!isMemoryOpen) {
    return
  }
  memoryOtherReads += 1
  const mine = memoryOtherReads
  const epoch = memoryEpoch
  const tab = await read($, memoryTab)
  const snap = await read($, snapshot)
  const fam = await read($, familyAccess)
  const family = fam?.familyVault
  // Not in use here, nothing of it is asked for.
  const isFamilyHere = Boolean(family && snap && family !== snap.primary?.name && ((fam?.activeHere && vaultRow(snap, family)) || snap.secondaries.some(v => v.name === family)))
  const names = !snap ? [] : tab === 'secondary' ? snap.secondaries.map(v => v.name) : tab === 'family' && family && isFamilyHere ? [family] : []
  for (const name of names) {
    if (!isMemoryOpen || mine !== memoryOtherReads || epoch !== memoryEpoch) {
      return
    }
    const found = await lastFilesOf($, name)
    await update($, memoryOthers, now => (mine === memoryOtherReads && epoch === memoryEpoch ? { ...now, [name]: found } : now))
  }
}

async function lastFilesOf($: EngineInterface, vault: string): Promise<MemoryRecent> {
  let recent: MemoryRecent['recent'] = null
  let refusedRule: string | null = null
  try {
    const args = { vault, list: 'router-writes', limit: MEMORY_RECENT_ASKED }
    const said = JSON.parse(await withTimeout($, call($, 'read_recent_files', args))) as {
      format?: number
      recent?: NonNullable<MemoryRecent['recent']> & { vault?: string }
    }
    // An answer about another vault is no answer: its files are not this one's.
    if (said.format === 1 && typeof said.recent?.status === 'string' && said.recent.vault === vault) {
      recent = said.recent
    }
  } catch (err) {
    // An older router, or a refusal: the pane shows the short list and says which.
    refusedRule = err instanceof Refused ? err.rule : null
  }

  return { vault, recent, refusedRule }
}

// How the panel is shown here, and the rights written for the whole computer: in the config the plugin's own router reads, and only there.
// Null: what the change starts from has moved meanwhile, nothing was written.
async function panelSettingsCli($: EngineInterface, args: string[]): Promise<PanelSettings | null> {
  if (server !== SERVERS[0]) {
    throw new Error(t('access.notBundled'))
  }
  const root = pluginRoot($)
  if (!root) {
    throw new Error(t('hooks.noRoot'))
  }
  const cwd = await $.session.cwd()
  const ran = await $.process.run(['node', `${root}/scripts/panel-settings.mjs`, ...args, '--workspace', cwd], { timeoutMs: 10_000 })
  const said = JSON.parse(ran.stdout.trim() || '{}') as Partial<PanelSettings> & { error?: string; isStale?: boolean }
  if (said.isStale) {
    return null
  }
  if (ran.exitCode !== 0 || said.error || !said.counts || !Array.isArray(said.fixed) || !Array.isArray(said.writableEverywhere)) {
    throw new Error(said.error ?? (ran.stderr.trim() || t('error.launcherExit', { program: 'node', code: ran.exitCode })))
  }

  return { counts: said.counts, hidesFamily: said.hidesFamily === true, favourites: said.favourites ?? [], ...(Array.isArray(said.starrable) ? { starrable: said.starrable } : {}), fixed: said.fixed, writableEverywhere: said.writableEverywhere, library: said.library ?? null }
}

async function readPanelSettings($: EngineInterface) {
  panelSettingReads += 1
  const mine = panelSettingReads
  // Not readable from here: the panel is shown as it is by default, and offers no such setting.
  const found = await panelSettingsCli($, ['status']).catch(() => null)
  if (found && mine === panelSettingReads) await update($, memoryDoing, now => (now?.drafts?.counts ? { ...now, drafts: unmoved(now.drafts, 'counts', found.counts) } : now))
  await update($, panelSettings, now => (mine === panelSettingReads ? found : now))
}

async function readMemorySettings($: EngineInterface) {
  // Planned while the panel was open, and closed since.
  if (!isMemoryOpen) {
    return
  }
  await Promise.all([readPanelSettings($), readFamily($), readHooks($)])
  // Which vault is the family's is known only now.
  await readMemoryOthers($)
}

async function showMemoryTab($: EngineInterface, id: string, isFamily = false) {
  // The tab in sight, pressed again, closes the page open in it, but for one a change is on its way from; leaving a question is not answering it.
  // A change on its way is still said; the page it was asked in is left.
  const isOther = (await read($, memoryTab)) !== id
  await update($, memoryDoing, now => (!now?.isSent ? (now?.drafts ? { drafts: now.drafts } : null) : isOther ? { isSent: true, made: now.made, isLeft: true, drafts: now.drafts } : now))
  await update($, memoryTop, () => 0)
  await update($, memoryTab, () => id)
  // The brain has the pane to itself: a page that is asked for takes its place.
  await update($, memoryBrain, () => false)
  await update($, memoryProblem, () => null)
  // A key typed but not sent does not outlive its page.
  if (id !== 'vault-remote') {
    await dropKey($)
  }
  // Come from the family's page, the vault to register is the family's: said by a box ticked in the form.
  if (isOther && id === 'vault-remote') {
    await update($, adminForm, now => ({ ...now, family: isFamily }))
  }
  if (isOther && id === 'vault-create' && !(await read($, createForm)).isBegun) {
    // What the page says: a vault to be chosen, linked to nothing yet, with the conventions the router recommends.
    await update($, createForm, now => (now.isBegun ? now : { ...now, bind: false, languages: '', conventions: [] }))
    const known = await conventionIds($)
    // What was filled in meanwhile stays.
    await update($, createForm, now => (now.isBegun ? now : { ...now, conventions: FIRST_CONVENTIONS.filter(one => known.includes(one)) }))
  }
  // Filled in the former console, it keeps what was chosen there: languages whose convention was unticked are none.
  if (isOther && id === 'vault-create') {
    await update($, createForm, now => (now.conventions.includes('languages') ? now : { ...now, languages: '' }))
  }
  if (id === 'updates' && !(await read($, updateState))?.latest) {
    void checkUpdate($).catch(() => undefined)
  }
  // What the tab just left was still asking for, one vault after the other, is asked no more.
  memoryOtherReads += 1
  // What another window may have changed since is asked again where it is shown.
  if (id !== 'main') {
    void readMemorySettings($).catch(() => undefined)
  }
}

type MemoryFacts = ReturnType<typeof memoryFacts>

// One change pressed in the memory pane. What it was drawn on goes with it: the
// router refuses the write if the binding, or the mode in force, is no longer
// that one, and here nothing is sent again by itself. Where it widens what
// Claude may do, the tile asks first, and only a press on yes sends it.
async function pressMemoryChange($: EngineInterface, change: PanelChange, facts: MemoryFacts, shown: NonNullable<MemoryDoing['shown']>) {
  if (!facts.controls || !isOffered(change, { project: facts.project, controls: facts.controls, conventions: facts.conventions })) {
    return
  }
  memorySayers += 1
  const keep = { page: change.action === 'primary' ? ('primary' as const) : null }
  // Where the page says what the change does and has its own button to confirm it, no other question follows.
  if (isAskedApart(change, facts.project, facts.controls) && questionOf(change, facts.project, t, { controls: facts.controls })) {
    // Two presses before the next drawing: the first one asked, and its question stays.
    let isMine = false
    await update($, memoryDoing, now => {
      isMine = !now?.isSent && !now?.asking

      return isMine ? { ...now, asking: change, shown, ended: null, detail: null, made: null } : now
    })
    if (isMine) {
      // Read from its first line.
      await update($, memoryTop, () => 0)
    }

    return
  }
  await sendMemoryChange($, change, shown, keep.page)
}

// The question the press was made under: another one may have taken its place since.
const sameQuestion = (a: MemoryDoing | null, b: MemoryDoing | null) => JSON.stringify([a?.asking, a?.shown]) === JSON.stringify([b?.asking, b?.shown])

async function answerMemoryQuestion($: EngineInterface, answer: boolean | 'other', drawn: MemoryDoing | null) {
  if (!drawn?.asking || !drawn.shown) {
    return
  }
  // Taken off before anything is sent: a second press finds no question.
  let isTaken = false
  await update($, memoryDoing, was => {
    isTaken = sameQuestion(was, drawn)

    return isTaken ? { ...was, asking: null, shown: null, ended: answer ? null : 'declined' } : was
  })
  if (isTaken) {
    await update($, memoryTop, () => 0)
  }
  if (answer && isTaken) {
    await sendMemoryChange($, agreedTo(drawn.asking as PanelChange, answer === 'other'), drawn.shown, null)
  }
}

// Before each reading a change makes: the vault it is for is in use here still, the family's state asked again. Null: not known.
async function isUsedStill($: EngineInterface, vault: string, isOther: boolean, wasFamily: boolean): Promise<boolean | null> {
  await readFamily($)
  const snap = await read($, snapshot)

  return snap && isConventionsPageUsed($, snap, isOther ? vault : null, isOther ? null : vault, wasFamily)
}

// The right the router writes with in this vault, asked now and for this alone; null: not said; undefined: no longer in
// use here. Nothing holds back the family's vault where it is not linked.
async function tierNow($: EngineInterface, vault: string, isOther: boolean, wasFamily: boolean) {
  const snap = toSnapshot(JSON.parse(await withTimeout($, call($, 'list_vaults', { detail: 'full' }))) as ListVaults, 0)
  // By the same rule as the page's, on this answer: the one on screen may be older.
  if ((await isConventionsPageUsed($, snap, isOther ? vault : null, isOther ? null : vault, wasFamily)) !== true) {
    return undefined
  }
  if (!isOther) {
    return snap.primaryMode ?? null
  }
  const one = (snap.secondaries ?? []).find(v => v.name === vault)

  return one ? tierInForce(await panelSettingsCli($, ['status']).catch(() => null), one) : 'writable'
}

// The convention still stands as it was drawn, in the file the installer writes
// in: the rules may have moved to another one since, minutes ago.
async function isConventionAsDrawn($: EngineInterface, change: PanelChange, vault: string, isOther: boolean, wasFamily: boolean) {
  if ((await isUsedStill($, vault, isOther, wasFamily)) !== true) {
    return false
  }
  // Its own answer, never what an earlier reading left: overtaken, it proves nothing.
  const now = isOther ? await readOtherConventions($, vault) : await readConventions($, vault)
  const items = now?.vault === vault && !now.doubt ? now.items : []
  const isSame = turnedBy(change as Parameters<typeof turnedBy>[0]).every(one => items.some(c => c.id === one.id && c.installed !== one.isOn))

  // And that vault is still the one on screen, now that the answer is here, and still in use: by the same rule, asked again.
  const isUsed = (await isUsedStill($, vault, isOther, wasFamily)) === true

  return isSame && isUsed
}

// What a question about the family vault, or one opened to all, rests on, and which vault was the family's.
const familySeen = (fam: FamilyAccess | null) => (fam ? JSON.stringify([fam.familyVault, fam.allowWorkspaceActivation, fam.seal ?? '']) : '')
// The script read this workspace's links as they are, the router as they were: what is drawn is the older of the two.
const isFamilyAhead = (fam: FamilyAccess | null, snap: Snapshot | null) => snap?.isBindingBehind === true
  // No digest is given of links that may not all be named: their primary and the limit they save are what the question shows of them.
  || Boolean(fam && snap?.hiddenLink === 'secondary' && ((fam.isLimitedHere !== undefined && fam.isLimitedHere !== snap.isLocked)
    || (fam.primaryHere !== undefined && fam.primaryHere !== (snap.primary?.name ?? null))))
  // A primary that may be named, where none could: it is another.
  || Boolean(fam?.primaryHere && snap?.hiddenLink === 'primary')
  || Boolean(fam?.binding && snap?.entryDigest && fam.binding !== snap.entryDigest)
// The links the router was last asked again for: once for each, whatever it answers.
let askedAgainFor: string | null = null
let behindFor: string | null = null
const familyOfSeen = (seen: string) => (seen ? ((JSON.parse(seen) as [string | null])[0] ?? '') : '')
// This vault has become the family's, or is no longer: what was asked about it spoke of the other. Not known, then or now: no.
const hasChangedFamily = (then: string | undefined, now: string, vault: string) => Boolean(then) && now !== '' && (familyOfSeen(then!) === vault) !== (familyOfSeen(now) === vault)

// Opens one closed vault of this machine, by the id under which Obsidian lists
// that very folder. Its list is read again: it may have forgotten the folder,
// or know it by another id, since the button was drawn. False: not listed.
async function openListed($: EngineInterface, row: VaultRow): Promise<boolean> {
  const id = row.type !== 'remote' && row.path && !row.isPathGuessed ? (await obsidianFolders($))?.exact.get(folderPath(row.path)) : undefined
  if (!id) {
    return false
  }
  await openInObsidian($, { ...row, obsidianId: id })

  return true
}

// What the person's own scripts and this session do, without the router: how it ended, and why where it failed.
async function doMemoryHere($: EngineInterface, change: PanelChange, shown: NonNullable<MemoryDoing['shown']>): Promise<{ ended: string; detail?: string | null; of?: string } | null> {
  // The vault pane's actions say a failure in its own line: read there, right after.
  const told = async (done: string) => {
    const why = await read($, failure)

    return why === null ? { ended: done } : { ended: 'failed', detail: why }
  }
  if (change.action === 'open') {
    const row = vaultRow(await read($, snapshot), change.value)
    await update($, failure, () => null)
    if (!row || !(await openListed($, row))) {
      return { ended: 'stale' }
    }

    return { ...(await told('opening')), of: change.value }
  }
  if (change.action === 'hook') {
    await update($, failure, () => null)
    // All of them by one write, or none; what was not written stays to be saved.
    if (!(await setHooks($, turnedBy(change), true, shown.folder))) {
      return { ended: 'stale' }
    }
    const end = await told('done')
    if (end.ended === 'done') {
      await update($, memoryDoing, now => ({ ...now, drafts: savedFrom(now?.drafts, change, shown.primary, shown.drafts) }))
    }

    return end
  }
  if (change.action === 'count' || change.action === 'family-tab' || change.action === 'favourite' || change.action === 'describe') {
    const asked = change.action === 'count' ? Object.entries(figuresOf(change)).map(([place, count]) => `${place}:${count}`).join(',') : null
    const counted = shown.saved?.counts
    const before = asked && counted ? Object.keys(figuresOf(change)).map(place => `${place}:${counted[place]}`).join(',') : null
    const described = change.action === 'describe' ? (change.vault ?? shown.primary) : null
    const was = shown.saved?.description ?? ''
    const markOf = (name: string) => (markFor(shown.marks, name) ? ['--vault-mark', markFor(shown.marks, name)!] : [])
    // Words that begin as an option does are given in one piece with theirs.
    const saying = (name: string, said: string) => (said.startsWith('--') ? [`${name}=${said}`] : [name, said])
    const args = asked ? ['count', '--most', asked, ...(before ? ['--was', before] : [])] : described ? ['describe', ...saying('--vault', described), ...saying('--text', change.value), ...saying('--was', was), ...markOf(described)] : change.action === 'favourite' ? ['favourite', ...saying('--vault', change.value), change.isOn ? '--on' : '--off', ...markOf(change.value)] : ['family-tab', change.value === 'hidden' ? '--hidden' : '--shown']
    panelSettingReads += 1
    const mine = panelSettingReads
    try {
      const found = await panelSettingsCli($, args)
      if (!found) {
        await readPanelSettings($)

        return { ended: 'stale' }
      }
      await update($, panelSettings, now => (mine === panelSettingReads ? found : now))
      if (asked) {
        await update($, memoryDoing, now => ({ ...now, drafts: savedFrom(now?.drafts, change, shown.primary, shown.drafts) }))
      }

      return { ended: 'done' }
    } catch (err) {
      return { ended: 'failed', detail: message(err) }
    }
  }
  if (change.action === 'open-vault') {
    const fam = await read($, familyAccess)
    if (!fam || fam.invalid || familySeen(fam) !== shown.family) {
      return { ended: 'stale' }
    }
    await update($, failure, () => null)
    // The script judges the name again, under the config's lock: registered, and no name of the family vault.
    // All of them by one write, or none.
    const turned = turnedBy(change)
    const names = (isOn: boolean) => turned.filter(one => one.isOn === isOn).map(one => one.id)
    const which = turned.length > 1 ? ['--vaults', JSON.stringify({ on: names(true), off: names(false) })] : ['--vault', change.value, change.isOn ? '--on' : '--off']
    const outcome = await setFamily($, fam, ['open', ...which, ...sealed(fam)], () => t('memory.change.done'))
    if (outcome === 'done') {
      await update($, memoryDoing, now => ({ ...now, drafts: savedFrom(now?.drafts, change, shown.primary, shown.drafts) }))
    }
    background($)
    readSoon($)

    return familyEnded($, outcome)
  }
  if (change.action === 'family' || change.action === 'family-vault') {
    const fam = await read($, familyAccess)
    // The yes was given about that family vault, under that general switch.
    if (!fam || familySeen(fam) !== shown.family) {
      return { ended: 'stale' }
    }
    const outcome = await changeFamily($, fam, change)
    background($)
    readSoon($)

    return typeof outcome === 'object' ? outcome : familyEnded($, outcome)
  }

  return null
}

// How the script's write ended. Moved since the question, under the config's lock too: asked again, not a failure.
async function familyEnded($: EngineInterface, outcome: FamilyOutcome): Promise<{ ended: string; detail?: string | null }> {
  if (outcome === 'done') {
    return { ended: 'done' }
  }
  const detail = await read($, failure)
  if (outcome === 'refused' && /changed since this was shown/.test(detail ?? '')) {
    await update($, failure, () => null)

    return { ended: 'stale' }
  }

  return { ended: outcome === 'unknown' ? 'unsure' : 'failed', detail }
}

async function changeFamily($: EngineInterface, fam: FamilyAccess, change: PanelChange): Promise<FamilyOutcome | { ended: string; detail: string }> {
  await update($, failure, () => null)
  if (change.action === 'family-vault') {
    return setFamily($, fam, ['family', '--vault', change.value, ...(change.isActive ? ['--activate'] : []), ...expecting(fam), ...sealed(fam)], () => t('memory.change.done'))
  }
  if (change.value === 'off') {
    return setFamily($, fam, ['activate', '--off', ...expecting(fam), ...sealed(fam)], () => t('memory.change.done'))
  }
  // The general switch gives the vault back to every workspace that had asked for it: not a thing to do here without saying so.
  if (!fam.allowWorkspaceActivation && (fam.activeWorkspaceCount ?? 0) > (fam.savedHere ? 1 : 0)) {
    return { ended: 'failed', detail: t('memory.family.switchOff') }
  }

  // Both by one write, or neither; the script looks at the other workspaces again, under the config's lock.
  return setFamily($, fam, ['activate', '--on', ...(fam.allowWorkspaceActivation ? [] : ['--with-option']), ...expecting(fam), ...sealed(fam)], () => t('memory.change.done'))
}

// One secondary's row changed, wherever it is drawn.
const withTier = (snap: Snapshot, name: string, mode: SecondaryMode): Snapshot => {
  const set = (rows: Secondary[]) => rows.map(v => (v.name === name ? { ...v, mode } : v))

  return { ...snap, secondaries: set(snap.secondaries), paused: set(snap.paused ?? []) }
}

// A secondary set aside, or back in use, with its rights.
const withPause = (snap: Snapshot, name: string, isPaused: boolean): Snapshot => {
  const rows = [...snap.secondaries, ...(snap.paused ?? [])]
  const one = rows.find(v => v.name === name)
  if (!one) {
    return snap
  }
  const without = (some: Secondary[]) => some.filter(v => v.name !== name)

  return {
    ...snap,
    secondaries: isPaused ? without(snap.secondaries) : [...without(snap.secondaries), one],
    paused: isPaused ? [...without(snap.paused ?? []), one] : without(snap.paused ?? []),
  }
}

// What the router is asked for a change of the vaults linked here. `once` refuses to build the write again on an entry nobody saw.
function linkWrite(change: PanelChange, shown: NonNullable<MemoryDoing['shown']>, once: (args: Record<string, unknown>) => (fresh: boolean) => Record<string, unknown>) {
  const bind = (vault: string, also: string[], shows?: (snap: Snapshot) => Snapshot, more: Record<string, unknown> = {}) => ({
    tool: 'confirm_workspace_binding',
    args: once({ vault, also, ifBindingDigest: shown.digest, ifNoOtherSpellings: true, ...(shown.marks ? { ifVaultMarks: shown.marks } : {}), ...more, open: false, [FROM_VAULT_PANEL]: true }),
    shows,
  })
  // Asked about as ordinary vaults: one that became the family's meanwhile is neither linked nor unlinked.
  const NOT_FAMILY = { ifNotFamily: true }
  const names = change.action === 'add' || change.action === 'remove' ? namesIn(change) : []
  const readOnly = names.filter(n => shown.readOnly?.includes(n))
  switch (change.action) {
    case 'rights':
      return { tool: 'set_secondary_vault_mode', args: once({ vault: change.vault, mode: change.value, ifTier: change.value, ifBindingDigest: shown.digest }), shows: (snap: Snapshot) => withTier(snap, change.vault ?? '', change.value) }
    case 'pause':
      return { tool: 'set_secondary_vault_mode', args: once({ vault: change.value, paused: change.isOn, ...(shown.right ? { ifTier: shown.right } : {}), ifBindingDigest: shown.digest }), shows: (snap: Snapshot) => withPause(snap, change.value, change.isOn) }
    case 'add':
      return bind(shown.primary, [...shown.also.filter(n => !names.includes(n)), ...names], snap => ({
        ...snap,
        available: snap.available.filter(v => !names.includes(v.name)),
        secondaries: [...snap.secondaries, ...snap.available.filter(v => names.includes(v.name)).map(v => ({ ...v, mode: readOnly.includes(v.name) ? ('locked' as const) : ('soft' as const) }))],
        // The rights the question spoke of, or nothing is linked.
      }), { ...NOT_FAMILY, ...(readOnly.length === names.length ? { ifAddedTier: 'locked' } : { ifAddedTier: 'soft', ...(readOnly.length > 0 ? { ifAddedReadOnly: readOnly } : {}) }) })
    case 'remove':
      return bind(shown.primary, shown.also.filter(n => !names.includes(n)), snap => ({
        ...snap, secondaries: snap.secondaries.filter(v => !names.includes(v.name)), paused: (snap.paused ?? []).filter(v => !names.includes(v.name)),
      }), NOT_FAMILY)
    case 'reach':
      return change.value === 'primary'
        ? { tool: 'lock_vault', args: once({ vault: shown.primary, persist: true, ifBindingDigest: shown.digest }), shows: (snap: Snapshot) => ({ ...snap, isLocked: true, lockedTo: shown.primary }) }
        : { tool: 'unlock_vaults', args: once({ persist: true, ifBindingDigest: shown.digest }), shows: (snap: Snapshot) => ({ ...snap, isLocked: false, lockedTo: null }) }
    case 'search':
      return { tool: 'set_search_scope_mode', args: once({ mode: change.value, ifBindingDigest: shown.digest, [FROM_VAULT_PANEL]: true }), shows: (snap: Snapshot) => ({ ...snap, searchScope: change.value }) }
    default:
      // The former primary is an added secondary: with the rights the question spoke of, or nothing is changed.
      return bind(change.value, [...('keepOld' in change && change.keepOld && shown.primary ? [shown.primary] : []), ...shown.also].filter(n => n !== change.value), undefined, { ...NOT_FAMILY, primaryMode: shown.becomes ?? 'soft', ...(shown.beside ? { ifAddedTier: shown.beside } : {}) })
  }
}

async function sendMemoryChange($: EngineInterface, change: PanelChange, asked: NonNullable<MemoryDoing['shown']>, page: MemoryDoing['page']) {
  // What was not saved yet as it was sent: done, none of it stays but what is turned meanwhile.
  const shown = { ...asked, drafts: (await read($, memoryDoing))?.drafts }
  const epoch = memoryEpoch
  const other = 'vault' in change && change.vault ? change.vault : null
  // The page it was pressed on stays, but for a list that has just been used.
  const stay = (now: MemoryDoing | null): MemoryDoing => ({ page: now?.isLeft ? null : (now?.page ?? page), vault: now?.vault, who: now?.who, tier: now?.tier, mode: now?.mode, pick: now?.pick, keepOld: now?.keepOld, typed: now?.typed, made: now?.made, picks: now?.picks, find: now?.find, place: now?.place, isStarred: now?.isStarred, list: now?.list, isOnly: now?.isOnly, first: now?.first, isMissing: now?.isMissing, drafts: now?.drafts, card: now?.isLeft ? null : now?.card, link: now?.isLeft ? null : now?.link })
  const made = madeIn(change, await read($, memoryTab), shown.primary)
  // An older router gives no marks: what it shows may be another vault than the one the settings now name.
  if (['favourite', 'describe'].includes(change.action) && !(await read($, snapshot))?.marks) {
    await update($, memoryDoing, now => ({ ...stay(now), ended: 'failed', detail: t('memory.change.olderRouter') }))

    return
  }
  if (['open', 'hook', 'count', 'family-tab', 'favourite', 'describe', 'family', 'family-vault', 'open-vault'].includes(change.action)) {
    await update($, memoryDoing, now => ({ ...stay(now), isSent: true, made }))
    const ended = await doMemoryHere($, change, shown).catch(err => ({ ended: 'failed', detail: message(err) }))
    if (epoch === memoryEpoch) {
      await update($, memoryDoing, now => ({ ...stay(now), ...(['family-vault', 'describe'].includes(change.action) && ended?.ended === 'done' ? { page: null, pick: null, link: null } : {}), ...ended,
        // The star itself says it.
        ...(change.action === 'favourite' && ended?.ended === 'done' ? { ended: null } : {}) }))
    }

    return
  }
  // The app keeps the router it started before an update: an older one would link the vault and say nothing of the rights it left out.
  if (change.action === 'primary' && !(await read($, snapshot))?.routerKnows?.includes('primaryMode')) {
    await update($, memoryDoing, now => ({ ...stay(now), ended: 'failed', detail: t('memory.change.oldRouter') }))

    return
  }
  let hasMoved = false
  let why: string | null = null
  // An end the other applications have words for: said as they say it.
  let known: string | null = null
  // The binding moved: `act` would build the write again on what it has become, which nobody saw.
  const once = (args: Record<string, unknown>) => (fresh: boolean) => {
    if (fresh) {
      hasMoved = true
      throw new Error(t('memory.change.stale'))
    }

    return args
  }
  const entry = { ifBindingDigest: shown.digest }
  const turned = change.action === 'convention' ? turnedBy(change) : []
  const turnedOn = turned.filter(one => one.isOn).map(one => one.id)
  const turnedOff = turned.filter(one => !one.isOn).map(one => one.id)
  const what =
    change.action === 'rights' && !other
      ? {
          tool: 'set_primary_vault_mode',
          args: once({ vault: shown.primary, mode: change.value, ...entry }),
          shows: (snap: Snapshot) => ({ ...snap, primaryMode: change.value }),
        }
      : change.action === 'enrichment'
        ? {
            tool: 'set_auto_enrich_mode',
            args: once({ mode: change.value, persist: true, ifMode: shown.mode }),
            shows: (snap: Snapshot) => ({ ...snap, autoEnrichMode: change.value }),
          }
        : change.action === 'convention'
          ? {
              tool: 'install_conventions',
              args: once({
                vault: other ?? shown.primary,
                ids: turnedOn,
                ...(turnedOff.length > 0 ? { remove: turnedOff } : {}),
                // Written on request only: the tile has just asked, and the person pressed yes.
                ...(shown.tier === 'soft' ? { confirmSecondaryWrite: true } : {}),
              }),
            }
          : linkWrite(change, shown, once)
  await update($, memoryDoing, now => ({ ...stay(now), isSent: true, made }))
  // Every other write carries its own condition, which the router checks under the lock it writes with.
  // The family's as drawn, or as known now: held to the end of the change.
  const target = other ?? shown.primary
  const wasFamily = familyOfSeen(shown.family) === target || isFamilyName(await read($, familyAccess), target)
  // And the right the question spoke of is the one in force, whatever the panel has read since.
  const isAsDrawn = change.action !== 'convention' || ((await isConventionAsDrawn($, change, target, other !== null, wasFamily))
    && !hasChangedFamily(shown.family, familySeen(await read($, familyAccess)), target)
    && (await tierNow($, target, other !== null, wasFamily).catch(() => undefined)) === (shown.tier ?? null))
  // And the name still stands for the vault it was drawn on, as just read again.
  const isReplaced = Object.entries(shown.marks ?? {}).some(([name, mark]) => (stoodFor.get(name) ?? mark) !== mark)
  const isSame = isAsDrawn && !(change.action === 'convention' && isReplaced)
  hasMoved = !isSame
  const outcome = !isSame ? 'failed' : await act($, {
    doing: t('memory.change.sent'),
    done: null,
    ...what,
    // The mode applies to this session even where its file could not be written: that half is said.
    answer: text => {
      if (change.action === 'enrichment' && (JSON.parse(text) as { persisted?: boolean }).persisted === false) {
        why = t('memory.enrich.notKept')
      }
      if (change.action === 'convention') {
        confirmConventions(text, turnedOn, turnedOff)
        // Somebody else did it since it was drawn: not this change.
        if ((JSON.parse(text) as { written?: boolean }).written === false) {
          hasMoved = true
          throw new Error(t('memory.change.stale'))
        }
      }
      const said = JSON.parse(text) as { pausedInForceHere?: unknown; persisted?: unknown; overriddenBy?: unknown }
      if (change.action === 'rights' && said.overriddenBy) {
        why = t('memory.rights.overridden')
        // Set since they were read: no right is shown from them until they are read again, below.
        panelSettingReads += 1
        void update($, panelSettings, () => null)
      }
      if (change.action === 'pause' && typeof said.pausedInForceHere === 'boolean' && said.pausedInForceHere !== change.isOn) {
        why = t('action.pauseNotHere', { name: change.value })
      }
      if (change.action === 'reach' && change.value === 'primary' && said.persisted === false) {
        why = t('memory.reach.notKept')
      }
      if (change.action === 'reach' && change.value === 'linked' && said.persisted === false) {
        why = t('memory.reach.comesBack')
      }
    },
    isCurrent: () => epoch === memoryEpoch,
    failed: reason => {
      hasMoved ||= /mode moved meanwhile|several spellings/.test(reason) || reason === t('error.spellings')
      if (change.action === 'convention') {
        // Without an answer, the vault may have been written all the same.
        known = /compare-and-swap route/.test(reason) && /answered HTTP 404/.test(reason) ? 'no-bridge' : /holds more than one copy of/.test(reason) ? 'twice' : /timed out|did not answer/i.test(reason) || reason === t('config.conventions.notVerified') ? 'unsure' : null
      }
      why = reason
    },
  })
  if (epoch !== memoryEpoch) {
    return
  }
  if (change.action === 'rights' && other && outcome !== 'busy') {
    await readPanelSettings($)
    if (epoch !== memoryEpoch) {
      return
    }
  }
  // Which vault is the family's is not known: that is why, and not a rule that moved.
  if (!isAsDrawn && server === SERVERS[0] && (await read($, familyAccess)) === null) {
    hasMoved = false
    why = (await read($, readFailures))?.family ?? null
  }
  let isCut = false
  if (change.action === 'convention' && isSame && outcome !== 'busy') {
    isCut = (await isUsedStill($, target, other !== null, wasFamily)) !== true
    if (epoch !== memoryEpoch) {
      return
    }
    const cutWhy = isCut ? (await read($, readFailures)).family : null
    // What the file holds now, whatever became of the change: read again before anything else can be pressed.
    // Not in use any more, or not known to be, or its page left since: how the change ended is said, and nothing is read.
    const isLeft = (await read($, memoryDoing))?.isLeft === true
    await (isCut || isLeft ? (other ? dropOtherConventions($, other, cutWhy) : dropConventions($, cutWhy)) : other ? readOtherConventions($, other) : readConventions($, target))
    if (epoch !== memoryEpoch) {
      return
    }
  }
  const ended = outcome === 'failed' && hasMoved ? 'stale' : outcome === 'failed' && known ? known : outcome === 'done' && why ? 'failed' : outcome
  await update($, memoryDoing, now => ({
    ...stay(now),
    tier: null,
    ...(outcome === 'done' && ['primary', 'rights', 'convention'].includes(change.action) || (change.action === 'convention' && isReplaced) ? { page: null, vault: null, card: null, link: null } : { page: now?.page }),
    // Kept for another try where it did not pass; what another window did meanwhile is no longer a draft by itself.
    drafts: outcome === 'done' ? savedFrom(now?.drafts, change, shown.primary, shown.drafts) : now?.drafts,
    of: !other && (change.action === 'rights' || change.action === 'convention') ? shown.primary : null,
    // Refused, the ticks stay for another try.
    picks: ended === 'done' ? leftTicked(now?.picks, change) : now?.picks,
    ended,
    detail: ended === 'failed' ? why : null,
  }))
  if (isCut) {
    // The page of a vault that is not used here any more closes. Not known: its reading is owed again.
    const doing = await read($, memoryDoing)
    if (conventionsAsked && doing?.page === 'conventions' && (doing.vault ?? null) === other) {
      conventionsAsked.isOwed = true
      conventionsAsked.wasFamily ||= wasFamily
    }
    await serveConventionsAsked($)
  }
}

// How long the AI has for one sentence.
const SENTENCE_MS = 40_000

// The AI's sentence about this vault, from the names of its latest pages and its home page.
async function sentenceFor($: EngineInterface, vault: string, over: string): Promise<{ ended: string; typed?: NonNullable<MemoryDoing['typed']>; detail?: string }> {
  let request: ReturnType<typeof describeRequest>
  // One limit for all the readings: the person waits for the AI after them.
  let isLate = false
  const late = $.clock.sleep(READ_TIMEOUT_MS).then(() => {
    isLate = true
    throw new Error(t('error.timeout'))
  })
  late.catch(() => undefined)
  const inTime = (work: Promise<string>) => Promise.race([work, late])
  try {
    const ask = (limit: number) => inTime(call($, 'read_recent_files', { vault, list: 'note-dates', limit }))
    // A router started before this version gives a hundred at most.
    const text = await ask(NOTES_LOOKED_AT).catch((err: unknown) => {
      if (!/limit must be/.test(message(err))) throw err

      return ask(100)
    })
    const said = JSON.parse(text) as { recent?: { status?: string; vault?: string; files?: { path: string }[] } }
    if (said.recent?.vault !== vault || said.recent.status !== 'found') {
      return { ended: said.recent?.status === 'unreachable' ? 'suggest-silent' : 'suggest-failed' }
    }
    const paths = (said.recent.files ?? []).map(f => f.path)
    let home: string | null = null
    for (const path of HOME_PAGES) {
      // Most vaults have one of them only. Without any, the names still say something.
      if (isLate) break
      const page = await inTime(call($, 'get_file', { vault, path })).then(text => (JSON.parse(text) as { content?: unknown }).content, (err: unknown) => {
        if (err instanceof Refused) throw err

        return null
      })
      if (typeof page === 'string' && isTelling(page)) {
        home = page
        break
      }
    }
    request = describeRequest({ vault, paths, home, language: await read($, language) })
  } catch (err) {
    return err instanceof Refused ? { ended: 'suggest-failed', detail: err.message } : { ended: 'suggest-silent' }
  }
  if (!request) {
    return { ended: 'suggest-empty' }
  }
  const answer = await $.model.complete({ model: 'haiku', system: request.instructions, prompt: request.input, maxTokens: 300, timeoutMs: SENTENCE_MS })
  const sentence = answer.isAnswered ? proposedIn(answer.text) : ''

  return sentence ? { ended: 'suggested', typed: { vault, said: sentence, over } } : { ended: 'suggest-failed' }
}

// Only when the person presses the button. It fills the field: saving it is another press.
async function suggestDescription($: EngineInterface, vault: string, saved: string) {
  const was = await read($, memoryDoing)
  if (was?.isSent || was?.isSuggesting || was?.page !== 'describe') {
    return
  }
  const epoch = memoryEpoch
  memorySuggestions += 1
  const mine = memorySuggestions
  // An opening that ends late says nothing over this.
  memorySayers += 1
  const tab = await read($, memoryTab)
  // What is typed and not saved stays if the AI proposes nothing.
  const draft = await read($, memoryDraft)
  const typed = draft?.of === JSON.stringify([vault, was.typed?.vault === vault && was.typed.over === saved ? was.typed.said : saved, saved]) ? { vault, said: draft.said, over: saved } : was.typed
  await update($, memoryDraft, () => null)
  await update($, memoryChanged, () => null)
  await update($, memoryDoing, now => ({ ...now, typed, isSuggesting: true, ended: null, detail: null, made: { tab, vault } }))
  let said: Awaited<ReturnType<typeof sentenceFor>> = await sentenceFor($, vault, saved).catch(() => ({ ended: 'suggest-failed' }))
  // Another text was saved meanwhile: that one is in the field, not the sentence.
  const savedNow = (await read($, panelSettings))?.library?.books.find(b => b.name === vault)?.description ?? saved
  if (said.ended === 'suggested' && savedNow !== saved) {
    said = { ended: 'stale' }
  }
  // The primary's page names no vault: another one may have taken its place.
  const isStillIt = (was.vault ?? null) !== null || (await read($, snapshot))?.primary?.name === vault
  if (epoch === memoryEpoch && mine === memorySuggestions) {
    // Left since, that page has nothing under way any more, and nothing is said in another.
    await update($, memoryDoing, now => (now?.isSuggesting ? (isStillIt ? { ...now, ...said, isSuggesting: false } : null) : now))
  }
}

// A web page asked for in the memory pane. Where it did not open, that pane says it itself, with the address to copy:
// what the vault pane says of a failure is not seen here.
async function openFromMemory($: EngineInterface, url: string, place: string | null) {
  const id = (memoryLinks += 1)
  // Kept with the page in sight: left, whatever comes is for nobody.
  await update($, memoryDoing, now => ({ ...now, link: { id, place } }))
  const isOpened = (await isFarFromScreen($)) ? await handedOver($, url) : (await launch($, url)) === null
  await update($, memoryDoing, now => (now?.link?.id === id ? { ...now, link: isOpened ? null : { id, place, url, ended: 'not-opened' as const } } : now))
}

// What the memory pane's own forms do: through the functions of the vault pane, which say a failure in its line.
async function runFromMemory($: EngineInterface, action: 'create' | 'register' | 'registerFamily' | 'unregister', vault: string, run: () => Promise<boolean>) {
  const epoch = memoryEpoch
  const tab = await read($, memoryTab)
  let isMine = false
  await update($, memoryDoing, now => {
    isMine = !now?.isSent

    return isMine ? { ...now, isSent: true, ended: null, detail: null, made: { tab, vault, action } } : now
  })
  if (!isMine) {
    return
  }
  memorySayers += 1
  await update($, failure, () => null)
  const isDone = await run().catch(async err => {
    await update($, failure, () => message(err))

    return false
  })
  const why = await read($, failure)
  // Each name is in quotes, and may hold a parenthesis.
  const [, linked = null, others = ''] = /still bound to \d+ workspace\(s\) \((".+")(, …)?\)/.exec(why ?? '') ?? []
  const links = linked && `${linked}${others}`
  const said = links ? t('memory.form.stillLinked', { workspaces: links.replaceAll('"', '') }) : /several registered vaults are named/.test(why ?? '') ? t('memory.form.twins') : why
  if (epoch === memoryEpoch) {
    await update($, memoryDoing, now => ({
      // Done, the page starts again; left meanwhile, it says so where the person is.
      ...(now?.drafts ? { drafts: now.drafts } : {}), ...(isDone ? {} : { find: now?.find, list: now?.list, pick: now?.pick, isFolded: now?.isFolded }), made: now?.made,
      ended: isDone ? 'done' : why === null ? 'stale' : 'failed',
      ...(why !== null ? { detail: said } : {}),
    }))
  }
}

const TYPED_NAME = /^[^\\/:*?"<>|\p{Cc}]{1,80}$/u
// The name typed for a vault, or why it cannot be one.
async function nameProblem($: EngineInterface, said: string) {
  const name = said.trim()
  if (!TYPED_NAME.test(name) || /^\.+$/.test(name) || name.endsWith('.')) {
    return t('memory.form.badName')
  }
  const snap = await read($, snapshot)
  const taken = [snap?.primary, ...(snap?.secondaries ?? []), ...(snap?.paused ?? []), ...(snap?.available ?? []), ...(snap?.turnedOff ?? [])]

  return taken.some(v => v?.name.toLowerCase() === name.toLowerCase()) ? t('memory.form.takenName') : null
}

async function createFromMemory($: EngineInterface) {
  const form = await read($, createForm)
  const problem = (await nameProblem($, form.name)) ?? (form.languages.trim() && !languagesOf(form.languages) ? t('create.invalidLanguages') : null)
  await update($, memoryProblem, () => problem)
  if (problem) {
    return
  }
  const ready = { ...form, conventions: form.conventions.filter(id => id !== 'languages' || form.languages.trim()) }
  await runFromMemory($, 'create', form.name.trim(), async () => {
    await createVault($, (await read($, snapshot))?.defaultRoot, ready)

    return (await read($, createdVault)) !== null
  })
}

// An IPv4 address that the parser of URLs turned into another one.
const isOtherIpv4 = (written: string, kept: string) => /^\d+(\.\d+){3}$/.test(kept) && written !== kept

// The address as one line: the form keeps its parts, and its own checks judge them (`formProblem`).
function addressParts(said: string): Pick<AdminForm, 'host' | 'port' | 'scheme' | 'kind'> | null {
  const text = said.trim()
  try {
    const url = new URL(text.includes('://') ? text : `https://${text}`)
    const scheme = url.protocol.slice(0, -1)
    if ((scheme !== 'https' && scheme !== 'http') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      return null
    }
    // 010 is read as 8: an address is used as it is written, or not at all.
    // Nor is a port begun and not written « the usual one »: what the parser would mend is refused.
    const [, written] = /^(?:https?:\/\/)?(\[[\da-f:.]+\]|[^\s:/?#@\\[\]]+)(?::\d+)?\/?$/i.exec(text) ?? []
    if (!written || isOtherIpv4(written, url.hostname)) {
      return null
    }

    return { host: url.hostname, port: url.port || (scheme === 'https' ? '443' : '80'), scheme, kind: isLoopbackHost(url.hostname) ? 'local' : 'remote' }
  } catch {
    return null
  }
}

// `fam`: the family's settings the form was drawn on.
async function registerFromMemory($: EngineInterface, fam: FamilyAccess | null) {
  const page = keyPages
  const typed = await read($, adminForm)
  const parts = addressParts(typed.address ?? '')
  // What the other console's form holds of it was accepted for another address.
  const form = { ...typed, ...parts, ...(parts?.kind === 'local' ? { uiPort: '' } : {}), acceptSelfSigned: typed.acceptedFor != null && typed.acceptedFor === typed.address }
  const problem = (await nameProblem($, form.name)) ?? (parts ? formProblem(form) : t('memory.form.badAddress'))
  // Left while it was looked at: nothing is sent, and the key does not come back.
  if (page !== keyPages) {
    return
  }
  await update($, memoryProblem, () => problem)
  if (problem) {
    return
  }
  await runFromMemory($, form.family ? 'registerFamily' : 'register', form.name.trim(), async () => (await registerVault($, fam, { form, isStill: () => page === keyPages })) === 'done')
}

// What a press of the memory pane asks, as the shared description says it.
async function doInMemory($: EngineInterface, what: Do, facts: MemoryFacts, shownFor: (change?: PanelChange) => NonNullable<MemoryDoing['shown']>, place: string | null) {
  if ('change' in what) {
    await pressMemoryChange($, what.change, facts, shownFor(what.change))
  } else if ('tick' in what) {
    // On what is ticked now, not when it was drawn: two quick presses both count.
    await update($, memoryDoing, now => (now?.isSent || now?.asking ? now : { ...now, picks: ticked(now?.picks, what.side, what.tick), lack: null, ended: null }))
  } else if ('move' in what) {
    const now = await read($, memoryDoing)
    if (now?.isSent || now?.asking) {
      return
    }
    const change = facts.controls ? movedBy(what.move, { project: facts.project, controls: facts.controls }, now ?? {}) : null
    await update($, memoryDoing, was => ({ ...was, lack: change ? null : what.move, ended: null }))
    if (change) {
      await pressMemoryChange($, change, facts, shownFor(change))
    }
  } else if ('tab' in what) {
    await showMemoryTab($, what.tab, what.isFamily)
  } else if ('conventions' in what) {
    await showMemoryPage($, 'conventions', what.conventions)
  } else if ('show' in what) {
    let was: MemoryDoing | null = null
    let isHeld = false
    // Another name picked in a list leaves its page open, and what was asked from it.
    await update($, memoryDoing, now => {
      was = now
      // `asking`: a card unfolded, pressed before the question of another one was drawn.
      isHeld = Boolean(now?.isSent || now?.isSuggesting || (now?.asking && what.show.card))

      // A card is unfolded in the page where a guide did not open: its address stays there to be copied, as from one page of cards to the next.
      return isHeld ? now : { ...(shownAfter(now, what.show) as MemoryDoing), ...('pick' in what.show || what.show.card ? { link: now?.link } : {}) }
    })
    if (isHeld) {
      return
    }
    // As a page opened: an opening that ends late says nothing in it.
    memorySayers += 1
    await update($, memoryDraft, () => null)
    await update($, memoryChanged, () => null)
    const before = was as MemoryDoing | null
    if ((before?.page ?? null) !== (what.show.page ?? null) || (before?.who ?? null) !== (what.show.who ?? null) || what.show.card) {
      await update($, memoryTop, () => 0)
    }
  } else if ('step' in what) {
    // Another page of cards: a question is left, what was said stays.
    await update($, memoryDoing, now => (now?.isSent ? now : { ...now, asking: null, shown: null, card: what.step }))
    await update($, memoryTop, () => 0)
  } else if ('look' in what || 'turn' in what || 'draft' in what || 'fill' in what) {
    // On what it is now, not when it was drawn: two quick presses both count.
    await update($, memoryDoing, now => (now?.isSent ? now : (after(now, what) as MemoryDoing)))
    if ('draft' in what && what.isLeft) {
      conventionsAsked = null
      await update($, memoryTop, () => 0)
    }
  } else if ('read' in what) {
    await refreshOrRedial($)
  } else if ('suggest' in what) {
    await suggestDescription($, what.suggest, facts.controls?.library?.books.find(b => b.name === what.suggest)?.description ?? '')
  } else if ('open' in what) {
    const epoch = memoryEpoch
    const mine = (memorySayers += 1)
    const say = async (ended: { ended: string; detail?: string }) => {
      if (epoch === memoryEpoch && mine === memorySayers) {
        await update($, memoryDoing, now => ({ ...now, ...ended, made: { tab: 'secondary', vault: null } }))
      }
    }
    const snap = await read($, snapshot)
    // One by one, each as if its own button were pressed: the router's way of opening them all goes by the folder's name.
    const left: string[] = []
    let why: string | null = null
    // Those the button counts: the family vault, linked or not, has a tab of its own. Which one it is, is asked again.
    await readFamily($)
    const fam = await read($, familyAccess)
    if (!fam || fam.invalid) {
      await say({ ended: 'stale' })

      return
    }
    const isFamily = (name: string) => name === fam.familyVault || fam.familyNames?.includes(name) === true
    const counted = facts.project.status === 'known' ? facts.project.vaults.filter(v => v.role === 'secondary' && !v.family && !isFamily(v.name) && !v.paused && v.state === 'closed').map(v => v.name) : []
    for (const row of (snap?.secondaries ?? []).filter(v => counted.includes(v.name) && facts.controls?.openable?.includes(v.name))) {
      await update($, failure, () => null)
      if (!(await openListed($, row))) {
        left.push(row.name)
      }
      why = (await read($, failure)) ?? why
    }
    if (why !== null || left.length > 0) {
      const said = [why, left.length > 0 ? t('memory.open.unlisted', { names: left.join(', ') }) : null].filter(Boolean).join(' ')
      await say({ ended: 'failed', detail: said })
    }
  } else if ('link' in what) {
    await openFromMemory($, what.link, place)
  } else if ('guide' in what) {
    await openFromMemory($, GUIDE_URL, place)
  } else if ('console' in what) {
    // The vault pane holds the forms: opened on the one asked for.
    await (what.console === 'vaults' ? showView($, 'vaults') : showAdminSection($, what.console))
    await openPane($)
  }
}

// The desktop app's own server for a session's connectors, and its tool that
// dials a failed one again: what /mcp's Reconnect button does. `$.mcp.connect`
// cannot: it answers a failed server as it stands and never dials it.
const CONNECTORS = 'ccd_connectors'
const REDIAL_TOOL = 'reconnect_session_connector'
// How long after a redial each new read waits: a router is ready within a
// second or two, and the app may hold the dial until a running turn ends.
const REDIAL_WAITS_MS = [2_000, 4_000, 8_000, 16_000, 30_000]
// The session (its generation) a redial is under way for: a second press
// there starts no other, and a press in a later session is not held by it.
let redialingFor: number | null = null
// What Claude Code's permissions would have to allow for ↻ to redial.
const REDIAL_RULE = `mcp__${CONNECTORS}__${REDIAL_TOOL}`
// The app's or the engine's reason, short enough for one line of the pane.
const brief = (text: string) => {
  const line = text.trim().split('\n')[0] ?? ''

  return line.length > 200 ? `${line.slice(0, 200)}…` : line
}

// The person's own press on ↻. A read first; when it finds the router's server
// not connected, the app is asked to dial it again, and the read is tried
// again until it answers. Never from the ticker or the startup tries: only a
// press redials. (22:12 on 2026-12-15: three sessions started with the VPN
// down, the router's start timed out in each, and ↻ kept reading a server
// that was no longer there.)
async function refreshOrRedial($: EngineInterface) {
  const start = generation
  const work = refresh($)
  const mine = lastRefresh
  if (await work) {
    return
  }
  // A press whose read a newer one overtook wrote nothing, and decides
  // nothing: the failure on record is that other read's, not its own.
  if (mine !== lastRefresh) {
    return
  }
  // This press's own failure, in the engine's words: the pane may be showing
  // what an earlier redial had to say instead.
  const said = lastFailure
  if (start !== generation || redialingFor === start || !said || !NOT_CONNECTED.test(said)) {
    return
  }
  // The plugin's own server only: one declared by hand is the person's, and
  // dialing the plugin's would not bring it back.
  if (server && server !== SERVERS[0]) {
    return
  }
  const say = async (text: string) => {
    redialNote = text
    await update($, error, () => text)
  }
  redialingFor = start
  try {
    // Bounded like a read: an app that never answers must not hold ↻ for good.
    const late = $.clock.sleep(READ_TIMEOUT_MS).then(() => t('error.redialTimeout'))
    const asked = await Promise.race([
      $.mcp.call(CONNECTORS, REDIAL_TOOL, { server: SERVERS[0]! }).then(
        result => (result.isError ? result.content.map(block => block.text ?? '').join(' ') || REDIAL_TOOL : null),
        err => (err instanceof Error ? err.message : String(err)),
      ),
      late,
    ])
    if (start !== generation) {
      return
    }
    if (asked !== null) {
      // Claude Code's permissions refused the panel's call (auto mode does,
      // without a rule): the rule is named. Otherwise no such tool here (an
      // older app) or the app's own refusal: its reason is said.
      const refused = REFUSED.exec(asked)
      await say(
        refused
          ? t('error.redialRefused', {
              error: said,
              by: /auto mode/i.test(refused[1]!) ? t('refused.byAuto') : t('refused.byPermissions'),
              rule: REDIAL_RULE,
              server: SERVERS[0]!,
            })
          : t('error.redialUnavailable', { error: said, reason: brief(asked), server: SERVERS[0]! }),
      )

      return
    }
    for (const waitMs of REDIAL_WAITS_MS) {
      await say(t('error.redialing'))
      await $.clock.sleep(waitMs)
      if (start !== generation) {
        return
      }
      if (await refresh($)) {
        // Its own read answered; were a newer one to fail, the redial is
        // over all the same and has nothing left to say.
        redialNote = null

        return
      }
      if (start !== generation) {
        return
      }
      // The server is back and the read failed otherwise (a refusal, a router
      // error): that error is the one to show, and dialing again changes
      // nothing. A read the panel itself gave up on is not that: a server
      // being dialed holds the call, so the redial goes on.
      if (!lastFailure || (lastFailure !== t('error.timeout') && !NOT_CONNECTED.test(lastFailure))) {
        redialNote = null

        return
      }
    }
    await say(t('error.redialFailed', { server: SERVERS[0]! }))
  } finally {
    if (redialingFor === start) {
      redialingFor = null
    }
  }
}

// The digest, and the ask that the router also refuse when a hand edit added
// another spelling of this workspace since the entry was read: the digest
// does not cover those, and the write would collapse them all.
type Precondition = { ifBindingDigest?: string; ifNoOtherSpellings?: true }

// What one action needs: the words for while it runs and for when it is done,
// the router tool, its arguments — built from the binding as last known, or
// read afresh (`fresh`) — and how the pane may show the result at once.
type Action = {
  doing: string
  /** Null: nothing is said, the caller words the result itself. */
  done: string | null
  tool: string
  args: (fresh: boolean) => Promise<Record<string, unknown>> | Record<string, unknown>
  shows?: (snap: Snapshot) => Snapshot
  /** The router's answer, read before anything is drawn or said. */
  answer?: (text: string) => void
  /** False once the session the press belongs to is over: nothing more is
   *  sent, and an answer still on its way draws and says nothing. */
  isCurrent?: () => boolean
  /** Takes the reason of a failure in place of the pane's red line: for an
   *  action whose failure is an expected state the caller words itself. */
  failed?: (why: string) => void
}

const OVERTAKEN = new Error('overtaken')

// Runs one change against the router. The pane is locked only while the
// write is under way: it shows `doing`, then a toast says `done`, the change
// is drawn at once (`shows`), and the read-back runs behind — a second click
// does not wait for it. A refused change is kept in `failure`, which no
// refresh clears: only the next action does.
//
// A binding write is conditional (ifBindingDigest) and computed from the entry
// as last reported; when the router says it moved meanwhile, the action is
// rebuilt ONCE from a fresh read and sent again — the same intent, applied to
// the binding as it now stands.
// What happened: `busy` (another action held the pane, nothing was sent),
// `done`, or `failed` (the reason is in `failure`).
async function act($: EngineInterface, action: Action): Promise<'busy' | 'done' | 'failed'> {
  if (await read($, busy)) {
    return 'busy'
  }
  let outcome: 'done' | 'failed' = 'done'
  const held = await holdPane($, action.doing)
  await update($, failure, () => null)
  try {
    let text: string
    let isRetried = false
    // The arguments take a read: the session may have ended meanwhile.
    const send = async (fresh: boolean) => {
      const args = await action.args(fresh)
      if (action.isCurrent && !action.isCurrent()) {
        throw OVERTAKEN
      }

      return call($, action.tool, args)
    }
    try {
      text = await send(false)
    } catch (err) {
      if (err === OVERTAKEN || !STALE.test(message(err))) {
        throw err
      }
      // No fresh read for a press whose session is over.
      if (action.isCurrent && !action.isCurrent()) {
        throw OVERTAKEN
      }
      text = await send(true)
      // Rebuilt from a fresh read: what it did is for the read-back to draw,
      // not for a guess made against the entry it was first computed from.
      isRetried = true
    }
    if (action.isCurrent && !action.isCurrent()) {
      throw OVERTAKEN
    }
    noteWrite(text)
    action.answer?.(text)
    // A read started before this write must not undo it: not the entry just
    // noted, nor the change drawn below.
    lastRefresh += 1
    if (action.shows && !isRetried) {
      const shows = action.shows
      await update($, snapshot, snap => (snap && (!action.isCurrent || action.isCurrent()) ? shows(snap) : snap))
    }
    if (action.isCurrent && !action.isCurrent()) {
      throw OVERTAKEN
    }
    if (action.done !== null) {
      $.ui.toast(action.done)
    }
  } catch (err) {
    if (err === OVERTAKEN || (action.isCurrent && !action.isCurrent())) {
      // The new session's pane is not this press's: its hold was dropped by
      // the start, its entry and its failure line are the new session's —
      // whatever this press ended on (a refusal, a read that timed out).
      await releasePane($, held)

      return 'failed'
    }
    lastOnFile = null
    outcome = 'failed'
    if (action.failed) {
      action.failed(plainly(message(err)))
    } else {
      await update($, failure, () => plainly(message(err)))
    }
  }
  await releasePane($, held)
  background($)

  return outcome
}

// A binding write answers with the entry it left (router v0.102.2+): the next
// click starts from it without a list_vaults round trip. An older router says
// nothing, and the next click reads afresh.
function noteWrite(text: string) {
  try {
    const onFile = (JSON.parse(text) as { workspaceBindingOnFile?: OnFile | null }).workspaceBindingOnFile
    lastOnFile = onFile && typeof onFile.digest === 'string' ? onFile : null
  } catch {
    lastOnFile = null
  }
}

// The binding entry a click works from, with the digest that makes the write
// conditional on it: confirm_workspace_binding checks `ifBindingDigest` inside
// its write lock, so a click lands only on the entry it was computed from —
// never over a change another session made in between. The entry is the one
// the router last reported (a read or a write), unless `fresh` asks for a new
// read. Only a router older than the field — the field ABSENT — gets the old,
// unconditioned write computed from its live binding. A router that has the
// field but could not read its file (null) gets nothing: falling back there
// would silently drop the protection. Nor does a config holding this workspace
// under several spellings: the write would collapse them all, and the digest
// covers one.
async function bindingNow($: EngineInterface, fresh: boolean) {
  if (!fresh && lastOnFile && canKeepEntry) {
    return fromOnFile(lastOnFile)
  }
  // The entry is kept for the session that asked: a read that comes back to
  // another one is used by its own press (which then stops), not remembered.
  const mine = generation
  const data = JSON.parse(await withTimeout($, call($, 'list_vaults', { detail: 'full' }))) as ListVaults
  if ('workspaceBindingOnFile' in data) {
    const onFile = data.workspaceBindingOnFile ?? null
    if (mine === generation) {
      lastOnFile = onFile
    }
    if (!onFile || (!onFile.hidden && typeof onFile.digest !== 'string')) {
      throw new Error(t('error.configUnread'))
    }

    return fromOnFile(onFile)
  }
  const live = data.workspaceBinding
  const precondition: Precondition = {}

  return { vault: live?.vault ?? null, also: live?.also ?? [], precondition, isHidden: false }
}

function fromOnFile(onFile: OnFile) {
  if ((onFile.aliases ?? 0) > 0) {
    throw new Error(t('error.spellings'))
  }
  const isHidden = onFile.hidden === true
  const precondition: Precondition = isHidden ? {} : { ifBindingDigest: onFile.digest!, ifNoOtherSpellings: true }

  return { vault: onFile.vault, also: onFile.also ?? [], precondition, isHidden }
}

// Re-confirms the binding with a new list of secondaries, computed from the
// binding entry as the router last reported it, not from the snapshot on
// screen. The click names the primary it was drawn for: if the primary is no
// longer that one, nothing is sent. `locked` is left out on purpose: the
// router keeps the binding's own lock when the field is absent, so a click
// never unlocks (or locks) a workspace. Tiers of the secondaries that stay are
// kept by the router. And the router OPENS every bound vault that does not
// answer unless told `open: false` — so removing or adding one vault would
// launch Obsidian on all the closed ones (a closed vault Obsidian does not
// know by that name pops an error up). Only the open-all asks for that
// (`isOpening`).
//
// Where the entry holds a hidden link (`OnFile.hidden`), the click cannot send
// the list back: it sends its one change, and the router checks the primary.
type BindingChange = { add: string[] } | { remove: string[] } | { keep: true }

function changed(also: string[], change: BindingChange) {
  return 'add' in change
    ? [...also, ...change.add.filter(n => !also.includes(n))]
    : 'remove' in change ? also.filter(n => !change.remove.includes(n)) : also
}

async function rebind(
  $: EngineInterface,
  words: { doing: string; done: string | null },
  shown: string,
  change: BindingChange,
  options: { isOpening?: boolean; shows?: (snap: Snapshot) => Snapshot; answer?: (text: string) => void } = {},
) {
  return act($, {
    ...words,
    tool: 'confirm_workspace_binding',
    shows: options.shows,
    answer: options.answer,
    args: async fresh => {
      const now = await bindingNow($, fresh)
      const opens = { ...(options.isOpening ? {} : { open: false }), [FROM_VAULT_PANEL]: true }
      if (now.isHidden) {
        return { change, expectPrimary: shown, ...opens }
      }
      if (now.vault !== shown) {
        throw new Error(
          t('error.primaryChanged', { primary: now.vault ?? t('band.none') }),
        )
      }

      return { vault: now.vault, also: changed(now.also, change), ...now.precondition, ...opens }
    },
  })
}

// Picks the primary of an unbound workspace, only if it is still unbound: the
// digest of the absent entry is a precondition like any other.
//
// `also` are the secondaries composed with it (the setup form's right column),
// bound by the same write. The router opens every bound vault that does not
// answer unless told `open: false` (see `rebind`), all of them or none: with
// secondaries the write says `open: false`, whatever the pane last saw of them
// (one closed since would be launched), and the form then opens the primary
// alone. With no secondary the call is the one it always was, and the router
// opens the primary. The binding is drawn at once (`shows`): no form left
// empty while the read-back runs.
function boundView(snap: Snapshot, name: string, also: string[]): Snapshot {
  const row = snap.available.find(v => v.name === name)
  if (snap.primary || !row) {
    return snap
  }
  // The secondaries in the order they were sent, which is the binding's.
  const rows = also.flatMap(n => snap.available.filter(v => v.name === n))

  return {
    ...snap,
    primary: row,
    secondaries: rows.map(v => ({ ...v, mode: 'soft' as const })),
    paused: [],
    order: rows.map(v => v.name),
    available: snap.available.filter(v => v.name !== name && !also.includes(v.name)),
  }
}

// `isQuiet`: the router is told to open nothing even for a primary alone
// (the reader keeps local vaults out of Obsidian).
async function choosePrimary($: EngineInterface, name: string, also: string[] = [], isCurrent?: () => boolean, isQuiet = false) {
  let isInPlace = false
  return act($, {
    isCurrent,
    doing: t('action.choosePrimary.doing', { name }),
    // Read once the change is made. In place of the old protected link, how many secondaries there are now is not
    // known here.
    get done() { return also.length > 0 && !isInPlace ? tn('action.bindSetup.done', also.length, { name }) : t('action.choosePrimary.done', { name }) },
    shows: snap => boundView(snap, name, also),
    tool: 'confirm_workspace_binding',
    args: async fresh => {
      const now = await bindingNow($, fresh)
      if (now.isHidden) {
        // The primary is the old protected link: the person's choice takes its
        // place first (never an MCP call), then the router is told the rest —
        // which also has it load the binding at once. It opens nothing: the
        // secondaries kept from before were not chosen here (see bindDraft).
        await forgetHiddenLink($, name)
        lastOnFile = null
        isInPlace = true

        return { change: also.length > 0 ? { add: also } : { keep: true }, expectPrimary: name, open: false, [FROM_VAULT_PANEL]: true }
      }
      if (now.vault) {
        throw new Error(
          t('error.primaryChosen', { primary: now.vault }),
        )
      }

      return {
        vault: name,
        ...(also.length > 0 ? { also } : {}),
        ...(also.length > 0 || isQuiet ? { open: false } : {}),
        ...now.precondition,
        [FROM_VAULT_PANEL]: true,
      }
    },
  })
}

// The pane is up: it polls, and the model's binding calls redraw it.
// Called while the pane is drawn too: so it writes no state (refused while a
// ui.render hook draws). A pane drawing is a pane on screen.
function adoptPane($: EngineInterface) {
  isPaneOpen = true
  if (!isPanePlaced) {
    isPanePlaced = true
    // A pane the app drew on its own (restored) went through no openPane: the
    // band learns of it from a timer, which runs after this drawing.
    $.clock.after(0, () => void update($, paneVersion, v => v + 1).catch(() => undefined))
  }
  if (!ticker) {
    ticker = $.clock.every(REFRESH_MS, () => background($))
  }
}

function stopTicker() {
  ticker?.cancel()
  ticker = null
}

// `start` is the session.start that asked for it, when one did: a later start
// (an opted-out one included) makes it a no-op, checked again once the pane is
// up, since a start can land while ui.open is pending. Every open and every
// close bumps `paneEpoch`: an open that finds it moved on (a close, or another
// open, landed meanwhile) leaves the pane to whoever moved it.
async function openPane($: EngineInterface, start?: number) {
  if (start !== undefined && start !== generation) {
    return
  }
  const mine = ++paneEpoch
  const opened = await $.ui.open({ id: PANE, title: t('pane.title') })
  // The session turned out to be the CLI's while the open was pending (a
  // terminal attached): what it opened is closed, never adopted or polled.
  if (host === 'terminal') {
    await $.ui.close({ id: PANE }).catch(() => undefined)

    return
  }
  if (mine !== paneEpoch) {
    return
  }
  if (start !== undefined && (start !== generation || isStartupCancelled)) {
    // Opened for a start that no longer wants it: a later, opted-out start,
    // or a person's close that landed while ui.open was pending. A later
    // start that wants the pane opens it itself, so it is left alone.
    if (isOptedOut || isStartupCancelled) {
      await $.ui.close({ id: PANE }).catch(() => undefined)
    }

    return
  }
  adoptPane($)
  // Asked for but waiting undrawn (a narrow terminal): the band offers to
  // show it; drawing it later adopts it as placed.
  isPanePlaced = opened.isPlaced !== false
  await update($, paneVersion, v => v + 1)
}

// ---- WireGuard ----------------------------------------------------------------
// Where the remote vaults live, they are reached through a WireGuard tunnel.
// Windows: the client's own path and its tunnel services (WireGuardTunnel$<name>,
// running while the tunnel is on); a Mac or Linux: the `wg` tool's list of the
// interfaces it runs (which may need root: then the state stays unknown).
const WG_EXE = 'C:\\Program Files\\WireGuard\\wireguard.exe'
const WG_SERVICES =
  "Get-Service -Name 'WireGuardTunnel$*' -ErrorAction SilentlyContinue | Where-Object Status -eq 'Running' | ForEach-Object { $_.Name.Substring(16) }"
const WG_INSTALL_URL = 'https://www.wireguard.com/install/'
const DOCS = 'https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/deploy/remote-vault'
const GUIDE_URL = `${DOCS}/README.md`
// The hooks' help: what each one is for, the three always on, the eight to switch on.
const hooksHelpUrl = () => `https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/features/${t('memory.conventions.guide', { id: '14-guide-des-hooks' })}`
// A convention's own page, in the panel's language: what it does, an example, its limits (docs/conventions/<id>.md, <id>.en.md).
const conventionDocUrl = (id: string) => `https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/conventions/${t('memory.conventions.guide', { id })}`
const PROMPT_URL = `${DOCS}/PROMPT.md`

async function detectWireguard($: EngineInterface): Promise<WireguardState> {
  if (await $.env.get('APPDATA')) {
    const isInstalled = await $.fs.stat(WG_EXE).then(
      () => true,
      () => false,
    )
    if (!isInstalled) {
      return { state: 'absent', tunnels: [] }
    }
    try {
      const ran = await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', WG_SERVICES], {
        timeoutMs: 10_000,
      })
      if (ran.exitCode !== 0) {
        // PowerShell answered with an error: the tunnels were not read.
        return { state: 'unknown', tunnels: [] }
      }
      const tunnels = ran.stdout
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)

      return tunnels.length > 0 ? { state: 'active', tunnels } : { state: 'inactive', tunnels: [] }
    } catch {
      // No answer at all: not "off" — unknown.
      return { state: 'unknown', tunnels: [] }
    }
  }
  try {
    const ran = await $.process.run(['wg', 'show', 'interfaces'], { timeoutMs: 5_000 })
    if (ran.exitCode !== 0) {
      return { state: 'unknown', tunnels: [] }
    }
    const tunnels = ran.stdout.trim().split(/\s+/).filter(Boolean)

    return tunnels.length > 0 ? { state: 'active', tunnels } : { state: 'inactive', tunnels: [] }
  } catch (err) {
    // No `wg` to run: the client is not installed. Anything else (a timeout,
    // a refusal) says nothing about it: unknown.
    return /ENOENT|not found|no such file/i.test(message(err)) ? { state: 'absent', tunnels: [] } : { state: 'unknown', tunnels: [] }
  }
}

// Detects WireGuard and keeps the answer; `start` is the session.start that
// asked for it, when one did: a later start drops it. At start, a tunnel that
// is off while a bound vault is remote is asked for, once.
async function checkWireguard($: EngineInterface, start?: number) {
  await update($, wireguard, () => ({ state: 'checking' as const, tunnels: [] }))
  const found = await detectWireguard($)
  if (start !== undefined && start !== generation) {
    return
  }
  await update($, wireguard, () => found)
  if (start !== undefined && found.state === 'inactive') {
    const snap = await read($, snapshot)
    const bound = snap ? [snap.primary, ...snap.secondaries] : []
    if (bound.some(r => r?.type === 'remote')) {
      $.ui.toast(t('wg.toastInactive'))
    }
  }
}

// Opens the WireGuard client, where the person turns a tunnel on.
async function openWireguard($: EngineInterface) {
  const isWindows = !!(await $.env.get('APPDATA'))
  const argv = isWindows ? ['cmd', '/c', 'start', '', WG_EXE] : ['open', '-a', 'WireGuard']
  try {
    const ran = await $.process.run(argv, { timeoutMs: 10_000 })
    if (ran.exitCode !== 0) {
      throw new Error(ran.stderr.trim() || t('error.launcherExit', { program: argv[0] ?? '', code: ran.exitCode }))
    }
  } catch (err) {
    await update($, failure, () => t('error.link', { error: message(err) }))
  }
}

// Hands an https address to the default browser, as the 🌐 button does. Far
// from the person's screen, a web address is handed over (handOver) and an
// obsidian:// one, a local vault's note, is said not to open from here.
async function openUrl($: EngineInterface, url: string) {
  if (await isFarFromScreen($)) {
    if (/^https?:\/\//i.test(url)) {
      await handOver($, url)
    } else {
      const vault = /[?&]vault=([^&]*)/.exec(url)?.[1]
      await update($, failure, () => t('error.farObsidian', { name: vault ? decodeURIComponent(vault) : url }))
    }

    return
  }
  const lastError = await launch($, url)
  if (lastError !== null) {
    await update($, failure, () => t('error.link', { error: lastError }))
  }
}

// Hands an address, or a folder, to the system's own opener: no shell parses
// it. Null when one took it; else why the last one did not.
async function launch($: EngineInterface, target: string): Promise<string | null> {
  const launchers = (await $.env.get('APPDATA'))
    ? [['rundll32', 'url.dll,FileProtocolHandler', target]]
    : [['open', target], ['xdg-open', target]]
  let lastError = t('error.noLauncher')
  for (const argv of launchers) {
    try {
      const ran = await $.process.run(argv, { timeoutMs: 10_000 })
      if (ran.exitCode === 0) {
        return null
      }
      lastError = ran.stderr.trim() || t('error.launcherExit', { program: argv[0] ?? '', code: ran.exitCode })
    } catch (err) {
      lastError = message(err)
    }
  }

  return lastError
}

// ---- Registering and removing a vault ------------------------------------------
const isPort = (text: string) => /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65535

// Where each kind of vault may be: a local one on this machine's loopback, a
// remote one at a private address — the tunnel's side (WireGuard 10.x, a LAN,
// Tailscale's 100.64/10). The key then never travels over a public network,
// in clear (HTTP) or to a certificate nobody checks (the plugin's own, taken
// with tlsInsecure).
// An IPv4 address in plain decimal only: "010.0.0.1" or "0x0a.0.0.1" are
// octal or hex to a URL parser ("010.0.0.1" is 8.0.0.1, a public address), so
// they are refused before anything is judged on them.
const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const DECIMAL_IPV4 = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`)
const isLoopbackHost = (host: string) =>
  (DECIMAL_IPV4.test(host) && host.startsWith('127.')) || host === 'localhost' || host === '::1' || host === '[::1]'
function isPrivateIpv4(host: string) {
  if (!DECIMAL_IPV4.test(host)) {
    return false
  }
  const [a, b] = host.split('.').map(Number) as [number, number, number, number]

  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

// The vault's REST address from the form, parsed and normalised; null when
// the parts do not make one.
function formUrl(form: AdminForm) {
  const host = form.host.trim()
  const literal = host === '::1' ? '[::1]' : host
  try {
    const url = new URL(`${form.scheme}://${literal}:${form.port.trim()}`)

    return url.origin
  } catch {
    return null
  }
}

// Checks the console's form; the first problem, in words, or null.
// The transport rule (rubrique-vault-familial-conception §3, the maintainer
// 2026-12-21): plain HTTP only on this machine's loopback; at a private
// address HTTPS, its certificate verified unless the person accepts the
// plugin's own; a public address never. WireGuard's state is said beside the
// form, never a condition: a PC of the home network, or a vault reached by
// Tailscale, needs none, and WireGuard on proves nothing about this address.
function formProblem(form: AdminForm) {
  const host = form.host.trim()
  if (!form.name.trim()) {
    return t('register.invalidName')
  }
  if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(host)) {
    return t('register.invalidHost')
  }
  if (form.kind === 'local' && !isLoopbackHost(host)) {
    return t('register.invalidLocalHost')
  }
  if (form.kind === 'remote' && !isPrivateIpv4(host)) {
    return t('register.invalidRemoteHost')
  }
  if (!isPort(form.port.trim())) {
    return t('register.invalidPort')
  }
  if (form.uiPort.trim() && !isPort(form.uiPort.trim())) {
    return t('register.invalidUiPort')
  }
  // And on the host the URL keeps, not only on what was typed: whatever a
  // parser would turn the text into must still be on the right side.
  const url = formUrl(form)
  const kept = url ? new URL(url).hostname : null
  if (!url || !kept || isOtherIpv4(host, kept) || (form.kind === 'local' ? !isLoopbackHost(kept) : !isPrivateIpv4(kept))) {
    return t('register.invalidHost')
  }
  if (form.kind === 'remote' && form.scheme !== 'https') {
    return t('register.httpOnlyLocal')
  }
  if (!form.apiKey.trim()) {
    return t('register.invalidKey')
  }

  return null
}

// What a vault's REST plugin listens on, in words (scripts/family-access.mjs
// `status`, `listen`).
function listenText(listen: { kind: string; address?: string } | undefined) {
  if (listen?.kind === 'loopback') return t('family.listenLoopback')
  if (listen?.kind === 'all') return t('family.listenAll')
  if (listen?.kind === 'one' && listen.address) return t('family.listenOne', { address: listen.address })
  return t('family.listenUnknown')
}

// The router reloads its config when the file changes, a moment after the
// write: the pane reads again then, twice to be sure.
function readSoon($: EngineInterface) {
  $.clock.after(1_500, () => background($))
  $.clock.after(5_000, () => background($))
}

// ---- Hooks ------------------------------------------------------------------
// The plugin runs its three read-only hooks everywhere; every other one runs
// behind hooks/opt-in-gate.mjs, only in a workspace switched on here. The
// choices live in the user's own workspace-hooks.json, beside the router's
// config; scripts/workspace-hooks.mjs reads and writes it (a hooks module has
// no Node of its own), for the session's folder.
// `folder`: the one the hooks were shown for; the session has gone to another, and nothing is written there.
async function hooksCli($: EngineInterface, args: string[], folder?: string): Promise<WorkspaceHooks> {
  const root = pluginRoot($)
  if (!root) {
    throw new Error(t('hooks.noRoot'))
  }
  const cwd = await $.session.cwd()
  if (folder !== undefined && folder !== cwd) {
    throw Object.assign(new Error('another workspace'), { isStale: true })
  }
  const ran = await $.process.run(['node', `${root}/scripts/workspace-hooks.mjs`, ...args, '--workspace', cwd], {
    timeoutMs: 10_000,
  })
  const answer = JSON.parse(ran.stdout.trim() || '{}') as Partial<WorkspaceHooks> & { error?: string; isStale?: boolean }
  if (ran.exitCode !== 0 || answer.error || !Array.isArray(answer.optIn) || !Array.isArray(answer.alwaysOn)) {
    throw Object.assign(new Error(answer.error ?? (ran.stderr.trim() || t('error.launcherExit', { program: 'node', code: ran.exitCode }))), { isStale: answer.isStale === true })
  }

  return { workspace: answer.workspace ?? cwd, alwaysOn: answer.alwaysOn, optIn: answer.optIn }
}

// The newest reading holds; a change puts every reading begun before it out of date.
let hookReads = 0

async function readHooks($: EngineInterface) {
  hookReads += 1
  const mine = hookReads
  try {
    const found = await hooksCli($, ['status'])
    if (mine === hookReads) await settle($, 'hooks', id => found.optIn.some(hook => hook.name === id && (hook.enabled || hook.global)))
    await update($, workspaceHooks, now => (mine === hookReads ? found : now))
    await update($, readFailures, now => (mine === hookReads ? { ...now, hooks: null } : now))
  } catch (err) {
    await update($, readFailures, now => (mine === hookReads ? { ...now, hooks: t('hooks.readFailed', { error: message(err) }) } : now))
  }
}

// Shown switched at once, but after a question; the answer (or a re-read, on a failure) is what stays.
// `isAsked`: after a question, which spoke of the other state; no longer in it, nothing is written, and the answer is false.
async function setHook($: EngineInterface, name: string, isOn: boolean) {
  return setHooks($, [{ id: name, isOn }])
}

async function setHooks($: EngineInterface, turned: { id: string; isOn: boolean }[], isAsked = false, folder?: string) {
  const name = turned.map(one => one.id).join(', ')
  const isOn = turned[0]!.isOn
  const names = (on: boolean) => turned.filter(one => one.isOn === on).map(one => one.id)
  hookReads += 1
  await update($, workspaceHooks, now =>
    now && !isAsked ? { ...now, optIn: now.optIn.map(hook => (hook.name === name ? { ...hook, enabled: isOn } : hook)) } : now,
  )
  try {
    const which = turned.length > 1 ? ['--hooks', JSON.stringify({ on: names(true), off: names(false) })] : ['--hook', name, isOn ? '--on' : '--off', ...(isAsked ? ['--was', isOn ? 'off' : 'on'] : [])]
    const found = await hooksCli($, ['set', ...which], folder)
    hookReads += 1
    await update($, workspaceHooks, () => found)
    await update($, readFailures, now => ({ ...now, hooks: null }))
    await update($, failure, () => null)
    // Several at once: the page says that it is done.
    if (turned.length === 1) {
      $.ui.toast(t(isOn ? 'hooks.toastOn' : 'hooks.toastOff', { name }))
    }
  } catch (err) {
    const isStale = (err as { isStale?: boolean }).isStale === true
    await update($, failure, () => (isStale ? null : t('hooks.writeFailed', { name, error: message(err) })))
    await readHooks($)

    return !isStale
  }

  return true
}

// ---- The family vault and the open vaults --------------------------------
// Written by scripts/family-access.mjs only, never by an MCP tool: opening the
// family vault to a workspace is the person's click here, not a call a model
// can make. The script answers the state for the session's folder.
// Only the router this plugin bundles reads the config the script writes (the
// same rule as the Vault opening card's router row): with a manual or remote
// router the panel does not know which config it serves, so it says
// "unavailable" rather than show or save another one's settings.
async function familyCli($: EngineInterface, args: string[], session: number, forCwd?: string | null, stdin?: string): Promise<FamilyAccess & { cwd: string }> {
  if (server !== SERVERS[0]) {
    throw new Error(t('access.notBundled'))
  }
  const root = pluginRoot($)
  if (!root) {
    throw new Error(t('hooks.noRoot'))
  }
  const cwd = await $.session.cwd()
  // Checked AFTER the await, right before the script runs.
  if (generation !== session || (forCwd !== undefined && forCwd !== cwd)) {
    throw new Error(t('access.stale'))
  }
  // A key goes to the script on its stdin, never on its command line, which
  // other programs on the machine can read.
  const ran = await $.process.run(['node', `${root}/scripts/family-access.mjs`, ...args, '--workspace', cwd], {
    timeoutMs: 10_000,
    ...(stdin !== undefined ? { stdin } : {}),
  })
  let answer: Partial<FamilyAccess> & { error?: string }
  try {
    answer = JSON.parse(ran.stdout.trim() || '{}') as Partial<FamilyAccess> & { error?: string }
  } catch {
    throw new Error(ran.stderr.trim() || t('error.launcherExit', { program: 'node', code: ran.exitCode }))
  }
  // The script's own refusal: it wrote nothing (scripts/family-access.mjs).
  if (ran.exitCode !== 0 && typeof answer.error === 'string') {
    throw new FamilyRefusal(answer.error)
  }
  if (ran.exitCode !== 0 || answer.error || !Array.isArray(answer.openVaults) || !Array.isArray(answer.vaults)) {
    throw new Error(answer.error ?? (ran.stderr.trim() || t('error.launcherExit', { program: 'node', code: ran.exitCode })))
  }

  return {
    familyVault: typeof answer.familyVault === 'string' ? answer.familyVault : null,
    invalid: answer.invalid === true,
    allowWorkspaceActivation: answer.allowWorkspaceActivation === true,
    sessionJournal: answer.sessionJournal === true,
    savedHere: answer.savedHere === true,
    activeHere: answer.activeHere === true,
    openVaults: answer.openVaults,
    marks: marksOf(answer.marks),
    openable: Array.isArray(answer.openable) ? answer.openable.filter((n): n is string => typeof n === 'string') : [],
    isReachOpen: answer.isReachOpen === true,
    ...(typeof answer.seal === 'string' ? { seal: answer.seal } : {}),
    ...(typeof answer.binding === 'string' ? { binding: answer.binding } : {}),
    ...(Array.isArray(answer.pausedHere) ? { pausedHere: answer.pausedHere.filter((n): n is string => typeof n === 'string') } : {}),
    isLimitedHere: answer.isLimitedHere === true,
    ...(typeof answer.primaryHere === 'string' || answer.primaryHere === null ? { primaryHere: answer.primaryHere } : {}),
    vaults: answer.vaults,
    familyNames: Array.isArray(answer.familyNames) ? answer.familyNames.filter((n): n is string => typeof n === 'string') : [],
    activeWorkspaceCount: typeof answer.activeWorkspaceCount === 'number' ? answer.activeWorkspaceCount : 0,
    places: placesOf(answer.places),
    listen: listenOf(answer.listen),
    cwd,
  }
}

// A refusal the script answered in words: it wrote nothing. Any other
// failure (no answer, a timeout, an answer that does not parse) leaves the
// outcome unknown.
class FamilyRefusal extends Error {}

// The script's word on where each vault is, kept only in the shape it has.
// No prototype: a vault may be named "constructor".
function placesOf(raw: unknown): Record<string, 'thisMachine' | 'byAddress'> {
  const out: Record<string, 'thisMachine' | 'byAddress'> = Object.create(null)
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [name, place] of Object.entries(raw as Record<string, unknown>)) {
      if (place === 'thisMachine' || place === 'byAddress') out[name] = place
    }
  }
  return out
}
type Listen = { kind: 'loopback' | 'all' | 'one' | 'unknown'; address?: string }
function listenOf(raw: unknown): Record<string, Listen> {
  const out: Record<string, Listen> = Object.create(null)
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
      const v = value as { kind?: unknown; address?: unknown } | null
      const kind = v?.kind
      if (kind === 'loopback' || kind === 'all' || kind === 'unknown') out[name] = { kind }
      else if (kind === 'one' && typeof v?.address === 'string') out[name] = { kind, address: v.address }
    }
  }
  return out
}

// Reads and changes run ONE AT A TIME, in the order pressed, and an answer
// from a former session (a reload, another router) is dropped. A read that
// fails leaves the state UNKNOWN (null): a switch drawn from an old answer
// would offer a change the config may no longer allow.
let familyQueue: Promise<void> = Promise.resolve()
function familyStep($: EngineInterface, step: () => Promise<void>) {
  const session = generation
  familyQueue = familyQueue.then(() => (generation === session ? step() : undefined)).catch(() => undefined)
  return familyQueue
}

async function readFamilyNow($: EngineInterface) {
  const session = generation
  try {
    const { cwd, ...found } = await familyCli($, ['status'], session)
    if (generation !== session) return
    await forgetReplaced($, found)
    await update($, familyAccess, () => ({ ...found, readFor: cwd, session }))
    await update($, readFailures, now => ({ ...now, family: null }))
    if (isFamilyAhead(await read($, familyAccess), await read($, snapshot)) && askedAgainFor !== (found.binding ?? null)) {
      askedAgainFor = found.binding ?? null
      $.clock.after(0, () => background($))
    }
  } catch (err) {
    if (generation !== session) return
    await update($, familyAccess, () => null)
    await update($, readFailures, now => ({ ...now, family: t('access.readFailed', { error: message(err) }) }))
  }
}

function readFamily($: EngineInterface) {
  return familyStep($, () => readFamilyNow($))
}

// One change, then the state the script answers; the toast is built from that
// answer, not from the click. The script refuses a change computed for a
// family vault other than the one shown (`--expect-vault`).
// What became of a change: made, refused by the script (nothing written), or
// unknown (no answer from the script, or the session moved on).
type FamilyOutcome = 'done' | 'refused' | 'unknown'
function setFamily($: EngineInterface, shown: FamilyAccess, args: string[], done: (found: FamilyAccess) => string, stdin?: string): Promise<FamilyOutcome> {
  // The session and folder of the STATE THE CONTROL WAS DRAWN FROM, not the
  // current one: a control drawn for folder A and pressed after B's state was
  // read must not act on B (Codex, 2026-12-20).
  const session = shown.session ?? -1
  const forCwd = shown.readFor ?? null
  let outcome: FamilyOutcome = 'unknown'
  return familyStep($, async () => {
    try {
      const { cwd, ...found } = await familyCli($, args, session, forCwd, stdin)
      if (generation !== session) return
      await forgetReplaced($, found)
      await update($, familyAccess, () => ({ ...found, readFor: cwd, session }))
      await update($, readFailures, now => ({ ...now, family: null }))
      await update($, failure, () => null)
      $.ui.toast(done(found))
      outcome = 'done'
    } catch (err) {
      if (generation !== session) return
      if (err instanceof FamilyRefusal) outcome = 'refused'
      await update($, failure, () => t('access.writeFailed', { error: message(err) }))
      await readFamilyNow($)
    }
  }).then(() => outcome)
}

// Removes the old protected link of this workspace: the family vault, bound
// here while it is not activated. Only the person's click does it, through the
// script; `primary` is the vault that takes its place where it is the primary.
// The rest of the binding stays as it is. Throws the reason of a refusal.
async function forgetHiddenLink($: EngineInterface, primary: string | null) {
  const session = generation
  let error: unknown = new Error(t('access.stale'))
  await familyStep($, async () => {
    try {
      const { cwd, ...now } = await familyCli($, ['status'], session)
      const { cwd: _, ...found } = await familyCli(
        $,
        ['forget-link', ...(primary === null ? [] : ['--primary', primary]), ...expecting(now)],
        session,
        cwd,
      )
      error = null
      if (generation === session) {
        await forgetReplaced($, found)
        await update($, familyAccess, () => ({ ...found, readFor: cwd, session }))
      }
    } catch (err) {
      error = err
    }
  })
  if (error) {
    throw error
  }
}

// The press on "Retirer ce lien", where the link is a secondary.
async function removeHiddenLink($: EngineInterface) {
  if (await read($, busy)) {
    return
  }
  const session = generation
  const held = await holdPane($, t('hidden.remove.doing'))
  await update($, failure, () => null)
  try {
    await forgetHiddenLink($, null)
    if (generation === session) {
      lastOnFile = null
      $.ui.toast(t('hidden.remove.done'))
    }
  } catch (err) {
    if (generation === session) {
      await update($, failure, () => t('hidden.remove.failed', { error: message(err) }))
    }
  }
  await releasePane($, held)
  background($)
}

// The family vault the click was drawn for, for `--expect-vault`.
// What the question rested on: the script compares it under the config's lock.
const sealed = (fam: FamilyAccess) => (fam.seal ? ['--expect-seal', fam.seal] : [])
const expecting = (fam: FamilyAccess) => (fam.familyVault ? ['--expect-vault', fam.familyVault] : ['--expect-none'])

// The primary vault's conventions: every one of the router's library, installed
// or not; a retired one is left out. Read when the Configuration tab opens and
// after an install. No primary, nothing to read.
//
// Read with audit_vault_conventions, a read-only tool: its `library` (router
// 0.119.2) and the conventions of the file in force give the whole state. It
// was a dry run of install_conventions, which writes nothing but is a write
// tool, and Claude Code's auto mode refuses a write tool the pane calls on its
// own, with no request of the model's behind it — even with its allow rule,
// where list_vaults passed (maintainer, on a remote VM, v0.119.1). A router
// older than `library` is still read with the dry run.
//
// Two reads can be under way at once (the tab opening, the read after a save):
// only the LAST one started is drawn, so an older answer landing late cannot
// put back a state the newer one replaced.
//
// Each call to the router is given up after READ_TIMEOUT_MS (withTimeout): a
// read that never answers then counts as a failed read, instead of leaving the
// section on "reading…" and a save waiting on it for good.
let conventionsReads = 0
// The newest read, under way or done: what a save waits for before it lets go
// (see saveConventions).
let latestConventionsRead: Promise<unknown> = Promise.resolve()

// What was read is not shown any more, nor what a reading under way will answer:
// it was asked before. `why`: said in its place until the next reading.
async function dropConventions($: EngineInterface, why: string | null) {
  conventionsReads += 1
  await update($, primaryConventions, () => null)
  await update($, readFailures, now => ({ ...now, conventions: why }))
}

// `expected`: the primary they were asked for; another one by now, nobody asked for its own.
function readConventions($: EngineInterface, expected?: string | null) {
  const reading = readConventionsOnce($, expected)
  latestConventionsRead = reading

  return reading
}

async function auditConventions($: EngineInterface, vault: string): Promise<VaultConventions> {
  const audit = JSON.parse(await withTimeout($, call($, 'audit_vault_conventions', { vault }))) as {
    library?: unknown
    conventionsFile?: string | null
    candidates?: { path?: string; conventions?: string[] }[]
    languages?: string[] | null
    complete?: boolean
    canonicalFile?: string | null
  }
  let state: VaultConventions
  if (Array.isArray(audit.library)) {
    const inForce = new Set((audit.candidates ?? []).find(c => c.path === audit.conventionsFile)?.conventions ?? [])
    state = {
      vault,
      items: audit.library.filter((id): id is string => typeof id === 'string').map(id => ({ id, installed: inForce.has(id) })),
      languages: audit.languages ?? null,
      // What is in force cannot be told from this list: the memory pane then shows none.
      doubt: audit.canonicalFile || (audit.candidates ?? []).length > 1 ? 'elsewhere' : audit.complete === false ? 'failed' : audit.canonicalFile === undefined ? 'unknown' : null,
    }
  } else {
    const answer = JSON.parse(await withTimeout($, call($, 'install_conventions', { vault, ids: [], dryRun: true }))) as {
      detection?: { id?: string; installed?: boolean }[]
      catalogue?: { id?: string; retired?: boolean }[]
      vaultLanguages?: { languages?: string[] | null } | null
    }
    const retired = new Set((answer.catalogue ?? []).filter(c => c.retired).map(c => c.id))
    state = {
      vault,
      items: (answer.detection ?? [])
        .filter((d): d is { id: string; installed?: boolean } => typeof d.id === 'string' && !retired.has(d.id))
        .map(d => ({ id: d.id, installed: d.installed === true })),
      languages: answer.vaultLanguages?.languages ?? null,
      doubt: 'unknown',
    }
  }

  return { ...state, readAt: await $.clock.now() }
}

// Gives what IT read: null where it failed, or where a newer reading has taken its place.
async function readConventionsOnce($: EngineInterface, expected?: string | null): Promise<ConventionsState | null> {
  conventionsReads += 1
  const mine = conventionsReads
  const vault = (await read($, snapshot))?.primary?.name
  if (mine !== conventionsReads || (expected !== undefined && (vault ?? null) !== expected)) {
    return null
  }
  if (!vault) {
    await update($, primaryConventions, () => null)

    return null
  }
  try {
    const state = await auditConventions($, vault)
    if (mine !== conventionsReads) {
      return null
    }
    await settleConventions($, state)
    await update($, primaryConventions, now => (mine === conventionsReads ? state : now))
    await update($, readFailures, now => (mine === conventionsReads ? { ...now, conventions: null } : now))
    // The draft keeps only what the file just read does NOT hold yet. A box
    // whose wish is met — by a save, or by someone else's edit of the file —
    // leaves the draft here: kept, it would come back as pending the day the
    // file changed again, and ride along with an unrelated save. A draft made
    // for another vault is dropped for the same reason.
    //
    // A wish for a convention this read does NOT list is something else: it is
    // not met, the router just no longer offers that id (a library older than
    // the one that drew the box). It stays in the draft, is said on its own
    // line, and is never sent while the id is missing (pendingConventions
    // only names listed ids) — dropping it here made the red line's "still to
    // be saved" untrue.
    await update($, conventionsDraft, now => {
      // Put out of date while it was being kept: it settles nothing.
      if (mine !== conventionsReads) {
        return now
      }
      if (!now || now.vault !== state.vault) {
        return null
      }
      // What is in force is not known: no wish can be said to be met.
      if (state.doubt === 'elsewhere' || state.doubt === 'failed') {
        return now
      }
      const held = new Map(state.items.map(c => [c.id, c.installed]))
      const want = Object.fromEntries(Object.entries(now.want).filter(([id, wanted]) => !held.has(id) || held.get(id) !== wanted))

      return Object.keys(want).length > 0 ? { vault: now.vault, want } : null
    })

    return mine === conventionsReads ? state : null
  } catch (err) {
    if (mine !== conventionsReads) {
      return null
    }
    await update($, primaryConventions, () => null)
    await update($, readFailures, now => ({ ...now, conventions: t('config.conventions.readFailed', { error: message(err) }) }))

    return null
  }
}

type ConventionsState = VaultConventions
type ConventionsDraft = { vault: string; want: Record<string, boolean> }

// "languages" carries the vault's own value: it is installed with
// /obsidian-router:conventions, which asks for it, never from a box here.
const NEEDS_A_VALUE = 'languages'

// What the draft asks that the file does not hold yet: the conventions to
// install (ticked, absent) and the ones to remove (unticked, present). A box
// put back to what the file holds asks nothing; a draft made for another
// vault is not this one's.
//
// `unavailable`: asked in the draft, but for an id the router's list no longer
// holds. Never sent; shown, with "Annuler" to drop it.
function pendingConventions(state: ConventionsState, draft: ConventionsDraft | null) {
  const want = draft && draft.vault === state.vault ? draft.want : {}
  const listed = new Set(state.items.map(c => c.id))

  return {
    install: state.items.filter(c => !c.installed && want[c.id] === true && c.id !== NEEDS_A_VALUE).map(c => c.id),
    remove: state.items.filter(c => c.installed && want[c.id] === false).map(c => c.id),
    unavailable: Object.keys(want)
      .filter(id => !listed.has(id))
      .sort(),
  }
}

// The save that holds the conventions, or null: from the press on
// "Enregistrer" until the conventions have been read again. Set and tested
// synchronously — before any await — so two presses queued one behind the
// other cannot both pass, and held through the read that follows the write: a
// box changed in that interval was not in what was sent, and would be wiped by
// the read. While one holds, the boxes, "Annuler" and "Enregistrer" do nothing.
//
// It is a number, not a flag, for the reason `busyHold` is one: a session.start
// clears it (nothing of the new session holds it), and a save the previous
// session left running finds it is no longer its own and leaves it alone.
let conventionsSaves = 0
let savingConventions: number | null = null

// A press on a convention's box: the draft alone changes. Nothing is written.
async function toggleConvention($: EngineInterface, vault: string, id: string, isInstalled: boolean) {
  if (savingConventions !== null) {
    return
  }
  await update($, conventionsDraft, now => {
    const want = { ...(now && now.vault === vault ? now.want : {}) }
    const isTicked = typeof want[id] === 'boolean' ? want[id] : isInstalled
    if (!isTicked === isInstalled) {
      delete want[id]
    } else {
      want[id] = !isTicked
    }

    return Object.keys(want).length > 0 ? { vault, want } : null
  })
}

// "Annuler": the draft is dropped — unless a save is under way, whose draft
// is the one being written.
async function cancelConventions($: EngineInterface) {
  if (savingConventions !== null) {
    return
  }
  await update($, conventionsDraft, () => null)
}

// "Enregistrer": the whole draft in ONE call to the router — the ticked ones
// installed, the unticked ones removed from the conventions file (the router
// copies that file beside itself first). Then the conventions are read again,
// and that read drops from the draft what the file now holds (see
// readConventions) — never the whole draft on the router's word. A refusal,
// or an answer that does not confirm EVERY id sent (an install in `installed`
// or `alreadyPresent`, a removal in `removed` or `notPresent`; a router older
// than `remove` ignores the word, and an id it does not know comes back in
// `unknown` beside a `verified: true`), is said in the pane's red line; what
// was not done is still in the draft after the read.
//
// The hold ends when the NEWEST read of the conventions has settled, not just
// the one this save started: reopening the Configuration tab starts another
// read, which overtakes this one (its answer is then dropped), and letting go
// at that point left the boxes live on a list not read yet. Every read is
// bounded (readConventions), so this wait is too.
async function saveConventions($: EngineInterface) {
  if (savingConventions !== null) {
    return
  }
  conventionsSaves += 1
  const mine = conventionsSaves
  savingConventions = mine
  try {
    await sendConventions($)
    let seen: Promise<unknown> | null = null
    while (seen !== latestConventionsRead && savingConventions === mine) {
      seen = latestConventionsRead
      await seen
    }
  } finally {
    if (savingConventions === mine) {
      savingConventions = null
    }
  }
}

// The router's answer to an install: throws unless it confirms EVERY id sent.
function confirmConventions(text: string, install: string[], remove: string[]) {
  let said: { installed?: unknown; alreadyPresent?: unknown; removed?: unknown; notPresent?: unknown; verified?: unknown } = {}
  try {
    said = JSON.parse(text) as typeof said
  } catch {
    // Not JSON: nothing is confirmed.
  }
  const list = (value: unknown) => (Array.isArray(value) ? value : [])
  const gone = new Set([...list(said.removed), ...list(said.notPresent)])
  const kept = remove.filter(id => !gone.has(id))
  if (kept.length > 0) {
    throw new Error(t('config.conventions.notRemoved', { ids: kept.join(', ') }))
  }
  const there = new Set([...list(said.installed), ...list(said.alreadyPresent)])
  const missing = install.filter(id => !there.has(id))
  if (missing.length > 0) {
    throw new Error(t('config.conventions.notInstalled', { ids: missing.join(', ') }))
  }
  if (said.verified === false) {
    throw new Error(t('config.conventions.notVerified'))
  }
}

async function sendConventions($: EngineInterface) {
  const state = await read($, primaryConventions)
  if (!state || state.doubt === 'elsewhere' || state.doubt === 'failed') {
    return
  }
  const pending = pendingConventions(state, await read($, conventionsDraft))
  if (pending.install.length + pending.remove.length === 0) {
    return
  }
  const outcome = await act($, {
    doing: t('action.conventions.doing'),
    done: t('action.conventions.done'),
    tool: 'install_conventions',
    args: () => ({ vault: state.vault, ids: pending.install, ...(pending.remove.length > 0 ? { remove: pending.remove } : {}) }),
    answer: text => confirmConventions(text, pending.install, pending.remove),
  })
  if (outcome === 'busy') {
    return
  }
  await readConventions($)
}

// Bumped by every registration sent: an older one finishing late leaves the
// form alone.
let submission = 0

// `shown`: the family state the form was drawn from (its replacement
// warning). A family registration acts on that state or not at all.
// `sent`: the form as it was when the person pressed, and whether it is still
// the one in sight: another opened since is neither sent, emptied nor filled.
async function registerVault($: EngineInterface, shown: FamilyAccess | null, sent?: { form: AdminForm; isStill: () => boolean }) {
  const isStill = sent?.isStill ?? (() => true)
  // Another action under way: nothing is consumed, the form stays as typed.
  if (await read($, busy)) {
    return
  }
  const form = sent?.form ?? (await read($, adminForm))
  const problem = formProblem(form)
  if (problem) {
    await update($, failure, () => problem)

    return
  }
  const name = form.name.trim()
  const uiPort = form.uiPort.trim()
  const description =
    form.kind === 'remote'
      ? `${t('register.descriptionRemote')}${uiPort ? ` (UI :${uiPort})` : ''}`
      : t('register.descriptionLocal')
  // The plugin's own certificate is self-signed. On this machine's loopback
  // it is taken as it is; at another address only when the person ticked the
  // box that says so: otherwise the router verifies it.
  const tlsInsecure = form.scheme === 'https' && (form.kind === 'local' || form.acceptSelfSigned === true)
  const args = {
    name,
    baseUrl: formUrl(form) ?? '',
    apiKey: form.apiKey.trim(),
    tlsInsecure,
    description,
  }
  if (form.family === true) {
    return registerFamilyVault($, form, args, shown, sent?.isStill)
  }
  // The key leaves the form (and the session's state) BEFORE the call: it is
  // held only in `args`, for as long as the call takes.
  const mine = ++submission
  await update($, adminForm, now => (isStill() ? { ...now, apiKey: '' } : now))
  const outcome = await act($, {
    doing: t('action.register.doing', { name }),
    done: t('action.register.done', { name }),
    tool: 'register_remote_vault',
    args: () => args,
  })
  if (outcome === 'busy') {
    // Another action took the pane in between: give the key back, unsent.
    await update($, adminForm, now => (now.apiKey || !isStill() ? now : { ...now, apiKey: args.apiKey }))

    return outcome
  }
  if (outcome === 'done' && mine === submission) {
    // Cleared for the next vault — unless something was typed meanwhile.
    await update($, adminForm, now =>
      // The whole form as it was sent (its key aside, already cleared):
      // any field changed meanwhile — a new key, the kind, the scheme — is a
      // new entry, kept.
      isStill() && now.apiKey === '' && (sent ? now.name === form.name && now.address === form.address : JSON.stringify({ ...now, apiKey: '' }) === JSON.stringify({ ...form, apiKey: '' }))
        ? { ...EMPTY_FORM, kind: now.kind, host: now.host, scheme: now.scheme }
        : now,
    )
    readSoon($)
  }

  return outcome
}

// "Ceci est un vault familial": the vault registered AND designated in one
// write of the config, by scripts/family-access.mjs `register-family` (not
// the MCP tool: designating the family vault is the person's act). The key
// goes on the script's stdin and leaves the form before the call.
// The key leaves the form before anything else and is never given back: a
// refused registration asks for it again. Giving it back safely would need
// the draft's whole edit history (a key typed then deleted, a folded console),
// which the form does not keep (review, round 2, 2026-12-21).
async function registerFamilyVault(
  $: EngineInterface,
  form: AdminForm,
  args: { name: string; baseUrl: string; apiKey: string; tlsInsecure: boolean; description: string },
  shown: FamilyAccess | null,
  isStill?: () => boolean,
) {
  const mine = ++submission
  await update($, adminForm, now => (isStill?.() === false ? now : { ...now, apiKey: '' }))
  // The family state the form SHOWED, captured when it was drawn: never one
  // read now, which the person has not seen. The script then refuses the
  // change if the config names another family vault (`--expect-vault`), and
  // setFamily refuses it if the session or folder moved on.
  const fam = shown
  if (!fam) {
    await update($, failure, () => t('family.registerNeedsState'))
    void readFamily($)

    return
  }
  const outcome = await setFamily(
    $,
    fam,
    [
      'register-family',
      '--name',
      args.name,
      '--base-url',
      args.baseUrl,
      ...(args.tlsInsecure ? ['--tls-insecure'] : []),
      '--description',
      args.description,
      ...expecting(fam),
    ],
    found => t('family.registerDone', { vault: found.familyVault ?? args.name }),
    args.apiKey,
  )
  if (outcome !== 'done') {
    // Refused (nothing written) or unknown (no answer: the state is read
    // again, the vault may be registered already). The failure says which;
    // the toast says where the key went.
    $.ui.toast(t('register.keyAgain'))

    return outcome
  }
  if (mine === submission) {
    await update($, adminForm, now =>
      now.apiKey === '' && (isStill ? isStill() && now.name === form.name && now.address === form.address : JSON.stringify({ ...now, apiKey: '' }) === JSON.stringify({ ...form, apiKey: '' }))
        ? { ...EMPTY_FORM, kind: now.kind, host: now.host, scheme: now.scheme }
        : now,
    )
  }
  // Back to the family section, the new vault chosen there.
  await update($, adminSection, () => 'family')
  readSoon($)

  return outcome
}

// `at`: the mark it was shown with: another one registered since under that name is not taken out. Without one, the vault
// shown is not one of the config file (an environment variable gives it), or this router does not tell: nothing is taken out.
// A removal is asked about a vault, not about whatever its name stands for once the person answers.
async function askRemoval($: EngineInterface, name: string, marks: Record<string, string> | undefined) {
  await update($, confirmRemove, () => JSON.stringify([name, markFor(marks, name) ?? null]))
}

function removalAsked(asked: string | null, marks: Record<string, string> | undefined): [string | null, string | undefined] {
  const [name, at] = asked === null ? [null, null] : (JSON.parse(asked) as [string, string | null])

  return name !== null && (markFor(marks, name) ?? null) === at ? [name, at ?? undefined] : [null, undefined]
}

const isFarWith = (family: FamilyAccess | null | undefined) => (v: VaultRow) => v.type === 'remote' && family?.places?.[v.name] !== 'thisMachine'

async function unregisterVault($: EngineInterface, name: string, at?: string) {
  await update($, confirmRemove, () => null)
  if (!at) {
    await update($, failure, () => t('unregister.notInFile', { name }))

    return
  }
  const outcome = await act($, {
    doing: t('action.unregister.doing', { name }),
    done: t('action.unregister.done', { name }),
    tool: 'unregister_vault',
    args: () => ({ name, ifVaultMark: at }),
    shows: snap => ({ ...snap, available: snap.available.filter(r => r.name !== name) }),
  })
  readSoon($)

  return outcome
}

// ---- Pausing a secondary ------------------------------------------------------
// A paused secondary stays in the binding with its write tier, and the router
// refuses it from this project until it is resumed: set_secondary_vault_mode's
// `paused`, one write in the router's own config. The panel keeps nothing of
// its own, so a pause holds by every route and survives any panel state.
// The router that knows `paused` (set_secondary_vault_mode, v0.107.0).
const PAUSE_ROUTER: [number, number, number] = [0, 107, 0]

async function setPaused($: EngineInterface, s: Secondary, paused: boolean) {
  const routerVersion = (await read($, snapshot))?.routerVersion ?? null
  if (!atLeast(routerVersion ?? undefined, PAUSE_ROUTER)) {
    // The app keeps the router it started with until it restarts: the panel
    // can be newer than the router it talks to.
    await update($, failure, () => t('action.pauseNeedsRouter', { version: routerVersion ?? '?' }))

    return
  }
  const words = paused ? 'action.pause' : 'action.resume'
  // What the router's session applies once written: a session started before
  // another one's answer keeps it until restarted (pausedInForceHere).
  let isInForce = true
  const outcome = await act($, {
    doing: t(`${words}.doing`, { name: s.name }),
    done: t(`${words}.done`, { name: s.name }),
    tool: 'set_secondary_vault_mode',
    args: () => ({ vault: s.name, paused }),
    answer: text => {
      try {
        const here = (JSON.parse(text) as { pausedInForceHere?: unknown }).pausedInForceHere
        isInForce = typeof here !== 'boolean' || here === paused
      } catch {
        isInForce = true
      }
    },
    shows: snap =>
      !isInForce
        ? snap
        : paused
        ? {
            ...snap,
            secondaries: snap.secondaries.filter(r => r.name !== s.name),
            paused: [...(snap.paused ?? []).filter(r => r.name !== s.name), s],
          }
        : {
            ...snap,
            paused: (snap.paused ?? []).filter(r => r.name !== s.name),
            secondaries: [...snap.secondaries.filter(r => r.name !== s.name), s],
          },
  })
  if (outcome === 'done' && !isInForce) {
    await update($, failure, () => t('action.pauseNotHere', { name: s.name }))
  }
  readSoon($)
}

// ---- Opening a vault from the band ------------------------------------------------
// A local vault in Obsidian, a remote one's web UI in the default browser
// (Chrome on this machine): what its row in the pane offers as 💎 and 🌐.
// What each mark shows, for a reader that cannot see it — and the desktop's
// band drew an empty space for a mark with no description (seen on screen in
// v0.110.2), where the pane's described dots were drawn.
const markAlt = (source: string) =>
  source === OBSIDIAN_MARK
    ? 'Obsidian'
    : source === CLAUDE_PANE_MARK
      ? 'Claude'
      : source === ROUTER_MARK
        ? 'obsidian-mcp-router'
        : source === GEAR_MARK || source === GEAR_MARK_LIT
          ? t('nav.admin')
        : source === LOCK_MARK
          ? modeLabel('locked')
        : source === HAND_MARK
          ? modeLabel('soft')
        : source === PEN_MARK
          ? modeLabel('writable')
        : source === GITHUB_MARK
          ? 'GitHub'
          : t('mark.browser')

// The router's purple, as the logo below draws on screen (its saturated
// pixels average #6040b0 in a screenshot of v0.117.3): the open tab's key.
const ROUTER_PURPLE = '#6040b0'
// The router's mark, at the left of the pane's menu: the left of the
// repository's logo (docs/assets/logo.png), 64 px, its white made transparent.
const ROUTER_MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><image width="64" height="64" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAASDUlEQVR42u1baZRU1bX+9jn33pq76AaUJrAEI4oMCaHV6Iva3WLiEJYaY3UMBjGDkKfGBPGZQU1RBtSVxGV8xKHxAYo+MFUKiY+ACtKNOAB2GzAMShQiykwP1UMN995z9vtxq6AhoIjNo9d67rWqerh179nn2/vsuYDP6XM6IjGYmFkws4jHvRczU4/nmw/m+5h4Zhz5pp4MQjweF5+GZ+MIWyQCMTOLDzfg1HR7uyksN3NyuNRtfv8f+4go31MlT0R6dd3ufiWhaJQ5z2bQzebbZScRNReuc9d7xOHVHsTr2VpX1/5yW3NuY75d/d1Oi407d2bf7fSfvGbTJo70tOOQTLIkIl5b13ptiVn2Tmdr/u1cO2/obDI2mBR6r3FZ6y1ExMkky48FAAxBRHrtnvTksl6Rqnw+K6VBkkDBvJ0LlUVLvtTxYdPdiQTpVAqip0h+wwbw+hday+w8ZiitoySUKSQZ2kXEzqtSQcb0jQ0d5bEYNDOLwwLAcRZEpNbVdQ7QrryruaVdAYDWzEopBqD3NbUp0/BNXrs6fXpNDamuDzuBJBIJ0hnSd0RLon0y2Q4HTOS6irVWnLczTigQKulstacTEadSoMMCkBoOYmbScBIlJeGwqx0AJFiDACICCYaLUChocEb/ticcgaLQNryRHhII+G7K5ts1gQytAdZERERCktGZS+tgwHf9upX7zq2pIZVMJuVBADAz1dSQwgaYyuFv5HJZTRBERCACGAwGACLK523NmkY3NjYaRKQ/zmMcb6qvqhcAoG0xOugPRmzbZiGJhABAADNDa5BrK+0zgpKVeQ4A9O0bo4MAICLmJEsaQTYJPd0yfUJpzVozmAECgbyHcjDgF8KkP5x11llOXR0bhIMt6/8lVVVVKWYmletYlE63vh0ORiSYFXusghlgZm1afpluT+80rJKnGUxVVVD/cgSohnQ8zmL0mLKZ7Z1t60LBMIHYJmIFYgVmx2cEuaMz89a21n88Fo+zKD7oRBERMVIQoy4p7wyE/T81TJEDkRLELogVCIoZjt8KkgbfPeLfqLm+rl4W3eGhBoyHDwcRkSbJt1o+S0TCJVYoWCJDwagMBiJmSchn/O3N9zZeccVZmf47G+WhfvVEUE0qBQBY9MLijRve/qcVjfSyAsGwEYlEZSgUlv3LS30Zp2XNWWN6zUkmWVZXV7tHDIRqakhxnAWNoVcalzdN8fnCF+eyGU0Srs8y3XY388bKJX+/eMpVCx6cNPOsyZWIGyuQUACOGYhkjGUsCX0sYCZjSVmTqlFLnmooTz357ottA7fd+cXT+w1VmvtCKIeInI5M0LYCxnQi0hw/Sq/1cRa+bn1d+KbL5q/+xVXP3w8CKhE3GDgGQ8gEdA1dP50xjRc2s2rx5pJJlz7z7q1jU5O718UkWSYPedXWNphFgG657Jm3fnrV/Mc9EOqMT7OBWMxzQyDgd1PevGZGvLH/x8XyR4r5655v6HPTZcltk69eOAUA4rGkdSjfzCyPWvKfAnnaxtsCP7r46ZV31vz1IQCoqKg1j+b+ysq4AQCvvropcsM35s353vl/5kd++XYDM5uxWFJ+UnxRBG/p0tW9b7z46W1Trl5wDwBMPMr1uzXrYmb6yeXJxp9fs+AhwDsOR9IE756YBIA7J/75wusueGbTVaP+xJeMnJl79Pb3+Yl7Ns8FgLo4G5+07uKHNvu+XzV3061XPjPNW7fOOAGpJwuAaTtvD97yzeSau2KLHizaBBxiE4pSN0zCbd9Zcts1Zz/lXDZsFl8+8nHnm1+ew9NvfNN56td7eO7vNt5yJBCKmrc02RD9fuXcxju+vfA3n0bzDutGu0MTEomEZmbzZ1ek1sJwX33oL+MmTfxKrTmzcZJT+JQAEnrejFf7v7BgS21n2hybtbPwglUWeSeH884ZyacOGqiEJB0qVRddc+tpryWTLGtqSHV5BgNxuu6rpzSUlPlffHTJuF9WoNZsRHGdEwBAUTKJBGnmbYGbvrnyDZ/hX/yH57/9q1gsKYcN28D33JPQt0/4n8u3b+6c2Z62v+DoTpekkIIMb30SGDVsBMrLg9q0fEKY+HDwMDp75bun7vVWmIpEIsETa2uNfY+Kl0/qG3rlsaXj7qqoqDUbG499890GwCGaYNx4UfJ55fJLc1Ze+wcANGns3Cl7d4jfZbJ5kNCKiCR7GRYUM4YMHIne0XKwyCPam1Wfk6JSWOkl43955uXxOBuJBLkAKFbx+MslJdaaWXUTflFRMdFsbJzpfFa+qbsNYwEEcfPY51b7wnjsPxfEZl165gMtdjYUFSa0IJIgggDBdvLo1+cUDC4fBlfbheyF4Asqt3xAxDDCrdN/cPeIuyZULuyVz7ctKI36Vj/64rWfWe2PGwBdj8Nzz7120rtvtpe8t2nLeVvf7pjrs6IuGdLQrCFIQGsHJeEynD5wVDHLBMAgEJjBQkANGBQx+g+1L6l7cXWDJH/s98kramNIyhRqui3/OE5pLBNADAIuG31fY9OOzFcCoRId9JdJQEO5Lny+AIYNOgeGNKFZFQA4iCktyUIwrFoGDLFHjr9r2M7KyjpjxYoDcXx3kDwe24/FhsvYxmF03sRJ52x9p+nOvJ2BhisDviiIARKEIQNGIeALQ7ELAh0QBe9HgZRylcpZ4e37/pn+wvDca2d3nk0rPnhSd2sp6bgoQApIUEK///ddN9o5LaRhaNYays0DIJw6YAQioVK4ygYVJc4AcSGjIIBZQ0ohOvLNvKc5fV0ymaTEiupuT727HQAGUwo1Kvmn18taWjJXa+WCCJJZI5dvQ3nvQegVOgmOa3uS7xI0cvGNPTUQJEROdXA2w2dM+8nyC4vZX48GoApTJQAsmr36O9msW8rCcYmZGA4ydit6hfvAqzKxV2UsSn+/7h/4qbVGPp/RUAZ2fZQZB4BTPV0DVgCaebNv767MRNdx2eW8yDodyDsZZHNpbNv9Dnw+A0IIMHtAoFC6OkSVADBcVtJxc0ins1csWvRBaSpVo7qzBtnNAHgh76O/3xrd17L3zPbcPrIdm7TWAAsYhondzduxc882SJZemZUKFu8Ql0QgaNaw3Rxpzis3T31XJDdeCoCmVtbLHgpAQscQkzffcemeUNiab8kgQKw8cWpodgFysGXHJmTtLKirEyICMx2wAQy4rgNX5WFIydAGt7Xa40FgVNXrHnsEhmEYMzOGjzjtPssSNhTJokIrlYOjM3CUjY/2/QOGFN4VKho+LlSjPA1wtePZBxLStjvRmXbG1E5rGJpIJHS8mwoc3Q5AAgkNxOTDyYmbI2XWAgIRs1IAg8gEQcIyfdjTsh1N6d0wpAnWfODcFz2hEHCUA61dAEwMBkFa+VymNwBs3JiiHgmAFwjFAAadUznsj4GwhNZeCiCocO5BIGZs2b4etpOFELJLOHzABjjKLobISggJ6XcaJt9b9RoQF6lU94TDxwUAj7k4/fax618r7997md+ICCIoIoKrslAqDwhGxu7AR01bYAjpqT11MYpEcFQODM+E+H1BOvnkSK1SGvHKKtFjbUCXcJiUq3H68MH3BEJ+sAYxMxyVBUOBiGCZPuzc9080t++BIcyCS/Q2z2A4bh4EYkk+6QugaWzNsOcAYGp9lerxABS0QDww+/qVMmgvB0gQkZJkQpBRCIA0tHbw3o510GxDkAQJzxAoV8FWeQgylM8qQTBKCy8Ye0pLLJbs1mbMcW1tV1ZCXKB/bQwc3O/egD8EYklaO9DseE1LVjCERGc2je1N78MyzWILFsyep2NNAkZOD/hiYFY8HhexbubxeHZ1qejXhEGoHnrnqqZd7ecokdel4VOkYQRB+5NA733E4K8iFCwDs4KrHGzdvV5pl0RJb1o7Z9l3RkMDccSF52l6sAYUStfMzDTl2oX3rVmlzUFD+zxg+U1ixSAICBIH4eS6eWz+aB20cr1rpKFYIRQKUr8vlN5/21XPDp0ybtEpCSR0rBsTInE8Np9ITGXDJEy48KnlLbtyJ2/ZktL/lfrpwmDYt8ESUSGEpQgCYIZmDa0VpJRoz7ZgR/MWmMKE47osyCeFz9177+yvP9vS3jF419Y9L90eW9QvlapR3QVCtwLAzJRIJCANydeeO3up69rvzq7/7g8ertlAROT2PblkumkJclS2kAgVgh7yMgFLWvhoz/voyKahmZUpA4j2Mp8hIj1n6Q1LoqX+qft2NC+/6fI53QaC6E7JE00lwyI94WtP1Ftk7Zr3xo9+7HWPpyoAlKy/I0X+zGatHAFifcBYCO9YQEIrG5t3vIW9rR8JTZ3uoCEnzQa8nt8ji8fNlwF3Wkda1t1+efdogug+tQekcY++4cKn6wzT+ODJ168bX1lZ3DxxZWVcEpF76hn9Hw74ogSWDgDFWrNSDhyVQ85pg+10YHfTByqfh+hTGn79tvu/uhaIi0Sqxp5YUWvOWvaDecES/292NO9ePqHys2sCdYfaExEZltATzpuzTJqi9fG68dewikkgqVEYn/E+B6zavDpy3/hVq9v2qaG2nYer8gApl4USAAliQEifGtT/bDn4DN8P731izOx4ZZ2RKBRDJ1Z4HacffuPJcTpr3t27X3n171PVu2KxpDyW8Fh89s1PJWmQnnD+3HpW5taZy8Zfc6GKG8wHNu+F+V6ce+7p57Zd9eMvnzdkZMkN/foHXwhFZE6awmBNgjUY0I5mh7TRvPeKmoHPHhr5zWyc5EysqDVnvTRhXjBs/GbHB+/VTaj8Y7caxn/ZZNfXIa6ODIvw75fMf/nGi56eJwwghk9sbx+Y0TOAGfGlp19/6SM/v+RL96256Ixp/LWBv+Yxp83gm7/1/AwvmIoftutbbIjeUP34uPFfe2LTz771XLkXgnsgHInvT3k8Dn8jF7rChiUw6evP1N90WSrp6VJMHl25iqnA6H4NNC0D8Z/85dyr/+23D323cua6h+9qPBMAfVzeX5wHuPXKZ8d9v3rupusuqS0/4orHWj/grezfWsf+urqtft7K/uL/vc3/97JJ1fOfgDgqyR/RgB4qZct39JpcBGHi2CfHjT//iU1XDp89sLa2wdz0572RV1/dG3k9uS2wePFmX1ErPtEIMpjAIADiby+nF1qWf7RtZ7XWgGH4hMv2Rotz33to2vL5zPrD2Su+NwFISqBG4zMMSu1X31QKKaTU/u7SUYIws3GSM+78ObFRZw/+xZXXnhdqa8lGITRJg+xQIIKOTNudFWPKnjq45X44AJglEak1L+z72Ul9ej/Ykm6HlF7BQrkagUAAb9Sv37Yk9eaC59bfOPkCN27U81R1IsflmJkmTZppzJr9Y6dxaXpzMBAZ0tHZBiklwAzLDCBn55oCpIeeUR9pngogkSD9L14gXpi7feuVtr6GYd3d0tqhHMdV+XxeO3Zea23rTKZDjaw4pX/ybz+6T7ugm5NT+UTPCtbX18uZMyc5b76091eRUGRIa7rJUa7Ltm2z4zjc3pl2wsFQ7w6t4pQgPXz4EYalvSFJwM2604OBcJmjbAgBCYIAIEAklHYRCESMVYubZjCf8BlJxOMsqqur3XdWtQw2Td/t7Z3esDTIG3MGgUiQ0d6Z1qY0J659reUrXafcD5rRq6khtXx5nSEEf91181pQ8SmAZoA1QCSIYbPPb54PwPDO04kblq6q8vbg5sWFIV+4NJ/PM3kz3l0rzKS10pFIyCJXVHpag0MB8Ialq6urXWnQA36/JRjM+5MWr2oJrTUH/AEyTK4lIoeZJU7osDQUM5Oh6a8t6ZYP/f6AAKCpa8NZs5bkk21tbXtDUTEPwOGHpVEYlh5VVfpoc3PzJksGSWm2AVbCgBKCHZ8RQHNL2w6zb/TBglvRJ/IIFOyPGFpdso8E/9zvD5DW7CqXldasiKBIwAkGQuTaatppoyJ7mFkcdliaDgxLK5LW7eGIX5RESqxwqEQG/RHp94XNaK+gFFL9x5lnUjtSED1hWJrI+wLE6DG956dbWxv6lpVZgUBIhkMlMuAPyj6lpb72TOuGdqv0kcLZ1x+bDBUQ0uteab3TbwWrW1s6NJgQiQSFotyakedHf8VxFlRwJT2Bijw3LG0f6fdb9ys3bzqOJq2IA8GAY2snXlEdaih+7qh8K/6/U2HQWDCzSCaT3u+HfO2sp1E8zqLId5Hn4t/4nD6nz+lQ+l8X2a9qS4S4ygAAAABJRU5ErkJggg=="/></svg>`

// Where a vault opens from the band: Obsidian for a local one Obsidian lists
// (or may list: not checked yet), the browser for a remote one with a web UI;
// null when it opens nowhere, and the band then draws its name alone.
function openTarget(row: VaultRow): 'obsidian' | 'browser' | null {
  if (row.type !== 'remote' && row.path) {
    return row.isKnownToObsidian === false ? null : 'obsidian'
  }

  return row.uiUrl ? 'browser' : null
}

async function openVault($: EngineInterface, row: VaultRow) {
  if (row.type !== 'remote' && row.path) {
    await openInObsidian($, row)
  } else if (row.uiUrl) {
    await openInBrowser($, row)
  } else {
    $.ui.toast(t('band.noOpen', { name: row.name }))
  }
}

// ---- Plugin update ------------------------------------------------------------------
const REPO_URL = 'https://github.com/tboome33/obsidian-mcp-router'
const LATEST_MANIFEST = 'https://raw.githubusercontent.com/tboome33/obsidian-mcp-router/main/.claude-plugin/plugin.json'
// Obsidian's mark, in its purple, before the button that opens a local vault in
// The administration's six sections — the router's own settings; this
// workspace's are the Configuration tab — in order, each with its mark for the
// settings page's side list: a grey line icon on the desktop, a glyph on the
// terminal (WireGuard's glyph is a dot, coloured by its state when drawn).
const ADMIN_SECTIONS = ['general', 'open', 'family', 'access', 'create', 'wireguard', 'register', 'unregister'] as const
type AdminSectionName = (typeof ADMIN_SECTIONS)[number]
const sectionIcon = (d: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="${d}" fill="none" stroke="#8c8c8c" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const SECTION_MARKS: Record<AdminSectionName, { svg: string; glyph: string }> = {
  general: { svg: sectionIcon('M2 4.5h12M2 8h12M2 11.5h12M5 3v3M11 6.5v3M7 10v3'), glyph: '⚙' },
  open: { svg: sectionIcon('M6.5 3H3v10h10V9.5M9 3h4v4M13 3L7.5 8.5'), glyph: '↗' },
  family: { svg: sectionIcon('M2.5 7.5L8 3l5.5 4.5M4 6.5v6.5h8V6.5M6.5 13v-3h3v3'), glyph: '⌂' },
  access: { svg: sectionIcon('M4.5 7V5a3.5 3.5 0 017 0v2M3.5 7h9v6.5h-9zM8 9.5v2'), glyph: '◈' },
  create: { svg: sectionIcon('M8 2.5a5.5 5.5 0 110 11 5.5 5.5 0 010-11zM8 5.5v5M5.5 8h5'), glyph: '+' },
  wireguard: { svg: sectionIcon('M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4l5-2zM5.8 8l1.6 1.6L10.5 6.5'), glyph: '●' },
  register: { svg: sectionIcon('M6.5 9.5l3-3M5 8L3.5 9.5a2.1 2.1 0 003 3L8 11M8 5l1.5-1.5a2.1 2.1 0 013 3L11 8'), glyph: '⊕' },
  unregister: { svg: sectionIcon('M8 2.5a5.5 5.5 0 110 11 5.5 5.5 0 010-11zM5.5 8h5'), glyph: '−' },
}
// Obsidian (a surface with no SVG element keeps 💎). From LobeHub's icons
// (@lobehub/icons-static-svg 1.98.0, obsidian-color.svg, MIT).
const OBSIDIAN_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M9.643 14.012c.615-.183 1.605-.465 2.745-.534-.684-1.725-.849-3.235-.716-4.579.153-1.552.7-2.847 1.234-3.95.114-.235.223-.454.328-.664.149-.297.289-.577.42-.86.217-.47.378-.885.46-1.27.08-.38.08-.719-.014-1.044-.095-.325-.297-.675-.681-1.06a1.6 1.6 0 00-1.475.36l-4.95 4.453a1.602 1.602 0 00-.512.952l-.427 2.83c.67.592 2.327 2.317 3.335 4.71.09.213.174.432.253.656zM5.855 9.937c-.024.1-.057.197-.099.29L3.14 16.058a1.602 1.602 0 00.313 1.772l4.117 4.24c2.102-3.102 1.795-6.02.835-8.3-.728-1.73-1.832-3.083-2.55-3.833z" fill="#A88BFA"/><path d="M8.52 22.57c.073.01.146.018.22.02.781.023 2.095.091 3.16.288.87.16 2.593.642 4.011 1.056 1.082.316 2.197-.548 2.354-1.664.115-.814.33-1.735.725-2.58l-.009.004c-.67-1.87-1.523-3.077-2.417-3.847a5.294 5.294 0 00-2.777-1.258c-1.541-.216-2.952.189-3.841.45.532 2.218.368 4.828-1.425 7.53z" fill="#A88BFA"/><path d="M19.676 18.538a69.072 69.072 0 001.858-2.952.811.811 0 00-.061-.901c-.516-.684-1.504-2.075-2.042-3.362-.554-1.323-.636-3.378-.64-4.378a1.708 1.708 0 00-.359-1.051L15.235 1.83a3.757 3.757 0 01-.076.545c-.107.503-.307 1.004-.536 1.498-.135.29-.29.601-.446.915-.105.21-.21.42-.31.626-.517 1.068-.998 2.227-1.132 3.59-.125 1.262.046 2.73.814 4.484.128.01.257.025.386.043a6.364 6.364 0 013.327 1.506c.916.79 1.743 1.921 2.414 3.5z" fill="#A88BFA"/></svg>'
// The marks before a vault's open links (the panel redesign): a remote vault's
// web UI in the browser, the same in Claude's own browser pane.
const GLOBE_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="4.8" fill="#2A78D6"/><path d="M5.2 6.6c1.2.5 2.4.4 3.4-.2M6.4 10.4c1-.4 2.2-.3 3.4.4" fill="none" stroke="#9CC4F2" stroke-width="0.9" stroke-linecap="round"/><ellipse cx="8" cy="8" rx="7.3" ry="2.3" fill="none" stroke="#2A78D6" stroke-width="1.1" transform="rotate(-22 8 8)"/></svg>'
// Claude's own mark: the app's built-in browser. From LobeHub's icons
// (@lobehub/icons-static-svg 1.98.0, claude-color.svg, MIT).
const CLAUDE_PANE_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" fill="#D97757" fill-rule="nonzero"/></svg>'
// The octicon "mark-github" (MIT), grey so it reads on a light and a dark pane.
// The octicon "gear" (MIT), in the same grey: the key to the administration
// console, at the menu's right beside GitHub's mark.
const GEAR_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#6e7681" d="M8 0a8.2 8.2 0 0 1 .701.031C9.444.095 9.99.645 10.16 1.29l.288 1.107c.018.066.079.158.212.224.231.114.454.243.668.386.123.082.233.09.299.071l1.103-.303c.644-.176 1.392.021 1.82.63.27.385.506.792.704 1.218.315.675.111 1.422-.364 1.891l-.814.806c-.049.048-.098.147-.088.294.016.257.016.515 0 .772-.01.147.04.246.088.294l.814.806c.475.469.679 1.216.364 1.891a7.977 7.977 0 0 1-.704 1.217c-.428.61-1.176.807-1.82.63l-1.102-.302c-.067-.019-.177-.011-.3.071a5.909 5.909 0 0 1-.668.386c-.133.066-.194.158-.211.224l-.29 1.106c-.168.646-.715 1.196-1.458 1.26a8.006 8.006 0 0 1-1.402 0c-.743-.064-1.289-.614-1.458-1.26l-.289-1.106c-.018-.066-.079-.158-.212-.224a5.738 5.738 0 0 1-.668-.386c-.123-.082-.233-.09-.299-.071l-1.103.303c-.644.176-1.392-.021-1.82-.63a8.12 8.12 0 0 1-.704-1.218c-.315-.675-.111-1.422.363-1.891l.815-.806c.05-.048.098-.147.088-.294a6.214 6.214 0 0 1 0-.772c.01-.147-.038-.246-.088-.294l-.815-.806C.635 6.045.431 5.298.746 4.623a7.92 7.92 0 0 1 .704-1.217c.428-.61 1.176-.807 1.82-.63l1.102.302c.067.019.177.011.3-.071.214-.143.437-.272.668-.386.133-.066.194-.158.211-.224l.29-1.106C6.009.645 6.556.095 7.299.03 7.53.01 7.764 0 8 0Zm-.571 1.525c-.036.003-.108.036-.137.146l-.289 1.105c-.147.561-.549.967-.998 1.189-.173.086-.34.183-.5.29-.417.278-.97.423-1.529.27l-1.103-.303c-.109-.03-.175.016-.195.045-.22.312-.412.644-.573.99-.014.031-.021.11.059.19l.815.806c.411.406.562.957.53 1.456a4.709 4.709 0 0 0 0 .582c.032.499-.119 1.05-.53 1.456l-.815.806c-.081.08-.073.159-.059.19.162.346.353.677.573.989.02.03.085.076.195.046l1.102-.303c.56-.153 1.113-.008 1.53.27.161.107.328.204.501.29.447.222.85.629.997 1.189l.289 1.105c.029.109.101.143.137.146a6.6 6.6 0 0 0 1.142 0c.036-.003.108-.036.137-.146l.289-1.105c.147-.561.549-.967.998-1.189.173-.086.34-.183.5-.29.417-.278.97-.423 1.529-.27l1.103.303c.109.029.175-.016.195-.045.22-.313.411-.644.573-.99.014-.031.021-.11-.059-.19l-.815-.806c-.411-.406-.562-.957-.53-1.456a4.709 4.709 0 0 0 0-.582c-.032-.499.119-1.05.53-1.456l.815-.806c.081-.08.073-.159.059-.19a6.464 6.464 0 0 0-.573-.989c-.02-.03-.085-.076-.195-.046l-1.102.303c-.56.153-1.113.008-1.53-.27a4.44 4.44 0 0 0-.501-.29c-.447-.222-.85-.629-.997-1.189l-.289-1.105c-.029-.11-.101-.143-.137-.146a6.6 6.6 0 0 0-1.142 0ZM11 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9.5 8a1.5 1.5 0 1 0-3.001.001A1.5 1.5 0 0 0 9.5 8Z"/></svg>'
// The gear held down, while the console is in sight: the same mark in the
// router's purple, as the open tab's name — no grey ground under it, which
// drew a grey square over the grey gear (maintainer, on screen, v0.119.0).
const GEAR_MARK_LIT = GEAR_MARK.replace('#6e7681', ROUTER_PURPLE)
const GITHUB_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#6e7681" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>'

// SemVer: x.y.z, an optional -prerelease (below its release), +build ignored.
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const isVersion = (v: unknown): v is string => typeof v === 'string' && SEMVER.test(v)
function compareVersions(x: string, y: string) {
  const a = SEMVER.exec(x)
  const b = SEMVER.exec(y)
  if (!a || !b) {
    return 0
  }
  for (let i = 1; i <= 3; i += 1) {
    if (Number(a[i]) !== Number(b[i])) {
      return Number(a[i]) > Number(b[i]) ? 1 : -1
    }
  }
  if (!a[4] || !b[4]) {
    return a[4] ? -1 : b[4] ? 1 : 0
  }
  const pa = a[4].split('.')
  const pb = b[4].split('.')
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if (pa[i] === undefined || pb[i] === undefined) {
      return pa[i] === undefined ? -1 : 1
    }
    const na = /^\d+$/.test(pa[i]!) ? Number(pa[i]) : null
    const nb = /^\d+$/.test(pb[i]!) ? Number(pb[i]) : null
    if (pa[i] !== pb[i]) {
      if (na !== null && nb !== null) {
        return na > nb ? 1 : -1
      }
      if (na !== null || nb !== null) {
        return na !== null ? -1 : 1
      }

      return pa[i]! > pb[i]! ? 1 : -1
    }
  }

  return 0
}
const isNewer = (latest: string, installed: string) => compareVersions(latest, installed) > 0

async function installedVersion($: EngineInterface) {
  const root = pluginRoot($)
  try {
    const manifest = root ? (JSON.parse(await $.fs.read(`${root}/.claude-plugin/plugin.json`)) as { version?: string }) : null

    return isVersion(manifest?.version) ? manifest.version : null
  } catch {
    return null
  }
}

// GitHub's manifest on main against the plugin's own: the pane's badge.
async function checkUpdate($: EngineInterface) {
  const installed = await installedVersion($)
  // GitHub silent: the version it last announced stands, badge included.
  const known = (await read($, updateState))?.latest ?? null
  let latest: string | null = null
  try {
    const answer = $.http.fetch(LATEST_MANIFEST).then(res => (res.ok ? (JSON.parse(res.text) as { version?: string }).version : undefined))
    const late = $.clock.sleep(8_000).then(() => undefined)
    const found = await Promise.race([answer, late])
    latest = isVersion(found) ? found : known
  } catch {
    latest = known
  }
  await update($, updateState, now => ({
    installed,
    latest,
    isAvailable: !!installed && !!latest && isNewer(latest, installed),
    isRunning: false,
    log: now?.log ?? null,
  }))
}

// The footer's switch, read from the plugin's store when a session starts.
async function startAutoUpdate($: EngineInterface) {
  const stored = await $.store.get('autoUpdate').catch(() => undefined)
  await update($, autoUpdate, () => stored === true)
}

// Switched from the footer, kept for the next sessions. Switched on while a
// newer version waits, it is applied at once rather than at the next start.
async function setAutoUpdate($: EngineInterface, isOn: boolean) {
  await update($, autoUpdate, () => isOn)
  await $.store.set('autoUpdate', isOn).catch(() => undefined)
  $.ui.toast(t(isOn ? 'update.autoOn' : 'update.autoOff'))
  await applyIfAuto($)
}

// The switch on and GitHub announcing a newer version: the pane runs the
// update its "Mettre à jour" key runs, once the check has answered.
async function applyIfAuto($: EngineInterface) {
  if (host === 'terminal') {
    return
  }
  const state = await read($, updateState)
  if ((await read($, autoUpdate)) && state?.isAvailable && !state.isRunning) {
    await updatePlugin($)
  }
}

// The marketplace the plugin was installed from, read off its folder
// (…/cache/<marketplace>/obsidian-router/<version>); the project's own else.
function marketplaceOf($: EngineInterface) {
  const parts = (pluginRoot($) ?? '').split(/[\\/]/)
  const at = parts.lastIndexOf('obsidian-router')

  const found = at > 1 && parts[at - 2] === 'cache' ? parts[at - 1]! : ''

  // It reaches cmd /c: a plain name only — no &, |, quotes or spaces.
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(found) ? found : 'obsidian-mcp-router-marketplace'
}

// The versions Claude Code has installed, read from it per scope — before the
// update, to know which scopes to update, and after, to report what landed,
// not what GitHub announced. Each scope apart: a `local` install is updated as
// local, a `project` one as project, and a scope with no install here is not
// asked at all (Claude Code refuses it: "not installed at scope project").
// Since v0.136.0 the router no longer creates folder installs, so most
// machines have only the user one; asking `--scope project` there failed
// every time, and the pane reported the update as failed.
type Scope = 'user' | 'project' | 'local'
const SCOPES: Scope[] = ['local', 'project', 'user']
// Per scope: is there an install here at all, and its version — `null` when
// one of the scope's rows has no version the pane can read. Presence and
// version are kept apart: a row whose version is unreadable is still an
// install to update, and its readback then cannot count as "landed".
type Installs = Record<Scope, { present: boolean; version: string | null }>
// This session's project folder, from session.start: the list holds every
// project's installs, and only this one's is what its update changed.
let projectDir: string | null = null
// The workspace's name, as the pane's header shows it: its folder's last part.
const workspaceName = () => (projectDir ?? '').split(/[\\/]/).filter(Boolean).pop() ?? ''
async function installedNow($: EngineInterface, plugin: string): Promise<Installs | null> {
  try {
    const listed = await runClaude($, ['plugin', 'list', '--json'])
    // A failed list is no answer, even when its output happens to parse.
    if (listed.exitCode !== 0) {
      return null
    }
    const entries = JSON.parse(listed.stdout) as { id?: string; version?: string; scope?: string; projectPath?: string }[]
    if (!Array.isArray(entries)) {
      return null
    }
    const isHere = (e: { scope?: string; projectPath?: string }) =>
      e.scope === 'user' || (!!projectDir && !!e.projectPath && samePath(e.projectPath) === samePath(projectDir))
    // The lowest of a scope's installs: one left behind is not "updated".
    const of = (scope: Scope) => {
      const rows = entries.filter(e => e.id === plugin && e.scope === scope && isHere(e))
      const version = rows.every(e => isVersion(e.version))
        ? rows
            .map(e => e.version as string)
            .reduce<string | null>((x, y) => (x === null || compareVersions(y, x) < 0 ? y : x), null)
        : null
      return { present: rows.length > 0, version }
    }

    return { user: of('user'), project: of('project'), local: of('local') }
  } catch {
    return null
  }
}

// Claude Code's own commands, through cmd on Windows (claude is a .cmd shim
// there): the marketplace is fetched again, then the plugin updated where it
// is installed — this project and the user's own scope.
async function runClaude($: EngineInterface, args: string[]) {
  const argv = (await $.env.get('APPDATA')) ? ['cmd', '/c', 'claude', ...args] : ['claude', ...args]

  return $.process.run(argv, { timeoutMs: 180_000 })
}

// Claude Code refuses to fetch a marketplace whose repository no longer holds
// the installed commit. The panel says where to read about it, and never
// reinstalls by itself: the address may really have changed hands.
const isMarketRefused = (text: string) => /address may belong to somebody else/i.test(text)

async function updatePlugin($: EngineInterface) {
  const now = await read($, updateState)
  if (now?.isRunning || (await read($, busy))) {
    return
  }
  await update($, updateState, s => (s ? { ...s, isRunning: true, log: null } : s))
  const held = await holdPane($, t('update.doing'))
  const market = marketplaceOf($)
  const plugin = `obsidian-router@${market}`
  try {
    const fetched = await runClaude($, ['plugin', 'marketplace', 'update', market])
    if (fetched.exitCode !== 0) {
      if (isMarketRefused(`${fetched.stderr}\n${fetched.stdout}`)) {
        throw new Error(t('update.refused'))
      }
      throw new Error(fetched.stderr.trim() || fetched.stdout.trim() || `exit ${fetched.exitCode}`)
    }
    // Which scopes have an install here: only those are updated.
    const present = await installedNow($, plugin)
    if (!present) {
      throw new Error('claude plugin list --json')
    }
    const scopes = SCOPES.filter(s => present[s].present)
    if (scopes.length === 0) {
      throw new Error(`${plugin}: no install (user, project or local)`)
    }
    const results: { scope: Scope; run: Awaited<ReturnType<typeof runClaude>> }[] = []
    for (const scope of scopes) {
      results.push({ scope, run: await runClaude($, ['plugin', 'update', plugin, '--scope', scope]) })
    }
    const failures = results.filter(r => r.run.exitCode !== 0)
    if (failures.length === results.length) {
      const first = failures[0]!
      throw new Error(first.run.stderr.trim() || first.run.stdout.trim() || `exit ${first.run.exitCode}`)
    }
    await checkUpdate($)
    const state = await read($, updateState)
    const latest = state?.latest ?? null
    const installs = await installedNow($, plugin)
    // Every scope whose update ran must be read back; one that is not is not
    // counted as updated — the whole result is then "unverified".
    const ran = results.filter(r => r.run.exitCode === 0).map(r => installs?.[r.scope].version ?? null)
    const landed = ran.length > 0 && ran.every((v): v is string => typeof v === 'string')
      ? ran.reduce((x, y) => (compareVersions(y, x) < 0 ? y : x))
      : null
    const before = state?.installed ?? null
    const log =
      (landed === null
        ? t('update.unverified')
        : before && compareVersions(landed, before) <= 0
          ? t('update.unchanged', { version: landed })
          : latest && compareVersions(landed, latest) < 0
            ? t('update.partial', { version: landed, latest })
            : t('update.done', { version: landed })) +
      failures
        .map(f => ` ${t('update.scopeFailed', { scope: f.scope, error: f.run.stderr.trim() || `exit ${f.run.exitCode}` })}`)
        .join('')
    const isCurrent = failures.length === 0 && !!landed && (!latest || compareVersions(landed, latest) >= 0)
    await update($, updateState, s => (s ? { ...s, isRunning: false, isAvailable: s.isAvailable && !isCurrent, log } : s))
    $.ui.toast(log)
  } catch (err) {
    await update($, updateState, s => (s ? { ...s, isRunning: false, log: t('update.failed', { error: message(err) }) } : s))
  }
  await releasePane($, held)
}

// ---- Creating a vault --------------------------------------------------------------
// The library's conventions, by id: the snippet files the router ships.
const RECOMMENDED_CONVENTIONS = [
  'roadmap-discipline',
  'default-vault-health-check',
  'wiki-query-first',
  'path-disambiguation',
  'source-type',
  'languages',
  'heading-hierarchy',
  'auto-enrichment',
]

async function conventionIds($: EngineInterface) {
  const root = pluginRoot($)
  try {
    const entries = root ? await $.fs.list(`${root}/skills/conventions/snippets`) : []
    const ids = entries
      .filter(e => e.kind === 'file' && e.name.endsWith('.md'))
      .map(e => e.name.slice(0, -3))
      .filter(id => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id))

    return ids.length > 0 ? ids.sort() : RECOMMENDED_CONVENTIONS
  } catch {
    return RECOMMENDED_CONVENTIONS
  }
}

// Where a new vault goes by default: the config's vaultsRoot, else the
// folder most registered vaults sit in.
async function defaultVaultRoot($: EngineInterface, configPath: string) {
  try {
    const config = JSON.parse(await $.fs.read(configPath)) as RouterConfig & { vaultsRoot?: string }
    if (typeof config.vaultsRoot === 'string' && config.vaultsRoot) {
      return config.vaultsRoot
    }
    const counts = new Map<string, number>()
    for (const entry of Object.values(config.vaultsById ?? {})) {
      const parent = entry.path?.replace(/[\\/][^\\/]+[\\/]?$/, '')
      if (parent) {
        counts.set(parent, (counts.get(parent) ?? 0) + 1)
      }
    }

    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  } catch {
    return null
  }
}

// The vault's languages, read as the router reads them (parseLanguagesValue,
// src/helpers/convention-languages.mjs): ISO 639-1 codes, none twice. Null
// when the field holds none, or anything else — nothing is dropped in silence,
// and nothing is created that its conventions would then refuse.
const ISO_639_1 = new Set(
  (
    'aa ab ae af ak am an ar as av ay az ba be bg bi bm bn bo br bs ca ce ch co cr cs cu cv cy ' +
    'da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht ' +
    'hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky ' +
    'la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny ' +
    'oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss ' +
    'st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo ' +
    'za zh zu'
  ).split(' '),
)
const languagesOf = (text: string) => {
  const tokens = text.replace(/[[\]]/g, ' ').split(/[\s,;]+/).filter(Boolean)
  const codes = tokens.map(code => code.toLowerCase())
  const isEach = tokens.every(code => /^[A-Za-z]{2}$/.test(code) && ISO_639_1.has(code.toLowerCase()))

  return codes.length > 0 && isEach && new Set(codes).size === codes.length ? codes : null
}

// ---- After the creation: the vault's first opening ------------------------------
// A vault just created is in no Obsidian yet. Obsidian lists a vault once the
// person has opened its folder ("Open folder as vault"), and runs its plugins
// (Local REST API among them) once they have trusted its author. Until then
// the vault does not answer, and that is the next step, not a failure: the
// console says what to do, asks the vault's port every few seconds, and
// installs the conventions by itself when it answers.
const CREATE_POLL_MS = 3_000
// Long enough to find the folder in Obsidian's picker and read its trust
// question; after it the console stops asking and says so.
const CREATE_WAIT_MS = 10 * 60_000
let createWatch: Timer | null = null
// Bumped at every stop: a tick of a watch that was stopped writes nothing.
let createWatchId = 0

function stopCreateWatch() {
  createWatch?.cancel()
  createWatch = null
  createWatchId += 1
}

// Is the folder missing from Obsidian's own list? True only when the list was
// read and does not name it: an unreadable list is no evidence (the same rule
// as the 💎, markObsidianKnown).
async function isAbsentFromObsidian($: EngineInterface, path: string) {
  for (const registry of await obsidianRegistries($)) {
    try {
      const parsed = JSON.parse(await $.fs.read(registry)) as { vaults?: Record<string, { path?: string }> }
      const known = Object.values(parsed.vaults ?? {}).some(v => typeof v?.path === 'string' && samePath(v.path) === samePath(path))

      return !known
    } catch {
      // Not here: the next place, if any.
    }
  }

  return false
}

type Settled = 'ready' | 'waiting' | 'failed' | 'busy'

// One look at the vault just created, and what follows from it. `first` is the
// look right after the creation, `tick` the watch's, `manual` the person's
// press. A vault that does not answer yet is left `waiting`, in silence but
// for a press, which is told so. One that answers gets its conventions; a
// refusal then is a real failure (`failed`), kept for the folded details.
async function settleCreated($: EngineInterface, mode: 'first' | 'tick' | 'manual'): Promise<Settled> {
  const now = await read($, createdVault)
  if (!now || now.phase === 'installing') {
    return 'busy'
  }
  if (now.phase === 'ready') {
    return 'ready'
  }
  const before = now.phase
  const put = (edit: (v: CreatedVault) => CreatedVault) =>
    update($, createdVault, v => (v && v.vault === now.vault ? edit(v) : v))
  // null: no port to ask, so nothing is known of it.
  const answered = now.url ? await probe($, now.url) : null
  if (answered === false || (answered === null && (mode === 'tick' || now.ids.length === 0))) {
    if (mode === 'manual') {
      $.ui.toast(t('create.notYet', { name: now.name }))
    }

    return before === 'waiting' ? 'waiting' : 'failed'
  }
  if (now.ids.length === 0) {
    await put(v => ({ ...v, phase: 'ready', detail: null, showDetail: false }))

    return 'ready'
  }
  const said: { why: string | null } = { why: null }
  await put(v => ({ ...v, phase: 'installing' }))
  const outcome = await act($, {
    doing: t('create.conventionsDoing', { name: now.name }),
    done: t('create.conventionsDone', { name: now.name }),
    tool: 'install_conventions',
    args: () => ({ vault: now.vault, ids: now.ids, ...(now.ids.includes('languages') ? { languages: now.languages } : {}) }),
    failed: why => {
      said.why = why
    },
  })
  if (outcome === 'done') {
    await put(v => ({ ...v, phase: 'ready', detail: null, showDetail: false }))

    return 'ready'
  }
  if (outcome === 'busy') {
    await put(v => ({ ...v, phase: before }))

    return 'busy'
  }
  // Refused by a vault that answers, or once the wait is over: a failure.
  // Refused while nothing says the vault is open yet: still the wait.
  const isStillWaiting = before === 'waiting' && answered !== true
  await put(v => ({ ...v, phase: isStillWaiting ? 'waiting' : 'failed', detail: said.why }))
  if (isStillWaiting && mode === 'manual') {
    $.ui.toast(t('create.notYet', { name: now.name }))
  }

  return isStillWaiting ? 'waiting' : 'failed'
}

// Asks the created vault's port every few seconds, for a bounded time.
function watchCreated($: EngineInterface) {
  stopCreateWatch()
  const mine = createWatchId
  let waited = 0
  let isLooking = false
  const tick = async () => {
    if (mine !== createWatchId) {
      return
    }
    // Time passes at every period, looked at or not: a look still under way
    // (a slow answer) skips this one, not its three seconds.
    waited += CREATE_POLL_MS
    if (isLooking) {
      return
    }
    isLooking = true
    try {
      const settled = await settleCreated($, 'tick')
      if (mine !== createWatchId) {
        return
      }
      if (settled === 'ready' || settled === 'failed') {
        stopCreateWatch()
      } else if (waited >= CREATE_WAIT_MS && settled === 'waiting') {
        stopCreateWatch()
        await update($, createdVault, v => (v && v.phase === 'waiting' ? { ...v, phase: 'timedOut' as const } : v))
      }
    } finally {
      isLooking = false
    }
  }
  createWatch = $.clock.every(CREATE_POLL_MS, () => void tick().catch(() => undefined))
}

// A wait the last session (or the module an update replaced) left under way
// has no timer any more: it starts again, for its whole time.
async function resumeCreated($: EngineInterface) {
  stopCreateWatch()
  const now = await read($, createdVault)
  if (now && (now.phase === 'waiting' || now.phase === 'installing')) {
    await update($, createdVault, v => (v ? { ...v, phase: 'waiting' as const } : v))
    watchCreated($)
  }
}

// The person's own look ("Vérifier maintenant", "Réessayer").
async function retryCreated($: EngineInterface) {
  const settled = await settleCreated($, 'manual')
  if (settled === 'ready' || settled === 'failed') {
    stopCreateWatch()
  }
}

// The person moves on: the form is back. Conventions still waited for are
// dropped with it, which is why this is their press and never the console's.
async function dismissCreated($: EngineInterface) {
  stopCreateWatch()
  await update($, createdVault, () => null)
}

async function copyVaultPath($: EngineInterface, path: string) {
  const copied = await $.ui.copy({ text: path }).catch(() => ({ isCopied: false as const }))
  $.ui.toast(copied.isCopied ? t('create.pathCopied') : t('create.pathNotCopied'))
}

// Shows the vault's folder in the system's file manager: only a folder that
// exists, and only where the person's screen is this machine's.
async function openVaultFolder($: EngineInterface, path: string) {
  if (await isFarFromScreen($)) {
    await update($, failure, () => t('create.farFolder'))

    return
  }
  const kind = await $.fs.stat(path).then(
    s => s.kind,
    () => null,
  )
  if (kind !== 'dir') {
    await update($, failure, () => t('create.noFolder', { path }))

    return
  }
  const lastError = await launch($, path)
  if (lastError !== null) {
    await update($, failure, () => t('error.link', { error: lastError }))
  }
}

// A new local vault: the router's sealed preview (plan_vault), then the
// creation with that seal (provision_vault), then its first opening, which is
// the person's (see above), then the conventions chosen (install_conventions),
// by themselves once the vault answers.
// `sent`: the form of the memory pane as it was when the person pressed.
async function createVault($: EngineInterface, defaultRoot: string | null | undefined, sent?: CreateForm) {
  if (await read($, busy)) {
    return
  }
  // One vault at a time: the one just created is not created again.
  if (await read($, createdVault)) {
    return
  }
  const form = sent ?? (await read($, createForm))
  const name = form.name.trim()
  if (!name) {
    await update($, createProblem, () => ({ field: 'name' as const, text: t('create.invalidName') }))

    return
  }
  const codes = form.conventions.includes('languages') ? languagesOf(form.languages) : []
  if (!codes) {
    await update($, createProblem, () => ({ field: 'languages' as const, text: t('create.invalidLanguages') }))

    return
  }
  await update($, createProblem, () => null)
  const sep = defaultRoot?.includes('\\') ? '\\' : '/'
  const path = form.path.trim() || (defaultRoot ? `${defaultRoot}${sep}${name}` : '')
  // obsidian://open?vault=… only opens a vault Obsidian lists; for any other
  // Obsidian pops "vault not found" up. A folder its list does not name is
  // therefore not opened by the router, nor waited for by it: the console
  // waits, below. (The router refuses that launch too, after v0.129.1; this
  // keeps an older router from making it.)
  const isUnknown = path ? await isAbsentFromObsidian($, path) : false
  const base = {
    name,
    ...(path ? { path } : {}),
    wikiMode: { mode: form.mode },
    open: !isUnknown,
    probe: !isUnknown,
    bindToWorkspace: form.bind,
  }
  let seal: string | null = null
  try {
    const plan = JSON.parse(await call($, 'plan_vault', base)) as { approvedPlanSha256?: string }
    seal = typeof plan.approvedPlanSha256 === 'string' ? plan.approvedPlanSha256 : null
  } catch (err) {
    await update($, failure, () => plainly(message(err)))

    return
  }
  if (!seal) {
    await update($, failure, () => t('create.noSeal'))

    return
  }
  const sealed = seal
  // The router names the vault it registers (its slug): the conventions go to
  // that name. Its folder and its plain loopback port come with it.
  const made: { slug: string; path: string | null; url: string | null } = { slug: name, path: path || null, url: null }
  const outcome = await act($, {
    doing: t('create.doing', { name }),
    done: t('create.done', { name }),
    tool: 'provision_vault',
    args: () => ({ ...base, approvedPlanSha256: sealed }),
    answer: text => {
      try {
        const said = JSON.parse(text) as { slug?: unknown; path?: unknown; insecurePort?: unknown }
        made.slug = typeof said.slug === 'string' && said.slug !== '' ? said.slug : name
        made.path = typeof said.path === 'string' && said.path !== '' ? said.path : made.path
        // A port is a whole number in range, or nothing: the look stays on 127.0.0.1.
        const port = said.insecurePort
        made.url = Number.isInteger(port) && (port as number) > 0 && (port as number) < 65536 ? `http://127.0.0.1:${port as number}/` : null
      } catch {
        made.slug = name
      }
    },
  })
  if (outcome !== 'done') {
    return
  }
  // Another one filled in meanwhile stays.
  await update($, createForm, now => (sent && (now.name !== sent.name || now.path !== sent.path) ? now : { ...EMPTY_CREATE, conventions: now.conventions, languages: now.languages, mode: now.mode, isBegun: true,
    // The next one is linked to nothing either, unless that is ticked again.
    ...(sent ? { bind: false } : {}) }))
  await update($, createdVault, () => ({
    vault: made.slug,
    name,
    path: made.path,
    url: made.url,
    ids: form.conventions,
    languages: codes,
    phase: 'waiting' as const,
    detail: null,
    showDetail: false,
  }))
  readSoon($)
  const settled = await settleCreated($, 'first')
  if (settled === 'waiting' || settled === 'busy') {
    watchCreated($)
  }
}

// The vault just created, in the place of its form, in this pane as in the memory's.
function drawCreated($: EngineInterface, { Box, Text, Button }: { Box: any; Text: any; Button: any }, made: CreatedVault) {
  const isOver = made.phase === 'timedOut' || made.phase === 'failed'
  const hasConventions = made.ids.length > 0

  return (
    <Box key="admin-created" flexDirection="column" gap={1}>
      <Box key="created-head" flexDirection="row" gap={1} alignItems="center">
        <Text color="success">✓</Text>
        <Text key="created-title">{t(made.phase === 'ready' ? 'create.ready' : 'create.created', { name: made.name })}</Text>
      </Box>
      {made.phase === 'ready' ? (
        <Text key="created-ready-note" size="caption" dimColor>
          {t(hasConventions ? 'create.readyConventions' : 'create.readyPlain')}
        </Text>
      ) : (
        <Box key="created-steps" flexDirection="column" gap={1}>
          <Text key="created-next">{t('create.next')}</Text>
          <Box key="created-step-1" flexDirection="column">
            <Text key="created-step-1-text">{`1. ${t('create.step.open')}`}</Text>
            {made.path ? (
              <Box key="created-path" flexDirection="column" paddingLeft={3}>
                <Text key="created-path-text">{made.path}</Text>
                <Box key="created-path-actions" flexDirection="row" flexWrap="wrap" gap={1}>
                  <Button key="created-copy-path" label={t('create.copyPath')} onPress={() => void copyVaultPath($, made.path ?? '')} />
                  <Button key="created-open-folder" label={t('create.openFolder')} onPress={() => void openVaultFolder($, made.path ?? '')} />
                </Box>
              </Box>
            ) : null}
          </Box>
          <Text key="created-step-2">{`2. ${t('create.step.trust')}`}</Text>
          <Text key="created-step-3">{`3. ${t(hasConventions ? 'create.step.conventions' : 'create.step.ready')}`}</Text>
          <Text key="created-status" size="caption" color={isOver ? 'warning' : undefined} dimColor={!isOver}>
            {t(`create.status.${made.phase}`, { name: made.name, minutes: Math.round(CREATE_WAIT_MS / 60_000) })}
          </Text>
        </Box>
      )}
      <Box key="created-actions" flexDirection="row" flexWrap="wrap" gap={1}>
        {made.phase !== 'ready' && made.phase !== 'installing' && (
          <Button
            key="create-conventions-retry"
            label={t(isOver && hasConventions ? 'create.conventionsRetry' : 'create.checkNow')}
            variant={isOver ? 'primary' : 'secondary'}
            onPress={() => void retryCreated($)}
          />
        )}
        <Button
          key="create-another"
          label={t('create.another')}
          variant={made.phase === 'ready' ? 'primary' : undefined}
          plain={made.phase === 'ready' ? undefined : true}
          dimColor={made.phase !== 'ready'}
          onPress={() => void dismissCreated($)}
        />
      </Box>
      {isOver && made.detail ? (
        <Box key="created-details" flexDirection="column">
          <Button
            key="created-details-toggle"
            label={`${made.showDetail ? '▾' : '▸'} ${t('create.details')}`}
            plain
            dimColor
            onPress={() => void update($, createdVault, v => (v ? { ...v, showDetail: !v.showDetail } : v))}
          />
          {made.showDetail ? (
            <Text key="created-details-text" size="caption" dimColor>
              {made.detail}
            </Text>
          ) : null}
        </Box>
      ) : null}
    </Box>
  )
}

// The pane is gone: its polling stops, and the band's toggle offers it again.
async function markClosed($: EngineInterface) {
  paneEpoch += 1
  stopTicker()
  isPaneOpen = false
  isPanePlaced = false
  await update($, paneVersion, v => v + 1)
  // A key typed but not sent does not outlive the pane.
  await update($, adminForm, now => (now.apiKey ? { ...now, apiKey: '' } : now))
}

// The band's toggle: the pane opens (and reads the router again), or closes.
// A plugin's own ui.close is not seen by its own hook, so the close is marked
// here.
// Shown, it closes; asked for but waiting (or closed), the press opens it —
// a person's open is placed at any width. Hiding also cancels the startup's
// own open, before any await: a startup read still under way would otherwise
// reopen what was just hidden.
async function togglePane($: EngineInterface) {
  // The CLI's session draws no band; a toggle drawn before a terminal
  // attached opens nothing there.
  if (host === 'terminal') {
    return
  }
  if (isPanePlaced) {
    isStartupCancelled = true
    await $.ui.close({ id: PANE }).catch(() => undefined)
    await markClosed($)

    return
  }
  isStartupCancelled = false
  hasShown = true
  await openPane($)
  background($)
}

// The band may be drawn in this session: neither the panel nor the band is
// off, and the session is not the CLI's. Whether it shows also depends on the
// binding (see isShownFor).
const isBandOn = () => isEnvKnown && !isOptedOut && !isBandOptedOut && host !== 'terminal'

// The surface that makes a session 'app' before anything is drawn: Claude
// Desktop's, the one that opens the panel on its own. Any other graphical
// surface (`vscode`, `mobile`, a name this build does not know) draws what the
// person opened with /vaults, never an automatic open; `terminal` draws nothing.
const APP_SURFACES = new Set<string>(['desktop'])

// Where the session draws, from facts only, in this order: session.start's own
// `surface` ('terminal' under the REPL; null under Claude Desktop, an SDK host
// whose surface attaches later), CLAUDE_CODE_ENTRYPOINT ('cli' in a console,
// 'claude-desktop' under Claude Desktop), then the surfaces attached so far.
// Nothing said is 'unknown': nothing then opens on its own.
// `from` is the fact that decided: 'start' (session.start's surface), 'entry'
// (CLAUDE_CODE_ENTRYPOINT), 'roster', or 'none'.
type Detected = { host: Host; from: 'start' | 'entry' | 'roster' | 'none' }
async function detectHost($: EngineInterface, surface: string | null): Promise<Detected> {
  if (surface === 'terminal') {
    return { host: 'terminal', from: 'start' }
  }
  const entry = ((await $.env.get('CLAUDE_CODE_ENTRYPOINT').catch(() => undefined)) ?? '').trim()
  if (entry === 'cli') {
    return { host: 'terminal', from: 'entry' }
  }
  if (surface && APP_SURFACES.has(surface)) {
    return { host: 'app', from: 'start' }
  }
  if (entry === 'claude-desktop') {
    return { host: 'app', from: 'entry' }
  }
  const attached = await $.session.surfaces().catch(() => [] as readonly string[])
  if (attached.includes('terminal')) {
    return { host: 'terminal', from: 'roster' }
  }

  return attached.some(s => APP_SURFACES.has(s)) ? { host: 'app', from: 'roster' } : { host: 'unknown', from: 'none' }
}

// The host, from what detectHost found and the surfaces that attached while it
// read the roster (earlyAttach). A start surface or CLAUDE_CODE_ENTRYPOINT is
// final; below them, terminal first — the roster's own order — then Claude
// Desktop's surface.
function settleHost(detected: Detected): Host {
  if (detected.from === 'start' || detected.from === 'entry') {
    return detected.host
  }
  if (earlyAttach.has('terminal')) {
    return 'terminal'
  }
  if (detected.host !== 'unknown') {
    return detected.host
  }

  return [...earlyAttach].some(s => APP_SURFACES.has(s)) ? 'app' : 'unknown'
}

// Bound: a primary, or at least one secondary (a paused one included).
function isBoundSnap(snap: Snapshot | null) {
  return !!snap && (!!snap.primary?.name || snap.secondaries.length > 0 || (snap.paused?.length ?? 0) > 0)
}

// The pane and the band show once this session showed them (see hasShown),
// and on their own only for a bound workspace in Claude Desktop: on another
// surface (a phone alone, VS Code) a binding the model makes shows nothing
// until /vaults.
const isShownFor = (snap: Snapshot | null) => hasShown || (host === 'app' && isBoundSnap(snap))

// The pane's menu: three tabs — the vaults in use, adding one, this
// workspace's configuration — and the ⚙ console at the right, the router's own
// settings. Each key shows its view and brings it into the window. The console
// folded drops a key typed but not sent; opened, it reads WireGuard. The
// Configuration tab, opened, reads this workspace's hooks.
type PaneView = 'vaults' | 'add' | 'config' | 'admin'
// The administration shown, unfolded on one of its sections: what a flow that
// leads there (no primary yet → creating a vault, an update → the general) does.
async function showAdminSection($: EngineInterface, section: string) {
  await update($, adminSection, () => section)
  await update($, showConfig, () => false)
  await update($, showAdmin, () => true)
}
// Each press of the menu: a later one supersedes it, whose scroll then stands.
let navGeneration = 0
async function showView($: EngineInterface, view: PaneView) {
  navGeneration += 1
  const generation = navGeneration
  await update($, navOpen, () => false)
  const wasAdmin = await read($, showAdmin)
  const wasConfig = await read($, showConfig)
  await update($, showAdmin, () => view === 'admin')
  await update($, showConfig, () => view === 'config')
  if (view !== 'admin') {
    await update($, showAdd, () => view === 'add')
  }
  if (view === 'admin' && !wasAdmin) {
    void checkWireguard($).catch(() => undefined)
  }
  if (view === 'config' && !wasConfig) {
    void readHooks($)
    void readConventions($)
    void readFamily($)
  }
  if (view !== 'admin' && wasAdmin) {
    await update($, adminForm, now => (now.apiKey ? { ...now, apiKey: '' } : now))
  }
  // The adding list (and a folded menu) is drawn at the next redraw, not when
  // the atom is set: each try waits a redraw first, then asks for the head
  // until it is there (a refusal is an answer, not a throw), and stops as
  // soon as a later press has taken over. The head, not the bar: the pinned
  // menu covers the window's first rows, the tabs come just under the head.
  // An unload (the pane closed, the session over) ends the asking quietly.
  try {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await $.clock.sleep(50)
      if (generation !== navGeneration) {
        return
      }
      const moved = await $.ui
        .scroll(view === 'add' ? { in: PANE, to: { key: 'add-head' }, block: 'start' } : { in: PANE, to: 'start' })
        .catch(() => ({ deny: 'failed' }))
      if (!moved.deny) {
        return
      }
      // No transfer list while nothing is bound: the setup form stands there.
      if (view === 'add') {
        const toForm = await $.ui.scroll({ in: PANE, to: { key: 'setup' }, block: 'start' }).catch(() => ({ deny: 'failed' }))
        if (!toForm.deny) {
          return
        }
      }
    }
  } catch {
    // Nothing left to scroll.
  }
}

// What the pane's window does, as this module sees it: each `ui.scroll` for
// the pane and each drawing's `scroll`, the last 60, in a file of the
// temporary directory (obsidian-router-pane-scroll.json). The sticky status
// bar draws from `scroll.offset`; this says whether a surface reports it.
const scrollTrace: Record<string, unknown>[] = []
let lastTracedOffset = -1
let lastTracedBand = ''
// One writer: an entry while a write runs marks the trace dirty, and the
// writer writes again, the latest state, so no older snapshot lands last.
let isTraceWriting = false
let isTraceDirty = false
async function traceScroll($: EngineInterface, entry: Record<string, unknown>) {
  scrollTrace.push({ at: Date.now(), ...entry })
  scrollTrace.splice(0, Math.max(0, scrollTrace.length - 60))
  isTraceDirty = true
  if (isTraceWriting) {
    return
  }
  isTraceWriting = true
  try {
    const dir = (await $.env.get('TEMP')) ?? (await $.env.get('TMPDIR')) ?? '/tmp'
    while (isTraceDirty) {
      isTraceDirty = false
      await $.fs.write(`${dir}/obsidian-router-pane-scroll.json`, JSON.stringify(scrollTrace, null, 1)).catch(() => undefined)
    }
  } finally {
    isTraceWriting = false
  }
}

// A pane drawn where this session shows nothing (see the Pane's drawing),
// closed unless something showed it or moved the pane since that drawing. A
// plugin's own close is not seen by its own hook: marked here.
async function closeUnshown($: EngineInterface, drawnFor: number) {
  if (hasShown || drawnFor !== paneEpoch) {
    return
  }
  await $.ui.close({ id: PANE }).catch(() => undefined)
  await markClosed($)
}

// The plugin's version against GitHub's, once per start; applied then when
// the footer's switch is on. Never in the CLI, nor before the host is known:
// a terminal may still turn out to be the session's.
function checkUpdateOnce($: EngineInterface, start: number) {
  if (updateCheckedFor === start || host === 'terminal') {
    return
  }
  updateCheckedFor = start
  void checkUpdate($)
    .then(() => (host === 'terminal' ? undefined : applyIfAuto($)))
    .catch(() => undefined)
}

// /vaults and /vault-setup, once per session; never in the CLI.
async function registerCommands($: EngineInterface) {
  if (areCommandsRegistered) {
    return
  }
  areCommandsRegistered = true
  await $.command.register({
    name: 'vaults',
    description: t('command.description'),
  })
  await $.command.register({
    name: 'vault-setup',
    description: t('command.setupDescription'),
  })
  await $.command.register({
    name: 'vault-memory',
    description: t('command.memoryDescription'),
  })
}

// What an app's session does at its start: WireGuard read once, and the
// router's list read until it answers. The pane opens on its own only for a
// bound workspace; an unbound one shows nothing until /vaults, and a pane the
// app restored from an earlier layout is closed.
function startApp($: EngineInterface, start: number) {
  if (appStartedFor === start) {
    return
  }
  appStartedFor = start
  checkUpdateOnce($, start)
  // WireGuard, once per session in the background: the pane says whether
  // the remote vaults can be reached, and asks for the tunnel when not.
  void checkWireguard($, start).catch(() => undefined)
  // Opens only where the router answers: the panel follows the MCP's install.
  // The router may still be starting, so the read is tried again for a
  // while before the panel gives up. A pane the person closed meanwhile
  // stays closed, and a later start ends these tries.
  void (async () => {
    for (let attempt = 0; attempt < STARTUP_TRIES; attempt += 1) {
      if (start !== generation || isStartupCancelled) {
        return
      }
      if (await refresh($)) {
        // No list yet is not "unbound": this read's answer was dropped for a
        // later one (a router call of the model's, a restored pane's poll,
        // /vaults). That one decides: it is waited for, not read again.
        for (;;) {
          const awaited = latestRead
          await awaited.catch(() => false)
          if ((await read($, snapshot)) || reading === 0 || start !== generation || awaited === latestRead) {
            break
          }
        }
      }
      if (start !== generation) {
        return
      }
      // This session's list (the start emptied the last one's), whichever
      // read of this session wrote it.
      const read_ = await read($, snapshot)
      if (read_) {
        if (!isBoundSnap(read_)) {
          // Unbound: nothing on its own. A /vaults typed meanwhile keeps
          // what it opened; a pane the app restored is closed — a plugin's
          // own close is not seen by its own hook, so it is marked here.
          if (!hasShown && isPaneOpen) {
            await $.ui.close({ id: PANE }).catch(() => undefined)
            await markClosed($)
          }

          return
        }
        // Bound: this session shows the panel, and keeps it through a
        // binding cleared later on.
        const wasAsked = hasShown
        hasShown = true
        // `/vaults` may have opened it meanwhile: it is not opened twice.
        if (!isStartupCancelled && !isPaneOpen) {
          await openPane($, start)
        }
        // Bound to secondaries only: where to set a primary up. Not when the
        // person typed /vaults meanwhile: the pane it opened says it — the
        // toast once said "no vault" over a pane that showed the primary
        // (maintainer, on a remote VM, v0.119.1).
        if (!wasAsked && !read_.primary?.name) {
          $.ui.toast(t('setup.toast'))
        }

        return
      }
      // Refused by Claude Code's permissions: no retry will change that.
      // The pane stays shut, but a toast says why and where to look.
      if (isRefusal(await read($, error))) {
        if (start === generation && !isStartupCancelled && !isPaneOpen) {
          await $.ui.toast(t('startup.refusedToast'))
        }

        return
      }
      await $.clock.sleep(STARTUP_RETRY_MS)
    }
  })().catch(() => undefined)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const start = ++generation
    projectDir = e.cwd
    // With the project, in one step: a drawing of the last session's vaults
    // under this one's name is recognized as such (the memory pane's).
    isEnvKnown = false
    memoryEpoch += 1
    // The family state was read for the former session's folder: unknown
    // until this session reads its own.
    await update($, familyAccess, () => null)
    await update($, readFailures, now => ({ ...now, family: null }))
    // An open still pending from before this start (a /vaults, the band's
    // toggle) finds the epoch moved and adopts nothing.
    paneEpoch += 1
    stopTicker()
    isPaneOpen = false
    isPanePlaced = false
    isStartupCancelled = false
    await forgetMemory($)
    host = 'unknown'
    hasShown = false
    areCommandsRegistered = false
    isHostDetected = false
    earlyAttach.clear()
    // A read the previous session left running writes nothing into this one,
    // and the router is looked up afresh: the last session's list is not
    // this one's binding.
    lastRefresh += 1
    server = null
    connectTries = 0
    localSettingQueue = Promise.resolve()
    await update($, localAutoOpen, old => start === generation && !server ? null : old)
    // Nor is its last failure this one's. A later start's own are left alone.
    await update($, snapshot, old => (start === generation ? null : old))
    await update($, error, old => (start === generation ? null : old))
    await update($, opening, () => NOTHING_OPENING)
    lastFailure = null
    redialNote = null
    lastOnFile = null
    canKeepEntry = false
    // A mark an earlier start (or the module an update replaced) left on the
    // pane: nothing of this start holds it yet.
    busyHold += 1
    await update($, busy, () => null)
    // The same for the conventions: a save the last session left waiting no
    // longer holds the boxes, and a read it left running draws nothing here.
    savingConventions = null
    conventionsReads += 1
    // Nor does a setup form composed in the last session, or its press.
    isBindingSetup = false
    await update($, setupDraft, () => EMPTY_DRAFT)
    // A field marked in the last session's creation form says nothing now.
    await update($, createProblem, () => null)
    await update($, updateState, s => (s?.isRunning ? { ...s, isRunning: false } : s))
    // Shipped on by default with the plugin, so it carries an opt-out like
    // the plugin's other hooks: no command, no pane, no router call.
    const optOut = await $.env.get('OBSIDIAN_ROUTER_NO_VAULT_PANEL')
    const bandOptOut = await $.env.get('OBSIDIAN_ROUTER_NO_VAULT_BAND')
    // A later start owns the session now, and may not have emptied it yet.
    if (start !== generation) {
      return next(e)
    }
    isOptedOut = TRUTHY.has((optOut ?? '').trim().toLowerCase())
    isBandOptedOut = TRUTHY.has((bandOptOut ?? '').trim().toLowerCase())
    isEnvKnown = true
    await startLanguage($).catch(() => undefined)
    await startOpeners($).catch(() => undefined)
    await startAutoUpdate($).catch(() => undefined)
    if (isOptedOut) {
      // A pane an earlier start opened while this one read its environment
      // is closed: the earlier start's own check ran before this answer.
      // Closing a pane that is not open does nothing.
      await $.ui.close({ id: PANE }).catch(() => undefined)
      stopCreateWatch()

      return next(e)
    }
    // A created vault still waited for is asked again.
    await resumeCreated($).catch(() => undefined)
    const detected = await detectHost($, e.surface)
    // A later start owns the host now: this one publishes nothing.
    if (start !== generation) {
      return next(e)
    }
    // Not an app's (the CLI, or not known yet): nothing shows on its own, so a
    // pane the app restored is closed — adopted or not: one drawn while
    // detectHost read the roster was left unadopted, and nothing would draw it
    // again. Closed BEFORE the host is published and before the commands
    // exist: an attach meanwhile is only recorded (no startApp to undo), and
    // no /vaults can land in between and lose its pane. Closing a pane that is
    // not open does nothing.
    if (settleHost(detected) !== 'app') {
      await $.ui.close({ id: PANE }).catch(() => undefined)
      // A newer start may have opened the pane while this close was pending:
      // its state is not this start's to mark closed.
      if (start !== generation) {
        return next(e)
      }
      await markClosed($)
      if (start !== generation) {
        return next(e)
      }
    }
    // Surfaces that attached meanwhile are folded in now (settleHost).
    host = settleHost(detected)
    isHostDetected = true
    earlyAttach.clear()
    if (host === 'terminal') {
      // The CLI in a console draws no mod of the router's: no command, no
      // pane, no router call for them, and no update the footer's switch
      // would run (with its toast) behind a pane the CLI never shows. The
      // tools and the other hooks are unchanged.
      return next(e)
    }
    await registerCommands($)
    if (host === 'app') {
      startApp($, start)
    }

    return next(e)
  })

  // Claude Desktop attaches its surface after session.start, which saw none:
  // the session is then an app's, and what the start deferred runs now.
  // Before detectHost has answered, the start reads this surface in the
  // roster itself. The start is taken before `next`, so a late attach starts
  // nothing for a later session.
  //
  // A host still 'unknown' is settled by the first surface that says what it
  // is: Claude Desktop's makes it an app, a terminal the CLI — its commands
  // then answer in a line, and a pane drawn meanwhile is closed.
  on('session.attach', async ($, e, next) => {
    const start = generation
    const attached = await next(e)
    if (start !== generation) {
      return attached
    }
    if (!isHostDetected) {
      earlyAttach.add(e.surface)

      return attached
    }
    if (isOptedOut || host !== 'unknown') {
      return attached
    }
    if (e.surface === 'terminal') {
      host = 'terminal'
      // Every pane goes, adopted or still opening: markClosed moves the epoch
      // a pending open checks, stops the polling, and redraws the band — which
      // reads no module variable reactively — so a drawn one goes away.
      await $.ui.close({ id: PANE }).catch(() => undefined)
      await markClosed($)
      // A session begun meanwhile keeps its own memory pane.
      if (start !== generation) {
        return attached
      }
      // Not left to the pane's own close hook alone: stopped here too,
      // and in the same step, before anything else can run.
      const closing = $.ui.close({ id: MEMORY_PANE }).catch(() => undefined)
      await stopMemory($)
      await closing
    } else if (APP_SURFACES.has(e.surface)) {
      host = 'app'
      await registerCommands($).catch(() => undefined)
      startApp($, start)
    }

    return attached
  })

  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const moved = await next(e)
    void traceScroll($, {
      kind: 'scroll',
      offset: e.offset,
      by: e.by,
      bodyRows: e.bodyRows,
      contentRows: e.contentRows,
      origin: e.origin.kind,
      deny: moved.deny,
    }).catch(() => undefined)

    return moved
  })

  // Closing the pane stops its polling and its redraws after tool calls.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    await markClosed($)
    // The person's close, or an unload, also cancels the startup open; a
    // plugin's close (this module's own clean-up included) does not, so it
    // never poisons a later start that wants the pane.
    if (e.origin.kind !== 'plugin') {
      isStartupCancelled = true
    }

    return next(e)
  })

  // /vault-setup: the pane, with its administration unfolded on creating or
  // registering a vault — not a conversation with the model.
  on('command.run', { command: 'vault-setup' }, async $ => {
    if (host === 'terminal') {
      return { text: t('command.terminal') }
    }
    isStartupCancelled = false
    hasShown = true
    checkUpdateOnce($, generation)
    await showAdminSection($, 'create')
    await openPane($)
    if (host === 'terminal') {
      return { text: t('command.terminal') }
    }
    await refresh($)
    // Or while the router was read: no WireGuard probe, the CLI's line.
    if (host === 'terminal') {
      return { text: t('command.terminal') }
    }
    void checkWireguard($).catch(() => undefined)

    return { text: t('command.setupOpened') }
  })

  // /vaults opens the pane and the band, bound workspace or not: it is how an
  // unbound one gets a primary or a secondary. The CLI registers it not; a
  // registration that reached it anyway answers in a line and opens nothing.
  on('command.run', { command: 'vaults' }, async $ => {
    if (host === 'terminal') {
      return { text: t('command.terminal') }
    }
    isStartupCancelled = false
    hasShown = true
    checkUpdateOnce($, generation)
    await openPane($)
    // A terminal attached while the pane opened: openPane closed it again,
    // and nothing is read for a session that is the CLI's now.
    if (host === 'terminal') {
      return { text: t('command.terminal') }
    }
    await refresh($)
    // Or while the router was read: the attach closed the pane, the CLI's line.
    if (host === 'terminal') {
      return { text: t('command.terminal') }
    }
    const err = await read($, error)

    return {
      text: !err
        ? t('command.opened')
        : isRefusal(err)
          ? t('command.openedBut', { error: err })
          : t('command.openedUnreachable', { error: err }),
    }
  })

  // /vault-memory: the new pane beside this one, read-only for now.
  on('command.run', { command: 'vault-memory' }, async $ => {
    if (host === 'terminal') {
      return { text: t('command.memoryTerminal') }
    }
    // Nothing is read for the CLI (a terminal attached meanwhile), nor for a
    // pane closed, or a session ended, while it opened.
    if ((await openMemory($)) !== memoryEpoch) {
      return { text: t(host === 'terminal' ? 'command.memoryTerminal' : 'command.memoryClosed') }
    }
    await refresh($)

    return { text: t(host === 'terminal' ? 'command.memoryTerminal' : 'command.memoryOpened') }
  })

  on('ui.close', { id: MEMORY_PANE }, async ($, e, next) => {
    const start = generation
    // Once closed, not before: a drawing on the way would open it again (below).
    const closed = await next(e)
    // A session begun meanwhile keeps its own.
    if (start === generation) {
      await stopMemory($)
    }

    return closed
  })

  on('ui.render', { component: 'Pane', requestId: MEMORY_PANE }, async ($, e, next) => {
    // Restored by the app where the panel is off, or in a console: closed after this drawing.
    if (host === 'terminal' || (isEnvKnown && isOptedOut)) {
      $.clock.after(0, () => void $.ui.close({ id: MEMORY_PANE }).catch(() => undefined))

      return next(e)
    }
    const epoch = memoryEpoch
    // Until a session's start has read its environment, what is kept is the last session's.
    const isStarting = !isEnvKnown
    const els = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const err = await read($, error)
    const held = await read($, memoryRecent)
    const tab = await read($, memoryTab)
    const doing = await read($, memoryDoing)
    const isBrainOpen = await read($, memoryBrain)
    const isOnlyStarred = await read($, memoryStars)
    const top = await read($, memoryTop)
    const family = await read($, familyAccess)
    const others = await read($, memoryOthers)
    const settings = await read($, panelSettings)
    // Not readable (any more): said, and no box is drawn as it was. Not read yet: nothing.
    const hooks = (await read($, readFailures)).hooks ? null : ((await read($, workspaceHooks)) ?? undefined)
    const { waiting } = await read($, opening)
    const asked = doing?.vault ?? null
    const ofPrimary = await read($, primaryConventions)
    const ofAnother = await read($, memoryConventions)
    const conventions = asked ? (ofAnother?.vault === asked ? ofAnother.found : null) : ofPrimary
    const failures = await read($, readFailures)
    const conventionsFailure = asked ? (ofAnother?.vault === asked ? ofAnother.failure : null) : failures.conventions
    const isBusyNow = (await read($, busy)) !== null
    // The entry of the very reading drawn here (`readRouter` keeps both together).
    const onFile = lastOnFile
    // Read so that a change of language draws the pane again.
    await read($, language)
    // Restored by the app, opened by nobody: it is this pane all the same, and starts the reading it lacks.
    if (isEnvKnown && isHostDetected && !isMemoryOpen && epoch === memoryEpoch) {
      const before = memoryReads
      adoptMemory($)
      $.clock.after(0, () => {
        // A reading under way, or ended meanwhile, takes the last files too now that the pane is open.
        if (reading === 0 && memoryReads === before) {
          background($)
        }
      })
    }
    // A new session began while this was read: its project never goes with the last one's vault.
    const isCurrent = !isStarting && epoch === memoryEpoch
    const facts = memoryFacts({
      label: workspaceName(),
      snap: isCurrent ? snap : null,
      error: isCurrent ? err : null,
      isRefusal: isRefusal(err),
      held: isCurrent ? held : null,
      conventions: isCurrent ? conventions : null,
      conventionsFailure: isCurrent ? conventionsFailure : null,
      oldRouter: t('memory.conventions.oldRouter'),
      others: isCurrent ? others : {},
      family: isCurrent ? family : null,
      isFamilyAhead: isFamilyAhead(family, snap),
      // Another router than the plugin's never says it: that is no failure to try again.
      familyFailure: isCurrent && server === SERVERS[0] ? failures.family : null,
      settings: isCurrent ? settings : null,
      hooks: isCurrent ? hooks : null,
      waiting,
      asked,
      // A write may already be in the entry and not on screen: the rights shown would be the old ones, and whether to ask would be
      // judged on them. Nothing is offered until the next reading.
      isEntryKnown: typeof onFile?.digest === 'string' && !onFile.hidden && (onFile.aliases ?? 0) === 0 && onFile.vault !== null
        && onFile.vault === snap?.primary?.name && onFile.digest === snap.entryDigest && !snap.isBindingBehind,
    })
    const shown = {
      digest: onFile?.digest ?? '',
      // The vault on screen: the entry may already name another one. What changes the entry is offered only where both agree.
      primary: snap?.primary?.name ?? '',
      also: onFile?.also ?? [],
      mode: snap?.autoEnrichMode ?? 'ClaudeAsk',
      tier: snap?.primaryMode ?? null,
      family: familySeen(isCurrent ? family : null),
      ...(hooks ? { folder: hooks.workspace } : {}),
    }
    // A question is about what it was asked on: that gone, it is not turned into a question about something else.
    const askedOn = doing?.asking || doing?.tier ? doing.shown : null
    // Those of the vaults to add that would be read-only: said in the question, and sent with the answer.
    const readOnlyIn = (change?: PanelChange | null) => (change?.action === 'add' ? namesIn(change).filter(name => facts.controls?.candidates?.find(v => v.name === name)?.isReadOnly === true) : [])
    // What the former primary would be allowed as a secondary, for the whole computer. Read-only here, it stays so whatever they say.
    const becomesIn = (change?: PanelChange | null) => (change?.action === 'primary' && facts.project.status === 'known' ? tierAsPrimary(facts.project, change.value) : undefined)
    const besideIn = (change?: PanelChange | null) => (change?.action === 'primary' && change.keepOld && snap?.primary && snap.primaryMode !== 'locked' ? facts.controls?.primaryBeside : undefined)
    // Taken out of its pause, it is used with the right its tile shows: the question says so.
    const rightIn = (change?: PanelChange | null) => (change?.action === 'pause' && !change.isOn && facts.project.status === 'known' ? (facts.project.vaults.find(v => v.name === change.value)?.writeTier ?? undefined) : undefined)
    // What the vaults it would link, star or describe stand for: another one registered since under the same name is not the one shown.
    const marksIn = (change?: PanelChange) => {
      const names = change?.action === 'add' ? namesIn(change) : change?.action === 'primary' || change?.action === 'favourite' ? [change.value] : change?.action === 'describe' || change?.action === 'convention' ? [change.vault ?? shown.primary] : []
      // A router started before the update gives no marks. Conventions are written by that router, in the vault it read them from: the panel's own mark holds.
      const isOwn = !snap?.marks && change?.action === 'convention'
      const at = names.map(name => [name, isOwn ? stoodFor.get(name) : markFor(snap?.marks, name)] as const).filter(([, mark]) => mark !== undefined)

      return at.length > 0 ? { marks: Object.fromEntries(at) as Record<string, string> } : {}
    }
    const shownFor = (change?: PanelChange) => ({ ...rightsFor(change), ...marksIn(change) })
    const rightsFor = (change?: PanelChange) => {
      const vault = change && 'vault' in change && change.vault ? change.vault : null
      const row = vault && facts.project.status === 'known' ? facts.project.vaults.find(v => v.name === vault) : null

      const readOnly = readOnlyIn(change)
      // What was on screen when it was pressed, not what a reading brings meanwhile.
      if (change?.action === 'count' || change?.action === 'describe') {
        return { ...shown, saved: { counts: facts.controls?.counts ?? null, description: facts.controls?.library?.books.find(b => b.name === (vault ?? shown.primary))?.description ?? '' } }
      }
      const right = rightIn(change)
      if (right) {
        return { ...shown, right }
      }
      const beside = besideIn(change)
      const becomes = becomesIn(change)
      if (beside || becomes) {
        return { ...shown, ...(beside ? { beside } : {}), ...(becomes ? { becomes } : {}) }
      }

      return row ? { ...shown, tier: row.writeTier } : readOnly.length > 0 ? { ...shown, readOnly } : shown
    }
    const isPast = Boolean(askedOn) && (
      (doing?.asking?.action === 'hook' && Boolean(hooks) && askedOn!.folder !== shown.folder)
      || (snap !== null && askedOn!.primary !== shown.primary)
      || (shown.digest !== '' && (askedOn!.digest !== shown.digest || askedOn!.mode !== shown.mode))
      || ((doing?.asking?.action.startsWith('family') === true || doing?.asking?.action === 'open-vault') && shown.family !== '' && askedOn!.family !== shown.family)
      || (doing?.asking?.action === 'convention' && hasChangedFamily(askedOn!.family, shown.family, (doing.asking as { vault?: string }).vault ?? shown.primary))
      || JSON.stringify(askedOn!.readOnly ?? []) !== JSON.stringify(readOnlyIn(doing?.asking as PanelChange | null))
      || askedOn!.beside !== besideIn(doing?.asking as PanelChange | null)
      || askedOn!.becomes !== becomesIn(doing?.asking as PanelChange | null)
      || askedOn!.right !== rightIn(doing?.asking as PanelChange | null)
      // The right it is written with, and that the question may have said: another one now, here or for the whole computer.
      || (snap !== null && doing?.asking?.action === 'convention' && askedOn!.tier !== shownFor(doing.asking as PanelChange).tier)
      // No longer offered, or what says so can no longer be read: kept, it would hold every other press back without being seen.
      || (Boolean(doing?.asking) && isCurrent && snap !== null && facts.controls?.status === 'allowed'
        // A convention: judged on what its vault was last found to hold, not while it is read again.
        && (!doing!.asking!.action.startsWith('convention') || facts.conventions?.status === 'found')
        && !isOffered(doing!.asking as PanelChange, { project: facts.project, controls: facts.controls, conventions: facts.conventions })))
    const asking = isPast ? null : (doing?.asking as PanelChange | null)
    if (isPast) {
      // For good: what it was asked on may come back, the question does not.
      const { digest, mode } = doing!.shown!
      $.clock.after(0, () =>
        void update($, memoryDoing, was =>
          (was?.asking || was?.tier) && was.shown?.digest === digest && was.shown.mode === mode ? { ...was, asking: null, tier: null, shown: null, ended: 'stale' } : was,
        ).catch(() => undefined))
    }
    // Beside no primary, or none known, it is read as no other vault's.
    const isOfAnother = (doing?.ended === 'done' && Boolean(doing.of) && Boolean(snap?.primary) && doing.of !== snap?.primary?.name)
      // Said to be opening, and it answers now.
      || (doing?.ended === 'opening' && Boolean(doing.of) && vaultRow(snap, doing.of ?? '')?.online === true)
    if (isOfAnother) {
      // For good: that vault may come back, « changed » does not.
      const { of, ended } = doing!
      $.clock.after(0, () => void update($, memoryDoing, was => (was && was.ended === ended && was.of === of ? { ...was, ended: null, of: null } : was)).catch(() => undefined))
    }
    // What was read before a change is judged on is that vault's: its rights go with it.
    const now = { ...doing, asking, ...(isOfAnother ? { ended: null } : {}), ...(isPast ? { tier: null, ended: 'stale' } : {}), isSent: doing?.isSent === true || isBusyNow }
    const picks = picksFor({ rows: e.props.scroll?.bodyRows ?? 0 })
    const seen = (doing: typeof now) => memoryView(facts, { t, now: snap?.fetchedAt ?? 0, tab, doing, isBrainOpen, isOnlyStarred, picks })
    let view = seen(now)
    if (isLinkPast(now.link, view.place)) {
      const { link } = now
      view = seen({ ...now, link: null })
      $.clock.after(0, () => void update($, memoryDoing, was => (was?.link?.id === link?.id ? { ...was, link: null } : was)).catch(() => undefined))
    }

    const fillCreate = (patch: Partial<CreateForm>) => void (async () => {
      await update($, memoryProblem, () => null)
      // Languages given are kept by the convention that says them.
      await update($, createForm, now => ({ ...now, ...patch, isBegun: true,
        ...(patch.languages === undefined ? {} : { conventions: [...(patch.conventions ?? now.conventions).filter(one => one !== 'languages'), ...(patch.languages.trim() ? ['languages'] : [])] }) }))
    })().catch(() => undefined)
    const look = (patch: Partial<MemoryDoing>) => void update($, memoryDoing, now => (now?.isSent ? now : (after(now, { look: patch } as Parameters<typeof after>[1]) as MemoryDoing))).catch(() => undefined)
    const typedCreate = await read($, createForm)
    const typedRemote = await read($, adminForm)
    const chosenHere = typedCreate.conventions.filter(id => id !== 'languages')
    const shipped = tab === 'vault-create' ? await conventionIds($) : []
    const initial: string[] = FIRST_CONVENTIONS.filter(id => shipped.includes(id))
    const madeVault = await read($, createdVault)
    const problem = await read($, memoryProblem)
    const fold = () => look({ isFolded: doing?.isFolded !== true })
    const toAdmin = () => void showMemoryTab($, 'admin').catch(() => undefined)
    const forms: MemoryForms = {
      t,
      create: {
        values: typedCreate, isOpen: doing?.isFolded === true, problem, set: fillCreate, fold,
        folder: snap?.defaultRoot ? `${snap.defaultRoot}${snap.defaultRoot.includes('\\') ? '\\' : '/'}${typedCreate.name.trim() || '…'}` : '',
        hasConventions: chosenHere.length > 0,
        chosen: chosenHere.length === initial.length && chosenHere.every(id => initial.includes(id)) ? null : chosenHere.length,
        setConventions: isOn => void (async () => {
          const known = isOn ? await conventionIds($) : []
          // None means none: the languages are kept by a convention too.
          fillCreate({ conventions: [...typedCreate.conventions.filter(id => isOn && id === 'languages'), ...FIRST_CONVENTIONS.filter(id => known.includes(id))], ...(isOn ? {} : { languages: '' }) })
        })().catch(() => undefined),
        made: madeVault && drawCreated($, { Box: els.Box, Text: els.Text, Button: els.Button }, madeVault),
        send: () => void createFromMemory($).catch(() => undefined),
        cancel: () => void update($, createForm, () => EMPTY_CREATE).then(toAdmin, () => undefined),
      },
      remote: {
        values: typedRemote, isOpen: doing?.isFolded === true, problem, fold,
        set: patch => void (async () => {
          const page = keyPages
          await update($, memoryProblem, () => null)
          // Its page left meanwhile: a key typed there does not come back.
          await update($, adminForm, now => (page === keyPages ? { ...now, ...(patch.address !== undefined && patch.address !== now.address ? { acceptedFor: null } : {}), ...patch } : now))
        })().catch(() => undefined),
        isLocal: isLoopbackHost(addressParts(typedRemote.address ?? '')?.host ?? ''),
        replaces: isCurrent && family?.familyVault ? t('register.familyReplaces', { vault: family.familyVault, count: family.activeWorkspaceCount ?? 0 }) : null,
        send: () => void registerFromMemory($, isCurrent ? family : null).catch(() => undefined),
        cancel: () => void update($, adminForm, () => EMPTY_FORM).then(toAdmin, () => undefined),
      },
      remove: {
        // Another address of this computer (127.0.0.2) is this computer too, as in the pickers.
        rows: (isCurrent ? removableOf(snap) : []).map(v => ({ id: JSON.stringify([v.name, markFor(snap?.marks, v.name) ?? null]), name: v.name, at: markFor(snap?.marks, v.name), hasServer: Boolean(v.server) && isFarWith(family)(v), where: isFarWith(family)(v) ? [t('place.remote'), v.server].filter(Boolean).join(' · ') : t('place.local'), isRemote: isFarWith(family)(v) })),
        find: doing?.find ?? '', list: doing?.list ?? 0, pick: doing?.pick ?? null,
        onFind: find => look({ find, list: 0, pick: null }),
        // The one picked is no more in sight.
        onList: list => look({ list, pick: null }),
        onPick: pick => look({ pick }),
        send: (name, at) => void runFromMemory($, 'unregister', name, async () => (await unregisterVault($, name, at)) === 'done').catch(() => undefined),
      },
      updates: {
        state: await read($, updateState), isAuto: await read($, autoUpdate),
        check: () => void checkUpdate($).catch(() => undefined),
        run: () => void updatePlugin($).catch(() => undefined),
        setAuto: isOn => void setAutoUpdate($, isOn).catch(() => undefined),
      },
      previous: view => void (async () => {
        await (view === 'admin' ? showAdminSection($, 'general') : showView($, view))
        await openPane($)
      })().catch(() => undefined),
    }

    return drawMemory(
      view,
      {
        Box: els.Box,
        Text: els.Text,
        Button: els.Button,
        Svg: 'Svg' in els ? els.Svg : null,
        Select: 'Select' in els ? els.Select : null,
        Client: 'Client' in els ? els.Client : null,
        Input: 'Input' in els ? els.Input : null,
      },
      {
        columns: e.props.bodyColumns ?? 60,
        rows: e.props.scroll?.bodyRows ?? 0,
        marks: MARK,
        onDo: what => void doInMemory($, what, facts, shownFor, view.place).catch(() => undefined),
        typed: doing?.typed ?? null,
        changed: await read($, memoryChanged),
        onFind: find => void (async () => {
          let isTaken = false
          await update($, memoryDoing, now => {
            isTaken = !now?.isSent && !now?.asking && (now?.page === 'link' || now?.page === 'primary' || tab === 'open-vaults')

            return isTaken ? { ...now, find, lack: null, ...(now?.page === 'primary' ? { list: 0, pick: null } : {}) } : now
          })
          if (isTaken) {
            await update($, memoryTop, () => 0)
          }
        })().catch(() => undefined),
        onType: (of, said, isChanged) => void (async () => {
          await update($, memoryDraft, () => ({ of, said }))
          await update($, memoryChanged, now => (now?.of === of && now.isChanged === isChanged ? now : { of, isChanged }))
        })().catch(() => undefined),
        onTyped: (vault, over, of, drawn, send) => void (async () => {
          const draft = await read($, memoryDraft)
          const said = of !== null && draft?.of === of ? draft.said : drawn
          await update($, memoryDoing, now => (now && !now.isSent ? { ...now, typed: { vault, said, over } } : now))
          send(said)
        })().catch(() => undefined),
        onTab: id => void showMemoryTab($, id),
        top,
        onTop: first => void update($, memoryTop, () => first),
        onBrain: () => void update($, memoryBrain, isOpen => !isOpen),
        onStars: (isOn: boolean) => void update($, memoryStars, () => isOn),
        onRetry: () => void refreshOrRedial($).catch(() => undefined),
        onPage: (page, vault) => void showMemoryPage($, page, vault).catch(() => undefined),
        onTier: (tier, vault) => void update($, memoryDoing, now => (now?.isSent ? now : (shownAfter(now, { page: 'rights', vault, tier, shown } as Parameters<typeof shownAfter>[1]) as MemoryDoing))),
        onOpen: vault => {
          const row = vault === null ? snap?.primary : vaultRow(snap, vault)
          const epoch = memoryEpoch
          const mine = (memorySayers += 1)
          const isLast = () => epoch === memoryEpoch && mine === memorySayers
          void (row && openListed($, row).then(isListed => (isListed || !isLast() ? undefined : update($, memoryDoing, now => ({ ...now, ended: 'stale', made: { tab, vault: row.name } })))).catch(() => undefined))
        },
        onReadConventions: () => void askConventions($, asked ?? null).catch(() => undefined),
        forms,
        onChange: change => void pressMemoryChange($, change, facts, shownFor(change)).catch(() => undefined),
        onAnswer: answer => void answerMemoryQuestion($, answer, doing).catch(() => undefined),
      },
    )
  })

  // The grey bar, pulled or clicked (memory-bar.tsx): the first file to show.
  on('ui.message', { element: 'memory-list-track' }, async ($, e, next) => {
    const first = (e.data as { top?: unknown } | null)?.top
    if (e.requestId === MEMORY_PANE && Number.isInteger(first)) {
      await update($, memoryTop, () => Math.max(0, first as number))
    }

    return next(e)
  })

  // LOOSENING THE SEARCH SCOPE IS THE PERSON'S CLICK, NOT THE MODEL'S. The
  // router refuses a looser mode — and, under "never", a binding that gains a
  // vault — unless the call carries `fromVaultPanel`; this hook refuses that
  // mark to the model. It hears the model's tool calls
  // (and its subagents'), never the pane's own `$.mcp.call`, which the engine
  // dispatches as a separate `mcp.call` event — so a permission rule that lets
  // the pane's click through in auto mode no longer lets the model loosen it.
  // A guard: it decides before `next`, synchronously, and lets nothing past on
  // a doubt — the engine SKIPS a hook that throws, so a throw here would let
  // the marked call through. The tool is named first, outside the doubt, so
  // the fail-closed branch can only ever deny one of the two marked tools,
  // never an unrelated one (Codex, rounds 9 and 10).
  on('tool.call', async ($, e, next) => {
    const marked = typeof e.tool === 'string' && MARKED_TOOL.test(e.tool)
    let forged = false
    if (marked) {
      try {
        forged = Object.prototype.hasOwnProperty.call(e, FROM_VAULT_PANEL)
      } catch {
        forged = true
      }
    }
    if (forged) {
      return {
        deny:
          `obsidian-router: \`${FROM_VAULT_PANEL}\` is the vault panel's own mark — an agent never sets it. `
          + 'Loosening the search scope, or binding a new vault while it is "never", is the user\'s click in '
          + 'the vault panel; tell the user to do it there. Tightening, or removing a vault, needs no mark.',
      }
    }

    // The model may change the binding too: redraw after its router calls.
    // An observer, not a guard: no .catch, so a failure here fails open and the
    // tool's own result stands. Only while the pane is open or the band is drawn:
    // nobody reads the snapshot otherwise. (One hook: the engine takes a single
    // unmatched tool.call hook per module.)
    const ran = await next(e)
    if ((isPaneOpen || isMemoryOpen || isBandOn()) && ROUTER_TOOL.test(e.tool)) {
      background($)
    }

    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    // The CLI's console draws none of the router's mods, a pane restored
    // from an earlier layout included.
    if (host === 'terminal') {
      return next(e)
    }
    // A close (or a new start) during this drawing's reads bumps the epoch:
    // the drawing then adopts nothing.
    const drawnFor = paneEpoch
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    // The phone draws no field and no menu (its table may still name them):
    // the list is drawn unfiltered there, and the tier as buttons.
    const isPhone = e.surface === 'mobile'
    const Input = !isPhone && 'Input' in els ? els.Input : null
    const snap = await read($, snapshot)
    const working = await read($, busy)
    const err = await read($, error)
    const failed = await read($, failure)
    const underWay = await read($, opening)
    // A pane the app drew on its own (restored from the last session's layout)
    // is this module's pane all the same: it gets the polling and the redraws
    // after the model's binding calls. And drawn with nothing to show and no
    // read under way, it starts the read itself; its answer (data or error) is
    // written, so this fires once, not at every redraw. Neither happens before
    // this session's opt-out is known, nor in an opted-out session.
    //
    // UNLESS NOBODY SHOWED IT. Restored where this session shows nothing on
    // its own — a host that is not an app's, or a workspace the start found
    // unbound — it is closed after this drawing (a drawing writes no state),
    // whenever it is drawn: before the start's read or long after it. Drawn
    // before the host is known, it is drawn and adopted by nobody yet: the
    // start then either reads the binding (an app) or closes it.
    const isUnshown = isEnvKnown && !isOptedOut && !hasShown && drawnFor === paneEpoch
    if (isUnshown && isHostDetected && (host !== 'app' || (snap && !isBoundSnap(snap)))) {
      $.clock.after(0, () => void closeUnshown($, drawnFor).catch(() => undefined))

      return next(e)
    }
    if (isEnvKnown && !isOptedOut && drawnFor === paneEpoch && (hasShown || isHostDetected)) {
      adoptPane($)
      if (!snap && !err && reading === 0) {
        background($)
      }
    }
    const addTyped = await read($, addQuery)
    const typed = await read($, filter)
    // A surface with no field to type in (the phone) ignores the filter: one
    // typed elsewhere would otherwise hide rows it cannot bring back.
    const query = Input ? typed.trim().toLowerCase() : ''
    const isAddShown = await read($, showAdd)
    const isConfigShown = await read($, showConfig)
    const Select = !isPhone && 'Select' in els ? els.Select : null
    const Svg = 'Svg' in els ? els.Svg : null
    // Read so that a change of language draws the pane again.
    const languageCode = await read($, language)
    const isAdminShown = await read($, showAdmin)
    const openSection = await read($, adminSection)
    const isNavOpen = await read($, navOpen)
    const open = await read($, openers)
    const form = await read($, adminForm)
    // The vault asked about, while its name still stands for it.
    const [removing, removingAt] = removalAsked(await read($, confirmRemove), snap?.marks)
    const picked = await read($, removePick)
    const wg = await read($, wireguard)
    const hooks = await read($, workspaceHooks)
    const fam = await read($, familyAccess)
    // The memory pane's, or read after a right was changed here: the rights kept for the whole computer.
    const settings = await read($, panelSettings)
    const readFailed = await read($, readFailures)
    const languages = isAdminShown ? await availableLanguages($) : []
    const upd = await read($, updateState)
    const isAutoUpdate = await read($, autoUpdate)
    const creating = await read($, createForm)
    const created = await read($, createdVault)
    const problem = await read($, createProblem)
    // The vault's languages start as the pane's own: written INTO the field
    // when the `languages` convention is ticked, a value the person sees and
    // may change. It was a dimmed example in an empty field, which read as
    // typed text while the creation refused the empty field (maintainer, v0.129.1).
    const ownLanguage = languagesOf(languageCode) ? languageCode : ''
    const choosing = (now: CreateForm, ids: string[]): CreateForm => ({
      ...now,
      isBegun: true,
      conventions: ids,
      languages: ids.includes('languages') && !now.languages.trim() ? ownLanguage : now.languages,
    })
    // A field that stops the creation: its label in the error's colour, the
    // reason under it.
    const fieldLabel = (field: 'name' | 'languages', text: string) => (
      <Text size="caption" dimColor={problem?.field !== field} color={problem?.field === field ? 'error' : undefined}>
        {problem?.field === field ? `⚠ ${text}` : text}
      </Text>
    )
    const fieldProblem = (field: 'name' | 'languages') =>
      problem?.field === field ? (
        <Text key={`create-${field}-problem`} size="caption" color="error">
          {problem.text}
        </Text>
      ) : null
    const unsetProblem = (field: 'name' | 'languages') =>
      update($, createProblem, now => (now?.field === field ? null : now))
    // The vault just created, in place of the form: what was done, the steps
    // left in Obsidian (numbered, in the pane's plain colours: they are the
    // next step, not a failure), where the wait stands, and the person's own
    // look. The router's words for a failure stay folded, and are offered only
    // once the wait is over. "Créer le vault" is not drawn here: the form
    // comes back on "Créer un autre vault".
    const createdView = (made: CreatedVault) => drawCreated($, { Box, Text, Button }, made)
    const conventions = isAdminShown ? await conventionIds($) : []
    // A glyph per state, the colour on top: a closed local vault is no fault
    // (opening it is one click), an unreachable remote one is. A surface that
    // draws SVG gets the marks at one size; the terminal keeps the characters.
    // Drawn in a fixed-width cell, so the names line up whatever the glyph.
    const dot = (online: boolean | null, isRemote: boolean) => (
      <Box width={2} justifyContent="center" flexShrink={0}>
        {Svg && online !== null ? (
          <Svg
            source={online ? MARK.open : isRemote ? MARK.unreachable : MARK.closed}
            alt={online ? t('alt.open') : isRemote ? t('alt.unreachable') : t('alt.closed')}
            width={10}
            height={10}
          />
        ) : online === null ? (
          <Text dimColor>?</Text>
        ) : online ? (
          <Text color="success">●</Text>
        ) : isRemote ? (
          <Text color="error">✕</Text>
        ) : (
          <Text dimColor>○</Text>
        )}
      </Box>
    )
    // A section's title: in the body's colour and bold, so it stands apart
    // from the grey captions under it.
    const section = (text: string) => (
      <Text size="footnote" weight="semibold">
        {text}
      </Text>
    )
    // A small grey label above a group inside a section: what it is, and how many.
    const label = (text: string) => (
      <Text size="caption" dimColor>
        {text}
      </Text>
    )
    const time = (ms: number) => {
      const d = new Date(ms)
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }

    const isRemote = (r: VaultRow) => r.type === 'remote'
    const bound = snap ? [snap.primary, ...snap.secondaries].filter((r): r is VaultRow => r !== null) : []
    // The vaults bound to this project, paused ones included; the ones to check
    // are the active ones that do not answer (or whose state is not known).
    const boundCount = bound.length + (snap?.paused ?? []).length
    const toCheck = bound.filter(r => r.online !== true).length
    // Not those already asked for: the button is for what is left to open.
    const closedLocal = bound
      .filter(r => r.online === false && r.type !== 'remote' && !underWay.waiting.some(n => sameName(n, r.name)))
      .map(r => r.name)
    const headline = snap
      ? boundCount === 0
        ? // Nothing bound: "all open" would be said of no vault.
          tn('summary.bound', 0)
        : `${tn('summary.bound', boundCount)} · ${toCheck === 0 ? t('status.allOpen') : tn('status.toCheck', toCheck)}`
      : isRefusal(err)
        ? t('summary.blocked')
        : err
          ? t('summary.unreachable')
          : t('summary.reading')

    // The panel's state in one line: how many vaults, whether they all answer,
    // when it was read; the refresh beside it. `prefix` keys a second copy
    // apart (none is drawn today).
    const statusBar = (prefix: string) => (
      <Box key={`${prefix}status`} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
        <Box flexDirection="column" flexShrink={1}>
          <Box flexDirection="row" gap={1} alignItems="center">
            {/* Green only for bound vaults that all answer: nothing bound is not "all is well". */}
            {snap && <Text color={toCheck === 0 && boundCount > 0 ? 'success' : 'warning'}>●</Text>}
            <Text weight="semibold">{headline}</Text>
          </Box>
          <Box paddingLeft={snap ? 2 : 0}>
            {working ? (
              <Text size="caption" color="warning">
                {working}…
              </Text>
            ) : (
              snap && (
                <Text size="caption" dimColor>
                  {t('status.updated', { time: time(snap.fetchedAt) })}
                </Text>
              )
            )}
          </Box>
        </Box>
        <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          {underWay.waiting.length > 0 && (
            <Text key={`${prefix}opening`} size="caption" color="warning">
              {t('status.opening', { names: underWay.waiting.join(', ') })}
            </Text>
          )}
          {closedLocal.length > 0 && (
            <Button
              key={`${prefix}open-closed`}
              label={closedLocal.length > 1 ? t('secondaries.openAll', { count: closedLocal.length }) : t('secondaries.openOne')}
              variant="secondary"
              onPress={() => void openClosedVaults($, snap?.primary?.name ?? '', closedLocal).catch(() => undefined)}
            />
          )}
          <Button key={`${prefix}refresh`} label={t('refresh')} variant="secondary" onPress={() => void refreshOrRedial($).catch(() => undefined)} />
        </Box>
      </Box>
    )
    // The menu stays at the top while the body scrolls: a copy, drawn over the
    // content at the first row the window shows, on an opaque ground, the menu
    // in the flow scrolling away under it. No `position: sticky` exists; the
    // engine asks again at every move of the window, so the copy follows it
    // (a move the terminal's engine makes on its own, a clamp or a focus kept
    // in view, waits for the next drawing). Nothing while the window is at the
    // top.
    const scrolled = Math.max(0, Math.floor(e.props.scroll?.offset ?? 0))
    if (scrolled !== lastTracedOffset) {
      lastTracedOffset = scrolled
      void traceScroll($, { kind: 'render', surface: e.surface, offset: scrolled, bodyRows: e.props.scroll?.bodyRows }).catch(
        () => undefined,
      )
    }
    const statusLine = statusBar('')
    // The menu at the top of the pane: Vaults, + Ajouter un vault, the one in
    // view marked, a rule under it; the gear at the right opens the console. The copy pinned
    // at the first row the window shows (`sticky`) is the same line, its keys
    // under `sticky-`, on an opaque ground and no frame.
    const view: PaneView = isAdminShown ? 'admin' : isConfigShown ? 'config' : isAddShown ? 'add' : 'vaults'
    const menuItem = (prefix: string, id: PaneView, label: string) =>
      id === view ? (
        <Button key={`${prefix}nav-${id}`} label={label} variant="primary" onPress={() => void showView($, id)} />
      ) : (
        <Button key={`${prefix}nav-${id}`} label={label} plain dimColor onPress={() => void showView($, id)} />
      )
    // A key of the wide menu drawn as a tab on a shelf: a round frame round
    // the key, cut short of its bottom edge by a Box that hides what overflows
    // its height — the Box API has one border style for the four sides and no
    // corner of its own, so the frame's rounded top is kept and its bottom
    // ("╰──╯", or the desktop's thin line) is cut away. Under the key, a row
    // of blanks keeps the frame's bottom edge well below the cut on every
    // surface. Every tab shows two rows of it, the frame's top and the key,
    // and ends on the rule under the menu, open or closed: v0.116.8 gave the
    // open one a third row, its sides going on past the rule and its ground
    // hiding the rule — and the desktop drew two stubs under it (the maintainer's
    // screenshot of v0.117.3). The tab in sight is told by its key alone: a
    // bold text in the router's purple. (v0.116.1 covered the frame's bottom
    // row with absolute Boxes: the desktop laid them under the frame, over
    // the rule and the legend.)
    // The key in sight, told by its text alone: a bold text in the router's
    // purple, no pill. The desktop draws a Button's label, and a Text given
    // as a Button's child, in its own colour (a Text's colour there is
    // ignored, seen on v0.116.4). So there the key is a card: the Button
    // holds a Box, and a card's Box and Text are drawn as they are, the
    // purple kept, the whole text the one press. Until v0.130.0 a blank
    // Button was laid over the text instead, its label of non-breaking
    // blanks three times the text's cells and clipped to it: the desktop
    // draws even a plain Button as its native button, which cut that label
    // with an ellipsis, and the ellipsis stood after the key as a "."
    // (the maintainer's screenshot, 17/12). The terminal keeps
    // the text inside the key. Shared by the tabs, the bar and the folded
    // list, each with its own `text` ("  Vaults  ", "> Vaults…").
    const openKey = (prefix: string, id: PaneView, text: string) =>
      Mark ? (
        <Box key={`${prefix}navopen-${id}`} flexDirection="row" flexShrink={0}>
          <Button key={`${prefix}nav-${id}`} label={text.replace(/^> /, '').trim()} plain onPress={() => void showView($, id)}>
            <Box flexDirection="row" flexShrink={0}>
              <Text weight="bold" color={ROUTER_PURPLE}>{text}</Text>
            </Box>
          </Button>
        </Box>
      ) : (
        <Button key={`${prefix}nav-${id}`} plain onPress={() => void showView($, id)}>
          <Text weight="bold" color={ROUTER_PURPLE}>{text}</Text>
        </Button>
      )
    // `pad`: the blanks each side of the label inside the frame — two, or one
    // in the desktop's tight compact form (see `menuForm`).
    const menuTab = (prefix: string, id: PaneView, label: string, pad = 2) => {
      const isOpen = id === view
      const blanks = ' '.repeat(pad)
      return (
        // A column that neither shrinks nor stretches its frame: the frame
        // keeps its own height (five rows at least) and the cut is a cut.
        <Box key={`${prefix}navtab-${id}`} height={2} overflow="hidden" flexShrink={0} flexDirection="column">
          {/* The frame in the tiles' own colour, as plain to see as theirs. The
              open tab's key the purple text of `openKey`, as wide as the tab
              (`pad` blanks each side); the closed ones dim keys. */}
          <Box borderStyle="round" borderColor="inactive" flexDirection="column" paddingBottom={1} flexShrink={0} minHeight={5}>
            {isOpen ? openKey(prefix, id, `${blanks}${label}${blanks}`) : menuItem(prefix, id, label)}
            <Text>{' '.repeat(cells(label) + 2 * pad)}</Text>
          </Box>
        </Box>
      )
    }
    // A key of the bar (the menu too narrow for frames): the tab's key with
    // no frame, as wide as the tab's inside — two cells each side of the
    // label, the open one's blanks in its text, a closed one's a padding.
    const menuBarKey = (prefix: string, id: PaneView, label: string) =>
      id === view ? (
        <Box key={`${prefix}navbar-${id}`} flexShrink={0}>
          {openKey(prefix, id, `  ${label}  `)}
        </Box>
      ) : (
        <Box key={`${prefix}navbar-${id}`} flexShrink={0} paddingX={2}>
          {menuItem(prefix, id, label)}
        </Box>
      )
    // A row of the unfolded list: the long name, after a two-cell lead — "> "
    // and the purple bold text for the view in sight, two blanks (a padding)
    // and a plain key for the others. No pill, no frame per row; in the
    // console, no row is marked.
    const menuRow = (prefix: string, id: PaneView, label: string) =>
      id === view ? (
        <Box key={`${prefix}navrow-${id}`} flexDirection="row" flexShrink={0}>
          {openKey(prefix, id, `> ${label}`)}
        </Box>
      ) : (
        <Box key={`${prefix}navrow-${id}`} flexDirection="row" flexShrink={0} paddingLeft={2}>
          <Button key={`${prefix}nav-${id}`} label={label} plain onPress={() => void showView($, id)} />
        </Box>
      )
    // A mark that is a control: a Button holds text only and a mark is no
    // button, so the mark is drawn and a blank Button laid over it, the one
    // the click lands on; a surface with no SVG has a glyph key instead.
    // The terminal draws no SVG (its element draws nothing there): a glyph.
    const Mark = e.surface !== 'terminal' ? Svg : null
    // A member of a legend item's hover group that lights but never
    // triggers: a Box under a mark or a radio, drawn `none` — no pointer area
    // of its own — and revealed on a grey ground while the legend's item of
    // that kind is under the pointer (the engine reveals every member of a
    // lit group). So the legend lights the tiles, and a tile's mark or radio
    // under the pointer lights nothing: v0.117.3 made the marks members
    // themselves, and one under the pointer lit the legend and every other
    // mark of its kind (maintainer, on screen). Drawn first, under what it lights.
    const lit = (key: string, scope: string) => (
      <Box
        key={`lit-${key}`}
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        display="none"
        backgroundColor={HOVER_GROUND}
        hover={{ scope, display: 'flex' }}
      />
    )
    // `pressed`: the key drawn held down, for a control whose effect is still
    // on: on the terminal, its glyph lit instead of dim; on a graphical
    // surface the caller passes a lit mark (no grey ground: it hid the mark).
    // `scope`: the legend's hover group of this kind of mark, lit from the
    // legend alone (see `lit`).
    const iconKey = (source: string, glyph: string, key: string, onPress: () => void, pressed = false, scope?: string) =>
      Mark ? (
        <Box
          key={`icon-${key}`}
          flexDirection="row"
          alignItems="center"
          flexShrink={0}
        >
          {scope ? lit(key, scope) : null}
          <Mark source={source} alt={markAlt(source)} width={16} height={16} />
          <Box position="absolute" top={0} left={0}>
            <Button key={key} label={'  '} plain onPress={onPress} />
          </Box>
        </Box>
      ) : (
        <Button key={key} label={glyph} plain dimColor={!pressed} onPress={onPress} />
      )
    // The tabs at the menu's left; the gear and the router's mark at its
    // right (maintainer, v0.119.2: the mark moved right, the version, the update
    // badge and GitHub's mark down to the pane's footer). On a pane too narrow
    // for the tabs on one line, they fold into "☰" and the view in sight (a
    // press unfolds them one under the other), the gear and the mark beside it.
    // Counted as the terminal draws them: each label in "[ ]" (4 cells) in
    // its tab's frame (2), 2-cell gaps, the mark (6) and the gear. Nothing to
    // add before the router is read: no "+ Ajouter un vault" then — but its
    // room is counted from the first drawing, so the menu keeps its shape,
    // for a given width and labels, when the router answers: a menu drawn
    // wide and then folded left the frame of its first tab behind on the
    // terminal, whose painter does not clear a cell nothing draws on (seen on
    // v0.116.1, a "╮" after "☰ Vaults").
    // The administration is no tab but a key at the right, the gear
    // (v0.116.11); the console in sight opens no tab.
    // Three tabs (maintainer, from a sketch): the vaults in use, adding one, and
    // this workspace's configuration. Nothing to add before the router is read.
    // Each with its long name and its short one ("Vaults", "Ajouter",
    // "Réglages"), for the narrower forms below.
    const menuLabels: [PaneView, string, string][] = [
      ['vaults', t('nav.vaults'), t('nav.vaultsShort')],
      ...(snap ? [['add', t('nav.add'), t('nav.addShort')] as [PaneView, string, string]] : []),
      ['config', t('nav.config'), t('nav.configShort')],
    ]
    const foldLabels = [t('nav.vaults'), t('nav.add'), t('nav.config')]
    const shortLabels = [t('nav.vaultsShort'), t('nav.addShort'), t('nav.configShort')]
    const menuColumns = e.props.bodyColumns ?? 60
    const version = upd?.installed ? `v${upd.installed}` : ''
    // The gear.
    const endCells = Mark ? 3 : 2
    // Four forms, chosen by the pane's width alone — never by the view in
    // sight, never by whether the router has answered: the three labels of
    // the language are counted either way, for the reason above.
    // - `wide`: the long names in framed tabs, the gear and the mark at the
    //   right (the count above);
    // - `compact`: the short names, still framed tabs, a gap of one between
    //   them; the gear up at the right end of the workspace's line, no mark —
    //   the short labels, each with "[ ]" (4) and its frame (2), and two gaps;
    // - `bar`: the short names with no frame, a rule under them in the flow —
    //   each label and its four blanks, and two gaps;
    // - `folded`: "☰" and the view in sight, a press unfolding the long
    //   names one under the other.
    // The desktop has no bar: in the bar's widths it draws the compact form
    // tight, one blank each side of a label instead of two, so that each tab
    // and its frame take the room of a bar key (label + 4). The widths are
    // counted in the terminal's cells and the desktop's font is narrower
    // than a cell, so a frame drawn there has room to spare where the
    // terminal's would not (the maintainer's screenshot, 17/12: the frames gone at a
    // width the desktop had room for). No surface gives a
    // width in pixels, so no factor is applied: the thresholds stay the
    // terminal's, the fold too.
    const shortCells = shortLabels.reduce((sum, label) => sum + cells(label), 0)
    const countedForm: 'wide' | 'compact' | 'bar' | 'folded' =
      foldLabels.reduce((sum, label) => sum + cells(label) + 4 + 2 + 2, 0) + (Mark ? 6 : 0) + endCells <= menuColumns
        ? 'wide'
        : shortCells + 3 * (4 + 2) + 2 * 1 <= menuColumns
          ? 'compact'
          : shortCells + 3 * 4 + 2 * 1 <= menuColumns
            ? 'bar'
            : 'folded'
    const isTightTabs = !!Mark && countedForm === 'bar'
    const menuForm = isTightTabs ? 'compact' : countedForm
    const tabPad = isTightTabs ? 1 : 2
    const isBurger = menuForm === 'folded'
    const rule = (
      <Text dimColor wrap="truncate-end">
        {'─'.repeat(Math.max(1, menuColumns))}
      </Text>
    )
    // As tall as the workspace's line and the tabs under it together (maintainer,
    // from a sketch): three rows. At the menu's right end.
    const brand = Mark ? <Mark source={ROUTER_MARK} alt={markAlt(ROUTER_MARK)} width={44} height={44} /> : null
    // The workspace the pane speaks for, on a line of its own above the tabs.
    const workspaceLine = (prefix: string) => (
      <Box key={`${prefix}nav-workspace`} flexDirection="row" gap={1} alignItems="center" height={1}>
        <Text size="caption" dimColor>
          {t('nav.workspace')}
        </Text>
        <Text size="caption" weight="semibold" wrap="truncate-end">
          {workspaceName()}
        </Text>
      </Box>
    )
    // The gear: the console shown, or the vaults again while it is; drawn
    // held down while the console is in sight (no tab is open then).
    const console_ = (prefix: string) =>
      iconKey(isAdminShown ? GEAR_MARK_LIT : GEAR_MARK, '⚙', `${prefix}nav-admin`, () => void showView($, isAdminShown ? 'vaults' : 'admin'), isAdminShown)
    // Two rows tall, as a closed tab is, so the gear stands level with the
    // keys on the wide menu.
    const menuEnd = (prefix: string) => (
      <Box key={`${prefix}nav-end`} flexDirection="row" gap={2} alignItems="center" flexShrink={0} height={2}>
        {console_(prefix)}
      </Box>
    )
    // The workspace's line of the compact forms: the gear at its right end,
    // never shrunk; the workspace's name shrinks and is cut at its end.
    const workspaceGearLine = (prefix: string) => (
      <Box key={`${prefix}nav-workspace`} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} height={1}>
        <Box flexDirection="row" gap={1} alignItems="center" flexShrink={1}>
          <Text size="caption" dimColor>
            {t('nav.workspace')}
          </Text>
          <Text size="caption" weight="semibold" wrap="truncate-end">
            {workspaceName()}
          </Text>
        </Box>
        <Box key={`${prefix}nav-end`} flexDirection="row" alignItems="center" flexShrink={0}>
          {console_(prefix)}
        </Box>
      </Box>
    )
    const navMenu = (prefix: string) =>
      menuForm === 'compact' ? (
        // The wide menu's shelf, its rule on the same row, with the short
        // names, gaps of one and no mark; the gear on the workspace's line.
        <Box key={`${prefix}nav`} flexDirection="column">
          <Box key={`${prefix}nav-rule`} position="absolute" top={3} left={0} right={0} height={1} overflow="hidden">
            <Box position="absolute" top={0} left={-1} right={-1} height={2} borderStyle="single" borderColor="inactive" />
          </Box>
          <Box flexDirection="column" flexShrink={1}>
            {workspaceGearLine(prefix)}
            <Box key={`${prefix}nav-tabs`} flexDirection="row" gap={1} alignItems="flex-start">
              {menuLabels.map(([id, , short]) => menuTab(prefix, id, short, tabPad))}
            </Box>
          </Box>
        </Box>
      ) : menuForm === 'bar' ? (
        // No frame: the three keys on a row, the one in sight in purple, the
        // rule under them a line of the flow.
        <Box key={`${prefix}nav`} flexDirection="column">
          {workspaceGearLine(prefix)}
          <Box key={`${prefix}nav-bar`} flexDirection="row" gap={1} alignItems="center">
            {menuLabels.map(([id, , short]) => menuBarKey(prefix, id, short))}
          </Box>
          {rule}
        </Box>
      ) : isBurger ? (
        <Box key={`${prefix}nav`} flexDirection="column">
          {workspaceLine(prefix)}
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
            <Button
              key={`${prefix}nav-burger`}
              label={`☰ ${menuLabels.find(([id]) => id === view)?.[1] ?? t('nav.admin')}`}
              plain
              onPress={() => void update($, navOpen, open => !open)}
            />
            <Box key={`${prefix}nav-end`} flexDirection="row" gap={2} alignItems="center" flexShrink={0}>
              {console_(prefix)}
              {brand}
            </Box>
          </Box>
          {isNavOpen && (
            <Box key={`${prefix}nav-list`} flexDirection="column" paddingLeft={2}>
              {menuLabels.map(([id, label]) => menuRow(prefix, id, label))}
            </Box>
          )}
          {rule}
        </Box>
      ) : (
        // The rule stands on the third row, where every tab ends (the open
        // one too, since v0.117.4): a Box's top border rather than a Text, so that the
        // desktop draws it on the row's upper edge, against the tabs' sides,
        // not mid-row as a glyph; its corners and sides are laid a cell past
        // the pane's edges and its lower rows cut, so one line is left. Drawn
        // before the tabs; every tab ends on it (v0.117.4), nothing paints
        // over it any more.
        <Box key={`${prefix}nav`} flexDirection="column">
          <Box key={`${prefix}nav-rule`} position="absolute" top={3} left={0} right={0} height={1} overflow="hidden">
            <Box position="absolute" top={0} left={-1} right={-1} height={2} borderStyle="single" borderColor="inactive" />
          </Box>
          <Box flexDirection="row" gap={2} alignItems="flex-start">
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              {workspaceLine(prefix)}
              <Box flexDirection="row" justifyContent="space-between" alignItems="flex-start" gap={2}>
                <Box flexDirection="row" gap={2} alignItems="flex-start">
                  {menuLabels.map(([id, label]) => menuTab(prefix, id, label))}
                </Box>
                {menuEnd(prefix)}
              </Box>
            </Box>
            {brand && (
              <Box key={`${prefix}nav-brand`} height={3} alignItems="center" justifyContent="center" flexShrink={0}>
                {brand}
              </Box>
            )}
          </Box>
        </Box>
      )
    // What each mark and each badge means, under the menu: one caption row in
    // two groups, each a word and its items parted by "·" — "Ouvrir" and the
    // marks that open a vault (Obsidian's, Claude's, the planet, each while
    // the console allows that way), "Droits" and the three tiers' badges.
    // Wide enough, the two stand on one line; in the side panel the second
    // wraps under the first, a group kept whole — and a pane narrower than a
    // group itself (70 and 74 cells in French, as the terminal counts them)
    // wraps the group's items too, rather than cut them off at its edge
    // (Codex, on the 50-column pane of the tests). Each item is the trigger
    // of a hover group: under the pointer it takes a grey ground, and so
    // does, in every tile, the mark or radio of its kind (`lit`: a hidden
    // member under each, revealed with the group — one way only; a tile's
    // mark under the pointer lights nothing, as the maintainer asked on v0.117.3).
    const legendItem = (key: string, scope: string, mark: unknown, text: string) => (
      <Box key={key} flexDirection="row" gap={1} alignItems="center" hover={{ scope, backgroundColor: HOVER_GROUND }}>
        {mark as never}
        <Text size="caption" dimColor>
          {text}
        </Text>
      </Box>
    )
    const legendMark = (source: string, glyph: string) =>
      Mark ? <Mark source={source} alt={markAlt(source)} width={14} height={14} /> : <Text>{glyph}</Text>
    const legendGroup = (key: string, title: string, items: unknown[]) =>
      items.length > 0 ? (
        <Box key={key} flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
          <Text size="caption" weight="semibold">
            {title}
          </Text>
          {items.flatMap((item, at) =>
            at === 0
              ? [item]
              : [
                  <Text key={`${key}-dot-${at}`} size="caption" dimColor>
                    ·
                  </Text>,
                  item,
                ],
          ) as never}
        </Box>
      ) : null
    const legend = (
      <Box key="legend" flexDirection="row" flexWrap="wrap" columnGap={3} alignItems="center">
        {legendGroup('legend-open', t('legend.open'), [
          ...(open.obsidian ? [legendItem('legend-obsidian', 'open-obsidian', legendMark(OBSIDIAN_MARK, '💎'), t('legend.obsidian'))] : []),
          ...(open.claude ? [legendItem('legend-claude', 'open-claude', legendMark(CLAUDE_PANE_MARK, '✳'), t('legend.claude'))] : []),
          ...(open.browser ? [legendItem('legend-browser', 'open-browser', legendMark(GLOBE_MARK, '🌐'), t('legend.browser'))] : []),
        ])}
        {legendGroup(
          'legend-rights',
          t('legend.rights'),
          MODES.map(m => legendItem(`legend-${m.mode}`, `tier-${m.mode}`, <Text>{m.icon}</Text>, t(`legend.${m.mode}`))),
        )}
      </Box>
    )
    const sticky =
      scrolled > 0 ? (
        <Box key="sticky-bar" position="absolute" top={scrolled} left={0} right={0} flexDirection="column" backgroundColor="inverseText">
          {navMenu('sticky-')}
        </Box>
      ) : null


    const problems = (
      <Box flexDirection="column">
        {!!err && <Text color="error">{snap || isRefusal(err) ? err : t('error.unreachable', { error: err })}</Text>}
        {!!failed && failed !== err && <Text color="error">{failed}</Text>}
        {underWay.failed.map(f => (
          <Text key={`not-opened-${f.name}`} color="error">
            {t(`opening.${f.why}`, { name: f.name })}
          </Text>
        ))}
      </Box>
    )

    // The administration console: the language, WireGuard, registering and
    // removing a vault. Built before the snapshot check: the language and
    // WireGuard are of use while the router does not answer.
    const field = (key: keyof AdminForm, title: string, placeholder = '') =>
      Input ? (
        <Box key={`field-${key}`} flexDirection="column">
          <Text size="caption" dimColor>
            {title}
          </Text>
          <Input
            key={`admin-${key}`}
            placeholder={placeholder}
            value={String(form[key])}
            submitLabel={t('register.enter')}
            onInput={(value: string) => void update($, adminForm, now => ({ ...now, [key]: value,
              // The certificate was accepted for the address that was there.
              ...((key === 'host' || key === 'port') && value !== now[key] ? { acceptSelfSigned: false } : {}) }))}
            onSubmit={() => void registerVault($, fam)}
          />
        </Box>
      ) : null
    const choice = <V extends string>(key: string, options: { value: V; label: string }[], value: V, pick: (v: V) => void) => (
      <Box key={key} flexDirection="row" flexWrap="wrap" gap={1}>
        {options.map(o => (
          <Button
            key={`${key}-${o.value}`}
            label={o.label}
            variant={o.value === value ? 'primary' : 'secondary'}
            onPress={() => pick(o.value)}
          />
        ))}
      </Box>
    )
    const wgLine =
      !wg || wg.state === 'checking'
        ? t('wg.checking')
        : wg.state === 'active'
          ? wg.tunnels.length > 0
            ? t('wg.active', { tunnels: wg.tunnels.join(', ') })
            : t('wg.activeNoName')
          : wg.state === 'inactive'
            ? t('wg.inactive')
            : wg.state === 'absent'
              ? t('wg.absent')
              : t('wg.unknown')
    const removable = removableOf(snap)
    // The console's sections: an accordion, one under the other, the whole
    // width. Each has a header (a chevron, its title) that unfolds it and
    // folds the others; the open one's title lit, its body indented two
    // cells with a line of air above and below; a thin dim rule between two.
    // The body's keys are the section's own, unchanged by the folding.
    const cardColumns = e.props.bodyColumns ?? 60
    // The rule: a row of "─" one row high, what overflows clipped — never
    // truncated, since a truncation ends in "…" (the desktop's font draws
    // "─" wider than the cell the columns are counted in).
    const sectionRule = (key: string) => (
      <Box key={`${key}-rule`} height={1} overflow="hidden">
        <Text dimColor>{'─'.repeat(Math.max(1, cardColumns))}</Text>
      </Box>
    )
    // Each header: the chevron and the title in capitals at the left (as the
    // pane's own "PRINCIPAL :" labels), one dim line on the section's state
    // at the right — the language and the version, the ways on, WireGuard,
    // how many vaults can go — so that a folded console still reads.
    const languageName = languages.find(l => l.code === languageCode)?.name ?? languageCode
    const wgShort = wgLine.split('. ')[0] ?? wgLine
    // One line, cut with "…" where the header is short of room; no line at
    // all on a narrow pane (a phone), where the title alone fills the row.
    const hasHeadNotes = cardColumns >= 40
    const headNote = (key: string, text: string, color?: string) => (
      <Text key={key} size="caption" dimColor={!color} color={color} wrap="truncate-end">
        {text}
      </Text>
    )
    const routerOpens = await read($, localAutoOpen)
    const waysOn = [open.obsidian, open.browser, open.claude, routerOpens].filter(Boolean).length
    const headNotes: Record<string, unknown[]> = {
      general: [
        headNote('note-general', [languageName, upd?.installed ? `v${upd.installed}` : ''].filter(Boolean).join(' · ')),
        ...(upd?.isAvailable ? [headNote('note-update', t('update.badge'), 'claude')] : []),
      ],
      open: [headNote('note-open', routerOpens === null ? t('admin.noteOpenUnknown', { on: waysOn }) : t('admin.noteOpen', { on: waysOn, total: 4 }))],
      family: [headNote('note-family', fam ? (fam.familyVault ? t(fam.allowWorkspaceActivation ? 'access.noteOn' : 'access.noteOff', { vault: fam.familyVault }) : t('access.noteNone')) : t('access.reading'))],
      access: [headNote('note-access', fam ? t('access.noteOpen', { count: fam.openVaults.length }) : t('access.reading'))],
      create: [headNote('note-create', t('create.note'))],
      wireguard: [
        headNote('note-wg-dot', '●', wg?.state === 'active' ? 'success' : wg?.state === 'inactive' || wg?.state === 'absent' ? 'warning' : undefined),
        headNote('note-wg', wgShort),
      ],
      register: [headNote('note-register', t('register.note'))],
      unregister: [
        headNote(
          'note-unregister',
          removable.length === 0 ? t('unregister.noteNone') : removable.length === 1 ? t('unregister.noteOne') : t('unregister.noteMany', { count: removable.length }),
        ),
      ],
    }
    // Two layouts for the same six sections. Wide enough (a desktop pane): a
    // settings page, as ChatGPT's or Perplexity's — the sections listed down
    // a side column (an icon, the name, the one shown on a grey ground), the
    // shown section's title, its state line and its settings in a rounded
    // card at the right. Narrower: the accordion, one section unfolded.
    const navWidth = 26
    const isSidebar = !isPhone && cardColumns >= 96
    const shownSection: AdminSectionName = ADMIN_SECTIONS.find(n => n === openSection) ?? 'general'
    // The card's inner width: the pane less the side column, the gap, the
    // frame and its padding.
    const pageColumns = Math.max(20, cardColumns - navWidth - 2 - 4)
    // A setting as a row: its label (and a dim hint under it) at the left,
    // its control at the right; a thin rule between two rows.
    const rowRule = (key: string) => (
      <Box key={`${key}-rule`} height={1} overflow="hidden">
        <Text dimColor>{'─'.repeat(isSidebar ? pageColumns : Math.max(1, cardColumns - 2))}</Text>
      </Box>
    )
    const settingRow = (key: string, label: unknown, control: unknown, hint?: string) => (
      <Box key={key} flexDirection="row" justifyContent="space-between" alignItems="center" gap={2} flexWrap="wrap">
        <Box key={`${key}-label`} flexDirection="column" flexShrink={1}>
          {typeof label === 'string' ? <Text>{label}</Text> : (label as never)}
          {hint && (
            <Text size="caption" dimColor>
              {hint}
            </Text>
          )}
        </Box>
        <Box key={`${key}-control`} flexDirection="row" flexWrap="wrap" gap={1} alignItems="center" flexShrink={0}>
          {control as never}
        </Box>
      </Box>
    )
    // A convention as a line: its box (☑ ticked, ☐ not) and its name in one
    // button, then what it is for, in a sentence (`convention.<id>.what`; a
    // convention the texts do not describe yet shows its name alone). The one
    // row of the creation form and of the Configuration tab. `onPress` null:
    // the box cannot be changed from here, and is drawn as dim text. `beside`
    // stands on the box's line, `below` under the sentence.
    const conventionRow = (prefix: string, id: string, isTicked: boolean, onPress: (() => void) | null, beside?: unknown, below?: unknown) => {
      const what = t(`convention.${id}.what`)
      const label = `${isTicked ? '☑' : '☐'} ${id}`
      const box = onPress ? (
        <Button key={`${prefix}-${id}`} label={label} plain onPress={onPress} />
      ) : (
        <Box key={`${prefix}-${id}`}>
          <Text dimColor>{label}</Text>
        </Box>
      )

      return (
        <Box key={`${prefix}-row-${id}`} flexDirection="column">
          {beside ? (
            <Box key={`${prefix}-line-${id}`} flexDirection="row" flexWrap="wrap" gap={2} alignItems="center">
              {box}
              {beside as never}
            </Box>
          ) : (
            box
          )}
          {what !== `convention.${id}.what` && (
            <Box key={`${prefix}-what-${id}`} paddingLeft={3}>
              <Text size="caption" dimColor>
                {what}
              </Text>
            </Box>
          )}
          {below as never}
        </Box>
      )
    }
    const settingRows = (key: string, rows: unknown[]) => (
      <Box key={key} flexDirection="column" gap={1}>
        {rows.flatMap((row, i) => (i === 0 ? [row] : [rowRule(`${key}-${i}`), row])) as never}
      </Box>
    )
    const card = (key: string, title: string, body: unknown) => {
      const name = key.replace(/^admin-/, '')
      const isOpen = openSection === name
      const chevron = isOpen ? '▾' : '▸'
      if (isSidebar) {
        if (name !== shownSection) {
          return null
        }

        return (
          <Box key={key} flexDirection="column" gap={1}>
            <Text size="heading" weight="semibold">
              {title}
            </Text>
            <Box key={`admin-page-note`} flexDirection="row" gap={1} alignItems="center">
              {(headNotes[name] ?? []) as never}
            </Box>
            <Box key={`${key}-panel`} flexDirection="column" gap={1} borderStyle="round" borderDimColor paddingX={1} paddingY={1}>
              {body as never}
            </Box>
          </Box>
        )
      }

      return (
        <Box key={key} flexDirection="column">
          {/* The open header on a subtle ground: the desktop draws a Button's
              text in its own colour, so the title's colour alone (kept for the
              terminal) does not light it there. */}
          <Box
            key={`${key}-head`}
            flexDirection="row"
            justifyContent="space-between"
            alignItems="center"
            gap={2}
            paddingX={1}
            backgroundColor={isOpen ? 'diffAddedDimmed' : undefined}
          >
            {/* The chevron is part of the Button (a Text child, which a Button
                may hold; an Svg it may not): a press on it folds or unfolds
                too. Dim, so that the title carries the eye. */}
            <Button key={`admin-sec-${name}`} plain dimColor={!isOpen} onPress={() => {
              if (name === 'open' && !isOpen) void localSetting($, 'status')
              if ((name === 'access' || name === 'family' || name === 'register') && !isOpen) void readFamily($)
              void update($, adminSection, now => (now === name ? null : name))
            }}>
              <Text dimColor>{chevron} </Text>
              <Text weight="semibold" color={isOpen ? 'claude' : undefined} dimColor={!isOpen}>
                {title.toLocaleUpperCase()}
              </Text>
            </Button>
            {hasHeadNotes && (
              <Box key={`admin-sec-${name}-note`} flexDirection="row" gap={1} flexShrink={1} alignItems="center">
                {(headNotes[name] ?? []) as never}
              </Box>
            )}
          </Box>
          {isOpen && (
            <Box key={`${key}-panel`} flexDirection="column" gap={1} paddingLeft={2} paddingY={1}>
              {body as never}
            </Box>
          )}
          {sectionRule(key)}
        </Box>
      )
    }
    // Two or more choices side by side, the one in force framed and lit.
    const toggle = <V extends string>(key: string, options: { value: V; label: string; mark?: string }[], value: V | null, pick: (v: V) => void) => (
      <Box key={key} flexDirection="row" flexWrap="wrap" gap={1}>
        {options.map(o => (
          <Box
            key={`${key}-box-${o.value}`}
            flexDirection="row"
            gap={1}
            alignItems="center"
            borderStyle="round"
            borderDimColor={o.value !== value}
            backgroundColor={o.value === value ? 'diffAddedDimmed' : undefined}
            paddingX={1}
          >
            {o.mark && Svg && <Svg source={o.mark} alt={markAlt(o.mark)} width={14} height={14} />}
            <Button key={`${key}-${o.value}`} label={o.label} plain dimColor={o.value !== value} onPress={() => pick(o.value)} />
          </Box>
        ))}
      </Box>
    )
    const isUpToDate = !!upd?.installed && !!upd.latest && !upd.isAvailable
    // The pane's foot, under a rule, on every view (maintainer, v0.119.2):
    // GitHub's mark and the plugin's version at the left, the update badge
    // beside them when GitHub has a newer one (it unfolds the console, where
    // the update is); the automatic update's switch at the right.
    const footer = (
      <Box key="pane-footer" flexDirection="column">
        {sectionRule('pane-footer')}
        <Box key="pane-footer-row" flexDirection="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={2}>
          <Box key="pane-footer-about" flexDirection="row" gap={2} alignItems="center" flexShrink={0}>
            {iconKey(GITHUB_MARK, t('footer.github'), 'github', () => void openUrl($, REPO_URL))}
            {version && (
              <Text size="caption" dimColor>
                {version}
              </Text>
            )}
            {upd?.isAvailable && (
              <Button
                key="update-badge"
                label={t('update.badge')}
                plain
                onPress={() => void update($, adminSection, () => 'general').then(() => showView($, 'admin'))}
              />
            )}
          </Box>
          <Box key="pane-footer-auto" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
            <Text size="caption" dimColor>
              {t('footer.autoUpdate')}
            </Text>
            {toggle<'on' | 'off'>(
              'auto-update',
              [
                { value: 'off', label: t('footer.autoUpdateOff') },
                { value: 'on', label: t('footer.autoUpdateOn') },
              ],
              isAutoUpdate ? 'on' : 'off',
              value => (value === 'on') !== isAutoUpdate && void setAutoUpdate($, value === 'on').catch(() => undefined),
            )}
          </Box>
        </Box>
      </Box>
    )
    // The side list of the settings page: each section a row (its mark, its
    // name), the shown one framed, its name bold and plain. A grey ground
    // under it left the name unreadable (maintainer, on screen, v0.119.0): a
    // frame instead, the pointer drawing it on any row, the press keeping it
    // on the shown one. A hover may restyle a border but adds none, so the
    // frame is a Box laid over the row and drawn `none`, revealed under the
    // pointer by the row it sits in (a keyed Box: its own hover scope); each
    // row three rows tall, the frame's lines above and under the name. The
    // mark is an Svg beside the name on the desktop, which draws a Button's
    // label in its own weight and colour: there the key is a card, as the
    // menu's `openKey`, a Button holding a Box as wide and tall as the row,
    // the mark and the name in it, so the whole row is the one press. (A
    // blank Button laid over the row, its label cut by the desktop with an
    // ellipsis, could show a "." after the name.) The terminal keeps a glyph
    // and the name inside the key.
    const sectionTitles: Record<AdminSectionName, string> = {
      general: t('admin.general'),
      open: t('admin.open'),
      family: t('family.title'),
      access: t('access.title'),
      create: t('create.title'),
      wireguard: t('wg.title'),
      register: t('register.title'),
      unregister: t('unregister.title'),
    }
    const adminNav = (
      <Box key="admin-nav" flexDirection="column" width={navWidth} flexShrink={0}>
        {ADMIN_SECTIONS.map(name => {
          const isShown = name === shownSection
          const glyphColor =
            name === 'wireguard' ? (wg?.state === 'active' ? 'success' : wg?.state === 'inactive' || wg?.state === 'absent' ? 'warning' : undefined) : undefined

          const show = () => {
            if (name === 'open') void localSetting($, 'status')
            if (name === 'access' || name === 'family' || name === 'register') void readFamily($)
            void update($, adminSection, () => name)
          }
          const title = (
            <Text weight={isShown ? 'bold' : undefined} dimColor={!isShown} wrap="truncate-end">
              {sectionTitles[name]}
            </Text>
          )
          return (
            <Box key={`admin-nav-${name}`} flexDirection="row" alignItems="center" height={3} paddingX={Mark ? 0 : 2} flexShrink={0}>
              <Box
                position="absolute"
                top={0}
                left={0}
                right={0}
                bottom={0}
                borderStyle="round"
                borderColor="inactive"
                display={isShown ? 'flex' : 'none'}
                hover={isShown ? undefined : { display: 'flex' }}
              />
              {Mark ? (
                <Button key={`admin-sec-${name}`} label={sectionTitles[name]} plain onPress={show}>
                  <Box flexDirection="row" gap={1} alignItems="center" width={navWidth} height={3} paddingX={2} flexShrink={0}>
                    <Mark source={SECTION_MARKS[name].svg} alt={sectionTitles[name]} width={14} height={14} />
                    {title}
                  </Box>
                </Button>
              ) : (
                <Button key={`admin-sec-${name}`} plain dimColor={!isShown} onPress={show}>
                  <Text color={glyphColor} dimColor={!glyphColor && !isShown}>
                    {SECTION_MARKS[name].glyph}{' '}
                  </Text>
                  {title}
                </Button>
              )}
            </Box>
          )
        })}
      </Box>
    )
    // This workspace's hooks: the three read-only ones always on, the others
    // switched here (the Configuration tab).
    const hooksBody = (
    <Box key="admin-hooks-body" flexDirection="column" gap={1}>
      {/* What the section is for, and its help: the guide of the hooks on GitHub. */}
      <Box key="admin-hooks-head" flexDirection="row" justifyContent="space-between" alignItems="center" gap={2} flexWrap="wrap">
        <Box flexShrink={1}>
          {/* A failed read says why here, until the next read that works. */}
          {readFailed.hooks ? (
            <Text key="hooks-read-failed" size="caption" color="error">
              {readFailed.hooks}
            </Text>
          ) : (
            <Text size="caption" dimColor>
              {hooks ? t('hooks.intro', { workspace: hooks.workspace }) : t('hooks.reading')}
            </Text>
          )}
        </Box>
        <Button key="hooks-help" label={t('hooks.help')} plain onPress={() => void openUrl($, hooksHelpUrl())} />
      </Box>
      {hooks &&
        settingRows('admin-hooks-rows', [
          // The read-only ones: on everywhere, no switch.
          ...hooks.alwaysOn.map(name =>
            settingRow(
              `hook-always-${name}`,
              name,
              <Text key={`hook-always-${name}-on`} size="caption" color="success">
                {`✓ ${t('hooks.alwaysOnShort')}`}
              </Text>,
              t(`hook.${name}`),
            ),
          ),
          // The others, off by default. One still wired machine-wide is
          // said so, with no switch that would not hold.
          ...hooks.optIn.map(hook =>
            settingRow(
              `hook-${hook.name}`,
              hook.name,
              hook.global ? (
                <Text key={`hook-${hook.name}-global`} size="caption" color="warning">
                  {t('hooks.globalShort')}
                </Text>
              ) : (
                toggle<'on' | 'off'>(
                  `hook-${hook.name}`,
                  [
                    { value: 'off', label: t('hooks.off') },
                    { value: 'on', label: t('hooks.on') },
                  ],
                  hook.enabled ? 'on' : 'off',
                  value => (value === 'on') !== hook.enabled && void setHook($, hook.name, value === 'on'),
                )
              ),
              hook.global ? `${t(`hook.${hook.name}`)} ${t('hooks.global')}` : t(`hook.${hook.name}`),
            ),
          ),
        ])}
      {hooks && (
        <Text size="caption" dimColor>
          {t('hooks.whenApplied')}
        </Text>
      )}
    </Box>
    )
    const adminSections = isAdminShown
      ? [
          card(
            'admin-general',
            t('admin.general'),
            settingRows('admin-general-body', [
              settingRow(
                'admin-language',
                t('admin.language'),
                Select ? (
                  <Select
                    key="admin-language-select"
                    options={languages.map(l => ({ value: l.code, label: l.name }))}
                    value={languageCode}
                    onSelect={(code: string) => void setLanguage($, code)}
                  />
                ) : (
                  choice('admin-language-choice', languages.map(l => ({ value: l.code, label: l.name })), languageCode, code =>
                    void setLanguage($, code),
                  )
                ),
              ),
              <Box key="admin-update" flexDirection="column" gap={1}>
                {settingRow(
                  'admin-update-line',
                  t('admin.plugin'),
                  [
                    upd?.installed ? <Text key="update-installed">v{upd.installed}</Text> : null,
                    isUpToDate ? (
                      <Text key="update-dot" color="success">
                        ●
                      </Text>
                    ) : null,
                    <Text key="update-status" size="caption" color={upd?.isAvailable ? 'warning' : undefined} dimColor={!upd?.isAvailable}>
                      {!upd?.installed || !upd.latest
                        ? t('update.unknown')
                        : upd.isAvailable
                          ? t('update.versions', { installed: upd.installed, latest: upd.latest })
                          : t('admin.upToDate')}
                    </Text>,
                    <Button key="update-check" label={t('update.check')} plain dimColor onPress={() => void checkUpdate($)} />,
                    upd?.isAvailable ? (
                      <Button key="update-run" label={t('update.button')} variant="primary" onPress={() => void updatePlugin($).catch(() => undefined)} />
                    ) : null,
                  ],
                )}
                {upd?.log && (
                  <Text size="caption" color={upd.log.startsWith(t('update.failed', { error: '' }).trim()) ? 'error' : 'success'}>
                    {upd.log}
                  </Text>
                )}
              </Box>,
            ]),
          ),
          card(
            'admin-open',
            t('admin.open'),
            settingRows(
              'admin-open-body',
              (
                [
                  ['obsidian', OBSIDIAN_MARK, '💎', t('admin.openObsidian')],
                  ['browser', GLOBE_MARK, '🌐', t('admin.openBrowser')],
                  ['claude', CLAUDE_PANE_MARK, '✳', t('admin.openClaude')],
                ] as [keyof Openers, string, string, string][]
              ).map(([way, source, glyph, label]) =>
                settingRow(
                  `admin-open-${way}`,
                  <Box key={`admin-open-${way}-name`} flexDirection="row" gap={1} alignItems="center" flexShrink={1}>
                    {Mark ? <Mark source={source} alt={markAlt(source)} width={14} height={14} /> : <Text>{glyph}</Text>}
                    <Text>{label}</Text>
                  </Box>,
                  toggle(
                    `open-${way}`,
                    [
                      { value: 'on', label: t('admin.yes') },
                      { value: 'off', label: t('admin.no') },
                    ],
                    open[way] ? 'on' : 'off',
                    value => void setOpener($, way, value === 'on'),
                  ),
                ),
              ).concat(settingRow(
                'admin-open-router', <Text>{t('admin.openRouter')}</Text>,
                toggle('open-router', [
                  { value: 'on', label: t('admin.yes') }, { value: 'off', label: t('admin.no') },
                ], routerOpens === null ? null : routerOpens ? 'on' : 'off', value => void localSetting($, value === 'on' ? 'on' : 'off')),
                routerOpens === null ? t('admin.openRouterUnknown') : undefined,
              )),
            ),
          ),
          // The family vault: which one, whether a workspace may activate it,
          // and what its REST plugin listens on. Changed by
          // scripts/family-access.mjs, never by a tool a model can call
          // (rubrique-vault-familial-conception, 2026-12-21).
          card(
            'admin-family',
            t('family.title'),
            readFailed.family ? (
              <Box key="family-read-failed" flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
                <Text size="caption" color="error">
                  {readFailed.family}
                </Text>
                <Button key="family-retry" label={t('access.retry')} plain onPress={() => void readFamily($)} />
              </Box>
            ) : !fam ? (
              <Text key="family-reading" size="caption" dimColor>
                {t('access.reading')}
              </Text>
            ) : (
              settingRows('admin-family-body', [
                ...(fam.invalid
                  ? [
                      <Text key="access-invalid" size="caption" color="warning">
                        {t('access.invalid')}
                      </Text>,
                      // The repair the refusal names: the SAME designation, rewritten,
                      // its activations kept. A same-value pick in the list does nothing.
                      <Button
                        key="access-repair"
                        label={t('access.repair', { vault: fam.familyVault ?? t('access.familyNone') })}
                        onPress={() =>
                          void setFamily(
                            $,
                            fam,
                            [...(fam.familyVault ? ['family', '--vault', fam.familyVault] : ['family', '--none']), ...expecting(fam)],
                            () => t('access.repairDone'),
                          )
                        }
                      />,
                    ]
                  : []),
                // Two lists, one family vault: the vaults of this machine, and
                // those reached at an address. Classed by what the config
                // holds (a folder, a loopback address), never by a form's label.
                (() => {
                  const places = fam.places ?? Object.create(null)
                  const here = fam.vaults.filter(n => places[n] === 'thisMachine')
                  const far = fam.vaults.filter(n => places[n] === 'byAddress')
                  const pick = (v: string) =>
                    v !== '' &&
                    v !== fam.familyVault &&
                    void setFamily($, fam, ['family', '--vault', v, ...expecting(fam)], found =>
                      found.familyVault ? t('access.familyDone', { vault: found.familyVault }) : t('access.familyNoneDone'),
                    )
                  const list = (key: string, names: string[]) => {
                    const options = [{ value: '', label: t('family.pickNone') }, ...names.map(n => ({ value: n, label: n }))]
                    const value = fam.familyVault && names.includes(fam.familyVault) ? fam.familyVault : ''
                    return Select ? <Select key={`${key}-select`} options={options} value={value} onSelect={pick} /> : choice(`${key}-choice`, options, value, pick)
                  }
                  return (
                    <Box key="family-pick" flexDirection="column" gap={1}>
                      <Text>{t('access.family')}</Text>
                      <Text size="caption" dimColor>
                        {t('access.familyHint')}
                      </Text>
                      {settingRow('family-pick-here', t('family.here'), list('family-pick-here', here), here.length === 0 ? t('family.hereEmpty') : undefined)}
                      {settingRow('family-pick-far', t('family.far'), list('family-pick-far', far), far.length === 0 ? t('family.farEmpty') : undefined)}
                      <Box key="family-pick-actions" flexDirection="row" gap={2} flexWrap="wrap">
                        <Button
                          key="family-register-link"
                          label={t('family.registerLink')}
                          plain
                          onPress={() =>
                            void update($, adminForm, now => ({ ...now, family: true })).then(() => update($, adminSection, () => 'register'))
                          }
                        />
                        {fam.familyVault && (
                          <Button
                            key="family-none"
                            label={t('family.none')}
                            plain
                            onPress={() =>
                              void setFamily($, fam, ['family', '--none', ...expecting(fam)], () => t('access.familyNoneDone'))
                            }
                          />
                        )}
                      </Box>
                      {fam.familyVault && (fam.activeWorkspaceCount ?? 0) > 0 && (
                        <Text size="caption" color="warning">
                          {t('family.replaceWarning', { vault: fam.familyVault, count: fam.activeWorkspaceCount ?? 0 })}
                        </Text>
                      )}
                    </Box>
                  )
                })(),
                // The router-wide option. Greyed while no family vault is
                // chosen: there is nothing to allow.
                settingRow(
                  'access-allow',
                  t('access.allow'),
                  fam.familyVault && !fam.invalid ? (
                    toggle<'on' | 'off'>(
                      'access-allow',
                      [
                        { value: 'on', label: t('admin.yes') },
                        { value: 'off', label: t('admin.no') },
                      ],
                      fam.allowWorkspaceActivation ? 'on' : 'off',
                      value =>
                        (value === 'on') !== fam.allowWorkspaceActivation &&
                        void setFamily($, fam, ['allow', value === 'on' ? '--on' : '--off', ...expecting(fam)], found =>
                          t(found.allowWorkspaceActivation ? 'access.allowOnDone' : 'access.allowOffDone'),
                        ),
                    )
                  ) : (
                    <Text key="access-allow-off" dimColor>
                      {t('family.allowGreyed')}
                    </Text>
                  ),
                  fam.familyVault ? t('access.allowHint') : t('family.allowNeedsVault'),
                ),
                // The session journal in the family vault: off unless turned on
                // here. It copies every request, so the row says who can read it.
                settingRow(
                  'family-journal',
                  t('family.journal'),
                  fam.familyVault && !fam.invalid ? (
                    toggle<'on' | 'off'>(
                      'family-journal',
                      [
                        { value: 'on', label: t('admin.yes') },
                        { value: 'off', label: t('admin.no') },
                      ],
                      fam.sessionJournal ? 'on' : 'off',
                      value =>
                        (value === 'on') !== fam.sessionJournal &&
                        void setFamily($, fam, ['journal', value === 'on' ? '--on' : '--off', ...expecting(fam)], found =>
                          t(found.sessionJournal ? 'family.journalOnDone' : 'family.journalOffDone'),
                        ),
                    )
                  ) : (
                    <Text key="family-journal-greyed" dimColor>
                      {t('family.allowGreyed')}
                    </Text>
                  ),
                  fam.familyVault ? t('family.journalHint') : t('family.allowNeedsVault'),
                ),
                // What the REST plugin listens on, for a family vault whose
                // folder is here; said, never changed.
                ...(fam.familyVault && fam.places?.[fam.familyVault] === 'thisMachine'
                  ? [
                      settingRow(
                        'family-listen',
                        t('family.listen'),
                        <Text key="family-listen-value">{listenText(fam.listen?.[fam.familyVault])}</Text>,
                        t('family.listenHint'),
                      ),
                    ]
                  : []),
                <Text key="family-applies" size="caption" dimColor>
                  {t('access.applies')}
                </Text>,
              ])
            ),
          ),
          // Vault access: the vaults every workspace reaches (`openVaults`).
          card(
            'admin-access',
            t('access.title'),
            readFailed.family ? (
              <Box key="access-read-failed" flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
                <Text size="caption" color="error">
                  {readFailed.family}
                </Text>
                <Button key="access-retry" label={t('access.retry')} plain onPress={() => void readFamily($)} />
              </Box>
            ) : !fam ? (
              <Text key="access-reading" size="caption" dimColor>
                {t('access.reading')}
              </Text>
            ) : (
              settingRows('admin-access-body', [
                <Box key="access-open-head" flexDirection="column">
                  <Text>{t('access.open')}</Text>
                  <Text size="caption" dimColor>
                    {t('access.openHint')}
                  </Text>
                </Box>,
                // Every registered vault but the family one, unless it is on the
                // list, then any name the config still lists but no longer
                // registers: shown so that it can be taken out, marked as not registered.
                ...[...fam.vaults.filter(n => fam.openVaults.includes(n) || (n !== fam.familyVault && !(fam.familyNames ?? []).includes(n))), ...fam.openVaults.filter(n => !fam.vaults.includes(n))]
                  .map(n =>
                    settingRow(
                      `access-open-${n}`,
                      n,
                      toggle<'on' | 'off'>(
                        `access-open-${n}`,
                        [
                          { value: 'on', label: t('admin.yes') },
                          { value: 'off', label: t('admin.no') },
                        ],
                        fam.openVaults.includes(n) ? 'on' : 'off',
                        value =>
                          (value === 'on') !== fam.openVaults.includes(n) &&
                          void setFamily(
                            $,
                            fam,
                            ['open', '--vault', n, value === 'on' ? '--on' : '--off'],
                            found => t(found.openVaults.includes(n) ? 'access.openOnDone' : 'access.openOffDone', { vault: n }),
                          ),
                      ),
                      fam.vaults.includes(n) ? undefined : t('access.openStale'),
                    ),
                  ),
                <Text key="access-applies" size="caption" dimColor>
                  {t('access.applies')}
                </Text>,
              ])
            ),
          ),
          card(
            'admin-create',
            t('create.title'),
            created ? (
              createdView(created)
            ) : !Input ? (
                <Text size="caption" dimColor>
                  {t('register.phone')}
                </Text>
              ) : (
                <Box key="admin-create-form" flexDirection="column" gap={1}>
                  <Box key="create-name" flexDirection="column">
                    {fieldLabel('name', t('create.name'))}
                    <Input
                      key="create-name-field"
                      value={creating.name}
                      submitLabel={t('register.enter')}
                      onInput={(value: string) => {
                        void update($, createForm, now => ({ ...now, isBegun: true, name: value }))
                        void unsetProblem('name')
                      }}
                      onSubmit={() => void createVault($, snap?.defaultRoot)}
                    />
                    {fieldProblem('name')}
                  </Box>
                  <Box key="create-path" flexDirection="column">
                    <Text size="caption" dimColor>
                      {t('create.path')}
                    </Text>
                    <Input
                      key="create-path-field"
                      value={creating.path}
                      placeholder={
                        snap?.defaultRoot
                          ? `${snap.defaultRoot}${snap.defaultRoot.includes('\\') ? '\\' : '/'}${creating.name.trim() || '…'}`
                          : ''
                      }
                      submitLabel={t('register.enter')}
                      onInput={(value: string) => void update($, createForm, now => ({ ...now, isBegun: true, path: value }))}
                      onSubmit={() => void createVault($, snap?.defaultRoot)}
                    />
                  </Box>
                  <Text size="caption" dimColor>
                    {t('create.mode')}
                  </Text>
                  {toggle<CreateForm['mode']>(
                    'create-mode',
                    (['personal', 'research', 'business', 'code'] as const).map(mode => ({ value: mode, label: t(`create.mode.${mode}`) })),
                    creating.mode,
                    mode => void update($, createForm, now => ({ ...now, isBegun: true, mode })),
                  )}
                  <Box key="create-conventions-head" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
                    <Text size="caption" dimColor>
                      {t('create.conventions')}
                    </Text>
                    <Text size="caption">
                      {t('create.conventionsCount', {
                        count: creating.conventions.filter(id => conventions.includes(id)).length,
                        total: conventions.length,
                      })}
                    </Text>
                    <Button
                      key="conventions-all"
                      label={t('create.conventionsAll')}
                      plain
                      dimColor
                      onPress={() => void update($, createForm, now => choosing(now, [...conventions]))}
                    />
                    <Button
                      key="conventions-none"
                      label={t('create.conventionsNone')}
                      plain
                      dimColor
                      onPress={() => void update($, createForm, now => ({ ...now, isBegun: true, conventions: [] }))}
                    />
                  </Box>
                  {/* One convention per line: its box, its name, then what it is
                      for. They were names side by side behind a tick, which
                      said nothing of what each one does (maintainer, v0.129.1). A
                      convention the texts do not describe yet shows its name alone. */}
                  <Box key="create-conventions" flexDirection="column">
                    {conventions.map(id =>
                      conventionRow('convention', id, creating.conventions.includes(id), () =>
                        void update($, createForm, now =>
                          choosing(now, now.conventions.includes(id) ? now.conventions.filter(c => c !== id) : [...now.conventions, id]),
                        ),
                      ),
                    )}
                  </Box>
                  {creating.conventions.includes('languages') && (
                    <Box key="create-languages" flexDirection="column">
                      {fieldLabel('languages', t('create.languages'))}
                      <Input
                        key="create-languages-field"
                        value={creating.languages}
                        submitLabel={t('register.enter')}
                        onInput={(value: string) => {
                          void update($, createForm, now => ({ ...now, isBegun: true, languages: value }))
                          void unsetProblem('languages')
                        }}
                        onSubmit={() => void createVault($, snap?.defaultRoot)}
                      />
                      {fieldProblem('languages')}
                    </Box>
                  )}
                  <Button
                    key="create-bind"
                    label={`${creating.bind ? '☑' : '☐'} ${t('create.bind')}`}
                    plain
                    onPress={() => void update($, createForm, now => ({ ...now, isBegun: true, bind: !now.bind }))}
                  />
                  <Box key="create-actions" flexDirection="row" flexWrap="wrap" gap={1}>
                    <Button key="create-submit" label={t('create.submit')} variant="primary" onPress={() => void createVault($, snap?.defaultRoot)} />
                  </Box>
                </Box>
              ),
          ),
          card(
            'admin-wireguard',
            t('wg.title'),
            <Box key="admin-wireguard-body" flexDirection="column" gap={1}>
              <Box key="admin-wireguard-line" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
                {wg?.state === 'active' && <Text color="success">●</Text>}
                <Text size="caption" color={wg?.state === 'active' ? undefined : wg?.state === 'checking' || !wg ? undefined : 'warning'} dimColor={!wg || wg.state === 'checking'}>
                  {wgLine}
                </Text>
                <Button key="wg-check" label={t('wg.check')} plain dimColor onPress={() => void checkWireguard($)} />
              </Box>
              <Box key="admin-wireguard-actions" flexDirection="row" flexWrap="wrap" gap={1}>
                {wg?.state === 'inactive' && (
                  <Button key="wg-open" label={t('wg.openApp')} variant="primary" onPress={() => void openWireguard($)} />
                )}
                {wg?.state === 'absent' && (
                  <Button key="wg-install" label={t('wg.install')} variant="primary" onPress={() => void openUrl($, WG_INSTALL_URL)} />
                )}
                <Button key="wg-guide" label={t('wg.guide')} plain onPress={() => void openUrl($, GUIDE_URL)} />
                <Button key="wg-prompt" label={t('wg.prompt')} plain onPress={() => void openUrl($, PROMPT_URL)} />
              </Box>
            </Box>,
          ),
          card(
            'admin-register',
            t('register.title'),
            !Input ? (
                <Text size="caption" dimColor>
                  {t('register.phone')}
                </Text>
              ) : (
                <Box key="admin-register-form" flexDirection="column" gap={1}>
                  {toggle<AdminForm['kind']>(
                    'admin-kind',
                    [
                      { value: 'local', label: t('register.kindLocal'), mark: OBSIDIAN_MARK },
                      { value: 'remote', label: t('register.kindRemote'), mark: GLOBE_MARK },
                    ],
                    form.kind,
                    kind =>
                      void update($, adminForm, now => ({
                        ...now,
                        kind,
                        host: kind === 'local' ? '127.0.0.1' : '10.8.0.1',
                        // Accepted for the address that was there.
                        acceptSelfSigned: false,
                        // At an address, HTTPS only (plain HTTP is for this machine).
                        scheme: 'https' as const,
                      })),
                  )}
                  <Text size="caption" dimColor>
                    {form.kind === 'local'
                      ? t('register.descLocal')
                      : wg?.state === 'active' && wg.tunnels.length > 0
                        ? t('register.descRemoteTunnel', { tunnel: wg.tunnels.join(', ') })
                        : t('register.descRemote')}
                  </Text>
                  {field('name', t('register.name'))}
                  <Box key="admin-address" flexDirection="row" gap={1} flexWrap="wrap">
                    <Box key="admin-host-box" flexGrow={1} flexShrink={1} minWidth={16}>
                      {field('host', form.kind === 'local' ? t('register.host') : t('register.hostWg'), form.kind === 'local' ? '127.0.0.1' : '10.8.0.1')}
                    </Box>
                    <Box key="admin-port-box" width={12} minWidth={10} flexShrink={0}>
                      {field('port', t('register.port'), form.kind === 'local' ? '27124' : '27180')}
                    </Box>
                  </Box>
                  <Text size="caption" dimColor>
                    {t('register.protocol')}
                  </Text>
                  {toggle<AdminForm['scheme']>(
                    'admin-scheme',
                    [
                      { value: 'https', label: t('register.https') },
                      { value: 'http', label: t('register.http') },
                    ],
                    form.scheme,
                    scheme => void update($, adminForm, now => ({ ...now, scheme })),
                  )}
                  {form.kind === 'remote' && form.scheme === 'http' && (
                    <Text size="caption" color="warning">
                      {t('register.httpOnlyLocal')}
                    </Text>
                  )}
                  {form.kind === 'remote' && form.scheme === 'https' && (
                    <Box key="admin-self-signed" flexDirection="column">
                      <Button
                        key="admin-self-signed-box"
                        label={`${form.acceptSelfSigned === true ? '☑' : '☐'} ${t('register.selfSigned')}`}
                        plain
                        onPress={() => void update($, adminForm, now => ({ ...now, acceptSelfSigned: now.acceptSelfSigned !== true }))}
                      />
                      <Box key="admin-self-signed-hint" paddingLeft={3}>
                        <Text size="caption" dimColor>
                          {t('register.selfSignedHint')}
                        </Text>
                      </Box>
                    </Box>
                  )}
                  {form.kind === 'remote' && field('uiPort', t('register.uiPort'), '3001')}
                  {field('apiKey', t('register.apiKey'))}
                  <Text size="caption" dimColor>
                    {t('register.keyNote')}
                  </Text>
                  {form.kind === 'remote' && (wg?.state === 'inactive' || wg?.state === 'absent') && (
                    <Text size="caption" dimColor>
                      {t('register.wireguardInfo')}
                    </Text>
                  )}
                  <Box key="admin-family-box" flexDirection="column">
                    <Button
                      key="admin-family-check"
                      label={`${form.family === true ? '☑' : '☐'} ${t('register.family')}`}
                      plain
                      onPress={() => void update($, adminForm, now => ({ ...now, family: now.family !== true }))}
                    />
                    {form.family === true && (
                      <Box key="admin-family-notes" flexDirection="column" paddingLeft={3}>
                        {fam?.familyVault && (
                          <Text size="caption" color="warning">
                            {t('register.familyReplaces', { vault: fam.familyVault, count: fam.activeWorkspaceCount ?? 0 })}
                          </Text>
                        )}
                        <Text size="caption" dimColor>
                          {t('family.listenHint')}
                        </Text>
                      </Box>
                    )}
                  </Box>
                  <Box key="admin-register-actions" flexDirection="row">
                    <Button key="admin-register-submit" label={t('register.submit')} variant="primary" onPress={() => void registerVault($, fam)} />
                  </Box>
                </Box>
              ),
          ),
          card(
            'admin-unregister',
            t('unregister.title'),
            <Box key="admin-unregister-body" flexDirection="column" gap={1}>
              {removable.length === 0 && (
                <Text size="caption" dimColor>
                  {t('unregister.none')}
                </Text>
              )}
              {Select && removable.length > 0 && (
                <Box key="admin-remove" flexDirection="column" gap={1}>
                  {removing ? (
                    <Box key="admin-remove-ask" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
                      <Text color="warning">{t('unregister.ask', { name: removing })}</Text>
                      <Button key="admin-remove-confirm" label={t('unregister.confirm')} variant="primary" onPress={() => void unregisterVault($, removing, removingAt)} />
                      <Button key="admin-remove-cancel" label={t('unregister.cancel')} plain dimColor onPress={() => void update($, confirmRemove, () => null)} />
                    </Box>
                  ) : (
                    <Box key="admin-remove-pick" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
                      <Select
                        key="admin-remove-select"
                        options={removable.map(v => ({
                          value: v.name,
                          label: `${v.name} (${v.type === 'remote' ? t('place.remote') : t('place.local')})`,
                        }))}
                        value={picked && removable.some(v => v.name === picked) ? picked : removable[0]!.name}
                        onSelect={(name: string) => void update($, removePick, () => name)}
                      />
                      <Button
                        key="admin-remove-button"
                        label={t('unregister.button')}
                        onPress={() =>
                          void askRemoval($, picked && removable.some(v => v.name === picked) ? picked : removable[0]!.name, snap?.marks)
                        }
                      />
                    </Box>
                  )}
                </Box>
              )}
              {!Select && removable.map(v => (
                <Box key={`rm-${v.name}`} flexDirection="row" flexWrap="wrap" justifyContent="space-between" alignItems="center" columnGap={1}>
                  <Box flexDirection="row" gap={1} flexShrink={1} alignItems="center">
                    {dot(v.online, v.type === 'remote')}
                    <Text wrap="truncate-end">{v.name}</Text>
                    <Text size="caption" dimColor>
                      {v.type === 'remote' ? t('place.remote') : t('place.local')}
                    </Text>
                  </Box>
                  {removing === v.name ? (
                    <Box key={`rm-confirm-${v.name}`} flexDirection="row" gap={1}>
                      <Button key={`unregister-confirm-${v.name}`} label={t('unregister.confirm')} variant="primary" onPress={() => void unregisterVault($, v.name, removingAt)} />
                      <Button key={`unregister-cancel-${v.name}`} label={t('unregister.cancel')} plain dimColor onPress={() => void update($, confirmRemove, () => null)} />
                    </Box>
                  ) : (
                    <Button key={`unregister-${v.name}`} label={t('unregister.button')} plain dimColor onPress={() => void askRemoval($, v.name, snap?.marks)} />
                  )}
                </Box>
              ))}
              <Text size="caption" dimColor>
                {t('unregister.hint')}
              </Text>
            </Box>,
          ),
        ]
      : []
    const admin = isSidebar ? (
      <Box key="admin" flexDirection="row" gap={2} alignItems="flex-start">
        {isAdminShown && adminNav}
        <Box key="admin-page" flexDirection="column" flexGrow={1} flexShrink={1} minWidth={40}>
          {adminSections as never}
        </Box>
      </Box>
    ) : (
      <Box key="admin" flexDirection="column">
        {adminSections as never}
      </Box>
    )

    // The console open, it is the pane's whole content: the vaults wait behind
    // the gear at the menu's right, which brings them back.
    if (isAdminShown) {
      // What the vaults view would say on top, said here too: the operation
      // under way, and every remote vault silent at once.
      const remoteRows = snap ? [...bound, ...snap.available].filter(isRemote) : []
      const areRemotesDown = remoteRows.length > 0 && remoteRows.every(r => r.online === false)

      return (
        <Box flexDirection="column" gap={1}>
          {navMenu('')}
          {working && (
            <Text size="caption" color="warning">
              {working}…
            </Text>
          )}
          {areRemotesDown && (
            <Text color="warning">
              {wg?.state === 'inactive' ? t('wg.inactive') : wg?.state === 'absent' ? t('wg.absent') : t('tunnel.down')}
            </Text>
          )}
          {problems}
          {admin}
          {footer}
          {sticky}
        </Box>
      )
    }
    // The Configuration tab: this workspace's own settings, each a section.
    const configPage = (extra: unknown[]) => (
      <Box flexDirection="column" gap={1}>
        {navMenu('')}
        {working && (
          <Text size="caption" color="warning">
            {working}…
          </Text>
        )}
        {problems}
        <Box key="config-hooks" flexDirection="column" gap={1}>
          <Box key="config-hooks-head" flexDirection="row" gap={2} alignItems="center" flexWrap="wrap">
            {section(t('hooks.title'))}
            {hooks && (
              <Box key="config-hooks-note" flexDirection="row">
                <Text size="caption" dimColor>
                  {t('hooks.note', { on: hooks.optIn.filter(h => h.enabled || h.global).length, total: hooks.optIn.length })}
                </Text>
              </Box>
            )}
          </Box>
          {hooksBody}
        </Box>
        {extra as never}
        {footer}
        {sticky}
      </Box>
    )
    if (isConfigShown && !snap) {
      return configPage([])
    }
    if (!snap) {
      return (
        <Box flexDirection="column" gap={1}>
          {navMenu('')}
          {statusLine}
          {problems}
          {footer}
          {sticky}
        </Box>
      )
    }

    // The primary every binding button was drawn for: rebind refuses another.
    const shown = snap.primary?.name ?? ''
    const matches = (r: VaultRow) => !query || r.name.toLowerCase().includes(query)

    // A drawn mark before a link (a Button holds text only, so the mark sits
    // beside it); a surface without SVG draws the link alone.
    const mark = (source: string) => (Svg ? <Svg source={source} alt={markAlt(source)} width={14} height={14} /> : null)
    // Where a vault opens, as its marks alone, right of its name in the tile's
    // head — the legend under the menu says what each one does: the planet
    // (the default browser) and Claude's mark (its own browser) for a remote
    // one, Obsidian's for a local one Obsidian lists; each while the console
    // allows that way of opening a vault.
    const marks = (row: VaultRow) =>
      isRemote(row)
        ? row.uiUrl
          ? [
              ...(open.browser ? [iconKey(GLOBE_MARK, '🌐', `web-${row.name}`, () => void openInBrowser($, row), false, 'open-browser')] : []),
              ...(open.claude ? [iconKey(CLAUDE_PANE_MARK, '✳', `ui-${row.name}`, () => void openUi($, row), false, 'open-claude')] : []),
            ]
          : []
        : open.obsidian && row.path && row.isKnownToObsidian !== false
          ? [iconKey(OBSIDIAN_MARK, '💎', `obsidian-${row.name}`, () => void openInObsidian($, row), false, 'open-obsidian')]
          : []
    // What a vault's marks cannot say, on a line under its head: a remote one
    // that does not answer (its web UI may, so its marks stay), with a retry;
    // a local one Obsidian has never listed, to open once by hand.
    const notes = (row: VaultRow) =>
      isRemote(row)
        ? row.online === false
          ? [
              <Text key={`down-${row.name}`} size="caption" color="error">
                {t('secondaries.unreachable')}
              </Text>,
              <Button key={`retry-${row.name}`} label={t('link.retry')} plain onPress={() => background($)} />,
            ]
          : []
        : row.path && row.isKnownToObsidian === false
          ? [
              <Text key={`once-${row.name}`} size="caption" color="warning">
                {t('obsidian.openOnce')}
              </Text>,
            ]
          : []

    // When a vault was last written through the router, as a date; then its
    // last files, in the tile's third column.
    const stamp = (iso: string) => {
      const d = new Date(iso)
      const two = (n: number) => String(n).padStart(2, '0')

      return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}  ${two(d.getHours())}:${two(d.getMinutes())}`
    }
    const activityOf = (row: VaultRow) => snap.activity?.[row.name]
    // A text cut to a width, "…" closing it: a note's path in its column,
    // which a Button cannot truncate on its own. Cut between graphemes, so an
    // emoji made of several code points is kept whole or dropped whole.
    const clip = (text: string, width: number) => {
      if (cells(text) <= width) {
        return text
      }
      const graphemes = Array.from(new Intl.Segmenter().segment(text), s => s.segment)
      let out = ''
      for (const g of graphemes) {
        if (cells(out + g) > width - 1) {
          break
        }
        out += g
      }

      return `${out}…`
    }
    // The tile's third column: the last update's title and date, then the
    // last files, newest first, each a key that opens the note where the
    // console allows — a local vault's in Obsidian, a remote one's in the
    // default browser, never in Claude's own browser pane (it would stand where
    // this pane stands). Otherwise the file is named, not linked. `width`, in a
    // column side by side with the others: the paths are cut to it.
    const activityColumn = (row: VaultRow, width?: number) => {
      const done = activityOf(row)
      const canOpen = isRemote(row) ? open.browser : open.obsidian && !!row.path && row.isKnownToObsidian !== false

      return (
        <Box key={`stamp-${row.name}`} flexDirection="column" alignItems="flex-start" width={width} overflow="hidden">
          <Text size="body" weight="semibold" wrap="truncate-end">
            {t('activity.title')}
          </Text>
          <Text size="caption" wrap="truncate-end">
            {done?.lastWriteAt ? stamp(done.lastWriteAt) : t('activity.none')}
          </Text>
          {(done?.recent ?? []).map((entry, at) =>
            canOpen ? (
              <Button
                key={`note-${at}-${row.name}`}
                label={width ? clip(entry.path, width) : entry.path}
                plain
                dimColor
                onPress={() => void openNote($, row, entry.path, false)}
              />
            ) : (
              <Text key={`note-${at}-${row.name}`} size="caption" dimColor wrap="truncate-end">
                {entry.path}
              </Text>
            ),
          )}
        </Box>
      )
    }
    // The tiles' grid, from the pane's width. A bound vault's tile is as wide
    // as its head needs, and as many stand on a line as the pane holds — one
    // in the narrow side panel, two on a full window, more on a wider screen;
    // a pane narrower than one tile gets a tile as wide as the pane, the
    // rights on a line of their own.
    const columns = e.props.bodyColumns ?? 60
    // The rights in a tile's head, cells: their short title, then each radio
    // after a gap — its ring, a gap, its badge counted as two cells (an
    // emoji's, whatever `cells` makes of ✋).
    const rightsWidth = cells(t('mode.headTitle')) + MODES.length * (1 + 4)
    // A bound vault's tile, cells: its frame and padding (4); its head's left
    // part — the dot (2), a gap, room for a name of twenty cells, then two
    // marks of two cells each after a gap (a remote vault with a web UI has
    // two); a gap; the rights; a gap and ✕. A longer name is cut; a wider
    // pane holds more tiles, not wider ones.
    const NAME_ROOM = 20
    const tileWidth = 4 + 2 + 1 + NAME_ROOM + 2 * (1 + 2) + 1 + rightsWidth + 1 + 1
    // Narrower than a tile, the pane gets one as wide as itself, the rights
    // on their own line under the head.
    const isStacked = columns < tileWidth
    const boundWidth = isStacked ? columns : tileWidth
    // A horizontal rule across a tile's inside (its frame and padding taken
    // off), dim: the parting under its head. A row of "─" one line high. The
    // desktop's font draws "─" wider than the cell the width is counted in
    // (14.4 px to 12.5, measured on a screenshot of v0.117.3, where the
    // 65 dashes of a 69-cell tile wrapped and the cut showed a stub of the
    // second row under the rule): a graphical surface gets 86 dashes in a
    // hundred, which fill the inside short of a cell, and the Text is cut at
    // the edge rather than wrapped — "…" there, should a font run wider
    // still, is the lesser evil. The terminal draws them cell for cell.
    const hrule = (key: string, width: number) => (
      <Box key={key} flexShrink={0} height={1} overflow="hidden">
        <Text dimColor wrap="truncate-end">
          {'─'.repeat(Math.max(1, Mark ? Math.floor((width - 4) * 0.86) : width - 4))}
        </Text>
      </Box>
    )
    // A vault's tile: its state, name and marks on top, with what acts on the
    // tile as a whole on the right (a bound vault's rights among it), a rule
    // under them; then its lines, each wrapping inside it, its body on the
    // full width, and its foot at the bottom right. `headLine`: a second head
    // row under the first, before the rule — the rights of a tile narrower
    // than its head needs.
    const tile = (
      key: string,
      row: VaultRow,
      right: unknown,
      lines: unknown[],
      opts: { width: number; isDim?: boolean; isHighlighted?: boolean; foot?: unknown; body?: unknown; marksInHead?: boolean; headLine?: unknown },
    ) => (
      <Box
        key={key}
        flexDirection="column"
        width={opts.width}
        minWidth={opts.width}
        borderStyle="single"
        // The primary's frame in Claude's colour, every other one thin and plain.
        borderColor={opts.isHighlighted ? 'claude' : 'inactive'}
        paddingX={1}
      >
        <Box key={`${key}-head`} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Box flexDirection="row" gap={1} alignItems="center" flexShrink={1}>
            {dot(row.online, isRemote(row))}
            <Text weight="semibold" dimColor={opts.isDim || row.online === false} wrap="truncate-end">
              {row.name}
            </Text>
            {opts.marksInHead !== false && (
              <Box key={`marks-${key}`} flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
                {marks(row) as never}
              </Box>
            )}
          </Box>
          {right as never}
        </Box>
        {opts.headLine !== undefined && (
          // Keyed before the tile's key, never after (see the foot).
          <Box key={`rights-${key}`} flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
            {opts.headLine as never}
          </Box>
        )}
        {hrule(`hrule-${key}`, opts.width)}
        {lines.filter(line => !(Array.isArray(line) && line.length === 0)).map((line, i) => (
          <Box
            key={i === 0 ? `${key}-controls` : `${key}-line-${i}`}
            flexDirection="row"
            flexWrap="wrap"
            gap={1}
            alignItems="center"
            paddingLeft={2}
          >
            {line as never}
          </Box>
        ))}
        {opts.body as never}
        {opts.foot !== undefined && (
          // The tile's action, at its bottom right: a spacer takes what height
          // the row's tallest tile leaves, then the foot sits on its own line.
          // Keyed before the tile's key, never after: "av-x-foot" would be the
          // tile of a vault named "x-foot".
          <Box key={`spacer-${key}`} flexGrow={1} />
        )}
        {opts.foot !== undefined && (
          <Box key={`foot-${key}`} flexDirection="row" justifyContent="flex-end" alignItems="center">
            {opts.foot as never}
          </Box>
        )}
      </Box>
    )
    // Tiles side by side, wrapping to the next line when the pane is narrow.
    const grid = (key: string, tiles: unknown[]) => (
      <Box key={key} flexDirection="row" flexWrap="wrap" gap={1}>
        {tiles as never}
      </Box>
    )

    // A secondary's tier set from its radios: the router told, the tile drawn
    // with the new tier at once (and drawn back if the router refuses).
    const setMode =(s: Secondary, value: string) => {
      const chosen = MODES.find(m => m.mode === value)
      if (chosen && chosen.mode !== s.mode) {
        void act($, {
          doing: t('action.mode.doing', { name: s.name, mode: modeLabel(chosen.mode).toLowerCase() }),
          done: t('action.mode.done', { name: s.name, mode: modeLabel(chosen.mode).toLowerCase() }),
          tool: 'set_secondary_vault_mode',
          args: () => ({ vault: s.name, mode: chosen.mode }),
          answer: text => {
            // A right of the whole computer comes first: said, and shown once read.
            if ((JSON.parse(text) as { overriddenBy?: unknown }).overriddenBy) {
              void readPanelSettings($)
              throw new Error(t('memory.rights.overridden'))
            }
          },
          shows: snap => withTier(snap, s.name, chosen.mode),
        })
      }
    }
    // The primary's tier set from its radios, the same way: the router told,
    // the tile drawn with the new tier at once (and drawn back if it refuses).
    // A narrowing is the user's to ask for; the router refuses a stranger.
    const setPrimaryMode = (row: VaultRow, value: string) => {
      const chosen = MODES.find(m => m.mode === value)
      if (chosen && chosen.mode !== snap.primaryMode) {
        void act($, {
          doing: t('action.mode.doing', { name: row.name, mode: modeLabel(chosen.mode).toLowerCase() }),
          done: t('action.mode.done', { name: row.name, mode: modeLabel(chosen.mode).toLowerCase() }),
          tool: 'set_primary_vault_mode',
          args: () => ({ vault: row.name, mode: chosen.mode }),
          shows: snap => ({ ...snap, primaryMode: chosen.mode }),
        })
      }
    }
    // A secondary's state, as two keys side by side at the tile's foot: ▶
    // Actif and ❚❚ Pause, the one in force on a tinted ground (green, soft
    // red): a ground the desktop draws, where a native button keeps no colour
    // of its own text. One under the other where the two do not fit on a
    // line (Codex: "▶ Active" and "❚❚ Pause" take 17 cells, a 20-column
    // pane's tile holds 16).
    const stateSwitch = (s: Secondary, isPaused: boolean) => (
      <Box key={`state-${s.name}`} flexDirection="row" flexWrap="wrap" gap={1} alignItems="center" justifyContent="flex-end">
        <Box key={`state-on-${s.name}`} backgroundColor={isPaused ? undefined : 'diffAddedDimmed'}>
          <Button
            key={`resume-${s.name}`}
            label={t('state.active')}
            plain
            dimColor={isPaused}
            onPress={() => {
              if (isPaused) {
                void setPaused($, s, false)
              }
            }}
          />
        </Box>
        <Box key={`state-off-${s.name}`} backgroundColor={isPaused ? 'diffRemovedDimmed' : undefined}>
          <Button
            key={`pause-${s.name}`}
            label={t('state.pause')}
            plain
            dimColor={!isPaused}
            onPress={() => {
              if (!isPaused) {
                void setPaused($, s, true)
              }
            }}
          />
        </Box>
      </Box>
    )
    // A vault's write tier as three radios in its head, each its ring and its
    // badge alone (the legend under the menu says what each badge means)
    // after a short title; the one in force ◉ and lit, the others ○ and dim.
    // Keys where a press sets the tier (a secondary's, and the primary's on a
    // router that keeps one for it); else told, as text — the primary of an
    // older router: read-only while the session is locked, else writing
    // without asking. Each radio in a box of its own (the one a test finds a
    // told-as-text radio by: a drawn tree keeps no Text's key), with, under
    // it, the hidden member of its tier's hover group that the legend's item
    // lights (`lit`); the radio under the pointer lights nothing. In a tile's head the row never
    // shrinks (the tile is as wide as it needs); on its own line, in a pane
    // narrower than a tile, it wraps between its title and its radios, and
    // between radios, rather than run past the tile's edge (Codex: a
    // 20-column pane holds 16 cells, the rights take 33).
    // Keys: one word before the name, no word a prefix of another's ("mode",
    // "tiers", "radio-<tier>", "tier-<tier>", "side", "rights"), so that no
    // vault's name can forge a sibling's key.
    const tierRadios = (row: VaultRow, mode: SecondaryMode, setter: ((mode: SecondaryMode) => void) | null) => (
      <Box
        key={`mode-${row.name}`}
        flexDirection="row"
        flexWrap={isStacked ? 'wrap' : undefined}
        gap={1}
        alignItems="center"
        flexShrink={isStacked ? 1 : 0}
      >
        <Text size="body" weight="semibold" wrap="truncate-end">
          {t('mode.headTitle')}
        </Text>
        <Box key={`tiers-${row.name}`} flexDirection="row" flexWrap={isStacked ? 'wrap' : undefined} gap={1} alignItems="center">
          {MODES.map(m => {
            const label = `${mode === m.mode ? '◉' : '○'} ${m.icon}`

            return (
              <Box key={`radio-${m.mode}-${row.name}`}>
                {lit(`tier-${m.mode}-${row.name}`, `tier-${m.mode}`)}
                {setter ? (
                  <Button key={`tier-${m.mode}-${row.name}`} label={label} plain dimColor={mode !== m.mode} onPress={() => setter(m.mode)} />
                ) : (
                  <Text key={`tier-${m.mode}-${row.name}`} dimColor={mode !== m.mode}>
                    {label}
                  </Text>
                )}
              </Box>
            )
          })}
        </Box>
      </Box>
    )
    // A bound vault's rights: a secondary's own tier, set from its radios;
    // the primary's as the router reports it (v0.117.0+), set the same way —
    // or, on an older router, told alone: read-only while the session is
    // locked, else writing without asking.
    const rightsOf = (row: VaultRow, secondary: Secondary | null) =>
      secondary
        ? settings?.fixed.includes(secondary.name)
          ? tierRadios(row, tierInForce(settings, secondary) ?? secondary.mode, null)
          : tierRadios(row, secondary.mode, m => setMode(secondary, m))
        : tierRadios(row, snap.primaryMode ?? (snap.isLocked ? 'locked' : 'writable'), snap.primaryMode ? m => setPrimaryMode(row, m) : null)
    // The head's right part: the rights, where the head holds them (a pane at
    // least a tile wide), then what acts on the tile as a whole — a
    // secondary's ✕; the primary has nothing there.
    const headRight = (row: VaultRow, parts: unknown[]) =>
      parts.length > 0 ? (
        <Box key={`side-${row.name}`} flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
          {parts as never}
        </Box>
      ) : null
    // A bound vault's body, on the tile's full width: its last update and its
    // last files, the paths cut to the tile's inside (its frame and padding, 4).
    const body = (row: VaultRow) => activityColumn(row, Math.max(1, boundWidth - 4))
    // A secondary's tile, paused or not, in its place: ✕ removes it from the
    // project, the marks open it, the radios set its tier, the keys at its
    // foot pause and resume it. Narrower than a tile, the pane puts the
    // rights on their own line under the head.
    const secondaryTile = (s: Secondary, isPaused: boolean) => {
      const rights = rightsOf(s, s)
      const remove = (
        <Button
          key={`remove-${s.name}`}
          plain
          onPress={() =>
            void rebind(
              $,
              { doing: t('action.remove.doing', { name: s.name }), done: t('action.remove.done', { name: s.name }) },
              shown,
              { remove: [s.name] },
              {
                shows: snap => ({
                  ...snap,
                  secondaries: snap.secondaries.filter(r => r.name !== s.name),
                  paused: (snap.paused ?? []).filter(r => r.name !== s.name),
                }),
              },
            )
          }
        >
          <Text weight="bold">✕</Text>
        </Button>
      )

      return tile(`sec-${s.name}`, s, headRight(s, isStacked ? [remove] : [rights, remove]), [notes(s)], {
        width: boundWidth,
        isDim: isPaused,
        body: body(s),
        foot: stateSwitch(s, isPaused),
        headLine: isStacked ? rights : undefined,
      })
    }

    const primary = (
      <Box flexDirection="column" gap={1}>
        {section(t('primary.title'))}
        {snap.primary ? (
          tile(
            'primary-row',
            snap.primary,
            headRight(snap.primary, isStacked ? [] : [rightsOf(snap.primary, null)]),
            [notes(snap.primary)],
            // The same shape as a secondary's: its marks in its head, its
            // rights at the right, its last update and files on the full
            // width; at its foot, where a secondary has its state keys, the
            // badge that says it is the default — a primary is never paused
            // and never removed.
            {
              width: boundWidth,
              isHighlighted: true,
              body: body(snap.primary),
              headLine: isStacked ? rightsOf(snap.primary, null) : undefined,
              foot: (
                <Box key="primary-badge" flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
                  <Text color="claude">●</Text>
                  <Text size="caption">{t('primary.badge')}</Text>
                </Box>
              ),
            },
          )
        ) : null}
        {snap.inheritedFrom && snap.primary && (
          <Text size="caption" dimColor>
            {t('primary.inherited', { from: snap.inheritedFrom })}
          </Text>
        )}
        {snap.isImported && snap.primary && (
          <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
            <Text size="caption" color="warning">
              {t('primary.imported')}
            </Text>
            <Button
              key="confirm-binding"
              label={t('primary.confirm')}
              plain
              onPress={() =>
                void rebind($, { doing: t('action.confirm.doing'), done: t('action.confirm.done') }, shown, { keep: true })
              }
            />
          </Box>
        )}
        {snap.isLocked && (
          <Text size="caption" color="warning">
            {t('primary.sessionLocked')}
          </Text>
        )}
        {snap.lockedTo && (
          <Text size="caption" color="warning">
            {t('primary.routerLocked', { vault: snap.lockedTo })}
          </Text>
        )}
        {snap.isLockedHidden && (
          <Text key="locked-hidden" size="caption" color="warning">
            {t('hidden.locked')}
          </Text>
        )}
      </Box>
    )

    // The old protected link: said without its name, with what to do about it.
    // As a secondary it has its button; as the primary, the vault chosen in the
    // form below takes its place.
    const hiddenLink = snap.hiddenLink ? (
      <Box key="hidden-link" flexDirection="column" borderStyle="round" borderColor="warning" paddingX={1}>
        <Text weight="semibold">{t('hidden.title')}</Text>
        <Text size="caption" dimColor>
          {t(snap.hiddenLink === 'primary' ? 'hidden.primary' : 'hidden.secondary')}
        </Text>
        {snap.hiddenLink === 'secondary' && (
          <Button key="hidden-remove" label={t('hidden.remove')} plain onPress={() => void removeHiddenLink($)} />
        )}
      </Box>
    ) : null

    // What an unbound workspace is told beside its setup form, under it (the
    // form comes first: it is what the pane is for there). The vaults
    // reachable without a binding are listed as what a call may NAME, never as
    // a default; where unnamed calls go is said on its own line, open vaults
    // or not (a host default included). Then the locks, as for a bound one.
    const reachNames = snap.lockedTo ? [] : (snap.openReach ?? [])
    const hasOpenReach = reachNames.length > 0 || (snap.unboundDefault !== undefined && !snap.lockedTo)
    const unboundNotes =
      !snap.primary && (hasOpenReach || snap.isLocked || snap.lockedTo || snap.isLockedHidden) ? (
        <Box key="primary-none" flexDirection="column">
          {hasOpenReach && (
            <Box key="open-reach" flexDirection="column">
              {reachNames.length > 0 && (
                <Text size="caption" dimColor>
                  {t('primary.openReach', { names: reachNames.join(', ') })}
                </Text>
              )}
              {/* Under a session lock, unnamed calls go to the LOCKED vault —
                  said by the lock's own line below — so this one is not shown. */}
              {snap.unboundDefault !== undefined && !snap.lockedTo && (
                <Text size="caption" dimColor>
                  {snap.unboundDefault ? t('primary.hostDefault', { vault: snap.unboundDefault }) : t('primary.noDefault')}
                </Text>
              )}
            </Box>
          )}
          {snap.isLocked && (
            <Text size="caption" color="warning">
              {t('primary.sessionLocked')}
            </Text>
          )}
          {snap.lockedTo && (
            <Text size="caption" color="warning">
              {t('primary.routerLocked', { vault: snap.lockedTo })}
            </Text>
          )}
          {snap.isLockedHidden && (
            <Text key="locked-hidden" size="caption" color="warning">
              {t('hidden.locked')}
            </Text>
          )}
        </Box>
      ) : null

    // Every secondary in the binding's own order, the paused ones in their place.
    const rank = (name: string) => {
      const at = (snap.order ?? []).indexOf(name)

      return at === -1 ? Number.MAX_SAFE_INTEGER : at
    }
    const allSecondaries = [
      ...snap.secondaries.map(row => ({ row, isPaused: false })),
      ...(snap.paused ?? []).map(row => ({ row, isPaused: true })),
    ].sort((x, y) => rank(x.row.name) - rank(y.row.name))
    const shownSecondaries = allSecondaries.filter(entry => matches(entry.row))

    const secondaries = (
      <Box flexDirection="column" gap={1}>
        <Box key="secondaries-head" flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
          {section(t('secondaries.title', { count: allSecondaries.length }))}
          {Input && allSecondaries.length > 0 && (
            <Box key="filter-box" width={22} minWidth={16} flexShrink={1}>
              <Input
                key="filter"
                placeholder={t('filter.placeholder')}
                value={typed}
                submitLabel={t('filter.submit')}
                onInput={(value: string) => void update($, filter, () => value)}
                onSubmit={(value: string) => void update($, filter, () => value)}
              />
            </Box>
          )}
        </Box>
        {allSecondaries.length === 0 && (
          <Text size="caption" dimColor>
            {t('secondaries.none')}
          </Text>
        )}
        {allSecondaries.length > 0 && shownSecondaries.length === 0 && (
          <Text size="caption" dimColor>
            {t('secondaries.noMatch')}
          </Text>
        )}
        {shownSecondaries.length > 0 &&
          grid(
            'sec-tiles',
            shownSecondaries.map(({ row, isPaused }) => secondaryTile(row, isPaused)),
          )}
      </Box>
    )

    const remotes = snap.available.filter(isRemote)
    const isTunnelDown =
      [...bound, ...remotes].some(isRemote) && [...bound, ...remotes].filter(isRemote).every(r => r.online === false)

    // "Ajouter un vault": two columns — the vaults that can be added at the left,
    // this workspace's secondaries at the right — and two arrows between them
    // that move the names picked (maintainer, from a sketch). A name is picked by a
    // press on it; → binds the picked vaults as secondaries (read-only with a
    // per-write yes, as any new secondary), ← takes the picked secondaries out.
    // The primary and the rights stay on the tiles of "Vaults en cours". Wide
    // enough, the three side by side; narrower, one under the other.
    const pick = await read($, addPick)
    const boundNames = allSecondaries.map(entry => entry.row.name)
    const searchedAdd = Input ? addTyped.trim().toLowerCase() : ''
    // Only the ticks in sight: a name the search hides is not moved by →.
    const leftPicked = pick.left.filter(
      name => snap.available.some(v => v.name === name) && (!searchedAdd || name.toLowerCase().includes(searchedAdd)),
    )
    const rightPicked = pick.right.filter(name => boundNames.includes(name))
    const togglePick = (side: 'left' | 'right', name: string) =>
      void update($, addPick, now => ({
        ...now,
        [side]: now[side].includes(name) ? now[side].filter(n => n !== name) : [...now[side], name],
      }))
    const moveRight = () => {
      const names = leftPicked
      if (names.length === 0) {
        return
      }
      void rebind(
        $,
        {
          doing: tn('action.addMany.doing', names.length, { names: names.join(', ') }),
          done: tn('action.addMany.done', names.length, { names: names.join(', ') }),
        },
        shown,
        { add: names },
        {
          shows: now => ({
            ...now,
            secondaries: [
              ...now.secondaries,
              ...now.available.filter(r => names.includes(r.name) && !now.secondaries.some(x => x.name === r.name)).map(r => ({ ...r, mode: 'soft' as const })),
            ],
            available: now.available.filter(r => !names.includes(r.name)),
          }),
        },
      )
        // The ticks leave with the write that moved them: a refused or busy
        // one keeps them, and only the names it moved are cleared.
        .then(outcome => (outcome === 'done' ? update($, addPick, now => ({ ...now, left: now.left.filter(n => !names.includes(n)) })) : undefined))
        .catch(() => undefined)
    }
    const moveLeft = () => {
      const names = rightPicked
      if (names.length === 0) {
        return
      }
      void rebind(
        $,
        {
          doing: tn('action.removeMany.doing', names.length, { names: names.join(', ') }),
          done: tn('action.removeMany.done', names.length, { names: names.join(', ') }),
        },
        shown,
        { remove: names },
        {
          shows: now => ({
            ...now,
            secondaries: now.secondaries.filter(r => !names.includes(r.name)),
            paused: (now.paused ?? []).filter(r => !names.includes(r.name)),
          }),
        },
      )
        .then(outcome => (outcome === 'done' ? update($, addPick, now => ({ ...now, right: now.right.filter(n => !names.includes(n)) })) : undefined))
        .catch(() => undefined)
    }
    const placeShort = (v: VaultRow) => (isRemote(v) ? t('link.remoteShort') : t('link.localShort'))
    // `word` is the keys' first word: "pick" in "Ajouter un vault", whose ticks
    // are `addPick`'s; "stage" in the setup form, whose ticks are its draft's —
    // and there the row's key has a first word of its own ("stagerow"), so
    // that no vault's name ("row-x") makes a tick's key a row's.
    const pickRow = (
      side: 'left' | 'right',
      v: VaultRow,
      isPicked: boolean,
      isDim = false,
      word: 'pick' | 'stage' = 'pick',
      onToggle: (side: 'left' | 'right', name: string) => void = togglePick,
    ) => (
      <Box
        key={word === 'stage' ? `stagerow-${side}-${v.name}` : `pickrow-${side}-${v.name}`}
        flexDirection="row"
        gap={1}
        alignItems="center"
        paddingX={1}
        backgroundColor={isPicked ? 'diffAddedDimmed' : undefined}
      >
        {dot(v.online, isRemote(v))}
        <Button
          key={`${word}-${side}-${v.name}`}
          label={`${isPicked ? '☑' : '☐'} ${v.name}`}
          plain
          dimColor={isDim && !isPicked}
          onPress={() => onToggle(side, v.name)}
        />
        <Text size="caption" dimColor>
          {placeShort(v)}
        </Text>
      </Box>
    )
    const leftRows = snap.available
      .filter(v => !searchedAdd || v.name.toLowerCase().includes(searchedAdd))
      .sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' }))
    // Side by side, the two columns share the pane's width less the arrows'
    // (five cells) and the two gaps; one under the other, each takes it all.
    const isTransferWide = (e.props.bodyColumns ?? 60) >= 72
    const transferWidth = isTransferWide ? Math.floor(((e.props.bodyColumns ?? 60) - 5 - 2) / 2) : undefined
    const transferColumn = (key: string, title: string, rows: unknown[], empty: string, tools?: unknown) => (
      <Box key={key} flexDirection="column" gap={1} width={transferWidth} flexShrink={1} borderStyle="round" borderColor="inactive" paddingX={1}>
        <Text weight="semibold">{title}</Text>
        {tools as never}
        {rows.length === 0 ? (
          <Text size="caption" dimColor>
            {empty}
          </Text>
        ) : (
          (rows as never)
        )}
      </Box>
    )
    // Narrower than two columns, the second box stands under the first: the
    // keys then say ↓ and ↑ with their verb, and the hint with them — "→" for
    // a box that is below read wrong (review, on a 50-column side panel).
    const arrowsOf = (canRight: boolean, canLeft: boolean, onRight: () => void, onLeft: () => void) => (
      <Box
        key="add-arrows"
        flexDirection={isTransferWide ? 'column' : 'row'}
        gap={1}
        alignItems="center"
        justifyContent="center"
        flexShrink={0}
      >
        <Button
          key="add-move-right"
          label={isTransferWide ? t('add.moveRight') : t('add.moveDown')}
          variant={canRight ? 'primary' : 'secondary'}
          dimColor={!canRight}
          onPress={onRight}
        />
        <Button
          key="add-move-left"
          label={isTransferWide ? t('add.moveLeft') : t('add.moveUp')}
          variant={canLeft ? 'primary' : 'secondary'}
          dimColor={!canLeft}
          onPress={onLeft}
        />
      </Box>
    )
    const transfer = snap.primary ? (
      <Box key="add-transfer" flexDirection="column" gap={1}>
        <Box key="add-head" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          {section(t('add.title'))}
          <Text size="caption" dimColor>
            {t(isTransferWide ? 'add.transferHint' : 'add.transferHintStacked')}
          </Text>
        </Box>
        <Box key="add-columns" flexDirection={isTransferWide ? 'row' : 'column'} gap={1} alignItems={isTransferWide ? 'stretch' : undefined}>
          {transferColumn(
            'add-available',
            t('add.columnAvailable', { count: snap.available.length }),
            leftRows.map(v => pickRow('left', v, leftPicked.includes(v.name))),
            searchedAdd ? t('add.noMatch') : t('add.none'),
            Input ? (
              <Box key="add-search-box" flexShrink={1}>
                <Input
                  key="add-search"
                  placeholder={t('add.search')}
                  value={addTyped}
                  submitLabel={t('add.filter')}
                  onInput={(value: string) => void update($, addQuery, () => value)}
                  onSubmit={(value: string) => void update($, addQuery, () => value)}
                />
              </Box>
            ) : null,
          )}
          {arrowsOf(leftPicked.length > 0, rightPicked.length > 0, moveRight, moveLeft)}
          {transferColumn(
            'add-bound',
            t('add.columnBound', { count: allSecondaries.length }),
            allSecondaries.map(({ row, isPaused }) => pickRow('right', row, rightPicked.includes(row.name), isPaused)),
            t('secondaries.none'),
          )}
        </Box>
      </Box>
    ) : null

    // No primary yet: the binding is composed here and sent in one write
    // (maintainer, on v0.127.0: the 39 tiles with a "Principal" key each were too
    // much to read). A menu picks the primary — radios where the surface draws
    // no menu — and the same two columns as "Ajouter un vault" pick the
    // secondaries, only staged: the arrows move names between the columns and
    // write nothing. "Lier ce workspace" binds the lot, and only if the
    // workspace is still unbound (`choosePrimary`). A draft naming a vault the
    // router no longer lists is read without it (and pruned at the next read).
    // The offered list shows its first rows (and the ticked ones), the rest
    // behind a key: the arrows and the button stay in sight, stacked or not.
    const draft: SetupDraft = { ...EMPTY_DRAFT, ...(await read($, setupDraft)) }
    const byNameAz = (x: VaultRow, y: VaultRow) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' })
    const candidates = [...snap.available].sort(byNameAz)
    const draftRow = candidates.find(v => v.name === draft.primary) ?? null
    const draftPrimary = draftRow?.name ?? null
    const draftAlso = draft.also.filter(name => name !== draftPrimary && candidates.some(v => v.name === name))
    // In the order they were chosen: the one the write sends and the tiles keep.
    const stagedRows = draftAlso.flatMap(name => candidates.filter(v => v.name === name))
    const offeredAll = candidates.filter(v => v.name !== draftPrimary && !draftAlso.includes(v.name))
    const offeredMatching = offeredAll.filter(v => !searchedAdd || v.name.toLowerCase().includes(searchedAdd))
    // Only the ticks in sight: a name the search hides is not moved by →.
    const offeredPicked = draft.left.filter(name => offeredMatching.some(v => v.name === name))
    const stagedPicked = draft.right.filter(name => draftAlso.includes(name))
    const offeredRows = draft.all ? offeredMatching : offeredMatching.filter((v, at) => at < SETUP_ROWS || offeredPicked.includes(v.name))
    const offeredHidden = offeredMatching.length - offeredRows.length
    const pickPrimary = (name: string) => {
      void editDraft($, now => ({
        ...now,
        primary: name || null,
        also: now.also.filter(n => n !== name),
        left: now.left.filter(n => n !== name),
        right: now.right.filter(n => n !== name),
      }))
    }
    const toggleStage = (side: 'left' | 'right', name: string) =>
      void editDraft($, now => ({
        ...now,
        [side]: now[side].includes(name) ? now[side].filter(n => n !== name) : [...now[side], name],
      }))
    // One write of the draft per arrow, and only the names it moved leave the
    // ticks: a tick made meanwhile on another surface is kept.
    const stageRight = () => {
      const seen = offeredPicked
      if (seen.length > 0) {
        // What was ticked when this was drawn AND still is: a tick taken off
        // meanwhile (another surface) is not moved.
        void editDraft($, now => {
          const moved = seen.filter(n => now.left.includes(n))

          return {
            ...now,
            also: [...now.also, ...moved.filter(n => n !== now.primary && !now.also.includes(n))],
            left: now.left.filter(n => !moved.includes(n)),
          }
        })
      }
    }
    const stageLeft = () => {
      const seen = stagedPicked
      if (seen.length > 0) {
        void editDraft($, now => {
          const moved = seen.filter(n => now.right.includes(n))

          return {
            ...now,
            also: now.also.filter(n => !moved.includes(n)),
            right: now.right.filter(n => !moved.includes(n)),
          }
        })
      }
    }
    const bindDraft = async () => {
      if (!draftRow || isBindingSetup) {
        return
      }
      isBindingSetup = true
      // The session this press belongs to: a start meanwhile makes what is
      // left of it nobody's (the start itself lowered the flag).
      const mine = generation
      try {
        const outcome = await choosePrimary($, draftRow.name, draftAlso, () => mine === generation, !open.obsidian)
        if (outcome !== 'done' || mine !== generation) {
          return
        }
        // Bound: the tiles at once, even when the write went through act()'s
        // retry (which draws nothing by itself) — never an empty form that a
        // press could send again while the read-back runs.
        // Each write asks again whose press this is: a session may start
        // between two of them.
        const isMine = () => mine === generation
        await update($, snapshot, now => (now && isMine() ? boundView(now, draftRow.name, draftAlso) : now))
        await update($, setupDraft, now => (isMine() ? EMPTY_DRAFT : now))
        // The search typed here is not "Ajouter un vault"'s.
        await update($, addQuery, now => (isMine() ? '' : now))
        // With secondaries, or in place of an old protected link, the router
        // was told to open nothing: the primary
        // is opened from here, it alone — on the evidence its 💎 asks for: a
        // local vault that was closed, in a folder Obsidian lists, and the
        // reader's own setting ("Ouvrir les vaults locaux dans Obsidian").
        // The setting as it stands now, not as it stood when this was drawn.
        if (
          isMine() &&
          (await read($, openers)).obsidian &&
          isMine() &&
          (draftAlso.length > 0 || snap.hiddenLink === 'primary') &&
          !isRemote(draftRow) &&
          draftRow.online === false &&
          draftRow.path &&
          draftRow.isKnownToObsidian !== false
        ) {
          await openInObsidian($, draftRow).catch(() => undefined)
        }
      } finally {
        if (mine === generation) {
          isBindingSetup = false
        }
      }
    }
    // A menu's line holds no dot: the state is said in words, and only when
    // the vault does not answer — a local one closed, a remote one out of
    // reach, either one not probed yet.
    const stateWord = (v: VaultRow) =>
      v.online === true ? '' : v.online === null ? t('setup.unknown') : isRemote(v) ? t('setup.unreachable') : t('setup.closed')
    const placeLong = (v: VaultRow) =>
      `${v.name} (${isRemote(v) ? t('place.remote') : t('place.local')}${stateWord(v) ? ` · ${stateWord(v)}` : ''})`
    // Where the surface draws no menu, the radios: the first rows, the rest
    // behind the same key as the offered list's; once one is chosen, it alone
    // with a key to change it.
    const radioRows = draft.allRadios ? candidates : candidates.slice(0, SETUP_ROWS)
    // Under a list cut short, the key that shows the rest; under one unfolded
    // that is longer than the cut, the key that folds it back. Each list has
    // its own flag: unfolding the radios does not unfold the offered rows.
    const moreKey = (key: string, flag: 'all' | 'allRadios', hidden: number, total: number) =>
      hidden > 0 ? (
        <Button key={key} label={tn('setup.more', hidden)} plain onPress={() => void editDraft($, now => ({ ...now, [flag]: true }))} />
      ) : draft[flag] && total > SETUP_ROWS ? (
        <Button key={key} label={t('setup.less')} plain dimColor onPress={() => void editDraft($, now => ({ ...now, [flag]: false }))} />
      ) : null
    // The phone has no field to search with and a long way to scroll: the
    // secondaries, optional, wait behind a key there.
    const isSecondariesOpen = !isPhone || draft.more || draftAlso.length > 0
    const setup = !snap.primary ? (
      <Box key="setup" flexDirection="column" gap={1}>
        {/* Under the pane's own headings, "PRINCIPAL :" then "SECONDAIRES" —
            those of a bound workspace: the form fills what they will show. */}
        <Box key="setup-primary" flexDirection="column">
          {section(t('primary.title'))}
          {candidates.length === 0 ? (
            <Text size="caption" dimColor>
              {t('setup.noVault')}
            </Text>
          ) : Select ? (
            <Box key="setup-menu" flexDirection="row">
              <Select
                key="setup-primary-select"
                options={[{ value: NO_VAULT, label: t('setup.choose') }, ...candidates.map(v => ({ value: menuValue(v.name), label: placeLong(v) }))]}
                value={draftPrimary ? menuValue(draftPrimary) : NO_VAULT}
                onSelect={(value: string) => pickPrimary(menuName(value))}
              />
            </Box>
          ) : draftRow ? (
            <Box key="setup-chosen" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
              {dot(draftRow.online, isRemote(draftRow))}
              <Text weight="bold">{`◉ ${draftRow.name}`}</Text>
              <Text size="caption" dimColor>
                {placeShort(draftRow)}
              </Text>
              <Button key="setup-change" label={t('setup.change')} plain onPress={() => pickPrimary('')} />
            </Box>
          ) : (
            [
              ...radioRows.map(v => (
                <Box key={`radiorow-${v.name}`} flexDirection="row" gap={1} alignItems="center">
                  {dot(v.online, isRemote(v))}
                  <Button key={`radio-${v.name}`} label={`○ ${v.name}`} plain onPress={() => pickPrimary(v.name)} />
                  <Text size="caption" dimColor>
                    {placeShort(v)}
                  </Text>
                </Box>
              )),
              moreKey('setup-more-radios', 'allRadios', candidates.length - radioRows.length, candidates.length),
            ]
          )}
          {/* What the tile said under its head, for the one chosen: a local
              vault Obsidian has never listed, a remote one that does not answer. */}
          {draftRow && notes(draftRow).length > 0 && (
            <Box key="setup-notes" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
              {notes(draftRow) as never}
            </Box>
          )}
        </Box>
        {/* The key that binds sits right under the primary's menu, above the
            secondaries: a workspace bound to one vault alone is done there,
            without scrolling past a list that is optional. */}
        {candidates.length > 0 && (
          <Box key="setup-actions" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
            <Button
              key="setup-bind"
              label={t('setup.bind')}
              variant={draftPrimary ? 'primary' : 'secondary'}
              dimColor={!draftPrimary}
              onPress={() => void bindDraft().catch(() => undefined)}
            />
            <Text size="caption" dimColor={Boolean(draftPrimary)} color={draftPrimary ? undefined : 'warning'}>
              {!draftPrimary
                ? t('setup.needPrimary')
                : snap.hiddenLink === 'primary'
                  ? // The router tells neither the links nor the limit of such an entry: said with an "if".
                    [
                      t('setup.summaryInPlace', { primary: draftPrimary }),
                      ...(draftAlso.length > 0 ? [tn('setup.chosenInPlace', draftAlso.length)] : []),
                      t('setup.inPlaceKept'),
                    ].join(' ')
                  : draftAlso.length === 0
                  ? t('setup.summaryNone', { primary: draftPrimary })
                  : tn('setup.summary', draftAlso.length, { primary: draftPrimary })}
            </Text>
          </Box>
        )}
        {candidates.length > 0 && !isSecondariesOpen && (
          <Box key="setup-secondaries-fold" flexDirection="row">
            <Button
              key="setup-secondaries-open"
              label={t('setup.addSecondaries')}
              variant="secondary"
              onPress={() => void editDraft($, now => ({ ...now, more: true }))}
            />
          </Box>
        )}
        {candidates.length > 0 && isSecondariesOpen && (
          <Box key="setup-secondaries" flexDirection="column" gap={1}>
            <Box key="setup-secondaries-head" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
              {section(t('setup.secondaryLabel'))}
              <Text size="caption" dimColor>
                {t(isTransferWide ? 'setup.secondaryHint' : 'setup.secondaryHintStacked')}
              </Text>
            </Box>
            <Box key="add-columns" flexDirection={isTransferWide ? 'row' : 'column'} gap={1} alignItems={isTransferWide ? 'stretch' : undefined}>
              {transferColumn(
                'add-available',
                t('add.columnAvailable', {
                  count: searchedAdd ? `${offeredMatching.length} / ${offeredAll.length}` : offeredAll.length,
                }),
                [
                  ...offeredRows.map(v => pickRow('left', v, offeredPicked.includes(v.name), false, 'stage', toggleStage)),
                  ...(offeredRows.length > 0 ? [moreKey('setup-more', 'all', offeredHidden, offeredMatching.length)] : []),
                ],
                searchedAdd ? t('add.noMatch') : t('add.none'),
                Input ? (
                  <Box key="add-search-box" flexShrink={1}>
                    <Input
                      key="add-search"
                      placeholder={t('add.search')}
                      value={addTyped}
                      submitLabel={t('add.filter')}
                      onInput={(value: string) => void update($, addQuery, () => value)}
                      onSubmit={(value: string) => void update($, addQuery, () => value)}
                    />
                  </Box>
                ) : null,
              )}
              {arrowsOf(offeredPicked.length > 0, stagedPicked.length > 0, stageRight, stageLeft)}
              {transferColumn(
                'add-bound',
                t('setup.columnChosen', { count: draftAlso.length }),
                stagedRows.map(v => pickRow('right', v, stagedPicked.includes(v.name), false, 'stage', toggleStage)),
                t('setup.noneChosen'),
              )}
            </Box>
          </Box>
        )}
        <Box key="setup-create" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          <Text size="caption" dimColor>
            {t('setup.orCreate')}
          </Text>
          <Button key="primary-setup" label={t('primary.setup')} variant="secondary" onPress={() => void showAdminSection($, 'create')} />
        </Box>
      </Box>
    ) : null
    if (isAddShown && !isConfigShown) {
      return (
        <Box flexDirection="column" gap={1}>
          {navMenu('')}
          {statusLine}
          {problems}
          {transfer ?? setup}
          {unboundNotes}
          {footer}
          {sticky}
        </Box>
      )
    }

    if (isConfigShown) {
      const configSection = (key: string, title: string, note: string | null, body: unknown) => (
        <Box key={key} flexDirection="column" gap={1}>
          <Box key={`${key}-head`} flexDirection="row" gap={2} alignItems="center" flexWrap="wrap">
            {section(title)}
            {note && (
              <Text size="caption" dimColor>
                {note}
              </Text>
            )}
          </Box>
          {body as never}
        </Box>
      )
      // The wiki's auto-enrichment: how freely Claude saves to the vault. Set
      // for this workspace (its .env); FullAuto is never written there, so the
      // tab offers the three others and only tells FullAuto when it is in force.
      const enrichModes = ['ClaudeAsk', 'Hybrid', 'off'] as const
      const enrichNow = snap.autoEnrichMode ?? 'ClaudeAsk'
      const enrich = configSection(
        'config-enrich',
        t('config.enrich.title'),
        t(`config.enrich.${enrichNow === 'FullAuto' ? 'fullAuto' : enrichNow}`),
        <Box key="config-enrich-body" flexDirection="column" gap={1}>
          {toggle<string>(
            'enrich',
            enrichModes.map(mode => ({ value: mode, label: t(`config.enrich.label.${mode}`) })),
            enrichNow,
            mode =>
              mode !== enrichNow &&
              void act($, {
                doing: t('action.enrich.doing', { mode: t(`config.enrich.label.${mode}`) }),
                done: t('action.enrich.done', { mode: t(`config.enrich.label.${mode}`) }),
                tool: 'set_auto_enrich_mode',
                args: () => ({ mode, persist: true }),
                shows: now => ({ ...now, autoEnrichMode: mode }),
              }),
          )}
          <Text size="caption" dimColor>
            {t('config.enrich.hint')}
          </Text>
        </Box>,
      )
      // The primary vault: its write rights, and whether the workspace reaches
      // it alone.
      const lockNow = snap.isLocked
      const primarySettings = snap.primary
        ? [
            configSection(
              'config-rights',
              t('config.rights.title'),
              snap.primary.name,
              <Box key="config-rights-body" flexDirection="column" gap={1}>
                {rightsOf(snap.primary, null)}
                <Text size="caption" dimColor>
                  {t('config.rights.hint')}
                </Text>
              </Box>,
            ),
            configSection(
              'config-lock',
              t('config.lock.title'),
              null,
              <Box key="config-lock-body" flexDirection="column" gap={1}>
                {toggle<'all' | 'primary'>(
                  'lock',
                  [
                    { value: 'all', label: t('config.lock.all') },
                    { value: 'primary', label: t('config.lock.primary', { vault: snap.primary.name }) },
                  ],
                  lockNow ? 'primary' : 'all',
                  value =>
                    (value === 'primary') !== lockNow &&
                    void act($, {
                      doing: value === 'primary' ? t('action.lock.doing') : t('action.unlock.doing'),
                      done: value === 'primary' ? t('action.lock.done', { vault: snap.primary?.name ?? '' }) : t('action.unlock.done'),
                      tool: value === 'primary' ? 'lock_vault' : 'unlock_vaults',
                      args: () => (value === 'primary' ? { vault: snap.primary?.name ?? '', persist: true } : { persist: true }),
                      shows: now => ({ ...now, isLocked: value === 'primary' }),
                    }),
                )}
                <Text size="caption" dimColor>
                  {t('config.lock.hint')}
                </Text>
              </Box>,
            ),
            // Searching vaults outside the binding (router v0.124.0+): one
            // choice among three, drawn as a list of radios, one per line — the
            // labels are sentences. Offered only by a router that reports the
            // scope; the router itself refuses "*" according to it.
            ...(snap.searchScope
              ? [
                  configSection(
                    'config-search',
                    t('config.search.title'),
                    null,
                    <Box key="config-search-body" flexDirection="column" gap={0}>
                      {SEARCH_SCOPES.map(scope => (
                        <Box key={`config-search-${scope}`} flexDirection="row" gap={1} alignItems="flex-start">
                          <Button
                            key={`config-search-btn-${scope}`}
                            label={`${snap.searchScope === scope ? '◉' : '○'} ${t(`config.search.label.${scope}`)}`}
                            plain
                            dimColor={snap.searchScope !== scope}
                            onPress={() =>
                              scope !== snap.searchScope &&
                              void act($, {
                                doing: t('action.search.doing', { mode: t(`config.search.short.${scope}`) }),
                                done: t('action.search.done', { mode: t(`config.search.short.${scope}`) }),
                                tool: 'set_search_scope_mode',
                                args: () => ({ mode: scope, [FROM_VAULT_PANEL]: true }),
                                shows: now => ({ ...now, searchScope: scope }),
                              })
                            }
                          />
                        </Box>
                      ))}
                      <Text size="caption" dimColor>
                        {t('config.search.hint')}
                      </Text>
                    </Box>,
                  ),
                ]
              : []),
          ]
        : []
      // The primary vault's conventions, one per line: a box (ticked when the
      // file holds it), the name, what it is for, and a link to its page. A
      // press changes a DRAFT only: while it differs from the file, one line
      // counts what is pending beside "Enregistrer" (one click sends it all,
      // an unticked one is removed from the file) and "Annuler" (drops it).
      // They were a name and "✓ installée" or an Install key, which said
      // nothing of what each one does and could not remove one (maintainer, on
      // v0.129.1). "languages" carries the vault's own value: absent, it is
      // set with /obsidian-router:conventions, which asks for it, and its box
      // cannot be ticked here; present, it is unticked like the others.
      const conv = await read($, primaryConventions)
      const convOfPrimary = conv && snap.primary && conv.vault === snap.primary.name ? conv : null
      // Not the whole of the rules in force: said, and no box drawn from it.
      const convDoubt = convOfPrimary?.doubt === 'elsewhere' ? t('memory.conventions.elsewhere') : convOfPrimary?.doubt === 'failed' ? t('memory.conventions.unread') : null
      const convShown = convDoubt ? null : convOfPrimary
      const convPending = convShown ? pendingConventions(convShown, await read($, conventionsDraft)) : { install: [], remove: [], unavailable: [] }
      const convSummary = [
        ...(convPending.install.length > 0 ? [t('config.conventions.toInstall', { count: convPending.install.length })] : []),
        ...(convPending.remove.length > 0 ? [t('config.conventions.toRemove', { count: convPending.remove.length })] : []),
      ].join(', ')
      const conventionsSection = snap.primary
        ? configSection(
            'config-conventions',
            t('config.conventions.title'),
            convShown
              ? t('config.conventions.note', { on: convShown.items.filter(c => c.installed).length, total: convShown.items.length, vault: snap.primary.name })
              : null,
            !convShown ? (
              convDoubt ? (
                <Text key="config-conventions-doubt" size="caption">
                  {convDoubt}
                </Text>
              ) : readFailed.conventions ? (
                <Text key="config-conventions-failed" size="caption" color="error">
                  {readFailed.conventions}
                </Text>
              ) : (
                <Text key="config-conventions-reading" size="caption" dimColor>
                  {t('config.conventions.reading')}
                </Text>
              )
            ) : (
              <Box key="config-conventions-body" flexDirection="column" gap={1}>
                <Box key="config-conventions-rows" flexDirection="column">
                  {convShown.items.map(c => {
                    const isTicked = convPending.install.includes(c.id) || (c.installed && !convPending.remove.includes(c.id))
                    const canChange = c.installed || c.id !== NEEDS_A_VALUE

                    return conventionRow(
                      'conv',
                      c.id,
                      isTicked,
                      canChange ? () => void toggleConvention($, convShown.vault, c.id, c.installed) : null,
                      <Button key={`conv-doc-${c.id}`} label={t('config.conventions.doc')} plain dimColor onPress={() => void openUrl($, conventionDocUrl(c.id))} />,
                      canChange ? null : (
                        <Box key={`conv-ask-${c.id}`} paddingLeft={3}>
                          <Text size="caption" dimColor>
                            {t('config.conventions.languages')}
                          </Text>
                        </Box>
                      ),
                    )
                  })}
                </Box>
                {convPending.unavailable.length > 0 && (
                  <Box key="conv-unavailable">
                    <Text size="caption" color="error">
                      {t('config.conventions.unavailable', { ids: convPending.unavailable.join(', ') })}
                    </Text>
                  </Box>
                )}
                {(convSummary !== '' || convPending.unavailable.length > 0) && (
                  <Box key="conv-pending" flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
                    {convSummary !== '' && <Text>{convSummary}</Text>}
                    {convSummary !== '' && (
                      <Button key="conv-save" label={t('config.conventions.save')} variant="primary" onPress={() => void saveConventions($)} />
                    )}
                    <Button key="conv-cancel" label={t('config.conventions.cancel')} variant="secondary" onPress={() => void cancelConventions($)} />
                  </Box>
                )}
              </Box>
            ),
          )
        : null

      // The family vault in THIS workspace: off by default, offered only once
      // the Administration allows it. The switch belongs to this folder alone.
      const familySection = readFailed.family
        ? configSection(
            'config-family',
            t('config.family.title'),
            null,
            <Box key="config-family-failed" flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
              <Text size="caption" color="error">
                {readFailed.family}
              </Text>
              <Button key="config-family-retry" label={t('access.retry')} plain onPress={() => void readFamily($)} />
            </Box>,
          )
        : fam?.invalid && !fam.familyVault
          ? configSection(
              'config-family',
              t('config.family.title'),
              null,
              <Text key="config-family-invalid" size="caption" color="warning">
                {t('config.family.invalidHere')}
              </Text>,
            )
          : fam?.familyVault
          ? configSection(
              'config-family',
              t('config.family.title'),
              fam.activeHere
                ? t('config.family.on', { vault: fam.familyVault })
                : fam.savedHere
                  ? t('config.family.suspended', { vault: fam.familyVault })
                  : t('config.family.off', { vault: fam.familyVault }),
              <Box key="config-family-body" flexDirection="column" gap={1}>
                {fam.invalid ? (
                  <Text key="config-family-invalid" size="caption" color="warning">
                    {t('config.family.invalidHere')}
                  </Text>
                ) : fam.allowWorkspaceActivation ? (
                  toggle<'on' | 'off'>(
                    'family-here',
                    [
                      { value: 'off', label: t('config.family.deactivate') },
                      { value: 'on', label: t('config.family.activate') },
                    ],
                    fam.activeHere ? 'on' : 'off',
                    value =>
                      (value === 'on') !== fam.activeHere &&
                      void setFamily($, fam, ['activate', value === 'on' ? '--on' : '--off', ...expecting(fam)], found =>
                        t(found.activeHere ? 'config.family.activated' : 'config.family.deactivated', { vault: found.familyVault ?? '' }),
                      ),
                  )
                ) : (
                  <Text key="config-family-disabled" size="caption" color="warning">
                    {t('config.family.disabled')}
                  </Text>
                )}
                <Text size="caption" dimColor>
                  {t('config.family.hint')}
                </Text>
                <Text size="caption" dimColor>
                  {t('access.applies')}
                </Text>
              </Box>,
            )
          : null
      return configPage([enrich, ...primarySettings, ...(familySection ? [familySection] : []), ...(conventionsSection ? [conventionsSection] : [])])
    }

    return (
      <Box flexDirection="column" gap={1}>
        {navMenu('')}
        {snap.primary && legend}
        {statusLine}
        {problems}
        {isTunnelDown && (
          // Every remote vault silent at once: the tunnel, not the vaults. Said
          // from WireGuard's own state when the pane could read it (off, or
          // not installed, with the button that helps), else only guessed
          // (hence "semble"). A tunnel that is off while the remote vaults
          // answer is not nagged about: they come some other way.
          <Box key="tunnel-down" flexDirection="column" gap={1} borderStyle="round" borderColor="warning" paddingX={1}>
            <Text color="warning" weight="semibold">
              {wg?.state === 'inactive' ? t('wg.inactive') : wg?.state === 'absent' ? t('wg.absent') : t('tunnel.down')}
            </Text>
            <Box key="tunnel-actions" flexDirection="row" flexWrap="wrap" gap={1}>
              {wg?.state === 'inactive' && (
                <Button key="tunnel-open" label={t('wg.openApp')} variant="primary" onPress={() => void openWireguard($)} />
              )}
              {wg?.state === 'absent' && (
                <Button key="tunnel-install" label={t('wg.install')} variant="primary" onPress={() => void openUrl($, WG_INSTALL_URL)} />
              )}
              {wg?.state === 'absent' && (
                <Button key="tunnel-guide" label={t('wg.guide')} plain onPress={() => void openUrl($, GUIDE_URL)} />
              )}
              <Text size="caption" dimColor>
                {t('tunnel.hint')}
              </Text>
            </Box>
          </Box>
        )}
        {snap.primary && primary}
        {snap.primary && secondaries}
        {hiddenLink}
        {setup}
        {unboundNotes}
        {footer}
        {sticky}
      </Box>
    )
  })

  // The band above the prompt: one line with the primary, the secondaries and
  // their write badge, and a toggle for the pane. It draws only from what the
  // pane's reads left (the startup read, a refresh, a click, the model's
  // binding calls): it never calls the router itself. Another plugin's band,
  // or the engine's own, stays under it.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const below = await next(e)
    if (!isBandOn() || e.props.hasSurvey) {
      return below
    }
    const snap = await read($, snapshot)
    // Read before the binding's check: /vaults bumps it, and an unbound
    // workspace's band then appears; the toggle reads it too.
    await read($, paneVersion)
    if (!snap || !isShownFor(snap)) {
      return below
    }
    const bandEls = $.ui.resolve(e)
    const { Box, Text, Button } = bandEls
    // The terminal draws no SVG (its element draws nothing there): no mark is
    // drawn, and none is counted.
    const BandSvg = e.surface !== 'terminal' && 'Svg' in bandEls ? bandEls.Svg : null
    // In the line's first form a graphical surface frames each vault and the
    // terminal parts two with a "│"; the second form frames nothing.
    const isChip = !!BandSvg
    const bandOpen = await read($, openers)
    // The cells a name's controls take beyond the name: Obsidian's mark (2 and
    // a gap) for a local vault; for a remote one the planet and Claude's mark
    // (a gap and 2 each), on the terminal 🌐 and ✳ (a gap and 2, a gap and 1).
    // On the terminal a named local vault has no mark (its name is the key
    // that opens it); one the menu names instead (`isNamed` false) gets 💎.
    const markCells = (row: VaultRow, isNamed = true) => {
      const target = openTarget(row)

      return !target
        ? 0
        : target === 'browser'
          ? (bandOpen.browser ? 3 : 0) + (bandOpen.claude ? (BandSvg ? 3 : 2) : 0)
          : bandOpen.obsidian && (BandSvg || !isNamed)
            ? 3
            : 0
    }
    // Read for its redraws only: the texts follow the language (`paneVersion`,
    // read above, redraws the toggle with what the module knows).
    await read($, language)
    const isShown = isPanePlaced
    const pick = await read($, bandPick)
    const names = snap.secondaries.map(s => s.name)
    const paused = snap.paused ?? []
    // Every secondary on the line, in the binding's order, paused or not: each
    // with its own ▶ (pause) or dimmed ▶ (resume), right where it is named. A
    // pause changes the control, never the place.
    const rank = (name: string) => {
      const at = (snap.order ?? []).indexOf(name)

      return at === -1 ? Number.MAX_SAFE_INTEGER : at
    }
    const entries: { row: Secondary; isPaused: boolean }[] = [
      ...snap.secondaries.map(row => ({ row, isPaused: false })),
      ...paused.map(row => ({ row, isPaused: true })),
    ].sort((x, y) => rank(x.row.name) - rank(y.row.name))
    const primaryName = snap.primary?.name ?? null
    const primaryMark = snap.primary ? markCells(snap.primary) : 0
    const fit = bandFit(
      primaryName,
      entries.map(entry => entry.row.name),
      e.props.bodyColumns,
      entries.map(entry => markCells(entry.row)),
      primaryMark,
      !!BandSvg,
    )
    // The line's second form, when every slot does not fit: a menu of the
    // secondaries, each row its state, its name and its tier as glyphs, and
    // the picked one's controls beside it. The pick is the name kept, or the
    // first bound when none is kept or the kept one is gone.
    const isPick = fit.hidden > 0
    const picked = entries.find(entry => entry.row.name === pick) ?? entries[0]
    const menuLabel = (entry: { row: Secondary; isPaused: boolean }) => `${entry.isPaused ? '⏸' : '▶'} ${entry.row.name} ${iconOf(entry.row.mode)}`
    // The menu's element; a surface without it shows the picked one's whole
    // slot, named, and a dim count of the others. The mobile app's table has
    // none (its type says so; the harness's does, drawn as a bare Box), so it
    // is ruled out by name, as the pane rules it out for its own menus.
    const BandSelect = e.surface !== 'mobile' && 'Select' in bandEls ? bandEls.Select : null
    const isCompact =
      isPick &&
      !!picked &&
      bandPickIsCompact(
        primaryName,
        primaryMark,
        BandSelect ? entries.map(menuLabel) : null,
        { name: picked.row.name, mark: markCells(picked.row, !BandSelect), others: entries.length - 1 },
        e.props.bodyColumns,
      )
    // The band's width and what fitted, in the trace (see `traceScroll`): what
    // `bandFit` counts, beside what a surface draws, sets the count right.
    const bandLine = JSON.stringify([
      e.surface,
      e.props.bodyColumns,
      fit.shown,
      isCompact,
      snap.primary?.name ?? '',
      entries.map(entry => [entry.row.name, entry.isPaused]),
    ])
    if (bandLine !== lastTracedBand) {
      lastTracedBand = bandLine
      void traceScroll($, {
        kind: 'band',
        surface: e.surface,
        bodyColumns: e.props.bodyColumns,
        form: isPick ? (isCompact ? 'pick-compact' : 'pick') : 'line',
        shown: fit.shown,
        hidden: fit.hidden,
        names: entries.map(entry => entry.row.name),
      }).catch(() => undefined)
    }
    // A mark that is a control. A Button holds text only and a mark is no
    // button, so the mark is drawn and a blank Button laid over it, the one
    // the click lands on; the terminal, which draws no mark, has a glyph key.
    // Blank, since the desktop draws a label whole (v0.110.1): the mark's
    // `alt` beside it is what names it to a reader.
    const iconKey = (source: string, glyph: string, key: string, onPress: () => void) =>
      BandSvg ? (
        <Box key={`icon-${key}`} flexDirection="row" alignItems="center" flexShrink={0}>
          <BandSvg source={source} alt={markAlt(source)} width={14} height={14} />
          <Box position="absolute" top={0} left={0}>
            <Button key={key} label={'  '} plain onPress={onPress} />
          </Box>
        </Box>
      ) : (
        <Button key={key} label={glyph} plain dimColor onPress={onPress} />
      )
    // A vault's name and where it opens. A local one: Obsidian's mark before
    // its name, both opening it in Obsidian. A remote one: its name, then the
    // planet (the default browser) and Claude's mark (Claude's own browser),
    // each its own control; the name opens nothing. `list` keys the primary's
    // copy (`main-`) apart from the secondaries'.
    // Every key ends with the vault's name, after a word of the band's own: no
    // key is another's with a suffix.
    const opener = (row: VaultRow, name: string, isDim = false, list = '') => {
      const target = openTarget(row)
      if (!target || (target === 'obsidian' && !bandOpen.obsidian)) {
        return (
          <Text key={`band-${list}plain-${name}`} dimColor={!target || isDim} wrap="truncate-end">
            {row.name}
          </Text>
        )
      }
      if (target === 'obsidian') {
        return (
          <Box key={`band-${list}box-${name}`} flexDirection="row" gap={1} alignItems="center">
            {BandSvg && iconKey(OBSIDIAN_MARK, '', `band-${list}obsidian-${name}`, () => void openVault($, row))}
            {/* No label: the desktop draws a Button's label in place of its
                children, and a sentence pushed the band's names off its line
                (seen on screen in v0.110.1). The name is the control's text. */}
            <Button key={`band-${list}open-${name}`} plain onPress={() => void openVault($, row)}>
              <Text dimColor={isDim} wrap="truncate-end">
                {row.name}
              </Text>
            </Button>
          </Box>
        )
      }

      return (
        <Box key={`band-${list}box-${name}`} flexDirection="row" gap={1} alignItems="center">
          <Text key={`band-${list}name-${name}`} dimColor={isDim} wrap="truncate-end">
            {row.name}
          </Text>
          {bandOpen.browser && iconKey(GLOBE_MARK, '🌐', `band-${list}web-${name}`, () => void openInBrowser($, row))}
          {bandOpen.claude && iconKey(CLAUDE_PANE_MARK, '✳', `band-${list}ui-${name}`, () => void openUi($, row))}
        </Box>
      )
    }
    // A secondary's control: ▶ on a green ground while it runs (a press pauses
    // it); while it is paused, the same ▶ dimmed on no ground, a key that
    // reads as off (a press resumes it). Asked for in place of a red ❚❚.
    const control = (row: Secondary, isPaused: boolean, list = '') =>
      isPaused ? (
        <Box key={`band-${list}state-${row.name}`}>
          <Button key={`band-${list}resume-${row.name}`} label="▶" plain dimColor onPress={() => void setPaused($, row, false)} />
        </Box>
      ) : (
        <Box key={`band-${list}state-${row.name}`} backgroundColor="diffAddedDimmed">
          <Button key={`band-${list}pause-${row.name}`} label="▶" plain onPress={() => void setPaused($, row, true)} />
        </Box>
      )
    // The primary's control, where a secondary has its ▶: the same ▶ on a
    // green ground while the vault answers; dimmed, on a grey ground, while
    // it does not (a local one closed, a remote one unreachable) or while
    // nothing is known of it yet. The router pauses no primary, so a press
    // restores rather than toggles: a local vault known to be closed is
    // opened in Obsidian — by Obsidian's own id for its folder, or by the
    // folder's name when the registry could not be read, and not at all when
    // the registry is known not to list it: the tile's 💎 rule — while the
    // console allows that way, as every other key of the band; then the
    // router is read again — read
    // again whatever the launch did, a failed one included; any other press
    // reads it again. Asked by the maintainer in place of the orange dot of
    // v0.116.13; the same cell (one, and its gap) in `baseCells`.
    const mainState = (row: VaultRow) => {
      const isUp = row.online === true

      return (
        <Box key="band-main-state" backgroundColor={isUp ? 'diffAddedDimmed' : 'inactive'}>
          <Button
            key="band-main-play"
            label="▶"
            plain
            dimColor={!isUp}
            onPress={() => {
              if (row.online === false && row.type !== 'remote' && row.path && row.isKnownToObsidian !== false && bandOpen.obsidian) {
                void openInObsidian($, row).then(
                  () => background($),
                  () => background($),
                )
              } else {
                background($)
              }
            }}
          />
        </Box>
      )
    }
    const caption = (text: string) => (
      <Text size="caption" dimColor wrap="truncate-end">
        {text}
      </Text>
    )
    // "Principal :" and "Secondaires :" in bold, the names after them plain.
    const heading = (text: string) => (
      <Text weight="semibold" wrap="truncate-end">
        {text}
      </Text>
    )
    // A vault's place on the line. On the desktop (the maintainer's mockup of v0.116.12) each vault stands in its
    // own thin round frame, the primary too, and nothing parts two: the frame
    // is the separator. The terminal, where a frame would take three lines,
    // keeps the "│" between two slots and no frame.
    // In the line's second form nothing is framed (asked from a mockup of
    // v0.117.1): the menu's own pill is the line's shape, the picked controls
    // and the primary stand bare beside it.
    const slot = (key: string, isFirst: boolean, children: unknown) =>
      isChip && !isPick ? (
        <Box key={key} flexDirection="row" alignItems="center" columnGap={1} flexShrink={0} borderStyle="round" borderColor="inactive">
          {children as never}
        </Box>
      ) : (
        <Box key={key} flexDirection="row" alignItems="center" columnGap={1} flexShrink={0}>
          {!isChip && !isFirst && caption('│')}
          {children as never}
        </Box>
      )
    // Its tier: a mark on a graphical surface (the alt names it), the badge
    // on the terminal.
    const tier = (row: Secondary, isPaused: boolean, list = '') =>
      BandSvg ? (
        <Box key={`band-${list}tier-${row.name}`} flexDirection="row" alignItems="center" flexShrink={0}>
          <BandSvg source={markOf(row.mode)} alt={markAlt(markOf(row.mode))} width={14} height={14} />
        </Box>
      ) : (
        <Box key={`band-${list}tier-${row.name}`} flexShrink={0}>
          <Text dimColor={isPaused} wrap="truncate-end">
            {iconOf(row.mode)}
          </Text>
        </Box>
      )
    // A secondary's name on the line: the control that opens a local vault in
    // Obsidian (as its mark after the bar does), a plain text for a remote one
    // (its marks open it) or one that opens nowhere.
    const secondaryName = (row: Secondary, isPaused: boolean, list = '') => {
      const target = openTarget(row)

      // A Box carries the key: the surfaces keep a Box's and a Button's, not a
      // Text's (seen in the drawn trees).
      return target === 'obsidian' && bandOpen.obsidian ? (
        <Button key={`band-${list}open-${row.name}`} plain onPress={() => void openVault($, row)}>
          <Text dimColor={isPaused} wrap="truncate-end">
            {row.name}
          </Text>
        </Button>
      ) : (
        <Box key={`band-${list}${target ? 'name' : 'plain'}-${row.name}`} flexShrink={0}>
          <Text dimColor={!target || isPaused} wrap="truncate-end">
            {row.name}
          </Text>
        </Box>
      )
    }
    // Where it opens, each mark its own control: Obsidian's for a local vault
    // (on the terminal, only when the slot is not named — the name is the
    // terminal's control; the menu's pick has 💎 instead), the planet and
    // Claude's mark for a remote one.
    const secondaryMarks = (row: Secondary, list = '', isNamed = true) => {
      const target = openTarget(row)

      return target === 'obsidian'
        ? bandOpen.obsidian && (BandSvg || !isNamed)
          ? [iconKey(OBSIDIAN_MARK, '💎', `band-${list}obsidian-${row.name}`, () => void openVault($, row))]
          : []
        : target === 'browser'
          ? [
              ...(bandOpen.browser ? [iconKey(GLOBE_MARK, '🌐', `band-${list}web-${row.name}`, () => void openInBrowser($, row))] : []),
              ...(bandOpen.claude ? [iconKey(CLAUDE_PANE_MARK, '✳', `band-${list}ui-${row.name}`, () => void openUi($, row))] : []),
            ]
          : []
    }
    // A secondary's slot, in this order (asked from a screenshot of v0.116.9):
    // its ▶, its name (unless the menu names it: `isNamed` false), its tier,
    // then — when it opens somewhere — a dim "│" and the marks that open it.
    const entry = (row: Secondary, isPaused: boolean, list = '', isNamed = true) => {
      const marks = secondaryMarks(row, list, isNamed)
      const bar = (
        <Box key={`band-${list}bar-${row.name}`} flexShrink={0}>
          <Text dimColor>│</Text>
        </Box>
      )

      return [
        control(row, isPaused, list),
        ...(isNamed ? [secondaryName(row, isPaused, list)] : []),
        tier(row, isPaused, list),
        ...(marks.length > 0 ? [bar, ...marks] : []),
      ]
    }
    // The menu of the line's second form: every secondary, in the binding's
    // order, as "▶ name 🔒" (⏸ while paused); a pick puts that one's controls
    // on the line. A surface without the element shows the picked one's whole
    // slot and a dim count of the others: seen, if not reachable.
    const menu = () =>
      BandSelect ? (
        <BandSelect
          key="band-pick"
          options={entries.map(entry => ({ value: entry.row.name, label: menuLabel(entry) }))}
          value={picked?.row.name}
          onSelect={(name: string) => void update($, bandPick, () => name).catch(() => undefined)}
        />
      ) : (
        <Box key="band-count" flexShrink={0}>
          <Text dimColor>{`+${entries.length - 1}`}</Text>
        </Box>
      )
    return (
      <Box flexDirection="column">
        <Box key="vault-band" flexDirection="row" justifyContent="space-between" alignItems="center" columnGap={2}>
          <Box key="vault-band-names" flexDirection="row" flexWrap="nowrap" alignItems="center" columnGap={1} flexShrink={1} overflow="hidden">
            {!isCompact && heading(t('band.primary'))}
            {snap.primary ? (
              slot('band-main-row', true, [mainState(snap.primary), opener(snap.primary, snap.primary.name, false, 'main-')])
            ) : (
              <Text wrap="truncate-end">{t('band.none')}</Text>
            )}
            <Box width={1} />
            {!isCompact && heading(t('band.secondaries'))}
            {names.length === 0 && paused.length === 0 && caption(t('band.none'))}
            {isPick && picked
              ? [menu(), slot(`band-row-${picked.row.name}`, true, entry(picked.row, picked.isPaused, '', !BandSelect))]
              : entries.map(({ row, isPaused }, i) => slot(`band-row-${row.name}`, i === 0, entry(row, isPaused)))}
          </Box>
          <Button
            key="toggle-pane"
            label={isCompact ? PANE_GLYPH : isShown ? t('band.hide') : t('band.show')}
            plain
            dimColor
            onPress={() => void togglePane($)}
          />
        </Box>
        {below}
      </Box>
    )
  })
}

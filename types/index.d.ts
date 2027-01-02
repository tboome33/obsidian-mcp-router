/** Write tier of a secondary, as the router's set_secondary_vault_mode names it. */
export type SecondaryMode = 'locked' | 'soft' | 'writable'
/** The workspace's search scope (router v0.124.0+): may an agent search vaults outside the binding? */
export type SearchScope = 'auto' | 'ask' | 'never'

/** The panel tabs. */
export type Tab = 'tous' | 'locaux' | 'distants'

export type VaultRow = {
  name: string
  /** null: the router did not ping it (not loaded by this session). */
  online: boolean | null
  type: string | null
  description: string | null
  /** A remote vault's web UI, from the router's description; null when unknown. */
  uiUrl: string | null
  /** The machine a remote vault is on, as its address names it: shown in this application alone. */
  server?: string | null
  /** A local vault's folder, as the router has it; null (or absent, in a
   * snapshot an older panel kept) for a remote one. */
  path?: string | null
  /** Whether Obsidian on this machine lists that folder among its vaults (its
   * own `obsidian.json`): only then can `obsidian://open` open it. null: not
   * known (a remote vault, or the file could not be read). */
  isKnownToObsidian?: boolean | null
  /** Obsidian's own id for that folder, from the same list: what the 💎 opens
   * it by, so two vaults whose folders share a name stay apart. */
  obsidianId?: string | null
  /** That very folder is in the list, its casing included. */
  isListedExactly?: boolean
  /** The router gave no folder: this one was found by the vault's name, which does not prove it is the same vault. */
  isPathGuessed?: boolean
}

export type Secondary = VaultRow & { mode: SecondaryMode }

/** WireGuard on this machine, as the administration console last read it. */
export type WireguardState = {
  /** `checking` while the read runs; `unknown` where the system does not say. */
  state: 'checking' | 'active' | 'inactive' | 'absent' | 'unknown'
  /** The tunnels that are up, by name. */
  tunnels: string[]
}

/** The router's hooks as they stand in this session's workspace. */
/** The family vault's own route and the open vaults, as
 * scripts/family-access.mjs reports them from the router config. */
export type FamilyAccess = {
  /** The family vault's router name; null when none is declared. */
  familyVault: string | null
  /** The config's familyAccess block is there but malformed: shown, never repaired. */
  invalid: boolean
  /** The router-wide option: workspaces may activate the family vault. */
  allowWorkspaceActivation: boolean
  /** The session journal (a copy of people's requests) writes in the family vault. Off unless turned on. */
  sessionJournal: boolean
  /** This workspace's activation is saved (it applies only with the option on). */
  savedHere: boolean
  /** The family vault is active in this workspace. */
  activeHere: boolean
  /** Vaults reachable from every workspace (`openVaults`). */
  openVaults: string[]
  /** The router lets every workspace reach every registered vault. */
  isReachOpen?: boolean
  /** Every vault the config registers, by router name. */
  vaults: string[]
  /** Those of them that can be opened to every workspace. */
  openable?: string[]
  /** What each name stands for: it changes when the name is given to another vault. */
  marks?: Record<string, string>
  /** What a question about these vaults rests on, given back to the script with the answer. */
  seal?: string
  /** The digest of this workspace's links when this was read. */
  binding?: string | null
  /** The vaults paused in this workspace, and whether it is saved as limited to its primary. */
  pausedHere?: string[]
  isLimitedHere?: boolean
  /** The primary saved here, null where it is not to be named. */
  primaryHere?: string | null
  familyNames?: string[]
  /** How many workspaces saved an activation of the family vault. */
  activeWorkspaceCount?: number
  /** Where each vault is: a folder or the loopback of this machine, or another address. */
  places?: Record<string, 'thisMachine' | 'byAddress'>
  /** What the REST plugin of each vault whose folder is here listens on. */
  listen?: Record<string, { kind: 'loopback' | 'all' | 'one' | 'unknown'; address?: string }>
  /** The folder and the session generation this state was read in: a control drawn from it acts there or not at all. */
  readFor?: string
  session?: number
}

export type WorkspaceHooks = {
  /** The workspace the choices are kept for (the session's folder). */
  workspace: string
  /** The read-only hooks the plugin runs everywhere. */
  alwaysOn: string[]
  /** The others, each switched on or off for this workspace; `global`: still
   * wired machine-wide in ~/.claude/settings.json, so it runs everywhere. */
  optIn: { name: string; enabled: boolean; global: boolean }[]
}

/** The administration console's form: a vault to register by its REST address. */
export type AdminForm = {
  /** Local: this machine's Obsidian (127.0.0.1); remote: over WireGuard. */
  kind: 'local' | 'remote'
  name: string
  host: string
  port: string
  /** A remote vault's web UI port, written into its description. */
  uiPort: string
  /** Kept only until the call is sent: cleared right after, sent or refused. */
  apiKey: string
  scheme: 'https' | 'http'
  /** "Ceci est un vault familial": registered and designated in one write. */
  family?: boolean
  /** The person accepts the plugin's self-signed certificate at a private address. */
  acceptSelfSigned?: boolean
  /** The address as typed in the memory pane, which the host, the port and the scheme are taken from. */
  address?: string
  /** The address typed there whose certificate is accepted unverified: that one alone. */
  acceptedFor?: string | null
}

/** The plugin's version against GitHub's, and an update under way. */
export type UpdateState = {
  installed: string | null
  /** null: GitHub did not answer. */
  latest: string | null
  isAvailable: boolean
  isRunning: boolean
  /** What the last update said, in words. */
  log: string | null
}

/** The console's form for a NEW local vault. */
export type CreateForm = {
  name: string
  /** The folder; empty: the default root plus the name. */
  path: string
  mode: 'personal' | 'research' | 'business' | 'code'
  conventions: string[]
  /** Comma-separated codes, for the `languages` convention. */
  languages: string
  /** Bind this project to the new vault. */
  bind: boolean
  /** Something was filled in or chosen: no page puts its own first values over it. */
  isBegun?: boolean
}

/** A vault the console just created, from its creation until the person moves on.
 * A new vault is in no Obsidian yet: the person opens its folder there once and
 * trusts its plugins, which is the next step and no failure. */
export type CreatedVault = {
  /** The name the router registered it under (its slug): where the conventions go. */
  vault: string
  /** The name as typed, for the texts. */
  name: string
  /** Its folder, whole; null when the router gave none. */
  path: string | null
  /** Its Local REST API on the loopback, asked until it answers; null: unknown. */
  url: string | null
  /** The conventions chosen, installed once it answers; none: nothing to install. */
  ids: string[]
  languages: string[]
  /** `waiting`: asked every few seconds; `installing`; `ready`: all done;
   * `timedOut`: it never answered in the time given; `failed`: it answered and
   * the conventions were refused. */
  phase: 'waiting' | 'installing' | 'ready' | 'timedOut' | 'failed'
  /** The router's own words for the last failure: shown folded, and only once
   * the wait is over (`timedOut`, `failed`). */
  detail: string | null
  showDetail: boolean
}

/** A vault's writes through the router: when, and its last files, newest first. */
export type VaultActivity = { lastWriteAt?: string; recent?: { path: string; at: string }[] }

export type Snapshot = {
  primary: VaultRow | null
  /** The vaults this router has in service from here, whatever a row was completed with since. */
  listed?: string[]
  /** The vaults this router says are disabled: their rows carry no state of their own. */
  turnedOff?: { name: string; type: string | null }[]
  /** The primary's own write tier, when the router keeps one (v0.117.0+). */
  primaryMode?: SecondaryMode
  /** May an agent search vaults outside the binding? (router v0.124.0+, set_search_scope_mode) */
  searchScope?: SearchScope
  /** The binding restricts the session to the primary. */
  isLocked: boolean
  /** The wiki's auto-enrichment mode in force (list_vaults.autoEnrichMode). */
  autoEnrichMode?: string | null
  /** The digest of the binding entry this very reading came with. */
  entryDigest?: string | null
  /** The router still applies older links than the file holds. */
  isBindingBehind?: boolean
  /** A session lock from lock_vault: runtime only, never written to the binding. */
  lockedTo: string | null
  /** Did the router say whether this session has a lock? An older one does not. */
  isLockSaid?: boolean
  /** That lock is on a vault this workspace may not be told the name of. */
  isLockedHidden?: boolean
  /** The binding holds a link to the family vault, not activated here: what it is there (never its name). */
  hiddenLink?: 'primary' | 'secondary' | null
  /** The router could not read the binding's file: no primary in this answer does not mean there is none. */
  isBindingUnread?: boolean
  /** The binding came from the one-time .env import, nobody confirmed it. */
  isImported: boolean
  /** The main checkout this git worktree inherits its binding from (router v0.123.0+), or null. */
  inheritedFrom?: string | null
  secondaries: Secondary[]
  available: VaultRow[]
  /** Unbound only: the vaults this session reaches WITHOUT a binding
   * (list_vaults.openVaults, router v0.126.0+), callable by name only, never a
   * default. Empty when bound, or from an older router. */
  openReach?: string[]
  /** Unbound only: the default the HOST named (list_vaults.defaultVault with no
   * binding — OBSIDIAN_ROUTER_DEFAULT_VAULT, or the cwd being a vault), or null. */
  unboundDefault?: string | null
  /** Secondaries paused from the pane: out of the binding, kept here with
   * their write tier until resumed. Absent in a snapshot an older panel kept. */
  paused?: Secondary[]
  /** Where a new vault goes by default: the config's vaultsRoot, else the
   * folder most registered vaults sit in. */
  defaultRoot?: string | null
  /** The version the router of this session reports (list_vaults.routerBuild). */
  routerVersion?: string | null
  /** What this session's router does that an earlier one of the same version does not. */
  routerKnows?: string[]
  /** What each vault's name stands for in this session's router: sent with a change, which is refused where the config says otherwise by then. */
  marks?: Record<string, string>
  /** When each vault was last written through the router, and its last files. */
  activity?: Record<string, VaultActivity>
  /** The secondaries in the binding's own order, paused ones included. */
  order?: string[]
  fetchedAt: number
}

/** The last reading of the primary's recent files, for the memory pane; `recent` null: that reading failed. */
export type MemoryRecent = {
  vault: string
  recent: { status: string; files?: { path: string; at: string }[] } | null
  /** The permissions refused it: the rule that would allow it. */
  refusedRule: string | null
}

/** How the memory panel is shown in this workspace, and the rights written for the whole computer (scripts/panel-settings.mjs). */
export type PanelSettings = {
  counts: { primary: number; secondary: number; family: number }
  hidesFamily: boolean
  /** The vaults the person starred, for every workspace. */
  favourites?: string[]
  /** The vaults that can be starred (absent: any). */
  starrable?: string[]
  /** Rights no workspace can change, and those of them that a link makes writable at once. */
  fixed: string[]
  writableEverywhere: string[]
  /** What the memory panel's library is drawn from (src/helpers/vault-library.mjs). */
  library?: {
    since: string | null
    books: { name: string | null; usedAt: string | null; readAt?: string | null; notes?: number | null; description?: string | null; tier?: 'locked' | 'soft' | 'writable' | null }[]
  } | null
}

/** A vault's conventions as the router's audit gives them. */
export type VaultConventions = { vault: string; items: { id: string; installed: boolean }[]; languages: string[] | null; doubt?: 'elsewhere' | 'failed' | 'unknown' | null; /** When the vault answered. */ readAt?: number }

/** The memory pane's page, the change waiting for a yes there, and how the last one ended. */
export type MemoryDoing = {
  page?: 'primary' | 'conventions' | 'rights' | 'link' | 'access' | 'describe' | 'family-vault' | null
  /** Whose page or rights, when it is not the primary's. */
  vault?: string | null
  /** The folder the family vault's files are narrowed to. */
  who?: string | null
  /** The right ticked in the unfolded list, not confirmed yet. */
  tier?: 'locked' | 'soft' | 'writable' | null
  /** The vault picked in the list, not chosen yet. */
  pick?: string | null
  keepOld?: boolean
  /** The card in use among those that turn a function on or off: its page is in sight, and its help unfolded where `isOpen`. */
  card?: { id: string; isOpen: boolean } | null
  /** The description last sent, as it was typed, or the one the AI proposed; the vault it is about, and what was saved of it then (`over`): saved anew elsewhere, that one is shown. */
  typed?: { vault: string; said: string; over: string } | null
  /** The enrichment tab in sight. */
  mode?: 'ClaudeAsk' | 'Hybrid' | 'off' | null
  /** The page that links vaults: those ticked on each side, what is searched for, and an arrow pressed with nothing ticked on its side. */
  picks?: { left?: string[]; right?: string[] }
  find?: string
  lack?: 'left' | 'right' | null
  /** The list of vaults that can be the primary: what narrows it, its page, the favourites as it was opened, and its help unfolded. */
  place?: 'local' | 'remote' | null
  isStarred?: boolean
  list?: number
  first?: string[]
  isMissing?: boolean
  /** In the administration's pages: what is rarely needed is unfolded, and only the ticked vaults are listed. */
  isFolded?: boolean
  isOnly?: boolean
  /** What was turned on or off and is not saved yet, by page. */
  drafts?: Record<string, Record<string, boolean | string>>
  asking?: { action: string; value: string; more?: string[]; others?: string[]; keepOld?: boolean; isOn?: boolean; vault?: string } | null
  /** What the change was drawn on: nothing is written if it has moved since. */
  shown?: { digest: string; primary: string; also: string[]; mode: string; tier: string | null; family?: string; folder?: string; readOnly?: string[]; beside?: string; becomes?: string; right?: string; saved?: { counts: Record<string, number> | null; description: string }; marks?: Record<string, string>; drafts?: MemoryDoing['drafts'] } | null
  isSent?: boolean
  /** The AI is writing a description, for the page open. */
  isSuggesting?: boolean
  /** The tab the last change was asked in, and the vault it names. */
  made?: { tab: string; vault: string | null; action?: string } | null
  /** That tab was left before the change ended. */
  isLeft?: boolean
  /** The primary the last change was made in: « changed » is not said beside another one. */
  of?: string | null
  ended?: string | null
  detail?: string | null
  /** The last web page asked for from the page in sight: it goes with that page. `ended` once there is something to say of it. */
  link?: { id?: number; place?: string | null; url?: string; ended?: 'not-opened' | 'unsure' | null } | null
}

/** The closed local vaults Obsidian was asked to open. */
export type Opening = {
  /** Asked for, not answering yet. */
  waiting: string[]
  /** Not opened: no answer in time, a folder Obsidian does not list, a port that answers without being shown to be this vault, or not launched by the router. */
  failed: { name: string; why: 'late' | 'unlisted' | 'answered' | 'refused' }[]
}

declare module 'claude-code' {
  interface PluginState {
    'obsidian-router': {
      snapshot: Snapshot | null
      /** The action in flight, drawn in the header; null when idle. */
      busy: string | null
      error: string | null
      /** Why the last button's change was refused; cleared by the next action only. */
      failure: string | null
      opening: Opening
      filter: string
      tab: Tab
      /** The closed secondaries are listed (folded by default). */
      showClosed: boolean
      /** The add list is shown (folded by default, unless there is no primary). */
      showAdd: boolean
      /** The search of the left column ("Ajouter un vault", the setup form). */
      addQuery: string
      /** Bumped at every open and close of the Vaults pane: the band reads it
       * to be drawn again. What it shows comes from the module, never from a
       * write made while drawing. */
      paneVersion: number
      /** The language the texts are drawn in (a locales/<code>.json). */
      language: string
      /** The administration console is unfolded. */
      showAdmin: boolean
      /** The administration's section unfolded (`general`, `open`, `create`,
       * `wireguard`, `register`, `unregister`), or null: all folded. */
      adminSection: string | null
      navOpen: boolean
      /** null until the panel can establish the host setting. */
      localAutoOpen: boolean | null
      openers: { obsidian: boolean; browser: boolean; claude: boolean }
      adminForm: AdminForm
      /** The vault whose removal waits for its confirming press. */
      /** The name asked about and its mark, as JSON. */
      confirmRemoval: string | null
      /** The vault chosen in the removal menu; null: the first one. */
      removePick: string | null
      update: UpdateState | null
      createForm: CreateForm
      /** The secondary picked in the band's menu, whose controls stand on the line; null: the first one. */
      bandPick: string | null
      /** The vault just created and where its first opening stands; null: the form. */
      createdVault: CreatedVault | null
      /** The creation form's field that stops it, and why: said beside that field. */
      createProblem: { field: 'name' | 'languages'; text: string } | null
      /** WireGuard as last detected; null before the first read. */
      wireguard: WireguardState | null
      /** This workspace's hooks as last read; null before the first read. */
      workspaceHooks: WorkspaceHooks | null
      /** The family vault and open vaults as last read; null before the first read. */
      familyAccess: FamilyAccess | null
      /** The Configuration tab is in sight (this workspace's hooks and settings). */
      showConfig: boolean
      /** The names picked in each column of "Ajouter un vault". */
      addPick: { left: string[]; right: string[] }
      /** The binding composed in the setup form of a workspace with no primary:
       * the primary picked in the menu, the secondaries staged in the right
       * column (`also`), the names ticked in each column, the offered list
       * unfolded (`all`; `allRadios` for the primary's radios), the secondaries' part opened where it is folded
       * (`more`). Bound by "Lier ce workspace", in one write; nothing before. */
      setupDraft: { primary: string | null; also: string[]; left: string[]; right: string[]; all: boolean; allRadios: boolean; more: boolean }
      /** The primary vault's conventions, from audit_vault_conventions (a dry run of install_conventions on an older router). */
      primaryConventions: { vault: string; items: { id: string; installed: boolean }[]; languages: string[] | null; doubt?: 'elsewhere' | 'failed' | 'unknown' | null } | null
      /** The Configuration tab's unsaved change to those conventions: for each
       * box the person ticked or unticked, the state they want. Nothing is
       * written before "Enregistrer"; "Annuler" drops it. Null: no change. */
      conventionsDraft: { vault: string; want: Record<string, boolean> } | null
      /** Why the last read of the hooks, or of the conventions, failed; cleared by the next read that works. */
      readFailures: { hooks: string | null; conventions: string | null; family?: string | null }
      /** The memory pane: the primary's recent files, and the tab in sight. */
      memoryRecent: MemoryRecent | null
      /** The last files of the other vaults in sight, each as last read. */
      memoryOthers: Record<string, MemoryRecent>
      /** The conventions of the vault whose page is open, when it is not the primary; `failure`: why they could not be read. */
      memoryConventions: { vault: string; found: VaultConventions | null; failure: string | null } | null
      /** null: not read, or not readable from here. */
      panelSettings: PanelSettings | null
      memoryTab: string
      /** The first file of the memory pane's list on screen. */
      memoryTop: number
      /** The brain, unfolded under the memory pane's title. */
      memoryBrain: boolean
      memoryStars: boolean
      /** What the person is doing in the memory pane; null: nothing. */
      memoryDoing: MemoryDoing | null
      /** The description being written; `of`: whose, and what the field was drawn with. */
      /** Why the memory pane's form cannot be sent, said under it. */
      memoryProblem: string | null
      memoryDraft: { of: string; said: string } | null
      /** Does that text differ from the one saved? Written only when the answer changes, so that no key draws the field again. */
      memoryChanged: { of: string; isChanged: boolean } | null
      /** The footer's automatic update switch, as stored across sessions. */
      autoUpdate: boolean
    }
  }
}

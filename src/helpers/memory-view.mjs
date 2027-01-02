/**
 * What the memory panel shows, decided in ONE place for every application.
 *
 * Each application reads the facts its own way and draws its own way; between
 * the two, this module says which tab is there, which words it holds and what
 * is not available yet. It is pure: no import, no clock, no file, no engine.
 * So a hooks module, a page and a server can all load it.
 *
 * It never says more than the facts do: a vault nobody contacted is not
 * "closed", a missing primary that may be hidden is not "none", and rights the
 * router did not give are not shown as chosen.
 *
 * `project` has the form `read_panel_state` answers. An application that knows
 * more adds to it: `state` may also be `open`, `closed` or `unreachable`, and
 * `status` may also be `reading`, `silent`, `blocked`, `unreadable` (an
 * answer in a form the panel does not know), `unread` (an error or a refusal
 * came instead of an answer) or `no-access` (the application
 * shows the panel here without letting it read).
 *
 * @typedef {'locked'|'soft'|'writable'} Tier
 * @typedef {'open'|'closed'|'unreachable'|'not-checked'|'disabled'|'incomplete'} VaultState
 * @typedef {{ name: string, role: 'primary'|'secondary'|null, kind: 'local'|'remote'|null,
 *   family?: boolean, writeTier: Tier|null, paused?: boolean, exclusive?: boolean, isAsked?: boolean, isUnlisted?: boolean, server?: string|null, state: VaultState }} PanelVault `isAsked`: `state` is what it answered at `checkedAt`; `isUnlisted`: the router has no line for it
 * @typedef {{ status: 'known', label: string, vaults: PanelVault[],
 *     primaryAbsence?: 'none'|'hidden', lockedTo?: string|null, lockedHidden?: boolean, isLimitSaved?: boolean, isLive?: boolean,
 *     inheritedFrom?: string|null, isImported?: boolean }
 *   | { status: 'reading'|'unknown'|'unreadable'|'no-access', label?: string }
 *   | { status: 'silent'|'unread'|'blocked', label?: string, detail?: string|null, rule?: string|null }
 *   | { status: 'refused', label?: string, reason: string }} PanelProject
 * @typedef {{ path: string, at: string }} RecentFile
 * @typedef {{ status: string, files?: RecentFile[], rule?: string|null }} PanelRecent as `read_recent_files`
 *   answers, or `reading`, or `short` (the few files another reading gave; `rule`: the permission that
 *   would have allowed the whole list, when it was refused)
 * @typedef {(key: string, vars?: Record<string, string|number>) => string} Words
 *
 * What the person may change from here. `links`: may the rights and the primary be changed (false: the
 * project takes its vaults from another folder, or its entry must be repaired first)? `enrichment`: the mode
 * the project's folder asks for, null when it cannot be set from here; `inForce`: the one of this very
 * session, where the application knows it. The rest is what the other tabs need, each absent where the
 * application does not know it: `search`, how far the assistant may search; `fixed`, the secondaries whose
 * rights are written for the whole computer; `primaryBeside`, the rights the primary would have as a secondary, as the
 * settings of the whole computer say (absent: not known, and it cannot be replaced yet); `openable`, the local vaults it can open; `candidates`, the
 * vaults that could be linked (null: it may not be told their names; `isReadOnly`: written so for the whole computer); `counts` and `hidesFamily`, how the
 * panel is shown; `hooks`, Claude's automations here; `family`, what may be said of the family vault when it
 * is not in `vaults`: chosen and not activated (`ready`), not chosen (`none`), or nothing at all (absent);
 * `favourites`, the vaults the person starred; a remote one's `server`, where it is, told in Claude alone;
 * `settled`, the linked vaults that are neither unlinked nor made the primary from here;
 * `isFixedUnread`, the rights written for the whole computer could not be read; `isFamilyUnread`, which vault is the family's is not known, and `familyWhy`, why, where asking again may help; `isFamilyOff`, activating it is turned off for the whole computer; `familyVaults`, those that could be the family vault.
 * @typedef {'ClaudeAsk'|'Hybrid'|'off'} Enrichment
 * @typedef {'primary'|'secondary'|'family'} Place
 * @typedef {{ links?: boolean, enrichment?: Enrichment|null, inForce?: string|null, search?: 'auto'|'ask'|'never'|null, fixed?: string[], primaryBeside?: Tier|'never', settled?: string[], openable?: string[],
 *   library?: Library|null, canDescribe?: boolean, candidates?: { name: string, kind: 'local'|'remote', isReadOnly?: boolean, server?: string|null }[]|null, favourites?: string[], starrable?: string[], counts?: Record<Place, number>, hidesFamily?: boolean,
 *   hooks?: { always: string[], chosen: { name: string, isOn: boolean, isEverywhere: boolean }[], canChange?: boolean, guides?: string|null }|null,
 *   family?: 'ready'|'none', isFamilyOff?: boolean, isFixedUnread?: boolean, isFamilyUnread?: boolean, familyWhy?: string|null, familyVaults?: { name: string, kind: 'local'|'remote', isSilent: boolean, isPaused?: boolean }[], isLimitUnseen?: boolean, familyName?: string|null,
 *   canOpenAll?: boolean, isOpening?: string[], hasGuides?: boolean, hasConsole?: boolean }} KnownControls
 * What the router knows of the vaults beyond this project. `since`: when it began to note the readings; a book
 * with no name may not be named in this application; `tier`: the widest rights in another project.
 * @typedef {{ since: string|null, books: { name: string|null, usedAt: string|null, readAt?: string|null, notes?: number|null,
 *   description?: string|null, tier?: Tier|null }[] }} Library
 * @typedef {KnownControls & { status: 'allowed'|'reading'|'not-allowed'|'unreadable' }} PanelControls
 *   (`reading` may keep what was last known: it stays on screen, and nothing can be pressed)
 * `vault`: which one, when it is not the primary. The last three are Claude's own: no other application may ask for them.
 * @typedef {{ action: 'rights', value: Tier, vault?: string } | { action: 'enrichment', value: Enrichment }
 *   | { action: 'primary', value: string, keepOld: boolean }
 *   | { action: 'convention', value: string, isOn: boolean, vault?: string, more?: string[], others?: string[] } | { action: 'favourite', value: string, isOn: boolean }
 *   | { action: 'pause', value: string, isOn: boolean } | { action: 'open', value: string } | { action: 'add'|'remove', value: string, more?: string[] }
 *   | { action: 'reach', value: 'linked'|'primary' } | { action: 'search', value: 'auto'|'ask'|'never' }
 *   | { action: 'describe', value: string, vault?: string } | { action: 'count', value: string, more?: string[] } | { action: 'family-tab', value: 'shown'|'hidden' }
 *   | { action: 'family', value: 'on'|'off' } | { action: 'family-vault', value: string, isActive?: boolean } | { action: 'hook'|'open-vault', value: string, isOn: boolean, more?: string[], others?: string[] }} PanelChange
 *   (several conventions or hooks at once: `more` goes the same way as `value`, `others` the other way, `turnedBy`)
 *   (`count`: `primary:30`, a place and a number, and `more` the same for other places; `more`: the other vaults moved by the same press, `namesIn`)
 * How much memory the dedicated server has left, where the person allowed that figure.
 * @typedef {{ status: 'found', usedGb: number, totalGb: number, percent: number|null, isLow: boolean } | { status: 'unmeasured' }} PanelMemory
 * The conventions of the vault whose page is open, null where the application cannot reach them.
 * `detail`: why they could not be read, in words. `canOpen`: the application can open that vault.
 * `not-allowed`: the person has not allowed this application to read them; `silent`: the vault does not answer;
 * `elsewhere`: its rules are in several files, or in the new one, which this table does not read.
 * @typedef {{ status: 'reading'|'failed'|'not-allowed'|'silent'|'elsewhere'|'found', items?: { id: string, isOn: boolean }[], at?: string|null, detail?: string|null, canOpen?: boolean, guides?: string|null }} PanelConventions `guides`: where their pages are, online; `at`: when the vault answered; read on a press alone, they may have changed since
 * What the person is doing on this screen: the page open in the tile, the change waiting for their yes in
 * the tile itself, the one sent, and how the last one ended.
 * @typedef {{ page?: 'primary'|'conventions'|'rights'|'link'|'access'|'describe'|'family-vault'|null, vault?: string|null, who?: string|null, tier?: Tier|null, pick?: string|null, keepOld?: boolean, mode?: Enrichment|null, asking?: PanelChange|null,
 *   isSent?: boolean, isAskedElsewhere?: boolean, isDone?: boolean, ended?: string|null, detail?: string|null, isChecking?: boolean, isSuggesting?: boolean, picks?: { left?: string[], right?: string[] }, find?: string, lack?: 'left'|'right'|null, made?: { tab: string, vault: string|null, action?: string }|null, link?: PageLink|null, card?: { id: string, isOpen: boolean }|null,
 *   place?: 'local'|'remote'|null, isStarred?: boolean, list?: number, first?: string[], isMissing?: boolean, isOnly?: boolean, isFolded?: boolean, drafts?: Record<string, Record<string, boolean|string>> }} PanelDoing
 *   (`card`: the one in use among those that can be turned on or off: its page is in sight, and its help unfolded where `isOpen`)
 *   (`drafts`: what was turned on or off and is not saved yet, by page: `hooks`, `open` for the vaults reached from everywhere, or a vault's conventions; in `counts`, the figures as they are typed. It stays when the page is left; `from:counts`, the figures that were on screen when they were typed)
 *   (`mode`: the enrichment mode picked, not applied yet; `isOnly`: the vaults ticked alone are listed; `isFolded`: the limits are unfolded)
 *   (`place`, `isStarred`, `list`: what the list of vaults that can be the primary shows, and its page; `first`: the favourites as it was opened, so that a star pressed moves no line; `isMissing`: the help about a missing vault is unfolded)
 *   (`link`: the last web page asked for from the page in sight; it goes with that page, and takes nothing from how a change ended)
 *   (`made`: the tab the last change was asked in, and the vault it is about, `madeIn`; `isDone`: it was made, and the settings after it are not read yet; its `action` says it in its own words)
 *   (`picks`: the vaults ticked on each side of the page that links them; `find`: what is searched for there; `lack`: an arrow was pressed with nothing ticked on that side)
 *   (`isSuggesting`: the AI is writing a description, for the page open)
 *   (`detail`: what the application said of a failure; `pick`: the vault picked in the list, not chosen yet;
 *   `mode`: the enrichment tab in sight; page `rights`: the rights unfolded above the last files, `tier` the one picked there;
 *   `vault`: whose page it is, when it is not the primary's; `who`: the folder the family's files are narrowed to)
 *
 * @typedef {{ id?: number, place?: string|null, url?: string, ended?: 'not-opened'|'unsure'|null }} PageLink `ended`: null while nothing is to be said; `place`: where it was asked, `view.place`
 *
 * What comes out: words ready to draw, and the few marks a drawing chooses from.
 * @typedef {{ kind: 'message', heading: string, lines: string[], tone: 'plain'|'warning', canRetry: boolean }} MessageScreen
 * @typedef {{ title: string, tiers: { tier: Tier, icon: string, label: string, what: string, isChosen: boolean, isPicked: boolean }[], icon: string|null, text: string,
 *     isOfWorkspace: boolean,
 *     isKnown: boolean, canChange: boolean, isOpen: boolean, toggle: string, tip: string|null, what: string|null, cancel: string, confirm: { tier: Tier, label: string, isOff: boolean }|null, vault: string|null }} Rights
 * @typedef {{ kind: 'vault', name: string, state: VaultState, tone: 'ok'|'off'|'bad'|'unknown', stateText: string, stateTip: string,
 *   role: string, pick: Act|null, rights: Rights,
 *   notes: { text: string, tone: 'plain'|'warning' }[], blocks: Block[], acts: Act[],
 *   recent: { title: string, count: string|null, files: { path: string, when: string }[], note: string|null, tip: string|null, canRetry: boolean },
 *   door: { label: string, tip: string, count: string|null, isDraft: boolean, state: string|null, do: Do }|null,
 *   page: PrimaryPage | ConventionsPage | QuestionPage | null, notice: { text: string, tone: 'plain'|'warning' }|null,
 *   isBusy: boolean, soon: string|null }} VaultScreen
 *   (`rights`: the one in force alone; unfolded, `tiers` are the choices and `confirm` sends the one picked, off while it is the one in force;
 *   `isOfWorkspace`: its title says it holds for this workspace, whose name is at the head of the panel; `pick`: what its name does, the choice of another primary; `door`: the way to its conventions, at the foot;
 *   `vault`: whose right it is, null for the primary; `blocks`: above the files; `acts`: at the tile's foot)
 *
 * The other screens are made of BLOCKS, a small vocabulary each application draws once. An `Act` is a button and
 * what it does: put something on screen, ask for one change, go to a tab, or have the application read, open or explain something.
 * @typedef {{ show: PanelDoing } | { look: PanelDoing } | { turn: string, isOn: boolean, isSaved: boolean, of: string } | { draft: Record<string, boolean|string>|null, from?: Record<string, string>, of: string, isLeft: boolean } | { fill: string, said: string, saved: string, of: string } | { step: { id: string, isOpen: boolean } } | { change: PanelChange } | { tab: string, isFamily?: boolean } | { conventions: string } | { read: 'states' } | { suggest: string } | { tick: string, side: 'left'|'right' } | { move: 'left'|'right' } | { open: 'closed' } | { guide: string } | { link: string } | { console: string }} Do
 * @typedef {{ id: string, label: string, look: 'main'|'plain'|'bare', do: Do, isOff: boolean, tip: string|null }} Act
 * @typedef {{ id: string, label: string, what: string|null, isChosen: boolean, do: Do|null }} Option
 * @typedef {'plain'|'quiet'|'warning'|'strong'|'fine'|'bad'} Tone `fine`: smaller than `quiet`, a detail at the foot of a page
 * @typedef {{ type: 'text', text: string, tone: Tone, acts: Act[] }
 *   | { type: 'described', text: string|null, act: Act }
 *   | { type: 'choice', id: string, label: string, options: Option[] }
 *   | { type: 'chips', id: string, label: string, options: Option[] }
 *   | { type: 'check', id: string, label: string, what: string|null, isOn: boolean, do: Do|null }
 *   | { type: 'entry', id: string, label: string, value: string, max: number, send: string, vault: string|null, of: string, hint: string, cancel: Act, suggest: Act|null }
 *   | { type: 'select', id: string, label: string, options: { name: string, label: string }[], picked: string, show: PanelDoing }
 *   | { type: 'acts', acts: Act[] }
 *   | { type: 'heading', title: string, text: string|null, badge: string|null, isSoon: boolean }
 *   | { type: 'modes', id: string, label: string, options: { id: string, label: string, what: string, isPicked: boolean, now: string|null, do: Do|null }[] }
 *   | { type: 'fact', icon: string, title: string, text: string }
 *   | { type: 'rule' }
 *   | { type: 'switch', id: string, title: string, text: string, state: string, label: string, isOn: boolean, do: Do|null }
 *   | { type: 'numbers', id: string, label: string, rows: { place: Place, icon: string, label: string, value: string, saved: string, isWrong: boolean }[], isOff: boolean }
 *   | { type: 'routes', id: string, rows: { id: string, icon: string, title: string, what: string, badge: string|null, isSoon: boolean, do: Do|null }[] }
 *   | { type: 'fold', id: string, label: string, isOpen: boolean, do: Do, lines: string[] }
 *   | { type: 'ticks', id: string, label: string, find: { label: string, value: string, send: string }, only: { label: string, isOn: boolean, do: Do }, rows: { id: string, label: string, said: string, what: string|null, isOn: boolean, do: Do|null }[], empty: string|null }
 *   | { type: 'saving', reset: Act|null, cancel: Act|null, save: Act|null }
 *   | { type: 'form', id: 'create'|'remote'|'remove'|'updates'|'previous' }
 *   | { type: 'transfer', id: string, left: Side, right: Side, find: { label: string, value: string, send: string }|null, acts: (Act & { sign: string, stacked: string })[], hint: string|null, hintStacked: string|null }
 *   | { type: 'meter', title: string, label: string, percent: number|null, isLow: boolean, lines: string[] }
 *   | { type: 'box', id: string, title: string, count: string|null, blocks: Block[] }
 *   | { type: 'vault', id: string, name: string, tone: 'ok'|'off'|'bad'|'unknown', stateText: string, stateTip: string, isPaused: boolean, rights: Rights,
 *       lines: { text: string, tone: Tone }[], files: { path: string, when: string }[], note: string|null, acts: Act[] }} Block
 *   (`described`: what a vault holds, and the pencil that changes it; without a text, its button says what it is for)
 *   (`entry`: a line to write, a vault's description; `select`: picking puts `show` on screen, with the name in `pick`)
 *   (`modes`: one line each to choose, `now` where it is in force; `fact`: a sign and what it says; `rule`: a line between two subjects; `numbers`: figures to type, saved all at once, as the vaults of `ticks` are; `routes`: each leads to a page, but for what is not there yet; `fold`: unfolds its lines; `form`: what Claude alone can do, drawn by it)
 *   (`transfer`: two lists of names to tick, and an arrow each way; `stacked`: the same where one is under the other; `find`: narrows the left one)
 * @typedef {{ id: 'left'|'right', title: string, empty: string, rows: { name: string, label: string, note: string, isPicked: boolean, do: Do|null }[] }} Side
 * @typedef {{ kind: 'blocks', id: string, heading: string, parts: { id: string, label: string, isChosen: boolean, do: Do|null }[], acts: Act[], back: Act|null, blocks: Block[], items: Block[],
 *   cards?: CardSet|null, count?: string|null, leave?: Act|null,
 *   question: QuestionPage|null, notice: { text: string, tone: 'plain'|'warning' }|null, isBusy: boolean }} BlocksScreen
 *   (`parts`: the pages of this tab, in sight on each of them, in the place of its heading; the one shown leads nowhere, or what is ticked there would be lost; `items`: a list as long as the vaults are many; `question`: alone on screen until it is answered)
 * The vaults that can become the primary, six a page. `places` and `star` narrow the list, with how many each would show; `picked`: what choosing the one ticked does.
 * @typedef {{ name: string, label: string, where: string, isRemote: boolean, tier: Tier, right: string, isPicked: boolean, do: Do|null, star: { label: string, isOn: boolean, do: Do|null } }} PickRow
 * @typedef {{ kind: 'primary', title: string, back: Act, close: Act, find: { label: string, short: string, clear: string, value: string, send: string }|null,
 *   places: { id: string, label: string, isChosen: boolean, do: Do }[], star: { label: string, isOn: boolean, do: Do }|null, label: string, rows: PickRow[], none: { text: string, all: Act|null }|null,
 *   range: string|null, page: string|null, before: Act|null, after: Act|null,
 *   picked: { text: string, name: string, keep: { label: string, isOn: boolean, do: Do|null }, lines: string[] }|null, missing: { label: string, text: string, isOpen: boolean, do: Do }|null, note: string|null, confirm: Act|null }} PrimaryPage
 * @typedef {{ kind: 'conventions', vault: string|null, title: string, back: Act, scope: [string, string, string, string], count: string|null, read: string|null,
 *   note: { text: string, tone: 'plain'|'warning' }|null, open: string|null, canRetry: boolean,
 *   cards: CardSet|null }} ConventionsPage
 *   (`open`: the button that opens the closed vault; `scope`: whom they hold for, its second and last parts standing out; `read`: when they were)
 * What can be turned on or off, one line each, a few at a time (`cardsInSight`): a vault's conventions and a workspace's hooks look and behave alike. A switch makes a draft; nothing is written before `save`.
 * @typedef {Act & { name: string }} NamedAct `name`: what a screen reader says, where several buttons bear the same word
 * @typedef {{ id: string, name: string, what: string, isOn: boolean, isAlways: boolean, state: string, said: string|null, note: string|null, turn: NamedAct|null, fold: NamedAct|null, hasWords: boolean, room: string|null,
 *   help: { text: string|null, example: { label: string, text: string }|null, guide: NamedAct|null }|null }} Card
 *   (`isAlways`: never changed, so no switch; `state`: for a screen reader, `said`: the same where it is written; `turn`: what its switch does, null where it cannot be changed from here; `fold`: unfolds its help, or folds it; `hasWords`: that help is more than the button of the guide; `note`: what to know now, `room`: the one it may take; `help`: null while folded)
 * @typedef {{ id: string, at: string|null, page: string, before: string, after: string, more: string, range: string, rangeOne: string, cards: Card[], isDirty: boolean, isCustom: boolean, status: string|null, reset: Act|null, cancel: Act|null, save: Act|null }} CardSet `at`: the card in use, whose page is in sight; `more`: the word that unfolds a card; `isDirty`: something is not saved; `isCustom`: not as they are at first; `status`: what waits to be saved, or was, in the bar under the cards
 * @typedef {{ id: string, label: string, name: string, isChosen: boolean, do: Do|null }} CardStep a button of the bar under the cards; `do`: null for the page in sight, and past the ends
 * @typedef {{ kind: 'question', title: string, lines: string[], yes: string, no: string, other?: string }} QuestionPage `other`: a second yes, that does less (`agreedTo`)
 * @typedef {{ title: string, project: { title: string, name: string },
 *   tabs: { id: string, label: string, isSelected: boolean, tip: string|null }[],
 *   settings: { title: string, icon: string, back: Act, label: string, parts: { id: string, label: string, icon: string, isChosen: boolean, do: Do|null }[], context: { icon: string, before: string, strong: string, after: string } } | null,
 *   gear: { id: 'workspace', icon: string, label: string, tip: string, isOn: boolean, go: 'workspace'|'main'|null },
 *   screen: MessageScreen | VaultScreen | BlocksScreen, retry: string, list: { before: string, after: string }, brain: Brain, place: string|null }} MemoryView
 *   (every `tip`, and `stateTip`, is the help shown while the pointer rests on that part;
 *   `gear`: the button at the top right, lit in the settings, `go` the page it leads to, null when folding the brain is enough; `settings`: its own pages, which take the place of the tabs, `context` what the one in sight holds for)
 * The library, folded under the title until the person opens it. `drawing`: what memory-look.mjs draws, null while no
 * project is known. `more`: how many of the project's vaults a pile leaves out, and the button to them.
 * @typedef {{ isOpen: boolean, label: string, alt: string, legend: { key: string, text: string }[], caption: string, star: { label: string, tip: string, isOn: boolean }|null, drawing: object|null }} Brain
 */

/** How many recent files a tile shows, until the person chooses. */
export const RECENT_DEFAULTS = Object.freeze({ primary: 10, secondary: 10, family: 10 });
export const RECENT_MOST = 100;
export const isRecentCount = (n) => Number.isInteger(n) && n >= 1 && n <= RECENT_MOST;

/** `primary:30` as a place and a number, or null. */
export function countOf(value) {
  const [, place, digits] = /^(primary|secondary|family):([1-9]\d{0,2})$/.exec(value) ?? [];
  return place && isRecentCount(Number(digits)) ? { place, count: Number(digits) } : null;
}

/** What says in one line what a vault holds. Empty, there is none. */
export const DESCRIPTION_MOST = 200;
export const isDescription = (said) => typeof said === 'string' && said.length <= DESCRIPTION_MOST && said === said.trim() && said === oneLine(said);
/** What a person typed, as a description may be: never cut in the middle of a sign, nor left with a space at its end. */
export const describedAs = (typed) => oneLine(typed).replace(/\s+/g, ' ').trim().slice(0, DESCRIPTION_MOST).replace(/[\ud800-\udbff]$/, '').trim();

/** The AI's answer as a description may be: its first line that says something, without the quotes some put around it; empty when it holds none. */
export function proposedIn(answer) {
  if (typeof answer !== 'string') return '';
  const lines = answer.split(/\r?\n/).map((one) => one.trim()).filter(Boolean);
  // « Here it is: » says nothing of the vault.
  const line = lines.find((one, i) => i === lines.length - 1 || !/:[*_\s]*$/.test(one)) ?? '';
  return describedAs(line.replace(/^["'“”«*_`\s]+|["'“”»*_`\s]+$/g, ''));
}

/** How many page names go to the AI for it, at most (describe-request.mjs). */
export const TITLES_SENT = 60;

/** Which linked vaults the assistant reaches, and how far it may search beyond them: from the narrowest to the widest. */
export const REACHES = Object.freeze(['primary', 'linked']);
export const SEARCHES = Object.freeze(['never', 'ask', 'auto']);

/** The three memories. The workspace's settings are not one: a button opens them. */
export const MEMORY_TABS = Object.freeze(['main', 'secondary', 'family']);

const TIERS = Object.freeze([
  { tier: 'locked', icon: '🔒' },
  { tier: 'soft', icon: '✋' },
  { tier: 'writable', icon: '✏️' },
]);

const TONES = { open: 'ok', closed: 'off', unreachable: 'bad' };
/** The states the lists count one by one; any other is « not checked ». */
const COUNTED = [...Object.keys(TONES), 'disabled', 'incomplete'];

/** One line on screen whatever the text holds: no control, separator or direction character. */
export const oneLine = (text) => String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, ' ');

// Characters nothing is drawn for, but where an emoji is made of them.
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{C}\u2800]/u;
// Those Unicode lists, whole: the unseen parts of any other one change nothing to the eye.
const EMOJI = /\p{RGI_Emoji}/gv;
/** Can a question name it beside others? Another could be drawn the same way (a page shows several spaces as one), and an application may cut a longer one. */
const isPlainName = (name) => name === oneLine(name) && name === name.normalize('NFC') && !/^\s|\s$|\s\s|[^\S ]/.test(name) && !UNSEEN.test(name.replace(EMOJI, '')) && name.length <= NAME_MOST;

/**
 * A name that can be mistaken, written so that no other is written the same:
 * what is not seen of it is spelled, and every letter but the plainest where
 * Unicode has another way to write it.
 */
const spelled = (name) => (isPlainName(name) && !name.includes('\\u{') ? name : name.replace(name === name.normalize('NFC') ? /^ | $|(?<= ) |[^\S ]|[\\\p{M}\p{Default_Ignorable_Code_Point}\p{C}\u2800]/gu : /^ | $|(?<= ) |[^ -~]|\\/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`));

/** A copy a hand or a tool left beside a note: a write, but no note to read. Judged on the file's own name. */
const isBackup = (path) => /\.bak(?:$|[-.~_])/i.test(path.split(/[\\/]/).pop());

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** A name as a reader sorts it: capitals and accents beside the plain letter. */
const nameKey = (path) => path.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const two = (n) => String(n).padStart(2, '0');

/** A date in the reader's own time; its year only when it is not the current one. */
function when(iso, now, t, key = 'memory.when') {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const vars = {
    day: two(d.getDate()), month: two(d.getMonth() + 1), year: d.getFullYear(), time: `${two(d.getHours())}:${two(d.getMinutes())}`,
  };
  return t(d.getFullYear() === new Date(now).getFullYear() ? key : `${key}Year`, vars);
}

const message = (heading, lines, extra = {}) => ({
  kind: 'message', heading, lines: lines.filter(Boolean), tone: 'plain', canRetry: false, ...extra,
});

/** Why there is no project to show, or null when there is one. */
function withoutProject(project, t) {
  switch (project.status) {
    case 'known':
      return null;
    case 'reading':
      return message(t('memory.reading'), []);
    case 'silent':
      return message(t('memory.unknownState'), [t('memory.silent'), project.detail && t('memory.detail', { detail: oneLine(project.detail) })], { tone: 'warning', canRetry: true });
    case 'unread':
      return message(t('memory.unknownState'), [t('memory.unread'), project.detail && t('memory.detail', { detail: oneLine(project.detail) })], { tone: 'warning', canRetry: true });
    case 'blocked':
      return message(t('memory.unknownState'), [
        t('memory.blocked'), project.rule ? t('memory.blockedRule', { rule: oneLine(project.rule) }) : oneLine(project.detail),
      ], { tone: 'warning', canRetry: true });
    case 'unreadable':
      return message(t('memory.unknownState'), [t('memory.unreadable')], { tone: 'warning', canRetry: true });
    case 'no-access':
      return message(t('memory.unknownState'), [t('memory.noAccess'), t('memory.noAccessWhat')], { tone: 'warning' });
    case 'refused':
      return message(t('memory.noProject'), [
        t(project.reason === 'config-unreadable' ? 'memory.configUnreadable' : 'memory.notAllowed'),
      ], { canRetry: true });
    default:
      return message(t('memory.noProject'), [t('memory.noProjectWhy')]);
  }
}

/** The last files of a reading, without the copies left beside a note. */
const latestOf = (recent, most) => (Array.isArray(recent?.files) ? recent.files : [])
  .filter((f) => typeof f?.path === 'string' && f.path !== '' && !isBackup(f.path)).slice(0, most);

/** Whose folder a family file is in: a person's, the common one, or neither. */
function folderOf(path) {
  const [, person, common] = /^wiki\/(?:People\/([^/]+)|(Family))\/./.exec(path.replace(/\\/g, '/')) ?? [];
  return person ? `person:${person}` : common ? 'common' : 'other';
}

/** `most`: how many lines; `who`: only the files of that folder, among those lines. */
function recentOf(recent, now, t, { most = RECENT_DEFAULTS.primary, who = null } = {}) {
  const title = t('memory.recent');
  const nothing = (note) => ({ title, count: null, files: [], note, tip: null, canRetry: recent?.status === 'unreadable' });
  const status = recent?.status ?? 'reading';
  if (status === 'reading') return nothing(t('memory.recent.reading'));
  // Not asked for, and why.
  if (status === 'away') return nothing(t(recent.why));
  if (status !== 'found' && status !== 'short') {
    return nothing(t(status === 'unavailable' ? 'memory.recent.notAllowed' : 'memory.recent.unreadable'));
  }
  const files = latestOf(recent, most).filter((f) => who === null || folderOf(f.path) === who).map((f) => ({ path: oneLine(f.path), when: when(f.at, now, t) }));
  const refused = status === 'short' && recent.rule ? t('memory.recent.shortRefused', { rule: oneLine(recent.rule) }) : null;
  if (files.length === 0) return nothing(refused ?? t(status === 'short' ? 'memory.recent.shortNone' : 'memory.recent.none'));
  return {
    title,
    count: files.length === 1 ? t('memory.recent.one') : t('memory.recent.many', { count: files.length }),
    files,
    note: refused ?? (status === 'short' ? t('memory.recent.short') : null),
    tip: status === 'short' ? null : t('memory.recent.source'),
    canRetry: false,
  };
}

/** What a person must know of this vault before reading its rights. */
function notesOf(project, vault, t) {
  const from = project.inheritedFrom ? oneLine(project.inheritedFrom) : null;
  return [
    vault.exclusive && { text: project.isLive ? t('primary.sessionLocked') : `${t('memory.reach.saved')} ${t('memory.reach.nextStart')}`, tone: 'warning' },
    project.lockedTo && { text: t('primary.routerLocked', { vault: oneLine(project.lockedTo) }), tone: 'warning' },
    project.lockedHidden && { text: t('hidden.locked'), tone: 'warning' },
    project.isLimitSaved && { text: t('memory.reach.comesBack'), tone: 'warning' },
    project.isImported && { text: t('primary.imported'), tone: 'warning' },
    from && { text: t('memory.inherited', { from }), tone: 'plain' },
    vault !== primaryOf(project) && !isPlainName(vault.name) && { text: `${oneLine(vault.name)} : ${t('memory.link.oddName')}`, tone: 'warning' },
  ].filter(Boolean);
}

function stateOf(vault, t) {
  if (vault.state === 'closed') return t('memory.state.closed');
  if (vault.state === 'unreachable') return t('memory.state.unreachable');
  if (vault.state === 'open') return t('memory.state.open');
  if (vault.state === 'disabled') return t('memory.state.disabled');
  if (vault.state === 'incomplete') return t('memory.state.incomplete');
  return t('memory.state.notChecked');
}

export const ENRICHMENTS = Object.freeze(['ClaudeAsk', 'Hybrid', 'off']);

const primaryOf = (project) => project.vaults?.find((v) => v.role === 'primary') ?? null;
/** The vault of this name in the project; without a name, its primary. */
const vaultOf = (project, name) => (name ? project.vaults?.find((v) => v.name === name) ?? null : primaryOf(project));
/** The secondaries the Secondary tab lists: the family vault has a tab of its own, linked or not. */
const secondariesOf = (project) => (project.vaults ?? []).filter((v) => v.role === 'secondary' && !v.family);
const isFamilyPaused = (project, name) => (project.vaults ?? []).some((v) => v.name === name && v.family && v.role === 'secondary' && v.paused);
/** Paused, and the right it would be used with again is not known: the question could not say it. */
const isResumeUnsaid = (vault) => vault?.paused === true && !vault.writeTier;
const familyOf = (project) => (project.vaults ?? []).find((v) => v.family) ?? null;
/** The one vault the assistant is limited to, by the project's own limit or by another lock. */
const limitedTo = (project) => (primaryOf(project)?.exclusive ? primaryOf(project).name : project.lockedTo ?? null);
/**
 * What to say before this vault is out of reach. A router drops a limit to
 * such a vault, and the others open. This session's own router knows its own
 * limit; nobody knows here that of another session of this workspace.
 */
const limitLost = (project, name, t) => (project.isLive && limitedTo(project) === name ? t('memory.ask.limitLost') : t('memory.ask.limitMayGo', { vault: spelled(name) }));
/** Not one the router serves: it drops a limit to such a vault. */
const isOutOfUse = (vault) => vault.isUnlisted === true || vault.state === 'disabled' || vault.state === 'incomplete';
const isWritable = (vault) => vault.writeTier === 'soft' || vault.writeTier === 'writable';

/**
 * The vaults that can take the primary's place now: linked to this project,
 * in use, and that may be written in; and those that could be linked. Read only or paused, that is lifted
 * first, on purpose. A project restricted to its primary has none: changing it
 * would lift the restriction without a word; so would it a saved one, lifted
 * for this session alone. Nor one whose name another could be drawn as: the
 * question may say that it is no longer linked.
 */
export function primaryChoices(project, controls) {
  const primary = primaryOf(project);
  if (!primary || primary.exclusive || project.isLimitSaved || !isPlainName(primary.name)) return [];
  const linked = project.vaults.filter((v) => v.role === 'secondary' && !v.family && !v.paused && !controls?.settled?.includes(v.name)
    && v.writeTier !== 'locked' && v.state !== 'disabled' && v.state !== 'incomplete' && isPlainName(v.name)).map((v) => v.name);
  // Not linked yet, it becomes so by the same press.
  return [...linked, ...(controls?.candidates ?? []).filter((v) => !v.isReadOnly && isPlainName(v.name) && !vaultOf(project, v.name)).map((v) => v.name)];
}

/** The right a vault keeps once it is the primary: its own here, or, not linked yet, the one a link gives. Changing its place widens nothing. */
export const tierAsPrimary = (project, name) => (vaultOf(project, name)?.writeTier === 'writable' ? 'writable' : 'soft');

/** "languages" carries the vault's own value: it can be turned off here, but turning it on asks which languages. */
const NEEDS_A_VALUE = 'languages';

/** Why a vault's conventions cannot be read, or null. */
const SHUT = { closed: 'closed', disabled: 'unread', incomplete: 'unread', unreachable: 'silent' };

/** The longest name moved with others. */
export const NAME_MOST = 200;
/** The most OTHER vaults one press moves. */
export const MORE_MOST = 200;
/** The vaults a change is about, where it may be about several. */
export const namesIn = (change) => [change.value, ...(change.more ?? [])];
const ON_VAULTS = ['add', 'remove', 'primary', 'pause', 'open', 'favourite', 'family-vault', 'open-vault'];
/** The vaults a change names; `primary`: whose it is where it names none. A mode or a convention may be written as a vault is. */
export const vaultsIn = (change, primary) => (ON_VAULTS.includes(change.action) ? [...namesIn(change), ...(change.others ?? [])] : [change.vault ?? primary]).filter(Boolean);
/** What can be turned on or off, several at once: what each becomes. */
export const turnedBy = (change) => [...namesIn(change).map((id) => ({ id, isOn: change.isOn })), ...(change.others ?? []).map((id) => ({ id, isOn: !change.isOn }))];
const TURNED = ['convention', 'hook', 'open-vault'];
/** The figures of a change of `count`, by place. */
export const figuresOf = (change) => Object.fromEntries(namesIn(change).map(countOf).filter(Boolean).map(({ place, count }) => [place, count]));

/** Is this change one the panel offers in this state? What is already so is no change. */
export function isOffered(change, { project, controls, conventions = null }) {
  if (controls?.status !== 'allowed') return false;
  if (TURNED.includes(change?.action) && (change.more ?? change.others) !== undefined) {
    const all = turnedBy(change);
    const { more, others, ...one } = change;
    return all.length > 1 && all.length <= MORE_MOST + 1 && new Set(all.map((c) => c.id)).size === all.length
      && all.every(({ id, isOn }) => isOffered({ ...one, value: id, isOn }, { project, controls, conventions }));
  }
  // Several figures at once, each of another place.
  if (change?.action === 'count' && change.more !== undefined) {
    const all = namesIn(change);
    return all.length > 1 && Object.keys(figuresOf(change)).length === all.length && all.every((value) => isOffered({ action: 'count', value }, { project, controls }));
  }
  // Several at once: each has to be one, and none is there twice.
  if (change?.more !== undefined) {
    const names = namesIn(change);
    return ['add', 'remove'].includes(change.action) && names.length > 1 && names.length <= MORE_MOST + 1 && new Set(names).size === names.length
      && names.every((value) => isOffered({ action: change.action, value }, { project, controls }));
  }
  const primary = primaryOf(project);
  const secondary = secondariesOf(project).find((v) => v.name === change?.value) ?? null;
  // Named beside others, a vault whose name another could be drawn as is not changed: only the primary is told by its place.
  const about = ['rights', 'convention'].includes(change?.action) ? change.vault : change?.action === 'pause' ? change.value : null;
  if (about != null && about !== primary?.name && !isPlainName(String(about))) return false;
  if (change?.action === 'convention') {
    // The vault's own, not the project's: they do not depend on how the project is linked, only on what may be written.
    const one = conventions?.status === 'found' ? conventions.items.find((c) => c.id === change.value) : null;
    const vault = vaultOf(project, change.vault);
    return Boolean(one) && vault !== null && !vault.paused && !isOutOfReach(project, vault) && !SHUT[vault.state] && isWritable(vault)
      && typeof change.isOn === 'boolean' && change.isOn !== one.isOn && !(change.isOn && one.id === NEEDS_A_VALUE);
  }
  if (change?.action === 'enrichment') return controls.enrichment !== null && ENRICHMENTS.includes(change.value) && change.value !== (controls.inForce ?? controls.enrichment);
  if (change?.action === 'favourite') {
    return Array.isArray(controls.favourites) && controls.starrable?.includes(change.value) !== false && typeof change.isOn === 'boolean' && controls.favourites.includes(change.value) !== change.isOn
      && (!change.isOn || vaultOf(project, change.value) !== null && Boolean(change.value) || controls.candidates?.some((v) => v.name === change.value) === true);
  }
  if (change?.action === 'open') return controls.openable?.includes(change.value) === true;
  if (change?.action === 'count') {
    const asked = countOf(change.value);
    return asked !== null && Boolean(controls.counts) && controls.counts[asked.place] !== asked.count;
  }
  if (change?.action === 'describe') return controls.canDescribe === true && vaultOf(project, change.vault) !== null && isDescription(change.value);
  if (change?.action === 'family-tab') {
    // In use, it is always there.
    return typeof controls.hidesFamily === 'boolean' && (change.value === 'hidden' ? !controls.hidesFamily && !familyOf(project) : controls.hidesFamily);
  }
  if (change?.action === 'family') return change.value === 'off' ? familyOf(project) !== null : change.value === 'on' && !controls.isFamilyAhead && controls.family === 'ready' && !familyOf(project);
  if (change?.action === 'family-vault') return !controls.isFamilyAhead && change.value !== controls.familyName && isPlainName(String(change.value)) && controls.familyVaults?.some((v) => v.name === change.value) === true;
  if (change?.action === 'open-vault') {
    const one = controls.openVaults?.vaults.find((v) => v.name === change.value);
    return Boolean(one) && typeof change.isOn === 'boolean' && change.isOn !== one.isOpen && (!change.isOn || (one.isKnown && isPlainName(one.name)));
  }
  if (change?.action === 'hook') {
    const one = controls.hooks?.canChange ? controls.hooks.chosen.find((h) => h.name === change.value) : null;
    return Boolean(one) && !one.isEverywhere && typeof change.isOn === 'boolean' && one.isOn !== change.isOn;
  }
  const isCandidate = controls.candidates?.some((v) => v.name === change?.value) === true;
  // The first one of a project known to have none.
  if (!primary) return change?.action === 'primary' && project.primaryAbsence === 'none' && controls.candidates?.some((v) => v.name === change.value && !v.isReadOnly) === true && isPlainName(change.value);
  if (!controls.links) return false;
  // Any write about a linked vault puts a saved limit back in force at once: it is removed first.
  if (project.isLimitSaved && (['pause', 'remove', 'add'].includes(change?.action) || (change?.action === 'rights' && change.vault !== undefined && change.vault !== primary.name))) return false;
  if (change?.action === 'rights') {
    const vault = vaultOf(project, change.vault);
    return vault !== null && vault.role !== null && TIERS.some((r) => r.tier === change.value) && change.value !== vault.writeTier && !controls.fixed?.includes(vault.name)
      // Whether another setting comes before this one is not known.
      && !(controls.isFixedUnread && vault.role === 'secondary');
  }
  if (change?.action === 'pause' && change.isOn === false && isResumeUnsaid(vaultOf(project, change.value))) return false;
  // The family vault has no line among the secondaries: a pause it kept from there is lifted in its own tab.
  if (change?.action === 'pause' && change.isOn === false && isFamilyPaused(project, change.value)) return true;
  if (change?.action === 'pause') return secondary !== null && typeof change.isOn === 'boolean' && change.isOn !== (secondary.paused === true);
  // Which one is the family's not known, it could be this one.
  // Moved alone or with others, its name has to tell it from any other.
  if (['add', 'remove'].includes(change?.action) && !isPlainName(String(change.value))) return false;
  if (change?.action === 'remove') return secondary !== null && !controls.isFamilyUnread && !controls.settled?.includes(change.value);
  if (change?.action === 'add') return isCandidate;
  if (change?.action === 'reach') return change.value === 'primary' ? !primary.exclusive && !isOutOfUse(primary) : change.value === 'linked' && Boolean(primary.exclusive || project.isLimitSaved);
  if (change?.action === 'search') return SEARCHES.includes(change.value) && Boolean(controls.search) && change.value !== controls.search;
  return change?.action === 'primary' && typeof change.keepOld === 'boolean'
    // The family's too, its own tab keeps it in use: let go here, it would lose the rights set for this project.
    // Only another name of the family's: kept, it would be linked, closed, and out of sight.
    && (change.keepOld ? controls.primaryBeside !== 'never' : !primary.family) && controls.primaryBeside !== undefined && primaryChoices(project, controls).includes(change.value);
}

/**
 * The question to put to the person before this change, or null when it takes
 * something away from the assistant and needs none. It says what will be true
 * afterwards. `t` gives its words in the person's language.
 *
 * @param {PanelChange} change
 * @param {PanelProject} project
 * @param {Words} t
 * @param {{ controls?: PanelControls|null, isShared?: boolean }} [more] `isShared`: the change is asked by the
 *   panel of another application, where a vault linked now is shown at once
 * @returns {{ title: string, lines: string[], yes: string, no: string }|null}
 */
export function questionOf(change, project, t, { controls = null, isShared = false } = {}) {
  const primary = primaryOf(project);
  const vault = change.action === 'rights' || change.action === 'convention' ? vaultOf(project, change.vault) : primary;
  const name = spelled(vault?.name ?? '');
  const value = spelled(String(change.value ?? ''));
  // A quotation mark inside a name is marked, so that no name reads as two.
  const listed = (names) => names.map((one) => t('memory.ask.quoted', { vault: oneLine(one).replace(/[\\«»“”]/g, '\\$&') })).join(', ');
  // A project limited to its primary leaves out every other vault, never the primary itself.
  const isShutOut = (one) => primary?.exclusive === true && one !== primary.name;
  const ask = (title, lines) => ({ title, lines: lines.filter(Boolean), yes: t('memory.ask.yes'), no: t('memory.ask.no') });
  if (change.action === 'rights') {
    const rank = (tier) => TIERS.findIndex((r) => r.tier === tier);
    // Rights nobody gave count as the strictest: anything else is then a widening.
    if (rank(change.value) <= rank(vault.writeTier)) return null;
    return ask(t('memory.ask.rights', { vault: name, mode: t(`mode.${change.value}`) }), [t(`memory.ask.rights.${change.value}`), accessOf(project, vault) !== 'On' && t('memory.rights.whenReached')]);
  }
  // Turned on or off, a convention or a hook: always asked, in both directions and in the same words.
  const turning = (title, lines) => ({ ...ask(title, lines), yes: t(change.isOn ? 'memory.card.turnOn' : 'memory.card.turnOff') });
  const isSeveral = TURNED.includes(change.action) && turnedBy(change).length > 1;
  const sides = (nameOf) => [true, false].map((isOn) => {
    const some = turnedBy(change).filter((c) => c.isOn === isOn).map((c) => t('memory.ask.quoted', { vault: nameOf(c.id) }));
    return some.length > 0 && t(isOn ? 'memory.ask.turnOn' : 'memory.ask.turnOff', { names: some.join(', ') });
  });
  const several = (title, lines) => ({ ...ask(title, lines), yes: t('memory.card.save') });
  if (change.action === 'convention' && isSeveral) {
    return several(t('memory.ask.conventions', { count: turnedBy(change).length, vault: name }), [
      ...sides((id) => conventionName(id, t)), t('memory.ask.conventionsWhat'),
      turnedBy(change).some((c) => c.id === NEEDS_A_VALUE && !c.isOn) && t('memory.conventions.needsValue'),
      vault.writeTier === 'soft' && t('memory.ask.conventionSoft'),
    ]);
  }
  if (change.action === 'convention') {
    return turning(t(change.isOn ? 'memory.ask.conventionOn' : 'memory.ask.conventionOff', { name: conventionName(change.value, t), vault: name }), [
      conventionText(change.value, 'what', t),
      t(change.isOn ? 'memory.ask.conventionOnWhat' : 'memory.ask.conventionOffWhat'),
      !change.isOn && change.value === NEEDS_A_VALUE && t('memory.conventions.needsValue'),
      vault.writeTier === 'soft' && t('memory.ask.conventionSoft'),
    ]);
  }
  if (change.action === 'enrichment') {
    return change.value === 'Hybrid' ? ask(t('memory.ask.hybrid'), [t('memory.ask.hybridWhat'), t('memory.enrich.hint')]) : null;
  }
  switch (change.action) {
    // What takes something away, or only changes the drawing.
    case 'open': case 'count': case 'family-tab': case 'describe': case 'favourite':
      return null;
    case 'pause':
      if (change.isOn) return ask(t('memory.ask.pause', { vault: value }), [t('memory.ask.pauseWhat'), limitLost(project, change.value, t)]);
      return ask(t('memory.ask.resume', { vault: value }), [primary?.exclusive && t('memory.ask.restricted'), isHeldElsewhere(project, change.value) && t('memory.ask.held'), t('memory.ask.resumeWhat', { mode: t(`mode.${vaultOf(project, change.value)?.writeTier}`) })]);
    case 'add':
      if (change.more) {
        const readOnly = namesIn(change).filter((one) => controls?.candidates?.find((v) => v.name === one)?.isReadOnly);
        return ask(t('memory.ask.addMany', { count: namesIn(change).length }), [listed(namesIn(change)),
          primary?.exclusive && t('memory.ask.restrictedMany'), namesIn(change).some((one) => isHeldElsewhere(project, one)) && t('memory.ask.heldMany'),
          readOnly.length < namesIn(change).length && t('memory.ask.addWhatMany'),
          readOnly.length > 0 && t(readOnly.length < namesIn(change).length ? 'memory.ask.addReadOnlySome' : 'memory.ask.addReadOnlyMany', { vaults: listed(readOnly) }), isShared && t('memory.ask.addSharedMany')]);
      }
      return ask(t('memory.ask.add', { vault: value }), [
        primary?.exclusive && t('memory.ask.restricted'), isHeldElsewhere(project, change.value) && t('memory.ask.held'),
        t(controls?.candidates?.find((v) => v.name === change.value)?.isReadOnly ? 'memory.ask.addReadOnly' : 'memory.ask.addWhat'), isShared && t('memory.ask.addShared')]);
    case 'remove':
      if (change.more) {
        const held = namesIn(change).find((one) => project.isLive && limitedTo(project) === one);
        return ask(t('memory.ask.removeMany', { count: namesIn(change).length }), [listed(namesIn(change)), t('memory.ask.removeWhatMany'), primary?.exclusive && t('memory.ask.restrictedMany'), t('memory.ask.removeReachMany'),
          held === undefined ? t('memory.ask.limitMayGoMany') : t('memory.ask.limitLostMany', { vault: spelled(held) })]);
      }
      return ask(t('memory.ask.remove', { vault: value }), [t('memory.ask.removeWhat'), primary?.exclusive && t('memory.ask.restricted'), t('memory.ask.removeReach'), limitLost(project, change.value, t)]);
    case 'reach':
      return change.value === 'primary' ? null : project.isLimitSaved ? ask(t('memory.ask.reachSaved'), [t('memory.ask.reachSavedWhat'), t('memory.ask.reachOthers')]) : ask(t('memory.ask.reach'), [t('memory.ask.reachWhat'), t('memory.ask.reachOthers'), !project.isLive && t('memory.reach.nextStart')]);
    case 'search':
      // Not knowing how far it goes today counts as not at all.
      return SEARCHES.indexOf(change.value) <= SEARCHES.indexOf(controls?.search) ? null
        : ask(t(`memory.ask.search.${change.value}`), [t(`memory.search.${change.value}`)]);
    case 'family':
      if (change.value === 'off') return ask(t('memory.ask.familyOff'), [limitLost(project, familyOf(project)?.name, t)]);
      return ask(t('memory.ask.family'), [isShutOut(controls?.familyName) && t('memory.ask.restricted'), isHeldElsewhere(project, controls?.familyName) && t('memory.ask.held'), t('memory.ask.familyWhat'), controls?.isFamilyOff && t('memory.ask.familyOption')]);
    case 'family-vault':
      return { ...ask(t('memory.ask.familyVault', { vault: value }), [
        t('memory.ask.familyVaultHere'), (controls?.familyVaults?.find((v) => v.name === change.value)?.isPaused ?? vaultOf(project, change.value)?.paused) && [t('memory.ask.familyVaultPaused'), t(!controls?.links ? 'memory.ask.familyVaultAway' : project.isLimitSaved ? 'memory.ask.familyVaultLimit' : 'memory.ask.familyVaultResume')].join(' '), (isShutOut(change.value) || controls?.isLimitUnseen) && t('memory.ask.restricted'), isHeldElsewhere(project, change.value) && t('memory.ask.held'),
        // The switch of a family vault that was in use: without one, nobody has turned anything off.
        controls?.familyName && controls.isFamilyOff && t('memory.ask.familyVaultOption'),
        t('memory.ask.familyVaultWhat'), t('memory.ask.familyVaultReach'),
        // Under any of its names, those this question cannot know included.
        controls?.openVaults?.vaults.some((v) => v.isOpen) && t('memory.ask.familyVaultClosed'),
        // Where that list does not count, every ordinary vault is reached: what closes here opens again with the next choice.
        controls?.openVaults?.isAll && t('memory.ask.familyVaultReopens'),
        limitLost(project, change.value, t),
        ...(controls?.familyName ? [t('memory.ask.familyVaultReset'), t('memory.ask.familyVaultFormer', { vault: spelled(controls.familyName) })] : []),
        t('memory.ask.familyVaultPanels')]), yes: t('memory.ask.familyVaultYes'), other: t('memory.ask.familyVaultOther') };
    case 'open-vault':
      if (isSeveral) return several(t('memory.ask.openVaults', { count: turnedBy(change).length }), [...sides(spelled), turnedBy(change).some((c) => c.isOn) && t('memory.ask.openVaultWhat')]);
      return change.isOn ? ask(t('memory.ask.openVault', { vault: value }), [t('memory.ask.openVaultWhat')]) : null;
    case 'hook': {
      if (isSeveral) {
        const on = turnedBy(change).filter((c) => c.isOn).map((c) => c.id);
        return several(t('memory.ask.hooks', { count: turnedBy(change).length }), [
          ...sides((id) => t(`hook.${id}.name`)), ...on.filter((id) => WARNING_HOOKS.includes(id)).map((id) => t('memory.ask.hookWarns', { hook: t(`hook.${id}.name`), warning: t(`hook.${id}.warning`) })), t('memory.ask.hookScope')]);
      }
      const writes = WRITING_HOOKS.includes(change.value);
      return turning(t(change.isOn ? 'memory.ask.hook' : 'memory.ask.hookOff', { hook: t(`hook.${change.value}.name`) }), [
        t(`hook.${change.value}`),
        // Who else can read, what it costs: said before it is turned on, never in the folded help alone.
        change.isOn && WARNING_HOOKS.includes(change.value) && t(`hook.${change.value}.warning`),
        change.isOn && writes && t('memory.ask.hookWhat'),
        !change.isOn && writes && t('memory.ask.hookKept'),
        t('memory.ask.hookScope'),
      ]);
    }
    default:
  }
  return ask(t('memory.ask.primary', { vault: value }), [
    isHeldElsewhere(project, change.value) && t('memory.ask.held'),
    t(tierAsPrimary(project, change.value) === 'soft' ? 'memory.ask.primarySoft' : 'memory.ask.primaryWhat', { vault: value }),
    isShared && primary && !vaultOf(project, change.value) && t('memory.ask.addShared'),
    primary && (change.keepOld ? t(primary.writeTier === 'locked' ? 'memory.ask.primaryKeptLocked' : KEPT_BESIDE[controls?.primaryBeside ?? 'soft'], { vault: name }) : t('memory.ask.primaryLeft', { vault: name })),
    // Not linked, nothing kept for this project holds it back any more.
    primary && !change.keepOld && t('memory.ask.removeReach'),
    primary && !change.keepOld && limitLost(project, primary.name, t),
  ]);
}

/** The rights of the former primary, once a secondary. */
const KEPT_BESIDE = Object.freeze({ soft: 'memory.ask.primaryKept', locked: 'memory.ask.primaryKeptReadOnly', writable: 'memory.ask.primaryKeptWritable' });

/**
 * Is this change asked about in a step of its own? Not where the page that
 * offers it says what it does and has its own button to confirm it. The family
 * vault's switch is one, unless more has to be known than what its line says.
 * @param {PanelChange} change @param {PanelProject} project @param {PanelControls|null} [controls]
 */
export function isAskedApart(change, project, controls = null) {
  if (['rights', 'enrichment', ...TURNED].includes(change.action) || (change.action === 'primary' && primaryOf(project) !== null)) return false;
  if (change.action !== 'family') return true;
  const family = familyOf(project)?.name;
  if (change.value === 'off') return project.isLive && family !== undefined && limitedTo(project) === family;
  return primaryOf(project)?.exclusive === true || isHeldElsewhere(project, controls?.familyName) || controls?.isFamilyOff === true;
}

/** What a yes sends: choosing the family's vault turns it on here too, unless the other yes was pressed. */
export const agreedTo = (change, isOther) => (change.action === 'family-vault' && !isOther ? { ...change, isActive: true } : change);

/** The automations that write by themselves in the vault. */
const WRITING_HOOKS = Object.freeze(['session-auto-journal', 'wiki-autocommit']);
/** Those with something to know before they are turned on. */
const WARNING_HOOKS = Object.freeze(['session-auto-journal', 'wiki-autocommit', 'wiki-query-first-nudge']);

/** A text of this convention, or null for one these texts do not know yet (a newer router's). */
const conventionText = (id, part, t) => {
  const key = `convention.${id}.${part}`;
  const text = t(key);
  return text === key ? null : text;
};
/** Without a text of its own, in words: « reading-order » reads « Reading order ». */
const inWords = (id) => { const words = oneLine(id).replace(/[-_]+/g, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
const conventionName = (id, t) => conventionText(id, 'name', t) ?? inWords(id);

/** In force in every vault, chosen by nobody: said at the head of the table (`PAGE_SUMMARY_ID` in page-summary.mjs). */
const ALWAYS_ON = ['page-summary'];

/** How many lines a page holds at least, where the room is short, and at most. */
const CARDS_LEAST = 2;
const CARDS_MOST = 6;
/** How many page numbers the bar shows, around the one in sight: more would push it out of a narrow panel. */
const STEPS_MOST = 5;

/** The drafts with another one of `of`; `from`: what was saved of each when it was typed. */
function keptIn(drafts, of, draft, from = drafts[`from:${of}`]) {
  const { [of]: _before, [`from:${of}`]: _from, ...others } = drafts;
  const bases = Object.fromEntries(Object.entries(from ?? {}).filter(([id]) => Object.hasOwn(draft, id)));
  return { ...others, ...(Object.keys(draft).length > 0 ? { [of]: draft } : {}), ...(Object.keys(bases).length > 0 ? { [`from:${of}`]: bases } : {}) };
}

/** What a switch, a saved page or a word searched for changes of what the person is doing, or null where this asks for something else. */
export function after(doing, what) {
  const now = doing ?? {};
  if ('look' in what) return { ...now, ...what.look, ended: null, detail: null };
  const kept = (of, draft, from) => keptIn(now.drafts ?? {}, of, draft, from);
  if ('turn' in what) {
    const { [what.turn]: _was, ...draft } = now.drafts?.[what.of] ?? {};
    return { ...now, ended: null, detail: null, drafts: kept(what.of, what.isOn === what.isSaved ? draft : { ...draft, [what.turn]: what.isOn }) };
  }
  if ('draft' in what) {
    const drafts = kept(what.of, what.draft ?? {}, what.from);
    return what.isLeft ? { drafts } : { ...now, ended: what.draft ? null : 'undone', detail: null, drafts };
  }
  if ('fill' in what) {
    const { [what.fill]: _was, ...draft } = now.drafts?.[what.of] ?? {};
    return { ...now, ended: null, detail: null, drafts: kept(what.of, what.said === what.saved ? draft : { ...draft, [what.fill]: what.said }, { ...now.drafts?.[`from:${what.of}`], [what.fill]: what.saved }) };
  }
  return null;
}
/** Another page put on screen: what is not saved stays. */
export const shownAfter = (doing, show) => ({ ...show, ...(doing?.drafts ? { drafts: doing.drafts } : {}) });
/** Saved, this is no draft any more; what was turned meanwhile stays one. `sent`: the drafts as they were then: what another window had already done is none either, or it would be done again. */
export function savedFrom(drafts, change, primary, sent = {}) {
  if (![...TURNED, 'count'].includes(change.action) || !drafts) return drafts;
  const of = { hook: 'hooks', 'open-vault': 'open', count: 'counts' }[change.action] ?? draftOf(change.vault ?? primary);
  const left = { ...drafts[of] };
  if (change.action === 'count') for (const [place, count] of Object.entries(figuresOf(change))) if (Number(left[place]) === count) delete left[place];
  if (change.action !== 'count') for (const { id, isOn } of turnedBy(change)) if (left[id] === isOn) delete left[id];
  for (const [id, was] of Object.entries(sent?.[of] ?? {})) if (left[id] === was) delete left[id];
  return keptIn(drafts, of, left);
}
/** The drafts once `of` is read again: what is already so is a draft no more, or it would be done again after another window undid it. `isOn`: as it is, by id. */
export function unsettled(drafts, of, isOn) {
  if (!drafts?.[of]) return drafts;
  return keptIn(drafts, of, Object.fromEntries(Object.entries(drafts[of]).filter(([id, wanted]) => isOn(id) !== wanted)));
}
/** The drafts once the values saved of `of` are read again: one typed over a value changed elsewhere since is no draft any more, even if that value comes back. */
export function unmoved(drafts, of, saved) {
  const from = drafts?.[`from:${of}`];
  if (!from) return drafts;
  return keptIn(drafts, of, Object.fromEntries(Object.entries(drafts[of] ?? {}).filter(([id]) => from[id] === undefined || from[id] === String(saved?.[id]))));
}
/** Which names now stand for another vault than the last time they were read. `stood`, kept by the panel: one taken out stays in it, its name may be given to another one. */
export function replacedIn(stood, marks) {
  const replaced = marks.filter(([name, mark]) => (stood.get(name) ?? mark) !== mark).map(([name]) => name);
  for (const [name, mark] of marks) stood.set(name, mark);
  return replaced;
}
/** What was ticked or typed about those vaults is dropped, and the page open on one closes: it was about the vault that bore the name. The rest stays. */
export function withoutVaults(doing, names, primary) {
  if (!doing || names.length === 0) return doing;
  const isOn = names.includes(doing.vault ?? (OF_THE_PRIMARY_PAGES.includes(doing.page) ? primary : null));
  const drafts = Object.entries(doing.drafts ?? {}).filter(([of]) => !names.some((name) => [`conventions:${name}`, `from:conventions:${name}`].includes(of)))
    .map(([of, draft]) => [of, ['open', 'from:open'].includes(of) ? Object.fromEntries(Object.entries(draft).filter(([name]) => !names.includes(name))) : draft]);
  return {
    ...doing,
    pick: names.includes(doing.pick) ? null : doing.pick,
    picks: Object.fromEntries(Object.entries(doing.picks ?? {}).map(([side, ticks]) => [side, ticks.filter((name) => !names.includes(name))])),
    drafts: Object.fromEntries(drafts),
    typed: names.includes(doing.typed?.vault) ? null : doing.typed,
    ...(isOn ? { page: null, vault: null, tier: null } : {}),
  };
}
/** The pages that are the primary's where they name no vault. */
const OF_THE_PRIMARY_PAGES = ['conventions', 'rights', 'describe'];
/** One change for all that was turned: what goes the same way as the first one, and the other way. */
function turnedInto(kind, turned) {
  const [head, ...rest] = turned;
  const ids = (isSame) => rest.filter((one) => (one.isOn === head.isOn) === isSame).map((one) => one.id);
  return head && { ...kind, value: head.id, isOn: head.isOn, ...(ids(true).length > 0 ? { more: ids(true) } : {}), ...(ids(false).length > 0 ? { others: ids(false) } : {}) };
}
/** What is drafted of `id`: a vault may be called as what every object has. */
const turnedIn = (draft, id) => (Object.hasOwn(draft, id) ? draft[id] : undefined);
/** Whose conventions a draft is about. */
const draftOf = (vault) => `conventions:${vault}`;

/**
 * What can be turned on or off, one line each: the same for the conventions of a vault and the hooks of a workspace.
 * `base`: the page they are on, as `show` puts it on screen; `change`: what each one's own change is, without its value;
 * `first`: whether each is on at first, null for one that is left as it is; `canTurn`: may it be turned so?
 * @returns {CardSet}
 */
function cardSet(id, items, base, { of, change: kind, canTurn, doing, t }) {
  const draft = doing.drafts?.[of] ?? {};
  const isFree = (one) => !one.isAlways && canTurn(one.id, !one.isSaved);
  const rows = items.map((one) => ({ ...one, isOn: isFree(one) ? turnedIn(draft, one.id) ?? one.isSaved : one.isSaved }));
  const turned = rows.filter((one) => one.isOn !== one.isSaved);
  const change = turnedInto(kind, turned);
  const isSettings = id === 'hooks';
  const isOther = (one) => one.first !== null && !one.isAlways && one.isOn !== one.first;
  const resettable = rows.filter((one) => isOther(one) && isFree(one));
  return {
    id, at: doing.card?.id ?? null, page: t('memory.card.page', { n: '{n}', total: '{total}' }), before: t('memory.card.before'), after: t('memory.card.after'), more: t('memory.card.more'),
    range: t(`memory.${id}.range`, { from: '{from}', to: '{to}', total: '{total}' }),
    rangeOne: t(`memory.${id}.rangeOne`, { from: '{from}', total: '{total}' }),
    isDirty: turned.length > 0, isCustom: rows.some(isOther),
    status: !isSettings ? null : turned.length > 0 ? plural('memory.hooks.pending', turned.length, t) : null,
    reset: isSettings || resettable.length === 0 ? null : act('cards-reset', t('memory.card.reset'), { draft: Object.fromEntries(rows.flatMap((one) => {
      const isOn = resettable.includes(one) ? one.first : one.isOn;
      return isOn === one.isSaved ? [] : [[one.id, isOn]];
    })), of, isLeft: false }),
    cancel: change ? act('cards-cancel', t('memory.ask.no'), { draft: null, of, isLeft: !isSettings }) : null,
    save: change ? act('cards-save', t(isSettings ? 'memory.save' : 'memory.card.save'), { change }, { look: 'main' }) : null,
    cards: rows.map(({ isSaved, first, more, example, guide, warning = null, said = null, ...one }) => {
      const isOpen = doing.card?.isOpen === true && doing.card.id === one.id;
      return {
        ...one, said,
        state: said ?? t(one.isOn ? 'memory.card.on' : 'memory.card.off'),
        // Who else can read, what it costs: said as soon as it is turned on, before it is saved.
        note: one.isOn && !isSaved && warning ? warning : one.note, room: warning ?? one.note,
        turn: isFree({ ...one, isSaved }) ? { ...act(`turn-${one.id}`, t(one.isOn ? 'memory.card.turnOff' : 'memory.card.turnOn'), { turn: one.id, isOn: !one.isOn, isSaved, of }), name: t(one.isOn ? 'memory.conventions.turnOff' : 'memory.conventions.turnOn', { name: one.name }) } : null,
        hasWords: Boolean(more || example),
        fold: more || guide ? { ...act(`fold-${one.id}`, t(isOpen ? 'memory.card.less' : 'memory.card.more'), { show: { ...base, card: { id: one.id, isOpen: !isOpen } } }), name: `${t(isOpen ? 'memory.card.less' : 'memory.card.more')} : ${one.name}` } : null,
        help: isOpen ? { text: more, example: example && { label: t('memory.card.example'), text: example }, guide: guide && { ...act(`guide-${one.id}`, t('memory.card.guide'), { link: guide }), name: `${t('memory.card.guide')} : ${one.name}` } } : null,
      };
    }),
  };
}

/**
 * The page of cards in sight, of these `pages`: the one that holds the card in use; and the bar to the others.
 * `step` changes the card alone: what was said stays, or its room would hold another card and the page would not be the next one.
 * @param {CardSet} set
 * @param {string[][]} pages the ids of their cards
 * @param {number} [most] the most numbers the bar has room for
 * @returns {{ cards: Card[], bar: CardStep[], range: string, total: number }}
 */
export function cardsInSight(set, pages, most = STEPS_MOST) {
  const total = pages.length;
  const shown = Math.max(0, pages.findIndex((ids) => ids.includes(set.at)));
  const to = (n, id, label, name) => ({ id: `cards-${id}`, label, name, isChosen: id === String(n + 1) && n === shown,
    do: n < 0 || n >= total || n === shown ? null : { step: { id: pages[n][0], isOpen: false } } });
  const from = Math.max(0, Math.min(shown - Math.floor(most / 2), total - most));
  const before = pages.slice(0, shown).flat().length;
  return {
    total,
    cards: set.cards.filter((card) => pages[shown]?.includes(card.id)),
    range: (pages[shown]?.length === 1 ? set.rangeOne : set.range).replace('{from}', String(before + 1)).replace('{to}', String(before + (pages[shown]?.length ?? 0))).replace('{total}', String(set.cards.length)),
    bar: total < 2 ? [] : [
      to(shown - 1, 'before', '‹', set.before),
      ...Array.from({ length: Math.min(most, total) }, (_, i) => from + i).map((n) => to(n, String(n + 1), String(n + 1), set.page.replace('{n}', String(n + 1)).replace('{total}', String(total)))),
      to(shown + 1, 'after', '›', set.after),
    ],
  };
}

/**
 * The same in the room there is, so that the bar stays in sight: each page holds as many as fit there folded, two at least, six at most.
 * The pages are made for `pageRoom`, the room there is while nothing is said: what is said or unfolded leaves
 * every card on its page. Where the others have too little room left, as few as needed keep their name alone (`slim`): the
 * lowest first, so that the one in use stays where it was pressed. Then that one has the page for itself.
 * @param {CardSet} set
 * @param {number} room
 * @param {(card: Card, isSlim: boolean) => number} sizeOf what a card takes, with the blank after it
 * @param {number} [pageRoom]
 * @param {number} [most] the most numbers the bar has room for
 */
export function cardsThatFit(set, room, sizeOf, pageRoom = room, most = undefined) {
  /** @type {string[][]} */
  const pages = [];
  let left = 0;
  for (const card of set.cards) {
    // As it is folded, whatever it shows now: pressed, it stays on its page.
    const size = sizeOf({ ...card, help: null, note: card.room, fold: card.fold && { ...card.fold, label: set.more } }, false);
    const page = pages.at(-1);
    if (page && (page.length < CARDS_LEAST || (size <= left && page.length < CARDS_MOST))) { page.push(card.id); left -= size; } else { pages.push([card.id]); left = pageRoom - size; }
  }
  const { cards, bar, range, total } = cardsInSight(set, pages, most);
  const used = Math.max(0, cards.findIndex((card) => card.id === set.at));
  const isUsed = Boolean(cards[used]?.help);
  /** @type {string[]} */
  const slim = [];
  let over = cards.reduce((sum, card) => sum + sizeOf(card, false), 0) - room;
  // Nothing takes their room: two folded cards are the least, and stay whole.
  if (!isUsed && room >= pageRoom) return { cards, bar, range, total, slim };
  for (const card of [...cards.slice(used + 1).reverse(), ...cards.slice(0, used)]) {
    if (over <= 0) break;
    // With nothing to unfold, its name alone would leave no way back to its button.
    if (!card.fold) continue;
    slim.push(card.id);
    over -= sizeOf(card, false) - sizeOf(card, true);
  }
  if (over <= 0) return { cards, bar, range, total, slim };
  return isUsed ? { cards: [cards[used]], bar, range, total, slim: [] } : { cards, bar, range, total, slim };
}

/** What a new vault's conventions are at first: those the router recommends, but the one that needs a value (RECOMMENDED_CONVENTION_IDS, conventions-audit.mjs). */
export const FIRST_CONVENTIONS = Object.freeze(['roadmap-discipline', 'default-vault-health-check', 'wiki-query-first', 'path-disambiguation', 'source-type', 'heading-hierarchy', 'auto-enrichment']);
/** The order they are shown in, that of the approved mockup: what every page needs first. One the router adds later comes after them, by its name. */
export const CONVENTION_ORDER = Object.freeze(['page-summary', 'path-disambiguation', 'wiki-query-first', 'description-frontmatter', 'auto-enrichment', 'log-discipline', 'default-vault-health-check',
  'claim-citations', 'heading-hierarchy', 'languages', 'family-routing', 'source-type', 'temporal-validity', 'prompt-status', 'roadmap-discipline']);
const rankOf = (id) => (CONVENTION_ORDER.includes(id) ? CONVENTION_ORDER.indexOf(id) : CONVENTION_ORDER.length);
/** Left as they are by going back to the first ones: one holds the vault's own value, the other is the family vault's. */
const LEFT_AS_THEY_ARE = [NEEDS_A_VALUE, 'family-routing'];

/** The vault's conventions as lines to turn on or off. */
function conventionCards(project, vault, controls, conventions, doing, t) {
  const of = vault.role === 'primary' ? {} : { vault: vault.name };
  const rowFor = ({ id, isOn }) => {
    const isAlways = ALWAYS_ON.includes(id);
    return {
      id, name: conventionName(id, t), what: conventionText(id, 'what', t) ?? t('memory.conventions.unknown'), isSaved: isOn, isAlways, said: isAlways ? t('memory.card.always') : null,
      first: isAlways || LEFT_AS_THEY_ARE.includes(id) ? null : FIRST_CONVENTIONS.includes(id),
      note: id === NEEDS_A_VALUE ? t('memory.conventions.needsValue') : null,
      more: conventionText(id, 'more', t), example: conventionText(id, 'example', t),
      // One named as no page of the guide is: no address to send anyone to.
      guide: conventions.guides && /^[a-z0-9-]+$/.test(id) ? `${conventions.guides}${t('memory.conventions.guide', { id })}` : null,
    };
  };
  const kind = { action: 'convention', ...of };
  return cardSet('conventions', [...ALWAYS_ON.map((id) => rowFor({ id, isOn: true })), ...conventions.items.map(rowFor).sort((a, b) => rankOf(a.id) - rankOf(b.id) || order(nameKey(a.name), nameKey(b.name)) || order(a.id, b.id))],
    { page: 'conventions', vault: of.vault ?? null },
    { of: draftOf(vault.name), change: kind, canTurn: (id, isOn) => isOffered({ ...kind, value: id, isOn }, { project, controls, conventions }), doing, t });
}
const countOfCards = (set, t) => t(set.id === 'hooks' ? 'memory.workspace.hooksCount' : 'memory.conventions.count', { on: set.cards.filter((c) => c.isOn).length, total: set.cards.length });

/** The vault's conventions, one line each, or why there is none to show. */
function conventionsPage(project, vault, controls, conventions, doing, t, now) {
  const page = {
    kind: 'conventions', vault: vault.role === 'primary' ? null : vault.name, title: t('memory.conventions.title'), back: act('back', t('memory.card.back'), { show: {} }),
    scope: [t('memory.conventions.scope'), t('memory.conventions.scopeAll'), t('memory.conventions.scopeUsing'), oneLine(vault.name)],
    count: null, read: null, note: null, open: null, canRetry: false, cards: null,
  };
  if (!conventions) return page;
  const shut = SHUT[vault.state];
  if (shut) {
    return { ...page, note: { text: t(`memory.conventions.${shut}`), tone: 'warning' }, open: shut === 'closed' && conventions.canOpen ? t('memory.conventions.open') : null };
  }
  if (conventions.status === 'reading') return { ...page, note: { text: t('config.conventions.reading'), tone: 'plain' } };
  if (conventions.status === 'not-allowed') return { ...page, note: { text: t('memory.conventions.notAllowedHere'), tone: 'plain' } };
  if (conventions.status === 'elsewhere') return { ...page, note: { text: t('memory.conventions.elsewhere'), tone: 'plain' }, canRetry: true };
  if (conventions.status === 'silent') return { ...page, note: { text: t('memory.conventions.silent'), tone: 'warning' }, canRetry: true };
  if (conventions.status !== 'found') {
    return { ...page, note: { text: conventions.detail ? oneLine(conventions.detail) : t('memory.conventions.unread'), tone: 'warning' }, canRetry: true };
  }
  const cards = conventionCards(project, vault, controls, conventions, doing, t);
  return {
    ...page, cards, count: countOfCards(cards, t), read: conventions.at ? t('memory.conventions.readAt', { when: when(conventions.at, now, t, 'memory.at') }) : null,
    note: isWritable(vault) ? null : { text: t(vault.writeTier === 'locked' ? 'memory.conventions.readOnly' : 'memory.conventions.unknownRights'), tone: 'plain' },
  };
}

/** The way to them at the tile's foot, with how many are on where that is known for this very vault. */
function conventionsDoor(project, vault, controls, conventions, doing, t) {
  const isRead = vault.role === 'primary' && !doing.vault && conventions?.status === 'found' && !SHUT[vault.state];
  const cards = isRead ? conventionCards(project, vault, controls, conventions, doing, t) : null;
  return {
    label: t('memory.door.conventions'), tip: t('memory.tip.conventions'), count: cards && countOfCards(cards, t),
    isDraft: cards?.isDirty === true,
    state: cards?.isDirty ? t('memory.conventions.unsaved') : cards?.isCustom ? t('memory.conventions.custom') : null,
    do: { conventions: vault.role === 'primary' ? null : vault.name },
  };
}

/** How many vaults a page of the picker shows, where the application has room for them. */
const PICKS = 6;
/** As it is searched: no accent, no capital, and the signs between words as blanks. */
const searched = (words) => nameKey(oneLine(words)).replace(/[-_./]+/g, ' ');

/** The vaults that can take the primary's place, and what choosing one does. */
function primaryPage(project, controls, doing, t, picks) {
  const primary = primaryOf(project);
  const look = (what) => ({ look: what });
  // Another list begins at its first page, with nothing ticked.
  const narrowed = (what) => look({ list: 0, pick: null, ...what });
  const possible = controls.links ? primaryChoices(project, controls) : [];
  const isUnread = possible.length > 0 && controls.primaryBeside === undefined;
  const first = doing.first ?? controls.favourites ?? [];
  const all = (isUnread ? [] : possible).map((name) => {
    const linked = vaultOf(project, name);
    const { kind, server = null } = linked ?? controls.candidates.find((v) => v.name === name);
    const isRemote = kind === 'remote';
    const tier = tierAsPrimary(project, name);
    return { name, isRemote, tier, isLinked: linked !== null, server, isStarred: controls.favourites?.includes(name) === true, key: searched(`${name} ${server ?? ''}`) };
  }).sort((a, b) => Number(first.includes(b.name)) - Number(first.includes(a.name)) || order(nameKey(a.name), nameKey(b.name)) || order(a.name, b.name));
  const words = searched(String(doing.find ?? '')).split(' ').filter(Boolean);
  const found = all.filter((v) => words.every((word) => v.key.includes(word)));
  const isIn = (v, place) => place === null || v.isRemote === (place === 'remote');
  const place = ['local', 'remote'].includes(doing.place) ? doing.place : null;
  const isStarred = doing.isStarred === true && controls.favourites !== undefined;
  const shown = found.filter((v) => isIn(v, place) && (!isStarred || v.isStarred));
  const last = Math.max(0, Math.ceil(shown.length / picks) - 1);
  const list = Math.min(last, Math.max(0, doing.list ?? 0));
  const rows = shown.slice(list * picks, (list + 1) * picks);
  const chosen = rows.find((v) => v.name === doing.pick) ?? null;
  const isOther = controls.primaryBeside === 'never';
  const isFixed = isOther || primary.family === true;
  const keepOld = !isOther && (primary.family === true || doing.keepOld !== false);
  const change = chosen && { action: 'primary', value: chosen.name, keepOld };
  const turn = (to, id, key) => (to < 0 || to > last ? null : act(id, t(key), look({ list: to, pick: null })));
  return {
    kind: 'primary', title: t('memory.primary.title'), back: act('back', t('memory.card.back'), { show: {} }), close: act('pick-close', t('memory.primary.close'), { show: {} }),
    find: all.length === 0 ? null : {
      // Where no server is told, none can be searched for.
      ...(all.some((v) => v.server) ? { label: t('memory.primary.find'), short: t('memory.primary.findShort') } : { label: t('memory.primary.findName'), short: t('memory.primary.findName') }), clear: t('memory.primary.clear'), value: doing.find ?? '', send: t('add.filter') },
    places: all.length === 0 ? [] : [null, 'local', 'remote'].map((id) => ({
      id: id ?? 'all', label: t(`memory.primary.place.${id ?? 'all'}`, { count: found.filter((v) => isIn(v, id) && (!isStarred || v.isStarred)).length }), isChosen: id === place, do: narrowed({ place: id }),
    })),
    star: all.length === 0 || controls.favourites === undefined ? null : { label: t('memory.primary.favourites', { count: found.filter((v) => isIn(v, place) && v.isStarred).length }), isOn: isStarred, do: narrowed({ isStarred: !isStarred }) },
    label: t('memory.primary.label'),
    rows: rows.map((v) => {
      const starring = { action: 'favourite', value: v.name, isOn: !v.isStarred };
      return {
        name: v.name, label: oneLine(v.name), isRemote: v.isRemote, tier: v.tier, right: t(`memory.primary.right.${v.tier}`), isPicked: v === chosen, do: look({ pick: v.name }),
        where: [t(v.isRemote ? 'memory.primary.remote' : 'memory.primary.local'), v.isRemote ? v.server && oneLine(v.server) : t('memory.primary.thisMachine'), v.isLinked && t('memory.primary.secondary')].filter(Boolean).join(' · '),
        star: { label: t(v.isStarred ? 'memory.primary.unstar' : 'memory.primary.star', { vault: oneLine(v.name) }), isOn: v.isStarred, do: isOffered(starring, { project, controls }) ? { change: starring } : null },
      };
    }),
    none: all.length > 0 && shown.length === 0 ? { text: t('memory.primary.noMatch'), all: act('pick-all', t('memory.primary.showAll'), narrowed({ find: '', place: null, isStarred: false })) } : null,
    range: all.length === 0 ? null : shown.length === 0 ? t('memory.primary.noResult') : t(shown.length === 1 ? 'memory.primary.rangeOne' : 'memory.primary.range', { from: list * picks + 1, to: list * picks + rows.length, total: shown.length }),
    page: shown.length === 0 ? null : t('memory.card.page', { n: list + 1, total: last + 1 }),
    before: turn(list - 1, 'pick-before', 'memory.card.before'), after: turn(list + 1, 'pick-after', 'memory.card.after'),
    picked: chosen && {
      text: t('memory.primary.new'), name: [oneLine(chosen.name), chosen.server && `(${oneLine(chosen.server)})`].filter(Boolean).join(' '),
      keep: { label: t(isOther ? 'memory.primary.keepNot' : primary.family ? 'memory.primary.keepFamily' : 'memory.primary.keep', { vault: oneLine(primary.name) }), isOn: keepOld, do: isFixed ? null : look({ keepOld: !keepOld }) },
      // All that the press does, said before it: there is no other question.
      lines: questionOf(change, project, t, { controls }).lines,
    },
    missing: all.length === 0 ? null : { label: t('memory.primary.missing'), text: t('memory.primary.note'), isOpen: doing.isMissing === true, do: look({ isMissing: doing.isMissing !== true }) },
    note: all.length > 0 ? null : controls.links && !isPlainName(primary.name) ? `${oneLine(primary.name)} : ${t('memory.link.oddName')}` : t(!controls.links ? 'memory.links.elsewhere' : isUnread ? 'memory.primary.fixedUnread' : primary.exclusive ? 'memory.primary.exclusive' : project.isLimitSaved ? 'memory.primary.limitSaved' : 'memory.primary.none'),
    confirm: all.length === 0 ? null : act('pick-confirm', t(chosen ? 'memory.primary.confirm' : 'memory.primary.pick'), change && isOffered(change, { project, controls }) ? { change } : look({}), { look: 'main', isOff: !change || !isOffered(change, { project, controls }) }),
  };
}

/** The page open inside the tile, in place of the last files. */
function pageOf(project, vault, controls, conventions, doing, t, now, picks) {
  const question = askedOf(project, controls, conventions, doing, t);
  if (question) return question;
  if (doing.page === 'primary' && vault.role === 'primary') return primaryPage(project, controls, doing, t, picks);
  return isConventionsOf(project, doing, vault) ? conventionsPage(project, vault, controls, conventions, doing, t, now) : null;
}

/** Is the page of the conventions open, and open for this vault? Another tab may be in sight by now. */
const isConventionsOf = (project, doing, vault) => !isOutOfReach(project, vault) && doing.page === 'conventions' && (doing.vault ?? null) === (vault.role === 'primary' ? null : vault.name);

/** Limited to its primary, the project uses none of its other vaults. */
const isOutOfReach = (project, vault) => vault.role !== 'primary' && primaryOf(project)?.exclusive === true;

/** Held to another vault for this session, by a lock set elsewhere. */
const isHeldElsewhere = (project, name) => project.lockedHidden === true || Boolean(project.lockedTo && project.lockedTo !== name);

/**
 * What may be said of the access to a vault in use here: in use is not always reached.
 * A primary that is not shown may be the only vault the project uses: that is not told, so neither is this.
 */
function accessOf(project, vault) {
  if (vault.paused) return 'Paused';
  if (isOutOfReach(project, vault)) return 'Limited';
  if (isHeldElsewhere(project, vault.name) || vault.isUnlisted || ['disabled', 'incomplete'].includes(vault.state)) return 'Held';
  return !primaryOf(project) && project.primaryAbsence !== 'none' ? 'Unsure' : 'On';
}

/** The same, in words. Elsewhere than in this session's own router, only the settings are known. */
function familyAccessText(project, vault) {
  const access = accessOf(project, vault);
  return `memory.workspace.family${project.isLive ? access : { On: 'Set', Limited: 'LimitSaved' }[access] ?? access}`;
}

/** The question waiting for a yes, while its change is still one the panel offers. */
function askedOf(project, controls, conventions, doing, t) {
  const asked = doing.asking && isOffered(doing.asking, { project, controls, conventions }) ? questionOf(doing.asking, project, t, { controls }) : null;
  return asked && { kind: 'question', ...asked };
}

/** What holds in this workspace: when the assistant saves by itself, and the family vault. */
function workspacePage(project, facts, here) {
  const { t, doing } = here;
  const controls = lastKnown(facts.controls);
  const note = !controls ? t('memory.soon', { what: t('memory.action.enrichment') })
    : controls.status === 'not-allowed' ? t('memory.change.notAllowedHere')
    : controls.status === 'unreadable' ? t('memory.change.unreadable')
    : ENRICHMENTS.includes(controls.enrichment) ? null
    : t(controls.status === 'reading' ? 'memory.reading' : 'memory.enrich.elsewhere');
  return blocksScreen('workspace', t('memory.settings.workspace'), project, facts, here, {
    isNamed: true,
    blocks: [
      heading(t('memory.enrich.title'), t('memory.enrich.text')),
      ...(note ? [text(note, 'quiet')] : enrichmentBlocks(project, controls, doing, t)),
      ...(controls?.status === 'allowed' ? [{ type: 'rule' }, ...familyBlocks(project, controls, t)] : []),
    ],
  });
}

function enrichmentBlocks(project, controls, doing, t) {
  const inForce = controls.inForce ?? controls.enrichment;
  const isOne = ENRICHMENTS.includes(inForce);
  const picked = ENRICHMENTS.includes(doing.mode) ? doing.mode : isOne ? inForce : null;
  const primary = primaryOf(project);
  const tier = TIERS.find((r) => r.tier === primary?.writeTier)?.tier ?? null;
  const change = { action: 'enrichment', value: picked };
  const canApply = picked !== null && picked !== inForce && isOffered(change, { project, controls });
  return [
    !isOne && text(t('memory.enrich.other'), 'warning'),
    { type: 'modes', id: 'enrichment', label: t('memory.enrich.title'), options: ENRICHMENTS.map((mode) => ({
      id: mode, label: t(`memory.enrich.name.${mode}`), what: t(`memory.enrich.${mode}`), isPicked: mode === picked, now: mode === inForce ? t('memory.enrich.now') : null, do: { look: { mode } },
    })) },
    { type: 'fact', icon: 'shield-check', title: primary ? `${oneLine(primary.name)} · ${t(tier ? `mode.${tier}` : 'memory.rights.unknown')}` : t('memory.primary.noneName'),
      text: t(primary ? `memory.enrich.right.${tier ?? 'locked'}` : project.primaryAbsence === 'none' ? 'memory.enrich.right.none' : 'memory.enrich.right.unseen') },
    canApply && { type: 'saving', reset: null, cancel: act('enrich-cancel', t('memory.ask.no'), { look: { mode: null } }), save: act('enrich-save', t('memory.enrich.choose'), { change }, { look: 'main' }) },
    text(t('memory.enrich.hint'), 'fine'),
  ].filter(Boolean);
}

function familyBlocks(project, controls, t) {
  const family = familyOf(project);
  const offer = (change) => (isOffered(change, { project, controls }) ? { change } : null);
  const title = t('memory.workspace.family');
  const canHide = !family && typeof controls.hidesFamily === 'boolean';
  return [
    family || controls.family === 'ready'
      ? { type: 'switch', id: 'family-access', title, text: t(family ? familyAccessText(project, family) : 'memory.workspace.familyOff'), state: t(family ? 'memory.workspace.familyAllowed' : 'memory.workspace.familyCutOff'),
        label: t('memory.workspace.familyAllow'), isOn: family !== null, do: offer({ action: 'family', value: family ? 'off' : 'on' }) }
      : heading(title, t(controls.family === 'none' ? 'memory.workspace.familyNone' : 'memory.family.notHereWhat')),
    !family && controls.family === 'none' && !controls.hidesFamily && { type: 'acts', acts: [act('family-choose', t('memory.family.pick'), { tab: 'family' })] },
    canHide && { type: 'check', id: 'family-hide', label: t('memory.workspace.familyHide'), what: null, isOn: controls.hidesFamily, do: offer({ action: 'family-tab', value: controls.hidesFamily ? 'shown' : 'hidden' }) },
  ].filter(Boolean);
}

/** How many recent files each tile lists: the same in every application. */
function displayPage(project, facts, here) {
  const { t, doing } = here;
  const controls = lastKnown(facts.controls);
  const counts = controls?.counts;
  const draft = doing.drafts?.counts ?? {};
  const from = doing.drafts?.['from:counts'] ?? {};
  const rows = !counts ? [] : Object.keys(RECENT_DEFAULTS).map((place) => {
    const saved = String(counts[place]);
    // Changed elsewhere since it was typed over: the new one is shown, not written over unseen.
    const value = String(from[place] === undefined || from[place] === saved ? draft[place] ?? saved : saved);
    return { place, icon: PLACE_ICONS[place], label: t(`memory.workspace.count.${place}`), value, saved, isWrong: countOf(`${place}:${value}`) === null };
  });
  const turned = rows.filter((row) => row.value !== row.saved);
  const isWrong = rows.some((row) => row.isWrong);
  const [value, ...more] = turned.map((row) => `${row.place}:${row.value}`);
  const change = { action: 'count', value, ...(more.length > 0 ? { more } : {}) };
  const canSave = turned.length > 0 && !isWrong && isOffered(change, { project, controls });
  const isUsual = rows.every((row) => row.value === String(RECENT_DEFAULTS[row.place]));
  return blocksScreen('display', t('memory.settings.display'), project, facts, here, {
    isNamed: true,
    blocks: [
      heading(t('memory.display.title'), t('memory.display.text')),
      !counts && text(t(controls?.status === 'unreadable' ? 'memory.change.unreadable' : controls?.status === 'not-allowed' || !controls ? 'memory.change.notAllowedHere' : 'memory.reading'), 'quiet'),
      counts && { type: 'numbers', id: 'counts', label: t('memory.display.title'), rows, isOff: controls.status !== 'allowed' },
      counts && text(t('memory.display.what'), 'quiet'),
      isWrong && text(t('memory.display.wrong'), 'bad'),
      counts && { type: 'saving',
        reset: act('counts-usual', t('memory.display.usual', { count: RECENT_DEFAULTS.primary }), { draft: Object.fromEntries(rows.map((row) => [row.place, String(RECENT_DEFAULTS[row.place])]).filter(([place, usual]) => usual !== String(counts[place]))), from: Object.fromEntries(rows.map((row) => [row.place, row.saved])), of: 'counts', isLeft: false }, { isOff: isUsual }),
        cancel: turned.length > 0 ? act('counts-cancel', t('memory.ask.no'), { draft: null, of: 'counts', isLeft: false }) : null,
        save: act('counts-save', t('memory.save'), canSave ? { change } : { look: {} }, { look: 'main', isOff: !canSave }) },
    ],
  });
}
const PLACE_ICONS = Object.freeze({ primary: 'folder', secondary: 'folders', family: 'users' });

const ENDS = Object.freeze({
  done: 'plain', undone: 'plain', declined: 'plain', 'no-answer': 'warning', 'cannot-ask': 'warning', busy: 'warning',
  stale: 'warning', refused: 'warning', 'not-allowed': 'warning', failed: 'warning', unsure: 'warning',
  'no-bridge': 'warning', slow: 'warning', twice: 'warning', opening: 'plain', unread: 'warning',
  // A description asked of the AI: written in the field, or, where only the discussion reaches it, asked there.
  suggested: 'plain', 'suggested-there': 'plain', 'suggest-empty': 'warning', 'suggest-silent': 'warning', 'suggest-not-allowed': 'warning', 'suggest-failed': 'warning',
});

/** The changes whose end is said in their own words. */
const DONE_IN_WORDS = Object.freeze(['enrichment', 'count', 'hook', 'open-vault', 'create', 'register', 'registerFamily', 'unregister']);

/** A web page that did not open, or that the application says nothing of: its address is given, to be copied. */
const LINK_ENDS = Object.freeze({ 'not-opened': 'memory.link.notOpened', unsure: 'memory.link.openUnsure' });

/** What the administration's pages are about; the last ones open from its menu. */
const ADMIN_PAGES = Object.freeze(['admin', 'open-vaults', 'vault-create', 'vault-remote', 'vault-remove', 'updates', 'previous']);
/** The pages behind the gear. */
const WORKSPACE_PAGES = Object.freeze(['workspace', 'hooks', 'display', ...ADMIN_PAGES]);
const tabGroup = (tab) => (WORKSPACE_PAGES.includes(tab) ? 'workspace' : tab);

/** The changes whose value is a vault's name; those that are the primary's where they name no vault. */
const OF_THEIR_VALUE = ['open', 'pause', 'add', 'remove', 'primary', 'family-vault'];
const OF_THE_PRIMARY = ['rights', 'convention', 'describe'];

/** Where a change is asked: its tab, and the vault it is about; null for one about the workspace. */
export const madeIn = (change, tab, primary) => ({
  tab, action: change.action, vault: change.more ? null : change.vault ?? (OF_THEIR_VALUE.includes(change.action) ? change.value : OF_THE_PRIMARY.includes(change.action) ? primary || null : null),
});

/** Is what is on screen what that was about? The tab says it, or the one vault it shows: another may have taken its place. */
function isOfScreen(made, project, tab, doing) {
  if (tabGroup(made.tab) !== tabGroup(tab)) return false;
  if (made.vault === null || tabGroup(tab) === 'workspace') return true;
  if (tab === 'secondary') return doing.page !== 'conventions' || !doing.vault || doing.vault === made.vault;
  return (tab === 'family' ? familyOf(project) : primaryOf(project))?.name === made.vault;
}

/** How the last change goes, or ended. Beside anything else than what it is about, it names it: it would be read as that one's. */
function noticeOf(doing, t) {
  const progress = progressOf(doing, t);
  const notice = progress && doing.elsewhere ? { ...progress, text: t('memory.change.elsewhere', { where: doing.elsewhere, text: progress.text }) } : progress;
  const { link } = doing;
  if (!link?.url || !Object.hasOwn(LINK_ENDS, link.ended ?? '')) return notice;
  // Said beside how a change goes, never in its place.
  return { text: [notice?.text, t(LINK_ENDS[link.ended], { url: oneLine(link.url) })].filter(Boolean).join(' '), tone: 'warning' };
}

function progressOf(doing, t) {
  if (doing.isChecking) return { text: t('memory.checking'), tone: 'plain' };
  if (doing.isSuggesting) return { text: t('memory.suggest.doing'), tone: 'plain' };
  if (doing.isSent) return { text: t(doing.isAskedElsewhere ? 'memory.change.asked' : 'memory.change.sent'), tone: 'plain' };
  if (doing.lack) return { text: t(`memory.link.lack.${doing.lack}`), tone: 'plain' };
  if (!Object.hasOwn(ENDS, doing.ended ?? '')) return null;
  const own = doing.ended === 'done' && DONE_IN_WORDS.includes(doing.made?.action) ? `memory.change.done.${doing.made.action}` : `memory.change.${doing.ended}`;
  const detail = doing.detail ? ` ${t('memory.detail', { detail: oneLine(doing.detail) })}` : '';
  return { text: `${t(own, { vault: oneLine(doing.made?.vault ?? '') })}${detail}`, tone: ENDS[doing.ended] };
}

/** What this tile lets the person change, and what it says of the rest. */
function changesOf(project, vault, controls, conventions, doing, t, now, picks) {
  const soon = (...what) => t('memory.soon', { what: [...(vault.state === 'closed' ? [t('memory.action.open')] : []), ...what].join(', ') });
  const shut = (text) => ({ canChange: false, pick: null, door: null, page: null, notice: noticeOf(doing, t), isBusy: false, soon: text });
  // An application that offers no change says which ones are missing.
  if (!controls) return shut(soon(t('memory.action.rights'), ...(vault.role === 'primary' ? [t('memory.action.changePrimary')] : []), t('memory.action.conventions')));
  // The conventions stay in sight while the settings are read, with nothing to press: another card unfolded would forget how the change ended.
  if (controls.status === 'reading') return { ...shut(null), isBusy: true, page: isConventionsOf(project, doing, vault) ? conventionsPage(project, vault, controls, conventions, doing, t, now) : null };
  if (controls.status !== 'allowed') return shut(t(controls.status === 'not-allowed' ? 'memory.change.notAllowedHere' : 'memory.change.unreadable'));
  const page = pageOf(project, vault, controls, conventions, doing, t, now, picks);
  // A question on screen is answered before anything else is offered.
  const isAsking = page?.kind === 'question';
  const isPicking = page?.kind === 'primary';
  return {
    // A secondary's rights are changed in the list it is in, the others' where they are shown.
    canChange: vault.role === 'primary' && controls.links === true && !isAsking,
    // While its description is written, the name is held: another page would lose the text.
    pick: vault.role !== 'primary' || isAsking ? null
      : act('pick', t(isPicking ? 'memory.primary.close' : 'memory.door.primary'), { show: isPicking ? {} : { page: 'primary', first: controls.favourites ?? [] } }, { isOff: doing.page === 'describe' }),
    door: page || isOutOfReach(project, vault) ? null : conventionsDoor(project, vault, controls, conventions, doing, t),
    page,
    notice: noticeOf(doing, t) ?? (controls.links || vault.role !== 'primary' ? null : { text: t('memory.links.elsewhere'), tone: 'plain' }),
    isBusy: isBusyWith(doing, controls),
    soon: page?.kind === 'conventions' && !conventions ? soon(t('memory.action.conventions')) : vault.state === 'closed' && !page?.open && !controls.openable?.includes(vault.name) ? soon() : null,
  };
}

/** What a right allows; where the vault is not reached for sure, that it takes that first. */
const whatOf = (tier, isReached, t) => [t(tier === 'locked' ? 'memory.rights.locked' : `memory.tip.${tier}`), !isReached && t('memory.rights.whenReached')].filter(Boolean).join(' ');

/** The right in force in this vault, and the three choices once unfolded. */
function rightsOf(project, vault, { canChange, isBusy, doing, title, isOfWorkspace = false }, t) {
  const chosen = TIERS.find((r) => r.tier === vault.writeTier);
  const isPrimary = vault.role === 'primary';
  const isReached = accessOf(project, vault) === 'On';
  const isUnfolded = canChange && doing.page === 'rights' && (isPrimary ? !doing.vault : doing.vault === vault.name);
  const picked = TIERS.find((r) => r.tier === doing.tier) ?? chosen;
  const isSame = picked === undefined || picked === chosen;
  return {
    title, isOfWorkspace, cancel: t('memory.ask.no'),
    vault: isPrimary ? null : vault.name,
    tiers: TIERS.map((r) => ({
      ...r, label: t(`mode.${r.tier}`), what: [t(`memory.rights.what.${r.tier}`), !isReached && t('memory.rights.whenReached')].filter(Boolean).join(' '),
      isChosen: r === chosen, isPicked: r === picked,
    })),
    icon: chosen?.icon ?? null,
    text: chosen ? t(`mode.${chosen.tier}`) : t('memory.rights.unknown'),
    // Known, the icons say it; the words are then for a screen reader and a pointer.
    isKnown: chosen !== undefined,
    canChange,
    isOpen: isUnfolded,
    toggle: t(isUnfolded ? 'memory.rights.fold' : 'memory.rights.unfold'),
    // What it allows, without its name: for whoever already heard the name.
    what: chosen ? whatOf(chosen.tier, isReached, t) : null,
    tip: chosen ? [
      `${t(`mode.${chosen.tier}`)}.`,
      whatOf(chosen.tier, isReached, t),
      ...(canChange && !isUnfolded && !isBusy ? [t('memory.tip.change')] : []),
    ].join(' ') : null,
    confirm: isUnfolded ? { tier: picked?.tier ?? 'locked', label: t(!isSame && picked.tier === 'writable' ? 'memory.rights.allow' : 'memory.rights.apply'), isOff: isSame } : null,
  };
}

/** One vault on the whole screen: the primary, the family's, or a secondary whose conventions are open. */
function vaultScreen(project, vault, { recent, controls, conventions, checkedAt }, { t, now, doing, picks = PICKS }, { title = t('memory.rights'), isNamed = true, most, who = null, blocks = [], acts = [] }) {
  const { canChange, ...changes } = changesOf(project, vault, controls, conventions, doing, t, now, picks);
  const canOpen = vault.state === 'closed' && controls?.status === 'allowed' && controls.openable?.includes(vault.name) && !changes.page;
  // Where the states are read on a press alone: a project may have no other vault, and so no other button for it.
  const isAskedHere = controls && !controls.canOpenAll && !isOutOfReach(project, vault);
  const canCheck = isAskedHere && !vault.paused && ['not-checked', 'open', 'closed', 'unreachable'].includes(vault.state);
  return {
    kind: 'vault',
    name: oneLine(vault.name),
    role: t(vault.role === 'primary' ? 'memory.role.primary' : vault.family ? 'memory.role.family' : 'memory.role.secondary'),
    state: vault.state,
    tone: TONES[vault.state] ?? 'unknown',
    stateText: stateOf(vault, t),
    // Open, its state is one word: a pointer on the dot is told a little more.
    stateTip: vault.state === 'open' ? t('memory.tip.open') : stateOf(vault, t),
    rights: rightsOf(project, vault, { canChange, isBusy: changes.isBusy, doing, title, isOfWorkspace: isNamed }, t),
    notes: notesOf(project, vault, t),
    recent: recentOf(recent, now, t, { most, who }),
    blocks: changes.page ? [] : [...blocks, ...(isAskedHere && checkedAt && vault.isAsked ? [text(t('memory.checkedAt', { when: when(checkedAt, now, t) }), 'quiet')] : [])],
    acts: changes.page || !controls || controls.status !== 'allowed' ? [] : [
      ...(canOpen ? [act('open', t('memory.open'), { change: { action: 'open', value: vault.name } })] : []),
      ...(canCheck ? [act('check', t('memory.check'), { read: 'states' }, { tip: t('memory.tip.check') })] : []), ...acts,
    ],
    // What is missing is named, so that nobody looks for it: as text, never as a dead button.
    ...changes,
  };
}

/** @returns {Act} */
const act = (id, label, what, { look = 'plain', tip = null, isOff = false } = {}) => ({ id, label, look, do: what, isOff, tip });
/** @returns {Block} */
const text = (words, tone = 'plain', acts = []) => ({ type: 'text', text: words, tone, acts });
/** @returns {Block} */
const heading = (title, words = null, badge = null, isSoon = false) => ({ type: 'heading', title, text: words, badge, isSoon });
/** @returns {Block} */
const box = (id, title, blocks, count = null) => ({ type: 'box', id, title, count, blocks: blocks.filter(Boolean) });

/** What was known before a reading stays on screen while the next one runs: nothing can be pressed meanwhile (`isBusy`). */
const lastKnown = (controls) => (controls?.status === 'reading' && controls.links !== undefined ? { ...controls, status: 'allowed' } : controls);

/** A change, a check or a reading of the settings under way: nothing can be pressed. */
const isBusyWith = (doing, controls) => doing.isSent === true || doing.isChecking === true || doing.isSuggesting === true || controls?.status === 'reading';

/** A screen made of blocks; a question takes the place of all the rest until it is answered. */
function blocksScreen(id, heading, project, { controls }, { t, doing }, { parts = [], acts = [], back = null, blocks = [], items = [], cards = null, isNamed = false }) {
  const isBusy = isBusyWith(doing, controls);
  const question = doing.asking ? askedOf(project, controls, null, doing, t) : null;
  return {
    // `isNamed`: what stands above it says where one is already.
    kind: 'blocks', id, heading, isNamed, back, parts: question ? [] : parts,
    acts: question ? [] : acts.filter(Boolean), blocks: question ? [] : blocks.filter(Boolean), items: question ? [] : items, cards: question ? null : cards,
    question, notice: noticeOf(doing, t), isBusy,
  };
}

const mostOf = (controls, place) => controls?.counts?.[place] ?? RECENT_DEFAULTS[place];

const bookNamed = (controls, name) => controls?.library?.books.find((b) => b.name === name) ?? null;

/** What this vault holds, in the person's words, and the pencil to write it. */
function describedBlock(vault, controls, t) {
  if (controls?.status !== 'allowed' || !controls.canDescribe) return null;
  const said = bookNamed(controls, vault.name)?.description;
  return { type: 'described', text: said ? oneLine(said) : null, act: describeAct(vault, said, t) };
}
const describeAct = (vault, said, t) => act(vault.role === 'primary' ? 'describe' : `describe-${vault.name}`, t(said ? 'memory.describe.change' : 'memory.describe.write'),
  { show: { page: 'describe', ...(vault.role === 'primary' ? {} : { vault: vault.name }) } }, { tip: t('memory.describe.tip') });

/**
 * May the AI be asked for one here? The application says how (`suggests`) and of
 * which vaults (`suggestable`). One known to hold no page has nothing to sum up;
 * where that is not known yet, the press finds it out and says it.
 */
export function isSuggestible(vault, { project, controls }) {
  return ['field', 'discussion'].includes(controls?.suggests) && controls.suggestable?.includes(vault.name) === true
    && !vault.paused && !isOutOfReach(project, vault) && !SHUT[vault.state] && bookNamed(controls, vault.name)?.notes !== 0;
}

/** Where it is written, or null; written, it gives way to the text itself. */
function describing(project, vault, facts, { t, doing }) {
  const controls = lastKnown(facts.controls);
  const isAsked = doing.page === 'describe' && doing.ended !== 'done' && !doing.isDone && (doing.vault ?? null) === (vault.role === 'primary' ? null : vault.name);
  if (!isAsked || controls?.status !== 'allowed' || !controls.canDescribe) return null;
  const canSuggest = isSuggestible(vault, { project, controls });
  return [
    { type: 'entry', id: 'description', label: t('memory.describe.title'), value: bookNamed(controls, vault.name)?.description ?? '', max: DESCRIPTION_MOST, send: t('memory.describe.save'), vault: vault.role === 'primary' ? null : vault.name, of: vault.name,
      hint: t('memory.describe.hint'), cancel: act('describe-cancel', t('memory.ask.no'), { show: {} }),
      // What is sent to the AI, and what a proposal costs: in its bubble.
      suggest: canSuggest ? act('suggest', t('memory.suggest'), { suggest: vault.name }, { tip: t(`memory.suggest.${controls.suggests}`, { count: TITLES_SENT }) }) : null },
  ];
}

/** The same on a page of its own, for one vault among several. */
function describePage(project, vault, facts, here) {
  const blocks = describing(project, vault, facts, here);
  return blocks && blocksScreen('describe', oneLine(vault.name), project, facts, here, { back: act('back', '←', { show: {} }, { tip: here.t('memory.describe.back') }), blocks });
}

function mainTab(project, facts, here) {
  const { t, doing } = here;
  const vault = primaryOf(project);
  if (vault) {
    return vaultScreen(project, vault, facts, here, { most: mostOf(facts.controls, 'primary'), blocks: describing(project, vault, facts, here) ?? [describedBlock(vault, lastKnown(facts.controls), t)].filter(Boolean) });
  }
  // Hidden, or not allowed here: the two are never told apart, nor from none.
  if (project.primaryAbsence !== 'none') return message(t('memory.primaryNotShown'), [t('memory.primaryNotShownWhy')]);
  const controls = lastKnown(facts.controls);
  // One that is read-only everywhere would have to be written in.
  const all = (controls?.candidates ?? []).filter((v) => !v.isReadOnly);
  const isLocked = all.length === 0 && (controls?.candidates?.length ?? 0) > 0;
  const isUnread = controls?.isFamilyUnread === true;
  const isStarred = (v) => Number(controls.favourites?.includes(v.name) === true);
  const names = all.filter((v) => isPlainName(v.name)).sort((a, b) => isStarred(b) - isStarred(a));
  const odd = all.filter((v) => !isPlainName(v.name)).map((v) => `${oneLine(v.name)} : ${t('memory.link.oddName')}`);
  if (names.length === 0) return message(t('memory.noPrimary'), [t('memory.noPrimaryWhat'), ...(odd.length > 0 ? odd : [t(isLocked ? 'memory.noPrimaryReadOnly' : isUnread ? 'memory.noPrimaryUnread' : 'memory.noPrimaryNone')])], { canRetry: isUnread });
  const picked = names.some((v) => v.name === doing.pick) ? doing.pick : names[0].name;
  return blocksScreen('primary', t('memory.noPrimary'), project, facts, here, {
    blocks: [
      text(t('memory.noPrimaryWhat')),
      { type: 'select', id: 'first-primary', label: t('memory.primary.first'), options: names.map((v) => ({ name: v.name, label: oneLine(v.name) })), picked, show: {} },
      ...odd.map((one) => text(one, 'quiet')),
      { type: 'acts', acts: [act('first-primary-choose', t('memory.primary.pick'), { change: { action: 'primary', value: picked, keepOld: false } }, { look: 'main' })] },
    ],
  });
}

/** `1 ouvert, 2 fermés`: how many are in each state, those nobody asked said to be so. */
function countsOf(vaults, t) {
  const many = (key, count) => (count === 0 ? null : t(`memory.count.${key}.${count === 1 ? 'one' : 'many'}`, { count }));
  const inUse = vaults.filter((v) => !v.paused);
  return [
    ...COUNTED.map((state) => many(state, inUse.filter((v) => v.state === state).length)),
    many('unknown', inUse.filter((v) => !COUNTED.includes(v.state)).length),
    many('paused', vaults.length - inUse.length),
  ].filter(Boolean).join(', ');
}

/** The router's answer about its server's memory, as this panel shows it; null where there is nothing to say. */
export function memoryOf(said) {
  if (said?.status === 'not-measured') return { status: 'unmeasured' };
  if (said?.status !== 'measured') return null;
  const gigabytes = (bytes) => Math.round(bytes / 1024 ** 3);
  // The share of the bytes themselves: rounded first, 0.75 of 1.25 would fill the bar.
  const percent = said.totalBytes > 0 && said.usedBytes >= 0 ? Math.min(100, Math.round((said.usedBytes / said.totalBytes) * 100)) : null;
  return { status: 'found', usedGb: gigabytes(said.usedBytes), totalGb: gigabytes(said.totalBytes), percent, isLow: said.low === true };
}

/** The dedicated server's memory, only where a figure may be given: never an empty bar for one nobody measured. */
function memoryBlock(memory, t) {
  if (memory?.status !== 'found' && memory?.status !== 'unmeasured') return null;
  const isFound = memory.status === 'found';
  return {
    type: 'meter', title: t('memory.server.title'), isLow: isFound && memory.isLow,
    label: isFound ? t('memory.server.used', { used: memory.usedGb, total: memory.totalGb }) : t('memory.server.unmeasured'),
    percent: isFound ? memory.percent : null,
    lines: [t('memory.server.what'), ...(isFound && memory.isLow ? [t('memory.server.low')] : [])],
  };
}

function secondaryTile(project, vault, facts, here, controls) {
  const { t, now, doing } = here;
  const { name } = vault;
  const offer = (change) => isOffered(change, { project, controls });
  const isFixed = controls?.fixed?.includes(name) === true;
  const others = TIERS.some((r) => offer({ action: 'rights', value: r.tier, vault: name }));
  const isBusy = isBusyWith(doing, facts.controls);
  const recent = recentOf(facts.others?.[name], now, t, { most: mostOf(controls, 'secondary') });
  const isRestricted = primaryOf(project)?.exclusive === true;
  const isOpening = controls?.isOpening?.includes(name) === true;
  const pause = { action: 'pause', value: name, isOn: !vault.paused };
  const said = bookNamed(controls, name)?.description;
  return {
    type: 'vault', id: name, name: oneLine(name), tone: vault.paused ? 'unknown' : TONES[vault.state] ?? 'unknown', isPaused: vault.paused === true,
    stateText: vault.paused ? t('memory.secondary.paused') : stateOf(vault, t),
    stateTip: vault.paused ? t('memory.secondary.pausedWhat') : vault.state === 'open' ? t('memory.tip.open') : stateOf(vault, t),
    rights: rightsOf(project, vault, { canChange: others, isBusy, doing, title: t('memory.secondary.rights') }, t),
    lines: [
      said && { text: oneLine(said), tone: 'quiet' },
      vault.paused && { text: t('memory.secondary.pausedWhat'), tone: 'quiet' },
      !vault.paused && isRestricted && { text: t(project.isLive ? 'memory.secondary.outOfReach' : 'memory.secondary.limitSaved'), tone: 'quiet' },
      !vault.paused && vault.state !== 'open' && { text: isOpening ? t('memory.secondary.opening') : stateOf(vault, t), tone: TONES[vault.state] || isOpening ? 'warning' : 'quiet' },
      !isPlainName(name) && { text: `${oneLine(name)} : ${t('memory.link.oddName')}`, tone: 'warning' },
      isFixed && { text: t('memory.secondary.fixed'), tone: 'quiet' },
      controls?.isFixedUnread && { text: t(isResumeUnsaid(vault) ? 'memory.secondary.pauseUnread' : 'memory.secondary.fixedUnread'), tone: 'quiet' },
    ].filter(Boolean),
    files: vault.paused ? [] : recent.files,
    note: vault.paused || recent.files.length > 0 ? null : recent.note,
    acts: [
      vault.state === 'closed' && !vault.paused && !isOpening && offer({ action: 'open', value: name }) && act(`open-${name}`, t('memory.open'), { change: { action: 'open', value: name } }),
      controls?.status === 'allowed' && controls.canDescribe && describeAct(vault, said, t),
      offer(pause) && act(`pause-${name}`, t(vault.paused ? 'memory.secondary.resume' : 'memory.secondary.pause'), { change: pause }, { tip: t(vault.paused ? 'memory.tip.resume' : 'memory.tip.pause') }),
      controls?.status === 'allowed' && !vault.paused && !isRestricted && act(`conventions-${name}`, t('memory.door.conventions'), { conventions: name }, { tip: t('memory.tip.conventions') }),
    ].filter(Boolean),
  };
}

function secondaryTab(project, facts, here) {
  const { t, doing } = here;
  const controls = lastKnown(facts.controls);
  const vaults = secondariesOf(project);
  const primary = primaryOf(project);
  if (!primary) return message(t('memory.tab.secondary'), [t(project.primaryAbsence === 'none' ? 'memory.secondary.needsPrimary' : 'memory.primaryNotShownWhy')]);
  const described = vaults.find((v) => v.name === doing.vault);
  const writing = described && describePage(project, described, facts, here);
  if (writing) return writing;
  const paged = doing.page === 'conventions' ? vaults.find((v) => v.name === doing.vault) : null;
  if (paged && !paged.paused && !isOutOfReach(project, paged)) {
    return vaultScreen(project, paged, { ...facts, recent: facts.others?.[paged.name] }, here, {
      title: t('memory.secondary.rights'), most: mostOf(controls, 'secondary'),
    });
  }
  if (doing.page === 'link' && controls) return linkPage(project, facts, here, controls);
  if (doing.page === 'access' && controls) return accessPage(project, facts, here, controls);
  const closed = vaults.filter((v) => v.state === 'closed' && !v.paused && controls?.openable?.includes(v.name));
  // One known otherwise since (just opened): the time would be said of it too.
  const isDated = vaults.some((v) => v.isAsked) && !vaults.some((v) => v.isAsked === false);
  const counted = ['local', 'remote'].map((kind) => [kind, vaults.filter((v) => v.kind === kind)]).filter(([, some]) => some.length > 0);
  const isOffering = controls?.status === 'allowed';
  return blocksScreen('secondary', t('memory.secondary.title', { count: vaults.length }), project, facts, here, {
    parts: partsOf(doing, vaults.length, controls, t),
    acts: [isOffering && (vaults.length > 0 || (controls.canOpenAll && (controls.isFixedUnread || controls.isFamilyUnread))) && act('check', t(controls.canOpenAll ? 'memory.refresh' : 'memory.check'), { read: 'states' }, { tip: t('memory.tip.check') })],
    blocks: [
      !facts.controls && text(t('memory.soon', { what: [t('memory.action.rights'), t('memory.action.link')].join(', ') }), 'quiet'),
      ['not-allowed', 'unreadable'].includes(controls?.status) && text(t(controls.status === 'not-allowed' ? 'memory.change.notAllowedHere' : 'memory.change.unreadable'), 'quiet'),
      isOffering && !controls.links && text(t('memory.links.elsewhere'), 'quiet'),
      ...savedLimit(project, controls, t),
      primary.exclusive && text(project.isLive ? t('memory.secondary.restricted') : `${t('memory.reach.saved')} ${t('memory.reach.nextStart')}`, 'warning', isOffered({ action: 'reach', value: 'linked' }, { project, controls })
        ? [act('reach-linked', t('memory.secondary.allowLinked'), { change: { action: 'reach', value: 'linked' } })] : []),
      ...counted.map(([kind, some]) => text(t(`memory.count.${kind}`, { what: countsOf(some, t) }), 'plain',
        kind === 'local' && controls?.canOpenAll && !controls.isFamilyUnread && closed.length > 1 && !controls.isOpening?.length ? [act('open-closed', t('memory.openAll', { count: closed.length }), { open: 'closed' })] : [])),
      facts.checkedAt && isDated && text(t('memory.checkedAt', { when: when(facts.checkedAt, here.now, t) }), 'quiet'),
      memoryBlock(facts.memory, t),
      vaults.length === 0 && text(t('memory.secondary.none'), 'strong'),
      // Said to whoever can do it, and only where there is one to add.
      vaults.length === 0 && controls?.links && !project.isLimitSaved && controls.candidates?.length > 0 && text(t('memory.secondary.noneWhat')),
    ],
    items: vaults.map((v) => secondaryTile(project, v, facts, here, controls)),
  });
}

/** A limit to the primary, saved, that this session alone has lifted: said, with what removes it for good. */
function savedLimit(project, controls, t) {
  if (!project.isLimitSaved) return [];
  const change = { action: 'reach', value: 'linked' };
  const isRemovable = isOffered(change, { project, controls });
  return [
    text(t('memory.reach.comesBack'), 'warning', isRemovable ? [act('reach-clear', t('memory.reach.clear'), { change })] : []),
    isRemovable && text(t('memory.reach.clearFirst'), 'quiet'),
  ];
}

/** The three pages of the tab, always in sight above them. */
function partsOf(doing, count, controls, t) {
  if (!controls) return [];
  const shown = PARTS.includes(doing.page) ? doing.page : null;
  const part = (page, label) => ({ id: page ?? 'vaults', label, isChosen: shown === page, do: shown === page ? null : { show: page ? { page } : {} } });
  return [part(null, t('memory.part.vaults', { count })), part('link', t('memory.part.link')), part('access', t('memory.part.access'))];
}
const PARTS = Object.freeze(['link', 'access']);

/** Why nothing can be changed here, on either of those two pages. */
const heldBack = (project, controls, t) => [
  ['not-allowed', 'unreadable'].includes(controls.status) && text(t(controls.status === 'not-allowed' ? 'memory.change.notAllowedHere' : 'memory.change.unreadable'), 'quiet'),
  controls.status === 'allowed' && !controls.links && text(t('memory.links.elsewhere'), 'warning'),
  ...savedLimit(project, controls, t),
];

/** The names of one side of the page that links vaults, in the order they are shown: what can be ticked, and what the search leaves in sight. */
function sideOf(side, project, controls, doing) {
  const action = side === 'left' ? 'add' : 'remove';
  const wanted = side === 'left' ? nameKey(String(doing.find ?? '').trim()) : '';
  const all = side === 'left' ? [...controls?.candidates ?? []].sort((a, b) => order(nameKey(a.name), nameKey(b.name))) : secondariesOf(project);
  return all.filter((v) => nameKey(oneLine(v.name)).includes(wanted)).map((v) => {
    const canPick = isOffered({ action, value: v.name }, { project, controls });
    return { ...v, canPick, isPicked: canPick && doing.picks?.[side]?.includes(v.name) === true };
  });
}

/** The one change an arrow asks for: the vaults ticked on its side and in sight, all at once, as many as one change may carry (the question counts them, the others stay ticked); null where there is none. @returns {PanelChange|null} */
export function movedBy(side, { project, controls }, doing) {
  const [value, ...more] = sideOf(side, project, controls, doing).filter((v) => v.isPicked).map((v) => v.name).slice(0, MORE_MOST + 1);
  return value === undefined ? null : { action: side === 'left' ? 'add' : 'remove', value, ...(more.length > 0 ? { more } : {}) };
}

/** What is ticked, once this one is pressed. */
export function ticked(picks, side, name) {
  const here = picks?.[side] ?? [];
  return { ...picks, [side]: here.includes(name) ? here.filter((n) => n !== name) : [...here, name] };
}

/** What stays ticked once this change is made: the vaults it moved are on the other side. */
export function leftTicked(picks, change) {
  const side = { add: 'left', remove: 'right' }[change.action];
  return side && picks?.[side] ? { ...picks, [side]: picks[side].filter((n) => !namesIn(change).includes(n)) } : picks;
}

/** Two lists face to face, and an arrow each way. */
function linkPage(project, facts, here, controls) {
  const { t, doing } = here;
  const side = (id, title, count, empty) => {
    const rows = sideOf(id, project, controls, doing);
    return {
      id, title: count === null ? title : `${title} (${count})`, empty,
      rows: rows.map((v) => ({ name: v.name, label: oneLine(v.name), note: [v.kind && t(`link.${v.kind}Short`), v.paused && t('memory.secondary.paused'), id === 'right' && controls.settled?.includes(v.name) && t('memory.link.settled'), !isPlainName(v.name) && t('memory.link.oddName')].filter(Boolean).join(' · '), isPicked: v.isPicked, do: v.canPick ? { tick: v.name, side: id } : null })),
    };
  };
  const arrow = (from, label, sign, stacked) => ({ ...act(from === 'left' ? 'move-right' : 'move-left', t(label), { move: from }, { look: movedBy(from, { project, controls }, doing) ? 'main' : 'plain' }), sign, stacked });
  const vaults = secondariesOf(project);
  const isFound = Boolean(String(doing.find ?? '').trim());
  // Whatever the search hides: is there one that could be ticked?
  const canMove = controls.links && !project.isLimitSaved && !controls.isFamilyUnread && ['left', 'right'].some((id) => sideOf(id, project, controls, {}).some((v) => v.canPick));
  // Which one is the family's, or writable everywhere, is not known: none is offered.
  const isUnread = controls.candidates?.length === 0 && (controls.isFixedUnread || controls.isFamilyUnread) === true;
  return blocksScreen('link', t('memory.part.link'), project, facts, here, {
    parts: partsOf(doing, vaults.length, controls, t),
    blocks: [
      ...heldBack(project, controls, t),
      controls.links && {
        type: 'transfer', id: 'link',
        left: side('left', t('memory.link.available'), isUnread ? null : controls.candidates?.length ?? null, t(isUnread ? (controls.isFamilyUnread ? 'memory.link.unreadFamily' : 'memory.link.unread') : !controls.candidates ? 'memory.link.namesNotAllowed' : isFound ? 'add.noMatch' : 'memory.link.noneAvailable')),
        right: side('right', t('memory.link.linked'), vaults.length, t('memory.secondary.none')),
        find: controls.candidates?.length > 0 ? { label: t('add.search'), value: doing.find ?? '', send: t('add.filter') } : null,
        acts: canMove ? [arrow('left', 'memory.link.add', '→', '↓'), arrow('right', 'memory.link.remove', '←', '↑')] : [],
        hint: canMove ? t('memory.link.hint') : null, hintStacked: canMove ? t('memory.link.hintStacked') : null,
      },
    ],
  });
}

/** Which of the linked vaults the assistant reaches, and how far it may search beyond. */
function accessPage(project, facts, here, controls) {
  const { t, doing } = here;
  const primary = primaryOf(project);
  const option = (action, value, label, what, isChosen) => {
    const change = { action, value };
    return { id: value, label, what, isChosen, do: isOffered(change, { project, controls }) ? { change } : null };
  };
  return blocksScreen('access', t('memory.part.access'), project, facts, here, {
    parts: partsOf(doing, secondariesOf(project).length, controls, t),
    blocks: [
      ...heldBack(project, controls, t),
      controls.links && box('reach', t('memory.access.reach'), [
        { type: 'choice', id: 'reach', label: t('memory.access.reach'), options: [
          option('reach', 'linked', t('memory.reach.linked'), t('memory.reach.linkedWhat'), !primary.exclusive),
          option('reach', 'primary', t('memory.reach.primary', { vault: oneLine(primary.name) }), t('memory.reach.primaryWhat'), primary.exclusive === true),
        ] },
        { type: 'acts', acts: [act('see-open-vaults', t('memory.openVaults.see'), { tab: 'open-vaults' })] },
        isOutOfUse(primary) && !primary.exclusive && text(t('memory.reach.outOfUse'), 'quiet'),
        !project.isLive && text(t('memory.reach.nextStart'), 'quiet'),
      ]),
      controls.links && controls.search && box('search', t('memory.access.search'), [
        { type: 'choice', id: 'search', label: t('memory.access.search'),
          options: [...SEARCHES].reverse().map((value) => option('search', value, t(`memory.search.label.${value}`), t(`memory.search.${value}`), controls.search === value)) },
      ]),
    ],
  });
}

/** The folders found among the files shown, as a way to narrow them: it tells who the files are about, never who the members are. */
function foldersBlock(recent, most, who, t) {
  const found = [...new Set(latestOf(recent, most).map((f) => folderOf(f.path)))];
  if (found.length < 2) return null;
  const people = found.filter((id) => id.startsWith('person:')).sort((a, b) => order(nameKey(a), nameKey(b)));
  const label = (id) => (id === null ? t('memory.family.all') : id.startsWith('person:') ? oneLine(id.slice(7)) : t(`memory.family.${id}`));
  return {
    type: 'chips', id: 'who', label: t('memory.family.folders'),
    options: [null, ...(found.includes('common') ? ['common'] : []), ...people, ...(found.includes('other') ? ['other'] : [])]
      .map((id) => ({ id: id ?? 'all', label: label(id), what: null, isChosen: id === who, do: { show: { who: id } } })),
  };
}

function familyTab(project, facts, here) {
  const { t, doing } = here;
  const controls = lastKnown(facts.controls);
  const vault = familyOf(project);
  const isChoosing = controls?.familyVaults !== undefined && (doing.page === 'family-vault' || doing.asking?.action === 'family-vault' || (!vault && controls.family === 'none'));
  if (isChoosing) return familyChoice(project, facts, here, controls);
  const change = controls?.familyVaults && !controls.isFamilyAhead ? act('family-change', t('memory.family.change'), { show: { page: 'family-vault' } }, { tip: t('memory.family.changeWhat') }) : null;
  if (vault) {
    const writing = describing(project, vault, facts, here);
    const lifted = { action: 'pause', value: vault.name, isOn: false };
    const resume = isOffered(lifted, { project, controls }) ? act(`pause-${vault.name}`, t('memory.secondary.resume'), { change: lifted }, { tip: t('memory.tip.resume') }) : null;
    const read = facts.others?.[vault.name] ?? (vault.role === 'primary' ? facts.recent : null);
    const access = accessOf(project, vault);
    const isAway = vault.paused || (!['On', 'Unsure'].includes(access) && (read?.status ?? 'reading') === 'reading');
    const recent = isAway ? { status: 'away', why: familyAccessText(project, vault) } : read;
    const most = mostOf(controls, 'family');
    const isThere = doing.who && latestOf(recent, most).some((f) => folderOf(f.path) === doing.who);
    const who = isThere ? doing.who : null;
    return vaultScreen(project, vault, { ...facts, recent }, here, {
      title: t('memory.family.rights'), most, who, acts: [resume, change].filter(Boolean),
      blocks: [controls?.isFixedUnread && isResumeUnsaid(vault) && text(t('memory.secondary.pauseUnread'), 'quiet'), ...(writing ?? [describedBlock(vault, controls, t)]), foldersBlock(recent, most, who, t), text(t('memory.family.shared'), 'quiet'), text(t('memory.family.membersSoon'), 'quiet')].filter(Boolean),
    });
  }
  if (controls?.isFamilyUnread && controls.familyWhy) return message(t('memory.family.notHere'), [oneLine(controls.familyWhy)], { tone: 'warning', canRetry: true });
  // One sentence where nothing may be said: chosen or not is not told apart.
  if (controls?.family !== 'ready') return message(t('memory.family.notHere'), [t('memory.family.notHereWhat')]);
  return blocksScreen('family', t('memory.family.inactive'), project, facts, here, {
    blocks: [
      text(t('memory.family.inactiveWhat')),
      { type: 'acts', acts: [
        isOffered({ action: 'family', value: 'on' }, { project, controls }) && act('family-here', t('memory.family.activateHere'), { change: { action: 'family', value: 'on' } }, { look: 'main' }),
        change].filter(Boolean) },
    ],
  });
}

/** Which vault is the family's: one already registered, a hosted one some day, or one's own server. */
function familyChoice(project, facts, here, controls) {
  const { t, doing } = here;
  const some = controls.familyVaults.filter((v) => v.name !== controls.familyName);
  // Asked, and no answer; one that was not asked is not said to be so.
  const silent = some.filter((v) => v.isSilent);
  const odd = some.filter((v) => !v.isSilent && !isPlainName(v.name));
  const reachable = some.filter((v) => !v.isSilent && isPlainName(v.name));
  const picked = reachable.some((v) => v.name === doing.pick) ? doing.pick : reachable[0]?.name ?? null;
  const kindOf = (v) => t(v.kind === 'local' ? 'memory.family.local' : 'memory.family.remote');
  return blocksScreen('family-vault', t(controls.familyName ? 'memory.family.changeTitle' : 'memory.family.none'), project, facts, here, {
    back: controls.familyName ? act('back', '←', { show: {} }, { tip: t('memory.family.back') }) : null,
    blocks: [
      text(t('memory.family.noneWhat')),
      box('family-have', t('memory.family.have'), [
        // One held back by its name alone has answered: its line says why.
        picked === null ? silent.length === some.length && text(t(some.length > 0 ? 'memory.family.haveNone' : 'memory.family.haveNoOther'), 'quiet')
          : { type: 'select', id: 'family-pick', label: t('memory.family.pick'), options: reachable.map((v) => ({ name: v.name, label: `${oneLine(v.name)} · ${kindOf(v)}` })), picked, show: { page: 'family-vault' } },
        silent.length > 0 && text(t('memory.family.silent', { vaults: silent.map((v) => oneLine(v.name)).join(', ') }), 'quiet'),
        ...odd.map((v) => text(`${oneLine(v.name)} : ${t('memory.link.oddName')}`, 'quiet')),
        { type: 'acts', acts: [
          act('family-register', t('memory.family.register'), { tab: 'vault-remote', isFamily: true }),
          ...(picked === null || controls.isFamilyAhead ? [] : [act('family-use', t('memory.family.use'), { change: { action: 'family-vault', value: picked } }, { look: 'main' })]),
        ] },
      ]),
      box('family-kiveshub', t('memory.family.kiveshub'), [text(t('memory.family.kiveshubWhat'), 'quiet')]),
      box('family-server', t('memory.family.server'), [
        text(t('memory.family.serverWhat'), 'quiet', controls.hasGuides ? [act('family-guide', t('memory.guide'), { guide: 'server' })] : []),
      ]),
    ],
  });
}

/**
 * What concerns the whole computer: its vaults and the router itself. Claude
 * does it on the spot; another application says where it is done, and never
 * asks for an address or a key.
 */
function adminPage(project, facts, here) {
  const { t } = here;
  const hasConsole = lastKnown(facts.controls)?.hasConsole === true;
  const open = lastKnown(facts.controls)?.openVaults;
  const route = (id, icon, key, badge = null) => ({ id, icon, title: t(`memory.admin.${key}`), what: t(`memory.admin.${key}What`), badge, isSoon: false, do: { tab: id } });
  return blocksScreen('admin', t('memory.admin'), project, facts, here, {
    isNamed: true,
    blocks: [
      heading(t('memory.admin.vaults')),
      { type: 'routes', id: 'admin-vaults', rows: [
        route('open-vaults', 'folder-open', 'share', open ? openCount(open, open.vaults.filter((v) => v.isOpen).length, t) : null),
        route('vault-create', 'folder-plus', 'create'), route('vault-remote', 'cloud', 'register'), route('vault-remove', 'folder-minus', 'unregister'),
      ] },
      heading(t('memory.admin.router')),
      { type: 'routes', id: 'admin-router', rows: [
        route('updates', 'refresh', 'update'),
        { id: 'kiveshub', icon: 'cloud-cog', title: 'KivesHub', what: t('memory.workspace.kiveshubWhat'), badge: t('memory.workspace.kiveshub'), isSoon: true, do: null },
        ...(hasConsole ? [route('previous', 'panels', 'old')] : []),
      ] },
    ],
  });
}

const backToAdmin = (t) => ({ type: 'acts', acts: [act('admin-back', t('memory.admin'), { tab: 'admin' }, { look: 'bare' })] });

/** One thing the administration does: in Claude a form, elsewhere where it is done. */
const ADMIN_FORMS = Object.freeze({ 'vault-create': ['create', 'create'], 'vault-remote': ['remote', 'register'], 'vault-remove': ['remove', 'unregister'], updates: ['updates', 'update'], previous: ['previous', 'old'] });
function adminForm(page) {
  const [form, key] = ADMIN_FORMS[page];
  return (project, facts, here) => {
    const { t } = here;
    if (lastKnown(facts.controls)?.hasConsole !== true && form === 'previous') return adminPage(project, facts, here);
    const hasConsole = lastKnown(facts.controls)?.hasConsole === true;
    return blocksScreen(page, t(`memory.admin.${key}Title`), project, facts, here, {
      isNamed: true,
      blocks: [
        backToAdmin(t), heading(t(`memory.admin.${key}Title`), key === 'update' ? null : t(`memory.admin.${key}Text`)),
        ...(hasConsole ? [{ type: 'form', id: form }] : [text(t(`memory.admin.${key}How`)), text(t('memory.admin.elsewhere'), 'fine')]),
      ],
    });
  };
}

/** Where one is among the settings, what they hold for, and the way back to the vaults. */
function settingsOf(page, project, t) {
  const shown = ADMIN_PAGES.includes(page) ? 'admin' : page;
  const scope = { workspace: 'workspace', hooks: 'workspace', display: 'display', admin: 'admin' }[shown];
  return {
    title: t('memory.settings'), icon: 'settings', label: t('memory.settings'),
    back: act('leave', t('memory.settings.leave'), { tab: 'main' }, { tip: t('memory.settings.leaveTip') }),
    parts: Object.entries({ workspace: 'layers', hooks: 'workflow', display: 'panels', admin: 'server' }).map(([id, icon]) => ({ id, icon, label: t(`memory.settings.${id}`), isChosen: id === shown, do: id === page ? null : { tab: id } })),
    context: {
      icon: { workspace: 'folder', display: 'app-window', admin: 'monitor' }[scope], before: t(`memory.settings.in.${scope}`),
      strong: scope === 'workspace' ? (project.label ? oneLine(project.label) : t('memory.projectUnknown')) : t(`memory.settings.in.${scope}.strong`), after: scope === 'workspace' ? '' : t(`memory.settings.in.${scope}.after`),
    },
  };
}

/** What Claude does by itself in this workspace. */
function hooksPage(project, facts, here) {
  const { t, doing } = here;
  const controls = lastKnown(facts.controls);
  const hooks = controls?.status === 'allowed' ? controls.hooks : undefined;
  const row = (id, state, holds) => ({
    id, name: t(`hook.${id}.name`), what: t(`hook.${id}`), isSaved: holds, isAlways: state === 'always', said: state === null ? null : t(`memory.card.${state}`), note: null,
    first: state === null ? false : null, warning: WARNING_HOOKS.includes(id) ? t(`hook.${id}.warning`) : null,
    more: t(`hook.${id}.more`), example: t(`hook.${id}.example`),
    // One section each in the guide, under its technical name.
    guide: hooks.guides ? `${hooks.guides}${t('memory.conventions.guide', { id: '14-guide-des-hooks' })}#${id}` : null,
  });
  const cards = hooks && cardSet('hooks', [
    ...hooks.always.map((id) => row(id, 'always', true)),
    ...hooks.chosen.map((h) => row(h.name, h.isEverywhere ? 'everywhere' : null, h.isOn || h.isEverywhere)),
  ], {}, { of: 'hooks', change: { action: 'hook' }, canTurn: (value, isOn) => isOffered({ action: 'hook', value, isOn }, { project, controls }), doing, t });
  const screen = blocksScreen('hooks', t('memory.workspace.hooks'), project, facts, here, { isNamed: !hooks, cards, blocks: [
    controls && controls.status !== 'allowed' && text(t(controls.status === 'unreadable' ? 'memory.change.unreadable' : 'memory.change.notAllowedHere'), 'quiet'),
    hooks === undefined && controls?.status !== 'not-allowed' && controls?.status !== 'unreadable' && text(t('memory.reading'), 'quiet'),
    hooks === null && text(t('memory.workspace.hooksUnread'), 'quiet'),
    hooks && text(t(hooks.canChange ? 'memory.workspace.hooksWhat' : 'memory.workspace.hooksElsewhere'), 'quiet'),
  ] });
  // How it ended is said in the bar under the cards, in the place of what waits.
  const isQuiet = Boolean(screen.cards) && screen.notice?.tone === 'plain';
  return { ...screen, ...(isQuiet ? { cards: { ...cards, status: screen.notice.text }, notice: null } : {}), count: cards ? countOfCards(cards, t) : null, leave: null };
}

/** The vaults every workspace of this computer reaches, linked there or not. */
function openVaultsPage(project, facts, here) {
  const { t, doing } = here;
  const controls = lastKnown(facts.controls);
  const open = controls?.openVaults;
  const page = (badge, blocks) => blocksScreen('open-vaults', t('memory.admin.share'), project, facts, here, {
    isNamed: true, blocks: [backToAdmin(t), heading(t('memory.admin.share'), t('memory.openVaults.what'), badge), ...blocks],
  });
  const limits = { type: 'fold', id: 'open-limits', label: t('memory.openVaults.limits'), isOpen: doing.isFolded === true, do: { look: { isFolded: doing.isFolded !== true } },
    lines: ['primary', 'pause', 'right'].map((id) => t(`memory.openVaults.limit.${id}`)) };
  if (controls?.hasConsole !== true) return page(null, [limits, text(t('memory.openVaults.how')), text(t('memory.openVaults.never'), 'fine')]);
  if (!open) return page(null, [limits, text(t('memory.link.unreadFamily'), 'warning')]);
  const draft = doing.drafts?.open ?? {};
  const kind = { action: 'open-vault' };
  const rows = [...open.vaults].sort((a, b) => order(nameKey(a.name), nameKey(b.name))).map((v) => {
    const isFree = isOffered({ ...kind, value: v.name, isOn: !v.isOpen }, { project, controls });
    return { id: v.name, v, isFree, isSaved: v.isOpen, isOn: isFree ? turnedIn(draft, v.name) ?? v.isOpen : v.isOpen };
  });
  const change = turnedInto(kind, rows.filter((row) => row.isOn !== row.isSaved));
  const isTooMany = Boolean(change) && !isOffered(change, { project, controls });
  const words = searched(String(doing.find ?? '')).split(' ').filter(Boolean);
  const shown = rows.filter((row) => (!doing.isOnly || row.isOn) && words.every((word) => searched(row.id).includes(word)));
  return page(openCount(open, rows.filter((row) => row.isOn).length, t), [
    open.isAll && text(t('memory.openVaults.all'), 'warning'),
    limits,
    { type: 'ticks', id: 'open-list', label: t('memory.admin.share'),
      find: { label: t('memory.openVaults.find'), value: doing.find ?? '', send: t('add.filter') },
      only: { label: t('memory.openVaults.only'), isOn: doing.isOnly === true, do: { look: { isOnly: doing.isOnly !== true } } },
      rows: shown.map(({ id, v, isFree, isSaved, isOn }) => ({ id: `open-vault-${id}`, label: spelled(id), said: `${spelled(id)} : ${t(isOn ? 'memory.card.on' : 'memory.card.off')}`, what: !v.isKnown ? t('memory.openVaults.gone') : isPlainName(id) ? null : t('memory.link.oddName'), isOn, do: isFree ? { turn: id, isOn: !isOn, isSaved, of: 'open' } : null })),
      empty: shown.length === 0 ? t('memory.openVaults.noMatch') : null },
    isTooMany && text(t('memory.openVaults.tooMany', { count: MORE_MOST + 1 }), 'bad'),
    text(t('memory.openVaults.applies'), 'fine'),
    { type: 'saving', reset: null, cancel: change ? act('open-cancel', t('memory.ask.no'), { draft: null, of: 'open', isLeft: false }) : null, save: act('open-save', t('memory.openVaults.save'), change && !isTooMany ? { change } : { look: {} }, { look: 'main', isOff: !change || isTooMany }) },
  ]);
}
const openCount = (open, on, t) => t('memory.openVaults.count', { on, total: open.vaults.length });

const DAY = 24 * 60 * 60 * 1000;
/** The last day of the lowest shelf, and of the one above it: a month, then six. */
const SHELF_DAYS = Object.freeze([30, 182]);
/** The number of a moment's day on the calendar, as it is where the panel is read. */
const dayOf = (at) => { const on = new Date(at); return Date.UTC(on.getFullYear(), on.getMonth(), on.getDate()) / DAY; };
/** Days on the calendar: what was read last evening was read yesterday. */
const daysSince = (iso, now) => Math.max(0, dayOf(now) - dayOf(Date.parse(iso)));

/** The shelf of a vault that last served then. One nobody saw serve is no archive before the router has watched for that long. */
function shelfNumber(usedAt, since, now) {
  const days = usedAt ? daysSince(usedAt, now) : Math.max(SHELF_DAYS[0] + 1, since ? daysSince(since, now) : 0);
  const at = SHELF_DAYS.findIndex((most) => days <= most);
  return at < 0 ? SHELF_DAYS.length : at;
}

const plural = (key, count, t) => t(`${key}.${count === 1 ? 'one' : 'many'}`, { count });

function readSaid(readAt, now, t) {
  if (!readAt) return t('memory.library.neverRead');
  const days = daysSince(readAt, now);
  if (days === 0) return t('memory.library.readToday');
  return days <= 60 ? plural('memory.library.readDays', days, t) : t('memory.library.readMonths', { count: Math.round(days / 30) });
}

/**
 * The project's vaults on the table, the others on the shelves: nothing the
 * tabs would not say. The family vault is not named here, its tab does it. A
 * favourite bears a star, and comes before the others of its pile; only they stay
 * on the shelves when asked (`isOnlyStarred`). The table always says what the project uses.
 */
function brainOf(project, controls, { isOpen, isOnlyStarred }, isFamilyHidden, now, t) {
  const vaults = project.status === 'known' ? project.vaults : [];
  const library = controls?.library ?? null;
  const primary = primaryOf({ vaults });
  const linked = secondariesOf({ vaults });
  const family = familyOf({ vaults });
  const isStar = (name) => name !== null && controls?.favourites?.includes(name) === true;
  const starSaid = (name) => isStar(name) && t('memory.library.favourite');
  const familyTab = isFamilyHidden ? 'workspace' : 'family';
  const tipOf = (name, known, right, pages, ...more) => [
    name, known?.description ? oneLine(known.description) : t('memory.describe.none'),
    [right, pages !== null && plural('memory.library.pages', pages, t)].filter(Boolean).join(' · '), known ? readSaid(known.readAt, now, t) : null, ...more,
  ].filter(Boolean);
  const onTable = (vault, tab) => {
    const known = bookNamed(controls, vault.name);
    const pages = known?.notes ?? null;
    const isFamily = vault === family;
    const name = isFamily ? t('memory.tab.family') : oneLine(vault.name);
    const tier = TIERS.some((r) => r.tier === vault.writeTier) ? vault.writeTier : null;
    const right = t(tier ? `mode.${tier}` : 'memory.rights.unknown');
    return { name, tier, pages, tab, isFamily, isPaused: vault.paused === true, isStarred: isStar(vault.name), tip: tipOf(name, known, isFamily ? `${t('memory.library.family')}, ${right}` : right, pages, vault.paused && t('memory.secondary.paused'), starSaid(vault.name)) };
  };
  const taken = new Set(vaults.map((v) => v.name));
  const shelves = [...SHELF_DAYS, null].map(() => []);
  const byUse = [...(library?.books ?? [])].sort((a, b) => Number(isStar(b.name)) - Number(isStar(a.name)) || order(b.usedAt ?? '', a.usedAt ?? '') || order(a.name ?? '', b.name ?? ''));
  for (const book of byUse) {
    // Read before the family vault was put away: from here on it has no name.
    if (!family && book.name !== null && book.name === controls.familyName) continue;
    const pages = book.notes ?? null;
    // On the table.
    if (book.name !== null && taken.has(book.name)) continue;
    const right = book.tier ? t('memory.library.elsewhere', { right: t(`mode.${book.tier}`) }) : t('memory.library.unused');
    shelves[shelfNumber(book.usedAt, library.since, now)].push(
      { name: book.name === null ? null : oneLine(book.name), tier: book.tier ?? null, pages, isStarred: isStar(book.name), tip: book.name === null ? [t('memory.library.unnamed')] : tipOf(oneLine(book.name), book, right, pages, starSaid(book.name)) });
  }
  // Not in use here, it is back on its shelf, without its name.
  if (!family && controls?.family === 'ready') shelves[0].push({ name: t('memory.tab.family'), tier: null, isFamily: true, pages: null, tab: familyTab, tip: [t('memory.tab.family'), t('memory.library.familyOff')] });
  const tabled = vaults.map((v) => v.name).filter(isStar).length;
  const starred = tabled + shelves.flat().filter((b) => b.isStarred).length;
  const isFiltered = isOnlyStarred && starred > 0;
  const drawing = project.status !== 'known' ? null : {
    project: project.label ? oneLine(project.label) : t('memory.projectUnknown'),
    names: { primary: t('memory.library.primary'), secondaries: plural('memory.library.secondaries', linked.length, t), withFamily: t('memory.library.withFamily') },
    primary: primary ? onTable(primary, 'main') : null, secondaries: linked.map((v) => onTable(v, 'secondary')),
    // The primary itself may be the family's: it is not there twice.
    family: family && family !== primary ? onTable(family, familyTab) : null,
    shelves: isFiltered ? shelves.map((books) => books.filter((b) => b.isStarred || b.isFamily)) : shelves, more: t('memory.library.more', { count: '{count}' }), hooks: t('memory.brain.hooksShort'),
  };
  const shown = drawing ? [drawing.primary, ...drawing.secondaries, ...drawing.shelves.flat()].filter((b) => b && !b.isFamily) : [];
  const legend = [...TIERS.map((r) => r.tier).reverse().filter((tier) => shown.some((b) => b.tier === tier)),
    ...(shown.some((b) => b.tier === null) ? ['none'] : []),
    ...(drawing?.family || drawing?.primary?.isFamily || shelves[0].some((b) => b.isFamily) ? ['family'] : [])];
  return {
    isOpen, label: t(isOpen ? 'memory.brain.hide' : 'memory.brain.show'), alt: t('memory.brain.alt'),
    caption: plural('memory.library.uses', vaults.length, t),
    star: starred === 0 ? null : { label: t('memory.primary.favourites', { count: starred }), tip: t(isFiltered ? 'memory.library.showAll' : 'memory.library.showStarred'), isOn: isFiltered },
    legend: legend.map((key) => ({ key, text: t(['writable', 'soft', 'locked'].includes(key) ? `mode.${key}` : `memory.library.legend.${key}`) })),
    drawing,
  };
}

/** Is the family's tab left out? Hidden by the person, and only while the family vault is not in use here. */
const isFamilyHidden = (project, controls) => controls?.hidesFamily === true && project.status === 'known' && !familyOf(project);

/** The tab that is drawn for the one chosen: the main one in the place of the family's, left out since. */
export const tabInSight = (tab, project, controls) => (tab === 'family' && isFamilyHidden(project, controls) ? 'main' : tab);

/**
 * @param {{ project: PanelProject, recent?: PanelRecent|null, others?: Record<string, PanelRecent>, controls?: PanelControls|null,
 *   conventions?: PanelConventions|null, memory?: PanelMemory|null, checkedAt?: string|null }} facts `others`: the last files of the vaults that are not
 *   the primary; `checkedAt`: when the vaults were asked whether they answer, where that is not at each reading
 * @param {{ t: Words, now: number, tab?: string, doing?: PanelDoing, isBrainOpen?: boolean, isOnlyStarred?: boolean, picks?: number }} here `isOnlyStarred`: the library's shelves show the favourites alone; `picks`: how many vaults a page of the picker has room for
 * @returns {MemoryView}
 */
export function memoryView({ project, recent = null, others = {}, controls = null, conventions = null, memory = null, checkedAt = null }, { t, now, tab = 'main', doing: given = {}, isBrainOpen = false, isOnlyStarred = false, picks }) {
  // Its pages take the place of the tabs: the workspace is no memory.
  const isWorkspace = WORKSPACE_PAGES.includes(tab);
  const tabs = MEMORY_TABS.filter((id) => id !== 'family' || !isFamilyHidden(project, controls));
  const selected = isWorkspace || MEMORY_TABS.includes(tab) ? tabInSight(tab, project, controls) : 'main';
  const { made } = given;
  const doing = made && !isOfScreen(made, project, selected, given) ? { ...given, elsewhere: oneLine(made.vault ?? t(`memory.tab.${tabGroup(made.tab)}`)) } : given;
  const draw = { main: mainTab, secondary: secondaryTab, family: familyTab, workspace: workspacePage, hooks: hooksPage, display: displayPage, admin: adminPage, 'open-vaults': openVaultsPage }[selected] ?? adminForm(selected);
  const label = project.label ? oneLine(project.label) : null;
  const screen = withoutProject(project, t) ?? draw(project, { recent, others, controls, conventions, memory, checkedAt }, { t, now, doing, picks });
  // A mere sentence takes the place of a tile: how the last change ended is still said, first. Beside no setting, « done » need not wait for those read after it.
  const ended = screen.kind === 'message' ? noticeOf(doing.isDone ? { ...doing, ended: 'done' } : doing, t) : null;
  const brain = brainOf(project, lastKnown(controls), { isOpen: isBrainOpen, isOnlyStarred }, isFamilyHidden(project, controls), now, t);
  const isOverSettings = isWorkspace && Boolean(brain.drawing) && brain.isOpen;
  const isGearOn = isWorkspace && !isOverSettings;
  return {
    title: t('memory.title'),
    project: { title: t('nav.workspace'), name: label ?? (project.status === 'reading' ? '…' : t('memory.projectUnknown')) },
    tabs: isWorkspace ? [] : tabs.map((id) => ({ id, label: t(`memory.tab.${id}`), isSelected: id === selected, tip: id === 'main' ? t('memory.tip.main') : null })),
    settings: isWorkspace ? settingsOf(selected, project, t) : null,
    // Always in sight: in the settings it leads back, as their own button does.
    gear: { id: 'workspace', icon: 'settings', label: t(isGearOn ? 'memory.settings.leave' : 'memory.settings'), tip: t(isGearOn ? 'memory.settings.leaveTip' : 'memory.settings'), isOn: isGearOn, go: isOverSettings ? null : isWorkspace ? 'main' : 'workspace' },
    screen: ended ? { ...screen, lines: [ended.text, ...screen.lines] } : screen,
    retry: t('link.retry'),
    list: { before: t('memory.list.before'), after: t('memory.list.after') },
    brain,
    place: placeOf(project, selected, screen),
  };
}

/** Which page is in sight, whatever brought it there: a press, or what was just read. Null where it cannot be told: a question hides its page, a project not read hides all. */
function placeOf(project, tab, screen) {
  if (project.status !== 'known' || screen.question || screen.page?.kind === 'question') return null;
  return JSON.stringify([tab, screen.kind, screen.id ?? screen.name ?? screen.heading ?? null, screen.page?.kind ?? null]);
}

/** Has the page a link was asked from gone, without a press that would have dropped it? It is then forgotten for good. */
export const isLinkPast = (link, place) => Boolean(link?.place) && place !== null && link.place !== place;

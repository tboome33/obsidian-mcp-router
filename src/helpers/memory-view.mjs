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
 *   family?: boolean, writeTier: Tier|null, paused?: boolean, exclusive?: boolean, isAsked?: boolean, isUnlisted?: boolean, state: VaultState }} PanelVault `isAsked`: `state` is what it answered at `checkedAt`; `isUnlisted`: the router has no line for it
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
 * `settled`, the linked vaults that are neither unlinked nor made the primary from here;
 * `isFixedUnread`, the rights written for the whole computer could not be read; `isFamilyUnread`, which vault is the family's is not known, and `familyWhy`, why, where asking again may help; `isFamilyOff`, activating it is turned off for the whole computer; `familyVaults`, those that could be the family vault.
 * @typedef {'ClaudeAsk'|'Hybrid'|'off'} Enrichment
 * @typedef {'primary'|'secondary'|'family'} Place
 * @typedef {{ links?: boolean, enrichment?: Enrichment|null, inForce?: string|null, search?: 'auto'|'ask'|'never'|null, fixed?: string[], primaryBeside?: Tier|'never', settled?: string[], openable?: string[],
 *   library?: Library|null, canDescribe?: boolean, candidates?: { name: string, kind: 'local'|'remote', isReadOnly?: boolean }[]|null, counts?: Record<Place, number>, hidesFamily?: boolean,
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
 *   | { action: 'convention', value: string, isOn: boolean, vault?: string }
 *   | { action: 'pause', value: string, isOn: boolean } | { action: 'open', value: string } | { action: 'add'|'remove', value: string, more?: string[] }
 *   | { action: 'reach', value: 'linked'|'primary' } | { action: 'search', value: 'auto'|'ask'|'never' }
 *   | { action: 'describe', value: string, vault?: string } | { action: 'count', value: string } | { action: 'family-tab', value: 'shown'|'hidden' }
 *   | { action: 'family', value: 'on'|'off' } | { action: 'family-vault', value: string, isActive?: boolean } | { action: 'hook'|'open-vault', value: string, isOn: boolean }} PanelChange
 *   (`count`: `primary:30`, a place and a number; `more`: the other vaults moved by the same press, `namesIn`)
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
 *   isSent?: boolean, isAskedElsewhere?: boolean, isDone?: boolean, ended?: string|null, detail?: string|null, isChecking?: boolean, isSuggesting?: boolean, picks?: { left?: string[], right?: string[] }, find?: string, lack?: 'left'|'right'|null, made?: { tab: string, vault: string|null }|null, link?: PageLink|null, card?: { id: string, isOpen: boolean }|null }} PanelDoing
 *   (`card`: the one in use among those that can be turned on or off: its page is in sight, and its help unfolded where `isOpen`)
 *   (`link`: the last web page asked for from the page in sight; it goes with that page, and takes nothing from how a change ended)
 *   (`made`: the tab the last change was asked in, and the vault it is about, `madeIn`; `isDone`: it was made, and the settings after it are not read yet)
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
 *     isKnown: boolean, canChange: boolean, isOpen: boolean, toggle: string, tip: string|null, what: string|null, confirm: { tier: Tier, label: string }|null, vault: string|null }} Rights
 * @typedef {{ kind: 'vault', name: string, state: VaultState, tone: 'ok'|'off'|'bad'|'unknown', stateText: string, stateTip: string,
 *   rights: Rights,
 *   notes: { text: string, tone: 'plain'|'warning' }[], blocks: Block[], acts: Act[],
 *   recent: { title: string, count: string|null, files: { path: string, when: string }[], note: string, sort: { label: string, title: string, next: 'date'|'name' }|null, canRetry: boolean },
 *   doors: { page: 'primary'|'conventions', label: string, tip: string|null, isOpen: boolean }[],
 *   page: PrimaryPage | ConventionsPage | QuestionPage | null, notice: { text: string, tone: 'plain'|'warning' }|null,
 *   isBusy: boolean, badge: string, soon: string|null }} VaultScreen
 *   (`rights`: the one in force alone; unfolded, `tiers` are the choices and `confirm` sends the one picked, null while it is the one in force;
 *   `vault`: whose right it is, null for the primary; `blocks`: above the files; `acts`: at the tile's foot)
 *
 * The other screens are made of BLOCKS, a small vocabulary each application draws once. An `Act` is a button and
 * what it does: put something on screen, ask for one change, go to a tab, or have the application read, open or explain something.
 * @typedef {{ show: PanelDoing } | { step: { id: string, isOpen: boolean } } | { change: PanelChange } | { tab: string } | { conventions: string } | { read: 'states' } | { suggest: string } | { tick: string, side: 'left'|'right' } | { move: 'left'|'right' } | { open: 'closed' } | { guide: string } | { link: string } | { console: string }} Do
 * @typedef {{ id: string, label: string, look: 'main'|'plain'|'bare', do: Do, isOff: boolean, tip: string|null }} Act
 * @typedef {{ id: string, label: string, what: string|null, isChosen: boolean, do: Do|null }} Option
 * @typedef {'plain'|'quiet'|'warning'|'strong'} Tone
 * @typedef {{ type: 'text', text: string, tone: Tone, acts: Act[] }
 *   | { type: 'choice', id: string, label: string, options: Option[] }
 *   | { type: 'chips', id: string, label: string, options: Option[] }
 *   | { type: 'check', id: string, label: string, what: string|null, isOn: boolean, do: Do|null }
 *   | { type: 'action', id: string, title: string, count: string|null, what: string, how: string|null, acts: Act[] }
 *   | { type: 'number', id: string, label: string, value: number, min: number, max: number, place: Place|null }
 *   | { type: 'entry', id: string, label: string, value: string, max: number, send: string, vault: string|null, of: string }
 *   | { type: 'select', id: string, label: string, options: { name: string, label: string }[], picked: string, show: PanelDoing }
 *   | { type: 'acts', acts: Act[] }
 *   | { type: 'transfer', id: string, left: Side, right: Side, find: { label: string, value: string, send: string }|null, acts: (Act & { sign: string, stacked: string })[], hint: string|null, hintStacked: string|null }
 *   | { type: 'meter', title: string, label: string, percent: number|null, isLow: boolean, lines: string[] }
 *   | { type: 'box', id: string, title: string, count: string|null, blocks: Block[] }
 *   | { type: 'vault', id: string, name: string, tone: 'ok'|'off'|'bad'|'unknown', stateText: string, stateTip: string, isPaused: boolean, rights: Rights,
 *       lines: { text: string, tone: Tone }[], files: { path: string, when: string }[], note: string|null, acts: Act[] }} Block
 *   (`action`: something done elsewhere, its button beside what it says; `entry`: a line to write, a vault's description; `number`: `place` is null while it cannot be changed; `select`: picking puts `show` on screen, with the name in `pick`)
 *   (`transfer`: two lists of names to tick, and an arrow each way; `stacked`: the same where one is under the other; `find`: narrows the left one)
 * @typedef {{ id: 'left'|'right', title: string, empty: string, rows: { name: string, label: string, note: string, isPicked: boolean, do: Do|null }[] }} Side
 * @typedef {{ kind: 'blocks', id: string, heading: string, parts: { id: string, label: string, isChosen: boolean, do: Do|null }[], acts: Act[], back: Act|null, blocks: Block[], items: Block[],
 *   cards?: CardSet|null, count?: string|null, leave?: Act,
 *   question: QuestionPage|null, notice: { text: string, tone: 'plain'|'warning' }|null, isBusy: boolean }} BlocksScreen
 *   (`parts`: the pages of this tab, in sight on each of them, in the place of its heading; the one shown leads nowhere, or what is ticked there would be lost; `items`: a list as long as the vaults are many; `question`: alone on screen until it is answered)
 * @typedef {{ kind: 'primary', title: string, back: string, cancel: string, label: string, choices: { name: string, label: string }[], picked: string|null, pick: string, keep: { label: string, isOn: boolean, isFixed: boolean }|null, note: string }} PrimaryPage
 * @typedef {{ kind: 'conventions', vault: string|null, title: string, back: string, scope: string, count: string|null,
 *   note: { text: string, tone: 'plain'|'warning' }|null, open: string|null, canRetry: boolean,
 *   cards: CardSet|null }} ConventionsPage
 *   (`open`: the button that opens the closed vault)
 * What can be turned on or off, one card each, a few at a time (`cardsInSight`): a vault's conventions and a workspace's hooks look and behave alike.
 * @typedef {Act & { name: string }} NamedAct `name`: what a screen reader says, where several buttons bear the same word
 * @typedef {{ id: string, name: string, what: string, isOn: boolean, isAlways: boolean, state: string, note: string|null, turn: NamedAct|null, fold: NamedAct|null, hasWords: boolean, other: { state: string, turn: NamedAct }|null,
 *   help: { lines: string[], guide: NamedAct|null }|null, question: QuestionPage|null }} Card
 *   (`isAlways`: never changed, so no switch; `turn`: what its switch does, null where it cannot be changed from here; `fold`: unfolds its help, or folds it; `hasWords`: that help is more than the button of the guide; `other`: what it shows in the other state, null for one never changed from here; `help`: null while folded; `question`: asked in the card, in the place of the rest)
 * @typedef {{ id: string, at: string|null, page: string, before: string, after: string, more: string, cards: Card[] }} CardSet `at`: the card in use, whose page is in sight; `more`: the word that unfolds a card
 * @typedef {{ id: string, label: string, name: string, isChosen: boolean, do: Do|null }} CardStep a button of the bar under the cards; `do`: null for the page in sight, and past the ends
 * What belongs to the workspace, behind its own button; the conventions belong to the vault, in its tile.
 * @typedef {{ kind: 'workspace', title: string, scope: string, note: string|null, enrichment: { title: string,
 *   options: { mode: Enrichment, label: string, isChosen: boolean, isShown: boolean }[], text: string, inForce: string|null,
 *   choose: { mode: Enrichment, label: string, isDone: boolean }, hint: string|null, question: QuestionPage|null }|null,
 *   notice: { text: string, tone: 'plain'|'warning' }|null, isBusy: boolean, question: QuestionPage|null, blocks: Block[] }} WorkspaceScreen
 *   (`isChosen`: in force; `isShown`: the tab in sight; `question`: put under the tabs, which stay)
 * @typedef {{ kind: 'question', title: string, lines: string[], yes: string, no: string, other?: string }} QuestionPage `other`: a second yes, that does less (`agreedTo`)
 * @typedef {{ title: string, project: { title: string, name: string },
 *   tabs: { id: string, label: string, isSelected: boolean }[],
 *   pages: { back: Act, parts: BlocksScreen['parts'] } | null,
 *   workspace: { id: 'workspace', label: string, tip: string, isOpen: boolean },
 *   screen: MessageScreen | VaultScreen | WorkspaceScreen | BlocksScreen, retry: string, list: { before: string, after: string }, brain: Brain, place: string|null }} MemoryView
 *   (every `tip`, and `stateTip`, is the help shown while the pointer rests on that part;
 *   `workspace`: the button at the top right, beside the tabs that are the three memories; `pages`: its own pages, which take the place of the tabs)
 * The library, folded under the title until the person opens it. `drawing`: what memory-look.mjs draws, null while no
 * project is known. `more`: how many of the project's vaults a pile leaves out, and the button to them.
 * @typedef {{ isOpen: boolean, label: string, alt: string, legend: { key: string, text: string }[], caption: string, drawing: object|null }} Brain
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
function when(iso, now, t) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const vars = {
    day: two(d.getDate()), month: two(d.getMonth() + 1), year: d.getFullYear(), time: `${two(d.getHours())}:${two(d.getMinutes())}`,
  };
  return t(d.getFullYear() === new Date(now).getFullYear() ? 'memory.when' : 'memory.whenYear', vars);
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
function recentOf(recent, now, t, { sort = 'date', most = RECENT_DEFAULTS.primary, who = null } = {}) {
  const title = t('memory.recent');
  const nothing = (note) => ({ title, count: null, files: [], note, sort: null, canRetry: recent?.status === 'unreadable' });
  const status = recent?.status ?? 'reading';
  if (status === 'reading') return nothing(t('memory.recent.reading'));
  // Not asked for, and why.
  if (status === 'away') return nothing(t(recent.why));
  if (status !== 'found' && status !== 'short') {
    return nothing(t(status === 'unavailable' ? 'memory.recent.notAllowed' : 'memory.recent.unreadable'));
  }
  const all = latestOf(recent, most);
  const latest = who === null ? all : all.filter((f) => folderOf(f.path) === who);
  // The last ones first: sorting orders what is shown, and never changes which files are.
  const isByName = sort === 'name';
  if (isByName) latest.sort((a, b) => order(nameKey(a.path), nameKey(b.path)) || order(a.path, b.path));
  const files = latest.map((f) => ({ path: oneLine(f.path), when: when(f.at, now, t) }));
  const refused = status === 'short' && recent.rule ? t('memory.recent.shortRefused', { rule: oneLine(recent.rule) }) : null;
  if (files.length === 0) return nothing(refused ?? t(status === 'short' ? 'memory.recent.shortNone' : 'memory.recent.none'));
  return {
    title,
    count: files.length === 1 ? t('memory.recent.one') : t('memory.recent.many', { count: files.length }),
    files,
    note: refused ?? t(status === 'short' ? 'memory.recent.short' : 'memory.recent.source'),
    sort: files.length < 2 ? null : { label: t(isByName ? 'memory.sort.name' : 'memory.sort.date'), title: t(isByName ? 'memory.sort.toDate' : 'memory.sort.toName'), next: isByName ? 'date' : 'name' },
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
 * in use, and that may be written in. Read only or paused, that is lifted
 * first, on purpose. A project restricted to its primary has none: changing it
 * would lift the restriction without a word; so would it a saved one, lifted
 * for this session alone. Nor one whose name another could be drawn as: the
 * question may say that it is no longer linked.
 */
export function primaryChoices(project, controls) {
  const primary = primaryOf(project);
  if (!primary || primary.exclusive || project.isLimitSaved || !isPlainName(primary.name)) return [];
  return project.vaults.filter((v) => v.role === 'secondary' && !v.family && !v.paused && !controls?.settled?.includes(v.name)
    && v.writeTier !== 'locked' && v.state !== 'disabled' && v.state !== 'incomplete' && isPlainName(v.name)).map((v) => v.name);
}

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

/** Is this change one the panel offers in this state? What is already so is no change. */
export function isOffered(change, { project, controls, conventions = null }) {
  if (controls?.status !== 'allowed') return false;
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
  if (!primary) return change?.action === 'primary' && project.primaryAbsence === 'none' && isCandidate && isPlainName(change.value);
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
    case 'open': case 'count': case 'family-tab': case 'describe':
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
      return change.isOn ? ask(t('memory.ask.openVault', { vault: value }), [t('memory.ask.openVaultWhat')]) : null;
    case 'hook': {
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
    t('memory.ask.primaryWhat', { vault: value }),
    primary && (change.keepOld ? t(primary.writeTier === 'locked' ? 'memory.ask.primaryKeptLocked' : KEPT_BESIDE[controls?.primaryBeside ?? 'soft'], { vault: name }) : t('memory.ask.primaryLeft', { vault: name })),
    // Not linked, nothing kept for this project holds it back any more.
    primary && !change.keepOld && t('memory.ask.removeReach'),
    primary && !change.keepOld && limitLost(project, primary.name, t),
  ]);
}

/** The rights of the former primary, once a secondary. */
const KEPT_BESIDE = Object.freeze({ soft: 'memory.ask.primaryKept', locked: 'memory.ask.primaryKeptReadOnly', writable: 'memory.ask.primaryKeptWritable' });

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

/** How many cards a page holds, where there is room for them. */
const CARDS_LEAST = 2;
/** How many page numbers the bar shows, around the one in sight: more would push it out of a narrow panel. */
const STEPS_MOST = 5;

/**
 * What can be turned on or off, one card each: the same for the conventions of a vault and the hooks of a workspace.
 * `base`: the page they are on, as `show` puts it on screen; `question`: about one of them, and then asked in its card.
 * @returns {CardSet}
 */
function cardSet(id, items, base, question, doing, t) {
  const asked = question ? doing.asking.value : null;
  return {
    id, at: asked ?? doing.card?.id ?? null, page: t('memory.card.page', { n: '{n}', total: '{total}' }), before: t('memory.card.before'), after: t('memory.card.after'), more: t('memory.card.more'),
    cards: items.map(({ change, canTurn, more, example, guide, ...one }) => {
      const isOpen = asked === null && doing.card?.isOpen === true && doing.card.id === one.id;
      return {
        ...one,
        turn: change && { ...act(`turn-${one.id}`, t(one.isOn ? 'memory.card.turnOff' : 'memory.card.turnOn'), { change }), name: t(one.isOn ? 'memory.conventions.turnOff' : 'memory.conventions.turnOn', { name: one.name }) },
        hasWords: Boolean(more || example),
        // Once pressed: what its page keeps room for, whichever of the two takes more lines.
        other: !canTurn ? null : { state: t(one.isOn ? 'memory.card.off' : 'memory.card.on'), turn: { ...act(`turn-${one.id}`, t(one.isOn ? 'memory.card.turnOn' : 'memory.card.turnOff'), {}), name: one.name } },
        fold: more || guide ? { ...act(`fold-${one.id}`, t(isOpen ? 'memory.card.less' : 'memory.card.more'), { show: { ...base, card: { id: one.id, isOpen: !isOpen } } }), name: `${t(isOpen ? 'memory.card.less' : 'memory.card.more')} : ${one.name}` } : null,
        help: isOpen ? { lines: [more, example].filter(Boolean), guide: guide && { ...act(`guide-${one.id}`, t('memory.card.guide'), { link: guide }), name: `${t('memory.card.guide')} : ${one.name}` } } : null,
        question: asked === one.id ? question : null,
      };
    }),
  };
}

/** The card in use once this is asked: the one it is about, so that it stays in sight whatever is said above it. */
export const cardAfter = (change, card) => (['convention', 'hook'].includes(change.action) ? { id: change.value, isOpen: card?.id === change.value && card?.isOpen === true } : card);

/**
 * The page of cards in sight, of these `pages`: the one that holds the card in use; and the bar to the others.
 * `step` changes the card alone: what was said stays, or its room would hold another card and the page would not be the next one.
 * @param {CardSet} set
 * @param {string[][]} pages the ids of their cards
 * @returns {{ cards: Card[], bar: CardStep[] }}
 */
export function cardsInSight(set, pages) {
  const total = pages.length;
  const shown = Math.max(0, pages.findIndex((ids) => ids.includes(set.at)));
  const to = (n, id, label, name) => ({ id: `cards-${id}`, label, name, isChosen: id === String(n + 1) && n === shown,
    do: n < 0 || n >= total || n === shown ? null : { step: { id: pages[n][0], isOpen: false } } });
  const from = Math.max(0, Math.min(shown - Math.floor(STEPS_MOST / 2), total - STEPS_MOST));
  return {
    cards: set.cards.filter((card) => pages[shown]?.includes(card.id)),
    bar: total < 2 ? [] : [
      to(shown - 1, 'before', '‹', set.before),
      ...Array.from({ length: Math.min(STEPS_MOST, total) }, (_, i) => from + i).map((n) => to(n, String(n + 1), String(n + 1), set.page.replace('{n}', String(n + 1)).replace('{total}', String(total)))),
      to(shown + 1, 'after', '›', set.after),
    ],
  };
}

/**
 * The same in the room there is, so that the bar stays in sight: each page holds as many as fit there folded, two at least.
 * The pages are made for `pageRoom`, the room there is while nothing is said: what is said, unfolded or asked about leaves
 * every card on its page. Where the others have too little room left, as few as needed keep their name alone (`slim`): the
 * lowest first, so that the one in use stays where it was pressed. Then that one has the page for itself.
 * @param {CardSet} set
 * @param {number} room
 * @param {(card: Card, isSlim: boolean) => number} sizeOf what a card takes, with the blank after it
 */
export function cardsThatFit(set, room, sizeOf, pageRoom = room) {
  /** @type {string[][]} */
  const pages = [];
  let left = 0;
  for (const card of set.cards) {
    // As it is folded, whatever it shows now: pressed, it stays on its page.
    const folded = { ...card, help: null, question: null, fold: card.fold && { ...card.fold, label: set.more } };
    const size = Math.max(sizeOf(folded, false), card.other ? sizeOf({ ...folded, ...card.other }, false) : 0);
    const page = pages.at(-1);
    if (page && (page.length < CARDS_LEAST || size <= left)) { page.push(card.id); left -= size; } else { pages.push([card.id]); left = pageRoom - size; }
  }
  const { cards, bar } = cardsInSight(set, pages);
  const used = Math.max(0, cards.findIndex((card) => card.id === set.at));
  const isUsed = Boolean(cards[used]?.help || cards[used]?.question);
  /** @type {string[]} */
  const slim = [];
  let over = cards.reduce((sum, card) => sum + sizeOf(card, false), 0) - room;
  // Nothing takes their room: two folded cards are the least, and stay whole.
  if (!isUsed && room >= pageRoom) return { cards, bar, slim };
  for (const card of [...cards.slice(used + 1).reverse(), ...cards.slice(0, used)]) {
    if (over <= 0) break;
    // With nothing to unfold, its name alone would leave no way back to its button.
    if (!card.fold) continue;
    slim.push(card.id);
    over -= sizeOf(card, false) - sizeOf(card, true);
  }
  if (over <= 0) return { cards, bar, slim };
  return isUsed ? { cards: [cards[used]], bar, slim: [] } : { cards, bar, slim };
}

/** The vault's conventions, one card each, or why there is none to show. */
function conventionsPage(project, vault, controls, conventions, question, doing, t, now) {
  const of = vault.role === 'primary' ? {} : { vault: vault.name };
  const page = {
    kind: 'conventions', vault: of.vault ?? null, title: t('memory.conventions.title'), back: t('memory.card.back'), scope: t('memory.conventions.scope'),
    count: null, note: null, open: null, canRetry: false, cards: null,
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
  const cardFor = ({ id, isOn }, change = null) => ({
    id, name: conventionName(id, t), what: conventionText(id, 'what', t) ?? t('memory.conventions.unknown'), isOn,
    isAlways: ALWAYS_ON.includes(id), state: t(ALWAYS_ON.includes(id) ? 'memory.card.always' : isOn ? 'memory.card.on' : 'memory.card.off'),
    // On or off: a card that changed its height once pressed could go to another page.
    note: id === NEEDS_A_VALUE ? t('memory.conventions.needsValue') : null,
    change: change && isOffered(change, { project, controls, conventions }) ? change : null, canTurn: change !== null && isWritable(vault),
    more: conventionText(id, 'more', t), example: conventionText(id, 'example', t),
    // One named as no page of the guide is: no address to send anyone to.
    guide: conventions.guides && /^[a-z0-9-]+$/.test(id) ? `${conventions.guides}${t('memory.conventions.guide', { id })}` : null,
  });
  const chosen = conventions.items.map(({ id, isOn }) => cardFor({ id, isOn }, { action: 'convention', value: id, isOn: !isOn, ...of }))
    .sort((a, b) => order(nameKey(a.name), nameKey(b.name)) || order(a.id, b.id));
  const items = [...ALWAYS_ON.map((id) => cardFor({ id, isOn: true })), ...chosen];
  return {
    ...page,
    cards: cardSet('conventions', items, { page: 'conventions', vault: of.vault ?? null }, question, doing, t),
    count: t(conventions.at ? 'memory.conventions.countAt' : 'memory.conventions.count', { on: items.filter((c) => c.isOn).length, total: items.length, when: conventions.at ? when(conventions.at, now, t) : '' }),
    note: isWritable(vault) ? null : { text: t(vault.writeTier === 'locked' ? 'memory.conventions.readOnly' : 'memory.conventions.unknownRights'), tone: 'plain' },
  };
}

/** The page open inside the tile, in place of the last files. */
function pageOf(project, vault, controls, conventions, doing, t, now) {
  // One about the enrichment is asked in the workspace's own page.
  const question = doing.asking?.action === 'enrichment' ? null : askedOf(project, controls, conventions, doing, t);
  // About one of the cards in sight, it is asked in that card.
  const isInCard = question !== null && doing.asking.action === 'convention' && isConventionsOf(project, doing, vault) && conventions?.status === 'found';
  if (question && !isInCard) return question;
  if (doing.page === 'primary' && vault.role === 'primary') {
    const primary = vault;
    const possible = controls.links ? primaryChoices(project, controls) : [];
    const isUnread = possible.length > 0 && controls.primaryBeside === undefined;
    const choices = isUnread ? [] : possible;
    const isOther = controls.primaryBeside === 'never';
    return {
      kind: 'primary', title: t('memory.primary.title'), back: t('memory.back'), cancel: t('memory.ask.no'), label: t('memory.primary.label'),
      choices: choices.map((name) => ({ name, label: oneLine(name) })),
      picked: choices.includes(doing.pick) ? doing.pick : choices[0] ?? null,
      pick: t('memory.primary.pick'),
      keep: choices.length > 0 ? { label: t(isOther ? 'memory.primary.keepNot' : primary.family ? 'memory.primary.keepFamily' : 'memory.primary.keep', { vault: oneLine(primary.name) }), isOn: !isOther && (primary.family === true || doing.keepOld !== false), isFixed: isOther || primary.family === true } : null,
      note: controls.links && !isPlainName(primary.name) ? `${oneLine(primary.name)} : ${t('memory.link.oddName')}` : t(!controls.links ? 'memory.links.elsewhere' : isUnread ? 'memory.primary.fixedUnread' : primary.exclusive ? 'memory.primary.exclusive' : project.isLimitSaved ? 'memory.primary.limitSaved' : choices.length > 0 ? 'memory.primary.note' : 'memory.primary.none'),
    };
  }
  return isConventionsOf(project, doing, vault) ? conventionsPage(project, vault, controls, conventions, question, doing, t, now) : null;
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

function workspacePage(project, controls, doing, t) {
  const has = ENRICHMENTS.includes(controls?.enrichment);
  const asked = doing.asking && doing.asking.action !== 'enrichment' ? askedOf(project, controls, null, doing, t) : null;
  const screen = {
    kind: 'workspace', title: t('config.enrich.title'), scope: t('memory.enrich.scope'), enrichment: null, note: null,
    notice: noticeOf(doing, t), isBusy: doing.isSent === true || controls?.status === 'reading', question: asked,
    blocks: workspaceBlocks(project, controls, t),
  };
  if (!controls) return { ...screen, note: t('memory.soon', { what: t('memory.action.enrichment') }) };
  if (controls.status === 'not-allowed') return { ...screen, note: t('memory.change.notAllowedHere') };
  if (controls.status === 'unreadable') return { ...screen, note: t('memory.change.unreadable') };
  if (!has) return { ...screen, note: t(controls.status === 'reading' ? 'memory.reading' : 'memory.enrich.elsewhere') };
  const inForce = controls.inForce ?? controls.enrichment;
  const question = doing.asking?.action === 'enrichment' ? askedOf(project, controls, null, doing, t) : null;
  const shown = [question && doing.asking.value, doing.mode, inForce].find((mode) => ENRICHMENTS.includes(mode)) ?? ENRICHMENTS[0];
  return {
    ...screen,
    enrichment: {
      title: t('memory.enrich.title'),
      options: ENRICHMENTS.map((mode) => ({ mode, label: t(`config.enrich.label.${mode}`), isChosen: mode === inForce, isShown: mode === shown })),
      text: t(`memory.enrich.${shown}`),
      inForce: ENRICHMENTS.includes(inForce) ? null : t('memory.enrich.other'),
      choose: { mode: shown, label: t(shown === inForce ? 'memory.enrich.isChosen' : 'memory.enrich.choose'), isDone: shown === inForce },
      // The question says it itself.
      hint: question ? null : t('memory.enrich.hint'),
      question,
    },
  };
}

const ENDS = Object.freeze({
  done: 'plain', declined: 'plain', 'no-answer': 'warning', 'cannot-ask': 'warning', busy: 'warning',
  stale: 'warning', refused: 'warning', 'not-allowed': 'warning', failed: 'warning', unsure: 'warning',
  'no-bridge': 'warning', slow: 'warning', twice: 'warning', opening: 'plain', unread: 'warning',
  // A description asked of the AI: written in the field, or, where only the discussion reaches it, asked there.
  suggested: 'plain', 'suggested-there': 'plain', 'suggest-empty': 'warning', 'suggest-silent': 'warning', 'suggest-not-allowed': 'warning', 'suggest-failed': 'warning',
});

/** A web page that did not open, or that the application says nothing of: its address is given, to be copied. */
const LINK_ENDS = Object.freeze({ 'not-opened': 'memory.link.notOpened', unsure: 'memory.link.openUnsure' });

/** The pages of the workspace's button. The last one is opened from the administration. */
const WORKSPACE_PAGES = Object.freeze(['workspace', 'hooks', 'admin', 'open-vaults']);
const tabGroup = (tab) => (WORKSPACE_PAGES.includes(tab) ? 'workspace' : tab);

/** The changes whose value is a vault's name; those that are the primary's where they name no vault. */
const OF_THEIR_VALUE = ['open', 'pause', 'add', 'remove', 'primary', 'family-vault'];
const OF_THE_PRIMARY = ['rights', 'convention', 'describe'];

/** Where a change is asked: its tab, and the vault it is about; null for one about the workspace. */
export const madeIn = (change, tab, primary) => ({
  tab, vault: change.more ? null : change.vault ?? (OF_THEIR_VALUE.includes(change.action) ? change.value : OF_THE_PRIMARY.includes(change.action) ? primary || null : null),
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
  const detail = doing.detail ? ` ${t('memory.detail', { detail: oneLine(doing.detail) })}` : '';
  return { text: `${t(`memory.change.${doing.ended}`)}${detail}`, tone: ENDS[doing.ended] };
}

/** What this tile lets the person change, and what it says of the rest. */
function changesOf(project, vault, controls, conventions, doing, t, now) {
  const soon = (...what) => t('memory.soon', { what: [...(vault.state === 'closed' ? [t('memory.action.open')] : []), ...what].join(', ') });
  const shut = (text) => ({ canChange: false, doors: [], page: null, notice: noticeOf(doing, t), isBusy: false, soon: text });
  // An application that offers no change says which ones are missing.
  if (!controls) return shut(soon(t('memory.action.rights'), ...(vault.role === 'primary' ? [t('memory.action.changePrimary')] : []), t('memory.action.conventions')));
  // The conventions stay in sight while the settings are read, with nothing to press: another card unfolded would forget how the change ended.
  if (controls.status === 'reading') return { ...shut(null), isBusy: true, page: isConventionsOf(project, doing, vault) ? conventionsPage(project, vault, controls, conventions, null, doing, t, now) : null };
  if (controls.status !== 'allowed') return shut(t(controls.status === 'not-allowed' ? 'memory.change.notAllowedHere' : 'memory.change.unreadable'));
  const page = pageOf(project, vault, controls, conventions, doing, t, now);
  // A question on screen is answered before anything else is offered.
  const isAsking = page?.kind === 'question';
  // The conventions are not the place to change the primary.
  const doors = isOutOfReach(project, vault) ? [] : page?.kind === 'primary' ? ['primary'] : page?.kind === 'conventions' || vault.role !== 'primary' ? ['conventions'] : ['primary', 'conventions'];
  return {
    // A secondary's rights are changed in the list it is in, the others' where they are shown.
    canChange: vault.role === 'primary' && controls.links === true && !isAsking,
    doors: isAsking ? [] : doors.map((id) => ({ page: id, label: t(`memory.door.${id}`), tip: id === 'conventions' ? t('memory.tip.conventions') : null, isOpen: doing.page === id })),
    page,
    notice: noticeOf(doing, t) ?? (controls.links || vault.role !== 'primary' ? null : { text: t('memory.links.elsewhere'), tone: 'plain' }),
    isBusy: doing.isSent === true,
    soon: page?.kind === 'conventions' && !conventions ? soon(t('memory.action.conventions')) : vault.state === 'closed' && !page?.open && !controls.openable?.includes(vault.name) ? soon() : null,
  };
}

/** What a right allows; where the vault is not reached for sure, that it takes that first. `words`: said short, or as in the question. */
const whatOf = (tier, isReached, t, words = 'memory.tip') => [t(tier === 'locked' ? 'memory.rights.locked' : `${words}.${tier}`), !isReached && t('memory.rights.whenReached')].filter(Boolean).join(' ');

/** The right in force in this vault, and the three choices once unfolded. */
function rightsOf(project, vault, { canChange, isBusy, doing, title }, t) {
  const chosen = TIERS.find((r) => r.tier === vault.writeTier);
  const isPrimary = vault.role === 'primary';
  const isReached = accessOf(project, vault) === 'On';
  const isUnfolded = canChange && doing.page === 'rights' && (isPrimary ? !doing.vault : doing.vault === vault.name);
  const picked = TIERS.find((r) => r.tier === doing.tier) ?? chosen;
  return {
    title,
    vault: isPrimary ? null : vault.name,
    tiers: TIERS.map((r) => ({
      ...r, label: t(`mode.${r.tier}`), what: whatOf(r.tier, isReached, t, 'memory.ask.rights'),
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
    confirm: isUnfolded && picked && picked !== chosen ? { tier: picked.tier, label: t('memory.rights.confirm') } : null,
  };
}

/** One vault on the whole screen: the primary, the family's, or a secondary whose conventions are open. */
function vaultScreen(project, vault, { recent, controls, conventions, checkedAt }, { t, now, doing, sort }, { title = t('memory.rights'), badge, most, who = null, blocks = [], acts = [] }) {
  const { canChange, ...changes } = changesOf(project, vault, controls, conventions, doing, t, now);
  const canOpen = vault.state === 'closed' && controls?.status === 'allowed' && controls.openable?.includes(vault.name) && !changes.page;
  // Where the states are read on a press alone: a project may have no other vault, and so no other button for it.
  const isAskedHere = controls && !controls.canOpenAll && !isOutOfReach(project, vault);
  const canCheck = isAskedHere && !vault.paused && ['not-checked', 'open', 'closed', 'unreachable'].includes(vault.state);
  return {
    kind: 'vault',
    name: oneLine(vault.name),
    state: vault.state,
    tone: TONES[vault.state] ?? 'unknown',
    stateText: stateOf(vault, t),
    // Open, its state is one word: a pointer on the dot is told a little more.
    stateTip: vault.state === 'open' ? t('memory.tip.open') : stateOf(vault, t),
    rights: rightsOf(project, vault, { canChange, isBusy: changes.isBusy, doing, title }, t),
    notes: notesOf(project, vault, t),
    recent: recentOf(recent, now, t, { sort, most, who }),
    badge,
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
const box = (id, title, blocks, count = null) => ({ type: 'box', id, title, count, blocks: blocks.filter(Boolean) });

/** What was known before a reading stays on screen while the next one runs: nothing can be pressed meanwhile (`isBusy`). */
const lastKnown = (controls) => (controls?.status === 'reading' && controls.links !== undefined ? { ...controls, status: 'allowed' } : controls);

/** A change, a check or a reading of the settings under way: nothing can be pressed. */
const isBusyWith = (doing, controls) => doing.isSent === true || doing.isChecking === true || doing.isSuggesting === true || controls?.status === 'reading';

/** A screen made of blocks; a question takes the place of all the rest until it is answered. */
function blocksScreen(id, heading, project, { controls }, { t, doing }, { parts = [], acts = [], back = null, blocks = [], items = [], cards = null, isNamed = false }) {
  const isBusy = isBusyWith(doing, controls);
  // Asked in a card, it leaves the page as it is.
  const question = doing.asking && !cards?.cards.some((c) => c.question) ? askedOf(project, controls, null, doing, t) : null;
  return {
    // `isNamed`: what stands above it says where one is already.
    kind: 'blocks', id, heading, isNamed, back, parts: question ? [] : parts,
    acts: question ? [] : acts.filter(Boolean), blocks: question ? [] : blocks.filter(Boolean), items: question ? [] : items, cards: question ? null : cards,
    question, notice: noticeOf(doing, t), isBusy,
  };
}

const mostOf = (controls, place) => controls?.counts?.[place] ?? RECENT_DEFAULTS[place];

const bookNamed = (controls, name) => controls?.library?.books.find((b) => b.name === name) ?? null;

/** What this vault holds, in the person's words, and the button to write it. */
function describedBlock(vault, controls, t) {
  if (controls?.status !== 'allowed' || !controls.canDescribe) return null;
  const said = bookNamed(controls, vault.name)?.description;
  return text(said ? oneLine(said) : t('memory.describe.none'), 'quiet', [describeAct(vault, said, t)]);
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

/** The page where it is written; written, it gives way to the tile, which shows it. */
function describePage(project, vault, facts, here) {
  const { t, doing } = here;
  const controls = lastKnown(facts.controls);
  const isAsked = doing.page === 'describe' && doing.ended !== 'done' && !doing.isDone && (doing.vault ?? null) === (vault.role === 'primary' ? null : vault.name);
  if (!isAsked || controls?.status !== 'allowed' || !controls.canDescribe) return null;
  return blocksScreen('describe', t('memory.describe.title', { vault: oneLine(vault.name) }), project, facts, here, {
    back: act('back', '←', { show: {} }, { tip: t('memory.describe.back') }),
    blocks: [
      text(t('memory.describe.what')),
      { type: 'entry', id: 'description', label: t('memory.describe.label', { count: DESCRIPTION_MOST }), value: bookNamed(controls, vault.name)?.description ?? '', max: DESCRIPTION_MOST, send: t('memory.describe.save'), vault: vault.role === 'primary' ? null : vault.name, of: vault.name },
      isSuggestible(vault, { project, controls }) && { type: 'acts', acts: [act('suggest', t('memory.suggest'), { suggest: vault.name })] },
      isSuggestible(vault, { project, controls }) && text(t(`memory.suggest.${controls.suggests}`, { count: TITLES_SENT }), 'quiet'),
    ],
  });
}

function mainTab(project, facts, here) {
  const { t, doing } = here;
  const vault = primaryOf(project);
  if (vault) {
    return describePage(project, vault, facts, here)
      ?? vaultScreen(project, vault, facts, here, { badge: t('primary.badge'), most: mostOf(facts.controls, 'primary'), blocks: [describedBlock(vault, lastKnown(facts.controls), t)].filter(Boolean) });
  }
  // Hidden, or not allowed here: the two are never told apart, nor from none.
  if (project.primaryAbsence !== 'none') return message(t('memory.primaryNotShown'), [t('memory.primaryNotShownWhy')]);
  const controls = lastKnown(facts.controls);
  const all = controls?.candidates ?? [];
  const isUnread = controls?.isFamilyUnread === true;
  const names = all.filter((v) => isPlainName(v.name));
  const odd = all.filter((v) => !isPlainName(v.name)).map((v) => `${oneLine(v.name)} : ${t('memory.link.oddName')}`);
  if (names.length === 0) return message(t('memory.noPrimary'), [t('memory.noPrimaryWhat'), ...(odd.length > 0 ? odd : [t(isUnread ? 'memory.noPrimaryUnread' : 'memory.noPrimaryNone')])], { canRetry: isUnread });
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
  const paged = doing.page === 'conventions' || doing.asking?.action === 'convention' ? vaults.find((v) => v.name === (doing.asking?.vault ?? doing.vault)) : null;
  if (paged && !paged.paused && !isOutOfReach(project, paged)) {
    return vaultScreen(project, paged, { ...facts, recent: facts.others?.[paged.name] }, here, {
      title: t('memory.secondary.rights'), badge: t('memory.badge.secondary'), most: mostOf(controls, 'secondary'),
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
        { type: 'acts', acts: [act('see-open-vaults', t('memory.openVaults.see'), { tab: controls.hasConsole ? 'open-vaults' : 'admin' })] },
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
    const writing = describePage(project, vault, facts, here);
    if (writing) return writing;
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
      title: t('memory.family.rights'), badge: t('memory.tab.family'), most, who, acts: [resume, change].filter(Boolean),
      blocks: [controls?.isFixedUnread && isResumeUnsaid(vault) && text(t('memory.secondary.pauseUnread'), 'quiet'), describedBlock(vault, controls, t), foldersBlock(recent, most, who, t), text(t('memory.family.shared'), 'quiet'), text(t('memory.family.membersSoon'), 'quiet')].filter(Boolean),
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
          act('family-register', t('memory.family.register'), { tab: 'admin' }),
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
  // Its button beside what it says: the whole page is seen at once.
  const line = (id, title, what, how, button, count = null) => ({ type: 'action', id, title, count, what, how: button ? null : how, acts: button ? [button] : [] });
  const one = (id, section) => line(`admin-${id}`, t(`memory.admin.${id}`), t(`memory.admin.${id}What`), t(`memory.admin.${id}How`),
    hasConsole ? act(`admin-open-${id}`, t(`memory.admin.${id}Do`), { console: section }) : null);
  const open = lastKnown(facts.controls)?.openVaults;
  return blocksScreen('admin', t('memory.admin'), project, facts, here, {
    isNamed: true,
    blocks: [
      text(t(hasConsole ? 'memory.admin.what' : 'memory.admin.elsewhere')),
      box('admin-vaults', t('memory.admin.vaults'), [
        line('admin-open-vaults', t('memory.openVaults'), t('memory.openVaults.what'), t('memory.openVaults.how'), hasConsole ? act('open-vaults', t('memory.openVaults.do'), { tab: 'open-vaults' }) : null, open ? openCount(open, t) : null),
        one('create', 'create'), one('register', 'register'), one('unregister', 'unregister'),
      ]),
      box('admin-router', t('memory.admin.router'), [
        one('update', 'general'),
        line('kiveshub', t('memory.workspace.kiveshub'), t('memory.workspace.kiveshubWhat'), null, null),
        hasConsole && line('admin-old', t('memory.admin.old'), t('memory.admin.oldWhat'), null, act('admin-open-old', t('memory.admin.oldDo'), { console: 'vaults' })),
      ]),
    ],
  });
}

/** Where one is among the workspace's pages, and the way back to the vaults. */
function workspacePages(page, t) {
  const shown = page === 'open-vaults' ? 'admin' : page;
  return {
    back: act('leave', t('memory.workspace.leave'), { tab: 'main' }, { tip: t('memory.workspace.leaveTip') }),
    parts: ['workspace', 'hooks', 'admin'].map((id) => ({ id, label: t(`memory.workspace.page.${id}`), isChosen: id === shown, do: id === page ? null : { tab: id } })),
  };
}

/** What Claude does by itself in this workspace. */
function hooksPage(project, facts, here) {
  const { t, doing } = here;
  const controls = lastKnown(facts.controls);
  const hooks = controls?.status === 'allowed' ? controls.hooks : undefined;
  const isOn = (h) => h.isOn || h.isEverywhere;
  const card = (id, state, holds, change = null) => ({
    id, name: t(`hook.${id}.name`), what: t(`hook.${id}`), isOn: holds, isAlways: state === 'always', state: t(`memory.card.${state}`), note: null,
    change: change && isOffered(change, { project, controls }) ? change : null, canTurn: change !== null && hooks.canChange === true,
    more: t(`hook.${id}.more`), example: t(`hook.${id}.example`),
    // One section each in the guide, under its technical name.
    guide: hooks.guides ? `${hooks.guides}${t('memory.conventions.guide', { id: '14-guide-des-hooks' })}#${id}` : null,
  });
  const question = hooks && doing.asking?.action === 'hook' ? askedOf(project, controls, null, doing, t) : null;
  const cards = hooks && cardSet('hooks', [
    ...hooks.always.map((id) => card(id, 'always', true)),
    ...hooks.chosen.map((h) => (h.isEverywhere ? card(h.name, 'everywhere', true) : card(h.name, h.isOn ? 'on' : 'off', h.isOn, { action: 'hook', value: h.name, isOn: !h.isOn }))),
  ], {}, question, doing, t);
  const count = hooks && t('memory.workspace.hooksCount', { on: hooks.always.length + hooks.chosen.filter(isOn).length, total: hooks.always.length + hooks.chosen.length });
  return { ...blocksScreen('hooks', t('memory.workspace.hooks'), project, facts, here, { isNamed: !hooks, cards, blocks: [
    controls && controls.status !== 'allowed' && text(t(controls.status === 'unreadable' ? 'memory.change.unreadable' : 'memory.change.notAllowedHere'), 'quiet'),
    hooks === undefined && controls?.status !== 'not-allowed' && controls?.status !== 'unreadable' && text(t('memory.reading'), 'quiet'),
    hooks === null && text(t('memory.workspace.hooksUnread'), 'quiet'),
    hooks && text(t(hooks.canChange ? 'memory.workspace.hooksWhat' : 'memory.workspace.hooksElsewhere'), 'quiet'),
  ] }), count: count || null, leave: act('cards-leave', `← ${t('memory.card.back')}`, { tab: 'main' }) };
}

/** The vaults every workspace of this computer reaches, linked there or not. */
function openVaultsPage(project, facts, here) {
  const { t } = here;
  const controls = lastKnown(facts.controls);
  if (controls?.hasConsole !== true) return adminPage(project, facts, here);
  const open = controls.openVaults;
  const vaults = open ? [...open.vaults].sort((a, b) => order(nameKey(a.name), nameKey(b.name))) : [];
  return blocksScreen('open-vaults', t('memory.openVaults'), project, facts, here, {
    back: act('back', '←', { tab: 'admin' }, { tip: t('memory.openVaults.back') }),
    blocks: [
      text(t('memory.openVaults.what')),
      !open && text(t('memory.link.unreadFamily'), 'warning'),
      open?.isAll && text(t('memory.openVaults.all'), 'warning'),
      open && box('open-vaults', t('memory.openVaults.which'), vaults.map((v) => {
        const change = { action: 'open-vault', value: v.name, isOn: !v.isOpen };
        return { type: 'check', id: `open-vault-${v.name}`, label: spelled(v.name), what: !v.isKnown ? t('memory.openVaults.gone') : isPlainName(v.name) ? null : t('memory.link.oddName'), isOn: v.isOpen, do: isOffered(change, { project, controls }) ? { change } : null };
      }), openCount(open, t)),
      open && text(t('memory.openVaults.applies'), 'quiet'),
    ],
  });
}
const openCount = (open, t) => t('memory.openVaults.count', { on: open.vaults.filter((v) => v.isOpen).length, total: open.vaults.length });

/** The workspace's other settings: the family vault, the files shown. */
function workspaceBlocks(project, given, t) {
  const controls = lastKnown(given);
  if (controls?.status !== 'allowed') return [];
  const family = familyOf(project);
  const offer = (change) => (isOffered(change, { project, controls }) ? { change } : null);
  const hide = { action: 'family-tab', value: controls.hidesFamily ? 'shown' : 'hidden' };
  const { counts } = controls;
  return [
    box('family', t('memory.workspace.family'), [
      family && text(t(familyAccessText(project, family)), 'plain', [act('family-off', t('memory.workspace.familyCut'), { change: { action: 'family', value: 'off' } })]),
      !family && controls.family === 'ready' && { type: 'check', id: 'family-on', label: t('memory.workspace.familyActivate'), what: t('memory.workspace.familyActivateWhat'), isOn: false, do: offer({ action: 'family', value: 'on' }) },
      !family && controls.family === 'none' && text(t('memory.workspace.familyNone'), 'quiet', controls.hidesFamily ? [] : [act('family-choose', t('memory.family.pick'), { tab: 'family' })]),
      !family && !controls.family && text(t('memory.family.notHereWhat'), 'quiet'),
      !family && typeof controls.hidesFamily === 'boolean' && { type: 'check', id: 'family-hide', label: t('memory.workspace.familyHide'), what: null, isOn: controls.hidesFamily, do: offer(hide) },
    ]),
    counts && box('counts', t('memory.workspace.counts'), [
      ...Object.keys(RECENT_DEFAULTS).map((place) => ({ type: 'number', id: `count-${place}`, label: t(`memory.workspace.count.${place}`), value: counts[place], min: 1, max: RECENT_MOST, place })),
      text(t('memory.workspace.countsWhat'), 'quiet'),
    ]),
  ].filter(Boolean);
}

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
 * tabs would not say. The family vault is not named here, its tab does it.
 */
function brainOf(project, controls, isOpen, isFamilyHidden, now, t) {
  const vaults = project.status === 'known' ? project.vaults : [];
  const library = controls?.library ?? null;
  const primary = primaryOf({ vaults });
  const linked = secondariesOf({ vaults });
  const family = familyOf({ vaults });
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
    return { name, tier, pages, tab, isFamily, isPaused: vault.paused === true, tip: tipOf(name, known, isFamily ? `${t('memory.library.family')}, ${right}` : right, pages, vault.paused && t('memory.secondary.paused')) };
  };
  const taken = new Set(vaults.map((v) => v.name));
  const shelves = [...SHELF_DAYS, null].map(() => []);
  const byUse = [...(library?.books ?? [])].sort((a, b) => order(b.usedAt ?? '', a.usedAt ?? '') || order(a.name ?? '', b.name ?? ''));
  for (const book of byUse) {
    // Read before the family vault was put away: from here on it has no name.
    if (!family && book.name !== null && book.name === controls.familyName) continue;
    const pages = book.notes ?? null;
    // On the table.
    if (book.name !== null && taken.has(book.name)) continue;
    const right = book.tier ? t('memory.library.elsewhere', { right: t(`mode.${book.tier}`) }) : t('memory.library.unused');
    shelves[shelfNumber(book.usedAt, library.since, now)].push(
      { name: book.name === null ? null : oneLine(book.name), tier: book.tier ?? null, pages, tip: book.name === null ? [t('memory.library.unnamed')] : tipOf(oneLine(book.name), book, right, pages) });
  }
  // Not in use here, it is back on its shelf, without its name.
  if (!family && controls?.family === 'ready') shelves[0].push({ name: t('memory.tab.family'), tier: null, isFamily: true, pages: null, tab: familyTab, tip: [t('memory.tab.family'), t('memory.library.familyOff')] });
  const drawing = project.status !== 'known' ? null : {
    project: project.label ? oneLine(project.label) : t('memory.projectUnknown'),
    names: { primary: t('memory.library.primary'), secondaries: plural('memory.library.secondaries', linked.length, t), withFamily: t('memory.library.withFamily') },
    primary: primary ? onTable(primary, 'main') : null, secondaries: linked.map((v) => onTable(v, 'secondary')),
    // The primary itself may be the family's: it is not there twice.
    family: family && family !== primary ? onTable(family, familyTab) : null,
    shelves, more: t('memory.library.more', { count: '{count}' }), hooks: t('memory.brain.hooksShort'),
  };
  const shown = drawing ? [drawing.primary, ...drawing.secondaries, ...shelves.flat()].filter((b) => b && !b.isFamily) : [];
  const legend = [...TIERS.map((r) => r.tier).reverse().filter((tier) => shown.some((b) => b.tier === tier)),
    ...(shown.some((b) => b.tier === null) ? ['none'] : []),
    ...(drawing?.family || shelves[0].some((b) => b.isFamily) ? ['family'] : [])];
  return {
    isOpen, label: t(isOpen ? 'memory.brain.hide' : 'memory.brain.show'), alt: t('memory.brain.alt'),
    caption: plural('memory.library.uses', vaults.length, t),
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
 * @param {{ t: Words, now: number, tab?: string, doing?: PanelDoing, isBrainOpen?: boolean, sort?: string }} here
 * @returns {MemoryView}
 */
export function memoryView({ project, recent = null, others = {}, controls = null, conventions = null, memory = null, checkedAt = null }, { t, now, tab = 'main', doing: given = {}, isBrainOpen = false, sort = 'date' }) {
  // Its pages take the place of the tabs: the workspace is no memory.
  const isWorkspace = WORKSPACE_PAGES.includes(tab);
  const tabs = MEMORY_TABS.filter((id) => id !== 'family' || !isFamilyHidden(project, controls));
  const selected = isWorkspace || MEMORY_TABS.includes(tab) ? tabInSight(tab, project, controls) : 'main';
  const { made } = given;
  const doing = made && !isOfScreen(made, project, selected, given) ? { ...given, elsewhere: oneLine(made.vault ?? t(`memory.tab.${tabGroup(made.tab)}`)) } : given;
  const draw = { main: mainTab, secondary: secondaryTab, family: familyTab, hooks: hooksPage, admin: adminPage, 'open-vaults': openVaultsPage }[selected];
  const label = project.label ? oneLine(project.label) : null;
  const screen = withoutProject(project, t) ?? (tab === 'workspace' ? workspacePage(project, controls, doing, t)
    : draw(project, { recent, others, controls, conventions, memory, checkedAt }, { t, now, doing, sort }));
  // A mere sentence takes the place of a tile: how the last change ended is still said, first. Beside no setting, « done » need not wait for those read after it.
  const ended = screen.kind === 'message' ? noticeOf(doing.isDone ? { ...doing, ended: 'done' } : doing, t) : null;
  return {
    title: t('memory.title'),
    project: { title: t('nav.workspace'), name: label ?? (project.status === 'reading' ? '…' : t('memory.projectUnknown')) },
    tabs: isWorkspace ? [] : tabs.map((id) => ({ id, label: t(`memory.tab.${id}`), isSelected: id === selected })),
    pages: isWorkspace ? workspacePages(selected, t) : null,
    workspace: { id: 'workspace', label: `🛠 ${t('memory.tab.workspace')}`, tip: t('memory.tip.workspace'), isOpen: isWorkspace },
    screen: ended ? { ...screen, lines: [ended.text, ...screen.lines] } : screen,
    retry: t('link.retry'),
    list: { before: t('memory.list.before'), after: t('memory.list.after') },
    brain: brainOf(project, lastKnown(controls), isBrainOpen, isFamilyHidden(project, controls), now, t),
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

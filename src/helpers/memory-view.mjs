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
 *   family?: boolean, writeTier: Tier|null, paused?: boolean, exclusive?: boolean, state: VaultState }} PanelVault
 * @typedef {{ status: 'known', label: string, vaults: PanelVault[],
 *     primaryAbsence?: 'none'|'hidden', lockedTo?: string|null, lockedHidden?: boolean,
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
 * session, where the application knows it.
 * @typedef {'ClaudeAsk'|'Hybrid'|'off'} Enrichment
 * @typedef {{ status: 'allowed', links: boolean, enrichment: Enrichment|null, inForce?: string|null }
 *   | { status: 'reading'|'not-allowed'|'unreadable', enrichment?: Enrichment|null, inForce?: string|null }} PanelControls
 *   (`reading` may keep the last `enrichment`: it stays on screen, and nothing can be pressed)
 * @typedef {{ action: 'rights', value: Tier } | { action: 'enrichment', value: Enrichment }
 *   | { action: 'primary', value: string, keepOld: boolean }
 *   | { action: 'convention', value: string, isOn: boolean }} PanelChange
 * The conventions of the project's primary vault, null where the application cannot reach them.
 * `detail`: why they could not be read, in words. `canOpen`: the application can open that vault.
 * `not-allowed`: the person has not allowed this application to read them; `silent`: the vault does not answer;
 * `elsewhere`: its rules are in several files, or in the new one, which this table does not read.
 * @typedef {{ status: 'reading'|'failed'|'not-allowed'|'silent'|'elsewhere'|'found', items?: { id: string, isOn: boolean }[], detail?: string|null, canOpen?: boolean }} PanelConventions
 * What the person is doing on this screen: the page open in the tile, the change waiting for their yes in
 * the tile itself, the one sent, and how the last one ended.
 * @typedef {{ page?: 'primary'|'conventions'|'rights'|null, tier?: Tier|null, pick?: string|null, keepOld?: boolean, mode?: Enrichment|null, asking?: PanelChange|null,
 *   isSent?: boolean, isAskedElsewhere?: boolean, ended?: string|null, detail?: string|null }} PanelDoing
 *   (`detail`: what the application said of a failure; `pick`: the vault picked in the list, not chosen yet;
 *   `mode`: the enrichment tab in sight; page `rights`: the rights unfolded above the last files, `tier` the one picked there)
 *
 * What comes out: words ready to draw, and the few marks a drawing chooses from.
 * @typedef {{ kind: 'message', heading: string, lines: string[], tone: 'plain'|'warning', canRetry: boolean, isSoon: boolean }} MessageScreen
 * @typedef {{ kind: 'vault', name: string, state: VaultState, tone: 'ok'|'off'|'bad'|'unknown', stateText: string, stateTip: string,
 *   rights: { title: string, tiers: { tier: Tier, icon: string, label: string, what: string, isChosen: boolean, isPicked: boolean }[], icon: string|null, text: string,
 *     isKnown: boolean, canChange: boolean, isOpen: boolean, toggle: string, tip: string|null, what: string|null, confirm: { tier: Tier, label: string }|null },
 *   notes: { text: string, tone: 'plain'|'warning' }[],
 *   recent: { title: string, count: string|null, files: { path: string, when: string }[], note: string, sort: { label: string, title: string, next: 'date'|'name' }|null },
 *   doors: { page: 'primary'|'conventions', label: string, tip: string|null, isOpen: boolean }[],
 *   page: PrimaryPage | ConventionsPage | QuestionPage | null, notice: { text: string, tone: 'plain'|'warning' }|null,
 *   isBusy: boolean, badge: string, soon: string|null }} VaultScreen
 *   (`rights`: the one in force alone; unfolded, `tiers` are the choices and `confirm` sends the one picked, null while it is the one in force)
 * @typedef {{ kind: 'primary', title: string, cancel: string, label: string, choices: { name: string, label: string }[], picked: string|null, pick: string, keep: { label: string, isOn: boolean }|null, note: string }} PrimaryPage
 * @typedef {{ kind: 'conventions', title: string, back: string, scope: string, count: string|null,
 *   note: { text: string, tone: 'plain'|'warning' }|null, open: string|null, canRetry: boolean,
 *   items: { id: string, name: string, what: string, isOn: boolean, choices: { isOn: boolean, label: string }[], press: string|null, help: string }[],
 *   columns: { name: string, state: string } }} ConventionsPage
 *   (a table of two columns; `choices`: yes and no, of which one holds; `press`: what choosing the other does, null when it cannot be changed; `open`: the button that opens the closed vault)
 * What belongs to the workspace, behind its own button; the conventions belong to the vault, in its tile.
 * @typedef {{ kind: 'workspace', title: string, scope: string, note: string|null, enrichment: { title: string,
 *   options: { mode: Enrichment, label: string, isChosen: boolean, isShown: boolean }[], text: string, inForce: string|null,
 *   choose: { mode: Enrichment, label: string, isDone: boolean }, hint: string|null, question: QuestionPage|null }|null,
 *   notice: { text: string, tone: 'plain'|'warning' }|null, isBusy: boolean, soon: string }} WorkspaceScreen
 *   (`isChosen`: in force; `isShown`: the tab in sight; `question`: put under the tabs, which stay)
 * @typedef {{ kind: 'question', title: string, lines: string[], yes: string, no: string }} QuestionPage
 * @typedef {{ title: string, project: { title: string, name: string },
 *   tabs: { id: string, label: string, isSelected: boolean, isReady: boolean }[],
 *   workspace: { id: 'workspace', label: string, tip: string, isOpen: boolean },
 *   screen: MessageScreen | VaultScreen | WorkspaceScreen, retry: string, list: { before: string, after: string }, brain: Brain }} MemoryView
 *   (every `tip`, and `stateTip`, is the help shown while the pointer rests on that part;
 *   `workspace`: the button at the top right, beside the tabs that are the three memories)
 * The brain, folded under the title until the person opens it. `drawing`: what memory-look.mjs draws, null
 * while no project is known. A vault's name goes back to the tab it is in.
 * @typedef {{ isOpen: boolean, label: string, alt: string, names: { number: number, name: string, tab: string }[],
 *   legend: { key: string, text: string }[],
 *   drawing: { primary: string|null, zones: { state: string }[], isFamilyOn: boolean, words: { primary: string, hooks: string, family: string } }|null }} Brain
 */

/** How many recent files the primary's tile shows. */
export const PRIMARY_RECENT = 30;

/** The three memories. The workspace's settings are not one: a button opens them. */
export const MEMORY_TABS = Object.freeze(['main', 'secondary', 'family']);

/** The tabs this version draws; the others say that they are not there yet. */
const READY_TABS = new Set(['main']);

const TIERS = Object.freeze([
  { tier: 'locked', icon: '🔒' },
  { tier: 'soft', icon: '✋' },
  { tier: 'writable', icon: '✏️' },
]);

const TONES = { open: 'ok', closed: 'off', unreachable: 'bad' };

/** One line on screen whatever the text holds: no control, separator or direction character. */
const oneLine = (text) => String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, ' ');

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
  kind: 'message', heading, lines: lines.filter(Boolean), tone: 'plain', canRetry: false, isSoon: false, ...extra,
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

function recentOf(recent, now, t, sort) {
  const title = t('memory.recent');
  const nothing = (note) => ({ title, count: null, files: [], note, sort: null });
  const status = recent?.status ?? 'reading';
  if (status === 'reading') return nothing(t('memory.recent.reading'));
  if (status !== 'found' && status !== 'short') {
    return nothing(t(status === 'unavailable' ? 'memory.recent.notAllowed' : 'memory.recent.unreadable'));
  }
  const latest = (Array.isArray(recent.files) ? recent.files : [])
    .filter((f) => typeof f?.path === 'string' && f.path !== '' && !isBackup(f.path))
    .slice(0, PRIMARY_RECENT);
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
  };
}

/** What a person must know of this vault before reading its rights. */
function notesOf(project, vault, t) {
  const from = project.inheritedFrom ? oneLine(project.inheritedFrom) : null;
  return [
    vault.exclusive && { text: t('primary.sessionLocked'), tone: 'warning' },
    project.lockedTo && { text: t('primary.routerLocked', { vault: oneLine(project.lockedTo) }), tone: 'warning' },
    project.lockedHidden && { text: t('hidden.locked'), tone: 'warning' },
    project.isImported && { text: t('primary.imported'), tone: 'warning' },
    from && { text: t('memory.inherited', { from }), tone: 'plain' },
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

/**
 * The vaults that can take the primary's place now: linked to this project,
 * in use, and that may be written in. Read only or paused, that is lifted
 * first, on purpose. A project restricted to its primary has none: changing it
 * would lift the restriction without a word.
 */
export function primaryChoices(project) {
  const primary = primaryOf(project);
  if (!primary || primary.exclusive) return [];
  return project.vaults.filter((v) => v.role === 'secondary' && !v.family && !v.paused
    && (v.writeTier === 'soft' || v.writeTier === 'writable') && v.state !== 'disabled' && v.state !== 'incomplete').map((v) => v.name);
}

/** "languages" carries the vault's own value: it can be turned off here, but turning it on asks which languages. */
const NEEDS_A_VALUE = 'languages';

/** Why a vault's conventions cannot be read, or null. */
const SHUT = { closed: 'closed', disabled: 'unread', incomplete: 'unread', unreachable: 'silent' };

/** Is this change one the panel offers in this state? What is already so is no change. */
export function isOffered(change, { project, controls, conventions = null }) {
  if (controls?.status !== 'allowed') return false;
  const primary = primaryOf(project);
  if (change?.action === 'convention') {
    // The vault's own, not the project's: they do not depend on how the project is linked, only on what may be written.
    const one = conventions?.status === 'found' ? conventions.items.find((c) => c.id === change.value) : null;
    return Boolean(one) && primary !== null && !SHUT[primary.state] && (primary.writeTier === 'soft' || primary.writeTier === 'writable')
      && typeof change.isOn === 'boolean' && change.isOn !== one.isOn && !(change.isOn && one.id === NEEDS_A_VALUE);
  }
  if (change?.action === 'enrichment') return controls.enrichment !== null && ENRICHMENTS.includes(change.value) && change.value !== (controls.inForce ?? controls.enrichment);
  if (!controls.links || !primary) return false;
  if (change?.action === 'rights') return TIERS.some((r) => r.tier === change.value) && change.value !== primary.writeTier;
  return change?.action === 'primary' && typeof change.keepOld === 'boolean' && primaryChoices(project).includes(change.value);
}

/**
 * The question to put to the person before this change, or null when it takes
 * something away from the assistant and needs none. It says what will be true
 * afterwards. `t` gives its words in the person's language.
 *
 * @param {PanelChange} change
 * @param {PanelProject} project
 * @param {Words} t
 * @returns {{ title: string, lines: string[], yes: string, no: string }|null}
 */
export function questionOf(change, project, t) {
  const primary = primaryOf(project);
  const name = oneLine(primary?.name);
  const ask = (title, lines) => ({ title, lines: lines.filter(Boolean), yes: t('memory.ask.yes'), no: t('memory.ask.no') });
  if (change.action === 'rights') {
    const rank = (tier) => TIERS.findIndex((r) => r.tier === tier);
    // Rights nobody gave count as the strictest: anything else is then a widening.
    if (rank(change.value) <= rank(primary.writeTier)) return null;
    return ask(t('memory.ask.rights', { vault: name, mode: t(`mode.${change.value}`) }), [t(`memory.ask.rights.${change.value}`)]);
  }
  if (change.action === 'convention') {
    // Turning one on takes nothing away; turning it off removes text from the vault.
    const isSoft = primary.writeTier === 'soft';
    if (change.isOn && !isSoft) return null;
    return ask(t(change.isOn ? 'memory.ask.conventionOn' : 'memory.ask.conventionOff', { name: conventionName(change.value, t), vault: name }), [
      // What it does, for somebody who never read the rule: explained, then shown on a case.
      conventionText(change.value, 'more', t) ?? conventionText(change.value, 'what', t),
      conventionText(change.value, 'example', t),
      t(change.isOn ? 'memory.ask.conventionOnWhat' : 'memory.ask.conventionOffWhat'),
      !change.isOn && change.value === NEEDS_A_VALUE && t('memory.conventions.needsValue'),
      isSoft && t('memory.ask.conventionSoft'),
    ]);
  }
  if (change.action === 'enrichment') {
    return change.value === 'Hybrid' ? ask(t('memory.ask.hybrid'), [t('memory.ask.hybridWhat'), t('memory.enrich.hint')]) : null;
  }
  return ask(t('memory.ask.primary', { vault: oneLine(change.value) }), [
    t('memory.ask.primaryWhat', { vault: oneLine(change.value) }),
    change.keepOld ? t(primary.writeTier === 'locked' ? 'memory.ask.primaryKeptLocked' : 'memory.ask.primaryKept', { vault: name }) : t('memory.ask.primaryLeft', { vault: name }),
  ]);
}

/** A text of this convention, or null for one these texts do not know yet (a newer router's). */
const conventionText = (id, part, t) => {
  const key = `convention.${id}.${part}`;
  const text = t(key);
  return text === key ? null : text;
};
const conventionName = (id, t) => conventionText(id, 'name', t) ?? oneLine(id);

/** The vault's conventions, one row each, or why there is none to show. */
function conventionsPage(project, controls, conventions, t) {
  const vault = primaryOf(project);
  const page = {
    kind: 'conventions', title: t('memory.conventions.title'), back: t('memory.back'), scope: t('memory.conventions.scope'),
    count: null, note: null, open: null, canRetry: false, items: [], columns: { name: t('memory.conventions.name'), state: t('memory.conventions.state') },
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
  const items = conventions.items.map(({ id, isOn }) => {
    const name = conventionName(id, t);
    const canChange = isOffered({ action: 'convention', value: id, isOn: !isOn }, { project, controls, conventions });
    const what = [conventionText(id, 'what', t), !isOn && id === NEEDS_A_VALUE && t('memory.conventions.needsValue')].filter(Boolean).join(' ');
    return {
      id, name, what, isOn, choices: [{ isOn: true, label: t('memory.conventions.on') }, { isOn: false, label: t('memory.conventions.off') }],
      press: canChange ? t(isOn ? 'memory.conventions.turnOff' : 'memory.conventions.turnOn', { name }) : null,
      help: t('memory.conventions.help', { name }),
    };
  }).sort((a, b) => order(nameKey(a.name), nameKey(b.name)) || order(a.id, b.id));
  const isWritable = vault.writeTier === 'soft' || vault.writeTier === 'writable';
  return {
    ...page, items, count: t('memory.conventions.count', { on: items.filter((c) => c.isOn).length, total: items.length }),
    note: isWritable ? null : { text: t(vault.writeTier === 'locked' ? 'memory.conventions.readOnly' : 'memory.conventions.unknownRights'), tone: 'plain' },
  };
}

/** The page open inside the tile, in place of the last files. */
function pageOf(project, controls, conventions, doing, t) {
  // One about the enrichment is asked in the workspace's own page.
  const question = doing.asking?.action === 'enrichment' ? null : askedOf(project, controls, conventions, doing, t);
  if (question) return question;
  if (doing.page === 'primary') {
    const primary = primaryOf(project);
    const choices = controls.links ? primaryChoices(project) : [];
    return {
      kind: 'primary', title: t('memory.primary.title'), cancel: t('memory.ask.no'), label: t('memory.primary.label'),
      choices: choices.map((name) => ({ name, label: oneLine(name) })),
      picked: choices.includes(doing.pick) ? doing.pick : choices[0] ?? null,
      pick: t('memory.primary.pick'),
      keep: choices.length > 0 ? { label: t('memory.primary.keep', { vault: oneLine(primary.name) }), isOn: doing.keepOld !== false } : null,
      note: t(!controls.links ? 'memory.links.elsewhere' : primary.exclusive ? 'memory.primary.exclusive' : choices.length > 0 ? 'memory.primary.note' : 'memory.primary.none'),
    };
  }
  return doing.page === 'conventions' ? conventionsPage(project, controls, conventions, t) : null;
}

/** The question waiting for a yes, while its change is still one the panel offers. */
function askedOf(project, controls, conventions, doing, t) {
  const asked = doing.asking && isOffered(doing.asking, { project, controls, conventions }) ? questionOf(doing.asking, project, t) : null;
  return asked && { kind: 'question', ...asked };
}

function workspacePage(project, controls, doing, t) {
  const has = ENRICHMENTS.includes(controls?.enrichment);
  const screen = {
    kind: 'workspace', title: t('config.enrich.title'), scope: t('memory.enrich.scope'), enrichment: null, note: null,
    notice: noticeOf(doing, t), isBusy: doing.isSent === true || controls?.status === 'reading', soon: t('memory.workspace.soon'),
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
  'no-bridge': 'warning', slow: 'warning', twice: 'warning',
});

function noticeOf(doing, t) {
  if (doing.isSent) return { text: t(doing.isAskedElsewhere ? 'memory.change.asked' : 'memory.change.sent'), tone: 'plain' };
  if (!Object.hasOwn(ENDS, doing.ended ?? '')) return null;
  const detail = doing.detail ? ` ${t('memory.detail', { detail: oneLine(doing.detail) })}` : '';
  return { text: `${t(`memory.change.${doing.ended}`)}${detail}`, tone: ENDS[doing.ended] };
}

/** What this tile lets the person change, and what it says of the rest. */
function changesOf(project, vault, controls, conventions, doing, t) {
  const soon = (...what) => t('memory.soon', { what: [...(vault.state === 'closed' ? [t('memory.action.open')] : []), ...what].join(', ') });
  const shut = (text) => ({ canChange: false, doors: [], page: null, notice: noticeOf(doing, t), isBusy: false, soon: text });
  // An application that offers no change says which ones are missing.
  if (!controls) return shut(soon(t('memory.action.rights'), t('memory.action.changePrimary'), t('memory.action.conventions')));
  // The conventions stay in sight while the settings are read, with nothing to press.
  if (controls.status === 'reading') return { ...shut(null), page: doing.page === 'conventions' ? conventionsPage(project, controls, conventions, t) : null };
  if (controls.status !== 'allowed') return shut(t(controls.status === 'not-allowed' ? 'memory.change.notAllowedHere' : 'memory.change.unreadable'));
  const page = pageOf(project, controls, conventions, doing, t);
  // A question on screen is answered before anything else is offered.
  const isAsking = page?.kind === 'question';
  // The conventions are not the place to change the primary.
  const doors = page?.kind === 'conventions' ? ['conventions'] : ['primary', 'conventions'];
  return {
    canChange: controls.links && !isAsking,
    doors: isAsking ? [] : doors.map((id) => ({ page: id, label: t(`memory.door.${id}`), tip: id === 'conventions' ? t('memory.tip.conventions') : null, isOpen: doing.page === id })),
    page,
    notice: noticeOf(doing, t) ?? (controls.links ? null : { text: t('memory.links.elsewhere'), tone: 'plain' }),
    isBusy: doing.isSent === true,
    soon: page?.kind === 'conventions' && !conventions ? soon(t('memory.action.conventions')) : vault.state === 'closed' && !page?.open ? soon() : null,
  };
}

const whatOf = (tier, t) => t(tier === 'locked' ? 'memory.rights.locked' : `memory.tip.${tier}`);

function mainTab(project, recent, now, t, controls, conventions, doing, sort) {
  const vault = primaryOf(project);
  if (!vault) {
    if (project.primaryAbsence === 'none') {
      return message(t('memory.noPrimary'), [t('memory.noPrimaryWhat'), t('memory.noPrimarySoon')], { isSoon: true });
    }
    // Hidden, or not allowed here: the two are never told apart, nor from none.
    return message(t('memory.primaryNotShown'), [t('memory.primaryNotShownWhy')]);
  }
  const chosen = TIERS.find((r) => r.tier === vault.writeTier);
  const { canChange, ...changes } = changesOf(project, vault, controls, conventions, doing, t);
  const isUnfolded = canChange && doing.page === 'rights';
  const picked = TIERS.find((r) => r.tier === doing.tier) ?? chosen;
  return {
    kind: 'vault',
    name: oneLine(vault.name),
    state: vault.state,
    tone: TONES[vault.state] ?? 'unknown',
    stateText: stateOf(vault, t),
    // Open, its state is one word: a pointer on the dot is told a little more.
    stateTip: vault.state === 'open' ? t('memory.tip.open') : stateOf(vault, t),
    rights: {
      title: t('memory.rights'),
      tiers: TIERS.map((r) => ({
        ...r, label: t(`mode.${r.tier}`), what: t(r.tier === 'locked' ? 'memory.rights.locked' : `memory.ask.rights.${r.tier}`),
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
      what: chosen ? whatOf(chosen.tier, t) : null,
      tip: chosen ? [
        `${t(`mode.${chosen.tier}`)}.`,
        whatOf(chosen.tier, t),
        ...(canChange && !isUnfolded && !changes.isBusy ? [t('memory.tip.change')] : []),
      ].join(' ') : null,
      confirm: isUnfolded && picked && picked !== chosen ? { tier: picked.tier, label: t('memory.rights.confirm') } : null,
    },
    notes: notesOf(project, vault, t),
    recent: recentOf(recent, now, t, sort),
    badge: t('primary.badge'),
    // What is missing is named, so that nobody looks for it: as text, never as a dead button.
    ...changes,
  };
}

/** What the brain shows of the vaults: nothing the tabs would not say. */
function brainOf(project, isOpen, t) {
  const vaults = project.status === 'known' ? project.vaults : [];
  // The family vault is the heart, never a numbered zone: its name stays in its own tab.
  const linked = vaults.filter((v) => v.role === 'secondary' && !v.family);
  const zones = linked.map((v) => ({ state: v.paused ? 'paused' : TONES[v.state] ? v.state : 'unknown' }));
  const primary = primaryOf({ vaults });
  const isFamilyOn = vaults.some((v) => v.family);
  const keys = [...(primary ? ['primary'] : []), ...['open', 'closed', 'unreachable', 'paused', 'unknown'].filter((k) => zones.some((z) => z.state === k)), 'hooks', ...(isFamilyOn ? ['family'] : [])];
  return {
    isOpen, label: t(isOpen ? 'memory.brain.hide' : 'memory.brain.show'), alt: t('memory.brain.alt'),
    names: linked.map((v, i) => ({ number: i + 1, name: oneLine(v.name), tab: 'secondary' })),
    legend: keys.map((key) => ({ key, text: t(`memory.brain.${key}`) })),
    drawing: project.status !== 'known' ? null : {
      primary: primary ? oneLine(primary.name) : null, zones, isFamilyOn,
      words: { primary: t('memory.brain.primary'), hooks: t('memory.brain.hooksShort'), family: t('memory.tab.family') },
    },
  };
}

/**
 * @param {{ project: PanelProject, recent?: PanelRecent|null, controls?: PanelControls|null, conventions?: PanelConventions|null }} facts
 * @param {{ t: Words, now: number, tab?: string, doing?: PanelDoing, isBrainOpen?: boolean, sort?: string }} here
 * @returns {MemoryView}
 */
export function memoryView({ project, recent = null, controls = null, conventions = null }, { t, now, tab = 'main', doing = {}, isBrainOpen = false, sort = 'date' }) {
  const isWorkspace = tab === 'workspace';
  const selected = isWorkspace || MEMORY_TABS.includes(tab) ? tab : 'main';
  const label = project.label ? oneLine(project.label) : null;
  return {
    title: t('memory.title'),
    project: { title: t('nav.workspace'), name: label ?? (project.status === 'reading' ? '…' : t('memory.projectUnknown')) },
    tabs: MEMORY_TABS.map((id) => ({ id, label: t(`memory.tab.${id}`), isSelected: id === selected, isReady: READY_TABS.has(id) })),
    workspace: { id: 'workspace', label: `🛠 ${t('memory.tab.workspace')}`, tip: t('memory.tip.workspace'), isOpen: isWorkspace },
    screen: isWorkspace || READY_TABS.has(selected)
      ? withoutProject(project, t) ?? (isWorkspace ? workspacePage(project, controls, doing, t) : mainTab(project, recent, now, t, controls, conventions, doing, sort))
      : message(t('memory.tabSoon', { tab: t(`memory.tab.${selected}`) }), [t(`memory.tabSoon.${selected}`)], { isSoon: true }),
    retry: t('link.retry'),
    list: { before: t('memory.list.before'), after: t('memory.list.after') },
    brain: brainOf(project, isBrainOpen, t),
  };
}

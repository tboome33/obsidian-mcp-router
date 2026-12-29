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
 *   | { status: 'reading'|'not-allowed'|'unreadable' }} PanelControls
 * @typedef {{ action: 'rights', value: Tier } | { action: 'enrichment', value: Enrichment }
 *   | { action: 'primary', value: string, keepOld: boolean }} PanelChange
 * What the person is doing on this screen: the page open in the tile, the change waiting for their yes in
 * the tile itself, the one sent, and how the last one ended.
 * @typedef {{ page?: 'primary'|'conventions'|null, keepOld?: boolean, asking?: PanelChange|null,
 *   isSent?: boolean, isAskedElsewhere?: boolean, ended?: string|null, detail?: string|null }} PanelDoing
 *   (`detail`: what the application said of a failure)
 *
 * What comes out: words ready to draw, and the few marks a drawing chooses from.
 * @typedef {{ kind: 'message', heading: string, lines: string[], tone: 'plain'|'warning', canRetry: boolean, isSoon: boolean }} MessageScreen
 * @typedef {{ kind: 'vault', name: string, state: VaultState, tone: 'ok'|'off'|'bad'|'unknown', stateText: string,
 *   rights: { title: string, tiers: { tier: Tier, icon: string, label: string, isChosen: boolean }[], text: string, isKnown: boolean, canChange: boolean },
 *   notes: { text: string, tone: 'plain'|'warning' }[],
 *   recent: { title: string, count: string|null, files: { path: string, when: string }[], note: string },
 *   doors: { page: 'primary'|'conventions', label: string, isOpen: boolean }[],
 *   page: PrimaryPage | ConventionsPage | QuestionPage | null, notice: { text: string, tone: 'plain'|'warning' }|null,
 *   isBusy: boolean, badge: string, soon: string|null }} VaultScreen
 * @typedef {{ kind: 'primary', title: string, back: string, choices: { name: string, label: string }[], pick: string, keep: { label: string, isOn: boolean }|null, note: string }} PrimaryPage
 * @typedef {{ kind: 'conventions', title: string, back: string, scope: string, enrichment: { title: string,
 *   options: { mode: Enrichment, label: string, isChosen: boolean }[], text: string, hint: string }|null, note: string }} ConventionsPage
 * @typedef {{ kind: 'question', title: string, lines: string[], yes: string, no: string }} QuestionPage
 * @typedef {{ title: string, project: { title: string, name: string },
 *   tabs: { id: string, label: string, isSelected: boolean, isReady: boolean }[],
 *   screen: MessageScreen | VaultScreen, retry: string, list: { before: string, after: string }, brain: Brain }} MemoryView
 * The brain, folded under the title until the person opens it. `drawing`: what memory-look.mjs draws, null
 * while no project is known. A vault's name goes back to the tab it is in.
 * @typedef {{ isOpen: boolean, label: string, alt: string, names: { number: number, name: string, tab: string }[],
 *   legend: { key: string, text: string }[],
 *   drawing: { primary: string|null, zones: { state: string }[], isFamilyOn: boolean, words: { primary: string, hooks: string, family: string } }|null }} Brain
 */

/** How many recent files the primary's tile shows. */
export const PRIMARY_RECENT = 30;

export const MEMORY_TABS = Object.freeze(['main', 'secondary', 'family', 'workspace']);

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

function recentOf(recent, now, t) {
  const title = t('memory.recent');
  const nothing = (note) => ({ title, count: null, files: [], note });
  const status = recent?.status ?? 'reading';
  if (status === 'reading') return nothing(t('memory.recent.reading'));
  if (status !== 'found' && status !== 'short') {
    return nothing(t(status === 'unavailable' ? 'memory.recent.notAllowed' : 'memory.recent.unreadable'));
  }
  const files = (Array.isArray(recent.files) ? recent.files : [])
    .filter((f) => typeof f?.path === 'string' && f.path !== '' && !isBackup(f.path))
    .slice(0, PRIMARY_RECENT)
    .map((f) => ({ path: oneLine(f.path), when: when(f.at, now, t) }));
  const refused = status === 'short' && recent.rule ? t('memory.recent.shortRefused', { rule: oneLine(recent.rule) }) : null;
  if (files.length === 0) return nothing(refused ?? t(status === 'short' ? 'memory.recent.shortNone' : 'memory.recent.none'));
  return {
    title,
    count: files.length === 1 ? t('memory.recent.one') : t('memory.recent.many', { count: files.length }),
    files,
    note: refused ?? t(status === 'short' ? 'memory.recent.short' : 'memory.recent.source'),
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

/** Is this change one the panel offers in this state? What is already so is no change. */
export function isOffered(change, { project, controls }) {
  if (controls?.status !== 'allowed') return false;
  const primary = primaryOf(project);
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
  if (change.action === 'enrichment') {
    return change.value === 'Hybrid' ? ask(t('memory.ask.hybrid'), [t('memory.ask.hybridWhat'), t('memory.enrich.hint')]) : null;
  }
  return ask(t('memory.ask.primary', { vault: oneLine(change.value) }), [
    t('memory.ask.primaryWhat', { vault: oneLine(change.value) }),
    change.keepOld ? t(primary.writeTier === 'locked' ? 'memory.ask.primaryKeptLocked' : 'memory.ask.primaryKept', { vault: name }) : t('memory.ask.primaryLeft', { vault: name }),
  ]);
}

/** The page open inside the tile, in place of the last files. */
function pageOf(project, controls, doing, t) {
  const back = t('memory.back');
  if (doing.asking && isOffered(doing.asking, { project, controls })) {
    const question = questionOf(doing.asking, project, t);
    if (question) return { kind: 'question', ...question };
  }
  if (doing.page === 'primary') {
    const primary = primaryOf(project);
    const choices = controls.links ? primaryChoices(project) : [];
    return {
      kind: 'primary', title: t('memory.primary.title'), back, choices: choices.map((name) => ({ name, label: oneLine(name) })),
      pick: t('memory.primary.pick'),
      keep: choices.length > 0 ? { label: t('memory.primary.keep', { vault: oneLine(primary.name) }), isOn: doing.keepOld !== false } : null,
      note: t(!controls.links ? 'memory.links.elsewhere' : primary.exclusive ? 'memory.primary.exclusive' : choices.length > 0 ? 'memory.primary.note' : 'memory.primary.none'),
    };
  }
  if (doing.page !== 'conventions') return null;
  const inForce = controls.inForce ?? controls.enrichment;
  return {
    kind: 'conventions', title: t('memory.conventions.title'), back, scope: t('memory.conventions.scope'),
    enrichment: controls.enrichment === null ? null : {
      title: t('config.enrich.title'),
      options: ENRICHMENTS.map((mode) => ({ mode, label: t(`config.enrich.label.${mode}`), isChosen: mode === inForce })),
      text: t(ENRICHMENTS.includes(inForce) ? `memory.enrich.${inForce}` : 'memory.enrich.other'),
      hint: t('memory.enrich.hint'),
    },
    note: controls.enrichment === null ? t('memory.enrich.elsewhere') : t('memory.conventions.soon'),
  };
}

const ENDS = Object.freeze({
  done: 'plain', declined: 'plain', 'no-answer': 'warning', 'cannot-ask': 'warning', busy: 'warning',
  stale: 'warning', refused: 'warning', 'not-allowed': 'warning', failed: 'warning', unsure: 'warning',
});

function noticeOf(doing, t) {
  if (doing.isSent) return { text: t(doing.isAskedElsewhere ? 'memory.change.asked' : 'memory.change.sent'), tone: 'plain' };
  if (!Object.hasOwn(ENDS, doing.ended ?? '')) return null;
  const detail = doing.detail ? ` ${t('memory.detail', { detail: oneLine(doing.detail) })}` : '';
  return { text: `${t(`memory.change.${doing.ended}`)}${detail}`, tone: ENDS[doing.ended] };
}

/** What this tile lets the person change, and what it says of the rest. */
function changesOf(project, vault, controls, doing, t) {
  const soon = (...what) => t('memory.soon', { what: [...(vault.state === 'closed' ? [t('memory.action.open')] : []), ...what].join(', ') });
  const shut = (text) => ({ canChange: false, doors: [], page: null, notice: noticeOf(doing, t), isBusy: false, soon: text });
  // An application that offers no change says which ones are missing.
  if (!controls) return shut(soon(t('memory.action.rights'), t('memory.action.changePrimary'), t('memory.action.conventions')));
  if (controls.status === 'reading') return shut(null);
  if (controls.status !== 'allowed') return shut(t(controls.status === 'not-allowed' ? 'memory.change.notAllowedHere' : 'memory.change.unreadable'));
  const page = pageOf(project, controls, doing, t);
  // A question on screen is answered before anything else is offered.
  const isAsking = page?.kind === 'question';
  return {
    canChange: controls.links && !isAsking,
    doors: isAsking ? [] : ['primary', 'conventions'].map((id) => ({ page: id, label: t(`memory.door.${id}`), isOpen: doing.page === id })),
    page,
    notice: noticeOf(doing, t) ?? (controls.links ? null : { text: t('memory.links.elsewhere'), tone: 'plain' }),
    isBusy: doing.isSent === true,
    soon: vault.state === 'closed' ? soon() : null,
  };
}

function mainTab(project, recent, now, t, controls, doing) {
  const vault = primaryOf(project);
  if (!vault) {
    if (project.primaryAbsence === 'none') {
      return message(t('memory.noPrimary'), [t('memory.noPrimaryWhat'), t('memory.noPrimarySoon')], { isSoon: true });
    }
    // Hidden, or not allowed here: the two are never told apart, nor from none.
    return message(t('memory.primaryNotShown'), [t('memory.primaryNotShownWhy')]);
  }
  const chosen = TIERS.find((r) => r.tier === vault.writeTier);
  const { canChange, ...changes } = changesOf(project, vault, controls, doing, t);
  return {
    kind: 'vault',
    name: oneLine(vault.name),
    state: vault.state,
    tone: TONES[vault.state] ?? 'unknown',
    stateText: stateOf(vault, t),
    rights: {
      title: t('memory.rights'),
      tiers: TIERS.map((r) => ({ ...r, label: t(`mode.${r.tier}`), isChosen: r === chosen })),
      text: chosen ? t(`mode.${chosen.tier}`) : t('memory.rights.unknown'),
      // Known, the icons say it; the words are then for a screen reader and a pointer.
      isKnown: chosen !== undefined,
      canChange,
    },
    notes: notesOf(project, vault, t),
    recent: recentOf(recent, now, t),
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
 * @param {{ project: PanelProject, recent?: PanelRecent|null, controls?: PanelControls|null }} facts
 * @param {{ t: Words, now: number, tab?: string, doing?: PanelDoing, isBrainOpen?: boolean }} here
 * @returns {MemoryView}
 */
export function memoryView({ project, recent = null, controls = null }, { t, now, tab = 'main', doing = {}, isBrainOpen = false }) {
  const selected = MEMORY_TABS.includes(tab) ? tab : 'main';
  const label = project.label ? oneLine(project.label) : null;
  return {
    title: t('memory.title'),
    project: { title: t('nav.workspace'), name: label ?? (project.status === 'reading' ? '…' : t('memory.projectUnknown')) },
    tabs: MEMORY_TABS.map((id) => ({ id, label: t(`memory.tab.${id}`), isSelected: id === selected, isReady: READY_TABS.has(id) })),
    screen: READY_TABS.has(selected)
      ? withoutProject(project, t) ?? mainTab(project, recent, now, t, controls, doing)
      : message(t('memory.tabSoon', { tab: t(`memory.tab.${selected}`) }), [t(`memory.tabSoon.${selected}`)], { isSoon: true }),
    retry: t('link.retry'),
    list: { before: t('memory.list.before'), after: t('memory.list.after') },
    brain: brainOf(project, isBrainOpen, t),
  };
}

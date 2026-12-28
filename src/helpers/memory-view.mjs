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
 *   writeTier: Tier|null, exclusive?: boolean, state: VaultState }} PanelVault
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
 * What comes out: words ready to draw, and the few marks a drawing chooses from.
 * @typedef {{ kind: 'message', heading: string, lines: string[], tone: 'plain'|'warning', canRetry: boolean, isSoon: boolean }} MessageScreen
 * @typedef {{ kind: 'vault', name: string, state: VaultState, tone: 'ok'|'off'|'bad'|'unknown', stateText: string,
 *   rights: { title: string, tiers: { tier: Tier, icon: string, isChosen: boolean }[], text: string },
 *   notes: { text: string, tone: 'plain'|'warning' }[],
 *   recent: { title: string, count: string|null, files: { path: string, when: string }[], note: string },
 *   badge: string, soon: string }} VaultScreen
 * @typedef {{ title: string, project: { title: string, name: string },
 *   tabs: { id: string, label: string, isSelected: boolean, isReady: boolean }[],
 *   screen: MessageScreen | VaultScreen, retry: string }} MemoryView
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

function mainTab(project, recent, now, t) {
  const vault = project.vaults.find((v) => v.role === 'primary');
  if (!vault) {
    if (project.primaryAbsence === 'none') {
      return message(t('memory.noPrimary'), [t('memory.noPrimaryWhat'), t('memory.noPrimarySoon')], { isSoon: true });
    }
    // Hidden, or not allowed here: the two are never told apart, nor from none.
    return message(t('memory.primaryNotShown'), [t('memory.primaryNotShownWhy')]);
  }
  const chosen = TIERS.find((r) => r.tier === vault.writeTier);
  return {
    kind: 'vault',
    name: oneLine(vault.name),
    state: vault.state,
    tone: TONES[vault.state] ?? 'unknown',
    stateText: stateOf(vault, t),
    rights: {
      title: t('memory.rights'),
      tiers: TIERS.map((r) => ({ ...r, isChosen: r === chosen })),
      text: chosen ? t(`mode.${chosen.tier}`) : t('memory.rights.unknown'),
    },
    notes: notesOf(project, vault, t),
    recent: recentOf(recent, now, t),
    badge: t('primary.badge'),
    // Named, so that nobody looks for them; drawn as text, never as a dead button.
    soon: t('memory.soon', { what: [
      ...(vault.state === 'closed' ? [t('memory.action.open')] : []),
      t('memory.action.rights'), t('memory.action.changePrimary'), t('memory.action.conventions'),
    ].join(', ') }),
  };
}

/**
 * @param {{ project: PanelProject, recent?: PanelRecent|null }} facts
 * @param {{ t: Words, now: number, tab?: string }} here
 * @returns {MemoryView}
 */
export function memoryView({ project, recent = null }, { t, now, tab = 'main' }) {
  const selected = MEMORY_TABS.includes(tab) ? tab : 'main';
  const label = project.label ? oneLine(project.label) : null;
  return {
    title: t('memory.title'),
    project: { title: t('nav.workspace'), name: label ?? (project.status === 'reading' ? '…' : t('memory.projectUnknown')) },
    tabs: MEMORY_TABS.map((id) => ({ id, label: t(`memory.tab.${id}`), isSelected: id === selected, isReady: READY_TABS.has(id) })),
    screen: READY_TABS.has(selected)
      ? withoutProject(project, t) ?? mainTab(project, recent, now, t)
      : message(t('memory.tabSoon', { tab: t(`memory.tab.${selected}`) }), [t(`memory.tabSoon.${selected}`)], { isSoon: true }),
    retry: t('link.retry'),
  };
}

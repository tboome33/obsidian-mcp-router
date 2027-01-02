/**
 * The memory panel as a page draws it, inside an application that shows MCP
 * panels (ChatGPT). `page.mjs` writes this file and memory-view.mjs into ONE
 * page, so it imports nothing and `memoryView` is handed to it.
 *
 * What is shown is decided in memory-view.mjs. This file asks the panel server
 * its readings through the application, and draws the answer. A button pressed
 * here asks that server for ONE change, naming the reading it was drawn on;
 * the server decides, and has the person asked where a yes is needed: a page
 * that says "they agreed" would be believed by nobody. It writes nothing
 * itself, sends nothing to the assistant and keeps nothing.
 *
 * Every text goes in as text, never as markup: names come from the vaults.
 */

/** The panel protocol's version this page speaks. */
export const PROTOCOL = '2026-01-26';

/** An application that does not answer within this delay is said to be silent. */
export const ANSWER_MS = 15000;

/** A change may wait for the person's yes, which the application asks: longer than any limit set on that question. */
export const CHANGE_MS = 75000;

/** The vault is read, then the application's AI writes a sentence. */
export const PROPOSE_MS = 60000;

/** While the panel is in view, the settings and the files are read again after this delay. */
export const AGAIN_MS = 60000;

/** Asked for more than is shown: copies left beside a note are not. */
export const RECENT_ASKED = 100;

/** The formats this page can read (`PANEL_STATE_FORMAT`, `RECENT_FORMAT`, `CONTROLS_FORMAT`, `CONVENTIONS_FORMAT` and `CHANGE_FORMAT`). */
export const STATE_FORMAT = 2;
export const MEMORY_FORMAT = 1;
export const FILES_FORMAT = 1;
export const SETTINGS_FORMAT = 1;

/** Between two lines that turn something on or off: nothing, but for the part of a pixel a measure leaves out. */
const CARD_GAP = 1;
/** The lines a page of them holds with room enough, and how much of a line's height is blank that can be given up (`--give` in page.css). */
const LINES_A_PAGE = 6;
/** Up to this width, the bar of the cards has room for three numbers beside « Retour » (page.css has the same width). */
const FEW_STEPS = { upTo: 412, most: 3 };
const LINE_GIVE = 14;
/** A vault's line in the picker, and what stands around the lines there: `page.css`. */
const PICK_HIGH = 56;
const AROUND_PICKS = 575;
/** The bar that saves, on one line or on two: `page.css`. */
const SAVING_HIGH = { one: 57, two: 99, narrowFrom: 440 };

const one = (...values) => (v) => values.includes(v);
const isName = (v) => typeof v === 'string' && v !== '';
const isYesNo = (v) => typeof v === 'boolean';
/** Exactly as the router writes a date: `Date` alone turns 30 February into 2 March. */
const isDate = (v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;

/** The named parts of a thing, and nothing else of it; null when one is not what it must be. */
function take(thing, parts) {
  if (thing === null || typeof thing !== 'object') return null;
  const names = Object.keys(parts);
  return names.every((name) => parts[name](thing[name])) ? Object.fromEntries(names.map((name) => [name, thing[name]])) : null;
}

/** The same for each thing of a list; null as soon as one is not. */
function takeAll(list, parts) {
  const taken = Array.isArray(list) ? list.map((thing) => take(thing, parts)) : [null];
  return taken.includes(null) ? null : taken;
}

/**
 * A vault as the panel server describes it. Its role is null for the family
 * vault, activated without being bound. It never measures that a vault is open.
 */
const VAULT = {
  name: isName, role: one('primary', 'secondary', null), family: isYesNo, kind: one('local', 'remote'), writeTier: one('locked', 'soft', 'writable'),
  paused: isYesNo, exclusive: isYesNo, state: one('not-checked', 'disabled', 'incomplete'),
};

/** What `read_panel_state` says of a project, and only that; null when it cannot be its answer. */
export function projectSaid(project) {
  if (project?.status === 'unknown') return { status: 'unknown' };
  if (project?.status === 'refused') return take(project, { status: isName, reason: isName });
  const known = take(project, { status: one('known'), label: isName });
  const vaults = takeAll(project?.vaults, VAULT);
  return known && vaults && vaults.filter((v) => v.role === 'primary').length < 2 ? { ...known, vaults } : null;
}

/** What `read_recent_files` says of the files written in this vault, and only that; null when it cannot be its answer. */
export function writtenSaid(recent, vault) {
  if (recent?.status !== 'found') return take(recent, { status: one('unavailable', 'unusable', 'unreadable') });
  const files = takeAll(recent.files, { path: isName, at: isDate });
  return recent.vault === vault && recent.list === 'router-writes' && files ? { status: 'found', files } : null;
}

/**
 * What `read_panel_controls` says may be changed, and the project it was judged
 * on: the two are drawn together or not at all.
 */
export function controlsSaid(controls) {
  const isCount = (n) => Number.isInteger(n) && n >= 1 && n <= 100;
  const counts = take(controls?.counts, { primary: isCount, secondary: isCount, family: isCount });
  if (controls?.status === 'not-allowed' || controls?.status === 'unreadable') {
    // How the panel is shown holds without the leave to change it.
    return { controls: { status: controls.status, ...(counts && isYesNo(controls.hidesFamily) ? { counts, hidesFamily: controls.hidesFamily } : {}) } };
  }
  const said = take(controls, {
    status: one('allowed'), links: isYesNo, enrichment: one('ClaudeAsk', 'Hybrid', 'off', null), reading: isName,
    search: one('auto', 'ask', 'never', null), hidesFamily: isYesNo, primaryBeside: one('locked', 'soft', 'writable', 'never'),
  });
  const project = projectSaid(controls?.project);
  const names = (list) => (Array.isArray(list) && list.every(isName) ? [...list] : null);
  const [fixed, openable] = [names(controls?.fixed), names(controls?.openable)];
  // Null is an answer: this application may not be told those names.
  const candidates = controls?.candidates === null ? null : takeAll(controls?.candidates, { name: isName, kind: one('local', 'remote'), isReadOnly: isYesNo });
  if (!said || project?.status !== 'known' || !counts || !fixed || !openable || (candidates === null && controls.candidates !== null)) return null;
  return { controls: { ...said, counts, fixed, openable, candidates, settled: names(controls.settled) ?? [], canDescribe: controls.canDescribe === true, suggestable: names(controls.suggestable) ?? [], library: librarySaid(controls.library), marks: takeAll(controls.marks ?? [], { name: isName, mark: isName }) ?? [], hooks: hooksSaid(controls.hooks), ...(names(controls.favourites) ? { favourites: names(controls.favourites) } : {}) }, project };
}

/** What the router knows of the vaults, to draw the library; null when it cannot be read: the table is drawn alone. */
function librarySaid(library) {
  const [isSome, isText] = [(is) => (v) => v === null || is(v), (v) => typeof v === 'string'];
  const books = Array.isArray(library?.books) ? library.books.map((book) => (book?.name === null ? take(book, { name: one(null), usedAt: isSome(isDate) }) : take(book, {
    name: isName, usedAt: isSome(isDate), readAt: isSome(isDate), notes: isSome((n) => Number.isInteger(n) && n >= 0), description: isSome(isText), tier: one('locked', 'soft', 'writable', null),
  }))) : [null];
  const said = take(library, { since: isSome(isDate) });
  return said && !books.includes(null) ? { ...said, books } : null;
}

/** Claude's automations in this workspace, to show; null when they could not be read. */
function hooksSaid(hooks) {
  const chosen = takeAll(hooks?.chosen, { name: isName, isOn: isYesNo, isEverywhere: isYesNo });
  return chosen && Array.isArray(hooks.always) && hooks.always.every(isName) ? { always: [...hooks.always], chosen, canChange: false, guides: isName(hooks.guides) ? hooks.guides : null } : null;
}

/** What `read_panel_states` says: which vaults answered, and when; null when it cannot be its answer. */
export function statesSaid(states) {
  const found = take(states, { status: one('found'), at: isDate });
  const vaults = takeAll(states?.vaults, { name: isName, state: one('open', 'closed', 'unreachable') });
  return found && vaults ? { at: found.at, found: new Map(vaults.map((v) => [v.name, v.state])) } : null;
}

/** What `read_panel_conventions` says of this vault, and only that; null when it cannot be its answer. */
export function conventionsSaid(conventions, vault) {
  if (conventions?.status !== 'found') return take(conventions, { status: one('not-allowed', 'silent', 'elsewhere', 'failed') });
  const items = takeAll(conventions.items, { id: isName, isOn: isYesNo });
  const found = take(conventions, { status: one('found'), vault: one(vault), guides: isName });
  return found && items ? { status: 'found', vault, guides: found.guides, items } : null;
}

/** What `read_panel_excerpt` says of this vault: the text to hand to the AI, or, where the application asked it already, its sentence; null when it cannot be its answer. */
export function excerptSaid(excerpt, vault) {
  if (excerpt?.status === 'found') return take(excerpt, { status: one('found'), vault: one(vault), instructions: isName, input: isName });
  if (excerpt?.status === 'said') return take(excerpt, { status: one('said'), vault: one(vault), text: isName });
  return take(excerpt, { status: one('empty', 'silent', 'not-allowed', 'failed') });
}

const ENDED = one('done', 'stale', 'refused', 'not-allowed', 'busy', 'failed', 'unsure', 'declined', 'no-answer', 'cannot-ask', 'no-bridge', 'slow', 'twice', 'opening');

/** Only the names of the standard's look, and never a rule that could load something. */
const LOOK = /^--(?:color|font|border)-[a-z0-9-]+$/;

/**
 * @param {Window} win the page's window; its parent is the application
 * @param {{ memoryView: Function, isLinkPast: Function, questionOf: Function, madeIn: Function, tabInSight: Function, memoryOf: Function, movedBy: Function, ticked: Function, leftTicked: Function, after: Function, shownAfter: Function, savedFrom: Function, replacedIn: Function, withoutVaults: Function, unsettled: Function, unmoved: Function, cardsThatFit: Function, libraryDrawing: Function, tableDrawing: Function, iconDrawing: Function, switchDrawing: Function, RIGHT_ICONS: Record<string, string>, legendColor: Function, texts: Record<string, Record<string, string>>, now?: () => number }} given
 */
export function start(win, { memoryView, isLinkPast, questionOf, madeIn, tabInSight, memoryOf, describedAs, proposedIn, movedBy, ticked, leftTicked, after, shownAfter, savedFrom, replacedIn, withoutVaults, unsettled, unmoved, cardsThatFit, libraryDrawing, tableDrawing, iconDrawing, switchDrawing, RIGHT_ICONS, legendColor, texts, now = Date.now }) {
  const doc = win.document;
  const root = doc.documentElement;
  const at = (id) => doc.getElementById(id);
  const pending = new Map();
  let serial = 0;
  let greeting = null;
  let canRead = false;
  let canOpenLinks = false;
  let links = 0;
  /** The page in sight, as last drawn. */
  let place = null;
  /** How this application's AI can be asked for a description: into the field, in the discussion, or not at all. */
  let suggests = null;
  let stopped = false;
  let cycle = 0;
  let timer = null;
  let tab = 'main';
  let isBrainOpen = false;
  let gearGoes = 'workspace';
  let isOnlyStarred = false;
  let language = 'en';
  let drawn = null;
  let facts = { project: { status: 'reading' }, recent: null };
  let doing = {};
  /** The primary's conventions as last read, for the count at its tile's foot: `of`, whose they are. */
  let rules = { of: null, found: null };
  // Which vaults answered when the person asked, and in which project: kept while it is the very same one.
  let checked = null;
  /** The last check of the vaults' states asked for. */
  let checks = 0;
  /** The last description asked of the AI. */
  let proposals = 0;

  const t = (key, vars = {}) => String(texts[language][key] ?? key)
    .replace(/\{(\w+)\}/g, (all, name) => (Object.hasOwn(vars, name) ? String(vars[name]) : all));

  // --- the application ---------------------------------------------------------

  const post = (message) => win.parent.postMessage({ jsonrpc: '2.0', ...message }, '*');

  function ask(method, params, limit = ANSWER_MS) {
    serial += 1;
    const id = serial;
    return new Promise((resolve, reject) => {
      const late = win.setTimeout(() => { pending.delete(id); reject(Object.assign(new Error(t('memory.page.late')), { isLate: true })); }, limit);
      pending.set(id, (answer) => {
        win.clearTimeout(late);
        if (answer.error || !answer.result || typeof answer.result !== 'object') {
          reject(new Error(typeof answer.error?.message === 'string' ? answer.error.message.slice(0, 300) : ''));
        } else resolve(answer.result);
      });
      post({ id, method, params });
    });
  }

  function dress(context) {
    if (!context || typeof context !== 'object') return;
    // Other letters or colours: what the bubble stands beside may move.
    showTip(null);
    if (typeof context.locale === 'string') language = /^fr\b/i.test(context.locale) ? 'fr' : 'en';
    if (context.theme === 'light' || context.theme === 'dark') root.style.setProperty('color-scheme', context.theme);
    for (const [name, value] of Object.entries(context.styles?.variables ?? {})) {
      if (LOOK.test(name) && typeof value === 'string') root.style.setProperty(name, value);
    }
  }

  win.addEventListener('message', ({ source, data }) => {
    if (source !== win.parent || data?.jsonrpc !== '2.0' || stopped) return;
    if (data.method === 'ui/resource-teardown') {
      stopped = true;
      win.clearTimeout(timer);
      pending.clear();
      post({ id: data.id, result: {} });
    } else if (data.method === 'ui/notifications/host-context-changed') {
      dress(data.params);
      draw();
    } else if (!data.method && pending.has(data.id)) {
      const finish = pending.get(data.id);
      pending.delete(data.id);
      finish(data);
    }
  });

  // --- the readings --------------------------------------------------------------

  async function greet() {
    const said = await ask('ui/initialize', {
      protocolVersion: PROTOCOL, appInfo: { name: 'obsidian-mcp-router-memory', version: '1.0.0' }, appCapabilities: {},
    });
    if (Object.prototype.toString.call(said.hostCapabilities) !== '[object Object]') throw new Error('ui/initialize');
    dress(said.hostContext);
    canRead = Boolean(said.hostCapabilities.serverTools);
    canOpenLinks = Boolean(said.hostCapabilities.openLinks);
    suggests = said.hostCapabilities.experimental?.['obsidian-router/propose'] ? 'field' : said.hostCapabilities.message ? 'discussion' : null;
    post({ method: 'ui/notifications/initialized', params: {} });
  }

  /** Once for the page's life; a greeting that failed can be tried again. */
  function connect() {
    greeting ??= greet().catch((failure) => { greeting = null; throw failure; });
    return greeting;
  }

  async function call(name, args, limit) {
    const { isError, content, structuredContent } = await ask('tools/call', { name, arguments: args }, limit);
    const words = Array.isArray(content) ? content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join(' ').trim() : '';
    if (isError) throw new Error(words.slice(0, 300));
    if (structuredContent && typeof structuredContent === 'object') return structuredContent;
    // An application may hand over the text alone.
    try { return JSON.parse(words); } catch { return null; }
  }

  const unread = (failure) => ({ status: 'unread', detail: failure?.message || null });

  /** Why nothing can be asked, or null. */
  async function reach() {
    try {
      await connect();
      return canRead ? null : { status: 'no-access' };
    } catch (failure) {
      return unread(failure);
    }
  }

  async function readProject() {
    try {
      const said = await call('read_panel_state', {});
      return (said?.format === STATE_FORMAT && projectSaid(said.project)) || { status: 'unreadable' };
    } catch (failure) {
      // Silence is the router's; a refusal is an answer, whoever gave it.
      return failure?.isLate ? { status: 'silent', detail: failure.message } : unread(failure);
    }
  }

  async function readRecent(vault) {
    try {
      const said = await call('read_recent_files', { vault, list: 'router-writes', limit: RECENT_ASKED });
      // An answer about another vault, or another list, is never shown under this one's name.
      return (said?.format === FILES_FORMAT && writtenSaid(said.recent, vault)) || { status: 'unreadable' };
    } catch {
      return { status: 'unreadable' };
    }
  }

  /** What may be changed here; null where the application offers no change at all (an older server, or one not told which application it is in). */
  async function readControls() {
    try {
      const said = await call('read_panel_controls', {});
      const found = said?.format === SETTINGS_FORMAT ? controlsSaid(said.controls) : null;
      return found ? { ...found, controls: { ...found.controls, suggests } } : { controls: { status: 'unreadable' } };
    } catch {
      return { controls: null };
    }
  }

  /** Asked only on a press, while they are in sight: this reading contacts the vault. Without a name, the project's primary. */
  async function readConventions(vault, name) {
    try {
      const said = await call('read_panel_conventions', name ? { vault: name } : {});
      const found = said?.format === SETTINGS_FORMAT && conventionsSaid(said.conventions, vault);
      return found ? { ...found, at: new Date(now()).toISOString() } : { status: 'failed' };
    } catch {
      return { status: 'failed' };
    }
  }

  /** A press asked for the conventions, and they have not been read since. Without one, they are never read. */
  let isRulesWanted = false;

  /** Puts on the page drawn as many cards as it holds, and says which page of them it is; null where there are none. */
  let fitCards = null;

  /** Read anew each time: those of the last opening may be long out of date. */
  function openConventions(vault = null) {
    isRulesWanted = true;
    facts = { ...facts, conventions: { status: 'reading' } };
    show(shownAfter(doing, { page: 'conventions', vault }));
    read();
  }

  /** The server's memory, once the person allowed that figure; null where there is nothing to show. */
  async function readMemory() {
    try {
      const said = await call('read_server_memory', {});
      return said?.format === MEMORY_FORMAT ? memoryOf(said.memory) : null;
    } catch {
      return null;
    }
  }

  const signature = (project) => JSON.stringify(project);
  const primaryNameOf = (project) => (project.status === 'known' ? project.vaults.find((v) => v.role === 'primary')?.name ?? null : null);

  /** Asks each vault whether it answers: only when the person presses the button. */
  async function checkStates() {
    if (doing.isSent || doing.isChecking || doing.isSuggesting) return;
    checks += 1;
    const mine = checks;
    const of = signature(facts.project);
    show({ ...doing, isChecking: true, ended: null, made: null });
    let found = null;
    try {
      const said = await call('read_panel_states', {});
      found = said?.format === SETTINGS_FORMAT ? statesSaid(said.states) : null;
    } catch { /* said below */ }
    // Out of view since, even for a moment: this answer belongs to a panel that started again, and so does its "in progress".
    if (stopped || mine !== checks) return;
    // About the vaults that were on screen: another project, and it says nothing.
    if (found && of === signature(facts.project)) checked = { of, ...found, asked: new Set(found.found.keys()) };
    // Its tab, or its page, may have been left, and a change asked since: what is said is then that change's.
    if (doing.isChecking) doing = { ...doing, isChecking: false, ended: found?.found.size ? null : 'unread' };
    draw();
  }

  /** Asks the application's AI for a sentence about this vault: only when the person presses the button. Nothing is saved. */
  async function propose(vault) {
    if (doing.isSent || doing.isChecking || doing.isSuggesting) return;
    proposals += 1;
    const mine = proposals;
    const page = doing.vault ?? null;
    const over = at('description')?.getAttribute('data-saved');
    show({ ...doing, isSuggesting: true, ended: null, detail: null, made: { tab, vault } });
    let ended = 'suggest-failed';
    let sentence = '';
    // Left, by a press or by a project that changed: what comes is for nobody.
    const isLeft = () => stopped || mine !== proposals || !doing.isSuggesting || doing.page !== 'describe' || (doing.vault ?? null) !== page;
    try {
      const said = await call('read_panel_excerpt', { vault, language }, PROPOSE_MS);
      if (isLeft()) return;
      const excerpt = said?.format === SETTINGS_FORMAT ? excerptSaid(said.excerpt, vault) : null;
      if (excerpt?.status === 'said') {
        sentence = proposedIn(excerpt.text);
        if (sentence) ended = 'suggested';
      } else if (excerpt?.status === 'found' && suggests === 'discussion') {
        // The application may ask the person first: as long as for a change.
        const { isError } = await ask('ui/message', { role: 'user', content: [{ type: 'text', text: `${excerpt.instructions}\n\n${excerpt.input}` }] }, CHANGE_MS);
        if (!isError) ended = 'suggested-there';
      } else if (excerpt && excerpt.status !== 'found') ended = `suggest-${excerpt.status}`;
    } catch { /* said below */ }
    if (isLeft()) return;
    // Another text was saved meanwhile: that one stays in the field.
    if (sentence && at('description')?.getAttribute('data-saved') !== over) [sentence, ended] = ['', 'stale'];
    doing = { ...doing, isSuggesting: false, ended };
    draw();
    const input = at('description');
    if (sentence && input) {
      input.value = sentence;
      input.dispatchEvent(new win.Event('drafted'));
      input.focus();
    }
  }

  /** What was turned and is so by now waits no more, whichever reading says it. */
  function settle(found) {
    if (found?.status === 'found') doing = { ...doing, drafts: unsettled(doing.drafts, `conventions:${found.vault}`, (id) => found.items.find((one) => one.id === id)?.isOn) };
  }

  /** What each vault's name stood for when it was last read. */
  const stood = new Map();

  /** A name now given to another vault: what was ticked, typed, checked or read under it was about the other one. */
  function forgetReplaced(controls, primary) {
    const replaced = replacedIn(stood, (controls?.marks ?? []).map((one) => [one.name, one.mark]));
    if (replaced.length === 0) return;
    const wasOn = doing.page;
    doing = { ...withoutVaults(doing, replaced, primary), isChecking: false };
    if (wasOn && !doing.page) doing = { ...doing, isSuggesting: false, ended: null, detail: null };
    checks += 1;
    checked = null;
    if (replaced.includes(rules.of)) rules = { of: null, found: null };
    // The files on screen were the other one's.
    const others = Object.fromEntries(Object.entries(facts.others ?? {}).filter(([name]) => !replaced.includes(name)));
    facts = { ...facts, recent: replaced.includes(primary) ? null : facts.recent, others };
  }

  /** Known by what it just did, and no longer by the check: the time of that one is not its own. */
  function foundOpen(name) {
    const of = signature(facts.project);
    if (checked?.of !== of) checked = { of, at: null, found: new Map(), asked: new Set() };
    checked.found.set(name, 'open');
    checked.asked.delete(name);
  }

  /** The facts as they are drawn: a vault that was asked, and is still in use, in the state it was found in. */
  function shownFacts() {
    const { project } = facts;
    // Beside its last files, the tile says how many of the primary's conventions are on.
    const conventions = doing.page === 'conventions' ? facts.conventions : rules.of !== null && rules.of === primaryNameOf(project) ? rules.found : null;
    if (project.status !== 'known' || checked?.of !== signature(project)) return { ...facts, conventions };
    const vaults = project.vaults.map((v) => (v.state === 'not-checked' && !v.paused && checked.found.has(v.name) ? { ...v, state: checked.found.get(v.name), isAsked: checked.asked.has(v.name) } : v));
    return { ...facts, conventions, project: { ...project, vaults }, checkedAt: checked.at };
  }

  /**
   * One change, asked once and never again by itself: an answer that does not
   * come proves nothing, so the state is read again and said to be uncertain.
   */
  async function change(wanted) {
    const reading = facts.controls?.reading;
    if (doing.isSent || doing.isChecking || doing.isSuggesting || !reading) return;
    // A reading under way would draw over it, and give another name to the state on screen.
    cycle += 1;
    win.clearTimeout(timer);
    const sent = doing.drafts;
    doing = { ...doing, made: madeIn(wanted, tab, primaryNameOf(facts.project)), isSent: true, isAskedElsewhere: questionOf(wanted, facts.project, t, { controls: facts.controls }) !== null, ended: null };
    draw();
    let ended = 'unsure';
    try {
      const said = await call('change_panel_setting', { ...wanted, reading, language }, CHANGE_MS);
      if (said?.format === SETTINGS_FORMAT && ENDED(said.change?.status)) ended = said.change.status;
    } catch { /* unsure */ }
    if (stopped) return;
    // As it is now: its tab may have been left meanwhile, and its page with it.
    const { page, vault, who, tier, mode, pick, keepOld, made, picks, find, link, card, place: where, isStarred, list, first, isMissing, drafts } = doing;
    // « Done » waits for the new state: beside the old one, it would read as false.
    const isDone = ended === 'done';
    const isLeft = isDone && ['rights', 'primary', 'describe', 'convention'].includes(wanted.action);
    // The star itself says it.
    const isSilent = isDone && wanted.action === 'favourite';
    // The primary it was done in: beside another one, « changed » would be read as its own.
    const primary = primaryNameOf(facts.project);
    const target = wanted.vault ?? (wanted.action === 'open' ? wanted.value : ['rights', 'convention', 'describe'].includes(wanted.action) ? primary : null);
    doing = { page: isLeft ? null : page, vault: isLeft ? null : vault, place: where, isStarred, list, first, isMissing, drafts: isDone ? savedFrom(drafts, wanted, primary, sent) : drafts, who, tier, mode, pick, keepOld, picks: isDone ? leftTicked(picks, wanted) : picks, find, card: isLeft ? null : card, ended: isDone ? null : ended, isDone: isDone && !isSilent, made, link: isLeft ? null : link, of: target === primary ? primary : null };
    if (isDone && wanted.action === 'open') foundOpen(wanted.value);
    // Nothing of the old state can be pressed while the new one is read.
    const { reading: old, ...known } = facts.controls;
    facts = { ...facts, controls: { ...known, status: 'reading' } };
    isRulesWanted = doing.page === 'conventions';
    if (wanted.action === 'convention') rules = { of: null, found: null };
    draw();
    read();
  }

  /** What was just changed is said with the settings read after it: until they can be read, only a screen without any says it (memoryView). */
  function sayDone(controls) {
    if (doing.isDone && controls?.status === 'allowed') doing = { ...doing, isDone: false, ended: 'done' };
  }

  /** The vaults whose last files the tab in sight shows, the primary's apart: a paused one is left alone. */
  function othersInSight(project) {
    if (project.status !== 'known') return [];
    return project.vaults.filter((v) => v.role !== 'primary' && !v.paused && (tab === 'family' ? v.family : tab === 'secondary' && !v.family)).map((v) => v.name);
  }

  /** Is the vault a page is open on still in the tab in sight? Another one may have taken the family's place. */
  function isInTab(project, controls, name) {
    const seen = tabInSight(tab, project, controls);
    return project.vaults.some((v) => v.name === name && (seen === 'family' ? v.family : seen === 'secondary' ? v.role !== 'primary' && !v.family : v.role === 'primary'));
  }

  /**
   * One reading: the project, the conventions a press asked for, then its primary's files, then those of the vaults the tab in sight shows. A newer one, or the
   * panel going out of view, ends it: it asks nothing more and shows nothing.
   */
  async function read() {
    cycle += 1;
    const mine = cycle;
    const isOver = () => stopped || doc.hidden || doing.isSent || mine !== cycle;
    if (isOver()) return;
    win.clearTimeout(timer);
    try {
      const closed = await reach();
      if (isOver()) return;
      let project = closed ?? await readProject();
      if (isOver()) return;
      let controls = null;
      if (project.status === 'known') {
        // What may be changed comes with the project it was judged on, which is then the one shown.
        const may = await readControls();
        if (isOver()) return;
        controls = may.controls;
        project = may.project ?? project;
        if (controls?.counts) doing = { ...doing, drafts: unmoved(doing.drafts, 'counts', controls.counts) };
      }
      const vault = primaryNameOf(project);
      forgetReplaced(controls, vault);
      let conventions = null;
      if (vault !== primaryNameOf(facts.project)) {
        // What was being prepared was for the vault that was there. How a change ended is still said, but for one made in it, beside another.
        const isOfAnother = Boolean(doing.of) && vault !== null && doing.of !== vault && (doing.isDone || doing.ended === 'done');
        doing = shownAfter(doing, isOfAnother ? {} : { ended: doing.ended, isDone: doing.isDone, made: doing.made, of: doing.of });
      } else {
        // The page of a vault that has left the tab closes, and nothing is read for it. How a change ended is still said.
        if (vault !== null && (doing.vault || ['conventions', 'rights'].includes(doing.page)) && !isInTab(project, controls, doing.vault ?? vault)) doing = shownAfter(doing, { ended: doing.ended, isDone: doing.isDone, made: doing.made, of: doing.of });
        // Drawn with the settings read with them: beside the old ones, « changed » would read as false.
        const { page, vault: name } = doing;
        // This reading contacts the vault: one press, one reading. Where the settings could not be read, a new press is needed.
        conventions = facts.conventions ?? null;
        if (page === 'conventions' && isRulesWanted) conventions = controls?.status === 'allowed' ? await readConventions(name ?? vault, name) : { status: 'failed' };
        if (isOver()) return;
        settle(conventions);
        // It has just answered: found closed earlier, it no longer is.
        if (isRulesWanted && ['found', 'elsewhere'].includes(conventions?.status)) foundOpen(name ?? vault);
        isRulesWanted = false;
        if (page === 'conventions' && !name && conventions?.status === 'found') rules = { of: vault, found: conventions };
      }
      // The files on screen stay only while the project's whole answer is the same, until the next list replaces them.
      const isSame = signature(project) === signature(facts.project);
      sayDone(controls);
      facts = { project, controls, conventions, recent: isSame ? facts.recent : null, others: isSame ? facts.others : {}, memory: isSame ? facts.memory : null };
      draw();
      if (vault !== null) {
        const recent = await readRecent(vault);
        if (isOver()) return;
        facts = { ...facts, recent };
        draw();
      }
      // Once for this primary: how many of its conventions are on. Not read, nothing is said of them; their page reads them again.
      if (vault !== null && tabInSight(tab, project, controls) === 'main' && rules.of !== vault && controls?.status === 'allowed') {
        const found = await readConventions(vault, null);
        if (isOver()) return;
        rules = { of: vault, found: found.status === 'found' ? found : null };
        settle(found);
        if (found.status === 'found') foundOpen(vault);
        draw();
      }
      for (const name of othersInSight(project)) {
        // Left meanwhile, the tab needs no more of them.
        if (!othersInSight(project).includes(name)) break;
        const recent = await readRecent(name);
        if (isOver()) return;
        facts = { ...facts, others: { ...facts.others, [name]: recent } };
        draw();
      }
      if (tab !== 'secondary' || project.status !== 'known') return;
      const memory = await readMemory();
      if (isOver()) return;
      facts = { ...facts, memory };
      draw();
    } catch {
      if (isOver()) return;
      // An answer that cannot be drawn leaves nothing of itself.
      facts = { project: { status: 'unreadable' }, recent: null };
      draw();
    } finally {
      if (!isOver()) timer = win.setTimeout(read, AGAIN_MS);
    }
  }

  // Out of view, what was read grows old: coming back starts from nothing.
  doc.addEventListener('visibilitychange', () => {
    showTip(null);
    // A change on its way keeps its screen: the person may be answering its question elsewhere.
    if (doing.isSent) return;
    if (!doc.hidden) { read(); return; }
    cycle += 1;
    checks += 1;
    proposals += 1;
    doing = {};
    isRulesWanted = false;
    rules = { of: null, found: null };
    checked = null;
    win.clearTimeout(timer);
    facts = { project: { status: 'reading' }, recent: null };
    draw();
  });

  // --- the drawing -----------------------------------------------------------------

  function make(name, look, ...inside) {
    const node = doc.createElement(name);
    if (look) node.className = look;
    node.append(...inside.filter((one) => one !== null && one !== ''));
    return node;
  }

  /** The bubble of a part that has one, above it or, for want of room, under it; null takes it away. */
  function showTip(node) {
    const bubble = at('tip');
    bubble.hidden = !node;
    if (!node) return;
    bubble.textContent = node.getAttribute('data-tip');
    const move = (side, value) => bubble.style.setProperty(side, `${Math.round(value)}px`);
    // Measured from the left edge, where it has its whole width: that of the page without its scrollbar.
    move('max-width', Math.min(300, root.clientWidth - 16));
    move('left', 0);
    const under = node.getBoundingClientRect();
    const own = bubble.getBoundingClientRect();
    move('left', Math.max(8, Math.min(under.left + under.width / 2 - own.width / 2, root.clientWidth - own.width - 8)));
    const above = under.top - own.height - 6;
    move('top', above >= 4 ? above : Math.max(4, Math.min(under.bottom + 6, root.clientHeight - own.height - 4)));
  }

  /** Gives a part its bubble, in the application's own place of `title`. `spoken`: what its name does not say already. */
  function explain(node, text, spoken = text) {
    if (!text) return node;
    node.setAttribute('data-tip', text);
    // Read aloud too, unless its name already says it.
    if (node.getAttribute('aria-label') === spoken) node.removeAttribute('aria-description'); else node.setAttribute('aria-description', spoken);
    return node;
  }

  const tipAround = (node) => node?.closest?.('[data-tip]') ?? null;
  // A finger has no hover: its press acts, and leaves no bubble behind.
  doc.addEventListener('pointerover', (e) => { if (e.pointerType !== 'touch') showTip(tipAround(e.target)); });
  doc.addEventListener('pointerout', (e) => { if (!e.relatedTarget) showTip(null); });
  doc.addEventListener('pointercancel', () => showTip(null));
  // Reached with the keyboard, a part explains itself as well; given back its focus by a drawing, it does not.
  let isRefocusing = false;
  /** The button the focus was on when it could no longer be pressed. */
  let leftOn = null;

  function refocus(node) {
    isRefocusing = true;
    // An enlarged pile is shown while something in it has the focus: its line first, or its books are hidden and refuse it.
    node?.closest('.zoom')?.parentNode.querySelector('.more').focus();
    node?.focus();
    isRefocusing = false;
  }
  doc.addEventListener('focusin', (e) => { if (!isRefocusing && e.target.matches(':focus-visible')) showTip(tipAround(e.target)); });
  doc.addEventListener('focusout', () => showTip(null));
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    showTip(null);
    closeRights();
  });
  // The rights float over the tile: a press beside them folds them, and changes nothing.
  const closeRights = () => { if (doing.page === 'rights' && !doing.isSent) show(shownAfter(doing, {})); };
  doc.addEventListener('pointerdown', (e) => { if (doing.page === 'rights' && !e.target.closest?.('.rights, .choices')) closeRights(); });
  doc.addEventListener('scroll', () => showTip(null), true);
  // The application gives the page another width, or takes the person elsewhere, while the pointer stays still.
  for (const name of ['resize', 'blur']) win.addEventListener(name, () => showTip(null));
  // Another height holds other cards.
  win.addEventListener('resize', () => {
    if (!fitCards) return;
    const on = doc.activeElement;
    const card = on?.closest?.('article')?.getAttribute('aria-labelledby')?.slice('card-'.length);
    drawn = null;
    draw();
    if (!card || at(on.id)) return;
    // What someone is on by the keyboard has gone. Its card has its name alone: what unfolds it is there still. It gave
    // its place to the one unfolded, which a new size never folds: that one. It is on another page: that page is shown.
    const near = at(`fold-${card}`) ?? at('screen').querySelector('.card.used .fold');
    if (near) refocus(near); else perform({ step: { id: card, isOpen: false } });
  });

  /** Ask again, with `shown` on screen meanwhile. */
  function retryButton(label, shown) {
    const button = make('button', 'retry', label);
    button.type = 'button';
    button.addEventListener('click', () => { facts = shown(); draw(); read(); });
    return button;
  }

  /** A button that acts; `id` keeps the focus on it from one drawing to the next. */
  function press(id, label, look, act, isOff = false) {
    const button = make('button', look, label);
    button.type = 'button';
    button.id = id;
    button.disabled = isOff;
    button.addEventListener('click', act);
    return button;
  }

  const show = (next) => { doing = next; draw(); };

  /**
   * The application opens it, in the person's browser. Where it did not, the address is said, to be copied. What was asked
   * is kept with the page in sight: left, whatever comes is for nobody.
   */
  async function openLink(url) {
    links += 1;
    const id = links;
    const isMine = () => !stopped && doing.link?.id === id;
    const from = place;
    const say = (link) => { if (isMine()) show({ ...doing, link: link && { ...link, place: from } }); };
    // What the last one said is another page's.
    show({ ...doing, link: { id, place: from } });
    // It may be asking the person first: no answer yet is no refusal, and the one that comes is still heard.
    const late = win.setTimeout(() => say({ id, url, ended: 'unsure' }), ANSWER_MS);
    let link = null;
    try {
      if ((await ask('ui/open-link', { url }, CHANGE_MS)).isError) link = { id, url, ended: 'not-opened' };
    } catch (e) {
      if (e.isLate) return;
      link = { id, url, ended: 'not-opened' };
    } finally {
      win.clearTimeout(late);
    }
    say(link);
  }

  /** What a button of the shared screens does; the others are Claude's own, and never drawn here. */
  function perform(what) {
    // Nothing takes the place of a change on its way: its page would forget that it was sent.
    // A line unfolded: the address of a guide that did not open stays, to be copied.
    if (what.show) { if (!doing.isSent) show(shownAfter(doing, what.show.card ? { ...what.show, link: doing.link } : what.show)); }
    else if (what.look || what.turn || 'draft' in what || 'fill' in what) { if (!doing.isSent) show(after(doing, what)); }
    else if (what.step) { if (!doing.isSent) show({ ...doing, card: what.step }); }
    else if (what.change) change(what.change);
    else if (what.tab) goTo(what.tab);
    else if ('conventions' in what) openConventions(what.conventions);
    else if (what.suggest) propose(what.suggest);
    else if (what.read) checkStates();
    else if (what.link) openLink(what.link);
    else if (what.tick) show({ ...doing, picks: ticked(doing.picks, what.side, what.tick), lack: null, ended: null });
    else if (what.move) {
      const moved = movedBy(what.move, facts, doing);
      if (moved) { doing = { ...doing, lack: null }; change(moved); } else show({ ...doing, lack: what.move, ended: null });
    }
  }

  const button = (act, isBusy) => explain(press(act.id, act.label, act.look === 'plain' ? '' : act.look, () => perform(act.do), isBusy || act.isOff), act.tip);
  const tones = { plain: '', quiet: 'quiet', warning: 'warning', strong: 'strong', fine: 'quiet fine', bad: 'bad' };

  /** A box to tick, or a choice: what it says is the router's, so a press sends the change and leaves the mark as it was. */
  function mark(type, id, isOn, what, isBusy) {
    const node = make('input');
    node.type = type;
    node.id = id;
    node.name = id;
    node.checked = isOn;
    // The choice in force is no button, and is not to look out of reach.
    node.disabled = isBusy || (!what && !(type === 'radio' && isOn));
    node.addEventListener('change', () => { node.checked = isOn; if (what) perform(what); });
    return node;
  }

  /** Something named, ticked or chosen, and what it means under it. */
  const marked = (node, label, what) => make('div', 'choice', make('label', 'keep', node, make('span', '', label)), what ? make('p', 'quiet', what) : null);

  /**
   * The choices of one question, as one group of radios for a screen reader and
   * for Tab. An arrow key moves among them without choosing, since choosing
   * sends the change: Space chooses.
   */
  function oneOf(name, nodes) {
    const chosen = nodes.map((node) => node.checked);
    nodes.forEach((node) => {
      node.name = name;
      node.addEventListener('change', () => nodes.forEach((one, i) => { one.checked = chosen[i]; }));
      node.addEventListener('keydown', (event) => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const live = nodes.filter((one) => !one.disabled);
        live[(live.indexOf(node) + step + live.length) % live.length]?.focus();
      });
    });
  }

  function group(look, label, ...inside) {
    const node = make('div', look, ...inside);
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', label);
    return node;
  }

  function chooser({ id, label, options, picked }, isBusy, choose) {
    const select = make('select', '', ...options.map((o) => {
      const option = make('option', '', o.label);
      option.value = o.name;
      option.selected = o.name === picked;
      return option;
    }));
    select.id = id;
    select.disabled = isBusy;
    select.addEventListener('change', () => choose(select.value));
    return make('label', 'pick', make('span', 'quiet', label), select);
  }

  /** One of the signs beside the words, in the colour of what holds it; the words say what it means. */
  function icon(name, { color = 'currentColor', ...more } = {}) {
    const node = picture(iconDrawing(name, color, more));
    node.setAttribute('aria-hidden', 'true');
    node.setAttribute('class', 'icon');
    return node;
  }

  /** A button with a sign before its words, or after them. */
  function signed(act, sign, isBusy, { isAfter = false, look = act.look === 'plain' ? '' : act.look } = {}) {
    const node = press(act.id, '', look, () => perform(act.do), isBusy || act.isOff);
    node.append(...(isAfter ? [act.label, icon(sign)] : [icon(sign), act.label]));
    return explain(node, act.tip);
  }

  /** Words that end with a count: the count is smaller. */
  const counted = (label) => { const [, words, count] = /^(.*\S) (\d+)$/.exec(label) ?? [null, label]; return [words, count && make('span', '', count)]; };

  /** A field that narrows a list as it is written in. */
  function searching(id, { label, value }, isBusy, narrow) {
    const search = make('input');
    Object.assign(search, { type: 'search', id, placeholder: label, disabled: isBusy });
    search.value = value;
    search.setAttribute('aria-label', label);
    // Kept over a drawing, the caret with it: see the drafts, in draw().
    search.setAttribute('data-saved', 'find');
    search.addEventListener('input', (e) => { if (!e.isComposing) narrow(search.value); });
    search.addEventListener('compositionend', () => narrow(search.value));
    return search;
  }

  /** The blocks of memory-view.mjs, each drawn once. */
  const BLOCKS = {
    text: ({ text, tone, acts }, isBusy) => (acts.length === 0 ? make('p', tones[tone], text) : make('div', 'row', make('p', tones[tone], text), ...acts.map((a) => button(a, isBusy)))),
    acts: ({ acts }, isBusy) => make('div', 'act', ...acts.map((a) => button(a, isBusy))),
    choice({ id, label, options }, isBusy) {
      const dots = options.map((o) => mark('radio', `${id}-${o.id}`, o.isChosen, o.do, isBusy));
      oneOf(id, dots);
      return group('options', label, ...options.map((o, i) => marked(dots[i], o.label, o.what)));
    },
    chips: ({ id, label, options }, isBusy) => group('chips', label, make('span', 'quiet', label), ...options.map((o) => {
      const chip = press(`${id}-${o.id}`, o.label, o.isChosen ? 'chip chosen' : 'chip', () => perform(o.do), isBusy);
      chip.setAttribute('aria-pressed', String(o.isChosen));
      return chip;
    })),
    check: ({ id, label, what, isOn, do: act }, isBusy) => marked(mark('checkbox', id, isOn, act, isBusy), label, what),
    heading: ({ title, text, badge, isSoon }) => make('div', 'heading', make('div', 'row', make('h2', '', title), badge ? make('span', isSoon ? 'badge soon' : 'badge', badge) : null), text ? make('p', 'quiet', text) : null),
    modes({ id, label, options }, isBusy) {
      const dots = options.map((o) => mark('radio', `${id}-${o.id}`, o.isPicked, o.do, isBusy));
      oneOf(id, dots);
      return group('modes', label, ...options.map((o, i) => make('label', o.isPicked ? 'mode chosen' : 'mode', dots[i],
        make('span', '', make('strong', '', o.label), make('span', 'quiet', o.what)), o.now ? make('span', 'now', icon('check'), o.now) : null)));
    },
    fact: ({ icon: sign, title, text }) => make('div', 'fact', icon(sign), make('div', '', make('strong', '', title), make('p', 'quiet', text))),
    rule: () => make('hr'),
    switch({ id, title, text, state, label, isOn, do: act }, isBusy) {
      const turning = press(id, '', 'bare switch', () => { if (act) perform(act); }, isBusy || !act);
      turning.append(picture(switchDrawing(isOn, act !== null)));
      turning.setAttribute('role', 'switch');
      turning.setAttribute('aria-checked', String(isOn));
      turning.setAttribute('aria-label', label);
      return make('div', 'row pair', make('div', '', make('h2', '', title), make('p', 'quiet', text)), make('div', isOn ? 'access on' : 'access', make('span', '', state), turning));
    },
    /** Typed freely, and told at once whether it will do: nothing is cut (1000 is not 100), nor saved before the button. */
    numbers: ({ label, rows, isOff }, isBusy) => group('numbers', label, ...rows.map((row) => {
      const input = make('input', row.isWrong ? 'wrong' : '');
      Object.assign(input, { type: 'text', inputMode: 'numeric', id: `count-${row.place}`, disabled: isBusy || isOff });
      input.value = row.value;
      input.setAttribute('aria-invalid', String(row.isWrong));
      input.setAttribute('data-saved', 'find');
      input.addEventListener('input', () => perform({ fill: row.place, said: input.value.trim(), saved: row.saved, of: 'counts' }));
      return make('label', '', make('span', '', icon(row.icon), row.label), input);
    })),
    routes: ({ rows }, isBusy) => make('div', 'routes', ...rows.map((row) => {
      const inside = [icon(row.icon, { size: 19 }), make('span', 'named', make('span', '', row.title), make('span', 'quiet', row.what)), row.badge ? make('span', row.isSoon ? 'badge soon' : 'badge', row.badge) : null, row.do ? icon('chevron-right') : null];
      if (!row.do) return make('div', 'route', ...inside);
      const node = press(`route-${row.id}`, '', 'bare route', () => perform(row.do), isBusy);
      node.append(...inside.filter(Boolean));
      return node;
    })),
    fold({ id, label, isOpen, do: act, lines }, isBusy) {
      const toggle = press(id, '', 'bare fold', () => perform(act), isBusy);
      toggle.append(icon('chevron-right', { size: 14 }), label);
      toggle.setAttribute('aria-expanded', String(isOpen));
      return make('div', 'limits', toggle, isOpen ? make('ul', '', ...lines.map((line) => make('li', '', line))) : null);
    },
    ticks: ({ id, label, find, only, rows, empty }, isBusy) => make('div', 'ticks',
      make('div', 'row', make('div', 'search', icon('search'), searching(`${id}-find`, find, isBusy, (said) => show({ ...doing, find: said }))),
        make('label', 'keep only', mark('checkbox', `${id}-only`, only.isOn, only.do, isBusy), make('span', '', only.label))),
      rows.length > 0 ? group('grid', label, ...rows.map((row) => make('label', row.isOn ? 'chosen' : '', mark('checkbox', row.id, row.isOn, row.do, isBusy), make('span', 'path', row.label, row.what ? make('span', 'quiet', row.what) : null)))) : null,
      empty ? make('p', 'quiet', empty) : null),
    saving: ({ reset, cancel, save }, isBusy) => make('div', 'actions', reset ? signed(reset, 'reset', isBusy, { look: 'bare link' }) : null,
      make('div', 'act', cancel ? button({ ...cancel, look: 'outlined' }, isBusy) : null, save ? button(save, isBusy) : null)),
    described({ text, act }, isBusy) {
      const node = press(act.id, '', 'framed', () => perform(act.do), isBusy);
      node.append(icon('pencil'), ...(text === null ? [act.label] : []));
      node.setAttribute('aria-label', act.label);
      return make('div', 'described', text === null ? null : make('p', 'quiet', text), explain(node, act.tip ?? act.label));
    },
    entry({ id, label, hint, value, max, send, vault, cancel, suggest }, isBusy) {
      const input = make('textarea');
      Object.assign(input, { id, rows: 3, disabled: isBusy });
      input.value = value;
      input.placeholder = hint;
      // Whose text it is, and what is saved of it: see the drafts, in draw().
      input.setAttribute('data-saved', JSON.stringify([vault ?? null, value]));
      const isSame = () => describedAs(input.value) === value;
      const save = () => { if (!isSame()) change({ action: 'describe', value: describedAs(input.value), ...(vault ? { vault } : {}) }); };
      const saving = press(`${id}-save`, '', 'main', save, isBusy);
      saving.append(icon('check'), send);
      const follow = () => { saving.disabled = isBusy || isSame(); };
      // One sentence, kept on one line: Enter saves it.
      input.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Escape') perform(cancel.do);
        if (e.key !== 'Enter') return;
        e.preventDefault();
        save();
      });
      // Not `maxLength`: it cuts a pasted text before the spaces it has too many are taken out.
      input.addEventListener('input', (e) => { if (!e.isComposing && input.value.length > max) input.value = describedAs(input.value); follow(); });
      input.addEventListener('compositionend', follow);
      // Put back after a drawing, a draft says itself (draw).
      input.addEventListener('drafted', follow);
      follow();
      // A wand alone: its bubble says what it does, what is sent, and what it costs.
      let proposing = null;
      if (suggest) {
        proposing = press(suggest.id, '', 'suggest', () => perform(suggest.do), isBusy);
        proposing.append(icon('wand'));
        proposing.setAttribute('aria-label', suggest.label);
        explain(proposing, `${suggest.label}. ${suggest.tip}`, suggest.tip);
      }
      return make('div', 'entry', make('label', '', make('strong', '', label), input), make('div', 'act', proposing, button({ ...cancel, look: 'bare plain' }, isBusy), saving));
    },
    select: (block, isBusy) => chooser(block, isBusy, (pick) => show({ ...block.show, pick })),
    /** Two lists to tick and an arrow each way: each list scrolls alone, so the arrows stay in sight. */
    transfer({ left, right, find, acts, hint, hintStacked }, isBusy) {
      const side = ({ id, title, empty, rows }, tools) => {
        const list = make('ul', 'names', ...rows.map((row) => make('li', row.isPicked ? 'ticked' : '',
          row.do ? make('label', 'keep', mark('checkbox', `tick-${id}-${row.name}`, row.isPicked, row.do, isBusy), make('span', 'path', row.label)) : make('span', 'keep path', row.label), row.note ? make('span', 'when', row.note) : null)));
        list.id = `names-${id}`;
        list.setAttribute('aria-label', title);
        return make('section', 'box side', make('h3', '', title), tools, rows.length > 0 ? list : make('p', 'quiet', empty));
      };
      let search = null;
      if (find) {
        search = searching('find', find, isBusy, (said) => { at('names-left')?.scrollTo?.(0, 0); show({ ...doing, find: said, lack: null }); });
      }
      const arrows = acts.map((one) => {
        const node = press(one.id, '', one.look === 'main' ? 'main' : '', () => perform(one.do), isBusy);
        node.append(make('span', 'beside', one.sign), make('span', 'stacked', one.stacked));
        node.setAttribute('aria-label', one.label);
        return explain(node, one.label);
      });
      return make('div', 'linking',
        make('div', 'transfer', side(left, search), arrows.length > 0 ? make('div', 'arrows', ...arrows) : null, side(right, null)),
        hint ? make('p', 'quiet beside', hint) : null, hintStacked ? make('p', 'quiet stacked', hintStacked) : null);
    },
    meter({ title, label, percent, isLow, lines }) {
      const node = make('section', 'box', make('div', 'row', make('h3', '', title), make('span', isLow ? 'warning' : 'quiet', label)));
      if (percent !== null) {
        const fill = make('div', isLow ? 'fill low' : 'fill');
        fill.style.setProperty('width', `${percent}%`);
        const bar = make('div', 'bar', fill);
        for (const [name, value] of [['role', 'meter'], ['aria-label', title], ['aria-valuemin', 0], ['aria-valuemax', 100], ['aria-valuenow', percent], ['aria-valuetext', label]]) bar.setAttribute(name, String(value));
        node.append(bar);
      }
      node.append(...lines.map((line) => make('p', 'quiet', line)));
      return node;
    },
    box: ({ title, count, blocks }, isBusy) => make('section', 'box', make('h3', '', title, count ? make('span', 'quiet', count) : null), ...blocks.map((block) => drawBlock(block, isBusy))),
    vault: (tile, isBusy) => make('section', tile.isPaused ? 'tile small paused' : 'tile small',
      headOf(tile, isBusy),
      ...tile.lines.map((line) => make('p', tones[line.tone], line.text)),
      tile.files.length > 0 ? fileList('short', tile.files) : null,
      tile.note ? make('p', 'quiet', tile.note) : null,
      tile.acts.length > 0 ? make('div', 'act', ...tile.acts.map((a) => button(a, isBusy))) : null),
  };
  function drawBlock(block, isBusy) { return BLOCKS[block.type](block, isBusy); }

  const fileList = (look, files) => make('ul', look, ...files.map((f) => make('li', '', make('span', 'path', icon('file', { size: 15 }), f.path), make('span', 'when', f.when))));

  /** A vault's line: its state, its name, and the right in force. */
  function headOf(tile, isBusy) {
    const dot = make('span', `dot ${tile.tone}`);
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', tile.stateText);
    // Its name says it already.
    explain(dot, tile.stateTip, tile.stateText);
    const name = make('span', '', tile.name);
    let heading = make('h2', '', dot, name);
    if (tile.pick) {
      const isOpen = tile.page?.kind === 'primary';
      const pick = press(tile.pick.id, '', 'bare name', () => perform(tile.pick.do), isBusy || tile.rights.isOpen || tile.pick.isOff);
      pick.append(dot, name, icon(isOpen ? 'chevron-up' : 'chevron-down'));
      pick.setAttribute('aria-expanded', String(isOpen));
      explain(pick, tile.pick.label);
      heading = make('h2', '', pick);
    }
    const { rights } = tile;
    return make('div', 'head',
      make('div', 'who', heading, tile.role ? make('p', 'quiet role', tile.role) : null),
      make('div', 'rights',
        make('p', 'quiet', rights.isOfWorkspace ? icon('layers') : null, make('span', '', rights.title)),
        rightsOf(rights, isBusy), rights.isOpen ? rightsChoice(rights, isBusy, noticeIn(tile)) : null));
  }

  const noticeIn = ({ notice }) => (notice ? make('p', notice.tone === 'warning' ? 'warning said' : 'notice said', notice.text) : null);

  /** What scrolls between the tabs and the foot; its name keeps its place from one drawing to the next. */
  function scrolled(id, label, ...inside) {
    const list = make('div', 'files whole-page', ...inside);
    list.id = id;
    list.tabIndex = 0;
    list.setAttribute('role', 'region');
    list.setAttribute('aria-label', label);
    return list;
  }

  /** The pages of one place, side by side: the one in sight is marked. */
  function partsOfPage(label, parts, isBusy) {
    return group('parts', label, ...parts.map((part) => {
      const node = press(`part-${part.id}`, part.label, '', () => { if (part.do) perform(part.do); }, isBusy && !part.isChosen);
      if (part.isChosen) node.setAttribute('aria-current', 'true');
      return node;
    }));
  }

  /** One thing that can be turned on or off; `isSlim`: no room but for its name. Nothing is saved before the button of the bar. */
  function cardOf(card, isSlim, isBusy) {
    const named = (act, look, ...inside) => {
      const node = press(act.id, '', look, () => perform(act.do), isBusy);
      node.append(...inside);
      node.setAttribute('aria-label', act.name);
      return node;
    };
    const fold = card.fold && named(card.fold, 'bare fold', icon('chevron-right', { size: 14 }), isSlim ? '' : make('span', '', card.fold.label));
    if (fold) fold.setAttribute('aria-expanded', String(card.help !== null));
    const guide = canOpenLinks && card.help?.guide ? named(card.help.guide, 'bare guide', make('span', '', card.help.guide.label), icon('external-link', { size: 14 })) : null;
    // A switch, fainter where nothing can be changed from here; a lock on what is always on.
    const turning = card.said ? make('span', 'always', icon('lock', { size: 14 }), card.said)
      : card.turn ? named(card.turn, 'bare switch', picture(switchDrawing(card.isOn, true))) : make('span', 'switch', picture(switchDrawing(card.isOn, false)));
    if (card.turn && !card.said) {
      turning.setAttribute('role', 'switch');
      turning.setAttribute('aria-checked', String(card.isOn));
      // A switch says its state by itself: its name is the function's, not what a press would do.
      turning.setAttribute('aria-label', card.name);
    } else if (!card.said) {
      turning.setAttribute('role', 'img');
      turning.setAttribute('aria-label', card.state);
    }
    const name = make('h4', '', card.name);
    name.id = `card-${card.id}`;
    const { help } = card;
    const node = make('article', help ? 'card used' : 'card',
      make('div', 'row', name, make('div', 'state', turning, isSlim && fold ? fold : null)),
      ...(isSlim ? [] : [
        card.what ? make('p', 'quiet', card.what) : null,
        card.note ? make('p', 'note', card.note) : null,
        fold,
        help && (help.text || help.example || guide) ? make('div', 'help',
          help.text ? make('p', '', help.text) : null,
          help.example ? make('p', '', make('strong', '', help.example.label), ` ${help.example.text}`) : null,
          guide) : null,
      ]));
    node.setAttribute('aria-labelledby', name.id);
    return node;
  }

  /** What was turned and is not saved yet: to save all at once, or to forget. */
  /** Under the hooks: what waits, or how it ended, and the other pages. */
  const footOfSettings = (set, steps, isBusy) => make('div', 'foot pages', savingBar(set, isBusy), make('div', 'row', set.status ? make('span', 'quiet', set.status) : null, steps));

  const savingBar = ({ reset, cancel, save }, isBusy) => (!reset && !save ? null : make('div', 'saving',
    reset ? signed(reset, 'reset', isBusy, { look: 'bare link' }) : null,
    save ? make('div', 'act', cancel && button({ ...cancel, look: 'bare plain' }, isBusy), signed(save, 'check', isBusy)) : null));

  const headOfCards = (title, count) => make('div', 'row title', make('h3', '', icon('book', { size: 19 }), title), count ? make('span', 'total', count) : null);

  const footOfCards = (set, back, steps, isBusy) => make('div', 'foot pages', set && savingBar(set, isBusy), make('div', 'row', signed(back, 'arrow-left', isBusy, { look: 'back' }), steps));

  /** The cards, in what the tabs and the foot leave them, and the bar to their other pages. Filled once on the page, where they can be measured: `fitCards`. */
  function cardsOf(set, label, read, isBusy) {
    const range = make('span', 'quiet');
    const line = make('div', 'row range', range, read ? make('span', 'quiet', read) : null);
    const list = scrolled(`cards-${set.id}`, label);
    const steps = group('steps', label);
    const fill = () => {
      // A help with no words leads only to its page: nothing to unfold where none can be opened.
      const shown = canOpenLinks ? set : { ...set, cards: set.cards.map((card) => (card.hasWords ? card : { ...card, fold: null })) };
      // Measured empty: in a low panel the list grows with what it holds, which would pass for room.
      list.replaceChildren();
      // And with no bar: a bar takes some width, a line more is needed, and the bar stays though all would fit without it.
      list.style.overflow = 'hidden';
      const room = list.clientHeight;
      // What is said takes the place of the line that says what the page is about; the pages are made as with that line there.
      const around = [...list.parentNode.closest('.tile, .sheet').querySelectorAll('[data-about], .said')];
      const swap = () => { for (const one of around) one.hidden = !one.hidden; };
      const isSaid = around.some((one) => one.className.includes('said'));
      if (isSaid) swap();
      const pageRoom = list.clientHeight;
      if (isSaid) swap();
      const sizeOf = (card, isSlim) => {
        list.replaceChildren(cardOf(card, isSlim, isBusy));
        return list.firstElementChild.offsetHeight + CARD_GAP;
      };
      // The blank after the last one takes no room.
      // The bar that saves comes with the first line turned: the pages are made as with it there, so that no line moves to another one.
      const most = list.clientWidth < SAVING_HIGH.narrowFrom ? SAVING_HIGH.two : SAVING_HIGH.one;
      const kept = set.cards.some((card) => card.turn) ? most - (set.save ? most : set.reset ? SAVING_HIGH.one : 0) : 0;
      const fitted = () => cardsThatFit(shown, room - kept + CARD_GAP, sizeOf, pageRoom - kept + CARD_GAP, win.innerWidth <= FEW_STEPS.upTo ? FEW_STEPS.most : undefined);
      const give = (part) => list.style.setProperty('--give', String(part));
      // With the mockup's blanks first; where that makes more pages, with fewer, and what is left is shared between the lines.
      give(1);
      let found = fitted();
      let isTight = false;
      if (found.total > Math.ceil(shown.cards.length / LINES_A_PAGE)) {
        give(0);
        const tight = fitted();
        isTight = tight.total < found.total;
        if (isTight) found = tight;
      }
      const { cards, bar, slim, range: said } = found;
      const used = isTight ? cards.reduce((sum, card) => sum + sizeOf(card, slim.includes(card.id)), 0) : 0;
      give(isTight ? Math.max(0, Math.min(1, Math.floor((100 * (room + CARD_GAP - used)) / (cards.length * LINE_GIVE)) / 100)) : 1);
      list.replaceChildren(...cards.map((card) => cardOf(card, slim.includes(card.id), isBusy)));
      if (list.scrollHeight > list.clientHeight) list.style.overflow = '';
      range.textContent = said;
      steps.replaceChildren(...bar.map((step) => {
        const sign = { 'cards-before': 'chevron-left', 'cards-after': 'chevron-right' }[step.id];
        const node = press(step.id, sign ? '' : step.label, sign ? 'turn' : '', () => { if (step.do) perform(step.do); }, !step.isChosen && (isBusy || !step.do));
        if (sign) node.append(icon(sign));
        node.setAttribute('aria-label', step.name);
        if (step.isChosen) node.setAttribute('aria-current', 'page');
        return node;
      }));
      return { room, name: bar.find((step) => step.isChosen)?.name ?? null };
    };
    fitCards = () => {
      // The bar may take a second line, and the cards lose its height: measured again with it there.
      let filled = fill();
      for (let more = 2, room = null; more > 0 && filled.room !== room; more -= 1) {
        room = filled.room;
        filled = fill();
      }
      return filled.name;
    };
    return { list, steps, line };
  }

  /** The line that says what a page of cards is about: it leaves its place to what is said. */
  function about(node, { notice }) {
    node.setAttribute('data-about', '');
    node.hidden = Boolean(notice);
    return node;
  }

  /** What holds beyond the vaults: where one is, whom it holds for, and the page; how the last change ended is said under it. */
  function settingsPage({ settings, screen, retry }) {
    const { back, context } = settings;
    const { isBusy = false } = screen;
    const tabs = settings.parts.map((part) => {
      const node = press(`part-${part.id}`, '', '', () => { if (part.do) perform(part.do); }, isBusy && !part.isChosen);
      node.append(icon(part.icon), part.label);
      if (part.isChosen) node.setAttribute('aria-current', 'true');
      return node;
    });
    let inside;
    if (screen.kind === 'message') inside = [words(screen, retry)];
    else if (screen.cards) {
      const { list, steps, line } = cardsOf(screen.cards, screen.heading, null, isBusy);
      inside = [make('div', 'heading', make('div', 'row', make('h2', '', screen.heading), make('span', 'badge', screen.count))), about(make('div', 'about', ...screen.blocks.map((block) => drawBlock(block, isBusy))), screen), noticeIn(screen), line, list, footOfSettings(screen.cards, steps, isBusy)];
    } else inside = [...screen.blocks.map((block) => drawBlock(block, isBusy)), noticeIn(screen)];
    return make('article', screen.cards ? 'tile settings cards' : 'tile settings',
      make('div', 'row top', make('h2', 'title', icon(settings.icon, { size: 23 }), settings.title), signed(back, 'arrow-left', false, { look: 'outlined' })),
      group('tabs', settings.label, ...tabs),
      make('p', 'context', icon(context.icon), make('span', '', `${context.before} `, make('strong', '', context.strong), context.after.startsWith(',') ? context.after : ` ${context.after}`)),
      ...inside);
  }

  /** A screen of blocks: its heading and its buttons stay, the rest scrolls. */
  function blocksPage(screen) {
    const back = screen.back ? button(screen.back, screen.isBusy) : null;
    if (back) back.setAttribute('aria-label', screen.back.tip);
    // Its pages say where one is: the heading would say it twice.
    const title = screen.parts.length > 0 ? partsOfPage(t('memory.tab.secondary'), screen.parts, screen.isBusy) : screen.isNamed ? null : make('h2', '', back, screen.heading);
    return make('section', 'sheet',
      title === null && screen.acts.length === 0 ? null : make('div', 'row', title, screen.acts.length > 0 ? make('div', 'act', ...screen.acts.map((a) => button(a, screen.isBusy))) : null),
      noticeIn(screen),
      scrolled(`sheet-${screen.id}`, screen.heading, ...[...screen.blocks, ...screen.items].map((block) => drawBlock(block, screen.isBusy))));
  }

  /** The vaults that can be the primary, in place of the last files. */
  function picker(page, isBusy) {
    const close = press(page.close.id, '', 'sign', () => perform(page.close.do), isBusy);
    close.append(icon('x'));
    close.setAttribute('aria-label', page.close.label);
    let search = null;
    if (page.find) {
      const narrow = (find) => show({ ...doing, find, list: 0, pick: null });
      const clear = press('pick-clear', '', 'sign', () => { narrow(''); at('pick-find')?.focus(); }, isBusy);
      clear.append(icon('x'));
      clear.setAttribute('aria-label', page.find.clear);
      clear.hidden = page.find.value === '';
      search = make('div', 'search', icon('search'), searching('pick-find', page.find, isBusy, narrow), clear);
    }
    let stars = null;
    if (page.star) {
      stars = press('pick-star', '', page.star.isOn ? 'favourites chosen' : 'favourites', () => perform(page.star.do), isBusy);
      stars.append(icon('star'), ...counted(page.star.label).filter(Boolean));
      stars.setAttribute('aria-pressed', String(page.star.isOn));
    }
    const places = page.places.length === 0 ? null : group('segments', page.title, ...page.places.map((one) => {
      const node = press(`pick-place-${one.id}`, '', '', () => perform(one.do), isBusy);
      node.append(...counted(one.label).filter(Boolean));
      node.setAttribute('aria-pressed', String(one.isChosen));
      return node;
    }));
    const dots = page.rows.map((row) => mark('radio', `pick-vault-${row.name}`, row.isPicked, row.do, isBusy));
    oneOf('pick-list', dots);
    const rows = page.rows.map((row, i) => {
      const starring = press(`star-${row.name}`, '', 'bare star', () => { if (row.star.do) perform(row.star.do); }, isBusy || !row.star.do);
      starring.append(icon('star', { size: 18 }));
      starring.setAttribute('aria-label', row.star.label);
      starring.setAttribute('aria-pressed', String(row.star.isOn));
      explain(starring, row.star.label);
      return make('div', row.isPicked ? 'vault chosen' : 'vault',
        make('label', '', dots[i], make('span', 'named', make('strong', 'path', row.label), make('span', 'quiet', icon(row.isRemote ? 'cloud' : 'monitor', { size: 13 }), row.where)),
          make('span', 'quiet right', icon(RIGHT_ICONS[row.tier], { size: 15 }), row.right)), starring);
    });
    const turn = (act, id, sign) => {
      const node = press(id, '', 'sign', () => { if (act) perform(act.do); }, isBusy || !act);
      node.append(icon(sign));
      node.setAttribute('aria-label', t(id === 'pick-before' ? 'memory.card.before' : 'memory.card.after'));
      return node;
    };
    const { picked, missing } = page;
    let strip = null;
    if (picked) {
      const keep = picked.keep.do ? make('label', 'keep', mark('checkbox', 'keep-old', picked.keep.isOn, picked.keep.do, isBusy), make('span', '', picked.keep.label)) : make('p', '', picked.keep.label);
      strip = [make('p', 'picked', `${picked.text} · `, make('strong', '', picked.name)), make('div', 'kept', keep, ...picked.lines.map((line) => make('p', 'quiet', line)))];
    }
    let help = null;
    if (missing) {
      help = press('pick-missing', '', 'bare fold', () => perform(missing.do), isBusy);
      help.append(icon(missing.isOpen ? 'chevron-down' : 'chevron-right', { size: 14 }), missing.label);
      help.setAttribute('aria-expanded', String(missing.isOpen));
    }
    return make('div', 'page whole',
      make('div', 'row title', make('h3', '', page.title), close), search,
      places || stars ? make('div', 'row', places, stars) : null,
      rows.length > 0 ? group('vaults', page.label, ...rows) : null,
      page.none ? make('div', 'none', make('p', 'quiet', page.none.text), page.none.all && button(page.none.all, isBusy)) : null,
      page.range ? make('div', 'row paging', make('span', 'quiet', page.range), page.page ? make('div', 'turning', turn(page.before, 'pick-before', 'chevron-left'), make('span', 'quiet', page.page), turn(page.after, 'pick-after', 'chevron-right')) : null) : null,
      ...(strip ?? []), page.note ? make('p', 'quiet', page.note) : null,
      help, missing?.isOpen ? make('p', 'quiet', missing.text) : null);
  }

  function pageInTile({ page, isBusy, notice }, cards) {
    if (page.kind === 'primary') return picker(page, isBusy);
    const [before, all, using, vault] = page.scope;
    const scope = make('p', 'quiet scope', icon('layers'), make('span', '', `${before} `, make('strong', '', all), ` ${using} `, make('strong', '', vault), '.'));
    return make('div', 'page whole',
      headOfCards(page.title, page.count),
      cards ? about(scope, { notice }) : scope,
      page.note ? make('p', page.note.tone === 'warning' ? 'warning' : 'quiet', page.note.text) : null,
      page.canRetry ? retryButton(t('link.retry'), () => { isRulesWanted = true; return { ...facts, conventions: { status: 'reading' } }; }) : null,
      cards && cards.line, cards && cards.list);
  }

  /** The right in force, in its frame: pressed, it unfolds the three. */
  function rightsOf(rights, isBusy) {
    const tier = rights.tiers.find((r) => r.isChosen)?.tier;
    const sign = () => (tier ? icon(RIGHT_ICONS[tier], { size: 17 }) : null);
    if (!rights.canChange) return explain(make('span', 'tier', sign(), rights.text), rights.tip, rights.what);
    const toggle = press(rights.vault ? `rights-toggle-${rights.vault}` : 'rights-toggle', '', 'framed tier', () => show(shownAfter(doing, rights.isOpen ? {} : { page: 'rights', vault: rights.vault })), isBusy);
    toggle.append(...[sign(), make('span', '', rights.text), icon(rights.isOpen ? 'chevron-up' : 'chevron-down')].filter(Boolean));
    toggle.setAttribute('aria-label', `${rights.text}. ${rights.toggle}`);
    toggle.setAttribute('aria-expanded', String(rights.isOpen));
    return explain(toggle, rights.tip, rights.what);
  }

  /** Unfolded: one line to choose, and nothing changes before the button. It covers what the tile says: that is said here. */
  function rightsChoice({ title, tiers, cancel, confirm, vault }, isBusy, notice = null) {
    const to = (tier) => () => show(shownAfter(doing, { page: 'rights', tier, vault }));
    const dots = tiers.map((r) => {
      const node = mark('radio', `tier-${r.tier}`, r.isPicked, null, isBusy);
      node.disabled = isBusy;
      node.addEventListener('change', to(r.tier));
      return node;
    });
    oneOf('tiers', dots);
    return group('choices', title, ...tiers.map((r, i) => make('label', r.isPicked ? 'chosen' : '', dots[i], make('span', '', make('strong', '', icon(RIGHT_ICONS[r.tier]), r.label), make('span', 'quiet', r.what)))), notice,
      confirm ? make('div', 'act', press('rights-cancel', cancel, 'plain', () => show(shownAfter(doing, {})), isBusy),
        press('rights-confirm', confirm.label, 'main', () => change({ action: 'rights', value: confirm.tier, ...(vault ? { vault } : {}) }), isBusy || confirm.isOff)) : null);
  }

  /** The way to the conventions, as wide as the tile: how many are on, and whether something waits to be saved. */
  function doorOf(door, isBusy) {
    const node = press('door-conventions', '', 'door', () => perform(door.do), isBusy);
    node.append(icon('book', { size: 18 }), make('strong', '', door.label), ...(door.state ? [make('span', door.isDraft ? 'pill draft' : 'pill custom', door.state)] : []), make('span', 'quiet end', door.count ?? ''), icon('chevron-right'));
    return explain(node, door.tip);
  }

  function vaultTile(screen, retry) {
    const { page, recent, door } = screen;
    const files = fileList('files', recent.files);
    files.id = 'files-list';
    files.tabIndex = 0;
    files.setAttribute('aria-label', recent.title);
    const cards = page?.kind === 'conventions' && page.cards ? cardsOf(page.cards, page.title, page.read, screen.isBusy) : null;
    const foot = page?.kind === 'conventions' ? [footOfCards(page.cards, page.back, cards && cards.steps, screen.isBusy)]
      : page?.kind === 'primary' ? [make('div', 'foot pages', make('div', 'row', signed(page.back, 'arrow-left', screen.isBusy, { look: 'back' }), page.confirm && signed(page.confirm, 'swap', screen.isBusy, { look: 'main confirm' })))]
        : [screen.acts.length > 0 ? make('div', 'act', ...screen.acts.map((a) => button(a, screen.isBusy))) : null, door && make('div', 'foot', doorOf(door, screen.isBusy))];
    const rest = [
      screen.state === 'open' ? null : make('p', screen.tone === 'bad' ? 'bad' : screen.tone === 'off' ? 'warning' : 'quiet', screen.stateText),
      ...screen.notes.map((n) => make('p', n.tone === 'warning' ? 'warning' : 'quiet', n.text)),
      screen.rights.isOpen ? null : noticeIn(screen),
      ...screen.blocks.map((block) => drawBlock(block, screen.isBusy)),
      ...(page ? [pageInTile(screen, cards)] : [
        make('div', 'row near', explain(make('h3', '', recent.title), recent.tip), recent.count ? make('span', 'quiet', recent.count) : null),
        recent.canRetry ? retryButton(retry, () => ({ ...facts, recent: null, others: {} })) : null,
        recent.files.length > 0 ? files : null,
        recent.note ? make('p', 'quiet', recent.note) : null,
      ]),
      ...foot,
      screen.soon ? make('p', 'quiet', screen.soon) : null,
    ].filter(Boolean);
    // Under the rights unfolded, nothing else of the tile answers.
    if (screen.rights.isOpen) for (const one of rest) one.setAttribute('inert', '');
    return make('section', 'tile', headOf(screen, screen.isBusy), ...rest);
  }

  function words(screen, retry) {
    const node = make('section', 'message', make('h2', '', screen.heading),
      ...screen.lines.map((line) => make('p', screen.tone === 'warning' ? 'warning' : '', line)));
    if (screen.canRetry) node.append(retryButton(retry, () => ({ project: { status: 'reading' }, recent: null })));
    return node;
  }

  /** A drawing of memory-look.mjs, made of elements: its names stay text. */
  function picture([name, attributes, ...inside]) {
    const node = doc.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) if (key !== 'xmlns') node.setAttribute(key, String(value));
    node.append(...inside.map((one) => (typeof one === 'string' ? one : picture(one))));
    return node;
  }

  // The tab in sight, pressed again, closes the page open in it, but for one a change is on its way from.
  function goTo(id) {
    const isOther = tab !== id;
    // A change on its way is still said; the page it was asked in is left.
    if (!doing.isSent) doing = shownAfter(doing, {});
    else if (isOther) doing = { isSent: true, drafts: doing.drafts, isAskedElsewhere: doing.isAskedElsewhere, made: doing.made };
    tab = id;
    // The brain has the page to itself: what is asked for takes its place.
    isBrainOpen = false;
    draw();
    // What this one shows beyond the project is asked for when it comes in sight.
    if (isOther && (id === 'secondary' || id === 'family')) read();
  }

  function drawBrain(brain) {
    const toggle = at('brain-toggle');
    toggle.hidden = !brain.drawing;
    toggle.replaceChildren(make('span', '', '🧠'), icon(brain.isOpen ? 'chevron-up' : 'chevron-down', { size: 18 }));
    toggle.setAttribute('aria-label', brain.label);
    explain(toggle, brain.label);
    toggle.setAttribute('aria-expanded', String(brain.isOpen));
    const place = at('brain');
    place.hidden = !brain.drawing || !brain.isOpen;
    if (place.hidden) { place.replaceChildren(); return; }
    // Both are there, and the panel's width shows one (page.css): a hidden one is not reached by the keyboard either.
    const drawings = [['wide', libraryDrawing], ['narrow', tableDrawing]].map(([look, drawn]) => {
      const drawing = picture(drawn(brain.drawing));
      drawing.setAttribute('class', look);
      // By its vault, so that the keyboard finds the same book again in the next drawing; by their order too for those that have no name to show.
      const seen = {};
      for (const one of drawing.querySelectorAll('.book')) {
        const called = `book-${look}-${one.getAttribute('data-tip').split('\n')[0]}`;
        seen[called] = (seen[called] ?? 0) + 1;
        one.id = `${called}-${seen[called]}`;
      }
      for (const one of drawing.querySelectorAll('.more')) {
        one.id = `book-${look}-${one.getAttribute('class')}`.replace(' ', '-');
        // Pressed between two books, it is the enlarged pile itself that has the focus.
        one.parentNode.querySelector('.zoom').id = `${one.id}-zoom`;
      }
      drawing.setAttribute('role', 'group');
      drawing.setAttribute('aria-label', brain.alt);
      const lead = ({ target }) => { const to = target.closest('[data-tab]')?.getAttribute('data-tab'); if (to) goTo(to); };
      drawing.addEventListener('click', lead);
      drawing.addEventListener('keydown', (e) => { if (e.key === 'Enter') lead(e); });
      return drawing;
    });
    const { star } = brain;
    const starring = star && press('brain-star', '', star.isOn ? 'starred on' : 'starred', () => { isOnlyStarred = !star.isOn; draw(); });
    if (starring) {
      starring.append(icon('star', { isFull: star.isOn }), make('span', '', star.label));
      starring.setAttribute('aria-pressed', String(star.isOn));
      explain(starring, star.tip);
    }
    place.replaceChildren(make('div', 'caption', make('p', '', brain.caption), starring), ...drawings,
      make('div', 'legend', ...brain.legend.map((one) => {
        const square = make('span', 'square', '■');
        square.style.setProperty('color', legendColor(one.key));
        square.setAttribute('aria-hidden', 'true');
        return make('span', '', square, one.text);
      })));
  }

  function draw() {
    if (stopped) return;
    const picksHere = () => (win.innerHeight > 0 ? Math.max(3, Math.min(6, Math.floor((win.innerHeight - AROUND_PICKS) / PICK_HIGH))) : undefined);
    const seen = () => memoryView(shownFacts(), { t, now: now(), tab, doing, isBrainOpen, isOnlyStarred, picks: picksHere() });
    let view = seen();
    if (isLinkPast(doing.link, view.place)) {
      doing = { ...doing, link: null };
      view = seen();
    }
    place = view.place;
    // The same picture is left alone: the focus and the place in the list stay.
    const shown = JSON.stringify([language, view]);
    if (shown === drawn) return;
    drawn = shown;
    // Its part is about to be drawn anew.
    showTip(null);
    root.lang = language;
    doc.title = view.title;
    at('title').textContent = view.title;
    const heldName = at('brain').contains(doc.activeElement) ? doc.activeElement.id : null;
    drawBrain(view.brain);
    if (heldName) refocus(at(heldName));
    const tabs = at('tabs');
    tabs.setAttribute('aria-label', view.title);
    for (const button of tabs.children) button.hidden = true;
    // Kept from one drawing to the next, so that the focus stays on them.
    for (const one of view.tabs) {
      let button = at(`tab-${one.id}`);
      if (!button) {
        button = make('button');
        button.type = 'button';
        button.id = `tab-${one.id}`;
        button.addEventListener('click', () => goTo(one.id));
        tabs.append(button);
      }
      button.textContent = one.label;
      button.hidden = false;
      explain(button, one.tip);
      if (one.isSelected) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
    }
    // The settings are no memory: their own pages take the place of the tabs.
    const isBrainAlone = !at('brain').hidden;
    tabs.hidden = isBrainAlone || view.settings !== null;
    const open = at('workspace-open');
    open.setAttribute('aria-pressed', String(view.gear.isOn));
    gearGoes = view.gear.go;
    open.replaceChildren(icon(view.gear.icon, { size: 18 }));
    open.setAttribute('aria-label', view.gear.label);
    explain(open, view.gear.tip, view.gear.label);
    const screen = at('screen');
    // Left as it is under the unfolded brain: folded again, the same page is back, with what was being written in it.
    screen.hidden = isBrainAlone;
    if (isBrainAlone) {
      at('said').textContent = view.brain.caption;
      return;
    }
    const lists = () => [...doc.querySelectorAll('.files, .names')];
    // Another page of cards is another list: it is read from its first one.
    const pageOf = (list) => `${list.id} ${list.querySelector('article')?.getAttribute('aria-labelledby') ?? ''}`;
    const tops = new Map(lists().map((list) => [pageOf(list), list.scrollTop]));
    const cardsBefore = doc.querySelector('.files article')?.closest('.files');
    const pageBefore = cardsBefore && pageOf(cardsBefore);
    const heldId = screen.contains(doc.activeElement) ? doc.activeElement.id : null;
    const by = { vault: vaultTile, blocks: blocksPage, message: words };
    // A text being written outlives a drawing that something else asked for, as long as what is saved of it has not changed.
    const drafts = [...screen.querySelectorAll('[data-saved]')].map((input) => [input.id, input.getAttribute('data-saved'), input.value, input.selectionStart, input.selectionEnd]);
    fitCards = null;
    screen.replaceChildren(view.settings ? settingsPage(view) : by[view.screen.kind](view.screen, view.retry));
    const pageOfCards = fitCards?.() ?? null;
    for (const [id, saved, said, from, to] of drafts) {
      const input = at(id);
      if (input?.getAttribute('data-saved') !== saved) continue;
      // What is searched for is already in the field, or it is no longer searched for.
      if (saved === 'find' && input.value !== said) continue;
      input.value = said;
      input.setSelectionRange?.(from, to);
      input.dispatchEvent(new win.Event('drafted'));
    }
    for (const list of lists()) {
      if (tops.has(pageOf(list))) list.scrollTop = tops.get(pageOf(list));
      // In a low panel it is the whole page that scrolls.
      else if (list.id === cardsBefore?.id && pageOf(list) !== pageBefore && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
    }
    // Someone who was on a part that is redrawn stays there, or on the screen around it.
    // What cannot be pressed for a while loses the focus: it has it back as soon as it can, unless the person went elsewhere.
    const wanted = heldId === screen.id ? leftOn ?? heldId : heldId;
    const same = wanted ? at(wanted) : null;
    const isThere = Boolean(same) && !same.disabled;
    // The arrow that led to the first page, or to the last one, leads no further, and a page may be no more: the number of the one in sight has it.
    const step = isThere || !/^cards-(before|after|\d+)$/.test(wanted ?? '') ? null : screen.querySelector('.steps [aria-current]');
    // A card turned off that cannot be turned on from here has lost its button: what unfolds it.
    const fold = !same && wanted?.startsWith('turn-') ? at(`fold-${wanted.slice('turn-'.length)}`) : null;
    const near = step ?? (fold?.disabled ? null : fold);
    leftOn = isThere || near ? null : wanted;
    if (heldId !== null) refocus(isThere ? same : near ?? screen);
    at('said').textContent = view.screen.kind === 'message' ? view.screen.heading
      : view.screen.notice ? view.screen.notice.text
      : pageOfCards ? `${view.screen.page?.title ?? view.screen.heading} : ${pageOfCards}`
      : view.screen.kind === 'blocks' ? view.screen.heading
      : `${view.screen.name} : ${view.screen.stateText}`;
  }

  at('workspace-open').addEventListener('click', () => { if (gearGoes) { goTo(gearGoes); return; } isBrainOpen = false; draw(); });
  at('brain-toggle').addEventListener('click', () => { isBrainOpen = !isBrainOpen; draw(); });
  dress({ locale: win.navigator?.language });
  draw();
  read();
}

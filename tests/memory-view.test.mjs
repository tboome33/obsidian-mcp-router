/**
 * What the memory panel shows (src/helpers/memory-view.mjs), in both languages,
 * from the facts an application gives: the panel server's own answers as they
 * are, and the richer ones Claude has. No drawing here.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { ENRICHMENTS, MEMORY_TABS, PRIMARY_RECENT, isOffered, memoryView, primaryChoices, questionOf } from '../src/helpers/memory-view.mjs';
import { unknownProjectState, unreadableConfigState } from '../src/helpers/panel-projects.mjs';

const locale = (code) => JSON.parse(fs.readFileSync(new URL(`../locales/${code}.json`, import.meta.url), 'utf8'));
const asked = new Set();
const words = (code) => {
  const texts = locale(code);
  return (key, vars = {}) => {
    asked.add(key);
    assert.equal(typeof texts[key], 'string', `${code}: ${key} is missing`);
    return texts[key].replace(/\{(\w+)\}/g, (_, name) => {
      assert.ok(name in vars, `${code}: ${key} was not given {${name}}`);
      return String(vars[name]);
    });
  };
};
const fr = words('fr');
const en = words('en');
// Local time on purpose: a date is shown in the reader's own.
const NOW = new Date(2026, 11, 28, 12, 0).getTime();
const at = (...date) => new Date(...date).toISOString();

const vault = (more = {}) => ({ name: 'atelier', role: 'primary', family: false, kind: 'local', writeTier: 'writable', paused: false, exclusive: false, state: 'open', ...more });
const known = (vaults, more = {}) => ({ status: 'known', label: 'projet-fictif', vaults, ...more });
const show = (facts, here = {}) => memoryView(facts, { t: fr, now: NOW, ...here });
const found = (...files) => ({ status: 'found', total: files.length, files });

describe('the primary tile', () => {
  test('names the vault, its state, its rights and its last files, in both languages', () => {
    const facts = {
      project: known([vault({ writeTier: 'soft' })]),
      recent: found({ path: 'wiki/a.md', at: at(2026, 11, 5, 9, 7) }, { path: 'wiki/b.md', at: at(2025, 10, 2, 18, 30) }),
    };
    const { screen, project, title } = show(facts);
    assert.equal(title, 'Gestion de la mémoire');
    assert.deepEqual(project, { title: 'Workspace :', name: 'projet-fictif' });
    assert.equal(screen.kind, 'vault');
    assert.deepEqual([screen.name, screen.state, screen.tone, screen.stateText], ['atelier', 'open', 'ok', 'ouvert']);
    assert.deepEqual(screen.rights.tiers.map((r) => [r.tier, r.isChosen]), [['locked', false], ['soft', true], ['writable', false]]);
    assert.equal(screen.rights.text, 'Écriture sur accord');
    assert.deepEqual(screen.recent.files, [{ path: 'wiki/a.md', when: '05/12 09:07' }, { path: 'wiki/b.md', when: '02/11/2025 18:30' }]);
    assert.equal(screen.recent.count, '2 fichiers');
    assert.match(screen.recent.note, /routeur de cet ordinateur/);
    const english = show(facts, { t: en }).screen;
    assert.equal(english.rights.text, 'Write on request');
    assert.deepEqual(english.recent.files.map((f) => f.when), ['12-05 09:07', '2025-11-02 18:30']);
  });

  test('says in words what this version cannot do, and offers no action for it', () => {
    const { screen } = show({ project: known([vault()]), recent: found() });
    assert.equal(screen.soon, 'Pas encore disponible ici : changer les droits, changer de vault principal, régler les conventions.');
    assert.ok(!JSON.stringify(screen).includes('onPress'));
  });

  test('rights the router did not give are not shown as chosen', () => {
    const { rights } = show({ project: known([vault({ writeTier: null })]) }).screen;
    assert.ok(rights.tiers.every((r) => !r.isChosen));
    assert.equal(rights.text, 'non indiqués par ce routeur');
  });

  for (const [state, tone, text] of [
    ['closed', 'off', /fermé/],
    ['unreachable', 'bad', /indisponible/],
    ['not-checked', 'unknown', /non vérifié/],
    ['disabled', 'unknown', /désactivé/],
    ['incomplete', 'unknown', /incomplets/],
  ]) {
    test(`a vault that is ${state} says so, and keeps its files`, () => {
      const { screen } = show({ project: known([vault({ state })]), recent: found({ path: 'a.md', at: at(2026, 11, 1) }) });
      assert.equal(screen.tone, tone);
      assert.match(screen.stateText, text);
      assert.equal(screen.recent.files.length, 1);
    });
  }

  test('what holds the session back is said before its rights mislead', () => {
    const { notes } = show({
      project: known([vault({ exclusive: true })], { lockedTo: 'autre', lockedHidden: true, isImported: true, inheritedFrom: 'depot\nprincipal' }),
    }).screen;
    assert.equal(notes.length, 5);
    assert.match(notes[1].text, /verrouillé sur autre/);
    assert.equal(notes[4].text, 'Liaison héritée du dépôt principal depot principal.');
    assert.deepEqual(show({ project: known([vault()]) }).screen.notes, []);
  });

  test('a secondary is never taken for the primary', () => {
    const { screen } = show({ project: known([vault({ name: 'autre', role: 'secondary' }), vault()]) });
    assert.equal(screen.name, 'atelier');
  });
});

describe('the last files', () => {
  const recent = (answer) => show({ project: known([vault()]), recent: answer }).screen.recent;

  test('a list the permissions refused names the rule to add, with files or without', () => {
    for (const files of [[], [{ path: 'a.md', at: at(2026, 11, 1) }]]) {
      const said = recent({ status: 'short', files, rule: 'mcp__r__read_recent_files' });
      assert.match(said.note, /refusé.*mcp__r__read_recent_files/);
      assert.equal(said.files.length, files.length);
    }
  });

  test('opening is said to be missing only where the vault is closed', () => {
    const soon = (state) => show({ project: known([vault({ state })]) }).screen.soon;
    assert.match(soon('closed'), /ouvrir le vault/);
    assert.doesNotMatch(soon('open'), /ouvrir le vault/);
    assert.doesNotMatch(soon('unreachable'), /ouvrir le vault/);
  });

  test('at most thirty, the backups left out before they are counted', () => {
    const files = Array.from({ length: 60 }, (_, i) => ({ path: i % 2 ? `n${i}.md` : `n${i}.md.bak-2026`, at: at(2026, 11, 1) }));
    const kept = recent(found(...files)).files;
    assert.equal(kept.length, 30);
    assert.ok(kept.every((f) => !f.path.includes('.bak')));
    const many = Array.from({ length: 100 }, (_, i) => ({ path: `n${i}.md`, at: at(2026, 11, 1) }));
    assert.equal(recent(found(...many)).files.length, PRIMARY_RECENT);
    assert.equal(recent(found(...many)).count, '30 fichiers');
    assert.equal(recent(found({ path: 'dossier.bak/a.md', at: at(2026, 11, 1) })).count, '1 fichier');
  });

  test('an empty list, a list not read, a short one and a refused one are five different sentences', () => {
    const notes = [found(), null, { status: 'short', files: [{ path: 'a.md', at: at(2026, 11, 1) }] }, { status: 'unreadable', reason: 'history' }, { status: 'unavailable' }]
      .map((answer) => recent(answer).note);
    assert.equal(new Set(notes).size, 5);
    assert.match(notes[2], /^Liste courte/);
    for (const answer of [found(), null, { status: 'unreadable' }]) assert.equal(recent(answer).count, null);
  });

  test('a short list with no note in it says no more than that', () => {
    const backup = { path: 'a.md.bak', at: at(2026, 11, 1) };
    for (const files of [undefined, [], [backup]]) {
      assert.match(recent({ status: 'short', files }).note, /^Liste courte/);
      assert.match(recent({ status: 'found', files }).note, /^Aucun/);
    }
  });

  test('a path stays on one line, whatever it holds, and a bad date is left out', () => {
    const [file] = recent(found({ path: 'a\nb\u202ec.md', at: 'demain' })).files;
    assert.deepEqual(file, { path: 'a b c.md', when: '' });
  });
});

describe('without a tile', () => {
  test('the panel server\'s own answers are taken as they are, and name nothing', () => {
    const unknown = show(unknownProjectState());
    assert.equal(unknown.project.name, 'projet inconnu');
    assert.equal(show({ project: { status: 'reading' } }).project.name, '…', 'not called unknown before it was asked');
    assert.equal(unknown.screen.heading, 'Aucun projet à montrer');
    assert.equal(unknown.screen.canRetry, false);
    assert.match(show(unreadableConfigState()).screen.lines[0], /réglages du routeur/);
    assert.match(show({ project: { status: 'refused', reason: 'not-authorized' } }).screen.lines[0], /autorisation/);
  });

  test('a missing primary is "none" only for who knows it, never for a hidden one', () => {
    const none = show({ project: known([], { primaryAbsence: 'none' }) }).screen;
    assert.equal(none.heading, 'Aucun vault principal');
    assert.equal(none.isSoon, true);
    const hidden = show({ project: known([], { primaryAbsence: 'hidden' }) }).screen;
    assert.equal(hidden.heading, 'Pas de vault principal à montrer');
    // The panel server cannot tell: it says the same thing.
    assert.deepEqual(show({ project: known([]) }).screen, hidden);
  });

  test('a silent router, a refused call and a first reading are told apart', () => {
    const silent = show({ project: { status: 'silent', label: 'p', detail: 'délai dépassé' } }).screen;
    assert.equal(silent.heading, 'État inconnu');
    assert.deepEqual(silent.lines, ['Le routeur ne répond pas. Rien ne peut être modifié pour l’instant.', 'Détail technique : délai dépassé']);
    assert.equal(silent.canRetry, true);
    const blocked = show({ project: { status: 'blocked', label: 'p', detail: 'permissions' } }).screen;
    assert.deepEqual(blocked.lines, ['L’application a refusé la lecture du routeur.', 'permissions']);
    const ruled = show({ project: { status: 'blocked', label: 'p', detail: 'permissions', rule: 'mcp__r__list_vaults' } }).screen;
    assert.match(ruled.lines[1], /mcp__r__list_vaults/);
    assert.ok(!ruled.lines.includes('permissions'));
    assert.equal(show({ project: { status: 'reading', label: 'p' } }).screen.heading, 'Lecture en cours…');
  });
});

describe('the tabs', () => {
  test('three, the memories, the primary ready; the others say that they are not there yet; the workspace is a button', () => {
    const facts = { project: { status: 'silent', label: 'p' } };
    const { tabs } = show(facts);
    assert.deepEqual(tabs.map((tab) => [tab.id, tab.isSelected, tab.isReady]), [['main', true, true], ['secondary', false, false], ['family', false, false]]);
    assert.deepEqual(show(facts).workspace, { id: 'workspace', label: '🛠 Workspace', tip: 'Les réglages de ce workspace, comme l’enrichissement du wiki.', isOpen: false });
    const open = show(facts, { tab: 'workspace' });
    assert.deepEqual([open.workspace.isOpen, open.tabs.some((tab) => tab.isSelected)], [true, false]);
    assert.equal(show(facts, { tab: 'workspace' }).screen.heading, 'État inconnu');
    for (const tab of MEMORY_TABS.slice(1)) {
      const { screen } = show(facts, { tab });
      assert.match(screen.heading, /pas encore disponible/);
      assert.equal(screen.isSoon, true);
    }
    assert.equal(show(facts, { tab: 'inconnu' }).tabs[0].isSelected, true);
  });
});

test('an answer in an unknown form, and a view that lets nothing be read, show no project', () => {
  const unreadable = show({ project: { status: 'unreadable' } }).screen;
  assert.deepEqual([unreadable.heading, unreadable.canRetry], ['État inconnu', true]);
  const closed = show({ project: { status: 'no-access' } }).screen;
  // Asking again would change nothing there.
  assert.deepEqual([closed.heading, closed.canRetry, closed.lines.length], ['État inconnu', false, 2]);
  assert.match(closed.lines[1], /vue Codex/);
  const unread = show({ project: { status: 'unread', detail: 'refusé' } }).screen;
  assert.deepEqual([unread.canRetry, unread.lines], [true, ['Le projet n’a pas pu être lu.', 'Détail technique : refusé']]);
  show({ project: { status: 'unread' } }, { t: en });
  show({ project: { status: 'unreadable' } }, { t: en });
  show({ project: { status: 'no-access' } }, { t: en });
});

describe('what may be changed', () => {
  const garden = vault({ name: 'jardin', role: 'secondary', writeTier: 'soft', state: 'not-checked' });
  const project = known([vault(), garden, vault({ name: 'verrou', role: 'secondary', writeTier: 'locked' }), vault({ name: 'pause', role: 'secondary', paused: true }), vault({ name: 'foyer', role: null, family: true })]);
  const controls = { status: 'allowed', links: true, enrichment: 'ClaudeAsk' };
  const tile = (doing, more = {}, here = {}) => show({ project, controls: { ...controls, ...more } }, { doing, ...here }).screen;

  test('each icon has its help: the right in force, what it allows, and the arrow only where there is one', () => {
    const tips = (writeTier, here = {}, on = controls) => {
      const { rights } = memoryView({ project: known([vault({ writeTier })]), controls: on }, { t: fr, now: NOW, ...here }).screen;
      return rights.tip;
    };
    const arrow = /flèche/;
    for (const [tier, right] of [['locked', /^Lecture seule\. .*sans jamais y écrire/], ['soft', /^Écriture sur accord\. .*après ton accord/], ['writable', /sans te demander/]]) {
      assert.match(tips(tier), right);
      assert.match(tips(tier), arrow);
      assert.doesNotMatch(tips(tier, {}, null), arrow);
      assert.doesNotMatch(tips(tier, { doing: { page: 'rights' } }), arrow);
      assert.doesNotMatch(tips(tier, { doing: { isSent: true } }), arrow);
      const { rights } = show({ project: known([vault({ writeTier: tier })]) }).screen;
      assert.equal(rights.tip, `${rights.text}. ${rights.what}`, 'said once: the name, then what it allows');
    }
    assert.equal(tips('autre'), null);
    const dot = (state) => show({ project: known([vault({ state })]) }).screen;
    assert.equal(dot('open').stateTip, 'Ce vault est ouvert et il répond.');
    assert.equal(dot('closed').stateTip, dot('closed').stateText);
  });

  test('nothing where the application offers nothing: the panel is the one that only shows', () => {
    const { screen } = show({ project });
    assert.deepEqual([screen.canChange ?? false, screen.rights.canChange, screen.doors, screen.page], [false, false, [], null]);
    assert.match(screen.soon, /Pas encore disponible ici/);
    for (const status of ['not-allowed', 'unreadable', 'reading']) {
      const { screen: closed } = show({ project, controls: { status } }, { doing: { page: 'primary' } });
      assert.deepEqual([closed.rights.canChange, closed.doors.length, closed.page], [false, 0, null], status);
    }
    assert.match(show({ project, controls: { status: 'not-allowed' } }).screen.soon, /allow-actions/);
    show({ project, controls: { status: 'not-allowed' } }, { t: en });
    show({ project, controls: { status: 'unreadable' } }, { t: en });
    show({ project, controls: { status: 'unreadable' } });
  });

  test('allowed: the rights are buttons, and two doors lead to the rest', () => {
    const screen = tile({});
    assert.equal(screen.rights.canChange, true);
    assert.deepEqual(screen.doors.map((d) => [d.page, d.label]), [['primary', 'Changer de vault principal'], ['conventions', '⚙ Conventions']]);
    assert.doesNotMatch(screen.soon ?? '', /changer les droits|changer de vault principal|régler les conventions/);
    tile({}, {}, { t: en });
  });

  test('a new primary is one of the secondaries the assistant may write in', () => {
    assert.deepEqual(primaryChoices(project), ['jardin']);
    assert.deepEqual(primaryChoices(known([vault({ exclusive: true }), garden])), []);
    const { page } = tile({ page: 'primary' });
    assert.deepEqual([page.choices, page.picked, page.keep.isOn], [[{ name: 'jardin', label: 'jardin' }], 'jardin', true]);
    // No way to the last files but its own « Annuler »: the mockup's link has no place there.
    assert.deepEqual([page.back, page.cancel], [undefined, 'Annuler']);
    const two = known([vault(), garden, { ...garden, name: 'verger' }]);
    for (const [pick, picked] of [['verger', 'verger'], ['parti', 'jardin'], [undefined, 'jardin']]) {
      assert.equal(show({ project: two, controls }, { doing: { page: 'primary', pick } }).screen.page.picked, picked);
    }
    assert.equal(tile({ page: 'primary', keepOld: false }).page.keep.isOn, false);
    for (const [facts, said] of [[known([vault()]), /Aucun autre vault/], [known([vault({ exclusive: true }), garden]), /que son vault principal/]]) {
      const { page: none } = show({ project: facts, controls }, { doing: { page: 'primary' } }).screen;
      assert.deepEqual([none.choices, none.keep], [[], null]);
      assert.match(none.note, said);
      show({ project: facts, controls }, { doing: { page: 'primary' }, t: en });
    }
    const elsewhere = tile({ page: 'primary' }, { links: false });
    assert.deepEqual([elsewhere.rights.canChange, elsewhere.page.choices], [false, []]);
    assert.match(elsewhere.page.note, /ne se changent pas d’ici/);
    for (const doing of [{ page: 'primary' }]) { tile(doing, {}, { t: en }); tile(doing, { links: false }, { t: en }); }
  });

  const inWorkspace = (doing, more = {}, here = {}) => tile(doing, more, { tab: 'workspace', ...here });

  test('the enrichment is the workspace\'s: three tabs, the one in force marked; a setting of the computer is said', () => {
    for (const mode of ENRICHMENTS) {
      const { enrichment } = inWorkspace({}, { enrichment: mode });
      assert.deepEqual(enrichment.options.filter((o) => o.isChosen).map((o) => o.mode), [mode]);
      assert.deepEqual(enrichment.options.filter((o) => o.isShown).map((o) => o.mode), [mode]);
      assert.deepEqual([enrichment.choose.isDone, enrichment.inForce], [true, null]);
      // A tab in sight is not a mode in force: it is explained, and offered.
      for (const other of ENRICHMENTS.filter((m) => m !== mode)) {
        const seen = inWorkspace({ mode: other }, { enrichment: mode }).enrichment;
        assert.deepEqual([seen.options.find((o) => o.isShown).mode, seen.options.find((o) => o.isChosen).mode, seen.choose.mode, seen.choose.isDone], [other, mode, other, false]);
        assert.notEqual(seen.text, enrichment.text);
      }
      inWorkspace({}, { enrichment: mode }, { t: en });
    }
    const { enrichment } = inWorkspace({}, { inForce: 'FullAuto' });
    assert.ok(enrichment.options.every((o) => !o.isChosen));
    assert.match(enrichment.inForce, /enregistre tout sans demander/);
    assert.equal(enrichment.choose.isDone, false);
    inWorkspace({}, { inForce: 'FullAuto' }, { t: en });
  });

  test('the workspace\'s tab says why nothing can be set there, and keeps its tabs while the settings are read again', () => {
    for (const t of [fr, en]) {
      const notes = [null, { status: 'not-allowed' }, { status: 'unreadable' }, { status: 'reading' }, { ...controls, enrichment: null }]
        .map((of) => show({ project, controls: of }, { tab: 'workspace', t }).screen);
      assert.equal(new Set(notes.map((s) => s.note)).size, 5);
      assert.ok(notes.every((s) => s.note && s.enrichment === null));
    }
    const again = show({ project, controls: { status: 'reading', enrichment: 'off' } }, { tab: 'workspace' }).screen;
    assert.deepEqual([again.isBusy, again.enrichment.options.length, again.note], [true, 3, null]);
  });

  const lists = { status: 'found', items: [{ id: 'source-type', isOn: true }, { id: 'heading-hierarchy', isOn: false }, { id: 'languages', isOn: false }] };
  const conventionsOf = (more = {}, conventions = lists, t = fr) => show({ project: known([vault(more), garden]), controls, conventions }, { doing: { page: 'conventions' }, t }).screen;

  test('the conventions: in the order of their names, each with what it does and what a press on its switch would do', () => {
    const { page, soon } = conventionsOf();
    assert.deepEqual(page.items.map((c) => [c.name, c.isOn, c.press]), [
      ['Langues', false, null], ['Sources des pages', true, 'Désactiver « Sources des pages »'], ['Titres en ordre', false, 'Activer « Titres en ordre »'],
    ]);
    assert.deepEqual([page.columns, page.items[0].choices.map((c) => c.label)], [{ name: 'Conventions', state: 'Activé' }, ['oui', 'non']]);
    assert.equal(page.count, '1 sur 3 activées');
    assert.deepEqual([page.note, page.open, page.canRetry, soon], [null, null, false, null]);
    assert.match(page.items[0].what, /langues du vault.*obsidian-router:conventions/);
    assert.equal(conventionsOf({}, lists, en).page.items.length, 3);
  });

  test('conventions that cannot be read or changed: said why, and never offered', () => {
    const shut = { status: 'found', items: lists.items, canOpen: true };
    for (const t of [fr, en]) {
      const closed = conventionsOf({ state: 'closed' }, shut, t);
      assert.deepEqual([closed.page.items, typeof closed.page.open, closed.soon], [[], 'string', null]);
      assert.equal(conventionsOf({ state: 'closed' }, lists, t).page.open, null, 'nothing opens it here');
      for (const state of ['unreachable', 'disabled', 'incomplete']) assert.deepEqual([conventionsOf({ state }, shut, t).page.items, conventionsOf({ state }, shut, t).page.open], [[], null]);
      // The tile says why; nobody was asked, so nobody is said to be silent.
      assert.deepEqual(['disabled', 'incomplete', 'unreachable'].map((state) => conventionsOf({ state }, shut, t).page.note.text), ['unread', 'unread', 'silent'].map((why) => t(`memory.conventions.${why}`)));
      for (const writeTier of ['locked', null]) {
        const { page } = conventionsOf({ writeTier }, lists, t);
        assert.deepEqual([page.items.length, page.items.filter((c) => c.press).length, typeof page.note.text], [3, 0, 'string']);
      }
      assert.deepEqual([conventionsOf({}, { status: 'reading' }, t).page.items, conventionsOf({}, { status: 'failed' }, t).page.canRetry], [[], true]);
    }
    assert.match(conventionsOf({}, { status: 'failed', detail: 'port\nfermé' }).page.note.text, /port fermé/);
    for (const t of [fr, en]) {
      const other = conventionsOf({}, { status: 'elsewhere' }, t).page;
      assert.deepEqual([other.note.text, other.items, other.canRetry], [t('memory.conventions.elsewhere'), [], true]);
      const [denied, silent] = ['not-allowed', 'silent'].map((status) => conventionsOf({}, { status }, t).page);
      assert.deepEqual([denied.canRetry, silent.canRetry, denied.items, silent.items], [false, true, [], []]);
      assert.match(denied.note.text, /allow-conventions/);
      assert.equal(silent.note.text, t('memory.conventions.silent'));
    }
  });

  test('a convention: turning one off is asked, turning one on only where the vault is written on request', () => {
    const of = (value, isOn, writeTier = 'writable', t = fr) => questionOf({ action: 'convention', value, isOn }, known([vault({ writeTier })]), t);
    for (const t of [fr, en]) {
      assert.equal(of('source-type', true, 'writable', t), null);
      for (const [on, tier] of [[true, 'soft'], [false, 'soft'], [false, 'writable']]) assert.ok(of('source-type', on, tier, t).lines.length > 0);
      assert.ok(of('languages', false, 'writable', t).lines.some((line) => line.includes('/obsidian-router:conventions')), 'it cannot be put back from here');
      // The person is told what the rule does, with an example, and what it changes: whichever way it goes.
      for (const isOn of [true, false]) {
        assert.deepEqual(of('source-type', isOn, 'soft', t).lines, [t('convention.source-type.more'), t('convention.source-type.example'),
          t(isOn ? 'memory.ask.conventionOnWhat' : 'memory.ask.conventionOffWhat'), t('memory.ask.conventionSoft')]);
      }
      // One of a newer router, unknown to these texts: no bare key is shown.
      const asApplication = (key, vars) => (key.startsWith('convention.inconnue.') ? key : t(key, vars));
      assert.deepEqual(of('inconnue', true, 'soft', asApplication).lines, [t('memory.ask.conventionOnWhat'), t('memory.ask.conventionSoft')]);
    }
    const offered = (change, more = {}, conventions = lists) => isOffered({ action: 'convention', ...change }, { project: known([vault(more)]), controls: { ...controls, links: false }, conventions });
    assert.ok(offered({ value: 'heading-hierarchy', isOn: true }), 'whatever the project\'s links');
    for (const [change, more, conventions] of [
      [{ value: 'source-type', isOn: true }], [{ value: 'languages', isOn: true }], [{ value: 'inconnue', isOn: true }], [{ value: 'heading-hierarchy', isOn: 'oui' }],
      [{ value: 'heading-hierarchy', isOn: true }, { writeTier: 'locked' }], [{ value: 'heading-hierarchy', isOn: true }, { state: 'closed' }],
      [{ value: 'heading-hierarchy', isOn: true }, {}, null], [{ value: 'heading-hierarchy', isOn: true }, {}, { status: 'reading' }],
    ]) assert.ok(!offered(change, more, conventions), JSON.stringify([change, more, conventions]));
  });

  test('the rights: the one in force alone; unfolded, one is ticked and a button confirms another', () => {
    for (const t of [fr, en]) {
      const folded = tile({}, {}, { t }).rights;
      assert.deepEqual([folded.icon, folded.isOpen, folded.confirm, folded.canChange], ['✏️', false, null, true]);
      const same = tile({ page: 'rights' }, {}, { t }).rights;
      assert.deepEqual([same.isOpen, same.confirm, same.tiers.filter((r) => r.isPicked).map((r) => r.tier)], [true, null, ['writable']]);
      assert.equal(new Set(same.tiers.map((r) => r.what)).size, 3);
      const other = tile({ page: 'rights', tier: 'locked' }, {}, { t }).rights;
      assert.deepEqual([other.confirm.tier, other.tiers.map((r) => r.isPicked)], ['locked', [true, false, false]]);
      assert.equal(tile({ page: 'rights', tier: 'locked' }, { links: false }, { t }).rights.isOpen, false);
    }
  });

  test('the conventions are the vault\'s: its page says so, sets nothing of the workspace, and does not change the primary', () => {
    for (const t of [fr, en]) {
      const screen = tile({ page: 'conventions' }, {}, { t });
      assert.deepEqual([screen.page.kind, screen.page.enrichment, screen.doors.map((d) => d.page)], ['conventions', undefined, ['conventions']]);
      assert.ok(screen.soon);
    }
    assert.match(tile({ page: 'conventions' }).page.scope, /tous les workspaces/);
  });

  test('only what is on offer is a change', () => {
    const offered = (change, more = {}) => isOffered(change, { project, controls: { ...controls, ...more } });
    assert.ok(offered({ action: 'rights', value: 'soft' }));
    assert.ok(!offered({ action: 'rights', value: 'writable' }), 'already so');
    assert.ok(!offered({ action: 'rights', value: 'soft' }, { links: false }));
    assert.ok(offered({ action: 'primary', value: 'jardin', keepOld: true }));
    for (const value of ['atelier', 'verrou', 'pause', 'foyer', 'x']) assert.ok(!offered({ action: 'primary', value, keepOld: true }), value);
    assert.ok(offered({ action: 'enrichment', value: 'Hybrid' }, { links: false }));
    assert.ok(!offered({ action: 'enrichment', value: 'Hybrid' }, { enrichment: null }));
    assert.ok(!offered({ action: 'enrichment', value: 'ClaudeAsk' }));
    assert.ok(!isOffered({ action: 'rights', value: 'soft' }, { project, controls: { status: 'not-allowed' } }));
  });

  test('a yes is asked for what widens, and says what it gives', () => {
    const of = (change, tier = 'writable', t = fr) => questionOf(change, known([vault({ writeTier: tier }), garden]), t);
    for (const t of [fr, en]) {
      assert.equal(of({ action: 'rights', value: 'locked' }, 'writable', t), null);
      assert.equal(of({ action: 'rights', value: 'soft' }, 'writable', t), null);
      for (const [change, tier] of [
        [{ action: 'rights', value: 'soft' }, 'locked'], [{ action: 'rights', value: 'writable' }, 'soft'], [{ action: 'rights', value: 'writable' }, null],
        [{ action: 'primary', value: 'jardin', keepOld: true }], [{ action: 'primary', value: 'jardin', keepOld: true }, 'locked'], [{ action: 'primary', value: 'jardin', keepOld: false }],
        [{ action: 'enrichment', value: 'Hybrid' }],
      ]) {
        const { title, lines, yes, no } = of(change, tier, t);
        assert.ok(title && lines.length > 0 && yes && no);
      }
      for (const value of ['off', 'ClaudeAsk']) assert.equal(of({ action: 'enrichment', value }, 'writable', t), null);
    }
    assert.match(of({ action: 'primary', value: 'jardin', keepOld: true }).lines.join(' '), /sans te demander.*vault secondaire/);
  });

  test('a question on screen: nothing else is offered; once what it is about is gone, so is it', () => {
    const asking = { action: 'rights', value: 'writable' };
    const soft = known([vault({ writeTier: 'soft' }), garden]);
    const of = (doing, more) => show({ project: soft, controls: { ...controls, ...more } }, { doing }).screen;
    assert.deepEqual([of({ asking }).page.kind, of({ asking }).doors, of({ asking }).rights.canChange], ['question', [], false]);
    assert.equal(tile({ asking }).page, null, 'already so');
  });

  test('the question about the enrichment goes under its tabs, on the one it is about', () => {
    const asking = { action: 'enrichment', value: 'Hybrid' };
    for (const doing of [{ asking }, { mode: 'off', asking }]) {
      const { enrichment } = inWorkspace(doing);
      assert.deepEqual([enrichment.options.length, enrichment.options.find((o) => o.isShown).mode, enrichment.hint], [3, 'Hybrid', null]);
      assert.match(enrichment.question.title, /enregistrer seul/);
    }
    assert.equal(inWorkspace({ asking }, { enrichment: 'Hybrid' }).enrichment.question, null);
    assert.equal(tile({ asking }).page, null, 'never in the vault\'s tile');
  });

  test('the last files by date or by name: another order, the same files', () => {
    const files = Array.from({ length: 40 }, (_, i) => ({ path: `${String.fromCharCode(122 - (i % 26))}${i}.md`, at: '2026-12-20T10:00:00.000Z' }));
    const of = (sort, t = fr, list = files) => show({ project, controls, recent: { status: 'found', files: list } }, { sort, t }).screen.recent;
    const [byDate, byName] = [of('date'), of('name')];
    assert.deepEqual(byDate.files.map((f) => f.path), files.slice(0, 30).map((f) => f.path));
    assert.notDeepEqual(byName.files, byDate.files);
    assert.deepEqual(byName.files.map((f) => f.path), byDate.files.map((f) => f.path).sort());
    const mixed = ['b.md', 'Étoile.md', 'Zoo.md', 'a.md', 'foin.md', 'eau.md'].map((path) => ({ path, at: '2026-12-20T10:00:00.000Z' }));
    assert.deepEqual(of('name', fr, mixed).files.map((f) => f.path), ['a.md', 'b.md', 'eau.md', 'Étoile.md', 'foin.md', 'Zoo.md']);
    assert.deepEqual([byDate.sort.next, byName.sort.next], ['name', 'date']);
    for (const sort of ['date', 'name']) assert.ok(of(sort, en).sort.label);
    assert.equal(of('date', fr, files.slice(0, 1)).sort, null);
  });

  test('how a change ended is said once, and nothing can be pressed meanwhile', () => {
    for (const t of [fr, en]) {
      const said = ['done', 'declined', 'no-answer', 'cannot-ask', 'busy', 'stale', 'refused', 'not-allowed', 'failed', 'unsure', 'no-bridge', 'slow', 'twice'].map((ended) => tile({ ended }, {}, { t }).notice);
      assert.equal(new Set(said.map((one) => one.text)).size, 13);
      assert.ok(said.every((one) => ['plain', 'warning'].includes(one.tone)));
      assert.match(tile({ ended: 'failed', detail: 'port\nfermé' }, {}, { t }).notice.text, /port fermé/);
      assert.ok(tile({ isSent: true }, {}, { t }).isBusy);
      assert.notEqual(tile({ isSent: true }, {}, { t }).notice.text, tile({ isSent: true, isAskedElsewhere: true }, {}, { t }).notice.text);
    }
    assert.equal(tile({ ended: 'constructor' }).notice, null);
  });
});

test('the brain: a numbered zone for each linked vault, a word for each state shown, the family kept apart', () => {
  const linked = (name, more) => vault({ name, role: 'secondary', ...more });
  const { brain } = show({ project: known([vault(), linked('un'), linked('deux', { state: 'closed' }), linked('trois', { state: 'unreachable' }),
    linked('quatre', { paused: true }), linked('cinq', { state: 'not-checked' }), linked('foyer', { family: true })]) }, { isBrainOpen: true });
  assert.deepEqual([brain.isOpen, brain.label], [true, 'Masquer le cerveau']);
  assert.deepEqual(brain.names.map((n) => `${n.number} ${n.name}`), ['1 un', '2 deux', '3 trois', '4 quatre', '5 cinq']);
  assert.deepEqual(brain.drawing.zones.map((z) => z.state), ['open', 'closed', 'unreachable', 'paused', 'unknown']);
  assert.deepEqual(brain.legend.map((l) => l.text), ['principal', 'ouvert', 'fermé', 'ne répond pas', 'en pause', 'non vérifié', 'automatismes', 'Family activé']);
  assert.doesNotMatch(JSON.stringify(brain), /foyer/);
  // Nothing is drawn of a project nobody could read.
  assert.equal(show({ project: { status: 'silent' } }).brain.drawing, null);
  assert.equal(show({ project: known([]) }).brain.drawing.primary, null);
});

test('every text of the panel is used, and each exists in both languages', () => {
  const own = (code) => Object.keys(locale(code)).filter((k) => /^(memory\.|command\.memory)/.test(k)).sort();
  assert.deepEqual(own('en'), own('fr'));
  const texts = own('fr').filter((k) => k.startsWith('memory.'));
  assert.ok(texts.length > 40);
  // Drawn by one application alone: Claude, and the page (tests/memory-page.test.mjs).
  const isElsewhere = (k) => ['memory.oldPanel', 'memory.enrich.notKept', 'memory.conventions.oldRouter'].includes(k) || k.startsWith('memory.page.');
  assert.deepEqual(texts.filter((k) => !asked.has(k) && !isElsewhere(k)), []);
});

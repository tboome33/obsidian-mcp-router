/**
 * What the memory panel shows (src/helpers/memory-view.mjs), in both languages,
 * from the facts an application gives: the panel server's own answers as they
 * are, and the richer ones Claude has. No drawing here.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { MEMORY_TABS, PRIMARY_RECENT, memoryView } from '../src/helpers/memory-view.mjs';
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
  test('four, the first one ready; the others say that they are not there yet, whatever the router does', () => {
    const facts = { project: { status: 'silent', label: 'p' } };
    const { tabs } = show(facts);
    assert.deepEqual(tabs.map((tab) => [tab.id, tab.isSelected, tab.isReady]), [['main', true, true], ['secondary', false, false], ['family', false, false], ['workspace', false, false]]);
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

test('every text of the panel is used, and each exists in both languages', () => {
  const own = (code) => Object.keys(locale(code)).filter((k) => /^(memory\.|command\.memory)/.test(k)).sort();
  assert.deepEqual(own('en'), own('fr'));
  const texts = own('fr').filter((k) => k.startsWith('memory.'));
  assert.ok(texts.length > 40);
  // Drawn by one application alone: Claude, and the page (tests/memory-page.test.mjs).
  const isElsewhere = (k) => k === 'memory.oldPanel' || k.startsWith('memory.page.');
  assert.deepEqual(texts.filter((k) => !asked.has(k) && !isElsewhere(k)), []);
});

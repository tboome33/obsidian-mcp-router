/**
 * What the memory panel shows (src/helpers/memory-view.mjs), in both languages,
 * from the facts an application gives: the panel server's own answers as they
 * are, and the richer ones Claude has. No drawing here.
 */
import { PAGE_SUMMARY_ID } from '../src/helpers/page-summary.mjs';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { checkChange } from '../src/helpers/panel-actions.mjs';
import { ENRICHMENTS, MEMORY_TABS, agreedTo, cardAfter, MORE_MOST, RECENT_DEFAULTS, cardsInSight, cardsThatFit, countOf, describedAs, isDescription, isOffered, leftTicked, madeIn, memoryOf, memoryView, movedBy, primaryChoices, questionOf, ticked } from '../src/helpers/memory-view.mjs';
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

  test('at most ten until the person chooses, the backups left out before they are counted', () => {
    const files = Array.from({ length: 60 }, (_, i) => ({ path: i % 2 ? `n${i}.md` : `n${i}.md.bak-2026`, at: at(2026, 11, 1) }));
    const kept = recent(found(...files)).files;
    assert.equal(kept.length, 10);
    assert.ok(kept.every((f) => !f.path.includes('.bak')));
    const many = Array.from({ length: 100 }, (_, i) => ({ path: `n${i}.md`, at: at(2026, 11, 1) }));
    assert.equal(recent(found(...many)).files.length, RECENT_DEFAULTS.primary);
    assert.equal(recent(found(...many)).count, '10 fichiers');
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
    // Which vault is the family's not known: none is offered, and it can be asked again.
    const unread = show({ project: known([], { primaryAbsence: 'none' }), controls: { status: 'allowed', links: true, candidates: [], isFamilyUnread: true } }).screen;
    assert.match(unread.lines.at(-1), /^Les réglages du vault Family/);
    assert.deepEqual([unread.canRetry, none.canRetry ?? false], [true, false]);
    assert.equal(none.heading, 'Aucun vault principal');
    assert.match(none.lines[1], /bind-workspace/);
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
  test('three, the memories; the workspace is a button; a router that does not answer is said in each', () => {
    const facts = { project: { status: 'silent', label: 'p' } };
    const { tabs } = show(facts);
    assert.deepEqual(tabs.map((tab) => [tab.id, tab.isSelected]), [['main', true], ['secondary', false], ['family', false]]);
    assert.deepEqual(show(facts).workspace, { id: 'workspace', label: '🛠 Workspace', tip: 'Les réglages de ce workspace, comme l’enrichissement du wiki.', isOpen: false });
    const open = show(facts, { tab: 'workspace' });
    assert.deepEqual([open.workspace.isOpen, open.tabs.length, open.pages.parts.map((p) => p.isChosen), open.pages.back.do], [true, 0, [true, false, false], { tab: 'main' }]);
    assert.equal(show(facts).pages, null);
    assert.equal(show(facts, { tab: 'workspace' }).screen.heading, 'État inconnu');
    for (const tab of MEMORY_TABS) assert.equal(show(facts, { tab }).screen.heading, 'État inconnu');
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
  const controls = { status: 'allowed', links: true, enrichment: 'ClaudeAsk', primaryBeside: 'soft' };
  const tile = (doing, more = {}, here = {}) => show({ project, controls: { ...controls, ...more } }, { doing, ...here }).screen;

  test('each icon has its help: the right in force, what it allows, and the pencil only where there is one', () => {
    const tips = (writeTier, here = {}, on = controls) => {
      const { rights } = memoryView({ project: known([vault({ writeTier })]), controls: on }, { t: fr, now: NOW, ...here }).screen;
      return rights.tip;
    };
    const pencil = /crayon/;
    for (const [tier, right] of [['locked', /^Lecture seule\. .*sans jamais y écrire/], ['soft', /^Écriture sur accord\. .*après ton accord/], ['writable', /sans te demander/]]) {
      assert.match(tips(tier), right);
      assert.match(tips(tier), pencil);
      assert.doesNotMatch(tips(tier, {}, null), pencil);
      assert.doesNotMatch(tips(tier, { doing: { page: 'rights' } }), pencil);
      assert.doesNotMatch(tips(tier, { doing: { isSent: true } }), pencil);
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
    // The one it replaces may leave the project: its name has to tell it too.
    assert.deepEqual(primaryChoices(known([vault({ name: 'a\tb' }), garden])), []);
    assert.match(memoryView({ project: known([vault({ name: 'a\tb' }), garden]), controls }, { t: fr, now: NOW, tab: 'main', doing: { page: 'primary' } }).screen.page.note, /^a b : nom à changer/);
    // Two names drawn the same way: neither the change nor the first choice offers the odd one.
    assert.deepEqual(primaryChoices(known([vault(), garden, { ...garden, name: 'jar\u200bdin' }])), ['jardin']);
    const first = (names) => {
      const facts = { project: { ...known([]), primaryAbsence: 'none' }, controls: { ...controls, candidates: names.map((name) => ({ name, kind: 'remote' })) } };
      return [names.map((value) => isOffered({ action: 'primary', value, keepOld: false }, facts)), JSON.stringify(memoryView(facts, { t: fr, now: NOW, tab: 'main' }).screen)];
    };
    const [can, drawn] = first(['libre', 'li\u200bbre']);
    assert.deepEqual(can, [true, false]);
    assert.match(drawn, /nom à changer dans le routeur/);
    assert.match(first(['li\u200bbre'])[1], /nom à changer dans le routeur/);
    const { page } = tile({ page: 'primary' });
    assert.deepEqual([page.choices, page.picked, page.keep.isOn], [[{ name: 'jardin', label: 'jardin' }], 'jardin', true]);
    // The arrow of the conventions' page leads back from this one too, and stands alone in the foot.
    assert.deepEqual([page.back, page.cancel], ['Revenir aux dernières mises à jour', 'Annuler']);
    assert.deepEqual(tile({ page: 'primary' }).doors.filter((d) => !d.isOpen), []);
    const two = known([vault(), garden, { ...garden, name: 'verger' }]);
    for (const [pick, picked] of [['verger', 'verger'], ['parti', 'jardin'], [undefined, 'jardin']]) {
      assert.equal(show({ project: two, controls }, { doing: { page: 'primary', pick } }).screen.page.picked, picked);
    }
    assert.equal(tile({ page: 'primary', keepOld: false }).page.keep.isOn, false);
    // The family's too: its activation would keep it in use, without the rights of this project. It stays beside, and that is said.
    const both = known([vault({ family: true, writeTier: 'locked' }), garden]);
    const { keep } = show({ project: both, controls }, { doing: { page: 'primary', keepOld: false } }).screen.page;
    assert.deepEqual([keep.isOn, keep.isFixed, /aussi le vault familial/.test(keep.label), page.keep.isFixed], [true, true, true, false]);
    assert.deepEqual([true, false].map((keepOld) => isOffered({ action: 'primary', value: 'jardin', keepOld }, { project: both, controls })), [true, false]);
    // Only another name of it: kept, it would be linked, closed and out of sight. It leaves, and that is said.
    const never = tile({ page: 'primary', keepOld: true }, { primaryBeside: 'never' }).page;
    assert.deepEqual([never.picked, never.keep.isOn, never.keep.isFixed, /autre nom du vault familial/.test(never.keep.label)], ['jardin', false, true, true]);
    assert.deepEqual([true, false].map((keepOld) => isOffered({ action: 'primary', value: 'jardin', keepOld }, { project, controls: { ...controls, primaryBeside: 'never' } })), [false, true]);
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
    assert.match(enrichment.inForce, /^Écriture automatique est en vigueur.*sans demander/);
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
  const cardsOf = ({ cards }) => cards?.cards ?? [];
  /** The address of its page in the guide, once its help is unfolded. */
  const guideOf = (id, t) => cardsOf(show({ project, controls, conventions: { ...lists, guides: 'guides/' } }, { doing: { page: 'conventions', card: { id, isOpen: true } }, t }).screen.page).find((c) => c.id === id).help.guide.do.link;
  const conventionsOf = (more = {}, conventions = lists, t = fr) => show({ project: known([vault(more), garden]), controls, conventions }, { doing: { page: 'conventions' }, t }).screen;

  test('the languages on or off: as much to say, so that their card stays on its page once pressed', () => {
    const noteOf = (isOn) => cardsOf(conventionsOf({}, { status: 'found', items: [{ id: 'languages', isOn }] }).page)[1].note;
    assert.match(noteOf(true), /obsidian-router:conventions/);
    assert.equal(noteOf(true), noteOf(false));
  });

  test('the conventions: in the order of their names, each with what it does and what a press on its switch would do', () => {
    const { page, soon } = conventionsOf();
    const cards = cardsOf(page);
    // The one nobody chooses comes first: a word, and no button.
    assert.equal(cards[0].id, PAGE_SUMMARY_ID, 'the id the router states the rule under');
    assert.deepEqual(cards.map((c) => [c.name, c.isOn, c.state, c.turn?.label ?? null, c.turn?.name ?? null]), [
      ['Résumé en tête de page', true, 'Toujours activé', null, null], ['Langues', false, 'Désactivé', null, null],
      ['Sources des pages', true, 'Activé', 'Désactiver', 'Désactiver « Sources des pages »'], ['Titres en ordre', false, 'Désactivé', 'Activer', 'Activer « Titres en ordre »'],
    ]);
    assert.equal(page.count, '2 sur 4 activées');
    // Read on a press alone: the time of that reading is said.
    const at = new Date(2026, 11, 28, 9, 5).toISOString();
    assert.match(conventionsOf({}, { ...lists, at }).page.count, /^2 sur 4 activées, lues le 28\/12.* 09:05$/);
    assert.match(conventionsOf({}, { ...lists, at }, en).page.count, /^2 of 4 on, read on 12-28.* 09:05$/);
    assert.deepEqual([page.note, page.open, page.canRetry, soon], [null, null, false, null]);
    assert.match(`${cards[1].what} ${cards[1].note}`, /langues.*obsidian-router:conventions/);
    assert.equal(cardsOf(conventionsOf({}, lists, en).page).length, 4);
    assert.deepEqual([fr, en].flatMap((t) => ['page-summary', 'languages'].map((id) => guideOf(id, t))), ['guides/page-summary.md', 'guides/languages.md', 'guides/page-summary.en.md', 'guides/languages.en.md']);
    // One of a newer router, named as no page of the guide is: no address that an application would refuse.
    const newer = cardsOf(show({ project, controls, conventions: { ...lists, items: [{ id: 'Ordre_v2', isOn: false }], guides: 'guides/' } }, { doing: { page: 'conventions', card: { id: 'Ordre_v2', isOpen: true } }, t: (key, values) => (key.includes('Ordre_v2') ? key : fr(key, values)) }).screen.page).find((c) => c.id === 'Ordre_v2');
    assert.ok(newer);
    assert.equal(newer.help?.guide ?? null, null);
  });

  test('conventions that cannot be read or changed: said why, and never offered', () => {
    const shut = { status: 'found', items: lists.items, canOpen: true };
    for (const t of [fr, en]) {
      const closed = conventionsOf({ state: 'closed' }, shut, t);
      assert.deepEqual([cardsOf(closed.page), typeof closed.page.open, closed.soon], [[], 'string', null]);
      assert.equal(conventionsOf({ state: 'closed' }, lists, t).page.open, null, 'nothing opens it here');
      for (const state of ['unreachable', 'disabled', 'incomplete']) assert.deepEqual([cardsOf(conventionsOf({ state }, shut, t).page), conventionsOf({ state }, shut, t).page.open], [[], null]);
      // The tile says why; nobody was asked, so nobody is said to be silent.
      assert.deepEqual(['disabled', 'incomplete', 'unreachable'].map((state) => conventionsOf({ state }, shut, t).page.note.text), ['unread', 'unread', 'silent'].map((why) => t(`memory.conventions.${why}`)));
      for (const writeTier of ['locked', null]) {
        const { page } = conventionsOf({ writeTier }, lists, t);
        assert.deepEqual([cardsOf(page).length, cardsOf(page).filter((c) => c.turn).length, typeof page.note.text], [4, 0, 'string']);
      }
      assert.deepEqual([cardsOf(conventionsOf({}, { status: 'reading' }, t).page), conventionsOf({}, { status: 'failed' }, t).page.canRetry], [[], true]);
    }
    assert.match(conventionsOf({}, { status: 'failed', detail: 'port\nfermé' }).page.note.text, /port fermé/);
    for (const t of [fr, en]) {
      const other = conventionsOf({}, { status: 'elsewhere' }, t).page;
      assert.deepEqual([other.note.text, cardsOf(other), other.canRetry], [t('memory.conventions.elsewhere'), [], true]);
      const [denied, silent] = ['not-allowed', 'silent'].map((status) => conventionsOf({}, { status }, t).page);
      assert.deepEqual([denied.canRetry, silent.canRetry, cardsOf(denied), cardsOf(silent)], [false, true, [], []]);
      assert.match(denied.note.text, /allow-conventions/);
      assert.equal(silent.note.text, t('memory.conventions.silent'));
    }
  });

  test('a convention: turning one on or off is asked, whatever the right in the vault', () => {
    const of = (value, isOn, writeTier = 'writable', t = fr) => questionOf({ action: 'convention', value, isOn }, known([vault({ writeTier })]), t);
    for (const t of [fr, en]) {
      assert.deepEqual([true, false].map((isOn) => of('source-type', isOn, 'writable', t).yes), [t('memory.card.turnOn'), t('memory.card.turnOff')]);
      assert.ok(of('languages', false, 'writable', t).lines.some((line) => line.includes('/obsidian-router:conventions')), 'it cannot be put back from here');
      // The person is told what the rule does, and what it changes: whichever way it goes.
      for (const isOn of [true, false]) for (const tier of ['soft', 'writable']) {
        assert.deepEqual(of('source-type', isOn, tier, t).lines, [t('convention.source-type.what'),
          t(isOn ? 'memory.ask.conventionOnWhat' : 'memory.ask.conventionOffWhat'), ...(tier === 'soft' ? [t('memory.ask.conventionSoft')] : [])]);
      }
      // One of a newer router, unknown to these texts: no bare key is shown.
      const asApplication = (key, vars) => (key.startsWith('convention.inconnue.') ? key : t(key, vars));
      assert.deepEqual(of('inconnue', true, 'soft', asApplication).lines, [t('memory.ask.conventionOnWhat'), t('memory.ask.conventionSoft')]);
    }
    const newer = cardsOf(memoryView({ project: known([vault()]), controls, conventions: { ...lists, items: [{ id: 'une_regle-neuve', isOn: false }] } }, { t: (key, vars) => (key.startsWith('convention.une_regle-neuve.') ? key : fr(key, vars)), now: NOW, tab: 'main', doing: { page: 'conventions' } }).screen.page);
    assert.deepEqual([newer[1].name, newer[1].what, newer[1].fold], ['Une regle neuve', fr('memory.conventions.unknown'), null]);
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

  test('the former primary kept: its rights as a secondary are said as they will be, and not known, it stays the primary', () => {
    const asked = (primaryBeside, tier, t = fr) => questionOf({ action: 'primary', value: 'jardin', keepOld: true }, known([vault({ writeTier: tier }), garden]), t, { controls: { ...controls, primaryBeside } }).lines.at(-1);
    for (const tier of ['writable', 'soft']) {
      assert.match(asked('soft', tier), /demander ton accord/);
      assert.match(asked('writable', tier), /sans te demander.*tout l’ordinateur/);
      assert.match(asked('locked', tier), /en lecture seule.*tout l’ordinateur/);
    }
    for (const beside of ['soft', 'writable', 'locked']) assert.match(asked(beside, 'locked'), /toujours en lecture seule/);
    for (const beside of ['soft', 'writable', 'locked']) assert.match(asked(beside, 'writable', en), /secondary vault/);
    const unread = { ...controls, primaryBeside: undefined };
    for (const keepOld of [true, false]) assert.equal(isOffered({ action: 'primary', value: 'jardin', keepOld }, { project, controls: unread }), false);
    const { page } = tile({ page: 'primary' }, { primaryBeside: undefined });
    assert.deepEqual([page.choices, page.keep, /pas encore lus/.test(page.note)], [[], null, true]);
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
    assert.deepEqual(byDate.files.map((f) => f.path), files.slice(0, 10).map((f) => f.path));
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

describe('the other tabs', () => {
  const linked = (name, more) => vault({ name, role: 'secondary', writeTier: 'soft', ...more });
  const project = known([vault(), linked('jardin'), linked('verrou', { writeTier: 'locked', state: 'closed' }), linked('cave', { state: 'closed' }),
    linked('pause', { paused: true }), linked('loin', { kind: 'remote', state: 'unreachable' })]);
  const controls = {
    status: 'allowed', links: true, enrichment: 'ClaudeAsk', search: 'ask', fixed: [], primaryBeside: 'soft', openable: ['verrou'],
    candidates: [{ name: 'libre', kind: 'local' }], counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false,
    hooks: { always: ['hot-cache-load'], chosen: [{ name: 'wiki-autocommit', isOn: false, isEverywhere: false }, { name: 'vault-link-linter', isOn: false, isEverywhere: true }], canChange: false },
  };
  const lately = (...names) => found(...names.map((path) => ({ path, at: at(2026, 11, 5, 9, 7) })));
  /** Both languages each time: each text exists in both, with its parts filled in. */
  const both = (facts, here) => { show(facts, { ...here, t: en }); return show(facts, here); };
  const tab = (id, doing = {}, more = {}, facts = {}) => both({ project, controls: { ...controls, ...more }, ...facts }, { tab: id, doing });
  const screenOf = (...given) => tab(...given).screen;
  const all = (blocks) => blocks.flatMap((b) => [b, ...all([...(b.blocks ?? []), ...(b.columns ?? [])])]);
  const textIn = (screen) => JSON.stringify([screen.blocks, screen.items]);
  const acts = (screen) => all([...screen.blocks, ...screen.items]).flatMap((b) => [...(b.acts ?? []), ...(b.rows ?? []).map((r) => r.act).filter(Boolean)]);
  const tileOf = (screen, name) => screen.items.find((one) => one.id === name);

  test('Secondary: how many in each state, then a tile for each, with its rights and its last three files', () => {
    const screen = screenOf('secondary', {}, {}, { others: { jardin: lately('1.md', '2.md', '3.md', '4.md') } });
    assert.equal(screen.heading, 'Vaults secondaires de ce workspace : 5');
    assert.match(textIn(screen), /Vaults locaux : 1 ouvert, 2 fermés, 1 en pause/);
    assert.match(textIn(screen), /Vaults distants : 1 ne répond pas/);
    assert.deepEqual(screen.items.map((one) => [one.name, one.tone, one.isPaused, one.files.length]),
      [['jardin', 'ok', false, 3], ['verrou', 'off', false, 0], ['cave', 'off', false, 0], ['pause', 'unknown', true, 0], ['loin', 'bad', false, 0]]);
    assert.equal(tileOf(screen, 'jardin').rights.text, 'Écriture sur accord');
    // Opened only where the router says it can.
    const opens = (name) => tileOf(screen, name).acts.some((a) => a.do.change?.action === 'open');
    assert.deepEqual(['jardin', 'verrou', 'cave'].map(opens), [false, true, false]);
    assert.match(tileOf(screen, 'pause').lines[0].text, /tant qu’il est en pause/);
    assert.match(textIn(screenOf('secondary', {}, {}, { project: known([vault(), linked('a', { state: 'disabled' }), linked('b', { state: 'incomplete' }), linked('c', { state: 'not-checked' })]) })), /1 désactivé, 1 mal réglé, 1 non vérifié/);
    for (const state of ['not-checked', 'disabled', 'incomplete']) {
      for (const many of [1, 2]) both({ project: known([vault(), ...Array.from({ length: many }, (_, i) => linked(`v${i}`, { state }))]), controls }, { tab: 'secondary' });
    }
    for (const more of [{ state: 'closed' }, { paused: true }, { kind: 'remote', state: 'unreachable' }, {}]) {
      for (const many of [1, 2]) both({ project: known([vault(), ...Array.from({ length: many }, (_, i) => linked(`v${i}`, more))]), controls }, { tab: 'secondary' });
    }
  });

  test('kept to its primary, the project has no way to the conventions of its other vaults', () => {
    const rules = { status: 'found', items: [{ id: 'source-type', isOn: false }] };
    const kept = known([vault({ exclusive: true }), linked('jardin', { writeTier: 'writable' })]);
    const change = { action: 'convention', value: 'source-type', isOn: true, vault: 'jardin' };
    const door = (here) => tileOf(screenOf('secondary', {}, {}, { project: here }), 'jardin').acts.some((a) => a.id === 'conventions-jardin');
    assert.deepEqual([door(kept), isOffered(change, { project: kept, controls, conventions: rules })], [false, false]);
    const free = known([vault(), linked('jardin', { writeTier: 'writable' })]);
    assert.deepEqual([door(free), isOffered(change, { project: free, controls, conventions: rules })], [true, true]);
  });

  test('the settings of the whole computer not read: a secondary keeps its right, and it is said why', () => {
    const change = { action: 'rights', value: 'locked', vault: 'jardin' };
    const at = (more) => [tileOf(screenOf('secondary', {}, more), 'jardin'), isOffered(change, { project, controls: { ...controls, ...more } })];
    const [read, unread] = [at({}), at({ isFixedUnread: true })];
    assert.deepEqual([read[0].rights.canChange, read[1], unread[0].rights.canChange, unread[1]], [true, true, false, false]);
    assert.match(JSON.stringify(unread[0].lines), /n’ont pas encore pu être lus/);
    // A pause lifted, its question says the right it is used with again: not known, it is not lifted. Strict here, it is known.
    for (const family of [false, true]) {
      const held = (writeTier) => known([vault(), linked('jardin', { paused: true, writeTier, family })]);
      const lift = (writeTier) => isOffered({ action: 'pause', value: 'jardin', isOn: false }, { project: held(writeTier), controls: { ...controls, isFixedUnread: true } });
      assert.deepEqual([lift(null), lift('locked')], [false, true]);
      // The question takes the place of the tile: it says the right itself.
      for (const [tier, label] of [['locked', 'Lecture seule'], ['soft', 'Écriture sur accord'], ['writable', 'Écriture automatique']]) {
        assert.ok(questionOf({ action: 'pause', value: 'jardin', isOn: false }, held(tier), fr).lines.join(' ').includes(`« ${label} »`), tier);
      }
      const seen = JSON.stringify(show({ project: held(null), controls: { ...controls, isFixedUnread: true } }, { tab: family ? 'family' : 'secondary' }).screen);
      assert.match(seen, /sa pause ne se lève pas/);
      assert.doesNotMatch(seen, /"pause-jardin"/);
    }
    // The primary's own right rests on no such setting.
    assert.equal(isOffered({ action: 'rights', value: 'locked' }, { project, controls: { ...controls, isFixedUnread: true } }), true);
  });

  test('its conventions open when the project becomes limited: back to the list', () => {
    const kept = known([vault({ exclusive: true }), linked('jardin')]);
    assert.equal(screenOf('secondary', { page: 'conventions', vault: 'jardin' }, {}, { project: kept }).items.length, 1);
  });

  test('the conventions of one vault are not drawn in the tile of another', () => {
    const conventions = { status: 'found', items: [{ id: 'source-type', isOn: false }] };
    const page = (id, doing) => tab(id, doing, {}, { conventions }).screen.page;
    assert.equal(page('main', { page: 'conventions', vault: 'jardin', isSent: true }), null);
    assert.equal(page('main', { page: 'conventions' }).kind, 'conventions');
  });

  test('a project with its primary alone can still ask whether it answers, where nothing asks by itself', () => {
    const only = (state) => known([vault({ state })]);
    const check = (state, more) => (tab('main', {}, more, { project: only(state) }).screen.acts ?? []).some((a) => a.do.read === 'states');
    assert.deepEqual(['not-checked', 'closed', 'open'].map((state) => check(state)), [true, true, true]);
    assert.equal(check('closed', { canOpenAll: true }), false);
  });

  test('Secondary: the rights of one unfold in its own tile, and those set for the whole computer do not', () => {
    const screen = screenOf('secondary', { page: 'rights', vault: 'jardin', tier: 'writable' }, { fixed: ['loin'] });
    assert.deepEqual(screen.items.filter((one) => one.rights.isOpen).map((one) => one.name), ['jardin']);
    assert.deepEqual([tileOf(screen, 'jardin').rights.vault, tileOf(screen, 'jardin').rights.confirm.tier], ['jardin', 'writable']);
    assert.equal(tileOf(screen, 'loin').rights.canChange, false);
    assert.match(JSON.stringify(tileOf(screen, 'loin').lines), /commun à tous les projets/);
    // The primary's own list is not unfolded by a secondary's, nor the reverse.
    assert.equal(tab('main', { page: 'rights', vault: 'jardin' }).screen.rights.isOpen, false);
  });

  test('Secondary: restricted to the primary, none linked, no primary, or nothing that may be changed', () => {
    const restricted = screenOf('secondary', {}, {}, { project: known([vault({ exclusive: true }), linked('jardin')]) });
    assert.ok(acts(restricted).some((a) => a.do.change?.action === 'reach'));
    assert.match(textIn(restricted), /limité à son vault principal/);
    // Lifted for this session alone: the vaults are reached, and the saved limit is said to come back.
    const lifted = known([vault(), vault({ name: 'jardin', role: 'secondary' })], { isLimitSaved: true });
    assert.match(textIn(show({ project: lifted }, { tab: 'secondary' }).screen), /reviendra au prochain démarrage/);
    assert.match(JSON.stringify(show({ project: lifted }, { tab: 'main' }).screen), /reviendra au prochain démarrage/);
    assert.doesNotMatch(textIn(restricted), /reviendra au prochain démarrage/);
    // Any other change of the links would put that limit back, or drop it, without a word: it is removed first.
    const may = { status: 'allowed', links: true, primaryBeside: 'soft', candidates: [{ name: 'libre', kind: 'local' }] };
    const can = (change, project = lifted) => isOffered(change, { project, controls: may });
    const free = known([vault(), vault({ name: 'jardin', role: 'secondary' })]);
    for (const change of [{ action: 'add', value: 'libre' }, { action: 'remove', value: 'jardin' }, { action: 'primary', value: 'jardin', keepOld: true },
      { action: 'pause', value: 'jardin', isOn: true }, { action: 'rights', value: 'locked', vault: 'jardin' }]) {
      assert.deepEqual([can(change), can(change, free)], [false, true], change.action);
    }
    const alone = (more) => textIn(screenOf('secondary', {}, may, { project: known([vault()], more) }));
    assert.deepEqual([{}, { isLimitSaved: true }].map((more) => /Tu peux en ajouter/.test(alone(more))), [true, false]);
    // The primary's own right sets no lock.
    assert.equal(can({ action: 'rights', value: 'locked' }), true);
    // Nothing is drawn that would be refused: neither a button, nor a right to unfold and confirm.
    for (const doing of [{}, { page: 'link' }, { page: 'access' }]) {
      for (const one of acts(screenOf('secondary', doing, may, { project: lifted }))) {
        if (one.do.change) assert.ok(can(one.do.change), one.id);
      }
    }
    const [tile, open] = [lifted, free].map((project) => tileOf(screenOf('secondary', { page: 'rights', vault: 'jardin', tier: 'locked' }, may, { project }), 'jardin'));
    assert.deepEqual([tile.rights.canChange, tile.rights.confirm, open.rights.confirm?.tier], [false, null, 'locked']);
    assert.equal(tab('main', { page: 'rights', tier: 'locked' }, may, { project: lifted }).screen.rights.confirm?.tier, 'locked');
    assert.deepEqual([can({ action: 'reach', value: 'linked' }), can({ action: 'reach', value: 'linked' }, free), can({ action: 'reach', value: 'primary' })], [true, false, true]);
    for (const page of [undefined, 'link', 'access']) {
      const screen = screenOf('secondary', { page }, may, { project: lifted });
      assert.match(JSON.stringify(screen), /Supprimer cette limite/);
      assert.match(JSON.stringify(screen), /ne se changent pas d’ici/);
    }
    const asked = (project) => screenOf('secondary', { asking: { action: 'reach', value: 'linked' } }, may, { project }).question;
    assert.match(asked(lifted).title, /limite enregistrée/);
    for (const project of [lifted, known([vault({ exclusive: true }), vault({ name: 'jardin', role: 'secondary' })])]) assert.match(asked(project).lines[1], /atteindre les vaults ouverts à tous tes workspaces.*réglage de l’ordinateur/);
    assert.match(JSON.stringify(tab('main', { page: 'primary' }, may, { project: lifted }).screen), /limite enregistrée empêche/);
    assert.doesNotMatch(JSON.stringify(tab('main', { page: 'primary' }, may, { project: free }).screen), /limite enregistrée empêche/);
    const none = screenOf('secondary', {}, {}, { project: known([vault()]) });
    assert.match(textIn(none), /Aucun vault secondaire/);
    assert.deepEqual(none.parts.map((p) => p.id), ['vaults', 'link', 'access']);
    assert.match(textIn(screenOf('secondary', {}, {}, { project: known([vault()]), controls: null })), /Aucun vault secondaire à montrer ici/);
    // The advice only where there is one to add.
    assert.match(textIn(none), /Tu peux en ajouter/);
    assert.doesNotMatch(textIn(screenOf('secondary', {}, { candidates: null }, { project: known([vault()]) })), /Tu peux en ajouter/);
    assert.match(screenOf('secondary', {}, {}, { project: known([], { primaryAbsence: 'none' }) }).lines[0], /Choisis d’abord/);
    assert.match(textIn(show({ project: known([vault()]), controls: { ...controls, hooks: null } }, { tab: 'hooks' }).screen), /n’ont pas pu être lus/);
    assert.match(screenOf('secondary', {}, {}, { project: known([]) }).lines[0], /ne peut pas être affiché/);
    for (const status of ['not-allowed', 'unreadable']) assert.equal(acts(screenOf('secondary', {}, {}, { controls: { status } })).length, 0, status);
    assert.match(textIn(screenOf('secondary', {}, {}, { controls: null })), /ajouter ou retirer un vault/);
    assert.match(textIn(screenOf('secondary', {}, { links: false })), /ne se changent pas d’ici/);
  });

  test('the limit to the primary: what is in force is told from what is saved, and what would drop it is said', () => {
    const may = { status: 'allowed', links: true, candidates: [], search: 'ask' };
    const garden = vault({ name: 'jardin', role: 'secondary' });
    const at = (isLive, here, more = {}) => JSON.stringify(show({ project: known([vault({ exclusive: true, ...more }), garden], { isLive }), controls: may }, here).screen);
    const asking = { action: 'reach', value: 'linked' };
    for (const here of [{ tab: 'main' }, { tab: 'secondary' }, { tab: 'secondary', doing: { page: 'access' } }, { tab: 'secondary', doing: { asking } }]) {
      assert.deepEqual([at(true, here), at(false, here)].map((said) => /jusqu’à son redémarrage/.test(said)), [false, true], JSON.stringify(here));
    }
    assert.doesNotMatch(at(false, { tab: 'main' }), /ne répondent pas/);
    assert.match(at(true, { tab: 'main' }), /ne répondent pas/);
    // The router drops a limit to a vault it does not serve.
    const limit = (state) => isOffered({ action: 'reach', value: 'primary' }, { project: known([vault({ state }), garden]), controls: may });
    assert.deepEqual(['open', 'closed', 'not-checked', 'disabled', 'incomplete'].map(limit), [true, true, true, false, false]);
    const page = (state) => JSON.stringify(screenOf('secondary', { page: 'access' }, may, { project: known([vault({ state }), garden]) }));
    assert.deepEqual(['open', 'disabled'].map((state) => /ne peut pas être limité à lui/.test(page(state))), [false, true]);
    // The family vault out of reach, the limit to it is gone.
    const off = (vaults, more) => { const change = { action: 'family', value: 'off' }; questionOf(change, known(vaults, more), en); return questionOf(change, known(vaults, more), fr)?.lines ?? null; };
    const home = vault({ name: 'foyer', family: true });
    const isLive = true;
    assert.match(off([{ ...home, exclusive: true }, garden], { isLive })[0], /^L’assistant est limité à ce vault.*cette limite ne vaudra plus/);
    assert.match(off([vault(), { ...home, role: 'secondary' }], { isLive, lockedTo: 'foyer' })[0], /cette limite ne vaudra plus/);
    assert.match(off([home, garden], { isLive })[0], /^Dans une session .* que le vault foyer »/);
    assert.match(off([{ ...home, exclusive: true }, garden])[0], /^Dans une session /, 'elsewhere, a saved limit is not known to be in force');
    // The vault it is limited to may be the family's under another name.
    assert.match(off([vault({ exclusive: true }), { ...home, role: 'secondary' }], { isLive })[0], /que le vault foyer » .*tu peux continuer/);
    const lost = (change, more = {}, exclusive = false) => (questionOf(change, known([vault({ exclusive }), garden], more), fr)?.lines ?? []).filter((l) => /cette limite ne vaudra plus|termine d’abord cette session/.test(l));
    const pick = (value, exclusive) => lost({ action: 'family-vault', value }, { isLive }, exclusive);
    // Chosen for the whole computer, under one of its names: always said, for sure or with an "if".
    assert.deepEqual([pick('atelier', true), pick('atelier', false), pick('jardin', true)].map((said) => said.map((l) => /^Dans une session /.test(l))), [[false], [true], [true]]);
    // Whether another assistant is limited to the vault is not known: said with an "if", whatever takes it out of reach.
    for (const change of [{ action: 'pause', value: 'jardin', isOn: true }, { action: 'remove', value: 'jardin' }, { action: 'primary', value: 'jardin', keepOld: false }, { action: 'family', value: 'off' }]) {
      const named = { family: 'foyer', primary: 'atelier' }[change.action] ?? 'jardin';
      for (const live of [true, false]) {
        const said = (t) => questionOf(change, known([vault(), garden, { ...home, role: 'secondary' }], { isLive: live }), t).lines.at(-1);
        assert.match(said(en), new RegExp(`^In a session .*“use only the vault ${named}” .*you can go on.*end that session first`), change.action);
        assert.match(said(fr), new RegExp(`^Dans une session .*« n’utilise que le vault ${named} » .*tu peux continuer.*termine d’abord cette session`), change.action);
      }
    }
    assert.deepEqual(lost({ action: 'primary', value: 'jardin', keepOld: true }), []);
    assert.equal(isOffered({ action: 'reach', value: 'primary' }, { project: known([vault({ isUnlisted: true }), garden]), controls: may }), false);
    const withHome = (live, exclusive, tab_) => JSON.stringify(show({ project: known([vault({ exclusive }), { ...home, role: 'secondary' }], { isLive: live }), controls: { ...may, family: 'ready' } }, { tab: tab_ }).screen);
    for (const [exclusive, inForce, saved] of [[true, /ne le consulte pas/, /déjà ouvert peut encore l’atteindre/], [false, /a accès au vault familial/, /si rien d’autre ne l’en empêche/]]) {
      assert.match(withHome(true, exclusive, 'workspace'), inForce);
      assert.match(withHome(false, exclusive, 'workspace'), saved);
      assert.doesNotMatch(withHome(false, exclusive, 'workspace'), inForce);
    }
    assert.doesNotMatch(withHome(false, true, 'family'), /ne le consulte pas/);
    assert.deepEqual([true, false].map((live) => /hors de portée/.test(at(live, { tab: 'secondary' }))), [true, false]);
  });

  test('Workspace: the family vault on, but paused or out of reach, is not said to be read', () => {
    const said = (more, main = {}) => textIn(show({ project: known([vault(main), vault({ name: 'foyer', family: true, ...more })], { isLive: true }), controls: { ...controls, family: 'ready' } }, { tab: 'workspace' }).screen);
    assert.match(said({ role: 'secondary' }), /a accès au vault familial/);
    for (const [text, project] of [[/est en pause/, [{ role: 'secondary', paused: true }]], [/limité à son vault principal/, [{ role: 'secondary' }, { exclusive: true }]]]) {
      assert.match(said(...project), text);
      assert.doesNotMatch(said(...project), /a accès au vault familial/);
      assert.match(said(...project), /activé dans ce workspace/);
    }
  });

  test('Workspace: turned off, held elsewhere, or beside a primary that is not shown, the family vault is not said to be read', () => {
    const said = (more, project = {}, main = [vault()]) => textIn(show({ project: known([...main, vault({ name: 'foyer', role: null, family: true, ...more })], { isLive: true, ...project }), controls: { ...controls, family: 'ready' } }, { tab: 'workspace' }).screen);
    for (const held of [said({ state: 'disabled' }), said({ state: 'incomplete' }), said({}, { lockedTo: 'autre' }), said({}, { lockedHidden: true }), said({ isUnlisted: true })]) assert.match(held, /ne peut pas le consulter pour l’instant/);
    assert.match(said({}, { primaryAbsence: 'hidden' }, []), /il est possible que l’assistant soit limité/);
    for (const on of [said({}), said({}, { lockedTo: 'foyer' }), said({}, { primaryAbsence: 'none' }, []), said({ state: 'closed' })]) assert.match(on, /a accès au vault familial/);
  });

  test('Family: the files of a vault that is not asked for any are not said to be on their way', () => {
    const family = (more, others = {}) => JSON.stringify(show({ project: known([vault(), vault({ name: 'foyer', role: 'secondary', family: true, ...more })]), others, controls: { ...controls, family: 'ready' } }, { tab: 'family' }).screen.recent);
    const found = { foyer: { status: 'found', files: [{ path: 'wiki/a.md', at: at(2026, 11, 28, 11, 0) }] } };
    assert.match(family({}), /Lecture des derniers fichiers/);
    for (const [more, why] of [[{ paused: true }, /est en pause/], [{ state: 'disabled' }, /ne peut pas le consulter/]]) {
      assert.match(family(more), why);
      assert.doesNotMatch(family(more), /Lecture des derniers fichiers/);
    }
    assert.doesNotMatch(family({ paused: true }, found), /a\.md/);
    assert.match(family({ state: 'disabled' }, found), /a\.md/);
  });

  test('a right is said to wait for the access, wherever the vault is not reached for sure', () => {
    const waits = (more, project = {}, main = [vault()]) => {
      const { rights } = show({ project: known([...main, vault({ name: 'foyer', role: 'secondary', family: true, writeTier: 'writable', ...more })], project), controls: { ...controls, family: 'ready' } }, { tab: 'family' }).screen;
      assert.equal(rights.what.includes('seulement quand il a accès'), rights.tip.includes('seulement quand il a accès'));
      return rights.what.includes('seulement quand il a accès');
    };
    // Unfolded, each choice says it too, and so does the question on a wider one.
    const kept = known([vault(), vault({ name: 'jardin', role: 'secondary', writeTier: 'locked', paused: true }), vault({ name: 'cave', role: 'secondary', writeTier: 'locked' })]);
    const wider = (name) => questionOf({ action: 'rights', value: 'writable', vault: name }, kept, fr, { controls }).lines.join(' ').includes('seulement quand il a accès');
    const unfolded = (name) => tileOf(screenOf('secondary', { page: 'rights', vault: name }, {}, { project: kept }), name).rights.tiers.map((r) => r.what.includes('seulement quand il a accès'));
    assert.deepEqual([wider('jardin'), wider('cave')], [true, false]);
    assert.deepEqual([unfolded('jardin'), unfolded('cave')], [[true, true, true], [false, false, false]]);
    assert.deepEqual([waits({}), waits({ state: 'closed' }), waits({}, { lockedTo: 'foyer' })], [false, false, false]);
    assert.deepEqual([waits({ paused: true }), waits({ state: 'disabled' }), waits({ isUnlisted: true }), waits({}, { lockedTo: 'autre' }), waits({}, {}, [vault({ exclusive: true })]), waits({ role: null }, { primaryAbsence: 'hidden' }, [])], [true, true, true, true, true, true]);
    assert.match(tileOf(screenOf('secondary', {}, {}, { project: known([vault(), vault({ name: 'jardin', role: 'secondary', paused: true })]) }), 'jardin').rights.what, /seulement quand il a accès/);
  });

  test('a yes that opens an access says that a lock of the session comes first', () => {
    const held = (change, project, more = {}) => JSON.stringify(questionOf(change, known([vault(), vault({ name: 'jardin', role: 'secondary', paused: true })], project), fr, { controls: { ...controls, ...more } }));
    for (const change of [{ action: 'pause', value: 'jardin', isOn: false }, { action: 'add', value: 'cave' }, { action: 'family', value: 'on' }]) {
      assert.match(held(change, { lockedTo: 'autre' }), /Un verrou limite/, change.action);
      assert.doesNotMatch(held(change, {}), /Un verrou limite/, change.action);
    }
  });

  test('a first primary chosen under a session lock: the question says that the lock comes first', () => {
    const lines = (project) => questionOf({ action: 'primary', value: 'cave' }, known([], { primaryAbsence: 'none', ...project }), fr, { controls }).lines;
    assert.match(lines({ lockedTo: 'autre' })[0], /Un verrou limite/);
    for (const project of [{}, { lockedTo: 'cave' }]) assert.doesNotMatch(lines(project).join(' '), /Un verrou limite/);
  });

  test('the time of a check is said of the vaults it asked, and a paused one offers none', () => {
    const family = (more) => show({ project: known([vault(), vault({ name: 'foyer', role: 'secondary', family: true, ...more })]), controls: { ...controls, family: 'ready' }, checkedAt: at(2026, 11, 28, 11, 30) }, { tab: 'family' }).screen;
    const canCheck = (screen) => screen.acts.some((a) => a.do.read === 'states');
    const paused = family({ state: 'not-checked', paused: true });
    assert.doesNotMatch(textIn(paused), /État vérifié/);
    assert.equal(canCheck(paused), false);
    assert.doesNotMatch(textIn(family({ state: 'not-checked' })), /État vérifié/);
    const asked = family({ state: 'open', isAsked: true });
    assert.match(textIn(asked), /État vérifié le 28\/12 11:30/);
    assert.equal(canCheck(asked), true);
  });

  test('Secondary: the closed ones are opened together only where the application can, and one on its way is said to be', () => {
    const together = (more) => acts(screenOf('secondary', {}, { openable: ['verrou', 'cave'], ...more })).find((a) => a.do.open);
    assert.equal(together({ canOpenAll: true, openable: ['verrou'] }), undefined);
    assert.equal(together({}), undefined);
    assert.equal(together({ canOpenAll: true }).label, 'Ouvrir les 2 vaults fermés');
    assert.equal(together({ canOpenAll: true, isOpening: ['cave'] }), undefined);
    // Which one is the family's is not known: it could be one of them.
    assert.equal(together({ canOpenAll: true, isFamilyUnread: true }), undefined);
    assert.match(JSON.stringify(tileOf(screenOf('secondary', {}, { isOpening: ['cave'] }), 'cave').lines), /Ouverture en cours/);
    const timed = (isAsked) => textIn(screenOf('secondary', {}, {}, { checkedAt: at(2026, 11, 28, 11, 30), project: known([vault(), vault({ name: 'jardin', role: 'secondary', isAsked })]) }));
    assert.match(timed(true), /État vérifié le 28\/12 11:30/);
    assert.doesNotMatch(timed(false), /État vérifié/);
    const checking = screenOf('secondary', { isChecking: true });
    assert.deepEqual([checking.isBusy, checking.notice.text], [true, 'Vérification en cours…']);
  });

  test('the server\'s memory: a figure only where there is one, and no empty bar', () => {
    const said = (used, low = false) => memoryOf({ status: 'measured', totalBytes: 8 * 1024 ** 3, usedBytes: used * 1024 ** 3, availableBytes: 0, low });
    const meter = (memory) => screenOf('secondary', {}, {}, { memory }).blocks.find((b) => b.type === 'meter');
    assert.deepEqual([meter(said(5)).label, meter(said(5)).percent, meter(said(5)).lines.length], ['5 Go utilisés sur 8', 63, 1]);
    assert.match(meter(said(7, true)).lines[1], /Bientôt pleine/);
    const small = memoryOf({ status: 'measured', totalBytes: 1.25 * 1024 ** 3, usedBytes: 0.75 * 1024 ** 3, low: false });
    assert.equal(meter(small).percent, 60, 'the bytes, not the rounded figures');
    assert.deepEqual([meter(memoryOf({ status: 'not-measured' })).percent, meter(memoryOf({ status: 'not-measured' })).label], [null, 'non mesurée']);
    for (const status of ['not-allowed', 'not-configured', 'refused']) assert.equal(meter(memoryOf({ status })), undefined);
  });

  const COUPLE = [{ name: 'Zinc', kind: 'local' }, { name: 'libre', kind: 'local' }, { name: 'normes', kind: 'remote', isReadOnly: true }];
  const transferOf = (screen) => screen.blocks.find((b) => b.type === 'transfer');

  test('the three pages of the tab are in sight on each of them, the one shown told, and under no question', () => {
    const parts = (doing) => screenOf('secondary', doing).parts.map((p) => [p.id, p.isChosen]);
    assert.deepEqual([{}, { page: 'link' }, { page: 'access' }].map((doing) => parts(doing).filter(([, isChosen]) => isChosen).map(([id]) => id)), [['vaults'], ['link'], ['access']]);
    assert.deepEqual(parts({}).map(([id]) => id), ['vaults', 'link', 'access']);
    assert.match(screenOf('secondary').parts[0].label, /5/);
    // The one shown leads nowhere: pressed again, it would drop what is ticked and searched for.
    assert.deepEqual(screenOf('secondary', { page: 'link' }).parts.map((p) => p.do), [{ show: {} }, null, { show: { page: 'access' } }]);
    assert.deepEqual(parts({ page: 'link', asking: { action: 'remove', value: 'jardin' } }), []);
    assert.deepEqual(screenOf('secondary', {}, {}, { controls: null }).parts, []);
  });

  test('Add or remove: two lists, an arrow each way, and what is ticked and in sight goes at once', () => {
    const link = (doing = {}, more = {}, facts = {}) => transferOf(screenOf('secondary', { page: 'link', ...doing }, { candidates: COUPLE, ...more }, facts));
    const { left, right, acts: arrows, find } = link({ picks: { left: ['normes'], right: ['pause'] } });
    assert.deepEqual([left.rows.map((r) => r.name), right.rows.map((r) => r.name)], [['libre', 'normes', 'Zinc'], ['jardin', 'verrou', 'cave', 'pause', 'loin']]);
    assert.deepEqual([left, right].map((s) => s.rows.filter((r) => r.isPicked).map((r) => r.name)), [['normes'], ['pause']]);
    assert.deepEqual([left.rows[0].do, right.rows[0].do], [{ tick: 'libre', side: 'left' }, { tick: 'jardin', side: 'right' }]);
    assert.deepEqual(arrows.map((a) => [a.id, a.do, a.look, a.sign, a.stacked]), [['move-right', { move: 'left' }, 'main', '→', '↓'], ['move-left', { move: 'right' }, 'main', '←', '↑']]);
    assert.deepEqual(link().acts.map((a) => a.look), ['plain', 'plain']);
    assert.equal(find.value, '');
    const given = { project, controls: { ...controls, candidates: COUPLE } };
    const doing = { picks: { left: ['Zinc', 'libre', 'parti'], right: ['jardin'] } };
    assert.deepEqual(movedBy('left', given, doing), { action: 'add', value: 'libre', more: ['Zinc'] });
    assert.deepEqual(movedBy('right', given, doing), { action: 'remove', value: 'jardin' });
    // Ticked, then hidden by the search: it stays, and does not go unseen.
    assert.deepEqual(movedBy('left', given, { ...doing, find: ' zINC ' }), { action: 'add', value: 'Zinc' });
    assert.deepEqual([movedBy('left', given, { ...doing, find: 'normes' }), movedBy('left', given, {})], [null, null]);
    assert.deepEqual(link({ find: 'nor' }).left.rows.map((r) => r.name), ['normes']);
    assert.equal(link({ find: 'nor' }).right.rows.length, 5);
    assert.match(link({ find: 'aucun de ce nom' }).left.empty, /./);
    // None that could be ticked on either side: no arrow, no word of how to use it. A search that hides them all changes nothing.
    assert.equal(link({ find: 'aucun de ce nom' }).acts.length, 2);
    assert.equal(link({}, { candidates: [] }).acts.length, 2);
    // One whose link is not changed from here: no box, and it is said; it is no choice for the primary either.
    const settled = link({}, { settled: ['jardin'] }).right.rows;
    assert.deepEqual([settled.find((r) => r.name === 'jardin').do, /ne se change pas d’ici/.test(settled.find((r) => r.name === 'jardin').note), settled.filter((r) => /d’ici/.test(r.note)).length], [null, true, 1]);
    assert.deepEqual([primaryChoices(project).includes('jardin'), primaryChoices(project, { settled: ['jardin'] }).includes('jardin')], [true, false]);
    assert.deepEqual(['remove', 'pause'].map((action) => isOffered({ action, value: 'jardin', ...(action === 'pause' ? { isOn: true } : {}) }, { project, controls: { ...controls, settled: ['jardin'] } })), [false, true]);
    assert.equal(isOffered({ action: 'primary', value: 'jardin', keepOld: true }, { project, controls: { ...controls, settled: ['jardin'] } }), false);
    const hidden = show({ project: known([vault()]), controls }, { tab: 'secondary', doing: { page: 'link', find: 'aucun de ce nom' } }).screen.blocks.find((b) => b.type === 'transfer');
    assert.deepEqual([hidden.left.rows.length, hidden.right.rows.length, hidden.acts.length], [0, 0, 2]);
    const bare = show({ project: known([vault()]), controls: { ...controls, candidates: null } }, { tab: 'secondary', doing: { page: 'link' } }).screen.blocks.find((b) => b.type === 'transfer');
    assert.deepEqual([bare.acts, bare.hint, bare.hintStacked], [[], null, null]);
    // The names of the others are not told without being allowed.
    assert.match(link({}, { candidates: null }).left.empty, /allow-linking/);
    assert.equal(link({}, { candidates: null }).find, null);
    assert.match(link({}, { candidates: [] }).left.empty, /Aucun autre vault à ajouter/);
    assert.equal(link({}, { links: false }), undefined);
    // Neither the family's vault nor the rights kept for the whole computer are known: said, and not as « none left ».
    for (const lack of ['isFamilyUnread', 'isFixedUnread']) assert.match(link({}, { candidates: [], [lack]: true }).left.empty, /pas encore lus/);
    const unsure = link({}, { candidates: [], isFamilyUnread: true });
    assert.equal(unsure.left.title, 'Vaults disponibles');
    // Any of the linked ones could be the family's: none is taken away either.
    assert.deepEqual([unsure.right.rows.filter((r) => r.do).length, unsure.acts, unsure.hint, /ni retiré/.test(unsure.left.empty)], [0, [], null, true]);
    // Two names are never read as two others, whatever they hold.
    const asks = (value, more) => questionOf({ action: 'add', value, more }, project, fr, { controls }).lines[0];
    assert.equal(asks('A', ['B']), '« A », « B »');
    assert.notEqual(asks('A', ['B », « C']), asks('A », « B', ['C']));
    assert.notEqual(asks('A\\', ['B']), asks('A', ['\\B']));
    // What it tells to press is there, with no vault linked yet: where one press reads them again.
    const alone = { ...project, vaults: project.vaults.filter((v) => v.role === 'primary') };
    const acts = (more) => memoryView({ project: alone, controls: { ...controls, ...more } }, { t: fr, now: NOW, tab: 'secondary', doing: {} }).screen.acts.map((a) => a.id);
    assert.deepEqual([acts({ canOpenAll: true, isFamilyUnread: true }), acts({ canOpenAll: true, isFixedUnread: true }), acts({ canOpenAll: true })], [['check'], ['check'], []]);
    // More than one change may carry: the first ones, counted by the question; the server takes as many.
    const crowd = { project, controls: { ...controls, candidates: Array.from({ length: 230 }, (_, i) => ({ name: `lot-${1000 + i}`, kind: 'local' })) } };
    const most = movedBy('left', crowd, { picks: { left: crowd.controls.candidates.map((v) => v.name) } });
    assert.deepEqual([most.more.length, isOffered(most, crowd), checkChange(most)], [MORE_MOST, true, most]);
    // A name that another could be drawn like, or that an application would refuse for its length, is not moved with others.
    for (const odd of ['bleu\u2028ciel', 'n'.repeat(201), 'bleu  ciel', ' bleu', 'bleu ', 'bleu\u00a0ciel', 'bl\u200beu', 'bleu\u2060', 'bleu\u00ad', 'bleu\ufe0f', 'bleu\u2800', 'ble\u0301', 'A😀\ufe0f', 'A😀\u200d😀']) {
      const facts = { project, controls: { ...controls, candidates: [{ name: 'libre', kind: 'local' }, { name: odd, kind: 'remote' }, { name: 'n'.repeat(200), kind: 'remote' }, { name: '❤️ santé', kind: 'local' }, { name: '👩🏽‍🌾 ferme', kind: 'local' }] } };
      const can = (...more) => isOffered({ action: 'add', value: 'libre', more }, facts);
      assert.deepEqual(['❤️ santé', '👩🏽‍🌾 ferme'].map((name) => isOffered({ action: 'add', value: name }, facts)), [true, true]);
      assert.deepEqual([can(odd), can('n'.repeat(200)), isOffered({ action: 'add', value: odd }, facts)], [false, true, false]);
      assert.equal(isOffered({ action: 'remove', value: odd }, { ...facts, project: known([vault(), vault({ name: odd, role: 'secondary' })]) }), false);
      assert.equal(movedBy('left', facts, { picks: { left: ['libre', odd] } }).more, undefined);
      assert.match(textIn(memoryView(facts, { t: fr, now: NOW, tab: 'secondary', doing: { page: 'link' } }).screen) + JSON.stringify(memoryView(facts, { t: fr, now: NOW, tab: 'secondary', doing: { page: 'link' } }).screen), /nom à changer dans le routeur/);
      const everywhere = { project, controls: { ...controls, openVaults: { isAll: false, vaults: [{ name: odd, isOpen: false, isKnown: true }] } } };
      assert.equal(isOffered({ action: 'open-vault', value: odd, isOn: true }, everywhere), false);
    }
    assert.equal(isOffered({ ...most, more: [...most.more, 'lot-1229'] }, crowd), false);
    // A saved limit holds them all: nothing to tick, no arrow.
    const held = link({}, {}, { project: known([vault(), linked('jardin')], { isLimitSaved: true }) });
    assert.deepEqual([held.acts, held.hint, [...held.left.rows, ...held.right.rows].filter((r) => r.do)], [[], null, []]);
    for (const status of ['not-allowed', 'unreadable']) assert.equal(acts(screenOf('secondary', { page: 'link' }, {}, { controls: { status } })).length, 0);
  });

  test('an arrow with nothing ticked on its side says what to do', () => {
    const said = ['left', 'right'].map((lack) => screenOf('secondary', { page: 'link', lack }).notice.text);
    assert.match(said[0], /parmi les vaults disponibles/);
    assert.match(said[1], /parmi les vaults secondaires/);
  });

  test('what is ticked: pressed twice it is not, and once moved it is no more', () => {
    const two = ticked(ticked(undefined, 'left', 'a'), 'left', 'b');
    assert.deepEqual([two, ticked(two, 'left', 'a'), ticked(two, 'right', 'a')], [{ left: ['a', 'b'] }, { left: ['b'] }, { left: ['a', 'b'], right: ['a'] }]);
    assert.deepEqual(leftTicked({ left: ['a', 'b', 'c'], right: ['a'] }, { action: 'add', value: 'a', more: ['c'] }), { left: ['b'], right: ['a'] });
    assert.deepEqual(leftTicked(two, { action: 'search', value: 'ask' }), two);
  });

  test('several at once: offered only if each is, named in one question, with the right of each', () => {
    const given = { project, controls: { ...controls, candidates: COUPLE.map((v) => ({ ...v })) } };
    const can = (change) => isOffered(change, given);
    assert.equal(can({ action: 'add', value: 'libre', more: ['normes'] }), true);
    for (const bad of [{ action: 'add', value: 'libre', more: ['libre'] }, { action: 'add', value: 'libre', more: ['jardin'] }, { action: 'add', value: 'libre', more: [] },
      { action: 'remove', value: 'jardin', more: ['libre'] }, { action: 'open', value: 'verrou', more: ['cave'] }]) assert.equal(can(bad), false, JSON.stringify(bad));
    const lines = (change, words = fr, more = project) => { const q = questionOf(change, more, words, { controls: given.controls, isShared: true }); return [q.title, ...q.lines].join('\n'); };
    for (const words of [en, fr]) for (const change of [{ action: 'add', value: 'libre', more: ['normes'] }, { action: 'add', value: 'normes', more: ['autre'] }, { action: 'remove', value: 'jardin', more: ['cave'] }]) assert.doesNotMatch(lines(change, words), /memory\.|\{/);
    const mixed = lines({ action: 'add', value: 'libre', more: ['normes'] });
    assert.match(mixed, /Lier ces 2 vaults/);
    assert.match(mixed, /« libre », « normes »/);
    assert.match(mixed, /Exception, en lecture seule : « normes »/);
    assert.doesNotMatch(lines({ action: 'add', value: 'libre', more: ['Zinc'] }), /lecture seule/);
    const gone = lines({ action: 'remove', value: 'jardin', more: ['cave'] });
    assert.match(gone, /Retirer ces 2 vaults/);
    assert.match(gone, /« jardin », « cave »/);
    assert.match(gone, /commande lock/);
    assert.match(lines({ action: 'remove', value: 'cave', more: ['jardin'] }, fr, known(project.vaults, { isLive: true, lockedTo: 'jardin' })), /limité à « jardin »/);
    // What a limit or a lock holds back is said for several as for one.
    const pair = { action: 'add', value: 'normes', more: ['Zinc'] };
    assert.match(lines(pair, fr, known([vault({ exclusive: true }), linked('jardin')])), /limité à son vault principal/);
    assert.match(lines(pair, fr, known(project.vaults, { lockedTo: 'atelier' })), /verrou limite/);
    given.controls.candidates[0].isReadOnly = true;
    assert.match(lines(pair), /jamais y écrire/);
    assert.doesNotMatch(lines(pair), /Exception|demandera ton accord/);
  });

  test('Access and search: how far the assistant reaches, and how far it may search, on one page', () => {
    const screen = screenOf('secondary', { page: 'access' });
    const [reach, search] = all(screen.blocks).filter((b) => b.type === 'choice');
    assert.deepEqual(reach.options.map((o) => [o.id, o.isChosen]), [['linked', true], ['primary', false]]);
    assert.deepEqual(search.options.map((o) => [o.id, o.isChosen, Boolean(o.do)]), [['auto', false, true], ['ask', true, false], ['never', false, true]]);
    assert.equal(all(screenOf('secondary', { page: 'access' }, { links: false }).blocks).filter((b) => b.type !== 'text').length, 0);
    for (const status of ['not-allowed', 'unreadable']) assert.equal(acts(screenOf('secondary', { page: 'access' }, {}, { controls: { status } })).length, 0);
  });

  test('each vault has its own conventions, and its own question', () => {
    const conventions = { status: 'found', guides: '', items: [{ id: 'source-type', isOn: false }] };
    const screen = screenOf('secondary', { page: 'conventions', vault: 'jardin' }, {}, { conventions });
    assert.deepEqual([screen.kind, screen.name, screen.page.vault, screen.badge], ['vault', 'jardin', 'jardin', 'secondaire']);
    const change = { action: 'convention', value: 'source-type', isOn: true, vault: 'jardin' };
    assert.ok(screen.page.cards.cards[1].turn);
    // Asked elsewhere than on that page: alone there. On it, in its own card, which its page of cards holds.
    assert.match(screenOf('secondary', { asking: change }, {}, { conventions }).page.title, /« jardin »/);
    const { page } = screenOf('secondary', { page: 'conventions', vault: 'jardin', asking: change }, {}, { conventions });
    assert.deepEqual([page.kind, page.cards.cards.map((c) => c.question?.title.includes('« jardin »') ?? null)], ['conventions', [null, true]]);
    assert.ok(isOffered(change, { project, controls, conventions }));
    for (const name of ['pause', 'verrou', 'inconnu']) assert.ok(!isOffered({ ...change, vault: name }, { project, controls, conventions }), name);
  });

  test('a question is alone on its screen, and says what it gives', () => {
    const asked_ = (change, more = {}) => screenOf(change.action.startsWith('family') ? 'family' : 'secondary', { asking: change }, more).question;
    for (const [change, said] of [
      [{ action: 'add', value: 'libre' }, /ton accord à chaque fois/], [{ action: 'remove', value: 'jardin' }, /ses notes ne sont pas effacés/],
      [{ action: 'pause', value: 'pause', isOn: false }, /La pause sera levée/], [{ action: 'search', value: 'auto' }, /chercher seul/],
      [{ action: 'rights', value: 'writable', vault: 'jardin' }, /sans te demander/],
    ]) {
      const question = asked_(change);
      assert.match(question.lines.join(' '), said);
      assert.equal(screenOf('secondary', { asking: change }).items.length, 0);
    }
    const inForce = { ...project, isLive: true };
    const q = (change, given = controls, here = inForce) => { questionOf(change, here, en, { controls: given, isShared: true }); return questionOf(change, here, fr, { controls: given, isShared: true }); };
    assert.equal(q({ action: 'add', value: 'libre' }).lines.length, 2);
    const readOnly = { ...controls, candidates: [{ name: 'libre', kind: 'local', isReadOnly: true }] };
    assert.match(q({ action: 'add', value: 'libre' }, readOnly).lines[0], /jamais y écrire/);
    const kept = known([vault({ exclusive: true }), linked('pause', { paused: true })], { isLive: true });
    assert.match(q({ action: 'add', value: 'libre' }, controls, kept).lines[0], /limité à son vault principal/);
    assert.match(q({ action: 'pause', value: 'pause', isOn: false }, controls, kept).lines[0], /limité à son vault principal/);
    assert.match(q({ action: 'remove', value: 'jardin' }).lines[1], /y écrire sans te demander/);
    assert.match(q({ action: 'remove', value: 'jardin' }).lines[0], /copie de travail Git .* perdra aussi ce lien/);
    assert.match(q({ action: 'primary', value: 'jardin' }).lines.at(-2), /y écrire sans te demander/);
    assert.doesNotMatch(q({ action: 'primary', value: 'jardin', keepOld: true }).lines.join(' '), /y écrire sans te demander/);
    assert.match(q({ action: 'remove', value: 'pause' }, controls, kept).lines[1], /limité à son vault principal/);
    assert.match(q({ action: 'family', value: 'on' }, controls, kept).lines[0], /limité à son vault principal/);
    assert.match(q({ action: 'family', value: 'on' }, { ...controls, isFamilyOff: true }).lines[1], /coupée pour tout l’ordinateur/);
    assert.equal(q({ action: 'family', value: 'on' }).lines.length, 1);
    assert.ok(q({ action: 'reach', value: 'linked' }));
    assert.ok(q({ action: 'search', value: 'ask' }, { ...controls, search: 'never' }));
    assert.ok(q({ action: 'search', value: 'ask' }, null), 'not known: asked');
    assert.ok(q({ action: 'family', value: 'on' }));
    assert.equal(q({ action: 'family-vault', value: 'libre' }, { ...controls, familyName: 'foyer' }).lines.length, 7);
    assert.match(q({ action: 'family-vault', value: 'libre' }, { ...controls, familyName: 'foyer' }).lines[5], /« foyer » redeviendra un vault ordinaire/);
    assert.deepEqual(q({ action: 'family-vault', value: 'libre' }, { ...controls, familyName: null }).lines.map((l) => /redonner|ordinaire|repasse/.test(l)), [false, false, false, false, true]);
    assert.match(q({ action: 'family-vault', value: 'libre' }).lines[1], /ne donne accès à personne d’autre/);
    // It leaves the vaults open to all for good: said where one is, since it may be this one under another name.
    for (const isOpen of [true, false]) {
      // Where every vault is reached without that list, it will be reached again with the next choice: said too.
      for (const isAll of [true, false]) {
        const lines = q({ action: 'family-vault', value: 'libre' }, { ...controls, openVaults: { isAll, vaults: [{ name: 'verger', isOpen, isKnown: true }] } }).lines.join(' ');
        assert.deepEqual([/ne l’y remettra pas/.test(lines), /redeviendra donc accessible depuis chaque workspace, sauf là où il est en pause/.test(lines)], [isOpen, isAll]);
        assert.doesNotMatch(lines, /partout/);
      }
    }
    // The one that was and the one that will be, even where they are drawn the same way.
    for (const words of [fr, en]) {
      const near = questionOf({ action: 'family-vault', value: 'nord ouest' }, kept, words, { controls: { ...controls, familyName: 'nord\touest' } });
      assert.match(near.title, /nord ouest/);
      const former = near.lines.filter((l) => l.includes('nord\\u{9}ouest'));
      assert.equal(former.length, 1);
      assert.doesNotMatch(former[0], /nord ouest/);
    }
    // What tests/panel-project-launch.test.mjs measures: the first vault chosen again brings no authorization back.
    assert.match(q({ action: 'family-vault', value: 'libre' }, { ...controls, familyName: 'foyer' }).lines.join(' '), /ne les ramènera pas/);
    // Chosen and turned on here, or chosen only: the two are said, and what stands in the way of the first.
    const chosen = { action: 'family-vault', value: 'libre' };
    assert.deepEqual([q(chosen).yes, q(chosen).other], ['Le choisir et l’activer ici', 'Le choisir sans l’activer ici']);
    assert.deepEqual([agreedTo(chosen, false), agreedTo(chosen, true), agreedTo({ action: 'add', value: 'libre' }, false)], [{ ...chosen, isActive: true }, chosen, { action: 'add', value: 'libre' }]);
    assert.match(q(chosen, controls, kept).lines[1], /limité à son vault principal/);
    // Paused as a secondary, it stays so: said, and lifted in its own tab.
    assert.match(q({ ...chosen, value: 'pause' }, controls, known([vault(), linked('pause', { paused: true })], { isLive: true })).lines[1], /en pause .* Reprendre/);
    assert.ok(!q(chosen).lines.some((l) => /en pause dans ce workspace/.test(l)));
    const home_ = (more) => known([vault(), vault({ name: 'foyer', role: 'secondary', family: true, ...more })]);
    const resumes = (more, given = controls) => screenOf('family', {}, given, { project: home_(more) }).acts.filter((a) => a.id === 'pause-foyer').map((a) => a.do.change);
    const limited = known([vault(), linked('pause', { paused: true })], { isLive: true, isLimitSaved: true });
    assert.match(q({ ...chosen, value: 'pause' }, controls, limited).lines[1], /en pause .* limite au vault principal/);
    const away = q({ ...chosen, value: 'pause' }, { ...controls, links: false }, known([vault(), linked('pause', { paused: true })], { isLive: true })).lines[1];
    assert.match(away, /ne se changent pas dans ce panneau/);
    assert.doesNotMatch(away, /Reprendre/);
    assert.match(q({ ...chosen, value: 'pause' }, { ...controls, links: false }, limited).lines[1], /ne se changent pas dans ce panneau/);
    // Where the links may not be named, what the family's script says of them.
    const unseen = q({ ...chosen, value: 'pause' }, { ...controls, links: false, familyVaults: [{ name: 'pause', isPaused: true }], isLimitUnseen: true }, { ...known([]), primaryAbsence: 'hidden' }).lines.join(' ');
    assert.match(unseen, /en pause dans ce workspace.*limité à son vault principal/);
    assert.doesNotMatch(q({ ...chosen, value: 'pause' }, { ...controls, familyVaults: [{ name: 'pause', isPaused: false }] }, known([vault(), linked('pause', { paused: true })], { isLive: true })).lines.join(' '), /en pause dans ce workspace/);
    // The links drawn are older than those the family was read on.
    assert.deepEqual([{}, { isFamilyAhead: true }].map((more) => isOffered(chosen, { project: known([vault()]), controls: { ...controls, familyVaults: [{ name: 'libre' }], ...more } })), [true, false]);
    // Its primary not shown here, or a limit saved: the press would be refused.
    const lifted = { action: 'pause', value: 'foyer', isOn: false };
    const paused = vault({ name: 'foyer', role: 'secondary', family: true, paused: true });
    assert.deepEqual([known([vault(), paused]), known([paused]), known([vault(), paused], { isLimitSaved: true })].map((here) => isOffered(lifted, { project: here, controls })), [true, false, false]);
    // Under a name another could be drawn as: nothing of it, and why; the primary is told by its place.
    for (const odd of ['nord\touest', 'n'.repeat(201)]) {
      const here = (more) => known([vault(), vault({ name: odd, role: 'secondary', paused: true, ...more })]);
      const can = (change, more) => isOffered(change, { project: here(more), controls });
      assert.deepEqual([can({ action: 'pause', value: odd, isOn: false }), can({ action: 'pause', value: odd, isOn: false }, { family: true }), can({ action: 'pause', value: odd, isOn: true }, { paused: false })], [false, false, false]);
      assert.equal(['locked', 'soft', 'writable'].some((value) => can({ action: 'rights', value, vault: odd }, { paused: false })), false);
      assert.match(JSON.stringify(screenOf('family', {}, {}, { project: here({ family: true }) })), /nom à changer dans le routeur/);
      assert.match(JSON.stringify(screenOf('secondary', {}, {}, { project: here() })), /nom à changer dans le routeur/);
      const main = known([vault({ name: odd, writeTier: 'soft' })]);
      assert.equal(isOffered({ action: 'rights', value: 'locked', vault: odd }, { project: main, controls }), true);
    }
    assert.deepEqual([resumes({ paused: true }), resumes({}), resumes({ paused: true }, { ...controls, links: false })], [[{ action: 'pause', value: 'foyer', isOn: false }], [], []]);
    // Limited to its primary, the project still reaches the primary itself.
    const itself = { ...chosen, value: kept.vaults[0].name };
    assert.ok(!q(itself, { ...controls, familyVaults: [{ name: itself.value }] }, kept).lines.some((l) => /limité à son vault principal/.test(l)));
    assert.ok(!q({ action: 'family', value: 'on' }, { ...controls, familyName: itself.value }, kept).lines.some((l) => /limité à son vault principal/.test(l)));
    // Two names that would read as one: the odd one is said, never offered.
    const twins = { ...controls, familyVaults: ['A B', 'A\tB'].map((name) => ({ name, kind: 'local', isSilent: false })) };
    assert.deepEqual(['A B', 'A\tB'].map((value) => isOffered({ action: 'family-vault', value }, { project: inForce, controls: twins })), [true, false]);
    const shownTwins = JSON.stringify(screenOf('family', {}, { ...twins, family: 'none', familyName: null }));
    assert.equal(shownTwins.includes('A\\tB'), false);
    assert.match(shownTwins, /A B : nom à changer dans le routeur/);
    // Said of a switch somebody turned off, not of one nobody needed yet.
    assert.deepEqual([{ familyName: 'foyer', isFamilyOff: true }, { familyName: null, isFamilyOff: true }, { familyName: 'foyer' }].map((more) => q(chosen, { ...controls, ...more }).lines.some((l) => /coupée pour tout l’ordinateur/.test(l))), [true, false, false]);
    assert.match(q({ action: 'hook', value: 'wiki-autocommit', isOn: true }).title, /Garder les anciennes versions des notes/);
    for (const t of [fr, en]) {
      const lines = (value, isOn) => questionOf({ action: 'hook', value, isOn }, project, t, controls).lines;
      const [scope, kept, what] = ['hookScope', 'hookKept', 'hookWhat'].map((id) => t(`memory.ask.${id}`));
      // What others will read is said before the yes, and that the notes stay before the no.
      for (const id of ['session-auto-journal', 'wiki-autocommit', 'wiki-query-first-nudge']) assert.ok(lines(id, true).includes(t(`hook.${id}.warning`)), id);
      assert.deepEqual([lines('session-auto-journal', true).includes(what), lines('session-auto-journal', false).includes(kept), lines('session-auto-journal', false).includes(t('hook.session-auto-journal.warning'))], [true, true, false]);
      assert.deepEqual([true, false].map((isOn) => lines('vault-link-linter', isOn)), [[t('hook.vault-link-linter'), scope], [t('hook.vault-link-linter'), scope]]);
      assert.deepEqual([true, false].map((isOn) => questionOf({ action: 'hook', value: 'vault-link-linter', isOn }, project, t, controls).yes), [t('memory.card.turnOn'), t('memory.card.turnOff')]);
    }
    for (const change of [{ action: 'reach', value: 'primary' }, { action: 'search', value: 'never' }, { action: 'count', value: 'primary:5' }, { action: 'family-tab', value: 'hidden' }, { action: 'open', value: 'cave' }]) {
      assert.equal(q(change), null, JSON.stringify(change));
    }
  });

  const home = vault({ name: 'foyer', role: null, family: true });
  const withHome = known([vault(), home]);
  const filed = lately('wiki/People/Camille/a.md', 'wiki/People/Louis/b.md', 'wiki/Family/c.md', 'index.md');

  test('Family in use: its last files, narrowed to a folder without saying who the members are', () => {
    const facts = { project: withHome, others: { foyer: filed } };
    const screen = screenOf('family', {}, {}, facts);
    assert.deepEqual([screen.kind, screen.name, screen.badge, screen.recent.files.length], ['vault', 'foyer', 'Family', 4]);
    const chips = screen.blocks.find((b) => b.type === 'chips');
    assert.deepEqual(chips.options.map((o) => o.label), ['Tous', 'Commun', 'Camille', 'Louis', 'Non rangés']);
    const camille = screenOf('family', chips.options[2].do.show, {}, facts);
    assert.deepEqual(camille.recent.files.map((f) => f.path), ['wiki/People/Camille/a.md']);
    assert.equal(screenOf('family', { who: 'person:Absent' }, {}, facts).recent.files.length, 4, 'a folder that is gone narrows nothing');
    assert.match(textIn({ blocks: screen.blocks, items: [] }), /peut le lire en entier/);
    // One folder alone offers no choice.
    assert.ok(!screenOf('family', {}, {}, { project: withHome, others: { foyer: lately('index.md') } }).blocks.some((b) => b.type === 'chips'));
    assert.equal(show({ project: withHome, controls }).brain.drawing.family.name, 'Family');
  });

  test('Family not in use: one sentence where nothing may be said, and the steps where it may', () => {
    const neutral = screenOf('family');
    assert.match(neutral.lines[0], /n’est pas disponible ici/);
    assert.deepEqual(screenOf('family', {}, {}, { controls: null }), neutral);
    const ready = screenOf('family', {}, { family: 'ready', familyName: 'foyer', familyVaults: [{ name: 'foyer', kind: 'local', isSilent: false }] });
    assert.deepEqual(acts(ready).map((a) => a.id), ['family-here', 'family-change']);
    const vaults = [{ name: 'libre', kind: 'local', isSilent: false }, { name: 'loin', kind: 'remote', isSilent: false }, { name: 'muet', kind: 'local', isSilent: true }];
    const none = screenOf('family', { pick: 'loin' }, { family: 'none', familyVaults: vaults, familyName: null, hasGuides: true });
    assert.deepEqual([none.heading, none.back], ['Aucun vault familial pour l’instant', null]);
    assert.equal(acts(none).find((a) => a.id === 'family-use').do.change.value, 'loin');
    assert.match(textIn(none), /Pas accessibles pour l’instant : muet/);
    assert.match(textIn(none), /KivesHub, bientôt disponible/);
    const change = screenOf('family', { page: 'family-vault' }, { family: 'ready', familyVaults: [], familyName: 'foyer' });
    assert.equal(change.back.id, 'back');
    // None to choose is not none that answers.
    assert.match(textIn(change), /pas d’autre vault enregistré/);
    assert.match(textIn(screenOf('family', { page: 'family-vault' }, { family: 'ready', familyVaults: [{ name: 'foyer', kind: 'local', isSilent: false }, vaults[2]], familyName: 'foyer' })), /Aucun des vaults à choisir n’est accessible/);
    assert.ok(!acts(change).some((a) => a.id === 'family-use'));
    assert.ok(screenOf('family', { asking: { action: 'family-vault', value: 'libre' } }, { family: 'none', familyVaults: vaults }).question);
    // One that answers, held back by its name alone: not said to be silent.
    const oddOnly = textIn(screenOf('family', {}, { family: 'none', familyVaults: [{ name: 'a  b', kind: 'remote', isSilent: false }] }));
    assert.deepEqual([/Aucun des vaults à choisir n’est accessible/.test(oddOnly), /nom à changer dans le routeur/.test(oddOnly)], [false, true]);
  });

  test('its tab can be hidden while it is not in use, never once it is', () => {
    assert.deepEqual(tab('family', {}, { hidesFamily: true }).tabs.map((one) => one.id), ['main', 'secondary']);
    assert.equal(tab('family', {}, { hidesFamily: true }).tabs[0].isSelected, true);
    assert.equal(tab('main', {}, { hidesFamily: true }, { project: withHome }).tabs.length, 3);
    assert.ok(!isOffered({ action: 'family-tab', value: 'hidden' }, { project: withHome, controls }));
  });

  test('Workspace: the family vault, how many files, Claude\'s automations', () => {
    const blocksOf = (more = {}, facts = {}) => all(['workspace', 'hooks'].flatMap((id) => screenOf(id, {}, more, facts).blocks));
    const checks = (more, facts) => Object.fromEntries([...blocksOf(more, facts).filter((b) => b.type === 'check').map((b) => [b.id, [b.isOn, Boolean(b.do)]]),
      ...screenOf('hooks', {}, more, facts).cards.cards.map((c) => [c.id, [c.isOn, c.state, c.turn !== null]])]);
    const always = { 'hot-cache-load': [true, 'Toujours activé', false] };
    assert.deepEqual(checks(), { 'family-hide': [false, true], ...always, 'wiki-autocommit': [false, 'Désactivé', false], 'vault-link-linter': [true, fr('memory.card.everywhere'), false] });
    assert.deepEqual(checks({ family: 'ready', hooks: { ...controls.hooks, canChange: true } }),
      { 'family-on': [false, true], 'family-hide': [false, true], ...always, 'wiki-autocommit': [false, 'Désactivé', true], 'vault-link-linter': [true, fr('memory.card.everywhere'), false] });
    assert.match(JSON.stringify(blocksOf()), /ne tournent pas dans cette application/);
    // On for the whole computer is not « always »: it could be changed, elsewhere.
    assert.deepEqual(screenOf('hooks').cards.cards.filter((c) => c.isAlways).map((c) => c.id), ['hot-cache-load']);
    assert.match(screenOf('hooks').count, /2 sur 3 activés/);
    assert.ok(blocksOf({ family: 'none' }).some((b) => b.acts?.some((a) => a.id === 'family-choose')));
    // Its tab hidden, the press would lead nowhere.
    assert.ok(!blocksOf({ family: 'none', hidesFamily: true }).some((b) => b.acts?.some((a) => a.id === 'family-choose')));
    assert.ok(blocksOf({}, { project: withHome }).some((b) => b.acts?.some((a) => a.id === 'family-off')));
    assert.deepEqual(blocksOf().filter((b) => b.type === 'number').map((b) => [b.place, b.value]), [['primary', 30], ['secondary', 3], ['family', 30]]);
    assert.deepEqual(screenOf('workspace', {}, {}, { controls: { status: 'not-allowed' } }).blocks, []);
    for (const [status, said] of [['not-allowed', /./], ['unreadable', /./], ['reading', /./]]) assert.match(textIn(screenOf('hooks', {}, {}, { controls: { status } })), said);
    for (const [value, said] of [['primary:1', { place: 'primary', count: 1 }], ['family:100', { place: 'family', count: 100 }], ['family:101', null], ['primary:0', null], ['primary:007', null], ['x', null]]) {
      assert.deepEqual(countOf(value), said, value);
    }
    assert.equal(show({ project, controls: { ...controls, counts: { ...controls.counts, primary: 1 } }, recent: lately('a.md', 'b.md') }).screen.recent.files.length, 1);
  });

  test('Administration: done on the spot where there is a console, else where to do it; never a key asked for', () => {
    const here = tab('admin', {}, { hasConsole: true });
    assert.equal(here.workspace.isOpen, true);
    assert.deepEqual([here.tabs.length, here.pages.parts.map((p) => p.isChosen)], [0, [false, false, true]]);
    assert.deepEqual(acts(here.screen).map((a) => a.do.console ?? a.do.tab), ['open-vaults', 'create', 'register', 'unregister', 'general', 'vaults']);
    for (const given of [controls, null, { status: 'not-allowed' }]) {
      const there = screenOf('admin', {}, {}, { controls: given });
      assert.equal(acts(there).length, 0);
      assert.match(textIn(there), /ne demande jamais une adresse ou une clé/);
      assert.match(textIn(there), /npm run setup-vault/);
    }
  });

  test('the vaults open to all workspaces: chosen where there is a console; elsewhere, where it is done', () => {
    const open = { isAll: false, vaults: [{ name: 'verger', isOpen: false, isKnown: true }, { name: 'parti', isOpen: true, isKnown: false }] };
    const given = { hasConsole: true, openVaults: open };
    const screen = screenOf('open-vaults', {}, given);
    assert.deepEqual(screen.back.do, { tab: 'admin' });
    const [box] = screen.blocks.filter((b) => b.type === 'box');
    assert.deepEqual([box.count, box.blocks.map((b) => [b.label, b.isOn, b.do?.change.isOn, Boolean(b.what)])], ['1 sur 2 cochés', [['parti', true, false, true], ['verger', false, true, false]]]);
    assert.doesNotMatch(textIn(screen), /laisse chaque workspace atteindre tous/);
    assert.match(textIn(screenOf('open-vaults', {}, { ...given, openVaults: { ...open, isAll: true } })), /laisse chaque workspace atteindre tous/);
    const unread = screenOf('open-vaults', {}, { hasConsole: true, openVaults: null });
    assert.deepEqual([unread.blocks.some((b) => b.type === 'box'), /pas encore lus|n’ont pas pu|pas encore/.test(textIn(unread))], [false, true]);
    // Asked before one is opened; nothing to ask to close one, and one that left the router cannot be opened again.
    const can = (change, of = open) => isOffered({ action: 'open-vault', ...change }, { project, controls: { ...controls, openVaults: of } });
    assert.deepEqual([can({ value: 'verger', isOn: true }), can({ value: 'verger', isOn: false }), can({ value: 'parti', isOn: false }), can({ value: 'inconnu', isOn: true }), can({ value: 'verger', isOn: true }, null),
      can({ value: 'parti', isOn: true }, { ...open, vaults: [{ name: 'parti', isOpen: false, isKnown: false }] })], [true, false, true, false, false, false]);
    assert.ok(screenOf('open-vaults', { asking: { action: 'open-vault', value: 'verger', isOn: true } }, given).question);
    assert.equal(questionOf({ action: 'open-vault', value: 'parti', isOn: false }, project, fr, { controls: { ...controls, openVaults: open } }), null);
    // The page of the vaults the assistant reaches leads there.
    for (const [has, to] of [[true, 'open-vaults'], [undefined, 'admin']]) assert.equal(acts(screenOf('secondary', { page: 'access' }, { hasConsole: has })).find((a) => a.id === 'see-open-vaults').do.tab, to);
    // Two names drawn the same way may each be closed: written so that they are told apart.
    const twins = { isAll: false, vaults: ['a\tb', 'a\nb', 'a b', 'a  b', 'a\u200bb', 'a\\u{200b}b', 'caf\u00e9', 'cafe\u0301', '\u212b ', '\u00c5 '].map((name) => ({ name, isOpen: true, isKnown: true })) };
    const drawn = screenOf('open-vaults', {}, { hasConsole: true, openVaults: twins });
    const labels = twins.vaults.map((v) => { const at = (o) => (o && typeof o === 'object' ? (o.id === `open-vault-${v.name}` ? o.label : Object.values(o).map(at).find(Boolean)) : undefined); return at(drawn); });
    assert.deepEqual(labels.sort(), ['a b', 'a \\u{20}b', 'a\\u{200b}b', 'a\\u{9}b', 'a\\u{a}b', 'a\\u{5c}u{200b}b', 'caf\u00e9', 'cafe\\u{301}', '\\u{212b}\\u{20}', '\u00c5\\u{20}'].sort());
    assert.equal(new Set(labels.map((l) => l.normalize('NFKC'))).size, labels.length);
    assert.equal(screenOf('open-vaults').id, 'admin');
    assert.match(textIn(screenOf('admin')), /Ce choix se fait dans le panneau de Claude/);
  });

  test('while the settings are read again, what was there stays and nothing can be pressed', () => {
    for (const id of ['secondary', 'workspace']) {
      const screen = screenOf(id, {}, { status: 'reading' });
      assert.equal(screen.isBusy, true, id);
      assert.ok(screen.blocks.length > 0, id);
    }
  });

  test('a first primary is chosen where its names are known', () => {
    const screen = screenOf('main', { pick: 'verger' }, { candidates: [{ name: 'libre', kind: 'local' }, { name: 'verger', kind: 'local' }] }, { project: known([], { primaryAbsence: 'none' }) });
    assert.deepEqual(acts(screen)[0].do, { change: { action: 'primary', value: 'verger', keepOld: false } });
    assert.equal(questionOf({ action: 'primary', value: 'verger', keepOld: false }, known([], { primaryAbsence: 'none' }), fr).lines.length, 1);
  });

  test('how an opening, or a check, ended', () => {
    for (const ended of ['opening', 'unread']) assert.ok(screenOf('secondary', { ended }).notice.text);
  });
});

test('how a change ended is said first, also where a sentence takes the place of the tile', () => {
  const unread = { project: known([vault()]), controls: { status: 'allowed', isFamilyUnread: true, familyWhy: 'Configuration illisible' } };
  for (const [ended, detail] of [['done', null], ['failed', 'refus inventé']]) {
    const { screen } = show(unread, { tab: 'family', doing: { ended, detail } });
    assert.equal(screen.kind, 'message');
    assert.equal(screen.canRetry, true);
    assert.equal(screen.lines.length, 2);
    assert.ok(screen.lines[0].startsWith(fr(`memory.change.${ended}`)));
    assert.equal(screen.lines[0].includes('refus inventé'), ended === 'failed');
    assert.equal(screen.lines[1], 'Configuration illisible');
  }
  // Nothing was changed: the reason alone.
  assert.deepEqual(show(unread, { tab: 'family' }).screen.lines, ['Configuration illisible']);
  // The router does not answer any more, or no vault is the primary now.
  for (const project of [{ status: 'silent', label: 'projet-fictif' }, known([])]) {
    const { screen } = show({ project }, { doing: { ended: 'done' } });
    assert.equal(screen.kind, 'message');
    assert.equal(screen.lines[0], fr('memory.change.done'));
  }
});

test('the family’s book leads to its tab, or to the workspace while that tab is left out', () => {
  const book = (vaults, hidesFamily) => {
    const { drawing } = show({ project: known(vaults), controls: { status: 'allowed', hidesFamily, family: 'ready' } }, { isBrainOpen: true }).brain;
    return drawing.family ?? drawing.shelves[0].find((b) => b.isFamily);
  };
  assert.equal(book([vault()], false).tab, 'family');
  assert.equal(book([vault()], true).tab, 'workspace');
  assert.equal(book([vault(), vault({ name: 'foyer', role: 'secondary', family: true })], true).tab, 'family');
});

test('said in another tab than its own, a change names the vault, or the tab, it was asked in', () => {
  const project = known([vault(), vault({ name: 'jardin', role: 'secondary' })]);
  const controls = { status: 'allowed', links: true };
  const said = (change, from, tab, more = { ended: 'done' }) => {
    const { screen } = show({ project, controls }, { tab, doing: { ...more, made: madeIn(change, from, 'atelier') } });
    return screen.notice.text;
  };
  const inGarden = { action: 'convention', value: 'languages', isOn: true, vault: 'jardin' };
  assert.equal(said(inGarden, 'secondary', 'main'), 'jardin : C’est changé.');
  assert.equal(said(inGarden, 'secondary', 'secondary'), 'C’est changé.');
  assert.match(said(inGarden, 'secondary', 'main', { isSent: true }), /^jardin : Changement en cours/);
  assert.equal(said({ action: 'pause', value: 'jardin', isOn: true }, 'secondary', 'workspace'), 'jardin : C’est changé.');
  assert.equal(said({ action: 'rights', value: 'soft' }, 'main', 'secondary'), 'atelier : C’est changé.');
  assert.equal(said({ action: 'rights', value: 'soft' }, 'main', 'main'), 'C’est changé.');
  assert.equal(said({ action: 'primary', value: 'jardin', keepOld: true }, 'main', 'secondary'), 'jardin : C’est changé.');
  // The one chosen, and another by now.
  assert.equal(said({ action: 'primary', value: 'atelier', keepOld: true }, 'main', 'main'), 'C’est changé.');
  assert.equal(said({ action: 'primary', value: 'boreal', keepOld: true }, 'main', 'main'), 'boreal : C’est changé.');
  // Every change is told: about a vault, or about the workspace.
  const about = (change) => madeIn(change, 'main', 'atelier').vault;
  for (const action of ['open', 'pause', 'add', 'remove', 'primary', 'family-vault']) assert.equal(about({ action, value: 'jardin' }), 'jardin', action);
  for (const action of ['rights', 'convention', 'describe']) assert.deepEqual([about({ action, value: 'x' }), about({ action, value: 'x', vault: 'jardin' })], ['atelier', 'jardin'], action);
  for (const action of ['enrichment', 'reach', 'search', 'count', 'family-tab', 'family', 'hook', 'open-vault']) assert.equal(about({ action, value: 'x' }), null, action);
  // And no other one exists: a new one is to be told too.
  const type = fs.readFileSync(new URL('../src/helpers/memory-view.mjs', import.meta.url), 'utf8').match(/@typedef \{(\{ action: 'rights'[^]*?)\} PanelChange/)[1];
  const listed = [...type.matchAll(/action: ([a-z'|-]+)/g)].flatMap((m) => m[1].match(/[a-z-]+/g));
  assert.deepEqual(listed.sort(), ['add', 'convention', 'count', 'describe', 'enrichment', 'family', 'family-tab', 'family-vault', 'hook', 'open', 'open-vault', 'pause', 'primary', 'reach', 'remove', 'rights', 'search']);
  // The same tab, another vault in it: the family's, the primary's, or the secondary whose page is open.
  const inFamily = madeIn({ action: 'convention', value: 'languages', isOn: true, vault: 'foyer' }, 'family', 'atelier');
  for (const [name, text] of [['foyer', 'C’est changé.'], ['cercle', 'foyer : C’est changé.']]) {
    const family = known([vault(), vault({ name, role: 'family', family: true })]);
    assert.equal(show({ project: family, controls }, { tab: 'family', doing: { ended: 'done', made: inFamily } }).screen.notice.text, text);
    assert.equal(show({ project: family, controls }, { tab: 'family', doing: { ended: 'done', made: madeIn({ action: 'family-vault', value: 'foyer' }, 'family', 'atelier') } }).screen.notice.text, text);
  }
  assert.equal(show({ project, controls }, { doing: { ended: 'failed', made: { tab: 'main', vault: 'boreal' } } }).screen.notice.text.slice(0, 9), 'boreal : ');
  assert.equal(show({ project, controls }, { tab: 'secondary', doing: { page: 'conventions', vault: 'jardin', ended: 'stale', made: { tab: 'secondary', vault: 'cave' } } }).screen.notice.text.slice(0, 7), 'cave : ');
  assert.equal(said({ action: 'enrichment', value: 'off' }, 'workspace', 'main'), 'Workspace : C’est changé.');
  // The administration is a page of the workspace's button.
  assert.equal(said({ action: 'enrichment', value: 'off' }, 'workspace', 'admin'), 'C’est changé.');
});

const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const shelved = (name, days, more = {}) => ({ name, usedAt: days === null ? null : ago(days), readAt: days === null ? null : ago(days), notes: 12, description: null, tier: 'writable', ...more });
const libraryIn = (vaults, books, { since = ago(400), ...more } = {}) => show({ project: known(vaults), controls: { status: 'allowed', library: { since, books }, ...more } }, { isBrainOpen: true }).brain;

test('whatever is typed becomes a description that may be kept', () => {
  for (const [typed, kept] of [[`${'x'.repeat(199)} suite`, 'x'.repeat(199)], [`${'x'.repeat(199)}🌱`, 'x'.repeat(199)], [' deux\u200e\nlignes ', 'deux lignes'], ['un\u061cdeux', 'un deux'], ['   ', '']]) {
    assert.equal(describedAs(typed), kept);
    assert.ok(isDescription(describedAs(typed)));
  }
});

test('a vault read last evening was read yesterday, whatever the hour', () => {
  const [evening, morning] = [new Date(2026, 11, 30, 18), new Date(2026, 11, 31, 8)];
  const said = (now) => show({ project: known([vault()]), controls: { status: 'allowed', library: { since: null, books: [{ ...shelved('atelier', 0), readAt: evening.toISOString() }] } } }, { now: now.getTime(), isBrainOpen: true }).brain.drawing.primary.tip.at(-1);
  assert.deepEqual([said(evening), said(morning)], ['Lu aujourd’hui', 'Lu il y a 1 jour']);
});

test('the library: what the project uses on the table, the rest on the shelves by its last use', () => {
  const linked = (name, more) => vault({ name, role: 'secondary', ...more });
  const brain = libraryIn([vault(), linked('un', { writeTier: 'locked' }), linked('foyer', { family: true })],
    [shelved('atelier', 0, { notes: 300, description: 'Tout sur Comète.' }), shelved('un', 40), shelved('hier', 30), shelved('avant', 31), shelved('printemps', 182, { tier: null, notes: 1 }), shelved('oublié', 183), { name: null, usedAt: ago(2) }]);
  const { drawing } = brain;
  assert.deepEqual([brain.isOpen, brain.label, brain.caption], [true, 'Masquer la bibliothèque', 'Ce projet utilise 3 vaults.']);
  assert.deepEqual([drawing.primary.name, drawing.primary.pages, drawing.secondaries.map((b) => `${b.name} ${b.tier}`)], ['atelier', 300, ['un locked']]);
  assert.deepEqual(drawing.shelves.map((s) => s.map((b) => b.name)), [[null, 'hier'], ['avant', 'printemps'], ['oublié']]);
  assert.deepEqual(drawing.primary.tip.slice(0, 2), ['atelier', 'Tout sur Comète.']);
  assert.match(drawing.primary.tip[2], /300 pages$/);
  assert.equal(drawing.primary.tip[3], 'Lu aujourd’hui');
  const [avant, printemps] = drawing.shelves[1];
  assert.deepEqual(avant.tip, ['avant', 'Pas encore de description.', 'Dans un autre projet : Écriture automatique · 12 pages', 'Lu il y a 31 jours']);
  assert.match(printemps.tip.join(' '), /Aucun projet ne l’utilise · 1 page Lu il y a 6 mois/);
  assert.match(drawing.shelves[0][0].tip.join(' '), /Son nom n’est pas montré/);
  assert.deepEqual(brain.legend.map((l) => l.key), ['writable', 'locked', 'none', 'family']);
  // The family's vault goes by the name of its tab.
  assert.equal(drawing.family.name, 'Family');
  assert.doesNotMatch(JSON.stringify(brain), /foyer/);
  // Nothing is drawn of a project nobody could read.
  assert.equal(show({ project: { status: 'silent' } }).brain.drawing, null);
  assert.equal(show({ project: known([]) }).brain.drawing.primary, null);
});

test('a vault nobody saw serve is no archive before the router has watched for six months', () => {
  const shelfOf = (since) => libraryIn([vault()], [shelved('jamais', null)], { since }).drawing.shelves.findIndex((s) => s.length > 0);
  assert.deepEqual([null, ago(0), ago(182), ago(183)].map(shelfOf), [1, 1, 1, 2]);
});

test('a vault is described from its own tile, in one line, and the page closes once it is kept', () => {
  const linked = vault({ name: 'jardin', role: 'secondary' });
  const controls = { status: 'allowed', links: true };
  const can = { ...controls, canDescribe: true, library: { since: null, books: [shelved('atelier', 1, { description: 'Tout sur Comète.' })] } };
  const main = (doing = {}) => show({ project: known([vault(), linked]), controls: can }, { doing }).screen;
  const [described] = main().blocks;
  assert.deepEqual([described.text, described.acts[0].label], ['Tout sur Comète.', 'Modifier la description']);
  const page = main(described.acts[0].do.show);
  const entry = page.blocks.find((b) => b.type === 'entry');
  assert.deepEqual([entry.value, entry.max, entry.vault], ['Tout sur Comète.', 200, null]);
  assert.equal(main({ page: 'describe', ended: 'done' }).kind, 'vault');
  const list = show({ project: known([vault(), linked]), controls: can }, { tab: 'secondary' }).screen;
  assert.match(JSON.stringify(list), /"describe-jardin","label":"Décrire"/);
  const other = show({ project: known([vault(), linked]), controls: can }, { tab: 'secondary', doing: { page: 'describe', vault: 'jardin' } }).screen;
  assert.equal(other.blocks.find((b) => b.type === 'entry').vault, 'jardin');
  // An older router, or an application without the leave: no button, and no page.
  assert.ok(!show({ project: known([vault(), linked]), controls }, { doing: { page: 'describe' } }).screen.blocks.some((b) => b.type === 'entry' || b.acts?.length));

  const offered = (change, more = {}) => isOffered(change, { project: known([vault(), linked]), controls: { ...can, ...more } });
  assert.ok(offered({ action: 'describe', value: 'Une ligne.' }) && offered({ action: 'describe', value: '', vault: 'jardin' }));
  for (const bad of [{ value: 'a\nb' }, { value: 'x'.repeat(201) }, { value: 'Une ligne.', vault: 'ailleurs' }]) assert.ok(!offered({ action: 'describe', ...bad }), JSON.stringify(bad));
  assert.ok(!offered({ action: 'describe', value: 'Une ligne.' }, { canDescribe: false }));
});

test('a description may be asked of the AI only where the application can, the vault is in reach and something is in it', () => {
  const linked = vault({ name: 'jardin', role: 'secondary' });
  const book = (more = {}) => ({ since: null, books: [shelved('atelier', 1, more)] });
  const base = { status: 'allowed', links: true, canDescribe: true, library: book(), suggests: 'field', suggestable: ['atelier'] };
  const page = (controls = {}, of = {}, doing = {}) => show({ project: known([vault(of), linked]), controls: { ...base, ...controls } }, { doing: { page: 'describe', ...doing } }).screen;
  const pressed = (screen) => screen.blocks.flatMap((b) => b.acts ?? []).find((a) => a.id === 'suggest')?.do ?? null;
  assert.deepEqual(pressed(page()), { suggest: 'atelier' });
  // What leaves, and that it costs, is said before the press.
  assert.match(JSON.stringify(page().blocks), /nom du vault, le nom de 60 de ses pages au plus[^"]*rien n’est enregistré[^"]*abonnement ou paiement/);
  assert.match(JSON.stringify(page({ suggests: 'discussion' }).blocks), /session \(discussion\)[^"]*copie-la/);
  for (const [why, controls, of] of [
    ['no way to ask', { suggests: null }], ['not of this vault', { suggestable: ['jardin'] }], ['an older router', { suggestable: undefined }],
    ['empty', { library: book({ notes: 0 }) }], ['closed', {}, { state: 'closed' }], ['silent', {}, { state: 'unreachable' }],
  ]) assert.equal(pressed(page(controls, of)), null, why);
  // How many pages it holds is not known: the button stays, and an empty one is said on the press.
  assert.ok(pressed(page({ library: book({ notes: null }) })));
  const busy = page({}, {}, { isSuggesting: true });
  assert.ok(busy.isBusy);
  assert.match(busy.notice.text, /écrit une proposition/);
  for (const [ended, words] of [['suggested', /proposition/], ['suggested-there', /session/], ['suggest-empty', /résumer/], ['suggest-silent', /ne répond pas/], ['suggest-not-allowed', /plus autorisée/], ['suggest-failed', /n’a pas pu/]]) {
    assert.match(page({}, {}, { ended }).notice.text, words);
  }
});

test('a page of the web that did not open: its address is said, whole, in every screen that says how things went', () => {
  const url = 'https://example.invalid/aide.md#un-hook';
  const screen = (doing, tab) => show({ project: known([vault(), vault({ name: 'jardin', role: 'secondary' })]), controls: { status: 'allowed', links: true } }, { doing, tab }).screen;
  for (const tab of ['main', 'secondary', 'workspace', 'hooks', 'admin']) {
    assert.deepEqual(screen({ link: { id: 1, url, ended: 'not-opened' } }, tab).notice, { text: `La page ne s’est pas ouverte. Copie son adresse dans ton navigateur : ${url}`, tone: 'warning' }, tab);
  }
  assert.match(screen({ link: { id: 1, url, ended: 'unsure' } }, 'hooks').notice.text, /n’a pas dit si la page s’est ouverte\. .*aide\.md#un-hook$/);
  // Asked for, no answer yet: nothing to say.
  assert.equal(screen({ link: { id: 1 } }, 'hooks').notice, null);
  // How a change ended stands beside it, whole, and is the only one named after where it was made.
  const both = screen({ ended: 'unsure', made: { tab: 'secondary', vault: 'jardin' }, link: { id: 1, url, ended: 'not-opened' } }, 'hooks').notice.text;
  assert.match(both, /jardin.*Vérifie les réglages avant de recommencer\. La page ne s’est pas ouverte\. .*aide\.md#un-hook$/);
  assert.doesNotMatch(both, /Détail technique/);
});

describe('the cards, page after page', () => {
  const ids = Array.from({ length: 11 }, (_, i) => `regle-${i}`);
  const setOf = (doing = {}) => memoryView({ project: known([vault()]), controls: { status: 'allowed', links: true, hooks: { guides: 'https://example.invalid/', always: ids.slice(0, 2), chosen: ids.slice(2).map((name) => ({ name, isOn: false, isEverywhere: false })), canChange: true } } }, { t: (key, values) => (key.startsWith('hook.') ? key : fr(key, values)), now: 0, tab: 'hooks', doing }).screen.cards;
  const named = ({ cards }) => cards.map((c) => c.id);
  const bar = (found) => found.bar.map((s) => `${s.label}${s.isChosen ? '*' : ''}${s.do ? '' : '-'}`).join(' ');

  /** Pages of four. */
  const fours = (cards) => Array.from({ length: Math.ceil(cards.length / 4) }, (_, n) => cards.slice(n * 4, n * 4 + 4).map((c) => c.id));
  const inSight = (set) => cardsInSight(set, fours(set.cards));

  test('the page that holds the card in use, and a bar that leads to each of the others', () => {
    const first = inSight(setOf());
    assert.deepEqual([named(first), bar(first)], [ids.slice(0, 4), '‹- 1*- 2 3 ›']);
    const last = inSight(setOf({ card: first.bar[3].do.step }));
    assert.deepEqual([named(last), bar(last)], [ids.slice(8), '‹ 1 2 3*- ›-']);
    assert.deepEqual(named(inSight(setOf({ card: last.bar[0].do.step }))), ids.slice(4, 8));
    // Asked about one whose help was open: the question takes its place, on the same page.
    const asking = inSight(setOf({ card: { id: 'regle-5', isOpen: true }, asking: { action: 'hook', value: 'regle-5', isOn: true } }));
    assert.deepEqual([named(asking), asking.cards.map((c) => [c.help !== null, c.question !== null])], [ids.slice(4, 8), [[false, false], [false, true], [false, false], [false, false]]]);
    // One that is gone meanwhile: the first page.
    assert.deepEqual(named(inSight(setOf({ card: { id: 'partie', isOpen: true } }))), ids.slice(0, 4));
    assert.deepEqual(inSight({ ...setOf(), cards: setOf().cards.slice(0, 4) }).bar, [], 'one page has no bar');
  });

  test('a hook on for the whole computer meanwhile: what was asked about it is offered no more', () => {
    const offered = (isEverywhere, isOn) => isOffered({ action: 'hook', value: 'un-hook', isOn: !isOn }, { project: known([vault()]), controls: { status: 'allowed', links: true, hooks: { always: [], chosen: [{ name: 'un-hook', isOn, isEverywhere }], canChange: true } } });
    assert.deepEqual([true, false].flatMap((isEverywhere) => [true, false].map((isOn) => offered(isEverywhere, isOn))), [false, false, true, true]);
  });

  test('a change keeps its card in sight, its help as it was; another change leaves the cards alone', () => {
    const open = { id: 'regle-5', isOpen: true };
    assert.deepEqual(cardAfter({ action: 'hook', value: 'regle-5', isOn: true }, open), open);
    assert.deepEqual(cardAfter({ action: 'convention', value: 'regle-7', isOn: true }, open), { id: 'regle-7', isOpen: false });
    assert.deepEqual(cardAfter({ action: 'hook', value: 'regle-7', isOn: true }, null), { id: 'regle-7', isOpen: false });
    assert.equal(cardAfter({ action: 'pause', value: 'jardin', isOn: true }, open), open);
  });

  test('many pages: five numbers at most, around the one in sight, and every page is reached', () => {
    const many = Array.from({ length: 40 }, (_, i) => `regle-${i}`);
    const set = { ...setOf(), cards: many.map((id) => ({ id })) };
    const at = (n) => bar(inSight({ ...set, at: many[n * 4] })).replaceAll('-', '');
    assert.deepEqual([0, 1, 4, 8, 9].map(at), ['‹ 1* 2 3 4 5 ›', '‹ 1 2* 3 4 5 ›', '‹ 3 4 5* 6 7 ›', '‹ 6 7 8 9* 10 ›', '‹ 6 7 8 9 10* ›']);
    const seen = [];
    for (let found = inSight({ ...set, at: many[0] }); ;) {
      seen.push(...named(found));
      const next = found.bar.at(-1).do;
      if (!next) break;
      found = inSight({ ...set, at: next.step.id });
    }
    assert.deepEqual(seen, many);
  });

  test('in the room there is: as many a page as fit, the same whatever is unfolded, and the bar says so', () => {
    const size = (card, isSlim) => (isSlim ? 1 : card.help || card.question ? 8 : 3);
    const at = (doing, room) => { const found = cardsThatFit(setOf(doing), room, size); return [named(found), found.slim, found.bar.length - 2]; };
    const open = { card: { id: 'regle-4', isOpen: true } };
    assert.deepEqual([at({}, 12), at({}, 11), at({}, 18), at({}, 33)], [[ids.slice(0, 4), [], 3], [ids.slice(0, 3), [], 4], [ids.slice(0, 6), [], 2], [ids, [], -2]]);
    // Unfolded: as few as needed keep their name alone, the lowest first and those above it last; then it is alone.
    assert.deepEqual(at(open, 15), [ids.slice(0, 5), ['regle-0', 'regle-1', 'regle-2'], 3]);
    assert.deepEqual(at(open, 12), [ids.slice(4, 8), ['regle-7', 'regle-6', 'regle-5'], 3]);
    assert.deepEqual(at({ card: { id: 'regle-5', isOpen: true } }, 15), [ids.slice(5, 10), ['regle-9', 'regle-8', 'regle-7'], 3]);
    assert.deepEqual(at(open, 7), [['regle-4'], [], 5]);
    // Less room for a while: no page moves, and the lowest gives way.
    const said = cardsThatFit(setOf(), 11, size, 12);
    assert.deepEqual([named(said), said.slim], [ids.slice(0, 4), ['regle-3']]);
    // Room for one card and a name: nothing took it, so both stay whole; something did, and the one with nothing to unfold stays whole.
    assert.deepEqual([cardsThatFit(setOf(), 5, size).slim, cardsThatFit(setOf(), 5, size, 6).slim], [[], ['regle-1']]);
    const bare = { ...setOf(), cards: setOf().cards.map((card) => (card.id === 'regle-2' ? { ...card, fold: null } : card)) };
    assert.deepEqual(cardsThatFit(bare, 8, size, 9).slim, ['regle-1']);
    // Under a message that leaves too little room even so, they stay as low as they can be.
    assert.deepEqual(cardsThatFit(setOf(), 4, size, 9).slim, ['regle-2', 'regle-1']);
    // Turned on or off, a card may take another line: its page keeps room for it, and no card moves.
    const wrapping = (card) => (card.state === 'Activé' ? 4 : 3);
    const pagesWith = (isOn) => { const set = setOf(); return named(cardsThatFit({ ...set, at: 'regle-4', cards: set.cards.map((card) => (card.id === 'regle-3' && isOn ? { ...card, ...card.other, other: { state: card.state, turn: null } } : card)) }, 12, wrapping)); };
    assert.deepEqual(pagesWith(true), pagesWith(false));
    // Unfolded, the word that folds it may take another line too: it is on the same page as before.
    const inWords = (card, isSlim) => (isSlim ? 2 : card.fold?.label === 'Replier l’aide' ? 4 : 3) + (card.help ? 2 : 0);
    const withHelp = (isOpen) => named(cardsThatFit(setOf({ card: { id: 'regle-3', isOpen } }), 12, inWords));
    assert.deepEqual([withHelp(false), withHelp(true)], [ids.slice(0, 4), ids.slice(0, 4)]);
    // What is never changed from here keeps no room for a button it has not.
    assert.deepEqual(setOf().cards.map((card) => card.other !== null), ids.map((_, n) => n > 1));
    const shownOnly = memoryView({ project: known([vault()]), controls: { status: 'allowed', links: true, hooks: { guides: null, always: [], chosen: [{ name: 'vault-link-linter', isOn: false, isEverywhere: false }], canChange: false } } }, { t: fr, now: 0, tab: 'hooks', doing: {} }).screen.cards.cards;
    assert.deepEqual(shownOnly.map((card) => card.other), [null]);
    // One higher than the others: its page alone holds fewer.
    const tall = (n) => named(cardsThatFit({ ...setOf(), at: ids[n] }, 12, (card) => (card.id === 'regle-5' ? 6 : 3)));
    assert.deepEqual([tall(0), tall(4), tall(7)], [ids.slice(0, 4), ids.slice(4, 7), ids.slice(7)]);
    assert.deepEqual(at({}, 1), [ids.slice(0, 2), [], 5], 'never fewer than two');
  });
});

test('every text of the panel is used, and each exists in both languages', () => {
  const own = (code) => Object.keys(locale(code)).filter((k) => /^(memory\.|command\.memory)/.test(k)).sort();
  assert.deepEqual(own('en'), own('fr'));
  const texts = own('fr').filter((k) => k.startsWith('memory.'));
  assert.ok(texts.length > 40);
  // Drawn by one application alone: Claude, and the page (tests/memory-page.test.mjs).
  const isElsewhere = (k) => ['memory.workspace.less', 'memory.workspace.more', 'memory.workspace.countSet', 'memory.enrich.notKept', 'memory.conventions.oldRouter', 'memory.family.switchOff', 'memory.open.unlisted', 'memory.ask.held', 'memory.reach.notKept', 'memory.rights.overridden'].includes(k) || k.startsWith('memory.page.');
  assert.deepEqual(texts.filter((k) => !asked.has(k) && !isElsewhere(k)), []);
});

test('the family vault just put away has no name on the shelves, even in a library read before', () => {
  const books = [{ name: 'foyer', usedAt: ago(1), readAt: ago(1), notes: 3, tier: null, description: 'chez nous' }];
  const facts = { family: 'ready', familyName: 'foyer' };
  const drawn = JSON.stringify(libraryIn([vault({ name: 'atelier', role: 'primary' })], books, facts));
  assert.ok(!drawn.includes('foyer') && !drawn.includes('chez nous'));
  assert.ok(drawn.includes('Family'));
});

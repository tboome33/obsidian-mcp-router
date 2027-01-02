import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { listWindow, memoryFacts, tabPad } from '../hooks/vault-panel/memory-pane'

// The memory pane in Claude (/vault-memory): what it asks of the router, what
// it draws, and the only presses that change something.

const PANE = {
  plugin: 'obsidian-router',
  component: 'Pane',
  requestId: 'memory-panel',
  props: { title: 'Mémoire', isFocused: false, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const LIST = {
  workspaceBinding: { vault: 'atelier', also: ['recettes'], locked: false, confirmedVia: 'tool', primaryMode: 'writable' },
  workspaceBindingOnFile: { digest: 'empreinte-1', vault: 'atelier', also: ['recettes'], aliases: 0 },
  autoEnrichMode: 'ClaudeAsk',
  routerBuild: { version: '0.141.1', knows: ['primaryMode'], marks: {} },
  vaults: [
    { name: 'atelier', type: 'local', online: true },
    { name: 'recettes', type: 'remote', online: true },
  ],
  disabled: [],
  vaultActivity: { atelier: { lastWriteAt: '2026-12-20T10:00:00.000Z', recent: [{ path: 'wiki/courte.md', at: '2026-12-20T10:00:00.000Z' }] } },
}
const RECENT = {
  format: 1,
  recent: {
    vault: 'atelier',
    status: 'found',
    total: 2,
    files: [
      { path: 'wiki/etabli.md', at: '2026-12-20T10:00:00.000Z' },
      { path: 'wiki/colle.md', at: '2026-12-19T10:00:00.000Z' },
    ],
  },
}

// The vault's conventions, as the router's audit gives them: three of fifteen names are enough, one of them unknown to the texts.
const AUDIT = {
  library: ['heading-hierarchy', 'languages', 'source-type', 'une-nouvelle'],
  conventionsFile: 'CLAUDE.md',
  candidates: [{ path: 'CLAUDE.md', conventions: ['source-type'] }],
  languages: null,
  complete: true,
  canonicalFile: null,
}

const READS = new Set(['list_vaults', 'read_recent_files', 'audit_vault_conventions', 'get_file'])

// The last files are read on a timer: the test's clock has to move for them.
const clocks: { advance?: (ms: number) => Promise<unknown> } = {}

type State = {
  calls: { tool: string; args: Record<string, unknown> }[]
  list: unknown
  recent: unknown
  audit: unknown
  isRecentHeld?: boolean
  isListHeld?: boolean
  isAuditHeld?: boolean
  isFileHeld?: boolean
  /** The next audit is answered when the test lets it, with what the vault held when it was asked. */
  auditUntil?: Promise<void>
  holdOpen?: Promise<void>
  onOpen?: () => void
  /** What the router answers to a write: a text is a refusal. */
  onWrite?: (tool: string, args: Record<string, unknown>) => unknown
  release?: () => void
  env?: Record<string, string>
  envHeld?: Promise<void>
  /** The closes of this pane wait for the test. */
  closeHeld?: { id: string; until: Promise<void> }
  /** The folders Obsidian lists. */
  known?: string[]
  /** That list is answered once this ends. */
  knownUntil?: Promise<void>
  /** The router's own config, read where the list names it as `/maison/routeur.json`. */
  config?: unknown
  /** The version the plugin's own manifest says. */
  installed?: string
  /** The next write of this state waits for the test. */
  // Reached under the name a person gave it, not as the plugin's own.
  isOther?: boolean
  /** The form of a distant vault, as last kept. */
  form?: { name: string; apiKey: string }
  setHeld?: { key: string; until: Promise<void> }
  refuse?: string
  /** The test holds the person's own scripts itself. */
  hasScripts?: boolean
  /** The vault's pages `get_file` finds. */
  pages?: Record<string, { content: string }>
  closed: string[]
  opened: string[]
  clock?: { advance: (ms: number) => Promise<unknown> }
}

function world(on: On, given: Partial<State> = {}): State {
  const state: State = { calls: [], closed: [], opened: [], list: LIST, recent: RECENT, audit: AUDIT, ...given }
  on('env.get', async (_, e) => {
    // Read as it was asked, answered when the test lets it.
    const value = state.env?.[e.name] ?? (e.name === 'HOME' ? '/maison' : undefined)
    await state.envHeld

    return { value }
  })
  on('state.set', async (_, e, next) => {
    if (state.setHeld && JSON.stringify(e).includes(`"${state.setHeld.key}"`)) {
      const { until: released } = state.setHeld
      state.setHeld = undefined
      await released
    }

    if (e.key === 'adminForm') state.form = e.value as State['form']

    return next(e)
  })
  // Obsidian's own list of the folders it knows.
  on('fs.read', async (_, e, next) => {
    if (state.config && /[\\/]routeur\.json$/.test(e.path)) return { value: JSON.stringify(state.config) }
    if (state.installed && /[\\/]plugin\.json$/.test(e.path)) return { value: JSON.stringify({ version: state.installed }) }
    if (!/obsidian[\\/]obsidian\.json$/.test(e.path)) return next(e)
    await state.knownUntil

    return { value: JSON.stringify({ vaults: Object.fromEntries((state.known ?? ['/coffres/atelier', '/vaults/potager']).map((path, i) => [`id${i}`, { path }])) }) }
  })
  state.clock = mock.clock(on)
  clocks.advance = ms => state.clock!.advance(ms)
  on('mcp.call', (_, e): any => {
    if (state.isOther && e.server !== 'obsidian-router') throw new Error(`${e.server}: server not found`)
    state.calls.push({ tool: e.tool, args: e.args })
    if ((state.isRecentHeld && e.tool === 'read_recent_files') || (state.isFileHeld && e.tool === 'get_file') || (state.isListHeld && e.tool === 'list_vaults') || (state.isAuditHeld && e.tool === 'audit_vault_conventions')) return new Promise(() => undefined)
    const answer = e.tool === 'list_vaults' ? state.list : e.tool === 'read_recent_files' ? state.recent : e.tool === 'audit_vault_conventions' ? state.audit : e.tool === 'get_file' ? (state.pages?.[String(e.args.path)] ?? null) : null
    // What the engine says of a call the permissions refuse, carried as the call's text.
    if (state.refuse === e.tool) {
      const text = `obsidian-router: $.mcp.call(${e.server}, ${e.tool}) refused: The server-side auto mode classifier gave no verdict.`

      return { value: { content: [{ type: 'text', text }], isError: true } }
    }
    if (state.auditUntil && e.tool === 'audit_vault_conventions') {
      const released = state.auditUntil
      state.auditUntil = undefined

      return released.then(() => ({ value: { content: [{ type: 'text', text: JSON.stringify(answer) }], isError: false } }))
    }
    if (state.onWrite && !READS.has(e.tool)) {
      const said = state.onWrite(e.tool, e.args)

      return { value: { content: [{ type: 'text', text: typeof said === 'string' ? said : JSON.stringify(said) }], isError: typeof said === 'string' } }
    }
    if (answer === null) return { deny: `no connected MCP tool "${e.tool}" on a server named "${e.server}"` }

    return { value: { content: [{ type: 'text', text: JSON.stringify(answer) }], isError: false } }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', async (_, e) => {
    state.opened.push(e.id)
    if (e.id === 'memory-panel' && state.holdOpen) {
      state.onOpen?.()
      await state.holdOpen
    }

    return { value: { isPlaced: true } }
  })
  on('ui.close', async (_, e) => {
    state.closed.push(e.id)
    if (state.closeHeld?.id === e.id) await state.closeHeld.until

    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))

  return state
}

const run = ($: any) =>
  $.command.run({ command: 'vault-memory', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 90 } })
const start = ($: any, surface = 'desktop') => $.session.start({ cwd: '/projet-fictif', surface, isInteractive: true })

// The drawn tree keeps the key of a Box or a Button, never of a Text: a text is
// read by what it says, inside the box that holds it; a bold word in it is part of it.
function textsOf(tree: any): string[] {
  if (Array.isArray(tree)) return tree.flatMap(textsOf)
  if (!tree || typeof tree !== 'object') return []
  if (tree.type === 'Text') return [(tree.children ?? []).map((one: any) => (one && typeof one === 'object' ? textsOf(one).join('') : one)).join('')]

  return textsOf(tree.children)
}
function boxOf(tree: any, key: string): any {
  if (Array.isArray(tree)) return tree.map(child => boxOf(child, key)).find(Boolean)
  if (!tree || typeof tree !== 'object') return undefined

  return (tree.key ?? tree.props?.key) === key ? tree : boxOf(tree.children, key)
}
const texts = async (ui: any, key: string) => textsOf(boxOf(await ui.drawn(), key))
async function until(ui: any, query: Record<string, unknown>) {
  for (let i = 0; i < 40; i += 1) {
    if (await ui.find(query)) return true
    await ui.drawn()
    await clocks.advance?.(1)
  }

  return false
}

async function closesRestored($: any, state: State) {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' }).catch(() => null)
  await ui?.drawn().catch(() => undefined)
  await turns(state)
  expect(state.closed).toContain('memory-panel')
  expect(state.calls).toEqual([])
  await ui?.unmount()
}
async function turns(state: State, count = 20) {
  for (let i = 0; i < count; i += 1) await state.clock?.advance(1)
}
function gate() {
  let open: () => void = () => undefined
  const until = new Promise<void>(done => (open = done))

  return { until, open: () => open() }
}

test('/vault-memory shows the project, its primary, its rights and its last files, and only reads', async ($, on) => {
  const state = world(on)
  await start($)
  const said = await run($)
  expect(said.text).toBe('Aperçu du nouveau panneau ouvert.')
  expect(state.opened).toContain('memory-panel')
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await until(ui, { type: 'Text', text: /^wiki\/colle\.md$/ })).toBe(true)
    expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
    expect((await texts(ui, 'memory-rights'))[0]).toBe('Accès de l’assistant pour le workspace')
    const pencil = await ui.find({ key: 'memory-rights-toggle' })
    expect((pencil as any).props.label).toMatch(/^Écriture sans confirmation\. .*Changer ce droit$/)
    // One picture, its words and the arrow that unfolds: the application's own frame would leave it no width.
    expect(picturesOf(pencil).length).toBe(1)
    expect(picturesOf(pencil)[0].props.source).toMatch(/>Écriture sans confirmation<.*m6 9 6 6 6-6/)
    expect((pencil as any).props.plain).toBe(true)
    for (const tier of ['locked', 'soft', 'writable']) expect(await ui.find({ key: `memory-tier-${tier}` })).toBeFalsy()
    const recent = await texts(ui, 'memory-recent')
    expect(recent.slice(0, 2)).toEqual(['Dernières mises à jour', '2 fichiers'])
    expect(recent.filter(line => line.startsWith('wiki/'))).toEqual(['wiki/etabli.md', 'wiki/colle.md'])
    expect((await texts(ui, 'memory-foot')).join(' ')).not.toMatch(/Pas encore disponible/)
    // An open vault has no line for its state: its dot says it.
    expect((await texts(ui, 'memory-main')).some(line => /fermé|ne répond pas|vérifié/.test(line))).toBe(false)
    // The project is named where its settings are.
    await ui.press({ key: 'memory-workspace-open' })
    expect((await texts(ui, 'memory-settings-context')).join(' ')).toMatch(/projet-fictif/)
    await ui.press({ key: 'memory-leave' })
    await ui.unmount()
  }
  expect(state.calls.find(c => c.tool === 'read_recent_files')?.args).toEqual({ vault: 'atelier', list: 'router-writes', limit: 100 })
  expect(state.calls.filter(c => !READS.has(c.tool))).toEqual([])
})

test('a tab, or a door, changes nothing; only the conventions are read, when their page opens', async ($, on) => {
  const state = world(on)
  scripts(on)
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  await turns(state)
  // The count at the foot of the tile comes from one reading of the conventions.
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions')).toEqual([{ tool: 'audit_vault_conventions', args: { vault: 'atelier' } }])
  const before = state.calls.length
  for (const [tab, said] of [['secondary', /^(Vaults secondaires de ce workspace|Mes vaults)/], ['family', /^Aucun vault familial ici|vault familial/i]] as const) {
    await ui.press({ key: `memory-tab-${tab}` })
    expect(await until(ui, { type: 'Text', text: said })).toBe(true)
    expect(await ui.find({ key: 'memory-main' })).toBeFalsy()
  }
  await ui.press({ key: 'memory-tab-main' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  // The secondary in sight had its last files read, and nothing else was asked.
  expect(state.calls.splice(before)).toEqual([{ tool: 'read_recent_files', args: { vault: 'recettes', list: 'router-writes', limit: 100 } }])
  for (const [door, back] of [['memory-pick', 'memory-pick-close'], ['memory-pick', 'memory-back'], ['memory-door-conventions', 'memory-back'], ['memory-pick', 'memory-tab-main']]) {
    await ui.press({ key: door! })
    expect(await until(ui, { key: 'memory-page' })).toBe(true)
    await ui.press({ key: back! })
    expect(await until(ui, { key: 'memory-recent' })).toBe(true)
  }
  expect(state.calls.slice(before)).toEqual([{ tool: 'audit_vault_conventions', args: { vault: 'atelier' } }])
  await ui.unmount()
})

const TWO = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'locked' } }
const writes = (state: State) => state.calls.filter(c => !READS.has(c.tool))
async function opened($: any, on: On, given: Partial<State> = {}, bodyRows: number = PANE.props.scroll.bodyRows) {
  const state = world(on, given)
  if (!given.hasScripts) scripts(on)
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows } }, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  await turns(state)

  return { state, ui }
}

// Unfolds the rights, ticks one, and leaves the button to press.
async function pickRight(ui: any, tier: string) {
  await ui.press({ key: 'memory-rights-toggle' })
  expect(await until(ui, { key: 'memory-rights-choice' })).toBe(true)
  await ui.press({ key: `memory-tier-${tier}` })
  expect(await until(ui, { key: 'memory-rights-confirm' })).toBe(true)
}

// Every bubble drawn, by name; the icon that shows it is in the same hover group.
function groupsOf(tree: any, found = { on: [] as string[], tips: [] as [string, any][] }) {
  if (Array.isArray(tree)) tree.forEach(child => groupsOf(child, found))
  else if (tree && typeof tree === 'object') {
    const hover = tree.hover ?? tree.props?.hover
    if (hover?.scope?.startsWith('memory-tip-')) {
      if (hover.display) found.tips.push([hover.scope.slice('memory-tip-'.length), tree])
      else found.on.push(hover.scope.slice('memory-tip-'.length))
    }
    groupsOf(tree.children, found)
  }

  return found
}

test('an icon explains itself: a bubble that moves nothing, lit by its own icon, inside the pane', async ($, on) => {
  const { state, ui } = await opened($, on, { list: TWO })
  const seen = async () => {
    const { on: icons, tips } = groupsOf(await ui.drawn())
    // As many bubbles as icons, name for name: one twice would be seen.
    expect(tips.map(([name]) => name).sort()).toEqual([...icons].sort())
    expect(new Set(icons).size).toBe(icons.length)
    for (const [, card] of tips) {
      const { props } = card
      expect([props.position, props.display, (card.hover ?? props.hover).display]).toEqual(['absolute', 'none', 'flex'])
      expect(props.width <= 40).toBe(true)
    }

    return Object.fromEntries(tips.map(([name, card]) => [name, textsOf(card).join('')]))
  }
  const main = await seen()
  expect(Object.keys(main).sort()).toEqual(['brain', 'conventions', 'recent', 'rights', 'state', 'tab-main', 'workspace'])
  expect(main['tab-main']).toBe('Le vault que l’assistant utilise quand tu n’en nommes aucun.')
  // The foot ends on its button: no word beside it that would say the tab again.
  expect(textsOf(boxOf(await ui.drawn(), 'memory-foot')).join(' ')).not.toMatch(/par défaut|●/i)
  expect(main.rights).toMatch(/^Lecture seule\. L’assistant peut lire ce vault/)
  expect(main.state).toBe('Ce vault est ouvert et il répond.')
  expect(main.recent).toMatch(/Écrits par le routeur de cet ordinateur/)
  await showConventions(ui, state)
  const table = await seen()
  // The bar says where it leads: no bubble repeats it.
  expect([table.back, table.conventions]).toEqual([undefined, undefined])
  await ui.unmount()
})

test('a right is ticked, then confirmed: one write, and it carries what it was drawn on', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ ok: true }) })
  await pickRight(ui, 'locked')
  await ui.press({ key: 'memory-rights-confirm' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'set_primary_vault_mode', args: { vault: 'atelier', mode: 'locked', ifBindingDigest: 'empreinte-1' } }])
  await ui.unmount()
})

test('a right that was not changed: said in the rights unfolded, which cover the tile, and only there', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: (() => 'refus inventé du routeur') as unknown as State['onWrite'] })
  await pickRight(ui, 'locked')
  await ui.press({ key: 'memory-rights-confirm' })
  await turns(state)
  const drawn = await ui.drawn()
  expect([boxOf(drawn, 'memory-rights-over'), drawn].map(part => textsOf(part).filter((one: string) => /refus inventé/.test(one)).length)).toEqual([1, 1])
  await ui.unmount()
})

test('unfolded, the three rights stand one a line with what each gives; ticking or folding changes nothing', async ($, on) => {
  const { state, ui } = await opened($, on, { list: TWO, onWrite: () => ({ ok: true }) })
  await ui.press({ key: 'memory-rights-toggle' })
  expect(await until(ui, { key: 'memory-rights-choice' })).toBe(true)
  expect((await ui.find({ key: 'memory-rights-toggle' }))?.props.label).toMatch(/^Lecture seule\. L’assistant peut lire ce vault .* (Changer ce droit|Replier les droits)$/)
  // A round box a right, with its dot in the one that is ticked.
  const marks = async () => {
    const drawn = await ui.drawn()

    return ['locked', 'soft', 'writable'].map(tier => (picturesOf(boxOf(drawn, `memory-right-${tier}`)).some(one => /r="4"/.test(one.props.source)) ? '●' : '○'))
  }
  expect(await marks()).toEqual(['●', '○', '○'])
  // The one in force: nothing to confirm.
  expect(await ui.find({ key: 'memory-rights-confirm' })).toBeFalsy()
  expect((await texts(ui, 'memory-right-writable')).join(' ')).toMatch(/sans te demander/)
  await ui.press({ key: 'memory-tier-writable' })
  expect(await until(ui, { key: 'memory-rights-confirm' })).toBe(true)
  expect(await marks()).toEqual(['○', '○', '●'])
  await ui.press({ key: 'memory-tier-soft' })
  expect(await marks()).toEqual(['○', '●', '○'])
  await ui.press({ key: 'memory-rights-toggle' })
  expect(await ui.find({ key: 'memory-rights-choice' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  // Folded, what was ticked is forgotten.
  await ui.press({ key: 'memory-rights-toggle' })
  expect(await marks()).toEqual(['●', '○', '○'])
  await ui.press({ key: 'memory-tier-soft' })
  await ui.press({ key: 'memory-rights-confirm' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state).map(c => c.args.mode)).toEqual(['soft'])
  expect(await ui.find({ key: 'memory-rights-choice' })).toBeFalsy()
  await ui.unmount()
})

const SOFT = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'soft' } }
/** Applies what it is asked to the audit's next answer, as the router would. */
const applying = (state: { audit: unknown }) => (tool: string, args: Record<string, unknown>) => {
  const { ids = [], remove = [] } = args as { ids?: string[]; remove?: string[] }
  if (tool !== 'install_conventions') return { ok: true }
  const held = new Set((state.audit as typeof AUDIT).candidates[0]!.conventions)
  ids.forEach(id => held.add(id))
  remove.forEach(id => held.delete(id))
  state.audit = { ...(state.audit as typeof AUDIT), candidates: [{ path: 'CLAUDE.md', conventions: [...held] }] }

  return { installed: ids, removed: remove, verified: true }
}
/** Every drawing of a part of the tree: each says in words what it shows, where it shows something. */
function picturesOf(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(picturesOf)
  if (!tree || typeof tree !== 'object') return []

  return tree.type === 'Svg' ? [tree] : picturesOf(tree.children)
}
/** A card's state, as its lock or its switch says it, and what its switch would do: the first word it says to a screen reader. */
const switchOf = async (ui: any, id: string) => {
  const card = boxOf(await ui.drawn(), `memory-card-${id}`)
  const state = textsOf(boxOf(card, `memory-state-${id}`))[0] ?? picturesOf(card).map(one => one.props.alt).find(alt => /^(Activé|Désactivé)$/.test(alt))

  return [state, ((await ui.find({ key: `memory-turn-${id}` })) as any)?.props.label.split(' ')[0] ?? '-'].join(' ')
}
/** The bar under the cards leads to the page that holds this one. */
const reach = async (ui: any, id: string) => {
  while (!(await ui.find({ key: `memory-card-${id}` }))) await ui.press({ key: 'memory-cards-after' })
}
/** Its switch pressed: what it makes is a draft, which the bar under the cards offers to save. */
const ask = async (ui: any, id: string) => {
  await reach(ui, id)
  await ui.press({ key: `memory-turn-${id}` })
}
/** Turned on or off, and saved: until then it is a draft, and nothing is written. */
const turn = async (ui: any, id: string) => {
  await ask(ui, id)
  await ui.press({ key: 'memory-cards-save' })
}
/** Its page of the guide, under the help its card unfolds. */
const guide = async (ui: any, id: string) => {
  await reach(ui, id)
  if (!(await ui.find({ key: `memory-guide-${id}` }))) await ui.press({ key: `memory-fold-${id}` })
  await ui.press({ key: `memory-guide-${id}` })
}
const showConventions = async (ui: any, state: State) => {
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-cards-conventions' })).toBe(true)
  await turns(state)
}

test('the conventions: each its name, what it does, its state and its switch; one is turned on once it is saved', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  // The one nobody chooses: a word, and nothing to press.
  expect(await switchOf(ui, 'page-summary')).toBe('Toujours activé -')
  expect(await texts(ui, 'memory-card-source-type')).toEqual(['Origine du contenu', expect.stringMatching(/ce qui est cité, déduit ou rédigé/), 'En savoir plus'])
  expect(await switchOf(ui, 'source-type')).toBe('Activé Désactiver')
  expect(await texts(ui, 'memory-card-heading-hierarchy')).toEqual(['Hiérarchie des titres', expect.stringMatching(/un titre principal et des sections ordonnées/), 'En savoir plus'])
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Désactivé Activer')
  // A switch shows the state, its knob at the right when on; fainter where it cannot be changed from here; a lock on what is always on.
  const drawn = async (id: string) => picturesOf(boxOf(await ui.drawn(), `memory-card-${id}`)).map(one => one.props.source).join('')
  const knobOf = async (id: string) => Number(/<circle cx="([\d.]+)"/.exec(await drawn(id))?.[1] ?? NaN)
  expect(await knobOf('source-type')).toBeGreaterThan(await knobOf('heading-hierarchy'))
  for (const id of ['source-type', 'heading-hierarchy']) expect(await drawn(id)).not.toContain('opacity')
  expect(await drawn('languages')).toContain('opacity')
  expect(await knobOf('page-summary')).toBeNaN()
  expect((await texts(ui, 'memory-state-page-summary'))[0]).toBe('Toujours activé')
  // The languages are not turned on from here, and it says where.
  expect((await texts(ui, 'memory-card-languages')).join(' ')).toMatch(/obsidian-router:conventions/)
  expect(await switchOf(ui, 'languages')).toBe('Désactivé -')
  // Four fit here. One the texts do not know yet keeps its own name, on the next.
  expect(await ui.find({ key: 'memory-card-une-nouvelle' })).toBeFalsy()
  await ui.press({ key: 'memory-cards-2' })
  expect((await texts(ui, 'memory-card-une-nouvelle'))[0]).toBe('Une nouvelle')
  expect(await ui.find({ key: 'memory-card-source-type' })).toBeFalsy()
  await ui.press({ key: 'memory-cards-1' })
  // One help at a time, and another page folds it.
  const helps = async () => (await Promise.all(['source-type', 'heading-hierarchy'].map(id => ui.find({ key: `memory-help-${id}` })))).map(Boolean)
  expect(await helps()).toEqual([false, false])
  await ui.press({ key: 'memory-fold-source-type' })
  expect(await helps()).toEqual([true, false])
  expect((await texts(ui, 'memory-help-source-type')).join(' ')).toMatch(/Exemple /)
  expect(((await ui.find({ key: 'memory-guide-source-type' })) as any).props.label).toBe('Lire le guide complet sur GitHub : Origine du contenu')
  await ui.press({ key: 'memory-fold-heading-hierarchy' })
  expect(await helps()).toEqual([false, true])
  await ui.press({ key: 'memory-fold-heading-hierarchy' })
  expect(await helps()).toEqual([false, false])
  await ui.press({ key: 'memory-fold-source-type' })
  await ui.press({ key: 'memory-cards-2' })
  await ui.press({ key: 'memory-cards-1' })
  expect(await helps()).toEqual([false, false])
  await turn(ui, 'heading-hierarchy')
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'install_conventions', args: { vault: 'atelier', ids: ['heading-hierarchy'] } }])
  // Saved, its page is done with; open again, it is read again.
  await showConventions(ui, state)
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Activé Désactiver')
  await ui.unmount()
})

test('done by somebody else meanwhile: not said to be changed here', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = () => ({ installed: [], alreadyPresent: ['heading-hierarchy'], written: false, verified: true })
  await showConventions(ui, state)
  await turn(ui, 'heading-hierarchy')
  expect(await until(ui, { type: 'Text', text: /n’a pas été appliquée/ })).toBe(true)
  expect(await ui.find({ type: 'Text', text: 'C’est changé.' })).toBeFalsy()
  await ui.unmount()
})

test('several files of rules, the new one, or a place not read: no line, and why', async ($, on) => {
  const two = [...AUDIT.candidates, { path: 'wiki-meta/CLAUDE.md', conventions: [] }]
  const { state, ui } = await opened($, on, { audit: { ...AUDIT, candidates: two } })
  for (const [more, said] of [[{ candidates: two }, /plusieurs fichiers/], [{ canonicalFile: 'wiki-meta/conventions.md' }, /plusieurs fichiers/], [{ complete: false }, /n’ont pas pu être lues/]] as const) {
    state.audit = { ...AUDIT, ...more }
    await ui.press({ key: 'memory-door-conventions' })
    await turns(state)
    expect((await texts(ui, 'memory-conventions-note')).join(' ')).toMatch(said)
    expect(await ui.find({ key: 'memory-card-source-type' })).toBeFalsy()
    await ui.press({ key: 'memory-back' })
    expect(await until(ui, { key: 'memory-recent' })).toBe(true)
  }
  await ui.unmount()
})

test('a router that does not say where the rules are: no line, and it is said to be too old', async ($, on) => {
  const { canonicalFile, ...old } = AUDIT
  const { state, ui } = await opened($, on, { audit: old })
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  expect((await texts(ui, 'memory-conventions-note')).join(' ')).toMatch(/trop ancien/)
  expect(await ui.find({ key: 'memory-card-source-type' })).toBeFalsy()
  await ui.unmount()
})

test('the rules moved since the table was drawn: nothing is written, and the page says where they are', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  state.audit = { ...AUDIT, candidates: [], conventionsFile: null, canonicalFile: 'wiki-meta/conventions.md' }
  await turn(ui, 'heading-hierarchy')
  expect(await until(ui, { type: 'Text', text: /n’a pas été appliquée/ })).toBe(true)
  expect(writes(state)).toEqual([])
  expect((await texts(ui, 'memory-conventions-note')).join(' ')).toMatch(/plusieurs fichiers/)
  await ui.unmount()
})

test('the last look overtaken by another reading: it proves nothing, and nothing is written', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  const look = gate()
  state.auditUntil = look.until
  state.audit = { ...AUDIT, candidates: [], conventionsFile: null, canonicalFile: 'wiki-meta/conventions.md' }
  const asked = state.calls.length
  const pressed = turn(ui, 'heading-hierarchy')
  await turns(state)
  expect(state.calls.slice(asked).map(c => c.tool)).toEqual(['audit_vault_conventions'])
  // The other pane reads them too, and has no answer yet.
  const second = gate()
  state.auditUntil = second.until
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await other.press({ key: 'nav-config' })
  await turns(state)
  // For the tile, for the page, the last look, then the other pane's.
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').length).toBe(4)
  look.open()
  await pressed
  expect(await until(ui, { type: 'Text', text: /n’a pas été appliquée/ })).toBe(true)
  expect(writes(state)).toEqual([])
  second.open()
  await turns(state)
  await other.unmount()
  await turns(state)
  await ui.unmount()
})

test('a reading under way when the vault closes is shown when it is back, with its time, and not made again', async ($, on) => {
  const { state, ui } = await opened($, on)
  const before = state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  const late = gate()
  state.auditUntil = late.until
  const pressed = ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  state.list = { ...LIST, vaults: [{ name: 'atelier', type: 'local', path: '/coffres/atelier', online: false }, LIST.vaults[1]] }
  await run($)
  await turns(state)
  late.open()
  await pressed
  await turns(state)
  state.audit = { ...AUDIT, candidates: [{ path: 'CLAUDE.md', conventions: [] }] }
  state.list = LIST
  await run($)
  expect(await until(ui, { key: 'memory-cards-conventions' })).toBe(true)
  await turns(state)
  expect(await switchOf(ui, 'source-type')).toBe('Activé Désactiver')
  expect(await has(ui, /^Lues le /)).toBe(true)
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').length).toBe(before + 1)
  await ui.unmount()
})

test('a reading put out of date while it is being kept leaves the draft of the other pane alone', async ($, on) => {
  const { state, ui } = await opened($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await other.press({ key: 'nav-config' })
  expect(await until(other, { key: 'conv-heading-hierarchy' })).toBe(true)
  await other.press({ key: 'conv-heading-hierarchy' })
  const pending = await texts(other, 'conv-pending')
  expect(pending.length).toBeGreaterThan(0)
  await showConventions(ui, state)
  // Another primary, whose conventions are read for its tile; it closes while the answer is being kept, and they are asked for.
  const boreal = JSON.parse(JSON.stringify(LIST).replaceAll('"atelier"', '"boreal"'))
  const keeping = gate()
  const answering = gate()
  state.auditUntil = answering.until
  state.list = boreal
  await run($)
  await turns(state)
  expect(state.calls.at(-1)).toEqual({ tool: 'audit_vault_conventions', args: { vault: 'boreal' } })
  state.setHeld = { key: 'primaryConventions', until: keeping.until }
  answering.open()
  await turns(state)
  expect(state.setHeld).toBe(undefined)
  state.list = { ...boreal, vaults: [{ ...boreal.vaults[0], online: false }, boreal.vaults[1]] }
  await run($)
  await turns(state)
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  keeping.open()
  await turns(state)
  state.list = LIST
  await run($)
  await turns(state)
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  expect(await until(other, { key: 'conv-pending' })).toBe(true)
  expect(await texts(other, 'conv-pending')).toEqual(pending)
  await other.unmount()
  await ui.unmount()
})

for (const [name, entry] of Object.entries({
  'an entry that already names another vault': { vault: 'recettes', also: ['atelier'], digest: 'empreinte-2' },
  'an entry with a link that may not be named': { hidden: true, digest: null, vault: null, also: [] },
})) {
  test(`${name}: a convention is changed in the vault on screen, never in the other`, async ($, on) => {
    const { state, ui } = await opened($, on, { list: { ...LIST, workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, ...entry } } })
    state.onWrite = applying(state)
    await showConventions(ui, state)
    await turn(ui, 'heading-hierarchy')
    expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
    expect(writes(state).map(c => c.args.vault)).toEqual(['atelier'])
    await ui.unmount()
  })
}

test('the vault on screen changes under a question, or under a press: nothing is written in the new one', async ($, on) => {
  const moved = { vault: 'recettes', also: ['atelier'], digest: 'empreinte-2' }
  // The entry is ahead of the screen; then the screen follows it.
  const ahead = { ...LIST, workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, ...moved } }
  const after = {
    ...ahead,
    workspaceBinding: { ...LIST.workspaceBinding, vault: 'recettes', also: ['atelier'] },
    vaults: [{ name: 'recettes', type: 'local', online: true }, { name: 'atelier', type: 'local', online: true }],
  }
  const { state, ui } = await opened($, on, { list: ahead })
  state.onWrite = applying(state)
  await showConventions(ui, state)
  // The question: gone with the vault it was about.
  await ask(ui, 'source-type')
  expect(await until(ui, { key: 'memory-cards-saving' })).toBe(true)
  state.list = after
  await run($)
  await turns(state)
  expect((await texts(ui, 'memory-head')).includes('recettes')).toBe(true)
  expect(await ui.find({ key: 'memory-cards-saving' })).toBeFalsy()
  // The press: its last look finds another vault, whose conventions are the same.
  state.list = ahead
  await run($)
  await turns(state)
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
  await turns(state)
  await ask(ui, 'heading-hierarchy')
  const setting = gate()
  state.setHeld = { key: 'memoryDoing', until: setting.until }
  const pressed = ui.press({ key: 'memory-cards-save' })
  await turns(state)
  state.list = after
  await run($)
  await turns(state)
  setting.open()
  await pressed
  await turns(state)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('the vault on screen changes during the last look itself: nothing is written', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  const look = gate()
  state.auditUntil = look.until
  const pressed = turn(ui, 'heading-hierarchy')
  await turns(state)
  state.list = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, vault: 'recettes', also: ['atelier'] },
    workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, vault: 'recettes', also: ['atelier'], digest: 'empreinte-2' },
  }
  await run($)
  expect(JSON.stringify(await ui.drawn())).toMatch(/recettes/)
  // Its reading is not asked for yet: that is on a timer, which has not moved.
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').map(c => c.args.vault)).toEqual(['atelier', 'atelier', 'atelier'])
  look.open()
  await pressed
  await turns(state)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

for (const [name, entry] of Object.entries({
  'another one takes its place': { workspaceBinding: { ...LIST.workspaceBinding, vault: 'recettes', also: ['atelier'] } },
  'none is left': { workspaceBinding: null },
})) {
  test(`a question with no digest to go by, and ${name}: it is gone, and does not come back with its vault`, async ($, on) => {
    const hidden = { ...LIST, workspaceBindingOnFile: { hidden: true, digest: null, vault: null, also: [], aliases: 0 } }
    const { state, ui } = await opened($, on, { list: hidden })
    await showConventions(ui, state)
    await ask(ui, 'source-type')
    expect(await until(ui, { key: 'memory-cards-saving' })).toBe(true)
    state.list = { ...hidden, ...entry }
    await run($)
    await turns(state)
    expect(await ui.find({ key: 'memory-cards-saving' })).toBeFalsy()
    state.list = hidden
    await run($)
    await turns(state)
    expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
    expect(await ui.find({ key: 'memory-cards-saving' })).toBeFalsy()
    await ui.unmount()
  })
}

for (const [reason, said] of [
  ['the removal was NOT written. A removal is only written through the router bridge\'s compare-and-swap route, and that route answered HTTP 404', /obsidian-mcp-router-bridge/],
  ['the removal was NOT written. A removal is only written through the router bridge\'s compare-and-swap route, and that route answered HTTP 413', /pas pu être fait en entier/],
  [{ removed: ['source-type'], written: true, verified: false }, /Impossible de savoir\b/],
  ['CLAUDE.md holds more than one copy of source-type (lines 4, 9).', /plusieurs fois/],
  ['[atelier] timed out after 15000ms calling /vault-cas/CLAUDE.md', /Impossible de savoir/],
] as const) {
  test(`the same words as in the other applications: ${said.source} (${typeof reason === 'string' ? reason.slice(-30) : 'not verified'})`, async ($, on) => {
    const { state, ui } = await opened($, on)
    state.onWrite = () => reason
    await showConventions(ui, state)
    await ask(ui, 'source-type')
    expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
    await ui.press({ key: 'memory-cards-save' })
    expect(await until(ui, { type: 'Text', text: said })).toBe(true)
    await ui.unmount()
  })
}

test('several files put in order meanwhile: a press reads again, and the table comes', async ($, on) => {
  const { state, ui } = await opened($, on, { audit: { ...AUDIT, canonicalFile: 'wiki-meta/conventions.md' } })
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-conventions-retry' })).toBe(true)
  state.audit = AUDIT
  await ui.press({ key: 'memory-conventions-retry' })
  expect(await until(ui, { key: 'memory-cards-conventions' })).toBe(true)
  await ui.unmount()
})

test('a vault closed and open again under the page: its lines come back with their time, and no reading is made unasked', async ($, on) => {
  const closed = { ...LIST, vaults: [{ name: 'atelier', type: 'local', path: '/coffres/atelier', online: false }, LIST.vaults[1]] }
  const { state, ui } = await opened($, on)
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  await showConventions(ui, state)
  const asked = reads()
  state.audit = { ...AUDIT, candidates: [{ path: 'CLAUDE.md', conventions: [] }] }
  for (let i = 0; i < 2; i += 1) {
    state.list = closed
    await run($)
    await turns(state)
    expect(await ui.find({ key: 'memory-cards-conventions' })).toBeFalsy()
    state.list = LIST
    await run($)
    await turns(state)
    expect(await switchOf(ui, 'source-type')).toBe('Activé Désactiver')
    expect(await has(ui, /^Lues le \d\d\/\d\d /)).toBe(true)
  }
  expect(reads()).toBe(asked)
  await ui.press({ key: 'memory-back' })
  await showConventions(ui, state)
  expect(reads()).toBe(asked + 1)
  expect(await switchOf(ui, 'source-type')).toBe('Désactivé Activer')
  await ui.unmount()
})

test('opened on a closed vault: read once when it is back, and never again unasked', async ($, on) => {
  const closed = { ...LIST, vaults: [{ name: 'atelier', type: 'local', path: '/coffres/atelier', online: false }, LIST.vaults[1]] }
  const { state, ui } = await opened($, on)
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  await showConventions(ui, state)
  await ui.press({ key: 'memory-back' })
  state.list = closed
  await run($)
  await turns(state)
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  const asked = reads()
  state.audit = { ...AUDIT, candidates: [{ path: 'CLAUDE.md', conventions: [] }] }
  for (const list of [LIST, closed, LIST, LIST]) {
    state.list = list
    await run($)
    await turns(state)
  }
  expect(reads()).toBe(asked + 1)
  expect(await switchOf(ui, 'source-type')).toBe('Désactivé Activer')
  await ui.unmount()
})

test('a change that ended is said although no primary is shown any more, or no project; then not beside another', async ($, on) => {
  const { state, ui } = await opened($, on)
  const list = state.list as typeof LIST
  const none = { ...list, workspaceBinding: null, workspaceBindingOnFile: { digest: 'vide', vault: null, also: [], aliases: 0 }, openVaults: [], defaultVault: null }
  state.onWrite = applying(state)
  await showConventions(ui, state)
  await turn(ui, 'heading-hierarchy')
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  state.list = none as never
  await run($)
  await turns(state)
  expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(false)
  expect(await has(ui, /^atelier : C’est changé/)).toBe(true)
  state.list = JSON.parse(JSON.stringify(list).replaceAll('"atelier"', '"boreal"'))
  await run($)
  await turns(state)
  expect(await has(ui, /C’est changé/)).toBe(false)
  await ui.unmount()
})

test('a change on its way: nothing on the cards can be pressed, not even the guide', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  if (!(await ui.find({ key: 'memory-help-heading-hierarchy' }))) await ui.press({ key: 'memory-fold-heading-hierarchy' })
  const onCards = async () => (await ui.findAll({ type: 'Button' })).map((b: any) => b.key).filter((key: string) => /^memory-(turn|fold|guide|cards|yes|no)/.test(key))
  expect(await onCards()).toContain('memory-guide-heading-hierarchy')
  const looking = gate()
  state.auditUntil = looking.until
  await ui.press({ key: 'memory-turn-heading-hierarchy' })
  void ui.press({ key: 'memory-cards-save' })
  expect(await until(ui, { key: 'memory-help-heading-hierarchy' })).toBe(true)
  expect(await onCards()).toEqual([])
  looking.open()
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  // Done: the page opens again on cards that can be pressed.
  await showConventions(ui, state)
  expect(await onCards()).toContain('memory-turn-heading-hierarchy')
  await ui.unmount()
})

test('a tab left while its change is on its way: said of its vault, whose conventions are not read again', async ($, on) => {
  const { state, ui } = await lots($, on)
  const audits = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  state.onWrite = applying(state)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-recettes' })
  expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
  await turns(state)
  const count = audits()
  const looking = gate()
  state.auditUntil = looking.until
  const pressed = turn(ui, 'heading-hierarchy')
  await turns(state)
  if (await ui.find({ key: 'memory-cards-save' })) void ui.press({ key: 'memory-cards-save' })
  await turns(state)
  expect(state.auditUntil).toBe(undefined)
  await ui.press({ key: 'memory-tab-main' })
  expect(await until(ui, { type: 'Text', text: /^recettes : Changement en cours/ })).toBe(true)
  looking.open()
  await pressed
  await turns(state)
  expect(writes(state).map(c => c.args.vault)).toEqual(['recettes'])
  expect(await until(ui, { type: 'Text', text: 'recettes : C’est changé.' })).toBe(true)
  // The look before the write, and none after it.
  expect(audits()).toBe(count + 1)
  // Another press in this tab is about it alone.
  await ui.press({ key: 'memory-tab-main' })
  expect(await has(ui, /C’est changé/)).toBe(false)
  await ui.unmount()
})

test('the conventions opened again show no line of the last time; « changed » is not said beside another vault', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  await turn(ui, 'heading-hierarchy')
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  state.list = JSON.parse(JSON.stringify(state.list).replaceAll('"atelier"', '"boreal"'))
  await run($)
  await turns(state)
  expect((await texts(ui, 'memory-head')).includes('boreal')).toBe(true)
  expect(await ui.find({ type: 'Text', text: 'C’est changé.' })).toBeFalsy()
  await turns(state)
  // The first one back: said once, not again.
  const other = state.list
  state.list = JSON.parse(JSON.stringify(state.list).replaceAll('"boreal"', '"atelier"'))
  await run($)
  await turns(state)
  expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
  expect(await ui.find({ type: 'Text', text: 'C’est changé.' })).toBeFalsy()
  state.list = other
  await run($)
  await turns(state)
  await ui.press({ key: 'memory-tab-main' })
  await showConventions(ui, state)
  await ui.press({ key: 'memory-back' })
  expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
  state.isAuditHeld = true
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-conventions-note' })).toBe(true)
  expect(await ui.find({ key: 'memory-card-source-type' })).toBeFalsy()
  await ui.unmount()
})

test('turning a convention off is a draft until it is saved, the page says it is for every workspace, and « Annuler » writes nothing', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  expect((await texts(ui, 'memory-page')).join(' ')).toMatch(/Ces règles s’appliquent à tous les workspaces qui utilisent atelier/)
  // Nothing to save before a press.
  expect(await ui.find({ key: 'memory-cards-save' })).toBeFalsy()
  await ask(ui, 'source-type')
  expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
  expect(await Promise.all(['cancel', 'save'].map(async key => ((await ui.find({ key: `memory-cards-${key}` })) as any).props.label))).toEqual(['Annuler', 'Tout enregistrer'])
  // The others stay, and can be drafted too; so does the bar.
  expect(await switchOf(ui, 'source-type')).toBe('Désactivé Activer')
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Désactivé Activer')
  expect(await ui.find({ key: 'memory-cards-bar' })).toBeTruthy()
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-cards-cancel' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  expect(writes(state)).toEqual([])
  // Cancelled, nothing of it is left.
  await showConventions(ui, state)
  expect(await switchOf(ui, 'source-type')).toBe('Activé Désactiver')
  expect(await ui.find({ key: 'memory-cards-save' })).toBeFalsy()
  await ask(ui, 'source-type')
  expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
  await ui.press({ key: 'memory-cards-save' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'install_conventions', args: { vault: 'atelier', ids: [], remove: ['source-type'] } }])
  await showConventions(ui, state)
  expect(await switchOf(ui, 'source-type')).toBe('Désactivé Activer')
  await ui.unmount()
})

test('a vault written on request: the yes is asked, and only then goes with the write', async ($, on) => {
  const { state, ui } = await opened($, on, { list: SOFT })
  state.onWrite = applying(state)
  await showConventions(ui, state)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-cards-save' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state)[0]!.args).toEqual({ vault: 'atelier', ids: ['heading-hierarchy'], confirmSecondaryWrite: true })
  await ui.unmount()
})

test('written on request when it was drafted, freely now: the draft waits, and nothing is written before it is saved', async ($, on) => {
  const { state, ui } = await opened($, on, { list: SOFT })
  await showConventions(ui, state)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
  // The same entry, the same everything but that right: lifted for the whole computer.
  state.list = { ...SOFT, workspaceBinding: { ...SOFT.workspaceBinding, primaryMode: 'writable' } }
  await run($)
  await turns(state)
  expect(writes(state)).toEqual([])
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Activé Désactiver')
  expect(await ui.find({ key: 'memory-cards-save' })).toBeTruthy()
  state.onWrite = applying(state)
  await ui.press({ key: 'memory-cards-save' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state).map(c => c.args)).toEqual([{ vault: 'atelier', ids: ['heading-hierarchy'] }])
  await ui.unmount()
})

test('written on request when it was asked, freely once the yes is pressed, and the panel not told: nothing is written', async ($, on) => {
  const { state, ui } = await opened($, on, { list: SOFT })
  await showConventions(ui, state)
  await ask(ui, 'heading-hierarchy')
  state.list = { ...SOFT, workspaceBinding: { ...SOFT.workspaceBinding, primaryMode: 'writable' } }
  await ui.press({ key: 'memory-cards-save' })
  expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('read-only: the conventions are shown, with why, and no switch can be pressed', async ($, on) => {
  const { state, ui } = await opened($, on, { list: TWO })
  await showConventions(ui, state)
  expect((await texts(ui, 'memory-conventions-note')).join(' ')).toMatch(/Lecture seule dans ce workspace/)
  for (const id of AUDIT.library) expect(await ui.find({ key: `memory-turn-${id}` })).toBeFalsy()
  await ui.press({ key: 'memory-fold-source-type' })
  expect(await ui.find({ key: 'memory-guide-source-type' })).toBeTruthy()
  await ui.unmount()
})

test('a closed vault: its conventions are not asked for, and a button opens it', async ($, on) => {
  const closed = { ...LIST, vaults: [{ name: 'atelier', type: 'local', path: '/coffres/atelier', online: false }, LIST.vaults[1]] }
  const { state, ui } = await opened($, on, { list: closed })
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-conventions-open' })).toBe(true)
  await turns(state)
  expect(state.calls.some(c => c.tool === 'audit_vault_conventions')).toBe(false)
  // Opened meanwhile: the next reading of the vaults brings them.
  state.list = LIST
  await run($)
  expect(await until(ui, { key: 'memory-cards-conventions' })).toBe(true)
  await ui.unmount()
})

for (const isPressedAgain of [false, true]) {
  test(`a closed vault that could not be opened: ${isPressedAgain ? 'nothing once something else was asked' : 'said on its page'}`, async ($, on) => {
    const closed = { ...MORE, vaults: [{ name: 'atelier', type: 'local', path: '/coffres/atelier', online: false }, ...MORE.vaults.slice(1)] }
    const { state, ui } = await lots($, on, { list: closed })
    await ui.press({ key: 'memory-door-conventions' })
    expect(await until(ui, { key: 'memory-conventions-open' })).toBe(true)
    const hold = gate()
    state.knownUntil = hold.until
    const pressed = ui.press({ key: 'memory-conventions-open' })
    await turns(state)
    if (isPressedAgain) {
      await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
      void ui.press({ key: 'memory-open-potager' })
      await turns(state)
      await ui.press({ key: 'memory-tab-main' })
    }
    // Obsidian does not know them any more.
    state.known = []
    hold.open()
    state.knownUntil = undefined
    await pressed
    await turns(state)
    expect(await has(ui, /^Ta demande n’a pas été appliquée/)).toBe(!isPressedAgain)
    expect(await has(ui, /^potager : Ta demande n’a pas été appliquée/)).toBe(isPressedAgain)
    await ui.unmount()
  })
}

test('conventions that cannot be read are said, and asked for again on a press', async ($, on) => {
  const { state, ui } = await opened($, on, { refuse: 'audit_vault_conventions' })
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-conventions-retry' })).toBe(true)
  expect((await texts(ui, 'memory-conventions-note')).join(' ')).toMatch(/Conventions illisibles/)
  state.refuse = undefined
  await ui.press({ key: 'memory-conventions-retry' })
  expect(await until(ui, { key: 'memory-cards-conventions' })).toBe(true)
  await ui.unmount()
})

test('a change the router does not confirm is not said to be done: it stays a draft, and « Annuler » shows what the vault holds', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ installed: [], unknown: ['heading-hierarchy'], verified: true }) })
  await showConventions(ui, state)
  await turn(ui, 'heading-hierarchy')
  expect(await until(ui, { type: 'Text', text: /n’a pas pu être fait en entier/ })).toBe(true)
  expect(await has(ui, /C’est changé/)).toBe(false)
  expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
  await ui.press({ key: 'memory-cards-cancel' })
  await showConventions(ui, state)
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Désactivé Activer')
  await ui.unmount()
})

test('more conventions than the pane has room for: fewer a page, the bar to the others always there, and no grey bar', async ($, on) => {
  const many = Array.from({ length: 14 }, (_, i) => `regle-${String(i).padStart(2, '0')}`)
  const { state, ui } = await opened($, on, { audit: { ...AUDIT, library: many } }, 38)
  await showConventions(ui, state)
  const shown = async () => (await texts(ui, 'memory-cards-conventions')).filter(line => /^Regle \d/.test(line)).map(line => line.replace('Regle ', 'regle-'))
  const steps = async () => (boxOf(await ui.drawn(), 'memory-cards-steps').children as any[]).map(one => (one.key ?? one.props.key).replace('memory-cards-', '')).join(' ')
  // The one in use in every vault, then the first of these.
  expect(await shown()).toEqual(['regle-00', 'regle-01', 'regle-02'])
  expect(await steps()).toBe('before 1 2 3 4 after')
  expect((await texts(ui, 'memory-cards-range'))[0]).toBe('Règles 1 à 4 sur 15')
  await ui.press({ key: 'memory-cards-after' })
  expect(await shown()).toEqual(['regle-03', 'regle-04', 'regle-05', 'regle-06'])
  await ui.press({ key: 'memory-cards-4' })
  expect(await shown()).toEqual(['regle-11', 'regle-12', 'regle-13'])
  expect((await texts(ui, 'memory-cards-range'))[0]).toBe('Règles 13 à 15 sur 15')
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/memory-(list-bar|scroll|thumb)/)
  // The files start again from their own first line.
  await ui.press({ key: 'memory-back' })
  expect(await until(ui, { type: 'Text', text: /^wiki\/etabli\.md$/ })).toBe(true)
  await ui.unmount()
})

for (const second of ['memory-turn-heading-hierarchy', 'memory-fold-heading-hierarchy'])
  test(`two cards pressed before the next drawing (${second}): the draft of the first one stays`, async ($, on) => {
    const { state, ui } = await opened($, on)
    await showConventions(ui, state)
    await Promise.all([ui.press({ key: 'memory-turn-source-type' }), ui.press({ key: second })])
    expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
    expect(await switchOf(ui, 'source-type')).toBe('Désactivé Activer')
    // The second press counts as well, and nothing is written yet.
    if (/turn/.test(second)) expect(await switchOf(ui, 'heading-hierarchy')).toBe('Activé Désactiver')
    else expect(await ui.find({ key: 'memory-help-heading-hierarchy' })).toBeTruthy()
    expect(writes(state)).toEqual([])
    await ui.unmount()
  })

test('a message takes the place of the line above the cards: no card moves, and the message stays from a page to the next', async ($, on) => {
  const many = Array.from({ length: 11 }, (_, i) => `regle-${String(i).padStart(2, '0')}`)
  // A save the router does not confirm: the page stays, with the draft and the message.
  const { state, ui: wide } = await opened($, on, { audit: { ...AUDIT, library: many }, onWrite: () => ({ installed: [], unknown: ['regle-06'], verified: true }) })
  await wide.unmount()
  const names = async (ui: any) => (await texts(ui, 'memory-cards-conventions')).filter(line => /^(Regle \d|Résumé)/.test(line)).map(line => line.replace('Regle ', ''))
  // The lowest pane where four cards fit, with no row to spare.
  const at = (rows: number) => $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: rows } }, surface: 'desktop' })
  let rows = 28
  let ui: any
  for (; ; rows += 0.5) {
    ui = await at(rows)
    await showConventions(ui, state)
    // The first page has a lower card.
    await ui.press({ key: 'memory-cards-2' })
    if ((await names(ui)).length === 4) break
    await ui.press({ key: 'memory-back' })
    await ui.unmount()
  }
  expect(await names(ui)).toEqual(['03', '04', '05', '06'])
  await turn(ui, 'regle-06')
  expect(await until(ui, { type: 'Text', text: /n’a pas pu être fait en entier/ })).toBe(true)
  expect(await names(ui)).toEqual(['03', '04', '05', '06'])
  // Each still whole, with its button.
  for (const id of ['03', '04', '05', '06']) expect(Boolean(await ui.find({ key: `memory-turn-regle-${id}` }))).toBe(true)
  expect((await texts(ui, 'memory-page')).join(' ')).not.toMatch(/Ces règles s’appliquent/)
  await ui.press({ key: 'memory-cards-1' })
  const seen = await names(ui)
  for (const _ of [2, 3]) {
    await ui.press({ key: 'memory-cards-after' })
    seen.push(...(await names(ui)))
  }
  expect(seen.slice(1)).toEqual(many.map(id => id.replace('regle-', '')))
  expect(await has(ui, /n’a pas pu être fait en entier/)).toBe(true)
  await ui.unmount()
})

test('the help unfolded: its text, its example, then its guide, whatever the width', async ($, on) => {
  const { state, ui } = await opened($, on)
  await showConventions(ui, state)
  await ui.press({ key: 'memory-fold-source-type' })
  const WHOLE = ['Origine du contenu', expect.stringMatching(/ce qui est cité/), 'Replier l’aide', expect.stringMatching(/\.$/), expect.stringMatching(/^Exemple /), 'Lire le guide complet sur GitHub']
  expect(await texts(ui, 'memory-card-source-type')).toEqual(WHOLE)
  const guide = JSON.stringify(await ui.find({ key: 'memory-guide-source-type' }))
  // Without the application's own frame, which would make it higher than a line of text.
  expect(guide).toContain('"plain":true')
  // The application refuses the whole pane where something is placed inside a button; this kit does not.
  expect(guide).not.toContain('"absolute"')
  await ui.unmount()
  // As wide as the application gives it.
  const usual = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55 }, surface: 'desktop' })
  expect(await texts(usual, 'memory-card-source-type')).toEqual(WHOLE)
  await usual.unmount()
  const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 50 }, surface: 'desktop' })
  expect(await texts(narrow, 'memory-card-source-type')).toEqual(WHOLE)
  await narrow.unmount()
  // Where no picture can be drawn, the application writes the button's label in its place.
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(((await terminal.find({ key: 'memory-turn-source-type' })) as any).props.label).toBe('Désactiver « Origine du contenu »')
  expect(await texts(terminal, 'memory-card-source-type')).toEqual(WHOLE)
  await terminal.unmount()
})

test('a pane of the usual size is filled: six cards, not one less than it has room for', async ($, on) => {
  // Each says what it does on one line.
  // The first page as it was seen in the application, 55 cells by 45 rows: two of its sentences have 73 and 75 letters, on one line.
  const library = ['path-disambiguation', 'wiki-query-first', 'description-frontmatter', 'auto-enrichment', 'log-discipline', 'claim-citations', 'source-type', 'temporal-validity', 'heading-hierarchy']
  const { state, ui: wide } = await opened($, on, { audit: { ...AUDIT, library } })
  await wide.unmount()
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: 45 } }, surface: 'desktop' })
  await showConventions(ui, state)
  expect((await texts(ui, 'memory-cards-conventions')).filter(line => line === 'En savoir plus').length).toBe(6)
  await ui.unmount()
})

test('a name too long to stand beside its state takes a second line: fewer cards a page', async ($, on) => {
  const many = (name: string) => Array.from({ length: 9 }, (_, i) => `${name}-${i}`)
  const { state, ui: wide } = await opened($, on, { audit: { ...AUDIT, library: many('regle') } })
  await wide.unmount()
  const inSight = async (name: string, rows: number) => {
    state.audit = { ...AUDIT, library: many(name) }
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: rows } }, surface: 'desktop' })
    await showConventions(ui, state)
    const shown = (await texts(ui, 'memory-cards-conventions')).filter(line => line === 'En savoir plus').length
    await ui.press({ key: 'memory-back' })
    await ui.unmount()

    return shown
  }
  // One line more on each of three cards: a height where it costs one of them is found within a card's own.
  const lost = []
  for (const rows of [38, 40, 42, 44]) lost.push((await inSight('regle', rows)) - (await inSight('une-regle-dont-le-nom-est-vraiment-tres-long-a-lire-sur-une-ligne', rows)))
  expect(Math.min(...lost)).toBe(0)
  expect(Math.max(...lost)).toBe(1)
})

test('a convention changed from the other panel under its draft: nothing is left to save, and the cards can be pressed', async ($, on) => {
  const { state, ui } = await opened($, on)
  await showConventions(ui, state)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
  applying(state)('install_conventions', { ids: ['heading-hierarchy'] })
  await $.command.run({ command: 'vaults', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 90 } })
  const old = await $.ui.mount({ ...PANE, requestId: 'vault-panel', surface: 'desktop' })
  expect(await until(old, { key: 'nav-config' })).toBe(true)
  await old.press({ key: 'nav-config' })
  await turns(state)
  await old.unmount()
  expect(await ui.find({ key: 'memory-cards-save' })).toBeFalsy()
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Activé Désactiver')
  await ui.press({ key: 'memory-fold-source-type' })
  expect(await until(ui, { key: 'memory-help-source-type' })).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('the longest help, in a pane of the usual size: the other cards stay whole, as measured in the application', async ($, on) => {
  // « Langues » says more than the others: where it is chosen.
  const library = ['auto-enrichment', 'log-discipline', 'languages']
  const { state, ui: wide } = await opened($, on, { audit: { ...AUDIT, library } })
  await wide.unmount()
  const at = async (rows: number) => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: rows } }, surface: 'desktop' })
    await showConventions(ui, state)
    await ui.press({ key: 'memory-fold-auto-enrichment' })
    // One that has no room keeps its name and its switch, and no sentence.
    expect(Boolean(await ui.find({ key: 'memory-turn-log-discipline' }))).toBe(true)
    const isWhole = (await texts(ui, 'memory-card-log-discipline')).includes('En savoir plus')
    const isThere = Boolean(await ui.find({ key: 'memory-help-auto-enrichment' }))
    await ui.press({ key: 'memory-back' })
    await ui.unmount()

    return [isThere, isWhole]
  }
  expect(await at(45)).toEqual([true, true])
  expect(await at(34)).toEqual([true, false])
})

for (const rows of [22, 26])
  test(`a pane too low for one card (${rows}): part of what it says, a grey bar to the rest, its buttons and the foot always there`, async ($, on) => {
    const { state, ui: wide } = await opened($, on, { list: SOFT, audit: { ...AUDIT, library: ['auto-enrichment', 'log-discipline'] } })
    await wide.unmount()
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 50, scroll: { offset: 0, bodyRows: rows } }, surface: 'desktop' })
    await showConventions(ui, state)
    const readAll = async (where: string, needed: string[]) => {
      const seen = new Set<string>()
      for (let more = true; more; ) {
        for (const line of (await texts(ui, where)).filter(one => !/^([▲▼]|Lignes .*)$/.test(one))) seen.add(line)
        for (const key of needed) expect([key, Boolean(await ui.find({ key }))]).toEqual([key, true])
        more = (await ui.find({ key: 'memory-list-down' }) as any)?.type === 'Button'
        if (more) await ui.press({ key: 'memory-list-down' })
      }

      return [...seen].join(' ')
    }
    await reach(ui, 'auto-enrichment')
    await ui.press({ key: 'memory-fold-auto-enrichment' })
    const help = await readAll('memory-card-part', ['memory-turn-auto-enrichment', 'memory-fold-auto-enrichment', 'memory-back', 'memory-cards-steps'])
    expect(help).toMatch(/^L’assistant repère ce qui mérite.*Selon le mode choisi.*continuent de s’appliquer\. Exemple Après tes essais.*\.$/)
    // What is turned can be saved or forgotten, whatever line of it is read.
    await ui.press({ key: 'memory-turn-auto-enrichment' })
    const asked = await readAll('memory-card-part', ['memory-cards-save', 'memory-cards-cancel', 'memory-back'])
    expect(asked).toMatch(/Exemple Après tes essais.*\.$/)
    await ui.press({ key: 'memory-cards-cancel' })
    await ui.unmount()
  })

test('leaving the tab leaves the choice of a primary: it is not there on the way back', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ ok: true }) })
  const confirm = async () => (await ui.findAll({ type: 'Button' })).some((b: any) => b.key === 'memory-pick-confirm')
  await ui.press({ key: 'memory-pick' })
  // Nothing to confirm before one is picked.
  expect(await confirm()).toBe(false)
  await ui.press({ key: 'memory-pick-vault-recettes' })
  expect(await confirm()).toBe(true)
  await ui.press({ key: 'memory-tab-family' })
  await ui.press({ key: 'memory-tab-main' })
  expect(await until(ui, { key: 'memory-recent' })).toBe(true)
  expect(await ui.find({ key: 'memory-picked' })).toBeFalsy()
  await ui.press({ key: 'memory-pick' })
  expect(await confirm()).toBe(false)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('another primary: one write, the old one kept unless it is unticked', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ ok: true }) })
  const choose = async (keep: boolean) => {
    await ui.press({ key: 'memory-pick' })
    expect(await until(ui, { key: 'memory-pick-rows' })).toBe(true)
    expect([Boolean(await ui.find({ key: 'memory-back' })), Boolean(await ui.find({ key: 'memory-door-conventions' }))]).toEqual([true, false])
    await ui.press({ key: 'memory-pick-vault-recettes' })
    expect(await until(ui, { key: 'memory-picked' })).toBe(true)
    if (!keep) await ui.press({ key: 'memory-keep' })
    // What the press does is said where it is confirmed.
    expect((await texts(ui, 'memory-picked')).join(' ')).toMatch(keep ? /« atelier » restera comme vault secondaire/ : /« atelier » ne sera plus lié à ce projet\. Ses notes ne sont pas effacées/)
    expect(writes(state).length).toBe(keep ? 0 : 1)
    await ui.press({ key: 'memory-pick-confirm' })
    await turns(state)
  }
  await choose(true)
  await choose(false)
  expect(writes(state).map(c => c.tool)).toEqual(['confirm_workspace_binding', 'confirm_workspace_binding'])
  expect(writes(state).map(c => c.args.also)).toEqual([['atelier'], []])
  expect(writes(state)[0]!.args).toMatchObject({ vault: 'recettes', ifBindingDigest: 'empreinte-1', ifNoOtherSpellings: true, open: false })
  // The rights the question gave the former one go with it; none left, none is spoken of.
  expect(writes(state).map(c => c.args.ifAddedTier)).toEqual(['soft', undefined])
  await ui.unmount()
})

test('another primary, the former one the family vault too: no box to let it go, the reason in its place, and it is kept', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, familyVault: 'atelier', familyNames: ['atelier'] } })
  await ui.press({ key: 'memory-pick' })
  await ui.press({ key: 'memory-pick-vault-recettes' })
  expect(await until(ui, { type: 'Text', text: /aussi le vault familial/ })).toBe(true)
  // Said, and not a box to press.
  expect((await ui.findAll({ type: 'Button' })).some((b: any) => b.key === 'memory-keep')).toBe(false)
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-pick-confirm' })
  await turns(state)
  expect(writes(state).map(c => (c.args.also as string[]).includes('atelier'))).toEqual([true])
  await ui.unmount()
})

test('another primary, the former one only another name of the family vault: no box to keep it, the reason in its place, and it leaves', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, familyNames: ['famille', 'atelier'] } })
  await ui.press({ key: 'memory-pick' })
  await ui.press({ key: 'memory-pick-vault-recettes' })
  expect(await until(ui, { type: 'Text', text: /autre nom du vault familial/ })).toBe(true)
  // Said, and not a box to press.
  expect((await ui.findAll({ type: 'Button' })).some((b: any) => b.key === 'memory-keep')).toBe(false)
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-pick-confirm' })
  await turns(state)
  expect(writes(state).map(c => (c.args.also as string[]).includes('atelier'))).toEqual([false])
  await ui.unmount()
})

test('a pause lifted: the right the tile shows goes with it; become another for the whole computer under the question, it is asked again', async ($, on) => {
  const { state, ui, own } = await lots($, on, { list: { ...MORE, workspaceBinding: { ...MORE.workspaceBinding, alsoPaused: ['potager'] } } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-pause-potager' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  Object.assign(own.settings, { fixed: ['potager'], writableEverywhere: ['potager'] })
  await run($)
  await turns(state)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-pause-potager' })
  expect(await until(ui, { key: 'memory-yes' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state).map(c => [c.args.paused, c.args.ifTier])).toEqual([[false, 'writable']])
  await ui.unmount()
})

for (const [what, settings, said] of [['writable everywhere', { fixed: ['atelier'], writableEverywhere: ['atelier'] }, 'writable'], ['read-only everywhere', { fixed: ['atelier'], writableEverywhere: [] }, 'locked']] as const) {
  test(`another primary, the former one become ${what} under the choice: said at once, then written with that`, async ($, on) => {
    const { state, ui, own } = await lots($, on)
    await ui.press({ key: 'memory-pick' })
    await ui.press({ key: 'memory-pick-vault-recettes' })
    expect(await until(ui, { key: 'memory-picked' })).toBe(true)
    expect(await has(ui, /devra demander ton accord/)).toBe(true)
    expect(await has(ui, /réglage commun à tout l’ordinateur/)).toBe(false)
    Object.assign(own.settings, settings)
    await run($)
    await turns(state)
    expect(writes(state)).toEqual([])
    expect(await has(ui, /réglage commun à tout l’ordinateur/)).toBe(true)
    await ui.press({ key: 'memory-pick-confirm' })
    await turns(state)
    expect(writes(state).map(c => c.args.ifAddedTier)).toEqual([said])
    await ui.unmount()
  })
}

test('the enrichment: the mode in force goes with it, and a mode the folder could not keep is said', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ mode: 'off', persisted: false }) })
  await ui.press({ key: 'memory-workspace-open' })
  expect(await until(ui, { key: 'memory-enrichment-off' })).toBe(true)
  await ui.press({ key: 'memory-enrichment-off' })
  expect(await until(ui, { type: 'Text', text: /ne propose rien/ })).toBe(true)
  // A tab only shows: the button under it chooses.
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-enrich-save' })
  expect(await until(ui, { type: 'Text', text: /pas gardé pour les suivantes/ })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'set_auto_enrich_mode', args: { mode: 'off', persist: true, ifMode: 'ClaudeAsk' } }])
  await ui.press({ key: 'memory-enrichment-Hybrid' })
  expect(await until(ui, { type: 'Text', text: /enregistre seul les faits/ })).toBe(true)
  // « Annuler » forgets it, and the mode in force asks for nothing.
  for (const mode of ['ClaudeAsk', 'Hybrid', 'off']) expect(boxOf(await ui.drawn(), `memory-enrichment-${mode}-room`)).toBeTruthy()
  await ui.press({ key: 'memory-enrich-cancel' })
  expect(await ui.find({ key: 'memory-enrich-save' })).toBeFalsy()
  await ui.press({ key: 'memory-enrichment-Hybrid' })
  await ui.press({ key: 'memory-enrichment-ClaudeAsk' })
  expect(await ui.find({ key: 'memory-enrich-save' })).toBeFalsy()
  expect(writes(state).length).toBe(1)
  // The vault's conventions are another page: nothing of the workspace there, nor the button of the primary.
  await ui.press({ key: 'memory-leave' })
  expect(await until(ui, { key: 'memory-recent' })).toBe(true)
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-cards-conventions' })).toBe(true)
  for (const key of ['memory-enrichment-off', 'memory-pick-rows']) expect(boxOf(await ui.drawn(), key)).toBeFalsy()
  await ui.unmount()
})

test('a right ticked for a vault that moves while it is on screen is forgotten, and not offered for another', async ($, on) => {
  const { state, ui } = await opened($, on, { list: TWO })
  await pickRight(ui, 'writable')
  // Another session made another vault the primary, with the same rights: the same press could be offered for it.
  state.list = {
    ...TWO,
    workspaceBinding: { ...TWO.workspaceBinding, vault: 'recettes', also: ['atelier'] },
    workspaceBindingOnFile: { ...TWO.workspaceBindingOnFile, vault: 'recettes', also: ['atelier'], digest: 'empreinte-2' },
  }
  await run($)
  expect(await until(ui, { type: 'Text', text: /n’a pas été appliquée/ })).toBe(true)
  expect(await ui.find({ key: 'memory-rights-confirm' })).toBeFalsy()
  // What it was ticked on comes back: the tick does not.
  await turns(state)
  state.list = TWO
  await run($)
  await turns(state)
  expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
  expect(await ui.find({ key: 'memory-rights-toggle' })).toBeTruthy()
  expect(await ui.find({ key: 'memory-rights-confirm' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('an entry newer than the rights on screen: nothing is offered until both are read together', async ($, on) => {
  const { state, ui } = await opened($, on, {
    onWrite: () => {
      state.isListHeld = true

      return { workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, digest: 'empreinte-2' } }
    },
  })
  await pickRight(ui, 'locked')
  await ui.press({ key: 'memory-rights-confirm' })
  await turns(state)
  expect(writes(state).length).toBe(1)
  expect(await ui.find({ key: 'memory-rights-toggle' })).toBeFalsy()
  await ui.unmount()
})

test('what was shown has moved: said, read again, and never sent a second time', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => "set_primary_vault_mode: this workspace's binding entry now differs from the one this change was made for" })
  await pickRight(ui, 'locked')
  await ui.press({ key: 'memory-rights-confirm' })
  expect(await until(ui, { type: 'Text', text: /n’a pas été appliquée/ })).toBe(true)
  expect(writes(state).length).toBe(1)
  await ui.unmount()
})

for (const [what, more] of Object.entries({
  'an older router, which does not give the entry': { workspaceBindingOnFile: null },
  'an entry stored twice': { workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, aliases: 1 } },
  'an entry with a link that may not be named': { workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, hidden: true } },
  'an entry already moved on': { workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, vault: 'recettes' } },
  'a session held to one vault': { lockedTo: 'atelier' },
})) {
  test(`${what}: the rights and the primary are not offered, the enrichment is`, async ($, on) => {
    const { ui } = await opened($, on, { list: { ...LIST, ...more } })
    expect(await ui.find({ key: 'memory-rights-toggle' })).toBeFalsy()
    expect((await texts(ui, 'memory-main')).join(' ')).toMatch(/ne se changent pas d’ici/)
    await ui.press({ key: 'memory-workspace-open' })
    expect(await until(ui, { key: 'memory-enrichment-off' })).toBe(true)
    await ui.unmount()
  })
}

test('a router without read_recent_files gives the short list, said to be one', async ($, on) => {
  world(on, { recent: null })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^wiki\/courte\.md$/ })).toBe(true)
  expect((await texts(ui, 'memory-recent')).some(line => line.startsWith('Liste courte'))).toBe(true)
  await ui.unmount()
})

for (const [which, vaults, disabled] of [
  ['', [{ name: 'atelier', type: 'local', online: true, path: '/vaults/atelier' }], []],
  [' not declared here', [], [{ name: 'atelier', type: 'remote', awaitingDeclaration: true }]],
] as const) test(`a vault${which} made the primary: what its name stood for as it was shown goes with the change`, async ($, on) => {
  const own = scripts(on)
  // As the router that showed them has them, whatever the file says by now.
  own.family = { ...own.family, marks: { atelier: 'autre' } }
  const state = world(on, { hasScripts: true, list: { ...LIST, vaults: [...vaults], disabled: [...disabled], routerBuild: { ...LIST.routerBuild, marks: { atelier: 'm1', recettes: 'm2' } }, workspaceBinding: null, workspaceBindingOnFile: { digest: 'vide', vault: null, also: [], aliases: 0 }, openVaults: [], defaultVault: null }, onWrite: () => ({ ok: true }) })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-first-primary-choose' })).toBe(true)
  await ui.press({ key: 'memory-first-primary-choose' })
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect((writes(state)[0]!.args as any).ifVaultMarks).toEqual({ atelier: 'm1' })
  await ui.unmount()
})

test('a router started before the update: the primary is not changed without the rights the question spoke of', async ($, on) => {
  scripts(on)
  const state = world(on, { hasScripts: true, list: { ...LIST, routerBuild: { version: '0.141.1' }, workspaceBinding: null, workspaceBindingOnFile: { digest: 'vide', vault: null, also: [], aliases: 0 }, openVaults: [], defaultVault: null }, onWrite: () => ({ ok: true }) })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-first-primary-choose' })).toBe(true)
  await ui.press({ key: 'memory-first-primary-choose' })
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(await has(ui, /routeur plus ancien/)).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('no primary: said, and one is chosen here, after a yes, in one write on the entry shown', async ($, on) => {
  scripts(on)
  const state = world(on, {
    hasScripts: true,
    list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: { digest: 'vide', vault: null, also: [], aliases: 0 }, openVaults: [], defaultVault: null },
    onWrite: () => ({ ok: true }),
  })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-first-primary-choose' })).toBe(true)
  expect((await texts(ui, 'memory-page-primary'))[0]).toBe('Aucun vault principal')
  expect(state.calls.some(c => c.tool === 'read_recent_files')).toBe(false)
  await ui.press({ key: 'memory-first-primary-choose' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  expect(writes(state)).toEqual([])
  const asked = (await texts(ui, 'memory-question')).join(' ')
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: /C’est changé\.$/ })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'confirm_workspace_binding', args: { vault: 'atelier', also: [], ifBindingDigest: 'vide', ifNoOtherSpellings: true, open: false, fromVaultPanel: true, ifNotFamily: true, primaryMode: 'soft' } }])
  // The right it is given is the one the question spoke of.
  expect(asked).not.toMatch(/sans te demander/)
  expect(asked).toMatch(/demandera ton accord/)
  await ui.unmount()
})

test('no primary, and which vault is the family’s not read: none is offered as the first, and why', async ($, on) => {
  world(on, { list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: { digest: 'vide', vault: null, also: [], aliases: 0 }, openVaults: [], defaultVault: null } })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^Les réglages du vault Family ne sont pas encore lus/ })).toBe(true)
  expect(await ui.find({ key: 'memory-first-primary-choose' })).toBeFalsy()
  await ui.unmount()
})

test('a first primary asked about, then the family’s settings unread: the question is gone for good', async ($, on) => {
  const own = scripts(on)
  const state = world(on, {
    hasScripts: true,
    list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: { digest: 'vide', vault: null, also: [], aliases: 0 }, openVaults: [], defaultVault: null },
  })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-first-primary-choose' })).toBe(true)
  await ui.press({ key: 'memory-first-primary-choose' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  const was = own.family
  own.family = { error: 'illisible' } as never
  await run($)
  await turns(state)
  expect(await until(ui, { type: 'Text', text: /^Les réglages du vault Family ne sont pas encore lus/ })).toBe(true)
  own.family = was
  await run($)
  await turns(state)
  expect(await until(ui, { key: 'memory-first-primary-choose' })).toBe(true)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('a hidden primary is not said to be none', async ($, on) => {
  world(on, { list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: { digest: null, vault: null, also: [], hidden: true } } })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^Pas de vault principal à montrer$/ })).toBe(true)
  await ui.unmount()
})

test('a first primary is not offered over one the file already names and the router does not apply yet', async ($, on) => {
  const state = world(on, { list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, isInForce: false }, openVaults: [], defaultVault: null } })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^Pas de vault principal à montrer$/ })).toBe(true)
  expect(await ui.find({ key: 'memory-first-primary-choose' })).toBeFalsy()
  state.list = LIST
  await state.clock!.advance(1_600)
  await turns(state)
  expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
  await ui.unmount()
})

test('a router gone silent: the state is unknown, what was read before is gone, and Retry reads again', async ($, on) => {
  const state = world(on)
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  state.list = null
  await run($)
  expect(await until(ui, { key: 'memory-retry' })).toBe(true)
  expect((await texts(ui, 'memory-message'))[0]).toBe('État inconnu')
  expect(await ui.find({ key: 'memory-main' })).toBeFalsy()
  expect(state.calls.filter(c => !READS.has(c.tool))).toEqual([])
  state.list = LIST
  await ui.press({ key: 'memory-retry' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  // Pressed, on a router that is not connected, it may ask the app to dial it again; nothing else.
  expect(state.calls.map(c => c.tool).filter(tool => !READS.has(tool) && tool !== 'reconnect_session_connector')).toEqual([])
  await ui.unmount()
})

test('closed and unreachable are not the same: a local vault is closed, a remote one does not answer', async ($, on) => {
  const state = world(on, { list: { ...LIST, vaults: [{ name: 'atelier', type: 'local', online: false }] } })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^Vault local fermé, ou qui ne répond pas comme prévu\.$/ })).toBe(true)
  state.list = { ...LIST, vaults: [{ name: 'atelier', type: 'remote', online: false }] }
  await run($)
  expect(await until(ui, { type: 'Text', text: /^Vault distant indisponible : il n’a pas répondu comme prévu\.$/ })).toBe(true)
  await ui.unmount()
})

test('another primary never keeps the files of the former one', async ($, on) => {
  const state = world(on)
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^wiki\/etabli\.md$/ })).toBe(true)
  state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, vault: 'recettes', also: [] } }
  state.recent = { format: 1, recent: { vault: 'recettes', status: 'unreadable', reason: 'history' } }
  await run($)
  expect(await until(ui, { type: 'Text', text: /^recettes$/ })).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^wiki\/etabli\.md$/ })).toBeFalsy()
  await ui.unmount()
})

test('a narrow pane puts the rights under the name', async ($, on) => {
  world(on)
  await start($)
  await run($)
  for (const [bodyColumns, direction] of [[90, 'row'], [40, 'column']] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'desktop' })
    expect(await until(ui, { key: 'memory-main' })).toBe(true)
    expect(boxOf(await ui.drawn(), 'memory-head')?.props?.flexDirection).toBe(direction)
    await ui.unmount()
  }
})

test('the grey bar is pulled by its thumb, and a click above or below it goes one page', async ($, on) => {
  const files = Array.from({ length: 30 }, (_, i) => ({ path: `wiki/note-${i + 1}.md`, at: '2026-12-20T10:00:00.000Z' }))
  const { state, ui } = await opened($, on, { recent: { format: 1, recent: { ...RECENT.recent, total: 30, files } } }, 30)
  const shown = async () => (await texts(ui, 'memory-files')).filter(line => line.startsWith('wiki/')).map(line => Number(/\d+/.exec(line)![0]))
  const size = (await shown()).length
  const rows = (await ui.find({ key: 'memory-list-track' }))!.props.height as number
  const at = async (type: 'down' | 'move' | 'up', y: number) => {
    await ui.pointer({ type, x: 1, y: Math.floor(y), fine: { x: 1, y }, button: 'left', in: 'memory-list-track' } as any)
    await turns(state)
  }
  expect(size).toBe(8)
  // Under the thumb: one page on, a line kept.
  await at('down', rows - 0.1)
  await at('up', rows - 0.1)
  expect((await shown())[0]).toBe(size)
  // Above it: back.
  await at('down', 0.05)
  await at('up', 0.05)
  expect((await shown())[0]).toBe(1)
  // Held by its top, pulled half way, then far past the end: it stops at the last file.
  await at('down', 0.1)
  await at('move', rows / 2)
  const half = (await shown())[0]!
  expect(half).toBeGreaterThan(10)
  expect(half).toBeLessThan(20)
  await at('move', rows * 3)
  expect((await shown()).at(-1)).toBe(30)
  await at('up', rows * 3)
  // Let go, it follows the pointer no more.
  await at('move', 0)
  expect((await shown()).at(-1)).toBe(30)
  await ui.unmount()
})

test('more files than the pane holds: the tile keeps its foot, and two arrows reach every one of them', async ($, on) => {
  const files = Array.from({ length: 30 }, (_, i) => ({ path: `wiki/note-${i + 1}.md`, at: '2026-12-20T10:00:00.000Z' }))
  const { state, ui } = await opened($, on, { recent: { format: 1, recent: { ...RECENT.recent, total: 30, files } } })
  const shown = async () => (await texts(ui, 'memory-files')).filter(line => line.startsWith('wiki/'))
  const page = (await shown()).length
  const seen = new Set(await shown())
  const before = state.calls.length
  expect(seen.size).toBeLessThan(30)
  // The pane is never taller than what it shows: nothing for the application to scroll, so nothing that trembles.
  expect(boxOf(await ui.drawn(), 'memory-tall')).toBeUndefined()
  expect(await ui.find({ key: 'memory-list-up' })).toBeFalsy()
  for (let i = 0; i < 30 && (await ui.find({ key: 'memory-list-down' })); i += 1) {
    await ui.press({ key: 'memory-list-down' })
    await turns(state)
    for (const path of await shown()) seen.add(path)
  }
  expect(seen.size).toBe(30)
  // The end is the last file, never blank lines past it.
  const last = await shown()
  expect([last.length, last.at(-1)]).toEqual([page, 'wiki/note-30.md'])
  expect(await ui.find({ key: 'memory-list-down' })).toBeFalsy()
  while (await ui.find({ key: 'memory-list-up' })) {
    await ui.press({ key: 'memory-list-up' })
    await turns(state)
  }
  expect((await shown())[0]).toBe('wiki/note-1.md')
  // Moving in the list is only drawing.
  expect(state.calls.length).toBe(before)
  await ui.unmount()
})

test('what the list shows: all that fits, never past an end, and everything where no height is known', () => {
  expect(listWindow({ total: 30, rows: 0, taken: 0, top: 9 })).toMatchObject({ top: 0, last: 0, size: 30, isWhole: true, before: 0, after: 0 })
  expect(listWindow({ total: 3, rows: 10, taken: 0, top: 0 }).isWhole).toBe(true)
  const low = listWindow({ total: 30, rows: 10, taken: 0, top: 99 })
  expect(low.size).toBe(5)
  expect(low.top).toBe(25)
  expect(low.after).toBe(25)
})

test('lines of unequal heights: as many as fit from where the list stands, and its end is always reached', () => {
  const at = (top: number) => listWindow({ total: 5, rows: 4, taken: 0, around: 0, fewest: 1, heights: [1, 3, 1, 1, 3], top })
  expect(at(0)).toMatchObject({ top: 0, size: 2, last: 3, after: 1, before: 0 })
  expect(at(1)).toMatchObject({ top: 1, size: 2, after: 2, before: 0 })
  expect(at(9)).toMatchObject({ top: 3, size: 2, after: 3, before: 2 })
  // A line that fills the whole list does not hold it back.
  expect(listWindow({ total: 3, rows: 2, taken: 0, around: 0, fewest: 1, heights: [2, 2, 2], top: 0 }).after).toBe(1)
  // One line at a time: the way back moves too.
  expect([0, 1, 2].map(top => listWindow({ total: 3, rows: 2, taken: 0, around: 0, fewest: 1, heights: [2, 2, 2], top }).before)).toEqual([0, 0, 1])
})

test('three tabs, the memories; the settings are a gear beside the title, with a button that leads back', async ($, on) => {
  const { ui } = await opened($, on)
  const tabs = async () => JSON.stringify(boxOf(await ui.drawn(), 'memory-tabs')).match(/memory-tab-frame-\w+/g)
  expect(await tabs()).toEqual(['memory-tab-frame-main', 'memory-tab-frame-secondary', 'memory-tab-frame-family'])
  expect((await ui.find({ key: 'memory-workspace-open' }))?.props?.label).toBe('Paramètres')
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/🛠/)
  await ui.press({ key: 'memory-workspace-open' })
  expect(await until(ui, { key: 'memory-settings-workspace' })).toBe(true)
  // The settings are no memory: their pages take the place of the tabs, and a button leads back to them.
  expect(boxOf(await ui.drawn(), 'memory-tabs')).toBeFalsy()
  for (const part of ['hooks', 'display', 'admin', 'workspace']) {
    await ui.press({ key: `memory-part-${part}` })
    expect(await until(ui, { key: `memory-settings-${part}` })).toBe(true)
    // The one in sight is no button.
    const drawn = await ui.drawn()
    expect(['workspace', 'hooks', 'display', 'admin'].filter(one => boxOf(drawn, `memory-part-${one}`).type !== 'Button')).toEqual([part])
  }
  await ui.press({ key: 'memory-leave' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  await ui.unmount()
})

test('the library opens and folds without the router, and is drawn for the width of the pane', async ($, on) => {
  const { state, ui } = await opened($, on)
  const before = state.calls.length
  expect(await ui.find({ key: 'memory-brain' })).toBeFalsy()
  await ui.press({ key: 'memory-brain-toggle' })
  expect(await until(ui, { key: 'memory-brain' })).toBe(true)
  expect(await until(ui, { text: /^Ce projet utilise 2 vaults\.$/ })).toBe(true)
  // An image that shows nothing takes the width there is, and its height follows; the picture lies over it, at least as high, cut to it.
  const [blank, over] = (await ui.find({ key: 'memory-brain-picture' })).children
  expect([blank.type, blank.props.height, blank.props.isInteractive ?? false, blank.props.alt]).toEqual(['Svg', undefined, false, ''])
  expect([over.props.position, over.props.top, over.props.bottom, over.props.left, over.props.right, over.props.overflow]).toEqual(['absolute', 0, 0, 0, 0, 'hidden'])
  const [{ props }] = over.children
  expect(props.isInteractive).toBe(true)
  expect(blank.props.width).toBe(props.width)
  expect(blank.props.source.includes(`viewBox="0 0 ${props.width} ${props.height}"`)).toBe(true)
  expect(/preserveAspectRatio="xMidYMin meet"/.test(props.source)).toBe(true)
  const [, wide, high] = /viewBox="\S+ \S+ (\S+) (\S+)"/.exec(props.source)!
  expect(Math.abs(props.height / props.width - Number(high) / Number(wide)) < 0.002).toBe(true)
  // Folded and opened again, it asks nothing of the router.
  await ui.press({ key: 'memory-brain-toggle' })
  await turns(state)
  await ui.press({ key: 'memory-brain-toggle' })
  expect(await until(ui, { key: 'memory-brain' })).toBe(true)
  expect(state.calls.length).toBe(before)
  await ui.press({ key: 'memory-brain-toggle' })
  await turns(state)
  expect(await ui.find({ key: 'memory-brain' })).toBeFalsy()
  await ui.unmount()
})

test('the brain unfolded has the pane to itself, on a memory as in the settings; folded, the same page is back; the gear folds it', async ($, on) => {
  const { state, ui } = await lots($, on)
  const beneath = async () => JSON.stringify(await ui.drawn()).match(/memory-(?:tab-\w+|main|page-\w+|settings-[\w-]+|part-\w+|route-[\w-]+|counts-\w+)/g) ?? []
  const fold = async () => {
    await ui.press({ key: 'memory-brain-toggle' })
    await turns(state)
  }
  const alone = async () => {
    await fold()
    expect(await until(ui, { key: 'memory-brain' })).toBe(true)
    expect(await beneath()).toEqual([])
    // The way to the settings is still there.
    expect(await ui.find({ key: 'memory-workspace-open' })).toBeTruthy()
  }
  for (const page of ['memory-main', 'memory-page-secondary']) {
    if (page !== 'memory-main') await show(ui, state, 'memory-tab-secondary', page)
    const before = await beneath()
    expect(before).toContain(page)
    await alone()
    await fold()
    expect(await ui.find({ key: 'memory-brain' })).toBeFalsy()
    expect(await beneath()).toEqual(before)
  }
  // The gear, pressed from the brain: it is folded, and the settings are shown.
  await alone()
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  expect(await ui.find({ key: 'memory-brain' })).toBeFalsy()
  // In the settings, on a page and on a page within a page; a number typed and not saved is still there.
  await show(ui, state, 'memory-part-display', 'memory-settings-display')
  await ui.input({ key: 'memory-count-primary', text: '12', kind: 'change' })
  const display = await beneath()
  await alone()
  await fold()
  expect(await beneath()).toEqual(display)
  expect((await ui.find({ key: 'memory-count-primary' }))?.props?.value).toBe('12')
  await show(ui, state, 'memory-part-admin', 'memory-settings-admin')
  await show(ui, state, 'memory-route-vault-create', 'memory-settings-vault-create')
  await alone()
  await fold()
  expect(await ui.find({ key: 'memory-settings-vault-create' })).toBeTruthy()
  await ui.unmount()
})

test('the gear is always there: from a memory to the settings, lit in them and back to the vaults, and over them it only folds the brain', async ($, on) => {
  const { state, ui } = await lots($, on)
  const gear = async () => (await ui.find({ key: 'memory-workspace-open' }))!
  const press = async () => {
    await ui.press({ key: 'memory-workspace-open' })
    await turns(state)
  }
  const outside = await gear()
  expect(outside.props.label).toBe('Paramètres')
  await press()
  expect(await ui.find({ key: 'memory-settings-workspace' })).toBeTruthy()
  // In them it is lit: not the picture it is from the vaults.
  const within = await gear()
  expect(within.props.label).toBe('Retour aux vaults')
  expect(picturesOf(within).map(one => one.props.source)).not.toEqual(picturesOf(outside).map(one => one.props.source))
  await press()
  expect([Boolean(await ui.find({ key: 'memory-main' })), Boolean(boxOf(await ui.drawn(), 'memory-settings-workspace'))]).toEqual([true, false])
  expect((await gear()).props.label).toBe('Paramètres')
  // The brain over a page of the settings: the same page, with what was typed in it, and not the vaults.
  await press()
  await show(ui, state, 'memory-part-display', 'memory-settings-display')
  await ui.input({ key: 'memory-count-primary', text: '12', kind: 'change' })
  await ui.press({ key: 'memory-brain-toggle' })
  expect(await until(ui, { key: 'memory-brain' })).toBe(true)
  await press()
  expect(await ui.find({ key: 'memory-brain' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-settings-display' })).toBeTruthy()
  expect((await ui.find({ key: 'memory-count-primary' }))?.props?.value).toBe('12')
  await ui.unmount()
})

test('the brain is a button of pictures beside the gear, at the right of the title', async ($, on) => {
  const { ui } = await lots($, on)
  const keys = JSON.stringify(await ui.drawn()).match(/"key":"memory-(?:brain-toggle|workspace-open)"/g) ?? []
  expect([...new Set(keys)].map(one => one.slice(14, -1))).toEqual(['brain-toggle', 'workspace-open'])
  const brain = (await ui.find({ key: 'memory-brain-toggle' }))!
  expect(picturesOf(brain).length).toBeGreaterThan(0)
  expect(textsOf(brain.children).join('')).not.toMatch(/[▴▾]/)
  await ui.unmount()
})

test('the tabs tighten only in a pane too narrow for them, then lose their frames', () => {
  const labels = ['Principale', 'Secondaire', 'Family', 'Workspace']
  expect(tabPad(labels, 90)).toBe(2)
  expect(tabPad(labels, 62)).toBe(2)
  expect(tabPad(labels, 61)).toBe(1)
  expect(tabPad(labels, 40)).toBe(null)
})

test('nothing in the console: the command says so, and a restored pane is closed', async ($, on) => {
  const state = world(on)
  await start($, 'terminal')
  expect((await run($)).text).toBe('Ce panneau ne s’affiche pas dans le terminal : ouvre ce projet dans Claude Desktop.')
  expect(state.opened).not.toContain('memory-panel')
  await closesRestored($, state)
})

test('nothing where the panel is off: a restored pane is closed, and nothing is read', async ($, on) => {
  const state = world(on, { env: { OBSIDIAN_ROUTER_NO_VAULT_PANEL: '1' } })
  await start($)
  await closesRestored($, state)
})

test('the files kept from another vault are never given to this one', () => {
  const snap: any = { primary: { name: 'recettes', type: 'local', online: true }, activity: {} }
  const held = { vault: 'atelier', recent: RECENT.recent, refusedRule: null }
  const from = { label: 'p', snap, error: null, isRefusal: false }
  expect(memoryFacts({ ...from, held }).recent).toEqual({ status: 'reading' })
  expect(memoryFacts({ ...from, held: { ...held, vault: 'recettes' } }).recent).toEqual(RECENT.recent)
})

const recentReads = (state: State) => state.calls.filter(c => c.tool === 'read_recent_files').length
const runVaults = ($: any) =>
  $.command.run({ command: 'vaults', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 90 } })
// The kit cannot raise the person's own close (×): what it ends is not tested here.
test('the last files are read only while this pane is open', async ($, on) => {
  const state = world(on)
  await start($)
  await runVaults($)
  expect(recentReads(state)).toBe(0)
  await run($)
  await state.clock?.advance(1)
  expect(recentReads(state)).toBe(1)
})

test('a pane the app restored, opened by no command, reads what it lacks', async ($, on) => {
  const state = world(on)
  await start($)
  // The start's own reading is over: nothing but this pane asks for the files.
  for (let i = 0; i < 20; i += 1) await state.clock?.advance(1)
  expect(state.calls.length > 0 && recentReads(state) === 0).toBe(true)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await state.clock?.advance(1)
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  expect(recentReads(state)).toBe(1)
  await ui.unmount()
})

test('a new session starts on the first tab', async ($, on) => {
  world(on)
  await start($)
  await run($)
  const first = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await first.press({ key: 'memory-tab-secondary' })
  expect(await until(first, { key: 'memory-page-secondary' })).toBe(true)
  await first.unmount()
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  await ui.unmount()
})

test('restored while the start still reads the router, it adds no second reading', async ($, on) => {
  const state = world(on)
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 20; i += 1) await state.clock?.advance(1)
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  expect(state.calls.filter(c => c.tool === 'list_vaults').length).toBe(1)
  expect(recentReads(state)).toBe(1)
  await ui.unmount()
})

test('files that never come hold back neither the command nor the vault', async ($, on) => {
  const state = world(on, { isRecentHeld: true })
  await start($)
  await run($)
  await runVaults($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^Lecture des derniers fichiers…$/ })).toBe(true)
  expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
  expect(state.calls.filter(c => c.tool === 'list_vaults').length > 1).toBe(true)
  await ui.unmount()
})

test('a vault the router has no line for is neither local nor remote, nor said to be closed', () => {
  const from = { label: 'p', error: null, isRefusal: false, held: null }
  const vaultOf = (type: string | null) =>
    (memoryFacts({ ...from, snap: { primary: { name: 'a', type, online: false }, activity: {} } as any }).project as any).vaults[0]
  expect([vaultOf(null).kind, vaultOf(null).state]).toEqual([null, 'not-checked'])
  expect([vaultOf('local').kind, vaultOf('local').state]).toEqual(['local', 'closed'])
  expect([vaultOf('remote').kind, vaultOf('remote').state]).toEqual(['remote', 'unreachable'])
})

test('a reading still on its timer when the session ends asks nothing', async ($, on) => {
  const state = world(on)
  await start($)
  await run($)
  expect(recentReads(state)).toBe(0)
  await start($)
  for (let i = 0; i < 20; i += 1) await state.clock?.advance(1)
  expect(recentReads(state)).toBe(0)
})

test('an answer about another vault is not shown under this one', async ($, on) => {
  world(on, { recent: { format: 1, recent: { ...RECENT.recent, vault: 'recettes' } } })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^wiki\/courte\.md$/ })).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^wiki\/etabli\.md$/ })).toBeFalsy()
  await ui.unmount()
})

test('a binding the router could not read is not "no primary"', async ($, on) => {
  world(on, { list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: null, openVaults: [], defaultVault: null } })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^Pas de vault principal à montrer$/ })).toBe(true)
  await ui.unmount()
})

test('a failure that says nothing is a failure all the same', () => {
  const snap: any = { primary: { name: 'atelier', type: 'local', online: true }, activity: {} }
  expect(memoryFacts({ label: 'p', snap, error: '', isRefusal: false, held: null }).project.status).toBe('silent')
})

test('a session started while the pane was opening does not leave the old one polling', async ($, on) => {
  const state = world(on)
  await start($)
  const opened = new Promise<void>(done => (state.onOpen = done))
  const held = new Promise<void>(done => (state.release = done))
  state.holdOpen = held
  const running = run($)
  await opened
  await start($)
  for (let i = 0; i < 20; i += 1) await state.clock?.advance(1)
  const before = state.calls.length
  state.release?.()
  expect((await running).text).toBe('L’aperçu a été fermé pendant son ouverture.')
  for (let i = 0; i < 20; i += 1) await state.clock?.advance(1)
  // Neither the files, nor the vaults: the new session's own reading is not overtaken.
  expect(state.calls.length).toBe(before)
  // Nor later: the vault pane's own polling goes on, without this pane's files.
  await state.clock?.advance(130_000)
  for (let i = 0; i < 20; i += 1) await state.clock?.advance(1)
  expect(state.calls.length > before).toBe(true)
  expect(recentReads(state)).toBe(0)
})

test("the last session's failure is not said under the next one's project", async ($, on) => {
  const state = world(on, { list: null })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^État inconnu$/ })).toBe(true)
  // The next session's router has not answered yet.
  state.isListHeld = true
  await start($)
  expect(await until(ui, { type: 'Text', text: /^Lecture en cours…$/ })).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^État inconnu$/ })).toBeFalsy()
  await ui.unmount()
})

test('files the permissions refuse: the short list, and the rule that would allow the whole one', async ($, on) => {
  world(on, { refuse: 'read_recent_files' })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^wiki\/courte\.md$/ })).toBe(true)
  expect((await texts(ui, 'memory-recent')).join(' ')).toMatch(/refusé la liste complète.*mcp__\w[\w-]*__read_recent_files/)
  await ui.unmount()
})

test('a router the permissions refuse: the rule to add, not the vault pane\'s own long text', async ($, on) => {
  world(on, { refuse: 'list_vaults' })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-retry' })).toBe(true)
  const said = await texts(ui, 'memory-message')
  expect(said.length).toBe(3)
  expect(said[1]).toBe('L’application a refusé la lecture du routeur.')
  expect(said[2]).toMatch(/mcp__\w[\w-]*__list_vaults$/)
  await ui.unmount()
})

const UNBOUND = { ...LIST, workspaceBinding: null, openVaults: [], defaultVault: null }
const listReads = (state: State) => state.calls.filter(c => c.tool === 'list_vaults').length

test('alone on screen, the pane polls by itself, and follows the model\'s calls to the router', async ($, on) => {
  // Unbound, the vault pane does not open; and there is no band.
  const state = world(on, { list: UNBOUND, env: { OBSIDIAN_ROUTER_NO_VAULT_BAND: '1' } })
  on('tool.call', () => ({ result: 'ok' }))
  await start($)
  await turns(state)
  const call = () => $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__lock_vault', vault: 'atelier' } as any)
  const idle = listReads(state)
  await call()
  await state.clock?.advance(130_000)
  await turns(state)
  expect(listReads(state)).toBe(idle)
  await run($)
  await turns(state)
  expect(state.opened).toEqual(['memory-panel'])
  const opened = listReads(state)
  await call()
  await turns(state)
  expect(listReads(state)).toBe(opened + 1)
  await state.clock?.advance(130_000)
  await turns(state)
  expect(listReads(state)).toBe(opened + 2)
})

test('a terminal that attaches closes the pane and ends its polling', async ($, on) => {
  const state = world(on, { list: UNBOUND, env: { OBSIDIAN_ROUTER_NO_VAULT_BAND: '1' } })
  on('session.surfaces', () => ({ value: [] }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  await $.session.start({ cwd: '/projet-fictif', isInteractive: true } as any)
  await turns(state)
  await run($)
  await turns(state)
  expect(state.opened).toEqual(['memory-panel'])
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
  expect(state.closed).toContain('memory-panel')
  const before = state.calls.length
  await state.clock?.advance(130_000)
  await turns(state)
  expect(state.calls.length).toBe(before)
})

for (const held of ['vault-panel', 'memory-panel']) {
  test(`a terminal's late close of ${held} leaves the next session's pane alone`, async ($, on) => {
    const state = world(on, { list: UNBOUND, env: { OBSIDIAN_ROUTER_NO_VAULT_BAND: '1' } })
    on('session.surfaces', () => ({ value: [] }))
    on('session.attach', (_, e) => ({ clientId: e.clientId }))
    await $.session.start({ cwd: '/projet-fictif', isInteractive: true } as any)
    await turns(state)
    await run($)
    await turns(state)
    const hold = gate()
    state.closeHeld = { id: held, until: hold.until }
    const attaching = $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
    await turns(state)
    expect(state.closed).toContain(held)
    const closed = state.closed.length
    state.closeHeld = undefined
    await start($)
    await turns(state)
    await run($)
    await turns(state)
    hold.open()
    await attaching
    expect(state.closed.slice(closed)).not.toContain('memory-panel')
    const before = listReads(state)
    await state.clock?.advance(130_000)
    await turns(state)
    expect(listReads(state)).toBe(before + 1)
  })
}

test("a drawing made while a session starts never puts its name on the last one's vault", async ($, on) => {
  const state = world(on)
  await start($)
  await run($)
  const first = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(first, { key: 'memory-main' })).toBe(true)
  await first.unmount()
  const hold = gate()
  // The first thing a start writes: the vaults kept are still the last session's.
  state.setHeld = { key: 'familyAccess', until: hold.until }
  const starting = $.session.start({ cwd: '/autre-projet', surface: 'desktop', isInteractive: true })
  await turns(state)
  expect(state.setHeld).toBe(undefined)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'memory-main' })).toBeFalsy()
  expect((await texts(ui, 'memory-message'))[0]).toBe('Lecture en cours…')
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/atelier/)
  // The settings name the new project, and nothing of the last one's.
  await ui.press({ key: 'memory-workspace-open' })
  expect((await texts(ui, 'memory-settings-context')).join(' ')).toMatch(/autre-projet/)
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/atelier|projet-fictif/)
  await ui.press({ key: 'memory-leave' })
  hold.open()
  await starting
  await turns(state)
  // And the new session's own reading ends on its vault.
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  await ui.unmount()
})

for (const held of ['localAutoOpen', 'env'] as const) {
  test(`a start overtaken by another changes neither the newer one's vaults nor its settings (${held})`, async ($, on) => {
    const state = world(on)
    await start($)
    const hold = gate()
    if (held === 'env') {
      state.envHeld = hold.until
      state.env = { OBSIDIAN_ROUTER_NO_VAULT_PANEL: '1' }
    } else {
      state.setHeld = { key: held, until: hold.until }
    }
    const overtaken = start($)
    await turns(state)
    state.envHeld = undefined
    state.env = {}
    await start($)
    await run($)
    await turns(state)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await until(ui, { key: 'memory-main' })).toBe(true)
    const closed = state.closed.length
    hold.open()
    await overtaken
    await ui.unmount()
    const after = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await after.drawn()
    expect(await after.find({ key: 'memory-main' })).toBeTruthy()
    await turns(state)
    expect(state.closed.length).toBe(closed)
    await after.unmount()
  })
}


// ---- The other vaults, the family's, the workspace, the administration ------------

const PLACES = { recettes: 'thisMachine', potager: 'thisMachine', famille: 'byAddress', cercle: 'byAddress' }
// Two linked vaults, one of them closed; two others registered.
const MORE = {
  ...LIST,
  workspaceBinding: { ...LIST.workspaceBinding, also: ['recettes', 'potager'], secondaryModes: { recettes: 'soft', potager: 'locked' } },
  workspaceBindingOnFile: { ...LIST.workspaceBindingOnFile, also: ['recettes', 'potager'] },
  vaults: [
    ...LIST.vaults,
    { name: 'potager', type: 'local', online: false, path: '/vaults/potager' },
    { name: 'famille', type: 'remote', online: true },
    { name: 'cercle', type: 'remote', online: true },
  ],
}
type Scripts = {
  runs: string[][]
  settings: { counts: Record<string, number>; hidesFamily: boolean; fixed: string[]; writableEverywhere: string[] }
  family: Record<string, any>
  hooks: { alwaysOn: string[]; optIn: { name: string; enabled: boolean; global: boolean }[] }
  /** The folder the session is in. */
  cwd?: string
  /** The script whose next write is refused. */
  fails?: string
  /** The addresses handed to the system. */
  links: string[]
  urls: string[]
  /** No program opens an address; or the one that does answers once this ends. */
  hasNoBrowser?: boolean
  slowBrowser?: Promise<void>
  /** The answers wait for the test. */
  until?: Promise<void>
  /** The next reading of the hooks: what they are now, answered once this ends. */
  slowHooks?: Promise<void>
}

/** The person's own scripts, as the pane calls them: what each holds, and every write asked. */
function scripts(on: On, given: Partial<Scripts> = {}): Scripts {
  const held: Scripts = {
    runs: [],
    links: [],
    urls: [],
    settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: [], writableEverywhere: [] },
    family: {
      familyVault: 'famille', invalid: false, familyNames: ['famille'], allowWorkspaceActivation: true, sessionJournal: false, savedHere: false, activeHere: false,
      activeWorkspaceCount: 0, openVaults: [], openable: ['atelier', 'recettes', 'potager', 'cercle'], vaults: ['atelier', 'recettes', 'potager', 'famille', 'cercle'], places: PLACES, listen: {}, appliesAfterReload: true,
    },
    hooks: { alwaysOn: ['wiki-query-first'], optIn: [{ name: 'vault-link-linter', enabled: false, global: false }] },
    ...given,
  }
  on('session.cwd', () => ({ value: held.cwd ?? '/projet-fictif' }))
  const after = (args: string[], name: string) => args[args.indexOf(name) + 1]!
  on('process.run', async (_, e) => {
    const [, file = '', ...args] = e.argv as string[]
    await held.until
    if (e.argv[0] !== 'node') await held.slowBrowser
    const answer = (stdout: unknown, exitCode = 0) => ({ value: { exitCode, stdout: stdout === null ? '' : JSON.stringify(stdout), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const name = file.split('/').at(-1)!
    held.links.push(...(e.argv as string[]).filter(a => a.startsWith('obsidian://')))
    held.urls.push(...(e.argv as string[]).filter(a => a.startsWith('https://')))
    if (held.hasNoBrowser && e.argv[0] !== 'node') return answer(null, 1)
    if (e.argv[0] !== 'node' || !['panel-settings.mjs', 'family-access.mjs', 'workspace-hooks.mjs'].includes(name)) return answer(null)
    if (args[0] !== 'status') {
      held.runs.push([name, ...args])
      if (held.fails === name) return answer({ error: 'refus inventé' }, 1)
      if (held.fails === 'moved') return answer({ error: name === 'family-access.mjs' ? 'the settings changed since this was shown. Nothing was changed; look again and retry.' : 'changed meanwhile', isStale: true }, 1)
    }
    if (name === 'panel-settings.mjs') {
      if (args[0] === 'count') for (const one of after(args, '--most').split(',')) held.settings.counts[one.split(':')[0]!] = Number(one.split(':')[1])
      if (args[0] === 'family-tab') held.settings.hidesFamily = args.includes('--hidden')

      return answer(held.settings)
    }
    if (name === 'workspace-hooks.mjs') {
      if (args[0] === 'status' && held.slowHooks) {
        const released = held.slowHooks
        held.slowHooks = undefined
        const asItWas = answer(held.hooks)
        await released

        return asItWas
      }
      if (args.includes('--hooks')) {
        const said = JSON.parse(after(args, '--hooks')) as { on: string[]; off: string[] }
        held.hooks.optIn = held.hooks.optIn.map(h => ({ ...h, enabled: said.on.includes(h.name) || (h.enabled && !said.off.includes(h.name)) }))
      } else if (args[0] === 'set') held.hooks.optIn = held.hooks.optIn.map(h => (h.name === after(args, '--hook') ? { ...h, enabled: args.includes('--on') } : h))

      return answer(held.hooks)
    }
    // As the script itself: what the pane showed has to hold still.
    if (args.includes('--expect-vault') && after(args, '--expect-vault') !== held.family.familyVault) return answer({ error: 'the settings changed since this was shown. Nothing was changed; look again and retry.', isStale: true }, 1)
    if (args[0] === 'open' && args.includes('--vaults')) {
      const { on: added = [], off: removed = [] } = JSON.parse(after(args, '--vaults')) as { on?: string[]; off?: string[] }
      held.family.openVaults = [...held.family.openVaults.filter((n: string) => ![...added, ...removed].includes(n)), ...added]
    } else if (args[0] === 'open') held.family.openVaults = [...held.family.openVaults.filter((n: string) => n !== after(args, '--vault')), ...(args.includes('--on') ? [after(args, '--vault')] : [])]
    if (args[0] === 'allow') held.family.allowWorkspaceActivation = args.includes('--on')
    if (args.includes('--with-option')) held.family.allowWorkspaceActivation = true
    if (args[0] === 'activate') Object.assign(held.family, { savedHere: args.includes('--on'), activeHere: args.includes('--on') })
    if (args[0] === 'family') Object.assign(held.family, { familyVault: after(args, '--vault'), familyNames: [after(args, '--vault')], savedHere: args.includes('--activate'), activeHere: args.includes('--activate') })

    return answer(held.family)
  })

  return held
}

const lots = async ($: any, on: On, given: Partial<State> = {}, held: Partial<Scripts> = {}, bodyRows = 120) => {
  const own = scripts(on, held)
  const said = await opened($, on, { list: MORE, onWrite: () => ({ ok: true }), hasScripts: true, ...given }, bodyRows)

  return { ...said, own }
}
const show = async (ui: any, state: State, key: string, page: string) => {
  await ui.press({ key })
  expect(await until(ui, { key: page })).toBe(true)
  await turns(state)
}
const has = async (ui: any, text: RegExp) => Boolean(await ui.find({ type: 'Text', text }))
const FAMILY_ON = { familyVault: 'famille', invalid: false, familyNames: ['famille'], allowWorkspaceActivation: true, sessionJournal: false, savedHere: true, activeHere: true, activeWorkspaceCount: 1, openVaults: [], openable: ['atelier', 'recettes', 'potager', 'cercle'], vaults: ['atelier', 'recettes', 'potager', 'famille', 'cercle'], places: PLACES, listen: {}, appliesAfterReload: true }

test('the secondaries: each its tile, its own rights and buttons; a right is changed in the vault it was ticked in', async ($, on) => {
  const { state, ui } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect((await texts(ui, 'memory-page-secondary'))[0]).toBe('Mes vaults (2)')
  expect(await ui.find({ key: 'memory-open-potager' })).toBeTruthy()
  expect(await ui.find({ key: 'memory-open-recettes' })).toBeFalsy()
  await ui.press({ key: 'memory-rights-toggle-potager' })
  expect(await until(ui, { key: 'memory-tier-writable' })).toBe(true)
  // Only the tile it was pressed in unfolds.
  expect(JSON.stringify(boxOf(await ui.drawn(), 'memory-vault-recettes'))).not.toContain('memory-tier-')
  await ui.press({ key: 'memory-tier-writable' })
  expect(await until(ui, { key: 'memory-rights-confirm' })).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-rights-confirm' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'set_secondary_vault_mode', args: { vault: 'potager', mode: 'writable', ifTier: 'writable', ifBindingDigest: 'empreinte-1' } }])
  await ui.unmount()
})

test('a pause waits for a yes: a limit to that vault may be lost; it names the one vault', async ($, on) => {
  const { state, ui } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await has(ui, /^Mes vaults/)).toBe(true)
  await ui.press({ key: 'memory-pause-recettes' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  // The question is alone: the count of the vaults is of no use to answer it.
  expect(await has(ui, /^Mes vaults/)).toBe(false)
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state).map(c => c.args)).toEqual([{ vault: 'recettes', paused: true, ifBindingDigest: 'empreinte-1' }])
  await ui.unmount()
})

test('the entry moved since the tile was drawn: the router refuses, it is said, and nothing is sent again', async ($, on) => {
  const { state, ui } = await lots($, on, { onWrite: tool => `${tool}: this workspace's binding entry now differs from the one this change was made for (another session changed it). NOTHING WAS RECORDED.` })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-pause-recettes' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: /^Ta demande n’a pas été appliquée/ })).toBe(true)
  await turns(state)
  expect(writes(state).length).toBe(1)
  await ui.unmount()
})

test('a closed vault Obsidian does not list is not offered to open', async ($, on) => {
  const { state, ui } = await lots($, on, { known: ['/coffres/atelier'] })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await ui.find({ key: 'memory-open-potager' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-pause-potager' })).toBeTruthy()
  await ui.unmount()
})

test('a yes that arrives once its question is gone sends nothing', async ($, on) => {
  const { state, ui } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  await ui.press({ key: 'memory-tick-right-potager' })
  await ui.press({ key: 'memory-move-left' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  // Both presses were made on the same drawing.
  await Promise.all([ui.press({ key: 'memory-no' }), ui.press({ key: 'memory-yes' })])
  await turns(state)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('activating it where that is turned off for the whole computer: the question says that too', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, allowWorkspaceActivation: false, savedHere: false, activeHere: false, activeWorkspaceCount: 0 } })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-family-access' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  expect(await has(ui, /coupée pour tout l’ordinateur/)).toBe(true)
  await ui.unmount()
})

test('another family vault chosen since the switch was drawn: the press activates nothing', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-tab-family', 'memory-page-family')
  // Read again as the page opens, and answered under the question.
  const hold = gate()
  own.until = hold.until
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  Object.assign(own.family, { familyVault: 'cercle', familyNames: ['cercle'] })
  const pressed = ui.press({ key: 'memory-family-access' })
  hold.open()
  await pressed
  await turns(state)
  expect(await until(ui, { type: 'Text', text: /^Ta demande n’a pas été appliquée/ })).toBe(true)
  // Whatever was sent named the vault that was on screen, which the script refuses.
  for (const sent of own.runs) expect(sent.slice(0, 5)).toEqual(['family-access.mjs', 'activate', '--on', '--expect-vault', 'famille'])
  expect([own.family.activeHere, own.family.savedHere]).toEqual([false, false])
  await ui.unmount()
})

test('a tab left while its vaults were being read: the next ones are not asked', async ($, on) => {
  const { state, ui } = await lots($, on)
  state.calls.length = 0
  state.isRecentHeld = true
  await ui.press({ key: 'memory-tab-secondary' })
  await turns(state)
  await ui.press({ key: 'memory-tab-main' })
  state.isRecentHeld = false
  // The one that hangs is given up.
  await state.clock!.advance(60_000)
  await turns(state)
  expect(state.calls.filter(c => c.tool === 'read_recent_files' && c.args.vault === 'recettes').length).toBe(1)
  expect(state.calls.some(c => c.tool === 'read_recent_files' && c.args.vault === 'potager')).toBe(false)
  await ui.unmount()
})

test('a vault is linked, or taken away, after a yes, with the others kept and on the entry shown', async ($, on) => {
  const { state, ui } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  // The family's own vault is never offered as an ordinary one.
  expect(await ui.find({ key: 'memory-tick-left-famille' })).toBeFalsy()
  // An arrow with nothing ticked on its side says so, and asks nothing.
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { type: 'Text', text: /^Coche d’abord un vault parmi les vaults disponibles/ })).toBe(true)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  await ui.press({ key: 'memory-tick-left-cercle' })
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  const sent = { vault: 'atelier', ifBindingDigest: 'empreinte-1', ifNoOtherSpellings: true, open: false, fromVaultPanel: true }
  expect(writes(state)).toEqual([{ tool: 'confirm_workspace_binding', args: { ...sent, ifNotFamily: true, ifAddedTier: 'soft', also: ['recettes', 'potager', 'cercle'] } }])
  await turns(state)
  expect(await until(ui, { key: 'memory-tick-right-potager' })).toBe(true)
  await ui.press({ key: 'memory-tick-right-potager' })
  await ui.press({ key: 'memory-move-left' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state).slice(1)).toEqual([{ tool: 'confirm_workspace_binding', args: { ...sent, ifNotFamily: true, also: ['recettes'] } }])
  await ui.unmount()
})

test('an addition asked about, then this session locked to another vault: the question does not come back with the links', async ($, on) => {
  const { state, ui } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  await ui.press({ key: 'memory-tick-left-cercle' })
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  state.list = { ...MORE, lockedTo: 'potager' } as never
  await run($)
  await turns(state)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  state.list = MORE
  await run($)
  await turns(state)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-move-right' })).toBeTruthy()
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('a vault to add that became read-only under the question: it is asked again, not redrawn over the old answer', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  await ui.press({ key: 'memory-tick-left-cercle' })
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  Object.assign(own.settings, { fixed: ['cercle'] })
  await run($)
  await turns(state)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('several vaults moved by one arrow: one question naming them, one write, each with the right it was said to have', async ($, on) => {
  const list = { ...MORE, vaults: [...MORE.vaults, { name: 'normes', type: 'remote', online: true }] }
  const { state, ui } = await lots($, on, { list }, { settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: ['normes'], writableEverywhere: [] } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  // Two presses on the same drawing both count.
  await Promise.all([ui.press({ key: 'memory-tick-left-cercle' }), ui.press({ key: 'memory-tick-left-normes' })])
  await turns(state)
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  expect(await has(ui, /« cercle », « normes »/)).toBe(true)
  expect(await has(ui, /Exception, en lecture seule : « normes »/)).toBe(true)
  // Declined, both stay ticked for another try.
  await ui.press({ key: 'memory-no' })
  await turns(state)
  expect(await until(ui, { type: 'Text', text: '☑ cercle' })).toBe(true)
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state)).toEqual([{ tool: 'confirm_workspace_binding', args: { vault: 'atelier', ifBindingDigest: 'empreinte-1', ifNoOtherSpellings: true, open: false, fromVaultPanel: true, ifNotFamily: true, ifAddedTier: 'soft', ifAddedReadOnly: ['normes'], also: ['recettes', 'potager', 'cercle', 'normes'] } }])
  await ui.unmount()
})

for (const [columns, sign, room] of [[70, '→', 30], [50, '↓', 34]] as const) {
  test(`many vaults in a pane ${columns} columns wide: a part of the long list, the short one whole, the arrows in sight`, async ($, on) => {
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `lot-${String(i).padStart(2, '0')}`, type: 'remote', online: true }))
    const first = await lots($, on, { list: { ...MORE, vaults: [...MORE.vaults, ...many] } })
    const { state } = first
    await first.ui.unmount()
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: room } }, surface: 'desktop' })
    expect(await until(ui, { key: 'memory-tab-secondary' })).toBe(true)
    await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
    await show(ui, state, 'memory-part-link', 'memory-page-link')
    const inSight = async (side: string, names: string[]) => (await Promise.all(names.map(n => ui.find({ key: `memory-tick-${side}-${n}` })))).filter(Boolean).length
    const left = await inSight('left', ['cercle', ...many.map(v => v.name)])
    expect(left).toBeGreaterThan(3)
    expect(left).toBeLessThan(20)
    expect(await inSight('right', ['recettes', 'potager'])).toBe(2)
    expect((await texts(ui, 'memory-move-right')).join('').trim()).toBe(sign)
    await ui.unmount()
  })
}

test('which vault is the family\'s cannot be read: none is offered, and it is said', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { error: 'illisible' } as never })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  expect(await ui.find({ key: 'memory-tick-left-famille' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-tick-left-cercle' })).toBeFalsy()
  expect(await has(ui, /ne sont pas encore lus/)).toBe(true)
  // Nor is one taken away: it could be the family's.
  expect(await ui.find({ key: 'memory-tick-right-potager' })).toBeFalsy()
  await ui.unmount()
})

test('a vault of this computer known by an address is said to be local before it is linked, as after', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, savedHere: false, activeHere: false, places: { ...PLACES, cercle: 'thisMachine' } } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  expect(await texts(ui, 'memory-row-left-cercle')).toEqual(['☐ cercle', 'Local'])
  await ui.unmount()
})

test('what a question is about is no longer offered: the question ends for good, the ticks stay, and the rest can be used', async ($, on) => {
  const list = { ...MORE, vaults: [...MORE.vaults, { name: 'normes', type: 'remote', online: true }] }
  const { state, ui, own } = await lots($, on, { list })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  await ui.press({ key: 'memory-tick-left-cercle' })
  await turns(state)
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  // Another window makes it the family's.
  Object.assign(own.family, { familyVault: 'cercle', familyNames: ['cercle'] })
  await clocks.advance!(120_000)
  await turns(state)
  expect(await until(ui, { key: 'memory-page-link' })).toBe(true)
  expect(await has(ui, /Ta demande n’a pas été appliquée/)).toBe(true)
  await ui.press({ key: 'memory-tick-left-normes' })
  await turns(state)
  expect(await until(ui, { type: 'Text', text: '☑ normes' })).toBe(true)
  // Offered again: its question does not come back by itself.
  Object.assign(own.family, { familyVault: 'famille', familyNames: ['famille'] })
  await clocks.advance!(120_000)
  await turns(state)
  expect(await until(ui, { type: 'Text', text: '☑ cercle' })).toBe(true)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('the settings can no longer be read under a question: it ends, nothing can be moved, and all can once they are read again', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  await ui.press({ key: 'memory-tick-left-cercle' })
  await turns(state)
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  const known = own.family
  own.family = { error: 'illisible' } as unknown as typeof own.family
  await clocks.advance!(120_000)
  await turns(state)
  expect(await until(ui, { key: 'memory-page-link' })).toBe(true)
  expect(await has(ui, /Ta demande n’a pas été appliquée/)).toBe(true)
  // Any of them could be the family's.
  expect((await texts(ui, 'memory-row-right-potager'))[0]).toBe('potager')
  expect(await ui.find({ key: 'memory-arrows' })).toBeFalsy()
  own.family = known
  await clocks.advance!(120_000)
  await turns(state)
  await ui.press({ key: 'memory-tick-right-potager' })
  await turns(state)
  expect(await until(ui, { type: 'Text', text: '☑ potager' })).toBe(true)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('where a saved limit holds the links, the names have no box and there is no arrow', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...MORE, lockedTo: null, workspaceBinding: { ...MORE.workspaceBinding, locked: true } } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  expect((await texts(ui, 'memory-row-right-potager'))[0]).toBe('potager')
  expect(await ui.find({ key: 'memory-tick-right-potager' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-arrows' })).toBeFalsy()
  await ui.unmount()
})

test('the search narrows the left list, keeps what is ticked, and moves only what is in sight', async ($, on) => {
  const list = { ...MORE, vaults: [...MORE.vaults, { name: 'normes', type: 'remote', online: true }] }
  const { state, ui } = await lots($, on, { list })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-link', 'memory-page-link')
  await ui.press({ key: 'memory-tick-left-cercle' })
  await ui.input({ key: 'memory-find', text: 'NORM', kind: 'change' })
  await turns(state)
  expect(await ui.find({ key: 'memory-tick-left-cercle' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-tick-right-potager' })).toBeTruthy()
  await ui.press({ key: 'memory-move-right' })
  expect(await until(ui, { type: 'Text', text: /^Coche d’abord un vault parmi les vaults disponibles/ })).toBe(true)
  await ui.input({ key: 'memory-find', text: '', kind: 'change' })
  expect(await until(ui, { type: 'Text', text: '☑ cercle' })).toBe(true)
  await ui.unmount()
})

test('kept to its primary: one write, and it can be undone here', async ($, on) => {
  const { state, ui } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-access', 'memory-page-access')
  await ui.press({ key: 'memory-reach-primary' })
  await turns(state)
  expect(writes(state)).toEqual([{ tool: 'lock_vault', args: { vault: 'atelier', persist: true, ifBindingDigest: 'empreinte-1' } }])
  await ui.unmount()
})

test('a session kept to its primary by that setting: said, and one press gives the linked vaults back after a yes', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...MORE, lockedTo: 'atelier', workspaceBinding: { ...MORE.workspaceBinding, locked: true } } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await has(ui, /^Ce workspace est limité à son vault principal/)).toBe(true)
  await ui.press({ key: 'memory-reach-linked' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state)).toEqual([{ tool: 'unlock_vaults', args: { persist: true, ifBindingDigest: 'empreinte-1' } }])
  await ui.unmount()
})

test('a limit to the primary, saved but lifted for this session: the linked vaults are reached, and it is said that it comes back', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...MORE, lockedTo: null, workspaceBinding: { ...MORE.workspaceBinding, locked: true } } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await has(ui, /^Ce workspace est limité à son vault principal/)).toBe(false)
  expect(await has(ui, /reviendra au prochain démarrage/)).toBe(true)
  await ui.unmount()
})

test('a saved limit lifted for this session: removed for good after a yes, and a convention of a secondary can be changed meanwhile', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...MORE, lockedTo: null, workspaceBinding: { ...MORE.workspaceBinding, locked: true } } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-recettes' })
  expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
  await turn(ui, 'heading-hierarchy')
  await turns(state)
  expect(writes(state).map(w => w.tool)).toEqual(['install_conventions'])
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-reach-clear' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state).at(-1)).toEqual({ tool: 'unlock_vaults', args: { persist: true, ifBindingDigest: 'empreinte-1' } })
  await ui.unmount()
})

test('an older router, which does not say whether it holds a lock: the saved limit is shown as in force', async ($, on) => {
  const { lockedTo: _, ...older } = MORE as Record<string, unknown>
  const { state, ui } = await lots($, on, { list: { ...older, workspaceBinding: { ...MORE.workspaceBinding, locked: true } } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await has(ui, /^Ce workspace est limité à son vault principal/)).toBe(true)
  await ui.unmount()
})

test('the limit lifted for this session alone: said, not « changed »', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...MORE, lockedTo: 'atelier', workspaceBinding: { ...MORE.workspaceBinding, locked: true } }, onWrite: () => ({ locked: false, persisted: false }) })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-reach-linked' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(await has(ui, /reviendra au prochain démarrage/)).toBe(true)
  expect(await has(ui, /C’est changé/)).toBe(false)
  await ui.unmount()
})

test("a secondary's conventions: its own are read, and changed in it alone", async ($, on) => {
  const { state, ui } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-recettes' })
  expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
  // The primary's, for the count on its tile; then its own.
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').map(c => c.args)).toEqual([{ vault: 'atelier' }, { vault: 'recettes' }])
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-cards-saving' })).toBe(true)
  await ui.press({ key: 'memory-cards-save' })
  await turns(state)
  expect(writes(state).map(c => c.args.vault)).toEqual(['recettes'])
  await ui.unmount()
})

test('a secondary unlinked elsewhere once its question is asked, and the panel not told: nothing is written in it', async ($, on) => {
  // Freely written in: an unlinked vault has no right of its own to differ by.
  const { state, ui } = await lots($, on, { list: { ...MORE, workspaceBinding: { ...MORE.workspaceBinding, alsoWritable: ['recettes'] } } as typeof MORE })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-recettes' })
  expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-cards-saving' })).toBe(true)
  const list = state.list as typeof LIST
  state.list = { ...list, workspaceBinding: { ...list.workspaceBinding, also: ['potager'], alsoWritable: [] }, workspaceBindingOnFile: { ...list.workspaceBindingOnFile, also: ['potager'] } } as typeof state.list
  await ui.press({ key: 'memory-cards-save' })
  await turns(state)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('the family vault: named nowhere before it is in use, then its files and its folders', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-tab-family', 'memory-page-family')
  expect(state.calls.some(c => c.args?.vault === 'famille')).toBe(false)
  expect(own.runs).toEqual([])
  await ui.press({ key: 'memory-family-here' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, 3))).toEqual([['family-access.mjs', 'activate', '--on']])
  state.recent = { format: 1, recent: { vault: 'famille', status: 'found', total: 1, files: [{ path: 'wiki/liste.md', at: '2026-12-20T10:00:00.000Z' }] } }
  // The router takes the change in a moment later: read again then, with nothing pressed.
  const before = state.calls.length
  await state.clock!.advance(1_500)
  await turns(state)
  expect(state.calls.slice(before).some(c => c.tool === 'list_vaults')).toBe(true)
  await ui.press({ key: 'memory-tab-main' })
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { type: 'Text', text: /^wiki\/liste\.md$/ })).toBe(true)
  await ui.unmount()
})

test("the family vault's conventions: cut meanwhile in another window, nothing is written", async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON } })
  await turns(state)
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
  // The first is the control. Saved, its page closes: it is opened again.
  for (const isCut of [false, true]) {
    if (!(await ui.find({ key: 'memory-page' }))) await ui.press({ key: 'memory-door-conventions' })
    expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
    if (!(await ui.find({ key: 'memory-cards-save' }))) await ask(ui, 'heading-hierarchy')
    if (isCut) Object.assign(own.family, { savedHere: false, activeHere: false })
    await ui.press({ key: 'memory-cards-save' })
    await turns(state)
    expect(writes(state).map(c => c.args.vault)).toEqual(['famille'])
  }
  await ui.unmount()
})

test('settings that cannot be read: a right that may not be the real one is not shown', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { settings: { error: 'illisible' } as never })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await turns(state)
  expect(JSON.stringify(boxOf(await ui.drawn(), 'memory-vault-recettes'))).not.toContain('Écriture sur accord')
  // Another setting may come before it: nothing to change, and why.
  expect(await ui.find({ key: 'memory-rights-toggle-recettes' })).toBeFalsy()
  expect(await has(ui, /n’ont pas encore pu être lus/)).toBe(true)
  await ui.unmount()
})

test('a right that a setting of the computer comes before: not said to be changed', async ($, on) => {
  const { state, ui, own } = await lots($, on, { onWrite: () => {
    // Another window wrote it since the settings were read.
    Object.assign(own.settings, { fixed: ['potager'] })

    return { ok: true, mode: 'writable', effectiveMode: 'locked', overriddenBy: 'alsoLocked' }
  } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-rights-toggle-potager' })
  expect(await until(ui, { key: 'memory-tier-writable' })).toBe(true)
  await ui.press({ key: 'memory-tier-writable' })
  expect(await until(ui, { key: 'memory-rights-confirm' })).toBe(true)
  await ui.press({ key: 'memory-rights-confirm' })
  expect(await until(ui, { type: 'Text', text: /passe avant/ })).toBe(true)
  const tile = JSON.stringify(boxOf(await ui.drawn(), 'memory-vault-potager'))
  expect(tile).not.toContain('Écriture automatique')
  expect(tile).toContain('Un réglage de l’ordinateur')
  expect(await has(ui, /^C’est changé/)).toBe(false)
  await ui.unmount()
})

test('which vault is the family’s cannot be read: no convention is written, in a linked one either', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-recettes' })
  expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-cards-saving' })).toBe(true)
  own.family = { error: 'illisible' } as unknown as typeof own.family
  await ui.press({ key: 'memory-cards-save' })
  await turns(state)
  expect(writes(state)).toEqual([])
  // Not a rule that moved: why, as it was said.
  expect(await has(ui, /Configuration illisible/)).toBe(true)
  await ui.unmount()
})

test('the family vault linked here too: cut meanwhile, nothing is written in it either', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyVault: 'recettes', familyNames: ['recettes'] } })
  await turns(state)
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
  for (const isCut of [false, true]) {
    if (!(await ui.find({ key: 'memory-page' }))) await ui.press({ key: 'memory-door-conventions' })
    expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
    if (!(await ui.find({ key: 'memory-cards-save' }))) await ask(ui, 'heading-hierarchy')
    expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
    if (isCut) Object.assign(own.family, { savedHere: false, activeHere: false })
    await ui.press({ key: 'memory-cards-save' })
    await turns(state)
    expect(writes(state).map(c => c.args.vault)).toEqual(['recettes'])
  }
  await ui.unmount()
})

test('a linked vault read only for the whole computer is shown so, whatever the entry says', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: ['recettes'], writableEverywhere: [] } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await turns(state)
  const tile = JSON.stringify(boxOf(await ui.drawn(), 'memory-vault-recettes'))
  expect(tile).toContain('Lecture seule')
  expect(tile).not.toContain('Écriture sur accord')
  await ui.unmount()
})

test('cut for the whole computer while others had it: not given back to them from here, and why', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, allowWorkspaceActivation: false, savedHere: false, activeHere: false, activeWorkspaceCount: 2 } })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-family-access' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: /l’avaient activé/ })).toBe(true)
  expect(own.runs).toEqual([])
  await ui.unmount()
})

test('cut for the whole computer and used nowhere else: turned on by one call, not two', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, allowWorkspaceActivation: false, savedHere: false, activeHere: false, activeWorkspaceCount: 0 } })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-family-access' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, 4))).toEqual([['family-access.mjs', 'activate', '--on', '--with-option']])
  await ui.unmount()
})

test('the closed ones opened together: each by its own id, and one no longer listed is named', async ($, on) => {
  const folders = ['/coffres/atelier', '/vaults/potager', '/vaults/verger']
  const list = { ...MORE, vaults: [...MORE.vaults, { name: 'verger', type: 'local', online: false, path: '/vaults/verger' }],
    workspaceBinding: { ...MORE.workspaceBinding, also: ['recettes', 'potager', 'verger'], secondaryModes: { recettes: 'soft', potager: 'locked', verger: 'locked' } } }
  const { state, ui, own } = await lots($, on, { list, known: folders })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  state.known = folders.slice(0, 2)
  await ui.press({ key: 'memory-open-closed' })
  expect(await until(ui, { type: 'Text', text: /dossier de : verger/ })).toBe(true)
  expect(own.links).toEqual(['obsidian://open?vault=id1'])
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('a vault the router gives without its folder is not offered to open, whatever the config holds under its name', async ($, on) => {
  const list = { ...MORE, configPath: '/maison/routeur.json', vaults: MORE.vaults.map(v => (v.name === 'potager' ? { ...v, path: undefined } : v)) }
  const { state, ui } = await lots($, on, { list, config: { vaultsById: { un: { path: '/vaults/potager' } } } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await ui.find({ key: 'memory-open-potager' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-pause-potager' })).toBeTruthy()
  await ui.unmount()
})

for (const folder of ['/vaults/Potager', '/vaults\\potager']) {
  test(`${folder} is another folder than the one on screen: not offered to open`, async ($, on) => {
    const { state, ui } = await lots($, on, { known: ['/coffres/atelier', folder] })
    await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
    expect(await ui.find({ key: 'memory-open-potager' })).toBeFalsy()
    await ui.unmount()
  })
}

test('Obsidian forgot the folder since the button was drawn: nothing is launched', async ($, on) => {
  const { state, ui } = await lots($, on)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  state.known = []
  await ui.press({ key: 'memory-open-potager' })
  expect(await until(ui, { type: 'Text', text: /^Ta demande n’a pas été appliquée/ })).toBe(true)
  await ui.unmount()
})

test('the family vault is chosen among those that answer, after a yes', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyVault: null, familyNames: [], savedHere: false, activeHere: false, activeWorkspaceCount: 0 } })
  await show(ui, state, 'memory-tab-family', 'memory-page-family-vault')
  await ui.select({ key: 'memory-family-pick-list', value: 'cercle' })
  await turns(state)
  await ui.press({ key: 'memory-family-use' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  // Chosen, and turned on here by the same write.
  expect(own.runs).toHaveLength(1)
  expect(own.runs[0]!.slice(0, 5)).toEqual(['family-access.mjs', 'family', '--vault', 'cercle', '--activate'])
  expect(await has(ui, /^Le vault familial n’est pas activé ici/)).toBe(false)
  await ui.unmount()
})

test('a vault that moved under the question: the script refuses it, and it is asked again', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyVault: null, familyNames: [], savedHere: false, activeHere: false, activeWorkspaceCount: 0, seal: 'sceau' } })
  await show(ui, state, 'memory-tab-family', 'memory-page-family-vault')
  own.fails = 'moved'
  await ui.press({ key: 'memory-family-use' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  const sent = own.runs[0]!
  expect(sent[sent.indexOf('--expect-seal') + 1]).toBe('sceau')
  expect(await until(ui, { type: 'Text', text: /^atelier : Ta demande n’a pas été appliquée/ })).toBe(true)
  await ui.unmount()
})

test('the family read on newer links than those drawn: no question until the router is read again', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, familyVault: null, familyNames: [], savedHere: false, activeHere: false, activeWorkspaceCount: 0, binding: 'empreinte-2' } })
  await show(ui, state, 'memory-tab-family', 'memory-page-family-vault')
  expect(await ui.find({ key: 'memory-family-use' })).toBeFalsy()
  // Asked again by itself, once for these links whatever it answers.
  const asks = () => state.calls.filter(c => c.tool === 'list_vaults').length
  expect(asks()).toBe(3)
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-tab-family', 'memory-page-family-vault')
  expect(asks()).toBe(3)
  // The router says the same links now.
  state.list = { ...MORE, workspaceBindingOnFile: { ...MORE.workspaceBindingOnFile, digest: 'empreinte-2' } }
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await other.press({ key: 'refresh' })
  await turns(state)
  await ui.press({ key: 'memory-family-use' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.unmount()
})

test('links that may not be named and are not applied yet: no choice of the family vault either', async ($, on) => {
  const hidden = { hidden: true, digest: null, vault: null, also: [], aliases: 0 }
  const { state, ui } = await lots($, on, { list: { ...MORE, workspaceBindingOnFile: { ...hidden, isInForce: false } } }, { family: { ...FAMILY_ON, savedHere: false, activeHere: false, activeWorkspaceCount: 0, binding: 'empreinte-2' } })
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  expect(await ui.find({ key: 'memory-family-change' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-family-here' })).toBeFalsy()
  state.list = { ...MORE, workspaceBindingOnFile: { ...hidden, isInForce: true } }
  await state.clock!.advance(1_600)
  await turns(state)
  expect(await ui.find({ key: 'memory-family-change' })).toBeTruthy()
  expect(await ui.find({ key: 'memory-family-here' })).toBeTruthy()
  await ui.unmount()
})

test('a limit saved since the links were drawn, beside a vault that may not be named: no choice until they are read again', async ($, on) => {
  const list = { ...MORE, workspaceBindingOnFile: { hidden: true, digest: null, vault: null, also: [], aliases: 0, isInForce: true } }
  const { state, ui } = await lots($, on, { list }, { family: { ...FAMILY_ON, savedHere: false, activeHere: false, activeWorkspaceCount: 0, isLimitedHere: true } })
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  expect(await ui.find({ key: 'memory-family-change' })).toBeFalsy()
  state.list = { ...list, workspaceBinding: { ...MORE.workspaceBinding, locked: true } }
  await run($)
  await turns(state)
  expect(await ui.find({ key: 'memory-family-change' })).toBeTruthy()
  await ui.unmount()
})

test('another primary saved since the links were drawn, beside a vault that may not be named: no choice either', async ($, on) => {
  const list = { ...MORE, workspaceBindingOnFile: { hidden: true, digest: null, vault: null, also: [], aliases: 0, isInForce: true } }
  const base = { ...FAMILY_ON, savedHere: false, activeHere: false, activeWorkspaceCount: 0, isLimitedHere: false }
  const { state, ui, own } = await lots($, on, { list }, { family: { ...base, primaryHere: 'potager' } })
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  const seen = async (now: typeof list, primaryHere: string | null) => {
    state.list = now
    own.family = { ...base, primaryHere } as never
    await run($)
    await turns(state)
    return Boolean(await ui.find({ key: 'memory-family-change' }))
  }
  expect(await ui.find({ key: 'memory-family-change' })).toBeFalsy()
  expect(await seen(list, MORE.workspaceBinding.vault)).toBe(true)
  // From one that may be named to one that may not, and back.
  expect(await seen(list, null)).toBe(false)
  const unnamed = { ...list, workspaceBinding: null } as never
  expect(await seen(unnamed, null)).toBe(true)
  expect(await seen(unnamed, 'potager')).toBe(false)
  await ui.unmount()
})

test('a primary that may not be named hides the pauses: those the family’s script says are in the question', async ($, on) => {
  const list = { ...MORE, workspaceBinding: null, workspaceBindingOnFile: { hidden: true, digest: null, vault: null, also: [], aliases: 0, isInForce: true } }
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, vaults: ['famille', 'cercle'], savedHere: false, activeHere: false, activeWorkspaceCount: 0, pausedHere: ['cercle'], isLimitedHere: true } })
  state.list = list as never
  await run($)
  await turns(state)
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  await ui.press({ key: 'memory-family-change' })
  expect(await until(ui, { key: 'memory-family-use' })).toBe(true)
  await ui.press({ key: 'memory-family-use' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  const said = (await texts(ui, 'memory-question')).join(' ')
  expect(said).toMatch(/en pause dans ce workspace/)
  expect(said).toMatch(/limité à son vault principal/)
  await ui.unmount()
})

test('a router that still applies older links: nothing of them is changed from here until it has read its file', async ($, on) => {
  const older = { ...MORE, workspaceBindingOnFile: { ...MORE.workspaceBindingOnFile, isInForce: false } }
  const { state, ui } = await lots($, on, { list: older }, { family: { ...FAMILY_ON, familyVault: null, familyNames: [], savedHere: false, activeHere: false, activeWorkspaceCount: 0 } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await ui.find({ key: 'memory-pause-potager' })).toBeFalsy()
  await show(ui, state, 'memory-tab-family', 'memory-page-family-vault')
  expect(await ui.find({ key: 'memory-family-use' })).toBeFalsy()
  state.list = { ...MORE, workspaceBindingOnFile: { ...MORE.workspaceBindingOnFile, isInForce: true } }
  // Looked at again by itself.
  await state.clock!.advance(1_600)
  await turns(state)
  expect(await ui.find({ key: 'memory-family-use' })).toBeTruthy()
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await ui.find({ key: 'memory-pause-potager' })).toBeTruthy()
  await ui.unmount()
})

test('the family vault kept paused from its time as a secondary: resumed in its own tab', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...MORE, workspaceBinding: { ...MORE.workspaceBinding, alsoPaused: ['potager'] } } }, { family: { ...FAMILY_ON, familyVault: 'potager', familyNames: ['potager'] } })
  await turns(state)
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-pause-potager' })).toBe(true)
  await ui.press({ key: 'memory-pause-potager' })
  expect(await until(ui, { key: 'memory-yes' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state).map(c => [c.tool, c.args.vault, c.args.paused])).toEqual([['set_secondary_vault_mode', 'potager', false]])
  await ui.unmount()
})

test('the family vault cut here: what the press rested on goes with it', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, seal: 'sceau' } })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-family-access' })
  await turns(state)
  if (own.runs.length === 0) await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(own.runs[0]!.slice(0, 7)).toEqual(['family-access.mjs', 'activate', '--off', '--expect-vault', 'famille', '--expect-seal', 'sceau'])
  await ui.unmount()
})

test('the family vault chosen without being turned on here: the other yes', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyVault: null, familyNames: [], savedHere: false, activeHere: false, activeWorkspaceCount: 0 } })
  await show(ui, state, 'memory-tab-family', 'memory-page-family-vault')
  await ui.select({ key: 'memory-family-pick-list', value: 'cercle' })
  await turns(state)
  await ui.press({ key: 'memory-family-use' })
  expect(await until(ui, { key: 'memory-other' })).toBe(true)
  await ui.press({ key: 'memory-other' })
  await turns(state)
  expect(own.runs).toHaveLength(1)
  expect(own.runs[0]!.includes('--activate')).toBe(false)
  expect(await until(ui, { type: 'Text', text: /^Le vault familial n’est pas activé ici/ })).toBe(true)
  await ui.unmount()
})

test("the family vault's other names are not offered in its place", async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, familyNames: ['famille', 'cercle'] } })
  await show(ui, state, 'memory-tab-family', 'memory-family-change')
  await ui.press({ key: 'memory-family-change' })
  expect(await until(ui, { key: 'memory-family-use' })).toBe(true)
  const text = JSON.stringify(await ui.find({ key: 'memory-family-pick-list' }))
  expect(text.includes('atelier')).toBe(true)
  expect(text.includes('cercle')).toBe(false)
  await ui.unmount()
})

test("another name of the family vault is no secondary: it is not shown as one, nor counted", async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, familyNames: ['famille', 'potager'] } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect(await until(ui, { key: 'memory-vault-recettes' })).toBe(true)
  expect(await ui.find({ key: 'memory-vault-potager' })).toBeFalsy()
  await ui.unmount()
})

test('the workspace: a number, the hidden tab and a hook, each kept by its own script', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await show(ui, state, 'memory-part-display', 'memory-settings-display')
  await ui.input({ key: 'memory-count-primary', text: '12', kind: 'change' })
  expect(own.runs).toEqual([])
  await ui.press({ key: 'memory-counts-save' })
  await turns(state)
  await show(ui, state, 'memory-part-workspace', 'memory-settings-workspace')
  await ui.press({ key: 'memory-family-hide' })
  expect(await until(ui, { type: 'Text', text: /^☑ Masquer l’onglet Family$/ })).toBe(true)
  await ui.press({ key: 'memory-leave' })
  expect(await ui.find({ key: 'memory-tab-secondary' })).toBeTruthy()
  expect(await ui.find({ key: 'memory-tab-family' })).toBeFalsy()
  await ui.press({ key: 'memory-workspace-open' })
  await ui.press({ key: 'memory-part-hooks' })
  await turn(ui, 'vault-link-linter')
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  expect(own.runs.map(r => r.slice(0, r.indexOf('--workspace')))).toEqual([
    ['panel-settings.mjs', 'count', '--most', 'primary:12', '--was', 'primary:30'],
    ['panel-settings.mjs', 'family-tab', '--hidden'],
    ['workspace-hooks.mjs', 'set', '--hook', 'vault-link-linter', '--on', '--was', 'off'],
  ])
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('several hooks: one write for all, and what could not be written stays to be saved', async ($, on) => {
  const off = (name: string) => ({ name, enabled: false, global: false })
  const { state, ui, own } = await lots($, on, {}, { hooks: { alwaysOn: ['wiki-query-first'], optIn: [off('vault-link-linter'), off('wiki-autocommit')] } })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await ask(ui, 'vault-link-linter')
  await ask(ui, 'wiki-autocommit')
  own.fails = 'workspace-hooks.mjs'
  await ui.press({ key: 'memory-cards-save' })
  expect(await until(ui, { type: 'Text', text: /refus inventé/ })).toBe(true)
  expect((await ui.find({ key: 'memory-cards-save' }))?.type).toBe('Button')
  own.fails = undefined
  await ui.press({ key: 'memory-cards-save' })
  await turns(state)
  const said = own.runs.map(r => JSON.parse(r[r.indexOf('--hooks') + 1]!))
  expect(said.map(one => [[...one.on].sort(), one.off])).toEqual([[['vault-link-linter', 'wiki-autocommit'], []], [['vault-link-linter', 'wiki-autocommit'], []]])
  expect(await ui.find({ key: 'memory-cards-save' })).toBeFalsy()
  await ui.unmount()
})

test('a hook turned on here, then on and off again for the whole computer by another window: nothing waits to be saved any more', async ($, on) => {
  const hooks = (global: boolean) => ({ alwaysOn: ['wiki-query-first'], optIn: [{ name: 'vault-link-linter', enabled: false, global }, { name: 'wiki-autocommit', enabled: false, global: false }] })
  const { state, ui, own } = await lots($, on, {}, { hooks: hooks(false) })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await ask(ui, 'vault-link-linter')
  await ask(ui, 'wiki-autocommit')
  own.fails = 'moved'
  for (const global of [true, false]) {
    own.hooks = hooks(global) as Scripts['hooks']
    await ui.press({ key: 'memory-cards-save' })
    await turns(state)
  }
  expect([await switchOf(ui, 'vault-link-linter'), await switchOf(ui, 'wiki-autocommit')]).toEqual(['Désactivé Activer', 'Activé Désactiver'])
  await ui.unmount()
})

test('a hook confirmed once the session is in another workspace: nothing is written there, and it says so', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await ask(ui, 'vault-link-linter')
  expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
  own.cwd = '/autre-projet'
  await ui.press({ key: 'memory-cards-save' })
  expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
  expect(own.runs).toEqual([])
  await ui.unmount()
})

test('a vault at another address of this computer is said to be here, linked or not', async ($, on) => {
  const vaults = (MORE as any).vaults.map((v: any) => (['recettes', 'cercle'].includes(v.name) ? { ...v, type: 'remote', baseUrl: 'https://127.0.0.2:27124' } : v))
  const { state, ui } = await lots($, on, { list: { ...(MORE as any), vaults, routerBuild: { ...LIST.routerBuild, marks: { cercle: 'm1' } } } }, { family: { ...FAMILY_ON, places: { recettes: 'thisMachine', cercle: 'thisMachine' } } })
  const place = async (key: string) => {
    const said = JSON.stringify(boxOf(await ui.drawn(), key) ?? null)

    return [/\blocal\b/i.exec(said)?.[0], /distant/i.test(said)]
  }
  await ui.press({ key: 'memory-pick' })
  expect(await until(ui, { key: 'memory-pick-line-recettes' })).toBe(true)
  for (const name of ['recettes', 'cercle']) expect([name, await place(`memory-pick-line-${name}`)]).toEqual([name, ['Local', false]])
  await adminPage(ui, state, 'vault-remove')
  expect(await place('memory-remove-line-cercle')).toEqual(['local', false])
  await ui.unmount()
})

test('a router started before the update gives no mark: no star is set on what may be another vault, and it is said', async ($, on) => {
  const { state, ui, own } = await lots($, on, { list: { ...(MORE as any), routerBuild: { version: '0.141.1' } } }, { family: { ...FAMILY_ON, marks: { atelier: 'm1', recettes: 'm2' } } })
  await ui.press({ key: 'memory-pick' })
  expect(await until(ui, { key: 'memory-star-recettes' })).toBe(true)
  own.runs.length = 0
  await ui.press({ key: 'memory-star-recettes' })
  await turns(state)
  expect(own.runs.filter(r => r[1] === 'favourite')).toEqual([])
  expect(await has(ui, /routeur plus ancien, qui ne dit pas/)).toBe(true)
  await ui.unmount()
})

test('a star goes with what its vault stood for as it was shown', async ($, on) => {
  const { state, ui, own } = await lots($, on, { list: { ...(MORE as any), routerBuild: { ...LIST.routerBuild, marks: { atelier: 'm1', recettes: 'm2' } } } })
  expect(await until(ui, { key: 'memory-pick' })).toBe(true)
  await ui.press({ key: 'memory-pick' })
  expect(await until(ui, { key: 'memory-star-recettes' })).toBe(true)
  await ui.press({ key: 'memory-star-recettes' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, r.indexOf('--workspace')))).toEqual([['panel-settings.mjs', 'favourite', '--vault', 'recettes', '--on', '--vault-mark', 'm2']])
  await ui.unmount()
})

test('the library is drawn from the script and only of vaults the router lists; a description is kept by the same script', async ($, on) => {
  const book = (name: string) => ({ name, usedAt: null, readAt: null, notes: 10, description: null as string | null, tier: null })
  const library = { since: null, books: [book('atelier'), book('potager'), book('cache-invente')] }
  const { state, ui, own } = await lots($, on, { list: { ...(MORE as any), routerBuild: { ...LIST.routerBuild, marks: { atelier: 'm1', recettes: 'm2' } } } }, { settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: [], writableEverywhere: [], library } as Scripts['settings'] })
  await ui.press({ key: 'memory-brain-toggle' })
  expect(await until(ui, { key: 'memory-brain' })).toBe(true)
  const { source, isInteractive } = (await ui.find({ key: 'memory-brain-picture' })).children[1].children[0].props
  expect(isInteractive).toBe(true)
  expect(source.includes('potager')).toBe(true)
  expect(source.includes('cache-invente')).toBe(false)
  await ui.press({ key: 'memory-brain-toggle' })
  expect(await until(ui, { key: 'memory-describe' })).toBe(true)
  await ui.press({ key: 'memory-describe' })
  expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  // Written elsewhere since it was shown: said, and the page stays.
  own.fails = 'moved'
  expect((await ui.find({ key: 'memory-description-field' })).props.rows).toBe(3)
  await ui.input({ key: 'memory-description-field', text: 'Un autre texte', kind: 'change' })
  await ui.press({ key: 'memory-description-save' })
  expect(await until(ui, { type: 'Text', text: /n’a pas été appliquée/ })).toBe(true)
  expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  // What was typed is still there, and the button sends what is in the field.
  expect((await ui.find({ key: 'memory-description-field' })).props.value).toBe('Un autre texte')
  own.runs.length = 0
  await ui.press({ key: 'memory-description-save' })
  await turns(state)
  expect(own.runs.filter(r => r[1] === 'describe').map(r => r[5])).toEqual(['Un autre texte'])
  // Left without saving: the next opening starts from what is saved.
  for (const forgotten of ['Oublié', 'Oublié encore']) {
    await ui.input({ key: 'memory-description-field', text: forgotten, kind: 'change' })
    await ui.press({ key: 'memory-describe-cancel' })
    await ui.press({ key: 'memory-describe' })
    expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  }
  expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  expect((await ui.find({ key: 'memory-description-field' })).props.value).toBe('')
  own.fails = undefined
  own.runs.length = 0
  // As it is saved: nothing to send.
  expect(await ui.find({ key: 'memory-description-save' })).toBeFalsy()
  await ui.input({ key: 'memory-description-field', text: ' Les plans  de l’atelier\u200e ', kind: 'submit' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, r.indexOf('--workspace')))).toEqual([['panel-settings.mjs', 'describe', '--vault', 'atelier', '--text', 'Les plans de l’atelier', '--was', '', '--vault-mark', 'm1']])
  expect(await ui.find({ key: 'memory-description-field' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('a description saved elsewhere while another was typed: refused, then shown, and not written over unseen', async ($, on) => {
  const book = { name: 'atelier', usedAt: null, readAt: null, notes: 10, description: 'Ancien', tier: null }
  const library = { since: null, books: [book] }
  const { state, ui, own } = await lots($, on, {}, { settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: [], writableEverywhere: [], library } as Scripts['settings'] })
  await ui.press({ key: 'memory-describe' })
  expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  own.runs.length = 0
  own.fails = 'moved'
  ;(own.settings as any).library = { since: null, books: [{ ...book, description: 'Écrit ailleurs' }] }
  await ui.input({ key: 'memory-description-field', text: 'Le mien', kind: 'submit' })
  await turns(state)
  expect(own.runs.map(r => r.slice(r.indexOf('--text'), r.indexOf('--workspace')))).toEqual([['--text', 'Le mien', '--was', 'Ancien']])
  expect(await has(ui, /Ta demande n’a pas été appliquée/)).toBe(true)
  expect((await ui.find({ key: 'memory-description-field' })).props.value).toBe('Écrit ailleurs')
  await ui.unmount()
})

test('a description asked of the AI comes in the field, and only another press saves it', async ($, on) => {
  const asked: { system?: unknown; prompt: unknown }[] = []
  let answer: any = { isAnswered: true, text: '« Les plans de l’atelier. »', usage: {} }
  let held: Promise<void> | undefined
  on('model.complete', async (_, e: any) => {
    asked.push(e)
    await held

    return { value: answer }
  })
  const library = { since: null, books: [{ name: 'atelier', usedAt: null, readAt: null, notes: 10, description: 'Ancien', tier: null }] }
  const { state, ui, own } = await lots($, on, { pages: { 'README.md': { content: 'Bienvenue à l’établi.' } } }, { settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: [], writableEverywhere: [], library } as Scripts['settings'] })
  const field = async () => (await ui.find({ key: 'memory-description-field' }))?.props.value
  await ui.press({ key: 'memory-describe' })
  expect(await until(ui, { key: 'memory-suggest' })).toBe(true)
  expect(asked.length).toBe(0)
  own.runs.length = 0
  await ui.press({ key: 'memory-suggest' })
  expect(await until(ui, { type: 'Text', text: /Voici une proposition/ })).toBe(true)
  expect(await field()).toBe('Les plans de l’atelier.')
  expect(asked.length).toBe(1)
  expect(String(asked[0]!.system)).toMatch(/^Écris en français/)
  expect(String(asked[0]!.prompt)).toMatch(/- etabli\n- colle[\s\S]*Bienvenue à l’établi/)
  expect(own.runs.filter(r => r[1] === 'describe')).toEqual([])
  // Another vault takes the primary's place while the page is open: the sentence was not about that one.
  state.list = { ...MORE, workspaceBinding: { ...MORE.workspaceBinding, vault: 'recettes', also: ['atelier', 'potager'] }, workspaceBindingOnFile: { ...MORE.workspaceBindingOnFile, digest: 'empreinte-2', vault: 'recettes', also: ['atelier', 'potager'] } }
  await clocks.advance(120_000)
  await turns(state)
  expect((await texts(ui, 'memory-head'))[0]).toBe('recettes')
  expect(await field()).toBe('')
  state.list = MORE
  await clocks.advance(120_000)
  await turns(state)
  expect((await texts(ui, 'memory-head'))[0]).toBe('atelier')
  // No answer: said, and what was being typed is still there.
  answer = { isAnswered: false, reason: 'aborted', usage: {} }
  await ui.input({ key: 'memory-description-field', text: 'À moi', kind: 'change' })
  await ui.press({ key: 'memory-suggest' })
  expect(await until(ui, { type: 'Text', text: /n’a pas pu proposer/ })).toBe(true)
  expect(await field()).toBe('À moi')
  // Corrected by hand, then the very sentence is saved elsewhere: what was typed over the former text cannot be saved unseen.
  const book = library.books[0]!
  answer = { isAnswered: true, text: 'Les plans', usage: {} }
  await ui.press({ key: 'memory-suggest' })
  expect(await until(ui, { type: 'Text', text: /Voici une proposition/ })).toBe(true)
  await ui.input({ key: 'memory-description-field', text: 'Les plans à moi', kind: 'change' })
  book.description = 'Les plans'
  await clocks.advance(120_000)
  await turns(state)
  expect(await ui.find({ key: 'memory-description-save' })).toBeFalsy()
  expect(await field()).toBe('Les plans')
  book.description = 'Ancien'
  await clocks.advance(120_000)
  await turns(state)
  // Left while it is written: the page opened since is not written in.
  answer = { isAnswered: true, text: 'Trop tard', usage: {} }
  let release = () => {}
  held = new Promise(r => { release = r })
  await ui.press({ key: 'memory-suggest' })
  expect(await until(ui, { type: 'Text', text: /écrit une proposition/ })).toBe(true)
  await ui.press({ key: 'memory-tab-secondary' })
  await ui.press({ key: 'memory-tab-main' })
  expect(await until(ui, { key: 'memory-describe' })).toBe(true)
  await ui.press({ key: 'memory-describe' })
  release()
  await turns(state)
  expect(await field()).toBe('Ancien')
  // Pages that never come share one limit: the names alone are then sent, and no other page is asked for.
  held = undefined
  state.isFileHeld = true
  const [files, sent] = [state.calls.filter(c => c.tool === 'get_file').length, asked.length]
  await ui.press({ key: 'memory-suggest' })
  await turns(state)
  await clocks.advance(15_100)
  expect(await until(ui, { type: 'Text', text: /Voici une proposition/ })).toBe(true)
  expect([state.calls.filter(c => c.tool === 'get_file').length - files, asked.length - sent]).toEqual([1, 1])
  expect(String(asked.at(-1)!.prompt)).toMatch(/- etabli/)
  state.isFileHeld = false
  // The vault may not be read: the AI is asked nothing.
  const before = asked.length
  state.refuse = 'read_recent_files'
  await ui.press({ key: 'memory-suggest' })
  expect(await until(ui, { type: 'Text', text: /n’a pas pu proposer/ })).toBe(true)
  expect(asked.length).toBe(before)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('the family vault put away is not named by a library read before, under any of its names', async ($, on) => {
  const book = (name: string) => ({ name, usedAt: null, readAt: null, notes: 10, description: null as string | null, tier: null })
  const library = { since: null, books: [book('atelier'), book('potager'), book('famille'), book('cercle')] }
  const { ui } = await lots($, on, {}, {
    settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: [], writableEverywhere: [], library } as Scripts['settings'],
    family: { ...FAMILY_ON, familyNames: ['famille', 'cercle'], savedHere: false, activeHere: false },
  })
  await ui.press({ key: 'memory-brain-toggle' })
  expect(await until(ui, { key: 'memory-brain' })).toBe(true)
  const { source } = (await ui.find({ key: 'memory-brain-picture' })).children[1].children[0].props
  expect(source.includes('potager')).toBe(true)
  // Its own name, not the word in the sentence that tells of it.
  expect(['famille', 'cercle'].filter(name => source.includes(`>${name}<`))).toEqual([])
  expect(source.includes('>potager<')).toBe(true)
  await ui.unmount()
})

test('a number out of bounds, or no number, is said and cannot be saved', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await show(ui, state, 'memory-part-display', 'memory-settings-display')
  const canSave = async () => (await ui.findAll({ type: 'Button' })).some((b: any) => b.key === 'memory-counts-save')
  for (const text of [' ', 'beaucoup', '500', '0', '2,5']) {
    for (const kind of ['change', 'submit'] as const) await ui.input({ key: 'memory-count-primary', text, kind })
    await turns(state)
    expect([text, await canSave(), await has(ui, /^Saisis un nombre entier de 1 à 100/)]).toEqual([text, false, true])
  }
  expect(own.runs).toEqual([])
  expect(own.settings.counts.primary).toBe(30)
  await ui.input({ key: 'memory-count-primary', text: '100', kind: 'change' })
  expect(await canSave()).toBe(true)
  await ui.unmount()
})

test('a script that refuses: not said to be done, and why', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { fails: 'panel-settings.mjs' })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-family-hide' })
  expect(await until(ui, { type: 'Text', text: /refus inventé/ })).toBe(true)
  expect(await has(ui, /^C’est changé/)).toBe(false)
  await ui.press({ key: 'memory-leave' })
  expect(await ui.find({ key: 'memory-tab-family' })).toBeTruthy()
  await ui.unmount()
})

test('the vault pane: a right the whole computer comes before is said, then shown as it is', async ($, on) => {
  const { state, ui, own } = await lots($, on, { onWrite: () => {
    Object.assign(own.settings, { fixed: ['potager'] })

    return { ok: true, mode: 'writable', effectiveMode: 'locked', overriddenBy: 'alsoLocked' }
  } })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  expect((await other.find({ key: 'tier-soft-potager' }))?.props.label).toContain('◉')
  await other.press({ key: 'tier-writable-potager' })
  expect(await until(other, { type: 'Text', text: /passe avant/ })).toBe(true)
  expect(await until(other, { type: 'Text', text: /◉ 🔒/ })).toBe(true)
  // Told, and no more to press.
  expect(await other.find({ type: 'Button', key: 'tier-writable-potager' })).toBeFalsy()
  expect(await other.find({ type: 'Button', key: 'tier-writable-recettes' })).toBeTruthy()
  await turns(state)
  await other.unmount()
  await ui.unmount()
})

test('what another window changed is on screen at the next refresh, and a failed reading is tried again', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, savedHere: false, activeHere: false } })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const inactive = /^Le vault familial n’est pas activé ici/
  await turns(state)
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  expect(await has(ui, inactive)).toBe(true)
  Object.assign(own.family, { savedHere: true, activeHere: true })
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await has(ui, inactive)).toBe(false)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await turns(state)
  await reach(ui, 'vault-link-linter')
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Désactivé Activer')
  own.hooks.optIn = own.hooks.optIn.map(h => ({ ...h, enabled: true }))
  // Cut, with its tab hidden, in the other window; and the settings do not answer this once.
  Object.assign(own.family, { savedHere: false, activeHere: false })
  const settings = own.settings
  own.settings = { error: 'illisible' } as never
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  await ui.press({ key: 'memory-leave' })
  expect(await ui.find({ key: 'memory-tab-family' })).toBeTruthy()
  own.settings = { ...settings, hidesFamily: true }
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await ui.find({ key: 'memory-tab-family' })).toBeFalsy()
  await other.unmount()
  await ui.unmount()
})

test('the conventions left open are not read again by a refresh: one press, one reading, and its time', async ($, on) => {
  const { state, ui } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const list = state.list as typeof MORE
  const shut = { ...list, vaults: list.vaults.map(v => (v.name === 'recettes' ? { ...v, online: false } : v)) }
  const { workspaceBinding } = list
  const cut = { ...list, workspaceBinding: { ...workspaceBinding, also: workspaceBinding.also.filter(n => n !== 'recettes') } }
  const again = async (next: unknown) => {
    state.list = next as typeof state.list
    await other.press({ key: 'refresh' })
    await turns(state)
  }
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions' && c.args.vault === 'recettes').length
  const page = async () => {
    await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
    await ui.press({ key: 'memory-conventions-recettes' })
    await turns(state)
  }
  await page()
  const before = await switchOf(ui, 'heading-hierarchy')
  expect(before).toMatch(/^(Activé Désactiver|Désactivé Activer)$/)
  expect(await has(ui, /^Lues le \d\d\/\d\d /)).toBe(true)
  // Another window turns it over: no refresh asks, whatever becomes of the vault.
  const was = state.audit as typeof AUDIT
  const ids = was.candidates[0]!.conventions
  state.audit = { ...was, candidates: [{ ...was.candidates[0]!, conventions: ids.includes('heading-hierarchy') ? ids.filter(id => id !== 'heading-hierarchy') : [...ids, 'heading-hierarchy'] }] }
  for (const next of [list, shut, list]) await again(next)
  expect(reads()).toBe(1)
  expect(await switchOf(ui, 'heading-hierarchy')).toBe(before)
  await page()
  expect(reads()).toBe(2)
  expect(await switchOf(ui, 'heading-hierarchy')).not.toBe(before)
  // Opened while it is closed: one reading is owed, made once it is back.
  await ui.press({ key: 'memory-back' })
  await again(shut)
  await page()
  await again(shut)
  expect(reads()).toBe(2)
  for (const next of [list, shut, list]) await again(next)
  expect(reads()).toBe(3)
  expect(await ui.find({ key: 'memory-cards-conventions' })).toBeTruthy()
  // Not used here any more, closed or back: the page closes, and what was owed is given up for good.
  const cutShut = { ...cut, vaults: shut.vaults }
  const { workspaceBinding: kept } = list
  const limited = { ...list, lockedTo: kept.vault, workspaceBinding: { ...kept, locked: true } }
  for (const gone of [cut, cutShut, limited]) {
    await again(shut)
    await page()
    expect(await ui.find({ key: 'memory-page' })).toBeTruthy()
    expect(await ui.find({ key: 'memory-cards-conventions' })).toBeFalsy()
    await again(gone)
    await again(list)
    expect(reads()).toBe(3)
    expect(await ui.find({ key: 'memory-page' })).toBeFalsy()
    expect(await ui.find({ key: 'memory-conventions-recettes' })).toBeTruthy()
  }
  await other.unmount()
  await ui.unmount()
})

test('a refresh under a convention being sent does not overtake the look before the write', async ($, on) => {
  const { state, ui } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-recettes' })
  expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-cards-saving' })).toBe(true)
  const look = gate()
  state.auditUntil = look.until
  const pressing = ui.press({ key: 'memory-cards-save' })
  await turns(state)
  expect(state.auditUntil).toBe(undefined)
  await other.press({ key: 'refresh' })
  await turns(state)
  look.open()
  await pressing
  await turns(state)
  expect(writes(state).map(c => c.args.vault)).toEqual(['recettes'])
  await other.unmount()
  await ui.unmount()
})

test('a hook turned on elsewhere under its question: the script refuses, and the panel says nothing was applied', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await ask(ui, 'vault-link-linter')
  own.hooks.optIn = own.hooks.optIn.map((h: any) => (h.name === 'vault-link-linter' ? { ...h, enabled: true } : h))
  own.fails = 'moved'
  await ui.press({ key: 'memory-cards-save' })
  expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
  await reach(ui, 'vault-link-linter')
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  await ui.unmount()
})

test('a hook turned is a draft: « Annuler » puts it back, and nothing runs before it is saved', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await ask(ui, 'vault-link-linter')
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  expect(await has(ui, /^1 modification en attente$/)).toBe(true)
  // No question takes the place of the page: its two buttons, and the other cards as they were.
  const buttons = (await ui.findAll({ type: 'Button' })).map((b: any) => b.key).filter((key: string) => /^memory-(turn|fold|guide|yes|no|cards)/.test(key))
  expect(buttons.sort()).toEqual(['memory-cards-cancel', 'memory-cards-save', 'memory-fold-vault-link-linter', 'memory-fold-wiki-query-first', 'memory-turn-vault-link-linter'])
  await ui.press({ key: 'memory-cards-cancel' })
  expect(await has(ui, /^Modifications annulées$/)).toBe(true)
  // Its name says what it is about, its word what it does.
  expect(((await ui.find({ key: 'memory-turn-vault-link-linter' })) as any).props.label).toBe('Activer « Vérifier les liens vers tes notes »')
  expect(own.runs).toEqual([])
  await ui.unmount()
})

test('hooks read before a change, answered after it: the change stays', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await turns(state)
  const slow = gate()
  own.slowHooks = slow.until
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(own.slowHooks).toBe(undefined)
  await turn(ui, 'vault-link-linter')
  await turns(state)
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  slow.open()
  await turns(state)
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  await other.unmount()
  await ui.unmount()
})

test('a hook being changed: its switch keeps its place until the script has answered', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await turns(state)
  const slow = gate()
  await ask(ui, 'vault-link-linter')
  own.until = slow.until
  void ui.press({ key: 'memory-cards-save' })
  await turns(state)
  // Still drawn, as it was turned, and not to be pressed again.
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé -')
  expect(await has(ui, /^Automatismes enregistrés$/)).toBe(false)
  slow.open()
  own.until = undefined
  await turns(state)
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  expect(await has(ui, /^Automatismes enregistrés$/)).toBe(true)
  await ui.unmount()
})

test('hooks that cannot be read any more: no card is drawn as it was', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await turns(state)
  expect(await has(ui, /^Vérifier les liens/)).toBe(true)
  own.hooks = { error: 'illisible' } as never
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await has(ui, /^Vérifier les liens/)).toBe(false)
  expect(await has(ui, /n’ont pas pu être lus/)).toBe(true)
  await other.unmount()
  await ui.unmount()
})

test('the family activated in another window: its files are read, though its access is known last', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, savedHere: false, activeHere: false } })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  const asked = () => state.calls.filter(c => c.tool === 'read_recent_files' && c.args.vault === 'famille').length
  expect(asked()).toBe(0)
  Object.assign(own.family, { savedHere: true, activeHere: true })
  const scriptsHeld = gate()
  own.until = scriptsHeld.until
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(asked()).toBe(0)
  scriptsHeld.open()
  await turns(state)
  expect(asked()).toBe(1)
  await other.unmount()
  await ui.unmount()
})

test('a vault said to be opening: no more once it answers', async ($, on) => {
  const { state, ui } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-open-potager' })
  expect(await until(ui, { type: 'Text', text: /pas encore répondu/ })).toBe(true)
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await has(ui, /pas encore répondu/)).toBe(true)
  state.list = { ...MORE, vaults: MORE.vaults.map(v => (v.name === 'potager' ? { ...v, online: true } : v)) }
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await has(ui, /pas encore répondu/)).toBe(false)
  await other.unmount()
  await ui.unmount()
})

test('the closed ones opened together: the family vault, linked too, is not one of them', async ($, on) => {
  const folders = ['/coffres/atelier', '/vaults/potager', '/vaults/verger', '/vaults/foyer']
  const list = { ...MORE, vaults: [...MORE.vaults, { name: 'verger', type: 'local', online: false, path: '/vaults/verger' }, { name: 'foyer', type: 'local', online: false, path: '/vaults/foyer' }],
    workspaceBinding: { ...MORE.workspaceBinding, also: ['recettes', 'potager', 'verger', 'foyer'], secondaryModes: { recettes: 'soft', potager: 'locked', verger: 'locked', foyer: 'locked' } } }
  const { state, ui, own } = await lots($, on, { list, known: folders }, { family: { ...FAMILY_ON, familyVault: 'foyer', familyNames: ['foyer'] } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  expect((await ui.find({ key: 'memory-open-closed' }))?.props.label).toBe('Ouvrir les 2 vaults fermés')
  await ui.press({ key: 'memory-open-closed' })
  await turns(state)
  expect(own.links).toEqual(['obsidian://open?vault=id1', 'obsidian://open?vault=id2'])
  await ui.unmount()
})

test('the family vault cannot be told apart: the closed ones are not opened together', async ($, on) => {
  const folders = ['/coffres/atelier', '/vaults/potager', '/vaults/verger']
  const list = { ...MORE, vaults: [...MORE.vaults, { name: 'verger', type: 'local', online: false, path: '/vaults/verger' }],
    workspaceBinding: { ...MORE.workspaceBinding, also: ['recettes', 'potager', 'verger'], secondaryModes: { recettes: 'soft', potager: 'locked', verger: 'locked' } } }
  const { state, ui, own } = await lots($, on, { list, known: folders })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await turns(state)
  expect(await ui.find({ key: 'memory-open-closed' })).toBeTruthy()
  // Not readable by the time it is pressed.
  own.family = { error: 'illisible' } as never
  await ui.press({ key: 'memory-open-closed' })
  await turns(state)
  expect(own.links).toEqual([])
  expect(await has(ui, /n’a pas été appliquée/)).toBe(true)
  expect(await ui.find({ key: 'memory-open-closed' })).toBeFalsy()
  await ui.unmount()
})

for (const since of ['nothing', 'change', 'page', 'settings']) {
  const isChanged = since === 'change'
  test(`the closed ones opened together, their tab left: ${since === 'nothing' ? 'said of that tab' : `nothing in the place of a later ${since}`}`, async ($, on) => {
    const folders = ['/coffres/atelier', '/vaults/potager', '/vaults/verger']
    const list = { ...MORE, vaults: [...MORE.vaults, { name: 'verger', type: 'local', online: false, path: '/vaults/verger' }],
      workspaceBinding: { ...MORE.workspaceBinding, also: ['recettes', 'potager', 'verger'], secondaryModes: { recettes: 'soft', potager: 'locked', verger: 'locked' } } }
    const { state, ui, own } = await lots($, on, { list, known: folders, onWrite: () => ({ ok: true }) })
    await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
    await turns(state)
    expect(await until(ui, { key: 'memory-open-closed' })).toBe(true)
    // Not readable by the time it is pressed, and slow to say so.
    const hold = gate()
    own.family = { error: 'illisible' } as never
    own.until = hold.until
    const pressed = ui.press({ key: 'memory-open-closed' })
    await turns(state)
    own.until = undefined
    await ui.press({ key: 'memory-tab-main' })
    // Its conventions wait for the same answer.
    if (since === 'page') void ui.press({ key: 'memory-door-conventions' })
    if (since === 'settings') {
      void ui.press({ key: 'memory-tab-secondary' })
      expect(await until(ui, { key: 'memory-part-link' })).toBe(true)
      void ui.press({ key: 'memory-part-link' })
      expect(await until(ui, { key: 'memory-page-link' })).toBe(true)
    }
    await turns(state)
    if (isChanged) {
      await pickRight(ui, 'locked')
      await ui.press({ key: 'memory-rights-confirm' })
      expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
    }
    hold.open()
    await pressed
    await turns(state)
    expect(await has(ui, /Ta demande n’a pas été appliquée/)).toBe(since === 'nothing')
    expect(await has(ui, /^Secondaire : Ta demande n’a pas été appliquée/)).toBe(since === 'nothing')
    expect(await has(ui, /^C’est changé/)).toBe(isChanged)
    await ui.unmount()
  })
}

test("the primary's conventions left open: a failure is not tried again unasked, and another primary closes the page", async ($, on) => {
  const { state, ui } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const list = state.list as typeof MORE
  const { workspaceBinding } = list
  const again = async (next: unknown = list) => {
    state.list = next as typeof state.list
    await other.press({ key: 'refresh' })
    await turns(state)
  }
  const reads = (vault = 'atelier') => state.calls.filter(c => c.tool === 'audit_vault_conventions' && c.args.vault === vault).length
  const was = state.audit
  state.audit = null
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  const failed = reads()
  await again()
  expect(reads()).toBe(failed)
  // The failure was the former primary's: it is not said of the new one, read once for the count on its tile.
  state.audit = was
  await again({ ...list, workspaceBinding: { ...workspaceBinding, vault: 'recettes', also: [...workspaceBinding.also.filter(n => n !== 'recettes'), workspaceBinding.vault] } })
  expect([reads(), reads('recettes')]).toEqual([failed, 1])
  expect(await ui.find({ key: 'memory-page' })).toBeFalsy()
  expect(await ui.find({ key: 'memory-conventions-retry' })).toBeFalsy()
  await showConventions(ui, state)
  expect([reads(), reads('recettes')]).toEqual([failed, 2])
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').at(-1)!.args.vault).toBe('recettes')
  await again()
  // Asked again by its button, once.
  state.audit = null
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  state.audit = was
  await ui.press({ key: 'memory-conventions-retry' })
  await turns(state)
  expect(await ui.find({ key: 'memory-cards-conventions' })).toBeTruthy()
  await other.unmount()
  await ui.unmount()
})

test('which vault is the family’s cannot be read: its conventions are not read either, asked again or not, and the page says why', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { error: 'illisible' } })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  const readable = { ...FAMILY_ON, savedHere: false, activeHere: false }
  for (const [tab, page, door] of [['memory-tab-main', 'memory-main', 'memory-door-conventions'], ['memory-tab-secondary', 'memory-page-secondary', 'memory-conventions-recettes']] as const) {
    own.family = { error: 'illisible' } as unknown as typeof own.family
    await show(ui, state, tab, page)
    const before = reads()
    await ui.press({ key: door })
    await turns(state)
    for (let i = 0; i < 2; i += 1) {
      expect(reads()).toBe(before)
      expect(await has(ui, /Configuration illisible/)).toBe(true)
      await ui.press({ key: 'memory-conventions-retry' })
      await turns(state)
    }
    // Readable again: read, once.
    own.family = readable
    await other.press({ key: 'refresh' })
    await turns(state)
    await other.press({ key: 'refresh' })
    await turns(state)
    expect(reads()).toBe(before + 1)
    expect(await ui.find({ key: 'memory-cards-conventions' })).toBeTruthy()
    await ui.press({ key: 'memory-back' })
  }
  await other.unmount()
  await ui.unmount()
})

test("the primary is the family's: what it is owed is not read once the family's is turned off elsewhere, nor after « try again »", async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyVault: 'atelier', familyNames: ['atelier'] } })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const list = state.list as typeof MORE
  const before = state.calls.length
  const reads = () => state.calls.slice(before).filter(c => c.tool === 'audit_vault_conventions').length
  const refresh = async (isOpen: boolean) => {
    state.list = { ...list, vaults: list.vaults.map(v => (v.name === 'atelier' ? { ...v, online: isOpen } : v)) } as typeof state.list
    await other.press({ key: 'refresh' })
    await turns(state)
  }
  await refresh(false)
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  await refresh(true)
  expect(reads()).toBe(1)
  await ui.press({ key: 'memory-back' })
  await refresh(false)
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  Object.assign(own.family, { savedHere: false, activeHere: false })
  const late = gate()
  own.until = late.until
  await refresh(true)
  expect(reads()).toBe(1)
  late.open()
  await turns(state)
  own.until = undefined
  await refresh(true)
  expect(reads()).toBe(1)
  expect(await ui.find({ key: 'memory-page' })).toBeFalsy()
  await other.unmount()
  await ui.unmount()
})

test('the family’s state is lost right after its conventions were asked for: its tab says why, and asking again brings them, read once', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: FAMILY_ON })
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions' && c.args.vault === 'famille').length
  own.family = { error: 'illisible' } as unknown as typeof own.family
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  expect(reads()).toBe(0)
  expect(await has(ui, /Configuration illisible/)).toBe(true)
  await ui.press({ key: 'memory-retry' })
  await turns(state)
  expect(reads()).toBe(0)
  expect(await has(ui, /Configuration illisible/)).toBe(true)
  own.family = { ...FAMILY_ON }
  await ui.press({ key: 'memory-retry' })
  await turns(state)
  expect(await until(ui, { key: 'memory-cards-conventions' })).toBe(true)
  expect(reads()).toBe(1)
  await ui.unmount()
})

test('a convention of the family’s vault, turned off elsewhere before the press, or while it is written: nothing more is read there', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON } })
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  const cut = () => Object.assign(own.family, { savedHere: false, activeHere: false })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  for (const when of ['before', 'during'] as const) {
    own.family = { ...FAMILY_ON }
    await ui.press({ key: 'memory-tab-main' })
    await other.press({ key: 'refresh' })
    await turns(state)
    await ui.press({ key: 'memory-tab-family' })
    expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
    await ui.press({ key: 'memory-door-conventions' })
    expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
    const asked = reads()
    const wrote = writes(state).length
    if (when === 'before') cut()
    else state.onWrite = () => (cut(), { ok: true })
    // A refused one stays a draft, shown again with its page.
    if (!(await ui.find({ key: 'memory-cards-save' }))) await ask(ui, 'heading-hierarchy')
    await ui.press({ key: 'memory-cards-save' })
    await turns(state)
    // Before: not even looked at. During: looked at before the write, never after.
    expect(reads()).toBe(asked + (when === 'before' ? 0 : 1))
    expect(writes(state).length).toBe(wrote + (when === 'before' ? 0 : 1))
    expect(await ui.find({ key: 'memory-page' })).toBeFalsy()
  }
  // Closed for good: turned on again, its page does not come back by itself.
  own.family = { ...FAMILY_ON }
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await ui.find({ key: 'memory-door-conventions' })).toBeTruthy()
  expect(await ui.find({ key: 'memory-page' })).toBeFalsy()
  await other.unmount()
  await ui.unmount()
})

test('the family’s vault, in use and not listed by the router yet: its conventions are shown once read, and a failure can be tried again', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...MORE, vaults: MORE.vaults.filter(v => v.name !== 'famille') } as unknown as State['list'], audit: null }, { family: { ...FAMILY_ON } })
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  expect(await ui.find({ key: 'memory-conventions-retry' })).toBeTruthy()
  state.audit = AUDIT
  await ui.press({ key: 'memory-conventions-retry' })
  await turns(state)
  expect(await ui.find({ key: 'memory-cards-conventions' })).toBeTruthy()
  await ui.unmount()
})

test('the vault becomes the family’s under a draft of one of its conventions: nothing is written, and it says so', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await showConventions(ui, state)
  // Seen by this pane before the yes, or not.
  for (const isSeen of [false, true]) {
    own.family = { ...FAMILY_ON }
    const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
    await other.press({ key: 'refresh' })
    await turns(state)
    if (!(await ui.find({ key: 'memory-cards-save' }))) await ask(ui, 'heading-hierarchy')
    expect(await until(ui, { key: 'memory-cards-save' })).toBe(true)
    own.family = { ...FAMILY_ON, familyVault: 'atelier', familyNames: ['atelier'] }
    if (isSeen) {
      await other.press({ key: 'refresh' })
      await turns(state)
    } else {
      await ui.press({ key: 'memory-cards-save' })
      expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
    }
    expect(writes(state)).toEqual([])
    await other.unmount()
  }
  await ui.unmount()
})

test('another vault is named the family’s while a convention of the former one is changed: linked as it is, it is not written, nor read again', async ($, on) => {
  const linked = { ...MORE, workspaceBinding: { ...MORE.workspaceBinding, also: [...MORE.workspaceBinding.also, 'famille'] } }
  const { state, ui, own } = await lots($, on, { list: linked as unknown as State['list'] }, { family: { ...FAMILY_ON } })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  const refresh = async () => {
    await other.press({ key: 'refresh' })
    await turns(state)
  }
  const answer = async () => {
    await turns(state)
    if (await ui.find({ key: 'memory-cards-save' })) await ui.press({ key: 'memory-cards-save' })
    await turns(state)
  }
  // While it is looked at, seen by this pane or not; or before the press, which is made on the old table.
  for (const when of ['during', 'seen', 'before', 'answer', 'written', 'unknown'] as const) {
    own.family = { ...FAMILY_ON }
    await ui.press({ key: 'memory-tab-main' })
    await refresh()
    await ui.press({ key: 'memory-tab-family' })
    expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
    await ui.press({ key: 'memory-door-conventions' })
    expect(await until(ui, { key: 'memory-turn-source-type' })).toBe(true)
    const now = reads()
    const looking = gate()
    if (when === 'during' || when === 'seen') state.auditUntil = looking.until
    if (when === 'before') own.family = { ...FAMILY_ON, familyVault: 'cercle', familyNames: ['cercle'] }
    // Or while it is written: how that ended is said, and the former one is not read again, even once its state is known.
    const wrote = writes(state).length
    const isWritten = when === 'written' || when === 'unknown'
    state.onWrite = (tool, args) => {
      own.family = when === 'unknown' ? ({ error: 'illisible' } as unknown as typeof own.family) : { ...FAMILY_ON, familyVault: 'cercle', familyNames: ['cercle'] }

      return { installed: args.ids ?? [], removed: args.remove ?? [], written: true, verified: true }
    }
    // A draft first: named otherwise under it. One refused before is still there.
    if (!(await ui.find({ key: 'memory-cards-save' }))) await ask(ui, 'source-type')
    await turns(state)
    if (when === 'answer') own.family = { ...FAMILY_ON, familyVault: 'cercle', familyNames: ['cercle'] }
    await answer()
    if (when === 'during' || when === 'seen') {
      expect(state.auditUntil).toBe(undefined)
      own.family = { ...FAMILY_ON, familyVault: 'cercle', familyNames: ['cercle'] }
      if (when === 'seen') await refresh()
      looking.open()
      await turns(state)
    }
    // Another vault's tile is there now: whose change it was is said with it.
    if (when === 'written') expect(await until(ui, { type: 'Text', text: 'famille : C’est changé.' })).toBe(true)
    if (when === 'unknown') {
      // Its tab says both: how the change ended, and what cannot be read.
      expect(await has(ui, /Configuration illisible/)).toBe(true)
      expect(await has(ui, /C’est changé/)).toBe(true)
      own.family = { ...FAMILY_ON, familyVault: 'cercle', familyNames: ['cercle'] }
      await refresh()
      await refresh()
    }
    expect([when, writes(state).length - wrote]).toEqual([when, isWritten ? 1 : 0])
    expect([when, reads() - now]).toEqual([when, when === 'during' || when === 'seen' || isWritten ? 1 : 0])
  }
  await other.unmount()
  await ui.unmount()
})

test('another vault is named the family’s while a reading of the former one is owed: linked as it is, it is not read once it is back', async ($, on) => {
  const linked = { ...MORE, workspaceBinding: { ...MORE.workspaceBinding, also: [...MORE.workspaceBinding.also, 'famille'] } }
  const { state, ui, own } = await lots($, on, { list: linked as unknown as State['list'] }, { family: { ...FAMILY_ON } })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const refresh = async (isOpen: boolean) => {
    state.list = { ...linked, vaults: linked.vaults.map(v => (v.name === 'famille' ? { ...v, online: isOpen } : v)) } as unknown as State['list']
    await other.press({ key: 'refresh' })
    await turns(state)
  }
  await refresh(false)
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  own.family = { ...FAMILY_ON, familyVault: 'cercle', familyNames: ['cercle'] }
  await refresh(true)
  await refresh(true)
  const others = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').map(c => c.args.vault).filter(vault => vault !== 'atelier')
  expect(others()).toEqual([])
  // Asked for where it is now, an ordinary linked vault, it is read.
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-famille' })
  await turns(state)
  expect(others()).toEqual(['famille'])
  await other.unmount()
  await ui.unmount()
})

test('two refreshes at once find the vault back: what was owed is read once, and shown', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const list = state.list as typeof MORE
  const before = state.calls.length
  state.list = { ...list, vaults: list.vaults.map(v => (v.name === 'atelier' ? { ...v, online: false } : v)) } as typeof state.list
  await other.press({ key: 'refresh' })
  await turns(state)
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  state.list = list
  const late = gate()
  own.until = late.until
  await other.press({ key: 'refresh' })
  await turns(state)
  await other.press({ key: 'refresh' })
  await turns(state)
  const answering = gate()
  state.auditUntil = answering.until
  late.open()
  own.until = undefined
  await turns(state)
  answering.open()
  await turns(state)
  expect(state.calls.slice(before).filter(c => c.tool === 'audit_vault_conventions').length).toBe(1)
  expect(await ui.find({ key: 'memory-cards-conventions' })).toBeTruthy()
  await other.unmount()
  await ui.unmount()
})

test('another primary comes while the reading that was owed is being prepared: what was owed is given up, and the new one is read once, for its tile', async ($, on) => {
  const { state, ui } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const list = state.list as typeof MORE
  const { workspaceBinding } = list
  const again = async (next: unknown) => {
    state.list = next as typeof state.list
    await other.press({ key: 'refresh' })
    await turns(state)
  }
  await again({ ...list, vaults: list.vaults.map(v => (v.name === 'atelier' ? { ...v, online: false } : v)) })
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  const before = state.calls.length
  const emptying = gate()
  state.setHeld = { key: 'primaryConventions', until: emptying.until }
  await again(list)
  expect(state.setHeld).toBe(undefined)
  await again({ ...list, workspaceBinding: { ...workspaceBinding, vault: 'recettes', also: [...workspaceBinding.also.filter(n => n !== 'recettes'), workspaceBinding.vault] } })
  emptying.open()
  await turns(state)
  expect(state.calls.slice(before).filter(c => c.tool === 'audit_vault_conventions').map(c => c.args.vault)).toEqual(['recettes'])
  expect(await ui.find({ key: 'memory-page' })).toBeFalsy()
  await other.unmount()
  await ui.unmount()
})

test('another router than the one of the plugin: the family’s state is never known, and the conventions of a linked vault are read all the same', async ($, on) => {
  const { state, ui } = await lots($, on, { isOther: true }, {})
  const before = state.calls.length
  const reads = () => state.calls.slice(before).filter(c => c.tool === 'audit_vault_conventions').length
  await showConventions(ui, state)
  expect(reads()).toBe(1)
  await ui.press({ key: 'memory-back' })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-recettes' })
  await turns(state)
  expect(reads()).toBe(2)
  expect(await ui.find({ key: 'memory-cards-conventions' })).toBeTruthy()
  // Its rights are not known there, so none is offered; the primary's are, and its conventions are changed.
  expect(await ui.find({ key: 'memory-turn-heading-hierarchy' })).toBeFalsy()
  await ui.press({ key: 'memory-tab-main' })
  await showConventions(ui, state)
  await turn(ui, 'heading-hierarchy')
  await turns(state)
  expect(writes(state).map(c => c.args.vault)).toEqual(['atelier'])
  expect(await has(ui, /Configuration illisible|routeur intégré/)).toBe(false)
  await ui.unmount()
})

test('no primary here, and the family in use: its conventions are read on a press, not by a refresh', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: FAMILY_ON })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  state.list = { ...MORE, workspaceBinding: null, workspaceBindingOnFile: { digest: 'vide', vault: null, also: [], aliases: 0 }, openVaults: [], defaultVault: null }
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await ui.find({ key: 'memory-main' })).toBeFalsy()
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-door-conventions' })).toBe(true)
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions' && c.args.vault === 'famille').length
  const before = reads()
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(reads()).toBe(before)
  // Owed while it is closed: not made while it is not known whether the family's is in use here still.
  await ui.press({ key: 'memory-back' })
  const list = state.list as typeof MORE
  const again = async (vaults: unknown) => {
    state.list = { ...list, vaults } as typeof state.list
    for (let i = 0; i < 2; i += 1) {
      await other.press({ key: 'refresh' })
      await turns(state)
    }
  }
  await again(list.vaults.map(v => (v.name === 'famille' ? { ...v, online: false } : v)))
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  own.family = null as unknown as typeof own.family
  await again(list.vaults)
  expect(reads()).toBe(before)
  own.family = FAMILY_ON
  await again(list.vaults)
  expect(reads()).toBe(before + 1)
  // Turned off in another window while a reading is owed, and the vault is back before that is known: not made, linked here too or not.
  const linked = { ...MORE, workspaceBinding: { ...MORE.workspaceBinding, also: [...MORE.workspaceBinding.also, 'famille'] } }
  for (const from of [list, linked]) {
    const online = (isOpen: boolean) => ({ ...from, vaults: list.vaults.map(v => (v.name === 'famille' ? { ...v, online: isOpen } : v)) }) as typeof state.list
    const refresh = async (isOpen: boolean) => {
      state.list = online(isOpen)
      await other.press({ key: 'refresh' })
      await turns(state)
    }
    own.family = { ...FAMILY_ON }
    await refresh(false)
    await refresh(false)
    if (!(await ui.find({ key: 'memory-page' }))) await ui.press({ key: 'memory-tab-family' })
    else await ui.press({ key: 'memory-back' })
    await ui.press({ key: 'memory-door-conventions' })
    await turns(state)
    expect(await ui.find({ key: 'memory-page' })).toBeTruthy()
    const now = reads()
    Object.assign(own.family, { savedHere: false, activeHere: false })
    const late = gate()
    own.until = late.until
    await refresh(true)
    expect(reads()).toBe(now)
    late.open()
    await turns(state)
    own.until = undefined
    await refresh(true)
    expect(reads()).toBe(now)
    expect(await ui.find({ key: 'memory-page' })).toBeFalsy()
  }
  await other.unmount()
  await ui.unmount()
})

test('the family vault in use here, disabled in the router: said so, linked or not, and it can still be cut', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: FAMILY_ON })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const vaults = MORE.vaults.filter(v => v.name !== 'famille')
  const disabled = [{ name: 'famille', type: 'remote', reason: 'disabled', awaitingDeclaration: false }]
  const also = [...MORE.workspaceBinding.also, 'famille']
  for (const list of [
    { ...MORE, vaults, disabled },
    { ...MORE, vaults, disabled, workspaceBinding: { ...MORE.workspaceBinding, also } },
    { ...MORE, vaults },
    // Turned on again since this session started: not loaded yet is not turned off.
    { ...MORE, vaults, disabled: [{ ...disabled[0], reason: 'disabled when this session started; the config file no longer disables it — restart the session' }] },
    // Known, but this router has not taken the activation into account.
    { ...MORE, vaults, disabled: [{ name: 'famille', type: 'remote', awaitingDeclaration: true }] },
    // As the primary, and nothing behind the name.
    { ...MORE, vaults, workspaceBinding: { ...MORE.workspaceBinding, vault: 'famille' }, workspaceBindingOnFile: { ...MORE.workspaceBindingOnFile, vault: 'famille' } },
  ]) {
    state.list = list as never
    await other.press({ key: 'refresh' })
    await turns(state)
    await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
    expect(await has(ui, /ne peut pas le consulter pour l’instant/)).toBe(true)
    expect(await ui.find({ key: 'memory-family-access' })).toBeTruthy()
    await ui.press({ key: 'memory-leave' })
    await ui.press({ key: 'memory-tab-family' })
    await turns(state)
    const drawn = JSON.stringify(await ui.drawn())
    expect(drawn.includes('Ce vault est désactivé dans le routeur')).toBe(list.disabled.some((d: any) => d.reason === 'disabled'))
    expect(drawn).not.toContain('Lecture des derniers fichiers')
  }
  // An old entry turned off under the name of one in service.
  state.list = { ...MORE, disabled, workspaceBinding: { ...MORE.workspaceBinding, also } } as never
  await other.press({ key: 'refresh' })
  await turns(state)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  expect(await has(ui, /^L’assistant peut accéder au vault familial/)).toBe(true)
  await other.unmount()
  await ui.unmount()
})

test('the family vault not linked here: the rights kept for the secondaries are not its own', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: FAMILY_ON, settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: ['famille'], writableEverywhere: [] } })
  await turns(state)
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  const said = JSON.stringify(await ui.drawn())
  expect(said).toContain('Écriture sans confirmation')
  expect(said).not.toContain('Lecture seule')
  await ui.unmount()
})

test('the vault pane: a right of the whole computer lifted meanwhile is gone at the next refresh', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: ['potager'], writableEverywhere: [] } })
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await turns(state)
  expect(await other.find({ type: 'Button', key: 'tier-soft-potager' })).toBeFalsy()
  Object.assign(own.settings, { fixed: [] })
  await other.press({ key: 'refresh' })
  expect(await until(other, { type: 'Button', key: 'tier-soft-potager' })).toBe(true)
  expect((await other.find({ key: 'tier-soft-potager' }))?.props.label).toContain('◉')
  await other.unmount()
  await ui.unmount()
})

test('the administration opens each of its pages, and the former panel on the section asked for: nothing is changed by it', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await show(ui, state, 'memory-part-admin', 'memory-settings-admin')
  const before = [...state.opened]
  for (const page of ['open-vaults', 'vault-create', 'vault-remote', 'vault-remove', 'updates', 'previous']) {
    await show(ui, state, `memory-route-${page}`, `memory-settings-${page}`)
    // Its tab stays lit, and leads back to the list as the arrow does.
    await show(ui, state, page === 'updates' ? 'memory-part-admin' : 'memory-admin-back', 'memory-settings-admin')
  }
  // None of them is the former panel, which a session opens by itself.
  expect(state.opened).toEqual(before)
  for (const section of ['vaults', 'config', 'admin']) {
    state.opened.length = 0
    if (!(await ui.find({ key: 'memory-previous-vaults' }))) await show(ui, state, 'memory-route-previous', 'memory-settings-previous')
    await ui.press({ key: `memory-previous-${section}` })
    // It waits for that panel to be redrawn on the section.
    for (let i = 0; i < 40 && state.opened.length === 0; i += 1) await turns(state)
    expect(state.opened).toEqual(['vault-panel'])
  }
  expect([writes(state), own.runs]).toEqual([[], []])
  await ui.unmount()
})

/** The vaults of the page, with what each box holds. */
const openRows = async (ui: any) =>
  picturesOfRows(boxOf(await ui.drawn(), 'memory-settings-open-vaults')).map(([name, isOn]) => `${isOn ? '☑' : '☐'} ${name}`)
function picturesOfRows(tree: any): [string, boolean][] {
  if (Array.isArray(tree)) return tree.flatMap(picturesOfRows)
  if (!tree || typeof tree !== 'object') return []
  const name = /^memory-open-vault-(.+?)(?:-line)?$/.exec(String(tree.key ?? tree.props?.key ?? ''))?.[1]

  return name ? [[name, picturesOf(tree).some(one => one.props.source.includes('m4 8.3'))]] : picturesOfRows(tree.children)
}

test('the vaults open to all workspaces: from the page that speaks of them, one opened and one taken out in one saving', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyNames: ['famille', 'cercle'], openVaults: ['potager', 'parti'] } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-access', 'memory-page-access')
  await show(ui, state, 'memory-see-open-vaults', 'memory-settings-open-vaults')
  // The family vault, under any of its names, is never one of them; one no longer registered can only be taken out.
  expect(await openRows(ui)).toEqual(['☐ atelier', '☑ parti', '☑ potager', '☐ recettes'])
  // What opening one gives is said before any box.
  expect((await texts(ui, 'memory-settings-open-vaults')).join(' ')).toMatch(/pourra lire et modifier les vaults cochés, même s’ils ne sont pas liés au workspace/)
  await ui.press({ key: 'memory-open-vault-recettes' })
  await ui.press({ key: 'memory-open-vault-parti' })
  expect(await openRows(ui)).toEqual(['☐ atelier', '☐ parti', '☑ potager', '☑ recettes'])
  // Ticked, and not written before it is saved.
  expect(own.runs).toEqual([])
  await ui.press({ key: 'memory-open-save' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, 3))).toEqual([['family-access.mjs', 'open', '--vaults']])
  expect(JSON.parse(own.runs[0]![3]!)).toEqual({ on: ['recettes'], off: ['parti'] })
  expect(await openRows(ui)).toEqual(['☐ atelier', '☑ potager', '☑ recettes'])
  expect(writes(state)).toEqual([])
  await show(ui, state, 'memory-admin-back', 'memory-settings-admin')
  await ui.unmount()
})

test('the vaults open to all workspaces: one that has become another name of the family vault can still be taken out', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyNames: ['famille', 'cercle'], openVaults: ['cercle'] } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-access', 'memory-page-access')
  await show(ui, state, 'memory-see-open-vaults', 'memory-settings-open-vaults')
  expect(await openRows(ui)).toContain('☑ cercle')
  await ui.press({ key: 'memory-open-vault-cercle' })
  await ui.press({ key: 'memory-open-save' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, 5))).toEqual([['family-access.mjs', 'open', '--vault', 'cercle', '--off']])
  expect((await openRows(ui)).some(row => /cercle/.test(row))).toBe(false)
  await ui.unmount()
})

test('the vaults open to all workspaces: what was ticked of a vault is forgotten once its name is given to another one', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, marks: { atelier: 'a', recettes: 'r' } } })
  await adminPage(ui, state, 'open-vaults')
  await ui.press({ key: 'memory-open-vault-recettes' })
  // Refused because the settings moved, they are read again: the same vault first, then out of the router, then another one.
  own.fails = 'moved'
  for (const [marks, box] of [[{ atelier: 'a', recettes: 'r' }, '☑'], [{ atelier: 'a' }, '☑'], [{ atelier: 'a', recettes: 'autre' }, '☐']] as const) {
    own.family = { ...own.family, marks }
    await ui.press({ key: 'memory-open-save' })
    await turns(state)
    expect(await openRows(ui)).toContain(`${box} recettes`)
  }
  expect((await ui.find({ key: 'memory-open-save' }))?.type === 'Button').toBe(false)
  await ui.unmount()
})

test('a name given to another vault: the next primary picked, if it is not that one, stays picked', async ($, on) => {
  const { state, ui, own } = await lots($, on, { list: { ...(MORE as any), routerBuild: { ...LIST.routerBuild, marks: { atelier: 'a', recettes: 'r', potager: 'p' } } } }, { family: { ...FAMILY_ON, marks: { atelier: 'a', recettes: 'r', potager: 'p' } } })
  await ui.press({ key: 'memory-pick' })
  await ui.press({ key: 'memory-pick-vault-recettes' })
  const isPicked = async () => Boolean(await ui.find({ key: 'memory-picked' }))
  expect(await until(ui, { key: 'memory-picked' })).toBe(true)
  const other = await consoleBeside($)
  for (const [marks, is] of [[{ atelier: 'a', recettes: 'r', potager: 'autre' }, true], [{ atelier: 'a', recettes: 'autre', potager: 'autre' }, false]] as const) {
    own.family = { ...own.family, marks }
    await other.press({ key: 'refresh' })
    await turns(state)
    expect(await isPicked()).toBe(is)
  }
  await other.unmount()
  await ui.unmount()
})

const consoleBeside = ($: any) => $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
const marking = (marks: Record<string, string>) => ({ list: { ...(MORE as any), routerBuild: { ...LIST.routerBuild, marks } } })

test('conventions turned for a vault, whose name is given to another one before they are saved: nothing is written, and their page closes', async ($, on) => {
  const marks = { atelier: 'a', recettes: 'r' }
  const { state, ui, own } = await lots($, on, marking(marks), { family: { ...FAMILY_ON, marks } })
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { key: 'memory-turn-source-type' })).toBe(true)
  await ui.press({ key: 'memory-turn-source-type' })
  const before = writes(state).length
  own.family = { ...own.family, marks: { ...marks, atelier: 'autre' } }
  await ui.press({ key: 'memory-cards-save' })
  await turns(state)
  if (await ui.find({ key: 'memory-yes' })) await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state).length).toBe(before)
  expect(await ui.find({ key: 'memory-turn-source-type' })).toBeFalsy()
  await ui.unmount()
})

test('the primary’s name given to another vault: the count of its conventions is read again', async ($, on) => {
  const marks = { atelier: 'a', recettes: 'r' }
  const { state, ui, own } = await lots($, on, marking(marks), { family: { ...FAMILY_ON, marks } })
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  await turns(state)
  const other = await consoleBeside($)
  const refresh = async () => {
    await other.press({ key: 'refresh' })
    await turns(state)
  }
  await refresh()
  const before = reads()
  await refresh()
  expect(reads()).toBe(before)
  own.family = { ...own.family, marks: { ...marks, atelier: 'autre' } }
  await refresh()
  await refresh()
  expect(reads()).toBe(before + 1)
  await other.unmount()
  await ui.unmount()
})

test('a vault picked for removal in the former console, its name or another one given to another vault: what waits in the panel is forgotten all the same', async ($, on) => {
  const marks = { atelier: 'a', recettes: 'r', cercle: 'c' }
  const { state, ui, own } = await lots($, on, marking(marks), { family: { ...FAMILY_ON, marks } })
  const other = await consoleBeside($)
  await other.press({ key: 'nav-admin' })
  await other.press({ key: 'admin-sec-unregister' })
  await turns(state)
  await other.select({ key: 'admin-remove-select', value: 'cercle' })
  await ui.press({ key: 'memory-pick' })
  await ui.press({ key: 'memory-pick-vault-recettes' })
  expect(await until(ui, { key: 'memory-picked' })).toBe(true)
  own.family = { ...own.family, marks: { ...marks, recettes: 'autre' } }
  await other.press({ key: 'nav-vaults' })
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(Boolean(await ui.find({ key: 'memory-picked' }))).toBe(false)
  await other.unmount()
  await ui.unmount()
})

test('a question about the search is not one about a vault named as its answer', async ($, on) => {
  const marks = { atelier: 'a', recettes: 'r', auto: 'x' }
  const { state, ui, own } = await lots($, on, { list: { ...marking(marks).list, workspaceBinding: { ...MORE.workspaceBinding, searchScope: 'never' } } as any }, { family: { ...FAMILY_ON, marks } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-access', 'memory-page-access')
  await ui.press({ key: 'memory-search-auto' })
  const isAsked = async () => Boolean(await ui.find({ key: 'memory-yes' }))
  expect(await isAsked()).toBe(true)
  const other = await consoleBeside($)
  own.family = { ...own.family, marks: { ...marks, auto: 'autre' } }
  await other.press({ key: 'refresh' })
  await turns(state)
  expect(await isAsked()).toBe(true)
  await other.unmount()
  await ui.unmount()
})

test('a name given to another vault: what was ticked of the others still waits to be saved', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, marks: { atelier: 'a', recettes: 'r' } } })
  await adminPage(ui, state, 'open-vaults')
  await ui.press({ key: 'memory-open-vault-recettes' })
  await ui.press({ key: 'memory-open-vault-potager' })
  own.fails = 'moved'
  own.family = { ...own.family, marks: { atelier: 'a', recettes: 'autre' } }
  await ui.press({ key: 'memory-open-save' })
  await turns(state)
  // Only what was ticked of the replaced one is dropped.
  const shown = await openRows(ui)
  expect([shown.includes('☐ recettes'), shown.includes('☑ potager')]).toEqual([true, true])
  await ui.unmount()
})

test('the vaults open to all workspaces: ticked here and opened by another window, then closed there, a vault is not opened by the next saving', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON } })
  await adminPage(ui, state, 'open-vaults')
  await ui.press({ key: 'memory-open-vault-recettes' })
  await ui.press({ key: 'memory-open-vault-potager' })
  own.fails = 'moved'
  for (const openVaults of [['recettes'], []]) {
    own.family = { ...own.family, openVaults }
    await ui.press({ key: 'memory-open-save' })
    await turns(state)
  }
  const shown = await openRows(ui)
  expect([shown.includes('☐ recettes'), shown.includes('☑ potager')]).toEqual([true, true])
  await ui.unmount()
})

test('the vaults open to all workspaces: a refused saving keeps what was ticked; tried again, it goes whole', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, openVaults: ['potager'] }, fails: 'family-access.mjs' })
  await adminPage(ui, state, 'open-vaults')
  await ui.press({ key: 'memory-open-vault-recettes' })
  await ui.press({ key: 'memory-open-vault-potager' })
  await ui.press({ key: 'memory-open-save' })
  await turns(state)
  expect(own.runs.length).toBe(1)
  expect(await has(ui, /refus inventé/)).toBe(true)
  const drafts = await openRows(ui)
  expect([drafts.includes('☑ recettes'), drafts.includes('☐ potager')]).toEqual([true, true])
  own.fails = undefined
  await ui.press({ key: 'memory-open-save' })
  await turns(state)
  expect(JSON.parse(own.runs[1]![3]!)).toEqual({ on: ['recettes'], off: ['potager'] })
  expect(await has(ui, /^Accès enregistrés\. /)).toBe(true)
  // Given up, what is ticked comes back as it is saved, and nothing is sent.
  await ui.press({ key: 'memory-open-vault-recettes' })
  await ui.press({ key: 'memory-open-cancel' })
  await turns(state)
  expect([(await openRows(ui)).includes('☑ recettes'), own.runs.length]).toEqual([true, 2])
  await ui.unmount()
})

test('the numbers of files: several changed, one saving for all of them; refused, they stay as typed', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { fails: 'panel-settings.mjs' })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await show(ui, state, 'memory-part-display', 'memory-settings-display')
  const values = async () => Promise.all(['primary', 'secondary', 'family'].map(async place => (await ui.find({ key: `memory-count-${place}` }))?.props?.value))
  await ui.input({ key: 'memory-count-primary', text: '12', kind: 'change' })
  await ui.input({ key: 'memory-count-secondary', text: '7', kind: 'change' })
  expect(own.runs).toEqual([])
  await ui.press({ key: 'memory-counts-save' })
  await turns(state)
  const sent = own.runs[0]!
  expect([own.runs.length, sent[1], sent[sent.indexOf('--most') + 1]!.split(',').filter(one => !one.startsWith('family'))]).toEqual([1, 'count', ['primary:12', 'secondary:7']])
  expect(await has(ui, /refus inventé/)).toBe(true)
  expect(await values()).toEqual(['12', '7', '30'])
  own.fails = undefined
  await ui.press({ key: 'memory-counts-save' })
  await turns(state)
  expect([own.runs.length, own.settings.counts]).toEqual([2, { primary: 12, secondary: 7, family: 30 }])
  await ui.unmount()
})

const adminPage = async (ui: any, state: State, page: string) => {
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await show(ui, state, 'memory-part-admin', 'memory-settings-admin')
  await show(ui, state, `memory-route-${page}`, `memory-settings-${page}`)
  state.calls.length = 0
}
const typeIn = (ui: any, key: string, text: string) => ui.input({ key: `memory-${key}`, text, kind: 'change' })
/** What stops a form, in red under its fields: a Text drawn has no key left. */
const problemOf = async (ui: any) => {
  const red = (tree: any): any[] => (Array.isArray(tree) ? tree.flatMap(red) : !tree || typeof tree !== 'object' ? [] : tree.type === 'Text' && tree.props?.color === 'error' ? [tree] : red(tree.children))

  return textsOf(red(await ui.drawn()))[0] ?? null
}

const shownOf = async (ui: any, ids: string[]) => {
  const seen: string[] = []
  for (const id of ids) if (await ui.find({ key: `memory-create-${id}` })) seen.push(id)

  return seen
}

test('a vault is created from the administration: a bad or taken name is stopped, and what is rarely needed is folded', async ($, on) => {
  const made: Partial<State> = { onWrite: ((tool: string) => (tool === 'plan_vault' ? { approvedPlanSha256: 'sceau' } : { slug: 'cahier', path: '/vaults/cahier' })) as State['onWrite'] }
  const { state, ui } = await lots($, on, made)
  await adminPage(ui, state, 'vault-create')
  const send = async (name: string) => {
    await typeIn(ui, 'create-name', name)
    await ui.press({ key: 'memory-create-send' })
    await turns(state)
  }
  for (const name of ['a/b', 'a\\b', '..', 'fin.', 'x:y']) {
    await send(name)
    expect([name, await problemOf(ui)]).toEqual([name, 'Choisis un nom de vault sans chemin ni caractère réservé.'])
  }
  // One of this router's, whatever its capitals.
  await send('Recettes')
  expect(await problemOf(ui)).toBe('Ce nom est déjà utilisé par un autre vault.')
  expect(state.calls).toEqual([])
  // Typed again, the problem is no longer said.
  await typeIn(ui, 'create-name', 'cahier')
  expect(await problemOf(ui)).toBe(null)
  expect(await ui.find({ key: 'memory-create-path' })).toBeFalsy()
  await ui.press({ key: 'memory-create-more' })
  await typeIn(ui, 'create-path', '/ailleurs/cahier')
  await ui.press({ key: 'memory-create-mode-research' })
  // Linked to no workspace unless it is asked.
  await ui.press({ key: 'memory-create-bind' })
  // Asked, it is still said once the rest is folded.
  await ui.press({ key: 'memory-create-more' })
  expect(await shownOf(ui, ['path', 'mode-personal', 'languages', 'bind'])).toEqual(['path', 'mode-personal', 'bind'])
  await ui.press({ key: 'memory-create-send' })
  await turns(state)
  const sent = writes(state).filter(c => /_vault$/.test(c.tool))
  expect(sent.map(c => c.tool)).toEqual(['plan_vault', 'provision_vault'])
  for (const { args } of sent) expect([(args as any).name, (args as any).path, (args as any).wikiMode, (args as any).bindToWorkspace]).toEqual(['cahier', '/ailleurs/cahier', { mode: 'research' }, true])
  expect((sent[1]!.args as any).approvedPlanSha256).toBe('sceau')
  expect(await has(ui, /^« cahier » a été créé\.$/)).toBe(true)
  await ui.unmount()
})

test('no convention, chosen in the former console before any name, is still none here', async ($, on) => {
  const { state, ui } = await lots($, on)
  const former = await $.ui.mount({ ...PANE, requestId: 'vault-panel', surface: 'desktop' })
  await former.press({ key: 'nav-admin' })
  await former.press({ key: 'admin-sec-create' })
  await former.press({ key: 'conventions-none' })
  await turns(state)
  await former.unmount()
  await adminPage(ui, state, 'vault-create')
  expect(picturesOf(boxOf(await ui.drawn(), 'memory-create-conventions')).some(one => one.props.source.includes('m4 8.3'))).toBe(false)
  await ui.unmount()
})

test('a vault that shares its name with another is not taken out, and the page says why', async ($, on) => {
  const { state, ui } = await lots($, on, { onWrite: (() => 'unregister_vault: several registered vaults are named "cercle", and turning that name off would turn them all off — nothing was changed.') as unknown as State['onWrite'], list: { ...(MORE as any), routerBuild: { ...LIST.routerBuild, marks: { cercle: 'm1' } } } })
  await adminPage(ui, state, 'vault-remove')
  await ui.press({ key: 'memory-remove-vault-cercle' })
  await ui.press({ key: 'memory-remove-send' })
  await turns(state)
  expect(await has(ui, /Plusieurs vaults portent ce nom/)).toBe(true)
  await ui.unmount()
})

test('two vaults of one name not declared here, and one with a name the language has too: one row each, or none', async ($, on) => {
  const waits = (name: string, type: string) => ({ name, type, awaitingDeclaration: true })
  const { state, ui } = await lots($, on, { list: { ...(MORE as any), disabled: [waits('double', 'local'), waits('double', 'remote'), waits('constructor', 'remote')], routerBuild: { ...LIST.routerBuild, marks: { double: 'm1' } } } })
  await adminPage(ui, state, 'vault-remove')
  const rows = [...JSON.stringify(await ui.drawn()).matchAll(/"memory-remove-line-([\w-]+)"/g)].map(m => m[1])
  expect(rows).toEqual(['double'])
  await ui.unmount()
})

test('a vault begun in the former console: the conventions chosen there are those installed, and the page says how many', async ($, on) => {
  const { state, ui } = await lots($, on, { onWrite: ((tool: string) => (tool === 'plan_vault' ? { approvedPlanSha256: 'sceau' } : { slug: 'cahier', path: '/vaults/cahier' })) as State['onWrite'] })
  const former = await $.ui.mount({ ...PANE, requestId: 'vault-panel', surface: 'desktop' })
  await former.press({ key: 'nav-admin' })
  await former.press({ key: 'admin-sec-create' })
  await former.press({ key: 'convention-languages' })
  await former.input({ key: 'create-languages-field', text: 'fr', kind: 'change' })
  await former.press({ key: 'conventions-none' })
  await former.press({ key: 'convention-source-type' })
  await turns(state)
  await former.unmount()
  await adminPage(ui, state, 'vault-create')
  // No name yet: what was chosen is kept all the same.
  expect(await has(ui, /^Installer les conventions choisies \(1\)$/)).toBe(true)
  await typeIn(ui, 'create-name', 'cahier')
  // Unticked there, the languages are none here.
  await ui.press({ key: 'memory-create-more' })
  expect((await ui.find({ key: 'memory-create-languages' }))?.props?.value).toBe('')
  await ui.press({ key: 'memory-create-send' })
  await turns(state)
  expect(state.calls.filter(c => c.tool === 'install_conventions').map(c => (c.args as any).ids)).toEqual([['source-type']])
  await ui.unmount()
})

test('as many conventions as at first, but not the same: the page says how many were chosen', async ($, on) => {
  on('fs.list', () => ({ value: ['roadmap-discipline', 'source-type', 'log-discipline'].map(id => ({ name: `${id}.md`, kind: 'file' })) }))
  const { state, ui } = await lots($, on)
  const former = await $.ui.mount({ ...PANE, requestId: 'vault-panel', surface: 'desktop' })
  await former.press({ key: 'nav-admin' })
  await former.press({ key: 'admin-sec-create' })
  await former.press({ key: 'conventions-none' })
  // One of the two first ones, and one that is not.
  for (const id of ['source-type', 'log-discipline']) await former.press({ key: `convention-${id}` })
  await turns(state)
  await former.unmount()
  await adminPage(ui, state, 'vault-create')
  expect(await has(ui, /^Installer les conventions choisies \(2\)$/)).toBe(true)
  await ui.unmount()
})

test('a vault created with its initial conventions, or without them, and linked to nothing by itself', async ($, on) => {
  const { state, ui } = await lots($, on, { onWrite: ((tool: string) => (tool === 'plan_vault' ? { approvedPlanSha256: 'sceau' } : { slug: 'cahier', path: '/vaults/cahier' })) as State['onWrite'] })
  await adminPage(ui, state, 'vault-create')
  const isTicked = async () => picturesOf(boxOf(await ui.drawn(), 'memory-create-conventions')).some(one => one.props.source.includes('m4 8.3'))
  expect(await isTicked()).toBe(true)
  await ui.press({ key: 'memory-create-more' })
  await typeIn(ui, 'create-languages', 'fr, en')
  await ui.press({ key: 'memory-create-more' })
  expect(await shownOf(ui, ['path', 'mode-research', 'languages', 'bind'])).toEqual(['languages'])
  await ui.press({ key: 'memory-create-conventions' })
  await turns(state)
  expect(await isTicked()).toBe(false)
  // The languages are kept by a convention too: none of them either.
  expect(await shownOf(ui, ['path', 'mode-research', 'languages', 'bind'])).toEqual([])
  await typeIn(ui, 'create-name', 'cahier')
  await ui.press({ key: 'memory-create-send' })
  await turns(state)
  // None, the one of the languages included: what is left to do speaks of no convention.
  expect(state.calls.some(c => c.tool === 'install_conventions')).toBe(false)
  expect(await has(ui, /Les conventions s'installent/)).toBe(false)
  expect((writes(state).find(c => c.tool === 'provision_vault')!.args as any).bindToWorkspace).toBe(false)
  // Another one: linked to nothing either.
  await ui.press({ key: 'create-another' })
  await typeIn(ui, 'create-name', 'carnet')
  await ui.press({ key: 'memory-create-send' })
  await turns(state)
  expect(writes(state).filter(c => c.tool === 'provision_vault').map(c => (c.args as any).bindToWorkspace)).toEqual([false, false])
  await ui.unmount()
})

test('a distant vault: its address is read whole, a public one refused, and nothing is sent before it is right', async ($, on) => {
  const { state, ui } = await lots($, on)
  await adminPage(ui, state, 'vault-remote')
  const canSend = async () => (await ui.find({ key: 'memory-remote-send' }))?.type === 'Button'
  expect(await canSend()).toBe(false)
  await typeIn(ui, 'remote-name', 'grenier')
  await typeIn(ui, 'remote-address', 'https://10.0.0.5:27124')
  expect(await canSend()).toBe(false)
  await typeIn(ui, 'remote-key', 'cle-inventee')
  expect(await canSend()).toBe(true)
  for (const [address, problem] of [
    ['https://exemple.test:27124', /adresse privée/],
    ['https://203.0.113.9:27124', /adresse privée/],
    ['http://10.0.0.5:27123', /HTTP n’est accepté que sur cette machine/],
    ['https://nom:passe@10.0.0.5:27124', /sans identifiants/],
    ['https://10.0.0.5:', /sans identifiants/],
    ...['10.0.0.5:/', 'https://10.0.0.5:?', 'https://10.0.0.5:#', 'https://localhost:?', 'https:///10.0.0.5:', 'https://10.0.0.5:\\'].map(one => [one, /sans identifiants/] as const),
    ['10.0.0.5:27124/chemin', /sans identifiants/],
    ['https://10.0.0.5:27124/?a=1', /sans identifiants/],
    ['https://10.0.0.5:27124/#a', /sans identifiants/],
    ['ftp://10.0.0.5', /sans identifiants/],
    ['rien de tel', /sans identifiants/],
    ['https://192.168.010.5:27124', /sans identifiants/],
  ] as const) {
    await typeIn(ui, 'remote-address', address)
    await ui.press({ key: 'memory-remote-send' })
    await turns(state)
    expect([address, problem.test((await problemOf(ui)) ?? '')]).toEqual([address, true])
  }
  expect(state.calls).toEqual([])
  // Without its scheme, it is HTTPS; the certificate is verified unless the person says otherwise.
  await typeIn(ui, 'remote-address', ' 10.0.0.5:27124 ')
  await ui.press({ key: 'memory-remote-send' })
  await turns(state)
  const [sent] = writes(state)
  expect([sent!.tool, (sent!.args as any).name, (sent!.args as any).baseUrl, (sent!.args as any).tlsInsecure]).toEqual(['register_remote_vault', 'grenier', 'https://10.0.0.5:27124', false])
  await ui.unmount()
})

test('the key of a distant vault: gone once sent, gone once its page is left, and in no error', async ($, on) => {
  const { state, ui } = await lots($, on, { onWrite: (() => 'refus inventé du routeur') as unknown as State['onWrite'] })
  const key = 'cle-inventee-4812'
  const shown = async () => JSON.stringify(await ui.drawn()).includes(key)
  await adminPage(ui, state, 'vault-remote')
  const fill = async () => {
    await typeIn(ui, 'remote-name', 'grenier')
    await typeIn(ui, 'remote-address', 'https://10.0.0.5:27124')
    await typeIn(ui, 'remote-key', key)
  }
  // Left by each of the ways out, it does not come back; the rest of the form may.
  for (const [out, page] of [['memory-admin-back', 'admin'], ['memory-part-display', 'display']] as const) {
    await fill()
    expect(await shown()).toBe(true)
    await show(ui, state, out, `memory-settings-${page}`)
    if (page !== 'admin') await show(ui, state, 'memory-part-admin', 'memory-settings-admin')
    await show(ui, state, 'memory-route-vault-remote', 'memory-settings-vault-remote')
    expect([(await ui.find({ key: 'memory-remote-key' }))?.props?.value, await shown()]).toEqual(['', false])
  }
  await fill()
  // Return in a field keeps what is typed; the button alone sends.
  await ui.input({ key: 'memory-remote-address', text: 'https://10.0.0.5:27124', kind: 'submit' })
  await turns(state)
  expect(writes(state)).toEqual([])
  // The certificate of the plugin, accepted by the person only.
  await ui.press({ key: 'memory-remote-more' })
  await ui.press({ key: 'memory-remote-certificate' })
  await ui.press({ key: 'memory-remote-send' })
  await turns(state)
  const [sent] = writes(state)
  expect([(sent!.args as any).apiKey, (sent!.args as any).tlsInsecure]).toEqual([key, true])
  // Refused: the reason, the name and the address are there, the key is not.
  expect(await has(ui, /refus inventé du routeur/)).toBe(true)
  expect(await shown()).toBe(false)
  expect([(await ui.find({ key: 'memory-remote-name' }))?.props?.value, (await ui.find({ key: 'memory-remote-key' }))?.props?.value]).toEqual(['grenier', ''])
  await ui.unmount()
})

test('the vault registered from the family page is designated by the same write, and only from there', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyVault: null, familyNames: [], savedHere: false, activeHere: false, activeWorkspaceCount: 0 } })
  await adminPage(ui, state, 'vault-remote')
  expect(await ui.find({ key: 'memory-remote-family' })).toBeFalsy()
  await ui.press({ key: 'memory-leave' })
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-family-register' })).toBe(true)
  await show(ui, state, 'memory-family-register', 'memory-settings-vault-remote')
  // Said without unfolding anything.
  expect(await ui.find({ key: 'memory-remote-family' })).toBeTruthy()
  await typeIn(ui, 'remote-name', 'grenier')
  await typeIn(ui, 'remote-address', 'https://10.0.0.5:27124')
  await typeIn(ui, 'remote-key', 'cle-inventee')
  await ui.press({ key: 'memory-remote-send' })
  await turns(state)
  expect(writes(state).filter(c => c.tool === 'register_remote_vault')).toEqual([])
  expect(own.runs.map(r => r.slice(0, 6))).toEqual([['family-access.mjs', 'register-family', '--name', 'grenier', '--base-url', 'https://10.0.0.5:27124']])
  expect(own.runs[0]).toContain('--expect-none')
  expect(JSON.stringify(own.runs)).not.toMatch(/cle-inventee/)
  expect(await has(ui, /^« grenier » est enregistré\. C’est maintenant le vault Family\.$/)).toBe(true)
  await ui.unmount()
})

test('a vault of this computer registered by its address: nothing is asked of its certificate, nor of a web interface', async ($, on) => {
  const { state, ui } = await lots($, on, { onWrite: () => ({ ok: true }) })
  await adminPage(ui, state, 'vault-remote')
  await ui.press({ key: 'memory-remote-more' })
  await typeIn(ui, 'remote-port', 'abc')
  const asked = async () => [Boolean(await ui.find({ key: 'memory-remote-certificate' })), Boolean(await ui.find({ key: 'memory-remote-port' }))]
  expect(await asked()).toEqual([true, true])
  await typeIn(ui, 'remote-address', 'https://127.0.0.1:27124')
  expect(await asked()).toEqual([false, false])
  // What was typed in a field that is gone stops nothing.
  await typeIn(ui, 'remote-name', 'grenier')
  await typeIn(ui, 'remote-key', 'cle-inventee')
  await ui.press({ key: 'memory-remote-send' })
  await turns(state)
  expect(writes(state).map(c => c.tool)).toEqual(['register_remote_vault'])
  await ui.unmount()
})

test('a vault only the environment gives is not offered for removal', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...(MORE as any), vaults: [...(MORE as any).vaults, { name: 'volant', type: 'remote', online: true }, { name: 'ancre', type: 'remote', online: true }], routerBuild: { ...LIST.routerBuild, marks: { ancre: 'm1' } } } })
  await adminPage(ui, state, 'vault-remove')
  expect([Boolean(await ui.find({ key: 'memory-remove-vault-ancre' })), Boolean(await ui.find({ key: 'memory-remove-vault-volant' }))]).toEqual([true, false])
  await ui.unmount()
})

test('two vaults of one name: the one shown is the one the router answers by', async ($, on) => {
  const twins = [{ name: 'double', type: 'remote', online: true, baseUrl: 'https://10.0.0.5:27124' }, { name: 'double', type: 'remote', online: true, baseUrl: 'https://10.0.0.6:27124' }]
  const { state, ui } = await lots($, on, { list: { ...(MORE as any), vaults: [...(MORE as any).vaults, ...twins], routerBuild: { ...LIST.routerBuild, marks: { double: 'm1' } } } })
  await adminPage(ui, state, 'vault-remove')
  expect([await has(ui, /10\.0\.0\.5/), await has(ui, /10\.0\.0\.6/)]).toEqual([true, false])
  await ui.unmount()
})

test('a vault this router does not tell of is not taken out', async ($, on) => {
  const { state, ui } = await lots($, on, { list: { ...(MORE as any), vaults: [...(MORE as any).vaults, { name: 'volant', type: 'remote', online: true }], routerBuild: { ...LIST.routerBuild, marks: undefined } }, onWrite: () => ({ ok: true }) })
  await adminPage(ui, state, 'vault-remove')
  await ui.press({ key: 'memory-remove-vault-volant' })
  await ui.press({ key: 'memory-remove-send' })
  await turns(state)
  expect(writes(state)).toEqual([])
  expect(await has(ui, /« volant » n’a pas été retiré\./)).toBe(true)
  await ui.unmount()
})

test('a distant vault sent, and its page left at once: sent as it was when the button was pressed, and its key does not come back', async ($, on) => {
  const { state, ui } = await lots($, on, { onWrite: () => ({ ok: true }) })
  await adminPage(ui, state, 'vault-remote')
  const again = async () => {
    await show(ui, state, 'memory-admin-back', 'memory-settings-admin')
    await show(ui, state, 'memory-route-vault-remote', 'memory-settings-vault-remote')
  }
  const keyNow = async () => (await ui.find({ key: 'memory-remote-key' }))?.props?.value
  // Typed as the page is left: it does not come back.
  // Accepted for one address: neither for another one, nor once the page was left.
  const isAccepted = async () => picturesOf(boxOf(await ui.drawn(), 'memory-remote-certificate')).some(one => one.props.source.includes('m4 8.3'))
  await ui.press({ key: 'memory-remote-more' })
  await ui.press({ key: 'memory-remote-certificate' })
  await ui.press({ key: 'memory-remote-more' })
  // Folded, what was accepted is still said.
  expect([await isAccepted(), Boolean(await ui.find({ key: 'memory-remote-port' }))]).toEqual([true, false])
  await ui.press({ key: 'memory-remote-more' })
  await typeIn(ui, 'remote-address', 'https://10.0.0.6:27124')
  expect(await isAccepted()).toBe(false)
  await ui.press({ key: 'memory-remote-certificate' })
  await again()
  await ui.press({ key: 'memory-remote-more' })
  expect(await isAccepted()).toBe(false)
  const typing = gate()
  state.setHeld = { key: 'memoryProblem', until: typing.until }
  await typeIn(ui, 'remote-key', 'cle-tardive')
  await again()
  typing.open()
  await turns(state)
  expect(await keyNow()).toBe('')
  await typeIn(ui, 'remote-name', 'grenier')
  await typeIn(ui, 'remote-address', 'https://10.0.0.5:27124')
  await typeIn(ui, 'remote-key', 'cle-un')
  const sending = gate()
  state.setHeld = { key: 'failure', until: sending.until }
  await ui.press({ key: 'memory-remote-send' })
  await turns(state)
  await ui.press({ key: 'memory-workspace-open' })
  await turns(state)
  sending.open()
  await turns(state)
  expect(writes(state).map(c => [c.tool, (c.args as any).name, (c.args as any).apiKey])).toEqual([['register_remote_vault', 'grenier', 'cle-un']])
  await adminPage(ui, state, 'vault-remote')
  expect(await keyNow()).toBe('')
  await ui.unmount()
})

test('the key of a distant vault does not outlive the pane closed on it', async ($, on) => {
  on('session.surfaces', () => ({ value: [] }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  scripts(on)
  const state = world(on, { list: MORE, env: { OBSIDIAN_ROUTER_NO_VAULT_BAND: '1' }, hasScripts: true } as Partial<State>)
  // An application not told yet: the terminal that attaches then closes the pane.
  await $.session.start({ cwd: '/projet-fictif', isInteractive: true } as any)
  await turns(state)
  await run($)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 120 } }, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  await turns(state)
  await adminPage(ui, state, 'vault-remote')
  await typeIn(ui, 'remote-name', 'grenier')
  await typeIn(ui, 'remote-key', 'cle-inventee-4812')
  const keyNow = async () => (await ui.find({ key: 'memory-remote-key' }))?.props?.value
  expect(await keyNow()).toBe('cle-inventee-4812')
  // A terminal that attaches closes the pane.
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
  expect(state.closed).toContain('memory-panel')
  await turns(state)
  expect([state.form?.name, state.form?.apiKey]).toEqual(['grenier', ''])
  await ui.unmount()
})

test('a vault taken out of the router: searched, six on a page, picked, then sent; still linked elsewhere, it says where', async ($, on) => {
  const more = Array.from({ length: 12 }, (_, i) => ({ ...(MORE as any).vaults.find((v: any) => v.name === 'cercle'), name: `boite-${String(i + 1).padStart(2, '0')}` }))
  const build = { ...LIST.routerBuild, marks: Object.fromEntries([...(MORE as any).vaults, ...more].map((v: any) => [v.name, 'm1'])) }
  const offered = [...(MORE as any).vaults, ...more]
  const { state, ui } = await lots($, on, {
    list: { ...(MORE as any), routerBuild: build, vaults: offered },
    onWrite: (() => 'vault "boite-07" is still bound to 2 workspace(s) ("projet (2026) a", "projet-b") — nothing was changed. Remove it (or clear the binding).') as unknown as State['onWrite'],
  })
  await adminPage(ui, state, 'vault-remove')
  const rows = async () => [...new Set([...JSON.stringify(await ui.drawn()).matchAll(/"memory-remove-line-([\w-]+)"/g)].map(m => m[1]))]
  const first = await rows()
  expect(first.length).toBe(6)
  // Those linked here are not offered: their link is taken out first, and the page says so.
  expect(await has(ui, /retire d’abord leur lien/)).toBe(true)
  await ui.press({ key: 'memory-remove-after' })
  const second = await rows()
  expect([second.length, second.some(name => first.includes(name))]).toEqual([6, false])
  const all = [...first, ...second]
  await ui.press({ key: 'memory-remove-after' })
  all.push(...(await rows()))
  expect([all.includes('atelier'), all.includes('recettes'), all.includes('boite-12')]).toEqual([false, false, true])
  // The one picked on a page is picked no more on another.
  await ui.press({ key: `memory-remove-vault-${all.at(-1)}` })
  expect((await ui.find({ key: 'memory-remove-send' }))?.type === 'Button').toBe(true)
  await ui.press({ key: 'memory-remove-before' })
  expect((await ui.find({ key: 'memory-remove-send' }))?.type === 'Button').toBe(false)
  // Nor when its page is back.
  await ui.press({ key: 'memory-remove-after' })
  expect([(await rows()).includes(all.at(-1)!), (await ui.find({ key: 'memory-remove-send' }))?.type === 'Button']).toEqual([true, false])
  // A search starts at its first page, whatever the capitals.
  await typeIn(ui, 'remove-find', 'BOITE 07')
  expect(await rows()).toEqual(['boite-07'])
  expect((await ui.find({ key: 'memory-remove-send' }))?.type === 'Button').toBe(false)
  await typeIn(ui, 'remove-find', 'introuvable')
  expect([await rows(), await has(ui, /^Aucun vault ne correspond à ta recherche\.$/)]).toEqual([[], true])
  await typeIn(ui, 'remove-find', 'boite-07')
  await ui.press({ key: 'memory-remove-vault-boite-07' })
  expect(await has(ui, /^« boite-07 » sera retiré du routeur\./)).toBe(true)
  expect(writes(state)).toEqual([])
  // Others registered meanwhile push it to the next page: nothing out of sight is taken out.
  await typeIn(ui, 'remove-find', 'boite')
  await ui.press({ key: 'memory-remove-vault-boite-01' })
  expect((await ui.find({ key: 'memory-remove-send' }))?.type === 'Button').toBe(true)
  const earlier = Array.from({ length: 6 }, (_, i) => ({ ...more[0], name: `boite-00${i}` }))
  offered.unshift(...earlier)
  build.marks = { ...build.marks, ...Object.fromEntries(earlier.map(v => [v.name, 'm1'])) }
  await clocks.advance(120_000)
  await turns(state)
  expect((await rows()).includes('boite-01')).toBe(false)
  expect((await ui.find({ key: 'memory-remove-send' }))?.type === 'Button').toBe(false)
  offered.splice(0, earlier.length)
  await typeIn(ui, 'remove-find', 'boite-07')
  await ui.press({ key: 'memory-remove-vault-boite-07' })
  // Another vault bears that name by now: it is not the one that was picked.
  build.marks = { ...build.marks, 'boite-07': 'm2' }
  await clocks.advance(120_000)
  await turns(state)
  expect((await ui.find({ key: 'memory-remove-send' }))?.type === 'Button').toBe(false)
  await ui.press({ key: 'memory-remove-vault-boite-07' })
  await ui.press({ key: 'memory-remove-send' })
  await turns(state)
  expect(writes(state)).toEqual([{ tool: 'unregister_vault', args: { name: 'boite-07', ifVaultMark: 'm2' } }])
  expect(await has(ui, /Ce vault est encore lié à projet \(2026\) a, projet-b\. Retire d’abord ce lien depuis chaque workspace concerné\./)).toBe(true)
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/still bound/)
  // Still there, still picked; taken out for good, it says that its notes stay.
  expect(await rows()).toEqual(['boite-07'])
  state.onWrite = (() => ({ ok: true })) as State['onWrite']
  await ui.press({ key: 'memory-remove-send' })
  await turns(state)
  expect(await has(ui, /^« boite-07 » a été retiré du routeur\. Ses notes sont conservées\.$/)).toBe(true)
  await ui.unmount()
})

test('the updates: an installed version that cannot be read is not said to be up to date', async ($, on) => {
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ version: '999.0.0' }) } }))
  const { state, ui } = await lots($, on, { installed: null as unknown as string })
  await turns(state)
  await adminPage(ui, state, 'updates')
  expect([await has(ui, /à jour\./), await has(ui, /La version installée n’a pas pu être lue/)]).toEqual([false, true])
  await ui.unmount()
})

test('the updates: the version asked when the page opens, a newer one offered, and GitHub silent said so', async ($, on) => {
  let answer: string | null = null
  let asked = 0
  on('http.fetch', () => {
    asked += 1

    return { value: { status: answer ? 200 : 404, ok: answer !== null, headers: {}, text: answer ?? '' } }
  })
  const { state, ui } = await lots($, on, { installed: '1.2.3' })
  // A session asks once by itself as it starts: the page asks again.
  await turns(state)
  const atStart = asked
  await adminPage(ui, state, 'updates')
  const before = asked
  expect(before).toBe(atStart + 1)
  expect(await has(ui, /^La dernière version n’a pas pu être lue sur GitHub\.$/)).toBe(true)
  expect((await texts(ui, 'memory-update-installed')).at(-1)).toBe('v1.2.3')
  expect((await texts(ui, 'memory-update-latest')).at(-1)).toBe('inconnue')
  expect(await ui.find({ key: 'memory-update-run' })).toBeFalsy()
  answer = JSON.stringify({ version: '999.0.0' })
  await ui.press({ key: 'memory-update-check' })
  await turns(state)
  expect(asked).toBe(before + 1)
  expect((await texts(ui, 'memory-update-latest')).at(-1)).toBe('v999.0.0')
  expect((await ui.find({ key: 'memory-update-run' }))?.type).toBe('Button')
  await ui.unmount()
})

test('the vaults open to all, many of them under long names: each on one line, and a bar to those that have no room', async ($, on) => {
  const long = Array.from({ length: 40 }, (_, at) => `${'nom de vault '.repeat(14)}${at}`)
  const { state, ui: wide } = await lots($, on, {}, { family: { ...FAMILY_ON, openVaults: long } })
  await wide.unmount()
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: 45 } }, surface: 'desktop' })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-access', 'memory-page-access')
  await show(ui, state, 'memory-see-open-vaults', 'memory-settings-open-vaults')
  const shown = (await openRows(ui)).length
  expect(shown).toBeGreaterThan(4)
  expect(shown).toBeLessThan(long.length)
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).toMatch(/memory-(bar|scroll|thumb|list)/)
  expect(drawn).toMatch(/"wrap":"truncate-end"/)
  await ui.unmount()
})

test('the pages of the workspace, in a pane of the usual size: whole, with no bar; a hook opens its page of the guide', async ($, on) => {
  const optIn = ['wiki-query-first-nudge', 'session-auto-journal', 'wiki-autocommit', 'vault-link-linter', 'hot-cache-update-prompt', 'doc-propagation-checker', 'vault-doc-startup-check', 'check-router-update'].map(name => ({ name, enabled: false, global: false }))
  const { state, own, ui: wide } = await lots($, on, {}, { family: { ...FAMILY_ON }, hooks: { alwaysOn: ['hot-cache-load', 'workspace-briefing', 'decisions-recall'], optIn } as Scripts['hooks'] })
  await wide.unmount()
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: 45 } }, surface: 'desktop' })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  for (const [part, last] of [['workspace', 'memory-family-access'], ['display', 'memory-count-family'], ['admin', 'memory-route-previous'], ['hooks', 'memory-card-wiki-query-first-nudge']] as const) {
    if (part !== 'workspace') await ui.press({ key: `memory-part-${part}` })
    expect(await until(ui, { key: last })).toBe(true)
    expect(JSON.stringify(await ui.drawn())).not.toMatch(/memory-(list-bar|scroll|thumb)/)
  }
  // Whatever is unfolded or asked, page after page: every row of it stays over the bar.
  expect((boxOf(await ui.drawn(), 'memory-cards-steps').children as any[]).map(one => one.key ?? one.props.key)).toEqual(['memory-cards-before', 'memory-cards-1', 'memory-cards-2', 'memory-cards-3', 'memory-cards-after'])
  await guide(ui, 'check-router-update')
  await turns(state)
  expect(own.urls).toEqual(['https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/features/14-guide-des-hooks.md#check-router-update'])
  await ui.unmount()
})

/** What the pane says of a page that did not open; a Text is found by what it says. */
const NOT_OPENED = { type: 'Text', text: /^La page ne s’est pas ouverte/ }
test('a page of help that does not open: said where it was asked, with its address whole; gone once one opens or the tab is left', async ($, on) => {
  const optIn = ['wiki-query-first-nudge', 'session-auto-journal', 'wiki-autocommit', 'vault-link-linter', 'hot-cache-update-prompt', 'doc-propagation-checker', 'vault-doc-startup-check', 'check-router-update'].map(name => ({ name, enabled: false, global: false }))
  const { state, own, ui: wide } = await lots($, on, {}, { family: { ...FAMILY_ON }, hooks: { alwaysOn: ['hot-cache-load', 'workspace-briefing', 'decisions-recall'], optIn } as Scripts['hooks'], hasNoBrowser: true })
  await wide.unmount()
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: 45 } }, surface: 'desktop' })
  const said = async () => textsOf(await ui.find(NOT_OPENED)).join('')
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await show(ui, state, 'memory-part-hooks', 'memory-cards-hooks')
  await guide(ui, 'check-router-update')
  expect(await until(ui, NOT_OPENED)).toBe(true)
  expect(await said()).toBe('La page ne s’est pas ouverte. Copie son adresse dans ton navigateur : https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/features/14-guide-des-hooks.md#check-router-update')
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/memory-(list-bar|scroll|thumb)/)
  // Another page, and it opens: nothing is left to copy.
  own.hasNoBrowser = false
  await guide(ui, 'check-router-update')
  await turns(state)
  expect(await ui.find(NOT_OPENED)).toBeFalsy()
  own.hasNoBrowser = true
  await guide(ui, 'check-router-update')
  expect(await until(ui, NOT_OPENED)).toBe(true)
  await ui.press({ key: 'memory-leave' })
  await turns(state)
  expect(await ui.find(NOT_OPENED)).toBeFalsy()
  // The help of a convention says it the same way.
  await showConventions(ui, state)
  await guide(ui, 'source-type')
  expect(await until(ui, NOT_OPENED)).toBe(true)
  expect(await said()).toMatch(/^La page ne s’est pas ouverte\. .*\/docs\/conventions\/source-type\S*\.md$/)
  // Its help folded, or another's unfolded: the address is still there to be copied.
  await ui.press({ key: 'memory-fold-source-type' })
  expect(await ui.find({ key: 'memory-help-source-type' })).toBeFalsy()
  expect(await said()).toMatch(/source-type\S*\.md$/)
  await ui.unmount()
})

test('a page of help that fails to open once its tab is left says nothing in the next one', async ($, on) => {
  const { state, own, ui } = await lots($, on, {}, { hasNoBrowser: true })
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  await show(ui, state, 'memory-part-hooks', 'memory-cards-hooks')
  let release = () => {}
  own.until = new Promise<void>(done => { release = done })
  await guide(ui, 'vault-link-linter')
  await ui.press({ key: 'memory-leave' })
  release()
  own.until = undefined
  await turns(state)
  expect(own.urls.length).toBeGreaterThan(0)
  expect(await ui.find(NOT_OPENED)).toBeFalsy()
  await ui.unmount()
})

test('a page of help that fails late: how a change ended stays said beside it, and a page closed or come back to says nothing', async ($, on) => {
  // The router does not confirm the change, so its page stays.
  const { state, own, ui } = await lots($, on, { onWrite: () => ({ installed: [], unknown: ['heading-hierarchy'], verified: true }) }, { hasNoBrowser: true })
  await showConventions(ui, state)
  const late = async (meanwhile: () => Promise<unknown>) => {
    let release = () => {}
    own.slowBrowser = new Promise<void>(done => { release = done })
    const asked = own.urls.length
    await guide(ui, 'source-type')
    await meanwhile()
    expect(own.urls.length).toBe(asked)
    release()
    own.slowBrowser = undefined
    await turns(state)
    expect(own.urls.length).toBeGreaterThan(asked)
  }
  await late(async () => {
    await turn(ui, 'heading-hierarchy')
    expect(await until(ui, { type: 'Text', text: /n’a pas pu être fait en entier/ })).toBe(true)
  })
  expect(await has(ui, /n’a pas pu être fait en entier.* La page ne s’est pas ouverte\. Copie son adresse dans ton navigateur : https:/)).toBe(true)
  await late(() => ui.press({ key: 'memory-back' }))
  expect(await has(ui, /ne s’est pas ouverte/)).toBe(false)
  await showConventions(ui, state)
  await late(async () => {
    await ui.press({ key: 'memory-back' })
    await showConventions(ui, state)
  })
  expect(await has(ui, /ne s’est pas ouverte/)).toBe(false)
  await ui.unmount()
})

test('the guide asked from the page that chooses the family vault: its failure stays while one picks, and goes for good with that page', async ($, on) => {
  const none = { familyVault: null, familyNames: [] }
  const { state, own, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, ...none, savedHere: false, activeHere: false, activeWorkspaceCount: 0 }, hasNoBrowser: true })
  // Opened by itself: no family vault is chosen yet.
  await show(ui, state, 'memory-tab-family', 'memory-page-family-vault')
  const failed = () => has(ui, /^La page ne s’est pas ouverte/)
  const slowly = async (meanwhile: () => Promise<unknown>) => {
    let release = () => {}
    own.slowBrowser = new Promise<void>(done => { release = done })
    await ui.press({ key: 'memory-family-guide' })
    // What the one before said is gone at once.
    expect(await failed()).toBe(false)
    await meanwhile()
    expect(await failed()).toBe(false)
    release()
    own.slowBrowser = undefined
    await turns(state)
  }
  const elsewhere = async (family: object) => {
    Object.assign(own.family, family)
    await clocks.advance!(120_000)
    await turns(state)
  }
  await slowly(() => ui.select({ key: 'memory-family-pick-list', value: 'cercle' }))
  expect(await failed()).toBe(true)
  await ui.select({ key: 'memory-family-pick-list', value: 'recettes' })
  await turns(state)
  expect(await failed()).toBe(true)
  // A name picked keeps the page open whatever is chosen elsewhere: the tab again, and it is there by itself.
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  expect(await failed()).toBe(false)
  await slowly(async () => {})
  expect(await failed()).toBe(true)
  await slowly(async () => {})
  expect(await failed()).toBe(true)
  // Chosen in another window: this page closes, and what it said with it.
  await elsewhere({ familyVault: 'cercle', familyNames: ['cercle'] })
  expect(await ui.find({ key: 'memory-page-family-vault' })).toBeFalsy()
  expect(await failed()).toBe(false)
  await elsewhere(none)
  await ui.press({ key: 'memory-tab-family' })
  expect(await until(ui, { key: 'memory-page-family-vault' })).toBe(true)
  expect(await failed()).toBe(false)
  // The same while the answer is still awaited.
  await slowly(() => elsewhere({ familyVault: 'cercle', familyNames: ['cercle'] }))
  expect(await failed()).toBe(false)
  await elsewhere(none)
  expect(await failed()).toBe(false)
  await ui.unmount()
})

test('a page longer than a low pane: part of it, and its grey bar', async ($, on) => {
  const { state, ui } = await lots($, on, {}, {}, 24)
  await show(ui, state, 'memory-workspace-open', 'memory-settings-workspace')
  expect(await ui.find({ key: 'memory-count-family' })).toBeFalsy()
  expect(JSON.stringify(await ui.drawn())).toMatch(/memory-(bar|scroll|thumb)/)
  await ui.unmount()
})

test('the description is saved by a button that waits for a text to be changed', async ($, on) => {
  const library = { books: [{ name: 'atelier', isRemote: false, tier: 'writable', isPrimaryOnly: false, description: 'Les plans', topics: null, notes: null, here: 'primary', projects: [] }], openable: true }
  const { state, ui, own } = await lots($, on, {}, { settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: [], writableEverywhere: [], library } as Scripts['settings'] })
  expect(await until(ui, { key: 'memory-describe' })).toBe(true)
  await ui.press({ key: 'memory-describe' })
  expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  const canSave = async () => Boolean(await ui.find({ key: 'memory-description-save' }))
  expect(await canSave()).toBe(false)
  await ui.input({ key: 'memory-description-field', text: 'Les plans et les outils', kind: 'change' })
  expect(await until(ui, { key: 'memory-description-save' })).toBe(true)
  // Put back as it was saved: nothing is left to save.
  await ui.input({ key: 'memory-description-field', text: ' Les  plans ', kind: 'change' })
  await turns(state)
  expect(await canSave()).toBe(false)
  await ui.input({ key: 'memory-description-field', text: 'Les plans et les outils', kind: 'change' })
  expect(await until(ui, { key: 'memory-description-save' })).toBe(true)
  own.runs.length = 0
  await ui.press({ key: 'memory-description-save' })
  await turns(state)
  expect(own.runs.filter(r => r[1] === 'describe').map(r => r[5])).toEqual(['Les plans et les outils'])
})

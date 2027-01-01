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
  routerBuild: { version: '0.141.1' },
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
  /** The next write of this state waits for the test. */
  // Reached under the name a person gave it, not as the plugin's own.
  isOther?: boolean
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

    return next(e)
  })
  // Obsidian's own list of the folders it knows.
  on('fs.read', async (_, e, next) => {
    if (state.config && /[\\/]routeur\.json$/.test(e.path)) return { value: JSON.stringify(state.config) }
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
// read by what it says, inside the box that holds it.
function textsOf(tree: any): string[] {
  if (Array.isArray(tree)) return tree.flatMap(textsOf)
  if (!tree || typeof tree !== 'object') return []
  if (tree.type === 'Text') return [(tree.children ?? []).join('')]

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
    expect(await texts(ui, 'memory-project')).toEqual(['Workspace :', 'projet-fictif'])
    expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
    expect(await texts(ui, 'memory-rights')).toEqual(['Droit dans le vault principal pour ce workspace :', '✏️'])
    const pencil = await ui.find({ key: 'memory-rights-toggle' })
    expect(JSON.stringify(pencil).includes('M4 20L5.2 14.8')).toBe(true)
    // The application's own padding of a frame would leave the pencil no width.
    const ringOf = (node: any): any => (node?.children ?? []).some((one: any) => one?.type === 'Svg') ? node : (node?.children ?? []).map(ringOf).find(Boolean)
    expect([ringOf(pencil).props.paddingX, ringOf(pencil).props.paddingY]).toEqual([0, 0])
    for (const tier of ['locked', 'soft', 'writable']) expect(await ui.find({ key: `memory-tier-${tier}` })).toBeFalsy()
    const recent = await texts(ui, 'memory-recent')
    expect(recent.slice(0, 2)).toEqual(['Dernières mises à jour', '2 fichiers'])
    expect(recent.filter(line => line.startsWith('wiki/'))).toEqual(['wiki/etabli.md', 'wiki/colle.md'])
    expect((await texts(ui, 'memory-foot')).join(' ')).not.toMatch(/Pas encore disponible/)
    // An open vault has no line for its state: its dot says it.
    expect((await texts(ui, 'memory-main')).some(line => /fermé|ne répond pas|vérifié/.test(line))).toBe(false)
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
  const before = state.calls.length
  for (const [tab, said] of [['secondary', /^Mes vaults/], ['family', /^Aucun vault familial ici|vault familial/i]] as const) {
    await ui.press({ key: `memory-tab-${tab}` })
    expect(await until(ui, { type: 'Text', text: said })).toBe(true)
    expect(await ui.find({ key: 'memory-main' })).toBeFalsy()
  }
  await ui.press({ key: 'memory-tab-main' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  // The secondary in sight had its last files read, and nothing else was asked.
  expect(state.calls.splice(before)).toEqual([{ tool: 'read_recent_files', args: { vault: 'recettes', list: 'router-writes', limit: 100 } }])
  for (const [door, back] of [['primary', 'memory-cancel'], ['primary', 'memory-back'], ['conventions', 'memory-back'], ['primary', 'memory-tab-main']]) {
    await ui.press({ key: `memory-door-${door}` })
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
  expect(Object.keys(main).sort()).toEqual(['brain', 'conventions', 'rights', 'sort', 'state', 'tab-main', 'workspace'])
  expect(main['tab-main']).toBe('Le vault que l’assistant utilise quand tu n’en nommes aucun.')
  // The foot ends on its button: no word beside it that would say the tab again.
  expect(textsOf(boxOf(await ui.drawn(), 'memory-foot')).join(' ')).not.toMatch(/par défaut|●/i)
  expect(main.rights).toMatch(/^Lecture seule\. .*Le petit crayon/)
  expect([main.state, main.sort]).toEqual(['Ce vault est ouvert et il répond.', 'Trier par nom'])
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

test('unfolded, the three rights stand one a line with what each gives; ticking or folding changes nothing', async ($, on) => {
  const { state, ui } = await opened($, on, { list: TWO, onWrite: () => ({ ok: true }) })
  await ui.press({ key: 'memory-rights-toggle' })
  expect(await until(ui, { key: 'memory-rights-choice' })).toBe(true)
  expect((await ui.find({ key: 'memory-rights-toggle' }))?.props.label).toMatch(/^Lecture seule\. L’assistant peut lire ce vault .* (Changer ce droit|Replier les droits)$/)
  const marks = async () => (await texts(ui, 'memory-rights-choice')).filter(line => /^[☑☐]/.test(line)).map(line => line[0])
  expect(await marks()).toEqual(['☑', '☐', '☐'])
  // The one in force: nothing to confirm.
  expect(await ui.find({ key: 'memory-rights-confirm' })).toBeFalsy()
  expect((await texts(ui, 'memory-right-writable')).join(' ')).toMatch(/sans te demander/)
  await ui.press({ key: 'memory-tier-writable' })
  expect(await until(ui, { key: 'memory-rights-confirm' })).toBe(true)
  expect(await marks()).toEqual(['☐', '☐', '☑'])
  await ui.press({ key: 'memory-tier-soft' })
  expect(await marks()).toEqual(['☐', '☑', '☐'])
  await ui.press({ key: 'memory-rights-toggle' })
  expect(await ui.find({ key: 'memory-rights-choice' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  // Folded, what was ticked is forgotten.
  await ui.press({ key: 'memory-rights-toggle' })
  expect(await marks()).toEqual(['☑', '☐', '☐'])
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
/** A card's state, and what its switch would do: the first word it says to a screen reader. */
const switchOf = async (ui: any, id: string) => [...(await texts(ui, `memory-state-${id}`)), ((await ui.find({ key: `memory-turn-${id}` })) as any)?.props.label.split(' ')[0] ?? '-'].join(' ')
/** The bar under the cards leads to the page that holds this one. */
const reach = async (ui: any, id: string) => {
  while (!(await ui.find({ key: `memory-card-${id}` }))) await ui.press({ key: 'memory-cards-after' })
}
const ask = async (ui: any, id: string) => {
  await reach(ui, id)
  await ui.press({ key: `memory-turn-${id}` })
}
/** Turned on or off: the press, then the yes its card asks for. */
const turn = async (ui: any, id: string) => {
  await ask(ui, id)
  await ui.press({ key: 'memory-yes' })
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

test('the conventions: each its name, what it does, its state and its switch; one is turned on after a yes', async ($, on) => {
  const { state, ui } = await opened($, on, {}, 34)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  // The one nobody chooses: a word, and nothing to press.
  expect(await switchOf(ui, 'page-summary')).toBe('Toujours activé -')
  expect(await texts(ui, 'memory-card-source-type')).toEqual(['Sources des pages', 'Activé', expect.stringMatching(/d’où vient son contenu/), '▸ En savoir plus'])
  expect(await switchOf(ui, 'source-type')).toBe('Activé Désactiver')
  expect(await texts(ui, 'memory-card-heading-hierarchy')).toEqual(['Titres en ordre', 'Désactivé', expect.stringMatching(/pour un plan clair/), '▸ En savoir plus'])
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Désactivé Activer')
  // A switch shows the state, its knob at the right when on; fainter where it cannot be changed from here; a lock on what is always on.
  const drawn = async (id: string) => JSON.stringify(await ui.find({ key: `memory-card-in-${id}` }))
  expect(await drawn('source-type')).toMatch(/cx=\\"24\\"/)
  expect(await drawn('heading-hierarchy')).toMatch(/cx=\\"10\\"/)
  for (const id of ['source-type', 'heading-hierarchy']) expect(await drawn(id)).not.toContain('opacity')
  expect(await drawn('languages')).toContain('opacity')
  expect(await drawn('page-summary')).not.toContain('cx=')
  expect(await drawn('page-summary')).toContain('M6 11H18V20H6Z')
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
  expect((await texts(ui, 'memory-help-source-type')).join(' ')).toMatch(/Exemple : /)
  expect(((await ui.find({ key: 'memory-guide-source-type' })) as any).props.label).toBe('Lire le guide complet sur GitHub : Sources des pages')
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
  // Read again, still on the page.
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
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').length).toBe(3)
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
  expect(await has(ui, /activées, lues le/)).toBe(true)
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').length).toBe(1)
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
  // Another primary, whose conventions are asked for; it closes while the answer is being kept, and they are asked for again.
  const boreal = JSON.parse(JSON.stringify(LIST).replaceAll('"atelier"', '"boreal"'))
  const keeping = gate()
  state.list = boreal
  await run($)
  await turns(state)
  const answering = gate()
  state.auditUntil = answering.until
  const press = ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  state.setHeld = { key: 'primaryConventions', until: keeping.until }
  answering.open()
  await turns(state)
  expect(state.setHeld).toBe(undefined)
  state.list = { ...boreal, vaults: [{ ...boreal.vaults[0], online: false }, boreal.vaults[1]] }
  await run($)
  await turns(state)
  await ui.press({ key: 'memory-back' })
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  keeping.open()
  await press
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
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  state.list = after
  await run($)
  await turns(state)
  expect((await texts(ui, 'memory-head')).includes('recettes')).toBe(true)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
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
  const pressed = ui.press({ key: 'memory-yes' })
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
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').map(c => c.args.vault)).toEqual(['atelier', 'atelier'])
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
    expect(await until(ui, { key: 'memory-question' })).toBe(true)
    state.list = { ...hidden, ...entry }
    await run($)
    await turns(state)
    expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
    state.list = hidden
    await run($)
    await turns(state)
    expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
    expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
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
    expect(await until(ui, { key: 'memory-yes' })).toBe(true)
    await ui.press({ key: 'memory-yes' })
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
    expect(await has(ui, /activées, lues le \d\d\/\d\d /)).toBe(true)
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
  await ask(ui, 'heading-hierarchy')
  // Its help is open again once the question has its answer.
  await ui.press({ key: 'memory-no' })
  if (!(await ui.find({ key: 'memory-help-heading-hierarchy' }))) await ui.press({ key: 'memory-fold-heading-hierarchy' })
  const onCards = async () => (await ui.findAll({ type: 'Button' })).map((b: any) => b.key).filter((key: string) => /^memory-(turn|fold|guide|cards|yes|no)/.test(key))
  expect(await onCards()).toContain('memory-guide-heading-hierarchy')
  const looking = gate()
  state.auditUntil = looking.until
  await ui.press({ key: 'memory-turn-heading-hierarchy' })
  void ui.press({ key: 'memory-yes' })
  expect(await until(ui, { key: 'memory-help-heading-hierarchy' })).toBe(true)
  expect(await onCards()).toEqual([])
  looking.open()
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(await onCards()).toContain('memory-guide-heading-hierarchy')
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
  if (await ui.find({ key: 'memory-yes' })) void ui.press({ key: 'memory-yes' })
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

test('turning a convention off asks first, says it is for every workspace, and comes back to the page', async ($, on) => {
  const { state, ui } = await opened($, on)
  state.onWrite = applying(state)
  await showConventions(ui, state)
  await ask(ui, 'source-type')
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  expect((await texts(ui, 'memory-question')).join(' ')).toMatch(/Sources des pages.*tous les workspaces/)
  expect(await Promise.all(['no', 'yes'].map(async key => ((await ui.find({ key: `memory-${key}` })) as any).props.label))).toEqual(['Annuler', 'Désactiver'])
  // In its own card: the others stay, and so does the bar.
  expect(JSON.stringify(await ui.find({ key: 'memory-card-source-type' }))).toContain('memory-question')
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Désactivé -')
  expect(await ui.find({ key: 'memory-cards-bar' })).toBeTruthy()
  await ui.press({ key: 'memory-no' })
  expect(await until(ui, { key: 'memory-cards-conventions' })).toBe(true)
  expect(writes(state)).toEqual([])
  await ask(ui, 'source-type')
  expect(await until(ui, { key: 'memory-yes' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'install_conventions', args: { vault: 'atelier', ids: [], remove: ['source-type'] } }])
  expect(await switchOf(ui, 'source-type')).toBe('Désactivé Activer')
  await ui.unmount()
})

test('a vault written on request: the yes is asked, and only then goes with the write', async ($, on) => {
  const { state, ui } = await opened($, on, { list: SOFT })
  state.onWrite = applying(state)
  await showConventions(ui, state)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-yes' })).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state)[0]!.args).toEqual({ vault: 'atelier', ids: ['heading-hierarchy'], confirmSecondaryWrite: true })
  await ui.unmount()
})

test('written on request when it was asked, freely now: the question is gone, and nothing is written', async ($, on) => {
  const { state, ui } = await opened($, on, { list: SOFT })
  await showConventions(ui, state)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  // The same entry, the same everything but that right: lifted for the whole computer.
  state.list = { ...SOFT, workspaceBinding: { ...SOFT.workspaceBinding, primaryMode: 'writable' } }
  await run($)
  await turns(state)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('written on request when it was asked, freely once the yes is pressed, and the panel not told: nothing is written', async ($, on) => {
  const { state, ui } = await opened($, on, { list: SOFT })
  await showConventions(ui, state)
  await ask(ui, 'heading-hierarchy')
  state.list = { ...SOFT, workspaceBinding: { ...SOFT.workspaceBinding, primaryMode: 'writable' } }
  await ui.press({ key: 'memory-yes' })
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

test('a change the router does not confirm is not said to be done, and the switch shows what the vault holds', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ installed: [], unknown: ['heading-hierarchy'], verified: true }) })
  await showConventions(ui, state)
  await turn(ui, 'heading-hierarchy')
  expect(await until(ui, { type: 'Text', text: /n’a pas pu être fait en entier/ })).toBe(true)
  expect(await switchOf(ui, 'heading-hierarchy')).toBe('Désactivé Activer')
  await ui.unmount()
})

test('more conventions than the pane has room for: fewer a page, the bar to the others always there, and no grey bar', async ($, on) => {
  const many = Array.from({ length: 14 }, (_, i) => `regle-${String(i).padStart(2, '0')}`)
  const { state, ui } = await opened($, on, { audit: { ...AUDIT, library: many } }, 30)
  await showConventions(ui, state)
  const shown = async () => (await texts(ui, 'memory-cards-conventions')).filter(line => /^Regle \d/.test(line)).map(line => line.replace('Regle ', 'regle-'))
  const steps = async () => (await texts(ui, 'memory-cards-steps')).join(' ')
  // The one in use in every vault, then the first of these.
  expect(await shown()).toEqual(['regle-00', 'regle-01'])
  expect(await steps()).toBe('‹ 1 2 3 4 5 ›')
  await ui.press({ key: 'memory-cards-after' })
  expect(await shown()).toEqual(['regle-02', 'regle-03', 'regle-04'])
  await ui.press({ key: 'memory-cards-5' })
  expect(await shown()).toEqual(['regle-11', 'regle-12', 'regle-13'])
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/memory-(list-bar|scroll|thumb)/)
  // The files start again from their own first line.
  await ui.press({ key: 'memory-back' })
  expect(await until(ui, { type: 'Text', text: /^wiki\/etabli\.md$/ })).toBe(true)
  await ui.unmount()
})

for (const second of ['memory-turn-heading-hierarchy', 'memory-fold-heading-hierarchy'])
  test(`two cards pressed before the next drawing (${second}): the question of the first one stays`, async ($, on) => {
    const { state, ui } = await opened($, on)
    await showConventions(ui, state)
    await Promise.all([ui.press({ key: 'memory-turn-source-type' }), ui.press({ key: second })])
    expect(await until(ui, { key: 'memory-question' })).toBe(true)
    expect((await texts(ui, 'memory-question')).join(' ')).toMatch(/^Désactiver « Sources des pages »/)
    await ui.unmount()
  })

test('a message takes the place of the line above the cards: no card moves, and the message stays from a page to the next', async ($, on) => {
  const many = Array.from({ length: 11 }, (_, i) => `regle-${String(i).padStart(2, '0')}`)
  const { state, ui: wide } = await opened($, on, { audit: { ...AUDIT, library: many } })
  state.onWrite = applying(state)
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
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(await names(ui)).toEqual(['03', '04', '05', '06'])
  // Each still whole, with its button.
  for (const id of ['03', '04', '05', '06']) expect(Boolean(await ui.find({ key: `memory-turn-regle-${id}` }))).toBe(true)
  expect(await ui.find({ type: 'Text', text: /Les règles d’écriture de ce vault/ })).toBeFalsy()
  await ui.press({ key: 'memory-cards-1' })
  const seen = await names(ui)
  for (const _ of [2, 3]) {
    await ui.press({ key: 'memory-cards-after' })
    seen.push(...(await names(ui)))
  }
  expect(seen.slice(1)).toEqual(many.map(id => id.replace('regle-', '')))
  expect(await has(ui, /C’est changé/)).toBe(true)
  await ui.unmount()
})

test('the help unfolded: its guide at the right, above where the pane is narrow', async ($, on) => {
  const { state, ui } = await opened($, on)
  await showConventions(ui, state)
  await ui.press({ key: 'memory-fold-source-type' })
  const said = async () => (await texts(ui, 'memory-card-source-type')).slice(-2)
  expect(await said()).toEqual(['▴ Replier l’aide', 'Lire le guide complet sur GitHub'])
  const guide = JSON.stringify(await ui.find({ key: 'memory-guide-source-type' }))
  expect(guide).toContain('#1f2328')
  // Without the application's own frame, which would make it higher than its neighbour: one of the same height and roundness.
  expect(guide).toContain('"plain":true')
  expect(JSON.stringify(await ui.find({ key: 'memory-frame-guide-source-type' }))).toMatch(/height=\\"28\\".*rx=\\"7\.5\\" fill=\\"none\\"/)
  // The application refuses the whole pane where something is placed inside a button; this kit does not.
  expect(guide).not.toContain('"absolute"')
  await ui.unmount()
  // As wide as the application gives it.
  const usual = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55 }, surface: 'desktop' })
  expect((await texts(usual, 'memory-card-source-type')).slice(-2)).toEqual(['▴ Replier l’aide', 'Lire le guide complet sur GitHub'])
  await usual.unmount()
  const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 50 }, surface: 'desktop' })
  expect((await texts(narrow, 'memory-card-source-type')).slice(-2)).toEqual(['Lire le guide complet sur GitHub', '▴ Replier l’aide'])
  await narrow.unmount()
  // Where no picture can be drawn, the application writes the button's label in its place.
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(((await terminal.find({ key: 'memory-turn-source-type' })) as any).props.label).toBe('Désactiver « Sources des pages »')
  expect((await texts(terminal, 'memory-card-source-type')).slice(-2)).toEqual(['▴ Replier l’aide', 'Lire le guide complet sur GitHub'])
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
  expect((await texts(ui, 'memory-cards-conventions')).filter(line => line === '▸ En savoir plus').length).toBe(6)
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
    const shown = (await texts(ui, 'memory-cards-conventions')).filter(line => line === 'Désactivé').length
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

test('a convention changed from the other panel under its question: the question is gone for good, and the cards can be pressed', async ($, on) => {
  const { state, ui } = await opened($, on)
  await showConventions(ui, state)
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  applying(state)('install_conventions', { ids: ['heading-hierarchy'] })
  await $.command.run({ command: 'vaults', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 90 } })
  const old = await $.ui.mount({ ...PANE, requestId: 'vault-panel', surface: 'desktop' })
  expect(await until(old, { key: 'nav-config' })).toBe(true)
  await old.press({ key: 'nav-config' })
  await turns(state)
  await old.unmount()
  expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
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
    const isWhole = (await texts(ui, 'memory-card-log-discipline')).includes('▸ En savoir plus')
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
    expect(help).toMatch(/^L’assistant pense de lui-même.*Il repère ce qui mérite.*En lecture seule, rien n’est écrit\. Exemple : tu dis.*des mois plus tard\.$/)
    // The question starts at its own first line.
    await ui.press({ key: 'memory-turn-auto-enrichment' })
    const asked = await readAll('memory-question', ['memory-yes', 'memory-no', 'memory-back'])
    expect(asked).toMatch(/^Activer « Enrichir le wiki ».* L’assistant pense de lui-même.*tous les workspaces.*Ton oui vaut pour ce seul changement\.( Annuler Activer)?$/)
    await ui.press({ key: 'memory-no' })
    await ui.unmount()
  })

test('leaving the tab leaves the question: it is not there on the way back', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ ok: true }) })
  await ui.press({ key: 'memory-door-primary' })
  await ui.press({ key: 'memory-choose' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-tab-family' })
  await ui.press({ key: 'memory-tab-main' })
  expect(await until(ui, { key: 'memory-recent' })).toBe(true)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('another primary: one write, the old one kept unless it is unticked', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ ok: true }) })
  const choose = async (keep: boolean) => {
    await ui.press({ key: 'memory-door-primary' })
    expect(await until(ui, { key: 'memory-pick-list' })).toBe(true)
    expect([Boolean(await ui.find({ key: 'memory-back' })), Boolean(await ui.find({ key: 'memory-door-conventions' }))]).toEqual([true, false])
    if (!keep) await ui.press({ key: 'memory-keep' })
    await ui.press({ key: 'memory-choose' })
    expect(await until(ui, { key: 'memory-yes' })).toBe(true)
    await ui.press({ key: 'memory-yes' })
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
  await ui.press({ key: 'memory-door-primary' })
  expect(await until(ui, { type: 'Text', text: /aussi le vault familial/ })).toBe(true)
  expect(await ui.find({ key: 'memory-keep' })).toBeFalsy()
  await ui.press({ key: 'memory-choose' })
  expect(await until(ui, { key: 'memory-yes' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state).map(c => (c.args.also as string[]).includes('atelier'))).toEqual([true])
  await ui.unmount()
})

test('another primary, the former one only another name of the family vault: no box to keep it, the reason in its place, and it leaves', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: { ...FAMILY_ON, familyNames: ['famille', 'atelier'] } })
  await ui.press({ key: 'memory-door-primary' })
  expect(await until(ui, { type: 'Text', text: /autre nom du vault familial/ })).toBe(true)
  expect(await ui.find({ key: 'memory-keep' })).toBeFalsy()
  await ui.press({ key: 'memory-choose' })
  expect(await until(ui, { key: 'memory-yes' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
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
  test(`another primary, the former one become ${what} under the question: asked again, then written with that`, async ($, on) => {
    const { state, ui, own } = await lots($, on)
    const ask = async () => {
      await ui.press({ key: 'memory-door-primary' })
      expect(await until(ui, { key: 'memory-pick-list' })).toBe(true)
      await ui.press({ key: 'memory-choose' })
      expect(await until(ui, { key: 'memory-question' })).toBe(true)
    }
    await ask()
    expect(await has(ui, /devra demander ton accord/)).toBe(true)
    Object.assign(own.settings, settings)
    await run($)
    await turns(state)
    expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
    expect(writes(state)).toEqual([])
    if (!(await ui.find({ key: 'memory-door-primary' }))) await ui.press({ key: 'memory-back' })
    await ask()
    expect(await has(ui, /réglage commun à tout l’ordinateur/)).toBe(true)
    await ui.press({ key: 'memory-yes' })
    await turns(state)
    expect(writes(state).map(c => c.args.ifAddedTier)).toEqual([said])
    await ui.unmount()
  })
}

test('the enrichment: the mode in force goes with it, and a mode the folder could not keep is said', async ($, on) => {
  const { state, ui } = await opened($, on, { onWrite: () => ({ mode: 'off', persisted: false }) })
  await ui.press({ key: 'memory-workspace-open' })
  expect(await until(ui, { key: 'memory-enrich-off' })).toBe(true)
  await ui.press({ key: 'memory-enrich-off' })
  expect(await until(ui, { type: 'Text', text: /ne propose rien/ })).toBe(true)
  // A tab only shows: the button under it chooses.
  expect(writes(state)).toEqual([])
  await ui.press({ key: 'memory-enrich-choose' })
  expect(await until(ui, { type: 'Text', text: /pas gardé pour les suivantes/ })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'set_auto_enrich_mode', args: { mode: 'off', persist: true, ifMode: 'ClaudeAsk' } }])
  await ui.press({ key: 'memory-enrich-Hybrid' })
  expect(await until(ui, { type: 'Text', text: /enregistre seul les faits/ })).toBe(true)
  await ui.press({ key: 'memory-enrich-choose' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  // The three tabs stay under the question, and another one leaves it.
  for (const mode of ['ClaudeAsk', 'Hybrid', 'off']) expect(await ui.find({ key: `memory-enrich-${mode}` })).toBeTruthy()
  await ui.press({ key: 'memory-enrich-ClaudeAsk' })
  expect(await until(ui, { key: 'memory-enrich-one' })).toBe(true)
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(writes(state).length).toBe(1)
  // The vault's conventions are another page: nothing of the workspace there, nor the button of the primary.
  await ui.press({ key: 'memory-leave' })
  expect(await until(ui, { key: 'memory-recent' })).toBe(true)
  await ui.press({ key: 'memory-door-conventions' })
  expect(await until(ui, { type: 'Text', text: /tous les workspaces/ })).toBe(true)
  for (const key of ['memory-enrich', 'memory-door-primary']) expect(await ui.find({ key })).toBeFalsy()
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
    expect(await until(ui, { key: 'memory-enrich-off' })).toBe(true)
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
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: 'C’est changé.' })).toBe(true)
  expect(writes(state)).toEqual([{ tool: 'confirm_workspace_binding', args: { vault: 'atelier', also: [], ifBindingDigest: 'vide', ifNoOtherSpellings: true, open: false, fromVaultPanel: true, ifNotFamily: true } }])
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
  const { state, ui } = await opened($, on, { recent: { format: 1, recent: { ...RECENT.recent, total: 30, files } } }, 24)
  const shown = async () => (await texts(ui, 'memory-files')).filter(line => line.startsWith('wiki/')).map(line => Number(/\d+/.exec(line)![0]))
  const size = (await shown()).length
  const rows = size * 1.12 - 2.4
  const at = async (type: 'down' | 'move' | 'up', y: number) => {
    await ui.pointer({ type, x: 1, y: Math.floor(y), fine: { x: 1, y }, button: 'left', in: 'memory-list-track' } as any)
    await turns(state)
  }
  expect(size).toBe(9)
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

test('the last files by name, then by date again, from the first one', async ($, on) => {
  const { ui } = await opened($, on)
  const shown = async () => (await texts(ui, 'memory-files')).filter(line => line.startsWith('wiki/'))
  expect(await shown()).toEqual(['wiki/etabli.md', 'wiki/colle.md'])
  await ui.press({ key: 'memory-sort' })
  expect(await until(ui, { type: 'Text', text: /^Tri : nom/ })).toBe(true)
  expect(await shown()).toEqual(['wiki/colle.md', 'wiki/etabli.md'])
  await ui.press({ key: 'memory-sort' })
  expect(await until(ui, { type: 'Text', text: /^Tri : date/ })).toBe(true)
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

test('three tabs, the memories; the workspace is a button beside the title, which leads back by a tab', async ($, on) => {
  const { ui } = await opened($, on)
  const tabs = async () => JSON.stringify(boxOf(await ui.drawn(), 'memory-tabs')).match(/memory-tab-frame-\w+/g)
  expect(await tabs()).toEqual(['memory-tab-frame-main', 'memory-tab-frame-secondary', 'memory-tab-frame-family'])
  expect((await ui.find({ key: 'memory-workspace-open' }))?.props?.label).toBe('🛠 Workspace')
  await ui.press({ key: 'memory-workspace-open' })
  expect(await until(ui, { key: 'memory-workspace' })).toBe(true)
  // The workspace is no memory: its pages take the place of the tabs, and an arrow leads back to them.
  expect(boxOf(await ui.drawn(), 'memory-tabs')).toBeFalsy()
  for (const part of ['hooks', 'admin']) {
    await ui.press({ key: `memory-part-${part}` })
    expect(await until(ui, { key: `memory-page-${part}` })).toBe(true)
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
  expect(await texts(ui, 'memory-project')).toEqual(['Workspace :', 'autre-projet'])
  expect(await ui.find({ key: 'memory-main' })).toBeFalsy()
  expect((await texts(ui, 'memory-message'))[0]).toBe('Lecture en cours…')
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
      if (args[0] === 'count') held.settings.counts[after(args, '--place')] = Number(after(args, '--most'))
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
      if (args[0] === 'set') held.hooks.optIn = held.hooks.optIn.map(h => (h.name === after(args, '--hook') ? { ...h, enabled: args.includes('--on') } : h))

      return answer(held.hooks)
    }
    if (args[0] === 'open') held.family.openVaults = [...held.family.openVaults.filter((n: string) => n !== after(args, '--vault')), ...(args.includes('--on') ? [after(args, '--vault')] : [])]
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-family-on' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  expect(await has(ui, /coupée pour tout l’ordinateur/)).toBe(true)
  await ui.unmount()
})

test('another family vault chosen while the question was on screen: the yes activates nothing', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-tab-family', 'memory-page-family')
  // Read again as the page opens, and answered under the question.
  const hold = gate()
  own.until = hold.until
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-family-on' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  Object.assign(own.family, { familyVault: 'cercle', familyNames: ['cercle'] })
  hold.open()
  await turns(state)
  await until(ui, { type: 'Text', text: /^Ta demande n’a pas été appliquée/ })
  expect(await ui.find({ key: 'memory-question' })).toBeFalsy()
  expect(own.runs).toEqual([])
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
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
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
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').map(c => c.args)).toEqual([{ vault: 'recettes' }])
  await ask(ui, 'heading-hierarchy')
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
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
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  const list = state.list as typeof LIST
  state.list = { ...list, workspaceBinding: { ...list.workspaceBinding, also: ['potager'], alsoWritable: [] }, workspaceBindingOnFile: { ...list.workspaceBindingOnFile, also: ['potager'] } } as typeof state.list
  await ui.press({ key: 'memory-yes' })
  await turns(state)
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('the family vault: named nowhere before it is in use, then its files and its folders', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-tab-family', 'memory-page-family')
  expect(state.calls.some(c => c.args?.vault === 'famille')).toBe(false)
  await ui.press({ key: 'memory-family-here' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  expect(own.runs).toEqual([])
  await ui.press({ key: 'memory-yes' })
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
  await ui.press({ key: 'memory-door-conventions' })
  // Turned on at once in a vault that is written in freely. The first is the control.
  for (const isCut of [false, true]) {
    expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
    if (isCut) Object.assign(own.family, { savedHere: false, activeHere: false })
    await turn(ui, 'heading-hierarchy')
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
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  own.family = { error: 'illisible' } as unknown as typeof own.family
  await ui.press({ key: 'memory-yes' })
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
  await ui.press({ key: 'memory-door-conventions' })
  for (const isCut of [false, true]) {
    expect(await until(ui, { key: 'memory-turn-heading-hierarchy' })).toBe(true)
    await ask(ui, 'heading-hierarchy')
    expect(await until(ui, { key: 'memory-question' })).toBe(true)
    if (isCut) Object.assign(own.family, { savedHere: false, activeHere: false })
    await ui.press({ key: 'memory-yes' })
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-family-on' })
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: /l’avaient activé/ })).toBe(true)
  expect(own.runs).toEqual([])
  await ui.unmount()
})

test('cut for the whole computer and used nowhere else: turned on by one call, not two', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, allowWorkspaceActivation: false, savedHere: false, activeHere: false, activeWorkspaceCount: 0 } })
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-family-on' })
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-family-off' })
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.input({ key: 'memory-count-primary-field', text: '12', kind: 'submit' })
  await turns(state)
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
    ['panel-settings.mjs', 'count', '--place', 'primary', '--most', '12'],
    ['panel-settings.mjs', 'family-tab', '--hidden'],
    ['workspace-hooks.mjs', 'set', '--hook', 'vault-link-linter', '--on', '--was', 'off'],
  ])
  expect(writes(state)).toEqual([])
  await ui.unmount()
})

test('a hook confirmed once the session is in another workspace: nothing is written there, and it says so', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await ask(ui, 'vault-link-linter')
  expect(await until(ui, { key: 'memory-yes' })).toBe(true)
  own.cwd = '/autre-projet'
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
  expect(own.runs).toEqual([])
  await ui.unmount()
})

test('the library is drawn from the script and only of vaults the router lists; a description is kept by the same script', async ($, on) => {
  const book = (name: string) => ({ name, usedAt: null, readAt: null, notes: 10, description: null as string | null, tier: null })
  const library = { since: null, books: [book('atelier'), book('potager'), book('cache-invente')] }
  const { state, ui, own } = await lots($, on, {}, { settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: [], writableEverywhere: [], library } as Scripts['settings'] })
  await ui.press({ key: 'memory-brain-toggle' })
  expect(await until(ui, { key: 'memory-brain' })).toBe(true)
  const { source, isInteractive } = (await ui.find({ key: 'memory-brain-picture' })).children[1].children[0].props
  expect(isInteractive).toBe(true)
  expect(source.includes('potager')).toBe(true)
  expect(source.includes('cache-invente')).toBe(false)
  expect(await until(ui, { key: 'memory-describe' })).toBe(true)
  await ui.press({ key: 'memory-describe' })
  expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  // Written elsewhere since it was shown: said, and the page stays.
  own.fails = 'moved'
  expect((await ui.find({ key: 'memory-description-field' })).props.rows).toBe(4)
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
    await ui.press({ key: 'memory-back' })
    await ui.press({ key: 'memory-describe' })
    expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  }
  expect(await until(ui, { key: 'memory-description-field' })).toBe(true)
  expect((await ui.find({ key: 'memory-description-field' })).props.value).toBe('')
  own.fails = undefined
  own.runs.length = 0
  await ui.press({ key: 'memory-description-save' })
  await turns(state)
  expect(own.runs.filter(r => r[1] === 'describe')).toEqual([])
  await ui.input({ key: 'memory-description-field', text: ' Les plans  de l’atelier\u200e ', kind: 'submit' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, r.indexOf('--workspace')))).toEqual([['panel-settings.mjs', 'describe', '--vault', 'atelier', '--text', 'Les plans de l’atelier', '--was', '']])
  expect(await ui.find({ key: 'memory-description-field' })).toBeFalsy()
  expect(writes(state)).toEqual([])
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
  expect(await until(ui, { type: 'Text', text: /Description de « recettes »/ })).toBe(true)
  expect(await field()).toBe('')
  state.list = MORE
  await clocks.advance(120_000)
  await turns(state)
  expect(await until(ui, { type: 'Text', text: /Description de « atelier »/ })).toBe(true)
  // No answer: said, and what was being typed is still there.
  answer = { isAnswered: false, reason: 'aborted', usage: {} }
  await ui.input({ key: 'memory-description-field', text: 'À moi', kind: 'change' })
  await ui.press({ key: 'memory-suggest' })
  expect(await until(ui, { type: 'Text', text: /n’a pas pu proposer/ })).toBe(true)
  expect(await field()).toBe('À moi')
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

test('a number out of bounds is brought back inside, and nothing typed asks nothing', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.input({ key: 'memory-count-primary-field', text: ' ', kind: 'submit' })
  await ui.input({ key: 'memory-count-primary-field', text: 'beaucoup', kind: 'submit' })
  await turns(state)
  expect(own.runs).toEqual([])
  await ui.input({ key: 'memory-count-primary-field', text: '500', kind: 'submit' })
  await turns(state)
  expect(own.settings.counts.primary).toBe(100)
  await ui.unmount()
})

test('a script that refuses: not said to be done, and why', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { fails: 'panel-settings.mjs' })
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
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
  expect(await has(ui, /sur \d+ activées, lues le \d\d\/\d\d /)).toBe(true)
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
  expect(await until(ui, { key: 'memory-question' })).toBe(true)
  const look = gate()
  state.auditUntil = look.until
  const pressing = ui.press({ key: 'memory-yes' })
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await ask(ui, 'vault-link-linter')
  own.hooks.optIn = own.hooks.optIn.map((h: any) => (h.name === 'vault-link-linter' ? { ...h, enabled: true } : h))
  own.fails = 'moved'
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
  await reach(ui, 'vault-link-linter')
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  await ui.unmount()
})

test('under a question, only its answers, and the way out of the page: no other card can take its place', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await ask(ui, 'vault-link-linter')
  const buttons = (await ui.findAll({ type: 'Button' })).map((b: any) => b.key).filter((key: string) => /^memory-(turn|fold|guide|yes|no)/.test(key))
  expect(buttons.sort()).toEqual(['memory-no', 'memory-yes'])
  await ui.press({ key: 'memory-no' })
  // Its name says what it is about, its word what it does.
  expect(((await ui.find({ key: 'memory-turn-vault-link-linter' })) as any).props.label).toBe('Activer « Vérifier les liens vers tes notes »')
  expect(own.runs).toEqual([])
  await ui.unmount()
})

test('hooks read before a change, answered after it: the change stays', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await ui.press({ key: 'memory-part-hooks' })
  await turns(state)
  const slow = gate()
  await ask(ui, 'vault-link-linter')
  own.until = slow.until
  void ui.press({ key: 'memory-yes' })
  await until(ui, { key: 'memory-switch-vault-link-linter' })
  await turns(state)
  expect(await texts(ui, 'memory-state-vault-link-linter')).toEqual(['Désactivé'])
  slow.open()
  own.until = undefined
  await turns(state)
  expect(await switchOf(ui, 'vault-link-linter')).toBe('Activé Désactiver')
  await ui.unmount()
})

test('hooks that cannot be read any more: no card is drawn as it was', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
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
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
  const was = state.audit
  state.audit = null
  await ui.press({ key: 'memory-door-conventions' })
  await turns(state)
  const failed = reads()
  await again()
  expect(reads()).toBe(failed)
  // The failure was the former primary's: it is not said of the new one, which nobody asked about.
  state.audit = was
  await again({ ...list, workspaceBinding: { ...workspaceBinding, vault: 'recettes', also: [...workspaceBinding.also.filter(n => n !== 'recettes'), workspaceBinding.vault] } })
  expect(reads()).toBe(failed)
  expect(await ui.find({ key: 'memory-conventions-retry' })).toBeFalsy()
  await showConventions(ui, state)
  expect(reads()).toBe(failed + 1)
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
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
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
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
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
    // Writable: changed at once, without a question.
    await turn(ui, 'heading-hierarchy')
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

test('the vault becomes the family’s under a question about one of its conventions: nothing is written, and it says so', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await showConventions(ui, state)
  // Seen by this pane before the yes, or not.
  for (const isSeen of [false, true]) {
    own.family = { ...FAMILY_ON }
    const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
    await other.press({ key: 'refresh' })
    await turns(state)
    await ask(ui, 'heading-hierarchy')
    expect(await until(ui, { key: 'memory-yes' })).toBe(true)
    own.family = { ...FAMILY_ON, familyVault: 'atelier', familyNames: ['atelier'] }
    if (isSeen) {
      await other.press({ key: 'refresh' })
      await turns(state)
      expect(await ui.find({ key: 'memory-yes' })).toBeFalsy()
    } else await ui.press({ key: 'memory-yes' })
    expect(await until(ui, { type: 'Text', text: /Ta demande n’a pas été appliquée/ })).toBe(true)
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
    if (await ui.find({ key: 'memory-yes' })) await ui.press({ key: 'memory-yes' })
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
    // It is asked first: named otherwise under that question.
    await ask(ui, 'source-type')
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
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions')).toEqual([])
  // Asked for where it is now, an ordinary linked vault, it is read.
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await ui.press({ key: 'memory-conventions-famille' })
  await turns(state)
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').map(c => c.args.vault)).toEqual(['famille'])
  await other.unmount()
  await ui.unmount()
})

test('two refreshes at once find the vault back: what was owed is read once, and shown', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  const other = await $.ui.mount({ ...PANE, requestId: 'vault-panel', props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  const list = state.list as typeof MORE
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
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions').length).toBe(1)
  expect(await ui.find({ key: 'memory-cards-conventions' })).toBeTruthy()
  await other.unmount()
  await ui.unmount()
})

test('another primary comes while the reading that was owed is being prepared: its conventions, which nobody asked for, are not read', async ($, on) => {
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
  const emptying = gate()
  state.setHeld = { key: 'primaryConventions', until: emptying.until }
  await again(list)
  expect(state.setHeld).toBe(undefined)
  await again({ ...list, workspaceBinding: { ...workspaceBinding, vault: 'recettes', also: [...workspaceBinding.also.filter(n => n !== 'recettes'), workspaceBinding.vault] } })
  emptying.open()
  await turns(state)
  expect(state.calls.filter(c => c.tool === 'audit_vault_conventions')).toEqual([])
  expect(await ui.find({ key: 'memory-page' })).toBeFalsy()
  await other.unmount()
  await ui.unmount()
})

test('another router than the one of the plugin: the family’s state is never known, and the conventions of a linked vault are read all the same', async ($, on) => {
  const { state, ui } = await lots($, on, { isOther: true }, {})
  const reads = () => state.calls.filter(c => c.tool === 'audit_vault_conventions').length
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
  if (await ui.find({ key: 'memory-yes' })) await ui.press({ key: 'memory-yes' })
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
    await show(ui, state, 'memory-workspace-open', 'memory-workspace')
    expect(await has(ui, /ne peut pas le consulter pour l’instant/)).toBe(true)
    expect(await ui.find({ key: 'memory-family-off' })).toBeTruthy()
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  expect(await has(ui, /a accès au vault familial/)).toBe(true)
  await other.unmount()
  await ui.unmount()
})

test('the family vault not linked here: the rights kept for the secondaries are not its own', async ($, on) => {
  const { state, ui } = await lots($, on, {}, { family: FAMILY_ON, settings: { counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, fixed: ['famille'], writableEverywhere: [] } })
  await turns(state)
  await ui.press({ key: 'memory-tab-family' })
  await turns(state)
  const said = JSON.stringify(await ui.drawn())
  expect(said).toContain('Écriture automatique')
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

test('the administration opens the vault pane on the form asked for, and changes nothing', async ($, on) => {
  const { state, ui, own } = await lots($, on)
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  await show(ui, state, 'memory-part-admin', 'memory-page-admin')
  await ui.press({ key: 'memory-admin-open-create' })
  await turns(state)
  expect(state.opened).toContain('vault-panel')
  expect([writes(state), own.runs]).toEqual([[], []])
  await ui.unmount()
})

test('the vaults open to all workspaces: from the page that speaks of them, asked before one is opened, taken out at once', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyNames: ['famille', 'cercle'], openVaults: ['potager', 'parti'] } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-access', 'memory-page-access')
  await show(ui, state, 'memory-see-open-vaults', 'memory-page-open-vaults')
  // The family vault, under any of its names, is never one of them; one no longer registered can only be taken out.
  const shown = JSON.stringify(boxOf(await ui.drawn(), 'memory-page-open-vaults'))
  expect([...shown.matchAll(/"([☑☐] [^"]+)"/g)].map(m => m[1]).filter((one, at, all) => all.indexOf(one) === at)).toEqual(['☐ atelier', '☑ parti', '☑ potager', '☐ recettes'])
  await ui.press({ key: 'memory-open-vault-recettes' })
  expect(await until(ui, { type: 'Text', text: 'Ouvrir « recettes » à tous tes workspaces ?' })).toBe(true)
  expect(own.runs).toEqual([])
  await ui.press({ key: 'memory-yes' })
  expect(await until(ui, { type: 'Text', text: /^☑ recettes$/ })).toBe(true)
  await ui.press({ key: 'memory-open-vault-parti' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, 5))).toEqual([['family-access.mjs', 'open', '--vault', 'recettes', '--on'], ['family-access.mjs', 'open', '--vault', 'parti', '--off']])
  expect(await has(ui, /^[☑☐] parti$/)).toBe(false)
  expect(writes(state)).toEqual([])
  await show(ui, state, 'memory-back', 'memory-page-admin')
  await ui.unmount()
})

test('the vaults open to all workspaces: one that has become another name of the family vault can still be taken out', async ($, on) => {
  const { state, ui, own } = await lots($, on, {}, { family: { ...FAMILY_ON, familyNames: ['famille', 'cercle'], openVaults: ['cercle'] } })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-access', 'memory-page-access')
  await show(ui, state, 'memory-see-open-vaults', 'memory-page-open-vaults')
  expect(await until(ui, { type: 'Text', text: /^☑ cercle$/ })).toBe(true)
  await ui.press({ key: 'memory-open-vault-cercle' })
  await turns(state)
  expect(own.runs.map(r => r.slice(0, 5))).toEqual([['family-access.mjs', 'open', '--vault', 'cercle', '--off']])
  expect(await has(ui, /^[☑☐] cercle$/)).toBe(false)
  await ui.unmount()
})

test('the vaults open to all, under names that take several lines: the list is known to be longer', async ($, on) => {
  const long = Array.from({ length: 8 }, (_, at) => `${'nom de vault '.repeat(14)}${at}`)
  const { state, ui: wide } = await lots($, on, {}, { family: { ...FAMILY_ON, openVaults: long } })
  await wide.unmount()
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: 45 } }, surface: 'desktop' })
  await show(ui, state, 'memory-tab-secondary', 'memory-page-secondary')
  await show(ui, state, 'memory-part-access', 'memory-page-access')
  await show(ui, state, 'memory-see-open-vaults', 'memory-page-open-vaults')
  const drawn = JSON.stringify(await ui.drawn())
  expect(long.filter(name => drawn.includes(name)).length).toBeLessThan(long.length)
  expect(drawn).toMatch(/memory-(bar|scroll|thumb)/)
  await ui.unmount()
})

test('the pages of the workspace, in a pane of the usual size: whole, with no bar; a hook opens its page of the guide', async ($, on) => {
  const optIn = ['wiki-query-first-nudge', 'session-auto-journal', 'wiki-autocommit', 'vault-link-linter', 'hot-cache-update-prompt', 'doc-propagation-checker', 'vault-doc-startup-check', 'check-router-update'].map(name => ({ name, enabled: false, global: false }))
  const { state, own, ui: wide } = await lots($, on, {}, { family: { ...FAMILY_ON }, hooks: { alwaysOn: ['hot-cache-load', 'workspace-briefing', 'decisions-recall'], optIn } as Scripts['hooks'] })
  await wide.unmount()
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 55, scroll: { offset: 0, bodyRows: 45 } }, surface: 'desktop' })
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  for (const [part, last] of [['workspace', 'memory-count-family'], ['admin', 'memory-admin-open-old'], ['hooks', 'memory-card-wiki-query-first-nudge']] as const) {
    await ui.press({ key: `memory-part-${part}` })
    expect(await until(ui, { key: last })).toBe(true)
    expect(JSON.stringify(await ui.drawn())).not.toMatch(/memory-(list-bar|scroll|thumb)/)
  }
  // Whatever is unfolded or asked, page after page: every row of it stays over the bar.
  expect((await texts(ui, 'memory-cards-steps')).join(' ')).toBe('‹ 1 2 ›')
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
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
  const { state, own, ui } = await lots($, on, {}, { hasNoBrowser: true })
  state.onWrite = applying(state)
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
    expect(await until(ui, { type: 'Text', text: /^C’est changé\./ })).toBe(true)
  })
  expect(await has(ui, /^C’est changé\. La page ne s’est pas ouverte\. Copie son adresse dans ton navigateur : https:/)).toBe(true)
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
  await show(ui, state, 'memory-workspace-open', 'memory-workspace')
  expect(await ui.find({ key: 'memory-count-family' })).toBeFalsy()
  expect(JSON.stringify(await ui.drawn())).toMatch(/memory-(bar|scroll|thumb)/)
  await ui.unmount()
})

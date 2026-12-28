import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { memoryFacts } from '../hooks/vault-panel/memory-pane'

// The memory pane in Claude (/vault-memory), read-only: what it asks of the
// router, what it draws, and that nothing on it writes.

const PANE = {
  plugin: 'obsidian-router',
  component: 'Pane',
  requestId: 'memory-panel',
  props: { title: 'Mémoire', isFocused: false, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const LIST = {
  workspaceBinding: { vault: 'atelier', also: ['recettes'], locked: false, confirmedVia: 'tool', primaryMode: 'writable' },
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

// The last files are read on a timer: the test's clock has to move for them.
const clocks: { advance?: (ms: number) => Promise<unknown> } = {}

type State = {
  calls: { tool: string; args: Record<string, unknown> }[]
  list: unknown
  recent: unknown
  isRecentHeld?: boolean
  isListHeld?: boolean
  holdOpen?: Promise<void>
  onOpen?: () => void
  release?: () => void
  env?: Record<string, string>
  envHeld?: Promise<void>
  /** The closes of this pane wait for the test. */
  closeHeld?: { id: string; until: Promise<void> }
  /** The next write of this state waits for the test. */
  setHeld?: { key: string; until: Promise<void> }
  refuse?: string
  closed: string[]
  opened: string[]
  clock?: { advance: (ms: number) => Promise<unknown> }
}

function world(on: On, given: Partial<State> = {}): State {
  const state: State = { calls: [], closed: [], opened: [], list: LIST, recent: RECENT, ...given }
  on('env.get', async (_, e) => {
    // Read as it was asked, answered when the test lets it.
    const value = state.env?.[e.name]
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
  state.clock = mock.clock(on)
  clocks.advance = ms => state.clock!.advance(ms)
  on('mcp.call', (_, e): any => {
    state.calls.push({ tool: e.tool, args: e.args })
    if ((state.isRecentHeld && e.tool === 'read_recent_files') || (state.isListHeld && e.tool === 'list_vaults')) return new Promise(() => undefined)
    const answer = e.tool === 'list_vaults' ? state.list : e.tool === 'read_recent_files' ? state.recent : null
    // What the engine says of a call the permissions refuse, carried as the call's text.
    if (state.refuse === e.tool) {
      const text = `obsidian-router: $.mcp.call(${e.server}, ${e.tool}) refused: The server-side auto mode classifier gave no verdict.`

      return { value: { content: [{ type: 'text', text }], isError: true } }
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

const READS = new Set(['list_vaults', 'read_recent_files'])

test('/vault-memory shows the project, its primary, its rights and its last files, and only reads', async ($, on) => {
  const state = world(on)
  await start($)
  const said = await run($)
  expect(said.text).toBe('Aperçu du nouveau panneau ouvert, en lecture seule.')
  expect(state.opened).toContain('memory-panel')
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await until(ui, { type: 'Text', text: /^wiki\/colle\.md$/ })).toBe(true)
    expect(await texts(ui, 'memory-project')).toEqual(['Workspace :', 'projet-fictif'])
    expect((await texts(ui, 'memory-head')).includes('atelier')).toBe(true)
    expect(await texts(ui, 'memory-rights')).toEqual(['Droits dans ce workspace :', '○ 🔒', '○ ✋', '◉ ✏️', 'Écriture automatique'])
    const recent = await texts(ui, 'memory-recent')
    expect(recent.slice(0, 2)).toEqual(['Dernières mises à jour', '2 fichiers'])
    expect(recent.filter(line => line.startsWith('wiki/'))).toEqual(['wiki/etabli.md', 'wiki/colle.md'])
    expect((await texts(ui, 'memory-foot')).join(' ')).toMatch(/Pas encore disponible ici.*\/vaults/)
    // An open vault has no line for its state: its dot says it.
    expect((await texts(ui, 'memory-main')).some(line => /fermé|ne répond pas|vérifié/.test(line))).toBe(false)
    await ui.unmount()
  }
  expect(state.calls.find(c => c.tool === 'read_recent_files')?.args).toEqual({ vault: 'atelier', list: 'router-writes', limit: 100 })
  expect(state.calls.filter(c => !READS.has(c.tool))).toEqual([])
})

test('every button of the pane is a tab: pressed, none reaches the router', async ($, on) => {
  const state = world(on)
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  const before = state.calls.length
  for (const tab of ['secondary', 'family', 'workspace']) {
    await ui.press({ key: `memory-tab-${tab}` })
    expect(await until(ui, { type: 'Text', text: /tape \/vaults/ })).toBe(true)
    expect((await texts(ui, 'memory-message'))[0]).toMatch(/pas encore disponible/)
    expect(await ui.find({ key: 'memory-main' })).toBeFalsy()
  }
  await ui.press({ key: 'memory-tab-main' })
  expect(await until(ui, { key: 'memory-main' })).toBe(true)
  expect(state.calls.length).toBe(before)
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map((b: any) => b.key ?? b.props?.key).every((k: string) => k.startsWith('memory-tab-'))).toBe(true)
  await ui.unmount()
})

test('a router without read_recent_files gives the short list, said to be one', async ($, on) => {
  world(on, { recent: null })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /^wiki\/courte\.md$/ })).toBe(true)
  expect((await texts(ui, 'memory-recent')).some(line => line.startsWith('Liste courte'))).toBe(true)
  await ui.unmount()
})

test('no primary: said, with where to choose one, and no reading of files', async ($, on) => {
  const state = world(on, { list: { ...LIST, workspaceBinding: null, openVaults: [], defaultVault: null } })
  await start($)
  await run($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await until(ui, { type: 'Text', text: /tape \/vaults/ })).toBe(true)
  expect((await texts(ui, 'memory-message'))[0]).toBe('Aucun vault principal')
  expect(state.calls.some(c => c.tool === 'read_recent_files')).toBe(false)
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
  await first.press({ key: 'memory-tab-family' })
  expect(await until(first, { type: 'Text', text: /tape \/vaults/ })).toBe(true)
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

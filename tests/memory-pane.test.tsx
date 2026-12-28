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
  closed: string[]
  opened: string[]
  clock?: { advance: (ms: number) => Promise<unknown> }
}

function world(on: On, given: Partial<State> = {}): State {
  const state: State = { calls: [], closed: [], opened: [], list: LIST, recent: RECENT, ...given }
  mock.env(on, state.env ?? {})
  state.clock = mock.clock(on)
  clocks.advance = ms => state.clock!.advance(ms)
  on('mcp.call', (_, e): any => {
    state.calls.push({ tool: e.tool, args: e.args })
    if ((state.isRecentHeld && e.tool === 'read_recent_files') || (state.isListHeld && e.tool === 'list_vaults')) return new Promise(() => undefined)
    const answer = e.tool === 'list_vaults' ? state.list : e.tool === 'read_recent_files' ? state.recent : null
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
  on('ui.close', (_, e) => {
    state.closed.push(e.id)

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

test('a hidden primary is not said to be none, nor named', async ($, on) => {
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

test('nothing in the console, nothing where the panel is off', async ($, on) => {
  const state = world(on)
  await start($, 'terminal')
  expect((await run($)).text).toMatch(/ne s’affiche pas dans le terminal/)
  expect(state.opened).not.toContain('memory-panel')
  expect(state.calls).toEqual([])
})

test('the files kept from another vault are never given to this one', () => {
  const snap: any = { primary: { name: 'recettes', type: 'local', online: true }, activity: {} }
  const held = { vault: 'atelier', recent: RECENT.recent }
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

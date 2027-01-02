import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import { readLocalOpenStatus } from '../hooks/vault-panel/local-open-status'
import type { TestBody } from 'claude-code/testing'

const PANE = {
  plugin: 'obsidian-router',
  component: 'Pane',
  requestId: 'vault-panel',
  props: {
    title: 'Vaults',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

// A pane wide enough for the menu on one line, its version and badge with it.
const WIDE = { ...PANE, props: { ...PANE.props, bodyColumns: 140 } } as const

const LIST = {
  workspaceBinding: {
    vault: 'main',
    also: ['docs', 'notes'],
    locked: false,
    confirmedVia: 'tool',
    alsoLocked: ['docs'],
    alsoWritable: [],
  },
  vaults: [
    { name: 'main', type: 'remote', online: true },
    { name: 'docs', type: 'remote', online: true },
    { name: 'notes', type: 'local', online: false },
    { name: 'extra', type: 'remote', online: true, baseUrl: 'http://10.8.0.1:27181', description: 'Conteneur (UI :3002), fichiers : x' },
  ],
  disabled: [
    { name: 'closed', type: 'local', awaitingDeclaration: true },
    { name: 'off', type: 'local', awaitingDeclaration: false },
  ],
}

test('the panel lists the binding and changes it through the router', async ($, on) => {
  const calls: { server: string; tool: string; args: Record<string, unknown> }[] = []
  mock.env(on, {})
  on('mcp.call', (_, e) => {
    calls.push(e)
    const text = e.tool === 'list_vaults' ? JSON.stringify(LIST) : '{"ok":true}'

    return { value: { content: [{ type: 'text', text }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  mock.clock(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({
    command: 'vaults',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    // Both sections are always drawn; the closed local secondary offers to open.
    expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^SECONDAIRES : 2$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'open-closed' })).toBeTruthy()
    // It is drawn as a button, the same as the refresh beside it: a plain one
    // read as a line of text (maintainer, 16/12).
    const openClosedProps = (await ui.find({ type: 'Button', key: 'open-closed' }))?.props
    expect(openClosedProps?.variant).toBe('secondary')
    expect(openClosedProps?.plain).toBeUndefined()
    expect((await ui.find({ type: 'Button', key: 'refresh' }))?.props?.variant).toBe('secondary')
    // The add tab's left column holds the unbound vaults only; the
    // operator-disabled vault is left out; the right one, the secondaries.
    await showTab(ui, 'nav-add')
    expect(await ui.find({ type: 'Button', key: 'pick-left-closed' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'pick-left-extra' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'pick-left-off' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'pick-right-docs' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'pick-left-docs' })).toBeFalsy()
    await showTab(ui, 'nav-vaults')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await openClosed(ui)
  await ui.press({ key: 'tier-writable-notes' })
  expect(calls.find(c => c.tool === 'set_secondary_vault_mode')?.args).toEqual({ vault: 'notes', mode: 'writable' })

  // A remote vault with no UI in its description (docs) has no button.
  expect(await ui.find({ type: 'Button', key: 'ui-docs' })).toBeFalsy()
  await addVaults(ui, ['extra'])
  expect(calls.find(c => c.tool === 'confirm_workspace_binding')?.args).toEqual({
    vault: 'main',
    also: ['docs', 'notes', 'extra'],
    open: false,
    fromVaultPanel: true,
  })

  // The open-all is the one binding call that lets the router open the closed
  // vaults: no `open: false` here, where adding and removing carry it.
  await ui.press({ key: 'open-closed' })
  expect(calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args).toEqual({
    vault: 'main',
    also: ['docs', 'notes'],
    fromVaultPanel: true,
  })

  await ui.press({ key: 'remove-docs' })
  expect(calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args).toEqual({
    vault: 'main',
    also: ['notes'],
    open: false,
    fromVaultPanel: true,
  })
  await ui.unmount()
})

test('OBSIDIAN_ROUTER_NO_VAULT_PANEL turns the panel off: no command, no pane, no router call', async ($, on) => {
  const calls: string[] = []
  mock.env(on, { OBSIDIAN_ROUTER_NO_VAULT_PANEL: 'true' })
  on('mcp.call', (_, e) => {
    calls.push(e.tool)

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', (_, e) => {
    calls.push(`register:${e.name}`)

    return { value: { command: e.name } }
  })
  on('ui.open', () => {
    calls.push('ui.open')

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(calls).toEqual([])
})

// The engine's two $.mcp.call errors, as Claude Code words them (read off its
// binary, 2026-10-23). A permission refusal, which a test hook cannot make it
// say: carried as the call's text, which the panel reads the same way. One
// difference: an answered call keeps its server name, a real (rejected) one
// does not, so in a session the panel asks mcp.connect again, at most 10 times.
const refusal = (server: string, tool: string) =>
  `obsidian-router: $.mcp.call(${server}, ${tool}) refused: The server-side auto mode classifier gave no verdict ` +
  `for mcp__x__${tool}: the request that produced this action did not ask for one.`
// A server not connected: a hook's `{ deny }` makes the engine reject the call
// with `<plugin>: $.mcp.call: <reason>`, the very words it uses for this one.
const notConnected = (server: string, tool: string) => ({
  deny: `no connected MCP tool "${tool}" on a server named "${server}"`,
})

// Answers every engine call the panel makes; `list` is read at each list_vaults.
// `hold`, when set, holds the next list_vaults answer until the test calls
// the function it returns: the way to make two reads overlap.
function wire(on: On, state: { list: unknown; answers?: Record<string, unknown>; refuse?: string; refuseOnce?: string; unreachable?: string; refuseText?: string; writeAnswer?: unknown; held?: Promise<void>; env?: Record<string, string>; opens?: number; closes?: number; openHeld?: Promise<void>; blocked?: string[]; toasts?: string[]; registered?: string[]; closeHeld?: Promise<void>; unplaced?: boolean; clock?: ReturnType<typeof mock.clock>; browse?: { server: string; answer: (tool: string, args: Record<string, unknown>) => unknown } }) {
  const calls: { server: string; tool: string; args: Record<string, unknown> }[] = []
  on('env.get', (_, e) => ({ value: state.env?.[e.name] }))
  on('mcp.call', async (_, e) => {
    calls.push(e)
    // The panel reads fields only the FULL answer carries (vaultActivity,
    // descriptions, routerBuild): a list_vaults call without detail: "full"
    // gets the summary from a real router, so here it is refused outright and
    // every panel test that reads the router goes red (RTK item 2.5). The
    // arguments must be EXACTLY { detail: 'full' }: the router refuses any
    // other key, so an extra one would break a real refresh.
    // Same predicate as the router's (every own key, symbols and
    // non-enumerable ones included), not the JSON text, which drops some.
    const lvArgs = e.args
    const lvKeys = lvArgs !== null && typeof lvArgs === 'object' ? Reflect.ownKeys(lvArgs) : null
    if (e.tool === 'list_vaults'
      && !(lvKeys && lvKeys.length === 1 && lvKeys[0] === 'detail' && lvArgs.detail === 'full'
        && Object.getPrototypeOf(lvArgs) === Object.prototype)) {
      throw new Error(`list_vaults called with ${JSON.stringify(e.args)}, not exactly {"detail":"full"} — the summary lacks what the panel reads, and the router refuses any other argument`)
    }
    // What this answer says is read now; when it lands is the hold's call.
    const list = JSON.stringify(state.list)
    // The hold is list_vaults' alone: another call (Claude in Chrome's probe) leaves it.
    const held = e.tool === 'list_vaults' ? state.held : undefined
    if (e.tool === 'list_vaults') {
      state.held = undefined
    }
    await held
    // browse (OpenCode Browser): absent unless the test gives it, under the
    // server name it answers to; an Error answer is a refusal (isError).
    if (e.server === 'browse' || e.server === state.browse?.server) {
      if (!state.browse || e.server !== state.browse.server) {
        throw new Error(`${e.server}: server not found`)
      }
      const said = state.browse.answer(e.tool, e.args)

      return said instanceof Error
        ? { value: { content: [{ type: 'text', text: said.message }], isError: true } }
        : { value: { content: [{ type: 'text', text: JSON.stringify(said) }], isError: false } }
    }
    // A server the session does not run: the call itself rejects.
    if (e.tool === state.unreachable) {
      throw new Error(`${e.server}: server not found`)
    }
    // Claude Code's permissions refusing the call, in the engine's words. A
    // test hook's `{ deny }` makes the engine say `$.mcp.call: <reason>`, not
    // the `(server, tool) refused:` form a real refusal takes, so the words
    // are carried as the call's text: the panel reads both the same way.
    if (state.blocked?.includes(e.tool)) {
      return { value: { content: [{ type: 'text', text: refusal(e.server, e.tool) }], isError: true } }
    }
    if (e.tool === state.refuse || e.tool === state.refuseOnce) {
      if (e.tool === state.refuseOnce) {
        state.refuseOnce = undefined
      }
      const text = state.refuseText ?? `${e.tool} refused: binding changed meanwhile`

      return { value: { content: [{ type: 'text', text }], isError: true } }
    }
    if (e.tool === 'tabs_create_mcp' && !state.answers?.tabs_create_mcp) {
      return { value: { content: [{ type: 'text', text: 'Created new tab. Tab ID: 123' }], isError: false } }
    }
    const answer = state.answers?.[e.tool]
    // An answer may be a promise: the way a test holds ONE tool's answer.
    const answered = await (typeof answer === 'function' ? answer(e.args) : answer)
    const text = e.tool === 'list_vaults' ? list : JSON.stringify(answered ?? state.writeAnswer ?? { ok: true })

    return { value: { content: [{ type: 'text', text }], isError: false } }
  })
  on('command.register', (_, e) => {
    state.registered?.push(e.name)

    return { value: { command: 'vaults' } }
  })
  on('ui.open', async () => {
    state.opens = (state.opens ?? 0) + 1
    const held = state.openHeld
    state.openHeld = undefined
    await held

    // A narrow terminal answers an unasked open without drawing it.
    return { value: state.unplaced ? { isPlaced: false as const, reason: 'narrow terminal' } : { isPlaced: true as const } }
  })
  on('ui.close', async () => {
    state.closes = (state.closes ?? 0) + 1
    const held = state.closeHeld
    state.closeHeld = undefined
    await held

    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    state.toasts?.push(e.text)

    return { value: undefined }
  })
  state.clock = mock.clock(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))

  return calls
}

// Asks again until `probe` finds something, for work a hook left running; a
// bounded number of round trips, never a timer.
async function eventually<T>(probe: () => Promise<T | undefined>): Promise<T | undefined> {
  for (let i = 0; i < 200; i += 1) {
    const found = await probe()
    if (found) {
      return found
    }
  }

  return undefined
}

// What the two helpers below need of a mounted pane, on any surface.
type Mounted = {
  find(query: { type?: 'Button'; key: string }): Promise<unknown>
  press(target: { key: string }): Promise<unknown>
  select(target: { key: string; value: string }): Promise<unknown>
}

// Binds an unbound workspace the way the pane does: the primary picked in the
// setup form's menu, then "Lier ce workspace".
async function bindPrimary(ui: Mounted, name: string) {
  await ui.select({ key: 'setup-primary-select', value: `v:${name}` })
  await ui.press({ key: 'setup-bind' })
}

// A tab of the pane's menu: pressed where the menu shows it, through "☰" where
// the pane is too narrow for the tabs.
async function showTab(ui: Mounted, key: 'nav-vaults' | 'nav-add' | 'nav-config') {
  if (!(await ui.find({ type: 'Button', key }))) {
    await ui.press({ key: 'nav-burger' })
  }
  await ui.press({ key })
}

// Adds vaults as secondaries the way the pane does: the "Ajouter un vault" tab,
// each name ticked in the left column, then →; back to "Vaults en cours".
async function addVaults(ui: Mounted, names: string[]) {
  await showTab(ui, 'nav-add')
  for (const name of names) {
    await ui.press({ key: `pick-left-${name}` })
  }
  await ui.press({ key: 'add-move-right' })
  await showTab(ui, 'nav-vaults')
}

// The gear drawn held down, while the console is in sight: the mark in the
// router's purple, on no grey ground (one drew a grey square over the grey
// gear, the maintainer on v0.119.0).
async function gearHeld(ui: Mounted) {
  const gear = nodesOf(await ui.drawn()).find(n => keyOf(n) === 'icon-nav-admin')
  expect(gear?.props?.backgroundColor).toBeUndefined()
  return String(nodesOf(gear as never).find(n => n.type === 'Svg')?.props?.source).includes('#6040b0')
}

async function openClosed(ui: Mounted) {
  if (!(await ui.find({ key: 'mode-notes' }))) {
    await ui.press({ key: 'toggle-closed' })
  }
}

const START = { cwd: '/', surface: 'desktop', isInteractive: true } as const

// Starts the session, then /vaults: unlike the start's own detached read, the
// command awaits the router, so the pane is drawn from it before the test acts.
async function begin($: Parameters<TestBody>[0]) {
  await $.session.start(START)
  await $.command.run({
    command: 'vaults',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
}

test('a click works from the binding as the router has it now, and never sends the lock', async ($, on) => {
  const state: { list: unknown } = { list: LIST }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  // Another session locks the workspace and drops `docs` after this pane drew.
  state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, locked: true, also: ['notes'] } }
  await addVaults(ui, ['extra'])
  const sent = calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args
  expect(sent).toEqual({ vault: 'main', also: ['notes', 'extra'], open: false, fromVaultPanel: true })
  expect(sent && 'locked' in sent).toBe(false)
  await ui.unmount()
})

// A router of v0.101.0+ also says what the FILE holds, with the digest of it.
const ON_FILE = {
  ...LIST,
  // The live copy lags: it still lists `docs`, which the file has dropped.
  workspaceBindingOnFile: { digest: 'd'.repeat(64), vault: 'main', also: ['notes'] },
  // A router that refuses a write collapsing another spelling (v0.102.2+).
  routerBuild: { version: '0.102.2' },
}

test('a click is computed from the entry on file and sent with its digest', async ($, on) => {
  const state: { list: unknown } = { list: ON_FILE }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await addVaults(ui, ['extra'])
  expect(calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args).toEqual({
    vault: 'main',
    also: ['notes', 'extra'],
    ifBindingDigest: 'd'.repeat(64), ifNoOtherSpellings: true,
    open: false,
    fromVaultPanel: true,
  })
  await ui.unmount()
})

test('a router that has the field but could not read its file gets no write at all', async ($, on) => {
  const calls = wire(on, { list: { ...LIST, workspaceBindingOnFile: null } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'remove-docs' })
  expect(calls.some(c => c.tool === 'confirm_workspace_binding')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /pas pu relire sa config/ })).toBeTruthy()
  await ui.unmount()
})

test('a config holding the workspace under several spellings gets no write', async ($, on) => {
  const calls = wire(on, {
    list: { ...LIST, workspaceBindingOnFile: { digest: 'd'.repeat(64), vault: 'main', also: ['docs', 'notes'], aliases: 1 } },
  })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'remove-docs' })
  expect(calls.some(c => c.tool === 'confirm_workspace_binding')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /sous plusieurs écritures/ })).toBeTruthy()
  await ui.unmount()
})

test('a primary picked in the setup form is sent with the digest of the unbound entry', async ($, on) => {
  const unbound = { ...LIST, workspaceBinding: null, workspaceBindingOnFile: { digest: 'e'.repeat(64), vault: null, also: [] } }
  const calls = wire(on, { list: unbound })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await bindPrimary(ui, 'notes')
  expect(calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args).toEqual({
    vault: 'notes',
    ifBindingDigest: 'e'.repeat(64), ifNoOtherSpellings: true,
    fromVaultPanel: true,
  })
  await ui.unmount()
})

test('a write the router refuses as stale says so plainly', async ($, on) => {
  const state = {
    list: ON_FILE as unknown,
    refuse: 'confirm_workspace_binding',
    // The router's own words for a stale ifBindingDigest.
    refuseText: 'confirm_workspace_binding: this workspace binding entry now differs from the one that diagnostic described',
  }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await addVaults(ui, ['extra'])
  expect(await ui.find({ type: 'Text', text: /La liaison a été modifiée pendant l'envoi/ })).toBeTruthy()
  await ui.unmount()
})

test("the primary's rights are keys where the router keeps a tier for it: a press sets it, the tile follows at once", async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'writable' } }
  const state = { list }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The three tiers, as keys, the one in force marked: on the primary as on a secondary.
  const label = async (mode: string) => String((await ui.find({ type: 'Button', key: `tier-${mode}-main` }))?.props?.label)
  expect(await label('writable')).toMatch(/^◉/)
  expect(await label('locked')).toMatch(/^○/)
  expect(await label('soft')).toMatch(/^○/)
  // The router now answers with the tier it recorded, as the real one does.
  state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'locked' } }
  await ui.press({ key: 'tier-locked-main' })
  expect(calls.find(c => c.tool === 'set_primary_vault_mode')?.args).toEqual({ vault: 'main', mode: 'locked' })
  expect(calls.some(c => c.tool === 'set_secondary_vault_mode')).toBe(false)
  expect(await label('locked')).toMatch(/^◉/)
  expect(await label('writable')).toMatch(/^○/)
  // The key already in force asks the router for nothing.
  const before = calls.filter(c => c.tool === 'set_primary_vault_mode').length
  await ui.press({ key: 'tier-locked-main' })
  expect(calls.filter(c => c.tool === 'set_primary_vault_mode').length).toBe(before)
  await ui.unmount()
})

test("the primary's tier read from the router is the one drawn; a router that keeps none leaves the rights told, not set", async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'soft' } }
  wire(on, { list })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(String((await ui.find({ type: 'Button', key: 'tier-soft-main' }))?.props?.label)).toMatch(/^◉/)
  await ui.unmount()
})

test('a binding a git worktree inherits says so, and names the main repository', async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, inheritedFrom: 'C:/work/Repo' } }
  wire(on, { list })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Liaison héritée du dépôt principal C:\/work\/Repo/ })).toBeTruthy()
  await ui.unmount()
})

test('an inherited path with a line separator or a control character stays on one line', async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, inheritedFrom: 'Work Re po\u0007x', confirmedVia: 'migration' } }
  wire(on, { list })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /du dépôt principal Work Re po x :/ })).toBeTruthy()
  // Imported in the main checkout: no "never confirmed" line, no Confirm key here.
  expect(await ui.find({ type: 'Button', key: 'confirm-binding' })).toBeFalsy()
  await ui.unmount()
})

test('an own binding draws no inheritance line', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Liaison héritée/ })).toBeFalsy()
  await ui.unmount()
})

test("an older router, which reports no tier for the primary, gets its rights told as text, with no key to press", async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'tier-locked-main' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'tier-writable-main' })).toBeFalsy()
  const texts = nodesOf(await ui.drawn()).filter(n => n.type === 'Text').map(textOf)
  expect(texts).toContain('◉ ✏️')
  await ui.unmount()
})

test("a primary tier the router refuses is drawn back, with its error", async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'writable' } }
  wire(on, { list, refuse: 'set_primary_vault_mode' })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tier-locked-main' })
  expect(await ui.find({ type: 'Text', text: /binding changed meanwhile/ })).toBeTruthy()
  expect(String((await ui.find({ type: 'Button', key: 'tier-writable-main' }))?.props?.label)).toMatch(/^◉/)
  await ui.unmount()
})

test('a refused change keeps its error on screen after the read-back', async ($, on) => {
  wire(on, { list: LIST, refuse: 'set_secondary_vault_mode' })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'tier-writable-notes' })
  expect(await ui.find({ type: 'Text', text: /binding changed meanwhile/ })).toBeTruthy()
  // A later read of the router, the timer's or the button's, keeps it too.
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /binding changed meanwhile/ })).toBeTruthy()
  await ui.unmount()
})

test('a malformed port in the router config never moves the probe off 127.0.0.1', async ($, on) => {
  const list = {
    workspaceBinding: { vault: 'main', also: [], locked: false },
    vaults: [{ name: 'main', type: 'local', online: true }],
    disabled: [
      { name: 'evil', type: 'local', awaitingDeclaration: true },
      { name: 'good', type: 'local', awaitingDeclaration: true },
    ],
    configPath: '/router/config.json',
  }
  wire(on, { list })
  const fetched: string[] = []
  on('fs.read', () => ({
    value: JSON.stringify({
      vaultsById: {
        a: { path: '/v/evil', ports: { http: '80@example.com' } },
        b: { path: '/v/good', ports: { http: 27124 } },
      },
    }),
  }))
  on('http.fetch', (_, e) => {
    // The plugin's own update check reads GitHub: not a vault probe.
    if (!e.url.startsWith('https://raw.githubusercontent.com/')) {
      fetched.push(e.url)
    }

    return { value: { status: 200, ok: true, headers: {}, text: '' } }
  })
  await begin($)
  expect(fetched.length).toBeGreaterThan(0)
  expect([...new Set(fetched)]).toEqual(['http://127.0.0.1:27124/'])
})

test('a session lock from lock_vault is shown, apart from the binding', async ($, on) => {
  wire(on, { list: { ...LIST, lockedTo: 'main' } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Router verrouillé sur main pour cette session/ })).toBeTruthy()
  await ui.unmount()
})

test('an open pane redraws after the model binding calls, and after no other tool', async ($, on) => {
  const state: { list: unknown } = { list: LIST }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  await begin($)
  const lists = () => calls.filter(c => c.tool === 'list_vaults').length

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^SECONDAIRES : 2$/ })).toBeTruthy()
  // The model drops a secondary: the pane shows it once the call is back.
  state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['notes'] } }
  const before = lists()
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__lock_vault', vault: 'main' })
  // The redraw runs detached from the tool's result: wait for it, boundedly,
  // then count — the read is done once the pane shows its answer.
  expect(await eventually(() => ui.find({ type: 'Text', text: /^SECONDAIRES : 1$/ }))).toBeTruthy()
  expect(lists()).toBe(before + 1)
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__get_file', path: 'a.md' })
  // A read it started would also run detached: give it the same round trips.
  for (let i = 0; i < 50; i += 1) {
    await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })
  }
  expect(lists()).toBe(before + 1)
  await ui.unmount()
})

test('a click drawn for one primary sends nothing once the router has another', async ($, on) => {
  const state: { list: unknown } = { list: LIST }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  // Another session makes `extra` the primary, with `docs` as its secondary.
  state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, vault: 'extra', also: ['docs'] } }
  await ui.press({ key: 'remove-docs' })
  expect(calls.some(c => c.tool === 'confirm_workspace_binding')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /La liaison a changé entre-temps \(principal : extra\)/ })).toBeTruthy()
  await ui.unmount()
})

test('an older read of the router landing last never overwrites a newer one', async ($, on) => {
  const state: { list: unknown; held?: Promise<void> } = { list: LIST }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  // Read A sees the old binding and is held; read B sees the new one and lands.
  let release = () => {}
  state.held = new Promise<void>(resolve => {
    release = resolve
  })
  const sent = calls.length
  const older = ui.press({ key: 'refresh' })
  // A must have read the OLD list before it changes: wait for its call.
  expect(
    await eventually(async () => {
      await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })

      return calls.length > sent || undefined
    }),
  ).toBe(true)
  state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['notes'] } }
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /^SECONDAIRES : 1$/ })).toBeTruthy()
  release()
  await older
  expect(await ui.find({ type: 'Text', text: /^SECONDAIRES : 1$/ })).toBeTruthy()
  await ui.unmount()
})

test('a start superseded while its pane opens leaves no pane running', async ($, on) => {
  let release = () => {}
  const state: { list: unknown; env: Record<string, string>; opens?: number; closes?: number; openHeld?: Promise<void> } = {
    list: LIST,
    env: {},
    // The first start's ui.open is held; an opted-out start lands meanwhile.
    openHeld: new Promise<void>(resolve => {
      release = resolve
    }),
  }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))

  await $.session.start(START)
  // Waits for the first start's detached read to reach its held ui.open;
  // each probe is a round trip through the engine.
  const tick = async () => {
    await $.tool.call({ tool: 'Read', file_path: 'a.md' })
  }
  expect(await eventually(async () => (await tick(), state.opens))).toBe(1)
  state.env.OBSIDIAN_ROUTER_NO_VAULT_PANEL = 'true'
  await $.session.start(START)
  release()
  for (let i = 0; i < 20; i += 1) {
    await tick()
  }

  // The pane the first start opened is closed again, and none is live: the
  // model's binding calls redraw nothing.
  expect(state.closes).toBe(1)
  const before = calls.filter(c => c.tool === 'list_vaults').length
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__lock_vault', vault: 'main' })
  expect(calls.filter(c => c.tool === 'list_vaults').length).toBe(before)
})

test('a stale "Lier ce workspace" never replaces a binding made meanwhile', async ($, on) => {
  const unbound = { ...LIST, workspaceBinding: null }
  const state: { list: unknown } = { list: unbound }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:notes' })
  expect(await ui.find({ type: 'Button', key: 'setup-bind' })).toBeTruthy()

  // Another session binds the workspace to `main` after this pane drew.
  state.list = LIST
  await ui.press({ key: 'setup-bind' })
  expect(calls.some(c => c.tool === 'confirm_workspace_binding')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /Un principal a été choisi entre-temps \(main\)/ })).toBeTruthy()
  await ui.unmount()
})

test('a binding answer without `also` draws, and a click still sends a list', async ($, on) => {
  const { also: _dropped, ...bare } = LIST.workspaceBinding
  const state: { list: unknown } = { list: { ...LIST, workspaceBinding: bare } }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^SECONDAIRES : 0$/ })).toBeTruthy()
  await addVaults(ui, ['extra'])
  expect(calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args).toEqual({ vault: 'main', also: ['extra'], open: false, fromVaultPanel: true })
  await ui.unmount()
})

test("a read the previous session left running writes nothing into the next one", async ($, on) => {
  let release = () => {}
  const state: { list: unknown; env: Record<string, string>; held?: Promise<void> } = {
    list: LIST,
    env: {},
    // The first start's own read of the router is held.
    held: new Promise<void>(resolve => {
      release = resolve
    }),
  }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  const tick = async () => {
    await $.tool.call({ tool: 'Read', file_path: 'a.md' })
  }

  await $.session.start(START)
  expect(await eventually(async () => (await tick(), calls.some(c => c.tool === 'list_vaults') || undefined))).toBe(true)
  state.env.OBSIDIAN_ROUTER_NO_VAULT_PANEL = 'true'
  await $.session.start(START)
  release()
  for (let i = 0; i < 20; i += 1) {
    await tick()
  }

  // The opted-out session never read the router: its pane state is empty.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /lecture du router/i })).toBeTruthy()
  await ui.unmount()
})

test('the router is reached under the name mcp.connect gives for the plugin server', async ($, on) => {
  const servers: string[] = []
  mock.env(on, {})
  mock.clock(on)
  on('mcp.connect', (_, e) => {
    expect(e.server).toBe('router')

    // The session runs the same server under another name.
    return { value: { isConnected: true, server: 'router-as-the-session-names-it' } }
  })
  on('mcp.call', (_, e) => {
    if (e.server === 'claude-in-chrome') {
      return { value: { content: [{ type: 'text', text: '{}' }], isError: false } }
    }
    servers.push(e.server)

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))
  await begin($)
  expect(servers.length).toBeGreaterThan(0)
  expect([...new Set(servers)]).toEqual(['router-as-the-session-names-it'])
})

test('a router still starting at session start: the startup read retries, then opens the pane', async ($, on) => {
  let failures = 2
  let opens = 0
  mock.env(on, {})
  const clock = mock.clock(on)
  on('mcp.call', () => {
    if (failures > 0) {
      failures -= 1

      return { value: { content: [{ type: 'text', text: 'server not connected yet' }], isError: true } }
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => {
    opens += 1

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start(START)
  expect(opens).toBe(0)
  // Two failed reads, three seconds apart; the third answers.
  await clock.advance(3_000)
  await clock.advance(3_000)
  expect(opens).toBe(1)
})

test('a pane /vaults opened during the startup retries is not opened a second time', async ($, on) => {
  let failures = 1
  let opens = 0
  mock.env(on, {})
  const clock = mock.clock(on)
  on('mcp.call', (_, e) => {
    if (e.tool === 'list_vaults' && failures > 0) {
      failures -= 1

      return { value: { content: [{ type: 'text', text: 'server not connected yet' }], isError: true } }
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => {
    opens += 1

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))

  await $.session.start(START)
  // The first startup read failed; the person opens the pane by hand.
  await $.command.run({
    command: 'vaults',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(opens).toBe(1)
  // The startup retry now succeeds: the pane is already open.
  await clock.advance(3_000)
  expect(opens).toBe(1)
})

test('a router call that never answers at start is given up, and the next try fills the pane', async ($, on) => {
  let calls = 0
  let opens = 0
  mock.env(on, {})
  const clock = mock.clock(on)
  on('mcp.call', async (_, e) => {
    if (e.server === 'claude-in-chrome') {
      return { value: { content: [{ type: 'text', text: '{}' }], isError: false } }
    }
    calls += 1
    if (calls === 1) {
      // The first read hangs, as a call made while the server connects can.
      await new Promise(() => {})
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => {
    opens += 1

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start(START)
  expect(opens).toBe(0)
  // The hung read is given up after 15 s — a failure, so nothing opens yet…
  await clock.advance(15_000)
  expect(opens).toBe(0)
  expect(calls).toBe(1)
  // …and the next try, 3 s later, is a second call that answers.
  await clock.advance(3_000)
  expect(calls).toBe(2)
  expect(opens).toBe(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
  // Drawn with data: the pane starts no read of its own.
  expect(calls).toBe(2)
  await ui.unmount()
})

test('a pane the app drew on its own gets the redraws after the model binding calls', async ($, on) => {
  const state: { list: unknown } = { list: LIST }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  // The session starts with a router that never answers: no pane is opened by
  // the module, and the tries give up.
  state.list = undefined
  await $.session.start(START)
  // The app draws the pane anyway (restored layout): it shows the failed read.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeFalsy()
  // The router is up now, and the model changes the binding.
  state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['notes'] } }
  const before = calls.filter(c => c.tool === 'list_vaults').length
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__lock_vault', vault: 'main' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^SECONDAIRES : 1$/ }))).toBeTruthy()
  expect(calls.filter(c => c.tool === 'list_vaults').length).toBe(before + 1)
  await ui.unmount()
})

test('the open-all for several closed local vaults is a button like the refresh, never a plain line', async ($, on) => {
  // docs made local and closed: two bound local vaults do not answer, the plural label.
  const vaults = LIST.vaults.map(v => (v.name === 'docs' ? { name: 'docs', type: 'local', online: false } : v))
  wire(on, { list: { ...LIST, vaults } })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const button = await ui.find({ type: 'Button', key: 'open-closed' })
    expect(button?.props?.label).toBe('Ouvrir les 2 vaults locaux fermés')
    expect(button?.props?.variant).toBe('secondary')
    expect(button?.props?.plain).toBeUndefined()
    await ui.unmount()
  }
})

test('the layout: a status line, every secondary as a tile, no vault to add in "Vaults en cours", a filter over secondaries', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // main and docs answer, notes does not: 3 bound, 1 to check.
    expect(await ui.find({ type: 'Text', text: /^3 liés · 1 à vérifier$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Mis à jour à / })).toBeTruthy()
    // The closed secondary is a tile like the others, and the open-all is in the status line.
    expect(await ui.find({ key: 'mode-notes' })).toBeTruthy()
    expect(await ui.find({ key: 'mode-docs' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'open-closed' })).toBeTruthy()
    // No vault to add under the vaults in use, while there is a primary: they are the
    // "Ajouter un vault" tab's (maintainer, from a sketch).
    expect(await ui.find({ type: 'Button', key: 'toggle-add' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'tab-locaux' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'pick-left-extra' })).toBeFalsy()
    await ui.unmount()
  }

  // The filter narrows the secondaries.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'filter', text: 'nothing-matches', kind: 'change' })
  expect(await ui.find({ key: 'mode-docs' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Aucun secondaire ne correspond au filtre\.$/ })).toBeTruthy()
  await ui.input({ key: 'filter', text: '', kind: 'change' })
  expect(await ui.find({ key: 'mode-docs' })).toBeTruthy()
  await ui.unmount()
})

// The setup form of a workspace with no primary (v0.128.0): what its tests share.
const UNBOUND_LIST = { ...LIST, workspaceBinding: null }
const setupSent = (calls: { tool: string; args: Record<string, unknown> }[]) =>
  calls.filter(c => c.tool === 'confirm_workspace_binding').map(c => c.args)
// The names in a column of the form, top to bottom.
const stageRows = async (ui: { drawn(): Promise<unknown> }, side: 'left' | 'right') =>
  nodesOf(await ui.drawn())
    .map(n => keyOf(n) ?? '')
    .filter(k => k.startsWith(`stagerow-${side}-`))
    .map(k => k.replace(`stagerow-${side}-`, ''))
const setupMenu = async (ui: { drawn(): Promise<unknown> }) =>
  nodesOf(await ui.drawn()).find(n => n.type === 'Select' && keyOf(n) === 'setup-primary-select')

test('with no primary yet, the setup form is there without asking: a menu for the primary, two columns for the secondaries', async ($, on) => {
  const calls = wire(on, { list: UNBOUND_LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  // The menu: nothing chosen at first, then every vault A → Z with its place,
  // and its state when it does not answer — closed, or not probed yet.
  const menu = await setupMenu(ui)
  expect(menu?.props?.value).toBe('-')
  expect(menu?.props?.options).toEqual([
    { value: '-', label: '— Choisir un vault —' },
    // Registered, not loaded yet: offered all the same, as it always was.
    { value: 'v:closed', label: 'closed (local · état inconnu)' },
    { value: 'v:docs', label: 'docs (distant)' },
    { value: 'v:extra', label: 'extra (distant)' },
    { value: 'v:main', label: 'main (distant)' },
    { value: 'v:notes', label: 'notes (local · fermé)' },
  ])
  // The two columns of "Ajouter un vault", nothing chosen yet.
  expect(nodes.some(n => keyOf(n) === 'add-available')).toBe(true)
  expect(nodes.some(n => keyOf(n) === 'add-bound')).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^Vaults disponibles · 5$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Vaults sélectionnés · 0$/ })).toBeTruthy()
  // No tile to scroll through any more, no tab over them, and nothing of what
  // only a bound workspace has: the secondaries' section, the legend.
  expect(nodes.some(n => /^av-/.test(keyOf(n) ?? ''))).toBe(false)
  expect(await ui.find({ type: 'Button', key: 'tab-locaux' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^SECONDAIRES : / })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Droits/ })).toBeFalsy()
  // The form stands under the pane's own headings, said once each, and says
  // "principal" in no other line until something is missing.
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^SECONDAIRES \(facultatif\) :$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Aucun vault principal/ })).toBeFalsy()
  // Nothing bound: "0 lié", not "tous ouverts", and no green dot over it.
  expect(await ui.find({ type: 'Text', text: /^0 lié$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /tous ouverts/ })).toBeFalsy()
  expect(nodes.some(n => n.type === 'Text' && textOf(n) === '●' && n.props?.color === 'success')).toBe(false)
  // 50 columns: the two boxes are one under the other, and the keys say so.
  expect((await ui.find({ type: 'Button', key: 'add-move-right' }))?.props?.label).toBe('↓ Ajouter')
  expect((await ui.find({ type: 'Button', key: 'add-move-left' }))?.props?.label).toBe('↑ Retirer')
  expect(await ui.find({ type: 'Text', text: /puis ↓ pour les sélectionner ou ↑ pour les retirer\.$/ })).toBeTruthy()
  // The ticks are the form's own: none of "Ajouter un vault"'s keys, whose arrows write.
  expect(nodes.some(n => /^pick-/.test(keyOf(n) ?? ''))).toBe(false)
  // Without a primary the key sends nothing, and says what is missing.
  expect(await ui.find({ type: 'Text', text: /^Choisis d’abord le vault principal\.$/ })).toBeTruthy()
  await ui.press({ key: 'setup-bind' })
  expect(setupSent(calls)).toEqual([])
  // The key sits right under the primary's menu, above the optional
  // secondaries: binding to one vault alone needs no scrolling past them.
  const setupOrder = ['setup-primary', 'setup-actions', 'setup-secondaries', 'setup-create'].map(key =>
    nodes.findIndex(n => keyOf(n) === key),
  )
  expect(setupOrder.every(index => index >= 0)).toBe(true)
  expect(setupOrder).toEqual([...setupOrder].sort((x, y) => x - y))
  // Creating one is still a press away.
  expect((await ui.find({ type: 'Button', key: 'primary-setup' }))?.props?.label).toBe('Créer un vault')
  await ui.unmount()
  // Wide enough for two columns side by side: sideways arrows.
  const wide = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect((await wide.find({ type: 'Button', key: 'add-move-right' }))?.props?.label).toBe('→')
  expect(await wide.find({ type: 'Text', text: /puis → pour les sélectionner ou ← pour les retirer\.$/ })).toBeTruthy()
  expect(nodesOf(await wide.drawn()).find(n => keyOf(n) === 'add-columns')?.props?.flexDirection).toBe('row')
  await wide.unmount()
})

test('the setup form stages the secondaries and binds primary and secondaries in ONE write', async ($, on) => {
  const state: { list: unknown; answers?: Record<string, () => unknown>; toasts: string[] } = { list: UNBOUND_LIST, toasts: [] }
  const calls = wire(on, state)
  const launched = launches(on)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await stageRows(ui, 'left')).toEqual(['closed', 'docs', 'extra', 'main', 'notes'])

  // The primary leaves the left column: a vault is one or the other.
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  expect(await stageRows(ui, 'left')).toEqual(['closed', 'docs', 'extra', 'notes'])
  expect(await ui.find({ type: 'Text', text: /^Vaults disponibles · 4$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Principal : main, sans secondaire\.$/ })).toBeTruthy()

  // → stages the ticked names: nothing is written.
  await ui.press({ key: 'stage-left-docs' })
  await ui.press({ key: 'stage-left-extra' })
  await ui.press({ key: 'add-move-right' })
  expect(await stageRows(ui, 'left')).toEqual(['closed', 'notes'])
  expect(await stageRows(ui, 'right')).toEqual(['docs', 'extra'])
  expect(await ui.find({ type: 'Text', text: /^Vaults disponibles · 2$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Vaults sélectionnés · 2$/ })).toBeTruthy()
  expect(setupSent(calls)).toEqual([])
  expect(await ui.find({ type: 'Text', text: /^Principal : main, avec 2 secondaires\.$/ })).toBeTruthy()

  // ← takes one back.
  await ui.press({ key: 'stage-right-extra' })
  await ui.press({ key: 'add-move-left' })
  expect(await stageRows(ui, 'right')).toEqual(['docs'])
  expect(await stageRows(ui, 'left')).toEqual(['closed', 'extra', 'notes'])
  expect(await ui.find({ type: 'Text', text: /^Principal : main, avec 1 secondaire\.$/ })).toBeTruthy()

  // A staged secondary chosen as primary is no longer a secondary; "nothing
  // chosen" puts the primary back among the offered ones.
  await ui.select({ key: 'setup-primary-select', value: 'v:docs' })
  expect(await stageRows(ui, 'right')).toEqual([])
  expect(await stageRows(ui, 'left')).toEqual(['closed', 'extra', 'main', 'notes'])
  await ui.select({ key: 'setup-primary-select', value: '-' })
  expect((await setupMenu(ui))?.props?.value).toBe('-')
  expect(await stageRows(ui, 'left')).toEqual(['closed', 'docs', 'extra', 'main', 'notes'])
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  await ui.press({ key: 'stage-left-docs' })
  await ui.press({ key: 'add-move-right' })
  expect(setupSent(calls)).toEqual([])

  // One write. With secondaries the router is told to open nothing (it opens
  // all the bound vaults or none); the primary answers, so nothing is launched.
  // The router answers with the binding it recorded, as the real one does.
  state.answers = {
    confirm_workspace_binding: () => {
      state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['docs'] } }

      return { ok: true }
    },
  }
  await ui.press({ key: 'setup-bind' })
  expect(setupSent(calls)).toEqual([{ vault: 'main', also: ['docs'], open: false, fromVaultPanel: true }])
  expect(launched.filter(argv => argv.some(part => part.includes('obsidian')))).toEqual([])
  expect(state.toasts).toContain('main principal, 1 secondaire lié')
  // The form gives way to the tiles.
  expect(await ui.find({ key: 'primary-row' })).toBeTruthy()
  expect(await ui.find({ key: 'sec-docs' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'setup-bind' })).toBeFalsy()
  await ui.unmount()
})

test('the setup form launches no secondary, and opens a closed local PRIMARY itself when the router was told to open nothing', async ($, on) => {
  const list = { ...LOCAL_LIST, workspaceBinding: null }
  const calls = wire(on, { list, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes', 'M:\\Drive\\Lost'])
  const launched: (readonly string[])[] = []
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // A closed local primary, a closed local secondary.
  await ui.select({ key: 'setup-primary-select', value: 'v:notes' })
  await ui.press({ key: 'stage-left-lost' })
  await ui.press({ key: 'add-move-right' })
  await ui.press({ key: 'setup-bind' })
  expect(setupSent(calls)).toEqual([{ vault: 'notes', also: ['lost'], open: false, fromVaultPanel: true }])
  // The primary alone is opened; `lost` (id1) is not.
  expect(launched).toEqual([['cmd', '/c', 'start', '', 'obsidian://open?vault=id0']])
  await ui.unmount()
})

test('the setup form launches nothing while the console keeps local vaults out of Obsidian', async ($, on) => {
  const stored: Record<string, unknown> = { openers: { obsidian: false, browser: true, claude: true } }
  on('store.get', (_, e) => ({ value: stored[e.key] }))
  const list = { ...LOCAL_LIST, workspaceBinding: null }
  const calls = wire(on, { list, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes', 'M:\\Drive\\Lost'])
  const launched = launches(on)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:notes' })
  await ui.press({ key: 'stage-left-lost' })
  await ui.press({ key: 'add-move-right' })
  await ui.press({ key: 'setup-bind' })
  expect(setupSent(calls)).toEqual([{ vault: 'notes', also: ['lost'], open: false, fromVaultPanel: true }])
  expect(launched.filter(argv => argv.some(part => part.includes('obsidian')))).toEqual([])
  await ui.unmount()
})

test('the setup form, local vaults kept out of Obsidian: a primary alone is bound with open:false too', async ($, on) => {
  const stored: Record<string, unknown> = { openers: { obsidian: false, browser: true, claude: true } }
  on('store.get', (_, e) => ({ value: stored[e.key] }))
  const calls = wire(on, { list: { ...LOCAL_LIST, workspaceBinding: null }, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes'])
  const launched = launches(on)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await bindPrimary(ui, 'notes')
  expect(setupSent(calls)).toEqual([{ vault: 'notes', open: false, fromVaultPanel: true }])
  expect(launched.filter(argv => argv.some(part => part.includes('obsidian')))).toEqual([])
  await ui.unmount()
})

test('the secondaries stand in the order they were chosen: the one sent, the one the tiles keep', async ($, on) => {
  const calls = wire(on, { list: UNBOUND_LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  await ui.press({ key: 'stage-left-notes' })
  await ui.press({ key: 'add-move-right' })
  await ui.press({ key: 'stage-left-docs' })
  await ui.press({ key: 'add-move-right' })
  expect(await stageRows(ui, 'right')).toEqual(['notes', 'docs'])
  await ui.press({ key: 'setup-bind' })
  expect(setupSent(calls).at(-1)?.also).toEqual(['notes', 'docs'])
  await ui.unmount()
})

test('a workspace bound by someone else while a search stood in the setup form: "Ajouter un vault" starts unfiltered', async ($, on) => {
  const state: { list: unknown } = { list: UNBOUND_LIST }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'add-search', text: 'zzz', kind: 'change' })
  state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: [] } }
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ key: 'primary-row' })).toBeTruthy()
  await showTab(ui, 'nav-add')
  expect((await ui.find({ key: 'add-search' }))?.props?.value).toBe('')
  expect(await ui.find({ type: 'Button', key: 'pick-left-extra' })).toBeTruthy()
  await ui.unmount()
})

test('the setup form with a primary alone leaves the opening to the router, as a "Principal" key did', async ($, on) => {
  const list = { ...LOCAL_LIST, workspaceBinding: null }
  const calls = wire(on, { list, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes'])
  const launched = launches(on)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await bindPrimary(ui, 'notes')
  expect(setupSent(calls)).toEqual([{ vault: 'notes', fromVaultPanel: true }])
  expect(launched.filter(argv => argv.some(part => part.includes('obsidian')))).toEqual([])
  await ui.unmount()
})

test('the setup form on a surface with no menu (the phone): radios for the primary, the secondaries behind a key', async ($, on) => {
  const calls = wire(on, { list: UNBOUND_LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'mobile' })
  expect(nodesOf(await ui.drawn()).some(n => n.type === 'Select')).toBe(false)
  expect((await ui.find({ type: 'Button', key: 'radio-notes' }))?.props?.label).toBe('○ notes')
  // The secondaries are optional: folded, so that the button is in sight.
  expect(nodesOf(await ui.drawn()).some(n => keyOf(n) === 'add-columns')).toBe(false)
  expect(await ui.find({ type: 'Button', key: 'setup-secondaries-open' })).toBeTruthy()

  // Once chosen, the primary alone is shown, with a key to change it.
  await ui.press({ key: 'radio-notes' })
  expect(await ui.find({ type: 'Text', text: /^◉ notes$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'radio-docs' })).toBeFalsy()
  await ui.press({ key: 'setup-change' })
  expect(await ui.find({ type: 'Button', key: 'radio-docs' })).toBeTruthy()
  await ui.press({ key: 'radio-notes' })

  // The secondaries, asked for: the same two columns, stacked.
  await ui.press({ key: 'setup-secondaries-open' })
  expect(nodesOf(await ui.drawn()).some(n => keyOf(n) === 'add-columns')).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'setup-secondaries-open' })).toBeFalsy()

  await ui.press({ key: 'setup-bind' })
  expect(setupSent(calls)).toEqual([{ vault: 'notes', fromVaultPanel: true }])
  await ui.unmount()
})

test('a refused setup says why and keeps what was composed: the same write goes again', async ($, on) => {
  const state: { list: unknown; refuse?: string; refuseText?: string } = {
    list: UNBOUND_LIST,
    refuse: 'confirm_workspace_binding',
    refuseText: 'confirm_workspace_binding: vault main is not reachable',
  }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  await ui.press({ key: 'stage-left-docs' })
  await ui.press({ key: 'add-move-right' })
  await ui.press({ key: 'setup-bind' })
  // Sent, refused, said.
  expect(setupSent(calls).length).toBe(1)
  expect(await ui.find({ type: 'Text', text: /vault main is not reachable/ })).toBeTruthy()
  // Still composed.
  expect((await setupMenu(ui))?.props?.value).toBe('v:main')
  expect(await stageRows(ui, 'right')).toEqual(['docs'])
  // The refusal lifted: the same press sends the same write.
  state.refuse = undefined
  await ui.press({ key: 'setup-bind' })
  const sent = setupSent(calls)
  expect(sent.length).toBe(2)
  expect(sent[1]).toEqual(sent[0])
  expect(sent[1]).toEqual({ vault: 'main', also: ['docs'], open: false, fromVaultPanel: true })
  await ui.unmount()
})

test('no name of a vault forges a key of the setup form, nor the "nothing chosen" of its menu', async ($, on) => {
  // Names made of the form's own words: "row-abc" beside "abc", a vault named
  // as the menu's first value, as a part of the form, as a radio's row.
  const names = ['abc', 'row-abc', '-', '::none::', 'notes', 'select', 'row-notes', 'left-abc']
  const list = { workspaceBinding: null, vaults: names.map(name => ({ name, type: 'remote', online: false })), disabled: [] }
  const calls = wire(on, { list })
  for (const surface of ['desktop', 'mobile'] as const) {
    // A session each: the second starts on an empty form.
    await begin($)
    const ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'mobile') {
      // An unreachable remote primary draws its note under the radios.
      await ui.press({ key: 'radio-notes' })
      await ui.press({ key: 'setup-secondaries-open' })
    } else {
      // The menu's values are all different, and "-" the vault is not "nothing chosen".
      const values = (((await setupMenu(ui))?.props?.options as { value: string }[]) ?? []).map(o => o.value)
      expect(new Set(values).size).toBe(names.length + 1)
      await ui.select({ key: 'setup-primary-select', value: 'v:-' })
      expect((await setupMenu(ui))?.props?.value).toBe('v:-')
      await ui.select({ key: 'setup-primary-select', value: 'v:notes' })
    }
    const keys = nodesOf(await ui.drawn())
      .map(n => keyOf(n))
      .filter((k): k is string => Boolean(k))
    const twice = keys.filter((k, at) => keys.indexOf(k) !== at)
    expect(twice).toEqual([])
    await ui.press({ key: 'stage-left-row-abc' })
    await ui.press({ key: 'add-move-right' })
    await ui.press({ key: 'setup-bind' })
    expect(setupSent(calls).at(-1)).toEqual({ vault: 'notes', also: ['row-abc'], open: false, fromVaultPanel: true })
    expect(setupSent(calls).length).toBe(surface === 'desktop' ? 1 : 2)
    await ui.unmount()
  }
})

test('the lists of the setup form unfold apart: the radios unfolded leave the offered rows cut, and "Réduire" is not offered to a short search', async ($, on) => {
  const many = Array.from({ length: 12 }, (_, i) => ({ name: `v${String(i + 1).padStart(2, '0')}`, type: 'remote', online: true }))
  wire(on, { list: { workspaceBinding: null, vaults: many, disabled: [] } })
  await begin($)
  const phone = await $.ui.mount({ ...PANE, surface: 'mobile' })
  const radios = async () => nodesOf(await phone.drawn()).filter(n => /^radiorow-/.test(keyOf(n) ?? '')).length
  expect(await radios()).toBe(8)
  await phone.press({ key: 'setup-more-radios' })
  expect(await radios()).toBe(12)
  // A late primary, then the secondaries: their list is still cut.
  await phone.press({ key: 'radio-v12' })
  await phone.press({ key: 'setup-secondaries-open' })
  expect((await stageRows(phone, 'left')).length).toBe(8)
  expect((await phone.find({ type: 'Button', key: 'setup-more' }))?.props?.label).toBe('Afficher les 3 autres')
  await phone.unmount()

  // Unfolded, then searched down to one row: nothing to fold back.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'setup-more' })
  expect((await ui.find({ type: 'Button', key: 'setup-more' }))?.props?.label).toBe('Réduire la liste')
  await ui.input({ key: 'add-search', text: 'v03', kind: 'change' })
  expect(await stageRows(ui, 'left')).toEqual(['v03'])
  expect(await ui.find({ type: 'Button', key: 'setup-more' })).toBeFalsy()
  await ui.unmount()
})

test('a new session starts on an empty setup form, and a press left over from the last one holds nothing', async ($, on) => {
  const calls = wire(on, { list: UNBOUND_LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  await ui.press({ key: 'stage-left-docs' })
  await ui.press({ key: 'add-move-right' })
  await ui.unmount()
  await begin($)
  const again = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await setupMenu(again))?.props?.value).toBe('-')
  expect(await stageRows(again, 'right')).toEqual([])
  await bindPrimary(again, 'docs')
  expect(setupSent(calls)).toEqual([{ vault: 'docs', fromVaultPanel: true }])
  await again.unmount()
})

test('the search typed in the setup form does not follow into "Ajouter un vault" once bound', async ($, on) => {
  const state: { list: unknown; answers?: Record<string, () => unknown> } = { list: UNBOUND_LIST }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'add-search', text: 'zzz', kind: 'change' })
  state.answers = {
    confirm_workspace_binding: () => {
      state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: [] } }

      return { ok: true }
    },
  }
  await bindPrimary(ui, 'main')
  await showTab(ui, 'nav-add')
  expect((await ui.find({ key: 'add-search' }))?.props?.value).toBe('')
  expect(await ui.find({ type: 'Button', key: 'pick-left-extra' })).toBeTruthy()
  await ui.unmount()
})

test('"Ajouter un vault": a refused → keeps its ticks, a done one clears only what it moved', async ($, on) => {
  const state: { list: unknown; refuse?: string; answers?: Record<string, () => unknown> } = { list: LIST, refuse: 'confirm_workspace_binding' }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await showTab(ui, 'nav-add')
  await ui.press({ key: 'pick-left-extra' })
  await ui.press({ key: 'add-move-right' })
  expect((await ui.find({ type: 'Button', key: 'pick-left-extra' }))?.props?.label).toBe('☑ extra')
  state.refuse = undefined
  // The router answers with the binding it recorded, as the real one does.
  state.answers = {
    confirm_workspace_binding: () => {
      state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'notes', 'extra'] } }

      return { ok: true }
    },
  }
  // A second tick, hidden by the search: it is not moved, and it stays ticked.
  await ui.press({ key: 'pick-left-closed' })
  await ui.input({ key: 'add-search', text: 'ex', kind: 'change' })
  await ui.press({ key: 'add-move-right' })
  expect(await eventually(async () => ((await ui.find({ type: 'Button', key: 'pick-right-extra' })) ? true : undefined))).toBe(true)
  await ui.input({ key: 'add-search', text: '', kind: 'change' })
  expect((await ui.find({ type: 'Button', key: 'pick-left-closed' }))?.props?.label).toBe('☑ closed')
  // `extra` taken out again comes back unticked at the left: its tick left
  // with the write that moved it — and so does the right one's.
  state.answers = {
    confirm_workspace_binding: () => {
      state.list = LIST

      return { ok: true }
    },
  }
  await ui.press({ key: 'pick-right-extra' })
  await ui.press({ key: 'add-move-left' })
  expect(await eventually(async () => ((await ui.find({ type: 'Button', key: 'pick-left-extra' })) ? true : undefined))).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'pick-left-extra' }))?.props?.label).toBe('☐ extra')
  state.answers = {
    confirm_workspace_binding: () => {
      state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'notes', 'extra'] } }

      return { ok: true }
    },
  }
  await ui.press({ key: 'pick-left-closed' })
  await ui.press({ key: 'pick-left-extra' })
  await ui.press({ key: 'add-move-right' })
  expect(await eventually(async () => ((await ui.find({ type: 'Button', key: 'pick-right-extra' })) ? true : undefined))).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'pick-right-extra' }))?.props?.label).toBe('☐ extra')
  await ui.unmount()
})

test('a setup write that went through the stale retry still gives way to the tiles, before the read-back', async ($, on) => {
  let release: () => void = () => undefined
  const state: Parameters<typeof wire>[1] = {
    list: { ...UNBOUND_LIST, workspaceBindingOnFile: { digest: 'e'.repeat(64), vault: null, also: [] } },
    refuseOnce: 'confirm_workspace_binding',
    refuseText: 'confirm_workspace_binding: this workspace binding entry now differs from the one that diagnostic described',
  }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  await ui.press({ key: 'stage-left-notes' })
  await ui.press({ key: 'stage-left-docs' })
  await ui.press({ key: 'add-move-right' })
  // The second write is accepted; the read-back after it is held.
  state.answers = {
    confirm_workspace_binding: () => {
      state.held = new Promise<void>(resolve => {
        release = resolve
      })

      return { ok: true }
    },
  }
  await ui.press({ key: 'setup-bind' })
  expect(setupSent(calls).length).toBe(2)
  // No read has said "bound" yet (the list still says unbound, and is held):
  // the tiles are drawn all the same, the secondaries in the order sent, and
  // no form is left to press again.
  expect(await ui.find({ key: 'primary-row' })).toBeTruthy()
  const tiles = nodesOf(await ui.drawn())
    .map(n => keyOf(n) ?? '')
    .filter(k => /^sec-(docs|notes)$/.test(k))
  expect(tiles).toEqual(setupSent(calls)[1]!.also === undefined ? [] : (setupSent(calls)[1]!.also as string[]).map(n => `sec-${n}`))
  expect(await ui.find({ type: 'Button', key: 'setup-bind' })).toBeFalsy()
  release()
  await ui.unmount()
})

test('a press on "Lier ce workspace" that lands after a new session started leaves that session alone', async ($, on) => {
  let release: () => void = () => undefined
  const state: Parameters<typeof wire>[1] = { list: UNBOUND_LIST }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  // The press reads the binding first: that read is held.
  state.held = new Promise<void>(resolve => {
    release = resolve
  })
  const reads = () => calls.filter(c => c.tool === 'list_vaults').length
  const readsBefore = reads()
  const pressed = ui.press({ key: 'setup-bind' })
  // The press's own read is the one held (not a later one of the new start).
  expect(await eventually(async () => (reads() > readsBefore ? true : undefined))).toBe(true)
  expect(state.held).toBeUndefined()
  // A new session starts meanwhile, and composes its own form in the pane
  // that stayed up.
  await begin($)
  const again = ui
  await again.select({ key: 'setup-primary-select', value: 'v:docs' })
  await again.press({ key: 'stage-left-extra' })
  await again.press({ key: 'add-move-right' })
  release()
  await pressed.catch(() => undefined)
  // The old press sent nothing: its session was over when its read came back.
  // (Given every chance to: the handler outlives the press that started it.)
  expect(await eventually(async () => (setupSent(calls).length > 0 ? true : undefined))).toBeUndefined()
  expect(await again.find({ key: 'primary-row' })).toBeFalsy()
  // Nor does it say anything in the new session's pane.
  expect(await again.find({ type: 'Text', text: /overtaken|entre-temps/ })).toBeFalsy()
  // What the new session composed is still there, and its own press is not
  // held back.
  expect(await eventually(async () => ((await setupMenu(again))?.props?.value === 'v:docs' ? true : undefined))).toBe(true)
  expect(await stageRows(again, 'right')).toEqual(['extra'])
  const before = setupSent(calls).length
  await again.press({ key: 'setup-bind' })
  expect(setupSent(calls).length).toBe(before + 1)
  expect(setupSent(calls).at(-1)).toEqual({ vault: 'docs', also: ['extra'], open: false, fromVaultPanel: true })
  await ui.unmount()
})

test('the setup form opens the primary only on the evidence of its 💎: not one never probed, not one Obsidian does not list', async ($, on) => {
  const cases = [
    // Never probed.
    { online: null as boolean | null, known: ['C:\\VAULTS\\Notes'] },
    // Closed, in a folder Obsidian has never listed.
    { online: false as boolean | null, known: ['C:\\ELSEWHERE'] },
  ]
  const state: Parameters<typeof wire>[1] = { list: UNBOUND_LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } }
  const calls = wire(on, state)
  let known: string[] = []
  on('fs.read', (_, e) => {
    if (/obsidian[\\/]obsidian\.json$/.test(e.path)) {
      return { value: JSON.stringify({ vaults: Object.fromEntries(known.map((p, i) => [`id${i}`, { path: p }])) }) }
    }
    throw new Error(`no such file: ${e.path}`)
  })
  const launched = launches(on)
  for (const one of cases) {
    known = one.known
    state.list = {
      ...LOCAL_LIST,
      workspaceBinding: null,
      vaults: LOCAL_LIST.vaults.map(v => (v.name === 'notes' ? { ...v, online: one.online } : v)),
    }
    await begin($)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.select({ key: 'setup-primary-select', value: 'v:notes' })
    await ui.press({ key: 'stage-left-main' })
    await ui.press({ key: 'add-move-right' })
    await ui.press({ key: 'setup-bind' })
    expect(setupSent(calls).at(-1)).toEqual({ vault: 'notes', also: ['main'], open: false, fromVaultPanel: true })
    expect(launched.filter(argv => argv.some(part => part.includes('obsidian')))).toEqual([])
    await ui.unmount()
  }
})

test('two presses on "Lier ce workspace" before the first one lands send ONE write', async ($, on) => {
  const calls = wire(on, { list: UNBOUND_LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  await Promise.all([ui.press({ key: 'setup-bind' }), ui.press({ key: 'setup-bind' })])
  expect(await eventually(async () => (setupSent(calls).length > 0 ? true : undefined))).toBe(true)
  await ui.find({ key: 'primary-row' })
  expect(setupSent(calls)).toEqual([{ vault: 'main', fromVaultPanel: true }])
  await ui.unmount()
})

test('what was composed in the setup form never leaks: not into "Ajouter un vault" once bound elsewhere, not back after an unbind', async ($, on) => {
  const state: { list: unknown } = { list: UNBOUND_LIST }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Composed and ticked, not sent.
  await ui.select({ key: 'setup-primary-select', value: 'v:docs' })
  await ui.press({ key: 'stage-left-notes' })
  await ui.press({ key: 'add-move-right' })
  await ui.press({ key: 'stage-left-extra' })
  await ui.press({ key: 'stage-right-notes' })

  // Another session binds the workspace: main, with docs and notes.
  state.list = LIST
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ key: 'primary-row' })).toBeTruthy()
  // "Ajouter un vault": nothing ticked on either side — → and ← write there.
  await showTab(ui, 'nav-add')
  expect((await ui.find({ type: 'Button', key: 'pick-left-extra' }))?.props?.label).toBe('☐ extra')
  expect((await ui.find({ type: 'Button', key: 'pick-right-notes' }))?.props?.label).toBe('☐ notes')
  await ui.press({ key: 'add-move-right' })
  await ui.press({ key: 'add-move-left' })
  expect(setupSent(calls)).toEqual([])

  // Unbound again, later: an empty form, not the old draft.
  await showTab(ui, 'nav-vaults')
  state.list = UNBOUND_LIST
  await ui.press({ key: 'refresh' })
  expect((await setupMenu(ui))?.props?.value).toBe('-')
  expect(await stageRows(ui, 'right')).toEqual([])
  expect((await ui.find({ type: 'Button', key: 'stage-left-extra' }))?.props?.label).toBe('☐ extra')
  await ui.unmount()
})

test('a vault the router drops leaves the setup draft for good: registered again under the same name, it is not chosen by itself', async ($, on) => {
  const state: { list: unknown } = { list: UNBOUND_LIST }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:main' })
  await ui.press({ key: 'stage-left-extra' })
  await ui.press({ key: 'add-move-right' })
  expect(await stageRows(ui, 'right')).toEqual(['extra'])

  // `extra` and the primary are unregistered, then registered again.
  state.list = { ...UNBOUND_LIST, vaults: LIST.vaults.filter(v => v.name !== 'extra' && v.name !== 'main') }
  await ui.press({ key: 'refresh' })
  expect(await stageRows(ui, 'right')).toEqual([])
  expect((await setupMenu(ui))?.props?.value).toBe('-')
  state.list = UNBOUND_LIST
  await ui.press({ key: 'refresh' })
  expect(await stageRows(ui, 'right')).toEqual([])
  expect((await setupMenu(ui))?.props?.value).toBe('-')
  expect(await stageRows(ui, 'left')).toEqual(['closed', 'docs', 'extra', 'main', 'notes'])
  await ui.press({ key: 'setup-bind' })
  expect(setupSent(calls)).toEqual([])
  await ui.unmount()
})

test('the setup form moves only the ticks in sight: a name the search hides stays where it is', async ($, on) => {
  wire(on, { list: UNBOUND_LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'stage-left-docs' })
  await ui.input({ key: 'add-search', text: 'ex', kind: 'change' })
  expect(await stageRows(ui, 'left')).toEqual(['extra'])
  // What matches, of what is offered.
  expect(await ui.find({ type: 'Text', text: /^Vaults disponibles · 1 \/ 5$/ })).toBeTruthy()
  // → is not lit, and moves nothing: `docs` is ticked out of sight.
  expect((await ui.find({ type: 'Button', key: 'add-move-right' }))?.props?.variant).toBe('secondary')
  await ui.press({ key: 'add-move-right' })
  expect(await stageRows(ui, 'right')).toEqual([])
  await ui.press({ key: 'stage-left-extra' })
  await ui.press({ key: 'add-move-right' })
  expect(await stageRows(ui, 'right')).toEqual(['extra'])
  // The search cleared: `docs` is still ticked, still at the left.
  await ui.input({ key: 'add-search', text: '', kind: 'change' })
  expect((await ui.find({ type: 'Button', key: 'stage-left-docs' }))?.props?.label).toBe('☑ docs')
  await ui.unmount()
})

test('with many vaults the setup form shows the first rows, the rest behind a key: the button stays in sight', async ($, on) => {
  const many = Array.from({ length: 12 }, (_, i) => ({ name: `v${String(i + 1).padStart(2, '0')}`, type: 'remote', online: true }))
  wire(on, { list: { workspaceBinding: null, vaults: many, disabled: [] } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await stageRows(ui, 'left')).length).toBe(8)
  expect(await ui.find({ type: 'Text', text: /^Vaults disponibles · 12$/ })).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: 'setup-more' }))?.props?.label).toBe('Afficher les 4 autres')
  // The menu holds them all, whatever the list shows.
  expect(((await setupMenu(ui))?.props?.options as unknown[]).length).toBe(13)
  await ui.press({ key: 'setup-more' })
  expect((await stageRows(ui, 'left')).length).toBe(12)
  expect((await ui.find({ type: 'Button', key: 'setup-more' }))?.props?.label).toBe('Réduire la liste')
  // Folded back, a ticked row past the eighth stays in sight.
  await ui.press({ key: 'stage-left-v11' })
  await ui.press({ key: 'setup-more' })
  expect(await stageRows(ui, 'left')).toEqual(['v01', 'v02', 'v03', 'v04', 'v05', 'v06', 'v07', 'v08', 'v11'])
  expect((await ui.find({ type: 'Button', key: 'setup-more' }))?.props?.label).toBe('Afficher les 3 autres')
  // The search reaches the hidden ones.
  await ui.input({ key: 'add-search', text: 'v12', kind: 'change' })
  expect(await stageRows(ui, 'left')).toEqual(['v12'])
  await ui.unmount()
})

test('unbound: "no primary", then the openVaults callable by name, and never a default (router v0.126.0)', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: null, vaultReach: 'declared', openVaults: ['notes', 'extra', 'gone'] } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Only the open vaults this session actually loaded; `gone` is not one.
  expect(await ui.find({ type: 'Text', text: /^Joignables en les nommant \(openVaults\) : notes, extra$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Aucun vault par défaut/ })).toBeTruthy()
  // Still offered for binding, below.
  expect(await ui.find({ type: 'Button', key: 'setup-bind' })).toBeTruthy()
  await ui.unmount()
})

test('unbound with a HOST default: the panel names it instead of saying "no default"', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: null, vaultReach: 'declared', openVaults: ['notes'], defaultVault: 'notes' } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Défaut posé hors de ce projet \(hôte\) : notes\./ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Aucun vault par défaut/ })).toBeFalsy()
  await ui.unmount()
})

test('unbound, no openVaults (vaultReach unset): the default status is still said — host default or none', async ($, on) => {
  const state = { list: { ...LIST, workspaceBinding: null, openVaults: [], defaultVault: 'notes' } as unknown }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Joignables en les nommant/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Défaut posé hors de ce projet \(hôte\) : notes\./ })).toBeTruthy()
  await ui.unmount()
})

test('unbound, no openVaults, no host default: "Aucun vault par défaut"', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: null, openVaults: [], defaultVault: null } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Aucun vault par défaut/ })).toBeTruthy()
  await ui.unmount()
})

test('unbound, an older router (no openVaults field): no default status claimed either way', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: null, defaultVault: 'main' } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Défaut posé hors de ce projet/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Aucun vault par défaut/ })).toBeFalsy()
  await ui.unmount()
})

test('unbound under a session lock: no default line — unnamed calls go to the locked vault, which its own line says', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: null, openVaults: [], defaultVault: null, lockedTo: 'extra' } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Aucun vault par défaut/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Défaut posé hors de ce projet/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /verrouillé sur extra/ })).toBeTruthy()
  await ui.unmount()
})

test('unbound under a router lock: the other open vaults are not said reachable — the lock line says they do not answer', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: null, vaultReach: 'open', openVaults: ['main', 'extra'], defaultVault: null, lockedTo: 'extra' } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Joignables en les nommant/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /verrouillé sur extra/ })).toBeTruthy()
  await showTab(ui, 'nav-add')
  expect(await ui.find({ type: 'Text', text: /^Joignables en les nommant/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /verrouillé sur extra/ })).toBeTruthy()
  await ui.unmount()
})

test('bound: no openVaults line, even when the router lists some', async ($, on) => {
  wire(on, { list: { ...LIST, vaultReach: 'declared', openVaults: ['extra'] } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Joignables en les nommant/ })).toBeFalsy()
  await ui.unmount()
})

test('on the phone (no menu, no field): the tier keeps its three buttons, and a filter typed elsewhere hides nothing', async ($, on) => {
  const calls = wire(on, { list: LIST })
  await begin($)
  // A filter typed on the desktop…
  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await desk.input({ key: 'filter', text: 'nothing-matches', kind: 'change' })
  await desk.unmount()
  // …does not hide the phone's rows, and the tier is still changeable there.
  const phone = await $.ui.mount({ ...PANE, surface: 'mobile' })
  expect(await phone.find({ type: 'Button', key: 'tier-writable-docs' })).toBeTruthy()
  await phone.press({ key: 'tier-writable-docs' })
  expect(calls.find(c => c.tool === 'set_secondary_vault_mode')?.args).toEqual({ vault: 'docs', mode: 'writable' })
  await phone.unmount()
})

// The router's own words for a stale ifBindingDigest.
const STALE_ROUTER_TEXT =
  'confirm_workspace_binding: this workspace binding entry now differs from the one that diagnostic described'

test('a click starts from the entry the router last reported: no list_vaults before the write', async ($, on) => {
  const state = {
    list: ON_FILE as unknown,
    // The write answers with the entry it left, as router v0.102.2+ does.
    writeAnswer: { workspaceBindingOnFile: { digest: 'e'.repeat(64), vault: 'main', also: ['notes', 'extra'], aliases: 0 } } as unknown,
  }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  // First click: computed from the refresh's entry, sent straight away. From
  // here every read fails, so the second click can only start from what the
  // write itself answered.
  ;(state as { refuse?: string }).refuse = 'list_vaults'
  const before = calls.length
  await addVaults(ui, ['extra'])
  expect(calls[before]?.tool).toBe('confirm_workspace_binding')
  expect(calls[before]?.args).toEqual({ vault: 'main', also: ['notes', 'extra'], ifBindingDigest: 'd'.repeat(64), ifNoOtherSpellings: true, open: false, fromVaultPanel: true })

  // Second click: computed from what the first write answered — still no read first.
  await openClosed(ui)
  const second = calls.length
  await ui.press({ key: 'remove-notes' })
  expect(calls[second]?.tool).toBe('confirm_workspace_binding')
  expect(calls[second]?.args).toEqual({ vault: 'main', also: ['extra'], ifBindingDigest: 'e'.repeat(64), ifNoOtherSpellings: true, open: false, fromVaultPanel: true })
  await ui.unmount()
})

test('a write refused as stale is rebuilt once from a fresh read and sent again', async ($, on) => {
  const state = { list: ON_FILE as unknown, refuseOnce: 'confirm_workspace_binding', refuseText: STALE_ROUTER_TEXT }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Another session changed the entry: the next read reports it.
  state.list = { ...ON_FILE, workspaceBindingOnFile: { digest: 'f'.repeat(64), vault: 'main', also: ['notes', 'docs'] } }
  const before = calls.length
  await ui.press({ key: 'remove-docs' })
  expect(calls.slice(before, before + 3).map(c => c.tool)).toEqual([
    'confirm_workspace_binding',
    'list_vaults',
    'confirm_workspace_binding',
  ])
  expect(calls[before + 2]?.args).toEqual({ vault: 'main', also: ['notes'], ifBindingDigest: 'f'.repeat(64), ifNoOtherSpellings: true, open: false, fromVaultPanel: true })
  // It went through: no failure on screen.
  expect(await ui.find({ type: 'Text', text: /modifiée pendant l'envoi/ })).toBeFalsy()
  await ui.unmount()
})

test('with a router older than ifNoOtherSpellings, every click reads the entry afresh before its write', async ($, on) => {
  const calls = wire(on, { list: { ...ON_FILE, routerBuild: { version: '0.102.1' } } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const before = calls.length
  await ui.press({ key: 'remove-docs' })
  expect(calls.slice(before, before + 2).map(c => c.tool)).toEqual(['list_vaults', 'confirm_workspace_binding'])
  await ui.unmount()
})

// A config, an Obsidian vault list and an environment for the 💎 tests.
const LOCAL_LIST = {
  workspaceBinding: { vault: 'main', also: ['notes', 'lost'], locked: false },
  vaults: [
    { name: 'main', type: 'remote', online: true },
    { name: 'notes', type: 'local', online: false, path: 'C:\\VAULTS\\Notes' },
    { name: 'lost', type: 'local', online: false, path: 'M:\\Drive\\Lost' },
  ],
  disabled: [],
}

function obsidianKnows(on: On, folders: string[]) {
  on('fs.read', (_, e) => {
    // The engine hands the path over in the platform's own separators.
    if (/obsidian[\\/]obsidian\.json$/.test(e.path)) {
      const vaults = Object.fromEntries(folders.map((p, i) => [`id${i}`, { path: p }]))

      return { value: JSON.stringify({ vaults }) }
    }
    throw new Error(`no such file: ${e.path}`)
  })
}

const drawnText = async (ui: { drawn(): Promise<unknown> }) => JSON.stringify(await ui.drawn())

test('an open local vault keeps its 💎: the same address brings its window to the front', async ($, on) => {
  const open = {
    ...LOCAL_LIST,
    vaults: LOCAL_LIST.vaults.map(v => (v.name === 'notes' ? { ...v, online: true } : v)),
  }
  wire(on, { list: open, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes'])
  const launched: (readonly string[])[] = []
  on('process.run', (_, e) => {
    // The WireGuard read (PowerShell) runs at every start: not a launch.
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'obsidian-notes' })
  expect(launched).toEqual([['cmd', '/c', 'start', '', 'obsidian://open?vault=id0']])
  await ui.unmount()
})

test("a closed local vault shows Obsidian's purple mark, \"Obsidian fermé\" and its own open button", async ($, on) => {
  wire(on, { list: LOCAL_LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes'])
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await begin($)
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openClosed(desktop)
  // The folder is matched to Obsidian's list after the read: waited for.
  await eventually(() => desktop.find({ type: 'Button', key: 'obsidian-notes' }))
  // Its mark is the key (a blank Button laid over it), nothing written beside it: the legend says what it does.
  const box = nodesOf(await desktop.drawn()).find(n => keyOf(n) === 'icon-obsidian-notes')
  const mark = nodesOf(box as never).find(n => n.type === 'Svg')
  expect(String(mark?.props?.source)).toContain('#A88BFA')
  expect(nodesOf(box as never).some(n => n.type === 'Button' && keyOf(n) === 'obsidian-notes')).toBe(true)
  expect(await desktop.find({ type: 'Text', text: /^Local · Obsidian fermé$/ })).toBeFalsy()
  await desktop.unmount()
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await openClosed(terminal)
  expect(await eventually(() => terminal.find({ type: 'Button', key: 'obsidian-notes' }))).toMatchObject({ props: { label: '💎' } })
  await terminal.unmount()
})

test('a closed local vault Obsidian knows gets its own 💎, which launches it; one it does not know says so instead', async ($, on) => {
  wire(on, { list: LOCAL_LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes'])
  const launched: (readonly string[])[] = []
  on('process.run', (_, e) => {
    // The WireGuard read (PowerShell) runs at every start: not a launch.
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openClosed(ui)
  expect(await ui.find({ type: 'Button', key: 'obsidian-notes' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'obsidian-lost' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^à ouvrir une fois dans Obsidian$/ })).toBeTruthy()
  await ui.press({ key: 'obsidian-notes' })
  // By Obsidian's own id for that folder, not its name: two folders may share
  // one. Through `start`, with its empty title: explorer.exe opened nothing.
  expect(launched).toEqual([['cmd', '/c', 'start', '', 'obsidian://open?vault=id0']])
  expect(await ui.find({ type: 'Text', text: /n'a pas pu être lancé/ })).toBeFalsy()
  await ui.unmount()
})

test('a 💎 launch that exits non-zero says so', async ($, on) => {
  wire(on, { list: LOCAL_LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes'])
  on('process.run', () => ({
    value: { exitCode: 1, stdout: '', stderr: 'protocol not registered', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'obsidian-notes' })
  expect(await ui.find({ type: 'Text', text: /Obsidian n'a pas pu être lancé pour notes : protocol not registered/ })).toBeTruthy()
  await ui.unmount()
})

const GO = 'http://10.8.0.1:27200/go?v=extra&n=Welcome.md&s=sig'
const launches = (on: On) => {
  const launched: (readonly string[])[] = []
  on('process.run', (_, e) => {
    // The WireGuard read (PowerShell) runs at every start: not a launch.
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  return launched
}

// The links of a remote vault are its tile's: extra, a remote vault with a web
// UI, bound as a secondary so that its tile stands in "Vaults en cours".
const WITH_EXTRA = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'notes', 'extra'] } }

test('a remote vault with a web UI, no view agent: 🌐 and 🪟 open its own address', async ($, on) => {
  // get_view_link is not served: a router without a view agent hides it.
  const calls = wire(on, {
    list: WITH_EXTRA,
    answers: { list_files: { files: ['Welcome.md'] } },
    refuse: 'get_view_link',
    refuseText: 'Unknown tool: get_view_link',
    env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
  })
  const launched = launches(on)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'web-extra' })
  // The planet: the default browser.
  expect(launched).toEqual([['rundll32', 'url.dll,FileProtocolHandler', 'https://10.8.0.1:3002/']])
  await ui.press({ key: 'ui-extra' })
  expect(calls.find(c => c.tool === 'preview_start')?.args).toEqual({ url: 'https://10.8.0.1:3002/' })
  await ui.unmount()
})

test('with a view agent, 🌐 and 🪟 go through its link to a note of the vault, which brings it to the front', async ($, on) => {
  const calls = wire(on, {
    list: WITH_EXTRA,
    answers: {
      // No note at the root: the first one in wiki/.
      list_files: (args: { directory: string }) =>
        args.directory === '' ? { files: ['wiki/', 'Untitled.base'] } : { files: ['index.md', 'log.md'] },
      get_view_link: { url: GO },
    },
    env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
  })
  const launched = launches(on)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'web-extra' })
  expect(calls.find(c => c.tool === 'get_view_link')?.args).toEqual({ vault: 'extra', note: 'wiki/index.md' })
  expect(launched).toEqual([['rundll32', 'url.dll,FileProtocolHandler', GO]])
  await ui.press({ key: 'ui-extra' })
  expect(calls.find(c => c.tool === 'preview_start')?.args).toEqual({ url: GO })
  await ui.unmount()
})

test('a 🌐 launch that exits non-zero says so', async ($, on) => {
  wire(on, { list: WITH_EXTRA, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  on('process.run', () => ({
    value: { exitCode: 1, stdout: '', stderr: 'no browser', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'web-extra' })
  expect(await ui.find({ type: 'Text', text: /Navigateur : no browser/ })).toBeTruthy()
  await ui.unmount()
})

test('🪟 opens the vault in the app browser, and brings the browser pane into view', async ($, on) => {
  const calls = wire(on, { list: WITH_EXTRA })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'ui-extra' })
  expect(calls.some(c => c.tool === 'preview_start')).toBe(true)
  // The tab alone opens in a hidden pane: the pane is brought into view after it.
  const shown = await eventually(async () => calls.find(c => c.tool === 'show_pane'))
  expect(shown).toEqual({ server: 'ccd_view', tool: 'show_pane', args: { pane: 'preview' } })
  expect(calls.indexOf(shown!)).toBeGreaterThan(calls.findIndex(c => c.tool === 'preview_start'))
  await ui.unmount()
})

for (const how of ['refused', 'unreachable'] as const) {
test(`a pane that cannot be brought into view (${how}) leaves 🪟 silent: the tab is open`, async ($, on) => {
  const calls = wire(on, how === 'refused' ? { list: WITH_EXTRA, refuse: 'show_pane', refuseText: 'server not found' } : { list: WITH_EXTRA, unreachable: 'show_pane' })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'ui-extra' })
  expect(await eventually(async () => calls.find(c => c.tool === 'show_pane'))).toBeTruthy()
  expect(calls.filter(c => c.tool === 'preview_start').length).toBe(1)
  expect(await ui.find({ type: 'Text', text: /Navigateur interne/ })).toBeFalsy()
  await ui.unmount()
})
}

test('when the app browser cannot be reached, the panel points to the 🌐 link', async ($, on) => {
  // No browser pane answers under either name.
  const calls = wire(on, { list: WITH_EXTRA, refuse: 'preview_start', refuseText: 'server not found' })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'ui-extra' })
  expect(calls.filter(c => c.tool === 'preview_start').length).toBeGreaterThan(0)
  expect(await ui.find({ type: 'Text', text: /Le bouton 🌐 ouvre la même interface/ })).toBeTruthy()
  await ui.unmount()
})

test('every remote vault silent: a WireGuard banner; one answering: none', async ($, on) => {
  const down = {
    ...LIST,
    vaults: LIST.vaults.map(v => (v.type === 'remote' ? { ...v, online: false } : v)),
  }
  const state: { list: unknown } = { list: down }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // No WireGuard read answers here (no `wg` to run): the banner is there,
  // in the words of whatever the pane could tell.
  expect(await ui.find({ key: 'tunnel-down' })).toBeTruthy()
  state.list = LIST
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ key: 'tunnel-down' })).toBeFalsy()
  await ui.unmount()
})

test('every tier is three radio buttons under a title, the one in force marked', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openClosed(ui)
  const nodes = nodesOf(await ui.drawn())
  // docs is read-only (locked), notes write-on-request.
  for (const [name, mode] of [['docs', 'locked'], ['notes', 'soft']] as const) {
    const box = nodes.find(n => keyOf(n) === `mode-${name}`)
    expect(nodesOf(box as never).some(n => n.type === 'Text' && textOf(n) === 'lecture/écriture :')).toBe(true)
    const radios = nodesOf(box as never).filter(n => n.type === 'Button')
    expect(radios.map(n => keyOf(n))).toEqual(['locked', 'soft', 'writable'].map(m => `tier-${m}-${name}`))
    expect(radios.filter(n => String(n.props?.label).startsWith('◉')).map(n => keyOf(n))).toEqual([`tier-${mode}-${name}`])
  }
  expect(nodes.some(n => n.type === 'Select' && /^mode-/.test(keyOf(n) ?? ''))).toBe(false)
  await ui.unmount()
})

// What the pane and /vaults must name when Claude Code's permissions refuse
// the read: the rules to add, under the server the call went to.
const READ_RULES =
  /permissions\.allow.*mcp__plugin_obsidian-router_router__list_vaults\. Pour ses liens 🌐 et 🪟 : mcp__plugin_obsidian-router_router__list_files, mcp__plugin_obsidian-router_router__get_view_link\. Pour que ses clics changent la liaison : mcp__plugin_obsidian-router_router__confirm_workspace_binding, mcp__plugin_obsidian-router_router__set_secondary_vault_mode, mcp__plugin_obsidian-router_router__set_primary_vault_mode, mcp__plugin_obsidian-router_router__set_search_scope_mode, mcp__plugin_obsidian-router_router__set_auto_enrich_mode, mcp__plugin_obsidian-router_router__lock_vault, mcp__plugin_obsidian-router_router__unlock_vaults, mcp__plugin_obsidian-router_router__install_conventions, mcp__plugin_obsidian-router_router__register_remote_vault, mcp__plugin_obsidian-router_router__unregister_vault — ces règles laissent aussi le modèle/s

test('a read refused by auto mode names the permissions to add, never "router injoignable"', async ($, on) => {
  wire(on, { list: LIST, blocked: ['list_vaults'] })
  await $.session.start(START)
  const said = await $.command.run({
    command: 'vaults',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(JSON.stringify(said)).toMatch(/Claude Code a bloqué \(mode auto\)/)
  expect(JSON.stringify(said)).not.toMatch(/le router ne répond pas/)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^bloqué par les permissions de Claude Code$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: READ_RULES })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /injoignable/i })).toBeFalsy()
  await ui.unmount()
})

test('a server not connected is no refusal: the next name is tried, and the panel fills', async ($, on) => {
  const servers: string[] = []
  mock.env(on, {})
  mock.clock(on)
  on('mcp.call', (_, e) => {
    if (e.server === 'claude-in-chrome') {
      return { value: { content: [{ type: 'text', text: '{}' }], isError: false } }
    }
    servers.push(e.server)
    // A router declared by hand: no plugin server under the first name.
    if (e.server === 'plugin:obsidian-router:router') {
      return notConnected(e.server, e.tool)
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))
  await begin($)
  expect(servers).toContain('obsidian-router')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /bloqué/ })).toBeFalsy()
  await ui.unmount()
})

test('a router never connected still reads "router injoignable", never as a refusal', async ($, on) => {
  mock.env(on, {})
  mock.clock(on)
  on('mcp.call', (_, e) => notConnected(e.server, e.tool))
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start(START)
  const said = await $.command.run({
    command: 'vaults',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(JSON.stringify(said)).toMatch(/le router ne répond pas/)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^router injoignable$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Router injoignable : / })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /bloqué/ })).toBeFalsy()
  await ui.unmount()
})

// A session whose router failed at its start: every router call rejects as not
// connected until `state.up`. `redial` is what the app's reconnect tool does:
// 'ok' answers, 'missing' is a host without the tool (an older app), 'error'
// is the app's own refusal, 'refused' Claude Code's permissions. `fails`, once
// the router is up, is the error its reads answer with.
function wireDown(
  on: On,
  state: {
    up: boolean
    // 'hang': the app never answers the reconnect call.
    redial: 'ok' | 'missing' | 'error' | 'refused' | 'hang'
    upOnRedial?: boolean
    // Reads of the router never answer: a server being dialed holds the call.
    // 'once': the next read only.
    hangs?: boolean | 'once'
    fails?: string
    // The plugin's own server rejects every call with these words (a transport error).
    breaks?: string
    // The router answers under the name declared by hand only.
    byHand?: boolean
  },
) {
  const calls: { server: string; tool: string; args: Record<string, unknown> }[] = []
  mock.env(on, {})
  const clock = mock.clock(on)
  on('mcp.call', (_, e) => {
    calls.push(e)
    if (state.breaks && e.server === 'plugin:obsidian-router:router') {
      return { deny: state.breaks }
    }
    if (state.byHand && e.server === 'plugin:obsidian-router:router') {
      return notConnected(e.server, e.tool)
    }
    if (e.server === 'ccd_connectors') {
      if (state.redial === 'missing') {
        return notConnected(e.server, e.tool)
      }
      if (state.redial === 'hang') {
        return new Promise<never>(() => undefined)
      }
      if (state.redial === 'error') {
        return { value: { content: [{ type: 'text', text: 'Server is disabled for this session.' }], isError: true } }
      }
      if (state.redial === 'refused') {
        return { value: { content: [{ type: 'text', text: refusal(e.server, e.tool) }], isError: true } }
      }
      if (state.upOnRedial) {
        state.up = true
      }

      return { value: { content: [{ type: 'text', text: 'Reconnect queued.' }], isError: false } }
    }
    if (state.hangs && e.server === 'plugin:obsidian-router:router') {
      if (state.hangs === 'once') {
        state.hangs = false
      }

      return new Promise<never>(() => undefined)
    }
    if (!state.up) {
      return notConnected(e.server, e.tool)
    }
    if (state.fails && e.server !== 'plugin:obsidian-router:router') {
      return notConnected(e.server, e.tool)
    }
    if (state.fails) {
      return { value: { content: [{ type: 'text', text: state.fails }], isError: true } }
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))

  return { calls, clock }
}

const reads = (calls: { tool: string }[]) => calls.filter(c => c.tool === 'list_vaults').length

const redials = (calls: { server: string; tool: string }[]) => calls.filter(c => c.server === 'ccd_connectors')

test('↻ on a router whose server is not connected asks the app to dial it again, then fills the pane', async ($, on) => {
  const state = { up: false, redial: 'ok' as const, upOnRedial: true }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  // Neither the start's tries nor /vaults redial: only a press does.
  expect(redials(calls)).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeFalsy()
  await ui.press({ key: 'refresh' })
  expect(await eventually(async () => redials(calls)[0])).toEqual({
    server: 'ccd_connectors',
    tool: 'reconnect_session_connector',
    args: { server: 'plugin:obsidian-router:router' },
  })
  expect(await eventually(() => ui.find({ type: 'Text', text: /Relance demandée à l'app/ }))).toBeTruthy()
  await clock.advance(2_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /^PRINCIPAL :$/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /injoignable/ })).toBeFalsy()
  expect(redials(calls).length).toBe(1)
  await ui.unmount()
})

test('↻ where the app has no reconnect tool points to /mcp, and reads no further', async ($, on) => {
  const state = { up: false, redial: 'missing' as const }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(
    await eventually(() => ui.find({ type: 'Text', text: /tape \/mcp, puis Reconnect sur plugin:obsidian-router:router/ })),
  ).toBeTruthy()
  const reads = calls.filter(c => c.tool === 'list_vaults').length
  await clock.advance(2_000)
  expect(calls.filter(c => c.tool === 'list_vaults').length).toBe(reads)
  expect(redials(calls).length).toBe(1)
  await ui.unmount()
})

test('↻ on a router that answers, or that Claude Code refuses, never redials', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: LIST }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(async () => calls.filter(c => c.tool === 'list_vaults').length >= 2 || undefined)).toBeTruthy()
  // A permission refusal is not a server that failed: dialing changes nothing.
  state.blocked = ['list_vaults']
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /bloqué/ }))).toBeTruthy()
  expect(redials(calls)).toEqual([])
  await ui.unmount()
})

test('a redial that brings nothing back says so once its reads are spent, and a second press meanwhile starts no other', async ($, on) => {
  const state = { up: false, redial: 'ok' as const }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /Relance demandée à l'app/ }))).toBeTruthy()
  await ui.press({ key: 'refresh' })
  for (const waitMs of [2_000, 4_000, 8_000, 16_000, 30_000]) {
    await clock.advance(waitMs)
  }
  expect(await eventually(() => ui.find({ type: 'Text', text: /il ne répond toujours pas/ }))).toBeTruthy()
  expect(redials(calls).length).toBe(1)
  // The periodic read finds the server still not connected: it reads, never
  // redials, and leaves what the redial said rather than the engine's words.
  const before = reads(calls)
  await clock.advance(120_000)
  expect(await eventually(async () => reads(calls) > before || undefined)).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /il ne répond toujours pas/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /no connected MCP tool/ })).toBeFalsy()
  expect(redials(calls).length).toBe(1)
  // The redial is over: a new press, on what the pane now shows, dials again.
  await ui.press({ key: 'refresh' })
  expect(await eventually(async () => redials(calls).length === 2 || undefined)).toBeTruthy()
  await ui.unmount()
})

test('↻ that the app refuses says the app\'s reason; that Claude Code refuses, the rule to allow', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'error' }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(
    await eventually(() =>
      ui.find({ type: 'Text', text: /\(Server is disabled for this session\.\) : tape \/mcp, puis Reconnect sur plugin:obsidian-router:router/ }),
    ),
  ).toBeTruthy()
  const before = reads(calls)
  await clock.advance(2_000)
  expect(reads(calls)).toBe(before)
  state.redial = 'refused'
  await ui.press({ key: 'refresh' })
  expect(
    await eventually(() =>
      ui.find({ type: 'Text', text: /a bloqué \(mode auto\) la demande de relance.*mcp__ccd_connectors__reconnect_session_connector/s }),
    ),
  ).toBeTruthy()
  expect(redials(calls).length).toBe(2)
  await ui.unmount()
})

test('a redial that brings the server back to a router that fails shows that failure, and reads no further', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'ok', upOnRedial: true, fails: 'config illisible' }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  await spendStartupTries(clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /Relance demandée à l'app/ }))).toBeTruthy()
  await clock.advance(2_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /config illisible/ }))).toBeTruthy()
  // A redial still under way would say so again before each of its waits, and
  // "still does not answer" at the end: neither, the failure stays. (Reads are
  // not counted here: the start's own tries read meanwhile.)
  for (const waitMs of [4_000, 8_000, 16_000, 30_000]) {
    await clock.advance(waitMs)
    expect(await ui.find({ type: 'Text', text: /Relance demandée à l'app/ })).toBeFalsy()
  }
  expect(await ui.find({ type: 'Text', text: /il ne répond toujours pas/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /config illisible/ })).toBeTruthy()
  expect(redials(calls).length).toBe(1)
  // The router stops again: the engine's words, not the ended redial's.
  state.up = false
  await clock.advance(120_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /no connected MCP tool/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Relance demandée à l'app/ })).toBeFalsy()
  await ui.unmount()
})

test('↻ never redials for a router declared by hand that stopped', async ($, on) => {
  // The panel reads a router declared by hand; it stops. Dialing the plugin's
  // own server would not bring it back.
  const state: Parameters<typeof wireDown>[1] = { up: true, redial: 'ok', byHand: true }
  const { calls } = wireDown(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^PRINCIPAL :$/ }))).toBeTruthy()
  state.up = false
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /no connected MCP tool/ }))).toBeTruthy()
  // Round trips enough for a redial to have been asked, had one been.
  await eventually(async () => undefined)
  expect(redials(calls)).toEqual([])
  await ui.unmount()
})

test('↻ on a plugin server that fails otherwise than "not connected" shows that failure and never redials', async ($, on) => {
  // The second name, declared nowhere, only says it is not connected: that is
  // not the failure to show, nor one a redial answers.
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'ok', breaks: 'socket hang up' }
  const { calls } = wireDown(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /socket hang up/ }))).toBeTruthy()
  await eventually(async () => undefined)
  expect(redials(calls)).toEqual([])
  await ui.unmount()
})

// The start's own tries read every 3 s: spent first, so that what a test
// then sees is the redial's doing.
async function spendStartupTries(clock: ReturnType<typeof mock.clock>) {
  for (let i = 0; i < 12; i += 1) {
    await clock.advance(3_000)
  }
}

test('a redial whose read gets no answer in time goes on: the server is being dialed, not back', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'ok' }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  await spendStartupTries(clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /Relance demandée à l'app/ }))).toBeTruthy()
  // The app dials: the read made 2 s later is held, and given up after 15 s.
  state.hangs = true
  await clock.advance(2_000)
  await clock.advance(15_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /Relance demandée à l'app/ }))).toBeTruthy()
  // The server is up for the next read, 4 s later.
  state.hangs = false
  state.up = true
  await clock.advance(4_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /^PRINCIPAL :$/ }))).toBeTruthy()
  expect(redials(calls).length).toBe(1)
  await ui.unmount()
})

test('a read given up on while a redial waits leaves the redial its say', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'ok' }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  await spendStartupTries(clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /Relance demandée à l'app/ }))).toBeTruthy()
  await clock.advance(2_000)
  await clock.advance(4_000)
  await clock.advance(8_000)
  // The redial is in its 16 s wait. A second press: its read is held, and
  // given up after 15 s, before that wait ends.
  state.hangs = 'once'
  await ui.press({ key: 'refresh' })
  await clock.advance(15_000)
  await eventually(async () => undefined)
  expect(await ui.find({ type: 'Text', text: /Relance demandée à l'app/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /délai dépassé/ })).toBeFalsy()
  expect(redials(calls).length).toBe(1)
  await ui.unmount()
})

test('an app that never answers the redial is given up on: the pane says so, and ↻ is free again', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'hang' }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  await spendStartupTries(clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(async () => redials(calls).length === 1 || undefined)).toBeTruthy()
  await clock.advance(15_000)
  expect(
    await eventually(() => ui.find({ type: 'Text', text: /\(l'app n'a pas répondu à la demande\) : tape \/mcp/ })),
  ).toBeTruthy()
  await ui.press({ key: 'refresh' })
  expect(await eventually(async () => redials(calls).length === 2 || undefined)).toBeTruthy()
  await ui.unmount()
})

test('what a redial said is gone once the router has answered, or failed otherwise', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'error' }
  const { clock } = wireDown(on, state)
  await begin($)
  await spendStartupTries(clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /tape \/mcp, puis Reconnect/ }))).toBeTruthy()
  // The router answers at a periodic read, then stops again: the engine's
  // words, not the note of a redial long over.
  state.up = true
  await clock.advance(120_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /^PRINCIPAL :$/ }))).toBeTruthy()
  state.up = false
  await clock.advance(120_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /no connected MCP tool/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /tape \/mcp, puis Reconnect/ })).toBeFalsy()
  // The same after a failure of another kind: a new note, the router comes
  // back failing, then stops.
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /tape \/mcp, puis Reconnect/ }))).toBeTruthy()
  state.up = true
  state.fails = 'config illisible'
  await clock.advance(120_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /config illisible/ }))).toBeTruthy()
  state.up = false
  await clock.advance(120_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /no connected MCP tool/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /tape \/mcp, puis Reconnect/ })).toBeFalsy()
  await ui.unmount()
})

test('a press whose read a newer one overtook redials on nothing: the failure on record is not its own', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'ok' }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The press's read is held; the start's next try, 3 s later, fails as not
  // connected and is the newest; the press's read is given up at 15 s.
  state.hangs = 'once'
  await ui.press({ key: 'refresh' })
  await clock.advance(3_000)
  await clock.advance(15_000)
  await eventually(async () => undefined)
  expect(redials(calls)).toEqual([])
  await ui.unmount()
})

test('a redial writes nothing into a session started meanwhile', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'ok' }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /Relance demandée à l'app/ }))).toBeTruthy()
  // A new session, its router down too, and no press in it: its own read
  // shows the engine's words, and the old redial's waits end on nothing.
  await begin($)
  expect(await eventually(() => ui.find({ type: 'Text', text: /no connected MCP tool/ }))).toBeTruthy()
  for (const waitMs of [2_000, 4_000, 8_000, 16_000, 30_000]) {
    await clock.advance(waitMs)
    expect(await ui.find({ type: 'Text', text: /Relance demandée à l'app/ })).toBeFalsy()
  }
  expect(await ui.find({ type: 'Text', text: /il ne répond toujours pas/ })).toBeFalsy()
  expect(redials(calls).length).toBe(1)
  await ui.unmount()
})

test('a session that starts during a redial is left alone by it, and its own ↻ can redial', async ($, on) => {
  const state: Parameters<typeof wireDown>[1] = { up: false, redial: 'ok' }
  const { calls, clock } = wireDown(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /Relance demandée à l'app/ }))).toBeTruthy()
  await begin($)
  // The new session's press is not held by the redial of the one before.
  await ui.press({ key: 'refresh' })
  expect(await eventually(async () => redials(calls).length === 2 || undefined)).toBeTruthy()
  // The router comes up: the pane fills, and nothing of the old redial is left.
  state.up = true
  await clock.advance(2_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /^PRINCIPAL :$/ }))).toBeTruthy()
  await clock.advance(4_000)
  expect(await ui.find({ type: 'Text', text: /Relance demandée à l'app/ })).toBeFalsy()
  expect(redials(calls).length).toBe(2)
  await ui.unmount()
})

test('a router still connecting at start is retried, opens, and raises no toast', async ($, on) => {
  let failures = 4
  let opens = 0
  const toasts: string[] = []
  mock.env(on, {})
  const clock = mock.clock(on)
  on('mcp.call', (_, e) => {
    if (failures > 0) {
      failures -= 1

      return notConnected(e.server, e.tool)
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => {
    opens += 1

    return { value: { isPlaced: true } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start(START)
  // Each try asks both names: two failed tries, three seconds apart.
  await clock.advance(3_000)
  await clock.advance(3_000)
  expect(opens).toBe(1)
  expect(toasts).toEqual([])
})

test('a click refused by auto mode says nothing changed and names the two write rules', async ($, on) => {
  wire(on, { list: LIST, blocked: ['set_secondary_vault_mode'] })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'tier-writable-notes' })
  expect(
    await ui.find({
      type: 'Text',
      text: /rien n'a été changé.*mcp__plugin_obsidian-router_router__confirm_workspace_binding, mcp__plugin_obsidian-router_router__set_secondary_vault_mode, mcp__plugin_obsidian-router_router__set_primary_vault_mode, mcp__plugin_obsidian-router_router__set_search_scope_mode, mcp__plugin_obsidian-router_router__set_auto_enrich_mode, mcp__plugin_obsidian-router_router__lock_vault, mcp__plugin_obsidian-router_router__unlock_vaults, mcp__plugin_obsidian-router_router__install_conventions, mcp__plugin_obsidian-router_router__register_remote_vault, mcp__plugin_obsidian-router_router__unregister_vault — ces règles laissent aussi le modèle/s,
    }),
  ).toBeTruthy()
  // Only the write rules: the read ones are not what this click needs.
  expect(await ui.find({ type: 'Text', text: /rien n'a été changé.*list_vaults/s })).toBeFalsy()
  await ui.unmount()
})

test('a startup read refused by auto mode is not retried: no pane, one toast pointing to /vaults', async ($, on) => {
  let reads = 0
  let opens = 0
  const toasts: string[] = []
  mock.env(on, {})
  const clock = mock.clock(on)
  on('mcp.call', (_, e) => {
    if (e.server === 'claude-in-chrome') {
      return { value: { content: [{ type: 'text', text: '{}' }], isError: false } }
    }
    reads += 1

    return { value: { content: [{ type: 'text', text: refusal(e.server, e.tool) }], isError: true } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => {
    opens += 1

    return { value: { isPlaced: true } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start(START)
  await eventually(async () => (toasts.length > 0 ? true : undefined))
  for (let i = 0; i < 4; i += 1) {
    await clock.advance(3_000)
  }
  expect(reads).toBe(1)
  expect(opens).toBe(0)
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toMatch(/\/vaults/)
})

// A drawn node, as ui.drawn() hands it back: what the layout tests walk.
// `hover` sits beside the props in a drawn tree, not among them.
type Drawn = { type?: string; key?: string; props?: Record<string, unknown>; hover?: Record<string, unknown>; children?: unknown }
const nodesOf = (tree: unknown): Drawn[] => {
  const out: Drawn[] = []
  const walk = (n: unknown) => {
    if (Array.isArray(n)) {
      n.forEach(walk)
    } else if (n && typeof n === 'object') {
      out.push(n as Drawn)
      walk((n as Drawn).children)
    }
  }
  walk(tree)
  return out
}
const keyOf = (n: Drawn) => n.key ?? (n.props?.key as string | undefined)
const textOf = (n: Drawn): string =>
  typeof n.children === 'string' ? n.children : Array.isArray(n.children) ? n.children.map(c => (typeof c === 'string' ? c : textOf(c as Drawn))).join('') : ''

test('the primary and the secondaries are the same tile, in grids that wrap', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const nodes = nodesOf(await ui.drawn())
    // In LIST: one primary, two secondaries (one open, one closed); the vaults to add are the add tab's.
    const tiles = nodes.filter(n => n.props?.borderStyle === 'single' && /^(primary-row|sec-|av-)/.test(keyOf(n) ?? ''))
    expect(tiles.map(n => keyOf(n))).toEqual(['primary-row', 'sec-docs', 'sec-notes'])
    const width = tiles[0]!.props?.width
    for (const tile of tiles) {
      // One tile for all three: same width (the side panel holds one per line), same border, same parts.
      expect(tile.props?.width).toBe(width)
      expect(tile.props?.borderStyle).toBe('single')
      expect(tile.props?.flexDirection).toBe('column')
      // Its name, bold, in its head (not any bold title further down the tile).
      const name = keyOf(tile)!.replace(/^(primary-row|sec-|av-)/, '') || 'main'
      const nameText = nodesOf(nodes.find(n => keyOf(n) === `${keyOf(tile)}-head`) as never).find(n => n.type === 'Text' && textOf(n) === name)
      expect(nameText?.props?.weight).toBe('semibold')
      // Every tile has its marks in its head, right of its name; a rule under
      // the head; its lines (when it has any) wrap inside it.
      const head = nodes.find(n => keyOf(n) === `${keyOf(tile)}-head`)
      expect(nodesOf(head as never).some(n => keyOf(n) === `marks-${keyOf(tile)}`)).toBe(true)
      const headAt = nodesOf(tile as never).findIndex(n => keyOf(n) === `${keyOf(tile)}-head`)
      const ruleAt = nodesOf(tile as never).findIndex(n => keyOf(n) === `hrule-${keyOf(tile)}`)
      expect(ruleAt).toBeGreaterThan(headAt)
      const controls = nodes.find(n => keyOf(n) === `${keyOf(tile)}-controls`)
      expect(controls === undefined || controls.props?.flexWrap === 'wrap').toBe(true)
    }
    // A thin frame for every tile, the primary's in Claude's colour.
    expect(tiles.map(n => n.props?.borderColor)).toEqual(['claude', 'inactive', 'inactive'])
    // The grid wraps.
    expect(nodes.find(n => keyOf(n) === 'sec-tiles')?.props?.flexWrap).toBe('wrap')
    // Every surface: the tier as three radios in a row after their short title — the primary's told, the two secondaries' set.
    const modes = nodes.filter(n => /^mode-/.test(keyOf(n) ?? '') && n.type === 'Box')
    expect(modes.map(keyOf)).toEqual(['mode-main', 'mode-docs', 'mode-notes'])
    for (const m of modes) {
      // On its own line (this pane, 50 wide, is narrower than a tile): a row that wraps and shrinks to the tile.
      expect(m.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1 })
    }
    await ui.unmount()
  }
})

test('section titles are bold and in the body colour; the pane title is not repeated', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const texts = nodesOf(await ui.drawn()).filter(n => n.type === 'Text')
    for (const title of [/^PRINCIPAL :$/, /^SECONDAIRES : 2$/]) {
      const t = texts.find(n => title.test(textOf(n)))
      expect(t).toBeTruthy()
      expect(t?.props?.weight).toBe('semibold')
      expect(t?.props?.dimColor).toBeFalsy()
    }
    expect(texts.some(n => textOf(n) === 'Vaults')).toBe(false)
    await ui.unmount()
  }
})

test('the filter sits in the secondaries\' head, in a box of its own width', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  const head = nodes.find(n => keyOf(n) === 'secondaries-head')
  const box = nodesOf(head as never).find(n => keyOf(n) === 'filter-box')
  expect(box?.props?.width).toBe(22)
  expect(nodesOf(box as never).some(n => n.type === 'Input')).toBe(true)
  await ui.unmount()
})

test('no legend: the status line says how many are bound and whether they all answer', async ($, on) => {
  wire(on, { list: { ...LIST, vaults: LIST.vaults.map(v => ({ ...v, online: true })) } })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^3 liés · tous ouverts$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^local fermé$/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Par défaut$/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('"Ajouter un vault": the vaults to add at the left, the secondaries at the right, ticked names moved by → and ←', async ($, on) => {
  const calls = wire(on, { list: LIST })
  await begin($)
  // Wide: the two columns side by side, the arrows between them; each column half the pane.
  const wide = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await showTab(wide, 'nav-add')
  const nodes = nodesOf(await wide.drawn())
  expect(nodes.find(n => keyOf(n) === 'add-columns')?.props?.flexDirection).toBe('row')
  const columns = ['add-available', 'add-arrows', 'add-bound'].map(key => nodes.findIndex(n => keyOf(n) === key))
  expect(columns.every(at => at >= 0)).toBe(true)
  expect([...columns].sort((x, y) => x - y)).toEqual(columns)
  expect(nodes.find(n => keyOf(n) === 'add-available')?.props?.width).toBe(Math.floor((140 - 5 - 2) / 2))
  // The left column: the vaults that can be added, A → Z; the right one: the secondaries, paused ones too.
  expect(nodes.filter(n => n.type === 'Button' && /^pick-left-/.test(keyOf(n) ?? '')).map(keyOf)).toEqual(['pick-left-closed', 'pick-left-extra'])
  expect(nodes.filter(n => n.type === 'Button' && /^pick-right-/.test(keyOf(n) ?? '')).map(keyOf)).toEqual(['pick-right-docs', 'pick-right-notes'])
  // Nothing ticked: the arrows send nothing.
  await wide.press({ key: 'add-move-right' })
  await wide.press({ key: 'add-move-left' })
  expect(calls.some(c => c.tool === 'confirm_workspace_binding')).toBe(false)
  // A name ticked is lit, its box checked; → binds the ticked vaults as secondaries.
  await wide.press({ key: 'pick-left-extra' })
  expect((await wide.find({ type: 'Button', key: 'pick-left-extra' }))?.props?.label).toBe('☑ extra')
  expect((await wide.find({ key: 'pickrow-left-extra' }))?.props?.backgroundColor).toBe('diffAddedDimmed')
  expect((await wide.find({ type: 'Button', key: 'add-move-right' }))?.props?.variant).toBe('primary')
  await wide.press({ key: 'add-move-right' })
  expect(calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args).toEqual({ vault: 'main', also: ['docs', 'notes', 'extra'], open: false, fromVaultPanel: true })
  // ← takes the ticked secondaries out.
  await wide.press({ key: 'pick-right-docs' })
  await wide.press({ key: 'add-move-left' })
  expect(calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args?.also).not.toContain('docs')
  await wide.unmount()
  // Narrow: the columns one under the other, the arrows in a row between them.
  const narrow = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await showTab(narrow, 'nav-add')
  const stacked = nodesOf(await narrow.drawn())
  expect(stacked.find(n => keyOf(n) === 'add-columns')?.props?.flexDirection).toBe('column')
  expect(stacked.find(n => keyOf(n) === 'add-arrows')?.props?.flexDirection).toBe('row')
  await narrow.unmount()
})

const BAND = {
  plugin: 'obsidian-router',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

// What stands for the engine's own band, under the plugin's.
function engineBand(on: On) {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine band</Text>
  })
}

// The band's texts: its Text nodes (a name in the menu is no text of the line).
const bandTexts = async (ui: { drawn(): Promise<unknown> }) =>
  nodesOf(await ui.drawn())
    .filter(n => n.type === 'Text')
    .map(n => textOf(n))

test('the band shows the primary, each secondary with its write badge, and keeps the band under it', async ($, on) => {
  wire(on, { list: LIST })
  engineBand(on)
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const texts = await bandTexts(ui)
    expect(texts).toContain('main')
    // docs is read-only, notes writes on request: one badge each, in order, on
    // the terminal, with a "│" between the two and no frame; the desktop draws
    // the tiers as marks (named by their alt), each vault in its own thin round
    // frame (the primary too) and nothing between two — no "·", no "│".
    expect(texts.slice(texts.indexOf('docs'), texts.indexOf('notes') + (surface === 'terminal' ? 2 : 1))).toEqual(
      surface === 'terminal' ? ['docs', '🔒', '│', 'notes', '✋'] : ['docs', 'notes'],
    )
    const nodes = nodesOf(await ui.drawn())
    const slots = nodes.filter(n => /^band-(main-)?row/.test(keyOf(n) ?? ''))
    expect(slots.map(n => keyOf(n))).toEqual(['band-main-row', 'band-row-docs', 'band-row-notes'])
    if (surface === 'desktop') {
      expect(slots.map(n => [n.props?.borderStyle, n.props?.borderColor])).toEqual(Array.from({ length: 3 }, () => ['round', 'inactive']))
      expect(texts.some(t => t === '·' || t === '│')).toBe(false)
    } else {
      expect(slots.some(n => n.props?.borderStyle)).toBe(false)
    }
    if (surface === 'desktop') {
      const alts = nodes.filter(n => n.type === 'Svg').map(n => n.props?.alt)
      expect(alts).toContain('Lecture seule')
      expect(alts).toContain('Écriture avec confirmation')
    }
    // The primary after its ▶ key, on a green ground while it answers (no orange dot any more).
    const mainNodes = nodesOf(slots[0] as never)
    expect(mainNodes.some(n => n.type === 'Text' && textOf(n) === '●')).toBe(false)
    expect(mainNodes.find(n => keyOf(n) === 'band-main-state')?.props?.backgroundColor).toBe('diffAddedDimmed')
    expect(mainNodes.find(n => keyOf(n) === 'band-main-play')?.props).toMatchObject({ label: '▶', plain: true, dimColor: false })
    // (main, a remote vault with no web UI, is a plain name in the band — a Text, whose key a drawn tree drops.)
    const mainNameAt = mainNodes.findIndex(n => n.type === 'Text' && textOf(n) === 'main')
    expect(mainNameAt).toBeGreaterThan(-1)
    expect(mainNodes.findIndex(n => keyOf(n) === 'band-main-state')).toBeGreaterThan(-1)
    expect(mainNodes.findIndex(n => keyOf(n) === 'band-main-state')).toBeLessThan(mainNameAt)
    // Both fit: the line's first form, no menu.
    expect(nodes.some(n => n.type === 'Select')).toBe(false)
    expect(texts).toContain('engine band')
    await ui.unmount()
  }
})

test("the band's primary ▶: dim on a grey ground while the vault does not answer — a press then opens a closed local one in Obsidian and reads the router again; both surfaces", async ($, on) => {
  // Each launch with the router reads counted at that moment: the read must come after the launch.
  const launched: { argv: readonly string[]; readsThen: number }[] = []
  const closed = { ...LIST, vaults: LIST.vaults.map(v => (v.name === 'main' ? { ...v, type: 'local', online: false, path: 'C:\\VAULTS\\Main' } : v)) }
  const calls = wire(on, { list: closed, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } } as Parameters<typeof wire>[1])
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push({ argv: e.argv, readsThen: calls.filter(c => c.tool === 'list_vaults').length })
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  engineBand(on)
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface })
    const nodes = nodesOf(await ui.drawn())
    // The same key as a secondary's, where the orange dot was: grey ground, dim ▶.
    expect(nodes.find(n => keyOf(n) === 'band-main-state')?.props?.backgroundColor).toBe('inactive')
    expect(nodes.find(n => keyOf(n) === 'band-main-play')?.props).toMatchObject({ label: '▶', plain: true, dimColor: true })
    expect(nodes.some(n => n.type === 'Text' && textOf(n) === '●')).toBe(false)
    // A press: Obsidian at THIS vault (its folder's name; the router pauses no primary, so nothing to
    // toggle), with no read of the router before the launch; then a fresh read.
    const reads = calls.filter(c => c.tool === 'list_vaults').length
    const opened = launched.length
    await ui.press({ key: 'band-main-play' })
    const launch = await eventually(async () => launched.slice(opened).find(l => l.argv.some(a => /^obsidian:/.test(a))))
    expect(launch?.argv).toEqual(['cmd', '/c', 'start', '', 'obsidian://open?vault=Main'])
    expect(launch?.readsThen).toBe(reads)
    expect(await eventually(async () => (calls.filter(c => c.tool === 'list_vaults').length > reads ? true : undefined))).toBe(true)
    await ui.unmount()
  }
})

test("the band's primary ▶ opens a closed local vault by Obsidian's own id for its folder when the registry lists it (the test above: by the folder's name, the registry unreadable)", async ($, on) => {
  const launched: (readonly string[])[] = []
  const closed = { ...LIST, vaults: LIST.vaults.map(v => (v.name === 'main' ? { ...v, type: 'local', online: false, path: 'C:\\VAULTS\\Main' } : v)) }
  wire(on, { list: closed, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } } as Parameters<typeof wire>[1])
  obsidianKnows(on, ['C:\\VAULTS\\Main'])
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  await ui.press({ key: 'band-main-play' })
  const launch = await eventually(async () => launched.find(argv => argv.some(a => /^obsidian:/.test(a))))
  expect(launch).toEqual(['cmd', '/c', 'start', '', 'obsidian://open?vault=id0'])
  await ui.unmount()
})

test("the band's primary ▶ launches nothing while the console keeps local vaults out of Obsidian: a press reads the router again, and that is all", async ($, on) => {
  const stored: Record<string, unknown> = { openers: { obsidian: false, browser: true, claude: true } }
  on('store.get', (_, e) => ({ value: stored[e.key] }))
  const launched: (readonly string[])[] = []
  const closed = { ...LIST, vaults: LIST.vaults.map(v => (v.name === 'main' ? { ...v, type: 'local', online: false, path: 'C:\\VAULTS\\Main' } : v)) }
  const calls = wire(on, { list: closed, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } } as Parameters<typeof wire>[1])
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  expect(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'band-main-play')?.props?.dimColor).toBe(true)
  const reads = calls.filter(c => c.tool === 'list_vaults').length
  await ui.press({ key: 'band-main-play' })
  expect(await eventually(async () => (calls.filter(c => c.tool === 'list_vaults').length > reads ? true : undefined))).toBe(true)
  expect(launched.some(argv => argv.some(a => /^obsidian:/.test(a)))).toBe(false)
  await ui.unmount()
})

test("the band's primary ▶ launches nothing for a closed local vault Obsidian does not know (its folder's name could open another): a press reads the router again", async ($, on) => {
  const launched: (readonly string[])[] = []
  const closed = { ...LIST, vaults: LIST.vaults.map(v => (v.name === 'main' ? { ...v, type: 'local', online: false, path: 'C:\\VAULTS\\Main' } : v)) }
  const calls = wire(on, { list: closed, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } } as Parameters<typeof wire>[1])
  // Obsidian's registry lists another folder: main is not in it.
  obsidianKnows(on, ['C:\\VAULTS\\Other'])
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  expect(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'band-main-state')?.props?.backgroundColor).toBe('inactive')
  const reads = calls.filter(c => c.tool === 'list_vaults').length
  await ui.press({ key: 'band-main-play' })
  expect(await eventually(async () => (calls.filter(c => c.tool === 'list_vaults').length > reads ? true : undefined))).toBe(true)
  expect(launched.some(argv => argv.some(a => /^obsidian:/.test(a)))).toBe(false)
  await ui.unmount()
})

test("the band's primary ▶ is grey and dim while nothing is known of the vault (no answer yet): a press reads the router again and launches nothing; green only on a vault that answers", async ($, on) => {
  const launched: (readonly string[])[] = []
  const unknown = { ...LIST, vaults: LIST.vaults.map(v => (v.name === 'main' ? { ...v, type: 'local', online: null, path: 'C:\\VAULTS\\Main' } : v)) }
  const calls = wire(on, { list: unknown, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } } as Parameters<typeof wire>[1])
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  expect(nodes.find(n => keyOf(n) === 'band-main-state')?.props?.backgroundColor).toBe('inactive')
  expect(nodes.find(n => keyOf(n) === 'band-main-play')?.props?.dimColor).toBe(true)
  const reads = calls.filter(c => c.tool === 'list_vaults').length
  await ui.press({ key: 'band-main-play' })
  expect(await eventually(async () => (calls.filter(c => c.tool === 'list_vaults').length > reads ? true : undefined))).toBe(true)
  expect(launched.some(argv => argv.some(a => /^obsidian:/.test(a)))).toBe(false)
  await ui.unmount()
})

test("a band too narrow for every secondary shows a menu of them all, and the picked one's controls beside it", async ($, on) => {
  const names = ['alpha-vault', 'beta-vault', 'gamma-vault', 'delta-vault', 'epsilon-vault']
  const many = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: names } }
  wire(on, { list: many })
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 110 }, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  const texts = await bandTexts(ui)
  // No name on the line: the menu names them, in the binding's order, each
  // with its state and its tier as glyphs; the first is picked.
  expect(names.some(n => texts.includes(n))).toBe(false)
  const menu = nodes.find(n => n.type === 'Select' && keyOf(n) === 'band-pick')
  expect((menu?.props?.options as { value: string; label: string }[]).map(o => [o.value, o.label])).toEqual(names.map(n => [n, `▶ ${n} ✋`]))
  expect(menu?.props?.value).toBe('alpha-vault')
  // The picked one's controls, unframed: its ▶, its tier; no name, and no
  // bar (it opens nowhere).
  const rows = nodes.filter(n => /^band-row-/.test(keyOf(n) ?? ''))
  expect(rows.map(n => keyOf(n))).toEqual(['band-row-alpha-vault'])
  const slot = nodesOf(rows[0] as never)
  expect(slot.some(n => keyOf(n) === 'band-pause-alpha-vault')).toBe(true)
  expect(slot.some(n => keyOf(n) === 'band-tier-alpha-vault')).toBe(true)
  expect(slot.some(n => /^band-(name|open|plain|bar)-/.test(keyOf(n) ?? ''))).toBe(false)
  // Nothing framed in this form (the mockup over v0.117.1): neither the picked
  // controls nor the primary — the menu's pill is the line's shape.
  expect(rows[0]?.props?.borderStyle).toBeUndefined()
  const main = nodes.find(n => keyOf(n) === 'band-main-row')
  expect(main?.type).toBe('Box')
  expect(main?.props?.borderStyle).toBeUndefined()
  // The menu stands where the slots were, before the picked one.
  const keys = nodes.map(n => keyOf(n)).filter((k): k is string => !!k)
  expect(keys.indexOf('band-main-row')).toBeLessThan(keys.indexOf('band-pick'))
  expect(keys.indexOf('band-pick')).toBeLessThan(keys.indexOf('band-row-alpha-vault'))
  // Room for the words at this width: the headings and the toggle's label stay.
  expect(texts).toContain('Secondaires :')
  expect(nodes.find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')?.props?.label).toMatch(/^◧ (Masquer|Afficher) le panneau$/)
  await ui.unmount()

  // Wide enough, all of them on the line and no menu.
  const wide = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  const all = await bandTexts(wide)
  expect(names.every(n => all.includes(n))).toBe(true)
  expect(nodesOf(await wide.drawn()).some(n => n.type === 'Select')).toBe(false)
  await wide.unmount()
})

test("the band's toggle closes the pane, then opens it again", async ($, on) => {
  const state: { list: unknown; opens?: number; closes?: number } = { list: LIST }
  wire(on, state)
  engineBand(on)
  // /vaults opened the pane: the toggle offers to hide it.
  await begin($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const toggle = async () => nodesOf(await ui.drawn()).find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')
  expect((await toggle())?.props?.label).toBe('◧ Masquer le panneau')
  const closesBefore = state.closes ?? 0
  await ui.press({ key: 'toggle-pane' })
  expect(state.closes).toBe(closesBefore + 1)
  expect((await toggle())?.props?.label).toBe('◧ Afficher le panneau')
  const opensBefore = state.opens ?? 0
  await ui.press({ key: 'toggle-pane' })
  expect(state.opens).toBe(opensBefore + 1)
  expect((await toggle())?.props?.label).toBe('◧ Masquer le panneau')
  await ui.unmount()
})

test('the band yields to an unread router, to OBSIDIAN_ROUTER_NO_VAULT_BAND and to a survey', async ($, on) => {
  const state = { list: LIST as unknown, env: { OBSIDIAN_ROUTER_NO_VAULT_BAND: '1' } as Record<string, string> }
  wire(on, state)
  engineBand(on)
  // Not read yet: the engine's band only.
  const before = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await before.find({ type: 'Button', key: 'toggle-pane' })).toBeFalsy()
  expect(await before.find({ type: 'Text', text: /^engine band$/ })).toBeTruthy()
  await before.unmount()

  await begin($)
  // Opted out: the band is the engine's, the pane still works.
  const off = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await off.find({ type: 'Button', key: 'toggle-pane' })).toBeFalsy()
  expect(await off.find({ type: 'Text', text: /^engine band$/ })).toBeTruthy()
  await off.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
  await pane.unmount()

  // Opted in again: drawn, but a survey up makes it yield.
  state.env = {}
  await begin($)
  const shown = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await shown.find({ type: 'Button', key: 'toggle-pane' })).toBeTruthy()
  await shown.unmount()
  const survey = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'desktop' })
  expect(await survey.find({ type: 'Button', key: 'toggle-pane' })).toBeFalsy()
  await survey.unmount()
})

test('the tier radios show each tier with the badge the band uses', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const box = nodesOf(await ui.drawn()).find(n => keyOf(n) === 'mode-docs')
  // The badge alone, after the ring: the legend under the menu carries the words.
  expect(nodesOf(box as never).filter(n => n.type === 'Button').map(n => n.props?.label)).toEqual(['◉ 🔒', '○ ✋', '○ ✏️'])
  await ui.unmount()
})

test('a pane asked for but waiting undrawn is offered by the band, and its press opens it', async ($, on) => {
  // A narrow terminal: the open is answered, not placed.
  const state: { list: unknown; opens?: number; unplaced?: boolean } = { list: LIST, unplaced: true }
  wire(on, state)
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const toggle = async () => nodesOf(await ui.drawn()).find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')
  expect((await toggle())?.props?.label).toBe('◧ Afficher le panneau')
  const opensBefore = state.opens ?? 0
  await ui.press({ key: 'toggle-pane' })
  expect(state.opens).toBe(opensBefore + 1)
  await ui.unmount()
})

test('hiding the pane while the startup read is under way keeps it hidden', async ($, on) => {
  let release = () => {}
  const state: { list: unknown; opens?: number; closes?: number; held?: Promise<void> } = {
    list: LIST,
    held: new Promise<void>(resolve => {
      release = resolve
    }),
  }
  wire(on, state)
  engineBand(on)
  // The startup read takes the hold; /vaults reads past it and opens the pane.
  await $.session.start(START)
  await $.command.run({
    command: 'vaults',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'toggle-pane' })).toBeTruthy()
  await ui.press({ key: 'toggle-pane' })
  const opensAfterHide = state.opens ?? 0
  // The startup read answers now: it must not reopen what was hidden.
  release()
  for (let i = 0; i < 50; i += 1) {
    await ui.drawn()
  }
  expect(state.opens ?? 0).toBe(opensAfterHide)
  const label = nodesOf(await ui.drawn()).find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')?.props?.label
  expect(label).toBe('◧ Afficher le panneau')
  await ui.unmount()
})

test('a band too narrow for the menu with its words is compact: no headings, the toggle as "◧", the menu and the picked controls kept', async ($, on) => {
  wire(on, { list: LIST })
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 40 }, surface: 'desktop' })
  const texts = await bandTexts(ui)
  const nodes = nodesOf(await ui.drawn())
  expect(texts).not.toContain('Principal :')
  expect(texts).not.toContain('Secondaires :')
  expect(texts.includes('docs') || texts.includes('notes')).toBe(false)
  // The primary stays, with its dot; the menu and the first one's controls too.
  expect(texts).toContain('main')
  expect(nodes.find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')?.props?.label).toBe('◧')
  expect(nodes.some(n => n.type === 'Select' && keyOf(n) === 'band-pick')).toBe(true)
  expect(nodes.filter(n => /^band-row-/.test(keyOf(n) ?? '')).map(n => keyOf(n))).toEqual(['band-row-docs'])
  expect(nodes.some(n => keyOf(n) === 'band-pause-docs')).toBe(true)
  await ui.unmount()
})

// The band's line, cell by cell, for main + docs + notes on the desktop:
// "Principal : [● main]" (a frame, a cell each side), spacer, "Secondaires :"
// and the toggle take 63; " [▶ docs 🔒]" 12 more; " [▶ notes ✋]" 13: both on
// the line from 88, never one alone. Under 88, the menu's form — nothing
// framed there: the fixed part 61, a gap, the menu ("▶ docs 🔒" and
// "▶ notes ✋" are 9 cells; the chevron and its chrome 4) and the picked one's
// controls (▶ 🔒, 5) — takes 80 with the words; under 80 the line is compact.
test('the line holds every secondary or turns into the menu, which keeps its words down to a width', async ($, on) => {
  wire(on, { list: LIST })
  engineBand(on)
  await begin($)
  const shape = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns }, surface: 'desktop' })
    const nodes = nodesOf(await ui.drawn())
    const texts = await bandTexts(ui)
    await ui.unmount()

    return {
      names: ['docs', 'notes'].filter(n => texts.includes(n)),
      hasMenu: nodes.some(n => n.type === 'Select' && keyOf(n) === 'band-pick'),
      hasWords: texts.includes('Secondaires :'),
    }
  }
  const firstWhere = async (holds: (s: { names: string[]; hasMenu: boolean; hasWords: boolean }) => boolean) => {
    for (let columns = 40; columns < 160; columns += 1) {
      if (holds(await shape(columns))) {
        return columns
      }
    }

    return -1
  }
  const wordsAt = await firstWhere(s => s.hasWords)
  const lineAt = await firstWhere(s => s.names.length === 2)
  expect([wordsAt, lineAt]).toEqual([80, 88])
  expect(await shape(wordsAt - 1)).toEqual({ names: [], hasMenu: true, hasWords: false })
  expect(await shape(wordsAt)).toEqual({ names: [], hasMenu: true, hasWords: true })
  expect(await shape(lineAt - 1)).toEqual({ names: [], hasMenu: true, hasWords: true })
  expect(await shape(lineAt)).toEqual({ names: ['docs', 'notes'], hasMenu: false, hasWords: true })
  // The line's form costs the fixed part with the primary's frame and the two
  // framed slots; the menu's, the fixed part bare, a gap, the menu and the
  // picked controls bare: eight cells apart.
  expect(lineAt - wordsAt).toBe(2 + 12 + 13 - (1 + 9 + 4 + 5))
})

test('the band counts a name\'s mark where it is drawn: on the desktop, for a vault that opens', async ($, on) => {
  const openable = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, also: ['extra', 'notes'] },
    vaults: [...LIST.vaults.filter(v => v.name !== 'notes'), { name: 'notes', type: 'local', online: false, path: 'C:\\VAULTS\\Notes' }],
  }
  wire(on, { list: openable })
  engineBand(on)
  await begin($)
  const firstShowing = async (name: string, surface: 'desktop' | 'terminal') => {
    for (let columns = 40; columns < 160; columns += 1) {
      const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: columns }, surface })
      const has = (await bandTexts(ui)).includes(name)
      await ui.unmount()
      if (has) {
        return columns
      }
    }

    return -1
  }
  // The terminal draws no mark: a remote vault's 🌐 and ✳ keys (5 cells) and
  // the "│" before them (2), a local one nothing. The desktop: notes (local)
  // its bar and Obsidian mark, 5 cells; extra (remote) its bar, the planet and
  // Claude's mark, 8.
  // The line holds both or neither (under it, the menu names them): terminal
  // 61 + extra (1 + 1 + 1 + 5 + 1 + 2 + 2 + 5 = 18) + notes (1 + 2 + 1 + 1 + 5
  // + 1 + 2 = 13) = 92. The desktop frames the primary and each slot (two
  // cells each, the "│ " before notes gone: +4), draws Claude's mark at 3
  // cells not 2 (+1), notes' Obsidian mark and its bar (+5): 102.
  expect([await firstShowing('extra', 'terminal'), await firstShowing('notes', 'terminal')]).toEqual([92, 92])
  expect([await firstShowing('extra', 'desktop'), await firstShowing('notes', 'desktop')]).toEqual([102, 102])
})

// Two cells per CJK character: "資料庫一" is 8 cells, not 4; "文書庫二三" 10,
// not 5. On the terminal the fixed part is 61 ("Principal : ● main", spacer,
// "Secondaires :", the toggle), the first slot 1 + 1 + 1 + 8 + 1 + 2 = 14,
// the second 1 + 2 + 1 + 1 + 10 + 1 + 2 = 18: both on the line from 93 — nine
// columns later than two Latin names of four and five letters would be (84).
test('the band counts a wide character as two cells', async ($, on) => {
  const wide = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['資料庫一', '文書庫二三'] } }
  wire(on, { list: wide })
  engineBand(on)
  await begin($)
  const at = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns }, surface: 'terminal' })
    const texts = await bandTexts(ui)
    await ui.unmount()

    return texts
  }
  let lineAt = -1
  for (let columns = 40; columns < 160 && lineAt === -1; columns += 1) {
    if ((await at(columns)).includes('文書庫二三')) {
      lineAt = columns
    }
  }
  expect(lineAt).toBe(93)
  // Never one of the two alone on the line.
  expect((await at(92)).includes('資料庫一')).toBe(false)
  expect(await at(93)).toEqual(expect.arrayContaining(['資料庫一', '文書庫二三']))
})

test('a pane the app draws on its own is told to the band', async ($, on) => {
  const state: { list: unknown; clock?: ReturnType<typeof mock.clock> } = { list: LIST }
  wire(on, state)
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const label = async () => nodesOf(await band.drawn()).find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')?.props?.label
  // Hidden from the band: it offers the pane again.
  await band.press({ key: 'toggle-pane' })
  expect(await label()).toBe('◧ Afficher le panneau')
  // The app draws the pane from its saved layout, through no open of the
  // module's and with no read behind it: only the pane's own drawing says so.
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await state.clock?.advance(0)
  expect(await label()).toBe('◧ Masquer le panneau')
  await pane.unmount()
  await band.unmount()
})

test('the band names "Principal :" and "Secondaires :" in bold, the vault names plain', async ($, on) => {
  wire(on, { list: LIST })
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const texts = nodesOf(await ui.drawn()).filter(n => n.type === 'Text')
  const byText = (words: string) => texts.find(n => textOf(n) === words)
  expect(byText('Principal :')?.props?.weight).toBe('semibold')
  expect(byText('Secondaires :')?.props?.weight).toBe('semibold')
  expect(byText('main')?.props?.weight).toBeFalsy()
  expect(byText('docs')?.props?.weight).toBeFalsy()
  await ui.unmount()
})

// What the plugin's folder holds in these tests: an English file that lacks
// one key (the band's "Secondaries:"), so the French one shows through.
const EN = {
  '_meta.name': 'English',
  'band.primary': 'Primary:',
  'band.show': '◧ Show the pane',
  'band.hide': '◧ Hide the pane',
  'primary.title': 'Primary',
  'admin.general': 'General',
}
function localeFiles(on: On, extra: (path: string) => string | undefined = () => undefined) {
  on('fs.read', (_, e) => {
    if (/locales[\\/]en\.json$/.test(e.path)) {
      return { value: JSON.stringify(EN) }
    }
    const other = extra(e.path)
    if (other !== undefined) {
      return { value: other }
    }
    throw new Error(`no such file: ${e.path}`)
  })
  on('fs.list', () => ({
    value: [
      { name: 'en.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false },
      { name: 'fr.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false },
    ],
  }))
}

test('OBSIDIAN_ROUTER_LANG=en draws the English file, French where it lacks a key', async ($, on) => {
  wire(on, { list: LIST, env: { OBSIDIAN_ROUTER_LANG: 'en' } })
  localeFiles(on)
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const texts = await bandTexts(band)
  expect(texts).toContain('Primary:')
  // Missing from the English file: the compiled French.
  expect(texts).toContain('Secondaires :')
  await band.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Text', text: /^Primary$/ })).toBeTruthy()
  await pane.unmount()
})

// The console, unfolded on one of its sections: the console and the section
// are session state, so each is opened only if it is not open already.
const openAdmin = async (ui: Mounted, section = 'register') => {
  if (!(await ui.find({ key: 'admin-general' }))) {
    await ui.press({ key: 'nav-admin' })
  }
  if (!(await ui.find({ key: `admin-${section}-panel` }))) {
    await ui.press({ key: `admin-sec-${section}` })
  }
}

test('the console lists the language files and switches the language', async ($, on) => {
  wire(on, { list: LIST })
  localeFiles(on)
  engineBand(on)
  await begin($)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(pane, 'general')
  const select = nodesOf(await pane.drawn()).find(n => n.type === 'Select' && keyOf(n) === 'admin-language-select')
  expect((select?.props?.options as { value: string; label: string }[] | undefined)?.map(o => o.label)).toEqual([
    'English',
    'Français',
  ])
  await pane.select({ key: 'admin-language-select', value: 'en' })
  // The console, in English, holds the pane; back to the vaults, they are in English too.
  expect(await pane.find({ type: 'Text', text: /^GENERAL$/ })).toBeTruthy()
  await pane.press({ key: 'nav-admin' })
  expect(await pane.find({ type: 'Text', text: /^Primary$/ })).toBeTruthy()
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await bandTexts(band)).toContain('Primary:')
  await band.unmount()
  await pane.unmount()
})

// WireGuard on Windows, as the console reads it: the client's path, and the
// tunnels PowerShell lists as running.
function windowsWireguard(on: On, state: { isInstalled: boolean; tunnels: string[]; launched: (readonly string[])[] }) {
  on('fs.stat', (_, e) => {
    if (state.isInstalled && /WireGuard[\\/]wireguard\.exe$/i.test(e.path)) {
      return { value: { kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false } }
    }
    throw new Error(`no such file: ${e.path}`)
  })
  on('process.run', (_, e) => {
    if (e.argv[0] === 'powershell') {
      return {
        value: { exitCode: 0, stdout: state.tunnels.join('\r\n'), stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
      }
    }
    state.launched.push(e.argv)

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

const SILENT_REMOTES = {
  ...LIST,
  vaults: LIST.vaults.map(v => (v.type === 'remote' ? { ...v, online: false } : v)),
}

test('WireGuard installed but off, remote vaults silent: the banner says so and opens the client', async ($, on) => {
  const toasts: string[] = []
  wire(on, { list: SILENT_REMOTES, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, toasts })
  const wg = { isInstalled: true, tunnels: [] as string[], launched: [] as (readonly string[])[] }
  windowsWireguard(on, wg)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui, 'wireguard')
  expect(await ui.find({ type: 'Text', text: /^installé, mais aucun tunnel actif/ })).toBeTruthy()
  // The banner is the vaults' own: back to them, it opens the client.
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'tunnel-open' })
  expect(wg.launched).toContainEqual(['cmd', '/c', 'start', '', 'C:\\Program Files\\WireGuard\\wireguard.exe'])
  await ui.unmount()
})

test('WireGuard not installed: the console offers the client, the guide and the setup prompt', async ($, on) => {
  wire(on, { list: SILENT_REMOTES, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  const wg = { isInstalled: false, tunnels: [] as string[], launched: [] as (readonly string[])[] }
  windowsWireguard(on, wg)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui, 'wireguard')
  expect(await ui.find({ type: 'Text', text: /^non installé/ })).toBeTruthy()
  // The header's line: the first sentence only, its dot in warning.
  const wgNote = nodesOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'admin-sec-wireguard-note') as never).filter(n => n.type === 'Text')
  expect(wgNote.map(n => textOf(n))).toEqual(['●', 'non installé'])
  expect(wgNote[0]?.props?.color).toBe('warning')
  await ui.press({ key: 'wg-install' })
  await ui.press({ key: 'wg-guide' })
  await ui.press({ key: 'wg-prompt' })
  expect(wg.launched.map(argv => argv[2])).toEqual([
    'https://www.wireguard.com/install/',
    'https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/deploy/remote-vault/README.md',
    'https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/deploy/remote-vault/PROMPT.md',
  ])
  await ui.unmount()
})

test('a local vault is registered by its REST address, and the key does not stay in the form', async ($, on) => {
  const state = { list: LIST as unknown, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } }
  const calls = wire(on, state)
  windowsWireguard(on, { isInstalled: true, tunnels: ['wg0'], launched: [] })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui)
  // A missing key: refused in words, nothing sent.
  await ui.input({ key: 'admin-name', text: 'notes2', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27124', kind: 'change' })
  await ui.press({ key: 'admin-register-submit' })
  expect(await ui.find({ type: 'Text', text: /^Colle la clé API/ })).toBeTruthy()
  expect(calls.some(c => c.tool === 'register_remote_vault')).toBe(false)
  await ui.input({ key: 'admin-apiKey', text: 'KEY-123', kind: 'change' })
  await ui.press({ key: 'admin-register-submit' })
  expect(calls.find(c => c.tool === 'register_remote_vault')?.args).toEqual({
    name: 'notes2',
    baseUrl: 'https://127.0.0.1:27124',
    apiKey: 'KEY-123',
    tlsInsecure: true,
    description: 'Vault local enregistré depuis le panneau des vaults',
  })
  const keyField = nodesOf(await ui.drawn()).find(n => n.type === 'Input' && keyOf(n) === 'admin-apiKey')
  expect(keyField?.props?.value).toBe('')
  expect(JSON.stringify(await ui.drawn()).includes('KEY-123')).toBe(false)
  await ui.unmount()
})

test('a remote vault needs no WireGuard but HTTPS; its certificate is verified unless accepted; its web UI port goes into the description', async ($, on) => {
  const calls = wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  const wg = { isInstalled: true, tunnels: [] as string[], launched: [] as (readonly string[])[] }
  windowsWireguard(on, wg)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui)
  await ui.press({ key: 'admin-kind-remote' })
  await ui.input({ key: 'admin-name', text: 'IB', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27186', kind: 'change' })
  await ui.input({ key: 'admin-uiPort', text: '3009', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'KEY-IB', kind: 'change' })
  // Plain HTTP at an address: refused in words, nothing sent.
  await ui.press({ key: 'admin-scheme-http' })
  await ui.press({ key: 'admin-register-submit' })
  expect(calls.some(c => c.tool === 'register_remote_vault')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /^Le HTTP n’est accepté que sur cette machine/ })).toBeTruthy()
  // HTTPS, the certificate left to be verified.
  await ui.press({ key: 'admin-scheme-https' })
  await ui.press({ key: 'admin-register-submit' })
  expect(calls.find(c => c.tool === 'register_remote_vault')?.args).toEqual({
    name: 'IB',
    baseUrl: 'https://10.8.0.1:27186',
    apiKey: 'KEY-IB',
    tlsInsecure: false,
    description: 'Vault distant enregistré depuis le panneau des vaults (UI :3009)',
  })
  // WireGuard is read as off: said, as information, not a refusal.
  expect(wg.tunnels).toEqual([])
  expect(await eventually(() => ui.find({ type: 'Text', text: /^WireGuard est éteint\. Ce n’est pas bloquant/ }))).toBeTruthy()
  // The plugin's own certificate, taken only with the box ticked.
  // The form was cleared for the next vault, its kind and scheme kept.
  await ui.input({ key: 'admin-name', text: 'IB2', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27187', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'KEY-IB2', kind: 'change' })
  await ui.press({ key: 'admin-self-signed-box' })
  // Accepted for that address alone.
  await ui.input({ key: 'admin-host', text: '10.8.0.9', kind: 'change' })
  expect(String((await ui.find({ key: 'admin-self-signed-box' }))?.props?.label)).toMatch(/^☐/)
  await ui.press({ key: 'admin-self-signed-box' })
  await ui.input({ key: 'admin-port', text: '27188', kind: 'change' })
  expect(String((await ui.find({ key: 'admin-self-signed-box' }))?.props?.label)).toMatch(/^☐/)
  await ui.press({ key: 'admin-self-signed-box' })
  await ui.press({ key: 'admin-register-submit' })
  expect(calls.filter(c => c.tool === 'register_remote_vault').at(-1)?.args?.tlsInsecure).toBe(true)
  await ui.unmount()
})

test('a removal asked about a vault whose name is given to another one: the question goes, and nothing is taken out', async ($, on) => {
  const build = { marks: { extra: 'm9' } }
  const calls = wire(on, { list: { ...LIST, routerBuild: build } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui, 'unregister')
  await ui.press({ key: 'admin-remove-button' })
  expect(await ui.find({ type: 'Button', key: 'admin-remove-confirm' })).toBeTruthy()
  build.marks = { extra: 'autre' }
  await ui.press({ key: 'nav-vaults' })
  await ui.press({ key: 'refresh' })
  await openAdmin(ui, 'unregister')
  expect(await ui.find({ type: 'Button', key: 'admin-remove-confirm' })).toBeFalsy()
  expect(calls.filter(c => c.tool === 'unregister_vault')).toEqual([])
  await ui.unmount()
})

test('removing a vault from the router: one menu, one button, a confirming second press', async ($, on) => {
  const calls = wire(on, { list: { ...LIST, routerBuild: { marks: { extra: 'm9' } } } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui, 'unregister')
  // Bound vaults cannot be removed: the menu lists only the registered, unbound ones.
  const menu = nodesOf(await ui.drawn()).find(n => n.type === 'Select' && keyOf(n) === 'admin-remove-select')
  const values = ((menu?.props?.options as { value: string }[] | undefined) ?? []).map(o => o.value)
  expect(values).toContain('extra')
  expect(values).not.toContain('docs')
  await ui.select({ key: 'admin-remove-select', value: 'extra' })
  await ui.press({ key: 'admin-remove-button' })
  expect(calls.some(c => c.tool === 'unregister_vault')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /^Retirer extra du router \?$/ })).toBeTruthy()
  await ui.press({ key: 'admin-remove-cancel' })
  expect(await ui.find({ type: 'Button', key: 'admin-remove-confirm' })).toBeFalsy()
  await ui.press({ key: 'admin-remove-button' })
  await ui.press({ key: 'admin-remove-confirm' })
  expect(calls.find(c => c.tool === 'unregister_vault')?.args).toEqual({ name: 'extra', ifVaultMark: 'm9' })
  await ui.unmount()
})

test('a vault registered on the loopback is listed as local, with no web UI button', async ($, on) => {
  const withLoop = {
    ...LIST,
    vaults: [...LIST.vaults, { name: 'loop', type: 'remote', online: true, baseUrl: 'https://127.0.0.1:27124', description: 'UI :3001' }],
  }
  wire(on, { list: withLoop })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await showTab(ui, 'nav-add')
  const row = nodesOf(await ui.drawn()).find(n => keyOf(n) === 'pickrow-left-loop')
  expect(nodesOf(row as never).filter(n => n.type === 'Text').map(n => textOf(n))).toContain('Local')
  expect(await ui.find({ type: 'Button', key: 'ui-loop' })).toBeFalsy()
  await ui.unmount()
})

test('the console keeps the key off the public network: a local vault on the loopback, a remote one at a private address', async ($, on) => {
  const calls = wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  windowsWireguard(on, { isInstalled: true, tunnels: ['wg0'], launched: [] })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui)
  await ui.input({ key: 'admin-name', text: 'x', kind: 'change' })
  await ui.input({ key: 'admin-host', text: 'vault.example.com', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27124', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'K', kind: 'change' })
  await ui.press({ key: 'admin-register-submit' })
  expect(await ui.find({ type: 'Text', text: /^Un vault local s'enregistre sur cette machine/ })).toBeTruthy()
  await ui.press({ key: 'admin-kind-remote' })
  await ui.input({ key: 'admin-host', text: '8.8.8.8', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'K', kind: 'change' })
  await ui.press({ key: 'admin-register-submit' })
  expect(await ui.find({ type: 'Text', text: /^Un vault distant passe par le tunnel/ })).toBeTruthy()
  expect(calls.some(c => c.tool === 'register_remote_vault')).toBe(false)
  // ::1 is a loopback too, written as a URL can hold it.
  await ui.press({ key: 'admin-kind-local' })
  await ui.input({ key: 'admin-host', text: '::1', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'K', kind: 'change' })
  await ui.press({ key: 'admin-register-submit' })
  expect(calls.find(c => c.tool === 'register_remote_vault')?.args?.baseUrl).toBe('https://[::1]:27124')
  await ui.unmount()
})

test('a WireGuard read that fails is "unknown", and does not block a remote vault', async ($, on) => {
  const calls = wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false } }))
  on('process.run', () => ({
    value: { exitCode: 1, stdout: '', stderr: 'access denied', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui, 'wireguard')
  expect(await ui.find({ type: 'Text', text: /^état inconnu/ })).toBeTruthy()
  await openAdmin(ui, 'register')
  await ui.press({ key: 'admin-kind-remote' })
  await ui.input({ key: 'admin-name', text: 'IB', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27186', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'K', kind: 'change' })
  await ui.press({ key: 'admin-register-submit' })
  expect(calls.find(c => c.tool === 'register_remote_vault')?.args?.baseUrl).toBe('https://10.8.0.1:27186')
  await ui.unmount()
})

test('a key typed but not sent is dropped when the console is folded', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui)
  await ui.input({ key: 'admin-apiKey', text: 'SECRET-1', kind: 'change' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'nav-admin' })
  const keyField = nodesOf(await ui.drawn()).find(n => n.type === 'Input' && keyOf(n) === 'admin-apiKey')
  expect(keyField?.props?.value).toBe('')
  await ui.unmount()
})

test('an IPv4 a URL would read as octal ("010.0.0.1" is 8.0.0.1) is refused, never sent', async ($, on) => {
  const calls = wire(on, { list: LIST, env: { APPDATA: 'C:\Users\me\AppData\Roaming' } })
  windowsWireguard(on, { isInstalled: true, tunnels: ['wg0'], launched: [] })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await openAdmin(ui)
  await ui.press({ key: 'admin-kind-remote' })
  await ui.input({ key: 'admin-name', text: 'x', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27180', kind: 'change' })
  for (const host of ['010.0.0.1', '172.016.0.1', '0x0a.0.0.1']) {
    await ui.input({ key: 'admin-host', text: host, kind: 'change' })
    await ui.input({ key: 'admin-apiKey', text: 'K', kind: 'change' })
    await ui.press({ key: 'admin-register-submit' })
  }
  expect(calls.some(c => c.tool === 'register_remote_vault')).toBe(false)
  await ui.unmount()
})

// The plugin's own manifest and GitHub's, for the update check.
function versions(on: On, installed: string, latest: string, extra: (path: string) => string | undefined = () => undefined) {
  on('fs.read', (_, e) => {
    if (/\.claude-plugin[\\/]plugin\.json$/.test(e.path)) {
      return { value: JSON.stringify({ name: 'obsidian-router', version: installed }) }
    }
    const other = extra(e.path)
    if (other !== undefined) {
      return { value: other }
    }
    throw new Error(`no such file: ${e.path}`)
  })
  on('http.fetch', (_, e) => {
    if (e.url.startsWith('https://raw.githubusercontent.com/')) {
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ version: latest }) } }
    }
    throw new Error(`unreachable: ${e.url}`)
  })
}

test('the menu holds the gear and, at its right end, the router mark; the footer, under a rule, holds GitHub, the version, the badge when GitHub has a newer one, and the automatic update switch', async ($, on) => {
  const launched: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^v0\.107\.0$/ }))).toBeTruthy()
  expect(await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))).toBeTruthy()
  const tree = await ui.drawn()
  const nodes = nodesOf(tree)
  const menu = nodes.find(n => keyOf(n) === 'nav') as Drawn & { children?: Drawn[] }
  // The menu's row: the workspace's line and the tabs, then the router's mark, last — at the right.
  const row = childrenOf(childrenOf(menu)[1])
  expect(keyOf(row[row.length - 1] as Drawn)).toBe('nav-brand')
  expect(nodesOf(row[row.length - 1] as never).some(n => n.type === 'Svg' && n.props?.alt === 'obsidian-mcp-router')).toBe(true)
  // The gear alone at the tabs' right; nothing of the version, the badge or GitHub in the menu.
  const end = nodesOf(menu as never).find(n => keyOf(n) === 'nav-end')
  expect(nodesOf(end as never).filter(n => n.type === 'Svg').map(n => n.props?.alt)).toEqual(['Administration'])
  expect(nodesOf(menu as never).some(n => ['update-badge', 'github'].includes(keyOf(n) ?? '') || (n.type === 'Text' && /^v\d/.test(textOf(n))))).toBe(false)
  // The footer, the pane's last part in the flow: a rule, then GitHub's mark, the version and the badge at the
  // left, the automatic update's switch at the right, off by default.
  const top = childrenOf(tree as Drawn)
  const footer = nodes.find(n => keyOf(n) === 'pane-footer') as Drawn
  expect(footer).toBeTruthy()
  expect(top.filter(n => keyOf(n) !== 'sticky-bar').pop()).toBe(footer)
  expect(keyOf(childrenOf(footer)[0] as Drawn)).toBe('pane-footer-rule')
  expect(nodesOf(childrenOf(footer)[0] as never).some(n => n.type === 'Text' && /^─+$/.test(textOf(n)))).toBe(true)
  const about = nodesOf(footer as never).find(n => keyOf(n) === 'pane-footer-about')
  expect(nodesOf(about as never).some(n => n.type === 'Svg' && n.props?.alt === 'GitHub')).toBe(true)
  expect(nodesOf(about as never).some(n => n.type === 'Text' && textOf(n) === 'v0.107.0')).toBe(true)
  expect(nodesOf(about as never).some(n => keyOf(n) === 'update-badge')).toBe(true)
  const auto = nodesOf(footer as never).find(n => keyOf(n) === 'pane-footer-auto')
  expect(nodesOf(auto as never).some(n => n.type === 'Text' && textOf(n) === 'Mise à jour automatique')).toBe(true)
  expect(nodesOf(auto as never).find(n => keyOf(n) === 'auto-update-off')?.props?.dimColor).toBe(false)
  expect(nodesOf(auto as never).find(n => keyOf(n) === 'auto-update-on')?.props?.dimColor).toBe(true)
  // The footer stands on every view: the console's and the Configuration tab's too.
  await ui.press({ key: 'nav-admin' })
  expect(await ui.find({ key: 'pane-footer' })).toBeTruthy()
  await ui.press({ key: 'nav-config' })
  expect(await ui.find({ key: 'pane-footer' })).toBeTruthy()
  await ui.press({ key: 'nav-vaults' })
  await ui.press({ key: 'github' })
  expect(launched).toContainEqual(['rundll32', 'url.dll,FileProtocolHandler', 'https://github.com/tboome33/obsidian-mcp-router'])
  // The badge unfolds the console, where the update is.
  await ui.press({ key: 'update-badge' })
  expect(await ui.find({ type: 'Button', key: 'update-run' })).toBeTruthy()
  await ui.unmount()
})


test('no badge when GitHub has the installed version', async ($, on) => {
  wire(on, { list: LIST })
  versions(on, '0.107.0', '0.107.0')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Text', text: /^v0\.107\.0$/ }))
  expect(await ui.find({ type: 'Button', key: 'update-badge' })).toBeFalsy()
  await ui.unmount()
})

// Claude Code's answers to the update: the commands succeed, and its list
// reports the version that landed. `here`: the scopes installed for this
// session's folder (the list is read before the update, to choose the scopes
// to update, and after, to read back what landed). `listFails`: the list exits
// non-zero. `lostAfter`: a scope the second list no longer shows.
type Here = 'user' | 'project' | 'local'
function claudeCli(
  on: On,
  runs: (readonly string[])[],
  landed: string,
  project = landed,
  failing?: Here | Here[],
  { here = ['user', 'project'] as Here[], listFails = false, lostAfter }: { here?: Here[]; listFails?: boolean; lostAfter?: Here } = {},
) {
  let lists = 0
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      runs.push(e.argv)
    }
    const id = 'obsidian-router@obsidian-mcp-router-marketplace'
    const isList = e.argv.includes('list')
    if (isList) {
      lists += 1
    }
    const shown = here.filter(s => !(lostAfter === s && lists > 1))
    const stdout = isList
      ? JSON.stringify([
          ...shown.map(s => (s === 'user' ? { id, version: landed, scope: 'user' } : { id, version: project, scope: s, projectPath: START.cwd })),
          // Another project's older install: not this update's business.
          { id, version: '0.91.1', scope: 'project', projectPath: 'C:\elsewhere' },
        ])
      : 'ok'
    const failingList = failing === undefined ? [] : ([] as Here[]).concat(failing)
    const isFailing =
      (e.argv.includes('update') && e.argv.includes('--scope') && failingList.some(f => e.argv.includes(f))) || (isList && listFails)

    return {
      value: {
        exitCode: isFailing ? 1 : 0,
        stdout,
        stderr: isFailing ? 'permission denied' : '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })
}

const MARKET_UPDATE = ['cmd', '/c', 'claude', 'plugin', 'marketplace', 'update', 'obsidian-mcp-router-marketplace']
const LIST_JSON = ['cmd', '/c', 'claude', 'plugin', 'list', '--json']
const UPDATE_SCOPE = (scope: Here) => ['cmd', '/c', 'claude', 'plugin', 'update', 'obsidian-router@obsidian-mcp-router-marketplace', '--scope', scope]

async function pressUpdate($: Parameters<TestBody>[0]) {
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))
  await ui.press({ key: 'update-badge' })
  await ui.press({ key: 'update-run' })

  return ui
}

// Claude Code's own refusal, as v2.1.357 prints it.
const MARKET_REFUSAL =
  "✘ Failed to update marketplace(s): Not updated: this GitHub address may belong to somebody else now. Ask whoever runs this marketplace for its current address, and have it changed under extraKnownMarketplaces in the settings that list it. What's installed still works."
for (const stream of ['stderr', 'stdout'] as const) {
  test(`the repository no longer holds the installed version (${stream}): the pane sends to the guide and removes nothing`, async ($, on) => {
    const runs: (readonly string[])[] = []
    wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
    versions(on, '0.141.0', '0.142.0')
    on('process.run', (_, e) => {
      if (e.argv[0] !== 'powershell') {
        runs.push(e.argv)
      }

      return { value: { exitCode: 1, stdout: '', stderr: '', [stream]: MARKET_REFUSAL, isStdoutTruncated: false, isStderrTruncated: false } }
    })
    const ui = await pressUpdate($)
    expect(runs).toEqual([MARKET_UPDATE])
    expect(
      await ui.find({ type: 'Text', text: /^La mise à jour a échoué : Claude Code ne retrouve plus ta version.*docs\/how-to-update\.md$/ }),
    ).toBeTruthy()
    await ui.unmount()
  })
}

test('v0.136.0: with only the user install, only the user scope is updated — no failing project call', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0', '0.108.0', undefined, { here: ['user'] })
  const ui = await pressUpdate($)
  expect(runs).toEqual([MARKET_UPDATE, LIST_JSON, UPDATE_SCOPE('user'), LIST_JSON])
  expect(await ui.find({ type: 'Text', text: /^Plugin mis à jour en v0\.108\.0/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /a échoué/ })).toBeFalsy()
  await ui.unmount()
})

test('v0.136.0: a local install is updated as local, never as project', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0', '0.108.0', undefined, { here: ['user', 'local'] })
  const ui = await pressUpdate($)
  expect(runs).toEqual([MARKET_UPDATE, LIST_JSON, UPDATE_SCOPE('local'), UPDATE_SCOPE('user'), LIST_JSON])
  await ui.unmount()
})

test('v0.136.0: a failed list stops before any update, and says so', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0', '0.108.0', undefined, { listFails: true })
  const ui = await pressUpdate($)
  expect(runs).toEqual([MARKET_UPDATE, LIST_JSON])
  expect(await ui.find({ type: 'Text', text: /^La mise à jour a échoué : claude plugin list --json/ })).toBeTruthy()
  await ui.unmount()
})

test('v0.136.0: a local row whose version is unreadable is still updated, and the result is unverified', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0', 'dev-build', undefined, { here: ['user', 'local'] })
  const ui = await pressUpdate($)
  expect(runs).toEqual([MARKET_UPDATE, LIST_JSON, UPDATE_SCOPE('local'), UPDATE_SCOPE('user'), LIST_JSON])
  expect(await ui.find({ type: 'Text', text: /^Les commandes de mise à jour ont abouti, mais la version installée n'a pas pu être relue/ })).toBeTruthy()
  await ui.unmount()
})

test('v0.136.0: every scope that failed is named, not only the first', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0', '0.108.0', ['local', 'project'], { here: ['user', 'project', 'local'] })
  const ui = await pressUpdate($)
  expect(await ui.find({ type: 'Text', text: /La mise à jour \(local\) a échoué : permission denied.*La mise à jour \(project\) a échoué : permission denied/ })).toBeTruthy()
  await ui.unmount()
})

test('v0.136.0: a scope that ran but is not read back makes the result unverified, not done', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0', '0.108.0', undefined, { here: ['user', 'project'], lostAfter: 'project' })
  const ui = await pressUpdate($)
  expect(await ui.find({ type: 'Text', text: /^Les commandes de mise à jour ont abouti, mais la version installée n'a pas pu être relue/ })).toBeTruthy()
  await ui.unmount()
})

test('the console updates the plugin through Claude Code: the marketplace, then this project and the user scope', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))
  await ui.press({ key: 'update-badge' })
  await ui.press({ key: 'update-run' })
  expect(runs).toEqual([
    ['cmd', '/c', 'claude', 'plugin', 'marketplace', 'update', 'obsidian-mcp-router-marketplace'],
    // Which scopes have an install here is read first: only those are updated.
    ['cmd', '/c', 'claude', 'plugin', 'list', '--json'],
    ['cmd', '/c', 'claude', 'plugin', 'update', 'obsidian-router@obsidian-mcp-router-marketplace', '--scope', 'project'],
    ['cmd', '/c', 'claude', 'plugin', 'update', 'obsidian-router@obsidian-mcp-router-marketplace', '--scope', 'user'],
    // What landed is read back, not assumed.
    ['cmd', '/c', 'claude', 'plugin', 'list', '--json'],
  ])
  expect(await ui.find({ type: 'Text', text: /^Plugin mis à jour en v0\.108\.0/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'update-badge' })).toBeFalsy()
  await ui.unmount()
})

// The update replaces the plugin, and Claude Code reloads this module while
// the update is still awaited: the line that cleared the pane's "busy" mark
// never ran, and the mark, kept in the session's state, refused every click
// until the session ended (maintainer, v0.124.0). Here the update never answers.
test('a start clears the mark an unfinished update left on the pane: the next click is sent', async ($, on) => {
  const calls = wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  on('process.run', (_, e) => {
    if (e.argv.includes('marketplace')) {
      return new Promise<never>(() => undefined)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await begin($)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))
  await ui.press({ key: 'update-badge' })
  void ui.press({ key: 'update-run' }).catch(() => undefined)
  await showTab(ui, 'nav-vaults')
  await openClosed(ui)
  expect(await eventually(() => ui.find({ type: 'Text', text: /Mise à jour du plugin…/ }))).toBeTruthy()
  // The control: while the mark is there, a click is not sent.
  await ui.press({ key: 'tier-writable-notes' })
  expect(calls.filter(c => c.tool === 'set_secondary_vault_mode')).toEqual([])
  await ui.unmount()

  await begin($)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  expect(await ui.find({ type: 'Text', text: /Mise à jour du plugin…/ })).toBeFalsy()
  await ui.press({ key: 'tier-writable-notes' })
  expect(calls.find(c => c.tool === 'set_secondary_vault_mode')?.args).toEqual({ vault: 'notes', mode: 'writable' })
  await ui.unmount()
})

test('the footer switch turns the automatic update on: kept in the store, applied at once while a newer version waits', async ($, on) => {
  const runs: (readonly string[])[] = []
  const toasts: string[] = []
  const stored: Record<string, unknown> = {}
  on('store.get', (_, e) => ({ value: stored[e.key] }))
  on('store.set', (_, e) => {
    stored[e.key] = e.value

    return { value: undefined }
  })
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, toasts })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))
  // Off by default: the check ran, nothing was updated.
  expect(runs).toEqual([])
  await ui.press({ key: 'auto-update-on' })
  expect(stored.autoUpdate).toBe(true)
  expect(toasts).toContain("Mise à jour automatique activée : le panneau installera chaque nouvelle version au démarrage d'une session.")
  expect(runs[0]).toEqual(['cmd', '/c', 'claude', 'plugin', 'marketplace', 'update', 'obsidian-mcp-router-marketplace'])
  expect(await ui.find({ type: 'Button', key: 'update-badge' })).toBeFalsy()
  expect(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'auto-update-on')?.props?.dimColor).toBe(false)
  // Off again: kept, and nothing more runs.
  const ran = runs.length
  await ui.press({ key: 'auto-update-off' })
  expect(stored.autoUpdate).toBe(false)
  expect(toasts).toContain('Mise à jour automatique désactivée.')
  expect(runs.length).toBe(ran)
  await ui.unmount()
})

test('with the automatic update kept on, a session that finds a newer version on GitHub applies it on its own', async ($, on) => {
  const runs: (readonly string[])[] = []
  const toasts: string[] = []
  on('store.get', (_, e) => ({ value: e.key === 'autoUpdate' ? true : undefined }))
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, toasts })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  // No press: the start's check found 0.108.0 and ran the update, read back to the end and said.
  expect(await eventually(async () => (toasts.some(text => text.startsWith('Plugin mis à jour en v0.108.0')) ? true : undefined))).toBe(true)
  expect(runs[runs.length - 1]).toEqual(['cmd', '/c', 'claude', 'plugin', 'list', '--json'])
  expect(runs.slice(0, 4)).toEqual([
    ['cmd', '/c', 'claude', 'plugin', 'marketplace', 'update', 'obsidian-mcp-router-marketplace'],
    ['cmd', '/c', 'claude', 'plugin', 'list', '--json'],
    ['cmd', '/c', 'claude', 'plugin', 'update', 'obsidian-router@obsidian-mcp-router-marketplace', '--scope', 'project'],
    ['cmd', '/c', 'claude', 'plugin', 'update', 'obsidian-router@obsidian-mcp-router-marketplace', '--scope', 'user'],
  ])
  expect(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'auto-update-on')?.props?.dimColor).toBe(false)
  await ui.unmount()
})

test('with the automatic update kept on, nothing runs when GitHub has the installed version', async ($, on) => {
  const runs: (readonly string[])[] = []
  on('store.get', (_, e) => ({ value: e.key === 'autoUpdate' ? true : undefined }))
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.107.0')
  claudeCli(on, runs, '0.107.0')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Text', text: /^v0\.107\.0$/ }))
  expect(runs).toEqual([])
  await ui.unmount()
})

test('an update that installs nothing new says so, and keeps the badge', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.107.0')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))
  await ui.press({ key: 'update-badge' })
  await ui.press({ key: 'update-run' })
  expect(await ui.find({ type: 'Text', text: /^Rien n'a changé : Claude Code a toujours la v0\.107\.0/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'update-badge' })).toBeTruthy()
  await ui.unmount()
})

test('a project left behind is not "updated": the lowest install is said, and the badge stays', async ($, on) => {
  const runs: (readonly string[])[] = []
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  versions(on, '0.107.0', '0.108.0')
  claudeCli(on, runs, '0.108.0', '0.107.0', 'project')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))
  await ui.press({ key: 'update-badge' })
  await ui.press({ key: 'update-run' })
  // Only the user scope ran: it is what is read back, and the project's failure is said.
  expect(await ui.find({ type: 'Text', text: /La mise à jour \(project\) a échoué : permission denied/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'update-badge' })).toBeTruthy()
  await ui.unmount()
})

test('a prerelease is older than its release: the badge shows for 0.108.0-rc.1 → 0.108.0', async ($, on) => {
  wire(on, { list: LIST })
  versions(on, '0.108.0-rc.1', '0.108.0')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))).toBeTruthy()
  await ui.unmount()
})

test('a vault is not created while its languages field holds no valid code', async ($, on) => {
  const state = { list: { ...LIST, workspaceBinding: null } as unknown, answers: { plan_vault: { approvedPlanSha256: 'f'.repeat(64) } } }
  const calls = wire(on, state)
  await $.session.start(START)
  await $.command.run({ command: 'vault-setup', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'create-name-field', text: 'N', kind: 'change' })
  await ui.input({ key: 'create-path-field', text: 'C:\\VAULTS\\N', kind: 'change' })
  await ui.press({ key: 'convention-languages' })
  // Codes the router itself would refuse: not ISO 639-1, three letters, twice.
  for (const text of ['fr, english', 'xx', 'eng', 'fr, fr']) {
    await ui.input({ key: 'create-languages-field', text, kind: 'change' })
    await ui.press({ key: 'create-submit' })
    expect(calls.some(c => c.tool === 'plan_vault' || c.tool === 'provision_vault')).toBe(false)
    expect(await ui.find({ type: 'Text', text: /^Langues du vault : des codes ISO/ })).toBeTruthy()
  }
  await ui.unmount()
})

test('/vault-setup opens the pane on the console, where a vault is created with its conventions', async ($, on) => {
  const state = {
    list: { ...LIST, workspaceBinding: null } as unknown,
    answers: { plan_vault: { approvedPlanSha256: 'f'.repeat(64) }, provision_vault: { slug: 'notes pro' } },
  }
  const calls = wire(on, state)
  await $.session.start(START)
  await $.command.run({ command: 'vault-setup', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The console holds the pane, the gear held down; the vaults come back on its press.
  expect(await ui.find({ type: 'Button', key: 'create-submit' })).toBeTruthy()
  expect(await gearHeld(ui)).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeFalsy()
  await ui.input({ key: 'create-name-field', text: 'Notes Pro', kind: 'change' })
  await ui.input({ key: 'create-path-field', text: 'C:\\VAULTS\\Notes Pro', kind: 'change' })
  await ui.press({ key: 'create-mode-code' })
  await ui.press({ key: 'convention-source-type' })
  await ui.press({ key: 'create-submit' })
  const base = {
    name: 'Notes Pro',
    path: 'C:\\VAULTS\\Notes Pro',
    wikiMode: { mode: 'code' },
    open: true,
    probe: true,
    bindToWorkspace: true,
  }
  expect(calls.find(c => c.tool === 'plan_vault')?.args).toEqual(base)
  expect(calls.find(c => c.tool === 'provision_vault')?.args).toEqual({ ...base, approvedPlanSha256: 'f'.repeat(64) })
  // To the vault by the name the router registered it under.
  expect(calls.find(c => c.tool === 'install_conventions')?.args).toEqual({ vault: 'notes pro', ids: ['source-type'] })
  // Plan, creation, conventions: in that order.
  const order = calls.map(c => c.tool).filter(tool => ['plan_vault', 'provision_vault', 'install_conventions'].includes(tool))
  expect(order).toEqual(['plan_vault', 'provision_vault', 'install_conventions'])
  await ui.unmount()
})

// ---- After the creation: the vault's first opening (after v0.129.1) ------------
// A vault just created is in no Obsidian yet. What these hold: the router is
// not asked to launch obsidian:// for a folder Obsidian does not list; the
// console then shows the steps in its plain colours, with no "Créer le vault";
// it asks the vault's port by itself and installs the conventions when it
// answers; and it stops asking after its time, the router's words folded.
const PLAN = { approvedPlanSha256: 'f'.repeat(64) }
const SETUP = { command: 'vault-setup', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const
const MADE = { slug: 'n', path: 'C:\\VAULTS\\N', insecurePort: 27555 }

// The created vault's port: refused until `port.up`, as a closed Obsidian's is.
function vaultPort(on: On, port: { up: boolean; asked: string[] }) {
  on('http.fetch', (_, e) => {
    if (e.url.startsWith('https://raw.githubusercontent.com/')) {
      return { value: { status: 404, ok: false, headers: {}, text: '' } }
    }
    port.asked.push(e.url)
    if (!port.up) {
      throw new Error('connect ECONNREFUSED 127.0.0.1:27555')
    }

    return { value: { status: 200, ok: true, headers: {}, text: '' } }
  })
}

async function createN(ui: { input(target: { key: string; text: string; kind: 'change' }): Promise<unknown>; press(target: { key: string }): Promise<unknown> }) {
  await ui.input({ key: 'create-name-field', text: 'N', kind: 'change' })
  await ui.input({ key: 'create-path-field', text: 'C:\\VAULTS\\N', kind: 'change' })
  await ui.press({ key: 'convention-source-type' })
  await ui.press({ key: 'create-submit' })
}

const errorTexts = async (ui: { drawn(): Promise<unknown> }) =>
  nodesOf(await ui.drawn())
    .filter(n => n.type === 'Text' && n.props?.color === 'error')
    .map(textOf)

test('a new vault Obsidian does not list is created with no obsidian:// launch asked of the router', async ($, on) => {
  const state = { list: { ...LIST, workspaceBinding: null } as unknown, answers: { plan_vault: PLAN, provision_vault: MADE }, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } }
  const calls = wire(on, state)
  const launched: (readonly string[])[] = []
  on('process.run', (_, e) => {
    launched.push(e.argv)

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // Obsidian's own list, read: another vault is in it, the new folder is not.
  obsidianKnows(on, ['C:\\VAULTS\\Other'])
  vaultPort(on, { up: false, asked: [] })
  await $.session.start(START)
  await $.command.run(SETUP)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await createN(ui)
  const sent = calls.find(c => c.tool === 'provision_vault')?.args
  expect(sent?.open).toBe(false)
  expect(sent?.probe).toBe(false)
  // The plan was sealed on the same arguments.
  expect(calls.find(c => c.tool === 'plan_vault')?.args).toEqual({ name: 'N', path: 'C:\\VAULTS\\N', wikiMode: { mode: 'personal' }, open: false, probe: false, bindToWorkspace: true })
  // And the console itself hands no obsidian:// address to the system.
  expect(launched.some(argv => argv.some(arg => arg.startsWith('obsidian:')))).toBe(false)
  await ui.unmount()
})

test('a folder Obsidian already lists is still opened by the router at its creation', async ($, on) => {
  const state = { list: { ...LIST, workspaceBinding: null } as unknown, answers: { plan_vault: PLAN, provision_vault: MADE }, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } }
  const calls = wire(on, state)
  obsidianKnows(on, ['c:/vaults/n/'])
  vaultPort(on, { up: true, asked: [] })
  await $.session.start(START)
  await $.command.run(SETUP)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await createN(ui)
  const sent = calls.find(c => c.tool === 'provision_vault')?.args
  expect(sent?.open).toBe(true)
  expect(sent?.probe).toBe(true)
  await ui.unmount()
})

test('after a creation the console shows the steps left in Obsidian, in no red, and installs the conventions by itself once the vault answers', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: { ...LIST, workspaceBinding: null } as unknown, answers: { plan_vault: PLAN, provision_vault: MADE }, toasts: [] }
  const calls = wire(on, state)
  const port = { up: false, asked: [] as string[] }
  vaultPort(on, port)
  await $.session.start(START)
  await $.command.run(SETUP)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await createN(ui)
  const installs = () => calls.filter(c => c.tool === 'install_conventions')
  // Created, and said so; the steps, numbered, the folder whole.
  expect(await ui.find({ type: 'Text', text: /^Vault créé : N$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^1\. Dans Obsidian, ouvre le sélecteur de coffres, choisis « Ouvrir un dossier comme coffre »/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^C:\\VAULTS\\N$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^2\. Accepte « Faire confiance à l'auteur et activer les plugins »\.$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^3\. Les conventions s'installent ensuite toutes seules/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'created-copy-path' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'created-open-folder' })).toBeTruthy()
  // The next step is no failure: nothing is drawn in the error's colour, and
  // the router's words are nowhere.
  expect(await errorTexts(ui)).toEqual([])
  expect(await drawnText(ui)).not.toMatch(/ECONNREFUSED|Retryable|Kind:/)
  expect(await ui.find({ type: 'Button', key: 'created-details-toggle' })).toBeFalsy()
  // No second creation offered while this one waits; the manual look is there.
  expect(await ui.find({ type: 'Button', key: 'create-submit' })).toBeFalsy()
  expect((await ui.find({ type: 'Button', key: 'create-conventions-retry' }))?.props?.label).toBe('Vérifier maintenant')
  // The vault does not answer: asked, on the loopback port it was created with, and nothing installed.
  expect(installs()).toEqual([])
  await state.clock!.advance(3_000)
  await state.clock!.advance(3_000)
  expect(port.asked.length).toBeGreaterThanOrEqual(3)
  expect([...new Set(port.asked)]).toEqual(['http://127.0.0.1:27555/'])
  expect(installs()).toEqual([])
  // A press while it is still closed installs nothing, and says so in passing.
  await ui.press({ key: 'create-conventions-retry' })
  expect(installs()).toEqual([])
  expect(state.toasts?.at(-1)).toMatch(/^N ne répond pas encore/)
  // Opened and trusted in Obsidian: the next look installs, with no press.
  port.up = true
  await state.clock!.advance(3_000)
  await eventually(async () => (installs().length > 0 ? true : undefined))
  expect(installs().map(c => c.args)).toEqual([{ vault: 'n', ids: ['source-type'] }])
  expect(await eventually(() => ui.find({ type: 'Text', text: /^N est prêt$/ }))).toBeTruthy()
  // Done: the watch stops, nothing is installed twice.
  const asked = port.asked.length
  await state.clock!.advance(3_000)
  await state.clock!.advance(3_000)
  expect(port.asked.length).toBe(asked)
  expect(installs().length).toBe(1)
  // And the form comes back on the person's press.
  await ui.press({ key: 'create-another' })
  expect(await ui.find({ type: 'Button', key: 'create-submit' })).toBeTruthy()
  await ui.unmount()
})

test('the wait for a created vault ends after its time: said in words, the router\'s own kept folded under "Détails"', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: { ...LIST, workspaceBinding: null } as unknown, answers: { plan_vault: PLAN, provision_vault: MADE }, toasts: [] }
  const calls = wire(on, state)
  const port = { up: false, asked: [] as string[] }
  vaultPort(on, port)
  await $.session.start(START)
  await $.command.run(SETUP)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await createN(ui)
  // Just short of ten minutes: still waiting.
  for (let i = 0; i < 199; i += 1) {
    await state.clock!.advance(3_000)
  }
  expect(await ui.find({ type: 'Text', text: /^⏳ En attente de l'ouverture de N dans Obsidian/ })).toBeTruthy()
  await state.clock!.advance(3_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /^N n'a pas répondu en 10 minutes\./ }))).toBeTruthy()
  // It stops asking.
  const asked = port.asked.length
  await state.clock!.advance(3_000)
  await state.clock!.advance(3_000)
  expect(port.asked.length).toBe(asked)
  expect(calls.some(c => c.tool === 'install_conventions')).toBe(false)
  // Still no red line and no second creation; the retry is the main action.
  expect(await errorTexts(ui)).toEqual([])
  expect(await ui.find({ type: 'Button', key: 'create-submit' })).toBeFalsy()
  const retry = (await ui.find({ type: 'Button', key: 'create-conventions-retry' }))?.props
  expect(retry?.label).toBe("Réessayer d'installer les conventions")
  expect(retry?.variant).toBe('primary')
  // The vault now answers, and the router refuses the conventions: a real
  // failure, whose technical words are offered folded, never in the red line.
  port.up = true
  state.refuse = 'install_conventions'
  state.refuseText = 'Error: [n] unreachable at https://127.0.0.1:28007/vault/ (ECONNREFUSED)\nKind: unreachable\nRetryable: true'
  await ui.press({ key: 'create-conventions-retry' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Les conventions de N n'ont pas pu être installées/ }))).toBeTruthy()
  expect(await errorTexts(ui)).toEqual([])
  expect(await drawnText(ui)).not.toMatch(/ECONNREFUSED/)
  await ui.press({ key: 'created-details-toggle' })
  expect(await ui.find({ type: 'Text', text: /ECONNREFUSED[\s\S]*Retryable: true/ })).toBeTruthy()
  expect(await errorTexts(ui)).toEqual([])
  // Corrected: the same press installs.
  state.refuse = ''
  await ui.press({ key: 'create-conventions-retry' })
  expect(calls.filter(c => c.tool === 'install_conventions').at(-1)?.args).toEqual({ vault: 'n', ids: ['source-type'] })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^N est prêt$/ }))).toBeTruthy()
  await ui.unmount()
})

test('a creation the form refuses says why beside the field; the languages field holds a real value, never an example', async ($, on) => {
  const state = { list: { ...LIST, workspaceBinding: null } as unknown, answers: { plan_vault: PLAN } }
  const calls = wire(on, state)
  await $.session.start(START)
  await $.command.run(SETUP)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const field = async (key: string) => nodesOf(await ui.drawn()).find(n => keyOf(n) === key)
  const said = async (pattern: RegExp) => nodesOf(await ui.drawn()).filter(n => n.type === 'Text' && pattern.test(textOf(n)))
  // How many times the words are drawn in the pane, and how many of those
  // inside the field's own box (a drawn Text keeps no key: found by its words).
  const where = async (pattern: RegExp, box: string) => {
    const tree = nodesOf(await ui.drawn())
    const isSaid = (n: Drawn) => n.type === 'Text' && pattern.test(textOf(n)) && n.props?.color === 'error'
    const inBox = nodesOf(tree.find(n => keyOf(n) === box)).filter(isSaid).length

    return { all: tree.filter(n => n.type === 'Text' && pattern.test(textOf(n))).length, inBox }
  }
  // No name: said under the name field, whose label is marked, and nowhere else.
  await ui.press({ key: 'create-submit' })
  expect(await where(/^Donne un nom au vault\.$/, 'create-name')).toEqual({ all: 1, inBox: 1 })
  expect(await ui.find({ type: 'Text', text: /^⚠ Nom$/ })).toBeTruthy()
  await ui.input({ key: 'create-name-field', text: 'N', kind: 'change' })
  expect(await said(/^Donne un nom au vault\.$/)).toEqual([])
  // Ticking the convention writes the pane's language INTO the field.
  await ui.press({ key: 'convention-languages' })
  expect((await field('create-languages-field'))?.props?.value).toBe('fr')
  expect((await field('create-languages-field'))?.props?.placeholder).toBeUndefined()
  // Emptied: refused, beside the field.
  await ui.input({ key: 'create-languages-field', text: '', kind: 'change' })
  await ui.press({ key: 'create-submit' })
  expect(await where(/^Langues du vault : des codes ISO/, 'create-languages')).toEqual({ all: 1, inBox: 1 })
  expect(calls.some(c => c.tool === 'plan_vault')).toBe(false)
  await ui.input({ key: 'create-languages-field', text: 'fr, en', kind: 'change' })
  expect(await said(/^Langues du vault : des codes ISO/)).toEqual([])
  // A value the person typed is not replaced by ticking again.
  await ui.press({ key: 'convention-languages' })
  await ui.press({ key: 'convention-languages' })
  expect((await field('create-languages-field'))?.props?.value).toBe('fr, en')
  await ui.unmount()
})

test('the conventions of a new vault are listed one per line: a box, the name, what it is for', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: null } as unknown })
  await $.session.start(START)
  await $.command.run(SETUP)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  const list = nodes.find(n => keyOf(n) === 'create-conventions')
  expect(list?.props?.flexDirection).toBe('column')
  const rows = childrenOf(list).filter(n => keyOf(n)?.startsWith('convention-row-'))
  expect(rows.length).toBeGreaterThanOrEqual(8)
  for (const row of rows) {
    const id = keyOf(row)!.slice('convention-row-'.length)
    const inside = nodesOf(row)
    expect(inside.find(n => keyOf(n) === `convention-${id}`)?.props?.label).toBe(`☐ ${id}`)
    // Each one says what it is for, in a sentence.
    expect(textOf(inside.find(n => keyOf(n) === `convention-what-${id}`) as Drawn).length).toBeGreaterThan(20)
  }
  await ui.press({ key: 'convention-source-type' })
  expect((await ui.find({ type: 'Button', key: 'convention-source-type' }))?.props?.label).toBe('☑ source-type')
  expect(await ui.find({ type: 'Text', text: /^La page précise ce qui est cité, déduit ou rédigé/ })).toBeTruthy()
  await ui.unmount()
})

test("a name in the band opens its vault: a remote one's web UI in the browser", async ($, on) => {
  const withExtra = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['extra'] } }
  const launched: (readonly string[])[] = []
  wire(on, { list: withExtra, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  // The planet after its name: the default browser. The name itself opens nothing.
  expect(await band.find({ type: 'Button', key: 'band-open-extra' })).toBeFalsy()
  await band.press({ key: 'band-web-extra' })
  expect(launched).toContainEqual(['rundll32', 'url.dll,FileProtocolHandler', 'https://10.8.0.1:3002/'])
  await band.unmount()
})

test('❚❚ Pause pauses a secondary through the router, which keeps it in place with its tier; ▶ Actif resumes it', async ($, on) => {
  const ROUTER = { routerBuild: { version: '0.107.0' } }
  const state = { list: { ...LIST, ...ROUTER } as unknown }
  const calls = wire(on, state)
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const ground = async (key: string) => nodesOf(await ui.drawn()).find(n => keyOf(n) === key)?.props?.backgroundColor
  // Active: the Actif key is on a green ground.
  expect(await ground('state-on-docs')).toBe('diffAddedDimmed')
  expect(await ground('state-off-docs')).toBeUndefined()
  // Pressing the key already in force does nothing.
  await ui.press({ key: 'resume-docs' })
  expect(calls.some(c => c.tool === 'set_secondary_vault_mode')).toBe(false)
  // docs is read-only (locked): the pause is one router write, nothing else.
  await ui.press({ key: 'pause-docs' })
  expect(calls.filter(c => c.tool === 'set_secondary_vault_mode').at(-1)?.args).toEqual({ vault: 'docs', paused: true })
  expect(calls.some(c => c.tool === 'confirm_workspace_binding')).toBe(false)
  // The router now reports docs paused, still in the binding: its tile stays, Pause on a red ground.
  state.list = { ...LIST, ...ROUTER, workspaceBinding: { ...LIST.workspaceBinding, alsoPaused: ['docs'] } }
  await ui.press({ key: 'refresh' })
  await eventually(async () => (await ground('state-off-docs')) === 'diffRemovedDimmed')
  expect(await ground('state-off-docs')).toBe('diffRemovedDimmed')
  expect(await ground('state-on-docs')).toBeUndefined()
  expect(await ui.find({ key: 'mode-docs' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'add-docs' })).toBeFalsy()
  // The band shows it on its line, with a dimmed ▶ that reads as off (a press resumes it).
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await band.find({ type: 'Button', key: 'band-resume-docs' })).toMatchObject({ props: { label: '▶', dimColor: true } })
  expect(await band.find({ type: 'Button', key: 'band-pause-notes' })).toBeTruthy()
  await band.unmount()
  await ui.press({ key: 'resume-docs' })
  expect(calls.filter(c => c.tool === 'set_secondary_vault_mode').at(-1)?.args).toEqual({ vault: 'docs', paused: false })
  state.list = { ...LIST, ...ROUTER }
  await ui.press({ key: 'refresh' })
  await eventually(async () => (await ground('state-on-docs')) === 'diffAddedDimmed')
  expect(await ground('state-on-docs')).toBe('diffAddedDimmed')
  await ui.unmount()
})

test("a paused remote vault, which the router no longer lists, still opens from the band's list", async ($, on) => {
  const launched: (readonly string[])[] = []
  const paused = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, also: [...LIST.workspaceBinding.also, 'extra'], alsoPaused: ['extra'] },
    vaults: LIST.vaults.filter(v => v.name !== 'extra'),
    disabled: [{ name: 'extra', type: 'remote', awaitingDeclaration: false }],
    configPath: 'C:\\cfg\\config.json',
  }
  wire(on, { list: paused, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  on('fs.read', (_, e) => {
    // By its end, as the other reads here: a Windows path is not absolute on
    // Linux, and the engine hands it over joined to the mod's folder there.
    if (/cfg[\\/]config\.json$/.test(e.path)) {
      return { value: JSON.stringify({ remoteVaults: [{ name: 'extra', baseUrl: 'http://10.8.0.1:27181', description: 'Conteneur (UI :3002), fichiers : x' }] }) }
    }
    throw new Error(`no such file: ${e.path}`)
  })
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  // On the band's line, where a paused vault is named too: its planet.
  await band.press({ key: 'band-web-extra' })
  expect(launched).toContainEqual(['rundll32', 'url.dll,FileProtocolHandler', 'https://10.8.0.1:3002/'])
  await band.unmount()
})

test("a resume this session's router does not apply yet is said, and the vault stays paused here", async ($, on) => {
  const state = {
    list: { ...LIST, routerBuild: { version: '0.107.0' }, workspaceBinding: { ...LIST.workspaceBinding, alsoPaused: ['docs'] } } as unknown,
    answers: { set_secondary_vault_mode: { paused: false, pausedInForceHere: true } },
  }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Button', key: 'resume-docs' }))
  await ui.press({ key: 'resume-docs' })
  expect(await ui.find({ type: 'Text', text: /^C'est enregistré pour docs, mais le router de cette session/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'resume-docs' })).toBeTruthy()
  await ui.unmount()
})

test("a router older than the pause is said, and sent nothing it would refuse", async ($, on) => {
  const calls = wire(on, { list: { ...LIST, routerBuild: { version: '0.105.0' } } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'pause-docs' })
  expect(calls.some(c => c.tool === 'set_secondary_vault_mode')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /^La pause demande le router v0\.107\.0 ou plus, et celui de cette session est en v0\.105\.0/ })).toBeTruthy()
  await ui.unmount()
})

test('the menu picks which secondary stands on the line: its controls follow, and act through the router', async ($, on) => {
  const names = ['alpha-vault', 'beta-vault', 'gamma-vault', 'delta-vault', 'epsilon-vault']
  const calls = wire(on, {
    list: { ...LIST, routerBuild: { version: '0.108.0' }, workspaceBinding: { ...LIST.workspaceBinding, also: names, alsoPaused: ['gamma-vault'] } },
  })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 100 }, surface: 'desktop' })
  const rows = async () => nodesOf(await band.drawn()).filter(n => /^band-row-/.test(keyOf(n) ?? '')).map(n => keyOf(n))
  const menu = async () => nodesOf(await band.drawn()).find(n => n.type === 'Select' && keyOf(n) === 'band-pick')
  const labels = async () => ((await menu())?.props?.options as { label: string }[]).map(o => o.label)
  // One line, nothing under it.
  expect(nodesOf(await band.drawn()).find(n => keyOf(n) === 'vault-band-names')?.props?.flexWrap).toBe('nowrap')
  expect(await band.find({ key: 'band-list' })).toBeFalsy()
  // The first is picked; the paused one reads ⏸ in the menu, the others ▶.
  expect(await rows()).toEqual(['band-row-alpha-vault'])
  expect((await menu())?.props?.value).toBe('alpha-vault')
  expect(await labels()).toEqual(['▶ alpha-vault ✋', '▶ beta-vault ✋', '⏸ gamma-vault ✋', '▶ delta-vault ✋', '▶ epsilon-vault ✋'])
  // A pick: that one's controls on the line, the menu showing it.
  await band.select({ key: 'band-pick', value: 'gamma-vault' })
  expect(await rows()).toEqual(['band-row-gamma-vault'])
  expect((await menu())?.props?.value).toBe('gamma-vault')
  // Paused: its dimmed ▶; a press resumes it through the router.
  expect(await band.find({ type: 'Button', key: 'band-resume-gamma-vault' })).toMatchObject({ props: { label: '▶', dimColor: true } })
  await band.press({ key: 'band-resume-gamma-vault' })
  expect(calls.filter(c => c.tool === 'set_secondary_vault_mode').at(-1)?.args).toEqual({ vault: 'gamma-vault', paused: false })
  // Every key once.
  const keys = nodesOf(await band.drawn()).map(n => keyOf(n)).filter((k): k is string => !!k)
  expect(keys.length).toBe(new Set(keys).size)
  await band.unmount()
})

test('a pick is kept across redraws, changes nothing once every secondary fits, and falls back to the first when its vault is gone', async ($, on) => {
  const names = ['alpha-vault', 'beta-vault', 'gamma-vault', 'delta-vault', 'epsilon-vault']
  const state = { list: { ...LIST, routerBuild: { version: '0.108.0' }, workspaceBinding: { ...LIST.workspaceBinding, also: names } } as unknown }
  wire(on, state)
  engineBand(on)
  await begin($)
  const rowsOf = async (ui: { drawn(): Promise<unknown> }) => nodesOf(await ui.drawn()).filter(n => /^band-row-/.test(keyOf(n) ?? '')).map(n => keyOf(n))
  const narrow = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 95 }, surface: 'desktop' })
  await narrow.select({ key: 'band-pick', value: 'delta-vault' })
  expect(await rowsOf(narrow)).toEqual(['band-row-delta-vault'])
  await narrow.unmount()
  // Wide enough for all: every slot, named, no menu — the pick changes nothing.
  const wide = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  const wideTexts = await bandTexts(wide)
  expect(names.every(n => wideTexts.includes(n))).toBe(true)
  expect(nodesOf(await wide.drawn()).some(n => n.type === 'Select')).toBe(false)
  expect(await rowsOf(wide)).toEqual(names.map(n => `band-row-${n}`))
  await wide.unmount()
  // Narrow again: the pick kept.
  const again = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 95 }, surface: 'desktop' })
  expect(await rowsOf(again)).toEqual(['band-row-delta-vault'])
  // Another session unbinds the picked vault; the next read (after a press)
  // no longer lists it: the first stands, and the menu says so.
  state.list = { ...LIST, routerBuild: { version: '0.108.0' }, workspaceBinding: { ...LIST.workspaceBinding, also: names.filter(n => n !== 'delta-vault') } }
  await again.press({ key: 'band-pause-delta-vault' })
  expect(await rowsOf(again)).toEqual(['band-row-alpha-vault'])
  expect(nodesOf(await again.drawn()).find(n => n.type === 'Select' && keyOf(n) === 'band-pick')?.props?.value).toBe('alpha-vault')
  await again.unmount()
})

// The second form on both surfaces, for main + docs + notes + extra. Nothing
// framed in it: with the words it takes 80 cells on either surface (the fixed
// part 61, a gap, the menu 13, the picked controls 5): at 85 both have their
// words; at 60 both are compact.
test("compact or not, the menu's form keeps the primary, the menu and the picked controls; the terminal has it unframed", async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'notes', 'extra'] } } })
  engineBand(on)
  await begin($)
  for (const surface of ['desktop', 'terminal'] as const) {
    const at = async (bodyColumns: number) => {
      const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns }, surface })
      const nodes = nodesOf(await ui.drawn())
      const texts = await bandTexts(ui)
      await ui.unmount()

      return { nodes, texts }
    }
    const words = await at(85)
    expect(words.texts).toContain('Principal :')
    expect(words.texts).toContain('Secondaires :')
    expect(words.nodes.some(n => n.type === 'Select' && keyOf(n) === 'band-pick')).toBe(true)
    expect(words.nodes.find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')?.props?.label).toMatch(/^◧ (Masquer|Afficher) le panneau$/)
    const compact = await at(60)
    expect(compact.texts).not.toContain('Principal :')
    expect(compact.texts).not.toContain('Secondaires :')
    expect(compact.texts).toContain('main')
    expect(compact.nodes.find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')?.props?.label).toBe('◧')
    expect(compact.nodes.some(n => n.type === 'Select' && keyOf(n) === 'band-pick')).toBe(true)
    const rows = compact.nodes.filter(n => /^band-row-/.test(keyOf(n) ?? ''))
    expect(rows.map(n => keyOf(n))).toEqual(['band-row-docs'])
    // The picked controls: ▶ then the tier, no name, no frame.
    const slot = nodesOf(rows[0] as never).map(n => keyOf(n)).filter((k): k is string => !!k)
    expect(slot.indexOf('band-pause-docs')).toBeGreaterThan(-1)
    expect(slot.indexOf('band-pause-docs')).toBeLessThan(slot.indexOf('band-tier-docs'))
    expect(slot.some(k => /^band-(name|open|plain)-/.test(k))).toBe(false)
    // Unframed on both surfaces in this form, the primary too (framed on the
    // desktop's line only when every slot fits).
    expect(rows[0]?.props?.borderStyle).toBeUndefined()
    for (const drawn of [compact, words]) {
      const main = drawn.nodes.find(n => keyOf(n) === 'band-main-row')
      expect(main?.type).toBe('Box')
      expect(main?.props?.borderStyle).toBeUndefined()
      const row = drawn.nodes.find(n => keyOf(n) === 'band-row-docs')
      expect(row?.type).toBe('Box')
      expect(row?.props?.borderStyle).toBeUndefined()
    }
    // No "│" on the line between the menu and the picked one; the primary's slot stands first.
    expect(compact.texts.filter(t => t === '│')).toEqual([])
    expect(compact.nodes.map(n => keyOf(n)).indexOf('band-main-row')).toBeLessThan(compact.nodes.map(n => keyOf(n)).indexOf('band-pick'))
  }
})

test('a paused secondary keeps its place on the band: ▶ on green while it runs, ❚❚ on red while paused', async ($, on) => {
  // docs comes first in the binding: paused, it stays first. extra opens in the browser.
  wire(on, {
    list: {
      ...LIST,
      routerBuild: { version: '0.108.0' },
      workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'notes', 'extra'], alsoPaused: ['docs'] },
    },
  })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 160 }, surface: 'desktop' })
  const nodes = nodesOf(await band.drawn())
  const at = (key: string) => nodes.findIndex(n => keyOf(n) === key)
  const prop = (key: string, name: string) => nodes.find(n => keyOf(n) === key)?.props?.[name]
  expect(at('band-state-docs')).toBeGreaterThan(-1)
  expect(at('band-state-docs')).toBeLessThan(at('band-state-notes'))
  // One key each, its glyph on its ground: a Button's label is what the desktop draws.
  // Paused: the same ▶, dimmed, on no ground — a key that reads as off.
  expect(prop('band-resume-docs', 'label')).toBe('▶')
  expect(prop('band-resume-docs', 'dimColor')).toBe(true)
  expect(prop('band-state-docs', 'backgroundColor')).toBeUndefined()
  expect(prop('band-pause-notes', 'label')).toBe('▶')
  expect(prop('band-state-notes', 'backgroundColor')).toBe('diffAddedDimmed')
  expect(at('band-pause-docs')).toBe(-1)
  expect(at('band-resume-notes')).toBe(-1)
  // A remote vault: its ▶, its name, its tier, a bar, then the planet (the
  // default browser) and Claude's mark (Claude's browser), each a control: a
  // blank Button laid over the mark. Every mark says what it shows; the name
  // opens nothing; no "↗" any more.
  const box = nodesOf(nodes.find(n => keyOf(n) === 'band-row-extra') as never)
  expect(box.filter(n => n.type === 'Svg').map(n => n.props?.alt)).toEqual(['Écriture avec confirmation', 'Navigateur', 'Claude'])
  const order = ['band-pause-extra', 'band-name-extra', 'band-tier-extra', 'band-bar-extra', 'band-web-extra', 'band-ui-extra'].map(key => box.findIndex(n => keyOf(n) === key))
  expect(order.every(i => i > -1)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  const bar = nodesOf(box.find(n => keyOf(n) === 'band-bar-extra') as never).find(n => n.type === 'Text')
  expect(textOf(bar as never)).toBe('│')
  expect(bar?.props?.dimColor).toBe(true)
  for (const key of ['band-web-extra', 'band-ui-extra']) {
    expect(prop(`icon-${key}`, 'flexDirection')).toBe('row')
    const over = nodesOf(nodes.find(n => keyOf(n) === `icon-${key}`) as never).find(n => n.props?.position === 'absolute')
    expect(nodesOf(over as never).some(n => n.type === 'Button' && keyOf(n) === key)).toBe(true)
  }
  expect(at('band-open-extra')).toBe(-1)
  expect(nodes.some(n => n.type === 'Button' && n.props?.label === '↗')).toBe(false)
  expect(at('band-open-docs')).toBe(-1)
  await band.unmount()
})

test('■ and ▶ stand on the band\'s line, by each secondary: a press pauses or resumes it there', async ($, on) => {
  const state = {
    list: { ...LIST, routerBuild: { version: '0.108.0' }, workspaceBinding: { ...LIST.workspaceBinding, alsoPaused: ['notes'] } } as unknown,
  }
  const calls = wire(on, state)
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  // Nothing hidden at this width: no menu, every control on the line.
  expect(nodesOf(await band.drawn()).some(n => n.type === 'Select')).toBe(false)
  await band.press({ key: 'band-pause-docs' })
  expect(calls.filter(c => c.tool === 'set_secondary_vault_mode').at(-1)?.args).toEqual({ vault: 'docs', paused: true })
  await band.press({ key: 'band-resume-notes' })
  expect(calls.filter(c => c.tool === 'set_secondary_vault_mode').at(-1)?.args).toEqual({ vault: 'notes', paused: false })
  await band.unmount()
})


// Five vaults to add: three local, two remote.
const MANY = {
  ...LIST,
  vaults: [
    ...LIST.vaults,
    { name: 'Zeta', type: 'local', online: true, path: 'C:\\VAULTS\\Zeta' },
    { name: 'alpha', type: 'local', online: false, path: 'C:\\VAULTS\\alpha' },
    { name: 'Remote2', type: 'remote', online: true },
  ],
}
// The names of the add tab's left column, in their order.
const addedNames = async (ui: { drawn(): Promise<unknown> }) =>
  nodesOf(await ui.drawn())
    .filter(n => n.type === 'Button' && /^pick-left-/.test(keyOf(n) ?? ''))
    .map(n => keyOf(n)!.slice('pick-left-'.length))

test('adding: the vaults to add A → Z regardless of case, and a search over them', async ($, on) => {
  wire(on, { list: MANY })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await showTab(ui, 'nav-add')
  expect(await addedNames(ui)).toEqual(['alpha', 'closed', 'extra', 'Remote2', 'Zeta'])
  // The search narrows the left column, whatever the case; its submit key says "Filtrer".
  expect((await ui.find({ key: 'add-search' }))?.props?.submitLabel).toBe('Filtrer')
  await ui.input({ key: 'add-search', text: 'TA', kind: 'change' })
  expect(await addedNames(ui)).toEqual(['Zeta'])
  await ui.input({ key: 'add-search', text: 'nothing', kind: 'change' })
  expect(await addedNames(ui)).toEqual([])
  expect(await ui.find({ type: 'Text', text: /^Aucun vault ne correspond/ })).toBeTruthy()
  await ui.unmount()
})

test('a wide pane lays the tiles in a grid: bound tiles of a fixed width, as many per line as fit', async ($, on) => {
  wire(on, { list: MANY })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 130 }, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  const width = (key: string) => nodes.find(n => keyOf(n) === key)?.props?.width as number
  // A bound vault's tile is its three fixed columns wide — 68 cells whatever
  // the pane, so the pane's width alone says how many stand on a line (the
  // grid wraps): one at 130, two from 139 (69 + 1 + 69) on, three from 209.
  expect(width('primary-row')).toBe(69)
  expect(width('sec-docs')).toBe(69)
  expect(nodes.find(n => keyOf(n) === 'sec-tiles')?.props?.flexWrap).toBe('wrap')
  await ui.unmount()
  for (const columns of [139, 209]) {
    const wider = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns }, surface: 'desktop' })
    expect(nodesOf(await wider.drawn()).find(n => keyOf(n) === 'sec-docs')?.props?.width).toBe(69)
    await wider.unmount()
  }
  // The narrow side panel, narrower than one tile: the tile takes the pane, one per line.
  const narrow = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(nodesOf(await narrow.drawn()).find(n => keyOf(n) === 'sec-docs')?.props?.width).toBe(50)
  await narrow.unmount()
})

test('a remote vault whose REST API is silent keeps its web UI links beside its retry', async ($, on) => {
  const down = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'notes', 'extra'] },
    vaults: LIST.vaults.map(v => (v.name === 'extra' ? { ...v, online: false } : v)),
  }
  wire(on, { list: down })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'retry-extra' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'web-extra' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'ui-extra' })).toBeTruthy()
  await ui.unmount()
})

test('a tier set on a paused secondary shows at once', async ($, on) => {
  const paused = { ...LIST, routerBuild: { version: '0.108.0' }, workspaceBinding: { ...LIST.workspaceBinding, alsoPaused: ['notes'] } }
  const state: { list: unknown; refuse?: string } = { list: paused }
  const calls = wire(on, state as never)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The read-back after the change fails: what shows is the change itself.
  state.refuse = 'list_vaults'
  await ui.press({ key: 'tier-writable-notes' })
  expect(calls.filter(c => c.tool === 'set_secondary_vault_mode').at(-1)?.args).toEqual({ vault: 'notes', mode: 'writable' })
  expect(String((await ui.find({ type: 'Button', key: 'tier-writable-notes' }))?.props?.label)).toMatch(/^◉/)
  await ui.unmount()
})

test('a remote vault that does not answer says so on its tile, with a retry that reads again', async ($, on) => {
  const down = { ...LIST, vaults: LIST.vaults.map(v => (v.name === 'docs' ? { ...v, online: false } : v)) }
  const calls = wire(on, { list: down })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^injoignable$/ })).toBeTruthy()
  const before = calls.filter(c => c.tool === 'list_vaults').length
  await ui.press({ key: 'retry-docs' })
  await eventually(async () => calls.filter(c => c.tool === 'list_vaults').length > before)
  expect(calls.filter(c => c.tool === 'list_vaults').length).toBeGreaterThan(before)
  await ui.unmount()
})

const ADMIN_SECTIONS = ['general', 'open', 'family', 'access', 'create', 'wireguard', 'register', 'unregister'] as const
const ADMIN_TITLES = ['Général', 'Ouverture des vaults', 'Vault familial', 'Accès aux vaults', 'Créer un vault Obsidian', 'WireGuard', 'Enregistrer un vault', 'Retirer un vault du router']

// The accordion as drawn: each section's header in order, and which one is unfolded.
const accordionOf = (tree: unknown) => {
  const nodes = nodesOf(tree)
  const headers = nodes.filter(n => n.type === 'Button' && String(keyOf(n)).startsWith('admin-sec-')).map(n => String(keyOf(n)).slice('admin-sec-'.length))
  const open = ADMIN_SECTIONS.filter(name => nodes.some(n => keyOf(n) === `admin-${name}-panel`))

  return { headers, open }
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the console is an accordion on the ${surface}: eight headers in order, Général unfolded first, one section open at a time`, async ($, on) => {
    wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
    windowsWireguard(on, { isInstalled: true, tunnels: ['wg0'], launched: [] })
    await begin($)
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'nav-admin' })
    expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeFalsy()
    // Eight headers, in order, each with its title; Général open, the others folded, their bodies not drawn.
    const first = await ui.drawn()
    expect(accordionOf(first)).toEqual({ headers: [...ADMIN_SECTIONS], open: ['general'] })
    const nodes = nodesOf(first)
    for (const [i, name] of ADMIN_SECTIONS.entries()) {
      const header = nodes.find(n => n.type === 'Button' && keyOf(n) === `admin-sec-${name}`) as Drawn
      // The title in capitals, as the pane's "PRINCIPAL :" labels.
      expect(nodesOf(header as never).some(n => n.type === 'Text' && textOf(n) === ADMIN_TITLES[i]!.toLocaleUpperCase())).toBe(true)
      // The open header lit, the folded ones dim.
      expect(header.props?.dimColor).toBe(name !== 'general')
    }
    // At the right of each header, one dim line on the section's state, open or folded.
    const noteOf = (tree: unknown, name: string) =>
      nodesOf(nodesOf(tree).find(n => keyOf(n) === `admin-sec-${name}-note`) as never)
        .filter(n => n.type === 'Text')
        .map(n => textOf(n))
        .join(' ')
    expect(noteOf(first, 'general')).toBe('Français')
    expect(noteOf(first, 'open')).toBe('3 sur 3 · routeur : ?')
    expect(noteOf(first, 'access')).toBe('Lecture de la configuration…')
    expect(noteOf(first, 'create')).toBe('un vault neuf, ses conventions')
    expect(noteOf(first, 'wireguard')).toBe('● actif (wg0)')
    expect(nodesOf(nodesOf(first).find(n => keyOf(n) === 'admin-sec-wireguard-note') as never).find(n => n.type === 'Text')?.props?.color).toBe('success')
    expect(nodesOf(first).filter(n => String(keyOf(n)).endsWith('-note')).every(n => nodesOf(n as never).filter(t => t.type === 'Text').every(t => t.props?.wrap === 'truncate-end'))).toBe(true)
    expect(noteOf(first, 'register')).toBe('local ou distant')
    expect(noteOf(first, 'unregister')).toBe('2 retirables')
    expect(nodes.some(n => keyOf(n) === 'admin-language-select')).toBe(true)
    expect(nodes.some(n => keyOf(n) === 'create-submit')).toBe(false)
    expect(nodes.some(n => keyOf(n) === 'admin-register-submit')).toBe(false)
    // The chevron, inside the header (a press on it folds too): pointing down on the open section, right on a folded one.
    const chevrons = ADMIN_SECTIONS.map(name => {
      const header = nodes.find(n => n.type === 'Button' && keyOf(n) === `admin-sec-${name}`) as Drawn
      const parts = nodesOf(header as never).filter(n => n.type === 'Text').map(n => textOf(n).trim())

      return parts.find(p => ['▸', '▾'].includes(p))
    })
    expect(chevrons).toEqual(['▾', '▸', '▸', '▸', '▸', '▸', '▸', '▸'])
    // A press on another header unfolds it and folds Général; its body is indented, with air above and below.
    await ui.press({ key: 'admin-sec-create' })
    const second = await ui.drawn()
    expect(accordionOf(second)).toEqual({ headers: [...ADMIN_SECTIONS], open: ['create'] })
    const panel = nodesOf(second).find(n => keyOf(n) === 'admin-create-panel')
    expect(panel?.props).toMatchObject({ paddingLeft: 2, paddingY: 1 })
    expect(nodesOf(second).some(n => keyOf(n) === 'admin-language-select')).toBe(false)
    // A second press on the open header folds it: none open.
    await ui.press({ key: 'admin-sec-create' })
    expect(accordionOf(await ui.drawn())).toEqual({ headers: [...ADMIN_SECTIONS], open: [] })
    // The section kept across a redraw: the console folded and unfolded, the pane mounted again.
    await ui.press({ key: 'admin-sec-unregister' })
    await ui.press({ key: 'nav-admin' })
    expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
    await ui.press({ key: 'nav-admin' })
    expect(accordionOf(await ui.drawn()).open).toEqual(['unregister'])
    await ui.unmount()
    const again = await $.ui.mount({ ...PANE, surface })
    expect(accordionOf(await again.drawn()).open).toEqual(['unregister'])
    await again.unmount()
    // A narrow pane: the headers keep their titles, no line at the right.
    const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 36 }, surface })
    const narrowTree = await narrow.drawn()
    expect(accordionOf(narrowTree).headers).toEqual([...ADMIN_SECTIONS])
    expect(nodesOf(narrowTree).some(n => String(keyOf(n)).endsWith('-note'))).toBe(false)
    await narrow.unmount()
  })
}

test('a flow that leads to the console unfolds its section: no primary → Créer un vault; the update badge → Général', async ($, on) => {
  const state = { list: { ...LIST, workspaceBinding: null } as unknown }
  wire(on, state)
  versions(on, '0.107.0', '0.108.0')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  // Another section was left open earlier in the session.
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-wireguard' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'primary-setup' })
  expect(accordionOf(await ui.drawn()).open).toEqual(['create'])
  expect(await ui.find({ type: 'Button', key: 'create-submit' })).toBeTruthy()
  await ui.press({ key: 'nav-vaults' })
  await eventually(() => ui.find({ type: 'Button', key: 'update-badge' }))
  await ui.press({ key: 'update-badge' })
  expect(accordionOf(await ui.drawn()).open).toEqual(['general'])
  expect(await ui.find({ type: 'Button', key: 'update-run' })).toBeTruthy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`wide, the console is a settings page on the ${surface}: the sections listed at the left, the shown one's title, state and card at the right`, async ($, on) => {
    wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
    windowsWireguard(on, { isInstalled: true, tunnels: ['wg0'], launched: [] })
    await begin($)
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 130 }, surface })
    await ui.press({ key: 'nav-admin' })
    const tree = await ui.drawn()
    const nodes = nodesOf(tree)
    // A row: the side list, then the page; no accordion header, no rule under a section.
    expect(nodes.find(n => keyOf(n) === 'admin')?.props?.flexDirection).toBe('row')
    expect(nodes.find(n => keyOf(n) === 'admin-nav')?.props).toMatchObject({ width: 26, flexShrink: 0 })
    expect(nodes.some(n => String(keyOf(n)).endsWith('-head') && String(keyOf(n)).startsWith('admin-'))).toBe(false)
    expect(nodes.some(n => /^admin-(general|open|family|access|create|wireguard|register|unregister)-rule$/.test(String(keyOf(n))))).toBe(false)
    // The eight sections in order in the side list, each a Button; Général shown: framed, its name bold
    // and plain, no grey ground (it made the name unreadable, the maintainer on v0.119.0); the others dim.
    expect(accordionOf(tree)).toEqual({ headers: [...ADMIN_SECTIONS], open: ['general'] })
    for (const [i, name] of ADMIN_SECTIONS.entries()) {
      const isShown = name === 'general'
      const row = nodes.find(n => keyOf(n) === `admin-nav-${name}`)
      expect(row?.props?.backgroundColor).toBeUndefined()
      // Three rows tall, the frame's lines above and under the name.
      expect(row?.props).toMatchObject({ height: 3, paddingX: surface === 'desktop' ? 0 : 2 })
      const children = (row?.children as Drawn[] | undefined) ?? []
      // The frame: laid over the row, drawn on the shown one, revealed under the pointer on the others.
      const frame = children[0]
      expect(frame?.type).toBe('Box')
      expect(frame?.props).toMatchObject({ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderStyle: 'round', borderColor: 'inactive' })
      expect(frame?.props?.display).toBe(isShown ? 'flex' : 'none')
      expect(frame?.hover).toEqual(isShown ? undefined : { display: 'flex' })
      const title = nodesOf(row as never).find(n => n.type === 'Text' && textOf(n) === ADMIN_TITLES[i])
      expect(title?.props?.weight).toBe(isShown ? 'bold' : undefined)
      expect(!!title?.props?.dimColor).toBe(!isShown)
      const button = nodesOf(row as never).find(n => n.type === 'Button' && keyOf(n) === `admin-sec-${name}`)
      expect(button).toBeTruthy()
      if (surface === 'desktop') {
        // A card after the frame: the one Button, labelled with the name, holds a Box as wide and tall as
        // the row, the mark then the name in it. Nothing but the frame is laid over the row: a blank Button
        // there, its label cut with the desktop's ellipsis, could show a "." after the name.
        expect(children.length).toBe(2)
        expect(children[1]).toBe(button)
        expect(button?.props).toMatchObject({ label: ADMIN_TITLES[i], plain: true })
        const card = childrenOf(button)
        expect(card.map(c => c.type)).toEqual(['Box'])
        expect(card[0]?.props).toMatchObject({ width: 26, height: 3, paddingX: 2 })
        expect(childrenOf(card[0]).map(c => c.type)).toEqual(['Svg', 'Text'])
        expect(childrenOf(card[0])[0]?.props?.alt).toBe(ADMIN_TITLES[i])
        expect(childrenOf(card[0])[1]).toBe(title)
        expect(nodesOf(row as never).filter(n => n.props?.position === 'absolute').length).toBe(1)
      } else {
        // The terminal: a glyph and the name inside the key.
        expect(button?.props?.dimColor).toBe(!isShown)
        expect(nodesOf(button as never).some(n => n.type === 'Text' && ['⚙', '↗', '⌂', '◈', '+', '●', '⊕', '−'].includes(textOf(n).trim()))).toBe(true)
        expect(nodesOf(button as never)).toContain(title)
      }
    }
    // The page: the title, the state line, the settings in a rounded card.
    const page = nodes.find(n => keyOf(n) === 'admin-general')
    expect(nodesOf(page as never).some(n => n.type === 'Text' && n.props?.size === 'heading' && textOf(n) === 'Général')).toBe(true)
    expect(nodesOf(nodes.find(n => keyOf(n) === 'admin-page-note') as never).some(n => n.type === 'Text' && textOf(n) === 'Français')).toBe(true)
    expect(nodes.find(n => keyOf(n) === 'admin-general-panel')?.props).toMatchObject({ borderStyle: 'round', borderDimColor: true })
    // Its settings as rows: the label at the left, the control at the right, a rule between two.
    const langRow = nodes.find(n => keyOf(n) === 'admin-language')
    expect(langRow?.props?.justifyContent).toBe('space-between')
    expect(nodesOf(nodes.find(n => keyOf(n) === 'admin-language-label') as never).some(n => n.type === 'Text' && textOf(n) === 'Langue')).toBe(true)
    expect(nodesOf(nodes.find(n => keyOf(n) === 'admin-language-control') as never).some(n => keyOf(n) === 'admin-language-select' || keyOf(n) === 'admin-language-choice')).toBe(true)
    expect(nodes.find(n => keyOf(n) === 'admin-general-body-1-rule')?.props).toMatchObject({ height: 1, overflow: 'hidden' })
    // Another section: a press in the list shows it in place of the first; a second press keeps it shown.
    await ui.press({ key: 'admin-sec-open' })
    expect(accordionOf(await ui.drawn()).open).toEqual(['open'])
    await ui.press({ key: 'admin-sec-open' })
    const second = await ui.drawn()
    expect(accordionOf(second).open).toEqual(['open'])
    for (const way of ['obsidian', 'browser', 'claude', 'router']) {
      const row = nodesOf(second).find(n => keyOf(n) === `admin-open-${way}`)
      expect(row?.props?.justifyContent).toBe('space-between')
      expect(nodesOf(row as never).some(n => keyOf(n) === `open-${way}-on`)).toBe(true)
    }
    // Narrowed under 96 columns, the same session falls back to the accordion, the shown section open.
    await ui.unmount()
    const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 80 }, surface })
    const narrowTree = await narrow.drawn()
    expect(nodesOf(narrowTree).find(n => keyOf(n) === 'admin')?.props?.flexDirection).toBe('column')
    expect(accordionOf(narrowTree).open).toEqual(['open'])
    expect(nodesOf(narrowTree).some(n => keyOf(n) === 'admin-open-head')).toBe(true)
    await narrow.unmount()
  })
}

test('the console holds the pane while open: its sections one under the other, the full width, a rule between two; wiki types and conventions counter', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 80 }, surface: 'desktop' })
  // The gear, up while the vaults show; a press holds it down and opens the console.
  expect(await gearHeld(ui)).toBe(false)
  await ui.press({ key: 'nav-admin' })
  expect(await gearHeld(ui)).toBe(true)
  // The vaults hidden, the six sections drawn in one column, no frame, a rule under each.
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeFalsy()
  const nodes = nodesOf(await ui.drawn())
  expect(nodes.find(n => keyOf(n) === 'admin')?.props?.flexDirection).toBe('column')
  for (const name of ADMIN_SECTIONS) {
    expect(nodes.find(n => keyOf(n) === `admin-${name}`)?.props?.width).toBeUndefined()
    expect(nodes.some(n => n.props?.borderStyle === 'bold')).toBe(false)
    // One row high, the overflow clipped: no "…" where the desktop's "─" runs wider than a cell.
    const ruleBox = nodes.find(n => keyOf(n) === `admin-${name}-rule`)
    expect(ruleBox?.props).toMatchObject({ height: 1, overflow: 'hidden' })
    const rule = nodesOf(ruleBox as never).find(n => n.type === 'Text')
    expect(textOf(rule as Drawn)).toBe('─'.repeat(80))
    expect(rule?.props?.dimColor).toBe(true)
    expect(rule?.props?.wrap).toBeUndefined()
    // The open header on a subtle ground, the folded ones on none.
    expect(nodes.find(n => keyOf(n) === `admin-${name}-head`)?.props?.backgroundColor).toBe(name === 'general' ? 'diffAddedDimmed' : undefined)
  }
  await ui.press({ key: 'admin-sec-create' })
  // The wiki type: the one in force framed and lit.
  await ui.press({ key: 'create-mode-research' })
  const after = nodesOf(await ui.drawn())
  expect(after.find(n => keyOf(n) === 'create-mode-box-research')?.props?.backgroundColor).toBe('diffAddedDimmed')
  expect(after.find(n => keyOf(n) === 'create-mode-box-personal')?.props?.backgroundColor).toBeUndefined()
  // The conventions: a counter, all, none.
  await ui.press({ key: 'conventions-all' })
  expect(await ui.find({ type: 'Text', text: /^[1-9]\d* sur \d+$/ })).toBeTruthy()
  await ui.press({ key: 'conventions-none' })
  expect(await ui.find({ type: 'Text', text: /^0 sur \d+$/ })).toBeTruthy()
  // Back to the vaults.
  await ui.press({ key: 'nav-admin' })
  expect(await ui.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
  await ui.unmount()
})

test('the console says what the vaults view would: every remote vault silent, and the operation under way', async ($, on) => {
  wire(on, { list: SILENT_REMOTES })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  expect(nodesOf(await ui.drawn()).some(n => n.type === 'Text' && textOf(n) === "WireGuard semble inactif : les vaults distants ne sont pas disponibles.")).toBe(true)
  await ui.unmount()
})

test("on the band, a local vault's name has Obsidian's mark, and a remote one's \"↗\" opens it in Claude's browser", async ($, on) => {
  const list = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, also: ['extra', 'notes'] },
    vaults: [...LIST.vaults.filter(v => v.name !== 'notes'), { name: 'notes', type: 'local', online: false, path: 'C:\VAULTS\Notes' }],
  }
  const calls = wire(on, { list, env: { APPDATA: 'C:\Users\me\AppData\Roaming' } })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 160 }, surface: 'desktop' })
  const nodes = nodesOf(await band.drawn())
  const row = nodesOf(nodes.find(n => keyOf(n) === 'band-row-notes') as never)
  const local = row.filter(n => n.type === 'Svg' && n.props?.alt === 'Obsidian')
  expect(local.length).toBe(1)
  expect(String(local[0]?.props?.source)).toContain('#A88BFA')
  // After the bar, last in its slot: the name, the tier, "│", the mark.
  expect(row.findIndex(n => keyOf(n) === 'band-bar-notes')).toBeLessThan(row.findIndex(n => keyOf(n) === 'band-obsidian-notes'))
  expect(row.findIndex(n => keyOf(n) === 'band-tier-notes')).toBeLessThan(row.findIndex(n => keyOf(n) === 'band-bar-notes'))
  // The mark opens it in Obsidian, as its name does.
  expect(await band.find({ type: 'Button', key: 'band-obsidian-notes' })).toBeTruthy()
  expect(await band.find({ type: 'Button', key: 'band-open-notes' })).toBeTruthy()
  await band.press({ key: 'band-ui-extra' })
  expect(calls.find(c => c.tool === 'preview_start')?.args).toEqual({ url: 'https://10.8.0.1:3002/' })
  await band.unmount()
})

test('the band keys each Claude key by its vault name: a vault named "x-ui" collides with nothing', async ($, on) => {
  const list = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, also: ['extra', 'extra-ui'] },
    vaults: [...LIST.vaults, { name: 'extra-ui', type: 'remote', online: true, baseUrl: 'http://10.8.0.1:27190', description: 'Conteneur (UI :3009)' }],
  }
  wire(on, { list })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  const keys = nodesOf(await band.drawn()).map(n => keyOf(n)).filter((k): k is string => !!k)
  expect(keys.length).toBe(new Set(keys).size)
  expect(keys).toEqual(expect.arrayContaining(['band-web-extra', 'band-ui-extra', 'band-web-extra-ui', 'band-ui-extra-ui']))
  await band.unmount()
})

test('the menu stays at the top while the pane scrolls: a copy, no frame, over the first row the window shows', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    // At the top: the menu in the flow — Vaults (in view), + Ajouter un vault; the gear at the right — and no copy.
    const top = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 120 }, surface })
    const items = ['nav-vaults', 'nav-add', 'nav-config']
    const at = nodesOf(await top.drawn())
    // The key in view is a bold text in the router's purple, two blanks each side (no pill); the other a plain
    // label, dim. On the desktop the key is a card holding that text, labelled with the name.
    expect(items.map(key => at.find(n => keyOf(n) === key)?.props?.label)).toEqual([
      surface === 'terminal' ? '  Vaults en cours  ' : 'Vaults en cours',
      'Ajouter un vault',
      'Configuration',
    ])
    // The gear: a blank key over its mark on the desktop, the glyph on the terminal; in the end group, before GitHub.
    const gear = at.find(n => keyOf(n) === 'nav-admin')
    expect(gear?.props?.label).toBe(surface === 'terminal' ? '⚙' : '  ')
    const endKeys = nodesOf(at.find(n => keyOf(n) === 'nav-end') as never).filter(n => n.type === 'Button').map(keyOf)
    expect(endKeys).toEqual(['nav-admin'])
    const inView = at.find(n => keyOf(n) === 'nav-vaults')
    expect(inView?.props?.plain).toBe(true)
    expect(inView?.props?.variant).toBeUndefined()
    // The purple bold text: inside the key on both surfaces (in the card's Box on the desktop).
    const inViewText = nodesOf(at.find(n => keyOf(n) === 'navtab-vaults') as never).find(n => n.type === 'Text' && textOf(n) === '  Vaults en cours  ')
    expect(inViewText?.props).toMatchObject({ weight: 'bold', color: '#6040b0' })
    expect(nodesOf(inView as never).some(n => n.type === 'Text' && textOf(n) === '  Vaults en cours  ')).toBe(true)
    expect(at.find(n => keyOf(n) === 'nav-add')?.props).toMatchObject({ plain: true, dimColor: true })
    expect(await top.find({ key: 'sticky-bar' })).toBeFalsy()
    await top.unmount()

    // Scrolled down 7 rows: the copy sits at row 7, opaque, with no frame — the menu line and its rule.
    const down = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 120, scroll: { offset: 7, bodyRows: 20 } }, surface })
    const nodes = nodesOf(await down.drawn())
    const bar = nodes.find(n => keyOf(n) === 'sticky-bar')
    expect(bar?.props).toMatchObject({ position: 'absolute', top: 7, left: 0, right: 0, backgroundColor: 'inverseText' })
    expect(bar?.props?.borderStyle).toBeUndefined()
    expect(items.every(key => nodesOf(bar as never).some(n => keyOf(n) === `sticky-${key}`))).toBe(true)
    expect(nodesOf(bar as never).some(n => keyOf(n) === 'sticky-nav-rule' && n.props?.position === 'absolute')).toBe(true)
    // Drawn last, so it paints over the tiles.
    const root = (await down.drawn()) as { children?: unknown[] }
    expect(keyOf((root.children ?? []).at(-1) as never)).toBe('sticky-bar')
    await down.unmount()
  }
})

test('the menu switches the view: Ajouter un vault opens the two columns, the gear the console (and back), Vaults back', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 120 }, surface: 'desktop' })
  // The key in view, on the desktop: a card (no pill) holding a bold purple text, two blanks each side, in
  // the tab's own box (`navopen-<id>`), where a closed tab is a dim labelled Button.
  const inView = async (key: string) => {
    const nodes = nodesOf(await ui.drawn())
    const open = nodes.find(n => keyOf(n) === key.replace('nav-', 'navopen-'))
    const button = nodesOf(open as never).find(n => keyOf(n) === key)

    return (
      button?.props?.variant === undefined &&
      nodesOf(button as never).some(n => n.type === 'Text' && n.props?.weight === 'bold' && n.props?.color === '#6040b0' && /^ {2}.* {2}$/.test(textOf(n)))
    )
  }
  await ui.press({ key: 'nav-add' })
  expect(await ui.find({ key: 'add-transfer' })).toBeTruthy()
  expect(await inView('nav-add')).toBe(true)
  expect(await inView('nav-vaults')).toBe(false)
  await ui.press({ key: 'nav-admin' })
  expect(await ui.find({ key: 'admin-general' })).toBeTruthy()
  // The console in sight: no tab open, the gear held down.
  expect(await inView('nav-add')).toBe(false)
  expect(await inView('nav-vaults')).toBe(false)
  expect(await gearHeld(ui)).toBe(true)
  // The console holds the pane, the menu still on top of it; the gear again brings the vaults back.
  expect(await ui.find({ type: 'Button', key: 'nav-vaults' })).toBeTruthy()
  await ui.press({ key: 'nav-admin' })
  expect(await ui.find({ key: 'admin-general' })).toBeFalsy()
  expect(await inView('nav-vaults')).toBe(true)
  await ui.press({ key: 'nav-admin' })
  expect(await ui.find({ key: 'admin-general' })).toBeTruthy()
  await ui.press({ key: 'nav-vaults' })
  expect(await ui.find({ key: 'admin-general' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'tab-tous' })).toBeFalsy()
  expect(await inView('nav-vaults')).toBe(true)
  await ui.unmount()
})

test('on the terminal, a remote vault in the band has 🌐 and ✳ keys after its name, and no frame', async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['extra', 'docs'] } }
  const calls = wire(on, { list })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 160 }, surface: 'terminal' })
  const nodes = nodesOf(await band.drawn())
  expect(nodes.find(n => keyOf(n) === 'band-web-extra')?.props?.label).toBe('🌐')
  expect(nodes.find(n => keyOf(n) === 'band-ui-extra')?.props?.label).toBe('✳')
  expect(nodes.some(n => n.type === 'Svg')).toBe(false)
  expect(nodes.some(n => n.props?.borderStyle)).toBe(false)
  await band.press({ key: 'band-ui-extra' })
  expect(calls.find(c => c.tool === 'preview_start')?.args).toEqual({ url: 'https://10.8.0.1:3002/' })
  await band.unmount()
})

test('a secondary named "primary" collides with nothing on the band: the primary has keys of its own', async ($, on) => {
  const list = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, vault: 'extra', also: ['primary'] },
    vaults: [...LIST.vaults, { name: 'primary', type: 'remote', online: true, baseUrl: 'http://10.8.0.1:27191', description: 'Conteneur (UI :3010)' }],
  }
  wire(on, { list })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  const keys = nodesOf(await band.drawn()).map(n => keyOf(n)).filter((k): k is string => !!k)
  expect(keys.length).toBe(new Set(keys).size)
  expect(keys).toEqual(expect.arrayContaining(['band-main-web-extra', 'band-main-ui-extra', 'band-web-primary', 'band-ui-primary', 'band-row-primary']))
  await band.unmount()
})

test("on the band's line, a secondary reads ▶, name, tier, a bar, then the marks that open it: Obsidian's for a local one, the planet and Claude's for a remote one; a paused one its dimmed ▶", async ($, on) => {
  const list = {
    ...LIST,
    routerBuild: { version: '0.108.0' },
    workspaceBinding: { ...LIST.workspaceBinding, also: ['notes', 'extra', 'docs'], alsoPaused: ['extra'] },
    vaults: [...LIST.vaults.filter(v => v.name !== 'notes'), { name: 'notes', type: 'local', online: true, path: 'C:\\VAULTS\\Notes' }],
  }
  wire(on, { list })
  engineBand(on)
  await begin($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 160 }, surface: 'desktop' })
  const nodes = nodesOf(await band.drawn())
  const keys = nodes.map(n => keyOf(n)).filter((k): k is string => !!k)
  const inOrder = (...wanted: string[]) => {
    const at = wanted.map(key => keys.indexOf(key))
    expect(at.every(i => i > -1)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  }
  // The local one: its ▶ first, its name (a control that opens it), its tier,
  // the bar, Obsidian's mark last (the other control that opens it).
  inOrder('band-pause-notes', 'band-open-notes', 'band-tier-notes', 'band-bar-notes', 'band-obsidian-notes')
  // The remote one, paused: its dimmed ▶, its name (a text), its tier, the bar, the planet, Claude's mark.
  inOrder('band-resume-extra', 'band-name-extra', 'band-tier-extra', 'band-bar-extra', 'band-web-extra', 'band-ui-extra')
  expect(nodes.find(n => keyOf(n) === 'band-resume-extra')?.props).toMatchObject({ label: '▶', dimColor: true })
  expect(keys.length).toBe(new Set(keys).size)
  // Every bar is dim and reads "│"; a vault that opens nowhere has none.
  for (const name of ['notes', 'extra']) {
    const bar = nodesOf(nodes.find(n => keyOf(n) === `band-bar-${name}`) as never).find(n => n.type === 'Text')
    expect(bar?.props?.dimColor).toBe(true)
    expect(textOf(bar as never)).toBe('│')
  }
  // docs opens nowhere (no folder, no web UI): on the line, ▶ then its name then its tier, no bar, no mark.
  inOrder('band-pause-docs', 'band-plain-docs', 'band-tier-docs')
  expect(keys).toContain('band-row-docs')
  expect(keys).not.toContain('band-bar-docs')
  expect(keys.some(key => /^band-(obsidian|web|ui)-docs$/.test(key))).toBe(false)
  await band.unmount()
  // The terminal: the same order; a local vault has no mark there (its name
  // is the control), so no bar either; a remote one keeps its bar before 🌐 and ✳.
  const term = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 160 }, surface: 'terminal' })
  const termKeys = nodesOf(await term.drawn()).map(n => keyOf(n)).filter((k): k is string => !!k)
  expect(termKeys).not.toContain('band-bar-notes')
  expect(termKeys).not.toContain('band-obsidian-notes')
  const termAt = ['band-resume-extra', 'band-name-extra', 'band-tier-extra', 'band-bar-extra', 'band-web-extra', 'band-ui-extra'].map(key => termKeys.indexOf(key))
  expect(termAt.every(i => i > -1)).toBe(true)
  expect(termAt).toEqual([...termAt].sort((a, b) => a - b))
  expect(termKeys.indexOf('band-pause-notes')).toBeLessThan(termKeys.indexOf('band-open-notes'))
  expect(termKeys.indexOf('band-open-notes')).toBeLessThan(termKeys.indexOf('band-tier-notes'))
  await term.unmount()
})

test('a pane too narrow for the menu folds it into "☰" and the view in sight; a press unfolds it', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  // 34 columns: one under the bar's 35 (French).
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34 }, surface: 'desktop' })
  // Folded: one key, the three hidden.
  expect((await ui.find({ type: 'Button', key: 'nav-burger' }))?.props?.label).toBe('☰ Vaults en cours')
  expect(await ui.find({ type: 'Button', key: 'nav-add' })).toBeFalsy()
  await ui.press({ key: 'nav-burger' })
  // Open: the three long names, one under the other, in rows of their own (no pill); a pick shows its view and folds the menu.
  expect(await ui.find({ type: 'Button', key: 'nav-add' })).toBeTruthy()
  expect(childrenOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav-list')).map(keyOf)).toEqual(['navrow-vaults', 'navrow-add', 'navrow-config'])
  expect(nodesOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav') as never).some(n => n.props?.variant === 'primary')).toBe(false)
  await ui.press({ key: 'nav-add' })
  expect(await ui.find({ key: 'add-transfer' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'nav-add' })).toBeFalsy()
  expect((await ui.find({ type: 'Button', key: 'nav-burger' }))?.props?.label).toBe('☰ Ajouter un vault')
  // Folded too, the gear stays at the right; the console in sight names itself on the fold.
  expect(await ui.find({ type: 'Button', key: 'nav-admin' })).toBeTruthy()
  await ui.press({ key: 'nav-admin' })
  expect((await ui.find({ type: 'Button', key: 'nav-burger' }))?.props?.label).toBe('☰ Administration')
  await ui.unmount()
  // Wide enough: the two on one line, no "☰"; the gear there in both cases.
  const wide = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 120 }, surface: 'desktop' })
  expect(await wide.find({ type: 'Button', key: 'nav-burger' })).toBeFalsy()
  expect(await wide.find({ type: 'Button', key: 'nav-add' })).toBeTruthy()
  expect(await wide.find({ type: 'Button', key: 'nav-admin' })).toBeTruthy()
  await wide.unmount()
})

test('under the menu, a legend says what each mark and each badge means: one wrapping row in two groups, "Ouvrir" and "Droits", each a bold word and its items parted by "·", a group cut only in a pane narrower than it; each item lights the tiles\' marks or radios of its kind, one way', async ($, on) => {
  const state: { list: unknown } = { list: LIST }
  wire(on, state)
  await begin($)
  const texts = (n: Drawn | undefined) => nodesOf(n as never).filter(x => x.type === 'Text').map(textOf)
  const boxes = (n: Drawn | undefined) => childrenOf(n).filter(x => x.type === 'Box')
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const nodes = nodesOf(await ui.drawn())
    const legend = nodes.find(n => keyOf(n) === 'legend')
    // One row that wraps between its two groups; a group wraps inside only once the pane is narrower than
    // the group itself (so it never runs past the pane's edge), and shrinks to the pane then.
    expect(legend?.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', columnGap: 3 })
    const groups = childrenOf(legend)
    expect(groups.map(keyOf)).toEqual(['legend-open', 'legend-rights'])
    for (const group of groups) {
      expect(group.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', gap: 1 })
      expect(group.props?.flexShrink).toBeUndefined()
    }
    // The first group: "Ouvrir :", bold, then Obsidian's, Claude's and the planet's items — a drawn mark
    // beside each word on the desktop, a glyph on the terminal — parted by "·".
    expect(texts(groups[0])).toEqual(
      surface === 'terminal'
        ? ['Ouvrir :', '💎', 'Obsidian', '·', '✳', 'navigateur interne', '·', '🌐', 'navigateur par défaut']
        : ['Ouvrir :', 'Obsidian', '·', 'navigateur interne', '·', 'navigateur par défaut'],
    )
    expect(nodesOf(groups[0] as never).find(n => n.type === 'Text' && textOf(n) === 'Ouvrir :')?.props?.weight).toBe('semibold')
    expect(boxes(groups[0]).map(keyOf)).toEqual(['legend-obsidian', 'legend-claude', 'legend-browser'])
    expect(nodesOf(groups[0] as never).filter(n => n.type === 'Svg').map(n => n.props?.alt)).toEqual(surface === 'terminal' ? [] : ['Obsidian', 'Claude', 'Navigateur'])
    // The second: "Droits :" and the three tiers' badges — the same badges as the tiles' radios — with their words.
    expect(texts(groups[1])).toEqual(['Droits :', '🔒', 'lecture seule', '·', '✋', 'écriture sur accord', '·', '✏️', 'écriture automatique'])
    expect(nodesOf(groups[1] as never).find(n => n.type === 'Text' && textOf(n) === 'Droits :')?.props?.weight).toBe('semibold')
    expect(boxes(groups[1]).map(keyOf)).toEqual(['legend-locked', 'legend-soft', 'legend-writable'])
    // Each item is the trigger of its hover group: a grey ground under the pointer, and the tiles' marks or radios
    // of its kind lit with it (their hidden members, below).
    expect(boxes(groups[0]).map(n => n.hover)).toEqual(['open-obsidian', 'open-claude', 'open-browser'].map(scope => ({ scope, backgroundColor: 'inactive' })))
    expect(boxes(groups[1]).map(n => n.hover)).toEqual(['tier-locked', 'tier-soft', 'tier-writable'].map(scope => ({ scope, backgroundColor: 'inactive' })))
    // The legend comes right under the menu; nothing of the old wording is left.
    expect(nodes.findIndex(n => keyOf(n) === 'nav')).toBeLessThan(nodes.findIndex(n => keyOf(n) === 'legend'))
    expect(nodes.some(n => n.type === 'Text' && /ouvre dans|Distant :|Local :|Droits lecture/.test(textOf(n)))).toBe(false)
    await ui.unmount()
  }
  // A tile's mark is no trigger: its box carries no hover of its own. Under the mark, drawn first, a hidden
  // member of the group (`lit-<key>`: absolute over the box, display none, a grey ground) is revealed while the
  // legend's item is under the pointer — one way only. The gear at the menu's right has none of this.
  // extra's marks are its tile's: bound as a secondary, read again.
  state.list = WITH_EXTRA
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  await eventually(() => ui.find({ key: 'icon-web-extra' }))
  const nodes = nodesOf(await ui.drawn())
  for (const [key, scope] of [['web-extra', 'open-browser'], ['ui-extra', 'open-claude']] as const) {
    const box = nodes.find(n => keyOf(n) === `icon-${key}`)
    expect(box).toBeTruthy()
    expect(box?.hover).toBeUndefined()
    const member = childrenOf(box)[0]
    expect(keyOf(member!)).toBe(`lit-${key}`)
    expect(member?.props).toMatchObject({ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'none', backgroundColor: 'inactive' })
    expect(member?.hover).toEqual({ scope, display: 'flex' })
    expect(childrenOf(box).map(c => c.type)).toEqual(['Box', 'Svg', 'Box'])
  }
  expect(nodes.some(n => keyOf(n) === 'icon-nav-admin')).toBe(true)
  expect(nodes.find(n => keyOf(n) === 'icon-nav-admin')?.hover).toBeUndefined()
  expect(nodes.some(n => keyOf(n) === 'lit-nav-admin')).toBe(false)
  // Marks alone in the tiles: no "Distant · navigateur", no "Dans Claude".
  expect(await ui.find({ type: 'Text', text: /Distant · navigateur|Dans Claude/ })).toBeFalsy()
  await ui.unmount()
})

// The plugin test kit has no native filesystem backend. Capture the worker-facing
// error measured on a real missing file in Claude Code 2.1.353 (no .code property).
test('the panel reader distinguishes a missing marker from other native or policy errors', async () => {
  const marker = '/fixture/.obsidian-mcp-router-open-local'
  const native = (msg: string) => Object.assign(new Error(msg), { name: 'HooksError' })
  const failed = (err: Error) => async () => { throw err }
  expect(await readLocalOpenStatus('posix', '/fixture', failed(native(`obsidian-router: $.fs.read(${marker}) failed: ENOENT`)))).toBe(false)
  for (const msg of [
    `obsidian-router: $.fs.read(${marker}) failed: EACCES`,
    'obsidian-router: $.fs.read(other-file) failed: ENOENT',
    `obsidian-router: $.fs.read: refused: $.fs.read(${marker}) failed: ENOENT`,
  ]) expect(await readLocalOpenStatus('posix', '/fixture', failed(native(msg)))).toBe(null)
  expect(await readLocalOpenStatus('posix', undefined, async () => { throw new Error('must not read') })).toBe(null)
})

test('the panel reads the literal POSIX home and trims a backslash only on Windows-form homes', async () => {
  const name = '/.obsidian-mcp-router-open-local'
  const posix = '/fixture/home\\'
  // Distinct simulated homes carry opposite settings: a false No is detectable.
  for (const [home, expected] of [
    [posix, posix + name], [posix + '/', posix + name],
    ['/fixture/a\\b', '/fixture/a\\b' + name], ['/fixture/home/', '/fixture/home' + name],
    ['/', name], ['C:\\Fixture\\Home\\', 'C:\\Fixture\\Home' + name],
    ['\\\\server\\share\\Fixture\\', '\\\\server\\share\\Fixture' + name],
  ]) {
    const reads: string[] = []
    const family = home.startsWith('/') ? 'posix' : 'windows'
    const marker = family === 'windows' ? expected.replace(/\//g, '\\') : expected
    const result = await readLocalOpenStatus(family, home, async p => {
      reads.push(p)
      return p === marker ? 'yes\n' : 'no\n'
    })
    expect(reads).toEqual([marker])
    expect(result).toBe(true)
  }
  const missing = (p: string) => async () => {
    throw Object.assign(new Error('obsidian-router: $.fs.read(' + p + ') failed: ENOENT'), { name: 'HooksError' })
  }
  expect(await readLocalOpenStatus('posix', posix, missing(posix + name))).toBe(false)
  expect(await readLocalOpenStatus('posix', posix, missing('/fixture/home' + name))).toBe(null)
})

// The host resolves /fixture on the current drive when running on Windows.
const isFixtureMarker = (p: string) => p.replace(/\\/g, '/').endsWith('/fixture/.obsidian-mcp-router-open-local')

test('Windows native missing-marker errors tolerate only equivalent path spellings', async () => {
  // Portability of the mounted mocks is independently testable on a POSIX host.
  expect(isFixtureMarker('D:\\fixture\\.obsidian-mcp-router-open-local')).toBe(true)
  expect(isFixtureMarker('/fixture/.obsidian-mcp-router-open-local')).toBe(true)
  expect(isFixtureMarker('D:\\fixture\\.obsidian-mcp-router-open-local.other')).toBe(false)
  const name = '.obsidian-mcp-router-open-local'
  const home = 'C:/Fixture/Home'
  const readFailure = (path: string, code = 'ENOENT', errorName = 'HooksError') => async () => {
    throw Object.assign(new Error('obsidian-router: $.fs.read(' + path + ') failed: ' + code), { name: errorName })
  }
  for (const path of ['C:\\Fixture\\Home\\' + name, 'c:/Fixture/Home/' + name,
    'c:\\Fixture\\\\.\\Home\\' + name + '\\', 'C://Fixture/./Home//' + name]) {
    expect(await readLocalOpenStatus('windows', home, readFailure(path))).toBe(false)
  }
  for (const path of ['D:/Fixture/Home/' + name, 'C:/Fixture/Other/' + name,
    'C:/Fixture/Home/' + name + '.other', 'C:/Fixture/Temp/../Home/' + name]) {
    expect(await readLocalOpenStatus('windows', home, readFailure(path))).toBe(null)
  }
  expect(await readLocalOpenStatus('windows', home, readFailure('c:\\Fixture\\Home\\' + name, 'EISDIR'))).toBe(null)
  expect(await readLocalOpenStatus('windows', home, readFailure('c:\\Fixture\\Home\\' + name, 'ENOENT', 'Error'))).toBe(null)
  expect(await readLocalOpenStatus('posix', '/Fixture', readFailure('/fixture/' + name))).toBe(null)
  expect(await readLocalOpenStatus('windows', '\\\\server\\share\\Fixture', readFailure('//server/share//./Fixture/' + name))).toBe(false)
  expect(await readLocalOpenStatus('windows', '\\\\server\\share\\Fixture', readFailure('//server/other/Fixture/' + name))).toBe(null)
})

test('the preference reader only accepts paths whose native absolute marker it can establish', async () => {
  const marker = '.obsidian-mcp-router-open-local'
  for (const [family, home, path] of [
    ['posix', '//fixture//./home/', '/fixture/home/' + marker],
    ['posix', '/fixture/A:\\temp\\', '/fixture/A:\\temp\\/' + marker],
    ['windows', 'C:/Fixture//./home/', 'C:\\Fixture\\home\\' + marker],
    ['windows', '//server/share//./home/', '\\\\server\\share\\home\\' + marker],
  ] as const) {
    const reads: string[] = []
    expect(await readLocalOpenStatus(family, home, async p => { reads.push(p); return 'yes\n' })).toBe(true)
    expect(reads).toEqual([path])
  }
  for (const [family, homes] of [
    ['posix', [undefined, '', 'relative', 'x\0y', '/a/../b', 'C:/Win']],
    ['windows', [undefined, '', 'x\0y', 'relative', 'C:relative', '/from-current-drive', '\\\\server',
      '\\\\?\\C:\\data', '\\\\.\\device', 'C:/a/../b']],
  ] as const) for (const home of homes) {
    let calls = 0
    expect(await readLocalOpenStatus(family, home, async () => { calls++; return 'no\n' })).toBe(null)
    expect(calls).toBe(0)
  }
})

// The real session.info on 2.1.353 reports the engine OS, not the UI OS.
// Give the two possible homes *opposite* contents and record which is read.
for (const [label, platform, home, profile, expected] of [
  ['absent remote flag Windows', 'windows', '/fixture-home', 'C:/fixture-profile', 'fixture-profile'],
  ['absent hosted flag', 'windows', '/fixture-home', 'C:/fixture-profile', null],
  ['Linux conflict', 'linux', '/fixture-home', 'C:/fixture-profile', 'fixture-home'],
  ['macOS conflict', 'macos', '/fixture-home', 'C:/fixture-profile', 'fixture-home'],
  ['WSL conflict', 'wsl', '/fixture-home', 'C:/fixture-profile', 'fixture-home'],
  ['Windows conflict', 'windows', '/fixture-home', 'C:/fixture-profile', 'fixture-profile'],
  ['POSIX OS fallback', 'linux', undefined, 'C:/fixture-profile', null],
  ['Windows OS fallback despite drive + path', 'windows', '/fixture-home', undefined, null],
  ['unknown platform', 'unknown', '/fixture-home', 'C:/fixture-profile', null],
  ['no platform', undefined, '/fixture-home', 'C:/fixture-profile', null],
  ['remote workspace', 'linux', '/fixture-home', 'C:/fixture-profile', null],
  ['hosted engine', 'windows', '/fixture-home', 'C:/fixture-profile', null],
] as const) {
  test('fourth open row resolves the router preference: ' + label, async ($, on) => {
    const env: Record<string, string> = { HOMEDRIVE: 'D:', HOMEPATH: '\\fixture-fallback' }
    if (home !== undefined) env.HOME = home
    if (profile !== undefined) env.USERPROFILE = profile
    wire(on, { list: LIST, env })
    on('session.info', () => ({ value: { platform, ...(label === 'absent hosted flag' ? {} : { isHosted: label === 'hosted engine' }), ...(label === 'absent remote flag Windows' ? {} : { isWorkspaceRemote: label === 'remote workspace' }) } }))
    const observed: string[] = []
    on('fs.read', (_, e) => {
      const file = e.path.replace(/\\/g, '/')
      if (!file.endsWith('/.obsidian-mcp-router-open-local')) return { value: '{}' }
      const root = file.split('/').at(-2) || ''
      observed.push(root)
      return { value: root === expected ? 'yes\n' : 'no\n' }
    })
    await begin($)
    const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
    await ui.press({ key: 'nav-admin' })
    await ui.press({ key: 'admin-sec-open' })
    expect((await ui.find({ key: 'open-router-on' }))?.props?.dimColor).toBe(expected === null)
    expect((await ui.find({ key: 'open-router-off' }))?.props?.dimColor).toBe(true)
    expect(Boolean(await ui.find({ type: 'Text', text: 'État inconnu : impossible de lire le réglage.' }))).toBe(expected === null)
    expect([...new Set(observed)]).toEqual(expected === null ? [] : [expected])
    await ui.unmount()
  })
}

test('first bundled connection updates the collapsed summary, ignoring a prior session read', async ($, on) => {
  wire(on, { list: LIST, env: { HOME: '/fixture' } })
  on('session.info', () => ({ value: { platform: 'linux', isHosted: false } }))
  let release!: () => void, observed!: () => void, finished!: () => void
  const pending = new Promise<void>(r => { release = r })
  const started = new Promise<void>(r => { observed = r })
  const done = new Promise<void>(r => { finished = r })
  let reads = 0
  on('fs.read', async (_, e) => {
    if (!isFixtureMarker(e.path)) return { value: '{}' }
    if (++reads === 1) { observed(); await pending; finished(); return { value: 'no\n' } }
    return { value: 'yes\n' }
  })
  await begin($)
  await started
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  try {
    await ui.press({ key: 'nav-admin' })
    const summary = () => ui.find({ type: 'Text', text: '4 sur 4' })
    expect(await eventually(summary)).toBeTruthy()
    expect(reads).toBe(2)
    release(); await done
    // Allow the obsolete hook continuation and store update to settle.
    for (let n = 0; n < 8; n++) await ui.drawn()
    expect(await summary()).toBeTruthy()
  } finally { release(); await ui.unmount() }
})

for (const mode of ['yes', 'other', 'refused', 'no-home'] as const) {
  test(`fourth open row: ${mode} status, warning, both highlights, and explicit choices`, async ($, on) => {
    on('session.info', () => ({ value: { platform: 'linux', isHosted: false, isWorkspaceRemote: false } }))
    wire(on, { list: LIST, env: mode === 'no-home' ? {} : { HOME: '/fixture' } })
    const saves: string[] = []
    const reads: string[] = []
    on('fs.read', (_, e) => {
      if (!isFixtureMarker(e.path)) return { value: '{}' }
      reads.push(e.path)
      if (mode === 'refused') return { deny: 'policy refuses this read' }
      return { value: mode === 'yes' ? 'yes\n' : 'yes' }
    })
    on('process.run', (_, e) => {
      const argv = e.argv
      if (argv[0] === 'node' && argv[1].endsWith('/scripts/local-open-setting.mjs')) saves.push(argv[2])
      return { value: { exitCode: 0, stdout: argv[2] || '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    await begin($)
    const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
    await ui.press({ key: 'nav-admin' })
    await ui.press({ key: 'admin-sec-open' })
    const dim = async (choice: string) => (await ui.find({ type: 'Button', key: `open-router-${choice}` }))?.props?.dimColor
    const warning = () => ui.find({ type: 'Text', text: 'État inconnu : impossible de lire le réglage.' })
    expect(await dim('on')).toBe(mode !== 'yes')
    expect(await dim('off')).toBe(mode !== 'other')
    expect(Boolean(await warning())).toBe(mode === 'refused' || mode === 'no-home')
    expect(Boolean(reads.length)).toBe(mode !== 'no-home')
    expect(saves).toEqual([]) // status never spawns the helper
    if (mode === 'refused' || mode === 'no-home') {
      // Exercise both possible first actions from an unknown starting state.
      const first = mode === 'refused' ? 'on' : 'off'
      await ui.press({ key: `open-router-${first}` })
      expect(saves).toEqual([first])
      expect(await dim(first)).toBe(false)
      expect(await warning()).toBeFalsy()
    }
    await ui.unmount()
  })
}

test('the fourth open row reads host permission and saves independently of the panel click choices', async ($, on) => {
  on('session.info', () => ({ value: { platform: 'linux', isHosted: false, isWorkspaceRemote: false } }))
  const calls = wire(on, { list: LIST, env: { HOME: '/fixture' } })
  let marker = 'no\n'
  const saves: string[] = []
  on('fs.read', (_, e) => ({ value: isFixtureMarker(e.path) ? marker : '{}' }))
  on('process.run', (_, e) => {
    const argv = e.argv
    const choice = argv[2]
    if (argv[0] === 'node' && argv[1].endsWith('/scripts/local-open-setting.mjs')) {
      saves.push(choice)
      marker = choice === 'on' ? 'yes\n' : 'no\n'
    }
    return { value: { exitCode: 0, stdout: choice || '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-open' })
  const off = () => ui.find({ type: 'Button', key: 'open-router-off' })
  expect((await off())?.props?.dimColor).toBe(false)
  await ui.press({ key: 'open-router-on' })
  expect((await off())?.props?.dimColor).toBe(true)
  await ui.press({ key: 'open-router-off' })
  expect((await off())?.props?.dimColor).toBe(false)
  expect(saves).toEqual(['on', 'off'])
  expect(calls.some(c => c.tool !== 'list_vaults')).toBe(false)
  await ui.unmount()
})

test('the console turns each way of opening a vault on or off: its mark, its legend and the band follow, kept for the next session', async ($, on) => {
  const stored: Record<string, unknown> = {}
  on('store.get', (_, e) => ({ value: stored[e.key] }))
  on('store.set', (_, e) => {
    stored[e.key] = e.value

    return { value: undefined }
  })
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'extra'] } }
  wire(on, { list })
  engineBand(on)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-open' })
  const card = nodesOf(await ui.drawn()).find(n => keyOf(n) === 'admin-open')
  expect(['obsidian', 'browser', 'claude'].every(way => nodesOf(card as never).some(n => keyOf(n) === `open-${way}-on`))).toBe(true)
  // The default browser off: no planet in the tiles, the legend or the band.
  await ui.press({ key: 'open-browser-off' })
  expect(stored.openers).toEqual({ obsidian: true, browser: false, claude: true })
  // The section's state line follows (under the page's title, in a wide pane).
  expect(nodesOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'admin-page-note') as never).some(n => n.type === 'Text' && textOf(n) === '2 sur 3 · routeur : ?')).toBe(true)
  await ui.press({ key: 'nav-vaults' })
  expect(await ui.find({ type: 'Button', key: 'web-extra' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'ui-extra' })).toBeTruthy()
  expect(await ui.find({ key: 'legend-browser' })).toBeFalsy()
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'desktop' })
  expect(await band.find({ type: 'Button', key: 'band-web-extra' })).toBeFalsy()
  expect(await band.find({ type: 'Button', key: 'band-ui-extra' })).toBeTruthy()
  await band.unmount()
  await ui.unmount()
})

test('folded into "☰", the menu keeps the gear and the router mark at the right; GitHub and the version stay in the footer', async ($, on) => {
  wire(on, { list: LIST })
  versions(on, '0.107.0', '0.108.0')
  await begin($)
  // 34 columns: folded (one under the bar's 35, French).
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34 }, surface: 'desktop' })
  await eventually(() => ui.find({ type: 'Text', text: /^v0\.107\.0$/ }))
  const nodes = nodesOf(await ui.drawn())
  const menu = nodes.find(n => keyOf(n) === 'nav')
  expect(nodesOf(menu as never).some(n => keyOf(n) === 'nav-burger')).toBe(true)
  const end = nodesOf(menu as never).find(n => keyOf(n) === 'nav-end')
  expect(nodesOf(end as never).filter(n => n.type === 'Svg').map(n => n.props?.alt)).toEqual(['Administration', 'obsidian-mcp-router'])
  expect(nodesOf(menu as never).some(n => keyOf(n) === 'github')).toBe(false)
  expect(nodesOf(menu as never).some(n => n.type === 'Text' && /^v\d/.test(textOf(n)))).toBe(false)
  const footer = nodes.find(n => keyOf(n) === 'pane-footer')
  expect(nodesOf(footer as never).some(n => keyOf(n) === 'github')).toBe(true)
  expect(nodesOf(footer as never).some(n => n.type === 'Text' && textOf(n) === 'v0.107.0')).toBe(true)
  expect(nodesOf(footer as never).some(n => keyOf(n) === 'auto-update-on')).toBe(true)
  await ui.unmount()
})

// The direct children of a drawn node, in order, the empty ones dropped.
const childrenOf = (n: Drawn | undefined): Drawn[] =>
  ((Array.isArray(n?.children) ? n.children : [n?.children]) as unknown[]).flat().filter(Boolean) as Drawn[]

test("a secondary's tile, in a pane at least a tile wide: its head holds its dot, bold name and marks at the left, the rights' short title, three badge-only radios and ✕ at the right; a rule; its last update and files on the full width; ▶ Actif and ❚❚ Pause at its foot — both surfaces", async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'extra'] } }
  wire(on, { list })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...WIDE, surface })
    const nodes = nodesOf(await ui.drawn())
    const tile = nodes.find(n => keyOf(n) === 'sec-extra')
    expect(tile?.props?.borderStyle).toBe('single')
    // The tile is as wide as its head needs: frame and padding (4), the dot (2), a gap, a name of 20, two marks (a gap
    // and 2 each), a gap, the rights (18 + 3 × 5 = 33), a gap and ✕ — 69 cells, never less; the grid a cell between two.
    expect(tile?.props?.width).toBe(69)
    expect(tile?.props?.minWidth).toBe(69)
    expect(nodes.find(n => keyOf(n) === 'sec-tiles')?.props?.gap).toBe(1)
    const parts = childrenOf(tile)
    // Its head, the rule, its body (no note line for a vault that answers, no rights line in a wide pane), the spacer, its foot.
    expect(parts.map(keyOf)).toEqual(['sec-extra-head', 'hrule-sec-extra', 'stamp-extra', 'spacer-sec-extra', 'foot-sec-extra'])
    const head = parts[0]
    expect(head?.props?.justifyContent).toBe('space-between')
    const [left, right] = childrenOf(head)
    const leftNodes = nodesOf(left as never)
    // At the left: the dot's fixed-width cell (its glyph is drawn by the surface), the bold name, then the marks that
    // open the vault — the planet and Claude's, keys.
    const dotAt = leftNodes.findIndex(n => n.type === 'Box' && n.props?.width === 2 && n.props?.justifyContent === 'center')
    const nameAt = leftNodes.findIndex(n => n.type === 'Text' && textOf(n) === 'extra')
    const marksAt = leftNodes.findIndex(n => keyOf(n) === 'marks-sec-extra')
    expect(dotAt).toBeGreaterThanOrEqual(0)
    expect(nameAt).toBeGreaterThan(dotAt)
    expect(marksAt).toBeGreaterThan(nameAt)
    expect(leftNodes[nameAt]?.props?.weight).toBe('semibold')
    expect(nodesOf(leftNodes[marksAt] as never).filter(n => n.type === 'Button').map(keyOf)).toEqual(['web-extra', 'ui-extra'])
    // At the right, one row that never shrinks: the rights, then ✕, bold.
    expect(keyOf(right as Drawn)).toBe('side-extra')
    expect(right?.props).toMatchObject({ flexDirection: 'row', flexShrink: 0 })
    expect(childrenOf(right).map(keyOf)).toEqual(['mode-extra', 'remove-extra'])
    const [rights, remove] = childrenOf(right)
    expect(remove?.type).toBe('Button')
    expect(nodesOf(remove as never).some(n => n.type === 'Text' && textOf(n) === '✕' && n.props?.weight === 'bold')).toBe(true)
    // The rights: the short title, bold, then the three radios in a row, each its ring and its badge alone — no
    // words, the legend has them — ◉ on the one in force, lit; the others ○ and dim.
    expect(rights?.props).toMatchObject({ flexDirection: 'row', flexShrink: 0 })
    expect(rights?.props?.flexWrap).toBeUndefined()
    const [title, tiers] = childrenOf(rights)
    expect(textOf(title!)).toBe('lecture/écriture :')
    expect(title?.props).toMatchObject({ weight: 'semibold', size: 'body' })
    expect(tiers?.props?.flexDirection).toBe('row')
    expect(tiers?.props?.flexWrap).toBeUndefined()
    const radios = childrenOf(tiers)
    expect(radios.map(keyOf)).toEqual(['radio-locked-extra', 'radio-soft-extra', 'radio-writable-extra'])
    // In each radio's box, first the hidden member of its tier's hover group (lit from the legend alone), then the key.
    expect(radios.map(r => keyOf(childrenOf(r)[0]!))).toEqual(['lit-tier-locked-extra', 'lit-tier-soft-extra', 'lit-tier-writable-extra'])
    const keys = radios.map(r => childrenOf(r)[1])
    expect(keys.map(n => n?.type)).toEqual(['Button', 'Button', 'Button'])
    expect(keys.map(n => keyOf(n))).toEqual(['tier-locked-extra', 'tier-soft-extra', 'tier-writable-extra'])
    expect(keys.map(n => n?.props?.label)).toEqual(['○ 🔒', '◉ ✋', '○ ✏️'])
    expect(keys.map(n => n?.props?.dimColor)).toEqual([true, false, true])
    // A radio's box is no trigger (no hover of its own); its hidden member is absolute over it, drawn none, on a
    // grey ground, and revealed with the group while the legend's item of that tier is under the pointer.
    expect(radios.map(r => r.hover)).toEqual([undefined, undefined, undefined])
    for (const [at, m] of (['locked', 'soft', 'writable'] as const).entries()) {
      const member = childrenOf(radios[at])[0]
      expect(member?.props).toMatchObject({ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'none', backgroundColor: 'inactive' })
      expect(member?.hover).toEqual({ scope: `tier-${m}`, display: 'flex' })
    }
    // A rule across the tile under its head: one line high, one line only. The terminal draws the
    // inside's 65 cells of "─"; the desktop, whose font draws "─" wider than the cell, 86 in a
    // hundred of them (55), the Text cut at the edge rather than wrapped into a stub under the rule.
    expect(textOf(parts[1]!)).toBe('─'.repeat(surface === 'terminal' ? 65 : 55))
    expect(nodesOf(parts[1] as never).find(n => n.type === 'Text')?.props?.wrap).toBe('truncate-end')
    expect(parts[1]?.props?.height).toBe(1)
    expect(parts[1]?.props?.overflow).toBe('hidden')
    // The body on the full width — the tile's inside, 69 - 4: the title, bold, over the value; no file before the first write.
    const column = parts[2]
    expect(column?.props).toMatchObject({ alignItems: 'flex-start', width: 65, overflow: 'hidden' })
    const bodyNodes = nodesOf(column as never)
    const titleAt = bodyNodes.findIndex(n => n.type === 'Text' && textOf(n) === 'Dernière mise à jour :')
    expect(bodyNodes[titleAt]?.props).toMatchObject({ weight: 'semibold', size: 'body' })
    expect(bodyNodes.findIndex(n => n.type === 'Text' && textOf(n) === 'aucune via le router')).toBeGreaterThan(titleAt)
    expect(bodyNodes.some(n => /^note-/.test(keyOf(n) ?? ''))).toBe(false)
    // The foot, at the right: ▶ Actif on green, ❚❚ Pause beside it, dim — the keys that resume and pause.
    expect(parts[4]?.props?.justifyContent).toBe('flex-end')
    const state = childrenOf(parts[4])[0]
    expect(keyOf(state!)).toBe('state-extra')
    // A row, one key under the other where the two do not fit ("▶ Active ❚❚ Pause" is 17 cells, a 20-column tile holds 16).
    expect(state?.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' })
    expect(childrenOf(state).map(keyOf)).toEqual(['state-on-extra', 'state-off-extra'])
    expect(childrenOf(state)[0]?.props?.backgroundColor).toBe('diffAddedDimmed')
    expect(childrenOf(state)[1]?.props?.backgroundColor).toBeUndefined()
    expect(nodesOf(state as never).filter(n => n.type === 'Button').map(n => [keyOf(n), n.props?.label, n.props?.dimColor])).toEqual([
      ['resume-extra', '▶ Actif', false],
      ['pause-extra', '❚❚ Pause', true],
    ])
    // No column any more: no cell, no vertical rule, no stack, no front; no round key, no back.
    expect(nodesOf(tile as never).some(n => /^(cell-|rule-|rulecell-|stack-|front-|(icon-)?flip-)/.test(keyOf(n) ?? ''))).toBe(false)
    // docs, a remote one with no web UI: no mark in its head, the same right part.
    const docsHead = nodes.find(n => keyOf(n) === 'sec-docs-head')
    expect(nodesOf(docsHead as never).filter(n => n.type === 'Button').map(keyOf)).toEqual(['tier-locked-docs', 'tier-soft-docs', 'tier-writable-docs', 'remove-docs'])
    await ui.unmount()
  }
})

test("the primary's tile has the same shape: its marks in its head, its rights at the right (told, not set, on an older router), its last update and files on the full width, '● Par défaut' at its foot — no state key, no ✕", async ($, on) => {
  // The primary with a web UI, so that it has marks to show.
  const list = {
    ...LIST,
    vaults: LIST.vaults.map(v => (v.name === 'main' ? { ...v, baseUrl: 'http://10.8.0.1:27180', description: 'Conteneur (UI :3001), fichiers : y' } : v)),
    vaultActivity: {
      main: {
        lastWriteAt: '2026-10-24T20:21:00.000Z',
        recent: ['wiki/a.md', 'b.md', 'c.md', 'd.md'].map((path, i) => ({ path, at: `2026-10-24T${20 - i}:21:00.000Z` })),
      },
    },
  }
  wire(on, { list })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  const tile = nodes.find(n => keyOf(n) === 'primary-row')
  expect(tile?.props?.width).toBe(69)
  const parts = childrenOf(tile)
  // Its head, the rule, its body, the spacer, its foot — the same parts as a secondary's.
  expect(parts.map(keyOf)).toEqual(['primary-row-head', 'hrule-primary-row', 'stamp-main', 'spacer-primary-row', 'foot-primary-row'])
  // Its head: the dot, the name, its marks (keys); at the right its rights alone — no ✕, and the badge is not there.
  const [left, right] = childrenOf(parts[0])
  expect(nodesOf(left as never).some(n => keyOf(n) === 'marks-primary-row')).toBe(true)
  expect(nodesOf(left as never).filter(n => n.type === 'Button').map(keyOf)).toEqual(['web-main', 'ui-main'])
  expect(keyOf(right as Drawn)).toBe('side-main')
  expect(childrenOf(right).map(keyOf)).toEqual(['mode-main'])
  expect(nodesOf(parts[0] as never).some(n => n.type === 'Text' && textOf(n) === 'Par défaut')).toBe(false)
  // Never paused, never removed: no state key, no ✕ anywhere in it; no access line of its own either.
  expect(nodesOf(tile as never).some(n => /^(resume-|pause-|state-|remove-)/.test(keyOf(n) ?? ''))).toBe(false)
  expect(nodes.some(n => keyOf(n) === 'primary-access')).toBe(false)
  // The rights: the same short title, the three tiers as text (the router reports no tier: no key), ◉ on ✏️.
  const [title, tiers] = childrenOf(childrenOf(right)[0])
  expect(textOf(title!)).toBe('lecture/écriture :')
  // (A drawn tree keeps no Text's key: the radios' boxes are the keys to find.)
  expect(childrenOf(tiers).map(keyOf)).toEqual(['radio-locked-main', 'radio-soft-main', 'radio-writable-main'])
  // (First in each radio's box, the hidden member of its hover group; then the told tier.)
  const keys = childrenOf(tiers).map(r => childrenOf(r)[1])
  expect(keys.map(n => n?.type)).toEqual(['Text', 'Text', 'Text'])
  expect(keys.map(n => textOf(n!))).toEqual(['○ 🔒', '○ ✋', '◉ ✏️'])
  expect(keys.map(n => n?.props?.dimColor)).toEqual([true, true, false])
  // The body, on the tile's inside (69 - 4): its last update and its four files, keys in order.
  expect(parts[2]?.props?.width).toBe(65)
  const files = nodesOf(parts[2] as never)
  expect(files.some(n => n.type === 'Text' && /^\d{2}\/\d{2}\/2026 {2}\d{2}:\d{2}$/.test(textOf(n)))).toBe(true)
  expect(files.find(n => keyOf(n) === 'note-0-main')?.props?.label).toBe('wiki/a.md')
  expect(files.filter(n => n.type === 'Button' && /^note-/.test(keyOf(n) ?? '')).map(n => n.props?.label)).toEqual(['wiki/a.md', 'b.md', 'c.md', 'd.md'])
  // The foot, at the right, where a secondary has its state keys: "● Par défaut", the dot in Claude's colour.
  expect(parts[4]?.props?.justifyContent).toBe('flex-end')
  const badge = childrenOf(parts[4])[0]
  expect(keyOf(badge!)).toBe('primary-badge')
  expect(nodesOf(badge as never).filter(n => n.type === 'Text').map(textOf)).toEqual(['●', 'Par défaut'])
  expect(nodesOf(badge as never).find(n => n.type === 'Text' && textOf(n) === '●')?.props?.color).toBe('claude')
  await ui.unmount()
})

test('a locked session marks the primary read-only in its rights', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, locked: true } } })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const menu = nodesOf(await ui.drawn()).find(n => keyOf(n) === 'mode-main')
  const tiers = childrenOf(menu)[1]
  expect(childrenOf(tiers).map(r => textOf(childrenOf(r)[1]!))).toEqual(['◉ 🔒', '○ ✋', '○ ✏️'])
  await ui.unmount()
})

test("a pane narrower than a tile gets one as wide as itself: the rights on a line of their own under the head, ✕ alone at the head's right, the body on the tile's inside; the primary the same, with nothing at its head's right", async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: ['docs', 'extra'] } }
  wire(on, { list })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const nodes = nodesOf(await ui.drawn())
    // The tile takes the pane: 50 < 69.
    expect(nodes.find(n => keyOf(n) === 'sec-extra')?.props?.width).toBe(50)
    expect(nodes.find(n => keyOf(n) === 'primary-row')?.props?.width).toBe(50)
    const parts = childrenOf(nodes.find(n => keyOf(n) === 'sec-extra'))
    // Its head, the rights' line, the rule, its body, the spacer, its foot.
    expect(parts.map(keyOf)).toEqual(['sec-extra-head', 'rights-sec-extra', 'hrule-sec-extra', 'stamp-extra', 'spacer-sec-extra', 'foot-sec-extra'])
    // The head's right part holds ✕ alone; its marks stay at the left.
    const [left, right] = childrenOf(parts[0])
    expect(nodesOf(left as never).filter(n => n.type === 'Button').map(keyOf)).toEqual(['web-extra', 'ui-extra'])
    expect(keyOf(right as Drawn)).toBe('side-extra')
    expect(childrenOf(right).map(keyOf)).toEqual(['remove-extra'])
    // The rights' line wraps, the same title and radios in it — and the rights row itself wraps between its title
    // and its radios, and between radios, shrinking to the tile (a 20-column pane holds 16 cells inside).
    expect(parts[1]?.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
    expect(childrenOf(parts[1]).map(keyOf)).toEqual(['mode-extra'])
    expect(childrenOf(parts[1])[0]?.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1 })
    expect(nodesOf(parts[1] as never).find(n => keyOf(n) === 'tiers-extra')?.props?.flexWrap).toBe('wrap')
    expect(nodesOf(parts[1] as never).some(n => n.type === 'Text' && textOf(n) === 'lecture/écriture :')).toBe(true)
    expect(nodesOf(parts[1] as never).filter(n => n.type === 'Button').map(n => [keyOf(n), n.props?.label])).toEqual([
      ['tier-locked-extra', '○ 🔒'],
      ['tier-soft-extra', '◉ ✋'],
      ['tier-writable-extra', '○ ✏️'],
    ])
    // The rule over the tile's inside, 50 - 4 (the desktop's 86 in a hundred of it: 39); the body as wide, its paths cut to it.
    expect(textOf(parts[2]!)).toBe('─'.repeat(surface === 'terminal' ? 46 : 39))
    expect(parts[3]?.props?.width).toBe(46)
    // The foot keeps its keys.
    expect(nodesOf(parts[5] as never).filter(n => n.type === 'Button').map(keyOf)).toEqual(['resume-extra', 'pause-extra'])
    // The primary: the same parts, its told tiers on the rights' line, and no right part at all in its head (no ✕).
    const main = childrenOf(nodes.find(n => keyOf(n) === 'primary-row'))
    expect(main.map(keyOf)).toEqual(['primary-row-head', 'rights-primary-row', 'hrule-primary-row', 'stamp-main', 'spacer-primary-row', 'foot-primary-row'])
    expect(nodesOf(main[0] as never).some(n => keyOf(n) === 'side-main' || keyOf(n) === 'mode-main')).toBe(false)
    expect(childrenOf(main[1]).map(keyOf)).toEqual(['mode-main'])
    expect(nodesOf(main[1] as never).filter(n => n.type === 'Text').map(textOf)).toEqual(['lecture/écriture :', '○ 🔒', '○ ✋', '◉ ✏️'])
    expect(childrenOf(main[5]).map(keyOf)).toEqual(['primary-badge'])
    await ui.unmount()
  }
})

test('a tile says when its vault was last written through the router and lists its last files, each opening that note: a remote one in the default browser (never in Claude\'s pane), a local one in Obsidian', async ($, on) => {
  const launched: (readonly string[])[] = []
  const list = {
    ...LIST,
    vaults: [...LIST.vaults.filter(v => v.name !== 'notes'), { name: 'notes', type: 'local', online: true, path: 'C:\\VAULTS\\Notes' }],
    vaultActivity: {
      docs: { lastWriteAt: '2026-10-24T20:21:00.000Z', recent: [{ path: 'wiki/a.md', at: '2026-10-24T20:21:00.000Z' }, { path: 'b.md', at: '2026-10-24T19:00:00.000Z' }] },
      notes: { lastWriteAt: '2026-10-24T18:00:00.000Z', recent: [{ path: 'x y.md', at: '2026-10-24T18:00:00.000Z' }] },
    },
  }
  const wired = { list, answers: { get_view_link: { url: 'http://10.8.0.1:27200/go?v=docs&n=wiki%2Fa.md&s=sig' } }, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } } as Parameters<typeof wire>[1]
  const calls = wire(on, wired)
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'powershell') {
      launched.push(e.argv)
    }

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  const drawn = nodesOf(await ui.drawn())
  // Obsidian's mark in a local vault's head: a key that triggers no hover group, with the hidden member of the
  // legend's "open-obsidian" group under it.
  expect(drawn.some(n => keyOf(n) === 'icon-obsidian-notes')).toBe(true)
  expect(drawn.find(n => keyOf(n) === 'icon-obsidian-notes')?.hover).toBeUndefined()
  expect(drawn.find(n => keyOf(n) === 'lit-obsidian-notes')?.hover).toEqual({ scope: 'open-obsidian', display: 'flex' })
  const column = nodesOf(drawn.find(n => keyOf(n) === 'stamp-docs') as never)
  expect(column.some(n => n.type === 'Text' && textOf(n) === 'Dernière mise à jour :')).toBe(true)
  expect(column.some(n => n.type === 'Text' && /^\d{2}\/\d{2}\/2026 {2}\d{2}:\d{2}$/.test(textOf(n)))).toBe(true)
  // The last files, newest first, under the date: keys, dim.
  const notes = column.filter(n => n.type === 'Button' && /^note-/.test(keyOf(n) ?? ''))
  expect(notes.map(n => n.props?.label)).toEqual(['wiki/a.md', 'b.md'])
  expect(notes.every(n => n.props?.plain === true && n.props?.dimColor === true)).toBe(true)
  // A remote one's note: through the view agent's link, handed to the default browser — not Claude's pane.
  await ui.press({ key: 'note-0-docs' })
  expect(calls.find(c => c.tool === 'get_view_link')?.args).toEqual({ vault: 'docs', note: 'wiki/a.md' })
  expect(calls.some(c => c.tool === 'preview_start')).toBe(false)
  expect(launched.at(-1)?.[0]).toBe('rundll32')
  expect(launched.at(-1)?.[2]).toBe('http://10.8.0.1:27200/go?v=docs&n=wiki%2Fa.md&s=sig')
  // The frame stays as it is: nothing turns over.
  expect(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'sec-docs')?.props?.borderColor).toBe('inactive')
  // A local one's note: Obsidian at that file, the address handed over whole.
  await ui.press({ key: 'note-0-notes' })
  expect(launched.at(-1)?.[0]).toBe('rundll32')
  expect(launched.at(-1)?.[2]).toBe('obsidian://open?vault=Notes&file=x%20y.md')
  await ui.unmount()
})

// The session runs on another machine than the person's screen (Claude Desktop over SSH, or a Linux with no
// display): nothing is launched there — xdg-open would look for a browser nobody sees.
const GO_NOTE = 'http://10.8.0.1:27200/go?v=docs&n=wiki%2Fa.md&s=sig'
const FAR_LIST = {
  ...LIST,
  vaults: [...LIST.vaults.filter(v => v.name !== 'notes'), { name: 'notes', type: 'local', online: true, path: '/srv/vaults/Notes' }],
  vaultActivity: {
    docs: { lastWriteAt: '2026-12-02T10:00:00.000Z', recent: [{ path: 'wiki/a.md', at: '2026-12-02T10:00:00.000Z' }] },
    notes: { lastWriteAt: '2026-12-02T09:00:00.000Z', recent: [{ path: 'x.md', at: '2026-12-02T09:00:00.000Z' }] },
  },
}
function farWire(on: On, env: Record<string, string>, copy: { isCopied: boolean }, launchExit = 3) {
  const launched: (readonly string[])[] = []
  const copied: string[] = []
  const toasts: string[] = []
  const calls = wire(on, { list: FAR_LIST, answers: { get_view_link: { url: GO_NOTE } }, env, toasts } as Parameters<typeof wire>[1])
  on('process.run', (_, e) => {
    launched.push(e.argv)

    const stderr = launchExit === 0 ? '' : '/usr/bin/xdg-open: no method available'

    return { value: { exitCode: launchExit, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.info', () => ({ value: { transcriptPath: '/tmp/far/transcript.jsonl', platform: 'linux' as const, isHosted: false } }))
  on('ui.copy', (_, e) => {
    copied.push(e.text)

    return { value: copy.isCopied ? { isCopied: true as const } : { isCopied: false as const, reason: 'no-clipboard' as const } }
  })

  return { launched, copied, toasts, calls }
}
const isLauncher = (argv: readonly string[]) => ['open', 'xdg-open', 'rundll32', 'cmd'].includes(argv[0] ?? '')

test('over SSH, a remote note\'s link goes to the clipboard of the app the person looks at, with a toast — no xdg-open on the server', async ($, on) => {
  const far = farWire(on, { SSH_CONNECTION: '10.8.0.10 62461 10.8.0.3 22', DISPLAY: ':0' }, { isCopied: true })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'note-0-docs' })
  expect(far.calls.find(c => c.tool === 'get_view_link')?.args).toEqual({ vault: 'docs', note: 'wiki/a.md' })
  expect(far.launched.filter(isLauncher)).toEqual([])
  expect(far.copied).toEqual([GO_NOTE])
  expect(far.toasts).toContain('Lien copié : colle-le dans ton navigateur')
  expect(await ui.find({ type: 'Text', text: /xdg-open/ })).toBeFalsy()
  await ui.unmount()
})

test('on a Linux with no display, a link the app cannot take is written out whole to copy; a local vault\'s note says Obsidian cannot open from here', async ($, on) => {
  const far = farWire(on, {}, { isCopied: false })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'note-0-docs' })
  expect(far.launched.filter(isLauncher)).toEqual([])
  const said = await ui.find({ type: 'Text', text: /autre machine que ton écran.*Copie-le dans ton navigateur/ })
  expect(said).toBeTruthy()
  expect(textOf(said as never)).toContain(GO_NOTE)
  await ui.press({ key: 'note-0-notes' })
  expect(far.launched.filter(isLauncher)).toEqual([])
  expect(await ui.find({ type: 'Text', text: /Obsidian ne peut pas être ouvert d'ici \(Notes\)/ })).toBeTruthy()
  await ui.unmount()
})

const SSH = { SSH_CONNECTION: '10.8.0.10 62461 10.8.0.3 22' }
function browseWire(on: On, browse: { server: string; answer: (tool: string, args: Record<string, unknown>) => unknown }, connect?: string) {
  const copied: string[] = []
  const toasts: string[] = []
  const calls = wire(on, { list: FAR_LIST, answers: { get_view_link: { url: GO_NOTE } }, env: SSH, toasts, browse })
  const launched = launches(on)
  on('session.info', () => ({ value: { platform: 'linux', isHosted: false } }))
  on('ui.copy', (_, e) => {
    copied.push(e.text)

    return { value: { isCopied: true } }
  })
  on('mcp.connect', (_, e) => ({
    value: e.server === 'browse' && connect ? { isConnected: true, server: connect } : { isConnected: false, reason: 'unknown', message: 'no such server' },
  }))

  return { calls, copied, toasts, launched }
}

test('over SSH with browse, a remote note opens in a new tab of the person\'s Chrome, kept open; nothing copied, nothing launched', async ($, on) => {
  const far = browseWire(on, { server: 'browse', answer: tool => (tool === 'tabs' ? { tab: 41, url: GO_NOTE } : { ok: true }) })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'note-0-docs' })
  const toBrowse = far.calls.filter(c => c.server === 'browse')
  expect(toBrowse.map(c => [c.tool, c.args])).toEqual([
    ['tabs', { action: 'new', url: GO_NOTE, keepOpen: true }],
  ])
  expect(far.copied).toEqual([])
  expect(far.launched.filter(isLauncher)).toEqual([])
  expect(far.toasts).toContain('Ouvert dans Chrome (nouvel onglet en arrière-plan)')
  await ui.unmount()
})

test('over SSH, a tab browse refuses to open falls back to the clipboard', async ($, on) => {
  const far = browseWire(on, { server: 'browse', answer: () => new Error('no browser connected') })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'note-0-docs' })
  expect(far.calls.filter(c => c.server === 'browse').map(c => c.tool)).toEqual(['tabs'])
  expect(far.copied).toEqual([GO_NOTE])
  expect(far.toasts).toContain('Lien copié : colle-le dans ton navigateur')
  await ui.unmount()
})

test('over SSH, browse not started in the session is connected first and called under the name it is given', async ($, on) => {
  const far = browseWire(on, { server: 'plugin:x:browse', answer: tool => (tool === 'tabs' ? { tab: 'n1' } : { ok: true }) }, 'plugin:x:browse')
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'note-0-docs' })
  expect(far.calls.filter(c => c.server === 'plugin:x:browse').map(c => [c.tool, c.args.url])).toEqual([['tabs', GO_NOTE]])
  expect(far.copied).toEqual([])
  await ui.unmount()
})

test('a Linux with a display, and no SSH, still hands the link to xdg-open', async ($, on) => {
  const far = farWire(on, { DISPLAY: ':0' }, { isCopied: true }, 0)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  await ui.press({ key: 'note-0-docs' })
  expect(far.copied).toEqual([])
  expect(far.launched.filter(isLauncher).at(-1)).toEqual(['open', GO_NOTE])
  await ui.unmount()
})

test('over SSH, ✳ with no app browser in the session hands the address over as 🌐 does, instead of an inner-browser error', async ($, on) => {
  const calls = wire(on, {
    list: WITH_EXTRA,
    answers: { list_files: { files: ['Welcome.md'] }, get_view_link: { url: GO } },
    refuse: 'preview_start',
    refuseText: 'server not found',
    env: { SSH_CONNECTION: '10.8.0.10 62461 10.8.0.3 22' },
  })
  const launched = launches(on)
  const copied: string[] = []
  on('session.info', () => ({ value: { platform: 'linux', isHosted: false } }))
  on('ui.copy', (_, e) => {
    copied.push(e.text)

    return { value: { isCopied: true } }
  })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'ui-extra' })
  expect(calls.some(c => c.tool === 'preview_start')).toBe(true)
  expect(copied).toEqual([GO])
  expect(launched.filter(isLauncher)).toEqual([])
  expect(await ui.find({ type: 'Text', text: /Navigateur interne/ })).toBeFalsy()
  await ui.unmount()
})

test('a UI described with a range of ports (UI https://host:3001-3007) opens on its first port', async ($, on) => {
  const list = {
    ...WITH_EXTRA,
    vaults: LIST.vaults.map(v => (v.name === 'extra' ? { ...v, description: 'Conteneur (UI https://10.8.0.1:3001-3007), fichiers : x' } : v)),
  }
  wire(on, { list, refuse: 'get_view_link', refuseText: 'Unknown tool: get_view_link', env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  const launched = launches(on)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'web-extra' })
  expect(launched).toEqual([['rundll32', 'url.dll,FileProtocolHandler', 'https://10.8.0.1:3001/']])
  await ui.unmount()
})

test('backup files (.bak, .bak-<date>…) are left out of a tile\'s last files; the date of the last write stays', async ($, on) => {
  const list = {
    ...LIST,
    vaultActivity: {
      docs: {
        lastWriteAt: '2026-12-02T10:00:00.000Z',
        recent: [
          { path: 'CLAUDE.md.bak-2026-12-02-avant-allegement', at: '2026-12-02T10:00:00.000Z' },
          { path: 'wiki/a.md', at: '2026-12-02T09:59:00.000Z' },
          { path: 'notes/old.bak', at: '2026-12-02T09:58:00.000Z' },
          { path: 'wiki/bakery.md', at: '2026-12-02T09:57:00.000Z' },
          { path: 'backup.bak.d/keep.md', at: '2026-12-02T09:56:00.000Z' },
        ],
      },
    },
  }
  wire(on, { list, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openClosed(ui)
  const column = nodesOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'stamp-docs') as never)
  const labels = column.filter(n => n.type === 'Button' && /^note-/.test(keyOf(n) ?? '')).map(n => n.props?.label)
  expect(labels).toEqual(['wiki/a.md', 'wiki/bakery.md', 'backup.bak.d/keep.md'])
  expect(column.some(n => n.type === 'Text' && /^\d{2}\/\d{2}\/2026 {2}\d{2}:\d{2}$/.test(textOf(n)))).toBe(true)
  await ui.unmount()
})

test('a path wider than the tile\'s inside is cut to it between graphemes, "…" closing it; one that just fits is whole; a cut one opens the whole path', async ($, on) => {
  // The tile's inside is 65 cells: a path of 78.
  const long = `wiki/${'a'.repeat(70)}.md`
  const exact = `${'a'.repeat(62)}.md`
  const astral = `${'𝒜'.repeat(70)}.md`
  // 62 cells, then a woman astronaut (two emoji joined by a ZWJ, four cells): the cut falls inside her.
  const joined = `${'a'.repeat(62)}👩‍🚀.md`
  const list = {
    ...LIST,
    vaultActivity: {
      docs: {
        lastWriteAt: '2026-10-24T20:21:00.000Z',
        recent: [
          { path: long, at: '2026-10-24T20:21:00.000Z' },
          { path: exact, at: '2026-10-24T19:21:00.000Z' },
          { path: astral, at: '2026-10-24T18:21:00.000Z' },
          { path: joined, at: '2026-10-24T17:21:00.000Z' },
        ],
      },
    },
  }
  const calls = wire(on, { list })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  const label = (key: string) => nodes.find(n => keyOf(n) === key)?.props?.label as string
  // The body is 65 wide, the tile's inside: a 78-cell path becomes 64 graphemes and "…".
  expect(nodes.find(n => keyOf(n) === 'stamp-docs')?.props?.width).toBe(65)
  const cut = label('note-0-docs')
  expect(cut.endsWith('…')).toBe(true)
  expect([...cut].length).toBe(65)
  expect(long.startsWith(cut.slice(0, -1))).toBe(true)
  // A path of exactly 65 cells is given whole.
  expect(label('note-1-docs')).toBe(exact)
  // Cut between graphemes: no half of a surrogate pair is left at the cut.
  const cutAstral = label('note-2-docs')
  expect(cutAstral.endsWith('…')).toBe(true)
  expect(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(cutAstral)).toBe(false)
  expect(astral.startsWith(cutAstral.slice(0, -1))).toBe(true)
  // 64 whole 𝒜 (one cell each) and the "…": nothing else between.
  expect(/^𝒜{64}…$/u.test(cutAstral)).toBe(true)
  // A joined emoji is dropped whole, never cut to its first half and a dangling joiner.
  expect(label('note-3-docs')).toBe(`${'a'.repeat(62)}…`)
  // A cut path's key opens the WHOLE path, not the cut one.
  await ui.press({ key: 'note-0-docs' })
  expect(calls.find(c => c.tool === 'get_view_link')?.args).toEqual({ vault: 'docs', note: long })
  await ui.unmount()
})

test('a pane narrower than the least tile width still gets a tile as wide as the pane, its files column inside it', async ($, on) => {
  const list = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, also: ['docs'] },
    vaultActivity: { docs: { lastWriteAt: '2026-10-24T20:21:00.000Z', recent: [{ path: 'wiki/un-dossier/une-note.md', at: '2026-10-24T20:21:00.000Z' }] } },
  }
  wire(on, { list })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 20 }, surface: 'desktop' })
  const nodes = nodesOf(await ui.drawn())
  expect(nodes.find(n => keyOf(n) === 'sec-docs')?.props?.width).toBe(20)
  expect(nodes.some(n => keyOf(n) === 'rights-sec-docs')).toBe(true)
  // The body: 20 less the frame and padding (4); the path cut to 16.
  expect(nodes.find(n => keyOf(n) === 'stamp-docs')?.props?.width).toBe(16)
  const cut = nodes.find(n => keyOf(n) === 'note-0-docs')?.props?.label as string
  expect([...cut].length).toBe(16)
  expect(cut.endsWith('…')).toBe(true)
  await ui.unmount()
})

test('before its first write through the router, a tile says so and lists no file', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const column = nodesOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'stamp-docs') as never)
  expect(column.some(n => n.type === 'Text' && textOf(n) === 'aucune via le router')).toBe(true)
  expect(column.some(n => /^note-/.test(keyOf(n) ?? ''))).toBe(false)
  await ui.unmount()
})

test("a recent file the router gives no link to says so, opens nothing; with the browser off, it is named, not linked — Claude's pane alone opens no note", async ($, on) => {
  const list = {
    ...LIST,
    vaultActivity: { docs: { lastWriteAt: '2026-10-24T20:21:00.000Z', recent: [{ path: 'a.md', at: '2026-10-24T20:21:00.000Z' }] } },
  }
  const calls = wire(on, { list, refuse: 'get_view_link', refuseText: 'no view agent' })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'note-0-docs' })
  expect(calls.some(c => c.tool === 'preview_start')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /^Pas de lien vers a\.md : no view agent$/ })).toBeTruthy()
  // The default browser off (Claude's pane still on): the file is named, with no key.
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-open' })
  await ui.press({ key: 'open-browser-off' })
  await ui.press({ key: 'nav-vaults' })
  expect(await ui.find({ type: 'Button', key: 'note-0-docs' })).toBeFalsy()
  const column = nodesOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'stamp-docs') as never)
  expect(column.some(n => n.type === 'Text' && textOf(n) === 'a.md')).toBe(true)
  await ui.unmount()
})

test("the wide menu draws its keys as tabs on a shelf: round frames cut short of their bottom on the rule, every tab two rows, the one in sight told by its key alone — bold, in the router's purple", async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  const tabKeys = ['vaults', 'add', 'config'] as const
  const labels = { vaults: 'Vaults en cours', add: 'Ajouter un vault', config: 'Configuration' }
  const tabOf = (tree: unknown, key: string) => nodesOf(tree).find(n => keyOf(n) === key)
  // The tabs, with the one in sight open and the others closed, in a menu copy under `prefix`.
  // `inSight` 'admin': the console shows, no tab is open and the gear is held down.
  const shelf = (tree: unknown, prefix: string, inSight: (typeof tabKeys)[number] | 'admin', surface: 'terminal' | 'desktop') => {
    const gearBox = nodesOf(tree).find(n => keyOf(n) === `icon-${prefix}nav-admin`)
    if (gearBox) {
      // Held down: the mark in the router's purple, on no grey ground; grey otherwise.
      expect(gearBox.props?.backgroundColor).toBeUndefined()
      expect(String(nodesOf(gearBox as never).find(n => n.type === 'Svg')?.props?.source).includes('#6040b0')).toBe(inSight === 'admin')
    } else {
      // The terminal: the glyph key, lit while held down, dim otherwise.
      expect(nodesOf(tree).find(n => keyOf(n) === `${prefix}nav-admin`)?.props?.dimColor).toBe(inSight !== 'admin')
    }
    for (const id of tabKeys) {
      const tab = tabOf(tree, `${prefix}navtab-${id}`) as Drawn & { children?: Drawn[] }
      const isOpen = id === inSight
      // A cut: two rows of the frame for every tab, open or closed — the open one's sides end on
      // the rule too (three rows drew two stubs under it on the desktop, v0.117.3).
      expect(tab?.props).toMatchObject({ height: 2, overflow: 'hidden', flexShrink: 0, flexDirection: 'column' })
      // A round frame in the tiles' colour (as plain to see as theirs, never dim), no ground of its
      // own, the key then a row of blanks as wide as the terminal draws the key, a padding row
      // under them: its bottom edge well past the cut on every surface.
      const frame = (tab.children ?? [])[0] as Drawn & { children?: Drawn[] }
      expect(frame?.props).toMatchObject({ borderStyle: 'round', borderColor: 'inactive', flexDirection: 'column', paddingBottom: 1, flexShrink: 0, minHeight: 5 })
      expect(frame?.props?.borderDimColor).toBeUndefined()
      expect(frame?.props?.backgroundColor).toBeUndefined()
      const parts = (frame.children ?? []).filter((c): c is Drawn => !!c && typeof c === 'object')
      // The key in sight: no pill, a bold text in the router's purple as wide as the tab; the others dim labels.
      // On the desktop, which draws a Button's label in its own colour, the open key is a Box holding a card:
      // a Button holding a Box holding the purple text.
      expect(parts.map(c => c.type)).toEqual([isOpen && surface === 'desktop' ? 'Box' : 'Button', 'Text'])
      const key = parts[0] as Drawn
      if (isOpen) {
        const text = nodesOf(key as never).find(n => n.type === 'Text')
        expect(text?.props).toMatchObject({ weight: 'bold', color: '#6040b0' })
        expect(textOf(text!)).toBe(`  ${labels[id]}  `)
        const button = nodesOf(key as never).find(n => n.type === 'Button')
        expect(keyOf(button!)).toBe(`${prefix}nav-${id}`)
        expect(button?.props?.variant).toBeUndefined()
        expect(button?.props?.plain).toBe(true)
        if (surface === 'desktop') {
          expect(keyOf(key)).toBe(`${prefix}navopen-${id}`)
          // A card: the one Button holds a Box holding the purple text, its label the name; nothing laid
          // over the text (a blank Button clipped to it showed the desktop's ellipsis as a ".").
          expect(childrenOf(key).map(c => c.type)).toEqual(['Button'])
          expect(button?.props?.label).toBe(labels[id])
          expect(childrenOf(button).map(c => c.type)).toEqual(['Box'])
          expect(textOf(nodesOf(button as never).find(n => n.type === "Text")!)).toBe(`  ${labels[id]}  `)
          expect(nodesOf(key as never).some(n => n.props?.position === 'absolute')).toBe(false)
        } else {
          expect(keyOf(key)).toBe(`${prefix}nav-${id}`)
        }
      } else {
        expect(keyOf(key)).toBe(`${prefix}nav-${id}`)
        expect(key.props).toMatchObject({ label: labels[id], plain: true, dimColor: true })
      }
      expect(textOf(parts[1] as Drawn)).toBe(' '.repeat([...labels[id]].length + 4))
      // Nothing of v0.116.1's covers is left.
      expect(nodesOf(tab as never).some(n => n.type === 'Text' && /[╯╰│]/.test(textOf(n)))).toBe(false)
    }
    // The one in sight is the one whose key is the purple bold text; none while the console shows.
    const open = tabKeys.filter(id => nodesOf(tabOf(tree, `${prefix}navtab-${id}`) as never).some(n => n.type === 'Text' && n.props?.color === '#6040b0'))
    expect(open).toEqual(inSight === 'admin' ? [] : [inSight])
  }
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 120 }, surface })
    const tree = await ui.drawn()
    shelf(tree, '', 'vaults', surface)
    // Every key of the tree is its own: no two nodes share one.
    const keys = nodesOf(tree).map(n => keyOf(n)).filter((k): k is string => !!k)
    expect(keys.length).toBe(new Set(keys).size)
    // The rule: a Box's top border on the fourth row (under the workspace's line and the tabs), its sides and corners a cell past the pane's
    // edges and its lower row cut, drawn first in the menu; every tab ends on it, nothing paints over it.
    const nav = tabOf(tree, 'nav') as Drawn & { children?: Drawn[] }
    expect(nav.props?.paddingBottom).toBeUndefined()
    const first = (nav.children ?? [])[0] as Drawn & { children?: Drawn[] }
    expect(keyOf(first)).toBe('nav-rule')
    expect(first.props).toMatchObject({ position: 'absolute', top: 3, left: 0, right: 0, height: 1, overflow: 'hidden' })
    const line = (first.children ?? [])[0] as Drawn
    expect(line?.props).toMatchObject({ position: 'absolute', top: 0, left: -1, right: -1, height: 2, borderStyle: 'single', borderColor: 'inactive' })
    expect(line?.props?.borderDimColor).toBeUndefined()
    expect(nodesOf(nav as never).some(n => n.type === 'Text' && /^─+$/.test(textOf(n)))).toBe(false)
    // The tabs hang from the row's top, every one two rows tall; the right-hand group stands two
    // rows tall too, level with the tabs. Above them, the workspace's line: "Workspace :" and its name.
    const row = (nav.children ?? [])[1] as Drawn & { children?: Drawn[] }
    expect(row.props?.alignItems).toBe('flex-start')
    expect(tabOf(tree, 'nav-end')?.props?.height).toBe(2)
    const workspace = tabOf(tree, 'nav-workspace')
    expect(workspace?.props?.height).toBe(1)
    expect(nodesOf(workspace as never).filter(n => n.type === 'Text').map(n => textOf(n))).toEqual(['Workspace :', ''])
    if (surface === 'desktop') {
      // The router's mark as tall as the workspace's line and the tabs together: three rows.
      const brandBox = tabOf(tree, 'nav-brand')
      expect(brandBox?.props).toMatchObject({ height: 3, alignItems: 'center' })
      expect(nodesOf(brandBox as never).find(m => m.type === 'Svg')?.props).toMatchObject({ width: 44, height: 44 })
    }
    // The opening follows the view through the three keys.
    await ui.press({ key: 'nav-add' })
    shelf(await ui.drawn(), '', 'add', surface)
    await ui.press({ key: 'nav-admin' })
    shelf(await ui.drawn(), '', 'admin', surface)
    // Back to Vaults: the view is the session's, kept from one mount to the next.
    await ui.press({ key: 'nav-vaults' })
    shelf(await ui.drawn(), '', 'vaults', surface)
    await ui.unmount()
  }
  // The pinned copy draws the same tabs, with the same opening, and its keys switch the view too.
  const down = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 120, scroll: { offset: 7, bodyRows: 20 } }, surface: 'desktop' })
  const bar = tabOf(await down.drawn(), 'sticky-bar')
  shelf(bar, 'sticky-', 'vaults', 'desktop')
  expect(tabOf(bar, 'sticky-nav-rule')).toBeTruthy()
  await down.press({ key: 'sticky-nav-admin' })
  shelf(tabOf(await down.drawn(), 'sticky-bar'), 'sticky-', 'admin', 'desktop')
  await down.press({ key: 'sticky-nav-vaults' })
  shelf(tabOf(await down.drawn(), 'sticky-bar'), 'sticky-', 'vaults', 'desktop')
  await down.unmount()
  // Folded into "☰" (34 columns, French), no tab: the keys as before, the rule a row of "─" in the flow.
  const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34 }, surface: 'desktop' })
  const folded = await narrow.drawn()
  expect(nodesOf(folded).some(n => (keyOf(n) ?? '').startsWith('navtab-'))).toBe(false)
  expect(tabOf(folded, 'nav-rule')).toBeFalsy()
  expect(tabOf(folded, 'nav-burger')).toBeTruthy()
  expect(nodesOf(tabOf(folded, 'nav') as never).some(n => n.type === 'Text' && /^─+$/.test(textOf(n)))).toBe(true)
  await narrow.unmount()
  // Folded AND scrolled: the pinned copy is the folded menu too — "☰" and the view in sight, no tab;
  // its list unfolds inside the copy, and its keys switch the view.
  const foldedDown = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34, scroll: { offset: 7, bodyRows: 20 } }, surface: 'desktop' })
  const pinned = tabOf(await foldedDown.drawn(), 'sticky-bar')
  expect(pinned).toBeTruthy()
  expect(nodesOf(pinned as never).some(n => (keyOf(n) ?? '').startsWith('sticky-navtab-'))).toBe(false)
  expect(tabOf(pinned, 'sticky-nav-burger')?.props?.label).toBe('☰ Vaults en cours')
  expect(tabOf(pinned, 'sticky-nav-list')).toBeFalsy()
  await foldedDown.press({ key: 'sticky-nav-burger' })
  const unfolded = tabOf(await foldedDown.drawn(), 'sticky-bar')
  expect(nodesOf(unfolded as never).map(n => keyOf(n) ?? '').filter(k => /^sticky-navrow-/.test(k))).toEqual(['sticky-navrow-vaults', 'sticky-navrow-add', 'sticky-navrow-config'])
  await foldedDown.press({ key: 'sticky-nav-config' })
  expect(tabOf(tabOf(await foldedDown.drawn(), 'sticky-bar'), 'sticky-nav-burger')?.props?.label).toBe('☰ Configuration')
  await foldedDown.unmount()
})

test('the menu keeps its shape when the router answers: the third key\'s room is counted from the first drawing; the version and the badge go to the footer', async ($, on) => {
  wire(on, { list: LIST })
  // A version behind the installed one: once read, the version and the update badge stand in the footer.
  versions(on, '0.107.0', '0.108.0')
  const shape = (tree: unknown) => {
    const menu = nodesOf(tree).find(n => keyOf(n) === 'nav')
    const footer = nodesOf(tree).find(n => keyOf(n) === 'pane-footer')

    return {
      burger: nodesOf(menu as never).some(n => keyOf(n) === 'nav-burger'),
      tabs: nodesOf(menu as never).filter(n => (keyOf(n) ?? '').startsWith('navtab-')).map(n => keyOf(n)),
      badge: nodesOf(footer as never).some(n => keyOf(n) === 'update-badge'),
      version: nodesOf(footer as never).some(n => n.type === 'Text' && /^v\d/.test(textOf(n))),
      inMenu: nodesOf(menu as never).some(n => keyOf(n) === 'update-badge' || keyOf(n) === 'github' || (n.type === 'Text' && /^v\d/.test(textOf(n)))),
    }
  }
  // Before the router is read: no "+ Ajouter un vault" — a 69-column terminal pane would hold
  // the two long tabs drawn, yet it takes the compact form, as it will once the third is there
  // (70 cells, as the terminal counts them: three tabs and the gear, with their gaps); a
  // 34-column one would hold the two short keys of the bar, yet it folds (the bar needs 35).
  // (One pane per surface at a time: the terminal's compact one, then the desktop's folded and wide ones.)
  const compact = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 69 }, surface: 'terminal' })
  expect(shape(await compact.drawn())).toEqual({ burger: false, tabs: ['navtab-vaults', 'navtab-config'], badge: false, version: false, inMenu: false })
  expect(menuFormOf(await compact.drawn())).toBe('compact')
  const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34 }, surface: 'desktop' })
  expect(shape(await narrow.drawn())).toEqual({ burger: true, tabs: [], badge: false, version: false, inMenu: false })
  await narrow.unmount()
  const wide = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(shape(await wide.drawn())).toEqual({ burger: false, tabs: ['navtab-vaults', 'navtab-config'], badge: false, version: false, inMenu: false })
  // Read: the same panes, drawn again with the third key, keep their shape; the version and the badge are in the footer.
  await begin($)
  await eventually(() => wide.find({ type: 'Button', key: 'update-badge' }))
  expect(shape(await compact.drawn())).toEqual({ burger: false, tabs: ['navtab-vaults', 'navtab-add', 'navtab-config'], badge: true, version: true, inMenu: false })
  expect(menuFormOf(await compact.drawn())).toBe('compact')
  expect(shape(await wide.drawn())).toEqual({ burger: false, tabs: ['navtab-vaults', 'navtab-add', 'navtab-config'], badge: true, version: true, inMenu: false })
  await compact.unmount()
  await wide.unmount()
  const folded = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34 }, surface: 'desktop' })
  expect(shape(await folded.drawn())).toEqual({ burger: true, tabs: [], badge: true, version: true, inMenu: false })
  await folded.press({ key: 'nav-burger' })
  expect(await folded.find({ type: 'Button', key: 'nav-add' })).toBeTruthy()
  await folded.unmount()
  // The wide form's thresholds themselves, French, with three tabs: the terminal leaves it at 69
  // and spreads at 70; the desktop (its mark six cells, three rows tall; its gear three) at 76 and 77.
  // Every boundary of the four forms, both languages, is the next test's.
  for (const [surface, columns, isFolded] of [['terminal', 69, true], ['terminal', 70, false], ['desktop', 76, true], ['desktop', 77, false]] as const) {
    const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns }, surface })
    expect(menuFormOf(await pane.drawn())).toBe(isFolded ? 'compact' : 'wide')
    await pane.unmount()
  }
})

// The form the menu takes, read off its drawing: "☰" (folded); the bar's row
// (bar); framed tabs with the gear up on the workspace's line (compact) or at
// the tabs' right (wide).
function menuFormOf(tree: unknown, prefix = ''): 'wide' | 'compact' | 'bar' | 'folded' | 'none' {
  const menu = nodesOf(nodesOf(tree).find(n => keyOf(n) === `${prefix}nav`) as never)
  const has = (key: string) => menu.some(n => keyOf(n) === key)
  if (has(`${prefix}nav-burger`)) {
    return 'folded'
  }
  if (has(`${prefix}nav-bar`)) {
    return 'bar'
  }
  const gearUp = nodesOf(menu.find(n => keyOf(n) === `${prefix}nav-workspace`) as never).some(n => keyOf(n) === `${prefix}nav-end`)
  const tabs = menu.some(n => (keyOf(n) ?? '').startsWith(`${prefix}navtab-`))

  return tabs ? (gearUp ? 'compact' : 'wide') : 'none'
}

// The two languages' menu names, the English ones as locales/en.json has them. The mod's test
// runtime cannot load a .json file, so they are written here — and tests/mod-locales.test.mjs
// holds every entry of this object to locales/en.json, so an edit there turns that suite red
// until this copy follows (it also holds the French file to the compiled one).
const MENU_EN = {
  'nav.vaults': 'Current vaults',
  'nav.add': 'Add a vault',
  'nav.config': 'Configuration',
  'nav.admin': 'Administration',
  'nav.workspace': 'Workspace:',
  'nav.vaultsShort': 'Vaults',
  'nav.addShort': 'Add',
  'nav.configShort': 'Settings',
}
// Each form's first width, as the terminal counts cells: wide = the long names in "[ ]" (4) and a
// frame (2), gaps of 2, the gear (2) — the desktop adds its mark (6) and a cell to the gear; compact =
// the short names in "[ ]" and a frame, gaps of 1 (S + 20); bar = the short names and four blanks,
// gaps of 1 (S + 14). Below the bar's, folded. The desktop draws no bar: in the bar's widths it draws
// the compact form tight (one blank each side of a label, a tab then as wide as a bar key).
const MENU_THRESHOLDS = {
  fr: { wide: { terminal: 70, desktop: 77 }, compact: 41, bar: 35 },
  en: { wide: { terminal: 64, desktop: 71 }, compact: 37, bar: 31 },
} as const

for (const lang of ['fr', 'en'] as const) {
  test(`the menu's four forms are chosen by width alone (${lang}): each boundary, at its first width and one under, on the terminal and the desktop, the same before and after the router answers`, async ($, on) => {
    const state: { list: unknown; held?: Promise<void>; env?: Record<string, string> } = { list: LIST, env: lang === 'en' ? { OBSIDIAN_ROUTER_LANG: 'en' } : {} }
    let release: () => void = () => {}
    state.held = new Promise<void>(resolve => {
      release = resolve
    })
    wire(on, state)
    if (lang === 'en') {
      on('fs.read', (_, e) => {
        if (/locales[\\/]en\.json$/.test(e.path)) {
          return { value: JSON.stringify(MENU_EN) }
        }
        throw new Error(`no such file: ${e.path}`)
      })
      on('fs.list', () => ({
        value: [
          { name: 'en.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false },
          { name: 'fr.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false },
        ],
      }))
    }
    const th = MENU_THRESHOLDS[lang]
    const cases: { surface: 'terminal' | 'desktop'; columns: number; form: 'wide' | 'compact' | 'bar' | 'folded'; pad?: number }[] = []
    for (const surface of ['terminal', 'desktop'] as const) {
      const narrow = surface === 'terminal' ? { form: 'bar' as const, pad: 2 } : { form: 'compact' as const, pad: 1 }
      cases.push(
        { surface, columns: th.wide[surface], form: 'wide' },
        { surface, columns: th.wide[surface] - 1, form: 'compact', pad: 2 },
        { surface, columns: th.compact, form: 'compact', pad: 2 },
        { surface, columns: th.compact - 1, ...narrow },
        { surface, columns: th.bar, ...narrow },
        { surface, columns: th.bar - 1, form: 'folded' },
      )
    }
    // The language is read at the start; the router's list is held, so the panes are drawn without it.
    // One pane per surface at a time: each width mounted, read and unmounted in turn.
    await $.session.start(START)
    const shortVaults = lang === 'fr' ? 'Vaults' : MENU_EN['nav.vaultsShort']
    const longVaults = lang === 'fr' ? 'Vaults en cours' : MENU_EN['nav.vaults']
    const read = async (isRead: boolean) => {
      const out: string[] = []
      for (const c of cases) {
        const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: c.columns }, surface: c.surface })
        out.push(menuFormOf(await pane.drawn()))
        // The labels are the language's: the short ones in the compact forms, the long one on "☰";
        // the third key there once the router is read, not before.
        if (c.pad) {
          expect(await pane.find({ type: 'Text', text: new RegExp(`^ {${c.pad}}${shortVaults} {${c.pad}}$`) })).toBeTruthy()
          expect(!!(await pane.find({ type: 'Button', key: 'nav-add' }))).toBe(isRead)
        }
        if (c.form === 'folded') {
          expect((await pane.find({ type: 'Button', key: 'nav-burger' }))?.props?.label).toBe(`☰ ${longVaults}`)
        }
        await pane.unmount()
      }
      return out
    }
    expect(await read(false)).toEqual(cases.map(c => c.form))
    // Panes kept across the answer, at the bar's first width: drawn again with "Ajouter"/"Add", each keeps its form.
    const kept = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: th.bar }, surface: 'terminal' })
    const keptDesktop = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: th.bar }, surface: 'desktop' })
    expect(menuFormOf(await kept.drawn())).toBe('bar')
    expect(menuFormOf(await keptDesktop.drawn())).toBe('compact')
    release()
    await $.command.run({ command: 'vaults', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
    expect(await eventually(() => kept.find({ type: 'Button', key: 'nav-add' }))).toBeTruthy()
    expect(await eventually(() => keptDesktop.find({ type: 'Button', key: 'nav-add' }))).toBeTruthy()
    expect(menuFormOf(await kept.drawn())).toBe('bar')
    expect(menuFormOf(await keptDesktop.drawn())).toBe('compact')
    await kept.unmount()
    await keptDesktop.unmount()
    // Read: every width keeps its form.
    expect(await read(true)).toEqual(cases.map(c => c.form))
  })
}

// The menu's key in sight: the texts drawn bold in the router's purple (one, or none in the console).
const inSightOf = (menu: unknown) =>
  nodesOf(menu)
    .filter(n => n.type === 'Text' && n.props?.color === '#6040b0' && n.props?.weight === 'bold')
    .map(textOf)

test('the compact menu: the short names in framed tabs, gaps of one, the gear up at the right end of the workspace\'s line, no mark; its keys switch the view, the pinned copy\'s too', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 41 }, surface })
    const tree = await ui.drawn()
    expect(menuFormOf(tree)).toBe('compact')
    const nodes = nodesOf(tree)
    const menu = nodes.find(n => keyOf(n) === 'nav')
    // The three tabs, framed and cut as the wide ones, with the short names; a gap of one between them.
    expect(nodes.find(n => keyOf(n) === 'nav-tabs')?.props?.gap).toBe(1)
    expect(childrenOf(nodes.find(n => keyOf(n) === 'nav-tabs')).map(keyOf)).toEqual(['navtab-vaults', 'navtab-add', 'navtab-config'])
    for (const id of ['vaults', 'add', 'config']) {
      const tab = nodes.find(n => keyOf(n) === `navtab-${id}`)
      expect(tab?.props).toMatchObject({ height: 2, overflow: 'hidden', flexShrink: 0 })
      expect(childrenOf(tab)[0]?.props).toMatchObject({ borderStyle: 'round', borderColor: 'inactive' })
    }
    expect(nodes.find(n => keyOf(n) === 'nav-add')?.props).toMatchObject({ label: 'Ajouter', plain: true, dimColor: true })
    expect(nodes.find(n => keyOf(n) === 'nav-config')?.props).toMatchObject({ label: 'Réglages', plain: true, dimColor: true })
    expect(inSightOf(menu)).toEqual(['  Vaults  '])
    // The workspace's line: its name shrinks and is cut at its end; the gear at its right end, never shrunk.
    const workspace = nodes.find(n => keyOf(n) === 'nav-workspace')
    expect(workspace?.props).toMatchObject({ flexDirection: 'row', justifyContent: 'space-between', height: 1 })
    const parts = childrenOf(workspace)
    expect(parts.map(keyOf).at(-1)).toBe('nav-end')
    expect(parts.at(-1)?.props?.flexShrink).toBe(0)
    expect(parts[0]?.props?.flexShrink).toBe(1)
    expect(nodesOf(parts[0] as never).some(n => n.type === 'Text' && n.props?.wrap === 'truncate-end')).toBe(true)
    expect(nodesOf(parts.at(-1) as never).some(n => keyOf(n) === 'nav-admin')).toBe(true)
    // No mark, no wide end group; the rule on the tabs' last row, as the wide menu's.
    expect(nodes.some(n => keyOf(n) === 'nav-brand')).toBe(false)
    expect(nodesOf(menu as never).some(n => n.type === 'Svg' && n.props?.alt === 'obsidian-mcp-router')).toBe(false)
    expect(nodes.find(n => keyOf(n) === 'nav-rule')?.props).toMatchObject({ position: 'absolute', top: 3 })
    // Every key of the tree is its own.
    const keys = nodes.map(n => keyOf(n)).filter((k): k is string => !!k)
    expect(keys.length).toBe(new Set(keys).size)
    // The keys switch the view; the purple follows it; the gear opens the console (no tab marked) and back.
    await ui.press({ key: 'nav-add' })
    expect(await ui.find({ key: 'add-transfer' })).toBeTruthy()
    expect(inSightOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav'))).toEqual(['  Ajouter  '])
    await ui.press({ key: 'nav-config' })
    expect(inSightOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav'))).toEqual(['  Réglages  '])
    await ui.press({ key: 'nav-admin' })
    expect(await ui.find({ key: 'admin-general' })).toBeTruthy()
    expect(inSightOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav'))).toEqual([])
    expect(menuFormOf(await ui.drawn())).toBe('compact')
    await ui.press({ key: 'nav-admin' })
    expect(await ui.find({ key: 'admin-general' })).toBeFalsy()
    expect(inSightOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav'))).toEqual(['  Vaults  '])
    await ui.unmount()
  }
  // The pinned copy: the same form under `sticky-`, its keys switching the view.
  const down = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 41, scroll: { offset: 7, bodyRows: 20 } }, surface: 'desktop' })
  const bar = nodesOf(await down.drawn()).find(n => keyOf(n) === 'sticky-bar')
  expect(menuFormOf(bar, 'sticky-')).toBe('compact')
  await down.press({ key: 'sticky-nav-add' })
  expect(await down.find({ key: 'add-transfer' })).toBeTruthy()
  await down.press({ key: 'sticky-nav-admin' })
  expect(await down.find({ key: 'admin-general' })).toBeTruthy()
  await down.press({ key: 'sticky-nav-vaults' })
  expect(await down.find({ key: 'admin-general' })).toBeFalsy()
  await down.unmount()
})

for (const lang of ['fr', 'en'] as const) {
  test(`the desktop draws no bar (${lang}): in the bar's widths, the compact form tight — framed tabs, one blank each side of every label, the open key a card holding the purple text; its keys switch the view; the pinned copy the same`, async ($, on) => {
    wire(on, { list: LIST, env: lang === 'en' ? { OBSIDIAN_ROUTER_LANG: 'en' } : {} })
    if (lang === 'en') {
      on('fs.read', (_, e) => {
        if (/locales[\\/]en\.json$/.test(e.path)) {
          return { value: JSON.stringify(MENU_EN) }
        }
        throw new Error(`no such file: ${e.path}`)
      })
      on('fs.list', () => ({
        value: [
          { name: 'en.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false },
          { name: 'fr.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false },
        ],
      }))
    }
    await begin($)
    const th = MENU_THRESHOLDS[lang]
    const labels = lang === 'fr'
      ? { vaults: 'Vaults', add: 'Ajouter', config: 'Réglages' }
      : { vaults: MENU_EN['nav.vaultsShort'], add: MENU_EN['nav.addShort'], config: MENU_EN['nav.configShort'] }
    const ids = ['vaults', 'add', 'config'] as const
    const sight = (id: (typeof ids)[number]) => [` ${labels[id]} `]
    // Every tab framed and cut as the wide ones; inside the frame, the label and one blank each side:
    // the blank row under the key as wide as that. Checked in the flow's menu and in the pinned copy.
    const framesOf = (nodes: ReturnType<typeof nodesOf>, prefix: string) => {
      expect(nodes.find(n => keyOf(n) === `${prefix}nav-tabs`)?.props?.gap).toBe(1)
      expect(childrenOf(nodes.find(n => keyOf(n) === `${prefix}nav-tabs`)).map(keyOf)).toEqual(ids.map(id => `${prefix}navtab-${id}`))
      for (const id of ids) {
        const tab = nodes.find(n => keyOf(n) === `${prefix}navtab-${id}`)
        expect(tab?.props).toMatchObject({ height: 2, overflow: 'hidden', flexShrink: 0 })
        const frame = childrenOf(tab)[0]
        expect(frame?.props).toMatchObject({ borderStyle: 'round', borderColor: 'inactive' })
        expect(textOf(childrenOf(frame).at(-1)!)).toBe(' '.repeat(labels[id].length + 2))
      }
    }
    // The open key: one Button holding the purple text in a Box (a card), its label the name; no blank
    // Button laid over the text, nothing absolute in the key.
    const cardOf = (nodes: ReturnType<typeof nodesOf>, prefix: string, id: (typeof ids)[number]) => {
      const open = nodes.find(n => keyOf(n) === `${prefix}navopen-${id}`)
      const key = nodesOf(open as never).filter(n => n.type === 'Button')
      expect(key.map(keyOf)).toEqual([`${prefix}nav-${id}`])
      expect(key[0]?.props).toMatchObject({ label: labels[id], plain: true })
      expect(nodesOf(key[0] as never).some(n => n.type === 'Box')).toBe(true)
      expect(inSightOf(key[0])).toEqual(sight(id))
      expect(nodesOf(open as never).some(n => n.props?.position === 'absolute')).toBe(false)
    }
    // The bar's whole range: its first width under the compact form's, and its own first width.
    for (const columns of [th.compact - 1, th.bar]) {
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns }, surface: 'desktop' })
      let nodes = nodesOf(await ui.drawn())
      expect(menuFormOf(await ui.drawn())).toBe('compact')
      expect(nodes.some(n => keyOf(n) === 'nav-bar')).toBe(false)
      framesOf(nodes, '')
      expect(inSightOf(nodes.find(n => keyOf(n) === 'nav'))).toEqual(sight('vaults'))
      cardOf(nodes, '', 'vaults')
      // The keys switch the view; the purple and the card follow it, the frames stay as they were.
      for (const id of ['add', 'config', 'vaults'] as const) {
        await ui.press({ key: `nav-${id}` })
        nodes = nodesOf(await ui.drawn())
        expect(inSightOf(nodes.find(n => keyOf(n) === 'nav'))).toEqual(sight(id))
        cardOf(nodes, '', id)
        framesOf(nodes, '')
      }
      await ui.unmount()
      // The pinned copy at the same width: the same tight form under `sticky-`, every frame and card
      // as the flow's, its keys switching the view.
      const down = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 7, bodyRows: 20 } }, surface: 'desktop' })
      let pinned = nodesOf(nodesOf(await down.drawn()).find(n => keyOf(n) === 'sticky-bar') as never)
      expect(menuFormOf(pinned[0], 'sticky-')).toBe('compact')
      framesOf(pinned, 'sticky-')
      expect(inSightOf(pinned.find(n => keyOf(n) === 'sticky-nav'))).toEqual(sight('vaults'))
      cardOf(pinned, 'sticky-', 'vaults')
      await down.press({ key: 'sticky-nav-config' })
      pinned = nodesOf(nodesOf(await down.drawn()).find(n => keyOf(n) === 'sticky-bar') as never)
      expect(inSightOf(pinned.find(n => keyOf(n) === 'sticky-nav'))).toEqual(sight('config'))
      cardOf(pinned, 'sticky-', 'config')
      framesOf(pinned, 'sticky-')
      await down.press({ key: 'sticky-nav-vaults' })
      await down.unmount()
    }
  })
}

test('the bar (the terminal): the short names with no frame, the one in sight in bold purple on no ground, a rule under them in the flow, the gear on the workspace\'s line; its keys switch the view, the pinned copy\'s too', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  for (const surface of ['terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 40 }, surface })
    const tree = await ui.drawn()
    expect(menuFormOf(tree)).toBe('bar')
    const nodes = nodesOf(tree)
    const menu = nodes.find(n => keyOf(n) === 'nav')
    const row = nodes.find(n => keyOf(n) === 'nav-bar')
    expect(row?.props).toMatchObject({ flexDirection: 'row', gap: 1 })
    expect(childrenOf(row).map(keyOf)).toEqual(['navbar-vaults', 'navbar-add', 'navbar-config'])
    // No frame anywhere in the menu, no tab, no pill, no ground.
    expect(nodesOf(menu as never).some(n => n.props?.borderStyle)).toBe(false)
    expect(nodesOf(menu as never).some(n => (keyOf(n) ?? '').startsWith('navtab-'))).toBe(false)
    expect(nodesOf(menu as never).some(n => n.props?.variant === 'primary' || n.props?.backgroundColor)).toBe(false)
    // The one in sight: the purple bold text, two blanks each side; the others plain dim keys, two cells of padding each side.
    expect(inSightOf(menu)).toEqual(['  Vaults  '])
    expect(nodes.find(n => keyOf(n) === 'nav-vaults')?.props?.plain).toBe(true)
    expect(nodes.find(n => keyOf(n) === 'nav-add')?.props).toMatchObject({ label: 'Ajouter', plain: true, dimColor: true })
    expect(nodes.find(n => keyOf(n) === 'navbar-add')?.props?.paddingX).toBe(2)
    // The rule: a line of "─" in the flow, under the row; no absolute rule.
    expect(nodes.some(n => keyOf(n) === 'nav-rule')).toBe(false)
    const parts = childrenOf(menu)
    expect(parts.map(p => keyOf(p) ?? p.type)).toEqual(['nav-workspace', 'nav-bar', 'Text'])
    expect(/^─+$/.test(textOf(parts[2]!))).toBe(true)
    // The gear on the workspace's line, at its right end; no mark.
    expect(childrenOf(nodes.find(n => keyOf(n) === 'nav-workspace')).map(keyOf).at(-1)).toBe('nav-end')
    expect(nodes.some(n => keyOf(n) === 'nav-brand')).toBe(false)
    // The keys switch the view, the purple follows it; the console marks none.
    await ui.press({ key: 'nav-add' })
    expect(await ui.find({ key: 'add-transfer' })).toBeTruthy()
    expect(inSightOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav'))).toEqual(['  Ajouter  '])
    await ui.press({ key: 'nav-admin' })
    expect(await ui.find({ key: 'admin-general' })).toBeTruthy()
    expect(inSightOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav'))).toEqual([])
    await ui.press({ key: 'nav-vaults' })
    expect(await ui.find({ key: 'admin-general' })).toBeFalsy()
    expect(inSightOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav'))).toEqual(['  Vaults  '])
    await ui.unmount()
  }
  const down = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 40, scroll: { offset: 7, bodyRows: 20 } }, surface: 'terminal' })
  const bar = nodesOf(await down.drawn()).find(n => keyOf(n) === 'sticky-bar')
  expect(menuFormOf(bar, 'sticky-')).toBe('bar')
  await down.press({ key: 'sticky-nav-config' })
  expect(inSightOf(nodesOf(await down.drawn()).find(n => keyOf(n) === 'sticky-nav'))).toEqual(['  Réglages  '])
  await down.press({ key: 'sticky-nav-vaults' })
  await down.unmount()
})

test('folded, the unfolded list holds the three long names in one column, a two-cell lead each: "> " and bold purple for the view in sight, blanks and a plain key for the others — no pill; in the console, "☰ Administration" and no row marked', async ($, on) => {
  wire(on, { list: LIST })
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34 }, surface })
    expect(menuFormOf(await ui.drawn())).toBe('folded')
    const list = async () => {
      const nodes = nodesOf(await ui.drawn())
      const at = nodes.find(n => keyOf(n) === 'nav-list')
      return { nodes, at, rows: childrenOf(at) }
    }
    const marked = async () => {
      const { rows } = await list()
      return rows.filter(row => nodesOf(row as never).some(n => n.type === 'Text' && n.props?.color === '#6040b0' && n.props?.weight === 'bold')).map(keyOf)
    }
    await ui.press({ key: 'nav-burger' })
    let { at, rows, nodes } = await list()
    expect(rows.map(keyOf)).toEqual(['navrow-vaults', 'navrow-add', 'navrow-config'])
    expect(nodesOf(at as never).some(n => n.props?.variant === 'primary' || n.props?.borderStyle || n.props?.backgroundColor)).toBe(false)
    // The view in sight: "> " and its long name, bold purple, on its own row; the others a two-cell padding and a plain key.
    expect(await marked()).toEqual(['navrow-vaults'])
    expect(textOf(nodesOf(rows[0] as never).find(n => n.type === 'Text' && n.props?.color === '#6040b0')!)).toBe('> Vaults en cours')
    for (const [row, label] of [[rows[1], 'Ajouter un vault'], [rows[2], 'Configuration']] as const) {
      expect(row?.props?.paddingLeft).toBe(2)
      const key = nodesOf(row as never).find(n => n.type === 'Button')
      expect(key?.props).toMatchObject({ label, plain: true })
      expect(key?.props?.variant).toBeUndefined()
    }
    expect(nodes.find(n => keyOf(n) === 'nav-vaults')?.props?.variant).toBeUndefined()
    // A pick shows its view and folds the list; unfolded again, the marker sits on the new view's row.
    await ui.press({ key: 'nav-config' })
    expect((await ui.find({ type: 'Button', key: 'nav-burger' }))?.props?.label).toBe('☰ Configuration')
    expect(await ui.find({ key: 'nav-list' })).toBeFalsy()
    await ui.press({ key: 'nav-burger' })
    expect(await marked()).toEqual(['navrow-config'])
    await ui.press({ key: 'nav-add' })
    expect(await ui.find({ key: 'add-transfer' })).toBeTruthy()
    await ui.press({ key: 'nav-burger' })
    expect(await marked()).toEqual(['navrow-add'])
    // The console: "☰ Administration", the gear held down, no row marked.
    await ui.press({ key: 'nav-admin' })
    expect((await ui.find({ type: 'Button', key: 'nav-burger' }))?.props?.label).toBe('☰ Administration')
    if (surface === 'desktop') {
      expect(await gearHeld(ui)).toBe(true)
    } else {
      expect(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'nav-admin')?.props?.dimColor).toBe(false)
    }
    if (!(await ui.find({ key: 'nav-list' }))) {
      await ui.press({ key: 'nav-burger' })
    }
    ;({ rows } = await list())
    expect(rows.map(keyOf)).toEqual(['navrow-vaults', 'navrow-add', 'navrow-config'])
    expect(await marked()).toEqual([])
    expect(rows.every(row => row.props?.paddingLeft === 2)).toBe(true)
    await ui.press({ key: 'nav-vaults' })
    expect(await ui.find({ key: 'admin-general' })).toBeFalsy()
    expect((await ui.find({ type: 'Button', key: 'nav-burger' }))?.props?.label).toBe('☰ Vaults en cours')
    await ui.unmount()
  }
})

test("the menu's pick keeps a way to open a local vault on the terminal: 💎 after its tier, where its name was the key", async ($, on) => {
  // notes is local and known to Obsidian: on the line its name opens it (the
  // terminal's key; the desktop has Obsidian's mark too). Picked, it is not
  // named on the line, so the terminal gets 💎 after the bar.
  const list = {
    ...LIST,
    workspaceBinding: { ...LIST.workspaceBinding, also: ['notes', 'extra', 'docs'] },
    vaults: [...LIST.vaults.filter(v => v.name !== 'notes'), { name: 'notes', type: 'local', online: true, path: 'C:\\VAULTS\\Notes' }],
  }
  wire(on, { list, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  engineBand(on)
  await begin($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 85 }, surface })
    const nodes = nodesOf(await band.drawn())
    expect(nodes.some(n => n.type === 'Select' && keyOf(n) === 'band-pick')).toBe(true)
    const row = nodesOf(nodes.find(n => keyOf(n) === 'band-row-notes') as never)
    const keys = row.map(n => keyOf(n)).filter((k): k is string => !!k)
    const at = (key: string) => keys.indexOf(key)
    expect(at('band-pause-notes')).toBeGreaterThan(-1)
    expect(at('band-pause-notes')).toBeLessThan(at('band-tier-notes'))
    expect(at('band-tier-notes')).toBeLessThan(at('band-bar-notes'))
    expect(at('band-bar-notes')).toBeLessThan(at('band-obsidian-notes'))
    expect(keys.some(k => /^band-(open|name|plain)-notes$/.test(k))).toBe(false)
    const key = row.find(n => n.type === 'Button' && keyOf(n) === 'band-obsidian-notes')
    // The terminal's glyph key; the desktop's blank key over Obsidian's mark.
    expect(key?.props?.label).toBe(surface === 'terminal' ? '💎' : '\u00a0\u00a0')
    expect(row.some(n => n.type === 'Svg' && n.props?.alt === 'Obsidian')).toBe(surface === 'desktop')
    await band.unmount()
  }
  // The 💎 is counted: on the terminal the menu's form takes 61 (the fixed
  // part), a gap, the menu (13) and the picked controls with their bar and
  // 💎 (1 + 1 + 1 + 2 + 2 + 3 = 10) = 85 — its words from 85, compact at 84.
  for (const [columns, hasWords] of [[85, true], [84, false]] as const) {
    const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: columns }, surface: 'terminal' })
    expect((await bandTexts(band)).includes('Secondaires :')).toBe(hasWords)
    await band.unmount()
  }
  // On the line, where notes is named, the terminal has no 💎: the name is the key.
  const wide = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'terminal' })
  const wideNodes = nodesOf(await wide.drawn())
  expect(wideNodes.some(n => keyOf(n) === 'band-open-notes')).toBe(true)
  expect(wideNodes.some(n => keyOf(n) === 'band-obsidian-notes')).toBe(false)
  expect(wideNodes.some(n => keyOf(n) === 'band-bar-notes')).toBe(false)
  await wide.unmount()
})

// The mobile app's table has no Select. The band there shows the picked one
// named, its controls, and a dim count of the others; its compact threshold
// is that form's own measure — 61 (the fixed part, bare), a gap, "+4" (2) and
// the named slot " ▶ alpha-vault ✋" (17, nothing framed in this form) = 81 —
// not the menu's (61 + 1 + 21 + 5 = 88).
test('a surface without the menu shows the picked one named, with a dim count of the others, and is compact by that measure', async ($, on) => {
  const names = ['alpha-vault', 'beta-vault', 'gamma-vault', 'delta-vault', 'epsilon-vault']
  wire(on, { list: { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, also: names } } })
  engineBand(on)
  await begin($)
  const at = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns }, surface: 'mobile' })
    const nodes = nodesOf(await ui.drawn())
    const texts = await bandTexts(ui)
    await ui.unmount()

    return { nodes, texts }
  }
  const words = await at(110)
  expect(words.nodes.some(n => n.type === 'Select')).toBe(false)
  expect(textOf(words.nodes.find(n => keyOf(n) === 'band-count') as never)).toBe('+4')
  expect(words.texts).toContain('alpha-vault')
  expect(words.texts.some(t => names.slice(1).includes(t))).toBe(false)
  expect(words.nodes.filter(n => /^band-row-/.test(keyOf(n) ?? '')).map(n => keyOf(n))).toEqual(['band-row-alpha-vault'])
  expect(words.nodes.some(n => keyOf(n) === 'band-pause-alpha-vault')).toBe(true)
  expect(words.texts).toContain('Secondaires :')
  const keys = words.nodes.map(n => keyOf(n))
  expect(keys.indexOf('band-count')).toBeLessThan(keys.indexOf('band-row-alpha-vault'))
  expect((await at(81)).texts).toContain('Secondaires :')
  expect((await at(80)).texts).not.toContain('Secondaires :')
})

// The workspace's hooks, as scripts/workspace-hooks.mjs answers them: the
// console runs it with node, for the session's folder.
function hooksScript(on: On, state: { enabled: string[]; global: string[]; runs: (readonly string[])[]; launched?: (readonly string[])[]; fail?: string }) {
  const OPT_IN = ['wiki-query-first-nudge', 'session-auto-journal', 'wiki-autocommit', 'vault-link-linter']
  on('session.cwd', () => ({ value: '/work/project' }))
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'node') {
      state.launched?.push(e.argv)

      return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    state.runs.push(e.argv)
    // The script failing: its error, as it prints one.
    if (state.fail) {
      return { value: { exitCode: 1, stdout: JSON.stringify({ error: state.fail }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const args = e.argv.slice(2)
    if (args[0] === 'set') {
      const name = args[args.indexOf('--hook') + 1]!
      state.enabled = args.includes('--on') ? [...state.enabled, name] : state.enabled.filter(h => h !== name)
    }
    const stdout = JSON.stringify({
      workspace: args[args.indexOf('--workspace') + 1],
      alwaysOn: ['hot-cache-load', 'workspace-briefing', 'decisions-recall'],
      optIn: OPT_IN.map(name => ({ name, enabled: state.enabled.includes(name), global: state.global.includes(name) })),
    })

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

test('the console shows the read-only hooks always on and switches the others for this workspace', async ($, on) => {
  const toasts: string[] = []
  wire(on, { list: LIST, toasts })
  const hooks = { enabled: [] as string[], global: ['vault-link-linter'], runs: [] as (readonly string[])[] }
  hooksScript(on, hooks)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })

  expect(hooks.runs[0]?.slice(2)).toEqual(['status', '--workspace', '/work/project'])
  // The section's state line: how many are on, the ones wired machine-wide counted.
  expect(nodesOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'config-hooks-note') as never).some(n => n.type === 'Text' && textOf(n) === '1 sur 4 activés')).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^Pour \/work\/project\./ })).toBeTruthy()
  // The read-only ones: listed, with no switch.
  expect(await ui.find({ type: 'Text', text: 'hot-cache-load' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'hook-hot-cache-load-on' })).toBeFalsy()
  // An opt-in one: off by default (pressing Off again changes nothing), switched on, then off again.
  await ui.press({ key: 'hook-wiki-autocommit-off' })
  expect(hooks.runs.some(argv => argv.includes('set'))).toBe(false)
  await ui.press({ key: 'hook-wiki-autocommit-on' })
  expect(hooks.runs.at(-1)?.slice(2)).toEqual(['set', '--hook', 'wiki-autocommit', '--on', '--workspace', '/work/project'])
  expect(hooks.enabled).toEqual(['wiki-autocommit'])
  expect(toasts).toContain('wiki-autocommit activé pour ce workspace')
  await ui.press({ key: 'hook-wiki-autocommit-off' })
  expect(hooks.enabled).toEqual([])
  // Still wired machine-wide: said so, and no switch that would not hold.
  expect(await ui.find({ type: 'Button', key: 'hook-vault-link-linter-on' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: 'installé globalement' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Encore installé globalement/ })).toBeTruthy()
  await ui.unmount()
})

test('the hooks are the Configuration tab’s, read when it opens; the ⚙ console has none', async ($, on) => {
  wire(on, { list: LIST })
  const hooks = { enabled: ['wiki-autocommit'], global: [] as string[], runs: [] as (readonly string[])[] }
  hooksScript(on, hooks)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  // The console: the router's own settings, no hooks section and no read of them.
  await ui.press({ key: 'nav-admin' })
  expect(await ui.find({ type: 'Button', key: 'admin-sec-hooks' })).toBeFalsy()
  expect(hooks.runs.some(argv => argv[2] === 'status')).toBe(false)
  // The Configuration tab: the hooks read, each a row.
  await ui.press({ key: 'nav-config' })
  expect(hooks.runs.some(argv => argv[2] === 'status')).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'hook-wiki-autocommit-on' })).toBeTruthy()
  const nodes = nodesOf(await ui.drawn())
  expect(nodes.find(n => keyOf(n) === 'hook-wiki-autocommit')?.props?.justifyContent).toBe('space-between')
  await ui.unmount()
})

test('the hooks section links to its help: the guide of the hooks on GitHub', async ($, on) => {
  wire(on, { list: LIST, env: { APPDATA: 'C:\Users\me\AppData\Roaming' } })
  const hooks = { enabled: [] as string[], global: [] as string[], runs: [] as (readonly string[])[], launched: [] as (readonly string[])[] }
  hooksScript(on, hooks)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  expect((await ui.find({ type: 'Button', key: 'hooks-help' }))?.props?.label).toBe('? Aide sur les hooks')
  await ui.press({ key: 'hooks-help' })
  expect(hooks.launched.at(-1)?.at(-1)).toBe('https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/features/14-guide-des-hooks.md')
  await ui.unmount()
})

// The family vault and the open vaults, as scripts/family-access.mjs answers
// them for the session's folder. Any other node script answers nothing.
function familyScript(on: On, state: { familyVault: string | null; allow: boolean; saved: boolean; openVaults: string[]; vaults: string[]; runs: (readonly string[])[]; fail?: string; cwd?: string; invalid?: boolean; journal?: boolean; familyNames?: string[]; places?: Record<string, string>; listen?: Record<string, unknown>; stdins?: (string | undefined)[]; noAnswer?: boolean; hiddenLink?: 'primary' | 'secondary' | null; onForget?: (primary: string | null) => void; launched?: (readonly string[])[] }) {
  on('session.cwd', () => ({ value: state.cwd ?? '/work/project' }))
  on('process.run', (_, e) => {
    const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] !== 'node' || !String(e.argv[1]).endsWith('/scripts/family-access.mjs')) {
      if (e.argv[0] === 'cmd') state.launched?.push(e.argv)
      return ok('')
    }
    state.runs.push(e.argv)
    state.stdins?.push(e.init?.stdin)
    if (state.fail) {
      return ok(JSON.stringify({ error: state.fail }), 1)
    }
    const args = e.argv.slice(2)
    if (state.noAnswer && args[0] === 'register-family') return { value: { exitCode: 1, stdout: '', stderr: 'timed out', isStdoutTruncated: false, isStderrTruncated: false } }
    const isOn = args.includes('--on')
    const vault = args.includes('--vault') ? args[args.indexOf('--vault') + 1]! : null
    const expected = args.includes('--expect-vault') ? args[args.indexOf('--expect-vault') + 1]! : undefined
    if (expected !== undefined && expected !== state.familyVault) return ok(JSON.stringify({ error: 'the family vault changed since this was shown' }), 1)
    if (args.includes('--expect-none') && state.familyVault !== null) return ok(JSON.stringify({ error: 'the family vault changed since this was shown' }), 1)
    if (args[0] === 'allow') state.allow = isOn
    if (args[0] === 'journal') state.journal = isOn
    if (args[0] === 'forget-link') {
      state.hiddenLink = null
      state.onForget?.(args.includes('--primary') ? args[args.indexOf('--primary') + 1]! : null)
    }
    if (args[0] === 'activate') {
      if (!state.allow) return ok(JSON.stringify({ error: 'turned off in the Administration tab' }), 1)
      state.saved = isOn
    }
    if (args[0] === 'register-family') {
      const name = args[args.indexOf('--name') + 1]!
      state.vaults = [...state.vaults, name]
      state.places = { ...(state.places ?? {}), [name]: 'byAddress' }
      state.familyVault = name
      state.saved = false
    }
    if (args[0] === 'family') {
      state.invalid = false
      state.familyVault = vault
      state.openVaults = state.openVaults.filter(n => n !== vault)
    }
    if (args[0] === 'open' && vault) {
      state.openVaults = isOn ? [...state.openVaults, vault] : state.openVaults.filter(n => n !== vault)
    }

    return ok(
      JSON.stringify({
        familyVault: state.familyVault,
        invalid: state.invalid === true,
        familyNames: state.familyNames ?? (state.familyVault ? [state.familyVault] : []),
        allowWorkspaceActivation: state.allow,
        sessionJournal: state.journal === true,
        savedHere: state.saved,
        activeHere: state.allow && state.saved,
        activeWorkspaceCount: state.saved ? 1 : 0,
        openVaults: state.openVaults,
        vaults: state.vaults,
        places: state.places ?? {},
        listen: state.listen ?? {},
        appliesAfterReload: true,
      }),
    )
  })
}

// The entry holds the family vault, not activated here: the router then says
// `hidden` alone, with neither the list nor its digest.
const HIDDEN_ENTRY = { hidden: true, digest: null, vault: null, also: [], aliases: 0 }
const family = (over: Partial<Parameters<typeof familyScript>[1]> = {}): Parameters<typeof familyScript>[1] => ({
  familyVault: 'family', allow: true, saved: false, openVaults: [], vaults: ['main', 'docs', 'notes', 'extra', 'family'], runs: [], ...over,
})
const bindings = (calls: { tool: string; args: unknown }[]) => calls.filter(c => c.tool === 'confirm_workspace_binding').map(c => c.args)

test('with an old protected link, every click still works: it sends its one change', async ($, on) => {
  const calls = wire(on, { list: { ...LIST, workspaceBindingOnFile: HIDDEN_ENTRY }, writeAnswer: { workspaceBindingOnFile: HIDDEN_ENTRY } as unknown })
  const fam = family({ hiddenLink: 'secondary' })
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'remove-docs' })
  expect(bindings(calls)).toEqual([{ change: { remove: ['docs'] }, expectPrimary: 'main', open: false, fromVaultPanel: true }])
  await addVaults(ui, ['extra'])
  expect(bindings(calls).at(-1)).toEqual({ change: { add: ['extra'] }, expectPrimary: 'main', open: false, fromVaultPanel: true })
  // A click on another vault never takes the old link away.
  expect(fam.runs.some(argv => argv[2] === 'forget-link')).toBe(false)
  await ui.unmount()
})

test('the old protected link is said without its name, and removed by its button through the local command', async ($, on) => {
  const toasts: string[] = []
  const state: { list: unknown; toasts: string[] } = { list: { ...LIST, workspaceBindingOnFile: HIDDEN_ENTRY }, toasts }
  const calls = wire(on, state)
  const fam = family({ hiddenLink: 'secondary', onForget: () => { state.list = ON_FILE } })
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Ancien lien protégé/ })).toBeTruthy()
  expect(JSON.stringify(await ui.drawn())).not.toContain('family')
  await ui.press({ key: 'hidden-remove' })
  expect(fam.runs.map(argv => argv.slice(2))).toEqual([
    ['status', '--workspace', '/work/project'],
    ['forget-link', '--expect-vault', 'family', '--workspace', '/work/project'],
  ])
  expect(bindings(calls)).toEqual([])
  expect(toasts).toContain('Ancien lien retiré. Le vault et ses notes ne sont pas touchés.')
  expect(await ui.find({ type: 'Text', text: /Ancien lien protégé/ })).toBeFalsy()
  await ui.unmount()
})

test('a refused removal of the old link is said, and the link stays shown', async ($, on) => {
  wire(on, { list: { ...LIST, workspaceBindingOnFile: HIDDEN_ENTRY } })
  familyScript(on, family({ hiddenLink: 'secondary', fail: 'the setting is malformed' }))
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'hidden-remove' })
  expect(await ui.find({ type: 'Text', text: /Ancien lien non retiré : the setting is malformed/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'hidden-remove' })).toBeTruthy()
  await ui.unmount()
})

test('where the old link is the primary, the vault chosen in the form takes its place, by the local command', async ($, on) => {
  const state: { list: unknown } = { list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: HIDDEN_ENTRY } }
  const calls = wire(on, state)
  const fam = family({ hiddenLink: 'primary', onForget: () => { state.list = { ...LIST, workspaceBinding: null, workspaceBindingOnFile: { digest: 'e'.repeat(64), vault: 'notes', also: [], aliases: 0 } } } })
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Choisis un autre vault principal/ })).toBeTruthy()
  // Nothing to remove on its own: a project keeps a primary.
  expect(await ui.find({ type: 'Button', key: 'hidden-remove' })).toBeFalsy()
  // What stays and what goes is said before the press, never « sans secondaire ».
  await ui.select({ key: 'setup-primary-select', value: 'v:notes' })
  const said = String((await ui.find({ type: 'Text', text: /à la place du vault protégé/ }))?.text)
  expect(said).toMatch(/^Principal : notes, .*déjà liés à ce projet le restent.*elle sera levée/)
  expect(await ui.find({ type: 'Text', text: /sans secondaire/ })).toBeFalsy()
  expect(fam.runs.some(argv => argv[2] === 'forget-link')).toBe(false)
  expect(said).not.toMatch(/secondaire/)
  await ui.press({ key: 'setup-bind' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['forget-link', '--primary', 'notes', '--expect-vault', 'family', '--workspace', '/work/project'])
  expect(bindings(calls)).toEqual([{ change: { keep: true }, expectPrimary: 'notes', open: false, fromVaultPanel: true }])
  await ui.unmount()
})

test('in place of the old primary, the secondaries are told as chosen, never as the ones now linked', async ($, on) => {
  const state: { list: unknown; toasts: string[] } = { toasts: [], list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: HIDDEN_ENTRY } }
  const calls = wire(on, state)
  familyScript(on, family({ hiddenLink: 'primary', onForget: () => { state.list = { ...LIST, workspaceBinding: null, workspaceBindingOnFile: { digest: 'e'.repeat(64), vault: 'notes', also: [], aliases: 0 } } } }))
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'setup-primary-select', value: 'v:notes' })
  await ui.press({ key: 'stage-left-docs' })
  await ui.press({ key: 'add-move-right' })
  expect(String((await ui.find({ type: 'Text', text: /à la place du vault protégé/ }))?.text)).toMatch(/1 secondaire sélectionné\./)
  await ui.press({ key: 'setup-bind' })
  expect(bindings(calls)).toEqual([{ change: { add: ['docs'] }, expectPrimary: 'notes', open: false, fromVaultPanel: true }])
  expect(state.toasts).toEqual(['notes principal'])
  await ui.unmount()
})

test('in place of the old primary, only the vault chosen is opened, never one kept from before', async ($, on) => {
  const list = { ...LOCAL_LIST, workspaceBinding: null, workspaceBindingOnFile: HIDDEN_ENTRY }
  const calls = wire(on, { list, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  obsidianKnows(on, ['C:\\VAULTS\\Notes'])
  const launched: (readonly string[])[] = []
  familyScript(on, family({ hiddenLink: 'primary', launched }))
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await bindPrimary(ui, 'notes')
  expect(bindings(calls)).toEqual([{ change: { keep: true }, expectPrimary: 'notes', open: false, fromVaultPanel: true }])
  expect(launched).toEqual([['cmd', '/c', 'start', '', 'obsidian://open?vault=id0']])
  await ui.unmount()
})

test('a refused replacement of the old primary sends nothing to the router', async ($, on) => {
  const calls = wire(on, { list: { ...LIST, workspaceBinding: null, workspaceBindingOnFile: HIDDEN_ENTRY } })
  familyScript(on, family({ hiddenLink: 'primary', fail: 'not a vault of this router' }))
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await bindPrimary(ui, 'notes')
  expect(bindings(calls)).toEqual([])
  expect(await ui.find({ type: 'Text', text: /not a vault of this router/ })).toBeTruthy()
  await ui.unmount()
})

test('a click made for another primary is refused by the router, in the pane\'s language', async ($, on) => {
  const state = { list: { ...LIST, workspaceBindingOnFile: HIDDEN_ENTRY } as unknown, refuse: 'confirm_workspace_binding', refuseText: 'the primary of this workspace is now "extra", not the one this change was made for. Nothing was changed.' }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'remove-docs' })
  expect(await ui.find({ type: 'Text', text: /La liaison a changé entre-temps \(principal : extra\)/ })).toBeTruthy()
  await ui.unmount()
})

test('a session locked on a protected vault says so, without its name', async ($, on) => {
  wire(on, { list: { ...LIST, lockedTo: null, lockedHidden: true } })
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /verrouillé pour cette session sur un vault protégé/ })).toBeTruthy()
  await ui.unmount()
})

test('the session journal of the family vault is off by default and set by the script, from the Administration', async ($, on) => {
  const toasts: string[] = []
  wire(on, { list: LIST, toasts })
  const fam: Parameters<typeof familyScript>[1] = { familyVault: 'family', allow: true, saved: true, openVaults: [], vaults: ['notes', 'family'], runs: [] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'family-journal-on' }))).toBeTruthy()
  // Off by default, even though the vault is active here.
  expect((await ui.find({ type: 'Button', key: 'family-journal-on' }))?.props?.dimColor).toBe(true)
  expect(String((await ui.find({ type: 'Button', key: 'family-journal-off' }))?.props?.dimColor)).not.toBe('true')
  await ui.press({ key: 'family-journal-off' })
  expect(fam.runs.some(argv => argv[2] === 'journal')).toBe(false)
  await ui.press({ key: 'family-journal-on' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['journal', '--on', '--expect-vault', 'family', '--workspace', '/work/project'])
  expect(toasts).toContain('Le journal de session peut écrire dans le vault familial.')
  await ui.press({ key: 'family-journal-off' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['journal', '--off', '--expect-vault', 'family', '--workspace', '/work/project'])
  expect(toasts).toContain('Le journal de session n’écrit plus dans le vault familial.')
})

test('with no family vault, the session journal setting is greyed', async ($, on) => {
  wire(on, { list: LIST })
  familyScript(on, { familyVault: null, allow: false, saved: false, openVaults: [], vaults: ['notes'], runs: [] })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Journal de session dans le vault familial/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'family-journal-on' })).toBeFalsy()
})

test('the console sets the family vault, its workspace option and the open vaults through the script, never a tool', async ($, on) => {
  const toasts: string[] = []
  const calls = wire(on, { list: LIST, toasts })
  const fam = { familyVault: 'family' as string | null, allow: false, saved: false, openVaults: ['docs'], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-allow-on' }))).toBeTruthy()
  expect(fam.runs[0]?.slice(2)).toEqual(['status', '--workspace', '/work/project'])
  // The option is shown, off by default.
  expect(String((await ui.find({ type: 'Button', key: 'access-allow-off' }))?.props?.dimColor)).not.toBe('true')
  expect((await ui.find({ type: 'Button', key: 'access-allow-on' }))?.props?.dimColor).toBe(true)
  // Pressing the state in force changes nothing.
  await ui.press({ key: 'access-allow-off' })
  expect(fam.runs.some(argv => argv[2] === 'allow')).toBe(false)
  await ui.press({ key: 'access-allow-on' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['allow', '--on', '--expect-vault', 'family', '--workspace', '/work/project'])
  expect(fam.allow).toBe(true)
  expect(toasts).toContain('Les workspaces peuvent activer le vault familial.')
  // And taken back.
  expect(await eventually(async () => (await ui.find({ type: 'Button', key: 'access-allow-off' }))?.props?.dimColor === true)).toBeTruthy()
  await ui.press({ key: 'access-allow-off' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['allow', '--off', '--expect-vault', 'family', '--workspace', '/work/project'])
  expect(fam.allow).toBe(false)
  // The open vaults are in their own section. The family vault has no
  // open-vault switch; the others have one.
  await ui.press({ key: 'admin-sec-access' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-open-notes-on' }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'access-open-family-on' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'access-allow-on' })).toBeFalsy()
  await ui.press({ key: 'access-open-notes-on' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['open', '--vault', 'notes', '--on', '--workspace', '/work/project'])
  expect(fam.openVaults).toEqual(['docs', 'notes'])
  // No MCP tool is called for any of it.
  expect(calls.some(c => /family|open_vault|vault_reach/i.test(c.tool))).toBe(false)
  await ui.unmount()
})

test('the Configuration tab activates the family vault in this workspace only once the console allows it', async ($, on) => {
  const toasts: string[] = []
  wire(on, { list: LIST, toasts })
  const fam = { familyVault: 'family' as string | null, allow: false, saved: false, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  // Not allowed: said so, and no switch.
  expect(await eventually(() => ui.find({ type: 'Text', text: /L’Administration ne permet pas/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'family-here-on' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: 'family : désactivé ici' })).toBeTruthy()
  // Allowed in the console: the switch appears, off by default, and turns it on for this folder.
  fam.allow = true
  await ui.press({ key: 'nav-vaults' })
  await ui.press({ key: 'nav-config' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'family-here-on' }))).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: 'family-here-on' }))?.props?.dimColor).toBe(true)
  await ui.press({ key: 'family-here-on' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['activate', '--on', '--expect-vault', 'family', '--workspace', '/work/project'])
  expect(fam.saved).toBe(true)
  expect(toasts).toContain('family est activé dans ce workspace.')
  expect(await ui.find({ type: 'Text', text: 'family : activé ici' })).toBeTruthy()
  await ui.unmount()
})

test('the family choice carries the family vault the console showed, so a changed config refuses it', async ($, on) => {
  wire(on, { list: LIST })
  const fam = { familyVault: 'family' as string | null, allow: false, saved: false, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[], places: {} as Record<string, string> }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  fam.places = { notes: 'byAddress', docs: 'byAddress', family: 'byAddress' }
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-allow-on' }))).toBeTruthy()
  await ui.select({ key: 'family-pick-far-select', value: 'notes' })
  expect(await eventually(async () => fam.runs.find(argv => argv[2] === 'family'))).toBeTruthy()
  expect(fam.runs.find(argv => argv[2] === 'family')?.slice(2)).toEqual(['family', '--vault', 'notes', '--expect-vault', 'family', '--workspace', '/work/project'])
  await ui.unmount()
})

test('a new session forgets the family state read for the former folder until it reads its own', async ($, on) => {
  wire(on, { list: LIST })
  const fam = { familyVault: 'family' as string | null, allow: true, saved: true, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[], fail: undefined as string | undefined }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'family-here-on' }))).toBeTruthy()
  await ui.unmount()
  // The next session cannot read its own state: no switch from the former answer.
  fam.fail = 'not readable here'
  await begin($)
  const next = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await next.find({ type: 'Button', key: 'family-here-on' })).toBeFalsy()
  expect(await next.find({ type: 'Button', key: 'access-allow-on' })).toBeFalsy()
  expect(await next.find({ type: 'Text', text: /family : activé ici/ })).toBeFalsy()
  await next.unmount()
})

test('a malformed setting offers a repair that keeps the designation, and hides the switches until then', async ($, on) => {
  const toasts: string[] = []
  wire(on, { list: LIST, toasts })
  const fam = { familyVault: 'family' as string | null, allow: true, saved: true, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[], invalid: true }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-repair' }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'access-allow-on' })).toBeFalsy()
  await ui.press({ key: 'access-repair' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['family', '--vault', 'family', '--expect-vault', 'family', '--workspace', '/work/project'])
  expect(fam.saved).toBe(true)
  expect(toasts).toContain('Le réglage du vault familial a été réécrit.')
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-allow-on' }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'access-repair' })).toBeFalsy()
  await ui.unmount()
})

test('a second name of the family vault gets no open-vault switch, and an unnamed malformed setting is explained', async ($, on) => {
  wire(on, { list: LIST })
  const fam = { familyVault: 'family' as string | null, allow: false, saved: false, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[], familyNames: ['docs', 'family'], invalid: false }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-access' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-open-notes-on' }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'access-open-docs-on' })).toBeFalsy()
  // Opened before it became one: it can still be taken out, and is then offered no more.
  fam.openVaults = ['docs']
  await ui.press({ key: 'nav-config' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-access' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-open-docs-off' }))).toBeTruthy()
  await ui.press({ key: 'access-open-docs-off' })
  expect(fam.openVaults).toEqual([])
  expect(await eventually(async () => !(await ui.find({ type: 'Button', key: 'access-open-docs-off' })))).toBeTruthy()
  // A malformed block whose family vault cannot be read: Configuration still says why.
  fam.familyVault = null
  fam.familyNames = []
  fam.invalid = true
  await ui.press({ key: 'nav-config' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /mal formé : il reste fermé ici/ }))).toBeTruthy()
  await ui.unmount()
})

test('a click is refused, not retargeted, when the folder changed after the state was read', async ($, on) => {
  const toasts: string[] = []
  wire(on, { list: LIST, toasts })
  const fam = { familyVault: 'family' as string | null, allow: false, saved: false, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[], cwd: '/work/project' }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-allow-on' }))).toBeTruthy()
  fam.cwd = '/work/elsewhere'
  const before = fam.runs.length
  await ui.press({ key: 'access-allow-on' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /changé de session ou de dossier/ }))).toBeTruthy()
  expect(fam.runs.slice(before).some(argv => argv[2] === 'allow')).toBe(false)
  expect(fam.allow).toBe(false)
  await ui.unmount()
})

test('a failed read leaves the family state unknown on both tabs, with a retry, and no switch drawn from an old answer', async ($, on) => {
  wire(on, { list: LIST })
  const fam = { familyVault: 'family' as string | null, allow: true, saved: true, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[], fail: undefined as string | undefined }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'family-here-on' }))).toBeTruthy()
  // The next read fails: the switch is gone, the reason and a retry are shown.
  fam.fail = 'boom'
  await ui.press({ key: 'nav-vaults' })
  await ui.press({ key: 'nav-config' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'config-family-retry' }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'family-here-on' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /boom/ })).toBeTruthy()
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'family-retry' }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'access-allow-on' })).toBeFalsy()
  // Nor does the section's state line keep the old answer.
  expect(await ui.find({ type: 'Text', text: /Vault familial family/ })).toBeFalsy()
  // The retry reads again, and the controls come back.
  fam.fail = undefined
  await ui.press({ key: 'family-retry' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-allow-on' }))).toBeTruthy()
  await ui.unmount()
})

test('a change computed for another family vault is refused and the state read again', async ($, on) => {
  wire(on, { list: LIST })
  const fam = { familyVault: 'family' as string | null, allow: false, saved: false, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-allow-on' }))).toBeTruthy()
  // Another window declares another family vault meanwhile.
  fam.familyVault = 'docs'
  await ui.press({ key: 'access-allow-on' })
  expect(fam.allow).toBe(false)
  expect(await eventually(async () => fam.runs.at(-1)?.[2] === 'status')).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /the family vault changed/ })).toBeTruthy()
  await ui.unmount()
})

test('the family section: two lists by where each vault is, the option greyed without a family vault, the listening address said', async ($, on) => {
  wire(on, { list: LIST })
  const fam = {
    familyVault: null as string | null,
    allow: false,
    saved: false,
    openVaults: [] as string[],
    vaults: ['notes', 'docs', 'far'],
    places: { notes: 'thisMachine', docs: 'thisMachine', far: 'byAddress' } as Record<string, string>,
    listen: { notes: { kind: 'all' } } as Record<string, unknown>,
    runs: [] as (readonly string[])[],
  }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  const listOf = async (key: string) => {
    const node = nodesOf(await ui.drawn()).find(n => n.type === 'Select' && keyOf(n) === key)
    return ((node?.props?.options as { value: string }[] | undefined) ?? []).map(o => o.value)
  }
  expect(await eventually(async () => (await listOf('family-pick-here-select')).length > 0)).toBeTruthy()
  expect(await listOf('family-pick-here-select')).toEqual(['', 'notes', 'docs'])
  expect(await listOf('family-pick-far-select')).toEqual(['', 'far'])
  // No family vault: the option is greyed, no switch to press.
  expect(await ui.find({ type: 'Button', key: 'access-allow-on' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Choisissez d’abord un vault familial/ })).toBeTruthy()
  // Picking the empty line does nothing; picking a vault designates it.
  await ui.select({ key: 'family-pick-here-select', value: '' })
  expect(fam.runs.some(argv => argv[2] === 'family')).toBe(false)
  await ui.select({ key: 'family-pick-here-select', value: 'notes' })
  expect(await eventually(async () => fam.runs.find(argv => argv[2] === 'family'))).toBeTruthy()
  expect(fam.runs.find(argv => argv[2] === 'family')?.slice(2)).toEqual(['family', '--vault', 'notes', '--expect-none', '--workspace', '/work/project'])
  // Now chosen: the option is a switch, and the listening address is said.
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-allow-on' }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'Tous les réseaux de ce PC (0.0.0.0)' })).toBeTruthy()
  // A vault at an address: no listening address, its setting is on the other machine.
  await ui.select({ key: 'family-pick-far-select', value: 'far' })
  expect(await eventually(async () => fam.familyVault === 'far')).toBeTruthy()
  expect(await eventually(async () => !(await ui.find({ type: 'Text', text: 'Tous les réseaux de ce PC (0.0.0.0)' })))).toBeTruthy()
  // "Aucun vault familial" declares none.
  await ui.press({ key: 'family-none' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['family', '--none', '--expect-vault', 'far', '--workspace', '/work/project'])
  await ui.unmount()
})

test('"Ceci est un vault familial": the link ticks it, and the vault is registered and designated by the script, its key on stdin only', async ($, on) => {
  const toasts: string[] = []
  const calls = wire(on, { list: LIST, toasts, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  const fam = {
    familyVault: 'old' as string | null,
    allow: true,
    saved: true,
    openVaults: [] as string[],
    vaults: ['notes', 'old'],
    runs: [] as (readonly string[])[],
    stdins: [] as (string | undefined)[],
  }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-family' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'family-register-link' }))).toBeTruthy()
  // One workspace activated the current family vault: said before any change.
  expect(await ui.find({ type: 'Text', text: /efface l’activation des 1 workspace/ })).toBeTruthy()
  await ui.press({ key: 'family-register-link' })
  // The register section, the box ticked, the replacement said.
  expect(await eventually(() => ui.find({ type: 'Button', key: 'admin-family-check' }))).toBeTruthy()
  expect(String((await ui.find({ type: 'Button', key: 'admin-family-check' }))?.props?.label)).toMatch(/^☑ Ceci est un vault familial$/)
  expect(await ui.find({ type: 'Text', text: /^Remplace old comme vault familial/ })).toBeTruthy()
  await ui.press({ key: 'admin-kind-remote' })
  await ui.input({ key: 'admin-name', text: 'fam', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27124', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'KEY-FAM', kind: 'change' })
  await ui.press({ key: 'admin-self-signed-box' })
  await ui.press({ key: 'admin-register-submit' })
  const reg = await eventually(async () => fam.runs.find(argv => argv[2] === 'register-family'))
  expect(reg?.slice(2)).toEqual([
    'register-family',
    '--name',
    'fam',
    '--base-url',
    'https://10.8.0.1:27124',
    '--tls-insecure',
    '--description',
    'Vault distant enregistré depuis le panneau des vaults',
    '--expect-vault',
    'old',
    '--workspace',
    '/work/project',
  ])
  // The key went on stdin, never on the command line, and no MCP tool registered it.
  expect(fam.stdins[fam.runs.indexOf(reg!)]).toBe('KEY-FAM')
  expect(fam.runs.some(argv => argv.includes('KEY-FAM'))).toBe(false)
  expect(calls.some(c => c.tool === 'register_remote_vault')).toBe(false)
  expect(toasts).toContain('fam est enregistré et devient le vault familial.')
  // Back to the family section, the new vault chosen; the key gone from the form.
  expect(await eventually(() => ui.find({ type: 'Button', key: 'family-register-link' }))).toBeTruthy()
  expect(JSON.stringify(await ui.drawn()).includes('KEY-FAM')).toBe(false)
  await ui.unmount()
})

test('a refused family registration writes nothing, and the key is not given back to the form', async ($, on) => {
  const toasts: string[] = []
  const calls = wire(on, { list: LIST, toasts, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  const fam = { familyVault: null as string | null, allow: false, saved: false, openVaults: [] as string[], vaults: ['notes'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-register' })
  await ui.press({ key: 'admin-family-check' })
  await ui.input({ key: 'admin-name', text: 'fam', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27124', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'KEY-NO', kind: 'change' })
  // Another window declares a family vault meanwhile: the script refuses.
  expect(await eventually(async () => fam.runs.some(argv => argv[2] === 'status'))).toBeTruthy()
  fam.familyVault = 'other'
  await ui.press({ key: 'admin-register-submit' })
  expect(await eventually(async () => fam.runs.some(argv => argv[2] === 'register-family'))).toBeTruthy()
  expect(await eventually(() => ui.find({ type: 'Text', text: /the family vault changed/ }))).toBeTruthy()
  expect(fam.vaults).toEqual(['notes'])
  expect(calls.some(c => c.tool === 'register_remote_vault')).toBe(false)
  const keyField = nodesOf(await ui.drawn()).find(n => n.type === 'Input' && keyOf(n) === 'admin-apiKey')
  expect(keyField?.props?.value).toBe('')
  expect(JSON.stringify(await ui.drawn()).includes('KEY-NO')).toBe(false)
  expect(toasts).toContain('La clé a été effacée du formulaire : recollez-la pour réessayer.')
  await ui.unmount()
})

test('a family registration carries the family vault the form showed as --expect-vault', async ($, on) => {
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  const fam = { familyVault: 'a' as string | null, allow: false, saved: false, openVaults: [] as string[], vaults: ['notes', 'a'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-register' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'admin-family-check' }))).toBeTruthy()
  await ui.press({ key: 'admin-family-check' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Remplace a comme vault familial/ }))).toBeTruthy()
  await ui.input({ key: 'admin-name', text: 'fam', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27124', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'KEY-A', kind: 'change' })
  // The press carries what the form showed: --expect-vault a.
  await ui.press({ key: 'admin-register-submit' })
  const reg = await eventually(async () => fam.runs.find(argv => argv[2] === 'register-family'))
  expect(reg?.slice(reg.indexOf('--expect-vault'), reg.indexOf('--expect-vault') + 2)).toEqual(['--expect-vault', 'a'])
  await ui.unmount()
})

test('a family registration with no answer from the script leaves the key out of the form and reads the state again', async ($, on) => {
  wire(on, { list: LIST, env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  // register-family times out: no answer at all.
  const fam = { familyVault: null as string | null, allow: false, saved: false, openVaults: [] as string[], vaults: ['notes'], runs: [] as (readonly string[])[], noAnswer: true }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-register' })
  expect(await eventually(async () => fam.runs.some(argv => argv[2] === 'status'))).toBeTruthy()
  await ui.press({ key: 'admin-family-check' })
  await ui.input({ key: 'admin-name', text: 'fam', kind: 'change' })
  await ui.input({ key: 'admin-port', text: '27124', kind: 'change' })
  await ui.input({ key: 'admin-apiKey', text: 'KEY-LOST', kind: 'change' })
  const reads = fam.runs.filter(argv => argv[2] === 'status').length
  await ui.press({ key: 'admin-register-submit' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /timed out/ }))).toBeTruthy()
  expect(await eventually(async () => fam.runs.filter(argv => argv[2] === 'status').length > reads)).toBeTruthy()
  const keyField = nodesOf(await ui.drawn()).find(n => n.type === 'Input' && keyOf(n) === 'admin-apiKey')
  expect(keyField?.props?.value).toBe('')
  expect(JSON.stringify(await ui.drawn()).includes('KEY-LOST')).toBe(false)
  await ui.unmount()
})

test('an open-vault entry the router no longer registers is shown so that it can be taken out', async ($, on) => {
  wire(on, { list: LIST })
  const fam = { familyVault: null as string | null, allow: false, saved: false, openVaults: ['gone'], vaults: ['notes', 'docs'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-access' })
  expect(await eventually(() => ui.find({ type: 'Button', key: 'access-open-gone-off' }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /N’est plus enregistré/ })).toBeTruthy()
  await ui.press({ key: 'access-open-gone-off' })
  expect(fam.runs.at(-1)?.slice(2)).toEqual(['open', '--vault', 'gone', '--off', '--workspace', '/work/project'])
  expect(fam.openVaults).toEqual([])
  await ui.unmount()
})

test('activated here while the console forbids it reads as suspended, not off', async ($, on) => {
  wire(on, { list: LIST })
  const fam = { familyVault: 'family' as string | null, allow: false, saved: true, openVaults: [] as string[], vaults: ['notes', 'docs', 'family'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  expect(await eventually(() => ui.find({ type: 'Text', text: 'family : activé ici, suspendu par l’Administration' }))).toBeTruthy()
  await ui.unmount()
})

test('with a router declared by hand, the family settings are unavailable and the script never runs', async ($, on) => {
  mock.env(on, {})
  mock.clock(on)
  on('mcp.call', (_, e) => {
    if (e.server === 'plugin:obsidian-router:router') {
      return notConnected(e.server, e.tool)
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify(LIST) }], isError: false } }
  })
  on('command.register', () => ({ value: { command: 'vaults' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))
  const fam = { familyVault: 'family' as string | null, allow: true, saved: true, openVaults: [] as string[], vaults: ['notes', 'family'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-admin' })
  await ui.press({ key: 'admin-sec-access' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /Indisponible : ce panneau ne parle pas au routeur intégré/ }))).toBeTruthy()
  expect(fam.runs).toEqual([])
  await ui.unmount()
})

test('with no family vault declared, the Configuration tab has no family section', async ($, on) => {
  wire(on, { list: LIST })
  const fam = { familyVault: null as string | null, allow: true, saved: false, openVaults: [] as string[], vaults: ['notes', 'docs'], runs: [] as (readonly string[])[] }
  familyScript(on, fam)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  expect(await eventually(() => fam.runs.length > 0)).toBeTruthy()
  expect(nodesOf(await ui.drawn()).some(n => keyOf(n) === 'config-family')).toBe(false)
  await ui.unmount()
})

test('the Configuration tab sets the enrichment mode, the primary rights, the lock and the conventions, for this workspace', async ($, on) => {
  const list = { ...LIST, autoEnrichMode: 'ClaudeAsk', workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'writable' } }
  const installed = new Set(['source-type', 'bilingual'])
  const calls = wire(on, {
    list,
    answers: {
      // Read-only: the library (retired ones left out) and the file in force.
      audit_vault_conventions: () => ({
        library: ['source-type', 'heading-hierarchy', 'languages'],
        conventionsFile: 'CLAUDE.md',
        candidates: [{ path: 'CLAUDE.md', conventions: [...installed] }],
        languages: ['fr'],
      }),
      install_conventions: (args: { ids: string[] }) => {
        args.ids.forEach(id => installed.add(id))

        return { installed: args.ids, verified: true }
      },
    },
  })
  hooksScript(on, { enabled: [], global: [], runs: [] })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  // The sections, in order: the hooks, the enrichment, the primary's rights, the reachable vaults, the conventions.
  const keys = nodesOf(await ui.drawn()).map(n => keyOf(n))
  const order = ['config-hooks', 'config-enrich', 'config-rights', 'config-lock', 'config-conventions'].map(k => keys.indexOf(k))
  expect(order.every(at => at >= 0)).toBe(true)
  expect([...order].sort((x, y) => x - y)).toEqual(order)
  // The enrichment: kept for the workspace (persist), FullAuto never offered.
  expect(await ui.find({ type: 'Button', key: 'enrich-FullAuto' })).toBeFalsy()
  await ui.press({ key: 'enrich-Hybrid' })
  expect(calls.find(c => c.tool === 'set_auto_enrich_mode')?.args).toEqual({ mode: 'Hybrid', persist: true })
  // The primary's rights: its three radios, a press sets the tier.
  await ui.press({ key: 'tier-soft-main' })
  expect(calls.find(c => c.tool === 'set_primary_vault_mode')?.args).toEqual({ vault: 'main', mode: 'soft' })
  // The lock: the primary only, kept for the workspace; then all the bound vaults again.
  // The router records the lock on the binding: the read-back draws it.
  list.workspaceBinding.locked = true
  await ui.press({ key: 'lock-primary' })
  expect(calls.find(c => c.tool === 'lock_vault')?.args).toEqual({ vault: 'main', persist: true })
  await eventually(async () => (await ui.find({ key: 'lock-box-primary' }))?.props?.backgroundColor === 'diffAddedDimmed')
  await ui.press({ key: 'lock-all' })
  expect(calls.find(c => c.tool === 'unlock_vaults')?.args).toEqual({ persist: true })
  // The conventions: read with audit_vault_conventions, a read-only tool (auto mode refused the
  // dry run of install_conventions, a write tool, the maintainer on v0.119.1) — no dry run is sent;
  // the retired one left out; "languages", absent, is told and has no box to press; a
  // missing one is ticked, saved, and the list is read again.
  expect(calls.find(c => c.tool === 'audit_vault_conventions')?.args).toEqual({ vault: 'main' })
  expect(calls.some(c => c.tool === 'install_conventions' && c.args.dryRun)).toBe(false)
  expect(await ui.find({ key: 'conv-row-bilingual' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'conv-languages' })).toBeFalsy()
  expect((await ui.find({ type: 'Button', key: 'conv-source-type' }))?.props?.label).toBe('☑ source-type')
  await ui.press({ key: 'conv-heading-hierarchy' })
  expect(calls.some(c => c.tool === 'install_conventions')).toBe(false)
  await ui.press({ key: 'conv-save' })
  expect(calls.find(c => c.tool === 'install_conventions')?.args).toEqual({ vault: 'main', ids: ['heading-hierarchy'] })
  await eventually(async () => !(await ui.find({ type: 'Button', key: 'conv-save' })))
  expect((await ui.find({ type: 'Button', key: 'conv-heading-hierarchy' }))?.props?.label).toBe('☑ heading-hierarchy')
  await ui.unmount()
})

// The Configuration tab's conventions, on a vault that holds two of five: what
// the router's audit answers, and an install_conventions that records what it
// is asked (ids installed, `remove` removed) the way the router answers it.
function conventionsVault(on: On, held: string[], more: Partial<Parameters<typeof wire>[1]> = {}) {
  const installed = new Set(held)
  const state: Parameters<typeof wire>[1] = {
    list: LIST,
    answers: {
      audit_vault_conventions: () => ({
        library: ['claim-citations', 'heading-hierarchy', 'languages', 'log-discipline', 'source-type'],
        conventionsFile: 'CLAUDE.md',
        candidates: [{ path: 'CLAUDE.md', conventions: [...installed] }],
        languages: installed.has('languages') ? ['fr'] : null,
      }),
      install_conventions: (args: { ids: string[]; remove?: string[] }) => {
        const removed = (args.remove ?? []).filter(id => installed.has(id))
        args.ids.forEach(id => installed.add(id))
        removed.forEach(id => installed.delete(id))

        return { installed: args.ids, removed, notPresent: (args.remove ?? []).filter(id => !removed.includes(id)), verified: true }
      },
    },
    ...more,
  }
  const calls = wire(on, state)
  const launched: (readonly string[])[] = []
  hooksScript(on, { enabled: [], global: [], runs: [], launched })

  return { calls, state, installed, launched, saves: () => calls.filter(c => c.tool === 'install_conventions') }
}

// The conventions' boxes as drawn: `☑ source-type`, … in the list's order.
async function conventionBoxes(ui: { drawn(): Promise<unknown> }) {
  const rows = nodesOf(await ui.drawn()).filter(n => keyOf(n)?.startsWith('conv-row-'))

  return rows.map(row => {
    const id = keyOf(row)!.slice('conv-row-'.length)
    const box = nodesOf(row).find(n => keyOf(n) === `conv-${id}`) as Drawn

    return (box.props?.label as string | undefined) ?? textOf(nodesOf(box).find(n => n.type === 'Text') as Drawn)
  })
}

// The line that counts what is pending, or null when nothing is.
async function pendingLine(ui: { drawn(): Promise<unknown> }) {
  const box = nodesOf(await ui.drawn()).find(n => keyOf(n) === 'conv-pending')

  return box ? textOf(nodesOf(box).find(n => n.type === 'Text') as Drawn) : null
}

test('each convention of the primary vault is a line: its box, its name, what it is for, a link to its page', async ($, on) => {
  conventionsVault(on, ['source-type', 'log-discipline'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  expect(await conventionBoxes(ui)).toEqual(['☐ claim-citations', '☐ heading-hierarchy', '☐ languages', '☑ log-discipline', '☑ source-type'])
  const nodes = nodesOf(await ui.drawn())
  for (const id of ['claim-citations', 'heading-hierarchy', 'languages', 'log-discipline', 'source-type']) {
    const row = nodesOf(nodes.find(n => keyOf(n) === `conv-row-${id}`))
    // The sentence is the creation form's (`convention.<id>.what`), not a second copy.
    expect(textOf(row.find(n => keyOf(n) === `conv-what-${id}`) as Drawn).length).toBeGreaterThan(20)
    expect(row.find(n => keyOf(n) === `conv-doc-${id}`)?.props?.label).toBe('Documentation')
  }
  expect(await ui.find({ type: 'Text', text: /^La page précise ce qui est cité, déduit ou rédigé/ })).toBeTruthy()
  // The section keeps its title and its count of what the FILE holds.
  expect(await ui.find({ type: 'Text', text: /^2 sur 5 dans main$/ })).toBeTruthy()
  // Nothing pending: no summary, no Enregistrer, no Annuler.
  expect(await pendingLine(ui)).toBeNull()
  expect(await ui.find({ type: 'Button', key: 'conv-save' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'conv-cancel' })).toBeFalsy()
  await ui.unmount()
})

test('ticking and unticking a convention writes nothing: a draft, counted on one line, that Annuler drops', async ($, on) => {
  const { calls, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  const sent = calls.length
  await ui.press({ key: 'conv-heading-hierarchy' })
  expect(await pendingLine(ui)).toBe('1 à installer')
  await ui.press({ key: 'conv-claim-citations' })
  await ui.press({ key: 'conv-log-discipline' })
  expect(await conventionBoxes(ui)).toEqual(['☑ claim-citations', '☑ heading-hierarchy', '☐ languages', '☐ log-discipline', '☑ source-type'])
  expect(await pendingLine(ui)).toBe('2 à installer, 1 à retirer')
  expect((await ui.find({ type: 'Button', key: 'conv-save' }))?.props?.label).toBe('Enregistrer')
  expect((await ui.find({ type: 'Button', key: 'conv-cancel' }))?.props?.label).toBe('Annuler')
  // A box put back to what the file holds is no longer pending.
  await ui.press({ key: 'conv-claim-citations' })
  expect(await pendingLine(ui)).toBe('1 à installer, 1 à retirer')
  await ui.press({ key: 'conv-heading-hierarchy' })
  expect(await pendingLine(ui)).toBe('1 à retirer')
  // The count of the file's own state does not move with the draft.
  expect(await ui.find({ type: 'Text', text: /^2 sur 5 dans main$/ })).toBeTruthy()
  // Annuler: the boxes are the file's again, and the two buttons are gone.
  await ui.press({ key: 'conv-heading-hierarchy' })
  await ui.press({ key: 'conv-cancel' })
  expect(await conventionBoxes(ui)).toEqual(['☐ claim-citations', '☐ heading-hierarchy', '☐ languages', '☑ log-discipline', '☑ source-type'])
  expect(await pendingLine(ui)).toBeNull()
  expect(await ui.find({ type: 'Button', key: 'conv-save' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'conv-cancel' })).toBeFalsy()
  // All these presses, and not one call about the conventions: no write, no
  // read either. (The pane's own refresh of the vault list is not theirs.)
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
  expect(saves()).toEqual([])
  expect(calls.slice(sent).filter(c => c.tool !== 'list_vaults').map(c => c.tool)).toEqual([])
  await ui.unmount()
})

test('Enregistrer sends exactly the draft in ONE call — the ticked to install, the unticked to remove — then reads again and drops the draft', async ($, on) => {
  const { calls, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  const reads = () => calls.filter(c => c.tool === 'audit_vault_conventions').length
  const readBefore = reads()
  await ui.press({ key: 'conv-heading-hierarchy' })
  await ui.press({ key: 'conv-log-discipline' })
  // Ticked then put back: not part of what is sent.
  await ui.press({ key: 'conv-claim-citations' })
  await ui.press({ key: 'conv-claim-citations' })
  await ui.press({ key: 'conv-save' })
  await eventually(async () => !(await ui.find({ type: 'Button', key: 'conv-save' })))
  expect(saves().map(c => c.args)).toEqual([{ vault: 'main', ids: ['heading-hierarchy'], remove: ['log-discipline'] }])
  // Read again, drawn from the file, nothing pending.
  expect(reads()).toBeGreaterThan(readBefore)
  expect(await conventionBoxes(ui)).toEqual(['☐ claim-citations', '☑ heading-hierarchy', '☐ languages', '☐ log-discipline', '☑ source-type'])
  expect(await pendingLine(ui)).toBeNull()
  // An install alone carries no `remove` word; a removal alone, no id to install.
  await ui.press({ key: 'conv-claim-citations' })
  await ui.press({ key: 'conv-save' })
  await eventually(async () => !(await ui.find({ type: 'Button', key: 'conv-save' })))
  await ui.press({ key: 'conv-source-type' })
  await ui.press({ key: 'conv-save' })
  await eventually(async () => !(await ui.find({ type: 'Button', key: 'conv-save' })))
  expect(saves().slice(1).map(c => c.args)).toEqual([
    { vault: 'main', ids: ['claim-citations'] },
    { vault: 'main', ids: [], remove: ['source-type'] },
  ])
  await ui.unmount()
})

test('a save the router refuses is said in plain words, and the draft is kept', async ($, on) => {
  const { state, saves } = conventionsVault(on, ['source-type', 'log-discipline'], { refuseText: 'CLAUDE.md changed since it was read, so nothing was written.' })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-heading-hierarchy' })
  await ui.press({ key: 'conv-log-discipline' })
  state.refuse = 'install_conventions'
  await ui.press({ key: 'conv-save' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /changed since it was read, so nothing was written/ }))).toBeTruthy()
  expect(saves().length).toBe(1)
  // The draft is still there, box for box, with its two buttons.
  expect(await conventionBoxes(ui)).toEqual(['☐ claim-citations', '☑ heading-hierarchy', '☐ languages', '☐ log-discipline', '☑ source-type'])
  expect(await pendingLine(ui)).toBe('1 à installer, 1 à retirer')
  expect(await ui.find({ type: 'Button', key: 'conv-save' })).toBeTruthy()
  // The same press, once the router answers, sends the same draft.
  state.refuse = undefined
  await ui.press({ key: 'conv-save' })
  await eventually(async () => !(await ui.find({ type: 'Button', key: 'conv-save' })))
  expect(saves().at(-1)?.args).toEqual({ vault: 'main', ids: ['heading-hierarchy'], remove: ['log-discipline'] })
  await ui.unmount()
})

test('a router that does not confirm a removal (older than `remove`) is not believed: said, and the draft kept', async ($, on) => {
  const { state } = conventionsVault(on, ['source-type', 'log-discipline'])
  // An older router: it ignores `remove` and answers as for an install.
  state.answers!.install_conventions = (args: { ids: string[] }) => ({ installed: args.ids, verified: true })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-source-type' })
  await ui.press({ key: 'conv-save' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Le routeur n'a pas confirmé le retrait de : source-type\./ }))).toBeTruthy()
  expect(await pendingLine(ui)).toBe('1 à retirer')
  expect((await ui.find({ type: 'Button', key: 'conv-source-type' }))?.props?.label).toBe('☐ source-type')
  await ui.unmount()
})

test('"languages" needs a value: absent, its box cannot be ticked here and the line says how; installed, it is unticked like the others', async ($, on) => {
  const { saves } = conventionsVault(on, ['source-type'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  // Absent: a box drawn as text, no button, and the way to install it.
  expect(await ui.find({ type: 'Button', key: 'conv-languages' })).toBeFalsy()
  expect((await conventionBoxes(ui))[2]).toBe('☐ languages')
  const row = nodesOf(nodesOf(await ui.drawn()).find(n => keyOf(n) === 'conv-row-languages'))
  expect(textOf(nodesOf(row.find(n => keyOf(n) === 'conv-ask-languages')).find(n => n.type === 'Text') as Drawn)).toMatch(/^à installer avec \/obsidian-router:conventions/)
  expect(row.find(n => keyOf(n) === 'conv-doc-languages')).toBeTruthy()
  expect(saves()).toEqual([])
  await ui.unmount()
})

test('"languages" installed is unticked and removed like any other convention', async ($, on) => {
  const { saves } = conventionsVault(on, ['source-type', 'languages'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-languages' }))
  expect((await ui.find({ type: 'Button', key: 'conv-languages' }))?.props?.label).toBe('☑ languages')
  expect(await ui.find({ key: 'conv-ask-languages' })).toBeFalsy()
  await ui.press({ key: 'conv-languages' })
  expect(await pendingLine(ui)).toBe('1 à retirer')
  // Unticked by mistake: its box still answers, the draft is put back.
  await ui.press({ key: 'conv-languages' })
  expect(await pendingLine(ui)).toBeNull()
  await ui.press({ key: 'conv-languages' })
  await ui.press({ key: 'conv-save' })
  await eventually(async () => !(await ui.find({ type: 'Button', key: 'conv-save' })))
  expect(saves().map(c => c.args)).toEqual([{ vault: 'main', ids: [], remove: ['languages'] }])
  // Removed: its box is text again, with the way to install it.
  expect(await ui.find({ type: 'Button', key: 'conv-languages' })).toBeFalsy()
  await ui.unmount()
})

// Holds the next answer of one tool until the returned function is called.
// `early`: what the answer says is fixed when the call arrives, not when it is
// released — an answer that is OLD by the time it lands.
function holdNext(state: Parameters<typeof wire>[1], tool: string, early = false) {
  const answer = state.answers![tool] as (args: unknown) => unknown
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  state.answers![tool] = async (args: unknown) => {
    state.answers![tool] = answer
    const then = early ? answer(args) : undefined
    await gate

    return early ? then : answer(args)
  }

  return release
}

test('a read of the conventions that lands after a newer one does not put the older state back', async ($, on) => {
  const { calls, state, installed } = conventionsVault(on, ['source-type'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const reads = () => calls.filter(c => c.tool === 'audit_vault_conventions').length
  // The first read carries "source-type alone" and is held.
  const release = holdNext(state, 'audit_vault_conventions', true)
  await ui.press({ key: 'nav-config' })
  await eventually(async () => reads() === 1)
  // The file changes; a second read answers at once with the new state.
  installed.add('log-discipline')
  await ui.press({ key: 'nav-vaults' })
  await ui.press({ key: 'nav-config' })
  await eventually(async () => (await ui.find({ type: 'Button', key: 'conv-log-discipline' }))?.props?.label === '☑ log-discipline')
  // The first one lands now, late.
  release()
  for (let i = 0; i < 200; i += 1) await Promise.resolve()
  expect((await ui.find({ type: 'Button', key: 'conv-log-discipline' }))?.props?.label).toBe('☑ log-discipline')
  expect(await ui.find({ type: 'Text', text: /^2 sur 5 dans main$/ })).toBeTruthy()
  await ui.unmount()
})

test('while a save is under way — the write, then the read after it — the boxes and a second Enregistrer do nothing', async ($, on) => {
  const { calls, state, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-heading-hierarchy' })
  const reads = () => calls.filter(c => c.tool === 'audit_vault_conventions').length
  const readBefore = reads()
  // The write answers at once; the read that follows it is held.
  const release = holdNext(state, 'audit_vault_conventions')
  await ui.press({ key: 'conv-save' })
  await eventually(async () => reads() > readBefore)
  expect(saves().length).toBe(1)
  // Written, not read again yet: the pane still draws the draft. A box pressed
  // now was not in what was sent; a second Enregistrer would send it again.
  await ui.press({ key: 'conv-claim-citations' })
  if (await ui.find({ type: 'Button', key: 'conv-save' })) {
    await ui.press({ key: 'conv-save' })
  }
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
  expect(saves().length).toBe(1)
  release()
  await eventually(async () => (await conventionBoxes(ui))[1] === '☑ heading-hierarchy' && (await pendingLine(ui)) === null)
  expect(await conventionBoxes(ui)).toEqual(['☐ claim-citations', '☑ heading-hierarchy', '☐ languages', '☑ log-discipline', '☑ source-type'])
  expect(saves().map(c => c.args)).toEqual([{ vault: 'main', ids: ['heading-hierarchy'] }])
  // Over: the boxes answer again.
  await ui.press({ key: 'conv-claim-citations' })
  expect(await pendingLine(ui)).toBe('1 à installer')
  await ui.unmount()
})

test('Annuler pressed while the save is being written does not drop a draft the answer then leaves unmet', async ($, on) => {
  const { state, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  // The router answers, but confirms nothing of what was asked.
  state.answers!.install_conventions = () => ({ installed: [], alreadyPresent: [], unknown: ['heading-hierarchy'], verified: true })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-heading-hierarchy' })
  const release = holdNext(state, 'install_conventions')
  await ui.press({ key: 'conv-save' })
  await eventually(async () => saves().length === 1)
  if (await ui.find({ type: 'Button', key: 'conv-cancel' })) {
    await ui.press({ key: 'conv-cancel' })
  }
  release()
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Le routeur n'a pas confirmé l'installation de : heading-hierarchy\./ }))).toBeTruthy()
  expect(await pendingLine(ui)).toBe('1 à installer')
  await ui.unmount()
})

test('an install the router does not confirm (an id it reports unknown beside `verified: true`) is not counted as done', async ($, on) => {
  const { state, installed } = conventionsVault(on, ['source-type', 'log-discipline'])
  // A router whose library is older than the panel's list: one id installed,
  // the other returned in `unknown` — and `verified: true` all the same.
  state.answers!.install_conventions = (args: { ids: string[] }) => {
    const known = args.ids.filter(id => id !== 'claim-citations')
    known.forEach(id => installed.add(id))

    return { installed: known, alreadyPresent: [], unknown: args.ids.filter(id => id === 'claim-citations'), removed: [], notPresent: [], verified: true }
  }
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-heading-hierarchy' })
  await ui.press({ key: 'conv-claim-citations' })
  await ui.press({ key: 'conv-save' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Le routeur n'a pas confirmé l'installation de : claim-citations\./ }))).toBeTruthy()
  // What was done is the file's; what was not is still asked.
  await eventually(async () => (await pendingLine(ui)) === '1 à installer')
  expect(await ui.find({ type: 'Text', text: /^3 sur 5 dans main$/ })).toBeTruthy()
  expect(await conventionBoxes(ui)).toEqual(['☑ claim-citations', '☑ heading-hierarchy', '☐ languages', '☑ log-discipline', '☑ source-type'])
  await ui.unmount()
})

test('a box whose wish the file already meets leaves the draft at the next read: it does not come back when the file changes again', async ($, on) => {
  const { installed, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const reopen = async () => {
    await ui.press({ key: 'nav-vaults' })
    await ui.press({ key: 'nav-config' })
  }
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-log-discipline' })
  await ui.press({ key: 'conv-heading-hierarchy' })
  expect(await pendingLine(ui)).toBe('1 à installer, 1 à retirer')
  // Someone removes log-discipline from the file by another way.
  installed.delete('log-discipline')
  await reopen()
  await eventually(async () => (await pendingLine(ui)) === '1 à installer')
  // …and puts it back. The removal asked earlier was met and is gone: it must
  // not ride along with the save of the other box.
  installed.add('log-discipline')
  await reopen()
  await eventually(async () => (await conventionBoxes(ui))[3] === '☑ log-discipline')
  expect(await pendingLine(ui)).toBe('1 à installer')
  await ui.press({ key: 'conv-save' })
  await eventually(async () => (await pendingLine(ui)) === null)
  expect(saves().map(c => c.args)).toEqual([{ vault: 'main', ids: ['heading-hierarchy'] }])
  await ui.unmount()
})

test('a read of the conventions that never answers is given up: the save lets go, and the boxes answer again', async ($, on) => {
  const { calls, state, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-heading-hierarchy' })
  const reads = () => calls.filter(c => c.tool === 'audit_vault_conventions').length
  const readBefore = reads()
  // The read that follows the write is held and never released.
  holdNext(state, 'audit_vault_conventions')
  await ui.press({ key: 'conv-save' })
  await eventually(async () => reads() > readBefore)
  expect(saves().length).toBe(1)
  // Past the read's time limit, it counts as a failed read, said as one.
  await state.clock!.advance(15_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /ne répond pas \(délai dépassé\)/ }))).toBeTruthy()
  // The tab opened again reads again, and this read answers.
  await ui.press({ key: 'nav-vaults' })
  await ui.press({ key: 'nav-config' })
  await eventually(async () => (await ui.find({ type: 'Button', key: 'conv-heading-hierarchy' }))?.props?.label === '☑ heading-hierarchy')
  // The save no longer holds the boxes.
  await ui.press({ key: 'conv-claim-citations' })
  expect(await pendingLine(ui)).toBe('1 à installer')
  await ui.unmount()
})

test('a new session does not inherit a save the last one left waiting: its boxes answer', async ($, on) => {
  const { state, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-heading-hierarchy' })
  // The write itself is held: the save holds the conventions.
  const release = holdNext(state, 'install_conventions')
  await ui.press({ key: 'conv-save' })
  await eventually(async () => saves().length === 1)
  // The session starts again (a plugin update reloads the module's session).
  await begin($)
  await ui.press({ key: 'nav-vaults' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-claim-citations' }))
  await ui.press({ key: 'conv-claim-citations' })
  expect(await pendingLine(ui)).toMatch(/à installer/)
  // The new session saves in its turn, and its write is held too.
  const before = saves().length
  const releaseNew = holdNext(state, 'install_conventions')
  await ui.press({ key: 'conv-save' })
  await eventually(async () => saves().length === before + 1)
  // The old session's save comes back now: it must not let go of a hold that
  // is no longer its own. A box pressed after it (an installed convention,
  // which would show as "à retirer") must still do nothing.
  release()
  for (let i = 0; i < 300; i += 1) await Promise.resolve()
  if (await ui.find({ type: 'Button', key: 'conv-log-discipline' })) {
    await ui.press({ key: 'conv-log-discipline' })
  }
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
  expect((await pendingLine(ui)) ?? '').not.toMatch(/à retirer/)
  releaseNew()
  await eventually(async () => (await pendingLine(ui)) === null)
  await ui.unmount()
})

test('a save lets go only when the NEWEST read has answered — not when its own, overtaken, comes back', async ($, on) => {
  const { calls, state, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-heading-hierarchy' })
  const reads = () => calls.filter(c => c.tool === 'audit_vault_conventions').length
  const readBefore = reads()
  // The save's own read is held…
  const releaseOwn = holdNext(state, 'audit_vault_conventions')
  await ui.press({ key: 'conv-save' })
  await eventually(async () => reads() === readBefore + 1)
  // …and so is the newer one the reopened tab starts.
  const releaseNewer = holdNext(state, 'audit_vault_conventions')
  await ui.press({ key: 'nav-vaults' })
  await ui.press({ key: 'nav-config' })
  await eventually(async () => reads() === readBefore + 2)
  // The overtaken read comes back: the list drawn is still the old one.
  releaseOwn()
  for (let i = 0; i < 200; i += 1) await Promise.resolve()
  if (await ui.find({ type: 'Button', key: 'conv-claim-citations' })) {
    await ui.press({ key: 'conv-claim-citations' })
  }
  if (await ui.find({ type: 'Button', key: 'conv-save' })) {
    await ui.press({ key: 'conv-save' })
  }
  for (let i = 0; i < 200; i += 1) await Promise.resolve()
  expect(saves().length).toBe(1)
  releaseNewer()
  await eventually(async () => (await conventionBoxes(ui))[1] === '☑ heading-hierarchy' && (await pendingLine(ui)) === null)
  expect(await conventionBoxes(ui)).toEqual(['☐ claim-citations', '☑ heading-hierarchy', '☐ languages', '☑ log-discipline', '☑ source-type'])
  // Now the boxes answer.
  await ui.press({ key: 'conv-claim-citations' })
  expect(await pendingLine(ui)).toBe('1 à installer')
  await ui.unmount()
})

test('a wish for a convention the router no longer lists is kept apart: said, never sent, dropped by Annuler', async ($, on) => {
  const { state, installed, saves } = conventionsVault(on, ['source-type', 'log-discipline'])
  const audit = state.answers!.audit_vault_conventions as () => { library: string[] }
  // The router does not install claim-citations (an id it does not know)…
  state.answers!.install_conventions = (args: { ids: string[] }) => {
    const known = args.ids.filter(id => id !== 'claim-citations')
    known.forEach(id => installed.add(id))
    // …and from now on its library no longer lists it.
    state.answers!.audit_vault_conventions = () => {
      const said = audit()

      return { ...said, library: said.library.filter(id => id !== 'claim-citations') }
    }

    return { installed: known, alreadyPresent: [], unknown: ['claim-citations'], removed: [], notPresent: [], verified: true }
  }
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-heading-hierarchy' })
  await ui.press({ key: 'conv-claim-citations' })
  await ui.press({ key: 'conv-save' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Le routeur n'a pas confirmé l'installation de : claim-citations\./ }))).toBeTruthy()
  // Its row is gone with the router's list; the wish is not: it is said.
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Demandé, mais plus proposé par le routeur : claim-citations\./ }))).toBeTruthy()
  expect(await conventionBoxes(ui)).toEqual(['☑ heading-hierarchy', '☐ languages', '☑ log-discipline', '☑ source-type'])
  // Nothing to send: no Enregistrer, no count — Annuler alone.
  expect(await ui.find({ type: 'Button', key: 'conv-save' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'conv-cancel' })).toBeTruthy()
  expect(saves().length).toBe(1)
  await ui.press({ key: 'conv-cancel' })
  await eventually(async () => !(await ui.find({ type: 'Text', text: /^Demandé, mais plus proposé/ })))
  expect(await ui.find({ type: 'Button', key: 'conv-cancel' })).toBeFalsy()
  expect(saves().length).toBe(1)
  await ui.unmount()
})

// Every convention the router ships, by id. tests/conventions-docs.test.mjs
// reads this list from this file and compares it with the snippet directory:
// a convention added, renamed or retired without this line following fails
// there, so the test below cannot quietly cover a part of the library.
const ALL_CONVENTION_IDS = [
  'auto-enrichment',
  'claim-citations',
  'default-vault-health-check',
  'description-frontmatter',
  'family-routing',
  'heading-hierarchy',
  'languages',
  'log-discipline',
  'path-disambiguation',
  'prompt-status',
  'roadmap-discipline',
  'source-type',
  'temporal-validity',
  'wiki-query-first',
]

test('the Configuration tab: a list that is not the whole of the rules shows no box, and loses nothing of the draft', async ($, on) => {
  const { state } = conventionsVault(on, ['source-type'], {})
  const whole = state.answers!.audit_vault_conventions as () => Record<string, unknown>
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const reopen = async () => {
    await ui.press({ key: 'nav-vaults' })
    await ui.press({ key: 'nav-config' })
  }
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  await ui.press({ key: 'conv-source-type' })
  const pending = await pendingLine(ui)
  expect(pending).not.toBeNull()
  for (const more of [{ complete: false, candidates: [] }, { canonicalFile: 'wiki-meta/conventions.md', candidates: [] }]) {
    state.answers!.audit_vault_conventions = () => ({ ...whole(), ...more })
    await reopen()
    await eventually(() => ui.find({ key: 'config-conventions-doubt' }))
    expect(await ui.find({ type: 'Button', key: 'conv-source-type' })).toBeFalsy()
  }
  state.answers!.audit_vault_conventions = whole
  await reopen()
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  expect(await pendingLine(ui)).toBe(pending)
  await ui.unmount()
})

test("every convention's Documentation link opens its own page on GitHub", async ($, on) => {
  const { state, launched } = conventionsVault(on, ['source-type'], { env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } })
  // The whole library, as the router ships it.
  state.answers!.audit_vault_conventions = () => ({
    library: ALL_CONVENTION_IDS,
    conventionsFile: 'CLAUDE.md',
    candidates: [{ path: 'CLAUDE.md', conventions: ['source-type'] }],
    languages: null,
  })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-source-type' }))
  // Every row drawn, read from the pane — not a sample of ids named here.
  const ids = nodesOf(await ui.drawn())
    .map(n => keyOf(n))
    .filter((key): key is string => typeof key === 'string' && key.startsWith('conv-row-'))
    .map(key => key.slice('conv-row-'.length))
  expect(ids).toEqual(ALL_CONVENTION_IDS)
  for (const id of ids) {
    const before = launched.length
    await ui.press({ key: `conv-doc-${id}` })
    await eventually(async () => launched.length > before)
    expect(launched.at(-1)?.at(-1)).toBe(`https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/conventions/${id}.md`)
  }
  // A link opens a page: it is not a change to save.
  expect(await pendingLine(ui)).toBeNull()
  await ui.unmount()
})

test('the Configuration tab sets the search scope: three choices, one per line, the one in force ticked (router v0.124.0+)', async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'writable', searchScope: 'ask' } }
  const calls = wire(on, {
    list,
    answers: {
      audit_vault_conventions: () => ({ library: [], conventionsFile: 'CLAUDE.md', candidates: [], languages: null }),
      // The router records the choice: the read-back draws what it says.
      set_search_scope_mode: (args: { mode: string }) => {
        list.workspaceBinding.searchScope = args.mode

        return { mode: args.mode, modeInForceHere: args.mode }
      },
    },
  })
  hooksScript(on, { enabled: [], global: [], runs: [] })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  // After the lock, before the conventions.
  const keys = nodesOf(await ui.drawn()).map(n => keyOf(n))
  expect(keys.indexOf('config-search')).toBeGreaterThan(keys.indexOf('config-lock'))
  expect(keys.indexOf('config-search')).toBeLessThan(keys.indexOf('config-conventions'))
  // The three sentences the maintainer wrote, the default ticked.
  expect((await ui.find({ type: 'Button', key: 'config-search-btn-ask' }))?.props?.label).toMatch(/^◉ Autoriser la recherche sur demande dans tous les vaults accessibles, même non liés au workspace$/)
  expect((await ui.find({ type: 'Button', key: 'config-search-btn-auto' }))?.props?.label).toMatch(/^○ Autoriser la recherche automatique dans tous les vaults accessibles, même non liés au workspace$/)
  expect((await ui.find({ type: 'Button', key: 'config-search-btn-never' }))?.props?.label).toMatch(/^○ Ne jamais autoriser de recherches dans des vaults non liés au workspace$/)
  // A press tells the router, and the list is drawn with the choice it recorded.
  await ui.press({ key: 'config-search-btn-never' })
  expect(calls.find(c => c.tool === 'set_search_scope_mode')?.args).toEqual({ mode: 'never', fromVaultPanel: true })
  expect(await eventually(async () => /^◉/.test((await ui.find({ type: 'Button', key: 'config-search-btn-never' }))?.props?.label ?? ''))).toBe(true)
  // Pressing the choice in force asks nothing.
  const before = calls.filter(c => c.tool === 'set_search_scope_mode').length
  await ui.press({ key: 'config-search-btn-never' })
  // Let the press handler run its course before counting: a call it made
  // would have landed within these ticks.
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
  expect(calls.filter(c => c.tool === 'set_search_scope_mode').length).toBe(before)
  await ui.unmount()
})

test("the model's call carrying the panel's mark is refused before the router; its tightening passes; the pane's own click is not stopped", async ($, on) => {
  const list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, primaryMode: 'writable', searchScope: 'ask' } }
  const calls = wire(on, {
    list,
    answers: {
      audit_vault_conventions: () => ({ library: [], conventionsFile: 'CLAUDE.md', candidates: [], languages: null }),
      set_search_scope_mode: (args: { mode: string }) => {
        list.workspaceBinding.searchScope = args.mode

        return { mode: args.mode, modeInForceHere: args.mode }
      },
    },
  })
  hooksScript(on, { enabled: [], global: [], runs: [] })
  // What a call the guard lets past reaches: the tool itself.
  const ran: string[] = []
  on('tool.call', (_, e) => {
    ran.push(e.tool)

    return { result: 'ok' }
  })
  await begin($)
  // The model forging the mark, under the plugin's name, a hand-declared
  // router's, and another server name: each refused, nothing runs.
  for (const tool of [
    'mcp__plugin_obsidian-router_router__set_search_scope_mode',
    'mcp__obsidian-router__set_search_scope_mode',
    'mcp__my_router__set_search_scope_mode',
  ]) {
    const out = await $.tool.call({ tool, mode: 'auto', fromVaultPanel: true }).then(
      r => JSON.stringify(r),
      err => String(err instanceof Error ? err.message : err),
    )
    expect(out).toMatch(/vault panel's own mark/)
  }
  // Even a false mark: the key is the panel's alone.
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__set_search_scope_mode', mode: 'auto', fromVaultPanel: false }).catch(() => undefined)
  // The binding tool takes the mark too (a vault added under "never"): the
  // model's call carrying it is refused, under any server name.
  for (const tool of ['mcp__plugin_obsidian-router_router__confirm_workspace_binding', 'mcp__my_router__confirm_workspace_binding']) {
    const out = await $.tool.call({ tool, vault: 'main', also: ['extra'], fromVaultPanel: true }).then(
      r => JSON.stringify(r),
      err => String(err instanceof Error ? err.message : err),
    )
    expect(out).toMatch(/vault panel's own mark/)
  }
  expect(ran).toEqual([])
  // Another server's tool whose name merely ENDS like ours is not ours.
  await $.tool.call({ tool: 'mcp__other__reset_search_scope_mode', fromVaultPanel: true })
  await $.tool.call({ tool: 'mcp__other__audit_set_search_scope_mode', fromVaultPanel: true })
  await $.tool.call({ tool: 'mcp__other__audit-set_search_scope_mode', fromVaultPanel: true })
  expect(ran).toEqual(['mcp__other__reset_search_scope_mode', 'mcp__other__audit_set_search_scope_mode', 'mcp__other__audit-set_search_scope_mode'])
  ran.length = 0
  // A guard errs towards refusing: a server name ending in `_` is held, and so
  // is a tool literally ending in `__set_search_scope_mode` (accepted).
  for (const tool of ['mcp__my_router___set_search_scope_mode', 'mcp__other__audit__set_search_scope_mode']) {
    const out = await $.tool.call({ tool, fromVaultPanel: true }).then(r => JSON.stringify(r), err => String(err instanceof Error ? err.message : err))
    expect(out).toMatch(/vault panel's own mark/)
  }
  expect(ran).toEqual([])
  ran.length = 0
  // The model binding without the mark passes on to the router.
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__confirm_workspace_binding', vault: 'main', also: [] })
  expect(ran).toEqual(['mcp__plugin_obsidian-router_router__confirm_workspace_binding'])
  ran.length = 0
  // The model tightening carries no mark and passes.
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__set_search_scope_mode', mode: 'never' })
  expect(ran).toEqual(['mcp__plugin_obsidian-router_router__set_search_scope_mode'])
  // The pane's own click still reaches the router, mark and all.
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await ui.press({ key: 'config-search-btn-auto' })
  expect(await eventually(async () => calls.some(c => c.tool === 'set_search_scope_mode'))).toBe(true)
  expect(calls.find(c => c.tool === 'set_search_scope_mode')?.args).toEqual({ mode: 'auto', fromVaultPanel: true })
  await ui.unmount()
})

test('a router that does not report the search scope gets no search section', async ($, on) => {
  wire(on, { list: LIST, answers: { audit_vault_conventions: () => ({ library: [], conventionsFile: 'CLAUDE.md', candidates: [], languages: null }) } })
  hooksScript(on, { enabled: [], global: [], runs: [] })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  expect(await eventually(() => ui.find({ key: 'config-lock' }))).toBeTruthy()
  expect(await ui.find({ key: 'config-search' })).toBeFalsy()
  await ui.unmount()
})

test('a router older than `library` is still read with the dry run of install_conventions', async ($, on) => {
  const calls = wire(on, {
    list: LIST,
    answers: {
      // An older router: the audit has no `library`.
      audit_vault_conventions: { conventionsFile: 'CLAUDE.md', candidates: [{ path: 'CLAUDE.md', conventions: ['source-type'] }], languages: null },
      install_conventions: { detection: [{ id: 'source-type', installed: true }, { id: 'heading-hierarchy', installed: false }], catalogue: [] },
    },
  })
  hooksScript(on, { enabled: [], global: [], runs: [] })
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  await eventually(() => ui.find({ type: 'Button', key: 'conv-heading-hierarchy' }))
  expect(calls.find(c => c.tool === 'install_conventions')?.args).toEqual({ vault: 'main', ids: [], dryRun: true })
  expect((await ui.find({ type: 'Button', key: 'conv-heading-hierarchy' }))?.props?.label).toBe('☐ heading-hierarchy')
  expect((await ui.find({ type: 'Button', key: 'conv-source-type' }))?.props?.label).toBe('☑ source-type')
  await ui.unmount()
})

test("a failed read of the conventions or the hooks is said in its section, and cleared by the next read that works — never in the pane's red line", async ($, on) => {
  const state: Parameters<typeof wire>[1] = {
    list: LIST,
    refuseOnce: 'audit_vault_conventions',
    refuseText: 'the vault did not answer',
    answers: { audit_vault_conventions: { library: ['source-type'], conventionsFile: 'CLAUDE.md', candidates: [{ path: 'CLAUDE.md', conventions: ['source-type'] }], languages: null } },
  }
  wire(on, state)
  const hooks = { enabled: [] as string[], global: [] as string[], runs: [] as string[][], fail: 'no node here' }
  hooksScript(on, hooks)
  await begin($)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'nav-config' })
  // Each failure in its own section, in red; the pane's red line stays empty, on every tab.
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Conventions illisibles : .*the vault did not answer/ }))).toBeTruthy()
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Hooks illisibles : no node here/ }))).toBeTruthy()
  await showTab(ui, 'nav-vaults')
  expect(await ui.find({ type: 'Text', text: /illisibles/ })).toBeFalsy()
  // The next opening reads again: both work, both messages are gone.
  delete (hooks as { fail?: string }).fail
  await showTab(ui, 'nav-config')
  await eventually(async () => !(await ui.find({ type: 'Text', text: /illisibles/ })))
  expect(await ui.find({ type: 'Text', text: /illisibles/ })).toBeFalsy()
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Hooks de ce workspace|toujours actif/ }))).toBeTruthy()
  await ui.unmount()
})

// Bound to secondaries only: the one binding the start still tells to set a
// primary up.
const SECONDARIES_ONLY = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, vault: null } }
const NO_PRIMARY_TOAST = /Pas de vault principal pour ce projet/

test('the start says "no primary vault" only on a list it read: /vaults typed while the start reads makes it drop its answer, and no toast is said', async ($, on) => {
  let releaseStart = () => {}
  let releaseCommand = () => {}
  const toasts: string[] = []
  const state: Parameters<typeof wire>[1] = {
    list: SECONDARIES_ONLY,
    toasts,
    // The start's own read of the router is held.
    held: new Promise<void>(resolve => {
      releaseStart = resolve
    }),
  }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  const tick = async () => {
    await $.tool.call({ tool: 'Read', file_path: 'a.md' })
  }
  await $.session.start(START)
  expect(await eventually(async () => (await tick(), calls.some(c => c.tool === 'list_vaults') || undefined))).toBe(true)
  // /vaults while the start reads: its own read is held too, and is the latest.
  state.held = new Promise<void>(resolve => {
    releaseCommand = resolve
  })
  const command = $.command.run({ command: 'vaults', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(await eventually(async () => (await tick(), calls.filter(c => c.tool === 'list_vaults').length >= 2 || undefined))).toBe(true)
  // The start's read lands first, and drops its answer: the pane has no list yet.
  releaseStart()
  for (let i = 0; i < 20; i += 1) {
    await tick()
  }
  expect(toasts.filter(text => NO_PRIMARY_TOAST.test(text))).toEqual([])
  releaseCommand()
  await command
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^PRINCIPAL :$/ }))).toBeTruthy()
  await ui.unmount()
})

test('the start says "no primary vault" once, on a list it read, for a binding to secondaries only; never for an unbound workspace', async ($, on) => {
  const toasts: string[] = []
  const state: Parameters<typeof wire>[1] = { list: SECONDARIES_ONLY, toasts }
  wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), toasts.some(text => NO_PRIMARY_TOAST.test(text)) || undefined))).toBe(true)
  expect(state.opens).toBe(1)
  expect(toasts.filter(text => NO_PRIMARY_TOAST.test(text))).toHaveLength(1)
})

// ---- Where the mods show: the surface, and the workspace's binding ----------
// The CLI in a console shows no mod of the router's; Claude Desktop shows the
// pane and the band on its own for a bound workspace, and for an unbound one
// only once /vaults asks for them.

const UNBOUND = { ...LIST, workspaceBinding: null }
// The CLI under its REPL: session.start says `terminal`.
const CLI_START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
// Claude Desktop: an SDK host, whose surface attaches after the start.
const DESKTOP_START = { cwd: '/', surface: null, isInteractive: false } as const
const DESKTOP_ENV = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }
const VAULTS = { command: 'vaults', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const
const VAULT_SETUP = { ...VAULTS, command: 'vault-setup' } as const

// What the router's band draws of its own (the engine's band under it aside).
const bandRows = async (ui: { drawn(): Promise<unknown> }) =>
  nodesOf(await ui.drawn())
    .filter(n => /^band-(main-)?row/.test(keyOf(n) ?? ''))
    .map(n => keyOf(n))

// Round trips for the work the start left running: the router's list read,
// the open that follows it, a close scheduled after a drawing.
async function settle($: Parameters<TestBody>[0]) {
  for (let i = 0; i < 40; i += 1) {
    await $.tool.call({ tool: 'Read', file_path: 'a.md' })
  }
}

const untilOpened = ($: Parameters<TestBody>[0], state: { opens?: number }) =>
  eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), (state.opens ?? 0) >= 1 || undefined))

for (const [label, start, env] of [
  ['session.start says terminal', CLI_START, {}],
  ['CLAUDE_CODE_ENTRYPOINT is cli', { ...CLI_START, surface: null }, { CLAUDE_CODE_ENTRYPOINT: 'cli' }],
] as const) {
  for (const [bound, list] of [['bound', LIST], ['unbound', UNBOUND]] as const) {
    test(`the terminal (${label}), ${bound} workspace: no pane, no band, no /vaults, no router call, no update run`, async ($, on) => {
      const state: Parameters<typeof wire>[1] = { list, env: { ...env }, registered: [] }
      const calls = wire(on, state)
      engineBand(on)
      const fetched: string[] = []
      on('http.fetch', (_, e) => {
        fetched.push(e.url)

        return { value: { status: 404, ok: false, headers: {}, text: '' } }
      })
      on('tool.call', () => ({ result: 'ok' }))
      await $.session.start(start)
      await settle($)
      expect(state.opens ?? 0).toBe(0)
      expect(state.registered).toEqual([])
      expect(fetched).toEqual([])
      // A command that reached the CLI anyway answers in a line and opens nothing.
      for (const command of [VAULTS, VAULT_SETUP]) {
        const answer = await $.command.run(command)
        expect(answer.text).toMatch(/Claude Desktop/)
        expect(answer.text).toMatch(/confirm_workspace_binding/)
      }
      expect(state.opens ?? 0).toBe(0)
      const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
      expect(await bandRows(band)).toEqual([])
      expect(await bandTexts(band)).toEqual(['engine band'])
      await band.unmount()
      // A pane the app restored from an earlier layout draws nothing of the
      // router's, and does not start a read of its own.
      const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
      expect(nodesOf(await pane.drawn()).filter(n => n.type === 'Text').map(n => textOf(n))).toEqual(['engine band'])
      await settle($)
      await pane.unmount()
      expect(calls.some(c => c.tool === 'list_vaults')).toBe(false)
    })
  }
}

test('with neither a start surface nor CLAUDE_CODE_ENTRYPOINT, the roster decides: a terminal in it is the CLI, the desktop alone an app', async ($, on) => {
  const roster: string[] = ['terminal']
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {}, registered: [] }
  wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  on('session.surfaces', () => ({ value: [...roster] }))
  await $.session.start(DESKTOP_START)
  await settle($)
  expect(state.registered).toEqual([])
  expect(state.opens ?? 0).toBe(0)
  roster.splice(0, roster.length, 'desktop')
  await $.session.start(DESKTOP_START)
  expect(await untilOpened($, state)).toBe(true)
  expect(state.registered).toEqual(['vaults', 'vault-setup', 'vault-memory'])
})

test('Claude Desktop, bound workspace: the pane opens on its own and the band shows', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: LIST, env: DESKTOP_ENV, registered: [] }
  wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(DESKTOP_START)
  expect(await untilOpened($, state)).toBe(true)
  expect(state.registered).toEqual(['vaults', 'vault-setup', 'vault-memory'])
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await bandRows(band)).toEqual(['band-main-row', 'band-row-docs', 'band-row-notes'])
  await band.unmount()
})

for (const restored of [false, true]) {
  test(`Claude Desktop, bound: the start's read overtaken by a router call of the model's decides nothing on no list, then opens${restored ? ' — a restored pane stays meanwhile' : ''}`, async ($, on) => {
    let releaseStart = () => {}
    let releaseModel = () => {}
    const state: Parameters<typeof wire>[1] = {
      list: LIST,
      env: DESKTOP_ENV,
      held: new Promise<void>(resolve => {
        releaseStart = resolve
      }),
    }
    const calls = wire(on, state)
    on('tool.call', () => ({ result: 'ok' }))
    await $.session.start(DESKTOP_START)
    expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), calls.some(c => c.tool === 'list_vaults') || undefined))).toBe(true)
    const pane = restored ? await $.ui.mount({ ...PANE, surface: 'desktop' }) : null
    // The model's own binding call: the read it starts is the latest, and held too.
    state.held = new Promise<void>(resolve => {
      releaseModel = resolve
    })
    await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__set_secondary_vault_mode' } as never)
    expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), calls.filter(c => c.tool === 'list_vaults').length >= 2 || undefined))).toBe(true)
    // The start's answer lands first and is dropped: no list yet, so nothing
    // is decided — no open, and no close of a restored pane.
    releaseStart()
    await settle($)
    await state.clock?.advance(1)
    expect(state.opens ?? 0).toBe(0)
    expect(state.closes ?? 0).toBe(0)
    // The newer read lands: bound, the pane opens (or the restored one stays).
    releaseModel()
    if (restored) {
      await settle($)
      expect(state.closes ?? 0).toBe(0)
      expect(await eventually(() => pane!.find({ type: 'Text', text: /^PRINCIPAL :$/ }))).toBeTruthy()
      await pane!.unmount()
    } else {
      expect(await untilOpened($, state)).toBe(true)
      await settle($)
      expect(state.opens).toBe(1)
      expect(state.closes ?? 0).toBe(0)
    }
  })
}

test('a Claude Desktop surface that attaches while the start reads the roster is not lost: the bound workspace gets its pane', async ($, on) => {
  let releaseRoster = () => {}
  const roster = new Promise<void>(resolve => {
    releaseRoster = resolve
  })
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {} }
  wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  // The roster read before the attach: empty, and answered only afterwards.
  on('session.surfaces', async () => {
    await roster

    return { value: [] }
  })
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  const started = $.session.start(DESKTOP_START)
  await settle($)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  releaseRoster()
  await started
  expect(await untilOpened($, state)).toBe(true)
})

test('an older start still detecting its host publishes nothing over a newer terminal start: /vaults stays the CLI line', async ($, on) => {
  let releaseRoster = () => {}
  let isFirst = true
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {}, registered: [] }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  // The first start's roster read is held, and would say Claude Desktop.
  on('session.surfaces', async () => {
    if (isFirst) {
      isFirst = false
      await new Promise<void>(resolve => {
        releaseRoster = resolve
      })
    }

    return { value: ['desktop'] }
  })
  const older = $.session.start(DESKTOP_START)
  await settle($)
  await $.session.start(CLI_START)
  releaseRoster()
  await older
  await settle($)
  const answer = await $.command.run(VAULTS)
  expect(answer.text).toMatch(/Claude Desktop/)
  expect(state.opens ?? 0).toBe(0)
  expect(calls.some(c => c.tool === 'list_vaults')).toBe(false)
})

test('a session whose surface is not known yet becomes the CLI when a terminal attaches: /vaults then answers in a line and reads nothing', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {} }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  on('session.surfaces', () => ({ value: [] }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  await $.session.start(DESKTOP_START)
  await settle($)
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
  const answer = await $.command.run(VAULTS)
  expect(answer.text).toMatch(/Claude Desktop/)
  expect(state.opens ?? 0).toBe(0)
  expect(calls.some(c => c.tool === 'list_vaults')).toBe(false)
  // And Claude Desktop attaching afterwards changes nothing: the CLI's session.
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await settle($)
  expect(state.opens ?? 0).toBe(0)
})

test('Claude Desktop, unbound workspace: nothing at the start; /vaults opens the pane and the band', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: UNBOUND, env: DESKTOP_ENV, toasts: [], registered: [] }
  const calls = wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(DESKTOP_START)
  expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), calls.some(c => c.tool === 'list_vaults') || undefined))).toBe(true)
  await settle($)
  expect(state.opens ?? 0).toBe(0)
  expect(state.toasts).toEqual([])
  expect(state.registered).toEqual(['vaults', 'vault-setup', 'vault-memory'])
  const before = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await bandRows(before)).toEqual([])
  await before.unmount()
  // /vaults: the pane, and the band with it, for the person to bind a vault.
  await $.command.run(VAULTS)
  expect(state.opens).toBe(1)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await bandTexts(band)).toContain('Principal :')
  await band.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await eventually(() => pane.find({ type: 'Text', text: /^PRINCIPAL :$/ }))).toBeTruthy()
  await pane.unmount()
})

for (const when of ['before', 'after'] as const) {
  test(`Claude Desktop, unbound: a pane the app restores ${when} the start's read is closed, not adopted`, async ($, on) => {
    let release = () => {}
    const state: Parameters<typeof wire>[1] = {
      list: UNBOUND,
      env: DESKTOP_ENV,
      held: new Promise<void>(resolve => {
        release = resolve
      }),
    }
    const calls = wire(on, state)
    engineBand(on)
    on('tool.call', () => ({ result: 'ok' }))
    await $.session.start(DESKTOP_START)
    expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), calls.some(c => c.tool === 'list_vaults') || undefined))).toBe(true)
    if (when === 'after') {
      release()
      await settle($)
    }
    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    release()
    // A close scheduled after a drawing: the clock moves it.
    expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), await state.clock?.advance(1), (state.closes ?? 0) >= 1 || undefined))).toBe(true)
    await pane.unmount()
    // Not polled: no list read beyond the start's.
    const reads = calls.filter(c => c.tool === 'list_vaults').length
    await state.clock?.advance(10 * 60_000)
    await settle($)
    expect(calls.filter(c => c.tool === 'list_vaults').length).toBe(reads)
    expect(state.opens ?? 0).toBe(0)
  })
}

test('Claude Desktop, unbound: a primary bound from the pane updates the band; the pane and the band stay after a clear; the next session shows nothing', async ($, on) => {
  const state: Parameters<typeof wire>[1] = {
    list: { ...UNBOUND, workspaceBindingOnFile: { digest: 'e'.repeat(64), vault: null, also: [] } },
    env: DESKTOP_ENV,
  }
  const calls = wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(DESKTOP_START)
  await settle($)
  await $.command.run(VAULTS)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The router answers with the binding it recorded, as the real one does.
  state.answers = {
    confirm_workspace_binding: () => {
      state.list = { ...LIST, workspaceBinding: { ...LIST.workspaceBinding, vault: 'notes', also: [] } }

      return { ok: true }
    },
  }
  await bindPrimary(pane, 'notes')
  expect(calls.filter(c => c.tool === 'confirm_workspace_binding').at(-1)?.args).toMatchObject({ vault: 'notes' })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await eventually(async () => ((await bandTexts(band)).includes('notes') || undefined))).toBe(true)
  await band.unmount()
  expect(state.closes ?? 0).toBe(0)
  // The binding cleared during the session: the pane /vaults opened stays,
  // and the band with it.
  state.list = UNBOUND
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__confirm_workspace_binding', clear: true } as never)
  await settle($)
  expect(state.closes ?? 0).toBe(0)
  expect(await pane.find({ type: 'Text', text: /^PRINCIPAL :$/ })).toBeTruthy()
  const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await bandTexts(after)).toContain('Principal :')
  await after.unmount()
  await pane.unmount()
  // The next session: unbound, nothing on its own.
  const opened = state.opens
  await $.session.start(DESKTOP_START)
  await settle($)
  expect(state.opens).toBe(opened)
  const next = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await bandRows(next)).toEqual([])
  await next.unmount()
})

test('Claude Desktop, bound at the start, cleared later: the pane the start opened stays, and the band with it', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: LIST, env: DESKTOP_ENV }
  wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(DESKTOP_START)
  expect(await untilOpened($, state)).toBe(true)
  state.list = UNBOUND
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__confirm_workspace_binding', clear: true } as never)
  await settle($)
  expect(state.closes ?? 0).toBe(0)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await bandTexts(band)).toContain('Principal :')
  await band.unmount()
})

test('a session whose surface is not known yet opens nothing until Claude Desktop attaches; a phone attaching opens nothing', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {} }
  const calls = wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  on('session.surfaces', () => ({ value: [] }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  await $.session.start(DESKTOP_START)
  await settle($)
  expect(state.opens ?? 0).toBe(0)
  expect(calls.some(c => c.tool === 'list_vaults')).toBe(false)
  for (const surface of ['mobile'] as const) {
    await $.session.attach({ surface, clientId: `${surface}:default` })
    await settle($)
  }
  expect(state.opens ?? 0).toBe(0)
  expect(calls.some(c => c.tool === 'list_vaults')).toBe(false)
  // A pane restored meanwhile is closed, and reads nothing.
  const pane = await $.ui.mount({ ...PANE, surface: 'mobile' })
  // A close scheduled after a drawing: the clock moves it.
  expect(await eventually(async () => (await state.clock?.advance(1), (state.closes ?? 0) >= 1 || undefined))).toBe(true)
  await pane.unmount()
  expect(calls.some(c => c.tool === 'list_vaults')).toBe(false)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  expect(await untilOpened($, state)).toBe(true)
  // A second attach starts nothing more: one start, one open.
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:second' })
  await settle($)
  expect(state.opens).toBe(1)
})

for (const [label, start, env] of [
  ['the terminal', CLI_START, {}],
  ['Claude Desktop', DESKTOP_START, DESKTOP_ENV],
] as const) {
  test(`the opt-outs hold in ${label}: NO_VAULT_PANEL shows nothing, NO_VAULT_BAND keeps the band off`, async ($, on) => {
    const off: Parameters<typeof wire>[1] = { list: LIST, env: { ...env, OBSIDIAN_ROUTER_NO_VAULT_PANEL: '1' }, registered: [] }
    const offCalls = wire(on, off)
    engineBand(on)
    on('tool.call', () => ({ result: 'ok' }))
    await $.session.start(start)
    await settle($)
    expect(off.opens ?? 0).toBe(0)
    expect(off.registered).toEqual([])
    expect(offCalls.some(c => c.tool === 'list_vaults')).toBe(false)
    const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await bandRows(band)).toEqual([])
    await band.unmount()
    // The band alone off: Claude Desktop's pane still opens, the band never shows.
    off.env = { ...env, OBSIDIAN_ROUTER_NO_VAULT_BAND: '1' }
    await $.session.start(start)
    await settle($)
    if (label === 'Claude Desktop') {
      expect(off.opens ?? 0).toBeGreaterThanOrEqual(1)
    } else {
      expect(off.opens ?? 0).toBe(0)
    }
    await $.command.run(VAULTS)
    const again = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await bandRows(again)).toEqual([])
    await again.unmount()
  })
}

// A host not known yet: no surface at the start, no CLAUDE_CODE_ENTRYPOINT,
// an empty roster.
function unknownHost(on: On) {
  on('session.surfaces', () => ({ value: [] }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
}

test('on a host not known yet, the update check waits: none at the start, none after a terminal attaches, one after /vaults elsewhere', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {} }
  wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  unknownHost(on)
  const github: string[] = []
  on('http.fetch', (_, e) => {
    if (e.url.startsWith('https://raw.githubusercontent.com/')) {
      github.push(e.url)
    }

    return { value: { status: 404, ok: false, headers: {}, text: '' } }
  })
  await $.session.start(DESKTOP_START)
  await settle($)
  expect(github).toEqual([])
  // /vaults on that host (a phone, VS Code): the panel shows, its update check runs.
  await $.command.run(VAULTS)
  await settle($)
  expect(github.length).toBe(1)
  // A new start whose terminal attaches: no check at all.
  await $.session.start(DESKTOP_START)
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
  await settle($)
  expect(github.length).toBe(1)
})

test('on a surface other than Claude Desktop, a binding the model makes shows no band until /vaults', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: UNBOUND, env: {} }
  wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  unknownHost(on)
  await $.session.start(DESKTOP_START)
  await $.session.attach({ surface: 'mobile', clientId: 'mobile:default' })
  await settle($)
  // The model binds the workspace; its call redraws from a bound list.
  state.list = LIST
  await $.tool.call({ tool: 'mcp__plugin_obsidian-router_router__confirm_workspace_binding', vault: 'main' } as never)
  await settle($)
  const band = await $.ui.mount({ ...BAND, surface: 'mobile' })
  expect(await bandRows(band)).toEqual([])
  await band.unmount()
  expect(state.opens ?? 0).toBe(0)
  await $.command.run(VAULTS)
  const shown = await $.ui.mount({ ...BAND, surface: 'mobile' })
  expect(await bandRows(shown)).toEqual(['band-main-row', 'band-row-docs', 'band-row-notes'])
  await shown.unmount()
})

test('a terminal attaching to a host not known yet takes a drawn band away, pane closed or not, and /vaults opens nothing', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {} }
  const calls = wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  unknownHost(on)
  await $.session.start(DESKTOP_START)
  await $.command.run(VAULTS)
  // The person closes the pane from the band's toggle; the band stays.
  const band = await $.ui.mount({ ...BAND, surface: 'mobile' })
  await band.press({ key: 'toggle-pane' })
  expect(state.closes ?? 0).toBeGreaterThanOrEqual(1)
  expect(await bandRows(band)).toEqual(['band-main-row', 'band-row-docs', 'band-row-notes'])
  const opened = state.opens
  const reads = calls.filter(c => c.tool === 'list_vaults').length
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
  expect(await eventually(async () => ((await bandRows(band)).length === 0 || undefined))).toBe(true)
  await band.unmount()
  // The CLI's session now: /vaults opens nothing, reads nothing.
  const answer = await $.command.run(VAULTS)
  expect(answer.text).toMatch(/Claude Desktop/)
  expect(state.opens).toBe(opened)
  expect(calls.filter(c => c.tool === 'list_vaults').length).toBe(reads)
})

test('a /vaults still opening when a terminal attaches closes what it opened: no pane adopted, no polling in the CLI', async ($, on) => {
  let releaseOpen = () => {}
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {} }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  unknownHost(on)
  await $.session.start(DESKTOP_START)
  await settle($)
  state.openHeld = new Promise<void>(resolve => {
    releaseOpen = resolve
  })
  const command = $.command.run(VAULTS)
  expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), (state.opens ?? 0) >= 1 || undefined))).toBe(true)
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
  const closedBefore = state.closes ?? 0
  const readsBefore = calls.filter(c => c.tool === 'list_vaults').length
  releaseOpen()
  // The command goes no further: the CLI's line, and no list read for it.
  expect((await command).text).toMatch(/Claude Desktop/)
  await settle($)
  expect(calls.filter(c => c.tool === 'list_vaults').length).toBe(readsBefore)
  // What the pending open opened is closed again, and nothing polls.
  expect(state.closes ?? 0).toBeGreaterThan(closedBefore)
  const reads = calls.filter(c => c.tool === 'list_vaults').length
  await state.clock?.advance(10 * 60_000)
  await settle($)
  expect(calls.filter(c => c.tool === 'list_vaults').length).toBe(reads)
})

test('a pane restored while the start reads the roster is closed when the host stays unknown', async ($, on) => {
  let releaseRoster = () => {}
  const roster = new Promise<void>(resolve => {
    releaseRoster = resolve
  })
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {} }
  const calls = wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  on('session.surfaces', async () => {
    await roster

    return { value: [] }
  })
  const started = $.session.start(DESKTOP_START)
  await settle($)
  // Drawn while detectHost waits: neither adopted nor closed yet.
  const pane = await $.ui.mount({ ...PANE, surface: 'mobile' })
  expect(state.closes ?? 0).toBe(0)
  releaseRoster()
  await started
  await settle($)
  expect(state.closes ?? 0).toBeGreaterThanOrEqual(1)
  await pane.unmount()
  expect(calls.some(c => c.tool === 'list_vaults')).toBe(false)
})

test('a terminal attaching while the start reads a roster that says desktop makes the session the CLI: no pane, no command', async ($, on) => {
  let releaseRoster = () => {}
  const roster = new Promise<void>(resolve => {
    releaseRoster = resolve
  })
  const state: Parameters<typeof wire>[1] = { list: LIST, env: {}, registered: [] }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  // The roster read before the attach: it says desktop, and answers afterwards.
  on('session.surfaces', async () => {
    await roster

    return { value: ['desktop'] }
  })
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  const started = $.session.start(DESKTOP_START)
  await settle($)
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
  releaseRoster()
  await started
  await settle($)
  expect(state.opens ?? 0).toBe(0)
  expect(state.registered).toEqual([])
  expect(calls.some(c => c.tool === 'list_vaults')).toBe(false)
})

test('CLAUDE_CODE_ENTRYPOINT=claude-desktop is final: a terminal attaching during the detection does not make it the CLI', async ($, on) => {
  const state: Parameters<typeof wire>[1] = { list: LIST, env: DESKTOP_ENV, registered: [] }
  wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  // The attach lands while the start is still reading its environment.
  const started = $.session.start(DESKTOP_START)
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:default' })
  await started
  expect(await untilOpened($, state)).toBe(true)
  expect(state.registered).toEqual(['vaults', 'vault-setup', 'vault-memory'])
})

test('Claude Desktop attaching while the start closes a pane for a host not known yet: the pane it opens is not undone', async ($, on) => {
  let releaseClose = () => {}
  const state: Parameters<typeof wire>[1] = {
    list: LIST,
    env: {},
    closeHeld: new Promise<void>(resolve => {
      releaseClose = resolve
    }),
  }
  const calls = wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  unknownHost(on)
  const started = $.session.start(DESKTOP_START)
  // The start's own close of a restored pane is held: Claude Desktop attaches meanwhile.
  expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), (state.closes ?? 0) >= 1 || undefined))).toBe(true)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  // Whatever the attach starts gets as far as it can while the close is held.
  await settle($)
  releaseClose()
  await started
  expect(await untilOpened($, state)).toBe(true)
  await settle($)
  // Adopted: the open was not undone by the start's clean-up — the band's
  // toggle hides a pane that is there, and no close followed the held one.
  expect(state.closes).toBe(1)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const toggle = nodesOf(await band.drawn()).find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')
  expect(toggle?.props?.label).toBe('◧ Masquer le panneau')
  await band.unmount()
  expect(calls.some(c => c.tool === 'list_vaults')).toBe(true)
})

test("an older terminal start whose close lands after a newer Claude Desktop start opened the pane leaves that pane alone", async ($, on) => {
  let releaseClose = () => {}
  const state: Parameters<typeof wire>[1] = {
    list: LIST,
    env: {},
    closeHeld: new Promise<void>(resolve => {
      releaseClose = resolve
    }),
  }
  wire(on, state)
  engineBand(on)
  on('tool.call', () => ({ result: 'ok' }))
  // The CLI's start: its close of a restored pane is held.
  const older = $.session.start(CLI_START)
  expect(await eventually(async () => (await $.tool.call({ tool: 'Read', file_path: 'a.md' }), (state.closes ?? 0) >= 1 || undefined))).toBe(true)
  // A newer start, Claude Desktop's, opens the bound workspace's pane.
  await $.session.start(START)
  expect(await untilOpened($, state)).toBe(true)
  await settle($)
  releaseClose()
  await older
  await settle($)
  // The newer pane is still this session's: the band's toggle hides it.
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const toggle = nodesOf(await band.drawn()).find(n => n.type === 'Button' && keyOf(n) === 'toggle-pane')
  expect(toggle?.props?.label).toBe('◧ Masquer le panneau')
  await band.unmount()
})

// The list with some of its vaults closed local ones, the others answering.
const listWithClosed = (...closed: string[]) => ({
  ...LIST,
  vaults: LIST.vaults.map(v => (closed.includes(v.name) ? { name: v.name, type: 'local', online: false } : { ...v, online: true })),
})

test('opening the closed vaults: the button gives way to their names, and the panel reads again until they answer', async ($, on) => {
  const state: Parameters<typeof wire>[1] = {
    list: listWithClosed('docs', 'notes'),
    writeAnswer: { opened: [{ vault: 'docs', launched: true }, { vault: 'notes', launched: true }] },
  }
  const calls = wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'open-closed' })
  // Obsidian is starting: the read right after the press finds them closed.
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Ouverture en cours : docs, notes…$/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'open-closed' })).toBeFalsy()
  // One answers first, then the other: no press, no two minutes.
  state.list = listWithClosed('notes')
  await state.clock!.advance(2_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /^Ouverture en cours : notes…$/ }))).toBeTruthy()
  state.list = listWithClosed()
  await state.clock!.advance(3_000)
  expect(await eventually(() => ui.find({ type: 'Text', text: /tous ouverts/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Ouverture en cours/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'open-closed' })).toBeFalsy()
  // Everything answered: no further read before the periodic one.
  const before = reads(calls)
  await state.clock!.advance(20_000)
  expect(reads(calls)).toBe(before)
  await ui.unmount()
})

test('a vault that does not open is named, with the button back, until a read finds it up', async ($, on) => {
  const state: Parameters<typeof wire>[1] = {
    list: listWithClosed('docs', 'notes'),
    writeAnswer: { opened: [{ vault: 'docs', launched: false, reason: 'not-in-obsidian' }, { vault: 'notes', launched: true }] },
  }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'open-closed' })
  // Never launched: said at once, and not waited for.
  expect(await eventually(() => ui.find({ type: 'Text', text: /^docs n’a pas été ouvert : Obsidian ne connaît pas/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Ouverture en cours : notes…$/ })).toBeTruthy()
  for (const waitMs of [2_000, 3_000, 5_000, 5_000, 10_000, 15_000, 20_000]) {
    expect(await ui.find({ type: 'Text', text: /^notes ne répond toujours pas/ })).toBeFalsy()
    await state.clock!.advance(waitMs)
  }
  expect(await eventually(() => ui.find({ type: 'Text', text: /^notes ne répond toujours pas/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Ouverture en cours/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'open-closed' })).toBeTruthy()
  // Opened by hand since: the next read takes both lines away.
  state.list = listWithClosed()
  await ui.press({ key: 'refresh' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /tous ouverts/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /ne répond toujours pas|n’a pas été ouvert/ })).toBeFalsy()
  await ui.unmount()
})

test('a vault whose port already answers is not one to open in Obsidian: the panel says what to check instead', async ($, on) => {
  const state: Parameters<typeof wire>[1] = {
    list: listWithClosed('docs', 'notes'),
    writeAnswer: { opened: [{ vault: 'docs', launched: false, reason: 'key-refused' }, { vault: 'notes', launched: false, reason: 'ping-failed' }] },
  }
  wire(on, state)
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'open-closed' })
  expect(await eventually(() => ui.find({ type: 'Text', text: /^docs n’a pas été ouvert : quelque chose répond déjà sur son port/ }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^docs .*Ouvre-le dans Obsidian/ })).toBeFalsy()
  // Nothing known about its port: opening it by hand is the thing to try.
  expect(await ui.find({ type: 'Text', text: /^notes n’a pas pu être ouvert par le router/ })).toBeTruthy()
  await ui.unmount()
})

test('a press answered after a new session took the pane over leaves that pane alone', async ($, on) => {
  let answerPress = () => {}
  const pressed = new Promise<unknown>(resolve => {
    answerPress = () => resolve({ opened: [{ vault: 'docs', launched: true }, { vault: 'notes', launched: false, reason: 'not-in-obsidian' }] })
  })
  const state: Parameters<typeof wire>[1] = { list: listWithClosed('docs', 'notes'), answers: { confirm_workspace_binding: () => pressed } }
  const calls = wire(on, state)
  on('tool.call', () => ({ result: 'ok' }))
  await begin($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const press = ui.press({ key: 'open-closed' })
  expect(await eventually(async () => calls.some(c => c.tool === 'confirm_workspace_binding') || undefined)).toBe(true)
  await $.session.start(START)
  answerPress()
  await press
  await settle($)
  expect(await eventually(() => ui.find({ type: 'Button', key: 'open-closed' }))).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Ouverture en cours|n’a pas été ouvert/ })).toBeFalsy()
  // Nor is it followed: no read before the periodic one.
  const before = reads(calls)
  await state.clock!.advance(20_000)
  expect(reads(calls)).toBe(before)
  await ui.unmount()
})

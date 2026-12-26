import { expect, mock, test } from 'claude-code/testing'
import { contract } from '../contracts/panel-scenarios.mjs'

type Node = {
  key?: string
  type?: string
  props?: Record<string, any>
  children?: unknown
}

function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!tree || typeof tree !== 'object') return []
  const n = tree as Node
  return [n, ...nodes(n.children)]
}

function words(tree: unknown): string {
  if (typeof tree === 'string') return tree
  if (Array.isArray(tree)) return tree.map(words).join('')
  return tree && typeof tree === 'object' ? words((tree as Node).children) : ''
}

// Every string a person can read or hear: texts, button labels, choices, alternative texts.
function shown(all: Node[]): string[] {
  return all.flatMap(n => {
    const p = n.props ?? {}
    return [n.type === 'Text' ? words(n.children) : null, p.label, p.alt, p.placeholder, p.title,
      ...(Array.isArray(p.options) ? p.options.map((o: any) => o.label) : [])].filter(s => typeof s === 'string')
  })
}

function observed(tree: unknown, fact: any, lang: 'fr' | 'en'): boolean {
  const all = nodes(tree)
  const keyed = (n: Node, key: string) => (n.key ?? n.props?.key) === key
  const scope = fact.scope ? all.find(n => keyed(n, fact.scope)) : null
  if (fact.scope && !scope) throw new Error('Missing scope: ' + fact.scope)
  const list = scope ? nodes(scope) : all
  // An absence is judged on the element, whatever its words; a presence on both.
  if (fact.kind === 'node') return list.some(n => keyed(n, fact.key) && (fact.absent || shown(nodes(n)).includes(fact[lang])))
  if (fact.kind === 'fragment') return shown(list).some(s => s.toLowerCase().includes(fact[lang].toLowerCase()))
  return list.some(n => {
    if (fact.key && !keyed(n, fact.key)) return false
    const p = n.props ?? {}
    const expected = fact[lang]
    if (fact.kind === 'button') return n.type === 'Button' && p.label === expected && (fact.dim === undefined || p.dimColor === fact.dim)
    if (fact.kind === 'option') return n.type === 'Select' && (!fact.selected || p.value === fact.value) &&
      p.options?.some((o: any) => o.value === fact.value && o.label === expected)
    if (fact.kind === 'alt') return p.alt === expected
    const label = n.type === 'Button' ? p.label : n.type === 'Text' ? words(n.children) : null
    if (typeof label !== 'string') return false
    if (fact.kind === 'count') return (lang === 'fr' ? /(?:^|\s)\d+\s+liés?(?:$|\s|·)/u : /\b\d+\s+bound\b/u).test(label)
    return label === expected
  })
}

for (const scenario of contract.scenarios) {
  for (const lang of ['fr', 'en'] as const) {
    test('panel-scenario ' + scenario.id + ' ' + lang, async ($, on) => {
      mock.env(on, { OBSIDIAN_ROUTER_LANG: lang })
      mock.clock(on)
      on('fs.read', (_, e) => {
        if (/locales[\\/]en\.json$/.test(e.path)) return { value: JSON.stringify(contract.englishTexts) }
        throw new Error('fixture: file absent')
      })
      on('session.cwd', () => ({ value: '/projet-fictif' }))
      on('process.run', (_, e) => {
        const match = String(e.argv[1]).replace(/\\/g, '/').endsWith('/scripts/family-access.mjs') && e.argv[2] === 'status'
        return { value: { exitCode: match && scenario.familyStatus ? 0 : 1,
          stdout: match && scenario.familyStatus ? JSON.stringify(scenario.familyStatus) : '',
          stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      })
      on('mcp.call', (_, e) => {
        if (e.tool !== 'list_vaults' || scenario.listVaults === null)
          return { deny: 'no connected MCP tool "' + e.tool + '" on a server named "' + e.server + '"' }
        expect(e.args).toEqual({ detail: 'full' })
        return { value: { content: [{ type: 'text', text: JSON.stringify(scenario.listVaults) }], isError: false } }
      })
      on('command.register', () => ({ value: { command: 'vaults' } }))
      on('ui.open', () => ({ value: { isPlaced: true } }))
      on('ui.toast', () => ({ value: undefined }))
      on('session.start', (_, e) => ({ cwd: e.cwd }))
      on('command.run', () => ({ text: '' }))
      await $.session.start({ cwd: '/projet-fictif', surface: 'desktop', isInteractive: true })
      await $.command.run({ command: 'vaults', args: '', origin: { kind: 'composer' },
        presentation: { isFullscreen: false, columns: 140 } })
      const ui = await $.ui.mount({ plugin: 'obsidian-router', component: 'Pane', requestId: 'vault-panel',
        surface: 'desktop', props: { title: 'Vaults', isFocused: false, bodyColumns: 140, placement: 'dock',
          scroll: { offset: 0, bodyRows: 40 }, view: {} } })
      try {
        // Wait for affirmative evidence of a finished read before checking absences.
        const ready = scenario.listVaults === null
          ? scenario.facts.find(f => f.id === 'unreachable')
          : scenario.listVaults.workspaceBinding ? { fr: 'atelier', en: 'atelier', scope: 'primary-row' } : scenario.facts.find(f => f.id === 'no-default')
        let settled = false
        for (let attempt = 0; !settled && attempt < 30; attempt++) {
          const tree = await ui.drawn()
          if (!ready.scope || nodes(tree).some(n => (n.key ?? n.props?.key) === ready.scope)) settled = observed(tree, ready, lang)
        }
        expect(settled).toBe(true)
        let view = 'vaults'
        for (const fact of scenario.facts) {
          if (fact.view && view !== fact.view) {
            await ui.press({ key: fact.view === 'configuration' ? 'nav-config' : 'nav-vaults' })
            view = fact.view
            // The view is there before its absences are read.
            const landmark = view === 'configuration' ? 'config-family' : 'primary-row'
            let arrived = false
            for (let attempt = 0; !arrived && attempt < 30; attempt++) {
              arrived = nodes(await ui.drawn()).some(n => (n.key ?? n.props?.key) === landmark)
            }
            expect(arrived).toBe(true)
          }
          let visible = observed(await ui.drawn(), fact, lang)
          for (let attempt = 0; !fact.absent && !visible && attempt < 30; attempt++) {
            visible = observed(await ui.drawn(), fact, lang)
          }
          expect({ id: fact.id, visible }).toEqual({ id: fact.id, visible: !fact.absent })
        }
      } finally {
        await ui.unmount()
      }
    })
  }
}

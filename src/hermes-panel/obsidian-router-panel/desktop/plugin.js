/**
 * The memory panel in Hermes Desktop.
 *
 * It draws nothing of the project itself. It shows the router's own page (the
 * one ChatGPT shows) in Hermes' isolated frame, and answers what that page asks
 * an application: who it is, its look, and the two readings, which go through
 * this plugin's own backend. The frame reaches nothing of Hermes.
 *
 * Hermes loads this file as it is: no JSX, and no import but these two.
 */
import { Button, SandboxedFrame, host, useI18n, useValue } from '@hermes/plugin-sdk'
import { createElement as h, useEffect, useLayoutEffect, useRef, useState } from 'react'

const ID = 'obsidian-router-panel'
const TITLE = 'Gestion de la mémoire (Memory)'
const READINGS = ['read_panel_state', 'read_recent_files']

/** Under the page's own 15 seconds. */
const ANSWER_MS = 14000

/** From the first request to the page's first word: Hermes may answer nothing, and a page may not start. */
const OPENING_MS = 15000

const WORDS = {
  en: {
    opening: 'Opening the panel…',
    failed: 'The panel does not answer for this agent. Check that its plugin is installed and turned on for this agent, then try again.',
    retry: 'Try again',
    whose: 'No project shown: Hermes does not say which agent this conversation belongs to.',
  },
  fr: {
    opening: 'Ouverture du panneau…',
    failed: "Le panneau ne répond pas pour cet agent. Vérifiez que son plugin est installé et activé pour cet agent, puis réessayez.",
    retry: 'Réessayer',
    whose: "Aucun projet affiché : Hermes ne dit pas à quel agent appartient cette conversation.",
  },
}
const wordsOf = (locale) => (/^fr\b/i.test(locale) ? WORDS.fr : WORDS.en)

/** The page's colours, and the ones of Hermes they take. */
const COLOURS = {
  '--color-background-primary': '--ui-editor-surface-background',
  '--color-background-secondary': '--ui-row-active-background',
  '--color-text-primary': '--ui-text-primary',
  '--color-text-secondary': '--ui-text-secondary',
  '--color-text-warning': '--ui-status-warning',
  '--color-text-danger': '--ui-red',
  '--color-border-secondary': '--ui-stroke-secondary',
}

/** A frame knows none of Hermes' variables: each colour is given as it is drawn here. */
function lookAt(node) {
  const variables = {}
  const inUse = getComputedStyle(node)
  for (const [name, mine] of Object.entries(COLOURS)) {
    if (!inUse.getPropertyValue(mine).trim()) continue
    node.style.color = `var(${mine})`
    variables[name] = getComputedStyle(node).color
  }
  node.style.color = ''
  return { theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light', styles: { variables } }
}

/**
 * Which agent, on which machine: a request goes to the one in front, so a page belongs to one.
 * Null when Hermes cannot tell. A request would then go to the window's own agent, whose project
 * may not be the one of the conversation on screen.
 */
function agentInFront() {
  const owner = host.state.focusedSessionOwner.get()
  return owner?.profile ? JSON.stringify([owner.connectionId, owner.profile]) : null
}

function Page({ html, locale, agent, rest, onStart }) {
  const frame = useRef(null)
  const probe = useRef(null)
  const now = useRef(null)
  now.current = { locale }

  const context = () => ({ ...lookAt(probe.current), locale: now.current.locale })
  const say = (message) => frame.current?.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*')

  useLayoutEffect(() => {
    let isOver = false

    const answer = async ({ method, params }) => {
      if (method === 'ui/initialize') {
        onStart()
        return { protocolVersion: params?.protocolVersion, hostInfo: { name: 'hermes-desktop', version: '1' }, hostCapabilities: { serverTools: {} }, hostContext: context() }
      }
      if (method !== 'tools/call' || !READINGS.includes(params?.name)) throw new Error('This panel only reads.')
      const said = await rest('/ask', { method: 'POST', body: { tool: params.name, arguments: params.arguments ?? {} }, timeoutMs: ANSWER_MS })
      if (!said?.result) throw new Error('')
      return said.result
    }

    const onMessage = async ({ source, data }) => {
      if (!source || source !== frame.current?.contentWindow || data?.jsonrpc !== '2.0') return
      if (data.id === undefined || typeof data.method !== 'string') return
      let reply
      // Another agent came in front: this page is about to go, and asks it nothing.
      const isMine = () => !isOver && agent === agentInFront()
      if (!isMine()) return
      try { reply = { result: await answer(data) } } catch (failure) {
        // Hermes' own words may hold an address; only ours are shown.
        reply = { error: { code: -32000, message: failure?.message === 'This panel only reads.' ? failure.message : '' } }
      }
      if (isMine()) say({ id: data.id, ...reply })
    }

    window.addEventListener('message', onMessage)
    const watch = new MutationObserver(() => say({ method: 'ui/notifications/host-context-changed', params: context() }))
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] })
    return () => { isOver = true; window.removeEventListener('message', onMessage); watch.disconnect() }
  }, [])

  useEffect(() => { say({ method: 'ui/notifications/host-context-changed', params: context() }) }, [locale])

  return h('div', { style: { height: '100%' } },
    h('span', { ref: probe, hidden: true }),
    h(SandboxedFrame, { ref: frame, title: TITLE, src: `data:text/html;charset=utf-8,${encodeURIComponent(html)}` }))
}

function Panel({ agent, rest }) {
  const { locale } = useI18n()
  const words = wordsOf(locale)
  const [attempt, setAttempt] = useState(0)
  const [page, setPage] = useState({ status: 'opening' })
  const ending = useRef(null)

  useEffect(() => {
    setPage({ status: 'opening' })
    let isOver = false
    let limit
    // One end for each try, whichever comes first: the page has started, a refusal, the limit, or leaving.
    const end = (next) => {
      if (isOver) return
      isOver = true
      clearTimeout(limit)
      document.removeEventListener('visibilitychange', count)
      if (next) setPage(next)
    }
    // In a minimised window the page waits to be seen before it starts: the limit counts from there.
    const count = () => {
      clearTimeout(limit)
      if (!document.hidden) limit = setTimeout(() => end({ status: 'failed' }), OPENING_MS)
    }
    document.addEventListener('visibilitychange', count)
    count()
    ending.current = end
    rest('/ask', { method: 'POST', body: { page: true }, timeoutMs: ANSWER_MS }).then(
      (said) => {
        if (typeof said?.page !== 'string') end({ status: 'failed' })
        else if (!isOver) setPage({ status: 'open', html: said.page })
      },
      () => end({ status: 'failed' }),
    )
    return () => end()
  }, [attempt])

  if (page.status === 'open') return h(Page, { html: page.html, locale, agent, rest, onStart: () => ending.current() })
  if (page.status === 'opening') return h('p', { role: 'status', style: { padding: '16px' } }, words.opening)
  return h('div', { role: 'alert', style: { padding: '16px' } },
    h('p', null, words.failed),
    h(Button, { onClick: () => setAttempt(attempt + 1) }, words.retry))
}

/** Hermes' redesigned window draws its title band and the window's buttons over the top of a side pane. */
const UNDER_THE_BAND = `@media (min-width: 640px) {
  :root[data-window-controls-end]:not([data-portal-sheet])
  :is([data-pane-host][data-window-end], [data-tree-group][data-window-top]):not([data-zone-header]) .${ID} { padding-block-start:
    max(var(--titlebar-band-height, 0px), var(--window-native-top, 0px), var(--portal-chat-bar-height, 0px)) }
}`

/** Out of view there is no page, so nothing is read; back in view it starts afresh, as for another agent. */
function Pane({ rest, visible }) {
  return useValue(visible) ? h(Shown, { rest }) : null
}

function Shown({ rest }) {
  useValue(host.state.focusedSessionOwner)
  const { locale } = useI18n()
  const box = useRef(null)
  const [isDrawn, setIsDrawn] = useState(false)
  const agent = agentInFront()

  // Hermes keeps this pane, and calls it visible, behind its settings: only the drawing tells.
  useEffect(() => {
    const drawing = new IntersectionObserver((seen) => setIsDrawn(seen[seen.length - 1].isIntersecting))
    drawing.observe(box.current)
    return () => drawing.disconnect()
  }, [])

  return h('div', { ref: box, className: ID, style: { height: '100%', boxSizing: 'border-box', overflow: 'hidden' } },
    h('style', null, UNDER_THE_BAND),
    !isDrawn ? null : agent === null
      ? h('p', { role: 'status', style: { padding: '16px' } }, wordsOf(locale).whose)
      : h(Panel, { key: agent, agent, rest }))
}

export default {
  id: ID,
  name: TITLE,
  defaultEnabled: false,
  register(ctx) {
    const visible = host.paneVisibility(`${ID}:pane`)
    ctx.register({
      id: 'pane', area: 'panes', title: TITLE, data: { placement: 'right', width: '420px' },
      render: () => h(Pane, { rest: ctx.rest, visible }),
    })
  },
}

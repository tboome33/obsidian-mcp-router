/**
 * The memory panel in Hermes Desktop.
 *
 * It draws nothing of the project itself. It shows the router's own page (the
 * one ChatGPT shows) in Hermes' isolated frame, and answers what that page asks
 * an application: who it is, its look, its readings and the changes the person
 * presses, which go through this plugin's own backend. The frame reaches
 * nothing of Hermes.
 *
 * Where a change needs the person's yes, the backend makes nothing: it answers
 * with a question. It is shown HERE, in Hermes' own window, and only a press on
 * yes there is sent back. The page is told how it ended, never the question: a
 * page that could answer would make the question worthless.
 *
 * To have a vault's description proposed, the backend prepares the request and
 * this file hands it to Hermes' own AI, outside of any conversation. The page
 * gets the sentence, and has no say in what is asked: it cannot use that AI for
 * anything else.
 *
 * Hermes loads this file as it is: no JSX, and no import but these two.
 */
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SandboxedFrame, host, useI18n, useValue } from '@hermes/plugin-sdk'
import { createElement as h, useEffect, useLayoutEffect, useRef, useState } from 'react'

const ID = 'obsidian-router-panel'
const TITLE = 'Gestion de la mémoire (Memory)'
const ASKED = ['read_panel_state', 'read_recent_files', 'read_server_memory', 'read_panel_controls', 'read_panel_conventions', 'read_panel_states', 'read_panel_excerpt', 'change_panel_setting']
const REFUSED = 'This panel cannot do that.'

/** The only pages the panel may have opened in the person's browser: the guide of each convention, and that of the hooks. */
const GUIDE = /^https:\/\/github\.com\/tboome33\/obsidian-mcp-router\/blob\/main\/docs\/(conventions\/[a-z0-9-]+(\.en)?\.md|features\/14-guide-des-hooks(\.en)?\.md#[a-z-]+)$/

/** Under the page's own 15 seconds. */
const ANSWER_MS = 14000

/** Without a yes within this delay, nothing changes. With the two answers around it, under the 75 seconds the page waits. */
const QUESTION_MS = 45000

/** For Hermes' AI to write one sentence. With the reading before it, under the 60 seconds the page waits. */
const SENTENCE_MS = 40000

/** Is the agent in front on the window's own machine? A request goes there, and another one's conversation is not known to it. This computer's own may have no name. */
const isHere = (owner) => Boolean(owner?.profile) && owner.connectionId === (host.state.connectionId?.get() || 'local')

/** An older Hermes has no way to ask its AI, nor has any for an agent on another machine: the page is told, and shows no button. */
const canPropose = () => typeof host.request === 'function' && isHere(host.state.focusedSessionOwner.get())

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

const ended = (status) => ({ structuredContent: { format: 1, change: { status } } })

const proposed = (excerpt) => ({ structuredContent: { format: 1, excerpt } })

/** One sentence from Hermes' AI: the model of the conversation in front, or that agent's own setting where there is none. */
async function sentenceFor({ vault, instructions, input }) {
  const owner = host.state.focusedSessionOwner.get()
  if (!isHere(owner)) return { status: 'failed' }
  const session = host.state.focusedSessionId?.get()
  try {
    // The agent is always named: without it, Hermes takes the one its window started with.
    const said = await host.request('llm.oneshot', { profile: owner.profile, ...(session ? { session_id: session } : {}), instructions, input, max_tokens: 1024 }, SENTENCE_MS)
    return typeof said?.text === 'string' && said.text.trim() !== '' ? { status: 'said', vault, text: said.text.slice(0, 2000) } : { status: 'failed' }
  } catch {
    // Hermes' own words may hold an address or a model's: none of them goes on.
    return { status: 'failed' }
  }
}

/** The question as the backend gives it, in Hermes' window. Cancel has the focus: a stray Enter changes nothing. */
function Question({ question, onAnswer }) {
  return h(Dialog, { open: true, onOpenChange: (isOpen) => { if (!isOpen) onAnswer(false) } },
    h(DialogContent, null,
      h(DialogHeader, null,
        h(DialogTitle, null, question.title),
        h(DialogDescription, { asChild: true }, h('div', null, ...question.lines.map((line, i) => h('p', { key: i, style: { marginTop: i ? '8px' : 0 } }, line))))),
      h(DialogFooter, null,
        h(Button, { autoFocus: true, variant: 'secondary', onClick: () => onAnswer(false) }, question.no),
        h(Button, { onClick: () => onAnswer(true) }, question.yes))))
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

function Page({ html, locale, agent, rest, openLink, onStart }) {
  const frame = useRef(null)
  const probe = useRef(null)
  const now = useRef(null)
  now.current = { locale }
  // The question on screen, and what ends it: true, false, or null when nobody answered.
  const [asking, setAsking] = useState(null)
  const settle = useRef(null)

  const context = () => ({ ...lookAt(probe.current), locale: now.current.locale })
  const say = (message) => frame.current?.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*')

  useLayoutEffect(() => {
    let isOver = false
    // Another agent came in front: this page is about to go, and asks it nothing.
    const isMine = () => !isOver && agent === agentInFront()

    const askPerson = (question) => new Promise((resolve) => {
      const limit = setTimeout(() => settle.current?.(null), QUESTION_MS)
      settle.current = (said) => {
        settle.current = null
        clearTimeout(limit)
        if (!isOver) setAsking(null)
        resolve(said)
      }
      setAsking(question)
    })

    const answer = async ({ method, params }) => {
      if (method === 'ui/initialize') {
        onStart()
        return { protocolVersion: params?.protocolVersion, hostInfo: { name: 'hermes-desktop', version: '1' }, hostCapabilities: { serverTools: {}, openLinks: {}, ...(canPropose() ? { experimental: { 'obsidian-router/propose': {} } } : {}) }, hostContext: context() }
      }
      if (method === 'ui/open-link') {
        if (typeof params?.url !== 'string' || !GUIDE.test(params.url)) throw new Error(REFUSED)
        return { isError: (await openLink(params.url)) !== true }
      }
      if (method !== 'tools/call' || !ASKED.includes(params?.name)) throw new Error(REFUSED)
      // One question at a time: two would leave the person unsure which one they answer.
      if (params.name === 'change_panel_setting' && settle.current) return ended('busy')
      const said = await rest('/ask', { method: 'POST', body: { tool: params.name, arguments: params.arguments ?? {} }, timeoutMs: ANSWER_MS })
      if (said?.confirm) {
        const { operation, question } = said.confirm
        if (!isMine()) return ended('declined')
        const yes = await askPerson(question)
        // A yes goes to the agent it was asked for, or nowhere: the backend forgets the change by itself.
        if (!isMine()) return ended('declined')
        const done = await rest('/answer', { method: 'POST', body: { operation, yes: yes === true }, timeoutMs: ANSWER_MS })
        if (yes === null) return ended('no-answer')
        if (!done?.result) throw new Error('')
        return done.result
      }
      if (!said?.result) throw new Error('')
      if (params.name === 'read_panel_excerpt') {
        const excerpt = said.result.structuredContent?.excerpt
        if (excerpt?.status !== 'found') return said.result
        // What was read is of the agent it was asked of, and goes to no other.
        return proposed(isMine() && canPropose() ? await sentenceFor(excerpt) : { status: 'failed' })
      }
      return said.result
    }

    const onMessage = async ({ source, data }) => {
      if (!source || source !== frame.current?.contentWindow || data?.jsonrpc !== '2.0') return
      if (data.id === undefined || typeof data.method !== 'string') return
      let reply
      if (!isMine()) return
      try { reply = { result: await answer(data) } } catch (failure) {
        // Hermes' own words may hold an address; only ours are shown.
        reply = { error: { code: -32000, message: failure?.message === REFUSED ? failure.message : '' } }
      }
      if (isMine()) say({ id: data.id, ...reply })
    }

    window.addEventListener('message', onMessage)
    const watch = new MutationObserver(() => say({ method: 'ui/notifications/host-context-changed', params: context() }))
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] })
    return () => { isOver = true; settle.current?.(null); window.removeEventListener('message', onMessage); watch.disconnect() }
  }, [])

  useEffect(() => { say({ method: 'ui/notifications/host-context-changed', params: context() }) }, [locale])

  return h('div', { style: { height: '100%' } },
    h('span', { ref: probe, hidden: true }),
    h(SandboxedFrame, { ref: frame, title: TITLE, src: `data:text/html;charset=utf-8,${encodeURIComponent(html)}` }),
    asking ? h(Question, { question: asking, onAnswer: (yes) => settle.current?.(yes) }) : null)
}

function Panel({ agent, rest, openLink }) {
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

  if (page.status === 'open') return h(Page, { html: page.html, locale, agent, rest, openLink, onStart: () => ending.current() })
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
function Pane({ visible, ...given }) {
  return useValue(visible) ? h(Shown, given) : null
}

function Shown({ rest, openLink }) {
  useValue(host.state.focusedSessionOwner)
  // An older Hermes does not tell it: the same one all along, so this hook is always there or never.
  if (host.state.connectionId) useValue(host.state.connectionId)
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
      // What the page was told at its start would no longer hold: it starts afresh.
      : h(Panel, { key: `${agent} ${canPropose()}`, agent, rest, openLink }))
}

export default {
  id: ID,
  name: TITLE,
  defaultEnabled: false,
  register(ctx) {
    const visible = host.paneVisibility(`${ID}:pane`)
    ctx.register({
      id: 'pane', area: 'panes', title: TITLE, data: { placement: 'right', width: '420px' },
      render: () => h(Pane, { rest: ctx.rest, openLink: (url) => ctx.os.openExternal(url), visible }),
    })
  },
}

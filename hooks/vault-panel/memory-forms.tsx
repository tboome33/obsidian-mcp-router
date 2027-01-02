import type { AdminForm, CreateForm, UpdateState } from '../../types'
import { LOOK_COLORS, SEEN_THROUGH } from '../../src/helpers/memory-look.mjs'

// What only Claude does on the spot: the forms of the memory pane's
// administration. They write through the same functions as the previous panel's
// (register.tsx); this file only draws them, in the frames memory-pane.tsx lends.

type Words = (key: string, vars?: Record<string, string | number>) => string

/** The two forms to fill: what is typed, and the problem that stops them. */
type Filled<Values> = {
  values: Values
  /** What is rarely needed is unfolded. */
  isOpen: boolean
  problem: string | null
  set: (patch: Partial<Values>) => void
  fold: () => void
  send: () => void
  cancel: () => void
}
export type MemoryForms = {
  t: Words
  create: Filled<CreateForm> & {
    /** The folder it gets when none is given. */
    folder: string
    hasConventions: boolean
    /** How many were chosen, where they are not the initial ones: picked one by one in the former console. */
    chosen: number | null
    setConventions: (isOn: boolean) => void
    /** The vault just made and what is left to do in Obsidian, in the place of the form. */
    made: unknown
  }
  remote: Filled<AdminForm> & {
    /** On this computer: its certificate is taken as it is, and it has no web interface to tell of. */
    isLocal: boolean
    /** What registering the family's vault takes the place of. */
    replaces: string | null
  }
  remove: {
    /** Only those linked nowhere here: the router refuses the others. */
    /** `id`: its name with its mark (`at`), so that another vault given that name since is not the one picked. */
    rows: { id: string; name: string; at?: string; where: string; isRemote: boolean; hasServer: boolean }[]
    find: string
    list: number
    pick: string | null
    onFind: (said: string) => void
    onList: (list: number) => void
    onPick: (id: string | null) => void
    send: (name: string, at?: string) => void
  }
  updates: { state: UpdateState | null; isAuto: boolean; check: () => void; run: () => void; setAuto: (isOn: boolean) => void }
  previous: (view: 'vaults' | 'config' | 'admin') => void
}

/** What the pane lends: its elements, and its own ways of drawing a press. */
type Tools = {
  Box: any
  Text: any
  Input: any
  inner: number
  isBusy: boolean
  icon: (name: any, color?: string, size?: number) => unknown
  bare: (key: string, label: string, inside: unknown, onPress: () => void) => unknown
  flat: (id: string, label: string, onPress: (() => void) | null) => unknown
  mainPress: (act: { id: string; label: string; isOff: boolean }, sign: any, isBusy: boolean, onPress: () => void, isPale?: boolean) => unknown
  dangerPress: (act: { id: string; label: string; isOff: boolean }, onPress: () => void) => unknown
  plainPress: (id: string, label: string, sign: any, onPress: (() => void) | null) => unknown
  folding: (id: string, name: string, label: string, isOpen: boolean, onPress: (() => void) | null) => unknown
  dotOf: (isPicked: boolean) => unknown
  tickOf: (isOn: boolean) => unknown
  switchOf: (isOn: boolean) => unknown
  line: (key: string) => unknown
  signIn: (side: number, name: any, color: string, size?: number) => unknown
  typed: (id: string, given: { value: string; placeholder?: string; isWrong?: boolean; sign?: string; width?: number; onInput: (said: string) => void; onSubmit?: () => void }) => unknown
}

const ACCENT = LOOK_COLORS.accent[0]
const GREY = '#808080'
/** How many vaults one page of the removal shows. */
const A_PAGE = 6
/** Accents and capitals make no difference to a search. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** About how many rows a form takes, for the page it is in. */
export const formRows = (id: string, forms: MemoryForms) =>
  id === 'create' ? (forms.create.made ? 20 : forms.create.isOpen ? 21 : 9.5)
    : id === 'remote' ? ((forms.remote.isOpen ? 22 : 13.5) + (forms.remote.values.family ? 4 : 0))
      : id === 'remove' ? 9 + 2.6 * Math.min(A_PAGE, forms.remove.rows.length)
        : id === 'updates' ? 8 : 3

export function drawForm(id: string, forms: MemoryForms, tools: Tools) {
  const { t } = forms
  const { Box, Text, Input, isBusy, bare, flat, mainPress, plainPress, folding, dotOf, tickOf, line, icon, typed } = tools

  const named = (key: string, label: string, field: unknown, note: string | null = null) => (
    <Box key={`memory-${key}-field`} flexDirection="column" gap={0.3} paddingTop={0.3}>
      <Text size="caption" weight="semibold">{label}</Text>
      {field as never}
      {note && <Text size="caption" dimColor>{note}</Text>}
    </Box>
  )
  const ticked = (key: string, label: string, isOn: boolean, note: string | null, onPress: () => void) => {
    const words = <Box flexDirection="row" gap={0.8} alignItems="center" paddingY={0.3} paddingX={0.3}>{tickOf(isOn) as never}<Text size="caption">{label}</Text></Box>

    return (
      <Box key={`memory-${key}-line`} flexDirection="column">
        <Box flexDirection="row">{(isBusy ? words : bare(`memory-${key}`, label, words, onPress)) as never}</Box>
        {note && <Box paddingLeft={2.6}><Text size="caption" dimColor>{note}</Text></Box>}
      </Box>
    )
  }
  const wrong = (text: string | null) => text && <Text key="memory-form-problem" size="caption" color="error">{text}</Text>
  const ending = (...presses: unknown[]) => <Box key="memory-form-acts" flexDirection="row" gap={0.55} justifyContent="flex-end" alignItems="center" paddingTop={0.5}>{presses as never}</Box>
  // No field on a phone: nothing can be typed there.
  if (!Input && (id === 'create' || id === 'remote')) return <Text key="memory-form-phone" size="caption" dimColor>{t('register.phone')}</Text>

  if (id === 'create') {
    const { values, isOpen, problem, set, fold, send, cancel, folder, hasConventions, chosen, setConventions, made } = forms.create
    if (made) return made

    return (
      <Box key="memory-form-create" flexDirection="column" gap={0.4}>
        {named('create-name', t('memory.form.name'), typed('create-name', { value: values.name, placeholder: t('memory.form.nameSample'), isWrong: problem !== null, onInput: name => set({ name }) }))}
        {ticked('create-conventions', hasConventions && chosen !== null ? t('memory.form.conventionsChosen', { count: chosen }) : t('memory.form.conventions'), hasConventions, t('memory.form.conventionsWhat'), () => setConventions(!hasConventions))}
        <Box flexDirection="row">{folding('create-more', t('memory.form.more'), t(isOpen ? 'memory.form.less' : 'memory.form.more'), isOpen, isBusy ? null : fold) as never}</Box>
        {/* What was filled in, here or in the former panel, goes with the press: it is never folded away. */}
        {(isOpen || values.path !== '') && named('create-path', t('memory.form.folder'), typed('create-path', { value: values.path, placeholder: folder, onInput: path => set({ path }) }))}
        {(isOpen || values.mode !== 'personal') && named('create-kind', t('memory.form.kind'), (
          <Box flexDirection="row" flexWrap="wrap" columnGap={1.2}>
            {(['personal', 'research', 'business', 'code'] as const).map(mode => {
              const words = <Box flexDirection="row" gap={0.6} alignItems="center" paddingY={0.3}>{dotOf(values.mode === mode) as never}<Text size="caption">{t(`memory.form.kind.${mode}`)}</Text></Box>

              return <Box key={`memory-create-mode-${mode}-line`}>{(isBusy || values.mode === mode ? words : bare(`memory-create-mode-${mode}`, t(`memory.form.kind.${mode}`), words, () => set({ mode }))) as never}</Box>
            })}
          </Box>
        ))}
        {(isOpen || values.languages !== '') && named('create-languages', t('memory.form.languages'), typed('create-languages', { value: values.languages, placeholder: 'fr, en', onInput: languages => set({ languages }) }))}
        {(isOpen || values.bind) && ticked('create-bind', t('memory.form.bind'), values.bind, null, () => set({ bind: !values.bind }))}
        {wrong(problem)}
        {ending(!isBusy && flat('create-cancel', t('memory.ask.no'), cancel), mainPress({ id: 'create-send', label: t('memory.form.create'), isOff: values.name.trim() === '' }, null, isBusy, send))}
      </Box>
    )
  }

  if (id === 'remote') {
    const { values, isOpen, problem, set, fold, send, cancel, isLocal, replaces } = forms.remote
    const isAccepted = values.acceptedFor != null && values.acceptedFor === (values.address ?? '')
    const isReady = [values.name, values.address ?? '', values.apiKey].every(said => said.trim() !== '')

    return (
      <Box key="memory-form-remote" flexDirection="column" gap={0.4}>
        {named('remote-name', t('memory.form.name'), typed('remote-name', { value: values.name, placeholder: t('memory.form.nameSample'), onInput: name => set({ name }) }))}
        {named('remote-address', t('memory.form.address'), typed('remote-address', { value: values.address ?? '', placeholder: 'https://10.0.0.5:27124', onInput: address => set({ address }) }))}
        {named('remote-key', t('memory.form.key'), typed('remote-key', { value: values.apiKey, onInput: apiKey => set({ apiKey }) }), t('memory.form.keyWhat'))}
        <Box flexDirection="row">{folding('remote-more', t('memory.form.more'), t(isOpen ? 'memory.form.less' : 'memory.form.more'), isOpen, isBusy ? null : fold) as never}</Box>
        {(isOpen || values.family === true) && ticked('remote-family', t('memory.form.family'), values.family === true, values.family === true ? replaces : null, () => set({ family: values.family !== true }))}
        {!isLocal && (isOpen || isAccepted) && ticked('remote-certificate', t('memory.form.selfSigned'), isAccepted, t('memory.form.selfSignedWhat'), () => set({ acceptedFor: isAccepted ? null : (values.address ?? '') }))}
        {!isLocal && (isOpen || values.uiPort !== '') && named('remote-port', t('memory.form.uiPort'), typed('remote-port', { value: values.uiPort, placeholder: '3001', width: 12, onInput: uiPort => set({ uiPort }) }))}
        {wrong(problem)}
        {ending(!isBusy && flat('remote-cancel', t('memory.ask.no'), cancel), mainPress({ id: 'remote-send', label: t('memory.form.register'), isOff: !isReady }, null, isBusy, send))}
      </Box>
    )
  }

  if (id === 'remove') {
    const { rows, find, pick, onFind, onList, onPick, send } = forms.remove
    const words = plain(find).split(/\s+/).filter(Boolean)
    const kept = rows.filter(row => words.every(word => plain(`${row.name} ${row.where}`).includes(word)))
    const last = Math.max(0, Math.ceil(kept.length / A_PAGE) - 1)
    const list = Math.min(Math.max(0, forms.remove.list), last)
    const from = list * A_PAGE
    const seen = kept.slice(from, from + A_PAGE)
    // Moved to another page by a vault registered meanwhile, it is picked no more: nothing is taken out unseen.
    const picked = seen.find(row => row.id === pick) ?? null
    const turn = (key: string, sign: 'chevron-left' | 'chevron-right', to: number) => {
      const isOff = to < 0 || to > last || isBusy
      const arrow = tools.signIn(34, sign, isOff ? '#80808059' : GREY) ?? <Text dimColor={isOff}>{sign === 'chevron-left' ? '‹' : '›'}</Text>

      return <Box key={`memory-${key}-line`}>{(isOff ? arrow : bare(`memory-${key}`, t(sign === 'chevron-left' ? 'memory.card.before' : 'memory.card.after'), arrow, () => onList(to))) as never}</Box>
    }

    return (
      <Box key="memory-form-remove" flexDirection="column" gap={0.4}>
        {rows.length > 0 && named('remove-find', t('memory.form.findVault'), typed('remove-find', { value: find, placeholder: t(rows.some(row => row.hasServer) ? 'memory.form.findVaultSample' : 'memory.form.name'), sign: 'search', onInput: onFind }))}
        <Box key="memory-remove-list" flexDirection="column" paddingTop={0.3}>
          {seen.map(row => {
            const isPicked = row.name === picked?.name
            const said = (
              <Box flexDirection="row" gap={0.8} alignItems="center" width={tools.inner} paddingX={0.45} paddingY={0.45} backgroundColor={isPicked ? SEEN_THROUGH.wash : undefined}>
                {dotOf(isPicked) as never}
                <Box flexDirection="column" flexShrink={1}>
                  <Text weight="semibold" wrap="truncate-end" color={isPicked ? ACCENT : undefined}>{row.name}</Text>
                  <Box flexDirection="row" gap={0.5} alignItems="center">{icon(row.isRemote ? 'cloud' : 'monitor', GREY, 13) as never}<Text size="caption" dimColor>{row.where}</Text></Box>
                </Box>
              </Box>
            )

            return <Box key={`memory-remove-line-${row.name}`} flexDirection="column">{(isBusy || isPicked ? said : bare(`memory-remove-vault-${row.name}`, `${row.name}, ${row.where}`, said, () => onPick(row.id))) as never}{line(`memory-remove-rule-${row.name}`) as never}</Box>
          })}
        </Box>
        {kept.length > A_PAGE && (
          <Box key="memory-remove-pages" flexDirection="row" justifyContent="space-between" alignItems="center">
            <Text size="caption" dimColor>{t('memory.form.range', { from: from + 1, to: Math.min(kept.length, from + A_PAGE), total: kept.length })}</Text>
            <Box flexDirection="row" gap={0.3}>{turn('remove-before', 'chevron-left', list - 1)}{turn('remove-after', 'chevron-right', list + 1)}</Box>
          </Box>
        )}
        <Text key="memory-remove-said" size="caption" color={picked ? 'warning' : undefined} dimColor={!picked}>
          {rows.length === 0 ? t('memory.form.noneToRemove') : kept.length === 0 ? t('memory.form.noMatch') : picked ? t('memory.form.removes', { vault: picked.name }) : t('memory.form.pick')}
        </Text>
        <Text key="memory-remove-linked" size="caption" dimColor>{t('memory.form.linkedOut')}</Text>
        {rows.length > 0 && ending(picked && !isBusy && flat('remove-cancel', t('memory.ask.no'), () => onPick(null)), tools.dangerPress({ id: 'remove-send', label: t('memory.form.remove'), isOff: !picked || isBusy }, () => picked && send(picked.name, picked.at)))}
      </Box>
    )
  }

  if (id === 'updates') {
    const { state, isAuto, check, run, setAuto } = forms.updates
    const version = (said: string | null | undefined) => (said ? `v${said}` : t('memory.form.unknown'))
    const isHeld = isBusy || state?.isRunning === true
    const row = (key: string, label: string, said: string) => (
      <Box key={`memory-update-${key}`} flexDirection="row" justifyContent="space-between" gap={1} paddingY={0.25}>
        <Text>{label}</Text>
        <Text weight="semibold">{said}</Text>
      </Box>
    )
    const auto = <Box flexDirection="row" gap={1} alignItems="center">{tools.switchOf(isAuto) as never}</Box>

    return (
      <Box key="memory-form-updates" flexDirection="column" gap={0.3}>
        {row('installed', t('memory.form.installed'), version(state?.installed))}
        {line('memory-update-rule-1')}
        {row('latest', t('memory.form.latest'), version(state?.latest))}
        {line('memory-update-rule-2')}
        <Box key="memory-update-auto-line" flexDirection="row" justifyContent="space-between" gap={1} alignItems="center" paddingY={0.25}>
          <Box flexShrink={1}><Text size="caption" dimColor>{t('memory.form.auto')}</Text></Box>
          {bare('memory-update-auto', t('memory.form.auto'), auto, () => setAuto(!isAuto)) as never}
        </Box>
        <Text key="memory-update-said" size="caption" dimColor>{state?.log ?? (!state?.latest ? t('memory.form.noAnswer') : !state.installed ? t('memory.form.noInstalled') : state.isAvailable ? '' : t('memory.form.upToDate'))}</Text>
        {ending(plainPress('update-check', t('memory.form.check'), 'refresh', isHeld ? null : check), state?.isAvailable && mainPress({ id: 'update-run', label: t('memory.form.update'), isOff: false }, null, isHeld, run))}
      </Box>
    )
  }

  return (
    <Box key="memory-form-previous" flexDirection="row" flexWrap="wrap" gap={0.7} paddingTop={0.5}>
      {(['vaults', 'config', 'admin'] as const).map(view => plainPress(`previous-${view}`, t(`memory.form.old.${view}`), null, () => forms.previous(view))) as never}
    </Box>
  )
}

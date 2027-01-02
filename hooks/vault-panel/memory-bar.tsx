import type { ClientModule } from 'claude-code'

// The grey bar of the memory pane's list, where the desktop draws it. A pane
// cannot scroll one part of itself there: this bar is pulled, or clicked above
// or below its thumb, and posts the first file to show; register.tsx keeps it.

type Given = {
  /** How many files there are, how many fit, and the first one on screen. */
  total: number
  size: number
  top: number
  /** The first one on screen once the list is at its end: lines of unequal heights do not always fit in the same number. */
  last: number
  /** The bar's height, in cells. */
  rows: number
}
/** While the thumb is held: where in the thumb, and the first file it stands for. */
type Held = { grab: number; top: number } | null

const MemoryBar: ClientModule<Given, Held> = (given, surface) => {
  const { Box } = surface.elements
  const { total, size, last, rows } = given
  const held = surface.state ?? null
  const top = held ? held.top : given.top
  const within = (first: number) => Math.min(Math.max(0, first), last)
  const show = (first: number) => {
    if (first !== top) surface.post({ top: first })
  }
  // Set again at each drawing: it then judges on what is on screen.
  surface.onPointer(event => {
    if (event.type === 'up') {
      // Said even when nothing is held: a press shorter than a drawing leaves no thumb held.
      surface.setState(null)

      return
    }
    const y = event.fine?.y ?? event.y + 0.5
    if (event.type === 'move' && held) {
      const first = within(Math.round(((y - held.grab) / rows) * total))
      show(first)
      if (first !== held.top) surface.setState({ ...held, top: first })
    }
    if (event.type !== 'down' || event.button !== 'left') return
    const start = (rows * top) / total
    const end = start + (rows * size) / total
    if (y >= start && y <= end) surface.setState({ grab: y - start, top })
    // One line stays from a page to the next, as with the arrows.
    else show(within(top + (y < start ? 1 - size : size - 1)))
  })

  return (
    <Box flexDirection="column" alignItems="center" width={2} height={rows}>
      <Box height={(rows * top) / total} flexShrink={0} />
      <Box height={(rows * size) / total} width={1} flexShrink={0} backgroundColor={held ? '#a68ce3' : '#a68ce39c'} />
    </Box>
  )
}

export default MemoryBar

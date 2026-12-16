import { signal } from '@preact/signals-core'
import type { Toolpath } from '@src/lib/cam/facing'

export const actions = [
  ['facing', 'Toggle facing', 'f'],
  ['inspect', 'Toggle toolpath inspector', 'i'],
  ['previous', 'Previous move', 'p'],
  ['next', 'Next move', 'n'],
  ['rerun', 'Run planner again', 'r'],
  ['bounds', 'Toggle planner bounds', 'b'],
  ['endpoints', 'Toggle move endpoints', 'e'],
] as const
export type CamAction = (typeof actions)[number][0]

type Case = Pick<Toolpath['trace'], 'input' | 'moves'>

/** Compare raw face-local outputs only when all four planner inputs match. */
export function compareMoves(previous: Case | undefined, next: Case) {
  if (!previous) return
  const a = previous.input,
    b = next.input
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    a.diameter !== b.diameter ||
    a.stepover !== b.stepover
  )
    return
  for (let i = 0; i < Math.max(previous.moves.length, next.moves.length); i++) {
    const before = previous.moves[i],
      after = next.moves[i]
    if (
      !before ||
      !after ||
      before.kind !== after.kind ||
      before.x !== after.x ||
      before.y !== after.y
    )
      return 'Changed at move ' + (i + 1)
  }
  return 'Identical moves'
}

/** Each mounted CAM view owns its cursor and display options. */
export function createCamControls() {
  const equipped = signal(false)
  const inspect = signal(false)
  const bounds = signal(false)
  const endpoints = signal(false)
  const cutter = signal(true)
  // Different raw records can end at the same distance (a zero-length move).
  const cursor = signal<{ fraction: number; move?: number }>({ fraction: 0 })
  function moveIndex(stops: number[]) {
    const { fraction, move } = cursor.value
    return move !== undefined && stops[move] === fraction
      ? move
      : stops.findIndex((t) => t >= fraction)
  }
  const path = signal<Toolpath | undefined>(undefined)
  const baseline = signal<Case>()
  function adjacent(action: 'previous' | 'next') {
    const stops = path.value?.trace.fractions
    if (!stops) return
    const index = moveIndex(stops)
    const move =
      action === 'previous'
        ? index - 1
        : stops[index] === cursor.value.fraction
          ? index + 1
          : index
    if (move >= 0 && move < stops.length) return { move, fraction: stops[move] }
  }
  function available(action: CamAction) {
    if (action === 'facing' || action === 'inspect') return true
    if (!equipped.value || !path.value) return false
    return (
      (action !== 'previous' && action !== 'next') ||
      adjacent(action) !== undefined
    )
  }
  function run(action: CamAction) {
    if (!available(action)) return
    switch (action) {
      case 'facing':
        equipped.value = !equipped.value
        break
      case 'inspect':
        inspect.value = !equipped.value || !inspect.value
        equipped.value = true
        break
      case 'previous':
      case 'next':
        cursor.value = adjacent(action) ?? cursor.value
        break
      case 'rerun': {
        const trace = path.peek()?.trace
        if (trace) baseline.value = { input: trace.input, moves: trace.moves }
        break
      }
      case 'bounds':
        bounds.value = !bounds.value
        break
      case 'endpoints':
        endpoints.value = !endpoints.value
        break
    }
  }
  return {
    equipped,
    inspect,
    bounds,
    endpoints,
    cutter,
    cursor,
    moveIndex,
    path,
    baseline,
    run,
    available,
  }
}
export type CamControls = ReturnType<typeof createCamControls>

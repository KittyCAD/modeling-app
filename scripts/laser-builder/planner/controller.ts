import { sample } from './example'
import { standard, nest, move, replaceCut } from './nest'
import type { Result } from './nest'

// Change the gap or quantities, then rebuild.
const gap = 5
const quantities = [2, 1, 2]

function layout(gap: number) {
  const orders = sample().map((profile, i) => ({
    profile,
    quantity: quantities[i],
  }))
  const result = nest(orders, { ...standard, gap })
  if (result instanceof Error) throw result
  return result
}

let plan = layout(gap)
const history: Result[] = []

export function state() {
  return { ...plan, canUndo: history.length > 0 }
}

export function repack(gap: number) {
  const next = layout(gap)
  history.push(plan)
  plan = next
}

export function place(index: number, id: string, x: number, y: number) {
  const part = plan.sheets[index]?.cuts.find((c) => c.id === id)
  if (!part || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw Error('Choose a part and a valid position.')
  }
  const next = replaceCut(plan, index, move(part, x, y))
  if (next instanceof Error) throw next
  history.push(plan)
  plan = next
}

export function undo() {
  plan = history.pop() ?? plan
}

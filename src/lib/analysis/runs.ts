import { signal, type Signal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'

export type RunRequest = {
  run: string
  brief: string
  question: string
  requestedAt: number
}

type PlotSave = {
  saving: boolean
  error?: string
}

function createHistory(
  key: number,
  opening: OpenProjectSession,
  lifetime: AbortSignal
) {
  const saves = new Map<string, Signal<PlotSave>>()
  return {
    key,
    lifetime: AbortSignal.any([opening.signal, lifetime]),
    requests: signal<RunRequest[]>([]),
    attempted: new Set<string>(),
    plotSave(id: string) {
      const existing = saves.get(id)
      if (existing) return existing
      const state = signal<PlotSave>({ saving: false })
      saves.set(id, state)
      return state
    },
  }
}

export type RunHistory = ReturnType<typeof createHistory>

// A project can outlive every copy of its Analysis pane. Keep request identity
// and plot writes with the opening, but leave view choices with each pane.
export function createRunHistory(lifetime: AbortSignal) {
  const histories = new WeakMap<OpenProjectSession, RunHistory>()
  let key = 0

  return (opening: OpenProjectSession) => {
    const existing = histories.get(opening)
    if (existing) return existing
    const history = createHistory(++key, opening, lifetime)
    histories.set(opening, history)
    return history
  }
}

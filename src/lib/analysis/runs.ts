import { signal, type Signal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'

type PlotSave = {
  saving: boolean
  error?: string
}

function createHistory(
  key: number,
  opening: OpenProjectSession,
  plugin: AbortSignal
) {
  const reports = new Map<
    string,
    { save: Signal<PlotSave>; revision: Signal<number> }
  >()
  const lifetime = AbortSignal.any([opening.signal, plugin])
  return {
    key,
    lifetime,
    // Address a single placement, including when its lazy viewer has yet to mount.
    requested: signal<{ placement: string; id: string }>(),
    attempt: 0,
    revision: signal(0),
    refresh: signal<{ busy: boolean; error?: string }>({ busy: false }),
    reportState(id: string) {
      const existing = reports.get(id)
      if (existing) {
        return existing
      }
      const state = {
        save: signal<PlotSave>({ saving: false }),
        revision: signal(0),
      }
      reports.set(id, state)
      return state
    },
  }
}

export type RunHistory = ReturnType<typeof createHistory>

// Multiple panes share the opening's file refresh and save state, not the selection.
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

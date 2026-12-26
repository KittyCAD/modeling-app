import type { SimulationDecision } from '@src/lib/zookeeper/simulationConsent'
import { signal } from '@preact/signals-core'
import type { ApplicationAction } from '@src/lib/zookeeper/clientCommands'
import { isArray, isRecord } from '@src/lib/utils'

const historyKey = 'zds.zookeeper.activity.v1'

// Persist labels only. Undo closures and unfinished interactions belong to this session.
function readHistory() {
  try {
    const history: unknown = JSON.parse(
      localStorage.getItem(historyKey) ?? '[]'
    )
    if (isArray(history))
      return history.filter(
        (item): item is { key: string; labels: string[] } =>
          isRecord(item) &&
          typeof item.key === 'string' &&
          isArray(item.labels) &&
          item.labels.every((label: unknown) => typeof label === 'string')
      )
  } catch {
    // Chat remains usable with storage disabled.
  }
  return []
}

function createTurn(key: string, labels: string[]) {
  const actions = signal<ApplicationAction[]>(
    labels.map((label) => ({ label }))
  )
  const notice = signal('')
  const busy = signal(false)
  const pending = signal<{
    tool: string
    check: () => string | undefined
    resume: () => void
  }>()
  return {
    actions,
    simulation: signal<{
      requestId: string
      summary?: string
      choose: (decision: SimulationDecision) => void
      cancel: () => void
    }>(),
    notice,
    busy,
    pending,
    record(action: ApplicationAction) {
      actions.value = [...actions.peek(), action]
      try {
        const recent = readHistory()
          .filter((entry) => entry.key !== key)
          .slice(-199)
        recent.push({ key, labels: actions.peek().map((entry) => entry.label) })
        localStorage.setItem(historyKey, JSON.stringify(recent))
      } catch {
        // Undo remains available in memory.
      }
    },
    pause(tool: string, check: () => string | undefined, resume: () => void) {
      pending.value = { tool, check, resume }
    },
    continue() {
      const current = pending.peek()
      if (!current) return
      const reason = current.check()
      notice.value = reason ?? ''
      if (reason) return
      pending.value = undefined
      current.resume()
    },
    async undo(only?: ApplicationAction) {
      if (busy.peek()) return
      busy.value = true
      const skipped: string[] = []
      try {
        for (const action of only ? [only] : actions.peek().toReversed()) {
          if (!action.undo) continue
          try {
            if (action.canUndo?.() === false || !(await action.undo())) {
              skipped.push(action.label)
            } else if (!action.canUndo) {
              actions.value = actions
                .peek()
                .map((item) => (item === action ? { label: item.label } : item))
            }
          } catch {
            skipped.push(action.label)
          }
        }
        notice.value = skipped.length
          ? 'Kept subsequent changes. Could not undo ' +
            skipped.join(', ') +
            '.'
          : ''
      } finally {
        busy.value = false
      }
    },
  }
}

export type ActivityTurn = ReturnType<typeof createTurn>
export function createApplicationActivity() {
  const latest = new Map<string, ActivityTurn>()
  const turns = new Map(
    readHistory().map(
      ({ key, labels }) => [key, createTurn(key, labels)] as const
    )
  )
  return {
    lookup(conversation: string, request: string) {
      return turns.get(JSON.stringify([conversation, request]))
    },
    turn(conversation: string, request: string) {
      const key = JSON.stringify([conversation, request])
      let current = turns.get(key)
      if (!current) {
        current = createTurn(key, [])
        turns.set(key, current)
      }
      const previous = latest.get(conversation)
      if (previous && previous !== current) previous.pending.value = undefined
      latest.set(conversation, current)
      return current
    },
    clear() {
      latest.clear()
      turns.clear()
    },
  }
}

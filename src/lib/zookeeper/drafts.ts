import { effect, signal, type Signal } from '@preact/signals-core'
import { isArray, isRecord } from '@src/lib/utils'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'

/** Each account owns a private collection. Opening a project does not make
 * its unsent text part of the project's shared files. */
export function drafts(directory: Pick<ResourceDirectory, 'read' | 'write'>) {
  const entries = new Map<string, Signal<string>>()
  const ready = signal(false)
  const problem = signal('')
  const name = parseResourceName('text.json')
  let disposed = false
  let writes = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  const cleanups = new Set<() => void>()
  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (name instanceof Error) return
    const data = JSON.stringify(
      [...entries].flatMap(([key, value]) =>
        value.peek() ? [{ key, text: value.peek() }] : []
      )
    )
    writes = writes
      .then(() => directory.write(name, data))
      .catch(() => {
        problem.value = 'Could not save drafts.'
      })
  }
  function get(key: string, initial = '') {
    const existing = entries.get(key)
    if (existing) return existing
    const draft = signal(initial)
    entries.set(key, draft)
    let previous = initial
    cleanups.add(
      effect(() => {
        const text = draft.value
        if (disposed || text === previous) return
        previous = text
        clearTimeout(timer)
        if (!text) flush()
        else timer = setTimeout(flush, 200)
      })
    )
    return draft
  }
  const loaded = (async () => {
    if (name instanceof Error) return
    const raw = await directory.read(name)
    if (disposed || !raw) return
    const rows: unknown = JSON.parse(raw)
    if (!isArray(rows)) return
    for (const row of rows) {
      if (
        isRecord(row) &&
        typeof row.key === 'string' &&
        typeof row.text === 'string'
      )
        get(row.key, row.text)
    }
  })()
    .catch(() => {
      problem.value = 'Could not load drafts.'
    })
    .finally(() => {
      ready.value = true
    })
  return {
    get,
    ready,
    problem,
    loaded,
    dispose() {
      disposed = true
      for (const stop of cleanups) stop()
      if (timer) flush()
      return writes
    },
  }
}

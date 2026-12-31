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
  // Never replace the collection until its previous contents are known.
  let saved: Map<string, string> | undefined
  const edited = new Set<string>()
  let writes = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  const cleanups = new Set<() => void>()
  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (name instanceof Error) return
    const changes = [...edited].map(
      (key) => [key, entries.get(key)!.peek()] as const
    )
    writes = writes
      .then(async () => {
        await loaded
        saved ??= await read()
        for (const [key, text] of changes) {
          if (text) saved.set(key, text)
          else saved.delete(key)
        }
        await directory.write(
          name,
          JSON.stringify(Array.from(saved, ([key, text]) => ({ key, text })))
        )
        problem.value = ''
      })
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
        edited.add(key)
        clearTimeout(timer)
        if (!text) flush()
        else timer = setTimeout(flush, 200)
      })
    )
    return draft
  }
  async function read() {
    if (name instanceof Error) return Promise.reject(name)
    const raw = await directory.read(name)
    const data = new Map<string, string>()
    if (!raw) return data
    const rows: unknown = JSON.parse(raw)
    if (!isArray(rows))
      return Promise.reject(new Error('Expected a draft list'))
    for (const row of rows) {
      if (
        isRecord(row) &&
        typeof row.key === 'string' &&
        typeof row.text === 'string'
      )
        data.set(row.key, row.text)
    }
    return data
  }
  const loaded = read()
    .then((data) => {
      saved = data
      if (disposed) return
      for (const [key, text] of data) get(key, text)
    })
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

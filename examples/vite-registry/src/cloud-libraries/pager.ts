import { computed, signal } from '@preact/signals-core'
import type { CursorPage } from './api.ts'

type Searchable = { readonly name: string; readonly description: string }
interface View<T> {
  readonly query: string
  readonly number: number
  readonly status: 'loading' | 'ready' | 'error'
  readonly items: readonly T[]
  readonly hasPrevious: boolean
  readonly hasNext: boolean
  readonly error?: string
}

/** Read the current page, or a small batch of source pages for an explicit search. */
export function createPager<T extends Searchable>(
  load: (cursor: string | undefined, signal: AbortSignal) => Promise<CursorPage<T>>,
) {
  const state = signal<View<T>>({
    query: '', number: 1, status: 'loading', items: [], hasPrevious: false, hasNext: false,
  })
  let current: string | undefined
  let next: string | undefined
  let history: (string | undefined)[] = []
  let pending: AbortController | undefined

  async function open(start: string | undefined, query: string, trail: (string | undefined)[]) {
    pending?.abort()
    const controller = new AbortController()
    pending = controller
    current = start
    history = trail
    next = undefined
    const page = { query, number: history.length + 1, hasPrevious: history.length > 0 }
    state.value = { ...page, status: 'loading', items: [], hasNext: false }
    try {
      const terms = query.toLowerCase().split(/\s+/)
      let cursor = start
      let items: readonly T[] = []
      const seen = new Set([...trail, start])
      for (let index = 0; index < (query ? 3 : 1); index++) {
        const source = await load(cursor, controller.signal)
        if (pending !== controller) return
        items = query ? source.items.filter((item) => {
          const text = `${item.name} ${item.description}`.toLowerCase()
          return terms.every((term) => text.includes(term))
        }) : source.items
        next = source.next && !seen.has(source.next) ? source.next : undefined
        if (items.length || !next) break
        cursor = next
        seen.add(cursor)
      }
      state.value = { ...page, status: 'ready', items, hasNext: next !== undefined }
    } catch (error) {
      if (pending !== controller) return
      state.value = {
        ...page, status: 'error', items: [], hasNext: false,
        error: error instanceof Error ? error.message : String(error),
      }
    } finally {
      if (pending === controller) pending = undefined
    }
  }

  return {
    state: computed(() => state.value),
    search(query: string) { return open(undefined, query.trim(), []) },
    next() {
      if (next !== undefined && state.peek().status === 'ready') return open(next, state.peek().query, [...history, current])
    },
    previous() {
      if (history.length && state.peek().status !== 'loading') {
        return open(history.at(-1), state.peek().query, history.slice(0, -1))
      }
    },
    retry() { return open(current, state.peek().query, history) },
    dispose() {
      pending?.abort()
      pending = undefined
    },
  }
}

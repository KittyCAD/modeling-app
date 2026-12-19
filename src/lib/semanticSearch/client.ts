import type { SemanticSearch } from '@src/lib/semanticSearch/registry/contract'

/** One lazily started worker serves all inputs. Empty scores leave lexical search intact. */
export function createSearch(start: () => Worker) {
  let worker: Worker | undefined
  let stopped = false
  let next = 0
  const pending = new Map<number, (scores: readonly number[]) => void>()
  function dispose() {
    stopped = true
    worker?.terminate()
    for (const resolve of pending.values()) resolve([])
    pending.clear()
  }
  const search: SemanticSearch = {
    score(query, documents) {
      if (stopped || !documents.length) return Promise.resolve([])
      return new Promise((resolve) => {
        const id = ++next
        pending.set(id, resolve)
        try {
          if (!worker) {
            worker = start()
            worker.onerror = worker.onmessageerror = dispose
            worker.onmessage = ({
              data,
            }: MessageEvent<{ id: number; scores: number[] }>) => {
              pending.get(data.id)?.(data.scores)
              pending.delete(data.id)
            }
          }
          worker.postMessage({ id, query, documents })
        } catch {
          dispose()
        }
      })
    },
  }
  return { search, dispose }
}

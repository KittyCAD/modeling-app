/** Coordinates are fractions of the originating viewport, from the top left. */
export type PickWindow = {
  left: number
  right: number
  top: number
  bottom: number
  mode: 'contained' | 'crossing'
}
export type SelectionQuery =
  | { kind: 'all' }
  | { kind: 'area'; window: PickWindow }

export function selectionMode(
  startX: number,
  endX: number
): PickWindow['mode'] {
  return startX > endX ? 'crossing' : 'contained'
}

/** Undefined means the renderer lost its target. An empty result is a valid pick. */
export type PickMany<T> = (
  query: SelectionQuery,
  signal: AbortSignal
) => Promise<readonly T[] | undefined>

export function uniqueByKey<T>(
  values: readonly T[],
  key: (value: T) => string
) {
  const result = new Map<string, T>()
  for (const value of values) result.set(key(value), value)
  return [...result.values()]
}

/** Only the latest gesture may commit, even when two requests share a model. */
export function createSelectionQueries<T>(key: (value: T) => string) {
  let pending: AbortController | undefined
  return {
    cancel() {
      pending?.abort()
    },
    async run(
      query: SelectionQuery,
      pick: PickMany<T>,
      commit: (hits: T[]) => void | Promise<void>
    ) {
      pending?.abort()
      const request = new AbortController()
      pending = request
      const hits = await pick(query, request.signal)
      if (!request.signal.aborted && hits) await commit(uniqueByKey(hits, key))
    },
  }
}

/** Enqueue the read and preparation of the next children with the replacement.
 * That way each owner sees the last committed graph when it takes its turn. */
export function createReplacementQueue() {
  let pending = Promise.resolve()

  function enqueue<T>(
    replace: () => Promise<T>,
    owner?: { signal: AbortSignal; cancelled: T }
  ): Promise<T> {
    if (owner?.signal.aborted) return Promise.resolve(owner.cancelled)
    const result = Promise.withResolvers<T>()
    const cancel = () => {
      if (owner) result.resolve(owner.cancelled)
    }
    owner?.signal.addEventListener('abort', cancel, { once: true })

    // A replacement may unmount an owner waiting for a later turn. Release
    // that caller immediately on abort, then skip its turn when we reach it.
    pending = pending.then(async () => {
      owner?.signal.removeEventListener('abort', cancel)
      if (owner?.signal.aborted) return
      // Once started, reconciliation must finish cleanup before the next turn.
      try {
        result.resolve(await replace())
      } catch (error) {
        result.reject(error)
      }
    })
    return result.promise
  }

  async function settled() {
    let current: Promise<void>
    do {
      current = pending
      await current
    } while (current !== pending)
  }

  return { enqueue, settled }
}

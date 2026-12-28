import type { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'

/** Retain one inactive viewport per KCL extension. Each scene can reclaim
 * only its own renderer, and closing the scene releases it immediately. */
export function createViewportCache() {
  const inactive = new Set<() => void>()
  let disposed = false

  // React runs outgoing cleanups before incoming effects. Let the incoming
  // scene reclaim its renderer before deciding which views are still hidden.
  function evictOlderViews() {
    for (const discard of inactive) {
      if (inactive.size === 1) break
      discard()
    }
  }

  return {
    forScene(lifetime: AbortSignal) {
      let parked: LocalRenderer | undefined
      const take = () => {
        if (!parked) return
        lifetime.removeEventListener('abort', discard)
        inactive.delete(discard)
        const renderer = parked
        parked = undefined
        return renderer
      }
      const discard = () => take()?.dispose()
      return {
        take,
        release(renderer: LocalRenderer) {
          if (disposed || lifetime.aborted || !renderer.suspend()) {
            renderer.dispose()
            return
          }
          parked = renderer
          inactive.add(discard)
          lifetime.addEventListener('abort', discard, { once: true })
          if (inactive.size > 1) queueMicrotask(evictOlderViews)
        },
      }
    },
    dispose() {
      disposed = true
      for (const discard of inactive) discard()
    },
  }
}

export type ViewportCache = ReturnType<typeof createViewportCache>

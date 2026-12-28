/** Coalesce requests and run one follow-up if another arrives during a check. */
export function createProjectPoller({
  check,
  onError,
}: {
  check: () => Promise<unknown>
  onError: (error: unknown) => void
}) {
  let enabled = false
  let disposed = false
  let inFlight = false
  let requested = false
  let retryNotBefore = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const run = async () => {
    timer = undefined
    requested = false
    inFlight = true
    try {
      await check()
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'retryAfterMs' in error &&
        typeof error.retryAfterMs === 'number'
      )
        retryNotBefore = Date.now() + error.retryAfterMs
      if (!disposed) onError(error)
    } finally {
      inFlight = false
      if (requested) checkNow()
    }
  }
  const checkNow = () => {
    if (!enabled || disposed || timer !== undefined) return
    if (inFlight) {
      requested = true
      return
    }
    // zds-performance-exception: connection-retry -- Respect the cloud service retry deadline and coalesce checks.
    timer = setTimeout(
      () => void run(),
      Math.max(0, retryNotBefore - Date.now())
    )
  }
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
    requested = false
  }
  return {
    setEnabled(value: boolean) {
      if (enabled === value || disposed) return
      enabled = value
      if (enabled) checkNow()
      else cancel()
    },
    checkNow,
    dispose() {
      disposed = true
      cancel()
    },
  }
}

import { isTransientCloudRequestError } from '@src/lib/cloudProjects/runtime/api'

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
  let backoffMs = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const run = async () => {
    timer = undefined
    if (Date.now() < retryNotBefore) return checkNow()
    requested = false
    inFlight = true
    try {
      await check()
      backoffMs = 0
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'retryAfterMs' in error &&
        typeof error.retryAfterMs === 'number'
      )
        retryNotBefore = Date.now() + error.retryAfterMs
      backoffMs =
        isTransientCloudRequestError(error) && backoffMs < 4_000
          ? Math.max(1_000, backoffMs * 2)
          : 0
      retryNotBefore = Math.max(
        Number.isFinite(retryNotBefore) ? retryNotBefore : 0,
        Date.now() + backoffMs
      )
      if (!disposed) onError(error)
    } finally {
      inFlight = false
      if (requested || backoffMs > 0) checkNow()
    }
  }
  const checkNow = () => {
    if (!enabled || disposed || timer !== undefined) return
    if (inFlight) {
      requested = true
      return
    }
    timer = setTimeout(
      () => void run(),
      Math.min(2_147_483_647, Math.max(0, retryNotBefore - Date.now()))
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

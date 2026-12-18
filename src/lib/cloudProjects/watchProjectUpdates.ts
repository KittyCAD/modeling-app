import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { createProjectPoller } from '@src/lib/cloudProjects/runtime/polling'

export const projectIsVisible = () =>
  document.visibilityState !== 'hidden' && navigator.onLine

/** Check on entry and return. Only a change to this project interrupts an idle visit. */
export function watchProjectUpdates({
  cloud,
  id,
  check,
  onError,
}: {
  cloud: CloudStorageService
  id: string
  check: (signal: AbortSignal) => Promise<void>
  onError: (error: unknown) => void
}) {
  const visit = new AbortController()
  const poller = createProjectPoller({
    check: () => check(visit.signal),
    onError,
  })
  const updateVisibility = () => poller.setEnabled(projectIsVisible())
  const checkNow = () => {
    updateVisibility()
    poller.checkNow()
  }
  const invalidate = (projectId: string) => {
    if (projectId === id) checkNow()
  }
  const stopEvents = cloud.subscribeRemoteChanges(invalidate)
  document.addEventListener('visibilitychange', updateVisibility)
  window.addEventListener('offline', updateVisibility)
  window.addEventListener('focus', checkNow)
  updateVisibility()
  return {
    checkNow,
    invalidate,
    dispose() {
      poller.dispose()
      visit.abort()
      stopEvents()
      document.removeEventListener('visibilitychange', updateVisibility)
      window.removeEventListener('offline', updateVisibility)
      window.removeEventListener('focus', checkNow)
    },
  }
}
